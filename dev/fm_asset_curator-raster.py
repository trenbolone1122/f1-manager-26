# Raster-only logos (no official vector found): tight crop, single-colour white and black from the alpha channel,
# manifest rows marked raster. Owner: fm_asset_curator. Run: python3 dev/fm_asset_curator-raster.py
# Two sizes per variant, like the vector brands (display file plus PNG twin):
#   <id>.ui.png   display file, at most 512 px on the long side (what BRAND_LOGO points at, what <img> loads)
#   <id>.png      texture twin for the car painter, at most 1024 px on the long side
# Run python3 dev/fm_asset_curator-optimize.py afterwards (lossless recompression, size budget).
# Named sources only: python3 dev/fm_asset_curator-raster.py porsche-mark zyn
# Raster compact mark: <id>-mark.png beside a vector <id>.svg (no official vector of the emblem, for example the Porsche crest).
# It becomes the mark of <id> in the manifest (<id>-mark.ui.png plus the twin <id>-mark.png, never enlarged). With
# "keepColor" on "<id>-mark" in the overrides the mark is a full-colour crest: no single-colour files are made, and the
# white and black slots point at the colour file. Run it after the build step for <id>, which resets the manifest row.
import json, os, glob, sys
from PIL import Image
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'dev/fm_asset_curator-src'); OUT = os.path.join(ROOT, 'assets/logos/sponsors')
MAN = os.path.join(ROOT, 'dev/fm_asset_curator-manifest.json')
man = json.load(open(MAN))
ov = json.load(open(os.path.join(ROOT, 'dev/fm_asset_curator-overrides.json'))) if os.path.exists(os.path.join(ROOT, 'dev/fm_asset_curator-overrides.json')) else {}
TEX, UI = 1024, 512
def fit(im, cap):
    # downscale with premultiplied alpha so the edges do not pick up the colour of transparent pixels
    if max(im.size) <= cap: return im
    k = cap / max(im.size)
    return im.convert('RGBa').resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS).convert('RGBA')
def lin(u):
    u = u / 255.0
    return u / 12.92 if u <= 0.04045 else ((u + 0.055) / 1.055) ** 2.4
def lum(c): return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
def contrast(a, b):
    la, lb = lum(a), lum(b); return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
ONLY = set(sys.argv[1:])
def raster_mark(f, id):
    base = id[:-5]
    if base not in man: print('SKIP', id, '(build', base, 'first)'); return
    im = Image.open(f).convert('RGBA'); a = np.array(im)
    ys, xs = np.where(a[:, :, 3] > 10)
    im = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    w, h = im.size
    keep = bool(ov.get(id, {}).get('keepColor'))
    for cap, ext in ((TEX, '.png'), (UI, '.ui.png')):
        t = fit(im, cap); ta = np.array(t)
        t.save(os.path.join(OUT, id + ext), optimize=True)
        if keep: continue
        for name, col in (('white', (255, 255, 255)), ('black', (17, 17, 17))):
            m = np.zeros_like(ta); m[:, :, 0], m[:, :, 1], m[:, :, 2] = col; m[:, :, 3] = ta[:, :, 3]
            Image.fromarray(m).save(os.path.join(OUT, f'{id}-{name}{ext}'), optimize=True)
    e = man[base]
    e['files'].update({'mark': id + '.ui.png', 'markWhite': id + ('.ui.png' if keep else '-white.ui.png'), 'markBlack': id + ('.ui.png' if keep else '-black.ui.png')})
    e['markAspect'] = round(w / h, 4)
    mo = ov.get(id, {})
    e['markOnDark'] = mo.get('onDark', 'color' if keep else 'white'); e['markOnLight'] = mo.get('onLight', 'color' if keep else 'black')
    e['flags'] = sorted(set(e.get('flags', [])) | {'rastermark'})
    print(id, 'mark of', base, w, h, e['markAspect'], 'keepColor' if keep else 'mono variants')
for f in sorted(glob.glob(SRC + '/*.png')):
    id = os.path.basename(f)[:-4]
    if ONLY and id not in ONLY: continue
    if id.endswith('-mark') and os.path.exists(os.path.join(SRC, id[:-5] + '.svg')) and not os.path.exists(os.path.join(SRC, id + '.svg')):
        raster_mark(f, id); continue
    if id.endswith('-white') or id.endswith('-reversed') or os.path.exists(os.path.join(SRC, id + '.svg')): continue
    im = Image.open(f).convert('RGBA'); a = np.array(im)
    ys, xs = np.where(a[:, :, 3] > 10)
    im = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)); a = np.array(im)
    w, h = im.size
    flags = ['raster'] + (['lowres'] if w < 1000 and h < 1000 else [])
    for cap, ext in ((TEX, '.png'), (UI, '.ui.png')):
        t = fit(im, cap); ta = np.array(t)
        t.save(os.path.join(OUT, id + ext), optimize=True)
        for name, col in (('white', (255, 255, 255)), ('black', (17, 17, 17))):
            m = np.zeros_like(ta); m[:, :, 0], m[:, :, 1], m[:, :, 2] = col; m[:, :, 3] = ta[:, :, 3]
            Image.fromarray(m).save(os.path.join(OUT, f'{id}-{name}{ext}'), optimize=True)
    op = a[a[:, :, 3] >= 250][:, :3]
    q = (op // 24) * 24 + 12
    cols, counts = np.unique(q.reshape(-1, 3), axis=0, return_counts=True)
    order = np.argsort(-counts)[:4]; tot = counts.sum()
    inks = [['#%02x%02x%02x' % tuple(int(v) for v in cols[i]), round(float(counts[i]) / tot, 2)] for i in order if counts[i] / tot > 0.05]
    reads = lambda s, mn: sum(wt for hx, wt in inks if contrast([int(hx[i:i+2], 16) for i in (1, 3, 5)], s) >= mn) / max(1e-6, sum(wt for _, wt in inks))
    e = {'id': id, 'files': {'color': id + '.ui.png', 'white': id + '-white.ui.png', 'black': id + '-black.ui.png'}, 'aspect': round(w / h, 4), 'markAspect': None, 'mode': 'flat',
         'onDark': 'color' if reads((21, 21, 30), 2.4) >= 0.8 else 'white', 'onLight': 'color' if reads((255, 255, 255), 2.0) >= 0.8 else 'black',
         'inks': inks, 'knocks': [], 'single': len(inks) <= 1, 'flags': flags, 'raster': True}
    for k in ('onDark', 'onLight', 'plate', 'keepColor'):
        if k in ov.get(id, {}): e[k] = ov[id][k]
    man[id] = e
    print(id, w, h, e['onDark'], e['onLight'], inks, flags)
json.dump(dict(sorted(man.items())), open(MAN, 'w'), indent=1)
