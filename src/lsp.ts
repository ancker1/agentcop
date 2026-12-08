// A Language Server Protocol server over stdio: diagnostics while you type, and agentcop's fixes as
// quick fixes. Any editor with an LSP client can use it (`agentcop lsp`); editors/vscode wraps it for VS Code.
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findConfig } from './config.ts';
import { classifyConfig } from './configfile.ts';
import { docsUrl, fixRange } from './formatters.ts';
import { lint } from './lint.ts';
import { classify } from './project.ts';
import type { Finding, LintResult } from './types.ts';

type Message = { id?: number | string; method?: string; params?: any; result?: unknown };
interface Position {
  line: number;
  character: number;
}
interface Range {
  start: Position;
  end: Position;
}

const SEVERITY = { error: 1, warn: 2, info: 3 } as const;

export function startServer(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): void {
  let roots: string[] = [process.cwd()];
  let shuttingDown = false;
  const docs = new Map<string, string>();
  /** The last lint of each open file, for code actions. */
  const results = new Map<string, { rel: string; result: LintResult; findings: Finding[] }>();

  const send = (msg: Message) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...msg }), 'utf8');
    output.write(`Content-Length: ${body.length}\r\n\r\n`);
    output.write(body);
  };

  /** The project a file belongs to: the workspace folder holding it, else its git root, else its folder. */
  const rootFor = (file: string) => {
    const inside = (root: string) => {
      const rel = relative(root, file);
      return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
    };
    const ws = roots.filter(inside).sort((a, b) => b.length - a.length)[0];
    if (ws) return ws;
    for (let dir = dirname(file); ; dir = dirname(dir)) {
      if (existsSync(join(dir, '.git'))) return dir;
      if (dirname(dir) === dir) return dirname(file);
    }
  };

  const check = (uri: string) => {
    const text = docs.get(uri);
    let file: string;
    try {
      file = fileURLToPath(uri);
    } catch {
      return; // not a file: URI (an untitled buffer, a diff view)
    }
    if (text === undefined) return;
    const root = rootFor(file);
    const rel = relative(root, file).split(sep).join('/');
    if (!classify(rel, root) && !classifyConfig(rel, root)) {
      results.delete(uri);
      send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: [] } });
      return;
    }
    let result: LintResult;
    try {
      const config = findConfig(root)?.config ?? {};
      result = lint(root, { config, files: [file], contents: { [file]: text } });
    } catch (e) {
      // A bad agentcop config: say so once on the file rather than failing silently.
      send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, severity: 1, source: 'agentcop', message: (e as Error).message }] } });
      return;
    }
    const findings = result.findings.filter((f) => f.file === rel);
    results.set(uri, { rel, result, findings });
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const diagnostics = findings.map((f) => ({
      range: rangeOf(result, f, lines),
      severity: SEVERITY[f.severity],
      source: 'agentcop',
      code: f.ruleId,
      codeDescription: { href: docsUrl(f.ruleId) },
      message: f.message,
    }));
    send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } });
  };

  const handle = (msg: Message) => {
    const { id, method, params } = msg;
    switch (method) {
      case 'initialize': {
        const folders: { uri: string }[] = params?.workspaceFolders ?? (params?.rootUri ? [{ uri: params.rootUri }] : []);
        const paths = folders.flatMap((f) => {
          try {
            return [fileURLToPath(f.uri)];
          } catch {
            return [];
          }
        });
        if (paths.length) roots = paths;
        send({
          id,
          result: {
            capabilities: { textDocumentSync: { openClose: true, change: 1, save: true }, codeActionProvider: { codeActionKinds: ['quickfix'] } },
            serverInfo: { name: 'agentcop' },
          },
        });
        return;
      }
      case 'textDocument/didOpen':
        docs.set(params.textDocument.uri, params.textDocument.text);
        check(params.textDocument.uri);
        return;
      case 'textDocument/didChange': {
        const change = params.contentChanges?.at(-1);
        if (change && typeof change.text === 'string') docs.set(params.textDocument.uri, change.text);
        check(params.textDocument.uri);
        return;
      }
      case 'textDocument/didSave':
        // Other files may have changed on disk (a link target created), so check again.
        check(params.textDocument.uri);
        return;
      case 'textDocument/didClose':
        docs.delete(params.textDocument.uri);
        results.delete(params.textDocument.uri);
        send({ method: 'textDocument/publishDiagnostics', params: { uri: params.textDocument.uri, diagnostics: [] } });
        return;
      case 'textDocument/codeAction': {
        const uri: string = params.textDocument.uri;
        const last = results.get(uri);
        const want: Range = params.range;
        const actions = (last?.findings ?? []).flatMap((f) => {
          const r = fixRange(last!.result, f);
          if (!r) return [];
          const range = { start: { line: r.start.line - 1, character: r.start.column - 1 }, end: { line: r.end.line - 1, character: r.end.column - 1 } };
          const line = f.line - 1;
          if (line < want.start.line || line > want.end.line) return [];
          return [{ title: `Fix: ${f.ruleId}`, kind: 'quickfix', isPreferred: true, edit: { changes: { [uri]: [{ range, newText: r.text }] } } }];
        });
        send({ id, result: actions });
        return;
      }
      case 'shutdown':
        shuttingDown = true;
        send({ id, result: null });
        return;
      case 'exit':
        process.exit(shuttingDown ? 0 : 1);
      default:
        // Requests we don't support get an error; notifications are ignored.
        if (id !== undefined && method) send({ id, error: { code: -32601, message: `Unsupported method ${method}` } } as Message);
    }
  };

  let buf = Buffer.alloc(0);
  input.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const sep = buf.indexOf('\r\n\r\n');
      if (sep < 0) return;
      const len = Number(/Content-Length:\s*(\d+)/i.exec(buf.subarray(0, sep).toString('ascii'))?.[1] ?? NaN);
      if (Number.isNaN(len)) {
        buf = buf.subarray(sep + 4);
        continue;
      }
      if (buf.length < sep + 4 + len) return;
      const body = buf.subarray(sep + 4, sep + 4 + len).toString('utf8');
      buf = buf.subarray(sep + 4 + len);
      try {
        handle(JSON.parse(body));
      } catch (e) {
        process.stderr.write(`agentcop lsp: ${(e as Error).stack ?? e}\n`);
      }
    }
  });
  input.on('end', () => process.exit(shuttingDown ? 0 : 1));
}

/** A finding's range: its fix if it has one, else from its column to the end of the line. */
function rangeOf(result: LintResult, f: Finding, lines: string[]): Range {
  const r = fixRange(result, f);
  if (r) return { start: { line: r.start.line - 1, character: r.start.column - 1 }, end: { line: r.end.line - 1, character: r.end.column - 1 } };
  const line = Math.max(0, f.line - 1);
  const start = Math.max(0, f.column - 1);
  const end = Math.max(start, lines[line]?.length ?? start);
  return { start: { line, character: start }, end: { line, character: end } };
}
