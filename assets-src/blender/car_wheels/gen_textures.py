#!/usr/bin/env python3
"""
Procedural AAA texture generator for F1 wheels, tyres, and carbon brakes.
Generates power-of-two PNGs into assets/textures/car/:
  - tyre_albedo.png        (2048x2048) dark charcoal rubber with scrubbed tread wear & subtle markings
  - tyre_normal.png        (2048x2048) slick micro-grain, wear-depth holes, embossed sidewall lettering & ribs
  - tyre_rough.png         (2048x2048) scrubbed satin tread crown vs matte shoulders & sidewall
  - tyre_inter_normal.png  (2048x2048) intermediate tread pattern + identical sidewall UV0
  - tyre_wet_normal.png    (2048x2048) full wet heavy-rain tread pattern + identical sidewall UV0
  - wheel_normal.png       (1024x1024) forged radial brushed/anodized micro-surface
  - wheel_rough.png        (1024x1024) subtle forged metallic/satin roughness variation
  - brake_disc_albedo.png  (1024x1024) carbon-carbon disc with burnished pad tracks & micro-drilling
  - brake_disc_normal.png  (1024x1024) dense chevron-array cooling holes + radial scoring
  - brake_disc_rough.png   (1024x1024) friction track sheen vs raw carbon

UV0 layout for all tyre_*.png (Blender/glTF UV: u=0..1 left->right, v=0..1 bottom->top):
  - Top half    (v in [0.50, 1.00], u in [0.00, 1.00]): tread band (active mesh v in [0.52, 0.98], u periodic 0..1)
  - Bottom-left (u in [0.00, 0.50], v in [0.00, 0.50]): outer sidewall ring centered (0.25, 0.25), r_uv in [0.145, 0.235]
  - Bottom-right(u in [0.50, 1.00], v in [0.00, 0.50]): inner sidewall ring centered (0.75, 0.25), r_uv in [0.145, 0.235]
"""
import os
import sys
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT_DIR = os.path.join(ROOT, 'assets', 'textures', 'car')

FONT_PATHS = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
]

