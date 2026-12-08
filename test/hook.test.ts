import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runHook } from '../src/hook.ts';
import { repo } from './helpers.ts';

const payload = (cwd: string, file_path: string) =>
  JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Edit', cwd, tool_input: { file_path } });

describe('Claude Code hook', () => {
  it('hands problems in an edited agent file back to Claude with exit 2', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n\nSee [guide](docs/gone.md).\n', 'docs/guide.md': 'x\n' });
    const r = runHook(payload(root, join(root, 'CLAUDE.md')));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('agentcop found 1 problem in CLAUDE.md:');
    expect(r.stderr).toContain('- line 3: Link target `docs/gone.md` does not exist. [broken-link]');
  });
  it('checks edited settings and .mcp.json files, without suggesting comments JSON cannot hold', () => {
    const root = repo({ '.claude/settings.json': '{ "hooks": { "pretooluse": [] } }\n' });
    const r = runHook(payload(root, join(root, '.claude/settings.json')));
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/PreToolUse/);
    expect(r.stderr).not.toMatch(/agentcop-disable/);
  });
  it('accepts paths relative to the session folder', () => {
    const root = repo({ '.claude/skills/x/SKILL.md': '---\nname: y\ndescription: Do x. Use when asked to do x.\n---\n\nDo x.\n' });
    const r = runHook(payload(root, '.claude/skills/x/SKILL.md'));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('[skill-name]');
  });
  it('stays silent for clean agent files, other files, info findings and bad input', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n\nRun the tests before committing.\n', 'src/a.ts': 'see [x](nope.md)\n', '.cursorrules': 'Use tabs.\n' });
    expect(runHook(payload(root, join(root, 'CLAUDE.md')))).toEqual({ code: 0, stderr: '' });
    expect(runHook(payload(root, join(root, 'src/a.ts')))).toEqual({ code: 0, stderr: '' });
    expect(runHook(payload(root, join(root, '.cursorrules')))).toEqual({ code: 0, stderr: '' });
    expect(runHook(payload(root, join(root, 'missing.md')))).toEqual({ code: 0, stderr: '' });
    expect(runHook('not json')).toEqual({ code: 0, stderr: '' });
    expect(runHook('{}')).toEqual({ code: 0, stderr: '' });
  });
});

describe('plugin hook filter', () => {
  const FILTER = join(import.meta.dirname, '..', 'plugin', 'hooks', 'filter.mjs');
  const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
  const runFilter = (input: string, command = `"${process.execPath}" "${CLI}" hook`) =>
    spawnSync(process.execPath, [FILTER], { input, encoding: 'utf8', env: { ...process.env, AGENTCOP_HOOK_COMMAND: command } });
  it('skips files agentcop never lints without starting agentcop', () => {
    const r = runFilter(payload('/repo', '/repo/src/a.ts'), 'exit 7');
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
  });
  it('runs agentcop for agent files and passes on its exit code and message', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n\nSee [guide](docs/gone.md).\n' });
    const r = runFilter(payload(root, join(root, 'CLAUDE.md')));
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('[broken-link]');
  });
  it('passes other tools\' MCP config through to agentcop', () => {
    const root = repo({ '.vscode/mcp.json': '{ "mcpServers": { "pw": { "command": "npx" } } }\n', '.codex/config.toml': '[mcp_servers.x]\nenabled = true\n' });
    for (const file of ['.vscode/mcp.json', '.codex/config.toml']) {
      const r = runFilter(payload(root, join(root, file)));
      expect(r.status, file).toBe(2);
      expect(r.stderr).toContain('[mcp-server]');
    }
  });
  it('stays silent when agentcop cannot be started', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n' });
    const r = runFilter(payload(root, join(root, 'CLAUDE.md')), 'definitely-not-a-command-xyz');
    expect(r.status).toBe(0);
  });
});

describe('release metadata', () => {
  it('names the same agentcop version in the plugin and the VS Code extension as package.json', () => {
    const read = (p: string) => readFileSync(join(import.meta.dirname, '..', p), 'utf8');
    const { version } = JSON.parse(read('package.json')) as { version: string };
    expect((JSON.parse(read('plugin/.claude-plugin/plugin.json')) as { version: string }).version).toBe(version);
    const pinned = [...read('plugin/skills/agentcop/SKILL.md').matchAll(/agentcop@(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    expect(pinned.length).toBeGreaterThan(0);
    expect(new Set(pinned)).toEqual(new Set([version]));
    expect(/AGENTCOP_VERSION = '([^']+)'/.exec(read('editors/vscode/extension.js'))?.[1]).toBe(version);
  });
});
