'use strict';
// CodeV arayüz katmanı: simgeler, ipuçları (tooltip), komut listesi, ilk açılış
// turu, "Başlarken" sayfası, anlaşılır hata ipuçları ve yerleşim kısayolları.
// app.js'ten önce yüklenir; app.js'teki işlevleri yalnızca çağrı anında kullanır.

// ── Simgeler (24×24, çizgi) ───────────────────
const ICONS = {
  logo: '<path d="M12 2.6 20.2 7.3v9.4L12 21.4 3.8 16.7V7.3z"/><path d="m8.6 9.2 3.4 6.6 3.4-6.6"/>',
  files: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z"/>',
  folderOpen: '<path d="M4 18.5 6.3 11a2 2 0 0 1 1.9-1.4H21l-2.3 7.5a2 2 0 0 1-1.9 1.4H5.5A2.5 2.5 0 0 1 3 16V7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h6a2 2 0 0 1 2 2v.6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  git: '<circle cx="6" cy="5.5" r="2.5"/><circle cx="6" cy="18.5" r="2.5"/><circle cx="18" cy="7.5" r="2.5"/><path d="M6 8v8"/><path d="M18 10c0 4.5-5.5 4-11 6.5"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5"/><path d="M12 7.5V12l3 2"/>',
  note: '<path d="M20 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/><path d="M8 8h8M8 12h5"/>',
  notePlus: '<path d="M20 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/><path d="M12 7v6M9 10h6"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.2 9.2 0 0 1-4-.9L3 20.5l1.3-4.3A8.4 8.4 0 1 1 21 11.5z"/>',
  zap: '<path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  settings: '<path d="M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h12M20 17.5h0"/><circle cx="15" cy="6.5" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="18" cy="17.5" r="2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .9-1 1.6v.4"/><path d="M12 17h.01"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18.2 14.2A6.5 6.5 0 0 1 21.5 20"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.1 1.1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.1-1.1"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  broadcast: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>',
  download: '<path d="M12 3.5v11"/><path d="m7.5 10 4.5 4.5 4.5-4.5"/><path d="M5 20.5h14"/>',
  diff: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16M6 10h3.5M7.75 8.25v3.5M14.5 14H18"/>',
  wand: '<path d="m4 20 10.5-10.5"/><path d="m13 8 3 3"/><path d="M17.5 3v3M16 4.5h3M20.5 8.5v2M19.5 9.5h2M10 3v2M9 4h2"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folderPlus: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z"/><path d="M12 10.5v5M9.5 13h5"/>',
  filePlus: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 11.5v6M9 14.5h6"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  collapse: '<path d="m7 15 5-5 5 5"/><path d="M5 20h14"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.6L4 8"/><path d="M4 3.5V8h4.5"/><path d="M4 13a8 8 0 0 0 14.6 4.6L20 16"/><path d="M20 20.5V16h-4.5"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  terminal: '<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="m7 9.5 3 2.5-3 2.5M13 15h4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4"/>',
  expand: '<path d="M15 3.5h5.5V9M9 20.5H3.5V15M20.5 3.5 14 10M3.5 20.5 10 14"/>',
  command: '<path d="M9 6.5A2.5 2.5 0 1 0 6.5 9H17.5A2.5 2.5 0 1 0 15 6.5V17.5A2.5 2.5 0 1 0 17.5 15H6.5A2.5 2.5 0 1 0 9 17.5z"/>',
  sparkle: '<path d="M12 3.5l1.7 5L19 10.3l-5.3 1.8L12 17.3l-1.7-5.2L5 10.3l5.3-1.8z"/><path d="M19 15.5l.7 1.9 1.8.6-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.6z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19.5 7"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.8L16.2 9.5"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
  alert: '<path d="M10.3 4.1 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.1a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8h.01"/>',
  crown: '<path d="M3.5 8.5 8 12l4-6.5 4 6.5 4.5-3.5-1.8 10H5.3z"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
  panelRight: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/>',
  focus: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.3 0 1.9-1 1.5-2.1-.5-1.4.4-2.6 1.9-2.6H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10" cy="7.3" r="1"/><circle cx="15" cy="7.6" r="1"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5v-15M20 18v3H6.5"/>',
  map: '<path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-3.5 7.1"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  wifi: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.7 16a5 5 0 0 1 6.6 0"/><path d="M12 19.5h.01"/>',
  save: '<path d="M5 3.5h11l3.5 3.5v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z"/><path d="M7.5 3.5v5h8v-5M7.5 20.5v-6h9v6"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  rows: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  more: '<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>',
  star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  power: '<path d="M12 3v8"/><path d="M6.6 6.6a7.5 7.5 0 1 0 10.8 0"/>',
  logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M9 16.5 4.5 12 9 7.5M4.5 12H15"/>',
  rocket: '<path d="M14.5 4.5c2.5-1 5-1 5-1s0 2.5-1 5L13 14l-3-3z"/><path d="M10 11 6.5 10.5 4 13l4 1M13 14l.5 3.5L11 20l-1-4"/><path d="M5.5 17.5c-1 1-1.5 3-1.5 3s2-.5 3-1.5"/>',
};
function icon(name, cls = '') {
  const p = ICONS[name]; if (!p) return '';
  return `<svg class="i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
}
// <i data-icon="search"></i> → SVG
function hydrateIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach(el => { el.outerHTML = icon(el.dataset.icon, el.className); });
}

// ── Dosya türü rozetleri ──────────────────────
const FILE_TYPES = {
  js: ['JS', '#e8c547'], mjs: ['JS', '#e8c547'], cjs: ['JS', '#e8c547'], ts: ['TS', '#4a8fdb'], mts: ['TS', '#4a8fdb'],
  jsx: ['JSX', '#4fc3e8'], tsx: ['TSX', '#4fc3e8'], py: ['PY', '#5b9bd5'], rb: ['RB', '#e0574f'], go: ['GO', '#2fb7d6'],
  rs: ['RS', '#df9a68'], html: ['<>', '#e8673f'], htm: ['<>', '#e8673f'], css: ['CSS', '#5d87e8'], scss: ['SC', '#d2649b'],
  less: ['LS', '#5d87e8'], json: ['{}', '#c9b94a'], md: ['MD', '#8fa4bd'], mdx: ['MDX', '#8fa4bd'], yml: ['YML', '#d9675f'],
  yaml: ['YML', '#d9675f'], toml: ['TML', '#c0805a'], xml: ['XML', '#4f93cf'], sh: ['$', '#7cc35a'], bash: ['$', '#7cc35a'],
  zsh: ['$', '#7cc35a'], ps1: ['PS', '#4f93cf'], bat: ['BAT', '#7cc35a'], sql: ['SQL', '#e09a3c'], vue: ['VUE', '#4cbf8a'],
  svelte: ['SV', '#f0673a'], java: ['JV', '#d08a4a'], kt: ['KT', '#a98bf0'], c: ['C', '#7ea4cf'], h: ['H', '#7ea4cf'],
  cpp: ['C++', '#e0699a'], hpp: ['H++', '#e0699a'], cs: ['C#', '#5fae5a'], php: ['PHP', '#8d90cf'], swift: ['SW', '#ef6c4a'],
  dart: ['DT', '#3fbcb4'], lua: ['LUA', '#6a8fd8'], r: ['R', '#4f8fd0'], dockerfile: ['DK', '#3fa1e8'], env: ['ENV', '#d7c24a'],
  png: ['IMG', '#b28ad8'], jpg: ['IMG', '#b28ad8'], jpeg: ['IMG', '#b28ad8'], gif: ['IMG', '#b28ad8'], webp: ['IMG', '#b28ad8'],
  ico: ['IMG', '#b28ad8'], bmp: ['IMG', '#b28ad8'], svg: ['SVG', '#e6a83c'], pdf: ['PDF', '#e0544f'], lock: ['LCK', '#8a94a8'],
  txt: ['TXT', '#8a94a8'], log: ['LOG', '#8a94a8'], csv: ['CSV', '#5fae5a'], ipynb: ['NB', '#e88a3c'], proto: ['PB', '#7ea4cf'],
  zip: ['ZIP', '#8a94a8'], gz: ['GZ', '#8a94a8'], mp4: ['VID', '#b28ad8'], mp3: ['AUD', '#b28ad8'], wasm: ['WA', '#7d6ee0'],
  gitignore: ['GIT', '#e8673f'], editorconfig: ['CFG', '#8a94a8'], prettierrc: ['CFG', '#8a94a8'],
};
function fileBadge(ext) {
  const t = FILE_TYPES[String(ext || '').toLowerCase()] || ['', '#8a94a8'];
  return `<span class="ft${t[0].length > 2 ? ' ft-wide' : ''}" style="--ft:${t[1]}" aria-hidden="true">${t[0] ? t[0].replace(/</g, '&lt;').replace(/>/g, '&gt;') : icon('files')}</span>`;
}

// ── İpuçları (tooltip) ────────────────────────
// title yerine data-tip (+ isteğe bağlı data-kbd) kullanan öğeler için; hızlı ve temalı.
(function setupTips() {
  let tip = null, timer = 0, cur = null;
  const show = el => {
    if (!tip) { tip = document.createElement('div'); tip.id = 'tip'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
    const kbd = el.dataset.kbd ? `<span class="tip-kbd">${el.dataset.kbd.split(' ').map(k => `<kbd>${k}</kbd>`).join('')}</span>` : '';
    tip.innerHTML = `<span>${el.dataset.tip.replace(/</g, '&lt;')}</span>${kbd}`;
    tip.style.display = 'flex';
    const r = el.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    const side = el.dataset.tipSide || (r.top < 70 ? 'bottom' : r.left < 60 ? 'right' : 'top');
    let x, y;
    if (side === 'right') { x = r.right + 8; y = r.top + r.height / 2 - th / 2; }
    else if (side === 'left') { x = r.left - tw - 8; y = r.top + r.height / 2 - th / 2; }
    else if (side === 'bottom') { x = r.left + r.width / 2 - tw / 2; y = r.bottom + 8; }
    else { x = r.left + r.width / 2 - tw / 2; y = r.top - th - 8; }
    tip.style.left = Math.max(6, Math.min(x, innerWidth - tw - 6)) + 'px';
    tip.style.top = Math.max(6, Math.min(y, innerHeight - th - 6)) + 'px';
    tip.classList.add('on');
  };
  const hide = () => { clearTimeout(timer); cur = null; if (tip) { tip.classList.remove('on'); tip.style.display = 'none'; } };
  document.addEventListener('mouseover', e => {
    const el = e.target.closest?.('[data-tip]');
    if (el === cur) return;
    hide(); if (!el) return;
    cur = el; timer = setTimeout(() => cur === el && document.contains(el) && show(el), 380);
  });
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('keydown', hide, true);
  window.addEventListener('blur', hide);
})();

// ── Anlaşılır hata ipuçları ───────────────────
const ERROR_HINTS = [
  [/failed to fetch|networkerror|bağlantı kurulamadı|load failed|ECONNREFUSED/i, 'Sunucuya ulaşılamıyor. Host\'un bilgisayarı açık mı, aynı ağda mısınız? Adresi kontrol edip tekrar deneyin.'],
  [/yalnızca izl|read.?only|izleme izni/i, 'Bu oturumda yalnızca izleyebiliyorsunuz. Sohbetten host\'a yazıp düzenleme izni isteyin.'],
  [/yalnızca host|only.*host|host.*gerek/i, 'Bu işlemi yalnızca oturumu başlatan kişi (host) yapabilir.'],
  [/parola|password/i, 'Parolayı host\'tan tekrar isteyin; büyük/küçük harf ve boşluklara dikkat edin.'],
  [/not a git repository|git deposu değil/i, 'Bu klasör henüz bir git deposu değil. Git panelindeki "Depo oluştur" düğmesiyle başlatabilirsiniz.'],
  [/git.*(bulunamadı|not found|yüklü değil)/i, 'Bu bilgisayarda git kurulu değil. Git panelindeki kurulum komutunu çalıştırın; CodeV kurulumu kendisi fark eder.'],
  [/EACCES|EPERM|permission denied|izin yok|erişim reddedildi/i, 'Bu dosya veya klasöre yazma izni yok. Klasörün sahibini ve izinlerini kontrol edin.'],
  [/ENOENT|no such file|bulunamadı|not found/i, 'Dosya taşınmış ya da silinmiş olabilir. Dosya ağacını yenileyin (↻).'],
  [/zaman aşımı|timed? ?out/i, 'İşlem beklenenden uzun sürdü. Bağlantınızı kontrol edip tekrar deneyin.'],
  [/too many|oran sınır|çok fazla/i, 'Kısa sürede çok fazla deneme yapıldı. Bir dakika bekleyip tekrar deneyin.'],
  [/ssl|certificate|sertifika/i, 'Sertifika doğrulanamadı. Kendi sunucunuzsa klonlarken "SSL doğrulamasını atla" seçeneğini kullanın.'],
  [/authentication failed|kimlik doğrulama/i, 'Kullanıcı adı veya token hatalı. GitHub/GitLab için parola yerine erişim token\'ı kullanın.'],
];
function errorHint(text) { const s = String(text || ''); for (const [re, h] of ERROR_HINTS) if (re.test(s)) return h; return ''; }

// ── Yerleşim ──────────────────────────────────
function toggleSidebar(force) {
  const sb = document.getElementById('sidebar'); if (!sb) return;
  const hide = force === undefined ? !sb.classList.contains('collapsed') : !force;
  sb.classList.toggle('collapsed', hide);
  document.body.classList.toggle('sidebar-hidden', hide);
  document.querySelectorAll('.act-btn[data-tab]').forEach(b => b.classList.toggle('active', !hide && b.dataset.tab === currentSTab));
}
function toggleRightPanel(force) {
  const rp = document.getElementById('right-panel'); if (!rp) return;
  const hide = force === undefined ? !rp.classList.contains('collapsed') : !force;
  rp.classList.toggle('collapsed', hide);
  document.body.classList.toggle('right-hidden', hide);
  document.getElementById('right-toggle')?.classList.toggle('on', !hide);
}
function toggleFocusMode(force) {
  const on = force === undefined ? !document.body.classList.contains('focus-mode') : !!force;
  document.body.classList.toggle('focus-mode', on);
  if (on) notify('Odak modu: yalnızca editör. Çıkmak için Esc veya durum çubuğundaki düğme.', 'info');
  setTimeout(() => { try { editor?.layout(); editor?.focus(); } catch {} }, 60);
}
let currentSTab = 'explorer';

// ── Komutlar (komut paleti) ───────────────────
// Her komut paleti, kısayol sayfası ve "Başlarken" aynı listeden beslenir.
function codevCommands() {
  const C = (id, group, title, run, o = {}) => ({ id, group, title, run, ...o });
  const list = [
    ...(serverMode === 'server' && authToken ? [C('spaces', 'Oturum', 'Oturumlarım (oturum değiştir, yeni oturum aç)', () => switchSpaces(), { icon: 'folderOpen', words: 'proje oturum session space değiştir yeni' })] : []),
    C('open-folder', 'Dosya', 'Klasör aç…', () => { showModal('folder-modal'); loadWorkspaces(); }, { icon: 'folderOpen', words: 'proje çalışma alanı open folder' }),
    C('quick-open', 'Dosya', 'Dosyaya git…', () => openQuickOpen(), { icon: 'search', kbd: 'Ctrl P', words: 'aç dosya bul file' }),
    C('new-file', 'Dosya', 'Yeni dosya', () => promptNewFile(), { icon: 'filePlus', words: 'oluştur create' }),
    C('new-dir', 'Dosya', 'Yeni klasör', () => promptNewDir(), { icon: 'folderPlus', words: 'oluştur create' }),
    C('clone', 'Dosya', 'Git deposu klonla…', () => showModal('clone-modal'), { icon: 'download', words: 'github gitlab clone indir' }),
    C('save', 'Dosya', 'Kaydet ve geçmişe sürüm ekle', () => saveFile(), { icon: 'save', kbd: 'Ctrl S', words: 'save sürüm' }),
    C('close-tab', 'Dosya', 'Sekmeyi kapat', () => closeActiveTab(), { icon: 'x', kbd: 'Ctrl W' }),
    C('search', 'Düzen', 'Tüm dosyalarda ara / değiştir', () => toggleSearch(), { icon: 'search', kbd: 'Ctrl Shift F', words: 'bul replace find' }),
    C('format', 'Düzen', 'Belgeyi biçimlendir (Prettier)', () => formatDocument(), { icon: 'wand', kbd: 'Shift Alt F', words: 'format düzenle girinti' }),
    C('diff', 'Düzen', 'Son kayıtla karşılaştır (fark)', () => toggleDiff(), { icon: 'diff', words: 'diff değişiklik' }),
    C('split', 'Düzen', 'Editörü ikiye böl', () => toggleSplitEditor(!splitEnabled), { icon: 'split', kbd: 'Ctrl \\', words: 'split yan yana' }),
    C('note', 'Düzen', 'Bu satıra not ekle', () => addCommentAtCursor(), { icon: 'notePlus', kbd: 'Ctrl G', words: 'yorum comment' }),
    C('go-line', 'Düzen', 'Satıra git…', () => { openQuickOpen(); const i = document.getElementById('quick-open-input'); if (i) { i.value = ':'; renderQuickOpen(); } }, { icon: 'arrowRight', words: 'line satır' }),
    C('invite', 'Birlikte', 'Davet et (adres ve bağlantı)', () => openShare(), { icon: 'link', words: 'paylaş share invite' }),
    C('session-join', 'Oturum', 'Başka bir oturuma katıl…', () => codevJoinOther(), { icon: 'users', words: 'join katıl arkadaş davet bağlantısı adres değiştir' }),
    C('session-end', 'Oturum', 'Oturumu sonlandır…', () => endSession(), { icon: 'power', when: () => canEndSession(), words: 'kapat bitir end stop çık' }),
    C('session-leave', 'Oturum', serverMode === 'server' ? 'Çıkış yap' : 'Oturumdan ayrıl', () => leaveSession(), { icon: 'logout', when: () => !canEndSession(), words: 'ayrıl çık leave logout' }),
    C('summon', 'Birlikte', 'Herkes beni izlesin', () => summonAll(), { icon: 'broadcast', when: () => myIsHost, words: 'takip follow' }),
    C('share-sel', 'Birlikte', 'Seçimi sohbette paylaş', () => shareSelectionToChat(), { icon: 'copy', kbd: 'Ctrl Shift C' }),
    C('share-loc', 'Birlikte', 'Konumumu sohbette paylaş', () => shareLocationToChat(), { icon: 'pin' }),
    C('chat', 'Birlikte', 'Sohbet', () => { toggleRightPanel(true); switchRTab('chat'); setTimeout(() => document.getElementById('chat-input')?.focus(), 30); }, { icon: 'chat', words: 'mesaj' }),
    C('terminal', 'Birlikte', 'Terminal', () => { toggleRightPanel(true); switchRTab('terminal'); }, { icon: 'terminal', kbd: 'Ctrl `', words: 'komut konsol' }),
    C('preview', 'Birlikte', 'Önizleme (paylaşılan web sunucusu)', () => { toggleRightPanel(true); switchRTab('preview'); }, { icon: 'globe', words: 'port localhost' }),
    C('tasks', 'Birlikte', 'Görevler (npm, make…)', () => toggleTasksPanel(), { icon: 'zap', words: 'çalıştır run npm script' }),
    C('git', 'Panel', 'Git', () => switchSTab('git'), { icon: 'git', words: 'commit push pull' }),
    C('history', 'Panel', 'Dosya geçmişi', () => switchSTab('versions'), { icon: 'history', words: 'sürüm version geri' }),
    C('notes', 'Panel', 'Notlar', () => switchSTab('comments'), { icon: 'note', words: 'yorum' }),
    C('explorer', 'Panel', 'Dosyalar', () => switchSTab('explorer'), { icon: 'files' }),
    C('toggle-sidebar', 'Görünüm', 'Kenar çubuğunu aç/kapat', () => toggleSidebar(), { icon: 'sidebar', kbd: 'Ctrl B' }),
    C('toggle-right', 'Görünüm', 'Sağ paneli aç/kapat', () => toggleRightPanel(), { icon: 'panelRight', kbd: 'Ctrl J' }),
    C('focus', 'Görünüm', 'Odak modu (yalnızca editör)', () => toggleFocusMode(), { icon: 'focus', words: 'zen tam ekran' }),
    C('theme', 'Görünüm', 'Tema seç…', () => { showModal('settings-modal'); switchSettingsTab('look'); }, { icon: 'palette', words: 'renk color' }),
    C('theme-toggle', 'Görünüm', 'Açık / koyu tema arasında geç', () => { const t = CodevTheme.current(); CodevTheme.set(t?.type === 'light' ? 'dark' : 'light'); }, { icon: 'moon', words: 'dark light gece gündüz' }),
    C('theme-edit', 'Görünüm', 'Tema düzenleyici', () => CodevTheme.openEditor(), { icon: 'edit' }),
    C('density-compact', 'Görünüm', 'Yoğunluk: sıkı', () => setPref('density', 'compact'), { icon: 'rows', words: 'compact küçük' }),
    C('density-normal', 'Görünüm', 'Yoğunluk: normal', () => setPref('density', 'normal'), { icon: 'rows' }),
    C('density-comfy', 'Görünüm', 'Yoğunluk: ferah', () => setPref('density', 'comfy'), { icon: 'rows', words: 'büyük geniş' }),
    C('settings', 'Yardım', 'Ayarlar', () => showModal('settings-modal'), { icon: 'settings' }),
    C('tour', 'Yardım', 'Tanıtım turunu başlat', () => startTour(), { icon: 'map', words: 'rehber yardım nasıl' }),
    C('start', 'Yardım', 'Başlarken sayfası', () => showStartPage(), { icon: 'rocket', words: 'başla ilk adım' }),
    C('shortcuts', 'Yardım', 'Klavye kısayolları', () => showModal('shortcuts-modal'), { icon: 'keyboard', kbd: '?' }),
    C('glossary', 'Yardım', 'Kavramlar: host, davet, not…', () => showModal('glossary-modal'), { icon: 'book', words: 'sözlük ne demek' }),
  ];
  (window.CodevTheme?.all?.() || []).forEach(t => list.push(C('theme:' + t.id, 'Tema', `Tema: ${t.name}`, () => CodevTheme.set(t.id), { icon: 'palette', words: 'tema theme ' + t.type })));
  return list.filter(c => !c.when || c.when());
}
function runCommand(id) { const c = codevCommands().find(x => x.id === id); if (c) { onboardMark('palette'); try { c.run(); } catch (e) { console.error(e); } } }
function openCommandPalette() {
  openQuickOpen('>');
}