def load_font(size):
    for p in FONT_PATHS:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def tileable_noise_2d(h, w, scale_y, scale_x, seed=0):
    """Fast tileable value noise via FFT-filtered random grid / bilinear interpolation."""
    rng = np.random.default_rng(seed)
    gh = max(2, int(scale_y))
    gw = max(2, int(scale_x))
    grid = rng.random((gh, gw), dtype=np.float32)

    ys = np.linspace(0, gh, h, endpoint=False, dtype=np.float32)
    xs = np.linspace(0, gw, w, endpoint=False, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = (y0 + 1) % gh
    x1 = (x0 + 1) % gw
    fy = ys - y0
    fx = xs - x0
    fy = fy * fy * (3.0 - 2.0 * fy)
    fx = fx * fx * (3.0 - 2.0 * fx)

    v00 = grid[np.ix_(y0, x0)]
    v10 = grid[np.ix_(y1, x0)]
    v01 = grid[np.ix_(y0, x1)]
    v11 = grid[np.ix_(y1, x1)]

    top = v00 * (1.0 - fx)[None, :] + v01 * fx[None, :]
    bot = v10 * (1.0 - fx)[None, :] + v11 * fx[None, :]
    return top * (1.0 - fy)[:, None] + bot * fy[:, None]


def fbm_tileable(h, w, octaves, seed=0):
    """octaves: list of (scale_y, scale_x, weight)"""
    out = np.zeros((h, w), dtype=np.float32)
    tot = 0.0
    for i, (sy, sx, wt) in enumerate(octaves):
        out += wt * tileable_noise_2d(h, w, sy, sx, seed=seed + i * 31)
        tot += wt
    return out / max(tot, 1e-6)


def height_to_normal(height, strength=1.0, wrap_x=True):
    """
    Convert heightfield H[row, col] (float32) to OpenGL tangent-space normal RGB uint8.
    +u = +col (right), +v = -row (up).
    """
    if wrap_x:
        dx = 0.5 * (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1))
    else:
        dx = np.empty_like(height)
        dx[:, 1:-1] = 0.5 * (height[:, 2:] - height[:, :-2])
        dx[:, 0] = height[:, 1] - height[:, 0]
        dx[:, -1] = height[:, -1] - height[:, -2]

    dy = np.empty_like(height)
    dy[1:-1, :] = 0.5 * (height[2:, :] - height[:-2, :])
    dy[0, :] = height[1, :] - height[0, :]
    dy[-1, :] = height[-1, :] - height[-2, :]

    # OpenGL tangent space: nx = -dH/du, ny = -dH/dv = +dH/drow
    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(height, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len

    rgb = np.empty((height.shape[0], height.shape[1], 3), dtype=np.uint8)
    rgb[..., 0] = np.clip((nx * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)
    rgb[..., 1] = np.clip((ny * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)
    rgb[..., 2] = np.clip((nz * 0.5 + 0.5) * 255.0 + 0.5, 0, 255).astype(np.uint8)
    return rgb


def render_polar_text_strip(text, strip_w, strip_h, font_size, y_offset=0, spacing=1.0):
    """Render bold text onto a horizontal grayscale strip (0..1 float32) for polar mapping."""
    img = Image.new('L', (strip_w, strip_h), 0)
    draw = ImageDraw.Draw(img)
    font = load_font(font_size)

    # Measure total width with custom spacing
    advances = []
    for ch in text:
        bbox = draw.textbbox((0, 0), ch, font=font)
        adv = max(bbox[2] - bbox[0], font_size * 0.30) * spacing
        advances.append(adv)
    total_w = sum(advances)
    x = (strip_w - total_w) * 0.5
    cy = strip_h * 0.5 + y_offset

    for ch, adv in zip(text, advances):
        bbox = draw.textbbox((0, 0), ch, font=font)
        ch_w = bbox[2] - bbox[0]
        ch_h = bbox[3] - bbox[1]
        draw.text((x + (adv - ch_w) * 0.5 - bbox[0], cy - ch_h * 0.5 - bbox[1]), ch, fill=255, font=font)
        x += adv

    # Slight blur for clean beveled emboss slopes in normal map
    img = img.filter(ImageFilter.GaussianBlur(radius=1.1))
    return np.asarray(img, dtype=np.float32) / 255.0


def map_polar_text(r_uv, theta_cw, text, r_center, r_band_h, theta_center_deg, arc_span_deg,
                   font_size=34, spacing=1.08, flip_bottom=False):
    """
    Sample horizontal text strip onto polar annulus.
    theta_cw: 0 at 12 o'clock, increases clockwise (-pi..pi or 0..2pi).
    """
    strip_w = 1600
    strip_h = 96
    strip = render_polar_text_strip(text, strip_w, strip_h, font_size=font_size, spacing=spacing)

    tc = math.radians(theta_center_deg)
    dtheta = np.arctan2(np.sin(theta_cw - tc), np.cos(theta_cw - tc))
    half_arc = math.radians(arc_span_deg) * 0.5

    if flip_bottom:
        u_s = 0.5 - dtheta / (2.0 * half_arc)
        v_s = 0.5 + (r_uv - r_center) / r_band_h
    else:
        u_s = 0.5 + dtheta / (2.0 * half_arc)
        v_s = 0.5 - (r_uv - r_center) / r_band_h

    mask = (u_s >= 0.0) & (u_s <= 1.0) & (v_s >= 0.0) & (v_s <= 1.0)
    out = np.zeros_like(r_uv, dtype=np.float32)
    if not np.any(mask):
        return out

    col = np.clip((u_s[mask] * (strip_w - 1)).astype(np.int32), 0, strip_w - 1)
    row = np.clip((v_s[mask] * (strip_h - 1)).astype(np.int32), 0, strip_h - 1)
    out[mask] = strip[row, col]
    return out


def build_sidewall_quadrant(size, is_outer=True, seed=10):
    """
    Build height (0..1), albedo_delta (-1..1), roughness (0..1) for one sidewall quadrant (size x size).
    UV0 annulus: center at (0.5, 0.5) of quadrant, radius 0.290..0.470 of quadrant size
    (which equals r_uv 0.145..0.235 of the full 2048 texture).
    """
    ys = (np.arange(size, dtype=np.float32) + 0.5) / size
    xs = (np.arange(size, dtype=np.float32) + 0.5) / size
    # Quadrant UV: u_q = xs, v_q = 1 - ys -> full-tex offset from center is (u_q - 0.5)*0.5, (v_q - 0.5)*0.5
    du = (xs[None, :] - 0.5) * 0.5
    dv = ((1.0 - ys)[:, None] - 0.5) * 0.5
    r_uv = np.sqrt(du * du + dv * dv)
    # theta_cw = 0 at top (+dv), +pi/2 at right (+du)
    theta_cw = np.arctan2(du, dv)

    r_in = 0.145
    r_out = 0.235
    rn = (r_uv - r_in) / (r_out - r_in)  # 0 at rim bead, 1 at shoulder edge

    # Fine vulcanized rubber grain (isotropic micro-noise)
    grain = fbm_tileable(size, size, [
        (32, 32, 0.15),
        (96, 96, 0.25),
        (256, 256, 0.35),
        (512, 512, 0.25),
    ], seed=seed)

    height = (grain - 0.5) * 0.11

    # Pronounced concentric molded structural ribs (signature detail of 18-inch F1 sidewalls!)
    # 1. Molded rim-protector kerb step near rn = 0.06..0.14
    rim_rib = smoothstep(0.04, 0.07, rn) * (1.0 - smoothstep(0.12, 0.15, rn))
    height += rim_rib * 0.32
    # Crisp groove right above rim protector
    height -= np.exp(-((rn - 0.155) / 0.008) ** 2) * 0.20

    # 2. Bold concentric inner & outer mold bead rings framing the graphic & text bands
    ring1 = np.exp(-((rn - 0.275) / 0.009) ** 2) * 0.30
    ring1_in = np.exp(-((rn - 0.250) / 0.007) ** 2) * (-0.18)
    ring2 = np.exp(-((rn - 0.755) / 0.009) ** 2) * 0.32
    ring2_out = np.exp(-((rn - 0.780) / 0.007) ** 2) * (-0.18)
    ring3 = np.exp(-((rn - 0.895) / 0.011) ** 2) * 0.26
    height += ring1 + ring1_in + ring2 + ring2_out + ring3

    # 3. Crisp radial micro-serrations inside the mid-sidewall band (rn 0.29..0.74)
    band_zone = smoothstep(0.28, 0.30, rn) * (1.0 - smoothstep(0.73, 0.75, rn))
    micro_ribs = 0.5 + 0.5 * np.sin(theta_cw * 320.0)
    height += band_zone * (micro_ribs - 0.5) * 0.11

    # 4. Molded shoulder buttress ribs near upper sidewall (rn 0.90..0.98)
    sh_zone = smoothstep(0.89, 0.91, rn) * (1.0 - smoothstep(0.97, 1.00, rn))
    sh_ribs = np.sin(theta_cw * 72.0)
    height += sh_zone * sh_ribs * 0.10

    # 5. High-relief embossed molded generic technical rubber lettering in the normal map!
    emboss = np.zeros_like(r_uv, dtype=np.float32)
    if is_outer:
        # Lower technical spec arc (rn ~ 0.205, between rim-protector and compound ring)
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'FORMULA GP-26  •  COMPETITION RADIAL',
            r_center=r_in + 0.205 * (r_out - r_in), r_band_h=0.015,
            theta_center_deg=0.0, arc_span_deg=146.0, font_size=38, spacing=1.08, flip_bottom=False
        ))
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'TUBELESS  •  18 INCH  •  RACING SLICK',
            r_center=r_in + 0.205 * (r_out - r_in), r_band_h=0.015,
            theta_center_deg=180.0, arc_span_deg=146.0, font_size=38, spacing=1.08, flip_bottom=False
        ))
        # Upper-shoulder molded technical & rotation markings (rn ~ 0.835, cleanly above compound ring!)
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'ROTATION  >>>  335/720-18',
            r_center=r_in + 0.835 * (r_out - r_in), r_band_h=0.015,
            theta_center_deg=90.0, arc_span_deg=82.0, font_size=38, spacing=1.06, flip_bottom=False
        ))
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'ROTATION  >>>  FORGED R18',
            r_center=r_in + 0.835 * (r_out - r_in), r_band_h=0.015,
            theta_center_deg=-90.0, arc_span_deg=82.0, font_size=38, spacing=1.06, flip_bottom=False
        ))
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'OUTSIDE  •  GP26 SPEC',
            r_center=r_in + 0.835 * (r_out - r_in), r_band_h=0.015,
            theta_center_deg=0.0, arc_span_deg=70.0, font_size=38, spacing=1.08, flip_bottom=False
        ))
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'PRO SERIES  •  RACING',
            r_center=r_in + 0.835 * (r_out - r_in), r_band_h=0.015,
            theta_center_deg=180.0, arc_span_deg=70.0, font_size=38, spacing=1.08, flip_bottom=False
        ))
    else:
        # Inner sidewall: molded generic structural specs & inside marker
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'INSIDE  •  FORMULA GP-26  •  R18',
            r_center=r_in + 0.48 * (r_out - r_in), r_band_h=0.017,
            theta_center_deg=0.0, arc_span_deg=136.0, font_size=40, spacing=1.08, flip_bottom=False
        ))
        emboss = np.maximum(emboss, map_polar_text(
            r_uv, theta_cw, 'COMPETITION RADIAL  •  TUBELESS',
            r_center=r_in + 0.48 * (r_out - r_in), r_band_h=0.017,
            theta_center_deg=180.0, arc_span_deg=136.0, font_size=40, spacing=1.08, flip_bottom=False
        ))

    height += emboss * 0.52

    # Mold vent spew dots (tiny 1.5mm bumps around rn = 0.91 every 15 deg)
    spew_ang = ((theta_cw + math.pi) % (2.0 * math.pi / 24.0)) - (math.pi / 24.0)
    spew_d = np.sqrt(((rn - 0.91) * 0.09) ** 2 + (spew_ang * r_uv) ** 2)
    height += np.exp(-(spew_d / 0.0011) ** 2) * 0.24

    # Roughness: deep matte vulcanized sidewall (0.78..0.88), smoother sheen on molded ribs & embossed letters
    rough = 0.82 + (grain - 0.5) * 0.10 - band_zone * 0.04 - np.maximum(ring1 + ring2 + ring3, 0.0) * 0.55 - emboss * 0.22
    rough = np.clip(rough, 0.48, 0.92)

    # Rich deep black-charcoal rubber albedo with subtle highlight on raised molded rubber lettering & ribs
    albedo_val = 0.088 + (grain - 0.5) * 0.014 - band_zone * 0.008 + emboss * 0.024 + rim_rib * 0.010
    albedo_val += smoothstep(0.85, 1.0, rn) * 0.008
    albedo_val = np.clip(albedo_val, 0.055, 0.145)

    return height, albedo_val, rough


