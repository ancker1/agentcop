import { lstatSync, realpathSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { findImports } from '../imports.ts';
import { makeFile, proseLines } from '../parse.ts';
import { ancestors, fileDir, symlinkStubTarget, toPosix, unitOf } from '../project.ts';
import type { AgentFile, Project, Rule } from '../types.ts';

/**
 * Two files can be read in the same session when one is always loaded, or when both are folder
 * instructions and one sits in a parent folder of the other (packages/a/CLAUDE.md with the root's).
 * Two path-scoped rules, or sibling packages' files, may never meet, so they are not compared.
 */
function loadTogether(a: AgentFile, b: AgentFile): boolean {
  if (a === b || a.alwaysLoaded || b.alwaysLoaded) return true;
  // Copilot's `.github/instructions/*.instructions.md` are path-scoped, like rules.
  const scoped = (f: AgentFile) => f.kind !== 'instructions' || f.path.endsWith('.instructions.md');
  if (scoped(a) || scoped(b)) return false;
  const da = fileDir(a);
  const db = fileDir(b);
  return ancestors(da).includes(db) || ancestors(db).includes(da);
}

// The object runs to the end of the clause; a `.` or `:` inside a word (`@pytest.mark.anyio`) does not end it.
const OBJ = String.raw`((?:[^.;:!?\n]|[.:](?=\S))+)`;
const POS_RE = new RegExp(String.raw`\b(?:always|must|should|please)\s+(?:use|prefer|run|write|add|include|put|enable)\s+${OBJ}`, 'gi');
const NEG_RE = new RegExp(String.raw`\b(?:never|don['’]t|do not|must not|mustn['’]t|should not|shouldn['’]t|no longer)\s+(?:use|prefer|run|write|add|include|put|enable)\s+${OBJ}|\bavoid\s+(?:using\s+|adding\s+|writing\s+)?${OBJ}`, 'gi');
const CUT = /\s(?:unless|except|when|whenever|if|for|in|on|instead|over|because|so|to|without|with|and|or|but|while|during|before|after|inside|outside|than|from|as|at|by)\s.*$/;

export function normalizeObject(raw: string): string {
  const s = ` ${raw.toLowerCase().replace(/[`*_"']/g, '')} `.replace(CUT, ' ');
  const words = s.trim().split(/\s+/).filter((w) => !/^(the|a|an|any|only|always|never)$/.test(w));
  return words.slice(0, 3).join(' ');
}

interface Directive {
  file: AgentFile;
  line: number;
  column: number;
  object: string;
  text: string;
  positive: boolean;
}

function directives(f: AgentFile): Directive[] {
  const out: Directive[] = [];
  for (const { line, text } of proseLines(f)) {
    for (const [re, positive] of [[POS_RE, true], [NEG_RE, false]] as const) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const object = normalizeObject(m[1] ?? m[2] ?? '');
        if (object.length < 2) continue;
        out.push({ file: f, line, column: m.index + 1, object, text: m[0].trim().replace(/\s+/g, ' '), positive });
      }
    }
  }
  return out;
}

export const conflictingDirectives: Rule = {
  meta: {
    id: 'conflicting-directives',
    category: 'consistency',
    severity: 'warn',
    description: 'Finds "always use X" and "never use X" in instructions that load together.',
    rationale:
      'Contradictions creep in when several people edit CLAUDE.md, AGENTS.md and rule files over time. The agent then follows whichever it read last, or asks. This rule catches the direct cases ("always use semicolons" against "don\'t use semicolons"); it does not understand paraphrases.',
    example: 'CLAUDE.md: Always use default exports.\n.claude/rules/style.md: Never use default exports.',
  },
  check({ project, report }) {
    const files = project.files.filter((f) => f.kind === 'instructions' || f.kind === 'rule' || f.kind === 'cursor-rule');
    const units = new Map(files.map((f) => [f, unitOf(project, f)]));
    const seen: Directive[] = [];
    for (const f of files) {
      const reported = new Set<string>();
      for (const d of directives(f)) {
        const opposite = seen.find((o) => o.positive !== d.positive && o.object === d.object && units.get(o.file) === units.get(f) && loadTogether(o.file, f));
        if (opposite && !reported.has(d.object)) {
          reported.add(d.object);
          const where = opposite.file === f ? `line ${opposite.line}` : `${opposite.file.path}:${opposite.line}`;
          report({ file: f.path, line: d.line, column: d.column, message: `"${d.text}" contradicts "${opposite.text}" (${where}). Decide which one wins and delete the other.` });
        }
        seen.push(d);
      }
    }
  },
};

/** The CLAUDE.md files that make Claude Code skip AGENTS.md in a folder and below it. */
const CLAUDE_FILES = ['CLAUDE.md', '.claude/CLAUDE.md'];
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Resolved target of a symlink, or of a symlink checked out as a stub file, relative to the root. */
function linkTarget(project: Project, path: string): string | undefined {
  const abs = join(project.root, path);
  try {
    if (lstatSync(abs).isSymbolicLink()) {
      const rel = toPosix(relative(realpathSync(project.root), realpathSync(abs)));
      return rel.startsWith('..') ? undefined : rel;
    }
  } catch {
    return undefined;
  }
  const stub = symlinkStubTarget(abs);
  return stub ? posix.normalize(posix.join(posix.dirname(path), stub)) : undefined;
}

