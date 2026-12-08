import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findConfig } from '../src/config.ts';
import { braceExpansions, compileGlob, type GlobDialect } from '../src/glob.ts';
import { applyFixes, lint } from '../src/lint.ts';
import { classify } from '../src/project.ts';
import { rules } from '../src/rules/index.ts';
import { computeScore } from '../src/score.ts';
import { repo } from './helpers.ts';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const run = (args: string[], cwd?: string) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

describe('classify', () => {
  it.each([
    ['CLAUDE.md', 'instructions'],
    ['pkg/AGENTS.md', 'instructions'],
    ['.github/copilot-instructions.md', 'instructions'],
    ['.cursorrules', 'instructions'],
    ['.claude/skills/x/SKILL.md', 'skill'],
    ['plugins/p/skills/x/SKILL.md', 'skill'],
    ['.claude/agents/r.md', 'agent'],
    ['.claude/commands/ship.md', 'command'],
    ['.claude/rules/style.md', 'rule'],
    ['.cursor/rules/ts.mdc', 'cursor-rule'],
    ['README.md', null],
    ['docs/agents/x.md', null],
  ])('%s -> %s', (p, kind) => expect(classify(p)).toBe(kind));
});

// Each tool's documented examples, as spec tests. If a tool changes how it matches, these say where.
describe('glob dialects', () => {
  const cases: [GlobDialect, string, string, boolean][] = [
    // .gitignore (and agentcop's ignore config)
    ['gitignore', 'vendor/**', 'vendor/a/CLAUDE.md', true],
    ['gitignore', 'docs/', 'docs/x/y.md', true],
    ['gitignore', 'ios/', 'ios', true],
    ['gitignore', 'ios/', 'apps/app/ios', true],
    ['gitignore', '/build', 'apps/build/x.js', false],
    ['gitignore', '/build', 'build/x.js', true],
    // Claude Code paths (code.claude.com/docs/en/memory#path-specific-rules)
    ['gitignore', '**/*.ts', 'a/b/c.ts', true],
    ['gitignore', 'src/**/*', 'src/a/b.ts', true],
    ['gitignore', '*.md', 'a/b/CLAUDE.md', true],
    ['gitignore', '/*.md', 'README.md', true],
    ['gitignore', '/*.md', 'docs/README.md', false],
    ['gitignore', 'src/components/*.tsx', 'src/components/A.tsx', true],
    ['gitignore', 'src/components/*.tsx', 'src/components/x/A.tsx', false],
    ['gitignore', 'src/**/*.{ts,tsx}', 'src/a/B.tsx', true],
    ['gitignore', '**/*.ts', '.github/x.ts', true],
    // Cursor globs (cursor.com/docs/rules)
    ['anchored', '*.ts', 'a.ts', true],
    ['anchored', '*.ts', 'src/a.ts', false],
    ['anchored', '**/*.ts', 'src/a/b.ts', true],
    ['anchored', 'src/**', 'src/a/b.tsx', true],
    ['anchored', 'src/**/*.tsx', 'src/a/b.tsx', true],
    ['anchored', 'tailwind.config.*', 'tailwind.config.js', true],
    // Copilot on GitHub.com (docs.github.com, path-specific custom instructions)
    ['anchored', '*.py', 'a.py', true],
    ['anchored', '*.py', 'src/a.py', false],
    ['anchored', 'src/*.py', 'src/foo/bar.py', false],
    ['anchored', 'src/**/*.py', 'src/foo.py', true],
    ['anchored', '**/subdir/**/*.py', 'subdir/foo.py', true],
    ['anchored', '**/subdir/**/*.py', 'deep/parent/subdir/nested/qux.py', true],
    ['anchored', '**/subdir/**/*.py', 'foo.py', false],
    // Copilot in VS Code: relative patterns get **/ in front (computeAutomaticInstructions.ts)
    ['vscode', 'src/**/*.js', 'packages/a/src/x.js', true],
    ['vscode', '*.py', 'a/b/c.py', true],
    ['vscode', '/src/*.js', 'packages/a/src/x.js', false],
    ['vscode', 'SRC/*.JS', 'src/x.js', true],
  ];
  it.each(cases)('%s %s on %s is %s', (dialect, pattern, path, expected) => {
    expect(compileGlob(pattern, dialect)(path)).toBe(expected);
  });
  it('counts brace expansions like Claude Code', () => {
    expect(braceExpansions('src/*.{ts,tsx}')).toBe(2);
    expect(braceExpansions('{a,b}/{c,d}/*.{ts,tsx}')).toBe(8);
    expect(braceExpansions('src/**')).toBe(1);
  });
  it('can be passed to Array#some', () => {
    expect(['a.js', 'b.js'].some(compileGlob('*.ts', 'anchored'))).toBe(false);
  });
});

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