def build_tread_maps(w, h):
    """
    Build tread top-half maps (h x w, where h = 1024, w = 2048).
    v goes from 1.0 (row 0, outer shoulder) down to 0.5 (row h-1, inner shoulder).
    Active mesh uses v in [0.52, 0.98], so v_t = (v - 0.75) / 0.23 in [-1, +1].
    +u = forward rotation direction (top of tyre moving toward +Z).
    Delivers authentic racing slick rubber: slightly glossy hot-scrubbed center contact patch,
    directional circumferential abrasion micro-grain, distinct graining + picked-up rubber
    marbles/clag band along outer shoulders, and deep wear-depth indicator holes.
    """
    u = (np.arange(w, dtype=np.float32) + 0.5) / w  # 0..1 periodic
    v = 1.0 - (np.arange(h, dtype=np.float32) + 0.5) / (2.0 * h)  # 1.0 -> 0.5
    vt = (v - 0.75) / 0.23  # -1..+1 across tread, 0 = center
    avt = np.abs(vt)[:, None]  # (h, 1)
    u2 = u[None, :]  # (1, w)

    # 1. High-frequency vulcanized rubber micro-pebble grain
    fine_grain = fbm_tileable(h, w, [
        (64, 128, 0.12),
        (192, 384, 0.23),
        (384, 768, 0.35),
        (512, 1024, 0.30),
    ], seed=42)

    # 2. Directional circumferential tarmac scrubbing & thermal-wave wear streaks
    scrub_streaks = fbm_tileable(h, w, [
        (32, 6, 0.25),
        (96, 16, 0.35),
        (256, 48, 0.40),
    ], seed=77)

    # 3. Diagonal/lateral graining ripples (characteristic of F1 front/rear thermal graining!)
    graining_wave = fbm_tileable(h, w, [
        (64, 256, 0.45),
        (128, 512, 0.55),
    ], seed=151)

    # 4. Discrete picked-up rubber marbles / clag pebbles concentrated in off-line shoulder bands!
    rng_m = np.random.default_rng(31415)
    marble_noise = fbm_tileable(h, w, [
        (96, 192, 0.30),
        (256, 512, 0.40),
        (512, 1024, 0.30),
    ], seed=209)
    # Threshold sharply into raised rubber clag specks + scatter explicit crisp 1.5-4mm marble blobs
    clag_specks = smoothstep(0.64, 0.80, marble_noise)
    # Scatter ~2400 tiny realistic picked-up rubber marble blobs along both pickup bands (|vt| 0.60..0.93)
    marble_field = np.zeros((h, w), dtype=np.float32)
    n_blobs = 2200
    b_u = rng_m.integers(0, w, size=n_blobs)
    b_side = rng_m.choice([-1.0, 1.0], size=n_blobs)
    # Concentrated peak around |vt| ~ 0.76 (edge of contact patch / off-line pickup zone!)
    b_vt = b_side * np.clip(rng_m.normal(0.77, 0.085, size=n_blobs), 0.54, 0.94)
    b_v = 0.75 + b_vt * 0.23
    b_row = np.clip(((1.0 - b_v) * 2.0 * h).astype(np.int32), 4, h - 5)
    b_rad = rng_m.integers(1, 4, size=n_blobs)
    b_amp = rng_m.uniform(0.45, 1.0, size=n_blobs).astype(np.float32)
    for r0, c0, rad, amp in zip(b_row, b_u, b_rad, b_amp):
        r_lo, r_hi = max(0, r0 - rad), min(h, r0 + rad + 1)
        for dr in range(r_lo - r0, r_hi - r0):
            rr = r0 + dr
            for dc in range(-rad, rad + 1):
                d2 = dr * dr + dc * dc
                if d2 <= rad * rad + 0.5:
                    cc = (c0 + dc) % w
                    val = amp * (1.0 - d2 / ((rad + 0.7) ** 2))
                    if val > marble_field[rr, cc]:
                        marble_field[rr, cc] = val

    # Wear zones across tread width:
    # - Hot glossy worn center contact patch: |vt| < 0.58 (satin-glossy rubber sheen!)
    worn_center = 1.0 - smoothstep(0.42, 0.66, avt)
    # - Graining & scrubbed transition band: |vt| in [0.46, 0.78]
    grain_band = smoothstep(0.40, 0.56, avt) * (1.0 - smoothstep(0.72, 0.86, avt))
    # - Marbles / clag pickup shoulder band: |vt| in [0.58, 0.94]
    pickup_band = smoothstep(0.54, 0.68, avt) * (1.0 - smoothstep(0.88, 0.98, avt))
    # - Outer unworn molded shoulder edge: |vt| > 0.88
    outer_edge = smoothstep(0.84, 0.96, avt)

    # --- 1. SLICK HEIGHT (rich micro-texture + graining ripples + raised rubber marbles!) ---
    h_slick = (fine_grain - 0.5) * 0.19
    h_slick += (scrub_streaks - 0.5) * 0.14 * (0.4 + 0.6 * worn_center)
    h_slick += (graining_wave - 0.5) * 0.16 * grain_band
    # Raised clag & picked-up rubber marbles in the pickup shoulder band!
    h_slick += (clag_specks * 0.28 + marble_field * 0.42) * pickup_band
    # Faint central mold seam ridge (faintly worn down in center)
    h_slick += np.exp(-(avt / 0.007) ** 2) * 0.055
    # Authentic F1 slick wear-depth indicator holes (4 tracks across tread, 8 around circumference)
    hole_tracks = [-0.54, -0.18, 0.18, 0.54]
    n_holes = 8
    hole_mask_all = np.zeros((h, w), dtype=np.float32)
    for idx_t, vt0 in enumerate(hole_tracks):
        phase = (idx_t % 2) * (0.5 / n_holes)
        du_h = ((u2 - phase) * n_holes + 0.5) % 1.0 - 0.5
        dist_u = du_h * (2.26 / n_holes)
        dist_v = (vt[:, None] - vt0) * 0.22
        r_hole = np.sqrt(dist_u * dist_u + dist_v * dist_v)
        hole = 1.0 - smoothstep(0.0020, 0.0036, r_hole)
        hole_mask_all = np.maximum(hole_mask_all, hole)
    h_slick -= hole_mask_all * 0.78

    # --- 2. SLICK ALBEDO (deep authentic carbon-black rubber, NOT flat grey plastic!) ---
    # Deep vulcanized rubber: dark charcoal ~0.075 on unworn edges, subtle warm-dark scrubbed sheen ~0.105 in center,
    # dusty matte charcoal-grey variation on picked-up marbles & graining streaks!
    albedo = np.broadcast_to(0.080 + 0.022 * worn_center, (h, w)).astype(np.float32).copy()
    albedo += (scrub_streaks - 0.5) * 0.036 * (0.3 + 0.7 * worn_center)
    albedo += (graining_wave - 0.5) * 0.024 * grain_band
    albedo += (fine_grain - 0.5) * 0.018
    # Picked-up marbles look slightly dusty/contrasted against darker base rubber
    albedo += (clag_specks * 0.026 + marble_field * 0.038) * pickup_band
    albedo -= outer_edge * 0.010
    albedo -= hole_mask_all * 0.055
    albedo = np.clip(albedo, 0.035, 0.165)

    # --- 3. SLICK ROUGHNESS (dramatic glossy-worn center vs grainy mid vs dusty matte marbles!) ---
    # Hot scrubbed center contact patch: 0.34..0.44 (catches realistic sunlight specular ribbon in chase cam!)
    # Graining transition: 0.52..0.68
    # Marbles pickup band & shoulders: 0.76..0.92 (rich matte contrast against glossy center!)
    rough = np.broadcast_to(0.82 - 0.44 * worn_center, (h, w)).astype(np.float32).copy()
    rough += (scrub_streaks - 0.5) * 0.14 * worn_center
    rough += (graining_wave - 0.5) * 0.14 * grain_band
    rough += (fine_grain - 0.5) * 0.10
    rough += (clag_specks * 0.14 + marble_field * 0.18) * pickup_band
    rough += hole_mask_all * 0.25
    rough = np.clip(rough, 0.30, 0.94)

    # --- 4. INTERMEDIATE TREAD HEIGHT (36 pitches around circumference) ---
    h_inter = (fine_grain - 0.5) * 0.065
    n_inter = 36
    # Two continuous circumferential drainage channels near center
    c_ch1 = 1.0 - smoothstep(0.018, 0.030, np.abs(avt - 0.11))
    # Secondary narrower outer circumferential channel
    c_ch2 = 1.0 - smoothstep(0.012, 0.022, np.abs(avt - 0.46))

    # Swept directional chevron grooves: apex points in +u (forward at top of tyre), sweeps back in -u toward shoulder!
    # Slight half-pitch offset between left (vt < 0) and right (vt > 0) for authentic acoustics/realism
    side_phase = np.where(vt[:, None] >= 0.0, 0.0, 0.35 / n_inter)
    sweep_i = 0.019 * avt + 0.015 * (avt ** 1.8)
    ph_main = ((u2 + sweep_i + side_phase) * n_inter) % 1.0
    d_main = np.minimum(ph_main, 1.0 - ph_main)
    # Main groove width slightly widens toward shoulder
    w_main = 0.095 + 0.035 * avt
    g_main = (1.0 - smoothstep(w_main * 0.65, w_main * 1.15, d_main)) * smoothstep(0.10, 0.15, avt) * (1.0 - smoothstep(0.92, 0.99, avt))

    # Center rib angled tie-sipes
    sweep_c = 0.014 * avt
    ph_c = ((u2 + sweep_c + side_phase) * n_inter) % 1.0
    d_c = np.minimum(ph_c, 1.0 - ph_c)
    g_center = (1.0 - smoothstep(0.055, 0.10, d_c)) * (1.0 - smoothstep(0.08, 0.12, avt)) * 0.72

    # Interleaved outer shoulder relief sipes (between main grooves)
    ph_sub = ((u2 + sweep_i + side_phase + 0.5 / n_inter) * n_inter) % 1.0
    d_sub = np.minimum(ph_sub, 1.0 - ph_sub)
    g_sub = (1.0 - smoothstep(0.045, 0.09, d_sub)) * smoothstep(0.45, 0.52, avt) * (1.0 - smoothstep(0.92, 0.99, avt)) * 0.80

    groove_inter = np.maximum(c_ch1 * 0.95, c_ch2 * 0.75)
    groove_inter = np.maximum(groove_inter, g_main)
    groove_inter = np.maximum(groove_inter, g_center)
    groove_inter = np.clip(np.maximum(groove_inter, g_sub), 0.0, 1.0)
    h_inter -= groove_inter * 1.15

    # --- 5. FULL WET TREAD HEIGHT (30 bold pitches around circumference) ---
    h_wet = (fine_grain - 0.5) * 0.065
    n_wet = 30
    side_phase_w = np.where(vt[:, None] >= 0.0, 0.0, 0.50 / n_wet)

    # Two wide deep circumferential evacuation channels
    wc1 = 1.0 - smoothstep(0.026, 0.042, np.abs(avt - 0.16))
    wc2 = 1.0 - smoothstep(0.022, 0.036, np.abs(avt - 0.52))
    # Narrow central zig-zag spine groove
    w_zig = 0.015 * np.sin(u2 * n_wet * 2.0 * math.pi)
    wc0 = (1.0 - smoothstep(0.012, 0.024, np.abs(vt[:, None] - w_zig))) * 0.85

    # Aggressive curved V-grooves sweeping sharply rearward from center to shoulder
    sweep_w = 0.028 * avt + 0.024 * (avt ** 1.7)
    ph_w = ((u2 + sweep_w + side_phase_w) * n_wet) % 1.0
    d_w = np.minimum(ph_w, 1.0 - ph_w)
    w_groove = 0.145 + 0.045 * avt
    gw_main = (1.0 - smoothstep(w_groove * 0.62, w_groove * 1.12, d_w)) * smoothstep(0.03, 0.08, avt) * (1.0 - smoothstep(0.94, 1.01, avt))

    # Outer shoulder water-eject notch
    ph_w2 = ((u2 + sweep_w + side_phase_w + 0.5 / n_wet) * n_wet) % 1.0
    d_w2 = np.minimum(ph_w2, 1.0 - ph_w2)
    gw_sub = (1.0 - smoothstep(0.065, 0.11, d_w2)) * smoothstep(0.53, 0.60, avt) * (1.0 - smoothstep(0.94, 1.01, avt)) * 0.90

    groove_wet = np.maximum(wc0, wc1)
    groove_wet = np.maximum(groove_wet, wc2 * 0.92)
    groove_wet = np.maximum(groove_wet, gw_main * 1.05)
    groove_wet = np.clip(np.maximum(groove_wet, gw_sub), 0.0, 1.0)
    h_wet -= groove_wet * 1.65

    return h_slick, h_inter, h_wet, albedo, rough


