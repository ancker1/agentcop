import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lint } from '../src/lint.ts';
import { repo } from './helpers.ts';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

describe('unsaved contents', () => {
  it('lints the text it is given instead of the file on disk', () => {
    const root = repo({ 'CLAUDE.md': '# Repo\n\nAll good.\n' });
    const abs = join(root, 'CLAUDE.md');
    const r = lint(root, { files: [abs], contents: { [abs]: '# Repo\n\nSee [x](gone.md).\n' } });
    expect(r.findings.map((f) => f.ruleId)).toEqual(['broken-link']);
  });
});

/** Talk LSP to `agentcop lsp` over stdio. */
function server() {
  const child = spawn(process.execPath, [CLI, 'lsp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0);
  const messages: Record<string, unknown>[] = [];
  const waiters: { test: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }[] = [];
  child.stdout.on('data', (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const sep = buf.indexOf('\r\n\r\n');
      if (sep < 0) return;
      const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, sep).toString())![1]);
      if (buf.length < sep + 4 + len) return;
      const msg = JSON.parse(buf.subarray(sep + 4, sep + 4 + len).toString('utf8'));
      buf = buf.subarray(sep + 4 + len);
      const w = waiters.findIndex((x) => x.test(msg));
      if (w >= 0) waiters.splice(w, 1)[0]!.resolve(msg);
      else messages.push(msg);
    }
  });
  const send = (msg: Record<string, unknown>) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...msg }), 'utf8');
    child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    child.stdin.write(body);
  };
  const next = (test: (m: Record<string, unknown>) => boolean) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const i = messages.findIndex(test);
      if (i >= 0) resolve(messages.splice(i, 1)[0]!);
      else waiters.push({ test, resolve });
    });
  return { child, send, next };
}

describe('language server', () => {
  it('publishes diagnostics for an open agent file and offers its fixes as quick fixes', async () => {
    const root = repo({ 'skills/pdf/SKILL.md': 'x\n', 'docs/guide.md': '' });
    const uri = pathToFileURL(join(root, 'skills/pdf/SKILL.md')).href;
    const s = server();
    try {
      s.send({ id: 1, method: 'initialize', params: { rootUri: pathToFileURL(root).href, capabilities: {} } });
      const init = await s.next((m) => m['id'] === 1);
      expect(init['result']).toMatchObject({ capabilities: { codeActionProvider: expect.anything() } });
      s.send({ method: 'initialized', params: {} });
      const text = '---\nname: pdf\ndescription: Fill and merge PDF forms. Use when the user mentions a .pdf file.\nallowed_tools: Read\n---\n\nSee [guide](docs/guide.md).\n';
      s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'markdown', version: 1, text } } });
      const diag = await s.next((m) => m['method'] === 'textDocument/publishDiagnostics');
      const params = diag['params'] as { uri: string; diagnostics: { code: string; severity: number; range: { start: { line: number } }; source: string }[] };
      expect(params.uri).toBe(uri);
      const field = params.diagnostics.find((d) => d.code === 'unknown-frontmatter-field')!;
      expect(field).toMatchObject({ source: 'agentcop', severity: 2, range: { start: { line: 3 } } });

      s.send({ id: 2, method: 'textDocument/codeAction', params: { textDocument: { uri }, range: { start: { line: 3, character: 0 }, end: { line: 3, character: 0 } }, context: { diagnostics: [] } } });
      const actions = (await s.next((m) => m['id'] === 2))['result'] as { title: string; edit: { changes: Record<string, { newText: string; range: unknown }[]> } }[];
      expect(actions.map((a) => a.title)).toContain('Fix: unknown-frontmatter-field');
      const edit = actions.find((a) => a.title === 'Fix: unknown-frontmatter-field')!.edit.changes[uri]![0]!;
      expect(edit).toEqual({ range: { start: { line: 3, character: 0 }, end: { line: 3, character: 13 } }, newText: 'allowed-tools' });

      s.send({ id: 3, method: 'shutdown' });
      await s.next((m) => m['id'] === 3);
      s.send({ method: 'exit' });
      const code = await new Promise((resolve) => s.child.on('exit', resolve));
      expect(code).toBe(0);
    } finally {
      s.child.kill();
    }
  }, 30_000);

  it('clears diagnostics when a file is closed and ignores files that are not agent files', async () => {
    const root = repo({ 'CLAUDE.md': '' });
    const s = server();
    try {
      s.send({ id: 1, method: 'initialize', params: { rootUri: pathToFileURL(root).href, capabilities: {} } });
      await s.next((m) => m['id'] === 1);
      const other = pathToFileURL(join(root, 'notes.md')).href;
      s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri: other, languageId: 'markdown', version: 1, text: 'See [x](gone.md).\n' } } });
      const a = await s.next((m) => m['method'] === 'textDocument/publishDiagnostics');
      expect((a['params'] as { diagnostics: unknown[] }).diagnostics).toEqual([]);
      const claude = pathToFileURL(join(root, 'CLAUDE.md')).href;
      s.send({ method: 'textDocument/didOpen', params: { textDocument: { uri: claude, languageId: 'markdown', version: 1, text: 'See [x](gone.md).\n' } } });
      const b = await s.next((m) => m['method'] === 'textDocument/publishDiagnostics');
      expect((b['params'] as { diagnostics: unknown[] }).diagnostics).toHaveLength(1);
      s.send({ method: 'textDocument/didClose', params: { textDocument: { uri: claude } } });
      const c = await s.next((m) => m['method'] === 'textDocument/publishDiagnostics');
      expect(c['params']).toEqual({ uri: claude, diagnostics: [] });
    } finally {
      s.child.kill();
    }
  }, 30_000);
});
