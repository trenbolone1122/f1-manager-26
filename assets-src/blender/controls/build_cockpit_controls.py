"""
Build cockpit_controls.glb in CAR FRAME (+X = driver's left, +Y = up, +Z = forward, metres).

All geometry stays strictly inside the cockpit tub envelope:
  - Cockpit opening: z -0.10..0.80, inner half width 0.21 (narrowing to ~0.12 in footwell z 0.95..1.14)
  - Dash bulkhead: z ~0.79..0.82, top y 0.668, floor y 0.454
  - Steering wheel centre: (0.0, 0.602, 0.632), tilt rx = +0.22 rad (top leans forward, face looks up at eye)

Assemblies & named nodes exported:
  1. Steering column + QR male spline + optical encoder + bulkhead bearing + A-frame struts + U-joint:
       Column_Axis (Empty at (0, 0.5837, 0.7140), rx=+0.22)
         -> Column_Shaft (rotatable around local Z in lockstep with wheel)
       Column_Support_Bracket (stationary bulkhead bearing, struts, Hall sensor)
       Column_Lower_Axis (Empty at U-joint centre (0, 0.5588, 0.8253), rx=+0.44)
         -> Column_Lower_Shaft (U-joint spider, output yoke, lower carbon shaft)
  2. Left forward cockpit switch panel (x +0.115..+0.192, y 0.530..0.632, z 0.675..0.785):
       Cockpit_Switch_Panel_L (carbon console, fasteners, guard rings, decals)
       Cockpit_Switch_Ign (guarded master ignition toggle with red flip cover)
       Cockpit_Extinguisher_Pull (red knurled T-handle fire pull + cable)
       Cockpit_Button_Neutral (shrouded emerald neutral pushbutton)
       Cockpit_Switch_Rain (blue guarded rain-light toggle)
       Cockpit_Button_Drink (recessed blue drink button + quick-disconnect fitting)
       Cockpit_Panel_Decals (crisp cockpit_print.png labels, E/N/HV decals, chassis plate)
  3. Left tub-wall mechanical brake bias lever (x +0.168..+0.195, y 0.495..0.578, z 0.485..0.612):
       Cockpit_BrakeBias_Box (machined notched quadrant + BRAKE BAL scale + Bowden cable)
       Cockpit_BrakeBias_Lever (origin on pivot axis, rotatable around local X)
  4. Upper-right secondary marshalling display (x -0.168..-0.096, y 0.585..0.635, z 0.740..0.780):
       Cockpit_Marshal_Display (carbon/billet hood + bracket + Deutsch connector)
       Cockpit_Marshal_Screen (flat quad, UV0 0..1 upright as driver reads it)
       Cockpit_Marshal_Glass (glossy cover glass)
       Cockpit_Marshal_LED_0..2 (3 top marshalling warning LEDs)
  5. Right forward CAN/telemetry junction box + braided wiring looms:
       Cockpit_Junction_R (CNC junction box + 4 anodized Mil-Spec multi-pin circular connectors)
       Cockpit_Looms (braided Nomex wiring harnesses, P-clamps, HV wraps, wheel umbilical)
  6. Deep footwell carbon & billet pedal box (x -0.106..+0.106, y 0.460..0.608, z 0.960..1.132):
       Cockpit_Pedal_Box (carbon heel tray, slider rails, twin brake master cylinders, balance bar, TPS pot)
       Pedal_Brake (origin on floor pivot (+0.042, 0.480, 1.068), rotatable around +X)
       Pedal_Throttle (origin on floor pivot (-0.044, 0.480, 1.072), rotatable around +X)
"""
import json
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

import f1
import geo_helpers as G

W = G.W  # Car frame (x, y, z) -> Blender (x, -z, y)


# Thin adapters matching geo_helpers.py signatures cleanly
def _lathe_z(bm, profile_rz, segs=36, cx=0.0, cy=0.0, z0=0.0, mat_idx=0,
             flute_n=0, flute_amp=0.0, flute_z_range=None):
    return G.lathe_z_bm(bm, profile_rz, segs=segs, cx=cx, cy=cy, z0=z0, mat_idx=mat_idx,
                        flutes=flute_n, flute_amp=flute_amp, flute_range=flute_z_range)


def _rbox(bm, cx, cy, cz, sx, sy, sz, r_corner=0.002, bevel=0.0012, mat_idx=0, segs=2):
    return G.add_rounded_box_bm(bm, sx, sy, sz, bevel_r=max(bevel, r_corner * 0.35),
                                segs=segs, cx=cx, cy=cy, cz=cz, mat_idx=mat_idx)


def _bolt(bm, cx, cy, z_surf, r_head=0.0021, h_head=0.0011, facing='-Z', mat_idx=0, segs=12):
    dir_z = -1.0 if facing == '-Z' else +1.0
    return G.add_torx_bolt_bm(bm, cx, cy, z_surf, r_head=r_head, h_head=h_head,
                              dir_z=dir_z, mat_idx=mat_idx, segs=segs)


def _box_uv(bm, scale=1.0):
    return G.apply_box_uv_metres(bm, scale=scale)

# Shared cockpit hard points (from f1.SPEC)
WHEEL_POS = Vector(f1.SPEC['steering_wheel_centre'])   # (0.0, 0.602, 0.632)
WHEEL_TILT = float(f1.SPEC['steering_wheel_tilt'])      # 0.22 rad
AXIS_FWD = Vector((0.0, -math.sin(WHEEL_TILT), math.cos(WHEEL_TILT)))
# Wheel QR spline ends around z_wheel = +0.088 m; column engages cleanly from z_wheel = +0.084 m
COL_ORIGIN = WHEEL_POS + AXIS_FWD * 0.084               # (0.0, 0.5837, 0.7140)
UJOINT_LOCAL_Z = 0.056                                  # U-joint sits inside open cockpit (z=0.7686)
UJOINT_POS = COL_ORIGIN + AXIS_FWD * UJOINT_LOCAL_Z     # (0.0, 0.5715, 0.7686)
LOWER_TILT = 0.76                                       # steep rake staying <= 0.550 past z=0.805!


def _local_to_car_mat(origin, yaw_y=0.0, pitch_x=0.0, roll_z=0.0):
    """Build 4x4 SO(3)+translation matrix in CAR FRAME (det = +1).
    Local -Z faces viewer/driver; local +X is viewer's left; local +Y is up.
    """
    R = (Matrix.Rotation(yaw_y, 4, 'Y')
         @ Matrix.Rotation(pitch_x, 4, 'X')
         @ Matrix.Rotation(roll_z, 4, 'Z'))
    T = Matrix.Translation(Vector(origin))
    return T @ R


def _transform_bm_local_to_car(bm, M_car, scale=1.0):
    """Transform a BMesh whose vertices were authored via W(lx, ly, lz) into CAR FRAME via M_car."""
    for v in bm.verts:
        # Recover local car-frame coords from Blender coords (x, -z, y)
        p_loc = Vector((v.co.x * scale, v.co.z * scale, -v.co.y * scale))
        p_car = M_car @ p_loc
        v.co = W(p_car.x, p_car.y, p_car.z)


def _add_tube_bm(bm, pts_car, radius, segs=12, mat_idx=0, cap_start=True, cap_end=True, uv_scale=1.0):
    """Sweep a circular tube along a 3D car-frame polyline with continuous RMF frames and metre UVs."""
    uv_layer = bm.loops.layers.uv.verify()
    P = [Vector(p) for p in pts_car]
    n = len(P)
    if n < 2:
        return
    # Tangents
    tans = []
    for i in range(n):
        if i == 0:
            t = (P[1] - P[0]).normalized()
        elif i == n - 1:
            t = (P[-1] - P[-2]).normalized()
        else:
            t = (P[i + 1] - P[i - 1]).normalized()
        tans.append(t)

    # Initial frame
    up = Vector((0.0, 1.0, 0.0))
    if abs(tans[0].dot(up)) > 0.92:
        up = Vector((1.0, 0.0, 0.0))
    n0 = up.cross(tans[0]).normalized()
    b0 = tans[0].cross(n0).normalized()
    frames = [(n0, b0)]
    for i in range(1, n):
        t_prev, t_cur = tans[i - 1], tans[i]
        rot = t_prev.rotation_difference(t_cur)
        ni = (rot @ frames[-1][0]).normalized()
        ni = (ni - t_cur * ni.dot(t_cur)).normalized()
        bi = t_cur.cross(ni).normalized()
        frames.append((ni, bi))

    rings = []
    arc = [0.0]
    for i in range(1, n):
        arc.append(arc[-1] + (P[i] - P[i - 1]).length)

    circ = 2.0 * math.pi * radius
    for i in range(n):
        ni, bi = frames[i]
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            p = P[i] + (ni * math.cos(a) + bi * math.sin(a)) * radius
            ring.append(bm.verts.new(W(p.x, p.y, p.z)))
        rings.append(ring)

    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        v0_uv, v1_uv = arc[i] * uv_scale, arc[i + 1] * uv_scale
        for s in range(segs):
            s2 = (s + 1) % segs
            u0 = (s / segs) * circ * uv_scale
            u1 = ((s + 1) / segs) * circ * uv_scale
            try:
                f = bm.faces.new((r0[s], r0[s2], r1[s2], r1[s]))
                f.material_index = mat_idx
                f.loops[0][uv_layer].uv = (u0, v0_uv)
                f.loops[1][uv_layer].uv = (u1, v0_uv)
                f.loops[2][uv_layer].uv = (u1, v1_uv)
                f.loops[3][uv_layer].uv = (u0, v1_uv)
            except ValueError:
                pass

    if cap_start:
        try:
            f = bm.faces.new(list(reversed(rings[0])))
            f.material_index = mat_idx
        except ValueError:
            pass
    if cap_end:
        try:
            f = bm.faces.new(rings[-1])
            f.material_index = mat_idx
        except ValueError:
            pass


