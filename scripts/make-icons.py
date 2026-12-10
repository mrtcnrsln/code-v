"""Generates electron/icon.png (1024), icon.ico (16-256), icon.icns and
electron/icons/NxN.png (16-512, Linux), plus
electron/tray.png (32) and tray@2x.png. Run: python3 scripts/make-icons.py (needs Pillow)."""
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'electron')
S = 1024
BG_TOP, BG_BOT = (24, 29, 42), (13, 15, 20)
ACCENT = (91, 138, 245)
ACCENT2 = (167, 139, 250)

def base(size=S):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    # vertical gradient inside a rounded square (macOS-like margins)
    m = int(size * 0.08); r = int(size * 0.2)
    grad = Image.new('RGBA', (size, size))
    gd = ImageDraw.Draw(grad)
    for y in range(size):
        t = y / size
        gd.line([(0, y), (size, y)], fill=tuple(int(BG_TOP[i] * (1 - t) + BG_BOT[i] * t) for i in range(3)) + (255,))
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([m, m, size - m, size - m], r, fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([m, m, size - m, size - m], r, outline=(47, 58, 80, 255), width=max(2, size // 128))
    # "< V >": brackets in muted accent, V in accent with a second-colour stroke (two cursors)
    w = max(3, int(size * 0.055))
    cy = size * 0.5
    lx, rx = size * 0.24, size * 0.76
    d.line([(lx + size * 0.09, cy - size * 0.15), (lx, cy), (lx + size * 0.09, cy + size * 0.15)], fill=ACCENT + (150,), width=w, joint='curve')
    d.line([(rx - size * 0.09, cy - size * 0.15), (rx, cy), (rx - size * 0.09, cy + size * 0.15)], fill=ACCENT + (150,), width=w, joint='curve')
    vt, vb = cy - size * 0.17, cy + size * 0.19
    d.line([(size * 0.39, vt), (size * 0.5, vb)], fill=ACCENT + (255,), width=int(w * 1.25))
    d.line([(size * 0.5, vb), (size * 0.61, vt)], fill=ACCENT2 + (255,), width=int(w * 1.25))
    for x, c in ((size * 0.39, ACCENT), (size * 0.61, ACCENT2)):
        rr = w * 0.62
        d.ellipse([x - rr, vt - rr, x + rr, vt + rr], fill=c + (255,))
    rr = w * 0.62
    d.ellipse([size * 0.5 - rr, vb - rr, size * 0.5 + rr, vb + rr], fill=ACCENT + (255,))
    return img

def tray(size):
    # simple monochrome-friendly glyph for the tray / menu bar
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    w = max(2, size // 8)
    d.line([(size * 0.2, size * 0.22), (size * 0.5, size * 0.8), (size * 0.8, size * 0.22)], fill=ACCENT + (255,), width=w, joint='curve')
    return img

big = base()
big.save(os.path.join(OUT, 'icon.png'))
big.save(os.path.join(OUT, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
big.save(os.path.join(OUT, 'icon.icns'))
# Linux: hicolor sizes (16..512). A single 1024 px icon is not found by the
# desktop (hicolor has no 1024x1024 folder), which showed a blank cog icon.
ICONS = os.path.join(OUT, 'icons')
os.makedirs(ICONS, exist_ok=True)
for n in (16, 24, 32, 48, 64, 128, 256, 512):
    big.resize((n, n), Image.LANCZOS).save(os.path.join(ICONS, f'{n}x{n}.png'))
tray(32).save(os.path.join(OUT, 'tray.png'))
tray(64).save(os.path.join(OUT, 'tray@2x.png'))
print('icons written to', os.path.normpath(OUT))
