#!/usr/bin/env python3
"""Assemble Batch 1 4x4 JPEG contact sheet (< 1 MB) from raw pod PNGs."""
import sys, os
from PIL import Image, ImageDraw

raw_dir = sys.argv[1]
out_jpg = sys.argv[2]

PANELS = [
    ("shanghai_p13_chase_170m", "Shanghai P13 Chase 170m (LOD0)"),
    ("shanghai_p13_tv_280m", "Shanghai P13 TV 280m (LOD0)"),
    ("shanghai_p13_lod2_low", "Shanghai P13 170m LOW (LOD2)"),
    ("rbr_p04_chase_170m", "Red Bull Ring P04 Chase 170m"),
    ("rbr_p04_tv_300m", "Red Bull Ring P04 TV 300m"),
    ("silverstone_p13_chase_200m", "Silverstone P13 Chase 200m"),
    ("silverstone_tv2_280m", "Silverstone TV2/P05 280m"),
    ("silverstone_p10_lod1_med", "Silverstone P10 170m MED (LOD1)"),
    ("monza_p06_chase_210m", "Monza P06 Chase 210m"),
    ("cota_p10_chase_200m", "COTA P10 Chase 200m"),
    ("barcelona_tv_260m", "Barcelona TV 260m"),
    ("lasvegas_p12_night_210m", "Las Vegas P12 Night 210m"),
    ("suzuka_tv5_degner", "Suzuka TV5 Degner (73m Side)"),
    ("suzuka_tv10_130r", "Suzuka TV10 130R (105m Deck)"),
    ("suzuka_tv7_far", "Suzuka TV7 Far (255m Tele)"),
    ("suzuka_underpass_chase", "Suzuka Underpass Chase 52m"),
]

TW, TH = 640, 360
COLS, ROWS = 4, 4
sheet = Image.new("RGB", (TW * COLS, TH * ROWS), (14, 16, 20))
draw = ImageDraw.Draw(sheet)

for idx, (fname, label) in enumerate(PANELS):
    fp = os.path.join(raw_dir, f"{fname}.png")
    c, r = idx % COLS, idx // COLS
    x0, y0 = c * TW, r * TH
    if os.path.exists(fp):
        im = Image.open(fp).convert("RGB").resize((TW, TH), Image.LANCZOS)
        sheet.paste(im, (x0, y0))
    draw.rectangle([x0, y0, x0 + TW, y0 + 22], fill=(10, 12, 16))
    draw.text((x0 + 8, y0 + 5), label, fill=(240, 244, 248))

os.makedirs(os.path.dirname(out_jpg), exist_ok=True)
sheet.save(out_jpg, "JPEG", quality=82, optimize=True)
print(f"Wrote {out_jpg}: {os.path.getsize(out_jpg) / 1024:.1f} KB")
