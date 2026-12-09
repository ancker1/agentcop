// Rules about commands in agent files: scripts and make targets that exist, and the package manager.
import { posix } from 'node:path';
import { bodyLines, offsetOf } from '../parse.ts';
import { ancestors, fileDir, isRepoSpecific } from '../project.ts';
import { blankSpans } from '../markdown.ts';
import { closest, type Span } from '../text.ts';
import { PNPM_BUILTINS, YARN_BUILTINS } from '../data/package-managers.ts';
import type { AgentFile, PackageManager, Project, Rule } from '../types.ts';

const WORKSPACE_FLAGS = /(\s|^)(-w|--workspace|--filter|-F|--prefix|-C|--dir|--cwd|-r|--recursive)(\s|=|$)/;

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

/** `bun run X`, `npm run SCRIPT`: an all-caps name stands for any script. */
const PLACEHOLDER = /^[A-Z][A-Z_]*$/;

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
    add(whole, /\b(npm|pnpm|yarn|bun)\s+run(?:-script)?\s+([A-Za-z0-9@][\w:.@/-]*)/g, (m) => m[1]!, (m) => m[2]!, (m) => !FILE_ARG.test(m[2]!) && !isFamily(m) && !PLACEHOLDER.test(m[2]!));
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
  checkFile({ file: f, project, report }) {
    if (!isRepoSpecific(f)) return;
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
  checkFile({ file: f, project, report }) {
    if (!isRepoSpecific(f)) return;
    // A template or example with its own lockfile is its own project.
    const pm = project.packageManagerFor(fileDir(f));
    if (!pm) return;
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
  },
};
