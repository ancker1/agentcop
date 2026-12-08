import { posix } from 'node:path';
import { compileGlob } from '../glob.ts';
import { findImports } from '../imports.ts';
import { bodyLines, offsetOf, proseLines } from '../parse.ts';
import { ancestors, fileDir, isRepoSpecific, unitOf } from '../project.ts';
import { blankSpans } from '../markdown.ts';
import { closest, type Span } from '../text.ts';
import type { AgentFile, PackageManager, Project, Rule } from '../types.ts';

function resolveFrom(file: AgentFile, target: string): string {
  if (target.startsWith('/')) return posix.normalize(target.slice(1));
  return posix.normalize(posix.join(fileDir(file) || '.', target));
}

/**
 * Where a missing file probably moved: the file with the same name whose path shares the most
 * trailing folders with the one written (`core/encryption.ts` → `runtime/src/internal/core/encryption.ts`).
 * `unique` is true when it is the only file of that name in the repo, which makes it safe to fix.
 */
function movedTo(project: Project, written: string, within?: string): { path: string; unique: boolean } | undefined {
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

export const brokenLink: Rule = {
  meta: {
    id: 'broken-link',
    category: 'stale',
    severity: 'error',
    fixable: true,
    description: 'Relative markdown links must point to files that exist.',
    rationale:
      'Skills and instruction files point the agent at other files ("see [the API guide](docs/api.md)"). When the target was moved or deleted, the agent either wastes turns searching or carries on without the guidance. In a repo\'s own files, a link that works from the repo root is accepted, since agents resolve paths from there, and so is a file generated from a template next to it (`x.md.j2`). When a file with the same name exists elsewhere, the message suggests it, and `--fix` rewrites the link if it is the only file of that name in the repo.',
    example: 'See [deployment](docs/deploy.md) before releasing.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      // Links, images and reference definitions, as a CommonMark parser reads them: not in code, not in HTML comments.
      for (const { target: t, line, column: col, targetOffset } of f.markdown.links) {
        const text = f.lines[line - 1] ?? '';
        if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('#') || t.startsWith('//') || /^\.{3,}$/.test(t)) continue;
        // `/docs/app/glossary#prerendering`, `/experiments/42`: a site or app URL, not a file.
        if (t.startsWith('/') && !/\.[A-Za-z0-9]{1,10}(?:[#?].*)?$/.test(t)) continue;
        // `[TEAM-123](<ticket url>)`: words with spaces and no slash or extension are a placeholder.
        if (/\s/.test(t) && !/[/.]/.test(t)) continue;
        // `../blob/master/CONTRIBUTING.md`: relative to a GitHub page, not to the file.
        if (/(?:^|\/)(?:blob|tree)\/[^/]+\//.test(t)) continue;
        // Templates: `[x](URL)`, `{track-id}`, or a line with `${LICENSE}` / `{{name}}` placeholders.
        if (/^(?:URL|URI|LINK|PATH|TODO|TBD|HREF)$/.test(t) ||/[{}]/.test(t.replace(/\$\{CLAUDE_[A-Z_]+\}/g, '')) || /\$\{(?!CLAUDE_)|\{\{/.test(text)) continue;
        // Claude Code substitutes these when it loads the skill.
        const rootRel = (d: string) => (d ? `/${d}` : '');
        let path = t
          .replace(/\$\{CLAUDE_SKILL_DIR\}/g, rootRel(fileDir(f)))
          .replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, rootRel(unitOf(project, f)))
          .replace(/[#?].*$/, '');
        if (path.includes('$')) continue;
        if (!path) continue;
        try {
          path = decodeURIComponent(path);
        } catch {
          /* keep as written */
        }
        const resolved = resolveFrom(f, path);
        if (resolved.startsWith('..')) continue;
        if (project.exists(resolved) || fromTemplate(project, resolved)) continue;
        // Agents resolve paths from the working directory, so in a repo's own files a link written
        // from the repo root (`[style](.agents/code-style.md)` in .claude/agents/) works for them.
        const fromRoot = posix.normalize(path.replace(/^\/+/, ''));
        if (isRepoSpecific(f) && !path.startsWith('..') && project.exists(fromRoot)) continue;
        const moved = t.includes('$') ? undefined : movedTo(project, path);
        if (!moved) {
          report({ file: f.path, line, column: col, message: `Link target \`${t}\` does not exist.` });
          continue;
        }
        const anchor = /[#?].*$/.exec(t)?.[0] ?? '';
        const target = posix.relative(fileDir(f) || '.', moved.path) + (path.endsWith('/') ? '/' : '') + anchor;
        report({
          file: f.path,
          line,
          column: col,
          message: `Link target \`${t}\` does not exist. Did you mean \`${target}\`?`,
          fix: moved.unique && targetOffset >= 0 ? { start: targetOffset, end: targetOffset + t.length, text: target } : undefined,
        });
      }
    }
  },
};

const PATH_RE = /^(?:\.{1,2}\/)?(?:[\w@.-]+\/)+(?:[\w@-][\w@.-]*\.[A-Za-z0-9]{1,10})?$/;
const EXAMPLE_RE = /\be\.g\.|\bexamples?\b|\bfor instance\b|\bsuch as\b/i;
// "Run `x.mjs` when it is on disk, else …" and "`dependabot.yml` (deleted)" name a path that may be missing on purpose.
const OPTIONAL_RE =
  /\b(?:if|when|where)\s+(?:it\s+|one\s+|they\s+)?(?:is\s+|are\s+)?(?:on\s+disk|present|available|exists?|installed)\b|\((?:deleted|removed)\)|\b(?:was|were|been|is|are)\s+(?:now\s+)?(?:deleted|removed|gone)\b|\bno\s+longer\s+(?:exists?|there|present)\b|\bre-?add\b/i;
// "Read `docs/README.md` inside that installed package", "In the Turborepo source repository, …": not this repo.
const ELSEWHERE_RE = /\binstalled\s+package\b|\bsource\s+repo(?:sitory)?\b|\b(?:upstream|other|another)\s+repo(?:sitory)?\b|\binside\s+node_modules\b/i;
// Other tools' instruction files, named when listing what a tool reads: `.github/copilot-instructions.md`.
const AGENT_FILE_RE = /(?:^|\/)(?:AGENTS?\.md|CLAUDE\.md|GEMINI\.md|copilot-instructions\.md|\.cursorrules|\.windsurfrules|\.clinerules)$/;
const TEMPLATE_EXTS = ['.j2', '.jinja', '.jinja2', '.tmpl', '.template', '.hbs', '.ejs', '.mustache'];
/** True if the path is generated from a template next to it (`x.md` from `x.md.j2`). */
const fromTemplate = (project: Project, p: string) => TEMPLATE_EXTS.some((e) => project.exists(p + e));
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
  check({ project, report }) {
    const isIgnored = makeIgnoreCheck(project);
    for (const f of project.files) {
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
    }
  },
};

export const brokenImport: Rule = {
  meta: {
    id: 'broken-import',
    category: 'stale',
    severity: 'error',
    description: '`@path` imports in CLAUDE.md, GEMINI.md and Claude rules must point to files that exist.',
    rationale:
      'Claude Code and Gemini CLI expand `@path/to/file` into the file\'s contents. A missing target is skipped silently, so the instructions you think are loaded are not. Text such as `@types/node` in prose is also read as an import; put it in backticks.',
    example: 'Architecture: @docs/architecture.md',
  },
  check({ project, report }) {
    for (const f of project.files) {
      for (const ref of findImports(f)) {
        if (!ref.resolved || ref.resolved.startsWith('..')) continue;
        // `@babel/parser` and `@scope/pkg` are npm packages; an import that is meant has an extension.
        if (!/\.[A-Za-z0-9]{1,8}$/.test(ref.raw)) continue;
        if (!project.exists(ref.resolved)) {
          report({ file: f.path, line: ref.line, column: ref.column, message: `Import \`@${ref.raw}\` points to a file that doesn't exist, so nothing is loaded. If it isn't meant as an import, wrap it in backticks.` });
        }
      }
    }
  },
};


const WORKSPACE_FLAGS = /(\s|^)(-w|--workspace|--filter|-F|--prefix|-C|--dir|--cwd|-r|--recursive)(\s|=|$)/;
const PNPM_BUILTINS = new Set('add install i remove rm uninstall update up upgrade list ls exec dlx create init publish pack link unlink outdated audit why store run test t start import rebuild prune patch patch-commit patch-remove config env setup server deploy fetch licenses root bin help self-update approve-builds ignored-builds catalog dedupe doctor cache completion recursive sbom version login logout whoami view info owner dist-tag deprecate unpublish search docs'.split(' '));
const YARN_BUILTINS = new Set('add install remove upgrade up init create dlx why workspaces workspace info config cache set version node exec run test start bin pack publish npm plugin rebuild unlink link import constraints dedupe explain search patch help'.split(' '));

/** CLIs people run as `yarn x` / `pnpm x` from node_modules/.bin, even before `npm install`. */
const COMMON_BINS = new Set(
  'tsc tsx ts-node vitest jest mocha ava eslint prettier biome oxlint knip next vite vue-tsc nuxt astro remix expo react-native playwright cypress storybook prisma drizzle-kit turbo nx lerna changeset husky lint-staged webpack rollup esbuild tsup unbuild wrangler vercel netlify firebase supabase tailwindcss postcss sass jest-cli c8 nyc rimraf concurrently cross-env dotenv tsc-watch nodemon serve http-server openapi-typescript graphql-codegen'.split(' '),
);

/** A file passed to `bun run` / `npm run` (`src/index.ts`), not a script name. */
const FILE_ARG = /\/|\.(?:[cm]?[jt]sx?|sh|py)$/;

interface ScriptUse {
  line: number;
  column: number;
  name: string;
  tool: string;
  /** `yarn x` / `pnpm x` without `run`: x may be a binary, not a script. */
  bare?: boolean;
}

/** True if `name` may be a binary: a well-known CLI, installed, or depended on or provided by a package in the repo. */
function isBinary(project: Project, dir: string, name: string): boolean {
  if (COMMON_BINS.has(name) || project.binAnywhere(name)) return true;
  return ancestors(dir).some((d) => project.exists(posix.join(d || '.', 'node_modules/.bin', name)));
}

/** `npm run watch:*` or `npm run test:<name>` names a family of scripts, not one. */
function isFamily(m: RegExpExecArray): boolean {
  const next = m.input[m.index + m[0].length] ?? '';
  return m[0].endsWith(':') || next === '*' || next === '<' || next === '{';
}

/** A line of a code block without its shell comment: "# note no `--`, pnpm forwards args" is prose. */
function withoutComment(text: string): string {
  return text.replace(/(^|\s)#(?!!).*$/, '$1');
}

/** The parts of a line that are code: the whole line in a fenced block, else its inline code spans. */
function codePieces(text: string, code: boolean, spans: readonly Span[]): { s: string; off: number; prose?: boolean }[] {
  return code ? [{ s: withoutComment(text), off: 0 }] : spans.map((sp) => ({ s: sp.content, off: sp.start + text.slice(sp.start).indexOf(sp.content) }));
}

function scriptUses(f: AgentFile): ScriptUse[] {
  const uses: ScriptUse[] = [];
  for (const { line, text, code, spans } of bodyLines(f)) {
    // Folder-tree diagrams (`├── package.json ← pnpm overrides`) are not commands.
    if (WORKSPACE_FLAGS.test(text) || /[├└│←→]/.test(text)) continue;
    const add =(pieces: { s: string; off: number }[], re: RegExp, tool: (m: RegExpExecArray) => string, name: (m: RegExpExecArray) => string, ok?: (m: RegExpExecArray) => boolean, bare = false) => {
      for (const { s, off } of pieces) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(s))) {
          if (ok && !ok(m)) continue;
          uses.push({ line, column: off + m.index + 1, name: name(m), tool: tool(m), bare });
        }
      }
    };
    const whole = [{ s: text, off: 0 }];
    // Explicit `npm run x` is unambiguous anywhere; bare `pnpm x` only counts inside code ("a pnpm monorepo").
    const codeOnly = codePieces(text, code, spans);
    add(whole, /\b(npm|pnpm|yarn|bun)\s+run(?:-script)?\s+([A-Za-z0-9@][\w:.@/-]*)/g, (m) => m[1]!, (m) => m[2]!, (m) => !FILE_ARG.test(m[2]!) && !isFamily(m));
    add(whole, /\bnpm\s+(test|t|start|stop|restart)\b/g, () => 'npm', (m) => (m[1] === 't' ? 'test' : m[1]!));
    add(codeOnly, /(?:^|[\s;&|(])pnpm\s+([a-z][\w:.-]*)/g, () => 'pnpm', (m) => m[1]!, (m) => !PNPM_BUILTINS.has(m[1]!), true);
    add(codeOnly, /(?:^|[\s;&|(])yarn\s+([a-z][\w:.-]*)/g, () => 'yarn', (m) => m[1]!, (m) => !YARN_BUILTINS.has(m[1]!), true);
  }
  return uses;
}

function makeUses(f: AgentFile): ScriptUse[] {
  const uses: ScriptUse[] = [];
  // Only at the start of a command, so "to make assertions" inside a code block is not read as make.
  const re = /(?:^\s*(?:\$\s+)?|(?:&&|\|\||;|\|)\s*)make\s+([a-z][\w.-]*)(?![\w=])/g;
  for (const { line, text, code, spans } of bodyLines(f)) {
    for (const { s, off } of codePieces(text, code, spans)) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s))) uses.push({ line, column: off + m.index + 1, name: m[1]!, tool: 'make' });
    }
  }
  return uses;
}

export const unknownScript: Rule = {
  meta: {
    id: 'unknown-script',
    category: 'stale',
    severity: 'error',
    description: 'Commands like `npm run X`, `pnpm X` or `make X` must refer to scripts and targets that exist.',
    rationale:
      'Telling the agent to run `npm run test:unit` after the script was renamed sends it on a detour: it runs the command, reads the error, then searches package.json for the real name. Scripts are checked against the package.json files from the file\'s folder up to the root, and make targets against the Makefiles there; a name that some other package or Makefile in the repo defines is accepted. Comments in code blocks are ignored. Skills shipped in plugins are skipped, since they describe other people\'s projects.',
    example: 'Before committing, run `npm run lint:fix`.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (!isRepoSpecific(f)) continue;
      const scripts = project.scriptsFor(fileDir(f));
      if (scripts) {
        for (const u of scriptUses(f)) {
          if (u.name.includes('$') || u.name in scripts) continue;
          if (u.bare && isBinary(project, fileDir(f), u.name)) continue;
          // In a monorepo the instructions often `cd` into a package first; only report names no package has.
          if (project.scriptAnywhere(u.name)) continue;
          const names = Object.keys(scripts);
          const guess = closest(u.name, names) ?? names.find((n) => n.startsWith(`${u.name}:`));
          report({ file: f.path, line: u.line, column: u.column, message: `\`${u.tool} ${u.tool === 'npm' && /^(test|start|stop|restart)$/.test(u.name) ? '' : 'run '}${u.name}\`: there is no \`${u.name}\` script in package.json.${guess ? ` Did you mean \`${guess}\`?` : ''}` });
        }
      }
      const targets = project.makeTargetsFor(fileDir(f));
      if (targets) {
        for (const u of makeUses(f)) {
          if (targets.has(u.name) || project.makeTargetAnywhere(u.name)) continue;
          const guess = closest(u.name, [...targets]);
          report({ file: f.path, line: u.line, column: u.column, message: `\`make ${u.name}\`: the Makefile has no \`${u.name}\` target.${guess ? ` Did you mean \`${guess}\`?` : ''}` });
        }
      }
    }
  },
};

const CI: Record<PackageManager, string> = {
  npm: 'npm ci',
  pnpm: 'pnpm install --frozen-lockfile',
  yarn: 'yarn install --immutable',
  bun: 'bun install --frozen-lockfile',
};

const NEGATED = /\b(?:never|not|don['’]t|do not|no|avoid|instead of|rather than|without|nor)\b/i;

const PROSE_WORDS =new Set('to and then the first before after in once again it from with for inside or if when so this that dependencies deps packages everything all'.split(' '));
const PKG_RE = /^@?[a-z0-9][\w.-]*(\/[\w.-]+)?(@[\w.^~<>=*-]+)?$/i;

/** The leading package names after `install`/`add`, as written (with their leading spaces). */
function packageArgs(rest: string): string {
  let out = '';
  for (const m of rest.matchAll(/(\s+)(\S+)/g)) {
    if (!PKG_RE.test(m[2]!) || PROSE_WORDS.has(m[2]!.toLowerCase())) break;
    out += m[0];
  }
  return out;
}

function translate(verb: string, args: string, to: PackageManager): string | null {
  const v = verb.toLowerCase();
  if (v === 'ci') return CI[to];
  if (v === 'install' || v === 'i' || v === 'add') {
    if (args) return to === 'npm' ? `npm install${args}` : `${to} add${args}`;
    return `${to} install`;
  }
  if (v === 'run') return `${to} run`;
  if (v === 'test' || v === 't') return `${to} test`;
  return null;
}

export const packageManagerMismatch: Rule = {
  meta: {
    id: 'package-manager-mismatch',
    category: 'stale',
    severity: 'warn',
    fixable: true,
    description: 'Commands should use the package manager the repo actually uses.',
    rationale:
      'If the repo has pnpm-lock.yaml but CLAUDE.md says `npm install`, the agent follows the file: it creates a second lockfile and may install different versions. The package manager comes from the nearest folder with a `packageManager` field or a single lockfile, so templates with their own lockfile are judged on their own. Only commands in code are checked. Install commands are warnings; `npm run`/`npm test` in a pnpm repo still work, so they are info. `--fix` rewrites install, run and test commands.',
    example: 'Run `npm install` and then `npm run dev`.  (repo has pnpm-lock.yaml)',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (!isRepoSpecific(f)) continue;
      // A template or example with its own lockfile is its own project.
      const pm = project.packageManagerFor(fileDir(f));
      if (!pm) continue;
      const re = pm === 'npm' ? /\b(pnpm|yarn|bun)\s+(install|add|ci|run|test)\b((?:\s+(?!-)[^\s`'")&|;]+)*)/g : /\bnpm\s+(install|i|ci|run|test|t)\b((?:\s+(?!-)[^\s`'")&|;]+)*)/g;
      for (const { line, text, code, spans } of bodyLines(f)) {
        if (/\s(-g|--global)\b/.test(text)) continue;
        // Code, plus prose that gives an order ("run npm install"). Prose like "a single npm install
        // updates the suite" describes, it doesn't instruct.
        const pieces = codePieces(text, code, spans);
        if (!code) pieces.push({ s: blankSpans(text, spans), off: 0, prose: true });
        for (const piece of pieces) {
          const { s, off } = piece;
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(s))) {
            if (piece.prose && !/\b(run|then|use|execute|type|with)\s+$/i.test(s.slice(0, m.index))) continue;
            const tool = pm === 'npm' ? m[1]! : 'npm';
            const verb = pm === 'npm' ? m[2]! : m[1]!;
            if (tool === 'bun' && verb === 'test') continue;
            // "never npm install", "instead of yarn add": the line already steers away from it.
            if (NEGATED.test(text.slice(0, off + m.index).split(/[.;!?]/).at(-1)!)) continue;
            const rest = (pm === 'npm' ? m[3] : m[2]) ?? '';
            const isInstall = /^(install|i|add|ci)$/.test(verb);
            const args = verb === 'ci' ? '' : isInstall ? packageArgs(rest) : '';
            // `npm install @scope/<package>` tells users how to install this library, not how to develop it.
            if (/^\s+\S*</.test(rest)) continue;
            // `npm install -D vitest`: flags differ between tools, so only report it.
            const flagged = isInstall && /^\s+-/.test(s.slice(m.index + m[0].length - rest.length + args.length));
            const replaced = flagged ? null : translate(verb, args, pm);
            const matchedLen = m[0].length - rest.length + args.length;
            const start = offsetOf(f, line, off + m.index + 1);
            report({
              file: f.path,
              line,
              column: off + m.index + 1,
              // Installing with the wrong tool writes a second lockfile; running a script with it mostly works.
              severity: isInstall ? undefined : 'info',
              message: isInstall
                ? `This repo uses ${pm}, but this says \`${m[0].trim()}\`. The agent will follow it, write a second lockfile and may install different versions.`
                : `This repo uses ${pm}, but this says \`${m[0].trim()}\`. It works, but the agent copies the habit into install commands.`,
              fix: replaced ? { start, end: start + matchedLen, text: replaced } : undefined,
            });
          }
        }
      }
    }
  },
};
