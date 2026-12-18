"""
Build the hero F1 steering wheel (`steering_wheel.glb`) in the WHEEL FRAME:
  Origin = wheel centre on the column axis
  +X     = driver's left
  +Y     = up the face
  -Z     = towards the driver (face looks along -Z)
In Blender: (x, y, z)_wheel -> (x, -z, y)_blender via geo_helpers.W().

Named runtime nodes exported:
  Wheel_Screen          : flat TFT quad (UV0 0..1 upright as driver reads it)
  Wheel_Screen_Glass    : separate anti-reflective glass lens in front of display
  Wheel_LED_00..14      : 15 shift LED lenses, left (+X) to right (-X)
  Wheel_LED_L0..L2      : 3 left marshal/flag LED lenses, top to bottom
  Wheel_LED_R0..R2      : 3 right status LED lenses, top to bottom
  Button_OT, Button_N, Button_P10, Button_RCH, Button_MARK, Button_AERO,
  Button_PIT, Button_RADIO, Button_OK, Button_M1, Button_BOX, Button_DRINK
                        : separate button caps + decals, press along +Z (into wheel)
  Rotary_0..4           : 5 multi-position rotary switches, rotate around local Z
  Thumb_0..3            : 4 knurled thumbwheel encoders, origins on drum axes
  Toggle_0..1           : 2 metal toggle bats, origins on pivot axes
  Paddle_Up             : right (-X) upshift paddle, origin on hinge axis (rot -Y pulls)
  Paddle_Down           : left (+X) downshift paddle, origin on hinge axis (rot +Y pulls)
  Clutch_L, Clutch_R    : lower clutch paddles with finger cradles, origins on hinge axes
  Grip_L, Grip_R        : empties at palm centres (+-0.1412, -0.0080, -0.0015)
"""
import json
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

import geo_helpers as G

W = G.W

# Core wheel dimensions (metres, wheel frame)
Z_FACE = -0.0130   # carbon main faceplate front
Z_BACK = +0.0130   # carbon main faceplate back
Z_POD  = -0.0168   # raised sculpted button pod front surface

# Exact hand grip anchors (compatible with driver_modeler hands)
GRIP_L_POS = (+0.1412, -0.0080, -0.0015)
GRIP_R_POS = (-0.1412, -0.0080, -0.0015)


def _load_manifest(path):
    with open(path, 'r') as f:
        return json.load(f)['rects']


def _build_carbon_chassis(mats, coll):
    """Main sculpted carbon monocoque body, structural grip horns, mid bridges, and brow."""
    objs = []

    # 1. Central monocoque carbon body (symmetric butterfly profile)
    half_body = [
        (0.000, -0.083),
        (0.048, -0.083),
        (0.072, -0.074),
        (0.089, -0.056),
        (0.098, -0.028),
        (0.102, +0.012),
        (0.102, +0.056),
        (0.093, +0.078),
        (0.072, +0.087),
        (0.055, +0.091),
        (0.000, +0.091),
    ]
    body_loop = G.fillet_2d(G.mirror_half_2d(half_body), 0.0075, segs=5)
    body = G.extrude_bevelled_slab(
        'Wheel_Body_Carbon', body_loop,
        z_front=Z_FACE, z_back=Z_BACK,
        bevel_front=0.0028, bevel_back=0.0024, segs=4,
        mat=mats['carbon'], coll=coll, uv_scale=1.0, uv_rot=0.0
    )
    objs.append(body)

    # 2. Recessed subtle faceplate stepped carbon centre inlay (adds multi-tier sculptural depth)
    inlay_half = [
        (0.000, -0.078),
        (0.045, -0.078),
        (0.056, -0.068),
        (0.057, -0.003),
        (0.055, +0.002),
        (0.000, +0.002),
    ]
    inlay_loop = G.fillet_2d(G.mirror_half_2d(inlay_half), 0.0045, segs=4)
    inlay = G.extrude_bevelled_slab(
        'Wheel_Lower_Plate', inlay_loop,
        z_front=Z_FACE - 0.0009, z_back=Z_FACE + 0.001,
        bevel_front=0.0007, bevel_back=0.0002, segs=2,
        mat=mats['carbon'], coll=coll, uv_scale=1.0, uv_rot=0.0
    )
    objs.append(inlay)

    # 3. Raised sculpted left & right button pods (bolted onto faceplate, subtle thumb-wrap contour)
    pod_r_pts = [
        (0.064, +0.079),
        (0.088, +0.078),
        (0.096, +0.064),
        (0.097, +0.014),
        (0.095, -0.030),
        (0.087, -0.055),
        (0.073, -0.067),
        (0.064, -0.060),
    ]
    pod_r = G.fillet_2d(pod_r_pts, 0.0045, segs=4)
    for sgn, tag in ((+1, 'L'), (-1, 'R')):
        pts = [(x * sgn, y) for (x, y) in pod_r]
        pod = G.extrude_bevelled_slab(
            f'Wheel_Button_Pod_{tag}', pts,
            z_front=Z_POD, z_back=Z_FACE + 0.001,
            bevel_front=0.0015, bevel_back=0.0004, segs=3,
            mat=mats['plastic'], coll=coll, uv_scale=1.0
        )
        objs.append(pod)

    # 4. Structural carbon bridges & thumbwheel housings connecting chassis to grips
    for sgn, tag in ((+1, 'L'), (-1, 'R')):
        # Mid-height bridge carrying the lower thumbwheel (generous height for clean top label)
        bm_b = bmesh.new()
        G.add_rounded_box_bm(bm_b, 0.044, 0.029, 0.019, bevel_r=0.0040, segs=3,
                             cx=sgn * 0.1165, cy=-0.0115, cz=0.0005)
        G.apply_box_uv_metres(bm_b)
        objs.append(G.finish_mesh(f'Wheel_Bridge_Mid_{tag}', bm_b, mats['carbon'], coll=coll))

        # Upper angled corner ear housing for upper thumbwheel
        bm_e = bmesh.new()
        G.add_rounded_box_bm(bm_e, 0.034, 0.027, 0.022, bevel_r=0.0040, segs=3,
                             cx=sgn * 0.1075, cy=+0.0640, cz=-0.0010, rz=sgn * -0.60)
        G.apply_box_uv_metres(bm_e)
        objs.append(G.finish_mesh(f'Wheel_Ear_Upper_{tag}', bm_e, mats['carbon'], coll=coll))

        # Machined slotted bezel shroud around each thumbwheel opening (matte polymer/dark metal)
        bm_s = bmesh.new()
        # Upper thumbwheel bezel plate (0.025 x 0.026 -> holds drum + digit strip + tag cleanly on one flat face)
        G.add_rounded_box_bm(bm_s, 0.025, 0.026, 0.0056, bevel_r=0.0014, segs=2,
                             cx=sgn * 0.1060, cy=+0.0645, cz=-0.0110, rz=sgn * -0.60)
        # Mid thumbwheel bezel plate (0.025 x 0.026 -> holds drum + digit strip + top tag cleanly)
        G.add_rounded_box_bm(bm_s, 0.025, 0.026, 0.0056, bevel_r=0.0014, segs=2,
                             cx=sgn * 0.1115, cy=-0.0115, cz=-0.0086)
        G.apply_box_uv_metres(bm_s)
        objs.append(G.finish_mesh(f'Wheel_Thumb_Housing_{tag}', bm_s, mats['plastic'], coll=coll))

    return objs


