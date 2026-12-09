import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { classifyConfig, makeConfigFile } from './configfile.ts';
import { compileGlob } from './glob.ts';
import { makeFile } from './parse.ts';
import type { AgentFile, ConfigFile, FileKind, PackageManager, Project } from './types.ts';

export const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', 'vendor', 'target',
  '.venv', 'venv', '__pycache__', '.turbo', '.cache', '.idea', '.vscode-test',
]);
/** Test data: agent files in here are inputs to tests, not instructions. They still count when checking paths. */
const FIXTURE_DIRS = new Set(['fixtures', '__fixtures__', 'testdata', 'test-data', '__snapshots__']);
// .agents/skills is the shared, tool-neutral skills folder; .claude/skills is often a symlink to it.
const HIDDEN_ALLOWED = new Set(['.claude', '.cursor', '.github', '.claude-plugin', '.agents', '.windsurf', '.devin', '.clinerules', '.cline']);
/**
 * Folders read for one config file only. Repos often keep a copy of every skill in each tool's
 * folder, and linting all the copies reports each problem several times.
 */
const CONFIG_ONLY = new Map([['.vscode', 'mcp.json'], ['.gemini', 'settings.json'], ['.codex', 'config.toml']]);
const INSTRUCTION_NAMES = new Set(['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', 'GEMINI.md', '.cursorrules', '.windsurfrules', '.clinerules']);

export const toPosix = (p: string) => p.split(sep).join('/');

function isPluginDir(root: string, dir: string): boolean {
  return existsSync(join(root, dir, '.claude-plugin', 'plugin.json'));
}

/** Decide what kind of agent file a path is, or null if it is not one. */
export function classify(path: string, root?: string): FileKind | null {
  const p = toPosix(path);
  const base = p.split('/').pop()!;
  if (base === 'SKILL.md') return 'skill';
  if (/(^|\/)\.claude\/agents\/.+\.md$/.test(p)) return 'agent';
  if (/(^|\/)\.claude\/commands\/.+\.md$/.test(p)) return 'command';
  if (/(^|\/)\.claude\/rules\/.+\.md$/.test(p)) return 'rule';
  if (/(^|\/)\.cursor\/rules\/.+\.mdc?$/.test(p)) return 'cursor-rule';
  if (/(^|\/)\.github\/prompts\/.+\.prompt\.md$/.test(p)) return 'copilot-prompt';
  if (/(^|\/)\.github\/(?:agents\/[^/]+\.agent|chatmodes\/[^/]+\.chatmode)\.md$/.test(p)) return 'copilot-agent';
  if (/(^|\/)\.(?:windsurf|devin)\/rules\/.+\.md$/.test(p)) return 'windsurf-rule';
  // Cline reads the files directly inside its rules folder; workflows/, hooks/ and skills/ below it are not rules.
  if (/(^|\/)(?:\.clinerules|\.cline\/rules)\/[^/]+\.(?:md|markdown|txt)$/.test(p)) return 'cline-rule';
  if (INSTRUCTION_NAMES.has(base)) return 'instructions';
  if (/(^|\/)\.github\/copilot-instructions\.md$/.test(p)) return 'instructions';
  if (/(^|\/)\.github\/instructions\/.+\.instructions\.md$/.test(p)) return 'instructions';
  // Claude Code plugins keep agents/ and commands/ next to .claude-plugin/.
  if (root) {
    const m = /^(.*?)(?:^|\/)(agents|commands)\/[^/]+\.md$/.exec(p);
    if (m && isPluginDir(root, m[1] ?? '')) return m[2] === 'agents' ? 'agent' : 'command';
  }
  return null;
}

