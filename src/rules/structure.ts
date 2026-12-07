import { dirName } from '../project.ts';
import { frontLine, frontString, offsetOf } from '../parse.ts';
import { closest } from '../text.ts';
import type { FileKind, Rule } from '../types.ts';

const SKILL_FIELDS = [
  'name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation', 'user-invocable',
  'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent', 'background', 'hooks', 'paths', 'shell',
  'metadata', 'license', 'compatibility',
];

/** Frontmatter fields each file kind accepts (Claude Code docs, Agent Skills standard, Cursor rules). */
export const KNOWN_FIELDS: Partial<Record<FileKind, string[]>> = {
  skill: SKILL_FIELDS,
  command: SKILL_FIELDS.filter((f) => f !== 'name' && f !== 'paths'),
  agent: [
    'name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns', 'autoCompactWindow', 'skills',
    'mcpServers', 'hooks', 'memory', 'background', 'effort', 'isolation', 'color', 'initialPrompt', 'omitClaudeMd', 'experimental',
  ],
  rule: ['paths'],
  'cursor-rule': ['description', 'globs', 'alwaysApply'],
};

/** Fields that belong to a different file kind: the usual mix-up between skills and subagents. */
const ALIASES: Partial<Record<FileKind, Record<string, string>>> = {
  skill: { tools: 'allowed-tools', disallowedTools: 'disallowed-tools', 'when-to-use': 'when_to_use' },
  command: { tools: 'allowed-tools', disallowedTools: 'disallowed-tools', 'when-to-use': 'when_to_use' },
  agent: { 'allowed-tools': 'tools', allowedTools: 'tools', 'disallowed-tools': 'disallowedTools' },
  'cursor-rule': { glob: 'globs', always: 'alwaysApply', alwaysapply: 'alwaysApply' },
  rule: { path: 'paths', globs: 'paths' },
};

/** Descriptive metadata people add by habit. Ignored, but harmless. */
const HARMLESS = new Set(['version', 'author', 'authors', 'tags', 'category', 'keywords', 'homepage', 'repository', 'title']);

const KIND_LABEL: Record<FileKind, string> = {
  instructions: 'instructions',
  skill: 'skill',
  agent: 'subagent',
  command: 'command',
  rule: 'rule',
  'cursor-rule': 'Cursor rule',
};

export const frontmatterSyntax: Rule = {
  meta: {
    id: 'frontmatter-syntax',
    category: 'structure',
    severity: 'error',
    description: 'Frontmatter must be valid YAML, closed, and start on the first line.',
    rationale:
      'When frontmatter does not parse, the agent can drop every field in it: the skill loses its description and is never triggered, the subagent loses its tools. The most common cause is an unquoted value containing `: `, such as `description: Use when: the user asks`. Quote the value. It is an error when nothing can be read, and a warning when the fields can still be read line by line (some agents read leniently, YAML parsers do not). Documented styles that strict YAML rejects are accepted: Cursor\'s unquoted `globs: **/*.ts` and Claude Code\'s `argument-hint: [file] [format]`.',
    example: '---\ndescription: Review code. Use when: a PR is opened\n---',
  },
  check({ project, report }) {
    for (const f of project.files) {
      const fm = f.frontmatter;
      if (fm?.error) {
        let message = `Invalid YAML in frontmatter: ${fm.error.message.replace(/\.?$/, '.')}`;
        if (/compact mapping|Nested mappings|mapping values/i.test(fm.error.message)) {
          message += ' A value probably contains ": ". Wrap the value in quotes.';
        }
        message += fm.error.recovered
          ? ' Lenient readers may cope, but YAML parsers (and other agents) drop every field.'
          : ' Every field in this frontmatter is ignored until it parses.';
        report({ file: f.path, line: fm.error.line, message, severity: fm.error.recovered ? 'warn' : 'error' });
        continue;
      }
      if (!fm) {
        const idx = f.lines.findIndex((l) => l.trim() !== '');
        if (idx > 0 && f.lines[idx]!.trim() === '---' && f.kind !== 'instructions') {
          report({ file: f.path, line: idx + 1, message: 'Frontmatter must start on the very first line. Remove the blank lines above `---`, or it is read as plain text.' });
        } else if (f.kind === 'agent') {
          report({ file: f.path, line: 1, message: 'Subagent file has no frontmatter. Claude Code needs `name` and `description` between `---` lines at the top.' });
        }
      }
    }
  },
};

