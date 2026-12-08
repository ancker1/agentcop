// Helpers shared by the rules that check file references (links, paths, imports).
import { posix } from 'node:path';
import { fileDir } from '../project.ts';
import type { AgentFile, Project } from '../types.ts';

/** Resolve a link target written in `file`: relative to its folder, or to the root with a leading `/`. */
export function resolveFrom(file: AgentFile, target: string): string {
  if (target.startsWith('/')) return posix.normalize(target.slice(1));
  return posix.normalize(posix.join(fileDir(file) || '.', target));
}

/**
 * Where a missing file probably moved: the file with the same name whose path shares the most
 * trailing folders with the one written (`core/encryption.ts` → `runtime/src/internal/core/encryption.ts`).
 * `unique` is true when it is the only file of that name in the repo, which makes it safe to fix.
 */
export function movedTo(project: Project, written: string, within?: string): { path: string; unique: boolean } | undefined {
  const parts = written.replace(/[#?].*$/, '').replace(/\/+$/, '').split('/').filter((s) => s && s !== '.' && s !== '..');
  const name = parts.at(-1);
  // A bare folder or extensionless name (`docs`, `README`) matches too much to guess.
  if (!name || !/\.[A-Za-z0-9]+$/.test(name)) return undefined;
  const all = project.pathsNamed(name);
  if (all.length === 0) return undefined;
  // `src/locking.ts` in a package's AGENTS.md means that package's src, not another package's.
  const local = within ? all.filter((c) => c.startsWith(`${within}/`)) : [];
  const candidates = local.length > 0 ? local : all;
  const score = (c: string) => {
    const cs = c.split('/');
    let n = 0;
    while (n < parts.length && n < cs.length && cs[cs.length - 1 - n] === parts[parts.length - 1 - n]) n++;
    return n;
  };
  const scored = candidates.map((c) => ({ c, s: score(c) })).sort((a, b) => b.s - a.s);
  if (scored.length > 1 && scored[0]!.s === scored[1]!.s) return undefined;
  // `skills/gone/SKILL.md` is not `skills/bench/SKILL.md`: when a folder is written, it must match
  // too, unless the file stayed inside the same package (`src/locking.ts` → `src/engine/locking.ts`).
  if (parts.length > 1 && scored[0]!.s < 2 && local.length === 0) return undefined;
  return { path: scored[0]!.c, unique: all.length === 1 };
}

export const TEMPLATE_EXTS = ['.j2', '.jinja', '.jinja2', '.tmpl', '.template', '.hbs', '.ejs', '.mustache'];
/** True if the path is generated from a template next to it (`x.md` from `x.md.j2`). */
export const fromTemplate = (project: Project, p: string) => TEMPLATE_EXTS.some((e) => project.exists(p + e));

/** Folders of build output: a path into them may not exist until something is built. */
export const GENERATED = new Set(['dist', 'build', 'out', 'coverage', 'node_modules', '.next', 'target', 'tmp', '.cache']);
