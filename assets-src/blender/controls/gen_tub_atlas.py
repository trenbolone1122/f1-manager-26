#!/usr/bin/env python3
"""Generate original high-resolution cockpit tub decal & panel legend atlas:
   assets/textures/controls/tub_print.png (1024x1024 RGBA)
   100% procedural Pillow artwork — zero external files, zero real-world brands.
"""
import math
import os
from PIL import Image, ImageDraw, ImageFont

OUT_PATH = os.path.normpath(
    os.path.join(os.path.dirname(__file__), '..', '..', '..', 'assets', 'textures', 'controls', 'tub_print.png')
)

W, H = 1024, 1024

# Atlas layout in normalized UV coordinates (u0, v0, u1, v1) with v=0 at TOP (glTF convention!)
# Every quad in cockpit_tub.py maps UV (0..1, 0..1) into these exact normalized rects.
ATLAS_RECTS = {
    'decal_e':         (0.02, 0.02, 0.24, 0.24),   # Fire extinguisher E emblem
    'decal_n':         (0.26, 0.02, 0.48, 0.24),   # Neutral N marshal emblem
    'decal_hv':        (0.50, 0.02, 0.74, 0.24),   # High-voltage warning triangle
    'decal_tow':       (0.76, 0.02, 0.98, 0.24),   # Red arrow / quick-release icon
    'plate_chassis':   (0.02, 0.27, 0.56, 0.44),   # Chassis build serial plate
    'plate_headrest':  (0.58, 0.27, 0.98, 0.44),   # Headrest impact foam homologation tag
    'strap_pull':      (0.02, 0.47, 0.48, 0.58),   # Headrest removal pull-strap webbing print
    'loom_tag':        (0.50, 0.47, 0.98, 0.58),   # Motorsport yellow cable ID heatshrink tag
    'panel_left_ext':  (0.02, 0.61, 0.98, 0.78),   # Left extinguisher/electrical panel legend plate
    'panel_right_tel': (0.02, 0.81, 0.98, 0.98),   # Right telemetry/radio connector legend plate
}


