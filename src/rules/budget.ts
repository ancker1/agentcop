import { alwaysLoadedContext } from '../imports.ts';
import { offsetOf, proseLines } from '../parse.ts';
import { estimateTokens, formatTokens, stripInlineCode } from '../text.ts';
import { posix } from 'node:path';
import { unitOf } from '../project.ts';
import type { AgentFile, Rule } from '../types.ts';

export const fileTokenBudget: Rule = {
  meta: {
    id: 'file-token-budget',
    category: 'budget',
    severity: 'warn',
    description: 'Each agent file stays within a token budget for its kind.',
    rationale:
      'Long instruction files cost tokens on every request and bury the rules that matter. Anthropic recommends keeping a SKILL.md body under 500 lines and moving detail into files the skill links to, which are read only when needed. Token counts are estimates (about four characters per token).',
    defaults: {
      instructions: 2500,
      skill: 8000,
      agent: 3000,
      command: 2500,
      rule: 1500,
      'cursor-rule': 1500,
      skillMaxLines: 500,
    },
  },
  check({ project, report, options }) {
    for (const f of project.files) {
      const max = options[f.kind] as number | undefined;
      const tokens = estimateTokens(f.body);
      if (max && tokens > max) {
        const hint = f.kind === 'skill' ? 'Move reference material into separate files the skill links to.' : f.alwaysLoaded ? 'It is loaded on every request; move task-specific parts into skills or path-scoped rules.' : 'Trim it or split it.';
        report({ file: f.path, line: 1, message: `~${formatTokens(tokens)} tokens, over the ${formatTokens(max)} budget for this kind of file. ${hint}` });
        continue;
      }
      const maxLines = options['skillMaxLines'] as number;
      // A trailing newline leaves an empty last entry in `lines`; it is not a line of content.
      const total = f.lines.at(-1) === '' ? f.lines.length - 1 : f.lines.length;
      const bodyLines = total - f.bodyStartLine + 1;
      if (f.kind === 'skill' && bodyLines > maxLines) {
        report({ file: f.path, line: 1, message: `SKILL.md body is ${bodyLines} lines; keep it under ${maxLines} and move detail into linked files.` });
      }
    }
  },
};

export const alwaysLoadedBudget: Rule = {
  meta: {
    id: 'always-loaded-budget',
    category: 'budget',
    severity: 'warn',
    description: 'Everything loaded into every session (root instruction files, unscoped rules and their @imports) stays within budget.',
    rationale:
      'Root CLAUDE.md/AGENTS.md, rules without `paths`, Cursor rules with `alwaysApply`, and every file they @import are sent with every request. That costs money and attention on tasks that never need them. Move task-specific guidance into skills, path-scoped rules, or nested CLAUDE.md files. This rule reports totals spread over several files; one oversized file is reported by `file-token-budget`.',
    defaults: { maxTokens: 6000 },
  },
  check({ project, report, options }) {
    const max = options['maxTokens'] as number;
    const { total, parts } = alwaysLoadedContext(project);
    // One oversized file is already reported by file-token-budget; this rule is about the sum of several.
    if (total <= max || parts.length < 2) return;
    const sorted = [...parts].sort((a, b) => b.tokens - a.tokens);
    const top = sorted.slice(0, 4).map((p) => `${p.via ? '@' : ''}${p.path} ${formatTokens(p.tokens)}`).join(', ');
    const anchor = sorted.find((p) => !p.via) ?? sorted[0]!;
    const file = anchor.via ?? anchor.path;
    report({ file, line: 1, message: `Every session loads ~${formatTokens(total)} tokens of instructions (budget ${formatTokens(max)}): ${top}. Move task-specific parts into skills or path-scoped rules.` });
  },
};

interface Block {
  file: AgentFile;
  start: number;
  end: number;
  norm: string;
}

