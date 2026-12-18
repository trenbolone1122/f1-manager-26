#!/usr/bin/env python3
"""
Generate high-resolution (4096x4096) crisp motorsport graphic print atlas for the
steering wheel (`assets/textures/controls/wheel_print.png`) and its UV manifest
(`assets-src/blender/controls/atlas_manifest.json`), plus the cockpit controls
decal atlas (`assets/textures/controls/cockpit_print.png` + `cockpit_manifest.json`).

Uses Pillow with 2x supersampling on curved/rotated elements for razor-sharp
anti-aliased edges at 43 cm cockpit viewing distance.
All markings are original generic motorsport functions (no real team/brand marks).
"""
import json
import math
import os
from PIL import Image, ImageDraw, ImageFont

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..', '..'))
OUT_TEX_DIR = os.path.join(PROJECT_ROOT, 'assets', 'textures', 'controls')
os.makedirs(OUT_TEX_DIR, exist_ok=True)

# Find best available bold condensed / clean sans-serif font on both sandbox and render pod
FONT_CANDIDATES_BOLD = [
    '/usr/share/fonts/truetype/roboto/unhinted/RobotoCondensed-Bold.ttf',
    '/usr/share/fonts/truetype/roboto/unhinted/RobotoCondensed-Medium.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
]
FONT_CANDIDATES_REG = [
    '/usr/share/fonts/truetype/roboto/unhinted/RobotoCondensed-Regular.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
]
FONT_CANDIDATES_MONO = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf',
]


def _pick_font(candidates):
    for p in candidates:
        if os.path.exists(p):
            return p
    return None


FONT_BOLD = _pick_font(FONT_CANDIDATES_BOLD)
FONT_REG = _pick_font(FONT_CANDIDATES_REG) or FONT_BOLD
FONT_MONO = _pick_font(FONT_CANDIDATES_MONO) or FONT_BOLD


def get_font(path, size):
    if path:
        return ImageFont.truetype(path, int(round(size)))
    return ImageFont.load_default()


def draw_centered_text(draw, xy, text, font, fill, stroke_width=0, stroke_fill=None):
    cx, cy = xy
    bbox = draw.textbbox((0, 0), text, font=font, stroke_width=stroke_width)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = cx - tw / 2.0 - bbox[0]
    ty = cy - th / 2.0 - bbox[1]
    draw.text((tx, ty), text, font=font, fill=fill, stroke_width=stroke_width, stroke_fill=stroke_fill)


def hex_rgba(h, a=255):
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def luma(rgb):
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255.0


