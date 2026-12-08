import { posix } from 'node:path';
import { compileGlob } from '../glob.ts';
import { offsetOf, proseLines } from '../parse.ts';
import { ancestors, fileDir, isRepoSpecific } from '../project.ts';
import type { Project, Rule } from '../types.ts';
import { fromTemplate, movedTo } from './references.ts';

const PATH_RE = /^(?:\.{1,2}\/)?(?:[\w@.-]+\/)+(?:[\w@-][\w@.-]*\.[A-Za-z0-9]{1,10})?$/;
const EXAMPLE_RE = /\be\.g\.|\bexamples?\b|\bfor instance\b|\bsuch as\b/i;
// "Run `x.mjs` when it is on disk, else …" and "`dependabot.yml` (deleted)" name a path that may be missing on purpose.
const OPTIONAL_RE =
  /\b(?:if|when|where)\s+(?:it\s+|one\s+|they\s+)?(?:is\s+|are\s+)?(?:on\s+disk|present|available|exists?|installed)\b|\((?:deleted|removed)\)|\b(?:was|were|been|is|are)\s+(?:now\s+)?(?:deleted|removed|gone)\b|\bno\s+longer\s+(?:exists?|there|present)\b|\bre-?add\b/i;
// "Read `docs/README.md` inside that installed package", "In the Turborepo source repository, …": not this repo.
const ELSEWHERE_RE = /\binstalled\s+package\b|\bsource\s+repo(?:sitory)?\b|\b(?:upstream|other|another)\s+repo(?:sitory)?\b|\binside\s+node_modules\b/i;
// Other tools' instruction files, named when listing what a tool reads: `.github/copilot-instructions.md`.
const AGENT_FILE_RE = /(?:^|\/)(?:AGENTS?\.md|CLAUDE\.md|GEMINI\.md|copilot-instructions\.md|\.cursorrules|\.windsurfrules|\.clinerules)$/;
const PLACEHOLDER_RE = /(^|\/)(path\/to|example|examples?-|foo|bar|baz|your|my[-_]|some[-_]|xxx)|YYYY|<[^>]+>/i;
const GENERATED = new Set(['dist', 'build', 'out', 'coverage', 'node_modules', '.next', 'target', 'tmp', '.cache']);

/** True if `path` (relative to root) is ignored by a .gitignore in `dirs` (each relative to root). */
function makeIgnoreCheck(project: Project) {
  const cache = new Map<string, ((path: string) => boolean)[]>();
  const patterns = (dir: string) => {
    if (!cache.has(dir)) {
      const text = project.read(dir ? `${dir}/.gitignore` : '.gitignore') ?? '';
      cache.set(
        dir,
        text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'))
          .map((l) => compileGlob(l, 'gitignore')),
      );
    }
    return cache.get(dir)!;
  };
  return (path: string, dirs: string[]) =>
    dirs.some((d) => {
      if (d && !path.startsWith(`${d}/`)) return false;
      const rel = d ? path.slice(d.length + 1) : path;
      return patterns(d).some((m) => m(rel));
    });
}

