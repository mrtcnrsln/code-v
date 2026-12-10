// Headless CodeV client: real WebSocket, real Yjs provider, no browser.
import WebSocket from 'ws';
import { CollabProvider } from '../../client/src/collab/provider.js';
import { sleep, waitFor } from './server.mjs';

export class VirtualClient {
  // `port` may also be a full base URL (wss://host:port) for tests through a proxy.
  constructor(port, { name = 'bot', token = '', maxDelayMs = 0, rng = Math.random, headers = {}, wsOptions = {} } = {}) {
    this.port = port; this.name = name; this.token = token; this.headers = headers; this.wsOptions = wsOptions;
    this.maxDelayMs = maxDelayMs; this.rng = rng;
    this.messages = [];
    this.paths = new Map();   // path -> docId
    this.handles = new Map(); // docId -> DocHandle
    this.provider = new CollabProvider({ send: u8 => this._queue(u8), user: { name } });
    this._out = []; this._flushTimer = null;
  }

  // Outgoing frames are delayed by a random amount, order preserved (like a slow network).
  _queue(u8) {
    if (!this.maxDelayMs) { this._raw(u8); return; }
    this._out.push(u8);
    if (!this._flushTimer) {
      this._flushTimer = setTimeout(() => {
        this._flushTimer = null;
        const batch = this._out; this._out = [];
        batch.forEach(f => this._raw(f));
      }, Math.floor(this.rng() * this.maxDelayMs));
    }
  }
  _raw(data) { if (this.ws && this.ws.readyState === 1) this.ws.send(data, { binary: typeof data !== 'string' }); }
  json(msg) { this._raw(JSON.stringify(msg)); }

  connect() {
    return new Promise((resolve, reject) => {
      const q = this.token ? `?token=${encodeURIComponent(this.token)}` : '';
      const base = typeof this.port === 'string' && this.port.includes('://') ? this.port : `ws://127.0.0.1:${this.port}`;
      const ws = new WebSocket(`${base}/${q}`, { headers: this.headers, ...this.wsOptions });
      this.ws = ws;
      ws.on('open', () => {
        this.provider.setConnected(true);
        this.json({ type: 'join', name: this.name });
        resolve(this);
      });
      ws.on('unexpected-response', (_req, res) => reject(Object.assign(new Error('HTTP ' + res.statusCode), { status: res.statusCode })));
      ws.on('error', reject);
      ws.on('close', () => { if (this.ws === ws) this.provider.setConnected(false); });
      ws.on('message', (data, isBinary) => {
        if (isBinary) { this.provider.handleFrame(new Uint8Array(data)); return; }
        const msg = JSON.parse(data.toString());
        this.messages.push(msg);
        if (msg.type === 'doc_reset') this.provider.resetDoc(msg.docId);
        if (msg.type === 'doc_open') {
          this.paths.set(msg.path, msg.docId);
          this.handles.set(msg.docId, this.provider.openDoc(msg.docId, msg.epoch));
        }
      });
    });
  }

  async open(path) {
    this.json({ type: 'open_file', path });
    const id = await waitFor(() => this.paths.get(path) || this.messages.find(m => m.type === 'open_error' && m.path === path), { message: 'doc_open ' + path });
    if (typeof id !== 'string') throw new Error(id.error);
    const h = this.handles.get(id);
    await waitFor(() => h.synced, { message: 'sync ' + path });
    return h;
  }

  doc(path) { return this.handles.get(this.paths.get(path)); }
  text(path) { return this.doc(path).text(); }

  // Drop the connection without a clean close (like a network cut).
  drop() { const ws = this.ws; this.ws = null; this.provider.setConnected(false); ws.terminate(); }

  async reconnect() {
    await this.connect();
    for (const p of this.paths.keys()) {
      const h = this.doc(p);
      h.synced = false;
      this.json({ type: 'open_file', path: p });
      await waitFor(() => this.doc(p).synced, { message: 'resync ' + p });
    }
  }

  async close() {
    await sleep(this.maxDelayMs + 20);
    if (this.ws) this.ws.close();
    [...this.provider.docs.keys()].forEach(id => this.provider.closeDoc(id)); // stops awareness timers
  }
  waitMsg(pred, message) { return waitFor(() => this.messages.find(pred), { message }); }
}
