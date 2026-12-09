// Rules for agent configuration: Claude Code settings (permissions, hooks) and plugin hooks, and the MCP servers of every tool.
import { posix } from 'node:path';
import { CONFIG_KINDS, isObject, isToml } from '../configfile.ts';
import {
  BUILTIN_TOOLS,
  CODEX_ENUMS,
  CODEX_KEYS,
  CODEX_PROJECT_DENYLIST,
  COMMAND_SETTINGS,
  DEPRECATED_SETTINGS,
  GEMINI_COMMAND_KEYS,
  GEMINI_SETTINGS,
  GLOBAL_CONFIG_KEYS,
  HOOK_EVENTS,
  HOOK_TYPES,
  KNOWN_TOOLS,
  MCP_TYPES,
  PERMISSION_MODES,
  PERMISSIONS_KEYS,
  SETTINGS_KEYS,
  TOOL_EVENTS,
} from '../data/vendors.ts';
import { closest } from '../text.ts';
import type { ConfigContext, ConfigFile, ConfigKind, Project, Rule } from '../types.ts';
import { GENERATED } from './references.ts';

type Report = ConfigContext['report'];
type Path = (string | number)[];

const at = (config: ConfigFile, path: Path) => config.locate(path);
const sameCase = (name: string, list: readonly string[]) => list.find((x) => x.toLowerCase() === name.toLowerCase() && x !== name);

export const configSyntax: Rule = {
  meta: {
    id: 'config-syntax',
    category: 'config',
    severity: 'error',
    description: 'Settings, MCP and plugin hook files must be valid JSON (or TOML, for Codex).',
    rationale:
      'Claude Code, Cursor, VS Code and Gemini CLI read these files as JSON, and Codex reads `.codex/config.toml` as TOML. A missing comma or an extra bracket makes the tool skip the whole file, so every permission, hook and MCP server in it silently stops applying.',
    example: '{ "permissions": { "allow": ["Read"] } "model": "opus" }',
  },
  checkConfig({ config, report }) {
    if (!config.error) return;
    report({
      line: config.error.line,
      column: config.error.column,
      message: `This file is not valid ${isToml(config.kind) ? 'TOML' : 'JSON'} (${config.error.message}). ${CONFIG_KINDS[config.kind].tool} ignores the whole file until it parses.`,
    });
  },
};

