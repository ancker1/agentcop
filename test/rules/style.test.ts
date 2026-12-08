import { describe, expect, it } from 'vitest';
import { check } from '../helpers.ts';

describe('emphasis-overuse', () => {
  it('flags shouting', () => {
    expect(check('emphasis-overuse', { 'CLAUDE.md': 'You MUST ALWAYS test. NEVER skip. CRITICAL: do NOT push. IMPORTANT.\n' })).toHaveLength(1);
  });
  it('allows a little emphasis and ignores code', () => {
    expect(check('emphasis-overuse', { 'CLAUDE.md': 'You MUST run tests. Never push to main.\n\n```\nMUST MUST MUST MUST MUST MUST\n```\n' })).toEqual([]);
  });
});

describe('vague-instruction', () => {
  it('flags filler', () => {
    expect(check('vague-instruction', { 'CLAUDE.md': 'Follow best practices. Be careful with the DB.\n' })).toHaveLength(2);
  });
});
