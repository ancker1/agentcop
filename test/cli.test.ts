import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repo } from './helpers.ts';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const run = (args: string[], cwd?: string) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

describe('file arguments', () => {
  it('fails with exit code 2 instead of silently linting nothing for a file outside the folder', () => {
    const outer = repo({ 'a/CLAUDE.md': '# A\n\nSee [x](gone.md).\n', 'b/README.md': 'x\n' });
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'src', 'cli.ts'), '../a/CLAUDE.md'], { cwd: join(outer, 'b'), encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/outside/);
  });
});

describe('extra reports', () => {
  it('writes JSON and SARIF reports next to the normal output in one run', () => {
    const root = repo({ 'CLAUDE.md': '# A\n\nSee [x](gone.md).\n' });
    const out = join(root, 'out');
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'src', 'cli.ts'), '.', '--json-file', `${out}.json`, '--sarif-file', `${out}.sarif`], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('Link target `gone.md` does not exist');
    expect(JSON.parse(readFileSync(`${out}.json`, 'utf8')).findings).toHaveLength(1);
    expect(JSON.parse(readFileSync(`${out}.sarif`, 'utf8')).runs[0].results).toHaveLength(1);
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

describe('cli edge cases', () => {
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
