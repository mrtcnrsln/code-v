// LSP bridge with a real typescript-language-server: diagnostics, hover,
// definition across files with codev:/// URIs, and the security rules
// (host-only by default, paths outside the workspace, blocked methods).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer, waitFor, guestInviteToken } from './helpers/server.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const haveTs = fs.existsSync(path.join(ROOT, 'node_modules/.bin/typescript-language-server'));

class Lsp {
  constructor(port, { lang = 'typescript', headers = {}, token = '' } = {}) {
    this.url = `ws://127.0.0.1:${port}/lsp?lang=${lang}` + (token ? '&token=' + encodeURIComponent(token) : ''); this.headers = headers;
    this.id = 0; this.pending = new Map(); this.notes = []; this.closed = null;
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url, { headers: this.headers });
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('close', (code, reason) => { this.closed = { code, reason: String(reason) }; resolve(); });
      this.ws.on('message', d => {
        const m = JSON.parse(d.toString());
        if (m.id !== undefined && !m.method) { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
        else if (m.id !== undefined && m.method) this.ws.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'workspace/configuration' ? (m.params.items || []).map(() => null) : null }));
        else this.notes.push(m);
      });
    });
  }
  req(method, params) {
    const id = ++this.id;
    return new Promise(r => { this.pending.set(id, r); this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })); });
  }
  note(method, params) { this.ws.send(JSON.stringify({ jsonrpc: '2.0', method, params })); }
  close() { this.ws?.close(); }
}

test('typescript: diagnostics, hover, definition with workspace-relative URIs', { skip: !haveTs && 'typescript-language-server not installed' }, async () => {
  const srv = await startServer({ files: {
    'src/util.ts': 'export function add(a: number, b: number) { return a + b; }\n',
    'src/main.ts': "import { add } from './util';\nconst n: string = add(1, 2);\n",
    'tsconfig.json': '{"compilerOptions":{"strict":true}}',
  } });
  const L = new Lsp(srv.port);
  try {
    await L.open();
    assert.equal(L.closed, null, JSON.stringify(L.closed));
    const init = await L.req('initialize', { processId: null, rootUri: null, capabilities: { textDocument: { publishDiagnostics: {}, hover: { contentFormat: ['markdown', 'plaintext'] } } } });
    assert.ok(init.result?.capabilities, JSON.stringify(init));
    L.note('initialized', {});
    const uri = 'codev:///src/main.ts';
    L.note('textDocument/didOpen', { textDocument: { uri, languageId: 'typescript', version: 1, text: fs.readFileSync(path.join(srv.workspace, 'src/main.ts'), 'utf-8') } });
    const diag = await waitFor(() => L.notes.find(n => n.method === 'textDocument/publishDiagnostics' && n.params.uri === uri && n.params.diagnostics.length), { timeout: 30000, message: 'diagnostics ' + JSON.stringify(L.notes).slice(0, 1500) });
    assert.match(diag.params.diagnostics[0].message, /not assignable to type 'string'/);
    const hover = await L.req('textDocument/hover', { textDocument: { uri }, position: { line: 1, character: 19 } });
    assert.match(JSON.stringify(hover.result), /add\(a: number, b: number\): number/);
    const def = await L.req('textDocument/definition', { textDocument: { uri }, position: { line: 1, character: 19 } });
    const loc = [].concat(def.result)[0];
    assert.equal(loc.uri || loc.targetUri, 'codev:///src/util.ts');
    assert.doesNotMatch(JSON.stringify(def), new RegExp(srv.workspace.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));

    // escapes and blocked methods
    const esc = await L.req('textDocument/hover', { textDocument: { uri: 'codev:///../../etc/passwd' }, position: { line: 0, character: 0 } });
    assert.match(esc.error?.message || '', /outside/);
    const raw = await L.req('textDocument/hover', { textDocument: { uri: 'file:///etc/passwd' }, position: { line: 0, character: 0 } });
    assert.match(raw.error?.message || '', /outside/);
    const blocked = await L.req('workspace/applyEdit', {});
    assert.match(blocked.error?.message || '', /not allowed/);
  } finally { L.close(); await srv.stop(); }
});

test('guests are refused unless the host allows it; unknown presets refused', async () => {
  const srv = await startServer();
  try {
    const RH = { 'X-Forwarded-For': '10.1.1.1' };
    // Without an invite token a remote socket is refused at the upgrade.
    await assert.rejects(new Lsp(srv.port, { headers: RH }).open());
    const g = new Lsp(srv.port, { headers: RH, token: await guestInviteToken(srv.port, 'g', RH) });
    await g.open();
    await waitFor(() => g.closed, { message: 'guest closed' });
    assert.equal(g.closed.reason, 'host only');
    const u = new Lsp(srv.port, { lang: 'cobol' });
    await u.open();
    await waitFor(() => u.closed, { message: 'unknown closed' });
    assert.equal(u.closed.reason, 'unknown language');
    const list = await (await fetch(`http://127.0.0.1:${srv.port}/api/lsp`)).json();
    assert.ok(list.servers.find(s => s.name === 'typescript'));
    assert.equal(list.guests, false);
    // collaboration socket still works next to /lsp
    const c = new WebSocket(`ws://127.0.0.1:${srv.port}/`);
    await new Promise((r, j) => { c.on('open', r); c.on('error', j); });
    c.close();
  } finally { await srv.stop(); }
});

test('with lspGuests on, a guest gets a server but no host-only methods', { skip: !haveTs && 'typescript-language-server not installed' }, async () => {
  const srv = await startServer({ files: { 'a.ts': 'export const x = 1;\n' } });
  try {
    const r = await fetch(`http://127.0.0.1:${srv.port}/api/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lspGuests: true }) });
    assert.equal(r.status, 200);
    const RH = { 'X-Forwarded-For': '10.1.1.1' };
    const g = new Lsp(srv.port, { headers: RH, token: await guestInviteToken(srv.port, 'g', RH) });
    await g.open();
    assert.equal(g.closed, null);
    await g.req('initialize', { processId: null, rootUri: null, capabilities: {} });
    const ex = await g.req('workspace/executeCommand', { command: 'x' });
    assert.match(ex.error?.message || '', /not allowed/);
    g.close();
  } finally { await srv.stop(); }
});

const havePyright = (process.env.PATH || '').split(path.delimiter).some(d => fs.existsSync(path.join(d, 'pyright-langserver')));
test('python (pyright): diagnostics through the same bridge', { skip: !havePyright && 'pyright not installed' }, async () => {
  const srv = await startServer({ files: { 'm.py': 'def f(x: int) -> int:\n    return x\n\nf("no")\n' } });
  const L = new Lsp(srv.port, { lang: 'python' });
  try {
    await L.open();
    await L.req('initialize', { processId: null, rootUri: null, capabilities: { textDocument: { publishDiagnostics: {} }, workspace: { configuration: true } } });
    L.note('initialized', {});
    L.note('textDocument/didOpen', { textDocument: { uri: 'codev:///m.py', languageId: 'python', version: 1, text: fs.readFileSync(path.join(srv.workspace, 'm.py'), 'utf-8') } });
    const d = await waitFor(() => L.notes.find(n => n.method === 'textDocument/publishDiagnostics' && n.params.uri === 'codev:///m.py' && n.params.diagnostics.length), { timeout: 30000, message: 'pyright diagnostics' });
    assert.match(d.params.diagnostics[0].message, /"Literal\['no'\]"|str/);
  } finally { L.close(); await srv.stop(); }
});