describe('cli', () => {
  it('lints the messy example and exits 1', () => {
    const r = run(['examples/messy-repo'], join(import.meta.dirname, '..'));
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/context health \d+\/100/);
    expect(r.stdout).toMatch(/broken-import/);
  });

  it('exits 0 on a clean repo and prints a badge', () => {
    const root = repo({ 'CLAUDE.md': '# Guide\n\nKeep PRs small.\n' });
    const r = run(['--badge'], root);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('img.shields.io/badge/agentcop-100%2F100-brightgreen');
  });

  it('writes valid SARIF', () => {
    const root = repo({ 'CLAUDE.md': 'See [x](missing.md).\n' });
    const r = run(['-f', 'sarif'], root);
    const sarif = JSON.parse(r.stdout);
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0].results[0].ruleId).toBe('broken-link');
  });

  it('lints only the files given', () => {
    const root = repo({ 'CLAUDE.md': 'Be careful.\n', 'AGENTS.md': 'Be careful.\n' });
    const r = run(['-f', 'json', 'AGENTS.md'], root);
    const json = JSON.parse(r.stdout);
    expect(json.files.map((f: { path: string }) => f.path)).toEqual(['AGENTS.md']);
  });

  it('fails on --min-score and --max-warnings', () => {
    const root = repo({ 'CLAUDE.md': 'MUST MUST MUST MUST MUST MUST NEVER\n' });
    expect(run(['--max-warnings', '0'], root).status).toBe(1);
    expect(run(['--min-score', '99'], root).status).toBe(1);
    expect(run(['--min-score', '50'], root).status).toBe(0);
  });

  it('reports usage errors with exit code 2', () => {
    expect(run(['--format', 'xml']).status).toBe(2);
    expect(run(['--bogus']).status).toBe(2);
  });

  it('init writes a config the linter accepts', () => {
    const root = repo({ 'CLAUDE.md': '# Hi\n' });
    expect(run(['init'], root).status).toBe(0);
    expect(run([], root).status).toBe(0);
    expect(run(['init'], root).status).toBe(2);
  });
});

describe('review regressions (CLI)', () => {
  it('reports mistakes in the package.json "agentcop" block', () => {
    const root = repo({ 'package.json': '{"agentcop":{"rules":{"nope":"off"}}}', 'CLAUDE.md': 'Hello.\n' });
    const r = run([], root);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/nope/);
  });

  it('applies --max-warnings with --quiet', () => {
    const root = repo({ 'CLAUDE.md': 'IMPORTANT: a. IMPORTANT: b. IMPORTANT: c. IMPORTANT: d. IMPORTANT: e. IMPORTANT: f. IMPORTANT: g.\n' });
    expect(run(['-q', '--max-warnings', '0'], root).status).toBe(1);
  });

  it('writes SARIF paths relative to the working directory', () => {
    const root = repo({ 'packages/web/CLAUDE.md': 'See [x](missing.md).\n' });
    const r = run(['packages/web', '-f', 'sarif'], root);
    expect(JSON.parse(r.stdout).runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe('packages/web/CLAUDE.md');
  });
});
