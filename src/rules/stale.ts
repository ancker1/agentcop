import { posix } from 'node:path';
import { globToRegExp } from '../glob.ts';
import { findImports } from '../imports.ts';
import { bodyLines, offsetOf, proseLines } from '../parse.ts';
import { ancestors, fileDir, isRepoSpecific, unitOf } from '../project.ts';
import { closest, inlineCodeSpans, stripInlineCode } from '../text.ts';
import type { AgentFile, PackageManager, Project, Rule } from '../types.ts';

function resolveFrom(file: AgentFile, target: string): string {
  if (target.startsWith('/')) return posix.normalize(target.slice(1));
  return posix.normalize(posix.join(fileDir(file) || '.', target));
}

const LINK_RE = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'(][^)]*)?\)/g;
const REF_DEF_RE = /^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/;

export const brokenLink: Rule = {
  meta: {
    id: 'broken-link',
    category: 'stale',
    severity: 'error',
    description: 'Relative markdown links must point to files that exist.',
    rationale:
      'Skills and instruction files point the agent at other files ("see [the API guide](docs/api.md)"). When the target was moved or deleted, the agent either wastes turns searching or carries on without the guidance.',
    example: 'See [deployment](docs/deploy.md) before releasing.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      for (const { line, text } of proseLines(f)) {
        const stripped = stripInlineCode(text);
        const targets: { t: string; col: number }[] = [];
        LINK_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = LINK_RE.exec(stripped))) targets.push({ t: m[1]!, col: m.index + 1 });
        const def = REF_DEF_RE.exec(stripped);
        if (def) targets.push({ t: def[1]!, col: 1 });
        for (const { t, col } of targets) {
          if (/^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('#') || t.startsWith('//')) continue;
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
          if (!project.exists(resolved)) report({ file: f.path, line, column: col, message: `Link target \`${t}\` does not exist.` });
        }
      }
    }
  },
};

const PATH_RE = /^(?:\.{1,2}\/)?(?:[\w@.-]+\/)+(?:[\w@-][\w@.-]*\.[A-Za-z0-9]{1,10})?$/;
const PLACEHOLDER_RE = /(^|\/)(path\/to|example|examples?-|foo|bar|baz|your[-_]|my[-_]|some[-_]|xxx)/i;
const GENERATED = new Set(['dist', 'build', 'out', 'coverage', 'node_modules', '.next', 'target', 'tmp', '.cache']);

