import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import { ruleById } from '../src/rules/index.ts';
import { repo } from './helpers.ts';

describe('line endings', () => {
  it('keeps mixed line endings as they were', () => {
    const root = repo({ 'skills/x/SKILL.md': '---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\nallowed_tools: Read\r\n---\n\nDo x.\r\n' });
    lint(root, { fix: true, rules: [ruleById.get('unknown-frontmatter-field')!] });
    expect(readFileSync(join(root, 'skills/x/SKILL.md'), 'utf8')).toBe('---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\nallowed-tools: Read\r\n---\n\nDo x.\r\n');
  });
});

describe('byte-order marks', () => {
  it('applies a fix at the right place in a file that starts with a BOM', () => {
    const root = repo({ 'skills/x/SKILL.md': '\uFEFF---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\r\nallowed_tools: Read\r\n---\r\n\r\nDo x.\r\n' });
    lint(root, { fix: true, rules: [ruleById.get('unknown-frontmatter-field')!] });
    expect(readFileSync(join(root, 'skills/x/SKILL.md'), 'utf8')).toBe('\uFEFF---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\r\nallowed-tools: Read\r\n---\r\n\r\nDo x.\r\n');
  });
});