function isAlwaysLoaded(file: AgentFile): boolean {
  const p = file.path;
  switch (file.kind) {
    case 'instructions':
      return !p.includes('/') || p === '.claude/CLAUDE.md' || p === '.github/copilot-instructions.md';
    case 'rule':
      return file.frontmatter?.data?.['paths'] === undefined;
    case 'cursor-rule': {
      const v = file.frontmatter?.data?.['alwaysApply'];
      return v === true || v === 'true';
    }
    case 'windsurf-rule':
      return file.frontmatter?.data?.['trigger'] === 'always_on';
    case 'cline-rule': {
      // Cline fails open: a rule without a `paths` list (or with one it can't read) is always active.
      const d = file.frontmatter?.data ?? {};
      return d['disabled'] !== true && d['enabled'] !== false && !Array.isArray(d['paths']);
    }
    default:
      return false;
  }
}

type PathTest = (path: string) => boolean;

function walk(root: string, dir: string, ignore: PathTest[], out: string[], depth: number): void {
  if (depth > 14) return;
  let entries: import('node:fs').Dirent[];
  try {
    entries = readdirSync(join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (ignore.some((m) => m(rel))) continue;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || FIXTURE_DIRS.has(e.name)) continue;
      const only = CONFIG_ONLY.get(e.name);
      if (only) {
        if (existsSync(join(root, rel, only)) && !ignore.some((m) => m(`${rel}/${only}`))) out.push(`${rel}/${only}`);
        // Gemini CLI custom commands, at any depth under .gemini/commands/.
        if (e.name === '.gemini') walk(root, `${rel}/commands`, ignore, out, depth + 1);
        continue;
      }
      if (e.name.startsWith('.') && !HIDDEN_ALLOWED.has(e.name)) continue;
      // Claude Code keeps whole repo checkouts in .claude/worktrees/.
      if (e.name === 'worktrees' && dir.endsWith('.claude')) continue;
      walk(root, rel, ignore, out, depth + 1);
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
}

/**
 * Every file and folder in the repo (not just agent files), keyed by last path segment, so a
 * path like `api/routes.ts` can be looked up as the tail of `packages/web/src/api/routes.ts`.
 */
interface PathIndex {
  /** Paths (relative to root) by their last segment. */
  byName: Map<string, string[]>;
  /** False when the walk stopped at its budget, so a path missing from the index may still exist. */
  complete: boolean;
}

function buildPathIndex(root: string, budgetLimit = 300_000): PathIndex {
  const index = new Map<string, string[]>();
  let budget = budgetLimit;
  // Breadth-first, so one deep folder can't use up the budget before the top levels are indexed.
  const queue: { dir: string; depth: number }[] = [{ dir: '', depth: 0 }];
  let complete = true;
  for (let q = 0; q < queue.length; q++) {
    const { dir, depth } = queue[q]!;
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory() && (SKIP_DIRS.has(e.name) || e.name === '.git')) continue;
      if (--budget < 0) return { byName: index, complete: false };
      const rel = dir ? `${dir}/${e.name}` : e.name;
      const list = index.get(e.name);
      if (list) list.push(rel);
      else index.set(e.name, [rel]);
      if (e.isDirectory()) {
        if (depth < 20) queue.push({ dir: rel, depth: depth + 1 });
        else complete = false;
      }
    }
  }
  return { byName: index, complete };
}

/** The package manager a folder declares: its `packageManager` field or single lockfile. Undefined if it says nothing. */
function detectPackageManager(root: string): PackageManager | null | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { packageManager?: string };
    const m = /^(npm|pnpm|yarn|bun)@/.exec(pkg.packageManager ?? '');
    if (m) return m[1] as PackageManager;
  } catch {
    /* no package.json */
  }
  const locks: [string, PackageManager][] = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lockb', 'bun'],
    ['bun.lock', 'bun'],
    ['package-lock.json', 'npm'],
  ];
  const found = new Set(locks.filter(([f]) => existsSync(join(root, f))).map(([, pm]) => pm));
  return found.size === 1 ? [...found][0]! : found.size > 1 ? null : undefined;
}

const MAKEFILES = ['Makefile', 'makefile', 'GNUmakefile'];

