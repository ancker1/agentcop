import { describe, expect, it } from 'vitest';
import { findConfig, ConfigError } from '../src/config.ts';
import { lint } from '../src/lint.ts';
import { ruleById } from '../src/rules/index.ts';
import { repo } from './helpers.ts';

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
