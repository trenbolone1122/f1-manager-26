#!/usr/bin/env python3
# Owner: fm_asset_curator. Builds the Gucci Racing team logo files (team logo keys 'alpine-gucci' and 'alpine-gucci-mark').
#
# No official vector file of the Gucci Racing logo has been published, so these files are a vector recreation.
# Every number below was fitted by least squares to official artwork:
#   - the trademark drawing of US application 99851482 (Gucci America, Inc., filed 28 May 2026),
#     https://tsdr.uspto.gov/img/99851482/large : interlocking G, word RACING, their sizes, spacing and stroke weights;
#     The word RACING was fitted to that drawing and to the drawing of US application 99851477 (GUCCI over RACING,
#     https://tsdr.uspto.gov/img/99851477/large) together; the two agree;
#   - Gucci's launch photo of the car cover, https://x.com/gucci/status/2059640651856454003 :
#     corner radii and curve exponents of the letters R, C and G, which the 260 px drawings are too small to show.
# Coordinates named "tm" are pixels of that 260 px drawing. Letter units: cap height 100, y down.
#
# Run: python3 dev/fm_asset_curator-gucci-racing.py   (needs numpy, shapely and pillow; the PNG twins need @resvg/resvg-js in /tmp/fmac)
#      python3 dev/fm_asset_curator-optimize.py --only alpine-gucci,alpine-gucci-color
import os, subprocess
import numpy as np
from shapely.geometry import Polygon, box
from shapely.ops import unary_union
from shapely import affinity

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'logos', 'teams')
GOLD = '#C8A064'   # flat gold: the median of the gold print in the launch photos, also the team's UI colour
P = np.pi

# ---- interlocking G (tm pixels) ----------------------------------------------------------------
GG = dict(x0=135.866, cy=99.798, d=30.427, r=72.3, t=18.667, ycut=72.302, yb1=99.507, yb2=116.751, g=2.637)

def circle(cx, cy, r, n=1440):
    a = np.linspace(0, 2 * P, n, endpoint=False)
    return Polygon(np.c_[cx + r * np.cos(a), cy + r * np.sin(a)])

def one_g(side):
    q = GG
    cx = q['x0'] - side * q['d']
    outer = circle(cx, q['cy'], q['r']); inner = circle(cx, q['cy'], q['r'] - q['t'])
    far = cx + side * 400
    opening = box(min(cx, far), q['ycut'], max(cx, far), q['yb1'])            # the mouth of the G, on its inner side
    a, b = q['x0'] + side * q['g'], far
    bar = box(min(a, b), q['yb1'], max(a, b), q['yb2']).intersection(outer)   # crossbar, from the centre gap to the ring
    return outer.difference(inner).difference(opening).union(bar)

def gg_geom():
    return unary_union([one_g(1), one_g(-1)])

# ---- RACING (letter units) ---------------------------------------------------------------------
L = dict(
    sv=19.782, sh=16.763, t_oy=190.285,
    xR=0, WR=133.731, R_vb=66.879, R_rxo=32.373, R_ryo=33.411, R_svb=22.07, R_rxi=15.171, R_ryi=13.038, R_xl1=66.617, R_lw=25.704, R_wl=133.731,
    xA=197.597, WA=161.686, A_at=22.264, A_lw=22.655, A_cb1=62.015, A_cb2=76.864,
    xC=419.258, WC=137.468, C_ax=73.983, C_axr=83.953, C_os=0.497, C_no=2.755, C_cxi=78.594, C_axi=59.462, C_axir=57.958, C_ayi=34.073, C_ni=3.256, C_sl=10.279,
    xI=634.102, WI=19.565,
    xN=733.474, WN=139.675, N_dn=24.375,
    xG=952.132, WG=137.877, G_wt=138.175, G_gb1=49.157,
)

def asq(cx, cy, axl, axr, ay, n, t0=0.0, t1=2 * P, k=1440):
    """Superellipse with separate left and right half widths."""
    t = np.linspace(t0, t1, k, endpoint=False); c = np.cos(t); s = np.sin(t)
    ax = np.where(c >= 0, axr, axl)
    return np.c_[cx + ax * np.sign(c) * np.abs(c) ** (2 / n), cy + ay * np.sign(s) * np.abs(s) ** (2 / n)]

def arc(cx, cy, rx, ry, t0, t1, k=90):
    t = np.linspace(t0, t1, k)
    return np.c_[cx + rx * np.cos(t), cy + ry * np.sin(t)]

