// Browser entry of the collaboration bundle: exposes window.CodevYjs for app.js.
// Build: npm run build:collab  ->  client/public/vendor/codev-yjs.js
import { CollabProvider } from './provider.js';
import { MonacoBinding } from './monaco-binding.js';

let provider = null;
const bindings = new Map();   // docId -> MonacoBinding
const flashes = new Map();    // editor -> decoration ids

function bindingOf(model) {
  if (!model) return null;
  for (const b of bindings.values()) if (b.model === model) return b;
  return null;
}

function flash(binding, inserts) {
  binding.editors.forEach((_, ed) => {
    if (ed.getModel() !== binding.model || !inserts.length) return;
    const decos = inserts.slice(0, 50).map(({ index, len }) => {
      const s = binding.model.getPositionAt(index), e = binding.model.getPositionAt(index + len);
      return { range: new monaco.Range(s.lineNumber, s.column, e.lineNumber, e.column), options: { className: 'diff-add-bg' } };
    });
    const ids = ed.deltaDecorations(flashes.get(ed) || [], decos);
    flashes.set(ed, ids);
    setTimeout(() => { try { flashes.set(ed, ed.deltaDecorations(flashes.get(ed) || [], [])); } catch {} }, 1200);
  });
}

const CodevYjs = {
  /** @param {{ send: (u8: Uint8Array) => void, user?: {id?:string,name:string,color:string} }} opts */
  init(opts) { provider = new CollabProvider(opts); },
  setConnected(open) { provider.setConnected(open); },
  handleBinary(data) { provider.handleFrame(data); },
  setUser(user) { provider.setUser(user); },
  // View-only session: every bound editor becomes read-only (and back).
  setViewOnly(v) { MonacoBinding.viewOnly = !!v; bindings.forEach(b => b.applyReadOnly()); },
  isViewOnly() { return MonacoBinding.viewOnly; },

  // Server confirmed open_file. Creates (or resyncs) the shared doc and binds the model.
  docOpened({ docId, epoch, model, onLocalChange, onSynced, onRebased }) {
    const handle = provider.openDoc(docId, epoch);
    let b = bindings.get(docId);
    if (b && (b.model !== model || b._destroyed)) { b.destroy(); b = null; }
    if (!b) {
      b = new MonacoBinding(handle, model, {
        onLocalChange: () => onLocalChange && onLocalChange(docId),
        onRemoteChange: inserts => flash(b, inserts),
      });
      bindings.set(docId, b);
      if (onSynced) handle.on('synced', () => onSynced(docId));
      if (onRebased) handle.on('rebased', () => onRebased(docId));
    }
    return docId;
  },

  attachEditor(docId, editor) { bindings.get(docId)?.attachEditor(editor); },
  detachEditor(docId, editor) { bindings.get(docId)?.detachEditor(editor); },
  // After an editor switched models: attach it to the model's binding and set read-only state.
  refreshEditor(editor) {
    const b = bindingOf(editor.getModel());
    bindings.forEach(other => { if (other !== b && other.editors.has(editor)) other._render(); });
    if (b) b.attachEditor(editor); else editor.updateOptions({ readOnly: false });
  },
  docIdForModel(model) { const b = bindingOf(model); return b ? b.handle.docId : null; },
  isOpen(docId) { return bindings.has(docId); },
  isSynced(docId) { return !!provider.docs.get(docId)?.synced; },
  openDocIds() { return [...bindings.keys()]; },

  // Server: "your edits were refused" (view-only). Take the server's text again.
  resetDoc(docId) { return provider.resetDoc(docId); },

  closeDoc(docId) {
    const b = bindings.get(docId);
    if (b) { b.destroy(); bindings.delete(docId); }
    provider.closeDoc(docId);
  },

  undo(editor) { const b = bindingOf(editor.getModel()); if (!b) return false; b.undo.undo(); return true; },
  redo(editor) { const b = bindingOf(editor.getModel()); if (!b) return false; b.undo.redo(); return true; },
  // Ctrl/Cmd+Z, Ctrl+Y, Ctrl/Cmd+Shift+Z go to the shared undo stack (own edits only).
  installKeys(editor) {
    const K = monaco.KeyMod, C = monaco.KeyCode;
    editor.addCommand(K.CtrlCmd | C.KeyZ, () => { if (!CodevYjs.undo(editor)) editor.trigger('keyboard', 'undo', null); });
    editor.addCommand(K.CtrlCmd | C.KeyY, () => { if (!CodevYjs.redo(editor)) editor.trigger('keyboard', 'redo', null); });
    editor.addCommand(K.CtrlCmd | K.Shift | C.KeyZ, () => { if (!CodevYjs.redo(editor)) editor.trigger('keyboard', 'redo', null); });
  },

  // Position of a remote user's cursor in a doc (follow mode).
  cursorOf(docId, userId) {
    return bindings.get(docId)?.remoteCursor(st => st.user && st.user.id === userId) || null;
  },
  onAwareness(docId, fn) {
    const h = provider.docs.get(docId); if (!h) return () => {};
    const cb = () => fn();
    h.awareness.on('change', cb);
    return () => h.awareness.off('change', cb);
  },
};

globalThis.CodevYjs = CodevYjs;