/**
 * A git symlink checked out without symlink support (Windows with `core.symlinks=false`) is a small
 * file holding the link's target path. Returns that target, relative to the stub's folder, or undefined.
 */
export function symlinkStubTarget(abs: string, text?: string): string | undefined {
  let t = text;
  if (t === undefined) {
    try {
      const st = statSync(abs);
      if (!st.isFile() || st.size === 0 || st.size > 300) return undefined;
      t = readFileSync(abs, 'utf8');
    } catch {
      return undefined;
    }
  }
  if (t.length > 300 || /\r?\n./.test(t)) return undefined;
  const target = t.trim();
  if (!/^[\w.][\w.\-/]*$/.test(target) || !/[./]/.test(target)) return undefined;
  return existsSync(join(dirname(abs), target)) ? target : undefined;
}

function readMakeTargets(root: string): Set<string> | null {
  for (const name of MAKEFILES) {
    const p = join(root, name);
    if (!existsSync(p)) continue;
    const targets = new Set<string>();
    for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Za-z0-9][\w.%/-]*(?:\s+[A-Za-z0-9][\w.%/-]*)*)\s*:(?![=:])/.exec(line);
      if (m) for (const t of m[1]!.split(/\s+/)) targets.add(t);
      const phony = /^\.PHONY\s*:\s*(.+)$/.exec(line);
      if (phony) for (const t of phony[1]!.trim().split(/\s+/)) targets.add(t);
    }
    return targets;
  }
  return null;
}

export interface LoadOptions {
  ignore?: string[];
  /** Lint only these files (absolute or relative to cwd) instead of discovering. */
  files?: string[];
  /** How many files and folders to index before giving up (default 300,000). For tests. */
  pathBudget?: number;
  /** Text to use instead of what is on disk, by absolute path: unsaved editor buffers. */
  contents?: Record<string, string>;
}

