// Syntax check of all project JavaScript (node --check), no git needed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [];
const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'vendor') walk(p); }
  else if (/\.m?js$/.test(e.name)) files.push(p);
});
['server', 'electron', 'scripts', 'client/src', 'test'].forEach(d => walk(path.join(root, d)));
files.push(path.join(root, 'client/public/app.js'));
files.push(path.join(root, 'client/public/lsp.js'));
let bad = 0;
for (const f of files) {
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
  catch (e) { bad++; console.error(String(e.stderr || e.message)); }
}
console.log(`${files.length - bad}/${files.length} files OK`);
process.exit(bad ? 1 : 0);
