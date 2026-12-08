import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import { officialAvailability } from '../src/rules/official.ts';
import { repo } from './helpers.ts';

/** A stand-in for an external validator: a node script that prints `out` to `stream` and exits with `code`. */
function fake(dir: string, name: string, out: string, stream: 'stdout' | 'stderr', code: number): string {
  const script = join(dir, `${name}.mjs`);
  writeFileSync(script, `process.${stream}.write(${JSON.stringify(out)}); process.exitCode = ${code};\n`);
  return `"${process.execPath}" "${script}"`;
}

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

const plugin = {
  'p/.claude-plugin/plugin.json': '{\n  "name": "p",\n  "bogus": 1\n}\n',
  'p/skills/x/SKILL.md': '---\nname: x\ndescription: Do x. Use when asked to do x.\n---\n\nDo x.\n',
};

describe('official validators', () => {
  it('merges claude plugin validate errors and warnings into the report, at the field they name', () => {
    const root = repo(plugin);
    const report = {
      manifest: { file: join(root, 'p/.claude-plugin/plugin.json'), errors: [], warnings: [{ path: 'bogus', message: "Unknown field 'bogus'." }] },
      contents: [{ file: join(root, 'p/skills/x/SKILL.md'), errors: [{ path: 'name', message: 'Name is reserved.' }], warnings: [] }],
    };
    process.env['AGENTCOP_CLAUDE_COMMAND'] = fake(root, 'claude', JSON.stringify(report), 'stdout', 1);
    process.env['AGENTCOP_SKILLS_REF_COMMAND'] = 'agentcop-missing-command-xyz';
    const r = lint(root, { official: true });
    const found = r.findings.filter((f) => f.ruleId === 'claude-plugin-validate').map((f) => `${f.severity} ${f.file}:${f.line} ${f.message}`);
    expect(found).toEqual(['warn p/.claude-plugin/plugin.json:3 claude plugin validate: Unknown field \'bogus\'.', 'error p/skills/x/SKILL.md:2 claude plugin validate: Name is reserved.']);
  });

  it('merges skills-ref errors for each skill', () => {
    const root = repo(plugin);
    process.env['AGENTCOP_CLAUDE_COMMAND'] = 'agentcop-missing-command-xyz';
    process.env['AGENTCOP_SKILLS_REF_COMMAND'] = fake(root, 'skills-ref', 'Validation failed for p/skills/x:\n  - Description exceeds 1024 characters\n', 'stderr', 1);
    const r = lint(root, { official: true });
    expect(r.findings.filter((f) => f.ruleId === 'skills-ref').map((f) => `${f.severity} ${f.file}:${f.line} ${f.message}`)).toEqual([
      'error p/skills/x/SKILL.md:3 skills-ref: Description exceeds 1024 characters',
    ]);
  });

  it('does not run them unless asked, and says which are installed', () => {
    const root = repo(plugin);
    process.env['AGENTCOP_CLAUDE_COMMAND'] = fake(root, 'claude', '{', 'stdout', 1);
    process.env['AGENTCOP_SKILLS_REF_COMMAND'] = 'agentcop-missing-command-xyz';
    expect(lint(root).findings.filter((f) => f.ruleId === 'claude-plugin-validate')).toEqual([]);
    expect(officialAvailability()).toEqual({ 'claude-plugin-validate': true, 'skills-ref': false });
  });

  it('reports output it cannot read instead of failing silently', () => {
    const root = repo(plugin);
    process.env['AGENTCOP_CLAUDE_COMMAND'] = fake(root, 'claude', 'Error: something broke', 'stderr', 2);
    process.env['AGENTCOP_SKILLS_REF_COMMAND'] = 'agentcop-missing-command-xyz';
    const r = lint(root, { official: true });
    expect(r.findings.filter((f) => f.ruleId === 'claude-plugin-validate').map((f) => f.message)).toEqual([expect.stringMatching(/could not read.*something broke/)]);
  });
});
