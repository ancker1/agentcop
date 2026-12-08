#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CONFIG_FILES, ConfigError, findConfig, loadConfigFile, STARTER_CONFIG } from './config.ts';
import { colors, formatJson, formatPretty, formatSarif } from './formatters.ts';
import { runHook } from './hook.ts';
import { lint } from './lint.ts';
import { officialRules, rules } from './rules/index.ts';
import { officialAvailability } from './rules/official.ts';
import { startServer } from './lsp.ts';
import { badgeMarkdown } from './score.ts';
import type { Config } from './types.ts';

const HELP = `agentcop: lint your AI agent instructions

Usage
  agentcop [dir]              Lint every agent file under dir (default: .)
  agentcop <files...>         Lint only these files (for pre-commit hooks)
  agentcop init               Write a starter agentcop.config.json
  agentcop hook               Claude Code hook: lint the file in the PostToolUse JSON on stdin
  agentcop lsp                Language server over stdio, for editors

Options
  -f, --format <name>    pretty (default), json or sarif
  -o, --output <file>    Write the report to a file instead of stdout
      --json-file <file>  Also write a JSON report, whatever the format
      --sarif-file <file> Also write a SARIF report, whatever the format
      --fix              Fix what can be fixed automatically
      --official         Also run claude plugin validate and skills-ref, if installed
  -c, --config <file>    Use this config file
  -q, --quiet            Report errors only
      --max-warnings <n> Fail if there are more than n warnings
      --min-score <n>    Fail if context health is below n
      --badge            Print a README badge with the score
      --list-rules       List all rules
      --no-color         Plain output
  -v, --version          Print the version
  -h, --help             Show this help

Checks CLAUDE.md, AGENTS.md, GEMINI.md, .github/copilot-instructions.md,
SKILL.md, .claude/{agents,commands,rules}/, .cursor/rules/, and Claude Code
settings, plugin hooks and .mcp.json.
Exit code 1 when there are errors (or limits are exceeded), 2 on bad usage.
`;

function version(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [join(here, '..', 'package.json'), join(here, 'package.json')]) {
    if (existsSync(p)) return (JSON.parse(readFileSync(p, 'utf8')) as { version: string }).version;
  }
  return '0.0.0';
}