def poly(pts): return Polygon(np.asarray(pts, float)).buffer(0)

def terminal(W, sl, v0=-30.0, v1=130.0):
    """Everything right of a terminal that leans back by sl from the outer edge to the middle."""
    vs = np.array([v0, 0, 50, 100, v1], float)
    xs = W - sl * (50 - np.abs(np.clip(vs, 0, 100) - 50)) / 50
    return poly(np.r_[np.c_[xs, vs], [[W + 400, v1], [W + 400, v0]]])

def letter_R(p):
    W, sv, sh, vb = p['WR'], p['sv'], p['sh'], p['R_vb']
    o = [[0, 0]] + list(arc(W - p['R_rxo'], p['R_ryo'], p['R_rxo'], p['R_ryo'], -P / 2, 0)) \
        + list(arc(W - p['R_rxo'], vb - p['R_ryo'], p['R_rxo'], p['R_ryo'], 0, P / 2)) \
        + [[p['R_xl1'] + p['R_lw'], vb], [p['R_wl'], 100], [p['R_wl'] - p['R_lw'], 100], [p['R_xl1'], vb], [sv, vb], [sv, 100], [0, 100]]
    xi = W - p['R_svb'] - p['R_rxi']
    c = [[sv, sh]] + list(arc(xi, sh + p['R_ryi'], p['R_rxi'], p['R_ryi'], -P / 2, 0)) \
        + list(arc(xi, vb - sh - p['R_ryi'], p['R_rxi'], p['R_ryi'], 0, P / 2)) + [[sv, vb - sh]]
    return poly(o).difference(poly(c))

def letter_A(p):
    W, at, lw, cb1, cb2 = p['WA'], p['A_at'], p['A_lw'], p['A_cb1'], p['A_cb2']
    k = W / 2 - at / 2
    xl = lambda v: lw + k * (100 - v) / 100
    xr = lambda v: W - lw - k * (100 - v) / 100
    va = 100 - 100 * (W / 2 - lw) / k
    out = poly([[0, 100], [k, 0], [W - k, 0], [W, 100]])
    tri = poly([[W / 2, va], [xr(cb1), cb1], [xl(cb1), cb1]])
    bot = poly([[xl(cb2), cb2], [xr(cb2), cb2], [xr(101), 101], [xl(101), 101]])
    return out.difference(tri).difference(bot)

def bowl(p):
    out = poly(asq(p['C_ax'], 50, p['C_ax'], p['C_axr'], 50 + p['C_os'], p['C_no']))
    inn = poly(asq(p['C_cxi'], 50, p['C_axi'], p['C_axir'], p['C_ayi'], p['C_ni']))
    return out, inn

def letter_C(p):
    out, inn = bowl(p)
    return out.difference(inn).difference(terminal(p['WC'], p['C_sl']))

def letter_G(p):
    W, sv, gb1 = p['WG'], p['sv'], p['G_gb1']
    out, inn = bowl(p)
    ring = out.difference(inn)
    upper = ring.intersection(box(-10, -30, W, gb1)).difference(terminal(p['G_wt'], p['C_sl']))
    lower = ring.intersection(box(-10, gb1, W, 140))
    stem = box(W - sv, gb1, W, 140).intersection(out)        # the upright that closes the lower right of the G
    return unary_union([upper, lower, stem])

def letter_I(p): return box(0, 0, p['WI'], 100)

def letter_N(p):
    W, sv, dn = p['WN'], p['sv'], p['N_dn']
    return unary_union([box(0, 0, sv, 100), box(W - sv, 0, W, 100), poly([[0, 0], [dn, 0], [W, 100], [W - dn, 100]])])

def racing_geom():
    p = L
    parts = [(p['xR'], letter_R(p)), (p['xA'], letter_A(p)), (p['xC'], letter_C(p)), (p['xI'], letter_I(p)), (p['xN'], letter_N(p)), (p['xG'], letter_G(p))]
    return unary_union([affinity.translate(g, x, 0) for x, g in parts])

