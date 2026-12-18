#!/usr/bin/env python3
"""Stitch pit-review screenshots into 5 high-res contact sheets (5 circuits x 4 views each) + 1 storm sheet."""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

IN_DIR = sys.argv[1] if len(sys.argv) > 1 else "out/pit-review"
OUT_DIR = sys.argv[2] if len(sys.argv) > 2 else os.path.join(IN_DIR, "sheets")
os.makedirs(OUT_DIR, exist_ok=True)

with open(os.path.join(IN_DIR, "report.json")) as f:
    report = json.load(f)

circuits = [r for r in report if r["tag"] != "spa-storm"]
storm = [r for r in report if r["tag"] == "spa-storm"]

SHOTS = [
    ("01_entry", "ENTRY"),
    ("02_mid", "MID-LANE"),
    ("03_box", "BOX CLOSE-UP"),
    ("04_exit", "EXIT"),
]

try:
    font_hdr = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 22)
    font_lbl = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 16)
    font_sub = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 14)
except Exception:
    font_hdr = font_lbl = font_sub = ImageFont.load_default()

def build_sheet(rows, title, out_path, cell_w=620, cell_h=349):
    pad = 10
    hdr_h = 44
    row_lbl_h = 26
    cols = len(SHOTS)
    W = pad + cols * (cell_w + pad)
    H = hdr_h + pad + len(rows) * (row_lbl_h + cell_h + pad)
    canvas = Image.new("RGB", (W, H), (14, 16, 20))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, W, hdr_h], fill=(24, 28, 36))
    draw.text((16, 10), title, fill=(242, 244, 248), font=font_hdr)

    for ri, rec in enumerate(rows):
        y_top = hdr_h + pad + ri * (row_lbl_h + cell_h + pad)
        tod = rec.get("tod", "day").upper()
        if rec.get("rain", 0) > 0:
            tod = f"STORM rain={rec['rain']}"
        box_sh = rec.get("shots", {}).get("box", {})
        row_txt = (
            f"{rec['name']} ({rec['tag']})  |  {tod}  |  side={rec.get('side','?')}  "
            f"limit={rec.get('limitKmh','?')}  box#{rec.get('boxIndex','?')}  "
            f"stop err=({box_sh.get('ds','?')}, {box_sh.get('dd','?')})m  "
            f"wallGap={box_sh.get('wallGap','?')}m  "
            f"sbBreak={rec.get('speedBoardBreakable','?')}({rec.get('speedBoardCount','?')})  "
            f"err={len(rec.get('errors', []))}"
        )
        draw.rectangle([pad, y_top, W - pad, y_top + row_lbl_h - 2], fill=(28, 33, 43))
        draw.text((pad + 10, y_top + 4), row_txt, fill=(230, 236, 245), font=font_lbl)

        for ci, (shot_key, shot_lbl) in enumerate(SHOTS):
            x0 = pad + ci * (cell_w + pad)
            y0 = y_top + row_lbl_h
            img_path = os.path.join(IN_DIR, f"{rec['tag']}_{shot_key}.png")
            if os.path.exists(img_path):
                im = Image.open(img_path).convert("RGB").resize((cell_w, cell_h), Image.Resampling.LANCZOS)
                canvas.paste(im, (x0, y0))
            else:
                draw.rectangle([x0, y0, x0 + cell_w, y0 + cell_h], fill=(50, 20, 20))
                draw.text((x0 + 16, y0 + 16), f"MISSING {img_path}", fill=(255, 180, 180), font=font_sub)
            # Corner badge
            draw.rectangle([x0 + 6, y0 + 6, x0 + 132, y0 + 28], fill=(12, 14, 18))
            draw.text((x0 + 12, y0 + 9), shot_lbl, fill=(245, 245, 250), font=font_sub)

    canvas.save(out_path, optimize=True)
    print(f"wrote {out_path} ({W}x{H})")

for si in range(0, len(circuits), 5):
    batch = circuits[si : si + 5]
    sheet_num = si // 5 + 1
    names = ", ".join(r["tag"] for r in batch)
    build_sheet(
        batch,
        f"Pit Lane Review Sheet {sheet_num}/5 — {names}",
        os.path.join(OUT_DIR, f"pit_sheet_{sheet_num:02d}.png"),
    )

if storm:
    build_sheet(
        storm,
        "Pit Lane Review — Storm Weather Case (Spa rain=0.95)",
        os.path.join(OUT_DIR, "pit_sheet_storm.png"),
        cell_w=640,
        cell_h=360,
    )
