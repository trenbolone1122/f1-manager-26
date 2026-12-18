#!/usr/bin/env python3
"""Stitch track-prop census/before/after JPEGs into labelled compact JPEG contact sheets."""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

TAG = sys.argv[1] if len(sys.argv) > 1 else "census"
OUT_DIR = sys.argv[2] if len(sys.argv) > 2 else "out/body_modeler/track"
BEFORE_TAG = sys.argv[3] if len(sys.argv) > 3 else ""
REP_PATH = os.path.join(OUT_DIR, f"{TAG}_report.json")

with open(REP_PATH) as f:
    report = json.load(f)

before_map = {}
if BEFORE_TAG:
    bp = os.path.join(OUT_DIR, f"{BEFORE_TAG}_report.json")
    if os.path.exists(bp):
        with open(bp) as f:
            brep = json.load(f)
        for s in brep.get("shots", []):
            before_map[s["key"]] = s

try:
    font_hdr = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 22)
    font_lbl = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 14)
    font_sub = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 13)
except Exception:
    font_hdr = font_lbl = font_sub = ImageFont.load_default()

def fmt_tris(t):
    if not t:
        return "tris=?"
    if t.get("lod0") == t.get("lod2"):
        return f"tris={t['lod0']} (no LOD)"
    return f"LOD0/1/2: {t['lod0']}/{t['lod1']}/{t['lod2']} tris"

def make_sheet(shots, title, out_name, cols=3, cell_w=620, cell_h=349):
    if not shots:
        return
    shots = sorted(shots, key=lambda s: s["key"])
    rows = (len(shots) + cols - 1) // cols
    pad = 10
    hdr_h = 44
    lbl_h = 40
    W = pad + cols * (cell_w + pad)
    H = hdr_h + pad + rows * (lbl_h + cell_h + pad)
    canvas = Image.new("RGB", (W, H), (14, 16, 20))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, W, hdr_h], fill=(24, 28, 36))
    draw.text((16, 10), title, fill=(242, 244, 248), font=font_hdr)

    for i, s in enumerate(shots):
        r, c = divmod(i, cols)
        x0 = pad + c * (cell_w + pad)
        y0 = hdr_h + pad + r * (lbl_h + cell_h + pad)
        draw.rectangle([x0, y0, x0 + cell_w, y0 + lbl_h - 2], fill=(26, 31, 40))
        line1 = f"{s['title']}  [{s['propType']}]"
        line2 = f"{s['circuit']} | {s['cam']} | {fmt_tris(s.get('tris'))}"
        draw.text((x0 + 8, y0 + 3), line1[:82], fill=(245, 247, 252), font=font_lbl)
        draw.text((x0 + 8, y0 + 21), line2[:88], fill=(176, 212, 250), font=font_sub)
        iy = y0 + lbl_h
        fp = s["file"]
        if os.path.exists(fp):
            im = Image.open(fp).convert("RGB").resize((cell_w, cell_h), Image.Resampling.LANCZOS)
            canvas.paste(im, (x0, iy))
        else:
            draw.rectangle([x0, iy, x0 + cell_w, iy + cell_h], fill=(52, 22, 22))
            draw.text((x0 + 16, iy + 16), f"MISSING: {fp}", fill=(255, 180, 180), font=font_sub)

    out_path = os.path.join(OUT_DIR, out_name)
    canvas.save(out_path, "JPEG", quality=86, optimize=True)
    sz_kb = os.path.getsize(out_path) / 1024.0
    print(f"wrote {out_path} ({W}x{H}, {sz_kb:.1f} KiB, {len(shots)} shots)")

by_sheet = {}
for s in report.get("shots", []):
    by_sheet.setdefault(s["sheet"], []).append(s)