def load_font(size, bold=True):
    candidates = [
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
        '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
    ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def rect_px(key):
    u0, v0, u1, v1 = ATLAS_RECTS[key]
    return int(round(u0 * W)), int(round(v0 * H)), int(round(u1 * W)), int(round(v1 * H))


def draw_centered(draw, cx, cy, txt, font, fill):
    bb = draw.textbbox((0, 0), txt, font=font)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    draw.text((cx - tw * 0.5 - bb[0], cy - th * 0.5 - bb[1]), txt, font=font, fill=fill)


def build_atlas(out_path=OUT_PATH):
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # ---- 1. Fire Extinguisher 'E' emblem ----
    x0, y0, x1, y1 = rect_px('decal_e')
    cx, cy = (x0 + x1) * 0.5, (y0 + y1) * 0.5
    r = min(x1 - x0, y1 - y0) * 0.47
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(242, 244, 246, 255), outline=(215, 22, 26, 255), width=14)
    draw.ellipse((cx - r + 18, cy - r + 18, cx + r - 18, cy + r - 18), outline=(215, 22, 26, 255), width=3)
    draw_centered(draw, cx, cy - 4, 'E', load_font(120, True), (215, 22, 26, 255))

    # ---- 2. Neutral 'N' emblem ----
    x0, y0, x1, y1 = rect_px('decal_n')
    cx, cy = (x0 + x1) * 0.5, (y0 + y1) * 0.5
    r = min(x1 - x0, y1 - y0) * 0.47
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(242, 244, 246, 255), outline=(24, 96, 210, 255), width=14)
    draw.ellipse((cx - r + 18, cy - r + 18, cx + r - 18, cy + r - 18), outline=(24, 96, 210, 255), width=3)
    draw_centered(draw, cx, cy - 4, 'N', load_font(116, True), (24, 96, 210, 255))

    # ---- 3. High-Voltage ERS Warning Triangle ----
    x0, y0, x1, y1 = rect_px('decal_hv')
    cx, cy = (x0 + x1) * 0.5, (y0 + y1) * 0.5
    w, h = x1 - x0, y1 - y0
    tri = [(cx, y0 + 10), (x1 - 12, y1 - 12), (x0 + 12, y1 - 12)]
    draw.polygon(tri, fill=(245, 200, 18, 255))
    draw.line(tri + [tri[0]], fill=(18, 18, 22, 255), width=14, joint='curve')
    # Stylized red/black lightning bolt
    bolt = [
        (cx + 6, y0 + h * 0.25),
        (cx - 24, y0 + h * 0.57),
        (cx - 2, y0 + h * 0.57),
        (cx - 14, y0 + h * 0.84),
        (cx + 26, y0 + h * 0.48),
        (cx + 4, y0 + h * 0.48),
    ]
    draw.polygon(bolt, fill=(210, 24, 24, 255))

    # ---- 4. Quick-release arrow / lift icon ----
    x0, y0, x1, y1 = rect_px('decal_tow')
    cx, cy = (x0 + x1) * 0.5, (y0 + y1) * 0.5
    draw.rounded_rectangle((x0 + 6, y0 + 6, x1 - 6, y1 - 6), radius=18, fill=(212, 26, 26, 255), outline=(245, 245, 248, 255), width=6)
    arrow = [
        (cx, y0 + 28),
        (cx + 48, y0 + 96),
        (cx + 20, y0 + 96),
        (cx + 20, y1 - 60),
        (cx - 20, y1 - 60),
        (cx - 20, y0 + 96),
        (cx - 48, y0 + 96),
    ]
    draw.polygon(arrow, fill=(248, 248, 250, 255))
    draw_centered(draw, cx, y1 - 34, 'LIFT', load_font(34, True), (248, 248, 250, 255))

    # ---- 5. Chassis Serial / Monocoque Homologation Plate ----
    x0, y0, x1, y1 = rect_px('plate_chassis')
    draw.rounded_rectangle((x0, y0, x1, y1), radius=14, fill=(18, 20, 24, 255), outline=(175, 182, 192, 255), width=5)
    draw.rectangle((x0 + 10, y0 + 10, x1 - 10, y0 + 48), fill=(195, 32, 32, 255))
    draw_centered(draw, (x0 + x1) * 0.5, y0 + 29, 'SURVIVAL CELL // MONOCOQUE SC-26', load_font(22, True), (248, 248, 250, 255))
    draw.text((x0 + 24, y0 + 62), 'CHASSIS ID : GP26-04A', font=load_font(24, True), fill=(232, 236, 242, 255))
    draw.text((x0 + 24, y0 + 96), 'LAYUP      : 2X2 TWILL PRE-PREG', font=load_font(20, False), fill=(176, 184, 196, 255))
    draw.text((x0 + 24, y0 + 126), 'LOAD SPEC  : 26-SC // IMPACT VERIFIED', font=load_font(19, False), fill=(146, 156, 170, 255))
    # Corner rivet dots
    for rx in (x0 + 14, x1 - 14):
        for ry in (y0 + 14, y1 - 14):
            draw.ellipse((rx - 4, ry - 4, rx + 4, ry + 4), fill=(190, 196, 204, 255))

    # ---- 6. Headrest Energy Foam Homologation Plate ----
    x0, y0, x1, y1 = rect_px('plate_headrest')
    draw.rounded_rectangle((x0, y0, x1, y1), radius=12, fill=(22, 24, 28, 255), outline=(235, 188, 24, 255), width=5)
    draw.rectangle((x0 + 10, y0 + 10, x1 - 10, y0 + 46), fill=(235, 188, 24, 255))
    draw_centered(draw, (x0 + x1) * 0.5, y0 + 28, 'HEAD SURROUND // SPEC 26-H', load_font(20, True), (18, 18, 22, 255))
    draw.text((x0 + 22, y0 + 62), 'ENERGY IMPACT FOAM', font=load_font(22, True), fill=(238, 240, 244, 255))
    draw.text((x0 + 22, y0 + 94), 'RELEASE 4X QR PINS', font=load_font(19, False), fill=(226, 196, 78, 255))
    draw.text((x0 + 22, y0 + 124), 'PULL STRAPS UPWARD', font=load_font(19, True), fill=(235, 72, 62, 255))

    # ---- 7. Headrest Removal Pull-Strap Webbing Print ----
    x0, y0, x1, y1 = rect_px('strap_pull')
    draw.rectangle((x0, y0, x1, y1), fill=(204, 26, 24, 255))
    # Subtle woven webbing ribs
    for xx in range(x0, x1, 6):
        draw.line((xx, y0, xx, y1), fill=(176, 18, 18, 255), width=2)
    draw.line((x0, y0 + 10, x1, y0 + 10), fill=(242, 242, 246, 255), width=4)
    draw.line((x0, y1 - 10, x1, y1 - 10), fill=(242, 242, 246, 255), width=4)
    draw_centered(draw, (x0 + x1) * 0.5, (y0 + y1) * 0.5, '<<  PULL TO REMOVE  >>', load_font(30, True), (248, 248, 250, 255))

    # ---- 8. Yellow Motorsport Heatshrink Cable-ID Band ----
    x0, y0, x1, y1 = rect_px('loom_tag')
    draw.rectangle((x0, y0, x1, y1), fill=(236, 194, 24, 255))
    draw.line((x0, y0 + 8, x1, y0 + 8), fill=(20, 20, 24, 255), width=4)
    draw.line((x0, y1 - 8, x1, y1 - 8), fill=(20, 20, 24, 255), width=4)
    draw_centered(draw, (x0 + x1) * 0.5, (y0 + y1) * 0.5, 'CAN-A // LOOM-01 // HV-SNS', load_font(26, True), (16, 16, 20, 255))

    # ---- 9. Left Extinguisher / Electrical Panel Legend Strip ----
    x0, y0, x1, y1 = rect_px('panel_left_ext')
    draw.rounded_rectangle((x0, y0, x1, y1), radius=14, fill=(14, 15, 18, 245), outline=(92, 98, 110, 255), width=4)
    # Top red safety header bar
    draw.rectangle((x0 + 8, y0 + 8, x1 - 8, y0 + 44), fill=(186, 24, 26, 255))
    draw_centered(draw, (x0 + x1) * 0.5, y0 + 26, 'SAFETY // ELECTRICAL ISOLATION', load_font(24, True), (246, 246, 250, 255))
    # 4 column labels: FIRE EXT | NEUTRAL | MASTER | ERS
    cols = [
        ('FIRE EXT', (236, 46, 42, 255), 'ARM / PULL'),
        ('NEUTRAL',  (58, 132, 242, 255), 'GEAR DISENG'),
        ('MASTER',   (242, 188, 28, 255), '12V KILL'),
        ('ERS SAFE', (46, 204, 110, 255), 'HV STATUS'),
    ]
    cw = (x1 - x0 - 32) / len(cols)
    for i, (title, col, sub) in enumerate(cols):
        cx = x0 + 16 + cw * (i + 0.5)
        bx0 = int(x0 + 22 + cw * i)
        bx1 = int(x0 + 10 + cw * (i + 1))
        draw.rounded_rectangle((bx0, y0 + 54, bx1, y1 - 14), radius=8, outline=col, width=3)
        draw_centered(draw, cx, y0 + 86, title, load_font(28, True), (242, 244, 248, 255))
        draw_centered(draw, cx, y0 + 128, sub, load_font(19, False), col)

    # ---- 10. Right Telemetry / Radio Bulkhead Legend Strip ----
    x0, y0, x1, y1 = rect_px('panel_right_tel')
    draw.rounded_rectangle((x0, y0, x1, y1), radius=14, fill=(14, 15, 18, 245), outline=(88, 96, 110, 255), width=4)
    draw.rectangle((x0 + 8, y0 + 8, x1 - 8, y0 + 44), fill=(36, 86, 168, 255))
    draw_centered(draw, (x0 + x1) * 0.5, y0 + 26, 'COMMS // TELEMETRY // HYDRATION', load_font(24, True), (246, 246, 250, 255))
    rcols = [
        ('RADIO',    (240, 186, 36, 255), 'MIL-7P'),
        ('CAN-BUS',  (62, 168, 244, 255), 'DIAG-12P'),
        ('DRINK',    (52, 210, 146, 255), 'QD-VALVE'),
        ('AUX-12V',  (214, 218, 226, 255), 'LOGGER'),
    ]
    cw = (x1 - x0 - 32) / len(rcols)
    for i, (title, col, sub) in enumerate(rcols):
        cx = x0 + 16 + cw * (i + 0.5)
        bx0 = int(x0 + 22 + cw * i)
        bx1 = int(x0 + 10 + cw * (i + 1))
        draw.rounded_rectangle((bx0, y0 + 54, bx1, y1 - 14), radius=8, outline=col, width=3)
        draw_centered(draw, cx, y0 + 86, title, load_font(28, True), (242, 244, 248, 255))
        draw_centered(draw, cx, y0 + 128, sub, load_font(19, False), col)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    img.save(out_path, 'PNG', optimize=True)
    print(f'Wrote {out_path} ({W}x{H}, {os.path.getsize(out_path)} bytes)')


if __name__ == '__main__':
    build_atlas()
