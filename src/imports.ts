import { posix } from 'node:path';
import { fileDir } from './project.ts';
import { makeFile, proseLines } from './parse.ts';
import { estimateTokens } from './text.ts';
import type { AgentFile, Project } from './types.ts';

export interface ImportRef {
  line: number;
  column: number;
  /** As written, without the @. */
  raw: string;
  /** Resolved path relative to the root, or null when it can't be checked (home or absolute paths). */
  resolved: string | null;
}

/** Files whose `@path` mentions are expanded by the agent (Claude Code, Gemini CLI). */
export function supportsImports(file: AgentFile): boolean {
  const base = file.path.split('/').pop()!;
  return file.kind === 'rule' || /^(CLAUDE(\.local)?|GEMINI)\.md$/.test(base);
}

const IMPORT_RE = /(^|[\s(])@((?:~\/|\.{1,2}\/|\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)/g;

/** `imported` marks a file that was itself imported: Claude Code expands imports in those too. */
export function findImports(file: AgentFile, imported = false): ImportRef[] {
  if (!imported && !supportsImports(file)) return [];
  const refs: ImportRef[] = [];
  for (const { line, prose: stripped } of proseLines(file)) {
    IMPORT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = IMPORT_RE.exec(stripped))) {
      const raw = m[2]!.replace(/[.,;:]+$/, '');
      const looksLikePath = raw.includes('/') || /\.[A-Za-z0-9]{1,8}$/.test(raw);
      if (!looksLikePath) continue;
      let resolved: string | null = null;
      if (!raw.startsWith('~/') && !raw.startsWith('/')) {
        resolved = posix.normalize(posix.join(fileDir(file) || '.', raw));
      }
      refs.push({ line, column: m.index + m[1]!.length + 1, raw, resolved });
    }
  }
  return refs;
}

export interface LoadedPart {
  path: string;
  tokens: number;
  via?: string;
}

/**
 * Everything loaded into every session: always-loaded files plus what they import, recursively
 * (Claude Code follows imports up to five levels deep). Each file is counted once.
 */
export function alwaysLoadedContext(project: Project): { total: number; parts: LoadedPart[] } {
  const parts: LoadedPart[] = [];
  const seen = new Set<string>();
  const visitImports = (file: AgentFile, depth: number) => {
    if (depth > 5) return;
    for (const ref of findImports(file, depth > 1)) {
      if (!ref.resolved || seen.has(ref.resolved)) continue;
      const text = project.read(ref.resolved);
      if (text === undefined) continue;
      seen.add(ref.resolved);
      const known = project.files.find((f) => f.path === ref.resolved);
      // Frontmatter is metadata, not instructions, so count imported files the way root files are counted.
      const imported = known ?? makeFile(ref.resolved, ref.resolved, 'instructions', text);
      parts.push({ path: ref.resolved, tokens: estimateTokens(imported.body), via: file.path });
      visitImports(imported, depth + 1);
    }
  };
  for (const f of project.files) {
    if (!f.alwaysLoaded || seen.has(f.path)) continue;
    // Windsurf and Cline load their own rules, not the other tools' files, so their rules aren't added to this total.
    if (f.kind === 'windsurf-rule' || f.kind === 'cline-rule') continue;
    seen.add(f.path);
    parts.push({ path: f.path, tokens: estimateTokens(f.body) });
    visitImports(f, 1);
  }
  return { total: parts.reduce((s, p) => s + p.tokens, 0), parts };
}

