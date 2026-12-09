// Lints a corpus of real repos, pinned to commits, and compares the findings with a saved baseline,
// so a change to a rule shows every finding it adds or removes on real files.
//
//   node scripts/corpus.ts                 fetch what is missing, lint, compare with the baseline
//   node scripts/corpus.ts --update        ...and write the findings as the new baseline
//   node scripts/corpus.ts --bump          move every pin to the repo's current default branch, then lint
//   node scripts/corpus.ts --only a/b,c/d  just these repos (the baseline of the others is kept)
//   node scripts/corpus.ts --dir <path>    where the clones live (default $AGENTCOP_CORPUS_DIR or ~/.cache/agentcop-corpus)
//
// It exits 1 when findings differ from the baseline. Read the difference: a new finding is either a
// bug found or a false positive; a finding that went away is either a fix or a lost true positive.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { lint } from '../src/lint.ts';

interface Pin {
  repo: string;
  commit: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const pinsPath = join(here, 'corpus', 'repos.json');
const baselinePath = join(here, 'corpus', 'baseline.tsv');

const { values: args } = parseArgs({
  options: {
    update: { type: 'boolean', default: false },
    bump: { type: 'boolean', default: false },
    only: { type: 'string' },
    dir: { type: 'string' },
  },
});
const dir = args.dir ?? process.env['AGENTCOP_CORPUS_DIR'] ?? join(homedir(), '.cache', 'agentcop-corpus');

function git(cwd: string, ...a: string[]): { ok: boolean; out: string } {
  const r = spawnSync('git', ['-c', 'core.longpaths=true', '-c', 'advice.detachedHead=false', ...a], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

/** Clone or move a repo to its pinned commit, with no history. Returns the checkout, or undefined if it failed. */
function checkout(pin: Pin): string | undefined {
  const path = join(dir, pin.repo.replace('/', '__'));
  if (!existsSync(join(path, '.git'))) {
    mkdirSync(path, { recursive: true });
    git(path, 'init', '-q');
    git(path, 'remote', 'add', 'origin', `https://github.com/${pin.repo}.git`);
  }
  if (git(path, 'rev-parse', 'HEAD').out === pin.commit) return path;
  console.error(`fetching ${pin.repo} at ${pin.commit.slice(0, 10)}`);
  const fetched = git(path, 'fetch', '-q', '--depth', '1', 'origin', pin.commit);
  if (!fetched.ok) return void console.error(`  ${pin.repo}: fetch failed: ${fetched.out}`);
  const done = git(path, 'checkout', '-q', '--force', '--detach', 'FETCH_HEAD');
  if (!done.ok) return void console.error(`  ${pin.repo}: checkout failed: ${done.out}`);
  git(path, 'clean', '-qfdx');
  return path;
}

function headOf(repo: string): string | undefined {
  const r = spawnSync('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split(/\s/)[0] : undefined;
}

let pins = JSON.parse(readFileSync(pinsPath, 'utf8')) as Pin[];
if (args.bump) {
  pins = pins.map((p) => ({ ...p, commit: headOf(p.repo) ?? p.commit }));
  writeFileSync(pinsPath, `${JSON.stringify(pins, null, 2)}\n`);
}
const only = args.only ? new Set(args.only.split(',').map((s) => s.trim())) : undefined;
for (const r of only ?? []) if (!pins.some((p) => p.repo === r)) throw new Error(`${r} is not in ${pinsPath}`);

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const lines: string[] = [];
const linted = new Set<string>();
let failed = 0;
for (const pin of pins) {
  if (only && !only.has(pin.repo)) continue;
  const path = checkout(pin);
  if (!path) {
    failed++;
    continue;
  }
  const result = lint(path);
  linted.add(pin.repo);
  for (const f of result.findings) lines.push([pin.repo, `${f.file}:${f.line}`, f.ruleId, f.severity, clean(f.message)].join('\t'));
  console.error(`${pin.repo}: ${result.files.length} files, ${result.configs.length} config files, ${result.findings.length} findings`);
}

const baseline = existsSync(baselinePath) ? readFileSync(baselinePath, 'utf8').split('\n').filter(Boolean) : [];
// Findings of repos not linted in this run (--only, or a failed fetch) stay as they were.
const kept = baseline.filter((l) => !linted.has(l.split('\t')[0]!));
const now = [...kept, ...lines].sort();

const count = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
};
const before = count(baseline);
const after = count(now);
const added: string[] = [];
const removed: string[] = [];
for (const [l, n] of after) for (let i = before.get(l) ?? 0; i < n; i++) added.push(l);
for (const [l, n] of before) for (let i = after.get(l) ?? 0; i < n; i++) removed.push(l);

const show = (sign: string, xs: string[]) => {
  for (const l of xs) {
    const [repo, at, rule, severity, message] = l.split('\t');
    console.log(`${sign} ${rule} ${severity} ${repo} ${at}\n    ${message}`);
  }
};
show('+', added);
show('-', removed);

const byRule = new Map<string, [number, number]>();
for (const l of added) {
  const r = l.split('\t')[2]!;
  byRule.set(r, [(byRule.get(r)?.[0] ?? 0) + 1, byRule.get(r)?.[1] ?? 0]);
}
for (const l of removed) {
  const r = l.split('\t')[2]!;
  byRule.set(r, [byRule.get(r)?.[0] ?? 0, (byRule.get(r)?.[1] ?? 0) + 1]);
}
console.log(`\n${linted.size} repos linted, ${now.length} findings; ${added.length} new, ${removed.length} gone${failed ? `; ${failed} repos could not be fetched` : ''}.`);
for (const [r, [a, d]] of [...byRule].sort()) console.log(`  ${r}: +${a} -${d}`);

if (args.update) {
  writeFileSync(baselinePath, now.length ? `${now.join('\n')}\n` : '');
  console.log(`Wrote ${baselinePath}.`);
} else if (added.length || removed.length) {
  console.log('Findings differ from the baseline. Review them, then run with --update to accept.');
  process.exitCode = 1;
}
if (failed) process.exitCode = 1;
