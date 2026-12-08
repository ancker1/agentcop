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
