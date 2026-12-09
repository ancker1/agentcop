// Compares the lists in src/data/vendors.ts with the tools' own documentation and schemas, and
// reports what was added or removed upstream. Run by hand or by the `upstream` workflow:
//
//   node scripts/check-upstream.ts
//
// It exits 1 when a list differs. Update vendors.ts (and its "Last verified" line), then rerun.
// A source that cannot be fetched or parsed is reported as an error rather than as a difference.
import { appendFileSync } from 'node:fs';
import * as vendors from '../src/data/vendors.ts';

interface Check {
  name: string;
  source: string;
  /** What upstream lists. */
  upstream: string[];
  /** What agentcop has. */
  ours: readonly string[];
  /** Only report names upstream has and agentcop lacks (for lists agentcop keeps longer on purpose). */
  oneWay?: boolean;
}

const CLAUDE = 'https://code.claude.com/docs/en/';

async function get(url: string): Promise<string> {
  const r = await fetch(url, { headers: { 'user-agent': 'agentcop-upstream-check' } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
}

/** The lines of a Markdown section, from its heading to the next heading of the same or a higher level. */
function section(md: string, heading: RegExp): string {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6} /.test(l) && heading.test(l));
  if (start < 0) throw new Error(`no heading matching ${heading}`);
  const level = /^#+/.exec(lines[start]!)![0].length;
  let end = start + 1;
  while (end < lines.length && !(/^#{1,6} /.test(lines[end]!) && /^#+/.exec(lines[end]!)![0].length <= level)) end++;
  return lines.slice(start, end).join('\n');
}

/** The rows (cells, trimmed) of the first table whose header row matches, up to the end of the table. */
function table(md: string, header: RegExp): string[][] {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('|') && header.test(l));
  if (start < 0) throw new Error(`no table with a header matching ${header}`);
  const rows: string[][] = [];
  for (let i = start + 2; i < lines.length && lines[i]!.startsWith('|'); i++) {
    rows.push(lines[i]!.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()));
  }
  if (rows.length === 0) throw new Error(`the table with a header matching ${header} is empty`);
  return rows;
}