def _build_grips(mats, coll):
    """Sculpted ergonomic closed-loop rubber grips with continuous non-flipping cross-sections,
    anatomical finger scallops, palm swell, seamlessly sculpted thumb-rest bolster,
    carbon-rubber transition collars, and Grip_L / Grip_R empties.
    """
    objs = []
    # Exact curve keeping palm centre at (+-0.1412, -0.0080, -0.0015) for driver hands
    ctrl_pts = [
        (0.088, +0.072, -0.0010),
        (0.114, +0.081, -0.0010),
        (0.133, +0.067, -0.0010),
        (0.1408, +0.035, -0.0015),
        (0.1415, -0.006, -0.0015),
        (0.1390, -0.046, -0.0015),
        (0.1285, -0.079, -0.0010),
        (0.1070, -0.092, -0.0010),
        (0.0860, -0.080, -0.0010),
        (0.0730, -0.064, -0.0010),
    ]

    for sgn, tag in ((+1, 'L'), (-1, 'R')):
        pts = [(x * sgn, y, z) for (x, y, z) in ctrl_pts]
        n_path = 64
        n_ring = 32
        samples = G.catmull_rom_sample(pts, n_path)

        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.verify()
        rings = []
        arc_s = [0.0]
        for i in range(1, len(samples)):
            arc_s.append(arc_s[-1] + (samples[i] - samples[i - 1]).length)

        frames = []
        for i, p in enumerate(samples):
            t = i / (len(samples) - 1)
            if i == 0:
                tang = (samples[1] - samples[0]).normalized()
            elif i == len(samples) - 1:
                tang = (samples[-1] - samples[-2]).normalized()
            else:
                tang = (samples[i + 1] - samples[i - 1]).normalized()

            # Continuous outward normal in XY plane (NEVER flips sign across top/bottom corners!)
            # For sgn=+1 (clockwise U-loop from top-inner -> outer -> bottom-inner), (-ty, +tx, 0) points outward everywhere.
            # For sgn=-1 (CCW U-loop), (+ty, -tx, 0) points outward everywhere.
            side_b = Vector((-sgn * tang.y, sgn * tang.x, 0.0)).normalized()
            # Ensure side_n points along +Z (rear of wheel, away from driver)
            side_n = (side_b.cross(tang) if sgn > 0 else tang.cross(side_b)).normalized()
            if side_n.z < 0:
                side_n = -side_n
            frames.append((tang, side_b, side_n))

            # Taper smoothly into the carbon horns at both ends
            end_blend = G.smoothstep(0.0, 0.14, min(t, 1.0 - t))
            # Palm holding zone (t ~ 0.24..0.78)
            hold = G.smoothstep(0.18, 0.30, t) * G.smoothstep(0.84, 0.72, t)
            # Subtle ergonomic palm swell around middle of grip
            palm_swell = math.exp(-((t - 0.50) / 0.19) ** 2)
            # Integrated sculpted anatomical thumb-rest bolster on upper-inner corner (t ~ 0.23..0.33)
            thumb_bolster = math.exp(-((t - 0.275) / 0.055) ** 2)

            rx = G.lerp(0.0112, 0.0156, end_blend) + 0.0014 * palm_swell
            rz = G.lerp(0.0108, 0.0168, end_blend) + 0.0012 * palm_swell

            # 4 subtle ergonomic finger-groove undulations on rear face (+side_n) in palm zone
            finger_wave = hold * 0.0013 * math.sin((t - 0.26) / 0.50 * math.pi * 2.0 * 3.5)

            ring = []
            for k in range(n_ring):
                a = 2.0 * math.pi * k / n_ring
                ca = math.cos(a)  # +1 outward, -1 inward
                sa = math.sin(a)  # +1 rear (+Z), -1 front (-Z)
                r_out = rx * (1.0 + 0.06 * palm_swell * max(0.0, ca))
                r_back = rz + (finger_wave * max(0.0, sa) ** 1.6)
                # Teardrop narrowing slightly toward rear-inner finger crease
                pinch = 1.0 - 0.08 * hold * max(0.0, -ca) * max(0.0, sa)

                # Sculpt smooth thumb bolster seamlessly into the inner-front quadrant (ca < 0, sa < 0)
                in_front = max(0.0, -ca) * max(0.0, -sa)
                t_push_in = 0.0068 * thumb_bolster * (max(0.0, -ca) ** 1.5) * (0.4 + 0.6 * max(0.0, -sa))
                t_push_fr = 0.0046 * thumb_bolster * (max(0.0, -sa) ** 1.4) * (0.3 + 0.7 * max(0.0, -ca))
                # Gentle concave thumb dish right on the front-inner face of the bolster
                t_dish = 0.0014 * thumb_bolster * (in_front ** 1.2)

                db = (ca * r_out * pinch) - t_push_in
                dn = (sa * r_back * pinch) - t_push_fr + t_dish
                wp = p + side_b * db + side_n * dn
                ring.append(bm.verts.new(W(wp.x, wp.y, wp.z)))
            rings.append(ring)

        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            v0 = arc_s[i]
            v1 = arc_s[i + 1]
            circ = 0.095
            for k in range(n_ring):
                k2 = (k + 1) % n_ring
                u0 = (k / n_ring) * circ
                u1 = ((k + 1) / n_ring) * circ
                f = bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
                for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    lp[uv_layer].uv = uv

        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(list(rings[-1]))

        objs.append(G.finish_mesh(f'Wheel_Grip_{tag}', bm, mats['rubber'], coll=coll, weighted_normal=False))

        # Clean machined metallic transition collar rings seated right where the grip leaves the carbon horns
        bm_c = bmesh.new()
        for t_idx in (int(n_path * 0.06), int(n_path * 0.90)):
            p = samples[t_idx]
            tang, sb, sn = frames[t_idx]
            t_col = t_idx / (len(samples) - 1)
            eb = G.smoothstep(0.0, 0.14, min(t_col, 1.0 - t_col))
            r_cx = G.lerp(0.0112, 0.0156, eb) + 0.0008
            r_cz = G.lerp(0.0108, 0.0168, eb) + 0.0008
            n_c = 32
            ring_a, ring_b = [], []
            for k in range(n_c):
                a = 2.0 * math.pi * k / n_c
                off = sb * (math.cos(a) * r_cx) + sn * (math.sin(a) * r_cz)
                pa = p - tang * 0.0018 + off
                pb = p + tang * 0.0018 + off
                ring_a.append(bm_c.verts.new(W(pa.x, pa.y, pa.z)))
                ring_b.append(bm_c.verts.new(W(pb.x, pb.y, pb.z)))
            for k in range(n_c):
                k2 = (k + 1) % n_c
                bm_c.faces.new((ring_a[k], ring_a[k2], ring_b[k2], ring_b[k]))
        G.apply_box_uv_metres(bm_c)
        objs.append(G.finish_mesh(f'Wheel_Grip_Collars_{tag}', bm_c, mats['metal_dark'], coll=coll))

    # Grip empties for driver hand IK locking
    for name, pos in (('Grip_L', GRIP_L_POS), ('Grip_R', GRIP_R_POS)):
        e = bpy.data.objects.new(name, None)
        e.empty_display_type = 'ARROWS'
        e.empty_display_size = 0.03
        e.location = W(*pos)
        (coll or bpy.context.scene.collection).objects.link(e)
        objs.append(e)

    return objs