# ---- polyline to Bezier path -------------------------------------------------------------------
def _fit(pts, t1, t2, tol, out):
    n = len(pts)
    if n == 2:
        d = np.linalg.norm(pts[1] - pts[0]) / 3; out.append((pts[0] + t1 * d, pts[1] + t2 * d, pts[1])); return
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]; u = d / d[-1]; k = n // 2
    for _ in range(4):
        b0 = (1 - u) ** 3; b1 = 3 * u * (1 - u) ** 2; b2 = 3 * u * u * (1 - u); b3 = u ** 3
        A1 = t1[None, :] * b1[:, None]; A2 = t2[None, :] * b2[:, None]
        C = np.array([[(A1 * A1).sum(), (A1 * A2).sum()], [(A1 * A2).sum(), (A2 * A2).sum()]])
        tmp = pts - (pts[0][None, :] * (b0 + b1)[:, None] + pts[-1][None, :] * (b2 + b3)[:, None])
        X = np.array([(A1 * tmp).sum(), (A2 * tmp).sum()]); seg = d[-1]
        if abs(np.linalg.det(C)) < 1e-12: a1 = a2 = seg / 3
        else:
            a1, a2 = np.linalg.solve(C, X)
            if a1 < 1e-6 * seg or a2 < 1e-6 * seg: a1 = a2 = seg / 3
        c1 = pts[0] + t1 * a1; c2 = pts[-1] + t2 * a2
        B = b0[:, None] * pts[0] + b1[:, None] * c1 + b2[:, None] * c2 + b3[:, None] * pts[-1]
        err = np.linalg.norm(B - pts, axis=1); k = int(err.argmax())
        if err[k] < tol: out.append((c1, c2, pts[-1])); return
        dB = 3 * ((1 - u) ** 2)[:, None] * (c1 - pts[0]) + 6 * ((1 - u) * u)[:, None] * (c2 - c1) + 3 * (u * u)[:, None] * (pts[-1] - c2)
        ddB = 6 * (1 - u)[:, None] * (c2 - 2 * c1 + pts[0]) + 6 * u[:, None] * (pts[-1] - 2 * c2 + c1)
        num = ((B - pts) * dB).sum(1); den = (dB * dB).sum(1) + ((B - pts) * ddB).sum(1)
        u = np.clip(u - np.where(np.abs(den) > 1e-12, num / den, 0), 0, 1); u[0] = 0; u[-1] = 1
    k = max(1, min(n - 2, k))
    tc = pts[k - 1] - pts[k + 1]; tc = tc / np.linalg.norm(tc)
    _fit(pts[:k + 1], t1, tc, tol, out); _fit(pts[k:], -tc, t2, tol, out)

def _num(v): 
    s = ('%.2f' % v).rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s