/** The first `code` span in a cell: `Bash` and [`acceptEdits`](#...) both give the name. */
const code = (cell: string | undefined): string | undefined => /`([^`]+)`/.exec(cell ?? '')?.[1];

const names = (rows: string[][], col = 0) => rows.map((r) => code(r[col])).filter((x): x is string => !!x);

async function claudeChecks(): Promise<Check[]> {
  const [tools, hooks, modes, subagents, skills, settings] = (await Promise.all(
    ['tools-reference.md', 'hooks.md', 'permission-modes.md', 'sub-agents.md', 'skills.md', 'settings-reference.md'].map((p) => get(CLAUDE + p)),
  )) as [string, string, string, string, string, string];
  const toolRows = table(tools, /^\| Tool \| Description \|/);
  const removed = (r: string[]) => /^Removed in\b/i.test(r[1] ?? '');
  const index = table(settings, /^\| Key \| Description \| Topic \| Scope \|/);
  const keys = (pick: (key: string, scope: string) => boolean) => index.flatMap((r) => (code(r[0]) && pick(code(r[0])!, r[3] ?? '') ? [code(r[0])!] : []));
  const handlerRow = table(section(hooks, /^#### Common fields/), /^\| Field \| Required \|/).find((r) => code(r[0]) === 'type');
  return [
    { name: 'Claude Code built-in tools (BUILTIN_TOOLS)', source: `${CLAUDE}tools-reference`, upstream: names(toolRows.filter((r) => !removed(r))), ours: vendors.BUILTIN_TOOLS },
    { name: 'Claude Code removed tools (LEGACY_TOOLS)', source: `${CLAUDE}tools-reference`, upstream: names(toolRows.filter(removed)), ours: vendors.LEGACY_TOOLS, oneWay: true },
    { name: 'Hook events (HOOK_EVENTS)', source: `${CLAUDE}hooks`, upstream: names(table(section(hooks, /^## Hook lifecycle/), /^\| Event \| When it fires \|/)), ours: vendors.HOOK_EVENTS },
    { name: 'Hook handler types (HOOK_TYPES)', source: `${CLAUDE}hooks`, upstream: [...(handlerRow?.[2] ?? '').matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!), ours: vendors.HOOK_TYPES },
    {
      name: 'Permission modes (PERMISSION_MODES)',
      source: `${CLAUDE}permission-modes`,
      // `manual` is an alias for `default`, given below the table.
      upstream: [...names(table(section(modes, /^## Available modes/), /^\| Mode \|/)), ...(/`manual` as an alias/.test(modes) ? ['manual'] : [])],
      ours: vendors.PERMISSION_MODES,
    },
    { name: 'Subagent frontmatter (KNOWN_FIELDS.agent)', source: `${CLAUDE}sub-agents`, upstream: names(table(section(subagents, /^### Frontmatter reference/), /^\| Field \| Required \|/)), ours: vendors.KNOWN_FIELDS.agent ?? [] },
    { name: 'Skill frontmatter (SKILL_FIELDS)', source: `${CLAUDE}skills`, upstream: names(table(section(skills, /^### Frontmatter reference/), /^\| Field \| Required \|/)), ours: vendors.SKILL_FIELDS },
    { name: 'settings.json keys (SETTINGS_KEYS)', source: `${CLAUDE}settings-reference`, upstream: [...new Set(keys((_, s) => !/Global config/i.test(s)).map((k) => k.split('.')[0]!))], ours: vendors.SETTINGS_KEYS },
    { name: '~/.claude.json keys (GLOBAL_CONFIG_KEYS)', source: `${CLAUDE}settings-reference`, upstream: keys((k, s) => !k.includes('.') && /Global config/i.test(s)), ours: vendors.GLOBAL_CONFIG_KEYS },
    {
      name: '`permissions` keys (PERMISSIONS_KEYS)',
      source: `${CLAUDE}settings-reference`,
      // `disableAutoMode` is documented as a top-level key that is also read inside `permissions`.
      upstream: [...keys((k) => k.startsWith('permissions.')).map((k) => k.slice('permissions.'.length)), 'disableAutoMode'],
      ours: vendors.PERMISSIONS_KEYS,
    },
  ];
}

type Schema = { $ref?: string; enum?: unknown[]; const?: unknown; properties?: Record<string, Schema>; allOf?: Schema[]; anyOf?: Schema[]; oneOf?: Schema[] };

/** Every string a JSON Schema allows by `enum` or `const`, following `$ref`, `allOf`, `anyOf` and `oneOf`. */
function enumStrings(root: { definitions?: Record<string, Schema>; $defs?: Record<string, Schema> }, s: Schema | undefined, seen = new Set<string>()): string[] {
  if (!s) return [];
  if (s.$ref) {
    const name = s.$ref.split('/').pop()!;
    if (seen.has(name)) return [];
    seen.add(name);
    return enumStrings(root, root.definitions?.[name] ?? root.$defs?.[name], seen);
  }
  const out = [...(s.enum ?? []), s.const].filter((x): x is string => typeof x === 'string');
  for (const k of ['allOf', 'anyOf', 'oneOf'] as const) for (const x of s[k] ?? []) out.push(...enumStrings(root, x, seen));
  return out;
}

/** The quoted strings of a Rust `const NAME: &[&str] = &[...]`. */
function rustStrings(source: string, name: string): string[] {
  const m = new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(source);
  if (!m) throw new Error(`no ${name} in the Codex source`);
  return [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
}

const CODEX = 'https://raw.githubusercontent.com/openai/codex/main/codex-rs/';

async function codexChecks(): Promise<Check[]> {
  const schemaUrl = `${CODEX}core/config.schema.json`;
  const schema = JSON.parse(await get(schemaUrl)) as Schema & { definitions?: Record<string, Schema> };
  const loaderUrl = `${CODEX}config/src/loader/mod.rs`;
  const loader = await get(loaderUrl);
  const props = schema.properties ?? {};
  const enums = Object.entries(props).filter(([, s]) => enumStrings(schema, s).length > 0);
  return [
    { name: 'Codex config.toml keys (CODEX_KEYS)', source: schemaUrl, upstream: Object.keys(props), ours: vendors.CODEX_KEYS },
    { name: 'Codex keys with fixed values (CODEX_ENUMS)', source: schemaUrl, upstream: enums.map(([k]) => k), ours: Object.keys(vendors.CODEX_ENUMS) },
    ...enums.map(([k, s]): Check => ({ name: `Codex \`${k}\` values (CODEX_ENUMS.${k})`, source: schemaUrl, upstream: enumStrings(schema, s), ours: vendors.CODEX_ENUMS[k] ?? [] })),
    { name: 'Keys Codex ignores in a project (CODEX_PROJECT_DENYLIST)', source: loaderUrl, upstream: rustStrings(loader, 'PROJECT_LOCAL_CONFIG_DENYLIST'), ours: vendors.CODEX_PROJECT_DENYLIST },
  ];
}

