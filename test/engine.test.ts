import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findConfig } from '../src/config.ts';
import { applyFixes, lint } from '../src/lint.ts';
import { rules } from '../src/rules/index.ts';
import { computeScore } from '../src/score.ts';
import { repo } from './helpers.ts';

describe('engine', () => {
  it('every rule has docs metadata and a unique id', () => {
    const ids = rules.map((r) => r.meta.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of rules) {
      expect(r.meta.description.length).toBeGreaterThan(10);
      expect(r.meta.rationale.length).toBeGreaterThan(40);
    }
  });

  it('a clean repo scores 100', () => {
    const root = repo({
      'CLAUDE.md': '# Guide\n\nRun `npm test` before committing.\n',
      'package.json': '{"scripts":{"test":"vitest"}}',
      'package-lock.json': '{}',
      '.claude/skills/pdf/SKILL.md': '---\nname: pdf\ndescription: Fill and merge PDF forms. Use when the user mentions a .pdf file.\n---\n\nUse pdftk.\n',
    });
    const r = lint(root);
    expect(r.findings).toEqual([]);
    expect(r.score).toBe(100);
    expect(r.files).toHaveLength(2);
  });

  it('skips Claude Code worktrees', () => {
    const r = lint(repo({ 'CLAUDE.md': '# A\n', '.claude/worktrees/feat/CLAUDE.md': '# A\n' }));
    expect(r.files.map((f) => f.path)).toEqual(['CLAUDE.md']);
  });

  it('honours disable comments', () => {
    const root = repo({
      'CLAUDE.md': '<!-- agentcop-disable-next-line vague-instruction -->\nFollow best practices.\nBe careful.\n',
      'AGENTS.md': '<!-- agentcop-disable -->\nFollow best practices.\n',
    });
    const f = lint(root).findings.filter((x) => x.ruleId === 'vague-instruction');
    expect(f.map((x) => `${x.file}:${x.line}`)).toEqual(['CLAUDE.md:3']);
  });

  it('applies config severities, options and ignores', () => {
    const root = repo({
      'agentcop.config.json': JSON.stringify({ rules: { 'vague-instruction': 'error', 'emphasis-overuse': 'off' }, ignore: ['vendor/'] }),
      'CLAUDE.md': 'Be careful. MUST MUST MUST MUST MUST MUST NEVER.\n',
      'vendor/x/CLAUDE.md': 'Be careful.\n',
    });
    const r = lint(root, { config: findConfig(root)!.config });
    expect(r.findings.map((f) => `${f.ruleId}:${f.severity}:${f.file}`)).toEqual(['vague-instruction:error:CLAUDE.md']);
  });

  it('rejects unknown rules in config with a suggestion', () => {
    const root = repo({ 'agentcop.config.json': '{"rules":{"secrets":"off"}}' });
    expect(() => findConfig(root)).toThrow(/Did you mean "secret"/);
  });

  it('keeps CRLF line endings when fixing', () => {
    const root = repo({ 'package.json': '{}', 'pnpm-lock.yaml': '', 'CLAUDE.md': 'Run `npm install`.\r\nThen go.\r\n' });
    lint(root, { fix: true });
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toBe('Run `pnpm install`.\r\nThen go.\r\n');
  });

  it('applyFixes skips overlapping edits', () => {
    expect(applyFixes('abcdef', [{ start: 0, end: 3, text: 'X' }, { start: 2, end: 4, text: 'Y' }]).text).toBe('abY' + 'ef');
  });

  it('score decreases with findings and never hits zero', () => {
    const f = (severity: 'error' | 'warn' | 'info') => ({ ruleId: 'x', severity, message: '', file: 'a', line: 1, column: 1 });
    expect(computeScore([])).toBe(100);
    expect(computeScore([f('error')])).toBeLessThan(computeScore([f('warn')]));
    expect(computeScore(Array.from({ length: 100 }, () => f('error')))).toBeGreaterThanOrEqual(0);
  });
});