export function loadProject(rootArg: string, opts: LoadOptions = {}): Project {
  const root = resolve(rootArg);
  // `ignore` in the config reads like .gitignore.
  const ignore = (opts.ignore ?? []).map((g) => compileGlob(g.replaceAll('\\', '/'), 'gitignore'));
  let paths: string[];
  if (opts.files && opts.files.length > 0) {
    paths = opts.files
      .map((f) => toPosix(relative(root, resolve(f))))
      .filter((p) => !p.startsWith('..') && !ignore.some((m) => m(p)));
  } else {
    paths = [];
    walk(root, '', ignore, paths, 0);
  }

  const overlay = new Map(Object.entries(opts.contents ?? {}).map(([k, v]) => [resolve(k), v]));
  const readText = (abs: string) => overlay.get(resolve(abs)) ?? readFileSync(abs, 'utf8');
  const files: AgentFile[] = [];
  const configs: ConfigFile[] = [];
  for (const p of paths.sort()) {
    const configKind = classifyConfig(p, root);
    if (configKind) {
      try {
        configs.push(makeConfigFile(p, join(root, p), configKind, readText(join(root, p))));
      } catch {
        // Unreadable: nothing to check.
      }
      continue;
    }
    const explicit = !!opts.files?.length;
    const kind = classify(p, root) ?? (explicit && /\.(md|mdc)$/i.test(p) ? 'instructions' : null);
    if (!kind) continue;
    const abs = join(root, p);
    let text: string;
    try {
      text = readText(abs);
    } catch {
      continue;
    }
    // A CLAUDE.md symlinked to AGENTS.md, checked out as a stub: the target is linted in its own right.
    if (symlinkStubTarget(abs, text)) continue;
    const file = makeFile(p, abs, kind, text);
    file.alwaysLoaded = isAlwaysLoaded(file);
    files.push(file);
  }

  const existsCache = new Map<string, boolean>();
  const exists = (p: string, depth = 0): boolean => {
    const abs = isAbsolute(p) ? p : join(root, p);
    let v = existsCache.get(abs);
    if (v === undefined) {
      v = existsSync(abs) || (depth < 4 && existsThroughStub(abs, depth));
      existsCache.set(abs, v);
    }
    return v;
  };
  /** Resolves a path whose folder is a symlink checked out as a stub file (`.claude/skills` → `../.agents/skills`). */
  const existsThroughStub = (abs: string, depth: number): boolean => {
    const rel = relative(root, abs);
    if (rel.startsWith('..') || isAbsolute(rel)) return false;
    const parts = rel.split(sep);
    for (let i = 1; i < parts.length; i++) {
      const prefix = join(root, ...parts.slice(0, i));
      if (existsSync(prefix) && statSync(prefix).isDirectory()) continue;
      const target = symlinkStubTarget(prefix);
      return target !== undefined && exists(join(dirname(prefix), target, ...parts.slice(i)), depth + 1);
    }
    return false;
  };

  const makeCache = new Map<string, Set<string> | null>();
  const makeIn = (dir: string) => {
    if (!makeCache.has(dir)) makeCache.set(dir, readMakeTargets(join(root, dir)));
    return makeCache.get(dir)!;
  };
  let allMakeTargets: Set<string> | undefined;

  let index: PathIndex | undefined;
  let allPathsCache: string[] | undefined;
  const pmCache = new Map<string, PackageManager | null | undefined>();
  let packages: { scripts: Set<string>; bins: Set<string> } | undefined;
  /** Script names, and names that may be runnable binaries, from every package.json in the repo. */
  const scanPackages = () => {
    if (packages) return packages;
    index ??= buildPathIndex(root, opts.pathBudget);
    packages = { scripts: new Set(), bins: new Set() };
    for (const p of index.byName.get('package.json') ?? []) {
      // Test fixtures are not packages anyone runs scripts in.
      if (p.split('/').some((s) => FIXTURE_DIRS.has(s))) continue;
      let pkg: { name?: string; scripts?: object; bin?: string | object; dependencies?: object; devDependencies?: object; optionalDependencies?: object; peerDependencies?: object };
      try {
        pkg = JSON.parse(readFileSync(join(root, p), 'utf8'));
      } catch {
        continue;
      }
      for (const s of Object.keys(pkg.scripts ?? {})) packages.scripts.add(s);
      // Binaries usually share the package's name; `bin` lists the rest.
      for (const deps of [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies]) {
        for (const d of Object.keys(deps ?? {})) packages.bins.add(d.replace(/^@[^/]+\//, ''));
      }
      if (typeof pkg.bin === 'string' && pkg.name) packages.bins.add(pkg.name.replace(/^@[^/]+\//, ''));
      else if (pkg.bin && typeof pkg.bin === 'object') for (const b of Object.keys(pkg.bin)) packages.bins.add(b);
    }
    return packages;
  };

  const scriptsCache = new Map<string, Record<string, string> | null>();
  const scriptsIn = (dir: string): Record<string, string> | null => {
    if (!scriptsCache.has(dir)) {
      let scripts: Record<string, string> | null = null;
      try {
        scripts = (JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {};
      } catch {
        scripts = null;
      }
      scriptsCache.set(dir, scripts);
    }
    return scriptsCache.get(dir)!;
  };
  // In a monorepo a package's instructions often name workspace-root scripts, so merge every
  // package.json from the file's folder up to the root.
  const scriptsFor = (fromDir: string): Record<string, string> | null => {
    let merged: Record<string, string> | null = null;
    for (const d of ancestors(toPosix(fromDir))) {
      const s = scriptsIn(d);
      if (s) merged = { ...s, ...(merged ?? {}) };
    }
    return merged;
  };

  return {
    root,
    files,
    configs,
    exists,
    read: (p) => {
      try {
        const abs = isAbsolute(p) ? p : join(root, p);
        return overlay.get(resolve(abs)) ?? (statSync(abs).isFile() ? readFileSync(abs, 'utf8') : undefined);
      } catch {
        return undefined;
      }
    },
    scriptsFor,
    // When the index stopped early, "is it anywhere in the repo?" is unknown. Answer yes, so a rule
    // skips the check rather than reporting something that exists as missing.
    scriptAnywhere: (name: string) => scanPackages().scripts.has(name) || !index!.complete,
    binAnywhere: (name: string) => scanPackages().bins.has(name) || !index!.complete,
    existsAnywhere: (tail: string) => {
      index ??= buildPathIndex(root, opts.pathBudget);
      if (!index.complete) return true;
      const t = tail.replace(/^\/+|\/+$/g, '');
      const last = t.split('/').pop()!;
      return (index.byName.get(last) ?? []).some((p) => p === t || p.endsWith(`/${t}`));
    },
    pathsNamed: (name: string) => {
      index ??= buildPathIndex(root, opts.pathBudget);
      return (index.byName.get(name) ?? []).filter((p) => !p.split('/').some((s) => FIXTURE_DIRS.has(s)));
    },
    allPaths: () => {
      index ??= buildPathIndex(root, opts.pathBudget);
      if (!index.complete) return undefined;
      allPathsCache ??= [...index.byName.values()].flat().sort();
      return allPathsCache;
    },
    makeTargetsFor: (dir: string) => {
      let merged: Set<string> | null = null;
      for (const d of ancestors(toPosix(dir))) {
        const t = makeIn(d);
        if (t) merged = new Set([...(merged ?? []), ...t]);
      }
      return merged;
    },
    makeTargetAnywhere: (name: string) => {
      if (!allMakeTargets) {
        index ??= buildPathIndex(root, opts.pathBudget);
        allMakeTargets = new Set();
        for (const m of MAKEFILES) {
          for (const p of index.byName.get(m) ?? []) {
            if (p.split('/').some((s) => FIXTURE_DIRS.has(s))) continue;
            for (const t of makeIn(dirname(p) === '.' ? '' : dirname(p)) ?? []) allMakeTargets.add(t);
          }
        }
      }
      return allMakeTargets.has(name) || !index!.complete;
    },
    packageManager: detectPackageManager(root) ?? null,
    packageManagerFor: (dir: string) => {
      for (const d of ancestors(toPosix(dir))) {
        let pm = pmCache.get(d);
        if (pm === undefined && !pmCache.has(d)) pmCache.set(d, (pm = detectPackageManager(join(root, d))));
        if (pm !== undefined) return pm;
      }
      return null;
    },
  };
}

/**
 * The plugin a file belongs to: the nearest folder with .claude-plugin/plugin.json, or '' for the
 * project itself. Plugins are installed and namespaced separately, so overlap between two plugins
 * is not a problem.
 */
export function unitOf(project: Project, file: AgentFile): string {
  for (const d of ancestors(fileDir(file))) {
    if (project.exists(d ? `${d}/.claude-plugin/plugin.json` : '.claude-plugin/plugin.json')) return d;
  }
  return '';
}

/**
 * True for files about this repo. Skills, subagents and commands outside `.claude/` ship in plugins
 * and describe other people's projects, so repo paths and scripts in them aren't checked.
 */
export function isRepoSpecific(file: AgentFile): boolean {
  if (file.kind === 'skill' || file.kind === 'agent' || file.kind === 'command') return /(^|\/)\.claude\//.test(file.path);
  return true;
}

/** A folder and every parent up to the root (''), nearest first. */
export function ancestors(dir: string): string[] {
  const out: string[] = [];
  let d = dir === '.' ? '' : dir;
  for (;;) {
    out.push(d);
    if (d === '') return out;
    const parent = toPosix(dirname(d));
    d = parent === '.' ? '' : parent;
  }
}

export function fileDir(file: AgentFile): string {
  const d = toPosix(dirname(file.path));
  return d === '.' ? '' : d;
}

export function dirName(file: AgentFile): string {
  return basename(dirname(file.absPath));
}
