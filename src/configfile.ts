// Claude Code's JSON configuration: settings, MCP servers and plugin hooks.
import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { isMap, isScalar, isSeq, parseDocument, type Node } from 'yaml';
import type { ConfigFile, ConfigKind } from './types.ts';

/** Decide what kind of config file a path is, or null if it is not one. */
export function classifyConfig(path: string, root?: string): ConfigKind | null {
  const p = path.replaceAll('\\', '/');
  if (/(^|\/)\.claude\/settings(\.local)?\.json$/.test(p)) return 'settings';
  if (/(^|\/)\.mcp\.json$/.test(p)) return 'mcp';
  const m = /^(?:(.*)\/)?hooks\/hooks\.json$/.exec(p);
  if (m && root && existsSync(join(root, m[1] ?? '', '.claude-plugin', 'plugin.json'))) return 'plugin-hooks';
  return null;
}

/**
 * Blank out comments and trailing commas, keeping every other character where it was, so a file
 * that only breaks strict JSON in those ways still gets checked and positions stay right.
 */
function stripJsonc(text: string): string {
  const out = text.split('');
  let inString = false;
  for (let i = 0; i < out.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') out[i++] = ' ';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      for (; i < stop; i++) if (text[i] !== '\n') out[i] = ' ';
      i--;
    } else if (c === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(out[j]!)) j++;
      if (text[j] === '}' || text[j] === ']') out[i] = ' ';
    }
  }
  return out.join('');
}

const baseDirOf = (path: string, kind: ConfigKind): string => {
  const dir = posix.dirname(path);
  const up = (d: string) => (d === '.' ? '' : d);
  if (kind === 'settings') return up(posix.dirname(dir)); // the folder holding .claude/
  if (kind === 'plugin-hooks') return up(posix.dirname(dir)); // the plugin folder holding hooks/
  return up(dir);
};

export function makeConfigFile(path: string, absPath: string, kind: ConfigKind, raw: string): ConfigFile {
  const text = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const offsets = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') offsets.push(i + 1);
  const position = (offset: number) => {
    let line = 0;
    while (line + 1 < offsets.length && offsets[line + 1]! <= offset) line++;
    return { line: line + 1, column: offset - offsets[line]! + 1 };
  };

  const lenient = stripJsonc(text);
  let data: unknown;
  let error: ConfigFile['error'];
  try {
    data = text.trim() === '' ? {} : JSON.parse(lenient);
  } catch (e) {
    const message = (e as Error).message;
    const at = /position (\d+)/.exec(message);
    const pos = at ? position(Number(at[1])) : { line: 1, column: 1 };
    error = { message: message.replace(/\s*\(line \d+ column \d+\)$/, '').replace(/ in JSON at position \d+/, ''), ...pos };
  }

  // JSON is YAML, and the YAML parser keeps source positions, which JSON.parse does not.
  let doc: ReturnType<typeof parseDocument> | undefined;
  if (data !== undefined) doc = parseDocument(lenient, { uniqueKeys: false });
  const locate = (keys: readonly (string | number)[]) => {
    let node = doc?.contents as Node | null | undefined;
    let offset = node?.range?.[0] ?? 0;
    for (const key of keys) {
      if (isMap(node)) {
        const pair = node.items.find((p) => isScalar(p.key) && p.key.value === key);
        if (!pair) break;
        offset = (pair.key as Node).range?.[0] ?? offset;
        node = pair.value as Node | null;
      } else if (isSeq(node) && typeof key === 'number') {
        const item = node.items[key] as Node | undefined;
        if (!item) break;
        offset = item.range?.[0] ?? offset;
        node = item;
      } else break;
    }
    return position(offset);
  };

  return {
    path,
    absPath,
    kind,
    text,
    lines,
    data,
    error,
    shared: !/settings\.local\.json$/.test(path),
    baseDir: baseDirOf(path, kind),
    locate,
  };
}

/** A plain JSON object, as opposed to an array, a string or null. */
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
