# Recompresses the logo PNG files and enforces the size budget. Owner: fm_asset_curator.
# Run after the build and raster steps, in batches:  python3 dev/fm_asset_curator-optimize.py <from> <count>
#   or for named files:                              python3 dev/fm_asset_curator-optimize.py --only zyn,ibm
# Needs: pip install pyoxipng imagequant pillow numpy
# Rules, per file under assets/logos:
#   1. Long side: at most 512 px for display rasters (*.ui.png), at most 1024 px for everything else. Larger files are
#      scaled down (premultiplied alpha, Lanczos).
#   2. Lossless recompression with oxipng. The decoded pixels are compared with the original; on any difference the
#      original file is kept.
#   3. A file still over its budget (200 KB, or 64 KB for *.ui.png) is reduced to a 256-colour palette with libimagequant (dithered), then recompressed.
#      If that is still over the budget it is scaled down in steps of 15 percent.
# Safe to run again: an optimised file comes out the same.
import glob, io, os, sys
import numpy as np
from PIL import Image
import oxipng, imagequant
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUDGET = 200_000; BUDGET_UI = 64_000
files = sorted(glob.glob(os.path.join(ROOT, 'assets/logos/**/*.png'), recursive=True))
args = sys.argv[1:]
if args and args[0] == '--only':
    names = set(args[1].split(','))
    def brand(f):
        b = os.path.basename(f).replace('.ui.png', '').replace('.png', '')
        for suf in ('-white', '-black', '-reversed'):
            if b.endswith(suf): b = b[:-len(suf)]
        return b
    files = [f for f in files if brand(f) in names or brand(f).split('-mark')[0] in names]
elif args:
    a, n = int(args[0]), int(args[1]) if len(args) > 1 else 200
    files = files[a:a + n]
def enc(im):
    b = io.BytesIO(); im.save(b, 'PNG'); return b.getvalue()
def ox(b): return oxipng.optimize_from_memory(b, level=3, strip=oxipng.StripChunks.safe())
def rgba(b): return np.array(Image.open(io.BytesIO(b)).convert('RGBA'))
def fit(im, cap):
    k = cap / max(im.size)
    return im.convert('RGBa').resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS).convert('RGBA')
def psnr(x, y):
    px = x[:, :, :3].astype(np.float64) * (x[:, :, 3:4] / 255.0); py = y[:, :, :3].astype(np.float64) * (y[:, :, 3:4] / 255.0)
    mse = (np.mean((px - py) ** 2) * 3 + np.mean((x[:, :, 3].astype(np.float64) - y[:, :, 3]) ** 2)) / 4
    return 99.0 if mse == 0 else 10 * np.log10(255 ** 2 / mse)
tb = ta = 0; notes = []
for f in files:
    raw = open(f, 'rb').read(); tb += len(raw); rel = os.path.relpath(f, ROOT)
    im = Image.open(io.BytesIO(raw)).convert('RGBA'); cap = 512 if f.endswith('.ui.png') else 1024
    out = raw; note = ''
    if max(im.size) > cap:
        im2 = fit(im, cap); note = f'resized {im.size[0]}x{im.size[1]} -> {im2.size[0]}x{im2.size[1]}'; im = im2; out = enc(im)
    ref = np.array(im)
    o = ox(out)
    if np.array_equal(rgba(o), ref): out = o if len(o) < len(out) or note else out
    else: notes.append(f'WARN {rel}: lossless check failed, kept as is')
    budget = BUDGET_UI if f.endswith('.ui.png') else BUDGET
    while len(out) > budget:
        q = imagequant.quantize_pil_image(im, dithering_level=1.0, max_colors=256, min_quality=0, max_quality=100)
        qb = ox(enc(q)); note += f' palette256 psnr {psnr(np.array(q.convert("RGBA")), np.array(im)):.1f} dB'
        if len(qb) <= budget: out = qb; break
        im = fit(im, max(im.size) * 0.85); note += f' scaled to {im.size[0]}x{im.size[1]}'; out = ox(enc(im))
    if out is not raw and (len(out) < len(raw) or note):
        open(f, 'wb').write(out)
    else: out = raw
    ta += len(out)
    if note: notes.append(f'{rel}: {note.strip()}  {len(raw)} -> {len(out)} bytes')
for n in notes: print(n)
print(f'files {len(files)}  before {tb}  after {ta}  saved {tb - ta} ({(100 * (tb - ta) / tb if tb else 0):.1f}%)')
