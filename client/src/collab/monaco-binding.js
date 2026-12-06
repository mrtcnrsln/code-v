// Binds a Y.Text to a Monaco model. Based on y-monaco (MIT, Kevin Jahns,
// https://github.com/yjs/y-monaco) with changes for CodeV:
//  - Monaco comes from the global `monaco` (CDN AMD loader), not an import
//  - editors (split panes) can be attached and detached at any time
//  - per-document Y.UndoManager: Ctrl+Z only undoes your own edits
//  - remote cursors carry a name label in the user's colour
//  - the editor stays read-only until the first sync with the server
//  - the binding survives a document reset after a server restart
import { Y } from './provider.js';
import { createMutex } from 'lib0/mutex';

const m = () => globalThis.monaco;

// ── Remote cursor styles (one rule set per Yjs client) ─────────────
const cursorStyles = new Map();
let styleEl = null;
function ensureCursorStyle(clientID, user) {
  if (!user || typeof document === 'undefined') return;
  const color = /^#[0-9a-fA-F]{3,8}$/.test(user.color || '') ? user.color : '#60a5fa';
  const name = String(user.name || '?').replace(/["\\\n\r]/g, '').slice(0, 32);
  const key = color + '|' + name;
  if (cursorStyles.get(clientID) === key) return;
  cursorStyles.set(clientID, key);
  if (!styleEl) { styleEl = document.createElement('style'); styleEl.id = 'codev-yjs-cursors'; document.head.appendChild(styleEl); }
  let css = '';
  cursorStyles.forEach((k, id) => {
    const [c, n] = k.split('|');
    css += `.yRemoteSelection-${id}{background-color:${c}33}` +
      `.yRemoteSelectionHead-${id}{border-left:2px solid ${c}}` +
      `.yRemoteSelectionHead-${id}::after{content:"${n}";background:${c}}`;
  });
  styleEl.textContent = css;
}

function relSelection(editor, model, ytext) {
  const sel = editor.getSelection();
  if (!sel) return null;
  const start = model.getOffsetAt(sel.getStartPosition());
  const end = model.getOffsetAt(sel.getEndPosition());
  return {
    start: Y.createRelativePositionFromTypeIndex(ytext, start),
    end: Y.createRelativePositionFromTypeIndex(ytext, end),
    dir: sel.getDirection(),
  };
}
function absSelection(model, ytext, rsel, doc) {
  const s = Y.createAbsolutePositionFromRelativePosition(rsel.start, doc);
  const e = Y.createAbsolutePositionFromRelativePosition(rsel.end, doc);
  if (!s || !e || s.type !== ytext || e.type !== ytext) return null;
  const sp = model.getPositionAt(s.index), ep = model.getPositionAt(e.index);
  return m().Selection.createWithDirection(sp.lineNumber, sp.column, ep.lineNumber, ep.column, rsel.dir);
}

export class MonacoBinding {
  // Set while the host has made this person view-only (the server drops their edits anyway).
  static viewOnly = false;
  /**
   * @param {import('./provider.js').DocHandle} handle
   * @param {any} model Monaco ITextModel
   * @param {{ onLocalChange?: () => void, onRemoteChange?: () => void, onResync?: () => void }} [cb]
   */
  constructor(handle, model, cb = {}) {
    this.handle = handle;
    this.model = model;
    this.cb = cb;
    this.mux = createMutex();
    this.editors = new Map(); // editor -> [disposables]
    this.decorations = new Map();
    this._offs = [];
    this._bindDoc();
    this._offs.push(handle.on('replaced', () => { this._unbindDoc(); this._bindDoc(); }));
    this._offs.push(handle.on('synced', () => { this._checkModel(); this.editors.forEach((_, ed) => this._applyReadOnly(ed)); }));
    this._modelChange = model.onDidChangeContent(event => {
      this.mux(() => {
        this.doc.transact(() => {
          event.changes.slice().sort((a, b) => b.rangeOffset - a.rangeOffset).forEach(ch => {
            if (ch.rangeLength) this.ytext.delete(ch.rangeOffset, ch.rangeLength);
            if (ch.text) this.ytext.insert(ch.rangeOffset, ch.text);
          });
        }, this);
      });
    });
    this._modelDispose = model.onWillDispose(() => this.destroy());
  }

  _bindDoc() {
    this.doc = this.handle.ydoc;
    this.ytext = this.handle.ytext;
    this.awareness = this.handle.awareness;
    this.undo = new Y.UndoManager(this.ytext, { trackedOrigins: new Set([this]), captureTimeout: 400 });
    this._saved = new Map();
    this._beforeTx = () => {
      this.mux(() => {
        this._saved = new Map();
        this.editors.forEach((_, ed) => {
          if (ed.getModel() === this.model) { const r = relSelection(ed, this.model, this.ytext); if (r) this._saved.set(ed, r); }
        });
      });
    };
    this._observer = event => {
      this.mux(() => {
        let index = 0;
        const edits = [];
        event.delta.forEach(op => {
          if (op.retain !== undefined) index += op.retain;
          else if (op.insert !== undefined) {
            const pos = this.model.getPositionAt(index);
            this.model.applyEdits([{ range: new (m().Range)(pos.lineNumber, pos.column, pos.lineNumber, pos.column), text: op.insert }]);
            edits.push({ index, len: op.insert.length });
            index += op.insert.length;
          } else if (op.delete !== undefined) {
            const s = this.model.getPositionAt(index), e = this.model.getPositionAt(index + op.delete);
            this.model.applyEdits([{ range: new (m().Range)(s.lineNumber, s.column, e.lineNumber, e.column), text: '' }]);
          }
        });
        this._saved.forEach((r, ed) => { const sel = absSelection(this.model, this.ytext, r, this.doc); if (sel) ed.setSelection(sel); });
        this._checkModel();
        this._lastInserts = edits;
      });
      const origin = event.transaction.origin;
      if (origin !== this && origin !== this.undo) this.cb.onRemoteChange?.(this._lastInserts || []);
      this._render();
    };
    this._onUpdate = (_u, origin) => {
      if (origin === this || origin === this.undo || origin === 'codev:rebase') this.cb.onLocalChange?.();
    };
    this.doc.on('beforeAllTransactions', this._beforeTx);
    this.doc.on('update', this._onUpdate);
    this.ytext.observe(this._observer);
    this._awarenessChange = () => {
      this.awareness.getStates().forEach((st, id) => { if (id !== this.doc.clientID) ensureCursorStyle(id, st.user); });
      this._render();
    };
    this.awareness.on('change', this._awarenessChange);
    this.mux(() => { if (this.model.getValue() !== this.ytext.toString()) this.model.setValue(this.ytext.toString()); });
    this.editors.forEach((_, ed) => this._applyReadOnly(ed));
  }

  _unbindDoc() {
    this.doc.off('beforeAllTransactions', this._beforeTx);
    this.doc.off('update', this._onUpdate);
    this.ytext.unobserve(this._observer);
    this.awareness.off('change', this._awarenessChange);
    this.undo.destroy();
  }

  // Monaco can normalise line endings (mixed CRLF/LF files). If the model and
  // the shared text ever differ, the model is reset from the shared text so
  // offsets cannot drift.
  _checkModel() {
    const yv = this.ytext.toString();
    if (this.model.getValue() === yv) return;
    // Guard: if adopting the editor's text does not make them equal (an editor
    // that keeps rewriting the text), stop instead of looping and growing the doc.
    const now = Date.now();
    if (now - (this._resyncAt || 0) > 2000) this._resyncCount = 0;
    this._resyncAt = now;
    if (++this._resyncCount > 3) {
      if (!this._resyncGaveUp) console.error('[codev] editor and shared document keep differing; resync stopped');
      this._resyncGaveUp = true;
      return;
    }
    this._resyncGaveUp = false;
    console.warn('[codev] editor model differed from the shared document; resyncing');
    this.mux(() => this.model.setValue(yv));
    if (this.model.getValue() !== yv) {
      // Monaco normalised line endings: adopt its text as a local edit.
      const mv = this.model.getValue();
      this.doc.transact(() => { this.ytext.delete(0, this.ytext.length); this.ytext.insert(0, mv); }, this);
    }
    this.cb.onResync?.();
  }

  _applyReadOnly(ed) {
    if (ed.getModel() === this.model) ed.updateOptions({ readOnly: !this.handle.synced || MonacoBinding.viewOnly });
  }
  applyReadOnly() { this.editors.forEach((_, ed) => this._applyReadOnly(ed)); }

  attachEditor(ed) {
    if (this.editors.has(ed)) { this._applyReadOnly(ed); return; }
    const d = ed.onDidChangeCursorSelection(() => {
      if (ed.getModel() !== this.model) return;
      const sel = ed.getSelection(); if (!sel) return;
      let anchor = this.model.getOffsetAt(sel.getStartPosition());
      let head = this.model.getOffsetAt(sel.getEndPosition());
      if (sel.getDirection() === m().SelectionDirection.RTL) { const t = anchor; anchor = head; head = t; }
      this.awareness.setLocalStateField('selection', {
        anchor: Y.createRelativePositionFromTypeIndex(this.ytext, anchor),
        head: Y.createRelativePositionFromTypeIndex(this.ytext, head),
      });
    });
    this.editors.set(ed, [d]);
    this._applyReadOnly(ed);
    this._render();
  }

  detachEditor(ed) {
    const ds = this.editors.get(ed); if (!ds) return;
    ds.forEach(d => d.dispose());
    this.editors.delete(ed);
    const old = this.decorations.get(ed);
    if (old) { try { ed.deltaDecorations(old, []); } catch {} this.decorations.delete(ed); }
  }

  _render() {
    this.editors.forEach((_, ed) => {
      const old = this.decorations.get(ed) || [];
      if (ed.getModel() !== this.model) { this.decorations.set(ed, ed.deltaDecorations(old, [])); return; }
      const decos = [];
      this.awareness.getStates().forEach((st, id) => {
        if (id === this.doc.clientID || !st.selection || !st.selection.anchor || !st.selection.head) return;
        const a = Y.createAbsolutePositionFromRelativePosition(st.selection.anchor, this.doc);
        const h = Y.createAbsolutePositionFromRelativePosition(st.selection.head, this.doc);
        if (!a || !h || a.type !== this.ytext || h.type !== this.ytext) return;
        const [s, e] = a.index < h.index ? [a.index, h.index] : [h.index, a.index];
        const sp = this.model.getPositionAt(s), ep = this.model.getPositionAt(e);
        const headCls = 'yRemoteSelectionHead yRemoteSelectionHead-' + id;
        decos.push({
          range: new (m().Range)(sp.lineNumber, sp.column, ep.lineNumber, ep.column),
          options: {
            className: s === e ? undefined : 'yRemoteSelection yRemoteSelection-' + id,
            afterContentClassName: a.index < h.index || s === e ? headCls : null,
            beforeContentClassName: a.index < h.index || s === e ? null : headCls,
            stickiness: 1,
          },
        });
      });
      this.decorations.set(ed, ed.deltaDecorations(old, decos));
    });
  }

  // Line/column of a remote user's cursor (follow mode); `match(state)` picks the user.
  remoteCursor(match) {
    for (const [id, st] of this.awareness.getStates()) {
      if (id === this.doc.clientID || !match(st) || !st.selection?.head) continue;
      const h = Y.createAbsolutePositionFromRelativePosition(st.selection.head, this.doc);
      if (h && h.type === this.ytext) return this.model.getPositionAt(h.index);
    }
    return null;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._offs.forEach(off => off());
    [...this.editors.keys()].forEach(ed => this.detachEditor(ed));
    this._modelChange.dispose();
    this._modelDispose.dispose();
    this._unbindDoc();
  }
}
