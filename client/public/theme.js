// CodeV themes: one definition drives both the UI (CSS variables) and the
// editor (Monaco theme). Built-in themes plus personal themes made in the theme
// editor (saved in this browser, exportable as JSON). Personal: never sent to
// other people.
(function () {
  'use strict';

  const UI_KEYS = ['bg0', 'bg1', 'bg2', 'bg3', 'bg4', 'border', 'border2', 'text0', 'text1', 'text2', 'accent', 'accent2', 'green', 'red', 'yellow', 'purple'];
  const SYN_KEYS = ['keyword', 'string', 'number', 'comment', 'type', 'function', 'variable', 'constant', 'operator', 'tag', 'attribute', 'regexp'];
  const LABELS = {
    bg0: 'Editör arka planı', bg1: 'Panel arka planı', bg2: 'Yükseltilmiş yüzey', bg3: 'Giriş / kart', bg4: 'Vurgulu yüzey',
    border: 'Kenarlık', border2: 'Güçlü kenarlık', text0: 'Ana metin', text1: 'İkincil metin', text2: 'Soluk metin',
    accent: 'Vurgu rengi', accent2: 'Vurgu (açık)', green: 'Yeşil / başarı', red: 'Kırmızı / hata', yellow: 'Sarı / uyarı', purple: 'Mor',
    keyword: 'Anahtar sözcük', string: 'Metin (string)', number: 'Sayı', comment: 'Yorum', type: 'Tip / sınıf', function: 'Fonksiyon',
    variable: 'Değişken', constant: 'Sabit', operator: 'Operatör', tag: 'HTML etiketi', attribute: 'Öznitelik', regexp: 'RegExp',
  };

  const T = (id, name, type, ui, syntax) => ({ id, name, type, ui, syntax, builtin: true });
  const BUILTIN = [
    T('dark', 'CodeV Koyu', 'dark',
      { bg0: '#0d0f14', bg1: '#12151c', bg2: '#181b24', bg3: '#1e222e', bg4: '#252a38', border: '#252d3d', border2: '#323d55', text0: '#e8eaf0', text1: '#b0b8ce', text2: '#7480a0', accent: '#5b8af5', accent2: '#7ca5ff', green: '#4ade80', red: '#f87171', yellow: '#fbbf24', purple: '#a78bfa' },
      { keyword: '#c792ea', string: '#a5d6a7', number: '#f5a55a', comment: '#62708f', type: '#7ec8ff', function: '#82aaff', variable: '#e8eaf0', constant: '#ff9e80', operator: '#89ddff', tag: '#ff7a90', attribute: '#ffcb6b', regexp: '#f78c6c' }),
    T('light', 'CodeV Açık', 'light',
      { bg0: '#ffffff', bg1: '#f6f7f9', bg2: '#eef0f3', bg3: '#e6e9ee', bg4: '#d9dde4', border: '#d6dae1', border2: '#b9c0cc', text0: '#1b1f27', text1: '#47505f', text2: '#6b7383', accent: '#2563eb', accent2: '#3b82f6', green: '#15803d', red: '#dc2626', yellow: '#b45309', purple: '#7c3aed' },
      { keyword: '#7c3aed', string: '#067d17', number: '#1750eb', comment: '#6a737d', type: '#0e7490', function: '#1d4ed8', variable: '#1b1f27', constant: '#b45309', operator: '#475569', tag: '#b91c1c', attribute: '#9a3412', regexp: '#be185d' }),
    T('github-dark', 'GitHub Koyu', 'dark',
      { bg0: '#0d1117', bg1: '#010409', bg2: '#161b22', bg3: '#1c2128', bg4: '#262c36', border: '#30363d', border2: '#3d444d', text0: '#e6edf3', text1: '#adbac7', text2: '#7d8590', accent: '#2f81f7', accent2: '#58a6ff', green: '#3fb950', red: '#f85149', yellow: '#d29922', purple: '#a371f7' },
      { keyword: '#ff7b72', string: '#a5d6ff', number: '#79c0ff', comment: '#8b949e', type: '#ffa657', function: '#d2a8ff', variable: '#e6edf3', constant: '#79c0ff', operator: '#ff7b72', tag: '#7ee787', attribute: '#79c0ff', regexp: '#7ee787' }),
    T('github', 'GitHub Açık', 'light',
      { bg0: '#ffffff', bg1: '#f6f8fa', bg2: '#eaeef2', bg3: '#dde3e9', bg4: '#cdd5df', border: '#d0d7de', border2: '#afb8c1', text0: '#1f2328', text1: '#4b535c', text2: '#6e7781', accent: '#0969da', accent2: '#218bff', green: '#1a7f37', red: '#cf222e', yellow: '#9a6700', purple: '#8250df' },
      { keyword: '#cf222e', string: '#0a3069', number: '#0550ae', comment: '#6e7781', type: '#953800', function: '#8250df', variable: '#1f2328', constant: '#0550ae', operator: '#cf222e', tag: '#116329', attribute: '#0550ae', regexp: '#116329' }),
    T('one-dark', 'One Dark', 'dark',
      { bg0: '#282c34', bg1: '#21252b', bg2: '#2c313a', bg3: '#333842', bg4: '#3e4451', border: '#3a3f4b', border2: '#4b5263', text0: '#dcdfe4', text1: '#abb2bf', text2: '#7f8796', accent: '#61afef', accent2: '#82c0f5', green: '#98c379', red: '#e06c75', yellow: '#e5c07b', purple: '#c678dd' },
      { keyword: '#c678dd', string: '#98c379', number: '#d19a66', comment: '#7f848e', type: '#e5c07b', function: '#61afef', variable: '#e8838b', constant: '#d19a66', operator: '#56b6c2', tag: '#e8838b', attribute: '#d19a66', regexp: '#56b6c2' }),
    T('tokyo-night', 'Tokyo Night', 'dark',
      { bg0: '#1a1b26', bg1: '#16161e', bg2: '#1f2335', bg3: '#24283b', bg4: '#2f3549', border: '#292e42', border2: '#3b4261', text0: '#c0caf5', text1: '#a9b1d6', text2: '#737aa2', accent: '#7aa2f7', accent2: '#89b4fa', green: '#9ece6a', red: '#f7768e', yellow: '#e0af68', purple: '#bb9af7' },
      { keyword: '#bb9af7', string: '#9ece6a', number: '#ff9e64', comment: '#7079a8', type: '#2ac3de', function: '#7aa2f7', variable: '#c0caf5', constant: '#ff9e64', operator: '#89ddff', tag: '#f7768e', attribute: '#e0af68', regexp: '#b4f9f8' }),
    T('catppuccin', 'Catppuccin Mocha', 'dark',
      { bg0: '#1e1e2e', bg1: '#181825', bg2: '#232336', bg3: '#2a2b3c', bg4: '#363a4f', border: '#313244', border2: '#45475a', text0: '#cdd6f4', text1: '#bac2de', text2: '#8a8fa8', accent: '#89b4fa', accent2: '#b4befe', green: '#a6e3a1', red: '#f38ba8', yellow: '#f9e2af', purple: '#cba6f7' },
      { keyword: '#cba6f7', string: '#a6e3a1', number: '#fab387', comment: '#7f849c', type: '#f9e2af', function: '#89b4fa', variable: '#cdd6f4', constant: '#fab387', operator: '#89dceb', tag: '#f38ba8', attribute: '#f9e2af', regexp: '#f5c2e7' }),
    T('dracula', 'Dracula', 'dark',
      { bg0: '#282a36', bg1: '#21222c', bg2: '#2a2c3b', bg3: '#343746', bg4: '#3d4057', border: '#343746', border2: '#4b4f68', text0: '#f8f8f2', text1: '#d6d6d0', text2: '#8b96c4', accent: '#bd93f9', accent2: '#caa5ff', green: '#50fa7b', red: '#ff5555', yellow: '#f1fa8c', purple: '#ff79c6' },
      { keyword: '#ff79c6', string: '#f1fa8c', number: '#bd93f9', comment: '#7a86b6', type: '#8be9fd', function: '#50fa7b', variable: '#f8f8f2', constant: '#bd93f9', operator: '#ff79c6', tag: '#ff79c6', attribute: '#50fa7b', regexp: '#ff5555' }),
    T('monokai', 'Monokai', 'dark',
      { bg0: '#272822', bg1: '#1e1f1a', bg2: '#2d2e27', bg3: '#35362e', bg4: '#3e3f37', border: '#3e3f37', border2: '#57584e', text0: '#f8f8f2', text1: '#d4d4cc', text2: '#999580', accent: '#a6e22e', accent2: '#c4f040', green: '#a6e22e', red: '#f92672', yellow: '#e6db74', purple: '#ae81ff' },
      { keyword: '#ff4f8b', string: '#e6db74', number: '#ae81ff', comment: '#88846f', type: '#66d9ef', function: '#a6e22e', variable: '#f8f8f2', constant: '#ae81ff', operator: '#ff4f8b', tag: '#ff4f8b', attribute: '#a6e22e', regexp: '#e6db74' }),
    T('gruvbox', 'Gruvbox Koyu', 'dark',
      { bg0: '#282828', bg1: '#1d2021', bg2: '#32302f', bg3: '#3c3836', bg4: '#504945', border: '#3c3836', border2: '#665c54', text0: '#ebdbb2', text1: '#d5c4a1', text2: '#a89984', accent: '#fabd2f', accent2: '#fe8019', green: '#b8bb26', red: '#fb4934', yellow: '#fabd2f', purple: '#d3869b' },
      { keyword: '#fc5d4c', string: '#b8bb26', number: '#d3869b', comment: '#928374', type: '#fabd2f', function: '#8ec07c', variable: '#ebdbb2', constant: '#d3869b', operator: '#fe8019', tag: '#83a598', attribute: '#fabd2f', regexp: '#8ec07c' }),
    T('nord', 'Nord', 'dark',
      { bg0: '#2e3440', bg1: '#2a2f3a', bg2: '#353b48', bg3: '#3b4252', bg4: '#434c5e', border: '#3b4252', border2: '#4c566a', text0: '#eceff4', text1: '#d8dee9', text2: '#8a95ad', accent: '#88c0d0', accent2: '#8fbcbb', green: '#a3be8c', red: '#bf616a', yellow: '#ebcb8b', purple: '#b48ead' },
      { keyword: '#81a1c1', string: '#a3be8c', number: '#c09bba', comment: '#8390a8', type: '#8fbcbb', function: '#88c0d0', variable: '#d8dee9', constant: '#c09bba', operator: '#81a1c1', tag: '#81a1c1', attribute: '#8fbcbb', regexp: '#ebcb8b' }),
    T('solarized', 'Solarized Koyu', 'dark',
      { bg0: '#002b36', bg1: '#00212b', bg2: '#073642', bg3: '#0a4050', bg4: '#0d4d5f', border: '#0a4050', border2: '#1c5f70', text0: '#eee8d5', text1: '#b5c0c0', text2: '#839496', accent: '#268bd2', accent2: '#2aa198', green: '#859900', red: '#dc322f', yellow: '#b58900', purple: '#6c71c4' },
      { keyword: '#859900', string: '#2aa198', number: '#e7609e', comment: '#6c8287', type: '#b58900', function: '#3a9ae0', variable: '#eee8d5', constant: '#e5733f', operator: '#859900', tag: '#3a9ae0', attribute: '#93a1a1', regexp: '#f2625d' }),
    T('solarized-light', 'Solarized Açık', 'light',
      { bg0: '#fdf6e3', bg1: '#f5efdc', bg2: '#eee8d5', bg3: '#e6dfc8', bg4: '#d9d2bb', border: '#ddd6c1', border2: '#c4bca5', text0: '#073642', text1: '#4f5e63', text2: '#657b83', accent: '#268bd2', accent2: '#2aa198', green: '#6c7d00', red: '#c62f2c', yellow: '#946f00', purple: '#6c71c4' },
      { keyword: '#5f6e00', string: '#1a736c', number: '#b02a6e', comment: '#6f7d7e', type: '#856300', function: '#1f6fae', variable: '#073642', constant: '#b5441a', operator: '#5f6e00', tag: '#1f6fae', attribute: '#586e75', regexp: '#c62f2c' }),
    T('high-contrast', 'Yüksek Karşıtlık', 'dark',
      { bg0: '#000000', bg1: '#000000', bg2: '#0a0a0a', bg3: '#141414', bg4: '#1f1f1f', border: '#6fc3df', border2: '#ffffff', text0: '#ffffff', text1: '#f0f0f0', text2: '#d0d0d0', accent: '#ffd700', accent2: '#ffe55c', green: '#3ff23f', red: '#ff6b6b', yellow: '#ffd700', purple: '#d9a6ff' },
      { keyword: '#569cd6', string: '#ce9178', number: '#b5cea8', comment: '#7ca668', type: '#4ec9b0', function: '#dcdcaa', variable: '#9cdcfe', constant: '#d7ba7d', operator: '#ffffff', tag: '#569cd6', attribute: '#9cdcfe', regexp: '#d16969' }),
  ];

  // ── Colour helpers ─────────────────────────────
  const hex = c => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c || '').trim()); if (!m) return null; let h = m[1]; if (h.length === 3) h = h.split('').map(x => x + x).join(''); return '#' + h.toLowerCase(); };
  const rgb = c => { const h = hex(c) || '#000000'; return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); };
  const alpha = (c, a) => (hex(c) || '#000000') + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  const lum = c => { const [r, g, b] = rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const onColor = bg => contrast(bg, '#ffffff') >= contrast(bg, '#111111') ? '#ffffff' : '#111111';

  // ── Storage ─────────────────────────────────────
  const LS_CUSTOM = 'codev-custom-themes', LS_THEME = 'codev-theme';
  function customThemes() {
    try { return (JSON.parse(localStorage.getItem(LS_CUSTOM) || '[]') || []).map(normalize).filter(Boolean); } catch { return []; }
  }
  function saveCustom(list) { localStorage.setItem(LS_CUSTOM, JSON.stringify(list.map(({ builtin, ...t }) => t))); }
  function all() { return [...BUILTIN, ...customThemes()]; }
  function byId(id) { return all().find(t => t.id === id) || null; }

  // A theme from JSON (import / storage): missing colours come from a base theme.
  function normalize(t) {
    if (!t || typeof t !== 'object') return null;
    const base = BUILTIN.find(b => b.type === (t.type === 'light' ? 'light' : 'dark'));
    const ui = {}, syntax = {};
    UI_KEYS.forEach(k => { ui[k] = hex(t.ui?.[k]) || base.ui[k]; });
    SYN_KEYS.forEach(k => { syntax[k] = hex(t.syntax?.[k]) || base.syntax[k]; });
    const id = String(t.id || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'custom-' + Date.now().toString(36);
    return { id: id.startsWith('custom-') ? id : 'custom-' + id, name: String(t.name || 'Özel tema').slice(0, 40), type: t.type === 'light' ? 'light' : 'dark', ui, syntax };
  }

  // ── Apply ───────────────────────────────────────
  function cssVars(t) {
    const u = t.ui, light = t.type === 'light';
    return {
      ...Object.fromEntries(UI_KEYS.map(k => ['--' + k, u[k]])),
      '--selection': alpha(u.accent, light ? 0.14 : 0.2),
      '--scrollbar': u.border2,
      '--tab-active': u.bg0, '--editor-bg': u.bg0,
      '--diff-add': alpha(u.green, 0.13), '--diff-del': alpha(u.red, 0.13),
      '--on-accent': onColor(u.accent),
      '--term-bg': light ? mix(u.bg0, '#000000', 0.04) : mix(u.bg0, '#000000', 0.25),
      '--term-fg': u.text0,
      '--shadow': light ? '0 8px 28px rgba(15,23,42,.14)' : '0 8px 28px rgba(0,0,0,.45)',
      '--hover': alpha(u.text0, light ? 0.06 : 0.06),
      '--accent-soft': alpha(u.accent, 0.16),
      '--accent-glow': alpha(u.accent, 0.35),
      '--shadow-sm': light ? '0 1px 2px rgba(15,23,42,.08)' : '0 1px 2px rgba(0,0,0,.35)',
      '--shadow-lg': light ? '0 24px 64px rgba(15,23,42,.18), 0 2px 6px rgba(15,23,42,.06)' : '0 24px 64px rgba(0,0,0,.55), 0 2px 6px rgba(0,0,0,.3)',
      '--backdrop': light ? 'rgba(15,23,42,.28)' : 'rgba(3,5,9,.62)',
      '--glass': alpha(u.bg2, light ? 0.82 : 0.78),
    };
  }
  function monacoTheme(t) {
    const u = t.ui, s = t.syntax, light = t.type === 'light';
    const c = x => x.replace('#', '');
    const rules = [
      { token: '', foreground: c(s.variable) },
      { token: 'keyword', foreground: c(s.keyword) }, { token: 'keyword.control', foreground: c(s.keyword) },
      { token: 'storage', foreground: c(s.keyword) }, { token: 'string', foreground: c(s.string) },
      { token: 'string.escape', foreground: c(s.constant) }, { token: 'string.key.json', foreground: c(s.attribute) },
      { token: 'string.value.json', foreground: c(s.string) }, { token: 'number', foreground: c(s.number) },
      { token: 'comment', foreground: c(s.comment), fontStyle: 'italic' }, { token: 'comment.doc', foreground: c(s.comment), fontStyle: 'italic' },
      { token: 'type', foreground: c(s.type) }, { token: 'type.identifier', foreground: c(s.type) },
      { token: 'identifier', foreground: c(s.variable) }, { token: 'variable', foreground: c(s.variable) },
      { token: 'variable.predefined', foreground: c(s.constant) }, { token: 'predefined', foreground: c(s.function) },
      { token: 'constant', foreground: c(s.constant) }, { token: 'annotation', foreground: c(s.function) },
      { token: 'function', foreground: c(s.function) }, { token: 'entity.name.function', foreground: c(s.function) },
      { token: 'operator', foreground: c(s.operator) }, { token: 'delimiter', foreground: c(mix(s.variable, u.bg0, 0.25)) },
      { token: 'regexp', foreground: c(s.regexp) }, { token: 'tag', foreground: c(s.tag) }, { token: 'metatag', foreground: c(s.tag) },
      { token: 'attribute.name', foreground: c(s.attribute) }, { token: 'attribute.value', foreground: c(s.string) },
      { token: 'key', foreground: c(s.attribute) }, { token: 'emphasis', fontStyle: 'italic' }, { token: 'strong', fontStyle: 'bold' },
      { token: 'keyword.md', foreground: c(s.keyword) }, { token: 'variable.source', foreground: c(s.string) },
    ];
    return {
      base: light ? 'vs' : 'vs-dark', inherit: true, rules,
      colors: {
        'editor.background': u.bg0, 'editor.foreground': s.variable,
        'editorLineNumber.foreground': mix(u.text2, u.bg0, 0.35), 'editorLineNumber.activeForeground': u.text0,
        'editor.lineHighlightBackground': alpha(u.text0, light ? 0.045 : 0.035), 'editor.lineHighlightBorder': '#00000000',
        'editorCursor.foreground': u.accent, 'editor.selectionBackground': alpha(u.accent, light ? 0.22 : 0.3),
        'editor.inactiveSelectionBackground': alpha(u.accent, 0.14), 'editor.selectionHighlightBackground': alpha(u.accent, 0.14),
        'editor.wordHighlightBackground': alpha(u.accent, 0.12), 'editor.findMatchBackground': alpha(u.yellow, 0.4),
        'editor.findMatchHighlightBackground': alpha(u.yellow, 0.2),
        'editorBracketMatch.background': alpha(u.accent, 0.2), 'editorBracketMatch.border': alpha(u.accent, 0.6),
        'editorIndentGuide.background1': alpha(u.text2, 0.18), 'editorIndentGuide.activeBackground1': alpha(u.text2, 0.45),
        'editorWhitespace.foreground': alpha(u.text2, 0.35), 'editorGutter.background': u.bg0,
        'editorWidget.background': u.bg2, 'editorWidget.border': u.border2, 'editorHoverWidget.background': u.bg2,
        'editorHoverWidget.border': u.border2, 'editorSuggestWidget.background': u.bg2, 'editorSuggestWidget.border': u.border2,
        'editorSuggestWidget.selectedBackground': alpha(u.accent, 0.25), 'editorSuggestWidget.highlightForeground': u.accent2,
        'list.hoverBackground': alpha(u.text0, 0.06), 'list.activeSelectionBackground': alpha(u.accent, 0.25),
        'input.background': u.bg3, 'input.border': u.border2, 'focusBorder': alpha(u.accent, 0.7),
        'scrollbarSlider.background': alpha(u.text2, 0.22), 'scrollbarSlider.hoverBackground': alpha(u.text2, 0.35),
        'scrollbarSlider.activeBackground': alpha(u.text2, 0.5), 'minimap.background': u.bg0,
        'editorError.foreground': u.red, 'editorWarning.foreground': u.yellow, 'editorInfo.foreground': u.accent,
        'diffEditor.insertedTextBackground': alpha(u.green, 0.18), 'diffEditor.removedTextBackground': alpha(u.red, 0.18),
        'diffEditor.insertedLineBackground': alpha(u.green, 0.08), 'diffEditor.removedLineBackground': alpha(u.red, 0.08),
        'editorOverviewRuler.border': '#00000000', 'editorStickyScroll.background': u.bg1, 'editorStickyScrollHover.background': u.bg2,
        'peekViewEditor.background': u.bg1, 'peekViewResult.background': u.bg2, 'peekView.border': u.accent,
      },
    };
  }

  let current = null, previewing = null;
  function apply(t, { persist = true } = {}) {
    if (!t) return;
    const root = document.documentElement;
    Object.entries(cssVars(t)).forEach(([k, v]) => root.style.setProperty(k, v));
    root.dataset.theme = t.id;
    root.dataset.themeType = t.type;
    root.style.colorScheme = t.type;
    if (typeof monaco !== 'undefined' && monaco.editor) {
      monaco.editor.defineTheme('codev-active', monacoTheme(t));
      monaco.editor.setTheme('codev-active');
    }
    current = t;
    if (persist) localStorage.setItem(LS_THEME, t.id);
    document.querySelectorAll('.theme-card').forEach(el => el.classList.toggle('active', el.dataset.id === t.id));
    window.dispatchEvent(new CustomEvent('codev-theme', { detail: t }));
  }
  // "system": follow the OS light/dark setting.
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function resolve(id) {
    if (id === 'system') return byId(mq && mq.matches ? 'light' : 'dark');
    return byId(id) || byId('dark');
  }
  mq?.addEventListener?.('change', () => { if (localStorage.getItem(LS_THEME) === 'system') apply(resolve('system'), { persist: false }); });
  function set(id) {
    if (id === 'system') { localStorage.setItem(LS_THEME, 'system'); apply(resolve('system'), { persist: false }); markSystem(); return; }
    apply(resolve(id));
  }
  function markSystem() { document.querySelectorAll('.theme-card').forEach(el => el.classList.toggle('active', el.dataset.id === 'system')); }
  // Old saved names (before the theme editor) map onto the new ids.
  function savedId() { return localStorage.getItem(LS_THEME) || 'dark'; }
  function init() { set(savedId()); }
  function monacoReady() { if (current) apply(current, { persist: false }); }

  // ── Theme picker (settings) ─────────────────────
  function swatch(t) {
    const u = t.ui, s = t.syntax;
    return `<div class="theme-swatch" style="background:${u.bg0};border-color:${u.border}">
      <div style="height:6px;background:${u.bg1};border-bottom:1px solid ${u.border}"></div>
      <div style="padding:4px 5px;font:9px/1.35 var(--font-mono)">
        <div><span style="color:${s.keyword}">const</span> <span style="color:${s.variable}">x</span> <span style="color:${s.operator}">=</span> <span style="color:${s.string}">'hi'</span></div>
        <div><span style="color:${s.comment}">// not</span></div>
        <div><span style="color:${s.function}">run</span><span style="color:${s.variable}">(</span><span style="color:${s.number}">42</span><span style="color:${s.variable}">)</span></div>
      </div>
      <div style="height:3px;background:${u.accent}"></div>
    </div>`;
  }
  function renderPicker(el) {
    if (!el) return;
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const sel = savedId();
    const card = (id, name, inner, extra = '') => `<button class="theme-card${sel === id ? ' active' : ''}" data-id="${esc(id)}" title="${esc(name)}">${inner}<span class="theme-card-name">${esc(name)}${extra}</span></button>`;
    el.innerHTML =
      card('system', 'Sistemle aynı', `<div class="theme-swatch theme-swatch-system"><div></div><div></div></div>`) +
      all().map(t => card(t.id, t.name, swatch(t), t.builtin ? '' : ' ✎')).join('');
    el.querySelectorAll('.theme-card').forEach(b => b.onclick = () => set(b.dataset.id));
  }

  // ── Theme editor ────────────────────────────────
  let draft = null;
  function openEditor(fromId) {
    const base = byId(fromId) || current || byId('dark');
    draft = JSON.parse(JSON.stringify(base));
    if (draft.builtin) { delete draft.builtin; draft.id = 'custom-' + Date.now().toString(36); draft.name = base.name + ' (kopya)'; }
    renderEditor();
    if (typeof showModal === 'function') showModal('theme-editor-modal');
    apply(draft, { persist: false });
    previewing = true;
  }
  function closeEditor(saveIt) {
    if (saveIt && draft) {
      const list = customThemes().filter(t => t.id !== draft.id);
      list.push(normalize(draft));
      saveCustom(list);
      apply(byId(draft.id));
      notifyMsg(`"${draft.name}" kaydedildi`, 'success');
    } else if (previewing) set(savedId());
    previewing = null; draft = null;
    if (typeof closeModal === 'function') closeModal('theme-editor-modal');
    renderPicker(document.getElementById('theme-picker'));
  }
  function deleteTheme(id) {
    const t = byId(id); if (!t || t.builtin) return;
    if (!confirm(`"${t.name}" teması silinsin mi?`)) return;
    saveCustom(customThemes().filter(x => x.id !== id));
    if (savedId() === id) set('dark');
    if (draft && draft.id === id) { draft = null; previewing = null; if (typeof closeModal === 'function') closeModal('theme-editor-modal'); }
    renderPicker(document.getElementById('theme-picker'));
  }
  function notifyMsg(t, k) { if (typeof notify === 'function') notify(t, k); }
  function contrastBadge(fg, bg, min) {
    const r = contrast(fg, bg);
    const ok = r >= min;
    return `<span class="contrast ${ok ? 'ok' : 'bad'}" title="Karşıtlık ${r.toFixed(2)}:1 (en az ${min}:1 önerilir)">${r.toFixed(1)}${ok ? '' : ' ⚠'}</span>`;
  }
  function renderEditor() {
    const box = document.getElementById('theme-editor-body'); if (!box || !draft) return;
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const row = (group, k) => {
      const v = draft[group][k];
      let badge = '';
      if (group === 'ui' && ['text0', 'text1'].includes(k)) badge = contrastBadge(v, draft.ui.bg0, 4.5);
      if (group === 'ui' && k === 'text2') badge = contrastBadge(v, draft.ui.bg1, 3);
      if (group === 'syntax') badge = contrastBadge(v, draft.ui.bg0, k === 'comment' ? 3 : 4.5);
      return `<label class="te-row"><input type="color" value="${v}" data-g="${group}" data-k="${k}"><span class="te-name">${esc(LABELS[k] || k)}</span><input class="te-hex" value="${v}" data-g="${group}" data-k="${k}" maxlength="7" spellcheck="false">${badge || '<span class="contrast"></span>'}</label>`;
    };
    box.innerHTML = `
      <div class="te-top">
        <label class="te-field">Ad <input class="field-input" id="te-name" value="${esc(draft.name)}" maxlength="40"></label>
        <label class="te-field">Tür <select class="field-input" id="te-type"><option value="dark"${draft.type === 'dark' ? ' selected' : ''}>Koyu</option><option value="light"${draft.type === 'light' ? ' selected' : ''}>Açık</option></select></label>
        <label class="te-field">Başlangıç <select class="field-input" id="te-base"><option value="">— temadan kopyala —</option>${all().map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></label>
      </div>
      <div class="te-cols">
        <div><div class="te-title">Arayüz</div>${UI_KEYS.map(k => row('ui', k)).join('')}</div>
        <div><div class="te-title">Kod renkleri</div>${SYN_KEYS.map(k => row('syntax', k)).join('')}
          <div class="te-preview">${swatch(draft)}</div></div>
      </div>`;
    box.querySelectorAll('input[data-k]').forEach(inp => {
      inp.oninput = () => {
        const v = hex(inp.value); if (!v) return;
        draft[inp.dataset.g][inp.dataset.k] = v;
        box.querySelectorAll(`input[data-g="${inp.dataset.g}"][data-k="${inp.dataset.k}"]`).forEach(o => { if (o !== inp) o.value = v; });
        apply(draft, { persist: false });
        clearTimeout(renderEditor.t); renderEditor.t = setTimeout(() => { const f = document.activeElement; const keep = f && f.dataset ? [f.dataset.g, f.dataset.k, f.type] : null; renderEditor(); if (keep) box.querySelector(`input[data-g="${keep[0]}"][data-k="${keep[1]}"][type="${keep[2]}"]`)?.focus(); }, 400);
      };
    });
    box.querySelector('#te-name').oninput = e => { draft.name = e.target.value.slice(0, 40) || 'Özel tema'; };
    box.querySelector('#te-type').onchange = e => { draft.type = e.target.value; apply(draft, { persist: false }); };
    box.querySelector('#te-base').onchange = e => {
      const b = byId(e.target.value); if (!b) return;
      draft.ui = { ...b.ui }; draft.syntax = { ...b.syntax }; draft.type = b.type;
      renderEditor(); apply(draft, { persist: false });
    };
  }
  function exportTheme(id) {
    const t = id ? byId(id) : (draft || current); if (!t) return;
    const { builtin, ...data } = t;
    const blob = new Blob([JSON.stringify({ codevTheme: 1, ...data }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = (t.name || 'tema').replace(/[^\w.-]+/g, '-') + '.codev-theme.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function importTheme(file) {
    if (!file) return;
    if (file.size > 64 * 1024) { notifyMsg('Tema dosyası çok büyük', 'error'); return; }
    const r = new FileReader();
    r.onload = () => {
      let t; try { t = normalize(JSON.parse(r.result)); } catch { t = null; }
      if (!t) { notifyMsg('Geçerli bir CodeV teması değil', 'error'); return; }
      t.id = 'custom-' + Date.now().toString(36);
      const list = customThemes(); list.push(t); saveCustom(list);
      apply(byId(t.id)); renderPicker(document.getElementById('theme-picker'));
      notifyMsg(`"${t.name}" içe aktarıldı`, 'success');
    };
    r.readAsText(file);
  }

  window.CodevTheme = {
    init, set, apply, monacoReady, all, byId, current: () => current, renderPicker, openEditor, closeEditor,
    deleteTheme, exportTheme, importTheme, contrast, BUILTIN, UI_KEYS, SYN_KEYS, monacoTheme, normalize,
  };
  init();
})();