def _add_pclamp_bm(bm, pt_car, tangent_car, radius, mat_metal=0, mat_rubber=1):
    """Add a cushioned CNC P-clamp band + fastener ear around a loom at pt_car."""
    t = Vector(tangent_car).normalized()
    up = Vector((0.0, 1.0, 0.0))
    if abs(t.dot(up)) > 0.9:
        up = Vector((1.0, 0.0, 0.0))
    u = up.cross(t).normalized()
    v = t.cross(u).normalized()
    # Two rings along t
    half_w = 0.0042
    segs = 14
    for r_in, r_out, hw, mi in ((radius + 0.0004, radius + 0.0018, half_w * 1.15, mat_rubber),
                                (radius + 0.0018, radius + 0.0030, half_w * 0.85, mat_metal)):
        pts_a = []
        pts_b = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            radial = u * math.cos(a) + v * math.sin(a)
            pa = Vector(pt_car) - t * hw + radial * r_out
            pb = Vector(pt_car) + t * hw + radial * r_out
            pts_a.append(bm.verts.new(W(pa.x, pa.y, pa.z)))
            pts_b.append(bm.verts.new(W(pb.x, pb.y, pb.z)))
        for s in range(segs):
            s2 = (s + 1) % segs
            try:
                f = bm.faces.new((pts_a[s], pts_a[s2], pts_b[s2], pts_b[s]))
                f.material_index = mi
            except ValueError:
                pass
        # End bevel rims
        pts_a_in = []
        pts_b_in = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            radial = u * math.cos(a) + v * math.sin(a)
            pa = Vector(pt_car) - t * hw + radial * r_in
            pb = Vector(pt_car) + t * hw + radial * r_in
            pts_a_in.append(bm.verts.new(W(pa.x, pa.y, pa.z)))
            pts_b_in.append(bm.verts.new(W(pb.x, pb.y, pb.z)))
        for s in range(segs):
            s2 = (s + 1) % segs
            try:
                fa = bm.faces.new((pts_a_in[s], pts_a_in[s2], pts_a[s2], pts_a[s]))
                fa.material_index = mi
                fb = bm.faces.new((pts_b[s], pts_b[s2], pts_b_in[s2], pts_b_in[s]))
                fb.material_index = mi
            except ValueError:
                pass


def _add_cylinder_car_bm(bm, p0, p1, r0, r1=None, segs=16, mat_idx=0, cap0=True, cap1=True):
    """Add a solid cylinder/frustum between two car-frame 3D points."""
    if r1 is None:
        r1 = r0
    P0, P1 = Vector(p0), Vector(p1)
    d = P1 - P0
    L = d.length
    if L < 1e-6:
        return
    t = d / L
    up = Vector((0.0, 1.0, 0.0))
    if abs(t.dot(up)) > 0.92:
        up = Vector((1.0, 0.0, 0.0))
    u = up.cross(t).normalized()
    v = t.cross(u).normalized()
    ring0, ring1 = [], []
    for s in range(segs):
        a = 2.0 * math.pi * s / segs
        rad = u * math.cos(a) + v * math.sin(a)
        q0 = P0 + rad * r0
        q1 = P1 + rad * r1
        ring0.append(bm.verts.new(W(q0.x, q0.y, q0.z)))
        ring1.append(bm.verts.new(W(q1.x, q1.y, q1.z)))
    for s in range(segs):
        s2 = (s + 1) % segs
        try:
            f = bm.faces.new((ring0[s], ring0[s2], ring1[s2], ring1[s]))
            f.material_index = mat_idx
        except ValueError:
            pass
    if cap0:
        try:
            f = bm.faces.new(list(reversed(ring0)))
            f.material_index = mat_idx
        except ValueError:
            pass
    if cap1:
        try:
            f = bm.faces.new(ring1)
            f.material_index = mat_idx
        except ValueError:
            pass


