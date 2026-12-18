#!/usr/bin/env python3
import os, sys
from PIL import Image, ImageDraw

raw = sys.argv[1]
out = sys.argv[2]

TILES = [
  ("01_monaco_portal_close.png",     "Monaco Tunnel Portal — Close Front (s=1466)"),
  ("02_monaco_portal_chase.png",     "Monaco Tunnel Portal — Driven Chase (s=1442)"),
  ("03_monaco_tunnel_int1.png",      "Monaco Tunnel Interior — Chase (P08/1560m)"),
  ("04_monaco_tunnel_int2_tcam.png", "Monaco Tunnel Interior — T-Cam (P09/1665m)"),
  ("05_monaco_portal_watch_tv.png",  "Monaco Tunnel Portal — Watched TV"),
  ("06_suzuka_under_chase.png",      "Suzuka Figure-8 Bridge — Underpass Chase"),
  ("07_suzuka_under_close.png",      "Suzuka Bridge — Underside Girders/Crossframes"),
  ("08_suzuka_over_34.png",          "Suzuka Bridge — Exterior Cornice/Stiffeners/Rail"),
  ("09_shanghai_sky_front.png",      "Shanghai Wing Bridge — Polished Pearl/Glass/Red"),
  ("10_shanghai_sky_tcam.png",       "Shanghai Wing Bridge — T-Cam Pass-Under"),
  ("11_shanghai_p13_chase.png",      "Shanghai P13 C-ZERO Banner — Beefier Truss"),
  ("12_shanghai_start_tcam.png",     "Shanghai Start Gantry + Light Rig — T-Cam"),
  ("13_shanghai_sky_night.png",      "Shanghai Wing Bridge — Night Chase Glow"),
  ("14_rbr_p04_chase.png",           "Red Bull Ring P04 KRONTEX Banner — Chase"),
  ("15_silverstone_banner_tcam.png", "Silverstone Wellington CORVAX — T-Cam"),
  ("16_spa_kemmel_tcam.png",         "Spa Kemmel Banner + DRS Pod — T-Cam"),
]

TW, TH, HDR = 640, 360, 26
COLS, ROWS = 4, 4
W, H = COLS * TW, ROWS * (TH + HDR)
sheet = Image.new("RGB", (W, H), (14, 16, 20))
draw = ImageDraw.Draw(sheet)

for idx, (fn, label) in enumerate(TILES):
  r, c = divmod(idx, COLS)
  x0, y0 = c * TW, r * (TH + HDR)
  draw.rectangle([x0, y0, x0 + TW - 1, y0 + HDR - 1], fill=(22, 26, 33))
  draw.text((x0 + 8, y0 + 6), label, fill=(235, 240, 248))
  fp = os.path.join(raw, fn)
  if os.path.exists(fp):
    im = Image.open(fp).convert("RGB").resize((TW, TH), Image.LANCZOS)
    sheet.paste(im, (x0, y0 + HDR))

os.makedirs(os.path.dirname(out), exist_ok=True)
sheet.save(out, "JPEG", quality=82, optimize=True)
print(f"Wrote {out} ({os.path.getsize(out)//1024} KB)")
