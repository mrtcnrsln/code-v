// 3.2.3: Linux packages must carry the CodeV icon in sizes the desktop finds.
// The 3.2.2 .deb shipped only a 1024x1024 icon; hicolor has no such folder,
// so GNOME showed a blank cog. Also: the running window must match the
// launcher entry (desktopName -> app_id / WM_CLASS "codev").
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const pngSize = f => { const b = fs.readFileSync(f); assert.equal(b.toString('ascii', 1, 4), 'PNG', f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('linux icons: 16..512 px set, wired into the build', () => {
  const dir = path.join(ROOT, pkg.build.linux.icon);
  assert.ok(fs.statSync(dir).isDirectory(), 'linux.icon is a folder of NxN.png');
  for (const n of [16, 24, 32, 48, 64, 128, 256, 512]) assert.deepEqual(pngSize(path.join(dir, `${n}x${n}.png`)), [n, n]);
  assert.ok(!fs.existsSync(path.join(dir, '1024x1024.png')), 'no 1024 entry (not in hicolor)');
});

test('linux desktop entry matches the running window', () => {
  assert.equal(pkg.desktopName, 'codev.desktop');
  assert.equal(pkg.build.linux.syncDesktopName, true);
  assert.equal(pkg.build.linux.executableName, 'codev');
  for (const k of ['afterInstall', 'afterRemove']) {
    const s = fs.readFileSync(path.join(ROOT, pkg.build.deb[k]), 'utf8');
    assert.match(s, /gtk-update-icon-cache/, k + ' refreshes the icon cache');
    assert.match(s, /\$\{executable\}/, k + ' keeps the electron-builder template');
  }
});