# =========================================================================
# 1. STEERING COLUMN, QR SPLINE, BULKHEAD BEARING, STRUTS & UNIVERSAL JOINT
# =========================================================================
def build_steering_column(mats, coll):
    objs = []

    # ---- Empty parent defining the exact tilted steering column axis
    col_axis = bpy.data.objects.new('Column_Axis', None)
    col_axis.empty_display_type = 'ARROWS'
    col_axis.empty_display_size = 0.035
    col_axis.location = W(COL_ORIGIN.x, COL_ORIGIN.y, COL_ORIGIN.z)
    col_axis.rotation_euler = (WHEEL_TILT, 0.0, 0.0)
    coll.objects.link(col_axis)
    objs.append(col_axis)

    # ---- Rotating steering shaft (child of Column_Axis; spins cleanly around local Z!)
    # Materials: 0=carbon, 1=gold, 2=metal, 3=metal_dark, 4=button_blue (anodized encoder locknut)
    bm = bmesh.new()

    # Male gold hex-spline QR coupling stub engaging into Wheel_Quick_Release (z_local = -0.008..+0.022)
    _lathe_z(bm, [
        (0.0140, -0.008),
        (0.0165, -0.005),
        (0.0165, +0.012),
        (0.0195, +0.015),
        (0.0195, +0.022),
        (0.0155, +0.024),
    ], segs=24, mat_idx=1, flute_n=12, flute_amp=0.0008, flute_z_range=(-0.005, 0.012))

    # 6 detent locking ball pockets / steel collar ring (z_local = 0.016..0.028)
    _lathe_z(bm, [
        (0.0195, 0.016),
        (0.0225, 0.018),
        (0.0225, 0.026),
        (0.0180, 0.029),
    ], segs=28, mat_idx=3)
    for k in range(6):
        a = k * (2.0 * math.pi / 6.0)
        _bolt(bm, math.cos(a) * 0.0195, math.sin(a) * 0.0195, 0.016,
                           r_head=0.0022, h_head=0.0014, facing='-Z', mat_idx=2, segs=8)

    # Main woven carbon steering column tube (z_local = 0.024..0.048)
    _lathe_z(bm, [
        (0.0160, 0.024),
        (0.0148, 0.028),
        (0.0144, 0.046),
        (0.0132, 0.048),
    ], segs=28, mat_idx=0)

    # CNC machined steering-angle optical encoder ring + anodized locknut (z_local = 0.027..0.036)
    _lathe_z(bm, [
        (0.0145, 0.027),
        (0.0205, 0.0285),
        (0.0205, 0.0335),
        (0.0175, 0.035),
        (0.0145, 0.036),
    ], segs=36, mat_idx=2, flute_n=18, flute_amp=0.0006, flute_z_range=(0.0285, 0.0335))
    _lathe_z(bm, [
        (0.0146, 0.035),
        (0.0172, 0.036),
        (0.0172, 0.039),
        (0.0146, 0.040),
    ], segs=24, mat_idx=1)

    # Billet steel input yoke of Cardan Universal Joint (z_local = 0.041..0.064)
    _lathe_z(bm, [
        (0.0145, 0.041),
        (0.0172, 0.043),
        (0.0172, 0.049),
        (0.0140, 0.051),
    ], segs=24, mat_idx=2)
    # Twin yoke ears straddling X = ±0.0140 around spider centre z_local = UJOINT_LOCAL_Z
    for sx in (-1.0, 1.0):
        _rbox(bm, sx * 0.0140, 0.0, UJOINT_LOCAL_Z - 0.002, 0.0062, 0.0145, 0.018,
                             r_corner=0.0018, bevel=0.0009, mat_idx=2)
        # Bearing ear boss
        _add_cylinder_car_bm(bm, (sx * 0.0105, 0.0, UJOINT_LOCAL_Z), (sx * 0.0185, 0.0, UJOINT_LOCAL_Z),
                             0.0062, 0.0058, segs=16, mat_idx=3)
        # Gold needle-bearing cap
        _add_cylinder_car_bm(bm, (sx * 0.0182, 0.0, UJOINT_LOCAL_Z), (sx * 0.0200, 0.0, UJOINT_LOCAL_Z),
                             0.0044, 0.0040, segs=14, mat_idx=1)

    _box_uv(bm, scale=1.0)
    ob_shaft = G.finish_mesh('Column_Shaft', bm,
                             [mats['carbon'], mats['gold'], mats['metal'], mats['metal_dark']],
                             coll, smooth=True, weighted_normal=True)
    ob_shaft.parent = col_axis
    objs.append(ob_shaft)

    # ---- Lower intermediate shaft & U-joint spider/output yoke (rotatable child of Column_Lower_Axis)
    low_axis = bpy.data.objects.new('Column_Lower_Axis', None)
    low_axis.empty_display_type = 'ARROWS'
    low_axis.empty_display_size = 0.030
    low_axis.location = W(UJOINT_POS.x, UJOINT_POS.y, UJOINT_POS.z)
    low_axis.rotation_euler = (LOWER_TILT, 0.0, 0.0)
    coll.objects.link(low_axis)
    objs.append(low_axis)

    bm_low = bmesh.new()
    # Materials: 0=carbon, 1=metal, 2=metal_dark
    # Cross trunnion spider (4-arm cross in X and Y at z_local = 0)
    _add_cylinder_car_bm(bm_low, (-0.0175, 0.0, 0.0), (+0.0175, 0.0, 0.0), 0.0042, 0.0042, segs=14, mat_idx=1)
    _add_cylinder_car_bm(bm_low, (0.0, -0.0175, 0.0), (0.0, +0.0175, 0.0), 0.0042, 0.0042, segs=14, mat_idx=1)
    _rbox(bm_low, 0.0, 0.0, 0.0, 0.011, 0.011, 0.011, r_corner=0.0028, bevel=0.001, mat_idx=2)
    # Output yoke ears straddling Y = ±0.0135
    for sy in (-1.0, 1.0):
        _rbox(bm_low, 0.0, sy * 0.0135, 0.007, 0.0145, 0.0060, 0.018,
                             r_corner=0.0018, bevel=0.0009, mat_idx=1)
        _add_cylinder_car_bm(bm_low, (0.0, sy * 0.0102, 0.0), (0.0, sy * 0.0182, 0.0),
                             0.0062, 0.0056, segs=16, mat_idx=2)
        _add_cylinder_car_bm(bm_low, (0.0, sy * 0.0178, 0.0), (0.0, sy * 0.0196, 0.0),
                             0.0044, 0.0040, segs=14, mat_idx=1)
    # Output hub collar + lower carbon/steel intermediate shaft toward steering rack (z_local = 0.014..0.118)
    _lathe_z(bm_low, [
        (0.0135, 0.013),
        (0.0162, 0.016),
        (0.0162, 0.025),
        (0.0118, 0.028),
    ], segs=24, mat_idx=1)
    _lathe_z(bm_low, [
        (0.0108, 0.026),
        (0.0108, 0.108),
        (0.0135, 0.112),
        (0.0135, 0.118),
    ], segs=22, mat_idx=0)
    _box_uv(bm_low, scale=1.0)
    ob_low = G.finish_mesh('Column_Lower_Shaft', bm_low,
                           [mats['carbon'], mats['metal'], mats['metal_dark']],
                           coll, smooth=True, weighted_normal=True)
    ob_low.parent = low_axis
    objs.append(ob_low)

    # ---- Stationary Bulkhead Pillow-Block Bearing, A-Frame Support Truss & Steering Angle Sensor
    # Build bearing flange in column axis local space (z_local = 0.034..0.044), then transform into CAR FRAME
    bm_sup = bmesh.new()
    # Materials: 0=metal_dark, 1=metal, 2=carbon, 3=gold, 4=rubber
    _lathe_z(bm_sup, [
        (0.0165, 0.034),
        (0.0240, 0.0355),
        (0.0240, 0.0395),
        (0.0320, 0.040),
        (0.0320, 0.045),
        (0.0200, 0.046),
    ], segs=32, mat_idx=0)
    # Gold spherical bearing race ring visible at front face
    _lathe_z(bm_sup, [
        (0.0150, 0.0325),
        (0.0195, 0.0335),
        (0.0195, 0.0365),
        (0.0150, 0.0365),
    ], segs=24, mat_idx=3)
    # 6 titanium M6 flange bolts around bearing housing
    for k in range(6):
        a = k * (math.pi / 3.0) + math.pi / 6.0
        _bolt(bm_sup, math.cos(a) * 0.0275, math.sin(a) * 0.0275, 0.040,
                           r_head=0.0026, h_head=0.0018, facing='-Z', mat_idx=1, segs=10)
    # Optical Hall-effect steering angle sensor pod clamped on +X side of bearing housing
    _rbox(bm_sup, +0.025, 0.004, 0.034, 0.013, 0.015, 0.018,
                         r_corner=0.0022, bevel=0.0008, mat_idx=0)
    _bolt(bm_sup, +0.025, 0.007, 0.025, r_head=0.0018, h_head=0.0012, facing='-Z', mat_idx=1, segs=8)
    _bolt(bm_sup, +0.025, 0.000, 0.025, r_head=0.0018, h_head=0.0012, facing='-Z', mat_idx=1, segs=8)

    M_col = _local_to_car_mat(COL_ORIGIN, yaw_y=0.0, pitch_x=WHEEL_TILT, roll_z=0.0)
    _transform_bm_local_to_car(bm_sup, M_col)

    # Twin triangulated carbon/billet A-frame struts bolting bearing cleanly inside Tub_DashCowl (y <= 0.566!)
    bearing_c = COL_ORIGIN + AXIS_FWD * 0.042
    for sx in (-1.0, 1.0):
        p_bot = bearing_c + Vector((sx * 0.024, +0.006, +0.002))
        p_top = Vector((sx * 0.056, 0.558, 0.785))
        _add_cylinder_car_bm(bm_sup, p_bot, p_top, 0.0054, 0.0048, segs=14, mat_idx=2)
        p_foot_a = p_top + Vector((0.0, 0.005, 0.0))
        _add_cylinder_car_bm(bm_sup, p_top - Vector((0.0, 0.004, 0.0)), p_foot_a, 0.0085, 0.010, segs=14, mat_idx=1)
        p_low_a = bearing_c + Vector((sx * 0.022, -0.014, +0.002))
        p_low_b = Vector((sx * 0.068, 0.512, 0.785))
        _add_cylinder_car_bm(bm_sup, p_low_a, p_low_b, 0.0046, 0.0046, segs=12, mat_idx=2)
        _add_cylinder_car_bm(bm_sup, p_low_b - Vector((0.0, 0.0, 0.005)), p_low_b + Vector((0.0, 0.0, 0.004)),
                             0.0082, 0.0082, segs=12, mat_idx=1)

    # Rubber firewall gaiter / seal ring at the lower rack pass-through (inside tunnel y in [0.47, 0.52]!)
    p_rack = UJOINT_POS + Vector((0.0, -math.sin(LOWER_TILT), math.cos(LOWER_TILT))) * 0.112
    _add_cylinder_car_bm(bm_sup, p_rack - Vector((0.0, 0.0, 0.006)), p_rack + Vector((0.0, 0.0, 0.007)),
                         0.0175, 0.0195, segs=20, mat_idx=4)

    _box_uv(bm_sup, scale=1.0)
    ob_sup = G.finish_mesh('Column_Support_Bracket', bm_sup,
                           [mats['metal_dark'], mats['metal'], mats['carbon'], mats['gold'], mats['rubber']],
                           coll, smooth=True, weighted_normal=True)
    objs.append(ob_sup)

    return objs


