const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  theme: 'dark',
  fontSize: 13,
  fontFamily: "'JetBrains Mono', monospace",
  tabSize: 2,
  insertSpaces: true,
  wordWrap: 'off',
  formatOnSave: true,
  minimap: true,
  stickyScroll: true,
  rulers: [],
  snippets: {},        // { trigger: { prefix, body, description } }
  tasks: [],           // { name, command, description }
  lsp: {
    enabled: true,
    languages: []      // override per-language LSP settings
  }
};

// Server-level settings (and secrets) are kept in data/server-config.json,
// never in the project's .codevrc.json, so they cannot end up in git.
const SERVER_KEYS  = ['roomPassword', 'jwtSecret', 'authEnabled', 'allowGuestAccess', 'allowSelfRegister', 'maxUsers', 'sessionTimeout', 'serverName', 'ldap',
  // server edition: own sessions per person (lib/spaces.js)
  'spaceQuota', 'spaceMaxMB', 'spaceCreate', 'sharedWorkspace', 'spaceTerminal',
  // P2P host: ask the host before a guest gets in
  'requireApproval'];
// Runtime-only values: never written to disk.
const RUNTIME_KEYS = ['mode', 'isElectron'];
const DATA_DIR     = (process.env.CODEV_DATA_DIR || path.join(__dirname, '../../data'));

class WorkspaceConfig {
  constructor(workspacePath, dataDir = DATA_DIR) {
    this.workspacePath = workspacePath;
    this.configPath = path.join(workspacePath, '.codevrc.json');
    this.serverPath = path.join(dataDir, 'server-config.json');
    this.config = { ...DEFAULTS };
    this.load();
  }

  static isPersisted(k) { return !k.startsWith('_') && !RUNTIME_KEYS.includes(k); }

  load() {
    let server = {};
    try {
      if (fs.existsSync(this.serverPath)) server = JSON.parse(fs.readFileSync(this.serverPath, 'utf-8'));
    } catch (e) { console.warn('[config] Could not load server-config.json:', e.message); }
    let project = {};
    try {
      if (fs.existsSync(this.configPath)) project = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'));
    } catch (e) { console.warn('[config] Could not load .codevrc.json:', e.message); }
    // Old versions wrote server keys (incl. secrets) into .codevrc.json: take them over once.
    const migrated = SERVER_KEYS.filter(k => project[k] !== undefined && server[k] === undefined);
    migrated.forEach(k => { server[k] = project[k]; });
    const projectClean = {};
    Object.entries(project).forEach(([k, v]) => { if (!SERVER_KEYS.includes(k) && WorkspaceConfig.isPersisted(k)) projectClean[k] = v; });
    this.config = { ...DEFAULTS, ...projectClean, ...server };
    if (migrated.length || Object.keys(projectClean).length !== Object.keys(project).length) {
      console.warn('[config] Moved server settings out of .codevrc.json into data/server-config.json');
      this.save();
    }
  }

  save() {
    try {
      const server = {}, project = {};
      Object.entries(this.config).forEach(([k, v]) => {
        if (!WorkspaceConfig.isPersisted(k) || typeof v === 'function') return;
        if (SERVER_KEYS.includes(k)) server[k] = v;
        else if (JSON.stringify(v) !== JSON.stringify(DEFAULTS[k])) project[k] = v;
      });
      fs.mkdirSync(path.dirname(this.serverPath), { recursive: true });
      fs.writeFileSync(this.serverPath, JSON.stringify(server, null, 2), { encoding: 'utf-8', mode: 0o600 });
      // Only touch the project's .codevrc.json when it exists or there is something to keep in it.
      if (fs.existsSync(this.configPath) || Object.keys(project).length) {
        fs.writeFileSync(this.configPath, JSON.stringify(project, null, 2), 'utf-8');
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  get(key) {
    return key ? this.config[key] : this.config;
  }

  set(key, value) {
    const update = typeof key === 'object' ? key : { [key]: value };
    const persist = Object.keys(update).some(k => WorkspaceConfig.isPersisted(k)
      && JSON.stringify(this.config[k]) !== JSON.stringify(update[k]));
    this.config = { ...this.config, ...update };
    if (persist) this.save();
  }

  // Default snippets by language
  getSnippets(language) {
    const builtins = {
      javascript: [
        { prefix: 'cl',  body: 'console.log($1)',          desc: 'console.log' },
        { prefix: 'cle', body: 'console.error($1)',         desc: 'console.error' },
        { prefix: 'fn',  body: 'function $1($2) {\n\t$3\n}', desc: 'function' },
        { prefix: 'afn', body: 'async function $1($2) {\n\t$3\n}', desc: 'async function' },
        { prefix: 'arr', body: 'const $1 = ($2) => {\n\t$3\n}', desc: 'arrow function' },
        { prefix: 'imp', body: "import $1 from '$2'",      desc: 'import' },
        { prefix: 'imd', body: "import { $1 } from '$2'",  desc: 'import destructure' },
        { prefix: 'us',  body: 'const [$1, set$2] = useState($3)', desc: 'useState' },
        { prefix: 'ue',  body: 'useEffect(() => {\n\t$1\n}, [$2])', desc: 'useEffect' },
        { prefix: 'try', body: 'try {\n\t$1\n} catch (e) {\n\tconsole.error(e)\n}', desc: 'try/catch' },
      ],
      typescript: [
        { prefix: 'int', body: 'interface $1 {\n\t$2\n}', desc: 'interface' },
        { prefix: 'typ', body: 'type $1 = $2',             desc: 'type alias' },
        { prefix: 'en',  body: 'enum $1 {\n\t$2\n}',       desc: 'enum' },
      ],
      python: [
        { prefix: 'def', body: 'def $1($2):\n\t$3',        desc: 'function' },
        { prefix: 'cls', body: 'class $1:\n\tdef __init__(self):\n\t\t$2', desc: 'class' },
        { prefix: 'pr',  body: 'print($1)',                 desc: 'print' },
        { prefix: 'imp', body: 'import $1',                 desc: 'import' },
        { prefix: 'fr',  body: 'from $1 import $2',         desc: 'from import' },
        { prefix: 'try', body: 'try:\n\t$1\nexcept Exception as e:\n\t$2', desc: 'try/except' },
      ],
      html: [
        { prefix: '!',   body: '<!DOCTYPE html>\n<html lang="en">\n<head>\n\t<meta charset="UTF-8">\n\t<meta name="viewport" content="width=device-width, initial-scale=1.0">\n\t<title>$1</title>\n</head>\n<body>\n\t$2\n</body>\n</html>', desc: 'HTML5 boilerplate' },
        { prefix: 'div', body: '<div class="$1">$2</div>', desc: 'div' },
        { prefix: 'inp', body: '<input type="$1" name="$2" placeholder="$3">', desc: 'input' },
      ],
      css: [
        { prefix: 'flex', body: 'display: flex;\nalign-items: $1;\njustify-content: $2;', desc: 'flexbox' },
        { prefix: 'grid', body: 'display: grid;\ngrid-template-columns: $1;', desc: 'grid' },
        { prefix: 'med',  body: '@media (max-width: $1px) {\n\t$2\n}', desc: 'media query' },
      ],
    };

    const langSnippets = builtins[language] || [];
    const customSnippets = Object.entries(this.config.snippets || {})
      .filter(([, v]) => !v.language || v.language === language)
      .map(([k, v]) => ({ prefix: k, body: v.body, desc: v.description }));

    return [...langSnippets, ...customSnippets];
  }
}

module.exports = WorkspaceConfig;
