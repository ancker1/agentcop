import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { globToRegExp, matchesAny } from './glob.ts';
import { makeFile } from './parse.ts';
import type { AgentFile, FileKind, PackageManager, Project } from './types.ts';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', 'vendor', 'target',
  '.venv', 'venv', '__pycache__', '.turbo', '.cache', '.idea', '.vscode-test',
]);
const HIDDEN_ALLOWED = new Set(['.claude', '.cursor', '.github', '.claude-plugin']);
const INSTRUCTION_NAMES = new Set(['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', 'GEMINI.md', '.cursorrules', '.windsurfrules']);

const toPosix = (p: string) => p.split(sep).join('/');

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
    default:
      return false;
  }
}

function walk(root: string, dir: string, ignore: RegExp[], out: string[], depth: number): void {
  if (depth > 14) return;
  let entries: import('node:fs').Dirent[];
  try {
    entries = readdirSync(join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (matchesAny(rel, ignore)) continue;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      if (e.name.startsWith('.') && !HIDDEN_ALLOWED.has(e.name)) continue;
      // Claude Code keeps whole repo checkouts in .claude/worktrees/.
      if (e.name === 'worktrees' && dir.endsWith('.claude')) continue;
      walk(root, rel, ignore, out, depth + 1);
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
}

function detectPackageManager(root: string): PackageManager | null {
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
  return found.size === 1 ? [...found][0]! : null;
}

function readMakeTargets(root: string): Set<string> | null {
  for (const name of ['Makefile', 'makefile', 'GNUmakefile']) {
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
}

export function loadProject(rootArg: string, opts: LoadOptions = {}): Project {
  const root = resolve(rootArg);
  const ignore = (opts.ignore ?? []).map(globToRegExp);
  let paths: string[];
  if (opts.files && opts.files.length > 0) {
    paths = opts.files
      .map((f) => toPosix(relative(root, resolve(f))))
      .filter((p) => !p.startsWith('..') && !matchesAny(p, ignore));
  } else {
    paths = [];
    walk(root, '', ignore, paths, 0);
  }

  const files: AgentFile[] = [];
  for (const p of paths.sort()) {
    const explicit = !!opts.files?.length;
    const kind = classify(p, root) ?? (explicit && /\.(md|mdc)$/i.test(p) ? 'instructions' : null);
    if (!kind) continue;
    const abs = join(root, p);
    let text: string;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const file = makeFile(p, abs, kind, text);
    file.alwaysLoaded = isAlwaysLoaded(file);
    files.push(file);
  }

  const existsCache = new Map<string, boolean>();
  const exists = (p: string) => {
    const abs = isAbsolute(p) ? p : join(root, p);
    let v = existsCache.get(abs);
    if (v === undefined) {
      v = existsSync(abs);
      existsCache.set(abs, v);
    }
    return v;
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
    exists,
    read: (p) => {
      try {
        const abs = isAbsolute(p) ? p : join(root, p);
        return statSync(abs).isFile() ? readFileSync(abs, 'utf8') : undefined;
      } catch {
        return undefined;
      }
    },
    scriptsFor,
    makeTargets: readMakeTargets(root),
    packageManager: detectPackageManager(root),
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