def build_wheel_atlas():
    """Build 4096x4096 wheel_print.png + atlas_manifest.json.
    UV coordinates in manifest follow Blender convention:
      u in [0, 1] left -> right
      v in [0, 1] bottom -> top (so pixel y=0 is v=1, pixel y=S is v=0)
    """
    S = 4096
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    rects = {}

    def put_rect(name, x, y, w, h):
        # Inset by 2 px for clean mipmap padding
        pad = 2
        u0 = (x + pad) / S
        u1 = (x + w - pad) / S
        v1 = 1.0 - (y + pad) / S
        v0 = 1.0 - (y + h - pad) / S
        rects[name] = [u0, v0, u1, v1]

    # ------------------------------------------------------------------
    # 1. BUTTON CAP LEGENDS (12 caps, each 512x512 cell at y = 0..1024)
    #    Transparent background with crisp printed ink & subtle ring border
    #    so the underlying coloured 3D button material shows through!
    # ------------------------------------------------------------------
    # (key, label, ink_hex, sub_ring_hex_or_None)
    BUTTON_CAPS = [
        ('cap_OT',    'OT',    '#ffffff', '#e6c8ff'),
        ('cap_N',     'N',     '#07140a', '#0a2b12'),
        ('cap_P10',   '+10',   '#0b0d10', '#2b3038'),
        ('cap_RCH',   'RCH',   '#140802', '#3a1804'),
        ('cap_MARK',  'MARK',  '#ffffff', '#a6dcff'),
        ('cap_AERO',  'AERO',  '#e8f6ff', '#4bc0ff'),
        ('cap_PIT',   'PIT',   '#120e00', '#382a00'),
        ('cap_RADIO', 'RADIO', '#ffffff', '#ffd0d4'),
        ('cap_OK',    'OK',    '#0b0d10', '#2b3038'),
        ('cap_M1',    '-1',    '#120e00', '#382a00'),
        ('cap_BOX',   'BOX',   '#140802', '#3a1804'),
        ('cap_DRINK', 'DRINK', '#ffffff', '#a6dcff'),
    ]

    for idx, (key, text, ink_hex, ring_hex) in enumerate(BUTTON_CAPS):
        col = idx % 8
        row = idx // 8
        cell = 512
        x0, y0 = col * cell, row * cell
        # Render at 2x (1024x1024) and downsample for razor-sharp edges
        hi = 1024
        tile = Image.new('RGBA', (hi, hi), (0, 0, 0, 0))
        d = ImageDraw.Draw(tile)
        c = hi // 2
        if ring_hex:
            # Fine technical concentric perimeter accent ring inside button bevel
            r_ring = int(hi * 0.435)
            d.ellipse((c - r_ring, c - r_ring, c + r_ring, c + r_ring),
                      outline=hex_rgba(ring_hex, 190), width=14)
        n = len(text)
        if n == 1:
            fs = 480
        elif n == 2:
            fs = 380
        elif n == 3:
            fs = 290
        elif n == 4:
            fs = 225
        else:
            fs = 195
        font = get_font(FONT_BOLD, fs)
        draw_centered_text(d, (c, c), text, font, hex_rgba(ink_hex, 255))
        tile_sm = tile.resize((cell, cell), Image.Resampling.LANCZOS)
        img.alpha_composite(tile_sm, (x0, y0))
        put_rect(key, x0, y0, cell, cell)

    # ------------------------------------------------------------------
    # 2. HERO MAIN ROTARY RING (1024x1024 at x=0, y=1024)
    #    14 colour-coded wedges with radial motorsport function labels
    # ------------------------------------------------------------------
    RING_MAIN = [
        ('TYRE', '#eef1f5'),
        ('FAIL', '#d92128'),
        ('EXIT', '#22b847'),
        ('BBAL', '#eef1f5'),
        ('DRY',  '#f5c80a'),
        ('DISP', '#22b847'),
        ('MODE', '#eef1f5'),
        ('HS',   '#22b847'),
        ('GAIN', '#181a1f'),
        ('DAMP', '#eef1f5'),
        ('AERO', '#1f78e8'),
        ('SLIP', '#40bfff'),
        ('SHFT', '#eef1f5'),
        ('ERS',  '#f57414'),
    ]

    def draw_main_ring(x0, y0, size=1024):
        hi = size * 2
        tile = Image.new('RGBA', (hi, hi), (0, 0, 0, 0))
        d = ImageDraw.Draw(tile)
        cx = cy = hi / 2.0
        n = len(RING_MAIN)
        r_out = hi * 0.482
        r_in = hi * 0.305
        # Subtle dark backing ring with crisp white outer hairline
        d.ellipse((cx - r_out - 12, cy - r_out - 12, cx + r_out + 12, cy + r_out + 12),
                  fill=(8, 9, 12, 235), outline=(210, 216, 224, 210), width=6)
        d.ellipse((cx - r_in + 8, cy - r_in + 8, cx + r_in - 8, cy + r_in - 8),
                  fill=(0, 0, 0, 0))

        gap_rad = 0.022
        step = 2.0 * math.pi / n
        for k, (label, col_hex) in enumerate(RING_MAIN):
            a_mid = -math.pi / 2.0 + k * step
            a0 = a_mid - step / 2.0 + gap_rad
            a1 = a_mid + step / 2.0 - gap_rad
            # Build clean curved polygon wedge
            pts_out = []
            pts_in = []
            segs = 18
            for j in range(segs + 1):
                a = a0 + (a1 - a0) * (j / segs)
                pts_out.append((cx + math.cos(a) * r_out, cy + math.sin(a) * r_out))
            for j in range(segs, -1, -1):
                a = a0 + (a1 - a0) * (j / segs)
                pts_in.append((cx + math.cos(a) * r_in, cy + math.sin(a) * r_in))
            rgb = hex_rgba(col_hex, 255)
            d.polygon(pts_out + pts_in, fill=rgb)

            # Small index tick notch on inner rim
            tx0 = cx + math.cos(a_mid) * (r_in - 26)
            ty0 = cy + math.sin(a_mid) * (r_in - 26)
            tx1 = cx + math.cos(a_mid) * (r_in - 4)
            ty1 = cy + math.sin(a_mid) * (r_in - 4)
            d.line((tx0, ty0, tx1, ty1), fill=(240, 244, 248, 255), width=10)

            # Rotated crisp label on small patch
            txt_col = (12, 13, 16, 255) if luma(rgb) > 0.45 else (255, 255, 255, 255)
            patch_s = 320
            patch = Image.new('RGBA', (patch_s, patch_s), (0, 0, 0, 0))
            pd = ImageDraw.Draw(patch)
            font = get_font(FONT_BOLD, 92 if len(label) <= 3 else 78)
            draw_centered_text(pd, (patch_s / 2, patch_s / 2), label, font, txt_col)
            # Rotate so text reads tangentially upright; flip lower hemisphere so bottom labels stay readable
            deg = -math.degrees(a_mid + math.pi / 2.0)
            if math.sin(a_mid) > 0.35:
                deg += 180.0
            rot = patch.rotate(deg, resample=Image.Resampling.BICUBIC, expand=True)
            r_txt = (r_in + r_out) * 0.505
            px = int(round(cx + math.cos(a_mid) * r_txt - rot.width / 2.0))
            py = int(round(cy + math.sin(a_mid) * r_txt - rot.height / 2.0))
            tile.alpha_composite(rot, (px, py))

        # Cut clean inner hole so carbon & anodised collar show crisply
        mask = Image.new('L', (hi, hi), 255)
        md = ImageDraw.Draw(mask)
        r_hole = r_in - 32
        md.ellipse((cx - r_hole, cy - r_hole, cx + r_hole, cy + r_hole), fill=0)
        r_ch, g_ch, b_ch, a_ch = tile.split()
        # Multiply alpha with hole mask
        from PIL import ImageChops
        a_ch = ImageChops.darker(a_ch, mask)
        tile = Image.merge('RGBA', (r_ch, g_ch, b_ch, a_ch))

        tile_sm = tile.resize((size, size), Image.Resampling.LANCZOS)
        img.alpha_composite(tile_sm, (x0, y0))
        put_rect('ring_main', x0, y0, size, size)

    draw_main_ring(0, 1024, 1024)

    # ------------------------------------------------------------------
    # 3. SECONDARY NUMBERED ROTARY RINGS (4 rings, 768x768 each)
    #    Each with accent colour arc, crisp ticks, and upright/radial digits
    # ------------------------------------------------------------------
    def draw_num_ring(name, x0, y0, size, n_pos, accent_hex, start_num=1):
        hi = size * 2
        tile = Image.new('RGBA', (hi, hi), (0, 0, 0, 0))
        d = ImageDraw.Draw(tile)
        cx = cy = hi / 2.0
        r_out = hi * 0.475
        r_tick_out = hi * 0.455
        r_tick_in = hi * 0.405
        r_num = hi * 0.345
        r_inner_ring = hi * 0.270

        # Subtle dark ring backing for contrast over glossy carbon weave
        d.ellipse((cx - r_out, cy - r_out, cx + r_out, cy + r_out),
                  fill=(10, 11, 14, 210), outline=hex_rgba(accent_hex, 240), width=14)
        # Inner crisp accent hairline
        d.ellipse((cx - r_inner_ring, cy - r_inner_ring, cx + r_inner_ring, cy + r_inner_ring),
                  outline=(210, 215, 222, 180), width=6)

        step = 2.0 * math.pi / n_pos
        for k in range(n_pos):
            a = -math.pi / 2.0 + k * step
            ca, sa = math.cos(a), math.sin(a)
            # Tick mark (accent on 12 o'clock / position 1)
            is_top = (k == 0)
            t_col = hex_rgba(accent_hex, 255) if is_top else (225, 230, 236, 255)
            tw = 16 if is_top else 10
            d.line((cx + ca * r_tick_in, cy + sa * r_tick_in,
                    cx + ca * r_tick_out, cy + sa * r_tick_out), fill=t_col, width=tw)

            # Crisp upright numeral around the ring
            label = str(k + start_num)
            font = get_font(FONT_BOLD, 92 if len(label) == 1 else 78)
            tx = cx + ca * r_num
            ty = cy + sa * r_num
            draw_centered_text(d, (tx, ty), label, font,
                               hex_rgba(accent_hex, 255) if is_top else (248, 250, 252, 255))

        # Cut clean inner hole
        from PIL import ImageChops
        mask = Image.new('L', (hi, hi), 255)
        md = ImageDraw.Draw(mask)
        r_hole = r_inner_ring - 4
        md.ellipse((cx - r_hole, cy - r_hole, cx + r_hole, cy + r_hole), fill=0)
        r_ch, g_ch, b_ch, a_ch = tile.split()
        a_ch = ImageChops.darker(a_ch, mask)
        tile = Image.merge('RGBA', (r_ch, g_ch, b_ch, a_ch))

        tile_sm = tile.resize((size, size), Image.Resampling.LANCZOS)
        img.alpha_composite(tile_sm, (x0, y0))
        put_rect(name, x0, y0, size, size)

    draw_num_ring('ring_diff',   1024, 1024, 768, 12, '#3296ff', 1)
    draw_num_ring('ring_soc',    1792, 1024, 768, 12, '#ff7d1c', 1)
    draw_num_ring('ring_torque', 2560, 1024, 768, 12, '#28d054', 1)
    draw_num_ring('ring_map',    3328, 1024, 768, 12, '#eb2b33', 1)

    # ------------------------------------------------------------------
    # 4. LABEL TAGS & FUNCTION BADGES (512x160 cells at y = 2048..2528)
    # ------------------------------------------------------------------
    TAGS = [
        ('tag_DIFF',   'DIFF',    '#1c6be0', '#ffffff'),
        ('tag_SOC',    'SOC',     '#e8650c', '#ffffff'),
        ('tag_TORQUE', 'TORQUE',  '#1b9e3e', '#ffffff'),
        ('tag_MAP',    'PU MAP',  '#cf1f27', '#ffffff'),
        ('tag_STRAT',  'STRAT',   '#14161a', '#ffffff'),
        ('tag_ENTRY',  'ENTRY',   '#1ca842', '#061209'),
        ('tag_BBAL',   'BBAL',    '#f0c40c', '#120e00'),
        ('tag_MID',    'MID',     '#1c6be0', '#ffffff'),
        ('tag_EXIT',   'EXIT',    '#e8650c', '#ffffff'),
        ('tag_IGN',    'FAIL',    '#14161a', '#ff5c5c'),
        ('tag_RAIN',   'RAIN',    '#14161a', '#63c5ff'),
        ('tag_SERIAL', 'SPEC-26  S/N 0417', '#101216', '#b8c0ca'),
    ]

    for idx, (key, text, bg_hex, fg_hex) in enumerate(TAGS):
        col = idx % 8
        row = idx // 8
        w, h = 512, 160
        x0, y0 = col * w, 2048 + row * h
        hi_w, hi_h = w * 2, h * 2
        tile = Image.new('RGBA', (hi_w, hi_h), (0, 0, 0, 0))
        d = ImageDraw.Draw(tile)
        pad = 16
        d.rounded_rectangle((pad, pad, hi_w - pad, hi_h - pad), radius=34,
                            fill=hex_rgba(bg_hex, 245),
                            outline=(210, 218, 228, 160), width=6)
        fs = 155 if len(text) <= 5 else (130 if len(text) <= 7 else 88)
        font = get_font(FONT_BOLD if len(text) <= 10 else FONT_MONO, fs)
        draw_centered_text(d, (hi_w / 2, hi_h / 2), text, font, hex_rgba(fg_hex, 255))
        tile_sm = tile.resize((w, h), Image.Resampling.LANCZOS)
        img.alpha_composite(tile_sm, (x0, y0))
        put_rect(key, x0, y0, w, h)

    # ------------------------------------------------------------------
    # 5. THUMBWHEEL INDEX DIGIT STRIPS (256x512 cells at y = 2560)
    # ------------------------------------------------------------------
    THUMB_STRIPS = [
        ('thumb_entry', ['+', '5', '4', '3', '-'], '#28d054'),
        ('thumb_bbal',  ['F', '58', '57', '56', 'R'], '#f5c80a'),
        ('thumb_mid',   ['+', '7', '6', '5', '-'], '#3296ff'),
        ('thumb_exit',  ['+', '4', '3', '2', '-'], '#ff7d1c'),
    ]
    for idx, (key, vals, accent_hex) in enumerate(THUMB_STRIPS):
        w, h = 256, 512
        x0, y0 = idx * w, 2560
        hi_w, hi_h = w * 2, h * 2
        tile = Image.new('RGBA', (hi_w, hi_h), (0, 0, 0, 0))
        d = ImageDraw.Draw(tile)
        d.rounded_rectangle((12, 12, hi_w - 12, hi_h - 12), radius=24,
                            fill=(12, 13, 16, 235),
                            outline=hex_rgba(accent_hex, 220), width=8)
        step_y = (hi_h - 64) / len(vals)
        for j, v in enumerate(vals):
            cy_j = 32 + (j + 0.5) * step_y
            is_mid = (j == 2)
            col = hex_rgba(accent_hex, 255) if is_mid else (215, 222, 230, 240)
            font = get_font(FONT_BOLD, 128 if len(v) == 1 else 108)
            draw_centered_text(d, (hi_w / 2, cy_j), v, font, col)
            if j < len(vals) - 1:
                ly = int(32 + (j + 1) * step_y)
                d.line((44, ly, hi_w - 44, ly), fill=(70, 76, 86, 200), width=4)
        tile_sm = tile.resize((w, h), Image.Resampling.LANCZOS)
        img.alpha_composite(tile_sm, (x0, y0))
        put_rect(key, x0, y0, w, h)

    # ------------------------------------------------------------------
    # 6. REAR CARBON INSPECTION & SHIFT/CLUTCH GRAPHICS (at y = 2560, x = 1024+)
    # ------------------------------------------------------------------
    # Rear spec plate (1024x512)
    pw, ph = 1024, 512
    px0, py0 = 1024, 2560
    tile = Image.new('RGBA', (pw, ph), (0, 0, 0, 0))
    d = ImageDraw.Draw(tile)
    d.rounded_rectangle((16, 16, pw - 16, ph - 16), radius=28,
                        fill=(18, 20, 24, 245), outline=(170, 178, 188, 220), width=6)
    draw_centered_text(d, (pw / 2, 115), 'COMPOSITE STEERING ASSEMBLY', get_font(FONT_BOLD, 54), (240, 244, 248, 255))
    d.line((64, 175, pw - 64, 175), fill=(220, 48, 48, 255), width=6)
    draw_centered_text(d, (pw / 2, 245), 'MODEL: SW-26R   REV 4.2', get_font(FONT_MONO, 48), (200, 208, 218, 255))
    draw_centered_text(d, (pw / 2, 325), 'QR TORQUE: 14 Nm   CAN-FD 5M', get_font(FONT_MONO, 42), (170, 180, 192, 255))
    draw_centered_text(d, (pw / 2, 410), 'HOMOLOGATION 8862-26 / SN-0417', get_font(FONT_MONO, 38), (245, 200, 20, 255))
    img.alpha_composite(tile, (px0, py0))
    put_rect('rear_plate', px0, py0, pw, ph)

    # Shift + / - icons for paddles (256x256 each)
    for idx, (key, sym) in enumerate([('paddle_plus', '+'), ('paddle_minus', '-')]):
        s = 256
        x0, y0 = 2048 + idx * s, 2560
        t = Image.new('RGBA', (512, 512), (0, 0, 0, 0))
        td = ImageDraw.Draw(t)
        td.ellipse((48, 48, 464, 464), outline=(240, 244, 248, 220), width=18)
        draw_centered_text(td, (256, 250), sym, get_font(FONT_BOLD, 300), (245, 248, 252, 255))
        img.alpha_composite(t.resize((s, s), Image.Resampling.LANCZOS), (x0, y0))
        put_rect(key, x0, y0, s, s)

    # Top LED bar RPM scale strip (1024x160 at x=2560, y=2560)
    lw, lh = 1024, 160
    lx0, ly0 = 2560, 2560
    lt = Image.new('RGBA', (lw, lh), (0, 0, 0, 0))
    ld = ImageDraw.Draw(lt)
    # Small subtle colour-coded underside tick bar: 5 green, 5 red, 5 blue
    for k in range(15):
        cx_k = int(68 + k * (lw - 136) / 14.0)
        col = (34, 200, 80, 230) if k < 5 else ((235, 38, 42, 230) if k < 10 else (56, 128, 255, 230))
        ld.rounded_rectangle((cx_k - 18, 56, cx_k + 18, 96), radius=8, fill=col)
    img.alpha_composite(lt, (lx0, ly0))
    put_rect('led_scale', lx0, ly0, lw, lh)

    out_png = os.path.join(OUT_TEX_DIR, 'wheel_print.png')
    img_2048 = img.resize((2048, 2048), Image.Resampling.LANCZOS)
    img_2048.save(out_png, 'PNG', optimize=True)
    out_png_1024 = os.path.join(OUT_TEX_DIR, 'wheel_print_1024.png')
    img_1024 = img.resize((1024, 1024), Image.Resampling.LANCZOS)
    img_1024.save(out_png_1024, 'PNG', optimize=True)
    manifest_path = os.path.join(SCRIPT_DIR, 'atlas_manifest.json')
    with open(manifest_path, 'w') as f:
        json.dump({'size': 2048, 'rects': rects}, f, indent=2)
    print(f'[print_atlas] wrote {out_png} (2048px, {os.path.getsize(out_png)} bytes), '
          f'{out_png_1024} (1024px, {os.path.getsize(out_png_1024)} bytes) and {manifest_path} ({len(rects)} rects)')