// ── Başlarken ─────────────────────────────────
const ONBOARD_KEY = 'codev-onboard';
function onboardState() { try { return JSON.parse(localStorage.getItem(ONBOARD_KEY) || '{}'); } catch { return {}; } }
function onboardMark(k) {
  const s = onboardState(); if (s[k]) return;
  s[k] = Date.now(); localStorage.setItem(ONBOARD_KEY, JSON.stringify(s));
  if (document.getElementById('start-page')?.offsetParent) renderStartPage();
}
const TIPS = [
  'Sohbette <code>dosya.js:12</code> yazarsanız herkes için o satırı açan bir bağlantı olur.',
  '<kbd>Ctrl</kbd>+<kbd>Z</kbd> yalnızca <b>sizin</b> değişikliklerinizi geri alır; başkasının yazdığını silmez.',
  'Bir avatara tıklayıp <b>Takip et</b> derseniz o kişinin açtığı dosya ve imleç sizde de açılır.',
  'Değişiklikler 2 saniye içinde diske kendiliğinden yazılır; <kbd>Ctrl</kbd>+<kbd>S</kbd> ayrıca geçmişe bir sürüm ekler.',
  'Dosyaya git penceresinde <code>:42</code> yazarsanız açık dosyada 42. satıra gidersiniz.',
  '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> ile her komutu adıyla bulabilirsiniz: "tema", "terminal", "fark"…',
  'Sekmenin sağ kenarını sürükleyerek tüm sekmelerin genişliğini değiştirebilirsiniz.',
  'Host, <b>Önizleme</b> sekmesinden kendi bilgisayarındaki web sunucusunu herkese açabilir.',
  'Yeni başlayan biri mi var? <b>Yardım › Kavramlar</b> host, davet, not gibi terimleri tek sayfada anlatır.',
];
function showStartPage() {
  if (typeof activeTab !== 'undefined' && activeTab) {
    // Açık dosyalar dururken Başlarken'i göstermek için hepsini gizlemeden geçici olarak göster.
    document.getElementById('editor-container').style.display = 'none';
  }
  const w = document.getElementById('editor-welcome'); if (w) { w.style.display = 'flex'; w.dataset.forced = activeTab ? '1' : ''; }
  renderStartPage();
}
function hideForcedStartPage() {
  const w = document.getElementById('editor-welcome');
  if (w?.dataset.forced === '1') { w.dataset.forced = ''; w.style.display = 'none'; const ec = document.getElementById('editor-container'); if (ec && activeTab) ec.style.display = 'block'; }
}
function renderStartPage() {
  const box = document.getElementById('start-page'); if (!box) return;
  const st = onboardState();
  const host = typeof myIsHost !== 'undefined' && myIsHost;
  const name = (typeof myName !== 'undefined' && myName) || '';
  const hour = new Date().getHours();
  const hello = hour < 6 ? 'İyi geceler' : hour < 12 ? 'Günaydın' : hour < 18 ? 'İyi günler' : 'İyi akşamlar';
  const steps = [
    ['file', 'Bir dosya açın', 'Soldaki ağaçtan tıklayın ya da <kbd>Ctrl</kbd>+<kbd>P</kbd>.'],
    host ? ['invite', 'Birini davet edin', '<b>Davet et</b> düğmesi adresi ve tek tıklık bağlantıyı verir.'] : ['follow', 'Birini takip edin', 'Üstteki avatara tıklayın, <b>Takip et</b>.'],
    ['chat', 'Sohbete yazın', 'Sağ paneldeki kutuya; <code>dosya.js:12</code> bağlantı olur.'],
    ['note', 'Bir satıra not bırakın', 'Satırdayken <kbd>Ctrl</kbd>+<kbd>G</kbd>; herkes görür, yanıtlayabilir.'],
    ['palette', 'Komut paletini deneyin', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>: her şeyi adıyla bulun.'],
  ];
  const done = steps.filter(s => st[s[0]]).length;
  const allDone = done === steps.length;
  const card = (ic, title, desc, act, kbd, primary) => `<button class="start-card${primary ? ' primary' : ''}" onclick="${act}"><span class="start-card-ic">${icon(ic)}</span><span class="start-card-t">${title}</span><span class="start-card-d">${desc}</span>${kbd ? `<span class="start-card-k">${kbd.split(' ').map(k => `<kbd>${k}</kbd>`).join('')}</span>` : ''}</button>`;
  const tip = TIPS[Math.floor(Date.now() / 86400000 + (st.tipShift || 0)) % TIPS.length];
  box.innerHTML = `
    <div class="start-hero">
      <div class="start-mark">${icon('logo')}</div>
      <div><h1>${hello}${name ? ', <span>' + esc(name) + '</span>' : ''}</h1>
      <p>${host ? 'Bu oturumun sahibisiniz. Bir dosya açın, ardından ekibinizi davet edin; herkes aynı dosyada aynı anda yazar.' : 'Oturuma katıldınız. Host\'un açtığı dosyalarda birlikte yazabilir, sohbet edebilir, not bırakabilirsiniz.'}</p></div>
    </div>
    <div class="start-grid">
      ${card('search', 'Dosyaya git', 'Projede herhangi bir dosyayı adıyla açın', 'openQuickOpen()', 'Ctrl P', true)}
      ${host ? card('link', 'Davet et', 'Adres ya da tek tıklık bağlantı paylaşın', 'openShare()') : card('users', 'Kim nerede?', 'Katılımcıları ve açtıkları dosyaları görün', "toggleRightPanel(true);switchRTab('chat')")}
      ${card('folderOpen', 'Klasör aç', 'Başka bir projeye geçin ya da yanına ekleyin', "showModal('folder-modal');loadWorkspaces()")}
      ${card('command', 'Komut paleti', 'Tema, terminal, fark… her şey burada', 'openCommandPalette()', 'Ctrl Shift P')}
      ${card('download', 'Depo klonla', 'GitHub, GitLab, Gitea adresiyle', "showModal('clone-modal')")}
      ${card('map', 'Tanıtım turu', 'Ekranın bölümlerini 1 dakikada tanıyın', 'startTour()')}
    </div>
    ${st.hideChecklist ? '' : `<div class="start-check${allDone ? ' done' : ''}">
      <div class="start-check-h"><b>${allDone ? 'Hepsi tamam, hazırsınız!' : 'İlk adımlar'}</b><span>${done}/${steps.length}</span>
        <div class="start-progress"><i style="width:${Math.round(done / steps.length * 100)}%"></i></div>
        <button class="icon-btn" data-tip="Listeyi gizle" onclick="hideChecklist()">${icon('x')}</button></div>
      ${steps.map(s => `<div class="start-step${st[s[0]] ? ' ok' : ''}">${icon(st[s[0]] ? 'checkCircle' : 'circle')}<div><b>${s[1]}</b><small>${s[2]}</small></div></div>`).join('')}
    </div>`}
    <div class="start-tip">${icon('bulb')}<span>${tip}</span><button class="icon-btn" data-tip="Sonraki ipucu" onclick="nextTip()">${icon('chevron')}</button></div>
    <div class="start-foot">made by <a href="https://github.com/mrtcnrsln" target="_blank" rel="noopener">mrtcnrsln</a> · <a href="#" onclick="event.preventDefault();showModal('shortcuts-modal')">kısayollar</a> · <a href="#" onclick="event.preventDefault();showModal('glossary-modal')">kavramlar</a></div>`;
}
function hideChecklist() { const s = onboardState(); s.hideChecklist = 1; localStorage.setItem(ONBOARD_KEY, JSON.stringify(s)); renderStartPage(); }
function nextTip() { const s = onboardState(); s.tipShift = (s.tipShift || 0) + 1; localStorage.setItem(ONBOARD_KEY, JSON.stringify(s)); renderStartPage(); }

// ── Tanıtım turu ──────────────────────────────
const TOUR = [
  { el: '#activity-bar', side: 'right', t: 'Sol çubuk', d: 'Dosyalar, arama, git, geçmiş, notlar ve görevler. Bir simgeye tekrar tıklarsanız panel kapanır (<kbd>Ctrl</kbd>+<kbd>B</kbd>).' },
  { el: '#sidebar', side: 'right', t: 'Dosyalar', d: 'Tıklayınca açılır, sağ tıkla yeni dosya, yeniden adlandırma, silme. Dosyanın yanındaki renkli nokta, o dosyada kimin olduğunu gösterir.' },
  { el: '#editors-container', side: 'center', t: 'Birlikte yazdığınız yer', d: 'Herkes aynı dosyada aynı anda yazar; renkli imleçler diğer kişilerdir. Değişiklikler kendiliğinden kaydedilir.' },
  { el: '#cmd-search', side: 'bottom', t: 'Her şey burada', d: 'Dosya adı yazın ya da <b>&gt;</b> ile komut arayın: "tema", "terminal", "fark"… Kısayol: <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>.' },
  { el: '#header-people', side: 'bottom', t: 'Birlikte çalışın', d: '<b>Davet et</b> ile adres ya da tek tıklık bağlantı paylaşın. Bir avatara tıklayınca o kişiyi takip edebilir, sohbette seslenebilirsiniz.' },
  { el: '#right-panel', side: 'left', t: 'Sohbet, terminal, önizleme', d: 'Mesajlaşın, host\'un terminal çıktısını izleyin, paylaşılan web uygulamasını açın. <kbd>Ctrl</kbd>+<kbd>J</kbd> paneli gizler.' },
  { el: '#statusbar', side: 'top', t: 'Durum çubuğu', d: 'Bağlantı, kayıt durumu, dil ve imleç konumu. Öğelere tıklayabilirsiniz; satır/sütuna tıklamak "satıra git"i açar.' },
];
let tourIdx = -1;
function startTour() {
  closeQuickOpen?.();
  document.querySelectorAll('.modal-bg').forEach(m => { if (!m.dataset.sticky) m.style.display = 'none'; });
  toggleSidebar(true); toggleRightPanel(true); toggleFocusMode(false);
  tourIdx = 0; renderTour();
}
function endTour(done) {
  tourIdx = -1;
  document.getElementById('tour')?.remove();
  localStorage.setItem('codev-tour', done ? 'done' : 'skipped');
  if (done) notify('Hazırsınız! Turu Yardım menüsünden tekrar açabilirsiniz.', 'success');
}
function renderTour() {
  let layer = document.getElementById('tour');
  if (!layer) {
    layer = document.createElement('div'); layer.id = 'tour';
    layer.innerHTML = '<div class="tour-spot"></div><div class="tour-card" role="dialog" aria-live="polite"></div>';
    document.body.appendChild(layer);
    layer.addEventListener('mousedown', e => { if (e.target === layer) endTour(false); });
  }
  const step = TOUR[tourIdx]; if (!step) return endTour(true);
  const target = document.querySelector(step.el);
  if (!target || !target.offsetParent) { tourIdx++; return renderTour(); }
  const r = target.getBoundingClientRect(), pad = 6;
  const spot = layer.querySelector('.tour-spot'), card = layer.querySelector('.tour-card');
  Object.assign(spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
  card.innerHTML = `<div class="tour-step">${tourIdx + 1} / ${TOUR.length}</div><h3>${step.t}</h3><p>${step.d}</p>
    <div class="tour-dots">${TOUR.map((_, i) => `<i class="${i === tourIdx ? 'on' : i < tourIdx ? 'past' : ''}"></i>`).join('')}</div>
    <div class="tour-actions"><button class="btn ghost" onclick="endTour(false)">Atla</button><span style="flex:1"></span>
    ${tourIdx ? '<button class="btn" onclick="tourIdx--;renderTour()">Geri</button>' : ''}
    <button class="btn primary" onclick="tourIdx++;renderTour()">${tourIdx === TOUR.length - 1 ? 'Bitir' : 'İleri'}</button></div>`;
  const cw = 320, ch = card.offsetHeight || 190, gap = 14;
  let x, y;
  if (step.side === 'right') { x = r.right + gap; y = r.top + 20; }
  else if (step.side === 'left') { x = r.left - cw - gap; y = r.top + 20; }
  else if (step.side === 'bottom') { x = r.left + r.width / 2 - cw / 2; y = r.bottom + gap; }
  else if (step.side === 'top') { x = r.left + r.width / 2 - cw / 2; y = r.top - ch - gap; }
  else { x = r.left + r.width / 2 - cw / 2; y = r.top + r.height / 2 - ch / 2; }
  card.style.left = Math.max(10, Math.min(x, innerWidth - cw - 10)) + 'px';
  card.style.top = Math.max(10, Math.min(y, innerHeight - ch - 10)) + 'px';
  card.querySelector('.btn.primary')?.focus();
}
window.addEventListener('resize', () => { if (tourIdx >= 0) renderTour(); });
document.addEventListener('keydown', e => {
  if (tourIdx < 0) return;
  if (e.key === 'Escape') { e.stopPropagation(); endTour(false); }
  else if (e.key === 'ArrowRight') { tourIdx++; renderTour(); }
  else if (e.key === 'ArrowLeft' && tourIdx > 0) { tourIdx--; renderTour(); }
}, true);
// İlk girişte bir kez (otomasyonla çalışan testlerde değil).
function maybeAutoTour() {
  if (localStorage.getItem('codev-tour') || navigator.webdriver) return;
  setTimeout(() => { if (tourIdx < 0 && document.getElementById('main-app')?.style.display !== 'none') startTour(); }, 900);
}

// ── Yardım menüsü ─────────────────────────────
function toggleHelpMenu(anchor) {
  let m = document.getElementById('help-menu');
  if (m && m.style.display === 'block') { m.style.display = 'none'; return; }
  if (!m) { m = document.createElement('div'); m.id = 'help-menu'; m.className = 'pop-menu'; m.setAttribute('role', 'menu'); document.body.appendChild(m); }
  const items = [
    ['map', 'Tanıtım turu', 'startTour()'],
    ['rocket', 'Başlarken', 'showStartPage()'],
    ['keyboard', 'Klavye kısayolları', "showModal('shortcuts-modal')", '?'],
    ['book', 'Kavramlar sözlüğü', "showModal('glossary-modal')"],
    ['command', 'Komut paleti', 'openCommandPalette()', 'Ctrl Shift P'],
  ];
  m.innerHTML = items.map(([ic, t, f, k]) => `<div class="ctx-item" role="menuitem" onclick="document.getElementById('help-menu').style.display='none';${f}">${icon(ic)}<span>${t}</span>${k ? `<span class="ctx-kbd">${k.split(' ').map(x => `<kbd>${x}</kbd>`).join('')}</span>` : ''}</div>`).join('');
  m.style.display = 'block';
  const r = anchor.getBoundingClientRect();
  m.style.top = r.bottom + 6 + 'px';
  m.style.left = Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8) + 'px';
}
document.addEventListener('mousedown', e => { const m = document.getElementById('help-menu'); if (m && m.style.display === 'block' && !e.target.closest('#help-menu,#help-btn')) m.style.display = 'none'; });

// ── Katılımcı şeridi ──────────────────────────
// Başlığın altındaki ince çizgi oturumdaki herkesin renginden oluşur.
function updatePresenceRibbon(colors) {
  const rb = document.getElementById('presence-ribbon'); if (!rb) return;
  const cs = (colors || []).filter(Boolean);
  rb.style.background = cs.length > 1 ? `linear-gradient(90deg, ${cs.map((c, i) => `${c} ${Math.round(i / (cs.length - 1) * 100)}%`).join(', ')})` : (cs[0] || 'var(--accent)');
  rb.classList.toggle('multi', cs.length > 1);
}

// ── Boş durumlar ──────────────────────────────
function emptyState(ic, title, text, actions = '') {
  return `<div class="empty-state">${icon(ic)}<b>${title}</b><span>${text}</span>${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div>`;
}

// ── Başlangıç ─────────────────────────────────
hydrateIcons();
// Editörde dosya yokken "Başlarken" görünür; araç çubuğu yalnızca dosya açıkken.
(function watchEditorState() {
  const w = document.getElementById('editor-welcome'); if (!w) return;
  const sync = () => {
    const shown = w.style.display !== 'none';
    document.body.classList.toggle('has-file', !shown);
    if (shown) renderStartPage();
  };
  new MutationObserver(sync).observe(w, { attributes: true, attributeFilter: ['style'] });
  sync();
})();