export const agentsMdIgnored: Rule = {
  meta: {
    id: 'agents-md-ignored',
    category: 'consistency',
    severity: 'warn',
    description: 'An AGENTS.md that Claude Code never reads, because a CLAUDE.md takes its place.',
    rationale:
      'Claude Code reads AGENTS.md only when there is no CLAUDE.md (or `.claude/CLAUDE.md`) in the folder it runs in or above it. In a repo with both, Claude reads CLAUDE.md alone, so instructions written only in AGENTS.md reach Codex, Cursor and the other tools but not Claude, and the two files drift apart. Importing AGENTS.md from CLAUDE.md with the line `@AGENTS.md` keeps one source for every tool. This assumes the default **Project instructions** setting; a user who set it to read both files sees AGENTS.md anyway.',
    example: 'AGENTS.md has the test command; CLAUDE.md, beside it, was written separately and does not mention it.',
  },
  check({ project, report }) {
    const exists = (p: string) => project.exists(p);
    // Everything CLAUDE.md files load: their imports, recursively, and the files they link to.
    const loaded = new Set<string>();
    const loadedText: string[] = [];
    const visit = (file: AgentFile, depth: number) => {
      if (depth > 5) return;
      for (const ref of findImports(file, depth > 0)) {
        if (!ref.resolved || loaded.has(ref.resolved)) continue;
        const text = project.read(ref.resolved);
        if (text === undefined) continue;
        loaded.add(ref.resolved);
        loadedText.push(text);
        visit(project.files.find((f) => f.path === ref.resolved) ?? makeFile(ref.resolved, ref.resolved, 'instructions', text), depth + 1);
      }
    };
    const claudeFiles = new Map<string, string>();
    for (const dir of new Set(project.files.map((f) => fileDir(f)).flatMap((d) => ancestors(d)))) {
      for (const name of CLAUDE_FILES) {
        const p = dir ? `${dir}/${name}` : name;
        // `.claude/CLAUDE.md` is reached from the folder holding `.claude/` and from `.claude/` itself.
        if (claudeFiles.has(p) || /(^|\/)\.claude$/.test(dir) || !exists(p)) continue;
        const target = linkTarget(project, p);
        if (target) loaded.add(target);
        // A CLAUDE.md symlinked to AGENTS.md is the same file; one checked out as a stub is not in project.files.
        const file = project.files.find((f) => f.path === p);
        if (file) {
          loadedText.push(file.text);
          visit(file, 0);
        }
        claudeFiles.set(p, dir);
      }
    }
    if (!claudeFiles.size) return;
    const loadedLines = new Set(loadedText.flatMap((t) => t.split('\n')).map(norm));

    for (const f of project.files) {
      if (posix.basename(f.path) !== 'AGENTS.md' || loaded.has(f.path)) continue;
      // Skills ship an AGENTS.md as a long-form version of SKILL.md; it is not folder instructions.
      if (exists(posix.join(fileDir(f) || '.', 'SKILL.md'))) continue;
      const dir = f.path.endsWith('.claude/AGENTS.md') ? posix.dirname(fileDir(f)).replace(/^\.$/, '') : fileDir(f);
      const shadow = ancestors(dir).flatMap((d) => CLAUDE_FILES.map((n) => (d ? `${d}/${n}` : n))).find((p) => claudeFiles.has(p));
      if (!shadow) continue;
      if (claudeFiles.get(shadow) === dir) {
        const lines = [...proseLines(f)].map((l) => norm(l.text)).filter((l) => l && !/^#+\s/.test(l));
        const missing = lines.filter((l) => !loadedLines.has(l)).length;
        // A copy is reported on the CLAUDE.md side, by duplicate-content.
        if (missing === 0) continue;
        if (/(?:^|[\s(\[`'"/])AGENTS\.md\b/.test(project.read(shadow) ?? '')) {
          report({ file: f.path, line: 1, severity: 'info', message: `Claude Code reads \`${shadow}\` instead of this file, and CLAUDE.md only points here, so Claude reads it only if it follows the pointer. Replace the pointer with the line \`@AGENTS.md\` to load it in every session.` });
        } else {
          report({ file: f.path, line: 1, message: `Claude Code reads \`${shadow}\` instead of this file when both exist, so Claude never sees what is only here (${missing} of its ${lines.length} lines). Add the line \`@AGENTS.md\` to CLAUDE.md to load it.` });
        }
      } else {
        const beside = dir ? `${dir}/CLAUDE.md` : 'CLAUDE.md';
        report({ file: f.path, line: 1, message: `Claude Code skips AGENTS.md files when there is a CLAUDE.md in the folder it runs in or above it (here \`${shadow}\`), so Claude never sees this file. Add \`${beside}\` with the line \`@AGENTS.md\`.` });
      }
    }
  },
};
