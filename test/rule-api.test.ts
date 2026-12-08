import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import type { Rule } from '../src/types.ts';
import { repo } from './helpers.ts';

const meta = { category: 'style', severity: 'warn', description: 'x', rationale: 'x' } as const;

describe('custom rules', () => {
  const custom: Rule = {
    meta: { id: 'no-todo', category: 'style', severity: 'warn', description: 'No TODOs.', rationale: 'x', defaults: { word: 'TODO' } },
    check({ project, options, report }) {
      for (const f of project.files) f.lines.forEach((l, i) => l.includes(String(options['word'])) && report({ file: f.path, line: i + 1, message: 'TODO left in.' }));
    },
  };
  it('runs a rule that is not built in', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n\nTODO: write this.\n' });
    expect(lint(root, { rules: [custom] }).findings.map((f) => `${f.ruleId}:${f.line}`)).toEqual(['no-todo:3']);
  });
  it('applies config and options to it', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n\nFIXME: write this.\n' });
    const r = lint(root, { rules: [custom], config: { rules: { 'no-todo': ['error', { word: 'FIXME' }] } } });
    expect(r.findings.map((f) => `${f.severity}:${f.line}`)).toEqual(['error:3']);
  });
});

describe('per-file rules', () => {
  it('runs checkFile once per file of the declared kinds, reporting on that file by default', () => {
    const seen: string[] = [];
    const rule: Rule = {
      meta: { ...meta, id: 'skills-only', kinds: ['skill'] },
      checkFile({ file, report }) {
        seen.push(file.path);
        report({ line: 1, message: `saw ${file.path}` });
      },
    };
    const root = repo({ 'CLAUDE.md': '# Repo\n', '.claude/skills/a/SKILL.md': '---\nname: a\ndescription: A. Use when a.\n---\n\nA.\n' });
    const r = lint(root, { rules: [rule] });
    expect(seen).toEqual(['.claude/skills/a/SKILL.md']);
    expect(r.findings.map((f) => `${f.file}: ${f.message}`)).toEqual(['.claude/skills/a/SKILL.md: saw .claude/skills/a/SKILL.md']);
  });
  it('runs on every file when no kinds are declared', () => {
    const rule: Rule = { meta: { ...meta, id: 'all' }, checkFile: ({ report }) => report({ line: 1, message: 'x' }) };
    const root = repo({ 'CLAUDE.md': '# Repo\n', 'AGENTS.md': '# Repo\n' });
    expect(lint(root, { rules: [rule] }).findings.map((f) => f.file)).toEqual(['AGENTS.md', 'CLAUDE.md']);
  });
  it('blames a crash on the file it happened in and keeps checking the others', () => {
    const rule: Rule = {
      meta: { ...meta, id: 'fragile' },
      checkFile({ file, report }) {
        if (file.path === 'AGENTS.md') throw new Error('boom');
        report({ line: 1, message: 'ok' });
      },
    };
    const root = repo({ 'AGENTS.md': '# A\n', 'CLAUDE.md': '# C\n' });
    expect(lint(root, { rules: [rule] }).findings.map((f) => `${f.file} ${f.severity} ${f.message}`)).toEqual([
      'AGENTS.md error Rule crashed: boom. Please report this.',
      'CLAUDE.md warn ok',
    ]);
  });
});
