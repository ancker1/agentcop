import { frontLine, frontString } from '../parse.ts';
import { unitOf } from '../project.ts';
import { contentWords, jaccard } from '../text.ts';
import type { AgentFile, Rule } from '../types.ts';

const truthy = (v: unknown) => v === true || (typeof v === 'string' && /^(true|yes|on|1)$/i.test(v)) || v === 1;

function manualOnly(f: AgentFile): boolean {
  return truthy(f.frontmatter?.data?.['disable-model-invocation']);
}

export const skillDescription: Rule = {
  meta: {
    id: 'skill-description',
    category: 'triggering',
    severity: 'warn',
    description: 'Skills and subagents need a description of useful length that fits the listing limit.',
    rationale:
      'The description is the only thing the agent sees before it decides to load a skill or delegate to a subagent. Without one, Claude Code falls back to the first line of the body. Claude Code cuts `description` + `when_to_use` at 1,536 characters in the listing, so anything past that is never seen. Other tools following the Agent Skills standard limit `description` to 1,024 characters.',
    defaults: { minLength: 40, maxListingChars: 1536, maxStandardChars: 1024 },
    example: '---\nname: db\ndescription: Database stuff\n---',
  },
  check({ project, report, options }) {
    const minLength = options['minLength'] as number;
    const maxListing = options['maxListingChars'] as number;
    const maxStandard = options['maxStandardChars'] as number;
    for (const f of project.files) {
      if (f.kind !== 'skill' && f.kind !== 'agent') continue;
      if (!f.frontmatter?.data && f.frontmatter?.error) continue;
      const desc = frontString(f, 'description')?.trim();
      const line = frontLine(f, 'description');
      if (!desc) {
        if (f.kind === 'skill' && !manualOnly(f)) {
          report({ file: f.path, line: 1, message: 'Skill has no `description`. Claude Code will use the first line of the body, which rarely says when to use the skill.' });
        }
        continue;
      }
      const wtu = frontString(f, 'when_to_use') ?? '';
      if (desc.length < minLength && !wtu) {
        report({ file: f.path, line, message: `Description is only ${desc.length} characters. Say what it does and when to use it, so the agent can pick it at the right moment.` });
      }
      const total = desc.length + wtu.length;
      if (total > maxListing) {
        report({ file: f.path, line, message: `\`description\`${wtu ? ' + `when_to_use`' : ''} is ${total} characters; Claude Code cuts the listing at ${maxListing}, so the end is never seen. Put the key use case first and shorten.` });
      } else if (f.kind === 'skill' && desc.length > maxStandard) {
        report({ file: f.path, line, severity: 'info', message: `Description is ${desc.length} characters; the Agent Skills standard allows ${maxStandard}, so other agents may reject this skill.` });
      }
    }
  },
};

const TRIGGER_RE = /\b(when|whenever|if|before|after|during|proactively|triggers?|triggered|invoke|for any|on any)\b|\buse (?:it |this |me )?(?:for|to|on|with)\b/i;

export const descriptionTrigger: Rule = {
  meta: {
    id: 'description-trigger',
    category: 'triggering',
    severity: 'warn',
    description: 'Descriptions should say when to use the skill or subagent, not only what it is.',
    rationale:
      'The agent matches the request against descriptions. "PDF utilities" gives it nothing to match; "Fill and merge PDF forms. Use when the user mentions a .pdf file or a form" does. Add a "Use when…" clause, or put trigger phrases in `when_to_use`. Skills with `disable-model-invocation: true` are skipped, since only users invoke them.',
    example: '---\ndescription: Helpers for the billing service and its database models.\n---',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (f.kind !== 'skill' && f.kind !== 'agent') continue;
      const desc = frontString(f, 'description');
      if (!desc || manualOnly(f) || frontString(f, 'when_to_use')) continue;
      if (!TRIGGER_RE.test(desc)) {
        // Subagents are often called by name from a command or another agent, so this matters less for them.
        report({ file: f.path, line: frontLine(f, 'description'), severity: f.kind === 'agent' ? 'info' : 'warn', message: 'Description says what this is but not when to use it. Add "Use when…" with the requests or files that should trigger it.' });
      }
    }
  },
};

export const overlappingDescriptions: Rule = {
  meta: {
    id: 'overlapping-descriptions',
    category: 'triggering',
    severity: 'warn',
    description: 'Two skills (or two subagents) whose descriptions are so similar the agent cannot tell them apart.',
    rationale:
      'When two descriptions cover the same requests, the agent picks one at random or loads both. Merge them, or give each a distinct trigger ("Use for Postgres migrations" and "Use for query performance").',
    defaults: { threshold: 0.5, minWords: 5 },
  },
  check({ project, report, options }) {
    const threshold = options['threshold'] as number;
    const minWords = options['minWords'] as number;
    for (const kind of ['skill', 'agent'] as const) {
      const items = project.files
        .filter((f) => f.kind === kind && !manualOnly(f))
        .map((f) => ({ f, unit: unitOf(project, f), words: contentWords(`${frontString(f, 'description') ?? ''} ${frontString(f, 'when_to_use') ?? ''}`) }))
        .filter((x) => x.words.size >= minWords);
      for (let i = 0; i < items.length; i++) {
        for (let j = 0; j < i; j++) {
          // Skills in different plugins are namespaced separately; only compare within one.
          if (items[i]!.unit !== items[j]!.unit) continue;
          const sim = jaccard(items[i]!.words, items[j]!.words);
          if (sim >= threshold) {
            const a = items[i]!.f;
            report({
              file: a.path,
              line: frontLine(a, 'description'),
              // Pipelines call subagents by name, so overlap there is less often a real problem.
              severity: kind === 'agent' ? 'info' : 'warn',
              message: `Description overlaps ${Math.round(sim * 100)}% with ${items[j]!.f.path}. The agent can't tell which to use; merge them or give each a distinct trigger.`,
            });
          }
        }
      }
    }
  },
};

export const cursorRuleActivation: Rule = {
  meta: {
    id: 'cursor-rule-activation',
    category: 'triggering',
    severity: 'warn',
    description: 'A Cursor rule needs `alwaysApply`, `globs` or a `description`, or it is never applied automatically.',
    rationale:
      'Cursor applies a project rule when `alwaysApply` is true, when a file matching `globs` is in context, or when the model picks it by its `description`. With none of these the rule only runs when someone @-mentions it.',
    example: '---\nalwaysApply: false\n---\nUse Tailwind for styling.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (f.kind !== 'cursor-rule' || (f.frontmatter?.error && !f.frontmatter.data)) continue;
      const d = f.frontmatter?.data ?? {};
      const always = truthy(d['alwaysApply']);
      const globs = d['globs'];
      const hasGlobs = Array.isArray(globs) ? globs.length > 0 : typeof globs === 'string' && globs.trim() !== '';
      const hasDesc = typeof d['description'] === 'string' && d['description'].trim() !== '';
      if (!always && !hasGlobs && !hasDesc) {
        report({ file: f.path, line: 1, message: 'This rule has no `alwaysApply`, `globs` or `description`, so Cursor never applies it automatically.' });
      } else if (always && hasGlobs) {
        report({ file: f.path, line: frontLine(f, 'globs'), severity: 'info', message: '`globs` has no effect when `alwaysApply` is true; the rule is loaded everywhere.' });
      }
    }
  },
};
