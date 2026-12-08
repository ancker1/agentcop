import { describe, expect, it } from 'vitest';
import { lint } from '../../src/lint.ts';
import { check, repo } from '../helpers.ts';

const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
const settings = (v: unknown) => ({ '.claude/settings.json': json(v) });
const hook = (command: string, matcher = 'Bash') => ({ hooks: { PreToolUse: [{ matcher, hooks: [{ type: 'command', command }] }] } });
const msgs = (id: string, files: Record<string, string>) => check(id, files).map((f) => `${f.severity} ${f.file}:${f.line} ${f.message}`);

describe('config files', () => {
  it('finds settings, MCP and plugin hook files and counts them as checked', () => {
    const r = lint(
      repo({
        '.claude/settings.json': '{}\n',
        '.claude/settings.local.json': '{}\n',
        '.mcp.json': '{"mcpServers":{}}\n',
        'plugins/p/.claude-plugin/plugin.json': '{"name":"p"}\n',
        'plugins/p/hooks/hooks.json': '{"hooks":{}}\n',
        'docs/hooks/hooks.json': '{}\n',
        'package.json': '{}\n',
      }),
    );
    expect(r.configs.map((c) => `${c.kind} ${c.path}`)).toEqual([
      'settings .claude/settings.json',
      'settings .claude/settings.local.json',
      'mcp .mcp.json',
      'plugin-hooks plugins/p/hooks/hooks.json',
    ]);
  });
});

describe('config-syntax', () => {
  it('reports JSON that does not parse, at the line of the mistake', () => {
    expect(msgs('config-syntax', { '.claude/settings.json': '{\n  "permissions": {\n    "allow": ["Read",]\n  }\n  "model": "opus"\n}\n' })).toEqual([
      expect.stringMatching(/^error \.claude\/settings\.json:5 .*not valid JSON.*ignores/),
    ]);
  });
  it('accepts valid JSON, and an empty object', () => {
    expect(check('config-syntax', { ...settings({ model: 'opus' }), '.mcp.json': '{}' })).toEqual([]);
  });
});

