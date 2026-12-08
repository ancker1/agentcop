import type { Nodes, Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Span } from './text.ts';

/** A link, image or reference definition, as written. Lines and columns are 1-based, in the whole file. */
export interface MarkdownLink {
  /** The destination as written in the source (`docs/a.md#x`, without `<>`), so a fix can replace it in place. */
  target: string;
  line: number;
  /** Column of the node's first character (`[`, `!` or the definition's `[`). */
  column: number;
  /** Offset of `target` in the file text, or -1 when it could not be located (a fix is then unsafe). */
  targetOffset: number;
}

export interface MarkdownInfo {
  /** Lines (1-based, in the whole file) inside fenced or indented code blocks. */
  codeLines: Set<number>;
  /** Inline code spans on each line (1-based), with columns relative to that line. Spans across lines are left out. */
  inlineCode: Map<number, Span[]>;
  links: MarkdownLink[];
}

/**
 * Parse a markdown body with a CommonMark parser.
 * `bodyStartLine` is the file line the body starts on; `bodyOffset` the file offset it starts at.
 */
export function analyzeMarkdown(body: string, bodyStartLine: number, bodyOffset: number): MarkdownInfo {
  const info: MarkdownInfo = { codeLines: new Set(), inlineCode: new Map(), links: [] };
  let tree: Root;
  try {
    tree = fromMarkdown(body);
  } catch {
    return info;
  }
  const lineOf = (l: number) => l + bodyStartLine - 1;
  // A definition nobody refers to renders as nothing, so it is not a link: `1. [Step 1]: [Description]`
  // in a template parses as one.
  const used = new Set<string>();
  const collect = (node: Nodes) => {
    if (node.type === 'linkReference' || node.type === 'imageReference') used.add(node.identifier);
    if ('children' in node) for (const c of node.children) collect(c);
  };
  collect(tree);
  const visit = (node: Nodes) => {
    const pos = node.position;
    if (pos) {
      if (node.type === 'code') {
        for (let l = pos.start.line; l <= pos.end.line; l++) info.codeLines.add(lineOf(l));
      } else if (node.type === 'inlineCode' && pos.start.line === pos.end.line) {
        const list = info.inlineCode.get(lineOf(pos.start.line)) ?? [];
        list.push({ start: pos.start.column - 1, end: pos.end.column - 1, content: node.value.trim() });
        info.inlineCode.set(lineOf(pos.start.line), list);
      } else if ((node.type === 'link' || node.type === 'image' || (node.type === 'definition' && used.has(node.identifier))) && pos.start.offset !== undefined && pos.end.offset !== undefined) {
        const raw = body.slice(pos.start.offset, pos.end.offset);
        const dest = rawDestination(raw, node.type);
        // Autolinks (`<https://x>`) and nodes without a written destination have nothing to check.
        if (dest) {
          info.links.push({
            target: dest.text,
            line: lineOf(pos.start.line),
            column: pos.start.column,
            targetOffset: bodyOffset + pos.start.offset + dest.index,
          });
        }
      }
    }
    if ('children' in node) for (const c of node.children) visit(c);
  };
  visit(tree);
  return info;
}

/**
 * Find the destination as written inside a node's source: after the last `](` of a link or image,
 * or after `]:` of a definition. The parser gives the decoded URL; a fix needs the raw text.
 */
function rawDestination(raw: string, type: 'link' | 'image' | 'definition'): { text: string; index: number } | undefined {
  let i: number;
  if (type === 'definition') {
    const m = /^\s*\[(?:\\.|[^\]\\])*\]:/.exec(raw);
    if (!m) return undefined;
    i = m[0].length;
  } else {
    // `[text](dest "title")`: the destination follows the `(` that closes the link text.
    if (!raw.endsWith(')')) return undefined;
    let depth = 0;
    let close = -1;
    for (let k = raw.startsWith('!') ? 1 : 0; k < raw.length; k++) {
      const c = raw[k];
      if (c === '\\') k++;
      else if (c === '`') {
        // A code span in the link text: its brackets don't count.
        const run = /^`+/.exec(raw.slice(k))![0];
        const end = raw.indexOf(run, k + run.length);
        if (end > 0) k = end + run.length - 1;
      } else if (c === '[') depth++;
      else if (c === ']' && --depth === 0) {
        close = k;
        break;
      }
    }
    if (close < 0 || raw[close + 1] !== '(') return undefined;
    i = close + 2;
  }
  while (i < raw.length && /\s/.test(raw[i]!)) i++;
  if (raw[i] === '<') {
    const end = raw.indexOf('>', i + 1);
    return end < 0 ? undefined : { text: raw.slice(i + 1, end), index: i + 1 };
  }
  // A bare destination ends at whitespace or, for links, at the closing paren (balanced parens allowed).
  let j = i;
  let parens = 0;
  while (j < raw.length) {
    const c = raw[j]!;
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (/\s/.test(c)) break;
    if (c === '(') parens++;
    else if (c === ')') {
      if (parens === 0) break;
      parens--;
    }
    j++;
  }
  return j > i ? { text: raw.slice(i, j), index: i } : undefined;
}

/** Replace inline code spans with spaces so columns stay the same. */
export function blankSpans(text: string, spans: readonly Span[]): string {
  let out = text;
  for (const s of spans) out = out.slice(0, s.start) + ' '.repeat(s.end - s.start) + out.slice(s.end);
  return out;
}
