// Rules for agent configuration: Claude Code settings (permissions, hooks) and plugin hooks, and the MCP servers of every tool.
import { posix } from 'node:path';
import { CONFIG_KINDS, isObject } from '../configfile.ts';
import { BUILTIN_TOOLS, HOOK_EVENTS, HOOK_TYPES, KNOWN_TOOLS, MCP_TYPES, PERMISSION_MODES, TOOL_EVENTS } from '../data/vendors.ts';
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
      message: `This file is not valid ${config.kind === 'codex-config' ? 'TOML' : 'JSON'} (${config.error.message}). ${CONFIG_KINDS[config.kind].tool} ignores the whole file until it parses.`,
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

export const permissionRule: Rule = {
  meta: {
    id: 'permission-rule',
    category: 'config',
    severity: 'warn',
    description: 'Permission rules must name real tools, and shared settings should not allow everything.',
    rationale:
      'Permission rules match tool names exactly, so `bash(npm test)` never matches the `Bash` tool: an allow rule that does nothing is a nuisance, and a deny rule that does nothing protects nothing. In `.claude/settings.json`, which everyone who clones the repo gets, allowing all of `Bash` or setting `defaultMode` to `bypassPermissions` turns off the prompts for everyone. Allow specific commands there, and keep broad grants in `.claude/settings.local.json`.',
    example: '{ "permissions": { "allow": ["Bash"], "deny": ["read(./.env)"] } }',
    configKinds: ['settings'],
  },
  checkConfig({ config, report }) {
    if (!isObject(config.data)) return;
    const perms = config.data['permissions'];
    if (!isObject(perms)) return;
    for (const list of ['allow', 'ask', 'deny'] as const) {
      const rules = perms[list];
      if (!Array.isArray(rules)) continue;
      rules.forEach((rule, i) => {
        if (typeof rule !== 'string') return;
        const pos = at(config, ['permissions', list, i]);
        const name = /^([^(]*)/.exec(rule)![1]!.trim();
        if (config.shared && list === 'allow' && /^Bash(?:\((?:\*|:\*|\*\*)\))?$/.test(rule.trim())) {
          report({ ...pos, message: `\`${rule}\` in \`allow\` lets Claude run any shell command without asking, for everyone who uses this repo. Allow specific commands, such as \`Bash(npm test)\`, or move this to \`.claude/settings.local.json\`.` });
          return;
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
    const mode = perms['defaultMode'];
    if (typeof mode === 'string') {
      const pos = at(config, ['permissions', 'defaultMode']);
      if (!PERMISSION_MODES.includes(mode)) {
        const guess = closest(mode, PERMISSION_MODES) ?? sameCase(mode, PERMISSION_MODES);
        report({ ...pos, severity: 'error', message: `\`defaultMode\` \`${mode}\` is not a permission mode${guess ? `; did you mean \`${guess}\`?` : '.'} Modes are ${PERMISSION_MODES.map((m) => `\`${m}\``).join(', ')}.` });
      } else if (mode === 'bypassPermissions' && config.shared) {
        report({ ...pos, message: '`defaultMode: bypassPermissions` in shared settings skips every permission prompt for everyone who uses this repo. Move it to `.claude/settings.local.json`.' });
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
