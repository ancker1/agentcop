// Writes the GitHub Action's job summary from agentcop's JSON report.
// It reads the JSON rather than calling agentcop, so it works with any version a workflow pins.
// Usage: node scripts/action-summary.ts <report.json> <linted path>   (appends to $GITHUB_STEP_SUMMARY)
import { appendFileSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Finding {
  ruleId: string;
  severity: string;
  message: string;
  file: string;
  line: number;
}
interface Report {
  score: number;
  files: string[] | number;
  findings: Finding[];
}

const ORDER: Record<string, number> = { error: 0, warn: 1, info: 2 };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 || word === 'info' ? '' : 's'}`;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function summarize(report: Report, opts: { env: Record<string, string | undefined>; path: string; limit?: number }): string {
  const { env, limit = 25 } = opts;
  const files = typeof report.files === 'number' ? report.files : report.files.length;
  const count = (s: string) => report.findings.filter((f) => f.severity === s).length;
  const out = [`### agentcop: context health ${report.score}/100`, ''];
  if (!report.findings.length) {
    out.push(`No problems found in ${plural(files, 'file')}.`);
    return out.join('\n') + '\n';
  }
  const parts = [plural(count('error'), 'error'), plural(count('warn'), 'warning'), plural(count('info'), 'info')];
  out.push(`${parts.slice(0, -1).join(', ')} and ${parts.at(-1)} in ${plural(files, 'file')}.`, '');
  const base = posix.normalize(opts.path.replaceAll('\\', '/')).replace(/^\.\/?$/, '').replace(/\/$/, '');
  const repo = env['GITHUB_SERVER_URL'] && env['GITHUB_REPOSITORY'] && env['GITHUB_SHA'] ? `${env['GITHUB_SERVER_URL']}/${env['GITHUB_REPOSITORY']}/blob/${env['GITHUB_SHA']}` : null;
  const sorted = [...report.findings].sort((a, b) => (ORDER[a.severity] ?? 3) - (ORDER[b.severity] ?? 3) || a.file.localeCompare(b.file) || a.line - b.line);
  out.push('| Severity | Where | Rule | Problem |', '| --- | --- | --- | --- |');
  for (const f of sorted.slice(0, limit)) {
    const where = `${f.file}:${f.line}`;
    const link = repo ? `[${where}](${repo}/${base ? `${base}/` : ''}${f.file}#L${f.line})` : `\`${where}\``;
    out.push(`| ${f.severity} | ${link} | \`${f.ruleId}\` | ${cell(f.message)} |`);
  }
  if (sorted.length > limit) out.push('', `${sorted.length - limit} more in the job log and in code scanning.`);
  return out.join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [reportPath, path = '.'] = process.argv.slice(2);
  const target = process.env['GITHUB_STEP_SUMMARY'];
  if (reportPath && target) {
    const report = JSON.parse(readFileSync(reportPath, 'utf8')) as Report;
    appendFileSync(target, summarize(report, { env: process.env, path }));
  }
}