# =========================================================================
# 2. LEFT FORWARD COCKPIT SWITCH PANEL (IGN, FIRE PULL, NEUTRAL, RAIN, DRINK)
# =========================================================================
def build_left_switch_panel(mats, rects, coll):
    """Angled carbon switch console on driver's left forward bulkhead corner.
    Strictly inside front opening arc (y <= 0.560, |x| <= 0.155, z = 0.716..0.790),
    clear of driver's gloved hands (z <= 0.68) and knees (y <= 0.415).
    """
    objs = []
    panel_origin = Vector((+0.104, 0.520, 0.752))
    M_pan = _local_to_car_mat(panel_origin, yaw_y=+0.44, pitch_x=+0.16, roll_z=0.0)
    PAN_S = 0.80

    # ---- Sculpted carbon-matte console body + flange + mounting brackets + guard collars
    bm = bmesh.new()
    # Materials: 0=carbon_matte, 1=carbon, 2=metal, 3=metal_dark, 4=rubber
    # Main chamfered switch panel slab (scaled 0.80x -> 86 mm wide x 74 mm tall x 11 mm thick)
    _rbox(bm, 0.0, 0.0, +0.007, 0.108, 0.092, 0.014,
                         r_corner=0.008, bevel=0.0022, mat_idx=0)
    # Recessed brushed-carbon inner bezel frame (raised 2.5 mm perimeter lip)
    _rbox(bm, 0.0, 0.0, +0.001, 0.098, 0.082, 0.004,
                         r_corner=0.006, bevel=0.0012, mat_idx=1)
    # Compact rear mounting boss connecting cleanly inside Tub_DashCowl
    _rbox(bm, 0.0, 0.0, +0.015, 0.086, 0.070, 0.008,
                         r_corner=0.006, bevel=0.0015, mat_idx=3)
    # 6 titanium M3 Torx perimeter screws (seated flush on inner bezel front face z = -0.0010)
    for sx in (-0.046, 0.0, +0.046):
        for sy in (-0.038, +0.038):
            _bolt(bm, sx, sy, -0.0010, r_head=0.0024, h_head=0.0015,
                               facing='-Z', mat_idx=2, segs=10)

    # Guard collar & bezel around Neutral pushbutton (loc_x = +0.030, loc_y = -0.004)
    _lathe_z(bm, [
        (0.0108, -0.001),
        (0.0122, -0.002),
        (0.0122, -0.0075),
        (0.0105, -0.0085),
        (0.0092, -0.0085),
        (0.0092, -0.001),
    ], segs=24, cx=+0.030, cy=-0.004, z0=0.0, mat_idx=2)

    # Guard collar around Drink button (loc_x = -0.030, loc_y = -0.004)
    _lathe_z(bm, [
        (0.0088, -0.001),
        (0.0104, -0.002),
        (0.0104, -0.0062),
        (0.0086, -0.0068),
        (0.0076, -0.0068),
        (0.0076, -0.001),
    ], segs=22, cx=-0.030, cy=-0.004, z0=0.0, mat_idx=3)

    # Drink quick-disconnect stainless fitting & silicone micro-tube stub at bottom-right (-0.032, -0.030)
    _lathe_z(bm, [
        (0.0065, -0.001),
        (0.0065, -0.008),
        (0.0052, -0.010),
        (0.0052, -0.015),
        (0.0036, -0.016),
    ], segs=16, cx=-0.034, cy=-0.028, z0=0.0, mat_idx=2)

    # Machined U-guard ears for Rain Light toggle (loc_x = 0.0, loc_y = -0.004)
    for dx in (-0.0085, +0.0085):
        _rbox(bm, dx, -0.004, -0.007, 0.0026, 0.013, 0.012,
                             r_corner=0.0008, bevel=0.0005, mat_idx=2)

    # Fire extinguisher pull bulkhead flanged grommet (loc_x = +0.030, loc_y = +0.026)
    _lathe_z(bm, [
        (0.0110, -0.001),
        (0.0110, -0.0045),
        (0.0075, -0.0060),
        (0.0075, -0.0095),
        (0.0045, -0.0095),
    ], segs=20, cx=+0.030, cy=+0.026, z0=0.0, mat_idx=2)

    _transform_bm_local_to_car(bm, M_pan, scale=PAN_S)
    _box_uv(bm, scale=1.0)
    ob_pan = G.finish_mesh('Cockpit_Switch_Panel_L', bm,
                           [mats['carbon_matte'], mats['carbon'], mats['metal'], mats['metal_dark'], mats['rubber']],
                           coll, smooth=True, weighted_normal=True)
    objs.append(ob_pan)

    # ---- Guarded Master Ignition Toggle with Red Flip-Up Missile Cover (loc_x = -0.028, loc_y = +0.020)
    bm_ign = bmesh.new()
    # Materials: 0=metal, 1=anodised_red, 2=metal_dark, 3=led
    # Hex mounting nut + threaded bush
    _lathe_z(bm_ign, [
        (0.0068, -0.001),
        (0.0068, -0.0042),
        (0.0048, -0.0048),
        (0.0048, -0.0072),
    ], segs=6, cx=-0.028, cy=+0.020, z0=0.0, mat_idx=0)
    # Chrome bat-handle toggle lever angled slightly upward
    _add_cylinder_car_bm(bm_ign, (-0.028, +0.020, -0.006), (-0.028, +0.024, -0.019),
                         0.0020, 0.0032, segs=12, mat_idx=0)
    # Red flip-up missile safety cover (hinged at +0.029 so IGNITION label at +0.039 is 100% unobstructed!)
    cover_piv = Vector((-0.028, +0.029, -0.002))
    M_cov = _local_to_car_mat(cover_piv, yaw_y=0.0, pitch_x=+0.45, roll_z=0.0)
    bm_cov = bmesh.new()
    # Top wall + two side walls of safety guard
    _rbox(bm_cov, 0.0, -0.009, -0.014, 0.013, 0.018, 0.0020, r_corner=0.002, bevel=0.0005, mat_idx=1)
    for sx in (-0.0058, +0.0058):
        _rbox(bm_cov, sx, -0.0085, -0.008, 0.0018, 0.017, 0.012, r_corner=0.001, bevel=0.0004, mat_idx=1)
    # Hinge pin
    _add_cylinder_car_bm(bm_cov, (-0.0075, 0.0, -0.002), (+0.0075, 0.0, -0.002), 0.0015, 0.0015, segs=10, mat_idx=0)
    _transform_bm_local_to_car(bm_cov, M_cov)
    # Merge bm_cov into bm_ign
    me_tmp = bpy.data.meshes.new('_tmp_cov')
    bm_cov.to_mesh(me_tmp)
    bm_cov.free()
    bm_ign.from_mesh(me_tmp)
    bpy.data.meshes.remove(me_tmp)
    # Small master-power status jewel indicator right beside ignition cover
    _lathe_z(bm_ign, [(0.0034, -0.001), (0.0034, -0.0035), (0.0024, -0.0040)],
                 segs=14, cx=-0.012, cy=+0.021, z0=0.0, mat_idx=2)
    _lathe_z(bm_ign, [(0.0023, -0.0032), (0.0020, -0.0048), (0.0005, -0.0054)],
                 segs=14, cx=-0.012, cy=+0.021, z0=0.0, mat_idx=1)

    _transform_bm_local_to_car(bm_ign, M_pan, scale=PAN_S)
    _box_uv(bm_ign, scale=1.0)
    ob_ign = G.finish_mesh('Cockpit_Switch_Ign', bm_ign,
                           [mats['metal'], mats['anodised_red'], mats['metal_dark']],
                           coll, smooth=True, weighted_normal=True)
    objs.append(ob_ign)

    # ---- Red Anodised Fire Extinguisher T-Pull Handle (loc_x = +0.030, loc_y = +0.026)
    bm_ext = bmesh.new()
    # Materials: 0=anodised_red, 1=metal, 2=knurl
    # Pull stem + stainless cable collar
    _lathe_z(bm_ext, [
        (0.0034, -0.005),
        (0.0034, -0.022),
        (0.0052, -0.024),
        (0.0052, -0.027),
    ], segs=16, cx=+0.030, cy=+0.026, z0=0.0, mat_idx=1)
    # Iconic horizontal red knurled T-handle bar (42 mm wide, Ø10 mm)
    _add_cylinder_car_bm(bm_ext, (+0.011, +0.026, -0.026), (+0.049, +0.026, -0.026),
                         0.0050, 0.0050, segs=18, mat_idx=0)
    # Raised knurled grip bands on each end of the T-handle
    for dx0, dx1 in ((+0.013, +0.024), (+0.036, +0.047)):
        _add_cylinder_car_bm(bm_ext, (dx0, +0.026, -0.026), (dx1, +0.026, -0.026),
                             0.0056, 0.0056, segs=20, mat_idx=0)
    # Red retention safety pin loop
    _add_cylinder_car_bm(bm_ext, (+0.026, +0.026, -0.016), (+0.034, +0.026, -0.016),
                         0.0014, 0.0014, segs=10, mat_idx=1)
    _transform_bm_local_to_car(bm_ext, M_pan, scale=PAN_S)
    _box_uv(bm_ext, scale=1.0)
    ob_ext = G.finish_mesh('Cockpit_Extinguisher_Pull', bm_ext,
                           [mats['anodised_red'], mats['metal'], mats['knurl']],
                           coll, smooth=True, weighted_normal=True)
    objs.append(ob_ext)

    # ---- Shrouded Emerald Neutral Pushbutton (loc_x = +0.030, loc_y = -0.004)
    bm_n = bmesh.new()
    _lathe_z(bm_n, [
        (0.0086, -0.002),
        (0.0086, -0.0090),
        (0.0076, -0.0102),
        (0.0055, -0.0094),
        (0.0005, -0.0091),
    ], segs=24, cx=+0.030, cy=-0.004, z0=0.0, mat_idx=0)
    _transform_bm_local_to_car(bm_n, M_pan, scale=PAN_S)
    _box_uv(bm_n, scale=1.0)
    ob_n = G.finish_mesh('Cockpit_Button_Neutral', bm_n, mats['button_green'],
                         coll, smooth=True, weighted_normal=True)
    objs.append(ob_n)

    # ---- Rain Light Blue-Anodised Toggle (loc_x = 0.0, loc_y = -0.004)
    bm_rain = bmesh.new()
    _lathe_z(bm_rain, [
        (0.0058, -0.001),
        (0.0058, -0.0040),
        (0.0040, -0.0045),
        (0.0040, -0.0070),
    ], segs=6, cx=0.0, cy=-0.004, z0=0.0, mat_idx=0)
    _add_cylinder_car_bm(bm_rain, (0.0, -0.004, -0.006), (0.0, -0.008, -0.019),
                         0.0018, 0.0030, segs=12, mat_idx=1)
    _transform_bm_local_to_car(bm_rain, M_pan, scale=PAN_S)
    _box_uv(bm_rain, scale=1.0)
    ob_rain = G.finish_mesh('Cockpit_Switch_Rain', bm_rain,
                            [mats['metal'], mats['button_blue']],
                            coll, smooth=True, weighted_normal=True)
    objs.append(ob_rain)

    # ---- Drink System Recessed Pushbutton (loc_x = -0.030, loc_y = -0.004)
    bm_drk = bmesh.new()
    _lathe_z(bm_drk, [
        (0.0072, -0.002),
        (0.0072, -0.0080),
        (0.0062, -0.0092),
        (0.0040, -0.0086),
        (0.0005, -0.0084),
    ], segs=22, cx=-0.030, cy=-0.004, z0=0.0, mat_idx=0)
    _transform_bm_local_to_car(bm_drk, M_pan, scale=PAN_S)
    _box_uv(bm_drk, scale=1.0)
    ob_drk = G.finish_mesh('Cockpit_Button_Drink', bm_drk, mats['button_blue'],
                           coll, smooth=True, weighted_normal=True)
    objs.append(ob_drk)

    # ---- Printed Labels & Safety Decals on the Switch Panel (cockpit_print.png)
    bm_dec = bmesh.new()
    z_d = -0.0016
    # Fire pull label + E roundel (placed cleanly right of T-handle so nothing overlaps it)
    G.add_decal_quad_bm(bm_dec, +0.030, +0.039, z_d, 0.024, 0.0076, rects['sw_ext'], facing='-Z', mat_idx=0)
    G.add_decal_quad_bm(bm_dec, +0.001, +0.024, z_d, 0.014, 0.014,  rects['decal_ext'], facing='-Z', mat_idx=0)
    # Ignition + Master label
    G.add_decal_quad_bm(bm_dec, -0.028, +0.039, z_d, 0.024, 0.0076, rects['sw_ign'], facing='-Z', mat_idx=0)
    # Neutral label + N roundel
    G.add_decal_quad_bm(bm_dec, +0.030, -0.019, z_d, 0.024, 0.0076, rects['sw_neut'], facing='-Z', mat_idx=0)
    G.add_decal_quad_bm(bm_dec, +0.030, -0.032, z_d, 0.014, 0.014,  rects['decal_n'], facing='-Z', mat_idx=0)
    # Rain Light label
    G.add_decal_quad_bm(bm_dec, 0.000,  -0.019, z_d, 0.024, 0.0076, rects['sw_rain'], facing='-Z', mat_idx=0)
    # Drink label
    G.add_decal_quad_bm(bm_dec, -0.030, -0.019, z_d, 0.024, 0.0076, rects['sw_drk'], facing='-Z', mat_idx=0)
    # HV triangle + Homologation Chassis Plate along bottom bar
    G.add_decal_quad_bm(bm_dec, +0.006, -0.033, z_d, 0.013, 0.013,  rects['decal_hv'], facing='-Z', mat_idx=0)
    G.add_decal_quad_bm(bm_dec, -0.015, -0.034, z_d, 0.026, 0.0085, rects['chassis_plate'], facing='-Z', mat_idx=0)

    _transform_bm_local_to_car(bm_dec, M_pan, scale=PAN_S)
    ob_dec = G.finish_mesh('Cockpit_Panel_Decals', bm_dec, mats['decal'],
                           coll, smooth=False, weighted_normal=False)
    objs.append(ob_dec)

    return objs