def _build_display_and_leds(mats, rects, coll):
    """Recessed 4.3-inch display bezel, Wheel_Screen quad, Wheel_Screen_Glass cover,
    anti-glare shift LED brow with 15 individual domed LEDs (Wheel_LED_00..14),
    and 3+3 side marshal LED pods (Wheel_LED_L0..L2, Wheel_LED_R0..R2).
    """
    objs = []
    cy_scr = +0.0345
    scr_w, scr_h = 0.0975, 0.0585  # exact 800x480 (5:3) aspect ratio

    # 1. Sculpted recessed bezel frame (pure quad ring wall around display pocket)
    outer_pts = G.rounded_rect_2d(0.111, 0.071, 0.0055, segs=5, cx=0.0, cy=cy_scr)
    inner_pts = G.rounded_rect_2d(0.098, 0.059, 0.0022, segs=5, cx=0.0, cy=cy_scr)
    # Both rounded_rect_2d calls have exact same vertex count -> clean quad extrusion!
    assert len(outer_pts) == len(inner_pts), f'Bezel count mismatch {len(outer_pts)} vs {len(inner_pts)}'
    n = len(outer_pts)

    bm_bez = bmesh.new()
    # Cross-section stations around the rectangular frame:
    # outer base -> outer front chamfer -> front bezel face -> inner chamfer -> recessed lip -> inner back
    def _ring_xy(pts_a, pts_b, t_ab, z_val):
        rv = []
        for (ax, ay), (bx, by) in zip(pts_a, pts_b):
            x = G.lerp(ax, bx, t_ab)
            y = G.lerp(ay, by, t_ab)
            rv.append(bm_bez.verts.new(W(x, y, z_val)))
        return rv

    z0 = Z_FACE + 0.0008
    z_lip = Z_FACE - 0.0052
    z_rec = Z_FACE - 0.0006
    bezel_rings = [
        _ring_xy(outer_pts, inner_pts, 0.00, z0),
        _ring_xy(outer_pts, inner_pts, 0.00, z_lip + 0.0014),
        _ring_xy(outer_pts, inner_pts, 0.14, z_lip + 0.0003),
        _ring_xy(outer_pts, inner_pts, 0.30, z_lip),
        _ring_xy(outer_pts, inner_pts, 0.72, z_lip),
        _ring_xy(outer_pts, inner_pts, 0.90, z_lip + 0.0009),
        _ring_xy(outer_pts, inner_pts, 1.00, z_lip + 0.0020),
        _ring_xy(outer_pts, inner_pts, 1.00, z_rec),
        _ring_xy(outer_pts, inner_pts, 0.85, z_rec),
    ]
    for r_idx in range(len(bezel_rings) - 1):
        r0, r1 = bezel_rings[r_idx], bezel_rings[r_idx + 1]
        for i in range(n):
            j = (i + 1) % n
            bm_bez.faces.new((r0[i], r0[j], r1[j], r1[i]))
    G.apply_box_uv_metres(bm_bez)
    objs.append(G.finish_mesh('Wheel_Display_Bezel', bm_bez, mats['plastic'], coll=coll))

    # Subtle inner chamfered silver/titanium accent trim line inside bezel
    bm_trim = bmesh.new()
    trim_r0 = [bm_trim.verts.new(W(x, y, z_lip + 0.0005)) for (x, y) in G.rounded_rect_2d(0.1015, 0.0622, 0.0030, segs=5, cx=0.0, cy=cy_scr)]
    trim_r1 = [bm_trim.verts.new(W(x, y, z_lip + 0.0018)) for (x, y) in G.rounded_rect_2d(0.0988, 0.0596, 0.0024, segs=5, cx=0.0, cy=cy_scr)]
    for i in range(len(trim_r0)):
        j = (i + 1) % len(trim_r0)
        bm_trim.faces.new((trim_r0[i], trim_r0[j], trim_r1[j], trim_r1[i]))
    G.apply_box_uv_metres(bm_trim)
    objs.append(G.finish_mesh('Wheel_Display_Trim', bm_trim, mats['metal'], coll=coll))

    # 2. Wheel_Screen: single flat quad facing -Z, UV0 0..1 upright as driver reads it
    bm_scr = bmesh.new()
    uv_layer = bm_scr.loops.layers.uv.verify()
    hw, hh = scr_w * 0.5, scr_h * 0.5
    z_scr = Z_FACE - 0.0012
    # Driver's top-left (+x,+y), bottom-left (+x,-y), bottom-right (-x,-y), top-right (-x,+y)
    v_scr = [
        bm_scr.verts.new(W(+hw, cy_scr + hh, z_scr)),
        bm_scr.verts.new(W(+hw, cy_scr - hh, z_scr)),
        bm_scr.verts.new(W(-hw, cy_scr - hh, z_scr)),
        bm_scr.verts.new(W(-hw, cy_scr + hh, z_scr)),
    ]
    f_scr = bm_scr.faces.new(v_scr)
    for lp, uv in zip(f_scr.loops, ((0.0, 1.0), (0.0, 0.0), (1.0, 0.0), (1.0, 1.0))):
        lp[uv_layer].uv = uv
    objs.append(G.finish_mesh('Wheel_Screen', bm_scr, mats['screen'], coll=coll, smooth=False, weighted_normal=False))

    # 3. Wheel_Screen_Glass: separate glossy anti-reflective cover lens 2.2 mm in front of TFT
    bm_gl = bmesh.new()
    uv_g = bm_gl.loops.layers.uv.verify()
    gw, gh = 0.0986, 0.0596
    z_gl = Z_FACE - 0.0034
    v_gl = [
        bm_gl.verts.new(W(+gw * 0.5, cy_scr + gh * 0.5, z_gl)),
        bm_gl.verts.new(W(+gw * 0.5, cy_scr - gh * 0.5, z_gl)),
        bm_gl.verts.new(W(-gw * 0.5, cy_scr - gh * 0.5, z_gl)),
        bm_gl.verts.new(W(-gw * 0.5, cy_scr + gh * 0.5, z_gl)),
    ]
    f_gl = bm_gl.faces.new(v_gl)
    for lp, uv in zip(f_gl.loops, ((0.0, 1.0), (0.0, 0.0), (1.0, 0.0), (1.0, 1.0))):
        lp[uv_g].uv = uv
    objs.append(G.finish_mesh('Wheel_Screen_Glass', bm_gl, mats['glass'], coll=coll, smooth=False, weighted_normal=False))

    # 4. Shift LED bar housing with sculpted anti-glare top brow visor
    y_led = +0.0808
    bm_lb = bmesh.new()
    # Main horizontal bar base
    G.add_rounded_box_bm(bm_lb, 0.108, 0.0125, 0.0062, bevel_r=0.0022, segs=3,
                         cx=0.0, cy=y_led, cz=Z_FACE - 0.0024)
    # Overhanging sun-visor lip along top edge of LED bar
    G.add_rounded_box_bm(bm_lb, 0.106, 0.0036, 0.0068, bevel_r=0.0012, segs=2,
                         cx=0.0, cy=y_led + 0.0052, cz=Z_FACE - 0.0052)
    G.apply_box_uv_metres(bm_lb)
    objs.append(G.finish_mesh('Wheel_LED_Bar', bm_lb, mats['plastic'], coll=coll))

    # Side marshal LED pod housings (left & right of display bezel)
    bm_mp = bmesh.new()
    for sgn in (+1, -1):
        G.add_rounded_box_bm(bm_mp, 0.0068, 0.036, 0.0052, bevel_r=0.0016, segs=2,
                             cx=sgn * 0.0592, cy=+0.038, cz=Z_FACE - 0.0020)
    G.apply_box_uv_metres(bm_mp)
    objs.append(G.finish_mesh('Wheel_Marshal_LED_Pods', bm_mp, mats['plastic'], coll=coll))

    # Metallic reflector cups behind all 21 LEDs
    bm_cups = bmesh.new()
    cup_prof = [
        (0.0028, 0.0),
        (0.0028, -0.0008),
        (0.0024, -0.0011),
        (0.0022, -0.0005),
    ]
    for k in range(15):
        lx = (7 - k) * 0.00645
        G.lathe_z_bm(bm_cups, cup_prof, segs=20, cx=lx, cy=y_led, z0=Z_FACE - 0.0050, cap_start=False, cap_end=False)
    for sgn in (+1, -1):
        for j in range(3):
            ly = +0.0500 - j * 0.0120
            G.lathe_z_bm(bm_cups, cup_prof, segs=20, cx=sgn * 0.0592, cy=ly, z0=Z_FACE - 0.0041, cap_start=False, cap_end=False)
    G.apply_box_uv_metres(bm_cups)
    objs.append(G.finish_mesh('Wheel_LED_Reflectors', bm_cups, mats['metal'], coll=coll))

    # Individual named domed LED lens meshes: Wheel_LED_00..14, Wheel_LED_L0..L2, Wheel_LED_R0..R2
    def _make_led(name, lx, ly, lz, r_led=0.0022):
        bm_l = bmesh.new()
        prof = [
            (r_led,        0.0),
            (r_led,       -0.0005),
            (r_led * 0.88, -0.0011),
            (r_led * 0.56, -0.0016),
            (r_led * 0.22, -0.00185),
            (0.0,         -0.00192),
        ]
        G.lathe_z_bm(bm_l, prof, segs=20, cx=lx, cy=ly, z0=lz, cap_start=True, cap_end=False)
        G.apply_box_uv_metres(bm_l)
        return G.finish_mesh(name, bm_l, mats['led'], coll=coll, origin_w=(lx, ly, lz), weighted_normal=False)

    for k in range(15):
        lx = (7 - k) * 0.00645
        objs.append(_make_led(f'Wheel_LED_{k:02d}', lx, y_led, Z_FACE - 0.0053, r_led=0.00225))
    for j in range(3):
        ly = +0.0500 - j * 0.0120
        objs.append(_make_led(f'Wheel_LED_L{j}', +0.0592, ly, Z_FACE - 0.0044, r_led=0.00215))
        objs.append(_make_led(f'Wheel_LED_R{j}', -0.0592, ly, Z_FACE - 0.0044, r_led=0.00215))

    return objs


def _build_buttons(mats, rects, coll):
    """12 multi-part guarded push buttons:
      - Stationary CNC anodised guard collars (tall cutaway horseshoe shroud on OT and PIT)
      - Separate movable Button_* objects with origin at (bx, by, Z_POD) and multi-material
        [button_<colour>, decal] so printed captions travel cleanly with each button press.
    """
    objs = []
    bm_collars = bmesh.new()

    # Ergonomic thumb-arc layout: (node_name, x, y, mat_role, cap_key, guard_style)
    # guard_style: 'tall_L' (cutaway toward thumb left), 'tall_R', 'med', 'low'
    BUTTONS = [
        # Left Pod (+X, driver's left), top to bottom
        ('Button_OT',    +0.0790, +0.0620, 'button_purple', 'cap_OT',    'tall_L'),
        ('Button_N',     +0.0810, +0.0400, 'button_green',  'cap_N',     'med'),
        ('Button_P10',   +0.0820, +0.0190, 'button_white',  'cap_P10',   'low'),
        ('Button_RCH',   +0.0810, -0.0030, 'button_orange', 'cap_RCH',   'low'),
        ('Button_MARK',  +0.0790, -0.0250, 'button_blue',   'cap_MARK',  'low'),
        ('Button_AERO',  +0.0760, -0.0470, 'button_black',  'cap_AERO',  'low'),
        # Right Pod (-X, driver's right), top to bottom
        ('Button_PIT',   -0.0790, +0.0620, 'button_yellow', 'cap_PIT',   'tall_R'),
        ('Button_RADIO', -0.0810, +0.0400, 'button_red',    'cap_RADIO', 'med'),
        ('Button_OK',    -0.0820, +0.0190, 'button_white',  'cap_OK',    'low'),
        ('Button_M1',    -0.0810, -0.0030, 'button_yellow', 'cap_M1',    'low'),
        ('Button_BOX',   -0.0790, -0.0250, 'button_orange', 'cap_BOX',   'low'),
        ('Button_DRINK', -0.0760, -0.0470, 'button_blue',   'cap_DRINK', 'low'),
    ]

    for (name, bx, by, mat_role, cap_key, style) in BUTTONS:
        big = style.startswith('tall')
        r_out = 0.0098 if big else 0.0074
        r_in  = 0.0078 if big else 0.0059
        r_cap = 0.0074 if big else 0.0055
        h_cap = 0.0054 if big else 0.0052

        # 1. Stationary CNC guard collar (horseshoe cutaway on big corner buttons!)
        segs = 36
        if big:
            # Cutaway shroud dips toward the outer thumb approach (+X on left, -X on right)
            thumb_ang = 0.0 if style == 'tall_L' else math.pi
            # Build custom variable-height collar ring
            rings_c = []
            # 6 stations around the wall section: outer base, outer top-chamfer, top lip outer, top lip inner, inner chamfer, inner bore base
            for k in range(segs):
                a = 2.0 * math.pi * k / segs
                da = math.atan2(math.sin(a - thumb_ang), math.cos(a - thumb_ang))
                # Dip smoothly on thumb approach side (da ~ 0), tall guard wall on opposite side
                dip = math.exp(-(da / 0.85) ** 2)
                h = G.lerp(0.0068, 0.0028, dip)
                ca, sa = math.cos(a), math.sin(a)
                sec = [
                    (r_out + 0.0006,  0.0005),
                    (r_out + 0.0006, -0.0010),
                    (r_out,          -0.0014),
                    (r_out,          -h + 0.0007),
                    (r_out - 0.0005, -h),
                    (r_in + 0.0004,  -h),
                    (r_in,           -h + 0.0005),
                    (r_in,            0.0005),
                ]
                rings_c.append([bm_collars.verts.new(W(bx + ca * r, by + sa * r, Z_POD + dz)) for (r, dz) in sec])
            m = len(rings_c[0])
            for k in range(segs):
                k2 = (k + 1) % segs
                for j in range(m - 1):
                    bm_collars.faces.new((rings_c[k][j], rings_c[k2][j], rings_c[k2][j + 1], rings_c[k][j + 1]))
        else:
            h_col = 0.0038 if style == 'med' else 0.0027
            prof_col = [
                (r_out + 0.0005,  0.0005),
                (r_out + 0.0005, -0.0008),
                (r_out,          -0.0012),
                (r_out,          -h_col + 0.0006),
                (r_out - 0.0005, -h_col),
                (r_in + 0.0003,  -h_col),
                (r_in,           -h_col + 0.0004),
                (r_in,            0.0005),
            ]
            G.lathe_z_bm(bm_collars, prof_col, segs=32, cx=bx, cy=by, z0=Z_POD, cap_start=False, cap_end=False)

        # 2. Separate movable Button_* cap mesh (material 0 = button colour, material 1 = decal)
        bm_btn = bmesh.new()
        # Slightly dished concave top face (authentic motorsport tactile pushbutton profile!)
        dish = 0.00045
        prof_cap = [
            (r_cap,          +0.0020),        # deep skirt inside collar so press never exposes gap
            (r_cap,          -h_cap + 0.0012),
            (r_cap - 0.0004, -h_cap + 0.0004),
            (r_cap - 0.0010, -h_cap),
            (r_cap * 0.72,   -h_cap + dish * 0.65),
            (r_cap * 0.35,   -h_cap + dish * 0.95),
            (0.0,            -h_cap + dish),
        ]
        G.lathe_z_bm(bm_btn, prof_cap, segs=32, cx=bx, cy=by, z0=Z_POD,
                     cap_start=False, cap_end=False, mat_idx=0)
        G.apply_box_uv_metres(bm_btn)

        # Printed legend decal sitting cleanly inside the shallow dish (0.14 mm proud of dish centre)
        uv_rect = rects[cap_key]
        dec_d = r_cap * 1.72
        G.add_decal_quad_bm(bm_btn, bx, by, Z_POD - h_cap + dish - 0.00018,
                            dec_d, dec_d, uv_rect, facing='-Z', mat_idx=1)

        btn_ob = G.finish_mesh(name, bm_btn, [mats[mat_role], mats['decal']],
                               coll=coll, origin_w=(bx, by, Z_POD), weighted_normal=False)
        objs.append(btn_ob)

    G.apply_box_uv_metres(bm_collars)
    objs.append(G.finish_mesh('Wheel_Button_Collars', bm_collars, mats['metal_dark'], coll=coll))
    return objs