def ring_path(ring, tol=0.03, corner_deg=10.0):
    Q = np.asarray(ring, float)
    if np.allclose(Q[0], Q[-1]): Q = Q[:-1]
    keep = np.linalg.norm(np.roll(Q, -1, 0) - Q, axis=1) > 1e-7; Q = Q[keep]; n = len(Q)
    seg = np.roll(Q, -1, 0) - Q; ln = np.linalg.norm(seg, axis=1); d = seg / ln[:, None]
    din = np.roll(d, 1, 0); lin = np.roll(ln, 1)
    ang = np.degrees(np.arccos(np.clip((din * d).sum(1), -1, 1)))
    # a vertex starts a new run at a visible corner, or where a straight edge meets a finely sampled curve
    corner = (ang > corner_deg) | (np.maximum(ln, lin) > 4 * np.minimum(ln, lin))
    if not corner.any(): corner[[0, n // 4, n // 2, 3 * n // 4]] = True
    i0 = int(np.argmax(corner)); idx = [(i0 + k) % n for k in range(n)]
    Q = Q[idx]; corner = corner[idx]
    cs = [i for i in range(n) if corner[i]] + [n]
    out = ['M' + _num(Q[0][0]) + ' ' + _num(Q[0][1])]
    for a, b in zip(cs[:-1], cs[1:]):
        run = np.vstack([Q[a:b], Q[b % n][None, :]])
        if len(run) == 2: out.append('L' + _num(run[1][0]) + ' ' + _num(run[1][1])); continue
        t1 = run[1] - run[0]; t1 /= np.linalg.norm(t1); t2 = run[-2] - run[-1]; t2 /= np.linalg.norm(t2)
        o = []; _fit(run, t1, t2, tol, o)
        out += ['C' + ' '.join(_num(v) for v in (*c1, *c2, *e)) for c1, c2, e in o]
    return ''.join(out) + 'Z'

def geom_path(g):
    polys = list(g.geoms) if g.geom_type == 'MultiPolygon' else [g]
    polys.sort(key=lambda q: (round(q.bounds[1] / 50), q.bounds[0]))
    s = ''
    for q in polys:
        s += ring_path(np.array(q.exterior.coords))
        for h in q.interiors: s += ring_path(np.array(h.coords))
    return s

# ---- lay out and write -------------------------------------------------------------------------
def build():
    gg = gg_geom()
    x0, y0, x1, y1 = gg.bounds
    S = 1000.0; k = S / (x1 - x0)                                # the interlocking G is 1000 wide
    word = racing_geom(); wx0, wy0, wx1, wy1 = word.bounds
    ts = 0.1545214                                               # tm pixels per letter unit (fitted)
    word = affinity.scale(word, ts, ts, origin=(0, 0))
    wx0, wy0, wx1, wy1 = word.bounds
    # the word sits centred under the G (the drawing has it 0.2 px left of centre, 0.1 percent of the width), cap line at the fitted height
    word = affinity.translate(word, GG['x0'] - (wx0 + wx1) / 2, L['t_oy'])
    def place(g, top, height):
        g = affinity.translate(g, -x0, -top)
        g = affinity.scale(g, k, k, origin=(0, 0))
        return affinity.translate(g, 0, (S - height * k) / 2)   # square canvas, artwork centred, full width
    lock = unary_union([gg, word]); lb = lock.bounds
    lock_p = geom_path(place(lock, lb[1], lb[3] - lb[1]))
    mark_p = geom_path(place(gg, y0, y1 - y0))
    info = dict(lockup_aspect=(lb[2] - lb[0]) / (lb[3] - lb[1]), mark_aspect=(x1 - x0) / (y1 - y0),
                g_share=(y1 - y0) / (lb[3] - lb[1]), word_width=(word.bounds[2] - word.bounds[0]) / (x1 - x0),
                gap=(word.bounds[1] - y1) / (lb[3] - lb[1]), cap=(word.bounds[3] - word.bounds[1]) / (lb[3] - lb[1]))
    return lock_p, mark_p, info

def svg(path, fill, title):
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 1000 1000">'
            f'<title>{title}</title><path fill="{fill}" fill-rule="evenodd" d="{path}"/></svg>\n')

if __name__ == '__main__':
    lock_p, mark_p, info = build()
    files = {
        'alpine-gucci-color.svg': svg(lock_p, GOLD, 'Gucci Racing'),
        'alpine-gucci.svg': svg(lock_p, GOLD, 'Gucci Racing'),
        'alpine-gucci-white.svg': svg(lock_p, '#ffffff', 'Gucci Racing'),
        'alpine-gucci-mark-color.svg': svg(mark_p, GOLD, 'Gucci Racing interlocking G'),
        'alpine-gucci-mark.svg': svg(mark_p, GOLD, 'Gucci Racing interlocking G'),
        'alpine-gucci-mark-white.svg': svg(mark_p, '#ffffff', 'Gucci Racing interlocking G'),
    }
    for name, text in files.items():
        with open(os.path.join(OUT, name), 'w') as f: f.write(text)
        print(name, len(text), 'bytes')
    # 1024 px square transparent PNG twins, same renderer as the sponsor pipeline (@resvg/resvg-js, npm i in /tmp/fmac)
    js = ("const {createRequire}=require('node:module');const {Resvg}=createRequire('/tmp/fmac/')('@resvg/resvg-js');const fs=require('fs');"
          "for(const f of process.argv.slice(1)){const r=new Resvg(fs.readFileSync(f,'utf8'),{fitTo:{mode:'width',value:1024},font:{loadSystemFonts:false}});"
          "fs.writeFileSync(f.replace(/\\.svg$/,'.png'),r.render().asPng());}")
    subprocess.run(['node', '-e', js] + [os.path.join(OUT, n) for n in files], check=True)
    # every pixel gets the exact ink colour and keeps only its coverage as alpha, so edges carry no off-colour fringe
    from PIL import Image
    for name, text in files.items():
        p = os.path.join(OUT, name[:-4] + '.png'); ink = '#ffffff' if 'white' in name else GOLD
        a = Image.open(p).convert('RGBA').getchannel('A')
        im = Image.new('RGBA', a.size, tuple(int(ink[i:i + 2], 16) for i in (1, 3, 5)) + (0,)); im.putalpha(a); im.save(p)
    print('png twins written; then run: python3 dev/fm_asset_curator-optimize.py --only alpine-gucci,alpine-gucci-color')
    print({k: round(v, 4) for k, v in info.items()})
