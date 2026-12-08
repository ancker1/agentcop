import { describe, expect, it } from 'vitest';
import { summarize } from '../scripts/action-summary.ts';

const report = {
  schemaVersion: 1,
  score: 72,
  files: ['CLAUDE.md', '.mcp.json'],
  findings: [
    { ruleId: 'vague-instruction', severity: 'info', message: '"be careful" gives nothing to act on.', file: 'CLAUDE.md', line: 9 },
    { ruleId: 'broken-link', severity: 'error', message: 'Link target `docs/x.md` does not exist | moved?', file: 'CLAUDE.md', line: 3 },
    { ruleId: 'mcp-server', severity: 'warn', message: 'Server `db` uses SSE.', file: '.mcp.json', line: 4 },
  ],
};
const env = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'abc123' };

describe('action summary', () => {
  it('shows the score, the counts, and findings errors first, linked to their lines', () => {
    const md = summarize(report, { env, path: '.' });
    expect(md).toMatch(/^### agentcop: context health 72\/100/);
    expect(md).toContain('1 error, 1 warning and 1 info in 2 files');
    const rows = md.split('\n').filter((l) => /^\| (error|warn|info) /.test(l));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('[CLAUDE.md:3](https://github.com/o/r/blob/abc123/CLAUDE.md#L3)');
    expect(rows[0]).toContain('does not exist \\| moved?');
    expect(rows[1]).toContain('mcp-server');
    expect(rows[2]).toContain('vague-instruction');
  });
  it('prefixes the linted folder in links', () => {
    expect(summarize(report, { env, path: './packages/web/' })).toContain('(https://github.com/o/r/blob/abc123/packages/web/CLAUDE.md#L3)');
  });
  it('limits the table and says how many more there are', () => {
    const many = { ...report, findings: Array.from({ length: 30 }, (_, i) => ({ ...report.findings[1]!, line: i + 1 })) };
    const md = summarize(many, { env, path: '.', limit: 25 });
    expect(md.split('\n').filter((l) => /^\| (error|warn|info) /.test(l))).toHaveLength(25);
    expect(md).toContain('5 more');
  });
  it('says so when there is nothing to report', () => {
    expect(summarize({ ...report, score: 100, findings: [] }, { env, path: '.' })).toContain('No problems found in 2 files.');
  });
});
