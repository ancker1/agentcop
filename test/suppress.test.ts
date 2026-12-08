import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import { check, repo } from './helpers.ts';

describe('disable comments', () => {
  it('ignores a disable comment shown inside a code block', () => {
    const files = { 'CLAUDE.md': '# Repo\n\nTo silence agentcop, write:\n\n```md\n<!-- agentcop-disable -->\n```\n\nSee [x](gone.md).\n' };
    expect(check('broken-link', files).map((f) => f.line)).toEqual([9]);
  });
  it('ignores a disable comment shown inside inline code', () => {
    const files = { 'CLAUDE.md': '# Repo\n\nWrite `<!-- agentcop-disable-next-line broken-link -->` above it.\nSee [x](gone.md).\n' };
    expect(check('broken-link', files).map((f) => f.line)).toEqual([4]);
  });
  it('still honours real disable comments', () => {
    const files = { 'CLAUDE.md': '# Repo\n\n<!-- agentcop-disable-next-line broken-link -->\nSee [x](gone.md).\n' };
    expect(check('broken-link', files)).toEqual([]);
  });
  it('reads agentcop-disable-file as a whole-file disable, not as a rule id "-file"', () => {
    const files = { 'CLAUDE.md': '<!-- agentcop-disable-file broken-link -->\n# Repo\n\nSee [x](gone.md).\n' };
    expect(check('broken-link', files)).toEqual([]);
  });
  it('reports unknown rule ids in disable comments', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n\n<!-- agentcop-disable-next-line broken-links -->\nSee [x](gone.md).\n' });
    const msgs = lint(root).findings.map((f) => `${f.ruleId}: ${f.message}`);
    expect(msgs.some((m) => /unknown rule `broken-links`.*broken-link/i.test(m))).toBe(true);
  });
});