def generate_tyre_textures(size=2048):
    half = size // 2
    print(f'[tex] generating {size}x{size} tyre maps...')

    h_slick_t, h_inter_t, h_wet_t, alb_t, rgh_t = build_tread_maps(size, half)
    h_out_sw, alb_out_sw, rgh_out_sw = build_sidewall_quadrant(half, is_outer=True, seed=11)
    h_in_sw, alb_in_sw, rgh_in_sw = build_sidewall_quadrant(half, is_outer=False, seed=29)

    # Assemble full 2048x2048 maps
    albedo = np.zeros((size, size), dtype=np.float32)
    albedo[:half, :] = alb_t
    albedo[half:, :half] = alb_out_sw
    albedo[half:, half:] = alb_in_sw

    rough = np.zeros((size, size), dtype=np.float32)
    rough[:half, :] = rgh_t
    rough[half:, :half] = rgh_out_sw
    rough[half:, half:] = rgh_in_sw

    # Subtle cool-charcoal tint for rubber (not pure neutral grey)
    alb_rgb = np.empty((size, size, 3), dtype=np.uint8)
    alb_rgb[..., 0] = np.clip(albedo * 0.97 * 255.0, 0, 255).astype(np.uint8)
    alb_rgb[..., 1] = np.clip(albedo * 0.98 * 255.0, 0, 255).astype(np.uint8)
    alb_rgb[..., 2] = np.clip(albedo * 1.03 * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(alb_rgb, mode='RGB').save(os.path.join(OUT_DIR, 'tyre_albedo.png'), optimize=True)

    rgh_u8 = np.clip(rough * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(rgh_u8, mode='L').save(os.path.join(OUT_DIR, 'tyre_rough.png'), optimize=True)

    # Build normal maps separately per region (so zero bleed across quadrant borders!)
    n_out_sw = height_to_normal(h_out_sw, strength=5.8, wrap_x=False)
    n_in_sw = height_to_normal(h_in_sw, strength=4.8, wrap_x=False)

    for fname, h_tread, strength in [
        ('tyre_normal.png', h_slick_t, 5.2),
        ('tyre_inter_normal.png', h_inter_t, 5.6),
        ('tyre_wet_normal.png', h_wet_t, 6.2),
    ]:
        n_tread = height_to_normal(h_tread, strength=strength, wrap_x=True)
        full_n = np.empty((size, size, 3), dtype=np.uint8)
        full_n[:half, :, :] = n_tread
        full_n[half:, :half, :] = n_out_sw
        full_n[half:, half:, :] = n_in_sw
        Image.fromarray(full_n, mode='RGB').save(os.path.join(OUT_DIR, fname), optimize=True)
        print(f'[tex] saved {fname}')


def generate_wheel_textures(size=1024):
    """Forged magnesium brushed/machined normal & roughness maps (radial + fine anodized grain)."""
    print(f'[tex] generating {size}x{size} wheel maps...')
    ys = (np.arange(size, dtype=np.float32) + 0.5) / size - 0.5
    xs = (np.arange(size, dtype=np.float32) + 0.5) / size - 0.5
    r = np.sqrt(xs[None, :] ** 2 + ys[:, None] ** 2)
    ang = np.arctan2(ys[:, None], xs[None, :])

    grain = fbm_tileable(size, size, [(32, 32, 0.25), (128, 128, 0.35), (384, 384, 0.40)], seed=201)
    # Fine concentric lathe/CNC turning marks
    lathe = np.sin(r * 420.0 * math.pi) * 0.35 + np.sin(r * 980.0 * math.pi) * 0.20
    # Subtle forged directional grain
    radial = np.sin(ang * 120.0) * 0.15

    h = (grain - 0.5) * 0.22 + lathe * 0.08 + radial * 0.03
    n_rgb = height_to_normal(h, strength=1.8, wrap_x=True)
    Image.fromarray(n_rgb, mode='RGB').save(os.path.join(OUT_DIR, 'wheel_normal.png'), optimize=True)

    rough = np.clip(0.32 + (grain - 0.5) * 0.12 - lathe * 0.03, 0.18, 0.52)
    Image.fromarray((rough * 255.0).astype(np.uint8), mode='L').save(os.path.join(OUT_DIR, 'wheel_rough.png'), optimize=True)


def generate_brake_textures(size=1024):
    """
    Carbon-carbon F1 brake disc friction-face textures (planar polar UV centered at 0.5, 0.5,
    disc outer radius mapped to r_uv = 0.48, inner friction radius ~ 0.30).
    """
    print(f'[tex] generating {size}x{size} brake disc maps...')
    ys = (np.arange(size, dtype=np.float32) + 0.5) / size - 0.5
    xs = (np.arange(size, dtype=np.float32) + 0.5) / size - 0.5
    r = np.sqrt(xs[None, :] ** 2 + ys[:, None] ** 2)
    ang = np.arctan2(ys[:, None], xs[None, :])

    # Concentric carbon-pad burnish tracks (signature look of used F1 carbon brakes!)
    burnish = (
        np.sin(r * 190.0 * math.pi) * 0.30 +
        np.sin(r * 430.0 * math.pi + 1.3) * 0.25 +
        np.sin(r * 870.0 * math.pi + 0.7) * 0.18
    )
    grain = fbm_tileable(size, size, [(32, 32, 0.25), (128, 128, 0.35), (384, 384, 0.40)], seed=303)

    # Dense radial swept chevron rows of tiny cross-drilled cooling holes (like real F1 carbon rotors!)
    holes = np.zeros_like(r, dtype=np.float32)
    n_rows = 36
    # 5 concentric hole rings across friction band r in [0.315, 0.455]
    r_rings = [0.328, 0.356, 0.384, 0.412, 0.440]
    for ri, rr in enumerate(r_rings):
        ang_shift = ri * 0.022  # subtle swept chevron curve
        d_ang = ((ang - ang_shift) * n_rows / (2.0 * math.pi) + 0.5) % 1.0 - 0.5
        arc_d = d_ang * (2.0 * math.pi * rr / n_rows)
        rad_d = r - rr
        d = np.sqrt(arc_d * arc_d + rad_d * rad_d)
        holes = np.maximum(holes, 1.0 - smoothstep(0.0042, 0.0066, d))

    # 12 shallow radial de-glazing slots (optional motorsport accent)
    d_slot_ang = ((ang * 12.0 / (2.0 * math.pi) + 0.5) % 1.0) - 0.5
    slot_w = np.abs(d_slot_ang * 2.0 * math.pi * np.maximum(r, 0.1) / 12.0)
    slots = (1.0 - smoothstep(0.0022, 0.0040, slot_w)) * smoothstep(0.31, 0.325, r) * (1.0 - smoothstep(0.455, 0.47, r))

    h = (grain - 0.5) * 0.12 + burnish * 0.10 - holes * 1.15 - slots * 0.38
    n_rgb = height_to_normal(h, strength=4.5, wrap_x=False)
    Image.fromarray(n_rgb, mode='RGB').save(os.path.join(OUT_DIR, 'brake_disc_normal.png'), optimize=True)

    # Albedo: dark graphite-slate carbon with slightly brighter burnished metal/carbon sheen tracks & dark holes
    pad_band = smoothstep(0.30, 0.32, r) * (1.0 - smoothstep(0.46, 0.48, r))
    val = 0.18 + 0.07 * pad_band + burnish * 0.038 * pad_band + (grain - 0.5) * 0.03 - holes * 0.18 - slots * 0.07
    val = np.clip(val, 0.025, 0.34)
    alb = np.empty((size, size, 3), dtype=np.uint8)
    alb[..., 0] = np.clip(val * 1.02 * 255.0, 0, 255).astype(np.uint8)
    alb[..., 1] = np.clip(val * 0.99 * 255.0, 0, 255).astype(np.uint8)
    alb[..., 2] = np.clip(val * 0.97 * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(alb, mode='RGB').save(os.path.join(OUT_DIR, 'brake_disc_albedo.png'), optimize=True)

    # Roughness: smoother polished carbon in friction tracks (0.34..0.48), rougher inside holes & edges (0.78)
    rough = 0.62 - 0.22 * pad_band - burnish * 0.06 * pad_band + (grain - 0.5) * 0.08 + holes * 0.35
    rough = np.clip(rough, 0.26, 0.92)
    Image.fromarray((rough * 255.0).astype(np.uint8), mode='L').save(os.path.join(OUT_DIR, 'brake_disc_rough.png'), optimize=True)


def generate_tyre_band_texture(w=2048, h=256):
    """
    Generate crisp white-on-transparent RGBA compound band strip texture ('tyre_band.png')
    matching TyreBand_XX ring UV0:
      u in [0, 1]: clockwise around circumference starting at 12 o'clock (0 = top, 0.25 = 3 o'clock, 0.5 = 6 o'clock, 0.75 = 9 o'clock)
      v in [0, 1]: inner radius (v=0, bottom of image) to outer radius (v=1, top of image)
    Accounts for the ~4.0x circumferential stretch ratio (circumference ~1.82m vs band height ~0.056m)
    by pre-condensing the crisp bold lettering horizontally so it reads at authentic wide racing
    proportions on the 3D sidewall with clean gaps before the twin curved compound stripes.
    """
    print(f'[tex] generating {w}x{h} tyre_band.png (ring UV strip)...')
    alpha = Image.new('L', (w, h), 0)
    draw = ImageDraw.Draw(alpha)

    def px(u, v):
        return (u * w, (1.0 - v) * h)

    # Two bold curved compound stripe arcs at 3 o'clock (u: 0.155..0.345) and 9 o'clock (u: 0.655..0.845)
    for u0, u1 in ((0.155, 0.345), (0.655, 0.845)):
        # Main bold racing stripe (v: 0.34..0.68) with sporty slanted ends
        poly = [px(u0, 0.34), px(u1, 0.34), px(u1 + 0.010, 0.68), px(u0 + 0.010, 0.68)]
        draw.polygon(poly, fill=255)
        # Sleek thinner inner companion pinstripe (v: 0.18..0.26)
        poly2 = [px(u0 + 0.012, 0.18), px(u1 - 0.012, 0.18), px(u1 - 0.006, 0.26), px(u0 + 0.018, 0.26)]
        draw.polygon(poly2, fill=240)

    # Pre-condensed crisp motorsport lettering at 12 o'clock (u=0.0) and 6 o'clock (u=0.50)
    # Physical strip ratio = (2*pi*0.29 / 0.056) = 32.5 : 1; image ratio = 2048/256 = 8.0 : 1 -> 4.06x stretch in u.
    # Condensing rendered text by 1 / 3.20 horizontally gives crisp 1.27x bold racing aspect on the 3D tyre!
    font = load_font(156)

    def stamp_centered_text(text, u_center, v_center=0.52, squash_x=3.20):
        # Render at 2x oversampled crisp resolution then resize with LANCZOS for razor-sharp edges
        tmp = Image.new('L', (2400, 260), 0)
        td = ImageDraw.Draw(tmp)
        advs = []
        for ch in text:
            bb = td.textbbox((0, 0), ch, font=font)
            advs.append(max(bb[2] - bb[0], 46) * 1.16)
        tot = int(sum(advs)) + 40
        x = (2400 - tot) * 0.5 + 20
        for ch, adv in zip(text, advs):
            bb = td.textbbox((0, 0), ch, font=font)
            cw = bb[2] - bb[0]
            ch_h = bb[3] - bb[1]
            td.text((x + (adv - cw) * 0.5 - bb[0], 130 - ch_h * 0.5 - bb[1]), ch, fill=255, font=font)
            x += adv
        # Crop tight horizontally around rendered ink
        bbox = tmp.getbbox()
        if not bbox:
            return
        cropped = tmp.crop((bbox[0] - 4, 0, bbox[2] + 4, 260))
        target_w = max(8, int(round(cropped.width / squash_x)))
        target_h = int(round(h * 0.72))  # ~184 px tall -> crisp ~31mm letters on sidewall
        resized = cropped.resize((target_w, target_h), Image.Resampling.LANCZOS)
        # Paste centered at u_center with periodic wrap across u=0 / u=1
        cx = int(round(u_center * w))
        y0 = int(round((1.0 - v_center) * h - target_h * 0.5))
        for shift in (-w, 0, w):
            x0 = cx + shift - target_w // 2
            if x0 + target_w > 0 and x0 < w:
                alpha.paste(resized, (x0, y0), resized)

    stamp_centered_text('FORMULA GP', 0.0, v_center=0.52, squash_x=3.25)
    stamp_centered_text('PRO RACING', 0.5, v_center=0.52, squash_x=3.25)

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[..., 0] = 255
    rgba[..., 1] = 255
    rgba[..., 2] = 255
    rgba[..., 3] = np.asarray(alpha, dtype=np.uint8)
    Image.fromarray(rgba, mode='RGBA').save(os.path.join(OUT_DIR, 'tyre_band.png'), optimize=True)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    generate_tyre_textures(2048)
    generate_tyre_band_texture(2048, 256)
    generate_wheel_textures(1024)
    generate_brake_textures(1024)
    print('[tex] all textures written to', OUT_DIR)


if __name__ == '__main__':
    main()