export const unknownFrontmatterField: Rule = {
  meta: {
    id: 'unknown-frontmatter-field',
    category: 'structure',
    severity: 'warn',
    fixable: true,
    description: 'Flags frontmatter fields the agent does not recognize, usually typos.',
    rationale:
      'Claude Code silently ignores fields it does not recognize, so `allowed_tools:` or `desciption:` fails without any error. Field names must match exactly, hyphens included. Add project-specific fields to the `allow` option.',
    defaults: { allow: [] as string[] },
    example: '---\nname: deploy\nallowed_tools: Bash\n---',
  },
  check({ project, report, options }) {
    const allow = new Set((options['allow'] as string[] | undefined) ?? []);
    for (const f of project.files) {
      const known = KNOWN_FIELDS[f.kind];
      const data = f.frontmatter?.data;
      if (!known || !data) continue;
      for (const key of Object.keys(data)) {
        if (known.includes(key) || allow.has(key)) continue;
        const line = frontLine(f, key);
        const guess = ALIASES[f.kind]?.[key] ?? closest(key, known);
        const harmless = !guess && HARMLESS.has(key);
        let message = `Unknown ${KIND_LABEL[f.kind]} field \`${key}\`; it is silently ignored.`;
        if (guess) message += ` Did you mean \`${guess}\`?`;
        else if (harmless) message = `\`${key}\` is not a ${KIND_LABEL[f.kind]} field, so the agent ignores it.${f.kind === 'skill' ? ' The Agent Skills standard puts it under `metadata:`.' : ''}`;
        else if (f.kind === 'skill') message += ' Put custom data under `metadata:`.';
        const start = offsetOf(f, line);
        report({
          file: f.path,
          line,
          message,
          severity: harmless ? 'info' : undefined,
          fix: guess && f.lines[line - 1]!.startsWith(key) ? { start, end: start + key.length, text: guess } : undefined,
        });
      }
    }
  },
};

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const skillName: Rule = {
  meta: {
    id: 'skill-name',
    category: 'structure',
    severity: 'warn',
    fixable: true,
    description: 'A skill name uses lowercase letters, digits and hyphens, at most 64 characters, and matches its folder.',
    rationale:
      'The Agent Skills standard, which Claude Code, Codex and others follow, requires `name` to be lowercase-hyphenated, at most 64 characters, and equal to the skill folder name. A name that differs from the folder gives the skill two names: users type one, the files say the other.',
    example: 'skills/pdf-tools/SKILL.md\n---\nname: PDF Tools\n---',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (f.kind !== 'skill' || !f.frontmatter?.data) continue;
      const name = frontString(f, 'name');
      if (name === undefined) continue;
      const line = frontLine(f, 'name');
      const folder = dirName(f);
      const lineText = f.lines[line - 1]!;
      const valueAt = lineText.indexOf(name);
      const fix =
        NAME_RE.test(folder) && folder.length <= 64 && valueAt >= 0
          ? { start: offsetOf(f, line, valueAt + 1), end: offsetOf(f, line, valueAt + 1) + name.length, text: folder }
          : undefined;
      if (!NAME_RE.test(name) || name.length > 64) {
        report({ file: f.path, line, message: `Skill name \`${name}\` must be lowercase letters, digits and hyphens, at most 64 characters.`, fix });
      } else if (name !== folder) {
        report({ file: f.path, line, message: `Skill name \`${name}\` differs from its folder \`${folder}\`. The Agent Skills standard requires them to match.`, fix });
      }
    }
  },
};

export const requiredFields: Rule = {
  meta: {
    id: 'required-fields',
    category: 'structure',
    severity: 'error',
    description: 'Subagents need `name` and `description`.',
    rationale: 'Claude Code does not load a subagent without both fields, and it uses `description` to decide when to delegate to it.',
    example: '---\nname: reviewer\n---\nYou review code.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (f.kind !== 'agent' || !f.frontmatter?.data) continue;
      for (const key of ['name', 'description']) {
        const v = frontString(f, key);
        if (!v || !v.trim()) report({ file: f.path, line: 1, message: `Subagent is missing \`${key}\`; Claude Code won't load it.` });
      }
    }
  },
};

export const emptyFile: Rule = {
  meta: {
    id: 'empty-file',
    category: 'structure',
    severity: 'warn',
    description: 'Agent files should have content beyond frontmatter and comments.',
    rationale: 'An empty instructions file or a skill with no body is usually a leftover. A skill with only frontmatter gets triggered and then gives the agent nothing to do.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      const content = f.body.replace(/<!--[\s\S]*?-->/g, '').trim();
      if (content === '') report({ file: f.path, line: 1, message: `This ${KIND_LABEL[f.kind]} file has no content.` });
    }
  },
};
