// Agent configuration files: Claude Code settings, MCP servers and plugin hooks, and other tools' MCP config.
import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parse as parseToml, TomlError } from 'smol-toml';
import { isMap, isScalar, isSeq, parseDocument, type Node } from 'yaml';
import type { ConfigFile, ConfigKind } from './types.ts';

/** For each kind of config file: how the docs name it, and the tool that reads it. */
export const CONFIG_KINDS: Record<ConfigKind, { label: string; tool: string }> = {
  settings: { label: '`.claude/settings.json`', tool: 'Claude Code' },
  mcp: { label: '`.mcp.json`', tool: 'Claude Code' },
  'plugin-hooks': { label: 'plugin `hooks/hooks.json`', tool: 'Claude Code' },
  'cursor-mcp': { label: '`.cursor/mcp.json`', tool: 'Cursor' },
  'vscode-mcp': { label: '`.vscode/mcp.json`', tool: 'VS Code' },
  'gemini-settings': { label: '`.gemini/settings.json`', tool: 'Gemini CLI' },
  'codex-config': { label: '`.codex/config.toml`', tool: 'Codex' },
  'gemini-command': { label: 'Gemini CLI commands (`.gemini/commands/*.toml`)', tool: 'Gemini CLI' },
};

/** The config files written in TOML; the rest are JSON. */
export const isToml = (kind: ConfigKind) => kind === 'codex-config' || kind === 'gemini-command';

/** Decide what kind of config file a path is, or null if it is not one. */
export function classifyConfig(path: string, root?: string): ConfigKind | null {
  const p = path.replaceAll('\\', '/');
  if (/(^|\/)\.claude\/settings(\.local)?\.json$/.test(p)) return 'settings';
  if (/(^|\/)\.mcp\.json$/.test(p)) return 'mcp';
  if (/(^|\/)\.cursor\/mcp\.json$/.test(p)) return 'cursor-mcp';
  if (/(^|\/)\.vscode\/mcp\.json$/.test(p)) return 'vscode-mcp';
  if (/(^|\/)\.gemini\/settings\.json$/.test(p)) return 'gemini-settings';
  if (/(^|\/)\.codex\/config\.toml$/.test(p)) return 'codex-config';
  if (/(^|\/)\.gemini\/commands\/.+\.toml$/.test(p)) return 'gemini-command';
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
  if (kind === 'mcp') return up(dir);
  // A command can sit in a subfolder: .gemini/commands/git/commit.toml.
  if (kind === 'gemini-command') return /^(?:(.*)\/)?\.gemini\/commands\//.exec(path)?.[1] ?? '';
  // The folder holding .claude/ (or .cursor/, .vscode/, .gemini/, .codex/), or the plugin holding hooks/.
  return up(posix.dirname(dir));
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

  const base = { path, absPath, kind, text, lines, shared: !/settings\.local\.json$/.test(path), baseDir: baseDirOf(path, kind) };
  if (isToml(kind)) return { ...base, ...parseTomlConfig(text, lines) };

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

  return { ...base, data, error, locate };
}

/** A TOML key path as written in a header or before `=`: `mcp_servers."my server".env`. */
function tomlKeys(raw: string): string[] {
  const keys: string[] = [];
  const re = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(?:\.|$)/y;
  let m: RegExpExecArray | null;
  while (re.lastIndex < raw.length && (m = re.exec(raw))) keys.push(m[1] ?? m[2] ?? m[3]!);
  return keys;
}

function parseTomlConfig(text: string, lines: string[]): Pick<ConfigFile, 'data' | 'error' | 'locate'> {
  let data: unknown;
  let error: ConfigFile['error'];
  try {
    data = parseToml(text);
  } catch (e) {
    const t = e instanceof TomlError ? e : undefined;
    error = { message: ((e as Error).message.split('\n')[0] ?? '').replace(/^Invalid TOML document:\s*/, ''), line: t?.line ?? 1, column: t?.column ?? 1 };
  }
  // Where each table and key starts, by its full key path. TOML has no comments inside strings
  // that matter here; multi-line strings are skipped so their lines are not read as keys.
  const starts: { keys: string[]; line: number; column: number }[] = [];
  let table: string[] = [];
  let inMultiline: string | null = null;
  lines.forEach((l, i) => {
    if (inMultiline) {
      if (l.includes(inMultiline)) inMultiline = null;
      return;
    }
    const header = /^(\s*)\[\[?([^\]]+)\]\]?\s*(?:#.*)?$/.exec(l);
    if (header) {
      table = tomlKeys(header[2]!);
      starts.push({ keys: table, line: i + 1, column: header[1]!.length + 1 });
      return;
    }
    const kv = /^(\s*)((?:"[^"]*"|'[^']*'|[A-Za-z0-9_.-]+|\s)+?)\s*=\s*(.*)$/.exec(l);
    if (!kv) return;
    starts.push({ keys: [...table, ...tomlKeys(kv[2]!)], line: i + 1, column: kv[1]!.length + 1 });
    const ml = /^("""|''')/.exec(kv[3]!);
    if (ml && !kv[3]!.slice(3).includes(ml[1]!)) inMultiline = ml[1]!;
  });
  const locate = (keys: readonly (string | number)[]) => {
    let best = { line: 1, column: 1 };
    let bestLen = 0;
    for (const s of starts) {
      let n = 0;
      while (n < s.keys.length && n < keys.length && s.keys[n] === String(keys[n])) n++;
      // Only a start whose whole path is a prefix of the one asked for.
      if (n === s.keys.length && n > bestLen) {
        best = { line: s.line, column: s.column };
        bestLen = n;
      }
    }
    return best;
  };
  return { data, error, locate };
}

/** A plain JSON object, as opposed to an array, a string or null. */
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