/** Paths a hook command runs, resolved against the project or plugin, when they can be checked. */
function scriptPaths(command: string, config: ConfigFile): { written: string; path: string }[] {
  const out: { written: string; path: string }[] = [];
  for (const token of command.split(/[\s;&|()]+/)) {
    const t = token.replace(/["']/g, '');
    let rest: string | undefined;
    let base = config.baseDir;
    const env = /^\$\{?(CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_ROOT)\}?\/(.+)$/.exec(t);
    if (env) {
      if (env[1] === 'CLAUDE_PLUGIN_ROOT' && config.kind !== 'plugin-hooks') continue;
      // Plugin hooks run in the user's project, so CLAUDE_PROJECT_DIR is not the plugin's folder.
      if (env[1] === 'CLAUDE_PROJECT_DIR' && config.kind === 'plugin-hooks') continue;
      rest = env[2];
    } else if (/^(?:\.\/|\.claude\/)/.test(t) && config.kind !== 'plugin-hooks') {
      rest = t.replace(/^\.\//, '');
    }
    if (!rest || /[$*?~{}<>]/.test(rest)) continue;
    if (GENERATED.has(rest.split('/')[0]!)) continue;
    base = base || '.';
    out.push({ written: rest, path: posix.normalize(posix.join(base, rest)) });
  }
  return out;
}

function checkMatcher(event: string, matcher: unknown, path: Path, config: ConfigFile, report: Report) {
  if (matcher === undefined || matcher === '' || matcher === '*') return;
  const pos = at(config, path);
  if (typeof matcher !== 'string') {
    report({ ...pos, message: 'A hook `matcher` must be a string, such as "Bash" or "Edit|Write".' });
    return;
  }
  const exact = event === 'FileChanged' || event === 'StopFailure' ? /^[\w|]+$/ : /^[\w\- ,|]+$/;
  if (!exact.test(matcher)) {
    try {
      new RegExp(matcher);
    } catch (e) {
      report({ ...pos, message: `Matcher \`${matcher}\` is not a valid regular expression (${(e as Error).message}), so this hook never runs.` });
    }
    return;
  }
  if (!TOOL_EVENTS.has(event)) return;
  for (const name of matcher.split(/[|,]/).map((s) => s.trim()).filter(Boolean)) {
    if (KNOWN_TOOLS.has(name) || name.startsWith('mcp__')) continue;
    const caseMatch = sameCase(name, [...KNOWN_TOOLS]);
    if (caseMatch) {
      report({ ...pos, message: `Matcher \`${name}\` matches no tool: tool names are case-sensitive. Use \`${caseMatch}\`.` });
      continue;
    }
    const guess = closest(name, BUILTIN_TOOLS);
    if (guess) report({ ...pos, severity: 'warn', message: `Matcher \`${name}\` is not a built-in tool. Did you mean \`${guess}\`?` });
  }
}

function checkHooks(hooks: unknown, base: Path, config: ConfigFile, project: Project, report: Report) {
  if (hooks === undefined) return;
  if (!isObject(hooks)) {
    report({ ...at(config, base), message: '`hooks` must be an object keyed by event name, such as { "PreToolUse": [...] }.' });
    return;
  }
  for (const [event, groups] of Object.entries(hooks)) {
    const path = [...base, event];
    if (!HOOK_EVENTS.includes(event)) {
      const caseMatch = sameCase(event, HOOK_EVENTS);
      if (caseMatch) {
        report({ ...at(config, path), message: `Unknown hook event \`${event}\`: event names are case-sensitive. Use \`${caseMatch}\`, or these hooks never run.` });
      } else {
        const guess = closest(event, HOOK_EVENTS);
        report({ ...at(config, path), severity: 'warn', message: `\`${event}\` is not a hook event agentcop knows${guess ? ` (did you mean \`${guess}\`?)` : ''}. Claude Code runs no hooks under names it does not know.` });
      }
      continue;
    }
    if (!Array.isArray(groups)) {
      report({ ...at(config, path), message: `\`${event}\` must be a list of { "matcher", "hooks" } groups.` });
      continue;
    }
    groups.forEach((group, gi) => {
      const gpath = [...path, gi];
      if (!isObject(group)) {
        report({ ...at(config, gpath), message: `Each \`${event}\` entry must be an object with a \`hooks\` array.` });
        return;
      }
      checkMatcher(event, group['matcher'], [...gpath, 'matcher'], config, report);
      const handlers = group['hooks'];
      if (!Array.isArray(handlers)) {
        const direct = 'command' in group || 'type' in group;
        report({
          ...at(config, gpath),
          message: direct
            ? 'This entry has its command directly in the group. Put it inside a `hooks` array: { "matcher": "...", "hooks": [{ "type": "command", "command": "..." }] }.'
            : 'This entry has no `hooks` array, so it runs nothing.',
        });
        return;
      }
      handlers.forEach((h, hi) => checkHandler(h, [...gpath, 'hooks', hi], config, project, report));
    });
  }
}

function checkHandler(h: unknown, path: Path, config: ConfigFile, project: Project, report: Report) {
  if (!isObject(h)) {
    report({ ...at(config, path), message: 'Each hook must be an object such as { "type": "command", "command": "..." }.' });
    return;
  }
  const type = h['type'];
  if (typeof type !== 'string' || !HOOK_TYPES.includes(type)) {
    const guess = typeof type === 'string' ? closest(type, HOOK_TYPES) : undefined;
    const hint = guess ?? ('command' in h ? 'command' : undefined);
    report({
      ...at(config, [...path, 'type']),
      message: `${typeof type === 'string' ? `Hook type \`${type}\` is not one Claude Code knows` : 'This hook has no `type`'}${hint ? `; use \`${hint}\`` : ''}. Types are ${HOOK_TYPES.map((t) => `\`${t}\``).join(', ')}.`,
    });
    return;
  }
  const field = { command: 'command', http: 'url', prompt: 'prompt', agent: 'prompt' }[type];
  if (field && (typeof h[field] !== 'string' || (h[field] as string).trim() === '')) {
    report({ ...at(config, path), message: `This \`${type}\` hook has no \`${field}\`, so it does nothing.` });
    return;
  }
  if (type !== 'command') return;
  for (const s of scriptPaths(h['command'] as string, config)) {
    if (project.exists(s.path)) continue;
    report({ ...at(config, [...path, 'command']), message: `Hook script \`${s.written}\` does not exist${config.baseDir ? ` in \`${config.baseDir}\`` : ''}, so this hook fails every time it runs.` });
  }
}

export const hookConfig: Rule = {
  meta: {
    id: 'hook-config',
    category: 'config',
    severity: 'error',
    description: 'Hooks must use real event names, the nested `hooks` format, valid matchers and scripts that exist.',
    rationale:
      'Claude Code skips hooks it cannot make sense of without saying so: an event name in the wrong case, a command written straight into the matcher group, a matcher like `bash` (tool names are case-sensitive), or a script path that does not exist. A hook meant to block a dangerous command or run the formatter then never runs. Each event maps to a list of `{ "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "..." }] }` groups.',
    example: '{ "hooks": { "preToolUse": [{ "matcher": "bash", "type": "command", "command": ".claude/hooks/guard.sh" }] } }',
    configKinds: ['settings', 'plugin-hooks'],
  },
  checkConfig({ config, project, report }) {
    if (!isObject(config.data)) return;
    checkHooks(config.data['hooks'], ['hooks'], config, project, report);
  },
};

/** Tools whose path rules Claude Code never matches, and the tool whose rules it checks instead. */
const PATH_RULE_TOOL: Record<string, string> = { Write: 'Edit', NotebookEdit: 'Edit', MultiEdit: 'Edit', Glob: 'Read', Grep: 'Read' };
/** The main field of each tool, which a `Tool(param:value)` rule cannot match. */
const MAIN_FIELD: Record<string, string> = { Bash: 'command', PowerShell: 'command', Read: 'file_path', Edit: 'file_path', Write: 'file_path', Grep: 'path', Glob: 'path', NotebookEdit: 'notebook_path', WebFetch: 'url' };
/** A rule written the way Claude Code compares it: `Bash(*)` is `Bash`, and a trailing `:*` is ` *`. */
const normalizeRule = (rule: string) => rule.trim().replace(/^([\w-]+)\(\s*\*\s*\)$/, '$1').replace(/:\*\)$/, ' *)');

export const permissionRule: Rule = {
  meta: {
    id: 'permission-rule',
    category: 'config',
    severity: 'warn',
    description: 'Permission rules must name real tools in a form Claude Code matches, must not be overruled by another list, and shared settings should not allow everything.',
    rationale:
      'Permission rules match tool names exactly, so `bash(npm test)` never matches the `Bash` tool: an allow rule that does nothing is a nuisance, and a deny rule that does nothing protects nothing. Some rules look right but never match: Claude Code checks paths only against `Edit(...)` and `Read(...)` rules, so `Write(docs/**)` or `Grep(secrets/**)` does nothing; it skips any `mcp__` rule with parentheses; and it ignores a rule on a tool\'s main field such as `Bash(command:rm *)`. Lists are checked in the order deny, ask, allow, so an allow rule that is also denied, or that a deny of the whole tool covers, never applies. In `.claude/settings.json`, which everyone who clones the repo gets, allowing all of `Bash` turns off the prompts for everyone; allow specific commands there, and keep broad grants in `.claude/settings.local.json`. `defaultMode` `auto` and `bypassPermissions` have no effect in project or local settings (older versions honoured `bypassPermissions` there, for everyone who cloned the repo).',
    example: '{ "permissions": { "allow": ["Bash", "Bash(git push *)"], "deny": ["read(./.env)", "Bash(git push *)", "Grep(secrets/**)"] } }',
    configKinds: ['settings'],
  },
  checkConfig({ config, report }) {
    if (!isObject(config.data)) return;
    const perms = config.data['permissions'];
    if (!isObject(perms)) return;
    const entries: Record<'allow' | 'ask' | 'deny', { rule: string; norm: string; i: number }[]> = { allow: [], ask: [], deny: [] };
    for (const list of ['allow', 'ask', 'deny'] as const) {
      const rules = perms[list];
      if (!Array.isArray(rules)) continue;
      rules.forEach((rule, i) => {
        if (typeof rule !== 'string') return;
        entries[list].push({ rule, norm: normalizeRule(rule), i });
        const pos = at(config, ['permissions', list, i]);
        const name = /^([^(]*)/.exec(rule)![1]!.trim();
        if (config.shared && list === 'allow' && /^Bash(?:\((?:\*|:\*|\*\*)\))?$/.test(rule.trim())) {
          report({ ...pos, message: `\`${rule}\` in \`allow\` lets Claude run any shell command without asking, for everyone who uses this repo. Allow specific commands, such as \`Bash(npm test)\`, or move this to \`.claude/settings.local.json\`.` });
          return;
        }
        if (name.startsWith('mcp__') && rule.includes('(')) {
          report({ ...pos, message: `Claude Code skips \`mcp__\` rules with parentheses when it loads settings, so \`${rule}\` does nothing. Name the tool without a specifier, such as \`${name}\`.` });
          return;
        }
        const spec = /^[^(]*\((.*)\)\s*$/.exec(rule)?.[1]?.trim();
        if (spec !== undefined && KNOWN_TOOLS.has(name)) {
          const instead = PATH_RULE_TOOL[name];
          if (instead && spec !== '*' && spec !== '') {
            report({
              ...pos,
              severity: list === 'deny' ? 'error' : 'warn',
              message: `\`${rule}\` never matches: Claude Code checks paths only against \`Edit(...)\` and \`Read(...)\` rules${list === 'deny' ? ', so this deny rule protects nothing' : ''}. Use \`${instead}(${spec})\`.`,
            });
            return;
          }
          const field = MAIN_FIELD[name];
          if (field && spec.startsWith(`${field}:`)) {
            report({ ...pos, message: `Claude Code ignores \`${rule}\`: a rule can't match a tool's main field (\`${field}\`) by name. Write the pattern on its own, such as \`${name}(${spec.slice(field.length + 1).trim()})\`.` });
            return;
          }
        }
        if (!name || KNOWN_TOOLS.has(name) || name.startsWith('mcp__') || name.includes('*')) return;
        const caseMatch = sameCase(name, [...KNOWN_TOOLS]);
        if (caseMatch) {
          report({
            ...pos,
            severity: list === 'deny' ? 'error' : 'warn',
            message: `\`${rule}\` names the tool \`${name}\`, but tool names are case-sensitive, so it never matches${list === 'deny' ? ' and this deny rule protects nothing' : ''}. Use \`${caseMatch}\`.`,
          });
          return;
        }
        const guess = closest(name, BUILTIN_TOOLS);
        if (guess) report({ ...pos, message: `\`${name}\` in \`${rule}\` is not a built-in tool. Did you mean \`${guess}\`?` });
      });
    }
    // Deny is checked before ask, and ask before allow: the first match wins.
    const overruled = (list: 'allow' | 'ask', by: 'ask' | 'deny') => {
      for (const e of entries[list]) {
        const tool = /^[^(]*/.exec(e.norm)![0];
        const hit = entries[by].find((d) => d.norm === e.norm || (d.norm === tool && e.norm !== tool));
        if (!hit) continue;
        const effect = by === 'deny' ? (list === 'allow' ? 'it never applies' : 'Claude never asks') : 'Claude still asks';
        const why = hit.norm === e.norm ? `\`${hit.rule}\` is also in \`${by}\`` : `\`${hit.rule}\` in \`${by}\` covers every use of \`${tool}\``;
        report({ ...at(config, ['permissions', list, e.i]), message: `${why}, which is checked first, so ${effect}. Remove one of them.` });
      }
    };
    overruled('allow', 'deny');
    overruled('ask', 'deny');
    overruled('allow', 'ask');
    const mode = perms['defaultMode'];
    if (typeof mode === 'string') {
      const pos = at(config, ['permissions', 'defaultMode']);
      if (!PERMISSION_MODES.includes(mode)) {
        const guess = closest(mode, PERMISSION_MODES) ?? sameCase(mode, PERMISSION_MODES);
        report({ ...pos, severity: 'error', message: `\`defaultMode\` \`${mode}\` is not a permission mode${guess ? `; did you mean \`${guess}\`?` : '.'} Modes are ${PERMISSION_MODES.map((m) => `\`${m}\``).join(', ')}.` });
      } else if (mode === 'bypassPermissions' || mode === 'auto') {
        report({
          ...pos,
          message: `\`defaultMode: ${mode}\` has no effect in project or local settings. Set it in \`~/.claude/settings.json\`, or start Claude Code with \`--permission-mode ${mode}\`.${mode === 'bypassPermissions' && config.shared ? ' Versions before 2.1.257 did honour it here, which skips every prompt for everyone who uses this repo.' : ''}`,
        });
      }
    }
  },
};

const SCRIPT_ARG = /^(?:\.{0,2}\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:[cm]?[jt]s|py|sh|rb|php|go|jar)$/;

/** How each tool's MCP config is laid out. */
interface McpDialect {
  /** The key that holds the servers. */
  key: string;
  /** Keys people put servers under by mistake, usually copied from another tool. */
  wrongKeys: string[];
  /** Transports accepted in `type`, or null when the tool has no `type` field. */
  types: readonly string[] | null;
  /** Keys that hold a remote server's address. */
  urlKeys: string[];
  /** Variables written in the form `${prefix:...}` that the tool does not expand. */
  foreignVars: ('env' | 'input' | 'workspaceFolder')[];
}

const EDITOR_TYPES = ['stdio', 'http', 'sse'];
const MCP_DIALECTS: Partial<Record<ConfigKind, McpDialect>> = {
  mcp: { key: 'mcpServers', wrongKeys: ['servers', 'mcp_servers'], types: MCP_TYPES, urlKeys: ['url'], foreignVars: ['env', 'input', 'workspaceFolder'] },
  'cursor-mcp': { key: 'mcpServers', wrongKeys: ['servers', 'mcp_servers'], types: EDITOR_TYPES, urlKeys: ['url'], foreignVars: ['input'] },
  'vscode-mcp': { key: 'servers', wrongKeys: ['mcpServers', 'mcp_servers'], types: EDITOR_TYPES, urlKeys: ['url'], foreignVars: [] },
  'gemini-settings': { key: 'mcpServers', wrongKeys: ['servers', 'mcp_servers'], types: null, urlKeys: ['url', 'httpUrl'], foreignVars: ['env', 'input', 'workspaceFolder'] },
  'codex-config': { key: 'mcp_servers', wrongKeys: ['mcpServers', 'servers'], types: null, urlKeys: ['url'], foreignVars: [] },
};

/** Every string in a server entry, with its path, for checking variables. */
function* strings(v: unknown, path: Path): Generator<[Path, string]> {
  if (typeof v === 'string') yield [path, v];
  else if (Array.isArray(v)) for (const [i, x] of v.entries()) yield* strings(x, [...path, i]);
  else if (isObject(v)) for (const [k, x] of Object.entries(v)) yield* strings(x, [...path, k]);
}

const or = (keys: string[]) => keys.map((k, i) => `${i === 0 ? '' : i === keys.length - 1 ? (keys.length > 2 ? ', or ' : ' or ') : ', '}\`${k}\``).join('');
const list = (keys: readonly string[]) => keys.map((k) => `\`${k}\``).join(', ');

function checkVariables(config: ConfigFile, d: McpDialect, tool: string, server: unknown, path: Path, inputs: Set<string> | null, report: Report) {
  for (const [p, s] of strings(server, path)) {
    for (const m of s.matchAll(/\$\{(env|input|workspaceFolder)(?::([^}]*))?\}/g)) {
      const [written, prefix, name = ''] = m as unknown as [string, 'env' | 'input' | 'workspaceFolder', string?];
      const pos = at(config, p);
      if (prefix === 'input' && inputs) {
        if (!inputs.has(name)) report({ ...pos, message: `\`${written}\` refers to no input with id \`${name}\`, so VS Code cannot start the server. Add it to \`inputs\`, or fix the id.` });
      } else if (d.foreignVars.includes(prefix)) {
        const hint =
          prefix === 'env' ? `${tool} expands \`\${${name}}\`, not \`${written}\`.` : prefix === 'input' ? `\`${written}\` is VS Code syntax; ${tool} leaves it as text. Use an environment variable instead.` : `\`${written}\` is Cursor and VS Code syntax; ${tool} leaves it as text. Use a path relative to the project.`;
        report({ ...pos, severity: 'warn', message: hint });
      }
    }
  }
}

export const mcpServer: Rule = {
  meta: {
    id: 'mcp-server',
    category: 'config',
    severity: 'error',
    description: 'MCP servers need a command or a URL, a supported transport, variables the tool expands and scripts that exist.',
    rationale:
      'Claude Code, Cursor, VS Code, Gemini CLI and Codex start the servers in a repo\'s MCP config for everyone who opens it. A server with no `command` (stdio) or URL cannot start. Each tool reads servers from one key (`mcpServers`, or `servers` in VS Code, or `mcp_servers` in Codex), so servers copied from another tool\'s file are not read at all. Variables are written differently in each tool (`${VAR}` in Claude Code, `${env:VAR}` and `${input:id}` in VS Code), and one the tool does not expand reaches the server as literal text. A server script that is not in the repo fails on every start. The SSE transport is deprecated: use `"type": "http"` where the server supports it.',
    example: '{ "mcpServers": { "db": { "args": ["server.js"] }, "gh": { "command": "npx", "env": { "TOKEN": "${env:GITHUB_TOKEN}" } } } }',
    configKinds: ['mcp', 'cursor-mcp', 'vscode-mcp', 'gemini-settings', 'codex-config'],
  },
  checkConfig({ config, project, report }) {
    const d = MCP_DIALECTS[config.kind];
    const data = config.data;
    if (!d || !isObject(data)) return;
    const tool = CONFIG_KINDS[config.kind].tool;
    const servers = data[d.key];
    if (servers === undefined) {
      const wrong = d.wrongKeys.find((k) => isObject(data[k]));
      if (wrong) {
        const vscode = config.kind === 'vscode-mcp' ? ` VS Code reads servers from \`servers\`; \`${wrong}\` is the format of ${wrong === 'mcp_servers' ? 'Codex' : '`.mcp.json` and Cursor'}.` : ` ${tool} reads servers only from \`${d.key}\`.`;
        report({ ...at(config, [wrong]), message: `Servers under \`${wrong}\` are not read.${vscode} Rename the key to \`${d.key}\`.` });
        return;
      }
      // Gemini CLI and Codex settings hold much more than servers.
      if (config.kind === 'gemini-settings' || config.kind === 'codex-config') return;
      for (const [name, v] of Object.entries(data)) {
        if (isObject(v) && ('command' in v || 'url' in v)) {
          report({ ...at(config, [name]), message: `\`${name}\` looks like an MCP server, but ${tool} reads servers only from \`${d.key}\`. Move it inside { "${d.key}": { ... } }.` });
        }
      }
      return;
    }
    if (!isObject(servers)) {
      report({ ...at(config, [d.key]), message: `\`${d.key}\` must be ${config.kind === 'codex-config' ? 'a table of tables, one per server' : 'an object keyed by server name'}.` });
      return;
    }
    const inputs =
      config.kind === 'vscode-mcp' ? new Set((Array.isArray(data['inputs']) ? data['inputs'] : []).map((i) => (isObject(i) && typeof i['id'] === 'string' ? i['id'] : '')).filter(Boolean)) : null;
    for (const [name, s] of Object.entries(servers)) {
      const path: Path = [d.key, name];
      const pos = at(config, path);
      if (!isObject(s)) {
        report({ ...pos, message: `Server \`${name}\` must be an object with a \`command\` or ${or(d.urlKeys)}.` });
        continue;
      }
      const type = s['type'];
      if (d.types && type !== undefined && (typeof type !== 'string' || !d.types.includes(type))) {
        report({ ...at(config, [...path, 'type']), severity: 'warn', message: `Server \`${name}\` has transport \`${String(type)}\`; ${tool} supports ${list(d.types)}.` });
        continue;
      }
      const hasCommand = 'command' in s;
      const url = d.urlKeys.find((k) => k in s);
      let transport: string;
      if (!d.types) {
        if (hasCommand && url && config.kind === 'codex-config') {
          report({ ...pos, message: `Server \`${name}\` has both \`command\` and \`url\`; Codex accepts one or the other and rejects the entry.` });
          continue;
        }
        if (!hasCommand && !url) {
          report({ ...pos, message: `Server \`${name}\` has no \`command\`${d.urlKeys.length > 1 ? ', ' : ' or '}${or(d.urlKeys)}, so ${tool} cannot start it.` });
          continue;
        }
        transport = hasCommand ? 'stdio' : 'http';
      } else {
        transport = typeof type === 'string' ? type : typeof s['url'] === 'string' && !hasCommand ? 'http' : 'stdio';
      }
      checkVariables(config, d, tool, s, path, inputs, report);
      if (transport === 'stdio') {
        if (typeof s['command'] !== 'string' || !s['command'].trim()) {
          report({ ...pos, message: `Server \`${name}\` has no \`command\`, so ${tool} cannot start it.` });
          continue;
        }
        if (s['args'] !== undefined && !Array.isArray(s['args'])) report({ ...at(config, [...path, 'args']), message: `\`args\` of server \`${name}\` must be a list of strings.` });
        if (s['env'] !== undefined && !isObject(s['env'])) report({ ...at(config, [...path, 'env']), message: `\`env\` of server \`${name}\` must be ${config.kind === 'codex-config' ? 'a table' : 'an object'}.` });
        // A server run in another folder resolves its scripts from there.
        const cwd = typeof s['cwd'] === 'string' ? s['cwd'].replace(/^\$\{workspaceFolder\}\/?/, '') : '';
        if (/[$~{]/.test(cwd) || posix.isAbsolute(cwd)) continue;
        const base = posix.join(config.baseDir || '.', cwd);
        const candidates = [s['command'], ...(Array.isArray(s['args']) ? s['args'] : [])].filter((a): a is string => typeof a === 'string');
        for (const arg of candidates) {
          const rooted = /^\$\{(CLAUDE_PLUGIN_ROOT|workspaceFolder)\}\/(.+)$/.exec(arg);
          if (rooted && (rooted[1] === 'CLAUDE_PLUGIN_ROOT') !== (config.kind === 'mcp')) continue;
          const rel = rooted ? rooted[2]! : arg;
          if (arg.startsWith('-') || /[$*{}]/.test(rel) || !SCRIPT_ARG.test(rel) || (!rel.includes('/') && !rooted)) continue;
          if (rel.startsWith('../') || GENERATED.has(rel.replace(/^\.\//, '').split('/')[0]!)) continue;
          if (project.exists(posix.join(rooted ? config.baseDir || '.' : base, rel))) continue;
          report({ ...pos, severity: 'warn', message: `\`${arg}\` does not exist${config.baseDir ? ` in \`${config.baseDir}\`` : ''}, so server \`${name}\` fails to start.` });
        }
      } else {
        const address = url ? s[url] : undefined;
        if (typeof address !== 'string' || !address.trim()) {
          report({ ...pos, message: `Server \`${name}\` has no ${or(d.urlKeys)}, so ${tool} cannot connect to it.` });
          continue;
        }
        if (transport === 'sse') {
          report({ ...at(config, [...path, 'type']), severity: 'warn', message: `Server \`${name}\` uses the SSE transport, which is deprecated. Use \`"type": "http"\` if the server supports it.` });
        }
      }
    }
  },
};

/** The line of the first occurrence of `needle` in the file, or the fallback. */
function lineOf(config: ConfigFile, needle: string, fallback: { line: number; column: number }): { line: number; column: number } {
  const i = config.lines.findIndex((l) => l.includes(needle));
  return i < 0 ? fallback : { line: i + 1, column: config.lines[i]!.indexOf(needle) + 1 };
}

/** Each `!{...}` and `@{...}` in a Gemini CLI prompt, with its content, or `unclosed` when its braces never balance. */
export function injections(prompt: string): { kind: '!' | '@'; start: number; content?: string; unclosed?: boolean }[] {
  const out: { kind: '!' | '@'; start: number; content?: string; unclosed?: boolean }[] = [];
  const re = /([!@])\{/g;
  for (let m = re.exec(prompt); m; m = re.exec(prompt)) {
    let depth = 1;
    let i = m.index + 2;
    for (; i < prompt.length && depth > 0; i++) {
      if (prompt[i] === '{') depth++;
      else if (prompt[i] === '}') depth--;
    }
    if (depth > 0) {
      out.push({ kind: m[1] as '!' | '@', start: m.index, unclosed: true });
      break;
    }
    out.push({ kind: m[1] as '!' | '@', start: m.index, content: prompt.slice(m.index + 2, i - 1) });
    re.lastIndex = i;
  }
  return out;
}

export const geminiCommand: Rule = {
  meta: {
    id: 'gemini-command',
    category: 'config',
    severity: 'error',
    description: 'A Gemini CLI custom command needs a `prompt`, balanced `!{...}` and `@{...}` blocks, and files that exist.',
    rationale:
      'Gemini CLI reads custom commands from `.gemini/commands/**/*.toml`. A file without a string `prompt` is skipped with only a log line, so the command never appears. Other keys than `prompt` and `description` are dropped silently, which hides typos. A `!{...}` shell block or `@{...}` file block whose braces do not balance makes the command fail every time it runs, and an `@{path}` to a file that is not in the repo has nothing to include.',
    example: 'description = "Review staged changes"\nprompt = "Review this diff: !{git diff --staged"',
    configKinds: ['gemini-command'],
  },
  checkConfig({ config, project, report }) {
    const data = config.data;
    if (!isObject(data)) return;
    for (const key of Object.keys(data)) {
      if (GEMINI_COMMAND_KEYS.includes(key)) continue;
      const guess = closest(key, GEMINI_COMMAND_KEYS) ?? sameCase(key, GEMINI_COMMAND_KEYS);
      report({ ...at(config, [key]), severity: 'warn', message: `Gemini CLI ignores \`${key}\` in a command file; only \`prompt\` and \`description\` are read.${guess ? ` Did you mean \`${guess}\`?` : ''}` });
    }
    const prompt = data['prompt'];
    if (typeof prompt !== 'string') {
      report({
        ...(prompt === undefined ? { line: 1, column: 1 } : at(config, ['prompt'])),
        message: prompt === undefined ? 'This command has no `prompt`, so Gemini CLI skips the file and the command does not exist. Add `prompt = "..."`.' : '`prompt` must be a string, or Gemini CLI skips the file.',
      });
      return;
    }
    const where = at(config, ['prompt']);
    for (const inj of injections(prompt)) {
      const snippet = prompt.slice(inj.start, inj.start + 12).split('\n')[0]!;
      if (inj.unclosed) {
        report({ ...lineOf(config, snippet, where), message: `\`${inj.kind}{\` is never closed: its braces don't balance, so the command fails every time it runs. Close it with \`}\`, or move the shell command into a script.` });
        continue;
      }
      if (inj.kind !== '@') continue;
      const path = inj.content!.trim();
      // Placeholders, globs, absolute and home paths can't be checked.
      if (!path || /[{}$*?~<>]|^\/|^[A-Za-z]:|^\.\.(?:\/|$)/.test(path) || GENERATED.has(path.split('/')[0]!)) continue;
      if (project.exists(posix.join(config.baseDir || '.', path))) continue;
      report({ ...lineOf(config, `@{${inj.content}}`, where), severity: 'warn', message: `\`@{${path}}\` does not exist${config.baseDir ? ` in \`${config.baseDir}\`` : ''}, so the command has nothing to include. Fix the path, or remove the block.` });
    }
  },
};

/** Report each key of `obj` that is not in `known`: a warning with the key meant, or an info note. */
function unknownKeys(obj: Record<string, unknown>, known: readonly string[], path: Path, config: ConfigFile, report: Report, what: (key: string) => string, ignored: string) {
  for (const key of Object.keys(obj)) {
    if (known.includes(key) || key === '$schema') continue;
    const guess = sameCase(key, known) ?? closest(key, known);
    report({
      ...at(config, [...path, key]),
      severity: guess ? 'warn' : 'info',
      message: guess ? `${what(key)}; ${ignored} Did you mean \`${guess}\`?` : `${what(key)}. If it is a typo, fix it: ${ignored}`,
    });
  }
}

export const unknownSetting: Rule = {
  meta: {
    id: 'unknown-setting',
    category: 'config',
    severity: 'warn',
    description: 'Settings keys must be ones the tool reads: no typos, no keys that belong in another file, no settings that were replaced.',
    rationale:
      'Claude Code, Codex and Gemini CLI skip settings they do not recognize, so `permisions` or `enableAllProjectMcpServer` silently does nothing. A key with a close match to a real one is a warning; any other unknown key is an info note, since a newer version of the tool may have added it. Some keys are real but in the wrong place: Claude Code reads `autoConnectIde` and its other global options only from `~/.claude.json`, Codex ignores `model_provider`, `notify`, `profile` and a few others in a project\'s `.codex/config.toml`, and Gemini CLI no longer reads the old flat format (`theme` is now `ui.theme`). Settings that still work but were replaced, such as `includeCoAuthoredBy`, get an info note naming the replacement.',
    example: '{ "permisions": { "allow": ["Read"] }, "autoConnectIde": true }',
    configKinds: ['settings', 'codex-config', 'gemini-settings'],
  },
  checkConfig({ config, report }) {
    const data = config.data;
    if (!isObject(data)) return;
    if (config.kind === 'settings') {
      const known = SETTINGS_KEYS.filter((k) => !Object.hasOwn(DEPRECATED_SETTINGS, k));
      for (const key of Object.keys(data)) {
        const pos = at(config, [key]);
        if (Object.hasOwn(DEPRECATED_SETTINGS, key)) {
          const instead = DEPRECATED_SETTINGS[key];
          report({ ...pos, severity: 'info', message: instead ? `\`${key}\` is deprecated; use ${instead} instead.` : `\`${key}\` no longer does anything; remove it.` });
        } else if (GLOBAL_CONFIG_KEYS.includes(key)) {
          report({ ...pos, message: `\`${key}\` belongs in \`~/.claude.json\`; Claude Code ignores it in settings files.` });
        }
      }
      const rest = Object.fromEntries(Object.entries(data).filter(([k]) => !Object.hasOwn(DEPRECATED_SETTINGS, k) && !GLOBAL_CONFIG_KEYS.includes(k)));
      unknownKeys(rest, known, [], config, report, (k) => `\`${k}\` is not a Claude Code setting`, 'Claude Code ignores keys it does not know.');
      if (isObject(data['permissions'])) unknownKeys(data['permissions'], PERMISSIONS_KEYS, ['permissions'], config, report, (k) => `\`permissions.${k}\` is not a permissions setting`, 'Claude Code ignores keys it does not know.');
      return;
    }
    if (config.kind === 'codex-config') {
      for (const key of Object.keys(data)) {
        if (CODEX_PROJECT_DENYLIST.includes(key)) {
          report({ ...at(config, [key]), message: `Codex ignores \`${key}\` in a project's \`.codex/config.toml\` (it warns and drops it). Set it in \`~/.codex/config.toml\` instead.` });
        }
      }
      unknownKeys(data, CODEX_KEYS, [], config, report, (k) => `\`${k}\` is not a Codex setting`, 'Codex ignores keys it does not know, with a warning at startup.');
      return;
    }
    // Gemini CLI: a flat key that is now inside a section, a typo, or a key in a section it doesn't have.
    const sections = Object.entries(GEMINI_SETTINGS).filter((e): e is [string, string[]] => e[1] !== null);
    for (const key of Object.keys(data)) {
      if (Object.hasOwn(GEMINI_SETTINGS, key)) continue;
      const home = sections.find(([, keys]) => keys.includes(key))?.[0];
      if (home) {
        report({ ...at(config, [key]), message: `Gemini CLI no longer reads the flat settings format, so it ignores \`${key}\`. Move it into \`"${home}": { "${key}": ... }\`.` });
      } else {
        unknownKeys({ [key]: data[key] }, Object.keys(GEMINI_SETTINGS), [], config, report, (k) => `\`${k}\` is not a Gemini CLI setting`, 'Gemini CLI ignores keys it does not know.');
      }
    }
    for (const [section, keys] of sections) {
      const value = data[section];
      if (isObject(value)) unknownKeys(value, keys, [section], config, report, (k) => `\`${section}.${k}\` is not a Gemini CLI setting`, 'Gemini CLI ignores keys it does not know.');
    }
  },
};

export const invalidSettingValue: Rule = {
  meta: {
    id: 'invalid-setting-value',
    category: 'config',
    severity: 'error',
    description: 'Settings that take a fixed set of values must use one of them, and commands in settings must point at scripts that exist.',
    rationale:
      'Codex stops at startup when a setting such as `sandbox_mode` or `approval_policy` has a value it does not know, and `approval_policy = "untrusted"` is no longer supported. In Claude Code, `statusLine` and `fileSuggestion` need `"type": "command"`, and `disableBypassPermissionsMode` accepts only `"disable"`. A status line, API key helper or other command setting that runs a script missing from the repo fails every time.',
    example: 'sandbox_mode = "workspace_write"',
    configKinds: ['settings', 'codex-config'],
  },
  checkConfig({ config, project, report }) {
    const data = config.data;
    if (!isObject(data)) return;
    if (config.kind === 'codex-config') {
      for (const [key, allowed] of Object.entries(CODEX_ENUMS)) {
        const v = data[key];
        if (typeof v !== 'string' || allowed.includes(v)) continue;
        const pos = at(config, [key]);
        if (key === 'approval_policy' && v === 'on-failure') {
          report({ ...pos, severity: 'info', message: '`approval_policy = "on-failure"` is deprecated and works as `"on-request"`. Write `"on-request"`.' });
        } else if (key === 'approval_policy' && v === 'untrusted') {
          report({ ...pos, message: '`approval_policy = "untrusted"` is no longer supported: Codex stops at startup. Use `"on-request"`, or mark the project untrusted under `[projects]` in `~/.codex/config.toml`.' });
        } else {
          const guess = sameCase(v, allowed) ?? closest(v, allowed);
          report({ ...pos, message: `\`${key} = "${v}"\` is not a value Codex accepts, so it stops at startup. Use ${guess ? `\`"${guess}"\`` : allowed.map((a) => `\`"${a}"\``).join(', ')}.` });
        }
      }
      return;
    }
    for (const key of ['statusLine', 'fileSuggestion']) {
      const v = data[key];
      if (isObject(v) && v['type'] !== 'command') {
        report({ ...at(config, [key, ...('type' in v ? ['type'] : [])]), message: `\`${key}\` needs \`"type": "command"\`${'type' in v ? `, not \`${JSON.stringify(v['type'])}\`` : ''}, or Claude Code ignores it.` });
      }
    }
    const perms = data['permissions'];
    for (const [obj, path] of [[perms, ['permissions']], [data, []]] as const) {
      if (!isObject(obj)) continue;
      for (const key of ['disableBypassPermissionsMode', 'disableAutoMode']) {
        const v = obj[key];
        if (v !== undefined && v !== 'disable') report({ ...at(config, [...path, key]), message: `\`${key}\` accepts only \`"disable"\`, so ${JSON.stringify(v)} does nothing.` });
      }
    }
    for (const path of COMMAND_SETTINGS) {
      let v: unknown = data;
      for (const k of path) v = isObject(v) ? v[k] : undefined;
      if (typeof v !== 'string') continue;
      for (const s of scriptPaths(v, config)) {
        if (project.exists(s.path)) continue;
        report({ ...at(config, [...path]), severity: 'warn', message: `\`${path.join('.')}\` runs \`${s.written}\`, which does not exist${config.baseDir ? ` in \`${config.baseDir}\`` : ''}, so it fails every time.` });
      }
    }
  },
};