function blocks(file: AgentFile, minChars: number): Block[] {
  const out: Block[] = [];
  let cur: { start: number; end: number; text: string[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const norm = cur.text.join(' ').toLowerCase().replace(/[`*_>#\[\]()]/g, '').replace(/\s+/g, ' ').trim();
    if (norm.length >= minChars) out.push({ file, start: cur.start, end: cur.end, norm });
    cur = null;
  };
  let last = 0;
  let inComment = false;
  for (const { line, text } of proseLines(file)) {
    // HTML comments (license headers, notes to maintainers) are not read as instructions.
    // Markers are searched with inline code blanked out, so "`<!--`" in a sentence is not a comment.
    let t = text;
    if (inComment) {
      const close = stripInlineCode(t).indexOf('-->');
      if (close < 0) continue;
      t = t.slice(close + 3);
      inComment = false;
    }
    for (let open = stripInlineCode(t).indexOf('<!--'); open >= 0; open = stripInlineCode(t).indexOf('<!--')) {
      const close = stripInlineCode(t).indexOf('-->', open + 4);
      if (close < 0) {
        t = t.slice(0, open);
        inComment = true;
        break;
      }
      t = t.slice(0, open) + t.slice(close + 3);
    }
    t = t.trim();
    if (t === '' && text.trim() !== '') {
      flush();
      continue;
    }
    const isItem = /^([-*+]|\d+[.)])\s+/.test(t);
    if (t === '' || /^#{1,6}\s/.test(t) || isItem || line !== last + 1) flush();
    last = line;
    if (t === '' || /^#{1,6}\s/.test(t)) continue;
    const body = t.replace(/^([-*+]|\d+[.)])\s+/, '');
    if (isItem) {
      cur = { start: line, end: line, text: [body] };
      flush();
    } else {
      cur ??= { start: line, end: line, text: [] };
      cur.end = line;
      cur.text.push(body);
    }
  }
  flush();
  return out;
}

export const duplicateContent: Rule = {
  meta: {
    id: 'duplicate-content',
    category: 'budget',
    severity: 'warn',
    fixable: true,
    description: 'The same paragraph or list item appears twice, in one file or across files.',
    rationale:
      'Repeated text costs tokens twice and drifts apart when only one copy gets updated. Within one file, `--fix` removes the later copy. Across files, keep one source; a CLAUDE.md that mirrors AGENTS.md can be the single line `@AGENTS.md`.',
    defaults: { minChars: 60 },
  },
  check({ project, report, options }) {
    const minChars = options['minChars'] as number;
    const first = new Map<string, Block>();
    const crossPairs = new Map<string, { a: Block; b: Block; count: number }>();
    for (const f of project.files) {
      const inFile = new Map<string, Block>();
      for (const b of blocks(f, minChars)) {
        const prev = inFile.get(b.norm) ?? first.get(b.norm);
        if (!inFile.has(b.norm)) inFile.set(b.norm, b);
        if (!prev) {
          first.set(b.norm, b);
          continue;
        }
        if (prev.file === f) {
          const start = offsetOf(f, b.start);
          let end = offsetOf(f, b.end + 1);
          if (b.end >= f.lines.length) end = f.text.length;
          const prevBlank = b.start > 1 && f.lines[b.start - 2]!.trim() === '';
          const nextBlank = (f.lines[b.end] ?? 'x').trim() === '';
          if (prevBlank && nextBlank && b.end < f.lines.length) end = offsetOf(f, b.end + 2);
          report({ file: f.path, line: b.start, message: `Repeats line ${prev.start} of this file. The model reads it twice and both copies need updating.`, fix: { start, end, text: '' } });
        } else if (unitOf(project, prev.file) === unitOf(project, f)) {
          const key = `${prev.file.path}\0${f.path}`;
          const pair = crossPairs.get(key);
          if (pair) pair.count++;
          else crossPairs.set(key, { a: prev, b, count: 1 });
        }
      }
    }
    for (const { a, b, count } of crossPairs.values()) {
      const mirror = /(^|\/)AGENTS\.md$/.test(a.file.path) && /(^|\/)CLAUDE\.md$/.test(b.file.path);
      const hint = mirror ? ` Import it with the line \`@${posix.relative(posix.dirname(b.file.path), a.file.path)}\` instead of copying.` : ' Keep one copy and link to it.';
      const what = count === 1 ? `Same text as ${a.file.path}:${a.start}.` : `${count} paragraphs are copied from ${a.file.path}.`;
      // Instruction files load together, so a copy costs tokens twice. Two skills never load at
      // the same time, so there the cost is only keeping both copies in sync.
      const together = (x: AgentFile) => x.kind === 'instructions' || x.kind === 'rule' || x.kind === 'cursor-rule';
      const loadedTogether = together(a.file) && together(b.file);
      report({ file: b.file.path, line: b.start, severity: loadedTogether ? 'warn' : 'info', message: what + hint + (loadedTogether ? '' : ' Both copies need updating when one changes.') });
    }
  },
};
