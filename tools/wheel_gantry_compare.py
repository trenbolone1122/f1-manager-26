#!/usr/bin/env python3
"""Build compact BEFORE/AFTER side-by-side JPEG comparison sheets (< 920 KB each) on the pod."""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = sys.argv[1] if len(sys.argv) > 1 else 'out/wheel_modeler/track'
B_DIR = os.path.join(ROOT, 'raw_step1')
A_DIR = os.path.join(ROOT, 'raw_step2')
WN_DIR = os.path.join(ROOT, 'raw_step2_wn')

def load_font(size):
    for p in (
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    ):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

FONT_TITLE = load_font(22)
FONT_LABEL = load_font(15)
FONT_SMALL = load_font(12)

def save_under_budget(img, out_path, max_bytes=910_000):
    for q in (84, 78, 72, 66, 60, 54):
        img.save(out_path, 'JPEG', quality=q, optimize=True, progressive=True)
        sz = os.path.getsize(out_path)
        if sz <= max_bytes:
            return sz, q
    return os.path.getsize(out_path), 54

def draw_tile(canvas, x, y, tw, th, img_path, badge, caption):
    draw = ImageDraw.Draw(canvas)
    if img_path and os.path.exists(img_path):
        im = Image.open(img_path).convert('RGB').resize((tw, th), Image.Resampling.LANCZOS)
        canvas.paste(im, (x, y))
    else:
        draw.rectangle([x, y, x + tw, y + th], fill=(40, 20, 20))
        draw.text((x + 12, y + th // 2 - 8), f'MISSING: {os.path.basename(img_path or "")}', fill=(255, 130, 130), font=FONT_SMALL)
    # Top badge bar
    bcol = (145, 38, 38) if badge == 'BEFORE' else ((32, 118, 62) if badge == 'AFTER' else (36, 78, 138))
    draw.rectangle([x, y, x + tw, y + 22], fill=(16, 18, 22))
    draw.rectangle([x, y, x + 76, y + 22], fill=bcol)
    draw.text((x + 8, y + 4), badge, fill=(255, 255, 255), font=FONT_SMALL)
    draw.text((x + 84, y + 4), caption, fill=(235, 240, 248), font=FONT_SMALL)

def make_ba_sheet(pairs, title, subtitle, out_path, tile_w=540, tile_h=304, pair_cols=2):
    pad = 10
    gap_pair = 14
    header_h = 64
    rows = (len(pairs) + pair_cols - 1) // pair_cols
    pair_w = tile_w * 2 + 4
    w = pad * 2 + pair_cols * pair_w + (pair_cols - 1) * gap_pair
    h = header_h + pad + rows * (tile_h + pad)
    canvas = Image.new('RGB', (w, h), (12, 14, 18))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, w, header_h], fill=(22, 26, 34))
    draw.text((pad, 10), title, fill=(255, 255, 255), font=FONT_TITLE)
    draw.text((pad, 39), subtitle, fill=(175, 190, 210), font=FONT_LABEL)
    for idx, (b_file, a_file, label) in enumerate(pairs):
        r = idx // pair_cols
        c = idx % pair_cols
        x0 = pad + c * (pair_w + gap_pair)
        y0 = header_h + pad + r * (tile_h + pad)
        draw_tile(canvas, x0, y0, tile_w, tile_h, os.path.join(B_DIR, b_file) if b_file else None, 'BEFORE', label)
        draw_tile(canvas, x0 + tile_w + 4, y0, tile_w, tile_h, os.path.join(A_DIR, a_file) if a_file else None, 'AFTER', label)
    sz, q = save_under_budget(canvas, out_path)
    print(f'wrote {out_path} ({w}x{h}, {sz//1024} KB, q={q})')