/** True if `path` (relative to root) is ignored by a .gitignore in `dirs` (each relative to root). */
function makeIgnoreCheck(project: Project) {
  const cache = new Map<string, RegExp[]>();
  const patterns = (dir: string) => {
    if (!cache.has(dir)) {
      const text = project.read(dir ? `${dir}/.gitignore` : '.gitignore') ?? '';
      cache.set(
        dir,
        text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'))
          .map((l) => globToRegExp(l.replace(/^\//, ''))),
      );
    }
    return cache.get(dir)!;
  };
  return (path: string, dirs: string[]) =>
    dirs.some((d) => {
      if (d && !path.startsWith(`${d}/`)) return false;
      const rel = d ? path.slice(d.length + 1) : path;
      return patterns(d).some((g) => g.test(rel));
    });
}

export const brokenPathReference: Rule = {
  meta: {
    id: 'broken-path-reference',
    category: 'stale',
    severity: 'warn',
    description: 'File paths written in `code` should exist.',
    rationale:
      'Instructions like "put handlers in `src/api/handlers/`" go stale after a refactor, and the agent then recreates the old layout. Paths are checked relative to the file\'s folder and each folder above it, so monorepo paths written from the workspace root work. Placeholders (`path/to/…`), gitignored and generated folders are skipped. Only spans that contain a slash and end in a file extension or `/` count as paths.',
    example: 'API handlers live in `src/handlers/` and use `src/lib/db.ts`.',
  },
  check({ project, report }) {
    const isIgnored = makeIgnoreCheck(project);
    for (const f of project.files) {
      const dirs = ancestors(fileDir(f));
      for (const { line, text } of proseLines(f)) {
        for (const span of inlineCodeSpans(text)) {
          const p = span.content;
          if (!PATH_RE.test(p) || PLACEHOLDER_RE.test(p)) continue;
          if (!/\.[A-Za-z0-9]{1,10}$/.test(p) && !p.endsWith('/')) continue;
          // A bare one-word folder (`android/`, `docs/`) is too generic to resolve reliably.
          if (/^(\.\/)?[^/]+\/$/.test(p)) continue;
          if (/^[\w-]+\.(com|org|io|dev|net|ai|app|co)\//i.test(p)) continue;
          const clean = p.replace(/^\.\//, '').replace(/\/$/, '');
          if (GENERATED.has(clean.split('/')[0]!)) continue;
          // A portable skill's paths describe the user's project or files it will create; only check
          // paths into a folder the skill ships with (`scripts/x.py` when `scripts/` exists beside it).
          if (!isRepoSpecific(f) && !project.exists(resolveFrom(f, clean.split('/')[0]!))) continue;
          // Monorepo docs write paths relative to the package or workspace root, so try every parent folder.
          const candidates = p.startsWith('.') || !isRepoSpecific(f) ? [resolveFrom(f, p)] : dirs.map((d) => posix.normalize(d ? `${d}/${clean}` : clean));
          if (candidates.some((c) => c.startsWith('..') || project.exists(c) || isIgnored(c, dirs))) continue;
          report({ file: f.path, line, column: span.start + 1, message: `Path \`${p}\` does not exist. If it moved, update it; the agent will follow the old one.` });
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
        if (!project.exists(ref.resolved)) {
          report({ file: f.path, line: ref.line, column: ref.column, message: `Import \`@${ref.raw}\` points to a file that doesn't exist, so nothing is loaded. If it isn't meant as an import, wrap it in backticks.` });
        }
      }
    }
  },
};


const WORKSPACE_FLAGS = /(\s|^)(-w|--workspace|--filter|-F|--prefix|-C|--dir|--cwd|-r|--recursive)(\s|=|$)/;
const PNPM_BUILTINS = new Set('add install i remove rm uninstall update up upgrade list ls exec dlx create init publish pack link unlink outdated audit why store run test t start import rebuild prune patch patch-commit config env setup server deploy fetch licenses root bin help self-update approve-builds catalog'.split(' '));
const YARN_BUILTINS = new Set('add install remove upgrade up init create dlx why workspaces workspace info config cache set version node exec run test start bin pack publish npm plugin rebuild unlink link import constraints dedupe explain search patch help'.split(' '));

interface ScriptUse {
  line: number;
  column: number;
  name: string;
  tool: string;
}

/** The parts of a line that are code: the whole line in a fenced block, else its inline code spans. */
function codePieces(text: string, code: boolean): { s: string; off: number }[] {
  return code ? [{ s: text, off: 0 }] : inlineCodeSpans(text).map((sp) => ({ s: sp.content, off: sp.start + text.slice(sp.start).indexOf(sp.content) }));
}

function scriptUses(f: AgentFile): ScriptUse[] {
  const uses: ScriptUse[] = [];
  for (const { line, text, code } of bodyLines(f)) {
    if (WORKSPACE_FLAGS.test(text)) continue;
    const add = (pieces: { s: string; off: number }[], re: RegExp, tool: (m: RegExpExecArray) => string, name: (m: RegExpExecArray) => string, ok?: (m: RegExpExecArray) => boolean) => {
      for (const { s, off } of pieces) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(s))) {
          if (ok && !ok(m)) continue;
          uses.push({ line, column: off + m.index + 1, name: name(m), tool: tool(m) });
        }
      }
    };
    const whole = [{ s: text, off: 0 }];
    // Explicit `npm run x` is unambiguous anywhere; bare `pnpm x` only counts inside code ("a pnpm monorepo").
    const codeOnly = codePieces(text, code);
    add(whole, /\b(npm|pnpm|yarn|bun)\s+run(?:-script)?\s+([A-Za-z0-9@][\w:.@/-]*)/g, (m) => m[1]!, (m) => m[2]!);
    add(whole, /\bnpm\s+(test|t|start|stop|restart)\b/g, () => 'npm', (m) => (m[1] === 't' ? 'test' : m[1]!));
    add(codeOnly, /(?:^|[\s;&|(])pnpm\s+([a-z][\w:.-]*)/g, () => 'pnpm', (m) => m[1]!, (m) => !PNPM_BUILTINS.has(m[1]!));
    add(codeOnly, /(?:^|[\s;&|(])yarn\s+([a-z][\w:.-]*)/g, () => 'yarn', (m) => m[1]!, (m) => !YARN_BUILTINS.has(m[1]!));
  }
  return uses;
}

function makeUses(f: AgentFile): ScriptUse[] {
  const uses: ScriptUse[] = [];
  const re = /(?:^|[\s;&|(`])make\s+([a-z][\w.-]*)(?![\w=])/g;
  for (const { line, text, code } of bodyLines(f)) {
    for (const { s, off } of codePieces(text, code)) {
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
      'Telling the agent to run `npm run test:unit` after the script was renamed sends it on a detour: it runs the command, reads the error, then searches package.json for the real name. Scripts are checked against the nearest package.json, and make targets against the root Makefile. Skills shipped in plugins are skipped, since they describe other people\'s projects.',
    example: 'Before committing, run `npm run lint:fix`.',
  },
  check({ project, report }) {
    for (const f of project.files) {
      if (!isRepoSpecific(f)) continue;
      const scripts = project.scriptsFor(fileDir(f));
      if (scripts) {
        for (const u of scriptUses(f)) {
          if (u.name.includes('$') || u.name in scripts) continue;
          const names = Object.keys(scripts);
          const guess = closest(u.name, names) ?? names.find((n) => n.startsWith(`${u.name}:`));
          report({ file: f.path, line: u.line, column: u.column, message: `\`${u.tool} ${u.tool === 'npm' && /^(test|start|stop|restart)$/.test(u.name) ? '' : 'run '}${u.name}\`: there is no \`${u.name}\` script in package.json.${guess ? ` Did you mean \`${guess}\`?` : ''}` });
        }
      }
      if (project.makeTargets) {
        for (const u of makeUses(f)) {
          if (project.makeTargets.has(u.name)) continue;
          const guess = closest(u.name, [...project.makeTargets]);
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

const PROSE_WORDS = new Set('to and then the first before after in once again it from with for inside or if when so this that dependencies deps packages everything all'.split(' '));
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
      'If the repo has pnpm-lock.yaml but CLAUDE.md says `npm install`, the agent follows the file: it creates a second lockfile and may install different versions. The package manager comes from `packageManager` in package.json, or from the only lockfile present. `--fix` rewrites install, run and test commands.',
    example: 'Run `npm install` and then `npm run dev`.  (repo has pnpm-lock.yaml)',
  },
  check({ project, report }) {
    const pm = project.packageManager;
    if (!pm) return;
    const re = pm === 'npm' ? /\b(pnpm|yarn|bun)\s+(install|add|ci|run|test)\b((?:\s+(?!-)[^\s`'")&|;]+)*)/g : /\bnpm\s+(install|i|ci|run|test|t)\b((?:\s+(?!-)[^\s`'")&|;]+)*)/g;
    for (const f of project.files) {
      if (!isRepoSpecific(f)) continue;
      for (const { line, text } of bodyLines(f)) {
        if (/\s(-g|--global)\b/.test(text)) continue;
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) {
          const tool = pm === 'npm' ? m[1]! : 'npm';
          const verb = pm === 'npm' ? m[2]! : m[1]!;
          if (tool === 'bun' && verb === 'test') continue;
          const rest = (pm === 'npm' ? m[3] : m[2]) ?? '';
          const args = /^(install|i|add)$/.test(verb) ? packageArgs(rest) : '';
          const replaced = translate(verb, args, pm);
          const matchedLen = m[0].length - rest.length + args.length;
          const start = offsetOf(f, line, m.index + 1);
          report({
            file: f.path,
            line,
            column: m.index + 1,
            message: `This repo uses ${pm}, but this says \`${m[0].trim()}\`. The agent will follow it and mix package managers.`,
            fix: replaced ? { start, end: start + matchedLen, text: replaced } : undefined,
          });
        }
      }
    }
  },
};
