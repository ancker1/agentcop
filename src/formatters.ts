import { isAbsolute, join, relative, sep } from 'node:path';
import { rules } from './rules/index.ts';
import { scoreColor } from './score.ts';
import { formatTokens, plural } from './text.ts';
import type { LintResult, Severity } from './types.ts';

export const REPO_URL = 'https://github.com/ancker1/agentcop';
export const docsUrl = (id: string) => `${REPO_URL}/blob/main/docs/rules.md#${id}`;

export interface Colors {
  red(s: string): string;
  yellow(s: string): string;
  blue(s: string): string;
  green(s: string): string;
  dim(s: string): string;
  bold(s: string): string;
  underline(s: string): string;
}

export function colors(enabled: boolean): Colors {
  const wrap = (open: number, close: number) => (s: string) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : s);
  return { red: wrap(31, 39), yellow: wrap(33, 39), blue: wrap(34, 39), green: wrap(32, 39), dim: wrap(2, 22), bold: wrap(1, 22), underline: wrap(4, 24) };
}

export function formatPretty(result: LintResult, c: Colors, opts: { cwd?: string } = {}): string {
  const out: string[] = [];
  const sevLabel: Record<Severity, string> = { error: c.red('error'), warn: c.yellow('warn '), info: c.blue('info ') };
  const byFile = new Map<string, typeof result.findings>();
  for (const f of result.findings) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
  const display = (p: string) => {
    const rel = relative(opts.cwd ?? process.cwd(), `${result.root}/${p}`).replace(/\\/g, '/');
    return rel.startsWith('..') ? p : rel || p;
  };
  for (const [file, list] of byFile) {
    out.push('', c.underline(display(file)));
    const posWidth = Math.max(...list.map((f) => `${f.line}:${f.column}`.length));
    for (const f of list) {
      const pos = `${f.line}:${f.column}`.padEnd(posWidth);
      out.push(`  ${c.dim(pos)}  ${sevLabel[f.severity]}  ${f.message}  ${c.dim(f.ruleId)}${f.fix ? c.dim(' (fixable)') : ''}`);
    }
  }
  const n = { error: 0, warn: 0, info: 0 };
  for (const f of result.findings) n[f.severity]++;
  const fixable = result.findings.filter((f) => f.fix).length;
  out.push('');
  if (result.files.length === 0) {
    out.push(c.yellow('No agent files found (CLAUDE.md, AGENTS.md, SKILL.md, .claude/, .cursor/rules/).'));
    return out.join('\n');
  }
  const scoreText = `context health ${result.score}/100`;
  const color = scoreColor(result.score);
  const paint = color === 'brightgreen' || color === 'green' ? c.green : color === 'red' || color === 'orange' ? c.red : c.yellow;
  const parts = [
    result.findings.length === 0 ? c.green('✔ No problems') : `${n.error ? c.red(`✖ ${plural(n.error, 'error')}`) : c.green('✔ 0 errors')}, ${plural(n.warn, 'warning')}, ${n.info} info`,
    c.bold(paint(scoreText)),
    `${plural(result.files.length, 'file')} checked`,
    `~${formatTokens(result.alwaysLoadedTokens)} tokens loaded every session`,
  ];
  out.push(parts.join(c.dim('  ·  ')));
  if (result.fixed) out.push(c.green(`Fixed ${plural(result.fixed, 'problem')}.`));
  else if (fixable) out.push(c.dim(`${plural(fixable, 'problem')} can be fixed with --fix.`));
  return out.join('\n');
}

export function formatJson(result: LintResult): string {
  return JSON.stringify(
    {
      score: result.score,
      alwaysLoadedTokens: result.alwaysLoadedTokens,
      fixed: result.fixed,
      files: result.files.map((f) => ({ path: f.path, kind: f.kind, alwaysLoaded: f.alwaysLoaded })),
      findings: result.findings.map(({ fix, ...f }) => ({ ...f, fixable: !!fix })),
    },
    null,
    2,
  );
}

/**
 * Code scanning resolves SARIF paths against the checkout, so when a subfolder is linted the
 * paths must be relative to the working directory (the repo root in CI), not to that subfolder.
 */
function sarifUri(root: string, file: string): string {
  const rel = relative(process.cwd(), join(root, file)).split(sep).join('/');
  return rel.startsWith('..') || isAbsolute(rel) ? file : rel;
}

export function formatSarif(result: LintResult, version: string): string {
  const level = { error: 'error', warn: 'warning', info: 'note' } as const;
  return JSON.stringify(
    {
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'agentcop',
              version,
              informationUri: REPO_URL,
              rules: rules.map((r) => ({
                id: r.meta.id,
                shortDescription: { text: r.meta.description },
                fullDescription: { text: r.meta.rationale },
                helpUri: docsUrl(r.meta.id),
                defaultConfiguration: { level: level[r.meta.severity] },
                properties: { category: r.meta.category },
              })),
            },
          },
          results: result.findings.map((f) => ({
            ruleId: f.ruleId,
            level: level[f.severity],
            message: { text: f.message },
            locations: [{ physicalLocation: { artifactLocation: { uri: sarifUri(result.root, f.file) }, region: { startLine: f.line, startColumn: f.column } } }],
          })),
        },
      ],
    },
    null,
    2,
  );
}