def _build_rotaries(mats, rects, coll):
    """5 multi-position sculpted rotary switches (Rotary_0..4) with machined knurled skirts,
    anodised base rings, tapered pointer wings, high-contrast pointer tips, titanium centre screws,
    and printed position rings on the carbon faceplate.
    """
    objs = []
    bm_bases = bmesh.new()

    # (node_name, x, y, r_knob, ring_key, r_ring, accent_mat, init_angle_rad)
    ROTARIES = [
        ('Rotary_0',  0.0000, -0.0470, 0.0098, 'ring_main',   0.0222, 'gold',          +0.45),
        ('Rotary_1', +0.0375, -0.0210, 0.0072, 'ring_diff',   0.0138, 'button_blue',   -0.80),
        ('Rotary_2', -0.0375, -0.0210, 0.0072, 'ring_soc',    0.0138, 'button_orange', +0.55),
        ('Rotary_3', +0.0385, -0.0620, 0.0070, 'ring_torque', 0.0134, 'button_green',  +1.40),
        ('Rotary_4', -0.0385, -0.0620, 0.0070, 'ring_map',    0.0134, 'button_red',    -1.95),
    ]

    z_base = Z_FACE - 0.0009  # sits on the stepped lower carbon plate

    for idx, (name, rx, ry, rk, ring_key, r_ring, accent_role, init_ang) in enumerate(ROTARIES):
        # 1. Stationary anodised base collar bezel around shaft
        bm_acc = bmesh.new()
        prof_acc = [
            (rk * 1.24,  0.0005),
            (rk * 1.24, -0.0014),
            (rk * 1.15, -0.0022),
            (rk * 1.03, -0.0022),
            (rk * 1.03,  0.0005),
        ]
        G.lathe_z_bm(bm_acc, prof_acc, segs=36, cx=rx, cy=ry, z0=z_base, cap_start=False, cap_end=False)
        G.apply_box_uv_metres(bm_acc)
        objs.append(G.finish_mesh(f'Wheel_Rotary_Collar_{idx}', bm_acc, mats[accent_role], coll=coll))

        # 2. Movable Rotary_* knob assembly (origin on rotation axis (rx, ry, z_base))
        # Material slots: 0=knurl (fluted metallic skirt), 1=plastic (sculpted wing body),
        #                 2=button_white (crisp pointer tip), 3=metal (centre titanium screw)
        bm_rot = bmesh.new()
        is_hero = (idx == 0)
        h_skirt = 0.0112 if is_hero else 0.0100
        # Real 3D fluted/knurled machined skirt drum!
        prof_kn = [
            (rk * 1.02, -0.0018),
            (rk * 1.02, -0.0028),
            (rk * 0.98, -0.0032),
            (rk * 0.98, -h_skirt + 0.0012),
            (rk * 0.90, -h_skirt),
            (rk * 0.25, -h_skirt - 0.0003),
            (0.0,       -h_skirt - 0.0003),
        ]
        G.lathe_z_bm(bm_rot, prof_kn, segs=48, cx=rx, cy=ry, z0=z_base,
                     cap_start=False, cap_end=False, mat_idx=0,
                     flutes=24 if is_hero else 20, flute_amp=0.00038,
                     flute_range=(-h_skirt + 0.0010, -0.0030))

        # Ergonomic tapered pointer wing bar across the top of the knob (built aligned to +Y, rotated via object rotation!)
        wing_w = rk * 0.56
        wing_l = rk * 2.28
        wing_h = 0.0066 if is_hero else 0.0058
        G.add_rounded_box_bm(bm_rot, wing_w, wing_l, wing_h, bevel_r=0.0011, segs=3,
                             cx=rx, cy=ry + rk * 0.06, cz=z_base - h_skirt - wing_h * 0.36, mat_idx=1)

        # Contrasting crisp white painted pointer tip at the +Y (12 o'clock) end of the wing
        G.add_rounded_box_bm(bm_rot, wing_w * 0.44, rk * 0.72, 0.0010, bevel_r=0.00025, segs=1,
                             cx=rx, cy=ry + rk * 0.72, cz=z_base - h_skirt - wing_h * 0.86, mat_idx=2)

        # Countersunk titanium centre retaining screw on top of wing
        G.add_torx_bolt_bm(bm_rot, rx, ry, z_base - h_skirt - wing_h * 0.84,
                           r_head=0.0020 if is_hero else 0.0016, h_head=0.0008,
                           dir_z=-1.0, mat_idx=3, segs=16)

        G.apply_box_uv_metres(bm_rot)
        rot_ob = G.finish_mesh(name, bm_rot, [mats['knurl'], mats['plastic'], mats['button_white'], mats['metal']],
                               coll=coll, origin_w=(rx, ry, z_base), weighted_normal=False)
        # Set initial neutral/realistic detent rotation around local Y_bl (-Z_wheel -> +Z_wheel rotation is -Y_bl)
        # Wait: in Blender local frame of object with identity rotation:
        # Wheel +Z is Blender -Y, so rotating around wheel +Z by angle `init_ang` is Blender rotation_euler = (0, -init_ang, 0)!
        rot_ob.rotation_euler = (0.0, -init_ang, 0.0)
        objs.append(rot_ob)

    return objs


def _rot2(cx, cy, lx, ly, rz):
    c, s = math.cos(rz), math.sin(rz)
    return (cx + lx * c - ly * s, cy + lx * s + ly * c)


