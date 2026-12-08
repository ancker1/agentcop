import { describe, expect, it } from 'vitest';
import { check } from '../helpers.ts';

describe('conflicting-directives', () => {
  it('finds contradictions across files', () => {
    const f = check('conflicting-directives', { 'CLAUDE.md': 'Always use default exports for components.\n', '.claude/rules/style.md': 'Never use default exports.\n' });
    expect(f).toHaveLength(1);
    expect(f[0]!.file).toBe('CLAUDE.md');
    expect(f[0]!.message).toMatch(/\.claude\/rules\/style\.md:1/);
  });
  it('does not confuse different objects', () => {
    expect(check('conflicting-directives', { 'CLAUDE.md': 'Always use pnpm. Never use npm. Avoid any.\nAlways use strict types.\n' })).toEqual([]);
  });
});

describe('conflicting-directives (regressions from real repos)', () => {
  it('only compares directives in files that load together', () => {
    const files = {
      'packages/a/CLAUDE.md': 'Always use jest for tests here.\n',
      'packages/b/CLAUDE.md': 'Never use jest for tests here.\n',
      '.claude/rules/a.md': '---\npaths: ["a/**"]\n---\nAlways use tabs.\n',
      '.claude/rules/b.md': '---\npaths: ["b/**"]\n---\nNever use tabs.\n',
    };
    expect(check('conflicting-directives', files)).toEqual([]);
    expect(check('conflicting-directives', { ...files, 'CLAUDE.md': 'Never use jest.\n' })).toHaveLength(1);
  });

  it('keeps dotted names whole when comparing directives', () => {
    expect(check('conflicting-directives', { 'CLAUDE.md': "Don't add `@pytest.mark.anyio`.\nSlow tests must use `@pytest.mark.slow`.\n" })).toEqual([]);
  });
});

describe('agents-md-ignored', () => {
  const agents = '# Project\n\nRun `pnpm test` before committing.\nUse the logger in src/log.ts, not console.log.\n';
  const msgs = (files: Record<string, string>) => check('agents-md-ignored', files).map((f) => `${f.severity} ${f.file}:${f.line} ${f.message}`);
  it('reports an AGENTS.md next to a CLAUDE.md that does not import it, counting what Claude misses', () => {
    expect(msgs({ 'AGENTS.md': agents, 'CLAUDE.md': '# Project\n\nRun `pnpm test` before committing.\n' })).toEqual([
      expect.stringMatching(/^warn AGENTS\.md:1 Claude Code reads `CLAUDE\.md` instead of this file.*1 of its 2 lines.*`@AGENTS\.md`/),
    ]);
  });
  it('leaves a copy to duplicate-content, which reports it on CLAUDE.md', () => {
    expect(check('agents-md-ignored', { 'AGENTS.md': agents, 'CLAUDE.md': agents })).toEqual([]);
  });
  it('reports a CLAUDE.md that only points to AGENTS.md as info (mui, react-router)', () => {
    const claude = '# CLAUDE.md\n\nSee [AGENTS.md](./AGENTS.md) for codebase documentation.\n';
    expect(msgs({ 'AGENTS.md': agents, 'CLAUDE.md': claude })).toEqual([expect.stringMatching(/^info AGENTS\.md:1 .*only points here.*`@AGENTS\.md`/)]);
  });
  it('accepts a CLAUDE.md that imports AGENTS.md, directly or through another file', () => {
    expect(check('agents-md-ignored', { 'AGENTS.md': agents, 'CLAUDE.md': '@AGENTS.md\n\nClaude-only notes.\n' })).toEqual([]);
    expect(check('agents-md-ignored', { 'AGENTS.md': agents, 'CLAUDE.md': 'See @docs/ai.md\n', 'docs/ai.md': '@../AGENTS.md\n' })).toEqual([]);
  });
  it('accepts a CLAUDE.md that is a symlink to AGENTS.md, checked out as a stub', () => {
    expect(check('agents-md-ignored', { 'AGENTS.md': agents, 'CLAUDE.md': 'AGENTS.md' })).toEqual([]);
  });
  it('accepts an AGENTS.md with no CLAUDE.md', () => {
    expect(check('agents-md-ignored', { 'AGENTS.md': agents, 'packages/web/AGENTS.md': agents })).toEqual([]);
  });
  it('reports a nested AGENTS.md under a root CLAUDE.md, suggesting a CLAUDE.md beside it', () => {
    expect(msgs({ 'AGENTS.md': agents, 'CLAUDE.md': '@AGENTS.md\n', 'packages/web/AGENTS.md': agents })).toEqual([
      expect.stringMatching(/^warn packages\/web\/AGENTS\.md:1 .*`CLAUDE\.md`.*never sees this file.*`packages\/web\/CLAUDE\.md` with the line `@AGENTS\.md`/),
    ]);
  });
  it('counts .claude/CLAUDE.md, and accepts a nested AGENTS.md that some CLAUDE.md imports', () => {
    expect(msgs({ 'AGENTS.md': agents, '.claude/CLAUDE.md': 'Notes.\n' })).toEqual([expect.stringMatching(/^warn AGENTS\.md:1 Claude Code reads `\.claude\/CLAUDE\.md`/)]);
    expect(check('agents-md-ignored', { 'CLAUDE.md': '@packages/web/AGENTS.md\n', 'packages/web/AGENTS.md': agents })).toEqual([]);
    expect(check('agents-md-ignored', { 'CLAUDE.md': 'x\n', 'packages/web/CLAUDE.md': '@AGENTS.md\n', 'packages/web/AGENTS.md': agents })).toEqual([]);
  });
});

describe('agents-md-ignored (regressions from real repos)', () => {
  const agents = '# Package\n\nRun `pnpm test` in this package.\n';
  it('treats .claude/CLAUDE.md as beside a root AGENTS.md, whatever order the files load in (supabase-js)', () => {
    const f = check('agents-md-ignored', { '.claude/CLAUDE.md': 'Notes.\n', '.claude/skills/x/SKILL.md': '---\nname: x\ndescription: Use when x.\n---\nx\n', 'AGENTS.md': agents });
    expect(f.map((x) => x.message)).toEqual([expect.stringMatching(/^Claude Code reads `\.claude\/CLAUDE\.md` instead of this file/)]);
  });
  it('skips an AGENTS.md that a skill ships next to its SKILL.md (cal.com)', () => {
    expect(check('agents-md-ignored', { 'CLAUDE.md': 'x\n', 'agents/skills/react/SKILL.md': '---\nname: react\ndescription: Use when writing React.\n---\nx\n', 'agents/skills/react/AGENTS.md': agents })).toEqual([]);
  });
});