export const brokenPathReference: Rule = {
  meta: {
    id: 'broken-path-reference',
    category: 'stale',
    severity: 'warn',
    description: 'File paths written in `code` should exist.',
    rationale:
      'Instructions like "put handlers in `src/api/handlers/`" go stale after a refactor, and the agent then recreates the old layout. Paths are checked relative to the file\'s folder and each folder above it, so monorepo paths written from the workspace root work. Placeholders (`path/to/…`), gitignored and generated folders are skipped, and so are lines that say the path is optional ("if present", "when it is on disk") or was deleted. Only spans that contain a slash and end in a file extension or `/` count as paths.',
    example: 'API handlers live in `src/handlers/` and use `src/lib/db.ts`.',
  },
  checkFile({ file: f, project, report }) {
    const isIgnored = makeIgnoreCheck(project);
    const dirs = ancestors(fileDir(f));
    for (const { line, text, code: spans } of proseLines(f)) {
      // "Example: `scripts/rotate_pdf.py`" illustrates a file, it doesn't point at one.
      if (EXAMPLE_RE.test(text)) continue;
      if (OPTIONAL_RE.test(text) || ELSEWHERE_RE.test(text)) continue;
      for (const span of spans) {
        const p = span.content;
        if (!PATH_RE.test(p) || PLACEHOLDER_RE.test(p) || AGENT_FILE_RE.test(p)) continue;
        // An extension has a letter in it: `glm-5.4` and `Chrome/154.0.8037.0` are versions.
        if (!/\.[A-Za-z0-9]{0,9}[A-Za-z][A-Za-z0-9]{0,9}$/.test(p) && !p.endsWith('/')) continue;
        // `origin/main..HEAD` is a git range.
        if (/[^./]\.\.[^./]/.test(p)) continue;
        // `android/.../ExpoUIModule.kt`, `src/…/index.ts`: shortened on purpose.
        if (/(?:^|\/)(?:\.{3,}|…)(?:\/|$)/.test(p)) continue;
        // A bare one-word folder (`android/`, `docs/`) is too generic to resolve reliably.
        if (/^(\.\/)?[^/]+\/$/.test(p)) continue;
        if (/^[\w-]+\.(com|org|io|dev|net|ai|app|co)\//i.test(p)) continue;
        const clean = p.replace(/^\.\//, '').replace(/\/$/, '');
        const top = clean.split('/')[0]!;
        // `out/x64.debug/d8`, `../out/` (a build folder in a surrounding checkout): generated, not in the repo.
        if (GENERATED.has(top) || GENERATED.has(clean.replace(/^(?:\.{1,2}\/)+/, '').split('/')[0]!)) continue;
        const parentRel = p.startsWith('../');
        // Where the path could be read from. `../x` is relative to the file. `./x` is relative to the
        // file or to the working directory (the repo root). Other paths: portable skills resolve from
        // their own folder; repo files from their folder or any parent (monorepos write workspace-root paths).
        const bases = parentRel ? [fileDir(f)] : p.startsWith('./') ? [fileDir(f), ''] : isRepoSpecific(f) ? dirs : [fileDir(f)];
        const candidates = bases.map((d) => posix.normalize(d ? `${d}/${p}` : p).replace(/\/$/, ''));
        if (candidates.some((c) => c.startsWith('..') || project.exists(c) || isIgnored(c, dirs) || fromTemplate(project, c))) continue;
        // Report only the "file moved" case: the path's top folder exists where the path would be
        // read from, yet nothing in the repo has this path, not even as the tail of a deeper path
        // (`api/x.ts` written for `packages/web/src/api/x.ts`, which the agent finds by searching).
        // Paths into folders that are not there describe another repo, a template or a future file.
        if (parentRel) {
          // `../b/x.ts` from packages/a: report only if `packages/b` exists. `../other-repo/x` points outside.
          const after = clean.replace(/^(\.\.\/)+/, '');
          const up = posix.normalize(`${fileDir(f) || '.'}/${clean.slice(0, clean.length - after.length)}`);
          if (after.includes('/') && !project.exists(posix.join(up, after.split('/')[0]!))) continue;
        } else if (clean.includes('/')) {
          if (!bases.some((d) => project.exists(d ? `${d}/${top}` : top))) continue;
        } else if (!isRepoSpecific(f)) {
          // `./protect.key` in a portable skill is a file the user will create.
          continue;
        }
        if (project.existsAnywhere(clean.replace(/^(\.\.\/)+/, ''))) continue;
        // Suggest the moved file in the same style: relative to the file for `./` and `../` paths,
        // else relative to the folder the path is read from (a package root in a monorepo).
        const dotRel = parentRel || p.startsWith('./');
        const base = dotRel ? fileDir(f) : (bases.find((d) => project.exists(d ? `${d}/${top}` : top)) ?? '');
        const moved = movedTo(project, clean, base || undefined);
        let suggestion: string | undefined;
        if (moved) {
          const rel = base ? posix.relative(base, moved.path) : moved.path;
          suggestion = dotRel ? (rel.startsWith('.') ? rel : `./${rel}`) : rel.startsWith('..') ? moved.path : rel;
          if (p.endsWith('/')) suggestion += '/';
        }
        const at = span.start + text.slice(span.start).indexOf(p);
        const start = offsetOf(f, line) + at;
        report({
          file: f.path,
          line,
          column: span.start + 1,
          message: `Path \`${p}\` does not exist.${suggestion ? ` Did you mean \`${suggestion}\`?` : ' If it moved, update it; the agent will follow the old one.'}`,
          fix: suggestion && moved?.unique ? { start, end: start + p.length, text: suggestion } : undefined,
        });
      }
    }
  },
};