def _build_thumbwheels_and_toggles(mats, coll):
    """4 real 3D knurled thumbwheel encoders (Thumb_0..3) with coloured anodised end flanges,
    plus 2 metallic toggle switches (Toggle_0..1) below the display.
    """
    objs = []

    # Exact coordinates inside the 0.025 x 0.026 machined thumbwheel bezel housings
    th0_x, th0_y = _rot2(+0.1060, +0.0645, +0.0038, +0.0022, -0.60)
    th1_x, th1_y = _rot2(-0.1060, +0.0645, -0.0038, +0.0022, +0.60)

    # (name, cx, cy, cz, rz_tilt, accent_mat)
    THUMBS = [
        ('Thumb_0', th0_x,   th0_y,   -0.0110, -0.60, 'button_green'),
        ('Thumb_1', th1_x,   th1_y,   -0.0110, +0.60, 'button_yellow'),
        ('Thumb_2', +0.1155, -0.0143, -0.0086,  0.00, 'button_blue'),
        ('Thumb_3', -0.1155, -0.0143, -0.0086,  0.00, 'button_orange'),
    ]

    for (name, cx, cy, cz, rz_tilt, acc_role) in THUMBS:
        bm = bmesh.new()
        rot_axis = Matrix.Rotation(math.pi * 0.5, 3, 'Y')
        r_drum = 0.0074
        half_w = 0.0044
        # Real 24-tooth axial knurl ridges across the drum!
        prof = [
            (r_drum * 0.72, -half_w),
            (r_drum * 0.94, -half_w),
            (r_drum,        -half_w + 0.0009),
            (r_drum,        +half_w - 0.0009),
            (r_drum * 0.94, +half_w),
            (r_drum * 0.72, +half_w),
        ]
        G.lathe_z_bm(bm, prof, segs=48, cx=cx, cy=cy, z0=cz, rot_mat=rot_axis,
                     cap_start=True, cap_end=True, mat_idx=0,
                     flutes=24, flute_amp=0.00048, flute_range=(-half_w + 0.0008, +half_w - 0.0008))

        # Coloured anodised side flange rings on left/right faces of thumbwheel
        for side_s in (-1.0, +1.0):
            prof_f = [
                (r_drum * 0.92, side_s * (half_w + 0.0000)),
                (r_drum * 0.92, side_s * (half_w + 0.0008)),
                (r_drum * 0.65, side_s * (half_w + 0.0009)),
                (r_drum * 0.65, side_s * (half_w + 0.0000)),
            ]
            G.lathe_z_bm(bm, prof_f, segs=28, cx=cx, cy=cy, z0=cz, rot_mat=rot_axis,
                         cap_start=False, cap_end=False, mat_idx=1)

        G.apply_box_uv_metres(bm)
        ob = G.finish_mesh(name, bm, [mats['knurl'], mats[acc_role]],
                           coll=coll, origin_w=(cx, cy, cz), weighted_normal=False)
        # Rotate around wheel Z (Blender -Y) by rz_tilt
        ob.rotation_euler = (0.0, -rz_tilt, 0.0)
        objs.append(ob)

    # 2 precision metallic toggle switches just below display bezel (clean clearance below FAIL/RAIN labels)
    bm_tbase = bmesh.new()
    z_base = Z_FACE - 0.0009
    for idx, (tx, ty) in enumerate(((+0.0115, -0.0152), (-0.0115, -0.0152))):
        # Hex mounting nut + threaded bushing collar
        G.lathe_z_bm(bm_tbase, [
            (0.0044,  0.0004),
            (0.0044, -0.0018),
            (0.0038, -0.0022),
            (0.0032, -0.0022),
            (0.0032, -0.0036),
            (0.0024, -0.0038),
        ], segs=6, cx=tx, cy=ty, z0=z_base, cap_start=False, cap_end=True, mat_idx=0)
        # Guard U-frame tabs beside each toggle
        for sx in (-0.0052, +0.0052):
            G.add_rounded_box_bm(bm_tbase, 0.0012, 0.0068, 0.0052, bevel_r=0.0003, segs=1,
                                 cx=tx + sx, cy=ty, cz=z_base - 0.0026, mat_idx=0)

        # Movable Toggle_* bat (origin at pivot inside bushing)
        bm_bat = bmesh.new()
        prof_bat = [
            (0.0014,  0.0005),
            (0.0012, -0.0025),
            (0.0019, -0.0082),
            (0.0017, -0.0094),
            (0.0008, -0.0098),
            (0.0,    -0.0099),
        ]
        G.lathe_z_bm(bm_bat, prof_bat, segs=18, cx=tx, cy=ty, z0=z_base - 0.0026,
                     cap_start=True, cap_end=False, mat_idx=0)
        G.apply_box_uv_metres(bm_bat)
        t_ob = G.finish_mesh(f'Toggle_{idx}', bm_bat, mats['metal'],
                             coll=coll, origin_w=(tx, ty, z_base - 0.0026), weighted_normal=False)
        # Slight upward/downward authentic switch position tilt around X
        t_ob.rotation_euler = (0.28 if idx == 0 else -0.24, 0.0, 0.0)
        objs.append(t_ob)

    G.apply_box_uv_metres(bm_tbase)
    objs.append(G.finish_mesh('Wheel_Toggle_Hardware', bm_tbase, mats['metal'], coll=coll))
    return objs


def _build_fasteners(mats, coll):
    """Visible countersunk titanium Torx M3 fasteners across pods, display bezel, and faceplate."""
    bm = bmesh.new()
    for sgn in (+1, -1):
        # Button pod mounting screws (seated on Z_POD)
        for (x, y) in ((0.067, +0.074), (0.092, +0.056), (0.092, -0.030), (0.068, -0.060), (0.067, +0.006)):
            G.add_torx_bolt_bm(bm, sgn * x, y, Z_POD, r_head=0.00185, h_head=0.00095, dir_z=-1.0)
        # Display bezel corner screws (matching cy_scr = +0.0345)
        for (x, y) in ((0.0518, +0.0655), (0.0518, +0.0037)):
            G.add_torx_bolt_bm(bm, sgn * x, y, Z_FACE - 0.0052, r_head=0.00165, h_head=0.00080, dir_z=-1.0)
        # Faceplate perimeter structural bolts
        for (x, y) in ((0.056, -0.075), (0.022, +0.0880), (0.052, +0.0868)):
            G.add_torx_bolt_bm(bm, sgn * x, y, Z_FACE, r_head=0.00190, h_head=0.00095, dir_z=-1.0)
    G.apply_box_uv_metres(bm)
    return [G.finish_mesh('Wheel_Front_Fasteners', bm, mats['metal'], coll=coll, weighted_normal=False)]


def _build_face_decals(mats, rects, coll):
    """Crisp printed rotary rings, function badges, thumbwheel digit strips, LED strip, and serial marks."""
    bm = bmesh.new()
    z_low = Z_FACE - 0.0009 - 0.00018   # 0.18 mm proud of lower carbon inlay
    z_face = Z_FACE - 0.00018

    # 5 Rotary position scale rings
    G.add_decal_quad_bm(bm,  0.0000, -0.0470, z_low, 0.0444, 0.0444, rects['ring_main'])
    G.add_decal_quad_bm(bm, +0.0375, -0.0210, z_low, 0.0276, 0.0276, rects['ring_diff'])
    G.add_decal_quad_bm(bm, -0.0375, -0.0210, z_low, 0.0276, 0.0276, rects['ring_soc'])
    G.add_decal_quad_bm(bm, +0.0385, -0.0620, z_low, 0.0268, 0.0268, rects['ring_torque'])
    G.add_decal_quad_bm(bm, -0.0385, -0.0620, z_low, 0.0268, 0.0268, rects['ring_map'])

    # Rotary & Toggle function label badges (generous 3 mm margin below display bezel at y = -0.0010!)
    G.add_decal_quad_bm(bm, +0.0375, -0.0056, z_low, 0.0150, 0.0044, rects['tag_DIFF'])
    G.add_decal_quad_bm(bm, -0.0375, -0.0056, z_low, 0.0150, 0.0044, rects['tag_SOC'])
    G.add_decal_quad_bm(bm, +0.0385, -0.0420, z_low, 0.0160, 0.0046, rects['tag_TORQUE'])
    G.add_decal_quad_bm(bm, -0.0385, -0.0420, z_low, 0.0160, 0.0046, rects['tag_MAP'])
    G.add_decal_quad_bm(bm,  0.0000, -0.0725, z_low, 0.0165, 0.0046, rects['tag_STRAT'])

    # Toggle captions (cleanly above toggles at y = -0.0152)
    G.add_decal_quad_bm(bm, +0.0115, -0.0058, z_low, 0.0110, 0.0034, rects['tag_IGN'])
    G.add_decal_quad_bm(bm, -0.0115, -0.0058, z_low, 0.0110, 0.0034, rects['tag_RAIN'])

    # Subtle serial plate neatly inside lower chin bevel
    G.add_decal_quad_bm(bm,  0.0000, -0.0778, z_low, 0.0245, 0.0044, rects['tag_SERIAL'])

    # Colour-coded shift LED zone bar tucked neatly just under LED lenses (y_led = +0.0808)
    G.add_decal_quad_bm(bm,  0.0000, +0.0757, Z_FACE - 0.00565, 0.0980, 0.0034, rects['led_scale'])

    # Upper thumbwheel bezel decals: placed directly on the flat front face (z = -0.0138 - 0.0002)
    z_up_bez = -0.0110 - 0.0028 - 0.00022
    dx_e, dy_e = _rot2(+0.1060, +0.0645, -0.0066, +0.0022, -0.60)
    dx_b, dy_b = _rot2(-0.1060, +0.0645, +0.0066, +0.0022, +0.60)
    tx_e, ty_e = _rot2(+0.1060, +0.0645, -0.0005, -0.0092, -0.60)
    tx_b, ty_b = _rot2(-0.1060, +0.0645, +0.0005, -0.0092, +0.60)
    G.add_decal_quad_bm(bm, dx_e, dy_e, z_up_bez, 0.0054, 0.0110, rects['thumb_entry'], rot_z=-0.60)
    G.add_decal_quad_bm(bm, dx_b, dy_b, z_up_bez, 0.0054, 0.0110, rects['thumb_bbal'],  rot_z=+0.60)
    G.add_decal_quad_bm(bm, tx_e, ty_e, z_up_bez, 0.0132, 0.0040, rects['tag_ENTRY'],   rot_z=-0.60)
    G.add_decal_quad_bm(bm, tx_b, ty_b, z_up_bez, 0.0132, 0.0040, rects['tag_BBAL'],    rot_z=+0.60)

    # Mid thumbwheel bezel decals: directly on the flat front face (z = -0.0086 - 0.0028 - 0.00022)
    z_mid_bez = -0.0086 - 0.0028 - 0.00022
    G.add_decal_quad_bm(bm, +0.1047, -0.0143, z_mid_bez, 0.0054, 0.0110, rects['thumb_mid'])
    G.add_decal_quad_bm(bm, -0.1047, -0.0143, z_mid_bez, 0.0054, 0.0110, rects['thumb_exit'])
    G.add_decal_quad_bm(bm, +0.1115, -0.0022, z_mid_bez, 0.0130, 0.0040, rects['tag_MID'])
    G.add_decal_quad_bm(bm, -0.1115, -0.0022, z_mid_bez, 0.0130, 0.0040, rects['tag_EXIT'])

    return [G.finish_mesh('Wheel_Decals_Front', bm, mats['decal'], coll=coll, smooth=False, weighted_normal=False)]


