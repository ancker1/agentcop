import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findConfig, ConfigError } from '../src/config.ts';
import { lint } from '../src/lint.ts';
import { ruleById } from '../src/rules/index.ts';
import type { Rule } from '../src/types.ts';
import { check, repo } from './helpers.ts';

// Bugs found in the 0.1.3 review, one block each.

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

describe('rule options and severity', () => {
  const dup = '# A\n\nAlways run the full test suite before you open a pull request here.\n\n# B\n\nAlways run the full test suite before you open a pull request here.\n';
  it('keeps per-finding severities when the setting only changes options', () => {
    const root = repo({ 'CLAUDE.md': dup });
    const base = lint(root, { rules: [ruleById.get('duplicate-content')!] }).findings.map((f) => f.severity);
    expect(base).toEqual(['info']);
    const withOpt = lint(root, { config: { rules: { 'duplicate-content': ['warn', { minChars: 30 }] } }, rules: [ruleById.get('duplicate-content')!] });
    expect(withOpt.findings.map((f) => f.severity)).toEqual(['info']);
  });
  it('still overrides every finding when a different severity is set', () => {
    const root = repo({ 'CLAUDE.md': dup });
    const r = lint(root, { config: { rules: { 'duplicate-content': 'error' } }, rules: [ruleById.get('duplicate-content')!] });
    expect(r.findings.map((f) => f.severity)).toEqual(['error']);
  });
  it('rejects option values of the wrong type', () => {
    const root = repo({ 'agentcop.config.json': '{"rules":{"duplicate-content":["warn",{"minChars":"30"}]}}' });
    expect(() => findConfig(root)).toThrow(ConfigError);
    expect(() => findConfig(root)).toThrow(/minChars.*number/);
  });
});

describe('custom rules through the API', () => {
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

describe('fixes', () => {
  it('keeps mixed line endings as they were', () => {
    const root = repo({ 'skills/x/SKILL.md': '---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\nallowed_tools: Read\r\n---\n\nDo x.\r\n' });
    lint(root, { fix: true, rules: [ruleById.get('unknown-frontmatter-field')!] });
    expect(readFileSync(join(root, 'skills/x/SKILL.md'), 'utf8')).toBe('---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\nallowed-tools: Read\r\n---\n\nDo x.\r\n');
  });
});

describe('fixes and byte-order marks', () => {
  it('applies a fix at the right place in a file that starts with a BOM', () => {
    const root = repo({ 'skills/x/SKILL.md': '\uFEFF---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\r\nallowed_tools: Read\r\n---\r\n\r\nDo x.\r\n' });
    lint(root, { fix: true, rules: [ruleById.get('unknown-frontmatter-field')!] });
    expect(readFileSync(join(root, 'skills/x/SKILL.md'), 'utf8')).toBe('\uFEFF---\r\nname: x\r\ndescription: Do x. Use when asked to do x.\r\nallowed-tools: Read\r\n---\r\n\r\nDo x.\r\n');
  });
});

describe('repos larger than the path index budget', () => {
  // A deep folder first in walk order, then the file the instructions mention.
  const files: Record<string, string> = { 'AGENTS.md': '# Repo\n\n- Handlers live in `src/api/handlers.ts`.\n- Run `npm run build:docs`.\n' };
  for (let i = 0; i < 30; i++) files[`aaa/deep/${i}.txt`] = '';
  files['packages/web/src/api/handlers.ts'] = '';
  files['packages/web/package.json'] = '{"scripts":{"build:docs":"x"}}';
  files['src/other.ts'] = '';
  it('does not report paths or scripts as missing when the index stopped early', () => {
    const root = repo(files);
    const r = lint(root, { pathBudget: 10, rules: [ruleById.get('broken-path-reference')!, ruleById.get('unknown-script')!] });
    expect(r.findings).toEqual([]);
  });
  it('still finds them with a budget large enough', () => {
    const root = repo(files);
    const r = lint(root, { pathBudget: 1000, rules: [ruleById.get('broken-path-reference')!, ruleById.get('unknown-script')!] });
    expect(r.findings).toEqual([]);
  });
});


describe('cli file arguments', () => {
  it('fails with exit code 2 instead of silently linting nothing for a file outside the folder', () => {
    const outer = repo({ 'a/CLAUDE.md': '# A\n\nSee [x](gone.md).\n', 'b/README.md': 'x\n' });
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'src', 'cli.ts'), '../a/CLAUDE.md'], { cwd: join(outer, 'b'), encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/outside/);
  });
});

describe('cli extra reports', () => {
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
