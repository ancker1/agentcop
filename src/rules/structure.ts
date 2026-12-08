import { dirName, fileDir } from '../project.ts';
import { frontLine, frontString, offsetOf } from '../parse.ts';
import { disableComments } from '../suppress.ts';
import { closest } from '../text.ts';
import type { AgentFile, FileKind, Fix, Rule } from '../types.ts';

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
      // Search after the colon, or a short name like `n` would match inside the `name` key.
      const valueAt = lineText.indexOf(name, lineText.indexOf(':') + 1);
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

export const unknownDisableRule: Rule = {
  meta: {
    id: 'unknown-disable-rule',
    category: 'structure',
    severity: 'warn',
    description: 'Disable comments should name rules that exist.',
    rationale:
      'A disable comment with a misspelled rule id (`<!-- agentcop-disable-next-line broken-links -->`) silences nothing, so the finding it was meant to hide keeps failing CI, or the author assumes it is handled. Comments shown in code blocks are examples and are not checked.',
    example: '<!-- agentcop-disable-next-line broken-links -->',
  },
  check({ project, ruleIds, report }) {
    for (const f of project.files) {
      for (const c of disableComments(f)) {
        for (const id of c.ids) {
          if (ruleIds.has(id)) continue;
          const guess = closest(id, [...ruleIds]);
          report({
            file: f.path,
            line: c.line,
            column: c.column,
            message: `Disable comment names an unknown rule \`${id}\`, so it silences nothing.${guess ? ` Did you mean \`${guess}\`?` : ''}`,
          });
        }
      }
    }
  },
};

export const legacyCursorrules: Rule = {
  meta: {
    id: 'legacy-cursorrules',
    category: 'structure',
    severity: 'info',
    description: '`.cursorrules` is Cursor\'s legacy rules file; prefer `.cursor/rules/` or `AGENTS.md`.',
    rationale:
      'Cursor now documents project rules in `.cursor/rules/` and `AGENTS.md`, and other agents read `AGENTS.md` too. A `.cursorrules` file kept next to them tends to go stale, because people update the file their own agent reads: in Storybook, `.cursorrules` still described a test setup removed months earlier while `AGENTS.md` was current. Move what is still true into `AGENTS.md` or a `.cursor/rules/*.mdc` file, then delete `.cursorrules`.',
    example: '.cursorrules',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (f.path.split('/').pop() !== '.cursorrules') continue;
      const dir = fileDir(f);
      // Cursor reads `.cursorrules` from the project root, not from inside `.cursor/`.
      if (dir === '.cursor' || dir.endsWith('/.cursor')) {
        report({
          file: f.path,
          line: 1,
          message: "Cursor reads `.cursorrules` from the project root, not from `.cursor/`, so this file is probably never loaded. Move its content to `.cursor/rules/*.mdc` or `AGENTS.md`.",
        });
        continue;
      }
      const sibling = (name: string) => project.exists(dir ? `${dir}/${name}` : name);
      const shared = ['AGENTS.md', 'CLAUDE.md'].find(sibling);
      report({
        file: f.path,
        line: 1,
        message: shared
          ? `\`.cursorrules\` is Cursor's legacy rules file, and other agents read \`${shared}\` next to it, so the two drift apart. Move what \`${shared}\` is missing into it and delete \`.cursorrules\`.`
          : "`.cursorrules` is Cursor's legacy rules file. Move it to `AGENTS.md` (read by Cursor and most other agents) or a `.cursor/rules/*.mdc` file.",
      });
    }
  },
};

/** Claude Code's built-in tools (code.claude.com/docs/en/tools-reference). */
export const BUILTIN_TOOLS = [
  'Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EndConversation', 'EnterPlanMode',
  'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'LSP', 'ListAgents', 'ListMcpResourcesTool', 'ListPlugins', 'ListSkills',
  'Monitor', 'NotebookEdit', 'PowerShell', 'PushNotification', 'REPL', 'ReadMcpResourceTool', 'Read', 'RemoteTrigger', 'ScheduleWakeup',
  'SearchPlugins', 'SearchSkills', 'SendMessage', 'SendUserFile', 'Skill', 'SuggestPluginInstall', 'SuggestSkills', 'TaskCreate', 'TaskGet',
  'TaskList', 'TaskOutput', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WaitForMcpServers', 'WebFetch', 'WebSearch', 'Workflow', 'Write',
];

/** Earlier names that permission rules and the tools fields still accept. */
const LEGACY_TOOLS = ['Task', 'KillShell', 'KillBash', 'MultiEdit', 'LS', 'NotebookRead', 'BashOutput'];

const KNOWN_TOOLS = new Set([...BUILTIN_TOOLS, ...LEGACY_TOOLS]);
const TOOL_FIELDS: Partial<Record<FileKind, string[]>> = {
  skill: ['allowed-tools', 'disallowed-tools'],
  command: ['allowed-tools', 'disallowed-tools'],
  agent: ['tools', 'disallowedTools'],
};

/** Split `Bash(git add:*), Read Grep` into entries, keeping spaces and commas inside parentheses. */
export function splitTools(value: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of value) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ',' || /\s/.test(ch))) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Find `word` in the frontmatter, starting at the field's line, for the finding's line and fix.
 * Matches inside parentheses are skipped: in `WebFetch(domain:read.dev), read` the entry is the second `read`.
 */
function locate(f: AgentFile, fromLine: number, word: string): { line: number; col: number } | null {
  const fm = f.frontmatter;
  if (!fm) return null;
  const re = new RegExp(`(?<![\\w-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`, 'g');
  for (let l = fromLine; l < fm.endLine; l++) {
    const text = f.lines[l - 1] ?? '';
    for (const m of text.matchAll(re)) {
      const before = text.slice(0, m.index);
      if ((before.match(/\(/g)?.length ?? 0) === (before.match(/\)/g)?.length ?? 0)) return { line: l, col: m.index + 1 };
    }
  }
  return null;
}

function replaceAt(f: AgentFile, at: { line: number; col: number }, from: string, to: string): Fix {
  const start = offsetOf(f, at.line, at.col);
  return { start, end: start + from.length, text: to };
}

export const unknownTool: Rule = {
  meta: {
    id: 'unknown-tool',
    category: 'structure',
    severity: 'warn',
    fixable: true,
    description: 'Tool names in `tools`, `allowed-tools` and `disallowedTools` must be spelled exactly.',
    rationale:
      'Tool names are case-sensitive and an unrecognized entry is skipped without a warning: `allowed-tools: bash` pre-approves nothing, and `disallowedTools: Write` with a typo denies nothing. A subagent whose `tools` list resolves to no tool fails to launch. Only names that are close to a built-in tool are reported, since MCP and plugin tools have their own names. `--fix` corrects the case.',
    example: '---\nname: reviewer\ndescription: Reviews diffs. Use after code changes.\ntools: read, Grep, Bassh\n---',
  },
  check({ project, report }) {
    for (const f of project.files) {
      const fields = TOOL_FIELDS[f.kind];
      const data = f.frontmatter?.data;
      if (!fields || !data) continue;
      for (const field of fields) {
        const v = data[field];
        const entries = typeof v === 'string' ? splitTools(v) : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').flatMap(splitTools) : [];
        const fieldLine = frontLine(f, field);
        for (const entry of entries) {
          const name = entry.replace(/\(.*$/s, '');
          if (!name || KNOWN_TOOLS.has(name) || name.startsWith('mcp__') || name.includes('*')) continue;
          const caseMatch = [...KNOWN_TOOLS].find((t) => t.toLowerCase() === name.toLowerCase());
          const guess = caseMatch ?? closest(name, BUILTIN_TOOLS);
          if (!guess) continue;
          const at = locate(f, fieldLine, name);
          report({
            file: f.path,
            line: at?.line ?? fieldLine,
            column: at?.col,
            message: caseMatch
              ? `Tool names are case-sensitive: \`${name}\` matches no tool, so this entry is ignored. Write \`${caseMatch}\`.`
              : `Unknown tool \`${name}\`; the entry is ignored. Did you mean \`${guess}\`?`,
            fix: caseMatch && at ? replaceAt(f, at, name, caseMatch) : undefined,
          });
        }
      }
    }
  },
};

const EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'];
const ENUMS: Partial<Record<FileKind, Record<string, string[]>>> = {
  skill: { effort: EFFORT, context: ['fork'], shell: ['bash', 'powershell'] },
  command: { effort: EFFORT, context: ['fork'], shell: ['bash', 'powershell'] },
  agent: {
    effort: EFFORT,
    permissionMode: ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions', 'plan', 'manual'],
    memory: ['user', 'project', 'local'],
    isolation: ['worktree'],
    color: ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'],
  },
};
const BOOLEANS: Partial<Record<FileKind, string[]>> = {
  skill: ['disable-model-invocation', 'user-invocable', 'background'],
  command: ['disable-model-invocation', 'user-invocable', 'background'],
  agent: ['background'],
  'cursor-rule': ['alwaysApply'],
};
const YAML11_BOOL: Record<string, boolean> = { yes: true, no: false, on: true, off: false, y: true, n: false };

const MODEL_ALIASES = ['sonnet', 'opus', 'haiku', 'fable', 'inherit', 'default', 'opusplan', 'best'];
const OTHER_VENDOR = /^(gpt-|o[1-9](-|$)|gemini|llama|mistral|mixtral|grok|deepseek|qwen|command-r)/i;

export const invalidFieldValue: Rule = {
  meta: {
    id: 'invalid-field-value',
    category: 'structure',
    severity: 'warn',
    fixable: true,
    description: 'Frontmatter values such as `model`, `effort`, `permissionMode` and booleans must be ones the agent accepts.',
    rationale:
      'A value Claude Code does not recognize is dropped: `effort: maximum` leaves the default effort, `permissionMode: acceptAll` leaves the default mode, `model: sonet` falls back to the session model. YAML 1.1 habits like `background: yes` are strings in YAML 1.2, not booleans. `--fix` corrects the case of enum values and turns yes/no into true/false.',
    example: '---\nname: reviewer\ndescription: Reviews diffs. Use after code changes.\nmodel: sonet\npermissionMode: acceptAll\n---',
  },
  check({ project, report }) {
    for (const f of project.files) {
      const data = f.frontmatter?.data;
      if (!data) continue;
      const fixValue = (key: string, from: string, to: string) => {
        const at = locate(f, frontLine(f, key), from);
        return at && at.line === frontLine(f, key) ? replaceAt(f, at, from, to) : undefined;
      };
      for (const [key, allowed] of Object.entries(ENUMS[f.kind] ?? {})) {
        const v = data[key];
        if (typeof v !== 'string' || allowed.includes(v)) continue;
        const caseMatch = allowed.find((a) => a.toLowerCase() === v.toLowerCase());
        const guess = caseMatch ?? closest(v, allowed);
        report({
          file: f.path,
          line: frontLine(f, key),
          message: `\`${key}: ${v}\` is not a valid value, so it is ignored. Use ${guess ? `\`${guess}\`` : `one of ${allowed.map((a) => `\`${a}\``).join(', ')}`}.`,
          fix: caseMatch ? fixValue(key, v, caseMatch) : undefined,
        });
      }
      for (const key of BOOLEANS[f.kind] ?? []) {
        const v = data[key];
        if (typeof v !== 'string' || v === 'true' || v === 'false') continue;
        const b = YAML11_BOOL[v.toLowerCase()];
        report({
          file: f.path,
          line: frontLine(f, key),
          message: `\`${key}: ${v}\` is a string, not a boolean, so it is ignored. Write \`${key}: ${b ?? 'true'}\`${b === undefined ? ' or `false`' : ''}.`,
          fix: b !== undefined ? fixValue(key, v, String(b)) : undefined,
        });
      }
      const model = data['model'];
      if ((f.kind === 'agent' || f.kind === 'skill' || f.kind === 'command') && typeof model === 'string') {
        const base = model.replace(/\[1m\]$/i, '');
        if (MODEL_ALIASES.includes(base) || /^claude-|anthropic|[:/@]|^arn:/i.test(base)) continue;
        const caseMatch = MODEL_ALIASES.find((a) => a === base.toLowerCase());
        const guess = caseMatch ?? closest(base, MODEL_ALIASES);
        if (guess) {
          report({
            file: f.path,
            line: frontLine(f, 'model'),
            message: `\`model: ${model}\` is not a model alias Claude Code knows, so it falls back to the default model. Did you mean \`${guess}\`?`,
            fix: caseMatch ? fixValue('model', base, caseMatch) : undefined,
          });
        } else if (OTHER_VENDOR.test(base)) {
          report({
            file: f.path,
            line: frontLine(f, 'model'),
            severity: 'info',
            message: `\`model: ${model}\` is not a Claude model. Claude Code accepts \`sonnet\`, \`opus\`, \`haiku\`, \`fable\`, \`inherit\` or a full Claude model ID; other models only work through a gateway that maps them.`,
          });
        }
      }
    }
  },
};