def build_cockpit_atlas():
    """Build 2048x2048 cockpit_print.png + cockpit_manifest.json for tub switches,
    brake bias scale, extinguisher E decal, HV warning, and marshalling labels."""
    S = 2048
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    rects = {}

    def put_rect(name, x, y, w, h):
        pad = 2
        rects[name] = [(x + pad) / S, 1.0 - (y + h - pad) / S, (x + w - pad) / S, 1.0 - (y + pad) / S]

    # 1. Extinguisher FIA 'E' decal (512x512 at 0, 0)
    t = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    d.ellipse((40, 40, 984, 984), fill=(248, 248, 250, 255), outline=(215, 24, 30, 255), width=64)
    draw_centered_text(d, (512, 512), 'E', get_font(FONT_BOLD, 640), (215, 24, 30, 255))
    img.alpha_composite(t.resize((512, 512), Image.Resampling.LANCZOS), (0, 0))
    put_rect('decal_ext', 0, 0, 512, 512)

    # 2. Emergency Neutral 'N' decal (512x512 at 512, 0)
    t = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    d.ellipse((40, 40, 984, 984), fill=(248, 248, 250, 255), outline=(24, 170, 62, 255), width=64)
    draw_centered_text(d, (512, 512), 'N', get_font(FONT_BOLD, 640), (14, 130, 45, 255))
    img.alpha_composite(t.resize((512, 512), Image.Resampling.LANCZOS), (512, 0))
    put_rect('decal_n', 512, 0, 512, 512)

    # 3. High Voltage warning triangle (512x512 at 1024, 0)
    t = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    tri_out = [(512, 48), (976, 904), (48, 904)]
    tri_in  = [(512, 154), (888, 852), (136, 852)]
    d.polygon(tri_out, fill=(14, 14, 18, 255))
    d.polygon(tri_in, fill=(252, 210, 12, 255))
    bolt = [(555, 310), (415, 555), (515, 555), (465, 780), (620, 495), (515, 495)]
    d.polygon(bolt, fill=(14, 14, 18, 255))
    img.alpha_composite(t.resize((512, 512), Image.Resampling.LANCZOS), (1024, 0))
    put_rect('decal_hv', 1024, 0, 512, 512)

    # 4. Brake Bias F/R ratchet scale (512x1024 at 0, 512)
    t = Image.new('RGBA', (512, 1024), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    d.rounded_rectangle((20, 20, 492, 1004), radius=28, fill=(14, 15, 18, 240), outline=(180, 188, 198, 220), width=6)
    draw_centered_text(d, (256, 95), 'BRAKE BAL', get_font(FONT_BOLD, 64), (242, 246, 250, 255))
    draw_centered_text(d, (256, 180), 'FRONT', get_font(FONT_BOLD, 56), (255, 195, 20, 255))
    for k in range(11):
        y = 250 + k * 54
        w_line = 140 if k == 5 else (100 if k % 2 == 0 else 65)
        col = (240, 60, 50, 255) if k == 5 else (215, 220, 228, 230)
        d.line((256 - w_line, y, 256 + w_line, y), fill=col, width=10 if k == 5 else 6)
    draw_centered_text(d, (256, 900), 'REAR', get_font(FONT_BOLD, 56), (80, 190, 255, 255))
    img.alpha_composite(t, (0, 512))
    put_rect('panel_bbal', 0, 512, 512, 1024)

    # 5. Switch panel labels (512x160 cells at x=512, y=512+)
    SW_TAGS = [
        ('sw_ign',   'IGNITION', '#cc1e26', '#ffffff'),
        ('sw_rain',  'RAIN LT',  '#1b6ce0', '#ffffff'),
        ('sw_ext',   'FIRE PULL','#cc1e26', '#ffffff'),
        ('sw_neut',  'NEUTRAL',  '#1d9c40', '#ffffff'),
        ('sw_drk',   'DRINK',    '#14161a', '#70e0ff'),
        ('sw_power', 'MASTER',   '#e8b408', '#120e00'),
    ]
    for idx, (key, txt, bg, fg) in enumerate(SW_TAGS):
        w, h = 512, 160
        x0 = 512 + (idx % 3) * w
        y0 = 512 + (idx // 3) * h
        t = Image.new('RGBA', (w * 2, h * 2), (0, 0, 0, 0))
        d = ImageDraw.Draw(t)
        d.rounded_rectangle((16, 16, w * 2 - 16, h * 2 - 16), radius=30,
                            fill=hex_rgba(bg, 245), outline=(220, 226, 232, 180), width=6)
        draw_centered_text(d, (w, h), txt, get_font(FONT_BOLD, 128), hex_rgba(fg, 255))
        img.alpha_composite(t.resize((w, h), Image.Resampling.LANCZOS), (x0, y0))
        put_rect(key, x0, y0, w, h)

    # 6. Chassis safety & marshal housing plate (1024x256 at x=512, y=1024)
    t = Image.new('RGBA', (1024, 256), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    d.rounded_rectangle((12, 12, 1012, 244), radius=24, fill=(235, 238, 242, 250), outline=(20, 22, 26, 255), width=8)
    draw_centered_text(d, (512, 82), 'MONOCOQUE CHASSIS 26-04', get_font(FONT_BOLD, 56), (14, 16, 20, 255))
    draw_centered_text(d, (512, 170), 'SAFETY CELL HOMOLOGATED  //  HIGH VOLTAGE', get_font(FONT_MONO, 36), (190, 24, 28, 255))
    img.alpha_composite(t, (512, 1024))
    put_rect('chassis_plate', 512, 1024, 1024, 256)

    out_png = os.path.join(OUT_TEX_DIR, 'cockpit_print.png')
    img.save(out_png, 'PNG', optimize=True)
    out_png_1024 = os.path.join(OUT_TEX_DIR, 'cockpit_print_1024.png')
    img_1024 = img.resize((1024, 1024), Image.Resampling.LANCZOS)
    img_1024.save(out_png_1024, 'PNG', optimize=True)
    manifest_path = os.path.join(SCRIPT_DIR, 'cockpit_manifest.json')
    with open(manifest_path, 'w') as f:
        json.dump({'size': S, 'rects': rects}, f, indent=2)
    print(f'[print_atlas] wrote {out_png} (2048px, {os.path.getsize(out_png)} bytes), '
          f'{out_png_1024} (1024px, {os.path.getsize(out_png_1024)} bytes) and {manifest_path} ({len(rects)} rects)')


if __name__ == '__main__':
    build_wheel_atlas()
    build_cockpit_atlas()
