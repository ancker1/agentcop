import { describe, expect, it } from 'vitest';
import { formatJson, formatSarif } from '../src/formatters.ts';
import { lint } from '../src/lint.ts';
import { ruleById } from '../src/rules/index.ts';
import { repo } from './helpers.ts';

const lintText = (text: string) => lint(repo({ 'skills/x/SKILL.md': text }), { rules: [ruleById.get('unknown-frontmatter-field')!] });
const skill = '---\nname: x\ndescription: Do x. Use when asked to do x.\nallowed_tools: Read\n---\n\nDo x.\n';

describe('JSON report', () => {
  it('has a schema version and the details of each fix as line and column ranges', () => {
    const json = JSON.parse(formatJson(lintText(skill)));
    expect(json.schemaVersion).toBe(1);
    expect(json.findings[0].fix).toEqual({ start: { line: 4, column: 1 }, end: { line: 4, column: 14 }, text: 'allowed-tools' });
    expect(json.findings[0].fixable).toBe(true);
  });
});

describe('SARIF report', () => {
  const fingerprint = (text: string) => JSON.parse(formatSarif(lintText(text), '0.0.0')).runs[0].results[0].partialFingerprints;
  it('fingerprints results by rule, file and line text, so moving the line keeps the alert', () => {
    const moved = skill.replace('description:', 'license: MIT\ndescription:');
    expect(fingerprint(skill)).toEqual(fingerprint(moved));
    expect(Object.keys(fingerprint(skill))).toEqual(['agentcop/v1']);
  });
  it('gives different findings different fingerprints', () => {
    expect(fingerprint(skill)).not.toEqual(fingerprint(skill.replace('allowed_tools: Read', 'allowed_tools: Grep')));
  });
  it('lists custom rules passed to it', () => {
    const r = lintText(skill);
    const custom = { ...ruleById.get('secret')!.meta, id: 'my-rule' };
    const ids = JSON.parse(formatSarif(r, '0.0.0', [custom])).runs[0].tool.driver.rules.map((x: { id: string }) => x.id);
    expect(ids).toEqual(['my-rule']);
  });
});
