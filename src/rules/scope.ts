import { braceExpansions, compileGlob, type GlobDialect } from '../glob.ts';
import { frontLine } from '../parse.ts';
import { SKIP_DIRS } from '../project.ts';
import type { AgentFile, Rule } from '../types.ts';

/** The file walk skips these folders (dist, node_modules, ...), so a pattern into one cannot be checked. */
const uncheckable = (pattern: string) => pattern.split('/').some((s) => SKIP_DIRS.has(s));

/** Claude Code expands at most this many brace patterns per `paths` list; past it, braces are literal. */
const CLAUDE_BRACE_BUDGET = 1000;

/** Split on commas outside braces: `a/**,b/*.{ts,tsx}` is two patterns. */
function splitTopLevel(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of v) {
    if (c === '{') depth++;
    else if (c === '}') depth = Math.max(0, depth - 1);
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** One way a tool reads the patterns: the dialect, and the folder (relative to root) they are read from. */
interface Reading {
  dialect: GlobDialect;
  base: string;
  /** Take braces literally. */
  nobrace?: boolean;
}

interface Scope {
  tool: 'claude' | 'cursor' | 'copilot' | 'windsurf' | 'cline';
  field: 'paths' | 'globs' | 'applyTo';
  /** The folder that holds `.claude/`, `.cursor/`, `.github/`, `.windsurf/` or `.clinerules/`. */
  base: string;
  patterns: string[];
}

/** The path-scoping field of a file, the folder its patterns are relative to, and the patterns. */
function scopeOf(f: AgentFile): Scope | undefined {
  const d = f.frontmatter?.data;
  if (!d) return undefined;
  const split = (v: unknown): string[] => {
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
    // All three accept a comma-separated string.
    return typeof v === 'string' ? splitTopLevel(v) : [];
  };
  const owner = (marker: string) => {
    const i = f.path.lastIndexOf(`${marker}/`);
    return i <= 0 ? '' : f.path.slice(0, i - 1);
  };
  if (f.kind === 'rule' && d['paths'] !== undefined) return { tool: 'claude', field: 'paths', base: owner('.claude'), patterns: split(d['paths']) };
  if (f.kind === 'cursor-rule' && d['globs'] !== undefined) return { tool: 'cursor', field: 'globs', base: owner('.cursor'), patterns: split(d['globs']) };
  if (/(?:^|\/)\.github\/instructions\/[^/]+\.instructions\.md$/.test(f.path) && d['applyTo'] !== undefined) {
    return { tool: 'copilot', field: 'applyTo', base: owner('.github'), patterns: split(d['applyTo']) };
  }
  // Windsurf uses `globs` only when the trigger is `glob`.
  if (f.kind === 'windsurf-rule' && d['trigger'] === 'glob' && d['globs'] !== undefined) {
    return { tool: 'windsurf', field: 'globs', base: owner(f.path.includes('.devin/') ? '.devin' : '.windsurf'), patterns: split(d['globs']) };
  }
  // Cline reads only a list; anything else makes the rule always active (cline-rule-paths reports that).
  if (f.kind === 'cline-rule' && Array.isArray(d['paths'])) {
    return { tool: 'cline', field: 'paths', base: owner(f.path.includes('.cline/rules/') ? '.cline' : '.clinerules'), patterns: split(d['paths']) };
  }
  return undefined;
}

/**
 * How the tool that owns the file reads its patterns. Every reading listed is one the tool documents
 * or may use; the rule is reported only when all of them match nothing.
 */
function readingsOf(scope: Scope): Reading[] {
  const bases = scope.base ? [scope.base, ''] : [''];
  switch (scope.tool) {
    case 'claude': {
      // Claude Code: like .gitignore, from the folder that holds `.claude/`. A list whose braces expand
      // past the budget is used unexpanded, and its literal braces match no files.
      const expanded = scope.patterns.filter((p) => p.includes('{')).reduce((n, p) => n + braceExpansions(p), 0);
      return [{ dialect: 'gitignore', base: scope.base, nobrace: expanded > CLAUDE_BRACE_BUDGET }];
    }
    case 'cursor':
      // Cursor: from the project root (`*.ts` is the top level only). Whether a nested `.cursor/rules`
      // reads from its own folder is not documented, so both count.
      return bases.map((base) => ({ dialect: 'anchored', base }));
    case 'windsurf':
      // Windsurf does not document how it matches, so accept a match at any depth or from either folder.
      return [{ dialect: 'vscode', base: '' }, ...bases.map((base): Reading => ({ dialect: 'anchored', base }))];
    case 'cline':
      // Cline: picomatch, relative to the workspace root.
      return bases.map((base) => ({ dialect: 'anchored', base }));
    case 'copilot':
      // Copilot: VS Code matches at any depth; GitHub.com reads from the repo root.
      return [{ dialect: 'vscode', base: '' }, ...bases.map((base): Reading => ({ dialect: 'anchored', base }))];
  }
}

export const scopeMatchesNothing: Rule = {
  meta: {
    id: 'scope-matches-nothing',
    category: 'triggering',
    severity: 'warn',
    description: 'The `paths`, `globs` or `applyTo` patterns of a rule should match at least one file.',
    rationale:
      'Claude Code rules (`paths`), Cursor rules (`globs`), Copilot instructions (`applyTo`), Windsurf rules (`globs`) and Cline rules (`paths`) load only when the agent works on a matching file. When no pattern matches a file, often because a folder was renamed or the patterns are written from the wrong folder, the instructions never load, and nothing tells you. Each tool\'s documented matching is used: Claude Code reads `paths` like `.gitignore`, from the folder that holds `.claude/` (`*.md` at any depth, `/*.md` at the top only), and takes braces literally when a list expands to more than 1,000 patterns; Cursor reads `globs` from the project root (`*.ts` is the top level only), and from a nested rule\'s own folder too; Copilot in VS Code matches `applyTo` at any depth, while Copilot on GitHub.com reads it from the repo root, so a pattern that only works in VS Code gets a note. Windsurf `globs` (used with `trigger: glob`) count when they match at any depth or from the root, as Windsurf does not document its matching, and Cline reads a `paths` list from the workspace root. A rule is skipped when any pattern can\'t be checked: exclusions, placeholders, and paths into generated or installed folders such as `dist/` or `node_modules/`.',
    example: '---\npaths:\n  - "compiler/packages/**/*.ts"\n---\nUse the compiler\'s error helpers.',
  },
  check({ project, report }) {
    // Listing every path in the repo is the expensive part; skip it when no file is scoped.
    if (!project.files.some((f) => scopeOf(f))) return;
    const all = project.allPaths();
    if (!all) return;
    const cache = new Map<string, string[]>();
    const under = (base: string) => {
      let list = cache.get(base);
      if (!list) {
        list = base ? all.filter((p) => p.startsWith(`${base}/`)).map((p) => p.slice(base.length + 1)) : all;
        cache.set(base, list);
      }
      return list;
    };
    for (const f of project.files) {
      const scope = scopeOf(f);
      if (!scope) continue;
      const patterns = scope.patterns.map((raw) => raw.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      // `**`, `*`: matches everything. `!x`: an exclusion. `$VAR`, `<name>`: a placeholder. A pattern into
      // a folder the walk skips can't be checked either. Then the rule may well load.
      const checkable = (pattern: string) => !pattern.startsWith('!') && !/^[*/]+$/.test(pattern) && !/[$<>]/.test(pattern) && !uncheckable(pattern);
      if (patterns.length === 0 || !patterns.every(checkable)) continue;
      // Only report when no pattern matches: then the instructions never load. A list with some
      // patterns for files the repo doesn't have yet (`**/*.jsx` next to `**/*.tsx`) is fine.
      // Case is ignored: none of the tools documents case sensitivity, and VS Code ignores it.
      const matchedBy = (r: Reading) =>
        patterns.some((pattern) => {
          const m = compileGlob(pattern, r.dialect, { nocase: true, nobrace: r.nobrace });
          return under(r.base).some(m);
        });
      const readings = readingsOf(scope);
      const hits = readings.filter(matchedBy);
      const list = patterns.map((p) => `\`${p}\``).join(', ');
      const line = frontLine(f, scope.field);
      if (hits.length === 0) {
        const from = scope.base ? ` (read from \`${scope.base}/\`)` : '';
        const braces = readings[0]?.nobrace ? ' The patterns expand to more than 1,000 brace combinations, so Claude Code takes the braces literally.' : '';
        report({
          file: f.path,
          line,
          message: `\`${scope.field}\` matches no files${from}: ${list}.${braces} These instructions never load. Fix the patterns, or remove the file if the code is gone.`,
        });
      } else if (scope.field === 'applyTo' && hits.every((r) => r.dialect === 'vscode')) {
        report({
          file: f.path,
          line,
          severity: 'info',
          message: `\`applyTo\` matches files only the way VS Code reads it, at any depth: ${list}. Copilot on GitHub.com (code review, cloud agent) reads it from the repo root, where it matches nothing. Start the pattern with \`**/\` to match at any depth everywhere.`,
        });
      }
    }
  },
};