def _build_back_side(mats, rects, coll):
    """Complete rear side of the steering wheel:
      - Sculpted carbon electronics enclosure with cooling fins, perimeter bolts, and spec plate
      - Billet magnetic shift rocker housing + Paddle_Up (-X) & Paddle_Down (+X) on hinge axes
      - Lower billet potentiometer blocks + wishbone finger-cup Clutch_L (+X) & Clutch_R (-X)
      - Quick-release hub (6-bolt flange, gold anodised splined barrel, red release collar)
      - Motorsport multi-pin circular telemetry connector + helical coiled umbilical cable
    """
    objs = []

    # 1. Rear carbon electronics housing (sculpted stepped contour)
    rear_half = [
        (0.000, -0.068),
        (0.056, -0.066),
        (0.075, -0.052),
        (0.080, +0.008),
        (0.078, +0.054),
        (0.062, +0.068),
        (0.000, +0.070),
    ]
    rear_loop = G.fillet_2d(G.mirror_half_2d(rear_half), 0.0085, segs=4)
    rear_case = G.extrude_bevelled_slab(
        'Wheel_Rear_Electronics', rear_loop,
        z_front=Z_BACK - 0.001, z_back=Z_BACK + 0.0165,
        bevel_front=0.0010, bevel_back=0.0035, segs=3,
        mat=mats['carbon_matte'], coll=coll, uv_scale=1.0
    )
    objs.append(rear_case)

    # Rear recessed service plate & cooling ribs + rear bolts + rear spec decal
    bm_rdet = bmesh.new()
    # Cooling fins along top rear shoulder of electronics case
    for k in range(-4, 5):
        G.add_rounded_box_bm(bm_rdet, 0.0032, 0.0115, 0.0032, bevel_r=0.0007, segs=2,
                             cx=k * 0.0082, cy=+0.0585, cz=Z_BACK + 0.0172)
    G.apply_box_uv_metres(bm_rdet)
    objs.append(G.finish_mesh('Wheel_Rear_Heatsink', bm_rdet, mats['metal_dark'], coll=coll))

    bm_rbolts = bmesh.new()
    for sgn in (+1, -1):
        for (x, y) in ((0.062, +0.056), (0.070, +0.008), (0.064, -0.048), (0.044, +0.059), (0.032, -0.060)):
            G.add_torx_bolt_bm(bm_rbolts, sgn * x, y, Z_BACK + 0.0165, r_head=0.0020, h_head=0.0010, dir_z=+1.0)
    G.apply_box_uv_metres(bm_rbolts)
    objs.append(G.finish_mesh('Wheel_Rear_Fasteners', bm_rbolts, mats['metal'], coll=coll, weighted_normal=False))

    # Rear specification plate decal (facing +Z, cleanly unobstructed between heatsink and shift rocker)
    bm_rdec = bmesh.new()
    G.add_decal_quad_bm(bm_rdec, 0.0, +0.0440, Z_BACK + 0.0167, 0.032, 0.0135, rects['rear_plate'], facing='+Z')
    objs.append(G.finish_mesh('Wheel_Rear_Plate_Decal', bm_rdec, mats['decal'], coll=coll, smooth=False, weighted_normal=False))

    # 2. Billet Magnetic Shift Rocker Block (stationary housing mounted at y=+0.022, z=+0.029..+0.037)
    bm_rkr = bmesh.new()
    # Central CNC titanium bridge housing spanning both shift hinges
    G.add_rounded_box_bm(bm_rkr, 0.074, 0.028, 0.0115, bevel_r=0.0020, segs=2,
                         cx=0.0, cy=+0.022, cz=+0.0320, mat_idx=0)
    # Left & right hinge clevis ears + hinge pin bosses at x = +-0.028
    for sgn in (+1, -1):
        G.add_rounded_box_bm(bm_rkr, 0.014, 0.034, 0.0140, bevel_r=0.0018, segs=2,
                             cx=sgn * 0.028, cy=+0.022, cz=+0.0335, mat_idx=0)
        # Circular magnetic detent cups (gold anodised adjusters)
        G.lathe_z_bm(bm_rkr, [
            (0.0056, 0.0), (0.0056, +0.0032), (0.0048, +0.0038), (0.0025, +0.0038), (0.0025, +0.0022), (0.0, +0.0022)
        ], segs=24, cx=sgn * 0.014, cy=+0.022, z0=+0.0375, cap_start=False, cap_end=False, mat_idx=1)
        # Vertical stainless hinge pin caps
        rot_y = Matrix.Rotation(math.pi * 0.5, 3, 'X')
        G.lathe_z_bm(bm_rkr, [(0.0026, -0.0185), (0.0026, +0.0185)], segs=18,
                     cx=sgn * 0.028, cy=+0.022, z0=+0.0340, rot_mat=rot_y, cap_start=True, cap_end=True, mat_idx=2)
    G.apply_box_uv_metres(bm_rkr)
    objs.append(G.finish_mesh('Wheel_Shift_Rocker_Block', bm_rkr,
                              [mats['metal_dark'], mats['gold'], mats['metal']], coll=coll))

    # 3. Shift Paddles: Paddle_Down (+X, left) and Paddle_Up (-X, right)
    #    Origins EXACTLY on their vertical hinge axes (+-0.028, +0.022, +0.034)
    #    Rotating Paddle_Up around local Y by negative radians pulls tip toward driver (-Z);
    #    Rotating Paddle_Down around local Y by positive radians pulls tip toward driver (-Z).
    for sgn, name, sym_key in ((+1, 'Paddle_Down', 'paddle_minus'), (-1, 'Paddle_Up', 'paddle_plus')):
        hx, hy, hz = sgn * 0.028, +0.022, +0.0340
        bm_p = bmesh.new()
        # Material slots: 0=carbon (blade), 1=metal (clevis & bolts), 2=rubber (textured finger pad), 3=decal (+/- icon)

        # Machined clevis arm at hinge root
        G.add_rounded_box_bm(bm_p, 0.022, 0.024, 0.0068, bevel_r=0.0012, segs=2,
                             cx=hx + sgn * 0.008, cy=hy, cz=hz, mat_idx=1)

        # Sculpted swept carbon shift blade (built as curved multi-station cross-section from root to ergonomic fingertip hook!)
        # 12 span stations from s = 0.010 to s = 0.106 along sgn * X
        span_stations = [
            # (dx_from_hinge, y_center, half_h, z_off, thick)
            (0.012,  0.000, 0.0105,  0.0000, 0.0036),
            (0.028, -0.001, 0.0110, +0.0014, 0.0036),
            (0.048, -0.002, 0.0122, +0.0034, 0.0035),
            (0.068, -0.002, 0.0145, +0.0058, 0.0035),
            (0.084, -0.001, 0.0175, +0.0076, 0.0036),
            (0.096,  0.000, 0.0195, +0.0080, 0.0038),
            (0.104,  0.000, 0.0185, +0.0068, 0.0036),  # subtle ergonomic fingertip hook forward!
            (0.109,  0.000, 0.0145, +0.0046, 0.0030),
        ]
        # 12-point bevelled oval/rectangular section per station
        sec_angles = [
            (-1.0, -0.55), (-0.82, -1.0), (+0.82, -1.0), (+1.0, -0.55),
            (+1.0, +0.55), (+0.82, +1.0), (-0.82, +1.0), (-1.0, +0.55),
        ]
        p_rings = []
        for (dx, yc, hh, zo, th) in span_stations:
            ring = []
            for (sy, sz) in sec_angles:
                px = hx + sgn * dx
                py = hy + yc + sy * hh
                pz = hz + zo + sz * (th * 0.5)
                ring.append(bm_p.verts.new(W(px, py, pz)))
            p_rings.append(ring)
        ns = len(sec_angles)
        for i in range(len(p_rings) - 1):
            r0, r1 = p_rings[i], p_rings[i + 1]
            for k in range(ns):
                k2 = (k + 1) % ns
                f = bm_p.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
                f.material_index = 0
        f0 = bm_p.faces.new(list(reversed(p_rings[0])))
        f0.material_index = 0
        f1 = bm_p.faces.new(list(p_rings[-1]))
        f1.material_index = 0

        # Two titanium attachment bolts securing carbon blade to metal clevis
        for by_off in (-0.0065, +0.0065):
            G.add_torx_bolt_bm(bm_p, hx + sgn * 0.016, hy + by_off, hz + 0.0034,
                               r_head=0.0017, h_head=0.0008, dir_z=+1.0, mat_idx=1)

        # Raised non-slip rubber tactile pad on fingertip contact zone (facing +Z, where fingers pull)
        G.add_rounded_box_bm(bm_p, 0.022, 0.030, 0.0022, bevel_r=0.0009, segs=2,
                             cx=hx + sgn * 0.092, cy=hy, cz=hz + 0.0098, ry=sgn * -0.06, mat_idx=2)

        G.apply_box_uv_metres(bm_p)
        # +/- graphic on rear face of shift paddle
        G.add_decal_quad_bm(bm_p, hx + sgn * 0.064, hy - 0.002, hz + 0.0074,
                            0.013, 0.013, rects[sym_key], facing='+Z', mat_idx=3, ry=sgn * -0.11)

        objs.append(G.finish_mesh(name, bm_p, [mats['carbon'], mats['metal'], mats['rubber'], mats['decal']],
                                  coll=coll, origin_w=(hx, hy, hz), weighted_normal=False))

    # 4. Lower Clutch Paddles: Clutch_L (+X) and Clutch_R (-X) with sculpted finger-cradle hoops!
    bm_cpiv = bmesh.new()
    for sgn in (+1, -1):
        G.add_rounded_box_bm(bm_cpiv, 0.018, 0.022, 0.013, bevel_r=0.0022, segs=2,
                             cx=sgn * 0.026, cy=-0.044, cz=+0.0335, mat_idx=0)
        G.lathe_z_bm(bm_cpiv, [(0.0062, 0.0), (0.0062, +0.0035), (0.0052, +0.0042), (0.0, +0.0042)],
                     segs=24, cx=sgn * 0.026, cy=-0.044, z0=+0.0398, cap_start=False, cap_end=False, mat_idx=1)
    G.apply_box_uv_metres(bm_cpiv)
    objs.append(G.finish_mesh('Wheel_Clutch_Pivots', bm_cpiv, [mats['metal_dark'], mats['gold']], coll=coll))

    for sgn, name in ((+1, 'Clutch_L'), (-1, 'Clutch_R')):
        hx, hy, hz = sgn * 0.026, -0.044, +0.0365
        bm_cl = bmesh.new()
        # Swept slim carbon clutch lever arm
        cl_stations = [
            (0.008,  0.000, 0.0078,  0.0000, 0.0034),
            (0.028, -0.002, 0.0072, +0.0022, 0.0032),
            (0.052, -0.005, 0.0070, +0.0052, 0.0032),
            (0.072, -0.007, 0.0088, +0.0082, 0.0032),
            (0.088, -0.008, 0.0115, +0.0102, 0.0034),
            (0.098, -0.008, 0.0110, +0.0092, 0.0030),
        ]
        sec_angles = [
            (-1.0, -0.55), (-0.82, -1.0), (+0.82, -1.0), (+1.0, -0.55),
            (+1.0, +0.55), (+0.82, +1.0), (-0.82, +1.0), (-1.0, +0.55),
        ]
        c_rings = []
        for (dx, yc, hh, zo, th) in cl_stations:
            ring = []
            for (sy, sz) in sec_angles:
                ring.append(bm_cl.verts.new(W(hx + sgn * dx, hy + yc + sy * hh, hz + zo + sz * (th * 0.5))))
            c_rings.append(ring)
        ns = len(sec_angles)
        for i in range(len(c_rings) - 1):
            r0, r1 = c_rings[i], c_rings[i + 1]
            for k in range(ns):
                k2 = (k + 1) % ns
                f = bm_cl.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
                f.material_index = 0
        bm_cl.faces.new(list(reversed(c_rings[0]))).material_index = 0
        bm_cl.faces.new(list(c_rings[-1])).material_index = 0

        # Closed sculpted ergonomic finger-pocket wishbone cup bolted solidly onto the clutch blade tip!
        n_hoop = 32
        hoop_rings = []
        cx_h = hx + sgn * 0.088
        cy_h = hy - 0.008
        cz_h = hz + 0.0172
        for i in range(n_hoop):
            a = 2.0 * math.pi * i / n_hoop  # continuous closed loop (zero disconnected ends!)
            # Flatten front side (-Z) slightly so it fuses directly into the carbon clutch paddle!
            ca, sa = math.cos(a), math.sin(a)
            y_off = ca * 0.0112
            z_off = sa * 0.0088 if sa >= 0 else sa * 0.0068
            pc = Vector((cx_h, cy_h + y_off, cz_h + z_off))
            # Continuous YZ tangent & outward normal
            ty = -math.sin(a) * 0.0112
            tz = math.cos(a) * (0.0088 if sa >= 0 else 0.0068)
            tang = Vector((0.0, ty, tz)).normalized()
            n_out = Vector((0.0, tang.z, -tang.y)).normalized()
            n_x = Vector((1.0, 0.0, 0.0))
            hr = []
            for k in range(12):
                th = 2.0 * math.pi * k / 12
                off = n_x * (math.cos(th) * 0.0068) + n_out * (math.sin(th) * 0.0022)
                p = pc + off
                hr.append(bm_cl.verts.new(W(p.x, p.y, p.z)))
            hoop_rings.append(hr)
        for i in range(n_hoop):
            r0, r1 = hoop_rings[i], hoop_rings[(i + 1) % n_hoop]
            for k in range(12):
                k2 = (k + 1) % 12
                f = bm_cl.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
                f.material_index = 1

        # Two micro-rivets securing the clutch finger pocket base onto the carbon arm
        for ry_off in (-0.0055, +0.0055):
            G.add_torx_bolt_bm(bm_cl, cx_h, cy_h + ry_off, hz + 0.0086,
                               r_head=0.0014, h_head=0.0007, dir_z=-1.0, mat_idx=2, segs=12)

        G.apply_box_uv_metres(bm_cl)
        objs.append(G.finish_mesh(name, bm_cl, [mats['carbon'], mats['rubber'], mats['metal']],
                                  coll=coll, origin_w=(hx, hy, hz), weighted_normal=False))

    # 5. Quick-Release Hub Assembly (z = +0.028 .. +0.068 on wheel axis)
    bm_qr = bmesh.new()
    # Material slots: 0=metal (6-bolt mounting flange & inner spline), 1=gold (anodised splined barrel),
    #                 2=anodised_red (spring-loaded knurled release collar), 3=metal_dark (telemetry pin block)
    # 6-bolt flanged adapter base
    G.lathe_z_bm(bm_qr, [
        (0.0365, +0.0285),
        (0.0365, +0.0335),
        (0.0352, +0.0350),
        (0.0280, +0.0350),
    ], segs=40, cx=0.0, cy=0.0, z0=0.0, cap_start=True, cap_end=False, mat_idx=0)
    # 6 titanium M5 socket cap bolts around flange circle (r = 0.0315)
    for k in range(6):
        a = k * math.pi / 3.0 + math.pi / 6.0
        G.add_torx_bolt_bm(bm_qr, math.cos(a) * 0.0315, math.sin(a) * 0.0315, +0.0348,
                           r_head=0.0026, h_head=0.0014, dir_z=+1.0, mat_idx=0, segs=16)

    # Gold-anodised CNC fluted quick-release barrel
    G.lathe_z_bm(bm_qr, [
        (0.0285, +0.0348),
        (0.0285, +0.0372),
        (0.0268, +0.0385),
        (0.0268, +0.0475),
        (0.0252, +0.0485),
    ], segs=48, cx=0.0, cy=0.0, z0=0.0, cap_start=False, cap_end=False, mat_idx=1,
                 flutes=18, flute_amp=0.00055, flute_range=(+0.0388, +0.0472))

    # Red-anodised spring-loaded release sliding collar with finger flange & knurl grooves
    G.lathe_z_bm(bm_qr, [
        (0.0252, +0.0478),
        (0.0328, +0.0496),
        (0.0334, +0.0510),
        (0.0334, +0.0568),
        (0.0318, +0.0582),
        (0.0258, +0.0596),
        (0.0258, +0.0642),
        (0.0242, +0.0652),
        (0.0195, +0.0652),
        (0.0195, +0.0680),
        (0.0160, +0.0680),
        (0.0160, +0.0600),
    ], segs=48, cx=0.0, cy=0.0, z0=0.0, cap_start=False, cap_end=True, mat_idx=2,
                 flutes=30, flute_amp=0.00045, flute_range=(+0.0512, +0.0566))

    # Inner dark telemetry pin socket core
    G.lathe_z_bm(bm_qr, [(0.0155, +0.0600), (0.0155, +0.0672), (0.0, +0.0672)],
                 segs=24, cx=0.0, cy=0.0, z0=0.0, cap_start=False, cap_end=False, mat_idx=3)
    # 12 concentric gold electrical contact pins inside quick-release core
    for k in range(12):
        a = 2.0 * math.pi * k / 12
        G.lathe_z_bm(bm_qr, [(0.0008, +0.0665), (0.0008, +0.0695), (0.0004, +0.0702), (0.0, +0.0702)],
                     segs=10, cx=math.cos(a) * 0.0102, cy=math.sin(a) * 0.0102, z0=0.0,
                     cap_start=False, cap_end=False, mat_idx=1)

    G.apply_box_uv_metres(bm_qr)
    objs.append(G.finish_mesh('Wheel_Quick_Release', bm_qr,
                              [mats['metal'], mats['gold'], mats['anodised_red'], mats['metal_dark']],
                              coll=coll, weighted_normal=False))

    # 6. Rear Autosport Circular Bayonet Connector + Helical Coiled Telemetry Cable
    bm_conn = bmesh.new()
    # Angled motorsport circular bulkhead plug in clean central lower bay (clear of both clutch arms!)
    cx_c, cy_c, cz_c = +0.008, -0.056, +0.028
    rot_c = Matrix.Rotation(-0.18, 3, 'Y') @ Matrix.Rotation(-0.32, 3, 'X')
    G.lathe_z_bm(bm_conn, [
        (0.0074, 0.0), (0.0074, +0.0052), (0.0065, +0.0062), (0.0065, +0.0125),
        (0.0050, +0.0140), (0.0050, +0.0180), (0.0036, +0.0195),
    ], segs=24, cx=cx_c, cy=cy_c, z0=cz_c, rot_mat=rot_c, cap_start=True, cap_end=True, mat_idx=0,
                 flutes=16, flute_amp=0.00028, flute_range=(+0.0068, +0.0120))
    # Gold bayonet locking ring band
    G.lathe_z_bm(bm_conn, [(0.0078, +0.0052), (0.0078, +0.0080), (0.0068, +0.0080)],
                 segs=24, cx=cx_c, cy=cy_c, z0=cz_c, rot_mat=rot_c, cap_start=False, cap_end=False, mat_idx=1)

    # Lower hub-side strain-relief clamp collar bolted onto QR flange underside at (-0.006, -0.032, +0.038)
    G.add_rounded_box_bm(bm_conn, 0.010, 0.011, 0.009, bevel_r=0.0016, segs=2,
                         cx=-0.006, cy=-0.032, cz=+0.038, mat_idx=0)
    G.lathe_z_bm(bm_conn, [(0.0040, 0.0), (0.0040, +0.0055), (0.0031, +0.0095)],
                 segs=18, cx=-0.006, cy=-0.034, z0=+0.040,
                 rot_mat=Matrix.Rotation(0.35, 3, 'X'), cap_start=True, cap_end=True, mat_idx=0)
    G.apply_box_uv_metres(bm_conn)
    objs.append(G.finish_mesh('Wheel_Telemetry_Plug', bm_conn, [mats['metal_dark'], mats['gold']], coll=coll))

    # Coiled umbilical spiral cable looping cleanly between Autosport plug and QR hub strain-relief collar
    bm_wire = bmesh.new()
    n_coil = 140
    coil_pts = []
    p_start = Vector((+0.005, -0.062, +0.045))
    p_mid   = Vector((-0.004, -0.068, +0.062))
    p_end   = Vector((-0.006, -0.036, +0.047))
    turns = 4.5
    r_helix = 0.0048
    for i in range(n_coil + 1):
        u = i / n_coil
        # Quadratic Bezier spine
        spine = ((1 - u) ** 2) * p_start + 2 * (1 - u) * u * p_mid + (u ** 2) * p_end
        tang = (2 * (1 - u) * (p_mid - p_start) + 2 * u * (p_end - p_mid)).normalized()
        up_r = Vector((0.0, 1.0, 0.0))
        b1 = tang.cross(up_r)
        if b1.length < 1e-4:
            b1 = Vector((1.0, 0.0, 0.0))
        else:
            b1.normalize()
        b2 = tang.cross(b1).normalized()
        # Fade helix radius smoothly at both connector strain-relief ends
        env = G.smoothstep(0.0, 0.14, u) * G.smoothstep(1.0, 0.86, u)
        ang = u * turns * 2.0 * math.pi
        pt = spine + (b1 * math.cos(ang) + b2 * math.sin(ang)) * (r_helix * env)
        coil_pts.append(pt)

    # Sweep circular 10-seg rubber cable tube (r = 0.0021 m) along coil_pts
    r_wire = 0.0021
    n_wseg = 10
    w_rings = []
    for i, pt in enumerate(coil_pts):
        t_v = (coil_pts[min(n_coil, i + 1)] - coil_pts[max(0, i - 1)]).normalized()
        ref = Vector((0.0, 0.0, 1.0)) if abs(t_v.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        u_v = t_v.cross(ref).normalized()
        v_v = t_v.cross(u_v).normalized()
        ring = []
        for k in range(n_wseg):
            a = 2.0 * math.pi * k / n_wseg
            p = pt + (u_v * math.cos(a) + v_v * math.sin(a)) * r_wire
            ring.append(bm_wire.verts.new(W(p.x, p.y, p.z)))
        w_rings.append(ring)
    for i in range(len(w_rings) - 1):
        r0, r1 = w_rings[i], w_rings[i + 1]
        for k in range(n_wseg):
            k2 = (k + 1) % n_wseg
            bm_wire.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    bm_wire.faces.new(list(reversed(w_rings[0])))
    bm_wire.faces.new(list(w_rings[-1]))
    G.apply_box_uv_metres(bm_wire)
    objs.append(G.finish_mesh('Wheel_Telemetry_Coil', bm_wire, mats['rubber'], coll=coll, weighted_normal=False))

    return objs


def _build_exterior_proxy(mats, coll):
    """Lightweight (~1.1k tri, 2-material) exterior silhouette proxy for chase, far cameras, and AI cars.
    Matches the exact butterfly carbon rim and sculpted left/right grips of the hero wheel.
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    # 1. Butterfly carbon chassis (mat_idx=0 -> carbon)
    half_body = [
        (0.000, -0.083),
        (0.048, -0.083),
        (0.072, -0.074),
        (0.089, -0.056),
        (0.098, -0.028),
        (0.102, +0.012),
        (0.102, +0.056),
        (0.093, +0.078),
        (0.072, +0.087),
        (0.055, +0.091),
        (0.000, +0.091),
    ]
    body_loop = G.fillet_2d(G.mirror_half_2d(half_body), 0.0075, segs=2)
    vf = [bm.verts.new(W(x, y, Z_FACE)) for (x, y) in body_loop]
    vb = [bm.verts.new(W(x, y, Z_BACK)) for (x, y) in body_loop]
    # Front/back caps + side strip
    f_front = bm.faces.new(list(reversed(vf)))
    f_front.material_index = 0
    f_back = bm.faces.new(vb)
    f_back.material_index = 0
    n_b = len(body_loop)
    for i in range(n_b):
        j = (i + 1) % n_b
        f = bm.faces.new((vf[i], vf[j], vb[j], vb[i]))
        f.material_index = 0
    # Upper LED brow hump (mat_idx=0 -> carbon)
    G.add_rounded_box_bm(bm, 0.118, 0.026, 0.026, bevel_r=0.004, segs=1,
                         cx=0.0, cy=0.081, cz=0.001, mat_idx=0)
    # Compact rear QR hub boss (mat_idx=0 -> carbon)
    G.lathe_z_bm(bm, [(0.025, 0.0), (0.025, 0.028)], segs=12, cx=0.0, cy=0.0, z0=Z_BACK, mat_idx=0)

    # 2. Left & right rubber grip loops (mat_idx=1 -> rubber), low-seg exact silhouette
    ctrl_pts = [
        (0.074, +0.077, -0.0010),
        (0.092, +0.085, -0.0010),
        (0.114, +0.088, -0.0010),
        (0.132, +0.076, -0.0012),
        (0.1408, +0.035, -0.0015),
        (0.1415, -0.006, -0.0015),
        (0.1390, -0.046, -0.0015),
        (0.1285, -0.079, -0.0010),
        (0.1070, -0.092, -0.0010),
        (0.0860, -0.080, -0.0010),
        (0.0730, -0.064, -0.0010),
    ]
    n_path = 18
    n_ring = 10
    for sgn in (+1, -1):
        pts = [(x * sgn, y, z) for (x, y, z) in ctrl_pts]
        samples = G.catmull_rom_sample(pts, n_path)
        rings = []
        for i, p in enumerate(samples):
            t = i / (len(samples) - 1)
            if i == 0:
                tang = (samples[1] - samples[0]).normalized()
            elif i == len(samples) - 1:
                tang = (samples[-1] - samples[-2]).normalized()
            else:
                tang = (samples[i + 1] - samples[i - 1]).normalized()
            side_b = Vector((-sgn * tang.y, sgn * tang.x, 0.0)).normalized()
            side_n = (side_b.cross(tang) if sgn > 0 else tang.cross(side_b)).normalized()
            if side_n.z < 0:
                side_n = -side_n
            end_blend = G.smoothstep(0.0, 0.14, min(t, 1.0 - t))
            rx = G.lerp(0.0112, 0.0162, end_blend)
            rz = G.lerp(0.0108, 0.0172, end_blend)
            ring = []
            for k in range(n_ring):
                a = 2.0 * math.pi * k / n_ring
                wp = p + side_b * (math.cos(a) * rx) + side_n * (math.sin(a) * rz)
                ring.append(bm.verts.new(W(wp.x, wp.y, wp.z)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(n_ring):
                k2 = (k + 1) % n_ring
                f = bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
                f.material_index = 1
        f0 = bm.faces.new(list(reversed(rings[0])))
        f0.material_index = 1
        f1 = bm.faces.new(list(rings[-1]))
        f1.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    G.apply_box_uv_metres(bm)
    return G.finish_mesh('Wheel_ExteriorProxy', bm, [mats['carbon'], mats['rubber']], coll=coll, weighted_normal=False)


def build_steering_wheel(wheel_atlas_path, manifest_path):
    """Build the entire F1 steering wheel scene in wheel frame and return all exported objects."""
    rects = _load_manifest(manifest_path)
    mats = G.build_materials(wheel_atlas_path=wheel_atlas_path)
    coll = bpy.data.collections.new('SteeringWheel')
    bpy.context.scene.collection.children.link(coll)

    objs = []
    objs.extend(_build_carbon_chassis(mats, coll))
    objs.extend(_build_grips(mats, coll))
    objs.extend(_build_display_and_leds(mats, rects, coll))
    objs.extend(_build_buttons(mats, rects, coll))
    objs.extend(_build_rotaries(mats, rects, coll))
    objs.extend(_build_thumbwheels_and_toggles(mats, coll))
    objs.extend(_build_fasteners(mats, coll))
    objs.extend(_build_face_decals(mats, rects, coll))
    objs.extend(_build_back_side(mats, rects, coll))
    objs.append(_build_exterior_proxy(mats, coll))

    return objs, mats