# =========================================================================
# 3. LEFT TUB-WALL MECHANICAL BRAKE BIAS LEVER & NOTCHED QUADRANT
# =========================================================================
def build_brake_bias_lever(mats, rects, coll):
    """Iconic F1 mechanical brake-bias adjuster box & lever along driver's lower-left tub wall.
    Positioned strictly below elbow/arm sweep (y <= 0.324 < 0.330) and outboard of thigh/hip (x >= +0.168 > 0.155).
    """
    objs = []
    # Follows straight inner left wall taper (-0.117 rad inward moving forward +Z)
    box_origin = Vector((+0.194, 0.282, 0.515))
    M_box = _local_to_car_mat(box_origin, yaw_y=+math.pi * 0.5 - 0.117, pitch_x=0.0, roll_z=0.0)
    BOX_S = 0.78
    # Note: with yaw_y = +pi/2 - 0.117, local -X -> forward & slightly inward matching wall taper,
    # local -Z -> inward (-X), local +Y -> up (+Y)!

    bm = bmesh.new()
    # Materials: 0=carbon_matte, 1=metal, 2=metal_dark, 3=decal
    # Carbon base housing bolted flush to left wall (scaled 0.78x -> 87 mm long x 48 mm tall x 9 mm deep)
    _rbox(bm, 0.0, 0.0, +0.006, 0.112, 0.062, 0.012,
                         r_corner=0.006, bevel=0.0018, mat_idx=0)
    # Machined CNC aluminium slotted gate rail (upper half where lever moves fore/aft)
    _rbox(bm, 0.0, +0.016, -0.002, 0.092, 0.018, 0.006,
                         r_corner=0.003, bevel=0.0010, mat_idx=1)
    # Recessed dark detent slot channel with 11 machined click notches
    _rbox(bm, 0.0, +0.016, -0.0035, 0.078, 0.0055, 0.004,
                         r_corner=0.0015, bevel=0.0004, mat_idx=2)
    for k in range(-5, 6):
        _rbox(bm, k * 0.0070, +0.021, -0.0048, 0.0022, 0.0042, 0.0025,
                             r_corner=0.0004, bevel=0.0003, mat_idx=1)
    # 4 corner Torx fasteners
    for sx in (-0.049, +0.049):
        for sy in (-0.024, +0.024):
            _bolt(bm, sx, sy, -0.0005, r_head=0.0024, h_head=0.0015,
                               facing='-Z', mat_idx=1, segs=10)
    # Forward cable gland barrel exiting along local -X (car +Z forward)
    _add_cylinder_car_bm(bm, (-0.055, -0.004, +0.004), (-0.070, -0.004, +0.004),
                         0.0060, 0.0046, segs=14, mat_idx=1)
    # Printed BRAKE BAL scale plate (rotated +90° so FRONT points forward toward -X_local = +Z_car!)
    G.add_decal_quad_bm(bm, 0.0, -0.012, -0.0009, 0.032, 0.078, rects['panel_bbal'],
                        rot_z=+math.pi * 0.5, facing='-Z', mat_idx=3)

    _transform_bm_local_to_car(bm, M_box, scale=BOX_S)
    bm.normal_update()
    # Box-UV only the non-decal faces so decal UV0 stays untouched!
    non_dec_faces = [f for f in bm.faces if f.material_index != 3]
    uv_layer = bm.loops.layers.uv.verify()
    for f in non_dec_faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for lp in f.loops:
            p = lp.vert.co
            if az >= ax and az >= ay:
                lp[uv_layer].uv = (p.x, p.y)
            elif ax >= ay and ax >= az:
                lp[uv_layer].uv = (p.y, p.z)
            else:
                lp[uv_layer].uv = (p.x, p.z)

    ob_box = G.finish_mesh('Cockpit_BrakeBias_Box', bm,
                           [mats['carbon_matte'], mats['metal'], mats['metal_dark'], mats['decal']],
                           coll, smooth=True, weighted_normal=True)
    objs.append(ob_box)

    # ---- Articulated Brake Bias Lever Arm + Knurled Red Anodised Knob (strictly y <= 0.324, x >= +0.168)
    piv_car = M_box @ Vector((0.0, +0.016 * BOX_S, 0.0))
    bm_lev = bmesh.new()
    # Materials: 0=metal, 1=anodised_red, 2=metal_dark
    _add_cylinder_car_bm(bm_lev, (-0.005, 0.0, 0.0), (+0.005, 0.0, 0.0), 0.0046, 0.0046, segs=14, mat_idx=2)
    # Compact machined titanium dog-leg lever arm extending slightly inward (-X) and up (+Y)
    _add_cylinder_car_bm(bm_lev, (-0.002, 0.0, 0.0), (-0.013, +0.023, +0.004), 0.0030, 0.0026, segs=12, mat_idx=0)
    # Ergonomic knurled crimson anodised barrel knob at tip (x_min = piv.x - 0.024 = +0.170, y_max = 0.294 + 0.029 = 0.323)
    _add_cylinder_car_bm(bm_lev, (-0.023, +0.024, +0.005), (-0.009, +0.024, +0.005), 0.0056, 0.0054, segs=20, mat_idx=1)
    # Silver end cap on knob
    _add_cylinder_car_bm(bm_lev, (-0.0245, +0.024, +0.005), (-0.0225, +0.024, +0.005), 0.0048, 0.0054, segs=18, mat_idx=0)
    _box_uv(bm_lev, scale=1.0)
    ob_lev = G.finish_mesh('Cockpit_BrakeBias_Lever', bm_lev,
                           [mats['metal'], mats['anodised_red'], mats['metal_dark']],
                           coll, smooth=True, origin_w=None, weighted_normal=True)
    ob_lev.location = W(piv_car.x, piv_car.y, piv_car.z)
    objs.append(ob_lev)

    return objs