const GEMINI = 'https://raw.githubusercontent.com/google-gemini/gemini-cli/main/';

async function geminiChecks(): Promise<Check[]> {
  const schemaUrl = `${GEMINI}schemas/settings.schema.json`;
  const schema = JSON.parse(await get(schemaUrl)) as Schema;
  const loaderUrl = `${GEMINI}packages/cli/src/services/FileCommandLoader.ts`;
  const loader = await get(loaderUrl);
  const props = schema.properties ?? {};
  // The keys of the zod object that validates a command file.
  const commandSchema = /TomlCommandDefSchema = z\.object\(\{([\s\S]*?)\n\}\);/.exec(loader)?.[1] ?? '';
  const sections = Object.entries(props).filter(([, s]) => s.properties);
  return [
    { name: 'Gemini CLI settings.json keys (GEMINI_SETTINGS)', source: schemaUrl, upstream: Object.keys(props), ours: Object.keys(vendors.GEMINI_SETTINGS) },
    ...sections.map(([k, s]): Check => ({ name: `Gemini CLI \`${k}\` settings (GEMINI_SETTINGS.${k})`, source: schemaUrl, upstream: Object.keys(s.properties!), ours: vendors.GEMINI_SETTINGS[k] ?? [] })),
    { name: 'Gemini CLI command keys (GEMINI_COMMAND_KEYS)', source: loaderUrl, upstream: [...commandSchema.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]!), ours: vendors.GEMINI_COMMAND_KEYS },
  ];
}

const sources: [string, () => Promise<Check[]>][] = [
  ['Claude Code docs', claudeChecks],
  ['Codex schema and source', codexChecks],
  ['Gemini CLI schema and source', geminiChecks],
];

const out: string[] = ['# Upstream check', ''];
let drift = 0;
let errors = 0;
for (const [label, load] of sources) {
  let checks: Check[];
  try {
    checks = await load();
  } catch (e) {
    errors++;
    out.push(`- **${label}**: could not read: ${(e as Error).message}`);
    continue;
  }
  for (const c of checks) {
    if (c.upstream.length === 0) {
      errors++;
      out.push(`- **${c.name}**: found nothing in ${c.source}; the page layout may have changed.`);
      continue;
    }
    const ours = new Set(c.ours);
    const theirs = new Set(c.upstream);
    const added = [...theirs].filter((x) => !ours.has(x)).sort();
    const gone = c.oneWay ? [] : [...ours].filter((x) => !theirs.has(x)).sort();
    if (added.length === 0 && gone.length === 0) {
      out.push(`- ${c.name}: up to date (${theirs.size}).`);
      continue;
    }
    drift++;
    out.push(`- **${c.name}** differs from ${c.source}:`);
    if (added.length) out.push(`  - upstream, missing here: ${added.map((x) => `\`${x}\``).join(', ')}`);
    if (gone.length) out.push(`  - here, no longer upstream: ${gone.map((x) => `\`${x}\``).join(', ')}`);
  }
}
out.push('', drift || errors ? `${drift} lists differ, ${errors} sources could not be checked. Update src/data/vendors.ts and its "Last verified" line.` : 'Every list matches upstream.');
const report = out.join('\n');
console.log(report);
if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], `${report}\n`);
if (drift || errors) process.exitCode = 1;
