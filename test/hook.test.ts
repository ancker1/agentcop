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