# =========================================================================
# 4. UPPER-RIGHT SECONDARY MARSHALLING DISPLAY
# =========================================================================
def build_marshal_display(mats, coll):
    """Compact FIA-style secondary marshalling & safety status display on upper-right bulkhead flank.
    Strictly tucked below opening deck (y <= 0.563) and inside front arc (z = 0.737..0.778).
    """
    objs = []
    disp_origin = Vector((-0.092, 0.538, 0.754))
    M_disp = _local_to_car_mat(disp_origin, yaw_y=-0.34, pitch_x=+0.14, roll_z=0.0)
    DISP_S = 0.80

    # ---- CNC carbon/aluminium glare-hooded housing + mounting stalk + rear Deutsch plug
    bm = bmesh.new()
    # Materials: 0=carbon_matte, 1=metal_dark, 2=metal, 3=gold
    # Main chamfered body (68 mm wide x 42 mm tall x 15 mm deep)
    _rbox(bm, 0.0, 0.0, +0.0075, 0.068, 0.042, 0.015,
                         r_corner=0.0045, bevel=0.0015, mat_idx=0)
    # Front raised anti-glare bezel hood walls around screen + LED strip
    # Top overhang hood (projects 7 mm forward toward driver to cut sun glare)
    _rbox(bm, 0.0, +0.0195, -0.0035, 0.066, 0.0045, 0.010,
                         r_corner=0.0015, bevel=0.0006, mat_idx=1)
    # Bottom lip
    _rbox(bm, 0.0, -0.0190, -0.0018, 0.066, 0.0042, 0.006,
                         r_corner=0.0015, bevel=0.0006, mat_idx=1)
    # Left/right side cheeks
    for sx in (-0.0318, +0.0318):
        _rbox(bm, sx, 0.0, -0.0022, 0.0042, 0.040, 0.0075,
                             r_corner=0.0012, bevel=0.0005, mat_idx=1)
    # 4 recessed M2.5 corner bezel bolts
    for sx in (-0.028, +0.028):
        for sy in (-0.015, +0.015):
            _bolt(bm, sx, sy, -0.0006, r_head=0.0018, h_head=0.0011,
                               facing='-Z', mat_idx=2, segs=8)
    # LED reflector cups across top row (3 high-output marshalling warning LEDs)
    for k, lx in enumerate((-0.016, 0.0, +0.016)):
        _lathe_z(bm, [
            (0.0038, -0.0002),
            (0.0038, -0.0022),
            (0.0028, -0.0026),
            (0.0022, -0.0005),
        ], segs=14, cx=lx, cy=+0.0135, z0=0.0, mat_idx=2)
    # Rear CNC billet mounting stalk bolting into bulkhead (+Z_local, compact so z <= 0.785)
    _add_cylinder_car_bm(bm, (0.0, -0.004, +0.014), (0.0, -0.008, +0.024), 0.0060, 0.0070, segs=14, mat_idx=1)
    _rbox(bm, 0.0, -0.008, +0.024, 0.024, 0.020, 0.004, r_corner=0.003, bevel=0.0008, mat_idx=2)
    # Rear Autosport mini-connector stub exiting bottom-left toward harness
    _lathe_z(bm, [(0.0062, +0.014), (0.0062, +0.022), (0.0046, +0.024)],
                 segs=14, cx=-0.018, cy=-0.010, z0=0.0, mat_idx=3)

    _transform_bm_local_to_car(bm, M_disp, scale=DISP_S)
    _box_uv(bm, scale=1.0)
    ob_body = G.finish_mesh('Cockpit_Marshal_Display', bm,
                            [mats['carbon_matte'], mats['metal_dark'], mats['metal'], mats['gold']],
                            coll, smooth=True, weighted_normal=True)
    objs.append(ob_body)

    # ---- Secondary Emissive LCD Screen (flat quad, UV0 0..1 upright as driver reads it)
    bm_scr = bmesh.new()
    G.add_decal_quad_bm(bm_scr, 0.0, -0.0032, -0.0008, 0.052, 0.024, [0.0, 0.0, 1.0, 1.0],
                        facing='-Z', mat_idx=0)
    _transform_bm_local_to_car(bm_scr, M_disp, scale=DISP_S)
    ob_scr = G.finish_mesh('Cockpit_Marshal_Screen', bm_scr, mats['screen'],
                           coll, smooth=False, weighted_normal=False)
    objs.append(ob_scr)

    # ---- Cover Glass
    bm_gl = bmesh.new()
    G.add_decal_quad_bm(bm_gl, 0.0, -0.0032, -0.0020, 0.054, 0.026, [0.0, 0.0, 1.0, 1.0],
                        facing='-Z', mat_idx=0)
    _transform_bm_local_to_car(bm_gl, M_disp, scale=DISP_S)
    ob_gl = G.finish_mesh('Cockpit_Marshal_Glass', bm_gl, mats['glass'],
                          coll, smooth=False, weighted_normal=False)
    objs.append(ob_gl)

    # ---- 3 Top Marshalling Warning LEDs (Cockpit_Marshal_LED_0..2, left->right)
    for k, lx in enumerate((+0.016, 0.0, -0.016)):
        bm_l = bmesh.new()
        _lathe_z(bm_l, [
            (0.0024, -0.0005),
            (0.0024, -0.0024),
            (0.0017, -0.0034),
            (0.0004, -0.0038),
        ], segs=14, cx=lx, cy=+0.0135, z0=0.0, mat_idx=0)
        _transform_bm_local_to_car(bm_l, M_disp, scale=DISP_S)
        _box_uv(bm_l, scale=1.0)
        ob_l = G.finish_mesh(f'Cockpit_Marshal_LED_{k}', bm_l, mats['led'],
                             coll, smooth=True, weighted_normal=False)
        objs.append(ob_l)

    return objs