describe('hook-config', () => {
  it('reports event names with the wrong case, and suggests the right one', () => {
    expect(msgs('hook-config', settings({ hooks: { pretooluse: [] } }))).toEqual([expect.stringMatching(/^error .*:3 .*`pretooluse`.*`PreToolUse`/)]);
  });
  it('warns about event names it does not know, without calling them wrong', () => {
    expect(msgs('hook-config', settings({ hooks: { BeforeEverything: [] } }))).toEqual([expect.stringMatching(/^warn .*`BeforeEverything`/)]);
  });
  it('reports a handler written directly in the matcher group', () => {
    const v = { hooks: { PostToolUse: [{ matcher: 'Edit', type: 'command', command: 'npm run lint' }] } };
    expect(msgs('hook-config', settings(v))).toEqual([expect.stringMatching(/^error .*`hooks` array/)]);
  });
  it('reports unknown handler types and commands that are missing', () => {
    const v = { hooks: { Stop: [{ hooks: [{ type: 'shell', command: 'x' }, { type: 'command' }] }] } };
    expect(msgs('hook-config', settings(v))).toEqual([expect.stringMatching(/`shell`.*command/), expect.stringMatching(/no `command`/)]);
  });
  it('reports a tool matcher with the wrong case, which matches nothing', () => {
    expect(msgs('hook-config', settings(hook('echo hi', 'bash|Edit')))).toEqual([expect.stringMatching(/^error .*`bash`.*`Bash`/)]);
  });
  it('reports a matcher that is not a valid regular expression', () => {
    expect(msgs('hook-config', settings(hook('echo hi', 'mcp__(github')))).toEqual([expect.stringMatching(/^error .*regular expression/)]);
  });
  it('accepts MCP tools, regex matchers, lists with commas and matchers on other events', () => {
    const v = {
      hooks: {
        PreToolUse: [{ matcher: 'mcp__memory__.*', hooks: [{ type: 'command', command: 'x' }] }, { matcher: 'Edit, Write', hooks: [{ type: 'command', command: 'x' }] }],
        Notification: [{ matcher: 'idle_prompt', hooks: [{ type: 'command', command: 'x' }] }],
        SessionStart: [{ matcher: 'startup', hooks: [{ type: 'prompt', prompt: 'x' }] }],
      },
    };
    expect(check('hook-config', settings(v))).toEqual([]);
  });
  it('reports hook scripts that do not exist', () => {
    const files = {
      ...settings({
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/guard.sh' }] },
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'bash .claude/hooks/missing.sh --fast' }] },
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'node ${CLAUDE_PROJECT_DIR}/scripts/check.mjs' }] },
          ],
        },
      }),
      '.claude/hooks/guard.sh': '#!/bin/sh\n',
      'scripts/check.mjs': '',
    };
    expect(msgs('hook-config', files)).toEqual([expect.stringMatching(/^error .*`\.claude\/hooks\/missing\.sh` does not exist/)]);
  });
  it('resolves CLAUDE_PLUGIN_ROOT in plugin hooks against the plugin folder', () => {
    const hooks = (cmd: string) => json({ hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: cmd }] }] } });
    const base = { 'p/.claude-plugin/plugin.json': '{"name":"p"}', 'p/hooks/run.sh': '' };
    expect(check('hook-config', { ...base, 'p/hooks/hooks.json': hooks('"${CLAUDE_PLUGIN_ROOT}/hooks/run.sh"') })).toEqual([]);
    expect(msgs('hook-config', { ...base, 'p/hooks/hooks.json': hooks('${CLAUDE_PLUGIN_ROOT}/hooks/gone.sh') })).toEqual([expect.stringMatching(/hooks\/gone\.sh` does not exist/)]);
  });
});

describe('permission-rule', () => {
  it('reports tool names with the wrong case; a deny rule that never matches is an error', () => {
    const v = { permissions: { allow: ['bash(npm test)', 'Read'], deny: ['read(./.env)'] } };
    expect(msgs('permission-rule', settings(v))).toEqual([
      expect.stringMatching(/^warn .*:4 .*`bash`.*`Bash`/),
      expect.stringMatching(/^error .*:8 .*`read`.*protects nothing.*`Read`/),
    ]);
  });
  it('warns when shared settings allow every shell command or skip permission prompts', () => {
    const v = { permissions: { allow: ['Bash'], defaultMode: 'bypassPermissions' } };
    expect(msgs('permission-rule', settings(v))).toEqual([expect.stringMatching(/^warn .*any shell command/), expect.stringMatching(/^warn .*bypassPermissions/)]);
  });
  it('leaves personal settings alone', () => {
    const v = { permissions: { allow: ['Bash(*)'], defaultMode: 'bypassPermissions' } };
    expect(check('permission-rule', { '.claude/settings.local.json': json(v) })).toEqual([]);
  });
  it('reports a defaultMode it does not know', () => {
    expect(msgs('permission-rule', settings({ permissions: { defaultMode: 'acceptEdit' } }))).toEqual([expect.stringMatching(/^error .*`acceptEdit`.*`acceptEdits`/)]);
  });
  it('accepts specific rules, MCP tools, wildcards and tool specifiers', () => {
    const v = { permissions: { allow: ['Bash(npm run test:*)', 'mcp__github__get_issue', 'WebFetch(domain:example.com)', 'Skill(deploy)', 'Agent(Explore)', 'Edit(src/**)'], deny: ['Bash(rm -rf *)'] } };
    expect(check('permission-rule', settings(v))).toEqual([]);
  });
});

describe('mcp-server', () => {
  const mcp = (servers: unknown) => ({ '.mcp.json': json({ mcpServers: servers }) });
  it('reports servers with no command or url', () => {
    expect(msgs('mcp-server', mcp({ db: { args: ['x'] }, api: { type: 'http' } }))).toEqual([
      expect.stringMatching(/^error .*`db` has no `command`/),
      expect.stringMatching(/^error .*`api` has no `url`/),
    ]);
  });
  it('warns about the deprecated SSE transport', () => {
    expect(msgs('mcp-server', mcp({ old: { type: 'sse', url: 'https://x.example/sse' } }))).toEqual([expect.stringMatching(/^warn .*SSE.*deprecated.*http/)]);
  });
  it('reports a local server script that does not exist, but not build output', () => {
    const servers = { a: { command: 'node', args: ['./tools/mcp/server.js'] }, b: { command: 'node', args: ['dist/server.js'] }, c: { command: 'python', args: ['-u', 'mcp/ok.py'] } };
    expect(msgs('mcp-server', { ...mcp(servers), 'mcp/ok.py': '' })).toEqual([expect.stringMatching(/^warn .*`\.\/tools\/mcp\/server\.js` does not exist/)]);
  });
  it('reports servers placed outside mcpServers', () => {
    expect(msgs('mcp-server', { '.mcp.json': json({ github: { command: 'npx', args: ['-y', 'x'] } }) })).toEqual([expect.stringMatching(/^error .*`mcpServers`/)]);
  });
  it('accepts stdio and http servers with variables', () => {
    const servers = { pw: { type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] }, api: { type: 'http', url: '${API_BASE_URL:-https://api.example.com}/mcp', headers: { Authorization: 'Bearer ${API_KEY}' } } };
    expect(check('mcp-server', mcp(servers))).toEqual([]);
  });
});

describe('secret (config files)', () => {
  const token = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  it('reports secrets written into shared MCP and settings files', () => {
    const files = { '.mcp.json': json({ mcpServers: { gh: { command: 'x', env: { GITHUB_TOKEN: token } } } }), ...settings({ env: { TOKEN: token } }) };
    expect(check('secret', files).map((f) => f.file)).toEqual(['.claude/settings.json', '.mcp.json']);
  });
  it('accepts variables, and leaves personal settings alone', () => {
    const files = { '.mcp.json': json({ mcpServers: { gh: { command: 'x', env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' } } } }), '.claude/settings.local.json': json({ env: { TOKEN: token } }) };
    expect(check('secret', files)).toEqual([]);
  });
});
