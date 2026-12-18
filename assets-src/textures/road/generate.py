#!/usr/bin/env python3
"""
Procedural tileable PBR road & trackside texture generator.
Outputs power-of-two maps to assets/textures/road/ (original procedural work).

Run from project root:
    python3 assets-src/textures/road/generate.py
"""
import os
import time
import math
import numpy as np
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter
from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'assets', 'textures', 'road')
os.makedirs(OUT, exist_ok=True)


# ---------------------------------------------------------------------------
# Tileable noise & height/normal helpers
# ---------------------------------------------------------------------------

def fft_noise(w, h, seed, f_min=1.0, f_max=None, beta=1.8, aniso=(1.0, 1.0)):
    """Band-limited 2D periodic spectral noise normalized to [0, 1]."""
    rng = np.random.default_rng(seed)
    phase = rng.uniform(0.0, 2.0 * np.pi, (h, w // 2 + 1))
    amp = rng.normal(0.0, 1.0, (h, w // 2 + 1))
    fy = np.fft.fftfreq(h) * h * aniso[1]
    fx = np.fft.rfftfreq(w) * w * aniso[0]
    fx2, fy2 = np.meshgrid(fx, fy)
    r = np.hypot(fx2, fy2)
    if f_max is None:
        f_max = min(w, h) * 0.5
    mask = (r >= f_min) & (r <= f_max)
    # smooth roll-off at band edges to avoid ringing
    lo_roll = np.clip((r - f_min * 0.7) / max(0.5, f_min * 0.6), 0.0, 1.0)
    hi_roll = np.clip((f_max * 1.15 - r) / max(1.0, f_max * 0.25), 0.0, 1.0)
    weight = np.where(mask, (np.maximum(r, 1e-4) ** (-beta)) * lo_roll * hi_roll, 0.0)
    weight[0, 0] = 0.0
    spec = amp * weight * np.exp(1j * phase)
    field = np.fft.irfft2(spec, s=(h, w)).astype(np.float32)
    mn, mx = field.min(), field.max()
    if mx > mn:
        field = (field - mn) / (mx - mn)
    return field


def tile_voronoi(size, count, seed, jitter=0.82):
    """
    Periodic (toroidally tileable) cellular diagram via jittered grid + cKDTree.
    Returns (d1, edge, idx, pts_count) each reshaped to (size, size) float32/int32.
    """
    rng = np.random.default_rng(seed)
    side = int(round(math.sqrt(count)))
    cell = size / side
    gx, gy = np.meshgrid(np.arange(side, dtype=np.float32), np.arange(side, dtype=np.float32))
    px = (gx.ravel() + 0.5 + (rng.random(side * side, dtype=np.float32) - 0.5) * jitter) * cell
    py = (gy.ravel() + 0.5 + (rng.random(side * side, dtype=np.float32) - 0.5) * jitter) * cell
    px = np.mod(px, size)
    py = np.mod(py, size)
    pts = np.stack([px, py], axis=-1)
    tree = cKDTree(pts, boxsize=size)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    q = np.stack([xx.ravel() + 0.5, yy.ravel() + 0.5], axis=-1)
    d, idx = tree.query(q, k=2, workers=-1)
    d1 = (d[:, 0] / cell).reshape(size, size).astype(np.float32)
    d2 = (d[:, 1] / cell).reshape(size, size).astype(np.float32)
    edge = np.clip((d2 - d1) * 1.45, 0.0, 1.0)
    id0 = idx[:, 0].reshape(size, size).astype(np.int32)
    return d1, edge, id0, side * side


def height_to_normal(h, strength=2.5, tilt_x=None, tilt_y=None):
    """
    Convert periodic grayscale height [0, 1] to OpenGL tangent-space normal RGB uint8.
    Image row 0 is top (v=1), so +v is -y: nx = -dH/dx, ny = +dH/dy.
    """
    # Scharr 3x3 periodic gradient for crisp, rotationally isotropic normals
    h_l = np.roll(h, 1, axis=1)
    h_r = np.roll(h, -1, axis=1)
    h_u = np.roll(h, 1, axis=0)
    h_d = np.roll(h, -1, axis=0)
    h_ul = np.roll(h_u, 1, axis=1)
    h_ur = np.roll(h_u, -1, axis=1)
    h_dl = np.roll(h_d, 1, axis=1)
    h_dr = np.roll(h_d, -1, axis=1)

    dx = (3.0 * (h_ur - h_ul) + 10.0 * (h_r - h_l) + 3.0 * (h_dr - h_dl)) / 32.0
    dy = (3.0 * (h_dl - h_ul) + 10.0 * (h_d - h_u) + 3.0 * (h_dr - h_ur)) / 32.0

    nx = -dx * strength
    ny = dy * strength
    if tilt_x is not None:
        nx = nx + tilt_x
    if tilt_y is not None:
        ny = ny + tilt_y
    nz = np.ones_like(nx, dtype=np.float32)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nx *= inv
    ny *= inv
    nz *= inv

    rgb = np.empty((h.shape[0], h.shape[1], 3), dtype=np.uint8)
    rgb[..., 0] = np.clip((nx * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)
    rgb[..., 1] = np.clip((ny * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)
    rgb[..., 2] = np.clip((nz * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)
    return rgb


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / max(1e-6, e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def save_rgb(name, arr, jpg=False, quality=92):
    path = os.path.join(OUT, name)
    img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode='RGB')
    if jpg:
        img.save(path, format='JPEG', quality=quality, subsampling=0, optimize=True)
    else:
        img.save(path, format='PNG', optimize=True)
    kb = os.path.getsize(path) / 1024.0
    print(f'  saved {name:30s} {arr.shape[1]}x{arr.shape[0]}  {kb:7.1f} KB')


def save_rgba(name, arr):
    path = os.path.join(OUT, name)
    img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode='RGBA')
    img.save(path, format='PNG', optimize=True)
    kb = os.path.getsize(path) / 1024.0
    print(f'  saved {name:30s} {arr.shape[1]}x{arr.shape[0]}  {kb:7.1f} KB')


def save_gray(name, arr01):
    path = os.path.join(OUT, name)
    u8 = np.clip(arr01 * 255.0 + 0.5, 0, 255).astype(np.uint8)
    img = Image.fromarray(u8, mode='L')
    img.save(path, format='PNG', optimize=True)
    kb = os.path.getsize(path) / 1024.0
    print(f'  saved {name:30s} {u8.shape[1]}x{u8.shape[0]}  {kb:7.1f} KB')


# ---------------------------------------------------------------------------
# 1. Asphalt PBR (Primary SMA racing tarmac + Secondary weathered variation)
# ---------------------------------------------------------------------------

def build_asphalt(prefix, S=2048, seed=101, weathered=False):
    t0 = time.time()
    print(f'Building {prefix} ({S}x{S}, weathered={weathered})...')
    rng = np.random.default_rng(seed)

    # Multi-scale crushed aggregate stones (about 2.5 m per 2048 px tile -> 1.22 mm/px)
    # Coarse stones: ~8-11 mm (52,000 cells -> ~9 px spacing)
    # Medium infill chips: ~4-6 mm (165,000 cells -> ~5 px spacing)
    n_coarse = 42000 if weathered else 52000
    n_med = 135000 if weathered else 165000
    d1_c, edge_c, id_c, cnt_c = tile_voronoi(S, n_coarse, seed + 1, jitter=0.86)
    d1_m, edge_m, id_m, cnt_m = tile_voronoi(S, n_med, seed + 2, jitter=0.88)

    # Fine grit & binder micro-roughness (high-pass so ZERO repeating low-freq blobs!)
    grit_hi = fft_noise(S, S, seed + 3, f_min=180, f_max=960, beta=0.65)
    grit_mid = fft_noise(S, S, seed + 4, f_min=28, f_max=180, beta=1.2)
    undul = fft_noise(S, S, seed + 5, f_min=3, f_max=22, beta=1.8)
    pit_noise = fft_noise(S, S, seed + 6, f_min=40, f_max=320, beta=0.9)

    # Per-stone mineral palettes (basalt, diabase, slate, warm granite, rare feldspar)
    def stone_props(cnt, s_off):
        r = np.random.default_rng(seed + s_off)
        mineral = r.random(cnt, dtype=np.float32)
        base_l = np.empty(cnt, dtype=np.float32)
        tint_r = np.ones(cnt, dtype=np.float32)
        tint_g = np.ones(cnt, dtype=np.float32)
        tint_b = np.ones(cnt, dtype=np.float32)

        # 56% dark basalt/diabase
        m0 = mineral < 0.56
        base_l[m0] = r.uniform(0.24, 0.36, m0.sum())
        tint_b[m0] = r.uniform(1.00, 1.05, m0.sum())
        # 24% mid grey granite
        m1 = (mineral >= 0.56) & (mineral < 0.80)
        base_l[m1] = r.uniform(0.36, 0.48, m1.sum())
        # 12% warm weathered porphyry / tan granite
        m2 = (mineral >= 0.80) & (mineral < 0.92)
        base_l[m2] = r.uniform(0.34, 0.47, m2.sum())
        tint_r[m2] = r.uniform(1.06, 1.15, m2.sum())
        tint_g[m2] = r.uniform(1.01, 1.06, m2.sum())
        tint_b[m2] = r.uniform(0.88, 0.95, m2.sum())
        # 8% bright quartz / pale feldspar flecks (creates authentic tarmac salt-and-pepper)
        m3 = mineral >= 0.92
        base_l[m3] = r.uniform(0.50, 0.70, m3.sum())
        tint_r[m3] = r.uniform(1.01, 1.08, m3.sum())
        tint_b[m3] = r.uniform(0.92, 0.99, m3.sum())

        if weathered:
            base_l = base_l * 1.12 + 0.03

        # Per-stone elevation & cleavage facet normal tilt (creates realistic sun sparkle!)
        elev = r.uniform(0.58, 1.00, cnt).astype(np.float32)
        tx = r.normal(0.0, 0.17, cnt).astype(np.float32)
        ty = r.normal(0.0, 0.17, cnt).astype(np.float32)
        polish = r.uniform(0.52, 0.74, cnt).astype(np.float32)
        # Some stones are slightly recessed below the binder
        present = (r.random(cnt) > 0.14).astype(np.float32)
        return base_l, tint_r, tint_g, tint_b, elev, tx, ty, polish, present

    bl_c, tr_c, tg_c, tb_c, el_c, tx_c, ty_c, pol_c, pres_c = stone_props(cnt_c, 20)
    bl_m, tr_m, tg_m, tb_m, el_m, tx_m, ty_m, pol_m, pres_m = stone_props(cnt_m, 30)

    # Stone dome shapes: flat-ish angular crushed stone tops with steep bevels into binder crevices
    # Slight noise perturbation on cell borders makes stones angular & natural rather than pure polygons
    ec_pert = np.clip(edge_c + (grit_mid - 0.5) * 0.22 + (grit_hi - 0.5) * 0.12, 0.0, 1.0)
    em_pert = np.clip(edge_m + (grit_hi - 0.5) * 0.18, 0.0, 1.0)

    stone_c_mask = smoothstep(0.06, 0.26, ec_pert) * pres_c[id_c]
    stone_m_mask = smoothstep(0.08, 0.28, em_pert) * pres_m[id_m]

    # Rounded-flat crushed stone profile (higher in center, chamfered at edges)
    h_c = stone_c_mask * el_c[id_c] * (0.62 + 0.38 * np.sqrt(np.clip(ec_pert, 0.0, 1.0)) - 0.18 * d1_c * d1_c)
    h_m = stone_m_mask * el_m[id_m] * (0.50 + 0.34 * np.sqrt(np.clip(em_pert, 0.0, 1.0)) - 0.15 * d1_m * d1_m) * 0.86

    # Bitumen mastic binder base fills the lower crevices between stones
    binder_h = 0.28 + 0.14 * grit_mid + 0.08 * grit_hi

    # Composite height: pick whichever aggregate stone sits highest over the binder
    use_c = (h_c >= h_m) & (h_c > binder_h)
    use_m = (h_m > h_c) & (h_m > binder_h)
    is_stone = use_c | use_m

    height = np.maximum(binder_h, np.maximum(h_c, h_m))
    # Subtle micro-pits / open voids in the bitumen matrix
    pits = smoothstep(0.76, 0.90, pit_noise) * (1.0 - stone_c_mask * 0.85)
    height = height - pits * 0.26
    # Subtle roller undulation + micro grit on every stone face
    height = height + (undul - 0.5) * 0.08 + (grit_hi - 0.5) * 0.055
    height = np.clip((height - 0.08) / 0.95, 0.0, 1.0)

    # Albedo: dark bituminous binder in crevices, multi-mineral aggregate on stone faces
    binder_l = 0.215 if not weathered else 0.255
    l_field = np.full((S, S), binder_l, dtype=np.float32)
    r_tint = np.full((S, S), 0.99, dtype=np.float32)
    g_tint = np.full((S, S), 0.99, dtype=np.float32)
    b_tint = np.full((S, S), 1.01, dtype=np.float32)

    l_c = bl_c[id_c]
    l_m = bl_m[id_m]
    l_field = np.where(use_m, l_m, l_field)
    l_field = np.where(use_c, l_c, l_field)

    r_tint = np.where(use_m, tr_m[id_m], r_tint)
    g_tint = np.where(use_m, tg_m[id_m], g_tint)
    b_tint = np.where(use_m, tb_m[id_m], b_tint)

    r_tint = np.where(use_c, tr_c[id_c], r_tint)
    g_tint = np.where(use_c, tg_c[id_c], g_tint)
    b_tint = np.where(use_c, tb_c[id_c], b_tint)

    # Micro cavity AO: crevices and pits are darker, exposed stone crowns catch subtle light wear
    cavity_ao = 0.62 + 0.38 * smoothstep(0.18, 0.68, height)
    stone_crown = np.where(is_stone, 0.94 + 0.14 * smoothstep(0.45, 0.90, height), 0.88)
    # Fine sand/dust in micro-texture
    l_field = l_field * cavity_ao * stone_crown * (0.90 + 0.20 * grit_hi) * (0.95 + 0.10 * grit_mid)
    l_field *= (1.0 - pits * 0.42)

    # Calibrate mean sRGB brightness carefully to ~74/255 (primary) or ~84/255 (weathered)
    # so existing track.js PALETTE tints (groove 0.6, pit 1.42, Spa red runoff [2.4,0.42,0.38]) stay well balanced
    target_mean = 0.335 if weathered else 0.292
    cur_mean = float(l_field.mean())
    l_field = np.clip(l_field * (target_mean / max(cur_mean, 1e-4)), 0.03, 0.92)

    albedo = np.empty((S, S, 3), dtype=np.uint8)
    albedo[..., 0] = np.clip(l_field * r_tint * 255.0 + 0.5, 0, 255).astype(np.uint8)
    albedo[..., 1] = np.clip(l_field * g_tint * 255.0 + 0.5, 0, 255).astype(np.uint8)
    albedo[..., 2] = np.clip(l_field * b_tint * 255.0 + 0.5, 0, 255).astype(np.uint8)

    # Per-stone cleavage facet tilt (subtle, only on stone interiors)
    facet_tx = np.where(use_c, tx_c[id_c], np.where(use_m, tx_m[id_m] * 0.8, 0.0))
    facet_ty = np.where(use_c, ty_c[id_c], np.where(use_m, ty_m[id_m] * 0.8, 0.0))
    # Soften facet transitions by 0.6px so edges stay clean without aliasing
    facet_tx = gaussian_filter(facet_tx, sigma=0.55, mode='wrap')
    facet_ty = gaussian_filter(facet_ty, sigma=0.55, mode='wrap')

    normal = height_to_normal(height, strength=3.2 if not weathered else 3.6, tilt_x=facet_tx, tilt_y=facet_ty)

    # Roughness: polished stone tops ~0.58-0.74, matte bitumen binder ~0.88-0.96, micro-pits ~0.98
    rough_stone = np.where(use_c, pol_c[id_c], np.where(use_m, pol_m[id_m] + 0.06, 0.91))
    rough = np.where(is_stone, rough_stone, 0.88 + 0.07 * grit_mid)
    rough = np.clip(rough + pits * 0.10 + (grit_hi - 0.5) * 0.08 + (0.04 if weathered else 0.0), 0.42, 0.99)

    save_rgb(f'{prefix}_albedo.jpg', albedo, jpg=True, quality=92)
    save_rgb(f'{prefix}_normal.png', normal, jpg=False)
    save_gray(f'{prefix}_roughness.png', rough)
    if not weathered:
        save_gray(f'{prefix}_height.png', height)
    print(f'  done {prefix} in {time.time() - t0:.2f}s (mean sRGB={albedo.mean():.1f})')


# ---------------------------------------------------------------------------
# 2. Macro variation + Puddle low-spot basin map
# ---------------------------------------------------------------------------

def build_macro_and_puddles(S=1024, seed=201):
    print(f'Building macro_variation & puddle_mask ({S}x{S})...')
    # Macro variation: 3 independent smooth multi-octave tileable channels
    r = (0.55 * fft_noise(S, S, seed + 1, 2, 18, 1.8) +
         0.30 * fft_noise(S, S, seed + 2, 14, 60, 1.5) +
         0.15 * fft_noise(S, S, seed + 3, 48, 160, 1.2))
    g = (0.55 * fft_noise(S, S, seed + 4, 2, 20, 1.75) +
         0.30 * fft_noise(S, S, seed + 5, 16, 64, 1.5) +
         0.15 * fft_noise(S, S, seed + 6, 52, 160, 1.2))
    b = (0.60 * fft_noise(S, S, seed + 7, 3, 24, 1.8) +
         0.40 * fft_noise(S, S, seed + 8, 20, 90, 1.4))

    mac = np.stack([r, g, b], axis=-1)
    mac = (mac - mac.min(axis=(0, 1))) / np.maximum(1e-5, mac.max(axis=(0, 1)) - mac.min(axis=(0, 1)))
    save_rgb('macro_variation.png', mac * 255.0 + 0.5, jpg=False)

    # Puddle low-spot map:
    # R: organic basins with elongated drainage channels (domain-warped multi-scale depressions)
    # G: medium-scale patch/streak breakup
    # B: crisp fine shoreline irregularity
    wx = (fft_noise(S, S, seed + 11, 2, 12, 1.9) - 0.5) * 90.0
    wy = (fft_noise(S, S, seed + 12, 2, 12, 1.9) - 0.5) * 90.0
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    sx = np.mod(np.round(xx + wx).astype(np.int32), S)
    sy = np.mod(np.round(yy + wy).astype(np.int32), S)

    basin_raw = (0.52 * fft_noise(S, S, seed + 13, 2, 10, 1.8, aniso=(1.4, 0.7)) +
                 0.33 * fft_noise(S, S, seed + 14, 8, 28, 1.5, aniso=(1.2, 0.85)) +
                 0.15 * fft_noise(S, S, seed + 15, 24, 80, 1.2))
    basin = basin_raw[sy, sx]
    # Re-normalize and contrast-shape so ~35% sits in natural basins
    basin = (basin - np.percentile(basin, 2)) / max(1e-4, np.percentile(basin, 98) - np.percentile(basin, 2))
    basin = np.clip(basin, 0.0, 1.0)

    streaks = (0.60 * fft_noise(S, S, seed + 16, 4, 24, 1.6, aniso=(2.2, 0.6)) +
               0.40 * fft_noise(S, S, seed + 17, 20, 72, 1.3))
    streaks = np.clip((streaks - 0.1) / 0.8, 0.0, 1.0)

    shore = (0.65 * fft_noise(S, S, seed + 18, 18, 96, 1.2) +
             0.35 * fft_noise(S, S, seed + 19, 80, 260, 0.9))
    shore = np.clip(shore, 0.0, 1.0)

    pud = np.stack([basin, streaks, shore], axis=-1)
    save_rgb('puddle_mask.png', pud * 255.0 + 0.5, jpg=False)


# ---------------------------------------------------------------------------
# 3. Rubber marks, racing-line sheen & marbles (1024 x 2048)
# ---------------------------------------------------------------------------

def build_rubber_and_marbles(W=1024, H=2048, seed=301):
    print(f'Building rubber_marks ({W}x{H})...')
    rng = np.random.default_rng(seed)

    # Channel R: crisp paired braking / traction lockup marks with fine tread/heat striations
    marks = np.zeros((H, W), dtype=np.float32)
    yy = np.arange(H, dtype=np.float32)[:, None]
    xx = np.arange(W, dtype=np.float32)[None, :]

    # Generate 42 rubber streaks (mostly paired wheel tracks ~1.6m apart -> ~300px in 5.3m width)
    for _ in range(42):
        x0 = rng.uniform(0, W)
        y0 = rng.uniform(0, H)
        length = rng.uniform(220, 920)
        width = rng.uniform(28, 52)  # ~0.28-0.38m F1 tyre width scaled to ~5.3m tile
        lean = rng.uniform(-75, 75)
        curve = rng.uniform(-22, 22)
        strength = rng.uniform(0.20, 0.55)
        pair = rng.random() < 0.72
        track_w = rng.uniform(270, 320)
        offsets = [0.0, track_w] if pair else [0.0]

        # Fine longitudinal striations unique to this skid
        n_ribs = int(rng.integers(5, 11))
        rib_phase = rng.uniform(0, 6.28)
        for ox in offsets:
            cx0 = x0 + ox
            # Compute wrapped longitudinal parameter u in [0, 1]
            dy = np.mod(yy - y0, H)
            in_y = dy < length
            u = np.clip(dy / length, 0.0, 1.0)
            # Darkest towards the end of a lockup before release
            env_y = smoothstep(0.0, 0.35, u) * (1.0 - smoothstep(0.86, 1.0, u))
            env_y = env_y * (0.45 + 0.55 * u) * in_y

            cx = cx0 + lean * u + curve * np.sin(u * math.pi)
            dx = np.mod(xx - cx + W * 0.5, W) - W * 0.5
            nx = dx / (width * 0.5)
            in_x = np.abs(nx) < 1.35
            # Slick tyre contact patch: slightly heavier on shoulder edges + longitudinal striations
            prof_x = np.exp(-2.2 * (nx ** 4)) * (0.78 + 0.22 * np.abs(nx))
            ribs = 0.72 + 0.28 * np.sin(nx * n_ribs * math.pi + rib_phase)
            contrib = env_y * prof_x * ribs * strength * in_x
            marks += contrib

    # Modulate marks with high-freq asphalt grain so rubber sits on stone tops
    fine_grain = fft_noise(W, H, seed + 1, f_min=40, f_max=340, beta=0.9, aniso=(1.0, 0.35))
    marks = np.clip(marks * (0.72 + 0.56 * fine_grain), 0.0, 1.0)

    # Channel G: continuous rubbered racing-line longitudinal streaks & micro-polish
    streak_lo = fft_noise(W, H, seed + 2, f_min=4, f_max=48, beta=1.3, aniso=(0.18, 2.5))
    streak_hi = fft_noise(W, H, seed + 3, f_min=36, f_max=220, beta=1.0, aniso=(0.15, 2.2))
    groove_tex = np.clip(0.55 * streak_lo + 0.45 * streak_hi, 0.0, 1.0)

    # Channel B: rubber marbles (thousands of distinct dark rubber crumbs/clumps off-line!)
    # Draw crisp organic irregular dots & small smears with toroidal wrapping
    marbles_img = Image.new('L', (W, H), 0)
    dr = ImageDraw.Draw(marbles_img)
    # Cluster probability field so marbles gather in realistic bands rather than uniform TV static
    clump = fft_noise(W, H, seed + 4, f_min=3, f_max=26, beta=1.5, aniso=(0.6, 1.6))
    for _ in range(18000):
        x = int(rng.uniform(0, W))
        y = int(rng.uniform(0, H))
        if rng.random() > (0.15 + 0.85 * clump[y, x] ** 1.4):
            continue
        rx = rng.uniform(1.0, 3.8)
        ry = rx * rng.uniform(0.9, 2.4)
        val = int(rng.uniform(115, 255))
        for wx in (-W, 0, W):
            for wy in (-H, 0, H):
                px, py = x + wx, y + wy
                if -6 <= px <= W + 6 and -8 <= py <= H + 8:
                    dr.ellipse((px - rx, py - ry, px + rx, py + ry), fill=val)
    marbles = np.asarray(marbles_img, dtype=np.float32) / 255.0
    marbles = np.clip(gaussian_filter(marbles, sigma=0.45, mode='wrap') * 1.15, 0.0, 1.0)

    out = np.stack([marks, groove_tex, marbles], axis=-1)
    save_rgb('rubber_marks.png', out * 255.0 + 0.5, jpg=False)


# ---------------------------------------------------------------------------
# 4. Cracks, tar-sealed seams & resurfacing patches (2048 x 2048 RGBA)
# ---------------------------------------------------------------------------

def build_cracks_and_seams(S=2048, seed=401):
    print(f'Building cracks_seams ({S}x{S})...')
    rng = np.random.default_rng(seed)

    crack_img = Image.new('L', (S, S), 0)
    tar_img = Image.new('L', (S, S), 0)
    patch_img = Image.new('L', (S, S), 128)  # 128 = neutral, <128 darker patch, >128 lighter patch
    seam_img = Image.new('L', (S, S), 0)

    dc = ImageDraw.Draw(crack_img)
    dt = ImageDraw.Draw(tar_img)
    dp = ImageDraw.Draw(patch_img)
    ds = ImageDraw.Draw(seam_img)

    def draw_wrapped_line(draw, x0, y0, x1, y1, width, val):
        for ox in (-S, 0, S):
            for oy in (-S, 0, S):
                ax, ay, bx, by = x0 + ox, y0 + oy, x1 + ox, y1 + oy
                if (max(ax, bx) < -width - 4 or min(ax, bx) > S + width + 4 or
                        max(ay, by) < -width - 4 or min(ay, by) > S + width + 4):
                    continue
                draw.line((ax, ay, bx, by), fill=val, width=width)

    # 1. Subtle milled resurfacing patches (non-overlapping, realistic Grade-1 track repairs)
    patch_specs = [
        (160, 220, 420, 680, 108),
        (1120, 340, 480, 560, 146),
        (680, 1180, 520, 640, 114),
        (1540, 1340, 360, 480, 142),
    ]
    for px, py, pw, ph, tone in patch_specs:
        for ox in (-S, 0, S):
            for oy in (-S, 0, S):
                x0, y0, x1, y1 = px + ox, py + oy, px + pw + ox, py + ph + oy
                if x1 < -20 or x0 > S + 20 or y1 < -20 or y0 > S + 20:
                    continue
                dp.rectangle((x0, y0, x1, y1), fill=tone)
        # Fine bitumen-sealed border around each milled resurfacing patch
        corners = [(px, py), (px + pw, py), (px + pw, py + ph), (px, py + ph)]
        for i in range(4):
            a, b = corners[i], corners[(i + 1) % 4]
            steps = 28
            prev = a
            for k in range(1, steps + 1):
                t = k / steps
                nx = a[0] + (b[0] - a[0]) * t + rng.normal(0, 0.9)
                ny = a[1] + (b[1] - a[1]) * t + rng.normal(0, 0.9)
                draw_wrapped_line(dt, prev[0], prev[1], nx, ny, int(rng.integers(3, 6)), 195)
                draw_wrapped_line(ds, prev[0], prev[1], nx, ny, 2, 200)
                prev = (nx, ny)

    # 2. Subtle longitudinal paver cold-joints
    for jx in (S * 0.27, S * 0.74):
        prev = (jx, 0.0)
        for k in range(1, 97):
            ny = (k / 96.0) * S
            nx = jx + math.sin(k * 0.25) * 1.8 + rng.normal(0, 0.6)
            draw_wrapped_line(dt, prev[0], prev[1], nx, ny, 3, 125)
            draw_wrapped_line(ds, prev[0], prev[1], nx, ny, 2, 165)
            prev = (nx, ny)

    # 3. Sparse fine hairline cracks with narrow dark bitumen sealing
    def walk_crack(x, y, ang, steps, sealed, width_base, depth_val, branch_prob):
        for s in range(steps):
            ang += rng.normal(0, 0.22)
            step_len = rng.uniform(6.0, 12.0)
            nx = x + math.cos(ang) * step_len
            ny = y + math.sin(ang) * step_len
            taper = 1.0 - (s / steps) * 0.72
            w_crack = max(1, int(round(width_base * taper)))
            draw_wrapped_line(dc, x, y, nx, ny, w_crack, int(depth_val * (0.65 + 0.35 * taper)))
            if sealed:
                w_tar = max(2, int(round((width_base * 1.8 + 2.0) * (0.7 + 0.3 * taper))))
                draw_wrapped_line(dt, x, y, nx, ny, w_tar, int(205 * (0.75 + 0.25 * taper)))
            if rng.random() < branch_prob and steps > 12:
                b_ang = ang + rng.choice([-1, 1]) * rng.uniform(0.45, 1.15)
                walk_crack(nx, ny, b_ang, int(steps * rng.uniform(0.3, 0.5)),
                           sealed and rng.random() < 0.6, max(1, width_base - 1), int(depth_val * 0.75), branch_prob * 0.4)
            x, y = nx, ny

    for i in range(9):
        sx = rng.uniform(0, S)
        sy = rng.uniform(0, S)
        ang = rng.choice([0.0, math.pi * 0.5]) + rng.normal(0, 0.38)
        sealed = i < 5
        walk_crack(sx, sy, ang, int(rng.integers(18, 42)), sealed, 2 if sealed else 1, 210, 0.06)

    crack = np.asarray(crack_img, dtype=np.float32) / 255.0
    tar = np.asarray(tar_img, dtype=np.float32) / 255.0
    patch = np.asarray(patch_img, dtype=np.float32) / 255.0
    seam = np.asarray(seam_img, dtype=np.float32) / 255.0

    edge_n = fft_noise(S, S, seed + 10, f_min=30, f_max=220, beta=1.0)
    tar = np.clip(gaussian_filter(tar, sigma=0.95, mode='wrap') * (0.82 + 0.36 * edge_n), 0.0, 1.0)
    tar = smoothstep(0.22, 0.72, tar)
    crack = np.clip(gaussian_filter(crack, sigma=0.6, mode='wrap'), 0.0, 1.0)
    seam = np.clip(gaussian_filter(seam, sigma=0.7, mode='wrap'), 0.0, 1.0)
    patch = gaussian_filter(patch, sigma=3.0, mode='wrap')

    h_relief = np.clip(0.5 + tar * 0.10 - np.maximum(crack, seam * 0.8) * 0.42, 0.0, 1.0)
    dark_mask = np.clip(np.maximum(tar * 0.78, np.maximum(crack, seam)), 0.0, 1.0)
    rgba = np.stack([dark_mask, patch, h_relief, tar], axis=-1)
    save_rgba('cracks_seams.png', rgba * 255.0 + 0.5)


# ---------------------------------------------------------------------------
# 5. Concrete (pit lane & aprons, 1024 x 1024)
# ---------------------------------------------------------------------------

def build_concrete(S=1024, seed=501):
    print(f'Building concrete ({S}x{S})...')
    rng = np.random.default_rng(seed)

    # Broom-finish poured concrete slabs (2x2 slabs per tile, ~4m x 4m)
    macro = fft_noise(S, S, seed + 1, 2, 16, 1.7)
    mid = fft_noise(S, S, seed + 2, 14, 70, 1.3)
    broom = fft_noise(S, S, seed + 3, 45, 360, 0.9, aniso=(0.25, 2.2))  # brushed streaks
    pores = fft_noise(S, S, seed + 4, 80, 420, 0.8)
    d1, edge, id0, cnt = tile_voronoi(S, 14000, seed + 5, jitter=0.85)
    fine_spec = rng.uniform(0.88, 1.12, cnt).astype(np.float32)[id0]

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    # 2x2 concrete slabs with subtle per-slab brightness shift + chamfered expansion joints
    slab_x = (xx >= S * 0.5).astype(np.int32)
    slab_y = (yy >= S * 0.5).astype(np.int32)
    slab_id = slab_y * 2 + slab_x
    slab_tone = np.array([0.97, 1.03, 1.01, 0.95], dtype=np.float32)[slab_id]

    # Distance to nearest slab expansion joint (at 0 and S/2)
    half = S * 0.5
    jx = np.minimum(np.mod(xx, half), half - np.mod(xx, half))
    jy = np.minimum(np.mod(yy, half), half - np.mod(yy, half))
    jdist = np.minimum(jx, jy)
    # Slight jitter on joint edge for chipped concrete
    jdist_j = jdist + (mid - 0.5) * 3.2
    joint = 1.0 - smoothstep(2.0, 6.5, jdist_j)
    bevel = smoothstep(2.0, 11.0, jdist_j)

    # Subtle oil/tyre patina near slab centers
    oil = smoothstep(0.60, 0.88, fft_noise(S, S, seed + 6, 3, 14, 1.7)) * 0.16

    pit_holes = smoothstep(0.82, 0.94, pores)
    height = 0.65 + (broom - 0.5) * 0.12 + (mid - 0.5) * 0.10 - pit_holes * 0.25
    height = height * (0.45 + 0.55 * bevel) - joint * 0.42
    height = np.clip(height, 0.0, 1.0)

    # Albedo: warm light-grey poured concrete (calibrated around sRGB 150-170)
    lum = 0.61 * slab_tone * (0.88 + 0.22 * macro) * (0.93 + 0.14 * mid) * (0.94 + 0.12 * broom)
    lum *= (0.95 + 0.10 * fine_spec) * (1.0 - joint * 0.52) * (1.0 - pit_holes * 0.22) * (1.0 - oil)
    lum = np.clip(lum, 0.08, 0.92)

    albedo = np.empty((S, S, 3), dtype=np.uint8)
    albedo[..., 0] = np.clip(lum * 1.015 * 255.0 + 0.5, 0, 255).astype(np.uint8)
    albedo[..., 1] = np.clip(lum * 1.000 * 255.0 + 0.5, 0, 255).astype(np.uint8)
    albedo[..., 2] = np.clip(lum * 0.965 * 255.0 + 0.5, 0, 255).astype(np.uint8)

    normal = height_to_normal(height, strength=3.0)
    rough = np.clip(0.80 + (1.0 - macro) * 0.10 + joint * 0.14 + pit_holes * 0.12 - oil * 0.28 + (broom - 0.5) * 0.06, 0.48, 0.98)

    save_rgb('concrete_albedo.jpg', albedo, jpg=True, quality=92)
    save_rgb('concrete_normal.png', normal, jpg=False)
    save_gray('concrete_roughness.png', rough)


# ---------------------------------------------------------------------------
# 6. Painted Concrete Kerb (worn paint, chips, flutes, rubber scuffs, 1024)
# ---------------------------------------------------------------------------

def build_kerb(S=1024, seed=601):
    print(f'Building kerb PBR set ({S}x{S})...')
    rng = np.random.default_rng(seed)

    # u (x): 0 = track side (inner lip), 1 = outer side
    # v (y): along track; 1 tile = 2 painted colour blocks (e.g. 1.8m each = 3.6m total)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    u = xx / S
    v = yy / S

    # Flat-topped trapezoidal serrations/flutes: 16 flutes per 3.6m tile (~22.5 cm pitch)
    flute_phase = np.mod(v * 16.0, 1.0)
    # Trapezoid: low valley [0.0..0.18], ramp up [0.18..0.28], flat crest [0.28..0.82], ramp down [0.82..0.92]
    flute_h = (smoothstep(0.14, 0.27, flute_phase) * (1.0 - smoothstep(0.80, 0.93, flute_phase)))
    # Flutes are strongest on inner-to-mid kerb (u = 0.08..0.88), smooth lip on track edge & outer shoulder
    flute_env = smoothstep(0.03, 0.12, u) * (1.0 - smoothstep(0.84, 0.95, u))
    flute = flute_h * flute_env

    # Precast concrete block joints every 2 flutes (8 joints per tile) + colour block seam at v=0, 0.5
    bj = np.mod(v * 8.0, 1.0)
    bdist = np.minimum(bj, 1.0 - bj)
    block_joint = 1.0 - smoothstep(0.008, 0.028, bdist)

    # Concrete micro-aggregate & pores
    conc_mid = fft_noise(S, S, seed + 1, 16, 90, 1.3)
    conc_hi = fft_noise(S, S, seed + 2, 70, 380, 0.85)
    chip_n = fft_noise(S, S, seed + 3, 10, 64, 1.25)
    chip_hi = fft_noise(S, S, seed + 4, 48, 220, 0.95)

    # Paint chipping: heaviest on track-side bevel (u < 0.22), flute crests/ramps, and block joints!
    edge_wear = (1.0 - smoothstep(0.0, 0.24, u)) * 0.58
    crest_wear = smoothstep(0.4, 0.95, flute) * 0.25 * (1.0 - u * 0.6)
    joint_wear = block_joint * 0.35
    chip_field = chip_n * 0.62 + chip_hi * 0.38 + edge_wear + crest_wear + joint_wear
    paint_chip = smoothstep(0.76, 0.87, chip_field)  # 1 = chipped off revealing raw grey concrete

    # Diagonal tyre rubber scuffs dragged across kerb from track side
    scuff_img = Image.new('L', (S, S), 0)
    ds = ImageDraw.Draw(scuff_img)
    for _ in range(130):
        x0 = rng.uniform(-20, S * 0.52)
        y0 = rng.uniform(0, S)
        dx = rng.uniform(80, 420)
        dy = rng.uniform(140, 480)
        w = int(rng.uniform(14, 48))
        alpha = int(rng.uniform(35, 115) * (1.0 - max(0.0, x0) / (S * 0.7)))
        for oy in (-S, 0, S):
            ds.line((x0, y0 + oy, x0 + dx, y0 + dy + oy), fill=alpha, width=w)
    scuffs = np.asarray(scuff_img, dtype=np.float32) / 255.0
    scuffs = gaussian_filter(scuffs, sigma=4.0, mode='wrap')
    # Add fine directional rubber streaks + inner-edge rubber darkening
    scuff_grain = fft_noise(S, S, seed + 5, 18, 120, 1.1, aniso=(1.4, 0.5))
    inner_grime = (1.0 - smoothstep(0.0, 0.38, u)) * 0.28 + (1.0 - flute) * flute_env * 0.16
    rubber_scuff = np.clip(scuffs * (0.65 + 0.7 * scuff_grain) * 1.45 + inner_grime, 0.0, 1.0)

    # Heightfield: flutes + concrete surface + block joints + subtle raised paint film edge
    height = (0.35 + flute * 0.42 - block_joint * 0.26 +
              (conc_mid - 0.5) * 0.08 + (conc_hi - 0.5) * 0.06 +
              (1.0 - paint_chip) * 0.055)
    height = np.clip(height, 0.0, 1.0)

    # Color-independent detail mask so ANY circuit's kerb colours can be composited with real concrete chips & scuffs
    # R = concrete chip exposure (0..1), G = rubber scuff/grime (0..1), B = concrete grain & flute AO (0..1)
    flute_ao = 0.76 + 0.24 * (0.45 + 0.55 * flute) * (1.0 - block_joint * 0.55)
    detail_b = np.clip(flute_ao * (0.90 + 0.18 * conc_mid) * (0.93 + 0.14 * conc_hi), 0.0, 1.0)
    detail_mask = np.stack([paint_chip, rubber_scuff, detail_b], axis=-1)

    # Reference worn red/white painted concrete kerb albedo
    is_red = (v < 0.5).astype(np.float32)
    paint_r = is_red * 0.78 + (1.0 - is_red) * 0.90
    paint_g = is_red * 0.12 + (1.0 - is_red) * 0.89
    paint_b = is_red * 0.11 + (1.0 - is_red) * 0.86
    conc_l = 0.54 * (0.86 + 0.28 * conc_mid) * (0.92 + 0.16 * conc_hi)

    cr = (paint_r * (1.0 - paint_chip) + conc_l * 1.01 * paint_chip) * detail_b
    cg = (paint_g * (1.0 - paint_chip) + conc_l * 1.00 * paint_chip) * detail_b
    cb = (paint_b * (1.0 - paint_chip) + conc_l * 0.96 * paint_chip) * detail_b
    # Apply dark rubber scuffs
    cr = cr * (1.0 - rubber_scuff * 0.78) + 0.07 * rubber_scuff * 0.78
    cg = cg * (1.0 - rubber_scuff * 0.78) + 0.07 * rubber_scuff * 0.78
    cb = cb * (1.0 - rubber_scuff * 0.78) + 0.075 * rubber_scuff * 0.78

    albedo = np.stack([cr, cg, cb], axis=-1) * 255.0 + 0.5
    normal = height_to_normal(height, strength=4.2)
    # Paint is semi-glossy (~0.48), chipped concrete is rough (~0.88), rubber scuffs ~0.62, crevices ~0.92
    rough = 0.48 * (1.0 - paint_chip) + 0.88 * paint_chip
    rough = rough * (1.0 - rubber_scuff * 0.45) + 0.62 * (rubber_scuff * 0.45)
    rough = np.clip(rough + (1.0 - flute) * flute_env * 0.12 + block_joint * 0.15 + (conc_hi - 0.5) * 0.08, 0.34, 0.98)

    save_rgb('kerb_albedo.jpg', albedo, jpg=True, quality=92)
    save_rgb('kerb_detail_mask.png', detail_mask * 255.0 + 0.5, jpg=False)
    save_rgb('kerb_normal.png', normal, jpg=False)
    save_gray('kerb_roughness.png', rough)


# ---------------------------------------------------------------------------
# 7. Thermoplastic white line paint (1024 x 1024)
# ---------------------------------------------------------------------------

def build_paint(S=1024, seed=701):
    print(f'Building paint PBR set ({S}x{S})...')
    # High-build thermoplastic line paint: pebbled anti-slip texture, micro-cracks,
    # slight asphalt aggregate telegraphing through, subtle tyre scrub wear
    d1, edge, id0, cnt = tile_voronoi(S, 38000, seed + 1, jitter=0.86)
    pebble = smoothstep(0.05, 0.35, edge)
    macro = fft_noise(S, S, seed + 2, 3, 22, 1.5)
    wear = fft_noise(S, S, seed + 3, 12, 80, 1.2, aniso=(0.5, 1.8))
    grit = fft_noise(S, S, seed + 4, 80, 380, 0.8)

    # Tiny dark micro-pits where asphalt pokes slightly through worn paint
    worn_pits = smoothstep(0.76, 0.90, wear * 0.6 + (1.0 - pebble) * 0.4)

    height = np.clip(0.62 + (pebble - 0.5) * 0.24 + (grit - 0.5) * 0.12 - worn_pits * 0.38, 0.0, 1.0)
    # Albedo stays close to white (mean ~0.88) so vertex color tint (white/yellow/team) stays faithful
    lum = 0.91 * (0.93 + 0.10 * macro) * (0.95 + 0.08 * grit) * (1.0 - worn_pits * 0.36) * (0.92 + 0.08 * wear)
    lum = np.clip(lum, 0.25, 0.98)

    albedo = np.empty((S, S, 3), dtype=np.uint8)
    albedo[..., 0] = np.clip(lum * 255.0 + 0.5, 0, 255).astype(np.uint8)
    albedo[..., 1] = np.clip(lum * 0.995 * 255.0 + 0.5, 0, 255).astype(np.uint8)
    albedo[..., 2] = np.clip(lum * 0.98 * 255.0 + 0.5, 0, 255).astype(np.uint8)

    normal = height_to_normal(height, strength=2.4)
    # Thermoplastic paint is semi-glossy (0.44-0.58 dry), worn pits are rougher (~0.84)
    rough = np.clip(0.46 + (1.0 - pebble) * 0.12 + worn_pits * 0.35 + (1.0 - macro) * 0.08, 0.36, 0.92)

    save_rgb('paint_albedo.jpg', albedo, jpg=True, quality=92)
    save_rgb('paint_normal.png', normal, jpg=False)
    save_gray('paint_roughness.png', rough)


# ---------------------------------------------------------------------------
# 8. Gravel trap pebbles (1024 x 1024)
# ---------------------------------------------------------------------------

def build_gravel(S=1024, seed=801):
    print(f'Building gravel PBR set ({S}x{S})...')
    rng = np.random.default_rng(seed)

    # Rounded pea-gravel stones (~15-30 mm stones -> ~24,000 cells per 2.7m tile)
    d1_a, edge_a, id_a, cnt_a = tile_voronoi(S, 24000, seed + 1, jitter=0.84)
    d1_b, edge_b, id_b, cnt_b = tile_voronoi(S, 55000, seed + 2, jitter=0.86)
    grit = fft_noise(S, S, seed + 3, 60, 320, 0.9)
    # Subtle raked gravel trap waves (6 waves per tile)
    yy = np.arange(S, dtype=np.float32)[:, None]
    rake = 0.5 + 0.5 * np.sin((yy / S) * 2.0 * math.pi * 5.0 + fft_noise(S, S, seed + 4, 2, 10, 1.8) * 1.4)

    def pebble_colors(cnt, s_off):
        r = np.random.default_rng(seed + s_off)
        t = r.random(cnt, dtype=np.float32)
        L = r.uniform(0.40, 0.78, cnt).astype(np.float32)
        cr = np.where(t < 0.45, L * 1.05, np.where(t < 0.75, L * 0.96, L * 1.12))
        cg = np.where(t < 0.45, L * 0.96, np.where(t < 0.75, L * 0.94, L * 0.98))
        cb = np.where(t < 0.45, L * 0.80, np.where(t < 0.75, L * 0.88, L * 0.76))
        el = r.uniform(0.55, 1.0, cnt).astype(np.float32)
        return cr, cg, cb, el

    ra, ga, ba, ea = pebble_colors(cnt_a, 10)
    rb, gb, bb, eb = pebble_colors(cnt_b, 20)

    # Rounded pillowy dome per pebble
    ha = ea[id_a] * np.sqrt(np.clip(edge_a * 1.35, 0.0, 1.0)) * np.clip(1.0 - 0.55 * d1_a * d1_a, 0.0, 1.0)
    hb = eb[id_b] * np.sqrt(np.clip(edge_b * 1.35, 0.0, 1.0)) * np.clip(1.0 - 0.55 * d1_b * d1_b, 0.0, 1.0) * 0.82
    use_a = ha >= hb
    h_peb = np.maximum(ha, hb)
    height = np.clip(h_peb * 0.78 + rake * 0.16 + (grit - 0.5) * 0.08, 0.0, 1.0)

    ao = 0.32 + 0.68 * smoothstep(0.08, 0.62, h_peb)
    cr = np.where(use_a, ra[id_a], rb[id_b]) * ao * (0.90 + 0.18 * rake) * (0.94 + 0.12 * grit)
    cg = np.where(use_a, ga[id_a], gb[id_b]) * ao * (0.90 + 0.18 * rake) * (0.94 + 0.12 * grit)
    cb = np.where(use_a, ba[id_a], bb[id_b]) * ao * (0.90 + 0.18 * rake) * (0.94 + 0.12 * grit)

    albedo = np.stack([cr, cg, cb], axis=-1) * 255.0 + 0.5
    normal = height_to_normal(height, strength=4.8)
    rough = np.clip(0.84 + (1.0 - h_peb) * 0.13 + (grit - 0.5) * 0.06, 0.72, 0.99)

    save_rgb('gravel_albedo.jpg', albedo, jpg=True, quality=91)
    save_rgb('gravel_normal.png', normal, jpg=False)
    save_gray('gravel_roughness.png', rough)


# ---------------------------------------------------------------------------
# 9. Trackside grass verge (1024 x 1024)
# ---------------------------------------------------------------------------

def build_grass(S=1024, seed=901):
    print(f'Building grass PBR set ({S}x{S})...')
    # Natural turf/meadow grass: fine blade clusters, slight dry thatch & soil in gaps
    clump = fft_noise(S, S, seed + 1, 4, 28, 1.5)
    blades_a = fft_noise(S, S, seed + 2, 48, 280, 0.85, aniso=(1.8, 0.55))
    blades_b = fft_noise(S, S, seed + 3, 52, 310, 0.85, aniso=(0.65, 1.65))
    micro = fft_noise(S, S, seed + 4, 120, 480, 0.7)
    thatch = smoothstep(0.55, 0.85, fft_noise(S, S, seed + 5, 12, 64, 1.3))

    blades = np.maximum(blades_a, blades_b)
    height = np.clip(0.25 + 0.45 * blades + 0.20 * micro + 0.12 * clump, 0.0, 1.0)
    ao = 0.46 + 0.54 * smoothstep(0.22, 0.78, height)

    # Natural European circuit green (avoid neon/cartoon green!)
    t = np.clip(0.5 * clump + 0.35 * blades + 0.15 * micro, 0.0, 1.0)
    r = (0.16 + 0.19 * t + 0.11 * thatch) * ao
    g = (0.26 + 0.22 * t + 0.04 * thatch) * ao
    b = (0.10 + 0.10 * t + 0.02 * thatch) * ao

    albedo = np.stack([r, g, b], axis=-1) * 255.0 + 0.5
    normal = height_to_normal(height, strength=3.4)
    rough = np.clip(0.84 + (1.0 - height) * 0.12 + thatch * 0.06, 0.70, 0.99)

    save_rgb('grass_albedo.jpg', albedo, jpg=True, quality=91)
    save_rgb('grass_normal.png', normal, jpg=False)
    save_gray('grass_roughness.png', rough)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    t_all = time.time()
    print(f'Generating original road PBR texture sets into {OUT}')
    build_asphalt('asphalt', S=2048, seed=101, weathered=False)
    build_asphalt('asphalt_alt', S=2048, seed=149, weathered=True)
    build_macro_and_puddles(S=1024, seed=201)
    build_rubber_and_marbles(W=1024, H=2048, seed=301)
    build_cracks_and_seams(S=2048, seed=401)
    build_concrete(S=1024, seed=501)
    build_kerb(S=1024, seed=601)
    build_paint(S=1024, seed=701)
    build_gravel(S=1024, seed=801)
    build_grass(S=1024, seed=901)
    print(f'All road textures generated in {time.time() - t_all:.2f}s.')


if __name__ == '__main__':
    main()
