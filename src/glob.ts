import picomatch from 'picomatch';

/**
 * How a tool reads a path pattern. Each tool documents a different dialect:
 *
 * - `gitignore`: Claude Code `paths`, `.gitignore`, agentcop's `ignore`. A pattern without a slash
 *   matches at any depth (`*.md`); a leading or inner slash anchors it to the base folder (`/*.md`,
 *   `src/*.ts`); a trailing slash is dropped; a matching folder covers everything inside it.
 * - `vscode`: Copilot in VS Code (`applyTo`). VS Code puts `**\/` in front of every pattern that doesn't
 *   start with `/` or `**\/`, so `src/**` also matches `packages/a/src/x`; case is ignored.
 * - `anchored`: Cursor `globs`, Copilot on GitHub.com. Relative to the base folder: `*.ts` is the top level only.
 */
export type GlobDialect = 'gitignore' | 'vscode' | 'anchored';

export interface GlobOptions {
  nocase?: boolean;
  /** Take braces literally (Claude Code does this when a `paths` list expands to too many patterns). */
  nobrace?: boolean;
}

/** The pattern rewritten so a plain picomatch glob means what the dialect means. */
export function translateGlob(pattern: string, dialect: GlobDialect): string {
  let p = pattern.trim().replace(/^\.\//, '');
  if (dialect === 'gitignore') {
    p = p.replace(/\/+$/, '');
    const anchored = p.startsWith('/') || p.includes('/');
    p = p.replace(/^\/+/, '');
    return anchored ? p : `**/${p}`;
  }
  if (dialect === 'vscode') {
    if (p.startsWith('/')) return p.replace(/^\/+/, '').replace(/\/+$/, '');
    p = p.replace(/\/+$/, '');
    return p.startsWith('**/') || p === '**' ? p : `**/${p}`;
  }
  return p.replace(/^\/+/, '').replace(/\/+$/, '');
}

/** A matcher for paths relative to the pattern's base folder, with forward slashes. */
export function compileGlob(pattern: string, dialect: GlobDialect, opts: GlobOptions = {}): (path: string) => boolean {
  const isMatch = picomatch(translateGlob(pattern, dialect), {
    dot: true,
    windows: false,
    nocase: opts.nocase ?? dialect === 'vscode',
    nobrace: opts.nobrace ?? false,
  });
  // Wrapped so callers can pass it to `Array#some`: picomatch's second argument returns an object.
  if (dialect !== 'gitignore') return (path) => isMatch(path);
  // A .gitignore entry that matches a folder ignores everything in it.
  return (path) => {
    if (isMatch(path)) return true;
    for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) if (isMatch(path.slice(0, i))) return true;
    return false;
  };
}

/** How many patterns brace expansion makes: `src/*.{ts,tsx}` is 2, `{a,b}/{c,d}/*.{ts,tsx}` is 8. */
export function braceExpansions(pattern: string, cap = 1_000_000): number {
  const m = /\{([^{}]*)\}/.exec(pattern);
  if (!m) return 1;
  // `{1..3}` and `{a..c}` are ranges.
  const range = /^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])$/.exec(m[1]!);
  const n = range
    ? Math.abs((/\d/.test(range[1]!) ? Number(range[2]) - Number(range[1]) : range[2]!.charCodeAt(0) - range[1]!.charCodeAt(0))) + 1
    : m[1]!.includes(',')
      ? m[1]!.split(',').length
      : 1;
  const rest = braceExpansions(pattern.slice(0, m.index) + 'x' + pattern.slice(m.index + m[0].length), cap);
  return Math.min(cap, n * rest);
}
