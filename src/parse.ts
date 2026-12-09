import { parseDocument } from 'yaml';
import { analyzeMarkdown, blankSpans } from './markdown.ts';
import type { Span } from './text.ts';
import type { AgentFile, FileKind, Frontmatter } from './types.ts';

export function lineOffsets(text: string): number[] {
  const offsets = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') offsets.push(i + 1);
  return offsets;
}

/** `key: value` per line, values kept as strings except true/false. */
function lenientParse(lines: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const l of lines) {
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l);
    if (!m) continue;
    const v = m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
    out[m[1]!] = v === 'true' ? true : v === 'false' ? false : v;
  }
  return out;
}

export function parseFrontmatter(lines: string[], lenient = false): Frontmatter | null {
  const first = (lines[0] ?? '').replace(/^﻿/, '').trimEnd();
  if (first !== '---') return null;
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i]!.trimEnd();
    if (l === '---' || l === '...') {
      end = i;
      break;
    }
  }
  const keyLines: Record<string, number> = {};
  const last = end === -1 ? lines.length : end;
  for (let i = 1; i < last; i++) {
    const m = /^([A-Za-z_][\w-]*)\s*:/.exec(lines[i]!);
    if (m && !(m[1]! in keyLines)) keyLines[m[1]!] = i + 1;
  }
  if (end === -1) {
    return { data: null, startLine: 1, endLine: -1, keyLines, error: { message: 'Frontmatter is opened with `---` but never closed.', line: 1 } };
  }
  const raw = lines.slice(1, end).join('\n');
  const doc = parseDocument(raw);
  let js: unknown;
  let error: { message: string; line: number } | undefined;
  if (doc.errors.length > 0) {
    const err = doc.errors[0]!;
    const line = (err.linePos?.[0]?.line ?? 1) + 1;
    error = { message: err.message.split('\n')[0]!.replace(/ at line \d+, column \d+:?$/, ''), line };
  } else {
    try {
      js = raw.trim() === '' ? {} : doc.toJS();
    } catch (e) {
      // e.g. `globs: *.ts`, where YAML reads `*` as an alias.
      const key = Object.entries(keyLines).find(([k]) => new RegExp(`^${k}\\s*:\\s*[*&]`).test(lines[keyLines[k]! - 1]!));
      error = { message: `${(e as Error).message.split('\n')[0]}. Values starting with * or & must be quoted`, line: key?.[1] ?? 2 };
    }
  }
  if (error) {
    const data = lenientParse(lines.slice(1, end));
    // Documented styles that strict YAML rejects: Cursor's unquoted `globs: **/*.ts`, and
    // Claude Code's `argument-hint: [file] [format]`.
    if (lenient || /^argument-hint\s*:/.test(lines[error.line - 1] ?? '')) return { data, startLine: 1, endLine: end + 1, keyLines };
    // Keep a line-by-line reading so other rules still work, and flag the YAML problem.
    const recovered = Object.keys(data).length > 0;
    return { data: recovered ? data : null, startLine: 1, endLine: end + 1, keyLines, error: { ...error, recovered } };
  }
  if (js === null || typeof js !== 'object' || Array.isArray(js)) {
    return { data: null, startLine: 1, endLine: end + 1, keyLines, error: { message: 'Frontmatter must be a YAML mapping of `key: value` pairs.', line: 2 } };
  }
  return { data: js as Record<string, unknown>, startLine: 1, endLine: end + 1, keyLines };
}

export function makeFile(path: string, absPath: string, kind: FileKind, text: string): AgentFile {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const frontmatter = parseFrontmatter(lines, kind === 'cursor-rule' || kind === 'windsurf-rule');
  const bodyStart = frontmatter ? (frontmatter.endLine === -1 ? lines.length : frontmatter.endLine) : 0;
  const body = lines.slice(bodyStart).join('\n');
  const offsets = lineOffsets(normalized);
  const markdown = analyzeMarkdown(body, bodyStart + 1, offsets[bodyStart] ?? normalized.length);
  return {
    path,
    absPath,
    kind,
    text: normalized,
    lines,
    lineOffsets: offsets,
    frontmatter,
    bodyStartLine: bodyStart + 1,
    body,
    isCode: lines.map((_, i) => i < bodyStart || markdown.codeLines.has(i + 1)),
    markdown,
    alwaysLoaded: false,
  };
}

export function offsetOf(file: AgentFile, line: number, column = 1): number {
  return (file.lineOffsets[line - 1] ?? file.text.length) + column - 1;
}

/**
 * Iterate body lines that are prose (not code, not frontmatter). Line numbers are 1-based.
 * `code` holds the line's inline code spans; `prose` is the line with them blanked out, columns kept.
 */
export function* proseLines(file: AgentFile): Generator<{ line: number; text: string; code: Span[]; prose: string }> {
  for (let i = file.bodyStartLine - 1; i < file.lines.length; i++) {
    if (file.isCode[i]) continue;
    const text = file.lines[i]!;
    const code = file.markdown.inlineCode.get(i + 1) ?? [];
    yield { line: i + 1, text, code, prose: code.length ? blankSpans(text, code) : text };
  }
}

/** Inline code spans on a body line (1-based), from the parsed markdown. */
export function codeSpans(file: AgentFile, line: number): Span[] {
  return file.markdown.inlineCode.get(line) ?? [];
}

/** Iterate all body lines, code included. */
export function* bodyLines(file: AgentFile): Generator<{ line: number; text: string; code: boolean; spans: Span[] }> {
  for (let i = file.bodyStartLine - 1; i < file.lines.length; i++) {
    yield { line: i + 1, text: file.lines[i]!, code: !!file.isCode[i], spans: file.markdown.inlineCode.get(i + 1) ?? [] };
  }
}

export function frontString(file: AgentFile, key: string): string | undefined {
  const v = file.frontmatter?.data?.[key];
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

export function frontLine(file: AgentFile, key: string): number {
  return file.frontmatter?.keyLines[key] ?? 1;
}
