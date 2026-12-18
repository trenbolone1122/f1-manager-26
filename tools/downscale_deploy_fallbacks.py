#!/usr/bin/env python3
"""Downscales KTX2-covered PNG/JPG fallback textures inside the deploy output directory.

Reads the canonical KTX2_MANIFEST from js/drive/perf/loaders.js so the deploy fallbacks stay
strictly in sync with runtime KTX2 coverage. Source files under f1-drive/ are never modified.
"""
import argparse
import io
import math
import os
import re
import sys
from pathlib import Path
from PIL import Image


def read_ktx2_manifest(loaders_js: Path) -> list[str]:
    src = loaders_js.read_text(encoding="utf-8")
    m = re.search(r"KTX2_MANIFEST\s*=\s*new Set\(\[([\s\S]*?)\]\)", src)
    if not m:
        raise RuntimeError(f"KTX2_MANIFEST not found in {loaders_js}")
    return re.findall(r"'([^']+)'", m.group(1))


def renormalize_normal_map(img: Image.Image) -> Image.Image:
    """Re-normalizes tangent-space XYZ normal vectors after resampling so fallback lighting stays accurate."""
    rgb = img.convert("RGB")
    px = rgb.load()
    w, h = rgb.size
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            nx = (r / 127.5) - 1.0
            ny = (g / 127.5) - 1.0
            nz = (b / 127.5) - 1.0
            length = math.sqrt(nx * nx + ny * ny + nz * nz)
            if length > 1e-5:
                inv = 1.0 / length
                nx *= inv
                ny *= inv
                nz *= inv
            else:
                nx, ny, nz = 0.0, 0.0, 1.0
            px[x, y] = (
                max(0, min(255, int(round((nx + 1.0) * 127.5)))),
                max(0, min(255, int(round((ny + 1.0) * 127.5)))),
                max(0, min(255, int(round((nz + 1.0) * 127.5)))),
            )
    if img.mode == "RGBA":
        out = rgb.convert("RGBA")
        out.putalpha(img.getchannel("A"))
        return out
    return rgb


def downscale_one(path: Path, max_dim: int, jpeg_quality: int) -> tuple[int, int, str]:
    before = path.stat().st_size
    ext = path.suffix.lower()
    is_normal = "_normal" in path.stem.lower()
    with Image.open(path) as im:
        im.load()
        w, h = im.size
        if max(w, h) <= max_dim:
            return before, before, f"kept ({w}x{h})"
        scale = max_dim / float(max(w, h))
        nw = max(4, int(round(w * scale)))
        nh = max(4, int(round(h * scale)))
        # Keep power-of-two / block-friendly even dimensions when inputs are even
        if w % 2 == 0 and nw % 2 == 1:
            nw = max(4, nw - 1)
        if h % 2 == 0 and nh % 2 == 1:
            nh = max(4, nh - 1)
        resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
        if is_normal:
            resized = renormalize_normal_map(resized)

        buf = io.BytesIO()
        if ext in (".jpg", ".jpeg"):
            if resized.mode != "RGB":
                resized = resized.convert("RGB")
            resized.save(buf, format="JPEG", quality=jpeg_quality, optimize=True, progressive=True)
        else:
            resized.save(buf, format="PNG", optimize=True, compress_level=9)
        data = buf.getvalue()

    if len(data) < before:
        path.write_bytes(data)
        return before, len(data), f"{w}x{h}->{nw}x{nh}"
    return before, before, f"kept-smaller ({w}x{h})"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="Source tree root (f1-drive)")
    ap.add_argument("--out", required=True, help="Deploy output root (f1m-deploy)")
    ap.add_argument("--max-dim", type=int, default=512, help="Max width/height for KTX2-covered fallbacks")
    ap.add_argument("--jpeg-quality", type=int, default=84, help="JPEG quality for downscaled JPG fallbacks")
    args = ap.parse_args()

    src_root = Path(args.src).resolve()
    out_root = Path(args.out).resolve()
    if out_root == src_root:
        print("Refusing to downscale in-place inside source tree.", file=sys.stderr)
        return 2

    manifest = read_ktx2_manifest(src_root / "js" / "drive" / "perf" / "loaders.js")
    total_before = 0
    total_after = 0
    resized_count = 0
    missing = []

    for rel in manifest:
        target = out_root / rel
        ktx2_sibling = target.with_suffix(".ktx2")
        if not target.is_file():
            missing.append(rel)
            continue
        if not ktx2_sibling.is_file():
            raise RuntimeError(f"Missing KTX2 sibling in deploy for {rel}: {ktx2_sibling}")
        # Small legends on the driving controls need their native resolution
        # on browsers that cannot transcode the compressed wheel material.
        if target.stem in ("wheel_print", "wheel_print_1024"):
            total_before += target.stat().st_size
            total_after += target.stat().st_size
            continue
        b, a, note = downscale_one(target, args.max_dim, args.jpeg_quality)
        total_before += b
        total_after += a
        if "->" in note:
            resized_count += 1

    if missing:
        print(f"Warning: {len(missing)} manifest fallbacks absent from deploy: {missing[:5]}", file=sys.stderr)

    saved = total_before - total_after
    print(
        f"Downscaled {resized_count}/{len(manifest)} KTX2-covered PNG/JPG fallbacks (max {args.max_dim}px): "
        f"{total_before / 1048576:.2f} MiB -> {total_after / 1048576:.2f} MiB "
        f"(saved {saved / 1048576:.2f} MiB)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
