#!/usr/bin/env python3
"""Composes one labelled 3x2 JPEG census sheet per circuit (plus Pit Complex sheet) from raw pod captures."""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont


def load_font(size, bold=True):
    paths = (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    )
    for p in paths:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


F_TITLE = load_font(22, True)
F_SUB = load_font(14, False)
F_CAP = load_font(14, True)
F_SMALL = load_font(12, False)


def make_sheet(title, subtitle_lines, tiles, out_path, cols=3, cell_w=600, cell_h=338, quality=82):
    if not tiles:
        return
    pad = 10
    cap_h = 38
    hdr_h = 44 + len(subtitle_lines) * 19 + 6
    rows = (len(tiles) + cols - 1) // cols
    W = pad + cols * (cell_w + pad)
    H = hdr_h + pad + rows * (cell_h + cap_h + pad)
    canvas = Image.new("RGB", (W, H), (14, 16, 22))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, W, hdr_h], fill=(22, 26, 36))
    draw.text((16, 10), title, fill=(244, 247, 252), font=F_TITLE)
    for i, line in enumerate(subtitle_lines):
        col = (255, 175, 95) if "OMITTED" in line or "WARN" in line else (178, 194, 214)
        draw.text((16, 40 + i * 19), line, fill=col, font=F_SUB)

    for idx, t in enumerate(tiles):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (cell_w + pad)
        y0 = hdr_h + pad + r * (cell_h + cap_h + pad)
        p = t.get("path", "")
        if p and os.path.exists(p):
            im = Image.open(p).convert("RGB")
            im = im.resize((cell_w, cell_h), Image.Resampling.LANCZOS)
            canvas.paste(im, (x0, y0))
        else:
            draw.rectangle([x0, y0, x0 + cell_w, y0 + cell_h], fill=(54, 22, 22))
            draw.text((x0 + 16, y0 + cell_h // 2 - 8), f"MISSING: {t.get('label', '')}", fill=(255, 190, 190), font=F_CAP)
        draw.rectangle([x0, y0 + cell_h, x0 + cell_w, y0 + cell_h + cap_h], fill=(24, 28, 38))
        draw.text((x0 + 8, y0 + cell_h + 4), t.get("line1", ""), fill=(242, 246, 252), font=F_CAP)
        if t.get("line2"):
            draw.text((x0 + 8, y0 + cell_h + 21), t["line2"], fill=(166, 182, 204), font=F_SMALL)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path, "JPEG", quality=quality, optimize=True)


def main():
    if len(sys.argv) < 3:
        print("Usage: places-sheets.py <manifest.json> <out_dir> [suffix]")
        sys.exit(1)
    manifest_path = sys.argv[1]
    out_dir = sys.argv[2]
    suffix = sys.argv[3] if len(sys.argv) > 3 else ""
    with open(manifest_path, "r") as f:
        data = json.load(f)

    os.makedirs(out_dir, exist_ok=True)
    made = []

    for cid, info in data.get("circuits", {}).items():
        shots = info.get("shots", [])
        if not shots:
            continue
        ps = info.get("placeStats") or {}
        p_tris = ps.get("tris", 0)
        p_calls = ps.get("calls", 0)
        p_objs = ps.get("objects", 0)
        warns = ps.get("warnings") or []
        omitted = info.get("omittedInLiveIndex", False)
        time_of_day = info.get("time", "day")
        mesh_top = info.get("placeMeshSummary", "")
        sub = [
            f"Place module: {cid}.js ({time_of_day}) | Place tris: {p_tris:,} | Place calls: {p_calls} (objs: {p_objs}) | Post-ready shader links: {info.get('postLinks', 0)}",
        ]
        if mesh_top:
            sub.append(f"Place mesh breakdown: {mesh_top[:145]}")
        if omitted:
            sub.append("NOTE: OMITTED FROM LIVE PLACE_IDS in js/scenery/places/index.js (loaded via census harness for inspection)")
        if warns:
            sub.append(f"WARNINGS ({len(warns)}): " + "; ".join(warns[:2])[:130])

        tiles = []
        for s in shots:
            st = s.get("stats") or {}
            line1 = f"{s.get('cam', '')} — {s.get('label', '')}"
            line2 = f"s={s.get('s', '?')} | frame tris={st.get('tris', '?'):,} calls={st.get('calls', '?')}" if isinstance(st.get('tris'), int) else f"s={s.get('s', '?')}"
            tiles.append({"path": s.get("path", ""), "line1": line1[:74], "line2": line2[:84]})

        fname = f"{cid}{suffix}.jpg"
        out_path = os.path.join(out_dir, fname)
        cols = 4 if len(tiles) > 6 else 3
        cw, ch = (460, 259) if cols == 4 else (600, 338)
        make_sheet(
            f"{cid.upper()} — Landmark & Pit Complex Census ({data.get('tag', 'step1')}, high 1080p)",
            sub,
            tiles,
            out_path,
            cols=cols, cell_w=cw, cell_h=ch,
        )
        made.append(out_path)

    pit_shots = data.get("pitShots", [])
    if pit_shots:
        pit_kit = data.get("pitKitTris", {})
        parts = []
        for k, v in pit_kit.items():
            lt = v.get("lodTris") or []
            if lt:
                parts.append(f"{k}:{lt[0]}/{lt[1] if len(lt)>1 else '?'}/{lt[2] if len(lt)>2 else '?'}")
        sub = [
            "Pit Complex & Paddock Building (js/drive/world/kit/pitcomplex.js & archkit.js) — LOD0/LOD1/LOD2 tri counts:",
            " | ".join(parts[:5])[:155],
            " | ".join(parts[5:])[:155],
        ]
        sub = [s for s in sub if s]
        tiles = []
        for s in pit_shots:
            st = s.get("stats") or {}
            line1 = f"{s.get('circuit', '')} ({s.get('sky', 'day')}) — {s.get('label', '')}"
            line2 = f"frame tris={st.get('tris', '?'):,} calls={st.get('calls', '?')}" if isinstance(st.get('tris'), int) else ""
            tiles.append({"path": s.get("path", ""), "line1": line1[:74], "line2": line2[:84]})
        out_path = os.path.join(out_dir, f"_pit_complex{suffix}.jpg")
        make_sheet(
            f"PIT COMPLEX & PADDOCK BUILDING — Census ({data.get('tag', 'step1')}, high 1080p)",
            sub,
            tiles,
            out_path,
        )
        made.append(out_path)

    print(f"Generated {len(made)} JPEG sheets in {out_dir}")


if __name__ == "__main__":
    main()
