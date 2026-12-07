import { proseLines } from '../parse.ts';
import type { AgentFile, Rule } from '../types.ts';

const POS_RE = /\b(?:always|must|should|please)\s+(?:use|prefer|run|write|add|include|put|enable)\s+([^.;:!?\n]+)/gi;
const NEG_RE = /\b(?:never|don['’]t|do not|must not|mustn['’]t|should not|shouldn['’]t|no longer)\s+(?:use|prefer|run|write|add|include|put|enable)\s+([^.;:!?\n]+)|\bavoid\s+(?:using\s+|adding\s+|writing\s+)?([^.;:!?\n]+)/gi;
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
    const seen = new Map<string, Directive>();
    for (const f of files) {
      for (const d of directives(f)) {
        const key = `${d.positive ? '+' : '-'}${d.object}`;
        const opposite = seen.get(`${d.positive ? '-' : '+'}${d.object}`);
        if (opposite) {
          const where = opposite.file === f ? `line ${opposite.line}` : `${opposite.file.path}:${opposite.line}`;
          report({ file: f.path, line: d.line, column: d.column, message: `"${d.text}" contradicts "${opposite.text}" (${where}). Decide which one wins and delete the other.` });
        }
        if (!seen.has(key)) seen.set(key, d);
      }
    }
  },
};