def make_grid_sheet(items, title, subtitle, out_path, cols=3, tile_w=600, tile_h=338):
    pad = 10
    header_h = 64
    rows = (len(items) + cols - 1) // cols
    w = pad + cols * (tile_w + pad)
    h = header_h + pad + rows * (tile_h + pad)
    canvas = Image.new('RGB', (w, h), (12, 14, 18))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, w, header_h], fill=(22, 26, 34))
    draw.text((pad, 10), title, fill=(255, 255, 255), font=FONT_TITLE)
    draw.text((pad, 39), subtitle, fill=(175, 190, 210), font=FONT_LABEL)
    for idx, (fpath, badge, caption) in enumerate(items):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (tile_w + pad)
        y0 = header_h + pad + r * (tile_h + pad)
        draw_tile(canvas, x0, y0, tile_w, tile_h, fpath, badge, caption)
    sz, q = save_under_budget(canvas, out_path)
    print(f'wrote {out_path} ({w}x{h}, {sz//1024} KB, q={q})')

# Load after manifest for kit LOD tris summary
sub_kit = 'Step 2 procedural rebuild (1920x1080 high tier)'
m_after = os.path.join(A_DIR, 'manifest.json')
if os.path.exists(m_after):
    with open(m_after) as f:
        ma = json.load(f)
    kc = ma.get('kitCensus') or {}
    parts = [f"{k}:{v['lodTris']}" for k, v in kc.items()]
    if parts:
        sub_kit = 'LOD tris [0,1,2]: ' + ' | '.join(parts)

# 1. BEFORE vs AFTER Close-ups (every hero structure type)
close_pairs = [
    ('close_shanghai_wing_bridge_main1_close_front.png', 'close_shanghai_wing_bridge_main1_close_front.png', 'Shanghai Skybridge Front 3/4 (s=5340)'),
    ('close_shanghai_wing_bridge_main1_close_under.png', 'close_shanghai_wing_bridge_main1_close_under.png', 'Shanghai Skybridge Underside (s=5340)'),
    ('close_shanghai_banner_1_close_front.png',          'close_shanghai_banner_1_close_front.png',          'Shanghai Banner Gantry + DRS Pod Front'),
    ('close_shanghai_banner_1_close_rear.png',           'close_shanghai_banner_1_close_rear.png',           'Shanghai Banner Catwalk/Tray/Rear'),
    ('close_shanghai_start_gantry_close_front.png',      'close_shanghai_start_gantry_close_front.png',      'Shanghai Start Gantry + Light Rig'),
    ('close_shanghai_start_gantry_close_tower.png',      'close_shanghai_start_gantry_close_tower.png',      'Shanghai Start Tower Footing/Cabinet'),
    ('close_spa_banner_kemmel_close_front.png',          'close_spa_banner_kemmel_close_front.png',          'Spa Kemmel Banner Gantry Front'),
    ('close_silverstone_banner_wellington_close_front.png', 'close_silverstone_banner_wellington_close_front.png', 'Silverstone Wellington Banner Front'),
    ('close_monaco_start_gantry_close_front.png',        'close_monaco_start_gantry_close_front.png',        'Monaco Start Gantry + Light Rig'),
    ('drive_monaco_tunnel_portal_chase.png',             'close_monaco_tunnel_portal_close_front.png',       'Monaco Tunnel Portal (Before Chase vs After Close)'),
]
make_ba_sheet(
    close_pairs,
    'STEP 2 BEFORE / AFTER — OVERHEAD STRUCTURES CLOSE-UPS (1920x1080 HIGH)',
    sub_kit,
    os.path.join(ROOT, 'step2_ba_closeups.jpg'),
    tile_w=520, tile_h=292, pair_cols=2,
)