# =========================================================================
# 5. RIGHT-SIDE CAN/TELEMETRY JUNCTION BOX & BRAIDED WIRING LOOMS
# =========================================================================
def build_junction_and_looms(mats, coll):
    """Right-side CNC Autosport connector manifold + multi-branch braided wiring looms with P-clamps."""
    objs = []

    # ---- Right-forward Telemetry / CAN Junction Box (strictly inside front arc, y=0.468..0.515, z>=0.716)
    junc_origin = Vector((-0.106, 0.492, 0.754))
    M_junc = _local_to_car_mat(junc_origin, yaw_y=-0.46, pitch_x=+0.10, roll_z=0.0)
    JUNC_S = 0.78

    bm_j = bmesh.new()
    # Materials: 0=carbon_matte, 1=metal_dark, 2=metal, 3=gold, 4=anodised_red, 5=button_blue, 6=rubber
    # Machined billet/carbon manifold block (88 mm wide x 60 mm tall x 18 mm deep)
    _rbox(bm_j, 0.0, 0.0, +0.009, 0.088, 0.058, 0.018,
                         r_corner=0.005, bevel=0.0018, mat_idx=0)
    # Recessed CNC aluminium connector bulkhead plate
    _rbox(bm_j, 0.0, 0.0, +0.0005, 0.078, 0.048, 0.004,
                         r_corner=0.003, bevel=0.0010, mat_idx=1)
    # 4 corner Torx bolts
    for sx in (-0.036, +0.036):
        for sy in (-0.022, +0.022):
            _bolt(bm_j, sx, sy, -0.0012, r_head=0.0022, h_head=0.0014,
                               facing='-Z', mat_idx=2, segs=8)
    # 4 Mil-Spec / Autosport multi-pin circular bayonet connectors (2x2 array, distinct anodised colour keys!)
    conns = [
        (+0.020, +0.011, 0.0092, 4),  # Red primary ECU/CAN bus
        (-0.020, +0.011, 0.0084, 3),  # Gold telemetry / radio bus
        (+0.020, -0.011, 0.0080, 5),  # Blue marshalling / sensor loom
        (-0.020, -0.011, 0.0074, 2),  # Titanium power / logging diagnostic port
    ]
    for cx, cy, r, ring_mat in conns:
        # Fixed bulkhead jam-nut flange
        _lathe_z(bm_j, [
            (r * 1.18, -0.001),
            (r * 1.18, -0.005),
            (r * 0.96, -0.006),
            (r * 0.96, -0.011),
        ], segs=18, cx=cx, cy=cy, z0=0.0, mat_idx=1)
        # Colour-keyed knurled bayonet locking collar
        _lathe_z(bm_j, [
            (r * 1.05, -0.008),
            (r * 1.10, -0.010),
            (r * 1.10, -0.019),
            (r * 0.88, -0.021),
        ], segs=24, cx=cx, cy=cy, z0=0.0, mat_idx=ring_mat,
           flute_n=14, flute_amp=0.0005, flute_z_range=(-0.019, -0.010))
        # Tapered black silicone strain-relief heatshrink boot
        _lathe_z(bm_j, [
            (r * 0.82, -0.020),
            (r * 0.62, -0.027),
            (r * 0.45, -0.034),
        ], segs=16, cx=cx, cy=cy, z0=0.0, mat_idx=6)

    _transform_bm_local_to_car(bm_j, M_junc, scale=JUNC_S)
    _box_uv(bm_j, scale=1.0)
    ob_j = G.finish_mesh('Cockpit_Junction_R', bm_j,
                         [mats['carbon_matte'], mats['metal_dark'], mats['metal'],
                          mats['gold'], mats['anodised_red'], mats['button_blue'], mats['rubber']],
                         coll, smooth=True, weighted_normal=True)
    objs.append(ob_j)

    # ---- Multi-Branch 3D Braided Wiring Looms & P-Clamps across Bulkhead, Sides & Footwell Tunnel
    bm_l = bmesh.new()
    # Materials: 0=rubber (braided black Nomex loom), 1=metal (P-clamps), 2=button_yellow (HV warning sleeves), 3=anodised_red (heatshrink bands)

    # 1. Main horizontal bulkhead trunk connecting Left Switch Panel -> Steering Column -> Right Junction Box
    trunk_pts = G.catmull_rom_sample([
        (+0.132, 0.515, 0.758),
        (+0.095, 0.506, 0.774),
        (+0.042, 0.504, 0.782),
        (-0.042, 0.504, 0.782),
        (-0.095, 0.504, 0.774),
        (-0.128, 0.500, 0.758),
    ], num_samples=36)
    _add_tube_bm(bm_l, trunk_pts, radius=0.0056, segs=12, mat_idx=0)
    for idx in (6, 14, 22, 30):
        tang = (trunk_pts[idx + 1] - trunk_pts[idx - 1]).normalized()
        _add_pclamp_bm(bm_l, trunk_pts[idx], tang, 0.0056, mat_metal=1, mat_rubber=0)
    for idx in (10, 26):
        _add_cylinder_car_bm(bm_l, trunk_pts[idx - 1], trunk_pts[idx + 1], 0.0063, 0.0063, segs=12, mat_idx=2)

    # 2. Secondary trunk rising from Right Junction Box up to Secondary Marshalling Display
    disp_loom = G.catmull_rom_sample([
        (-0.116, 0.504, 0.764),
        (-0.116, 0.520, 0.768),
        (-0.110, 0.532, 0.772),
        (-0.100, 0.536, 0.772),
    ], num_samples=20)
    _add_tube_bm(bm_l, disp_loom, radius=0.0038, segs=10, mat_idx=0)
    _add_pclamp_bm(bm_l, disp_loom[10], (disp_loom[11] - disp_loom[9]).normalized(), 0.0038, mat_metal=1, mat_rubber=0)

    # 3. Steering column umbilical / Hall-sensor pigtail from main bulkhead trunk up to steering column bearing
    umb_pts = G.catmull_rom_sample([
        (+0.034, 0.506, 0.780),
        (+0.030, 0.532, 0.770),
        (+0.025, 0.556, 0.754),
        (+0.016, 0.562, 0.728),
    ], num_samples=22)
    _add_tube_bm(bm_l, umb_pts, radius=0.0035, segs=10, mat_idx=0)
    _add_cylinder_car_bm(bm_l, umb_pts[8], umb_pts[10], 0.0042, 0.0042, segs=10, mat_idx=3)

    # 4. Brake-bias stainless braided Bowden cable from lower-left BrakeBias Box forward along wall into footwell tunnel
    #    Stays cleanly outside thigh/knee envelope (|x| >= 0.160 behind z=0.75, rising above y=0.425 into footwell!)
    bbal_cable = G.catmull_rom_sample([
        (+0.188, 0.280, 0.564),
        (+0.184, 0.292, 0.640),
        (+0.176, 0.335, 0.708),
        (+0.160, 0.428, 0.754),
        (+0.146, 0.472, 0.795),
        (+0.140, 0.488, 0.865),
    ], num_samples=26)
    _add_tube_bm(bm_l, bbal_cable, radius=0.0028, segs=10, mat_idx=1)
    _add_pclamp_bm(bm_l, bbal_cable[8], (bbal_cable[9] - bbal_cable[7]).normalized(), 0.0028, mat_metal=1, mat_rubber=0)
    _add_pclamp_bm(bm_l, bbal_cable[16], (bbal_cable[17] - bbal_cable[15]).normalized(), 0.0028, mat_metal=1, mat_rubber=0)

    # 5. Left & right upper-corner footwell tunnel harnesses (strictly |x| <= 0.145, y = 0.490..0.525, above shins!)
    for sx, col_mat in ((+1.0, 2), (-1.0, 3)):
        fw_pts = G.catmull_rom_sample([
            (sx * 0.132, 0.508, 0.768),
            (sx * 0.142, 0.512, 0.835),
            (sx * 0.142, 0.510, 0.915),
            (sx * 0.140, 0.506, 1.005),
            (sx * 0.136, 0.500, 1.080),
        ], num_samples=24)
        _add_tube_bm(bm_l, fw_pts, radius=0.0046, segs=10, mat_idx=0)
        _add_pclamp_bm(bm_l, fw_pts[10], (fw_pts[11] - fw_pts[9]).normalized(), 0.0046, mat_metal=1, mat_rubber=0)
        _add_cylinder_car_bm(bm_l, fw_pts[14], fw_pts[16], 0.0053, 0.0053, segs=10, mat_idx=col_mat)

    _box_uv(bm_l, scale=1.0)
    ob_looms = G.finish_mesh('Cockpit_Looms', bm_l,
                             [mats['rubber'], mats['metal'], mats['button_yellow'], mats['anodised_red']],
                             coll, smooth=True, weighted_normal=True)
    objs.append(ob_looms)

    return objs