make_sheet(
    by_sheet.get("barriers", []),
    f"Track Props ({TAG.upper()}) - Sheet 1: Barriers, Fences & Kerbs (1920x1080 High)",
    f"{TAG}_sheet_01_barriers.jpg",
    cols=3,
)
make_sheet(
    by_sheet.get("props", []),
    f"Track Props ({TAG.upper()}) - Sheet 2: Marshal Posts, TV Towers, Boards & Hoardings (1920x1080 High)",
    f"{TAG}_sheet_02_props.jpg",
    cols=3,
)
make_sheet(
    by_sheet.get("watch", []),
    f"Track Props ({TAG.upper()}) - Sheet 3: Watched TV Camera & Trackside LED Flag Panels (1920x1080 High)",
    f"{TAG}_sheet_03_watched_tv.jpg",
    cols=2,
    cell_w=820,
    cell_h=461,
)
b3_shots = sorted(by_sheet.get("batch3", []) + by_sheet.get("b3fix", []), key=lambda s: s["key"])
for ci in range(0, len(b3_shots), 8):
    chunk = b3_shots[ci:ci + 8]
    part = f"_p{ci // 8 + 1}" if len(b3_shots) > 8 else ""
    make_sheet(
        chunk,
        f"Track Props ({TAG.upper()}) - Batch 3 & Audit Fixes{part} (1920x1080 High)",
        f"{TAG}_sheet_batch3{part}.jpg",
        cols=2,
        cell_w=780,
        cell_h=439,
    )
crane_shots = sorted(by_sheet.get("b3crane", []), key=lambda s: s["key"])
for ci in range(0, len(crane_shots), 4):
    chunk = crane_shots[ci:ci + 4]
    part = f"_p{ci // 4 + 1}" if len(crane_shots) > 4 else ""
    make_sheet(
        chunk,
        f"Track Props ({TAG.upper()}) - 6-10m Close-Ups: Crane, Tent & Tyre Wall{part} (1920x1080 High)",
        f"{TAG}_sheet_b3crane{part}.jpg",
        cols=2,
        cell_w=860,
        cell_h=484,
    )

def make_compare_sheet(shots, title, out_name, cell_w=640, cell_h=360):
    pairs = [s for s in sorted(shots, key=lambda x: x["key"]) if s["key"] in before_map]
    if not pairs:
        return
    pad = 10
    hdr_h = 44
    lbl_h = 40
    W = pad + 2 * (cell_w + pad)
    H = hdr_h + pad + len(pairs) * (lbl_h + cell_h + pad)
    canvas = Image.new("RGB", (W, H), (14, 16, 20))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, W, hdr_h], fill=(24, 28, 36))
    draw.text((16, 10), title, fill=(242, 244, 248), font=font_hdr)

    for r, aft in enumerate(pairs):
        bef = before_map[aft["key"]]
        y0 = hdr_h + pad + r * (lbl_h + cell_h + pad)
        for ci, (tag_lbl, item, col_bg, col_txt) in enumerate([
            ("BEFORE", bef, (44, 26, 28), (255, 198, 198)),
            ("AFTER", aft, (22, 42, 30), (186, 248, 204)),
        ]):
            x0 = pad + ci * (cell_w + pad)
            draw.rectangle([x0, y0, x0 + cell_w, y0 + lbl_h - 2], fill=col_bg)
            l1 = f"{tag_lbl}: {item['title']}  [{item['propType']}]"
            l2 = f"{item['circuit']} | {item['cam']} | {fmt_tris(item.get('tris'))}"
            draw.text((x0 + 8, y0 + 3), l1[:84], fill=(245, 247, 252), font=font_lbl)
            draw.text((x0 + 8, y0 + 21), l2[:88], fill=col_txt, font=font_sub)
            fp = item["file"]
            iy = y0 + lbl_h
            if os.path.exists(fp):
                im = Image.open(fp).convert("RGB").resize((cell_w, cell_h), Image.Resampling.LANCZOS)
                canvas.paste(im, (x0, iy))
    out_path = os.path.join(OUT_DIR, out_name)
    canvas.save(out_path, "JPEG", quality=84, optimize=True)
    sz_kb = os.path.getsize(out_path) / 1024.0
    print(f"wrote {out_path} ({W}x{H}, {sz_kb:.1f} KiB, {len(pairs)} pairs)")

if before_map:
    for sname in ("props", "barriers", "watch"):
        shots_s = by_sheet.get(sname, [])
        if not shots_s:
            continue
        # Split into chunks of 6 pairs max so every sheet stays compact & sharp to inspect
        shots_s = sorted(shots_s, key=lambda x: x["key"])
        for ci in range(0, len(shots_s), 6):
            chunk = shots_s[ci:ci + 6]
            part = f"_p{ci // 6 + 1}" if len(shots_s) > 6 else ""
            make_compare_sheet(
                chunk,
                f"BEFORE vs AFTER ({BEFORE_TAG} -> {TAG}) - {sname.upper()}{part} (1920x1080 High)",
                f"{TAG}_compare_{sname}{part}.jpg",
            )