export function main(argv: string[]): number {
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        format: { type: 'string', short: 'f', default: 'pretty' },
        output: { type: 'string', short: 'o' },
        'json-file': { type: 'string' },
        'sarif-file': { type: 'string' },
        fix: { type: 'boolean', default: false },
        official: { type: 'boolean', default: false },
        config: { type: 'string', short: 'c' },
        quiet: { type: 'boolean', short: 'q', default: false },
        'max-warnings': { type: 'string' },
        'min-score': { type: 'string' },
        badge: { type: 'boolean', default: false },
        'list-rules': { type: 'boolean', default: false },
        'no-color': { type: 'boolean', default: false },
        version: { type: 'boolean', short: 'v', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (e) {
    process.stderr.write(`agentcop: ${(e as Error).message}\nRun agentcop --help for usage.\n`);
    return 2;
  }
  const { values: o, positionals } = args;
  const useColor = !o['no-color'] && !o.output && !process.env['NO_COLOR'] && (process.stdout.isTTY || !!process.env['FORCE_COLOR']);
  const c = colors(useColor);

  if (o.help) return void process.stdout.write(HELP), 0;
  if (o.version) return void process.stdout.write(`${version()}\n`), 0;
  if (o['list-rules']) {
    const all = [...rules, ...officialRules];
    const width = Math.max(...all.map((r) => r.meta.id.length));
    for (const r of all) {
      process.stdout.write(`${r.meta.id.padEnd(width)}  ${r.meta.severity.padEnd(5)}  ${r.meta.fixable ? 'fix' : '   '}  ${c.dim(r.meta.description)}\n`);
    }
    return 0;
  }

  if (positionals[0] === 'lsp') {
    // Runs until the editor sends `exit` or closes stdin.
    startServer();
    return 0;
  }

  if (positionals[0] === 'hook') {
    // A hook must never block an edit: any failure is silent.
    try {
      const { code, stderr } = runHook(readFileSync(0, 'utf8'));
      if (stderr) process.stderr.write(stderr);
      return code;
    } catch {
      return 0;
    }
  }

  if (positionals[0] === 'init') {
    const target = resolve(positionals[1] ?? '.', 'agentcop.config.json');
    if (CONFIG_FILES.some((n) => existsSync(join(dirname(target), n)))) {
      process.stderr.write('agentcop: a config file already exists here.\n');
      return 2;
    }
    writeFileSync(target, STARTER_CONFIG);
    process.stdout.write(`Wrote ${target}\n`);
    return 0;
  }

  if (!['pretty', 'json', 'sarif'].includes(o.format!)) {
    process.stderr.write(`agentcop: unknown format "${o.format}". Use pretty, json or sarif.\n`);
    return 2;
  }
  const num = (name: 'max-warnings' | 'min-score') => {
    const v = o[name];
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new ConfigError(`--${name} needs a whole number, got "${v}".`);
    return n;
  };

  try {
    const maxWarnings = num('max-warnings');
    const minScore = num('min-score');
    let root = '.';
    let files: string[] | undefined;
    if (positionals.length === 1 && existsSync(positionals[0]!) && statSync(positionals[0]!).isDirectory()) root = positionals[0]!;
    else if (positionals.length > 0) {
      const missing = positionals.find((p) => !existsSync(p));
      if (missing) throw new ConfigError(`No such file or folder: ${missing}`);
      // Paths are linted relative to the current folder; one outside it would be skipped silently.
      const outside = positionals.find((p) => relative(resolve(root), resolve(p)).startsWith('..'));
      if (outside) throw new ConfigError(`${outside} is outside the current folder. Run agentcop from a folder that contains it.`);
      files = positionals;
    }
    let config: Config = {};
    if (o.config) config = loadConfigFile(o.config);
    else config = findConfig(resolve(root))?.config ?? {};

    if (o.official) {
      // Say which validators ran, on stderr so JSON and SARIF on stdout stay clean.
      const missing = Object.entries(officialAvailability()).filter(([, ok]) => !ok).map(([id]) => (id === 'skills-ref' ? 'skills-ref' : 'claude'));
      if (missing.length) process.stderr.write(c.dim(`--official: ${missing.join(' and ')} not installed, skipped.\n`));
    }
    const result = lint(root, { config, files, fix: o.fix, official: o.official });
    const metas = (o.official ? [...rules, ...officialRules] : rules).map((r) => r.meta);
    // Count before --quiet hides warnings, so --max-warnings still applies.
    const errors = result.findings.filter((f) => f.severity === 'error').length;
    const warnings = result.findings.filter((f) => f.severity === 'warn').length;
    // Extra reports, for the GitHub Action, which needs SARIF and JSON from the same run. Written
    // before --quiet filters findings, so they always hold the full result.
    if (o['json-file']) writeFileSync(o['json-file'], `${formatJson(result)}\n`);
    if (o['sarif-file']) writeFileSync(o['sarif-file'], `${formatSarif(result, version(), metas)}\n`);
    if (o.quiet) result.findings = result.findings.filter((f) => f.severity === 'error');

    let report: string;
    if (o.format === 'json') report = formatJson(result);
    else if (o.format === 'sarif') report = formatSarif(result, version(), metas);
    else report = formatPretty(result, c);
    if (o.badge && o.format === 'pretty') report += `\n\nREADME badge:\n${badgeMarkdown(result.score)}`;

    if (o.output) writeFileSync(o.output, `${report}\n`);
    else process.stdout.write(`${report}\n`);

    if (errors > 0) return 1;
    if (maxWarnings !== undefined && warnings > maxWarnings) {
      process.stderr.write(`agentcop: ${warnings} warnings, more than --max-warnings ${maxWarnings}.\n`);
      return 1;
    }
    if (minScore !== undefined && result.score < minScore) {
      process.stderr.write(`agentcop: context health ${result.score} is below --min-score ${minScore}.\n`);
      return 1;
    }
    return 0;
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`agentcop: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
}

// npm links bin entries as symlinks, so compare real paths.
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const isMain = !!process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url));
if (isMain) process.exitCode = main(process.argv.slice(2));