# =========================================================================
# 6. FOOTWELL CARBON & BILLET PEDAL BOX (TRAY, MASTER CYLINDERS, BRAKE, THROTTLE)
# =========================================================================
def build_pedal_box(mats, coll):
    """Deep-footwell F1 carbon heel tray, billet slider rails, twin hydraulic brake master cylinders,
    balance bar, TPS sensor, and articulated CNC Pedal_Brake (+X) & Pedal_Throttle (-X).
    Seated flush on Cockpit_Shell footwell tunnel floor (y=0.28): strictly inside
    |x| <= 0.100 (<= 0.155), y = 0.296..0.440 (inside [0.29, 0.55]), z = 0.960..1.132.
    """
    objs = []
    # Vertical shift down to footwell tunnel floor y=0.28 (heel tray rests at y=0.296..0.309, pivots at y=0.315)
    PY = 0.315

    # ---- Stationary Pedal Box Base, Heel Tray, Slider Rails, Pivot Axle & Twin Master Cylinders
    bm = bmesh.new()
    # Materials: 0=carbon, 1=metal, 2=metal_dark, 3=gold, 4=rubber
    # Molded carbon heel-rest floor tray (z = 0.962..1.052, x = -0.098..+0.098, y = 0.2975..0.3085)
    _rbox(bm, 0.0, PY - 0.012, 1.007, 0.194, 0.011, 0.090,
                         r_corner=0.006, bevel=0.0018, mat_idx=0)
    # 5 anti-slip rubber heel-stop grip ribs across tray (top y = 0.311)
    for k in range(5):
        rz = 0.975 + k * 0.014
        _rbox(bm, 0.0, PY - 0.0055, rz, 0.160, 0.0032, 0.0050,
                             r_corner=0.001, bevel=0.0005, mat_idx=4)
    # Twin CNC billet aluminium floor mounting slider rails (x = ±0.088, z = 0.968..1.126)
    for sx in (-0.088, +0.088):
        _rbox(bm, sx, PY - 0.007, 1.047, 0.014, 0.014, 0.156,
                             r_corner=0.002, bevel=0.0010, mat_idx=2)
        for bz in (0.985, 1.035, 1.085, 1.118):
            _add_cylinder_car_bm(bm, (sx, PY, bz), (sx, PY + 0.0028, bz), 0.0030, 0.0026, segs=10, mat_idx=1)
    # Machined billet pedal-pivot bridge & titanium cross axle (y = 0.315, z = 1.068)
    _add_cylinder_car_bm(bm, (-0.088, PY, 1.068), (+0.088, PY, 1.068), 0.0068, 0.0068, segs=16, mat_idx=1)
    for bx in (-0.072, -0.014, +0.014, +0.072):
        _rbox(bm, bx, PY + 0.002, 1.068, 0.010, 0.022, 0.024,
                             r_corner=0.002, bevel=0.0010, mat_idx=2)

    # Twin hydraulic brake master cylinders forward of Brake Pedal (x = +0.024 & +0.062, z = 1.080..1.132)
    for mx in (+0.024, +0.062):
        _add_cylinder_car_bm(bm, (mx, PY + 0.014, 1.080), (mx, PY + 0.018, 1.130), 0.0115, 0.0105, segs=16, mat_idx=2)
        _add_cylinder_car_bm(bm, (mx, PY + 0.026, 1.116), (mx, PY + 0.036, 1.116), 0.0046, 0.0040, segs=12, mat_idx=3)
        _add_cylinder_car_bm(bm, (mx, PY + 0.014, 1.066), (mx, PY + 0.014, 1.084), 0.0036, 0.0036, segs=10, mat_idx=1)
    # Gold threaded balance bar connecting twin master cylinders
    _add_cylinder_car_bm(bm, (+0.016, PY + 0.014, 1.072), (+0.070, PY + 0.014, 1.072), 0.0045, 0.0045, segs=12, mat_idx=3)

    # Throttle Hall-effect rotary TPS sensor pot on right end of axle (x = -0.079, y = 0.317, z = 1.072)
    _add_cylinder_car_bm(bm, (-0.074, PY + 0.002, 1.072), (-0.094, PY + 0.002, 1.072), 0.0115, 0.0105, segs=18, mat_idx=2)
    _add_cylinder_car_bm(bm, (-0.094, PY + 0.002, 1.072), (-0.098, PY + 0.002, 1.072), 0.0085, 0.0080, segs=16, mat_idx=3)

    _box_uv(bm, scale=1.0)
    ob_pbox = G.finish_mesh('Cockpit_Pedal_Box', bm,
                            [mats['carbon'], mats['metal'], mats['metal_dark'], mats['gold'], mats['rubber']],
                            coll, smooth=True, weighted_normal=True)
    objs.append(ob_pbox)

    # ---- Left Foot: Articulated CNC Billet Brake Pedal (origin at floor pivot (+0.042, 0.315, 1.068))
    brk_piv = Vector((+0.042, PY, 1.068))
    bm_brk = bmesh.new()
    # Materials: 0=metal, 1=rubber
    _add_cylinder_car_bm(bm_brk, (-0.018, 0.0, 0.0), (+0.018, 0.0, 0.0), 0.0105, 0.0105, segs=16, mat_idx=0)
    for sx in (-0.014, +0.014):
        _add_cylinder_car_bm(bm_brk, (sx, 0.004, 0.0), (sx * 0.85, 0.112, +0.014), 0.0055, 0.0048, segs=12, mat_idx=0)
    for ry, rz in ((0.032, 0.004), (0.064, 0.008), (0.094, 0.012)):
        _rbox(bm_brk, 0.0, ry, rz, 0.026, 0.008, 0.007, r_corner=0.002, bevel=0.0008, mat_idx=0)
    _rbox(bm_brk, 0.0, 0.076, +0.002, 0.050, 0.094, 0.007,
                         r_corner=0.005, bevel=0.0014, mat_idx=0)
    for k in range(6):
        ry = 0.038 + k * 0.015
        _rbox(bm_brk, 0.0, ry, -0.0026, 0.042, 0.0036, 0.0024,
                             r_corner=0.0008, bevel=0.0004, mat_idx=1)
    _rbox(bm_brk, +0.026, 0.076, -0.004, 0.0045, 0.088, 0.016,
                         r_corner=0.0015, bevel=0.0008, mat_idx=0)

    _box_uv(bm_brk, scale=1.0)
    ob_brk = G.finish_mesh('Pedal_Brake', bm_brk,
                           [mats['metal'], mats['rubber']],
                           coll, smooth=True, origin_w=None, weighted_normal=True)
    ob_brk.location = W(brk_piv.x, brk_piv.y, brk_piv.z)
    objs.append(ob_brk)

    # ---- Right Foot: Articulated Carbon/Billet Throttle Pedal (origin at floor pivot (-0.044, 0.315, 1.072))
    thr_piv = Vector((-0.044, PY, 1.072))
    bm_thr = bmesh.new()
    # Materials: 0=carbon, 1=metal, 2=rubber
    _add_cylinder_car_bm(bm_thr, (-0.016, 0.0, 0.0), (+0.016, 0.0, 0.0), 0.0095, 0.0095, segs=16, mat_idx=1)
    # Machined centre spine arm
    _rbox(bm_thr, 0.0, 0.058, +0.011, 0.014, 0.112, 0.008,
                         r_corner=0.0025, bevel=0.0010, mat_idx=1)
    # Sculpted curved carbon throttle blade (44 mm wide x 108 mm tall)
    _rbox(bm_thr, 0.0, 0.068, +0.002, 0.044, 0.106, 0.006,
                         r_corner=0.006, bevel=0.0014, mat_idx=0)
    # Brushed metal heel-guide cradle & raised right retention lip (-X edge)
    _rbox(bm_thr, 0.0, 0.016, -0.005, 0.044, 0.006, 0.018,
                         r_corner=0.002, bevel=0.0008, mat_idx=1)
    _rbox(bm_thr, -0.023, 0.066, -0.004, 0.0042, 0.098, 0.015,
                         r_corner=0.0015, bevel=0.0008, mat_idx=1)
    # Grip tape strip down centre of throttle face
    _rbox(bm_thr, 0.0, 0.072, -0.0018, 0.028, 0.082, 0.0018,
                         r_corner=0.003, bevel=0.0004, mat_idx=2)
    # 4 flush rivets securing carbon blade to billet spine
    for sy in (0.032, 0.060, 0.088, 0.110):
        _bolt(bm_thr, 0.0, sy, -0.0022, r_head=0.0020, h_head=0.0010,
                           facing='-Z', mat_idx=1, segs=8)

    _box_uv(bm_thr, scale=1.0)
    ob_thr = G.finish_mesh('Pedal_Throttle', bm_thr,
                           [mats['carbon'], mats['metal'], mats['rubber']],
                           coll, smooth=True, origin_w=None, weighted_normal=True)
    ob_thr.location = W(thr_piv.x, thr_piv.y, thr_piv.z)
    objs.append(ob_thr)

    return objs


# =========================================================================
# MASTER ENTRY
# =========================================================================
def build_cockpit_controls(atlas_png, manifest_json):
    with open(manifest_json, 'r') as fp:
        rects = json.load(fp)['rects']

    coll = f1.collection('CockpitControls')
    mats = G.build_materials(atlas_png)

    objs = []
    objs += build_steering_column(mats, coll)
    objs += build_left_switch_panel(mats, rects, coll)
    objs += build_brake_bias_lever(mats, rects, coll)
    objs += build_marshal_display(mats, coll)
    objs += build_junction_and_looms(mats, coll)
    objs += build_pedal_box(mats, coll)

    return objs, mats