# 2. BEFORE vs AFTER Driven Chase & T-Cam passing under
driven_pairs = [
    ('drive_shanghai_wing_bridge_main1_chase.png', 'drive_shanghai_wing_bridge_main1_chase.png', 'Shanghai Wing Bridge — Chase'),
    ('drive_shanghai_wing_bridge_main1_tcam.png',  'drive_shanghai_wing_bridge_main1_tcam.png',  'Shanghai Wing Bridge — T-Cam'),
    ('drive_shanghai_start_gantry_chase.png',      'drive_shanghai_start_gantry_chase.png',      'Shanghai Start Gantry — Chase'),
    ('drive_shanghai_start_gantry_tcam.png',       'drive_shanghai_start_gantry_tcam.png',       'Shanghai Start Gantry — T-Cam'),
    ('drive_shanghai_banner_1_chase.png',          'drive_shanghai_banner_1_chase.png',          'Shanghai Banner 1 — Chase'),
    ('drive_spa_banner_kemmel_tcam.png',           'drive_spa_banner_kemmel_tcam.png',           'Spa Kemmel Banner — T-Cam'),
    ('drive_monaco_start_gantry_chase.png',        'drive_monaco_start_gantry_chase.png',        'Monaco Start Gantry — Chase'),
    ('drive_monaco_tunnel_portal_chase.png',       'drive_monaco_tunnel_portal_chase.png',       'Monaco Tunnel Portal — Chase'),
    ('drive_monaco_tunnel_portal_tcam.png',        'drive_monaco_tunnel_portal_tcam.png',        'Monaco Tunnel Portal — T-Cam'),
    ('drive_silverstone_banner_wellington_chase.png', 'drive_silverstone_banner_wellington_chase.png', 'Silverstone Wellington Banner — Chase'),
]
make_ba_sheet(
    driven_pairs,
    'STEP 2 BEFORE / AFTER — DRIVEN CHASE & T-CAM PASSING UNDER (1920x1080 HIGH)',
    'Exact same camera coordinates on Shanghai, Spa, Monaco, Silverstone',
    os.path.join(ROOT, 'step2_ba_driven.jpg'),
    tile_w=520, tile_h=292, pair_cols=2,
)

# 3. AFTER Watched Race (TV + Heli) + Wet Monaco + Night Shanghai
wn_items = [
    (os.path.join(A_DIR, 'watch_shanghai_wing_bridge_main1_tv.png'),   'WATCH TV',   'Shanghai Wing Bridge — TV'),
    (os.path.join(A_DIR, 'watch_shanghai_wing_bridge_main1_heli.png'), 'WATCH HELI', 'Shanghai Wing Bridge — Heli'),
    (os.path.join(A_DIR, 'watch_shanghai_banner_1_tv.png'),            'WATCH TV',   'Shanghai Banner 1 — TV'),
    (os.path.join(A_DIR, 'watch_shanghai_start_gantry_tv.png'),        'WATCH TV',   'Shanghai Start Gantry — TV'),
    (os.path.join(A_DIR, 'watch_spa_banner_kemmel_tv.png'),            'WATCH TV',   'Spa Kemmel Banner — TV'),
    (os.path.join(A_DIR, 'watch_silverstone_banner_wellington_heli.png'), 'WATCH HELI', 'Silverstone Wellington — Heli'),
    (os.path.join(A_DIR, 'watch_monaco_tunnel_portal_tv.png'),         'WATCH TV',   'Monaco Tunnel Portal — TV'),
    (os.path.join(A_DIR, 'watch_monaco_start_gantry_heli.png'),        'WATCH HELI', 'Monaco Start Gantry — Heli'),
    (os.path.join(WN_DIR, 'drive_monaco_start_gantry_chase_wet.png'),  'WET DAY',    'Monaco Start Gantry — Wet Chase'),
    (os.path.join(WN_DIR, 'drive_monaco_tunnel_portal_chase_wet.png'), 'WET DAY',    'Monaco Tunnel Portal — Wet Chase'),
    (os.path.join(WN_DIR, 'drive_shanghai_wing_bridge_main1_chase_night.png'), 'NIGHT', 'Shanghai Wing Bridge — Night Chase'),
    (os.path.join(WN_DIR, 'drive_shanghai_banner_1_chase_night.png'),  'NIGHT',      'Shanghai Banner + Wash Lights — Night'),
]
make_grid_sheet(
    wn_items,
    'STEP 2 AFTER — WATCHED BROADCAST (TV/HELI) + WET MONACO + NIGHT SHANGHAI',
    '1920x1080 high tier — checking silhouette, LED wash lights, wet reflections, night emissives',
    os.path.join(ROOT, 'step2_after_watched_wetnight.jpg'),
    cols=3, tile_w=580, tile_h=326,
)
