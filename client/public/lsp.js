// Minimal LSP client for Monaco, talking to the server's /lsp bridge.
// Features: completion, hover, signature help, go to definition (also across
// files), diagnostics. Documents are synced with full-text didChange.
// One connection per language-server preset, opened when the first model of a
// matching language appears; everything is reset when the workspace changes.
// The bridge maps codev:///<workspace-relative path> URIs to real files.
(function () {
  'use strict';
  const SEV = { 1: 8, 2: 4, 3: 2, 4: 1 };            // LSP DiagnosticSeverity -> monaco.MarkerSeverity
  const conns = new Map();                           // preset name -> Conn
  let presets = null;                                // usable: [{ name, languages, available, allowed }]
  let allPresets = [];
  let langToPreset = new Map();
  let registered = new Set();                        // monaco languages that have providers
  let enabled = true;

  const curWs = () => (typeof myWorkspace !== 'undefined' && myWorkspace) || '';
  const relOf = model => model.uri.scheme === 'file' ? decodeURIComponent(model.uri.path.replace(/^\//, '')) : null;
  const lspUri = rel => 'codev:///' + rel.split('/').map(encodeURIComponent).join('/');
  const relFromLsp = uri => uri.startsWith('codev:///') ? uri.slice(9).split('/').map(decodeURIComponent).join('/') : null;
  const monacoUri = rel => monaco.Uri.parse('file:///' + rel);

  class Conn {
    constructor(preset) {
      this.preset = preset; this.id = 0; this.pending = new Map(); this.docs = new Map(); // rel -> { version, model, sub }
      this.ready = null; this.caps = {}; this.dead = false; this.timers = new Map();
    }
    start() {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      this.ws = curWs();
      const q = new URLSearchParams({ lang: this.preset.name, ws: this.ws, token: (typeof authToken !== 'undefined' && authToken) || '' });
      this.sock = new WebSocket(`${proto}://${location.host}/lsp?${q}`);
      this.ready = new Promise((resolve, reject) => {
        this.sock.onopen = async () => {
          try {
            const r = await this.request('initialize', {
              processId: null, rootUri: null, clientInfo: { name: 'CodeV' },
              capabilities: { textDocument: {
                synchronization: { didSave: true },
                publishDiagnostics: { relatedInformation: false },
                completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'] } },
                hover: { contentFormat: ['markdown', 'plaintext'] },
                signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'] } },
                definition: { linkSupport: true },
              }, workspace: { configuration: true, workspaceFolders: true } },
            });
            this.caps = r?.capabilities || {};
            this.notify('initialized', {});
            resolve(this);
          } catch (e) { reject(e); }
        };
        this.sock.onerror = () => reject(new Error('connection failed'));
      });
      this.ready.catch(() => {});
      this.sock.onmessage = e => this.onMessage(e.data);
      this.sock.onclose = ev => {
        this.dead = true;
        this.pending.forEach(p => p.reject(new Error('closed'))); this.pending.clear();
        this.docs.forEach((d) => { d.sub?.dispose(); try { monaco.editor.setModelMarkers(d.model, 'lsp', []); } catch {} });
        if (conns.get(this.preset.name) === this) conns.delete(this.preset.name);
        if (ev.reason && ev.reason !== 'idle' && ev.code !== 1000 && typeof notify === 'function') notify(`${this.preset.label}: ${ev.reason}`, 'info');
      };
      return this;
    }
    send(m) { if (this.sock.readyState === 1) this.sock.send(JSON.stringify(m)); }
    notify(method, params) { this.send({ jsonrpc: '2.0', method, params }); }
    request(method, params, token) {
      const id = ++this.id;
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.send({ jsonrpc: '2.0', id, method, params });
        token?.onCancellationRequested?.(() => { if (this.pending.has(id)) { this.notify('$/cancelRequest', { id }); this.pending.delete(id); resolve(null); } });
      });
    }
    onMessage(data) {
      let m; try { m = JSON.parse(data); } catch { return; }
      if (m.id !== undefined && !m.method) {
        const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
        return;
      }
      if (m.method === 'textDocument/publishDiagnostics') return this.diagnostics(m.params);
      if (m.id !== undefined) {   // server -> client request: answer politely
        let result = null;
        if (m.method === 'workspace/configuration') result = (m.params?.items || []).map(() => null);
        if (m.method === 'workspace/workspaceFolders') result = null;
        this.send({ jsonrpc: '2.0', id: m.id, result });
      }
    }
    diagnostics({ uri, diagnostics }) {
      const rel = relFromLsp(uri); if (rel === null) return;
      const model = monaco.editor.getModel(monacoUri(rel)); if (!model) return;
      monaco.editor.setModelMarkers(model, 'lsp', (diagnostics || []).map(d => ({
        severity: SEV[d.severity] || 8, message: d.message, source: d.source, code: d.code !== undefined ? String(d.code) : undefined,
        startLineNumber: d.range.start.line + 1, startColumn: d.range.start.character + 1,
        endLineNumber: d.range.end.line + 1, endColumn: d.range.end.character + 1,
      })));
    }
    open(model) {
      const rel = relOf(model); if (rel === null || this.docs.has(rel)) return;
      const doc = { version: 1, model };
      this.docs.set(rel, doc);
      this.notify('textDocument/didOpen', { textDocument: { uri: lspUri(rel), languageId: model.getLanguageId(), version: 1, text: model.getValue() } });
      doc.sub = model.onDidChangeContent(() => {
        // Debounced full sync: cheap enough for source files, and immune to
        // offset mistakes with remote (Yjs) edits.
        clearTimeout(this.timers.get(rel));
        this.timers.set(rel, setTimeout(() => this.flush(rel), 150));
      });
    }
    flush(rel) {
      const doc = this.docs.get(rel); if (!doc || doc.model.isDisposed()) return;
      clearTimeout(this.timers.get(rel)); this.timers.delete(rel);
      this.notify('textDocument/didChange', { textDocument: { uri: lspUri(rel), version: ++doc.version }, contentChanges: [{ text: doc.model.getValue() }] });
    }
    flushAll() { [...this.timers.keys()].forEach(rel => this.flush(rel)); }
    close(model) {
      const rel = relOf(model); const doc = rel !== null && this.docs.get(rel); if (!doc) return;
      doc.sub?.dispose(); clearTimeout(this.timers.get(rel)); this.docs.delete(rel);
      this.notify('textDocument/didClose', { textDocument: { uri: lspUri(rel) } });
    }
    stop() { try { this.sock.close(1000); } catch {} }
  }

  // ── Conversions ─────────────────────────────────
  const pos = p => ({ line: p.lineNumber - 1, character: p.column - 1 });
  const range = r => r && new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
  const md = c => {
    if (!c) return [];
    if (Array.isArray(c)) return c.flatMap(md);
    if (typeof c === 'string') return [{ value: c }];
    if (c.kind) return [{ value: c.kind === 'markdown' ? c.value : '```\n' + c.value + '\n```' }];
    if (c.language) return [{ value: '```' + c.language + '\n' + c.value + '\n```' }];
    return [];
  };
  const doc = d => d && (typeof d === 'string' ? d : { value: d.value || '' });
  const KIND = () => {
    const K = monaco.languages.CompletionItemKind;
    return [null, K.Text, K.Method, K.Function, K.Constructor, K.Field, K.Variable, K.Class, K.Interface, K.Module, K.Property, K.Unit, K.Value, K.Enum,
      K.Keyword, K.Snippet, K.Color, K.File, K.Reference, K.Folder, K.EnumMember, K.Constant, K.Struct, K.Event, K.Operator, K.TypeParameter];
  };

  async function connFor(model) {
    const name = langToPreset.get(model.getLanguageId());
    const c = name && conns.get(name);
    if (!c || c.dead) return null;
    try { await c.ready; } catch { return null; }
    c.flush(relOf(model));
    return c.docs.has(relOf(model)) ? c : null;
  }

  function registerProviders(lang) {
    if (registered.has(lang)) return; registered.add(lang);
    monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters: ['.', ':', '<', '"', "'", '/', '@', '#', '>'],
      async provideCompletionItems(model, position, ctx, token) {
        const c = await connFor(model); if (!c || !c.caps.completionProvider) return null;
        const r = await c.request('textDocument/completion', { textDocument: { uri: lspUri(relOf(model)) }, position: pos(position),
          context: ctx.triggerCharacter ? { triggerKind: 2, triggerCharacter: ctx.triggerCharacter } : { triggerKind: 1 } }, token).catch(() => null);
        if (!r) return null;
        const items = Array.isArray(r) ? r : r.items || [];
        const word = model.getWordUntilPosition(position);
        const def = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column);
        const kinds = KIND();
        return {
          incomplete: !!r.isIncomplete,
          suggestions: items.slice(0, 500).map(it => {
            const edit = it.textEdit;
            const rng = edit ? range(edit.range || edit.replace) : def;
            return {
              label: it.label, kind: kinds[it.kind] ?? monaco.languages.CompletionItemKind.Text,
              detail: it.detail, documentation: doc(it.documentation), sortText: it.sortText, filterText: it.filterText,
              insertText: edit ? edit.newText : (it.insertText || it.label), range: rng,
              insertTextRules: it.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
              additionalTextEdits: (it.additionalTextEdits || []).map(e => ({ range: range(e.range), text: e.newText })),
              _lsp: it, _conn: c,
            };
          }),
        };
      },
      async resolveCompletionItem(item, token) {
        const c = item._conn; if (!c || !c.caps.completionProvider?.resolveProvider) return item;
        const r = await c.request('completionItem/resolve', item._lsp, token).catch(() => null);
        if (r) {
          item.detail = r.detail || item.detail; item.documentation = doc(r.documentation) || item.documentation;
          if (r.additionalTextEdits) item.additionalTextEdits = r.additionalTextEdits.map(e => ({ range: range(e.range), text: e.newText }));
        }
        return item;
      },
    });
    monaco.languages.registerHoverProvider(lang, {
      async provideHover(model, position, token) {
        const c = await connFor(model); if (!c || !c.caps.hoverProvider) return null;
        const r = await c.request('textDocument/hover', { textDocument: { uri: lspUri(relOf(model)) }, position: pos(position) }, token).catch(() => null);
        if (!r) return null;
        const contents = md(r.contents); if (!contents.length) return null;
        return { contents, range: range(r.range) };
      },
    });
    monaco.languages.registerSignatureHelpProvider(lang, {
      signatureHelpTriggerCharacters: ['(', ','],
      async provideSignatureHelp(model, position, token) {
        const c = await connFor(model); if (!c || !c.caps.signatureHelpProvider) return null;
        const r = await c.request('textDocument/signatureHelp', { textDocument: { uri: lspUri(relOf(model)) }, position: pos(position) }, token).catch(() => null);
        if (!r?.signatures?.length) return null;
        return { value: {
          activeSignature: r.activeSignature || 0, activeParameter: r.activeParameter || 0,
          signatures: r.signatures.map(s => ({ label: s.label, documentation: doc(s.documentation),
            parameters: (s.parameters || []).map(p => ({ label: p.label, documentation: doc(p.documentation) })) })),
        }, dispose() {} };
      },
    });
    monaco.languages.registerDefinitionProvider(lang, {
      async provideDefinition(model, position, token) {
        const c = await connFor(model); if (!c || !c.caps.definitionProvider) return null;
        const r = await c.request('textDocument/definition', { textDocument: { uri: lspUri(relOf(model)) }, position: pos(position) }, token).catch(() => null);
        return [].concat(r || []).map(l => {
          const rel = relFromLsp(l.targetUri || l.uri); if (rel === null) return null;   // outside the workspace
          return { uri: monacoUri(rel), range: range(l.targetSelectionRange || l.range) };
        }).filter(Boolean);
      },
    });
  }

  // Definition in another file: open it through CodeV (shared doc) and reveal.
  function revealWhenOpen(rel, sel) {
    const t0 = Date.now();
    const tick = () => {
      const m = editor?.getModel();
      if (m && relOf(m) === rel && m.getValueLength() > 0) {
        const r = sel && (sel.startLineNumber ? sel : new monaco.Range(sel.lineNumber, sel.column, sel.lineNumber, sel.column));
        if (r) { editor.setSelection(r); editor.revealRangeInCenter(r); }
        editor.focus(); return;
      }
      if (Date.now() - t0 < 5000) setTimeout(tick, 50);
    };
    tick();
  }

  // With a real TypeScript server, Monaco's own (single-file) TS service would
  // duplicate completions/hovers and report false "cannot find module" errors.
  // Its providers are registered once, when the TS mode first loads, so they are
  // switched off up front whenever a TypeScript server is available; its
  // diagnostics are switched off only while the server is connected.
  function tsProviders(off) {
    const t = monaco.languages.typescript; if (!t || !off) return;
    for (const d of [t.typescriptDefaults, t.javascriptDefaults]) {
      try { d.setModeConfiguration({ ...d.modeConfiguration, completionItems: false, hovers: false, definitions: false, signatureHelp: false, references: false }); } catch {}
    }
  }
  function tsBuiltins(off) {
    const t = monaco.languages.typescript; if (!t) return;
    for (const d of [t.typescriptDefaults, t.javascriptDefaults]) {
      try { d.setDiagnosticsOptions({ ...d.getDiagnosticsOptions(), noSemanticValidation: off, noSyntaxValidation: off }); } catch {}
    }
  }

  const hinted = new Set();
  function track(model) {
    if (presets === null) { init(); return; }   // not signed in yet when the editor loaded
    if (!enabled || relOf(model) === null) return;
    const name = langToPreset.get(model.getLanguageId());
    if (!name) {
      // Host only (install is sent to the host): say once how to get a language server.
      const miss = allPresets.find(p => p.install && !p.available && p.languages.includes(model.getLanguageId()));
      if (miss && !hinted.has(miss.name) && typeof notify === 'function') { hinted.add(miss.name); notify(`${miss.label}: language server not installed — ${miss.install}`, 'info'); }
      return;
    }
    let c = conns.get(name);
    if (c && (c.dead || c.ws !== curWs())) { c.stop(); conns.delete(name); c = null; }   // workspace switched
    if (!c) {
      const preset = presets.find(p => p.name === name);
      c = new Conn(preset).start(); conns.set(name, c);
      c.ready.then(() => { if (name === 'typescript') tsBuiltins(true); }, () => {});
      c.sock.addEventListener('close', () => { if (name === 'typescript') tsBuiltins(false); });
    }
    c.ready.then(() => { if (!model.isDisposed()) c.open(model); }, () => {});
  }

  function hook() {
    if (hook.done) return; hook.done = true;
    monaco.editor.onDidCreateModel(m => setTimeout(() => track(m), 0));
    monaco.editor.onWillDisposeModel(m => conns.forEach(c => c.close(m)));
    monaco.editor.registerEditorOpener?.({
      openCodeEditor(source, resource, sel) {
        if (resource.scheme !== 'file' || typeof openFile !== 'function') return false;
        const rel = decodeURIComponent(resource.path.replace(/^\//, ''));
        openFile(rel); revealWhenOpen(rel, sel);
        return true;
      },
    });
  }

  async function init() {
    if (typeof monaco === 'undefined') return;
    hook();
    if (init.busy) return; init.busy = true;
    let info;
    try { const r = await apiFetch('/api/lsp'); if (!r.ok) return; info = await r.json(); } catch { return; } finally { init.busy = false; }
    enabled = !!info.enabled;
    allPresets = enabled ? (info.servers || []).filter(p => p.allowed) : [];
    presets = allPresets.filter(p => p.available);
    langToPreset = new Map(presets.flatMap(p => p.languages.map(l => [l, p.name])));
    langToPreset.forEach((_, lang) => registerProviders(lang));
    tsProviders(langToPreset.has('typescript'));
    monaco.editor.getModels().forEach(track);
  }

  window.codevLsp = {
    init,
    // Workspace changed (or settings): drop every server, start again lazily.
    async reset() { conns.forEach(c => c.stop()); conns.clear(); await init(); },
    status: () => [...conns.values()].map(c => ({ name: c.preset.name, ready: !c.dead, docs: c.docs.size })),
  };
})();
