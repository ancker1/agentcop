import { proseLines } from './parse.ts';
import type { AgentFile } from './types.ts';

/** `<!-- agentcop-disable[-file|-line|-next-line] [rule-a, rule-b] -->` */
const DISABLE_RE = /<!--\s*agentcop-disable(-file|-next-line|-line)?(?=\s|-->)([^>]*?)-->/g;

export interface DisableComment {
  /** Where the comment is (1-based). */
  line: number;
  column: number;
  /** Which lines it covers: the whole file, or one line. */
  scope: 'file' | number;
  /** Rule ids it names; empty means every rule. */
  ids: string[];
}

/**
 * The disable comments in a file. Only real comments count: one shown in a code block or in
 * inline code (an example of how to use agentcop) is text, not a directive.
 */
export function disableComments(f: AgentFile): DisableComment[] {
  const out: DisableComment[] = [];
  for (const { line, prose } of proseLines(f)) {
    DISABLE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = DISABLE_RE.exec(prose))) {
      const kind = m[1];
      const ids = m[2]!.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
      const scope = !kind || kind === '-file' ? 'file' : kind === '-next-line' ? line + 1 : line;
      out.push({ line, column: m.index + 1, scope, ids });
    }
  }
  return out;
}
