#!/usr/bin/env python3
"""Builds compact, annotated JPEG census and before/after sheets from raw pod PNG captures."""
import json
import math
import os
import sys
from PIL import Image, ImageDraw, ImageFont

def load_font(size):
    for p in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

FONT_TITLE = load_font(22)
FONT_SUB = load_font(15)
FONT_CAP = load_font(15)
FONT_SMALL = load_font(13)

def make_grid(title, subtitle_lines, items, out_path, cols=4, cell_w=460, cell_h=259, quality=84):
    if not items:
        return
    pad = 10
    cap_h = 38
    hdr_h = 46 + len(subtitle_lines) * 20
    rows = math.ceil(len(items) / cols)
    W = pad + cols * (cell_w + pad)
    H = hdr_h + pad + rows * (cell_h + cap_h + pad)
    canvas = Image.new("RGB", (W, H), (16, 18, 24))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, W, hdr_h], fill=(24, 28, 38))
    draw.text((16, 10), title, fill=(240, 244, 250), font=FONT_TITLE)
    for i, line in enumerate(subtitle_lines):
        draw.text((16, 40 + i * 20), line, fill=(180, 194, 214), font=FONT_SUB)

    for idx, it in enumerate(items):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (cell_w + pad)
        y0 = hdr_h + pad + r * (cell_h + cap_h + pad)
        img_path = it["path"]
        if os.path.exists(img_path):
            im = Image.open(img_path).convert("RGB")
            im = im.resize((cell_w, cell_h), Image.Resampling.LANCZOS)
            canvas.paste(im, (x0, y0))
        else:
            draw.rectangle([x0, y0, x0 + cell_w, y0 + cell_h], fill=(60, 20, 20))
        draw.rectangle([x0, y0 + cell_h, x0 + cell_w, y0 + cell_h + cap_h], fill=(26, 30, 40))
        draw.text((x0 + 8, y0 + cell_h + 4), it["line1"], fill=(242, 246, 252), font=FONT_CAP)
        if it.get("line2"):
            draw.text((x0 + 8, y0 + cell_h + 21), it["line2"], fill=(165, 182, 204), font=FONT_SMALL)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    # Auto-fit under 920 KB while staying sharp
    q = quality
    while q >= 60:
        canvas.save(out_path, "JPEG", quality=q, optimize=True)
        if os.path.getsize(out_path) <= 920 * 1024:
            break
        q -= 6
    print(f"Wrote {out_path} ({os.path.getsize(out_path)//1024} KB, {W}x{H}, q={q})")

def build_census(raw_dir, out_dir, prefix="step1"):
    with open(os.path.join(raw_dir, "manifest.json")) as f:
        m = json.load(f)
    kc = m.get("kitCensus", {})
    sub = [
        f"Kit LOD tris [LOD0/LOD1/LOD2]: start_tower={kc.get('start_gantry_tower',{}).get('lodTris')} "
        f"start_span={kc.get('start_gantry_span',{}).get('lodTris')} "
        f"light_rig={kc.get('start_light_rig',{}).get('lodTris')}",
        f"banner_tower={kc.get('banner_gantry_tower',{}).get('lodTris')} "
        f"banner_span={kc.get('banner_gantry_span',{}).get('lodTris')}  |  "
        f"shanghai wingBridge=4+2x2 raw kit.box (~96 tris)  |  sign quads=flat 2-tri quads (structures.js)",
        "Sources: js/drive/world/kit/gantries.js | js/scenery/structures.js:113-217,964-1048 | js/scenery/places/shanghai.js:10-44",
    ]
    kind_meta = {
        "start_gantry": "kit/gantries.js + structures.js:133-192",
        "banner_gantry": "kit/gantries.js + structures.js:194-217",
        "wing_bridge": "places/shanghai.js:10-44 (raw kit.box ~96 tris)",
        "tunnel_portal": "structures.js:992-1048 (concrete quads)",
    }

    def fmt(s):
        st = s.get("stats") or {}
        extra = f"calls={st.get('calls','?')} tris={st.get('tris','?')}"
        return {
            "path": os.path.join(raw_dir, s["file"]),
            "line1": f"{s['circuit'].upper()} | {s['placement']} (s={s['s']}m) [{s['cam'].upper()}]",
            "line2": f"{kind_meta.get(s['kind'], s['kind'])} | {extra}",
        }

    drive_items = [fmt(s) for s in m["shots"] if s["mode"] == "drive"]
    watch_items = [fmt(s) for s in m["shots"] if s["mode"] == "watch"]
    close_items = [fmt(s) for s in m["shots"] if s["mode"] == "close"]

    make_grid(
        f"OVERHEAD STRUCTURES CENSUS ({prefix.upper()}) — DRIVEN RACE (1920x1080 HIGH, CHASE & T-CAM)",
        sub, drive_items, os.path.join(out_dir, f"{prefix}_census_driven.jpg"),
        cols=4, cell_w=465, cell_h=262, quality=82,
    )
    make_grid(
        f"OVERHEAD STRUCTURES CENSUS ({prefix.upper()}) — WATCHED RACE (1920x1080 HIGH, TV & HELI)",
        sub, watch_items, os.path.join(out_dir, f"{prefix}_census_watched.jpg"),
        cols=4, cell_w=465, cell_h=262, quality=82,
    )
    make_grid(
        f"OVERHEAD STRUCTURES CENSUS ({prefix.upper()}) — ARCHITECTURAL CLOSE-UPS",
        sub, close_items, os.path.join(out_dir, f"{prefix}_census_closeups.jpg"),
        cols=2, cell_w=920, cell_h=518, quality=84,
    )

def build_compare(before_dir, after_dir, out_path, title, filter_sub=""):
    with open(os.path.join(after_dir, "manifest.json")) as f:
        ma = json.load(f)
    items = []
    for s in ma["shots"]:
        if filter_sub and filter_sub not in s["file"]:
            continue
        p_after = os.path.join(after_dir, s["file"])
        # Strip optional _wet / _night suffix to match dry before frame if same spot
        base_before = s["file"].replace("_wet.png", ".png").replace("_night.png", ".png")
        p_before = os.path.join(before_dir, base_before)
        if not os.path.exists(p_before):
            p_before = os.path.join(before_dir, s["file"])
        if os.path.exists(p_before):
            items.append({
                "path": p_before,
                "line1": f"BEFORE | {s['circuit'].upper()} {s['placement']} [{s['cam'].upper()}]",
                "line2": f"s={s['s']}m | baseline",
            })
        st = s.get("stats") or {}
        items.append({
            "path": p_after,
            "line1": f"AFTER ({s.get('sky','dry').upper()}) | {s['circuit'].upper()} {s['placement']} [{s['cam'].upper()}]",
            "line2": f"s={s['s']}m | calls={st.get('calls','?')} tris={st.get('tris','?')}",
        })
    cols = 2 if len(items) <= 8 else 4
    cw = 900 if cols == 2 else 465
    ch = 506 if cols == 2 else 262
    make_grid(title, [f"Before: {before_dir}  ->  After: {after_dir}"], items, out_path, cols=cols, cell_w=cw, cell_h=ch, quality=82)

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "census"
    if cmd == "census":
        build_census(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else "step1")
    elif cmd == "compare":
        build_compare(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6] if len(sys.argv) > 6 else "")
