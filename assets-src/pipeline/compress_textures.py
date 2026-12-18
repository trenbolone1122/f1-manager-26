"""
Texture compression pipeline for F1 Drive (NEVER overwrites original PNG/JPG assets).

Writes .webp companions beside originals in assets/textures/ and optional half-resolution
low-tier variants (<stem>_half.webp, capped to 1024px max) plus a JSON savings manifest
at out/perf/textures_report.json.

Encoding rules (preserve visual quality):
  - Tangent-space normal maps (*normal*): WebP quality 94 (method 6) to avoid XY banding
  - Masks / height / roughness / ORM / AO: WebP quality 90 (method 6)
  - Albedo / color maps: WebP quality 86 (method 6)

Usage:
  python3 assets-src/pipeline/compress_textures.py [--dry-run] [--half] [--root assets/textures]
"""

import argparse
import json
import os
import sys

try:
    from PIL import Image, features
except ImportError:
    print("[compress_textures] Pillow (PIL) is required", file=sys.stderr)
    sys.exit(1)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DEFAULT_TEX_DIR = os.path.join(ROOT, "assets", "textures")
OUT_REPORT = os.path.join(ROOT, "out", "perf", "textures_report.json")


def quality_for_file(filename):
    low = filename.lower()
    if "normal" in low:
        return 94
    if any(k in low for k in ("rough", "height", "orm", "mrt", "ao", "mask", "metal")):
        return 90
    return 86


def process_textures(tex_dir, *, dry_run=False, emit_half=False, min_bytes=32768):
    if not features.check("webp"):
        raise RuntimeError("Pillow built without WebP support")

    entries = []
    total_src = 0
    total_webp = 0
    total_half = 0
    skipped = 0

    for dirpath, _, filenames in os.walk(tex_dir):
        for fn in sorted(filenames):
            ext = os.path.splitext(fn)[1].lower()
            if ext not in (".png", ".jpg", ".jpeg"):
                continue
            src_path = os.path.join(dirpath, fn)
            src_bytes = os.path.getsize(src_path)
            if src_bytes < min_bytes:
                skipped += 1
                continue

            stem = os.path.splitext(fn)[0]
            webp_path = os.path.join(dirpath, f"{stem}.webp")
            half_path = os.path.join(dirpath, f"{stem}_half.webp")
            q = quality_for_file(fn)

            with Image.open(src_path) as im:
                w, h = im.size
                has_alpha = im.mode in ("RGBA", "LA") or ("transparency" in im.info)
                mode = "RGBA" if has_alpha else "RGB"
                conv = im.convert(mode) if im.mode != mode else im

                webp_bytes = 0
                half_bytes = 0
                if not dry_run:
                    conv.save(webp_path, format="WEBP", quality=q, method=6)
                    webp_bytes = os.path.getsize(webp_path)

                    if emit_half and max(w, h) > 1024:
                        nw = max(256, w // 2)
                        nh = max(256, h // 2)
                        resized = conv.resize((nw, nh), Image.Resampling.LANCZOS)
                        resized.save(half_path, format="WEBP", quality=max(80, q - 4), method=6)
                        half_bytes = os.path.getsize(half_path)
                else:
                    webp_bytes = os.path.getsize(webp_path) if os.path.exists(webp_path) else 0
                    half_bytes = os.path.getsize(half_path) if os.path.exists(half_path) else 0

            total_src += src_bytes
            total_webp += webp_bytes
            total_half += half_bytes
            entries.append({
                "src": os.path.relpath(src_path, ROOT),
                "webp": os.path.relpath(webp_path, ROOT),
                "width": w,
                "height": h,
                "quality": q,
                "srcKB": round(src_bytes / 1024.0, 1),
                "webpKB": round(webp_bytes / 1024.0, 1),
                "savedPct": round((1.0 - webp_bytes / src_bytes) * 100.0, 1) if webp_bytes else None,
                "halfKB": round(half_bytes / 1024.0, 1) if half_bytes else None,
            })

    summary = {
        "dryRun": dry_run,
        "count": len(entries),
        "skippedSmall": skipped,
        "totalSrcMB": round(total_src / (1024 * 1024), 2),
        "totalWebpMB": round(total_webp / (1024 * 1024), 2),
        "savedPct": round((1.0 - total_webp / total_src) * 100.0, 1) if (total_src and total_webp) else None,
        "totalHalfMB": round(total_half / (1024 * 1024), 2) if total_half else 0,
        "files": entries,
    }
    os.makedirs(os.path.dirname(OUT_REPORT), exist_ok=True)
    with open(OUT_REPORT, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=DEFAULT_TEX_DIR)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--half", action="store_true", help="Also write half-res *_half.webp for >1024px textures")
    ap.add_argument("--min-bytes", type=int, default=32768)
    args = ap.parse_args()
    res = process_textures(args.root, dry_run=args.dry_run, emit_half=args.half, min_bytes=args.min_bytes)
    print(f"[compress_textures] {res['count']} files: {res['totalSrcMB']} MB -> {res['totalWebpMB']} MB "
          f"(saved {res['savedPct']}%, half={res['totalHalfMB']} MB) -> {os.path.relpath(OUT_REPORT, ROOT)}")


if __name__ == "__main__":
    main()
