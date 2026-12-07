import { proseLines } from '../parse.ts';
import { ancestors, fileDir, unitOf } from '../project.ts';
import type { AgentFile, Rule } from '../types.ts';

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
