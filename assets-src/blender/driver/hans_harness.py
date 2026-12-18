# Original FIA HANS device (carbon yoke + foam padding + sliding tethers) and
# six-point racing harness (50/75 mm shoulder belts, aluminum adjusters, latch plates,
# lap belts, sub/crotch straps, machined rotary quick-release buckle, FIA belt tags).
# Conforms to a clean reclined F1 seated torso envelope with an open neck/collar zone
# ready for the generated driver body to seat into cleanly.
import math
import bpy, bmesh
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
import f1
import common as C

_BODY_BVH = None
_BODY_MAT = None
_BODY_INV = None


def set_body_surface(body_ob):
    """Register posed Driver_Body mesh so HANS & 6-point harness ray-conform directly onto the
    actual seated racing suit with zero floating gaps and zero clipping!
    """
    global _BODY_BVH, _BODY_MAT, _BODY_INV
    if body_ob is None:
        _BODY_BVH = None
        return
    deps = bpy.context.evaluated_depsgraph_get()
    _BODY_BVH = BVHTree.FromObject(body_ob, deps)
    _BODY_MAT = body_ob.matrix_world.copy()
    _BODY_INV = _BODY_MAT.inverted()


def _fallback_torso_front_y(z, x=0.0):
    """Fallback analytical reclined F1 torso front-surface height y(z, x) in car frame."""
    pts = [
        (0.06, 0.618),
        (0.11, 0.614),
        (0.16, 0.595),
        (0.22, 0.558),
        (0.28, 0.515),
        (0.35, 0.462),
        (0.42, 0.410),
        (0.48, 0.370),
        (0.54, 0.345),
    ]
    if z <= pts[0][0]:
        yc = pts[0][1]
    elif z >= pts[-1][0]:
        yc = pts[-1][1]
    else:
        yc = pts[-1][1]
        for i in range(len(pts) - 1):
            z0, y0 = pts[i]
            z1, y1 = pts[i + 1]
            if z0 <= z <= z1:
                t = (z - z0) / (z1 - z0)
                yc = C.lerp(y0, y1, C.smoothstep(0.0, 1.0, t))
                break
    w_half = C.lerp(0.175, 0.155, C.smoothstep(0.14, 0.45, z))
    nx = C.clamp(abs(x) / w_half, 0.0, 1.15)
    pec = 0.009 * math.exp(-((abs(x) - 0.072) / 0.048) ** 2) * math.exp(-((z - 0.255) / 0.068) ** 2)
    drop = 0.042 * (nx ** 2.2)
    return yc + pec - drop


def torso_front_y(z, x=0.0):
    """Query actual seated Driver_Body front surface y(z, x) in car frame via BVH downward raycast
    (with 5-sample smoothing kernel so fabric creases never jitter belt tangents).
    """
    if _BODY_BVH is not None:
        # 5-point small disk average (r = 10 mm) in car XZ
        hits = []
        for dx, dz, w in ((0.0, 0.0, 2.0), (0.010, 0.0, 1.0), (-0.010, 0.0, 1.0), (0.0, 0.010, 1.0), (0.0, -0.010, 1.0)):
            orig_w = f1.V(x + dx, 0.88, z + dz)
            dir_w = Vector((0.0, 0.0, -1.0))  # downward in Blender Z = downward in car Y!
            orig_l = _BODY_INV @ orig_w
            dir_l = (_BODY_INV.to_3x3() @ dir_w).normalized()
            loc, nrm, idx, dist = _BODY_BVH.ray_cast(orig_l, dir_l, 0.75)
            if loc is not None:
                pw = _BODY_MAT @ loc
                # Ignore arms crossing above torso (check reasonable torso height below 0.655)
                if 0.20 < pw.z < 0.645:
                    hits.append((pw.z, w))
        if hits:
            return sum(y * w for y, w in hits) / sum(w for _, w in hits)
    return _fallback_torso_front_y(z, x)


def torso_normal(z, x=0.0):
    eps = 0.004
    dy_dx = (torso_front_y(z, x + eps) - torso_front_y(z, x - eps)) / (2.0 * eps)
    dy_dz = (torso_front_y(z + eps, x) - torso_front_y(z - eps, x)) / (2.0 * eps)
    return Vector((-dy_dx, 1.0, -dy_dz)).normalized()


def _build_hans_device(hans_anchors, coll):
    """Build carbon-fibre FIA HANS device (horseshoe shoulder yoke + high rear collar + foam pad
    + sliding tethers connected precisely to the helmet's left/right HANS anchor posts).
    """
    parts = []

    # 1. Carbon HANS yoke (continuous U-shaped sculpted shell sweeping over left collarbone ->
    #    rising into high curved rear collar behind neck -> over right collarbone!)
    # Parameter u in [-1..+1]: -1 = right front tip, 0 = rear collar center, +1 = left front tip.
    n_u = 44
    rings = []
    for i in range(n_u + 1):
        u = C.lerp(-1.0, 1.0, i / n_u)
        au = abs(u)
        sgn = 1.0 if u >= 0.0 else -1.0

        # Smooth transition from rear high collar (au < 0.30) to shoulder legs (au > 0.35)
        leg_t = C.smoothstep(0.18, 0.50, au)
        front_t = C.smoothstep(0.45, 1.0, au)

        # Centerline of the HANS yoke in car frame (clears neck radius ~0.068 and helmet rear!)
        # At u=0 (rear collar): x=0, y=0.692, z=0.005 (clears helmet rear z=-0.040? Wait: helmet HC z=0.120,
        # rz=0.160 -> rear of helmet at y=0.70 is z = -0.040! At y=0.63..0.67 rear of helmet is z = -0.025..-0.010!)
        # So HANS rear collar must sit at z = -0.056..-0.048, clearing the helmet back cleanly by ~15-20 mm!
        if au <= 0.32:
            ang = (u / 0.32) * (math.pi * 0.46)
            cx = math.sin(ang) * 0.098
            cz = -0.050 + (1.0 - math.cos(ang)) * 0.092
            cy = 0.695 - 0.055 * (1.0 - math.cos(ang))
        else:
            ft = (au - 0.32) / 0.68
            cx = sgn * C.lerp(0.097, 0.088, ft)
            cz = C.lerp(0.036, 0.258, ft)
            cy = torso_front_y(cz, cx) + C.lerp(0.022, 0.010, C.smoothstep(0.0, 0.5, ft))

        # Belt-retention outer lip (raised flange on outer edge of shoulder legs so belts stay captured!)
        w_half = C.lerp(0.024, 0.029, leg_t) * (1.0 - 0.22 * C.smoothstep(0.86, 1.0, au))
        thick = C.lerp(0.0085, 0.0065, leg_t)
        # Collar stands tall vertically at rear (u ~ 0); legs lie flat along shoulder slope!
        if au < 0.28:
            # Rear vertical collar cross-section: tall along Y, thin along Z
            tang_approx = Vector((math.cos(u / 0.32 * 1.45), 0.0, math.sin(u / 0.32 * 1.45) * (-sgn))).normalized()
            n_out = Vector((cx, 0.0, cz - 0.08)).normalized()
            up_ax = Vector((0.0, 1.0, 0.0))
        else:
            n_out = torso_normal(cz, cx)
            up_ax = Vector((sgn, 0.0, 0.0))
            up_ax = (up_ax - n_out * up_ax.dot(n_out)).normalized()

        # Blend smoothly between collar orientation and shoulder-leg orientation
        if 0.16 < au < 0.42:
            b = C.smoothstep(0.16, 0.42, au)
            n_col = Vector((cx, 0.15, cz - 0.08)).normalized()
            n_leg = torso_normal(cz, cx)
            n_out = n_col.lerp(n_leg, b).normalized()
            u_col = Vector((0.0, 1.0, 0.0))
            u_leg = Vector((sgn, 0.0, 0.0))
            up_ax = u_col.lerp(u_leg, b)
            up_ax = (up_ax - n_out * up_ax.dot(n_out)).normalized()

        # Raised outer belt-guide ridge on shoulder legs
        lip_h = 0.0055 * C.smoothstep(0.36, 0.55, au) * (1.0 - C.smoothstep(0.88, 1.0, au))
        c = Vector((cx, cy, cz))
        # 10-point sculpted cross-section with outer raised lip
        prof = [
            (-w_half,          0.0),
            (-w_half * 0.88,   thick * 0.55),
            (-w_half * 0.45,   thick * 0.62),
            ( 0.0,             thick * 0.52),
            ( w_half * 0.58,   thick * 0.55),
            ( w_half * 0.85,   thick * 0.55 + lip_h),
            ( w_half,          thick * 0.20 + lip_h * 0.5),
            ( w_half * 0.90,  -thick * 0.48),
            ( 0.0,            -thick * 0.52),
            (-w_half * 0.90,  -thick * 0.48),
        ]
        # Make sure outer side (+w_half) is always outward from centerline!
        ring = [c + up_ax * px + n_out * py for px, py in prof]
        rings.append(ring)

    ob_yoke = C.build_loft('HANS_Yoke', rings, 'carbon', closed_u=True, cap_a=True, cap_b=True, coll=coll)
    parts.append(ob_yoke)

    # 2. Closed-cell foam shoulder padding underside (visible on sides/collar edge)
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        pad_pts = []
        pad_nrms = []
        for k in range(12):
            t = k / 11.0
            cz = C.lerp(0.06, 0.25, t)
            cx = sgn * C.lerp(0.096, 0.088, t)
            cy = torso_front_y(cz, cx) + 0.0045
            pad_pts.append(Vector((cx, cy, cz)))
            pad_nrms.append(torso_normal(cz, cx))
        parts.append(C.build_strap(
            f'HANS_FoamPad_{tag}', pad_pts, pad_nrms, widths=0.056, thick=0.007,
            role='foam', coll=coll, uv_mode='metres'
        ))

    # 3. Sliding HANS tether straps connecting the rear HANS collar to the helmet's HANS posts!
    if hans_anchors:
        for sgn, tag in ((1, 'L'), (-1, 'R')):
            p_post = hans_anchors[tag]
            # Anchor point on HANS rear collar
            p_rear = Vector((sgn * 0.072, 0.674, -0.028))
            p_mid = Vector((sgn * 0.114, 0.662, 0.020))
            pts = C.catmull_rom_centripetal([p_rear, p_mid, p_post], 14)
            nrms = [Vector((sgn * 0.85, 0.35, -0.35)).normalized() for _ in pts]
            parts.append(C.build_strap(
                f'HANS_Tether_{tag}', pts, nrms, widths=0.015, thick=0.0022,
                role='belt', coll=coll
            ))
            # Quick-release tether clip at helmet post
            bm_cl = bmesh.new()
            bmesh.ops.create_cube(bm_cl, size=1.0)
            bmesh.ops.scale(bm_cl, vec=(0.010, 0.018, 0.022), verts=bm_cl.verts)
            bmesh.ops.bevel(bm_cl, geom=list(bm_cl.edges), offset=0.0018, segments=2, affect='EDGES')
            for v in bm_cl.verts:
                v.co = f1.V(*(p_post + Vector((sgn * 0.006, 0.0, 0.0)) + v.co))
            me_cl = bpy.data.meshes.new(f'HANS_Clip_{tag}')
            bm_cl.to_mesh(me_cl)
            bm_cl.free()
            ob_cl = bpy.data.objects.new(f'HANS_Clip_{tag}', me_cl)
            f1.link(ob_cl, coll)
            C.assign_role(ob_cl, 'plastic')
            C.box_uv_metres(ob_cl)
            parts.append(ob_cl)

    return parts


def _build_rotary_buckle(center_car, nrm_car, coll):
    """Build machined FIA 6-point rotary quick-release harness buckle with red/anodised lever
    and 6 strap entry slots. Oriented to face upward-backward toward the cockpit camera.
    """
    parts = []
    c = C.v3(center_car)
    n = C.v3(nrm_car).normalized()
    # Local basis on abdomen: fwd along +Z projected onto plane, right along +X
    fwd = (Vector((0, 0, 1)) - n * n.z).normalized()
    right = fwd.cross(n).normalized()
    rot_m = Matrix((right, fwd, n)).transposed()  # local (x=right, y=fwd, z=outward normal)

    def make_local(name, bm, role, mat_name=None, color=None, smooth=True):
        for v in bm.verts:
            p_car = c + rot_m @ v.co
            v.co = f1.V(*p_car)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = smooth
        ob = bpy.data.objects.new(name, me)
        f1.link(ob, coll)
        if color is not None:
            C.assign_role(ob, role, name=mat_name, color=color)
        else:
            C.assign_role(ob, role, name=mat_name)
        C.box_uv_metres(ob)
        return ob

    # 1. Main machined cylindrical aluminum housing (r = 0.036 m, thickness = 0.017 m)
    bm_body = bmesh.new()
    bmesh.ops.create_cone(bm_body, cap_ends=True, cap_tris=False, segments=32,
                          radius1=0.0365, radius2=0.0350, depth=0.0155)
    for v in bm_body.verts:
        v.co.z += 0.0075
    bmesh.ops.bevel(bm_body, geom=[e for e in bm_body.edges if len(e.link_faces) == 2],
                    offset=0.0022, segments=2, affect='EDGES')
    parts.append(make_local('Harness_BuckleBody', bm_body, 'metal'))

    # 2. Inner recessed dark bezel ring
    bm_bez = bmesh.new()
    bmesh.ops.create_cone(bm_bez, cap_ends=True, cap_tris=False, segments=28,
                          radius1=0.0295, radius2=0.0280, depth=0.0045)
    for v in bm_bez.verts:
        v.co.z += 0.0155
    parts.append(make_local('Harness_BuckleBezel', bm_bez, 'plastic'))

    # 3. Sculpted rotary release T-lever across the face of the buckle (metal/anodized accent)
    bm_lev = bmesh.new()
    bmesh.ops.create_cube(bm_lev, size=1.0)
    bmesh.ops.scale(bm_lev, vec=(0.068, 0.013, 0.0085), verts=bm_lev.verts)
    bmesh.ops.bevel(bm_lev, geom=list(bm_lev.edges), offset=0.0020, segments=2, affect='EDGES')
    for v in bm_lev.verts:
        # Slight angled grip ergonomics at ends
        v.co.z += 0.0185 + 0.0025 * (abs(v.co.x) / 0.034)
    parts.append(make_local('Harness_BuckleLever', bm_lev, 'metal'))

    # Central boss hub on the lever
    bm_hub = bmesh.new()
    bmesh.ops.create_cone(bm_hub, cap_ends=True, cap_tris=False, segments=20,
                          radius1=0.0125, radius2=0.0110, depth=0.0055)
    for v in bm_hub.verts:
        v.co.z += 0.0215
    parts.append(make_local('Harness_BuckleHub', bm_hub, 'plastic'))

    # 4. Six machined tongue latch plates inserting into the buckle housing!
    # Angles in buckle local XY: 2 shoulder (-y/+x, -y/-x), 2 lap (+x, -x), 2 sub (+y/+x, +y/-x)
    latch_specs = [
        ('ShL',  0.020, -0.044, -0.34, 0.026),
        ('ShR', -0.020, -0.044,  0.34, 0.026),
        ('LapL', 0.046,  0.002, -1.52, 0.028),
        ('LapR',-0.046,  0.002,  1.52, 0.028),
        ('SubL', 0.019,  0.043, -2.78, 0.024),
        ('SubR',-0.019,  0.043,  2.78, 0.024),
    ]
    for ltag, lx, ly, lrot, lw in latch_specs:
        bm_l = bmesh.new()
        bmesh.ops.create_cube(bm_l, size=1.0)
        bmesh.ops.scale(bm_l, vec=(lw, 0.026, 0.0055), verts=bm_l.verts)
        bmesh.ops.bevel(bm_l, geom=list(bm_l.edges), offset=0.0012, segments=2, affect='EDGES')
        rm = Matrix.Rotation(lrot, 3, 'Z')
        for v in bm_l.verts:
            v.co = rm @ v.co + Vector((lx, ly, 0.0082))
        parts.append(make_local(f'Harness_Latch_{ltag}', bm_l, 'metal'))

    return parts


def _build_belt_adjuster(name, pos_car, tang_car, nrm_car, width, coll):
    """Build a machined aluminum FIA quick-pull belt length adjuster buckle on a strap."""
    p = C.v3(pos_car)
    t = C.v3(tang_car).normalized()
    n = C.v3(nrm_car).normalized()
    lat = n.cross(t).normalized()
    n = t.cross(lat).normalized()
    rot_m = Matrix((lat, t, n)).transposed()

    bm = bmesh.new()
    # Two side cheeks + 3 crossbars forming a true open-frame adjuster buckle!
    w_tot = width + 0.010
    L = 0.036
    # Left & right side bars
    for sx in (-1.0, 1.0):
        res = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(0.0055, L, 0.0075), verts=res['verts'])
        bmesh.ops.translate(bm, vec=(sx * (w_tot * 0.5 - 0.0028), 0.0, 0.0030), verts=res['verts'])
    # Front, middle knurled roller, and rear crossbars
    for sy, sz, th in ((-L * 0.42, 0.0030, 0.005), (0.0, 0.0046, 0.006), (L * 0.42, 0.0030, 0.005)):
        res = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(w_tot - 0.004, 0.0065, th), verts=res['verts'])
        bmesh.ops.translate(bm, vec=(0.0, sy, sz), verts=res['verts'])
    # Quick-release pull tongue loop on top
    res = bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(0.016, 0.012, 0.003), verts=res['verts'])
    bmesh.ops.translate(bm, vec=(0.0, 0.008, 0.0082), verts=res['verts'])

    for v in bm.verts:
        v.co = f1.V(*(p + rot_m @ v.co))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for poly in me.polygons:
        poly.use_smooth = False
    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    C.assign_role(ob, 'metal')
    C.box_uv_metres(ob)
    return ob


def _build_six_point_harness(coll):
    """Build 6-point FIA harness (2 shoulder belts over HANS, 2 lap belts, 2 sub/crotch straps,
    adjusters, rotary buckle, and FIA belt homologation tags).
    """
    parts = []
    buckle_z = 0.455
    buckle_pos = Vector((0.0, torso_front_y(buckle_z, 0.0) + 0.006, buckle_z))
    buckle_nrm = torso_normal(buckle_z, 0.0)

    # 1. Rotary quick-release buckle + 6 latch plates
    parts.extend(_build_rotary_buckle(buckle_pos, buckle_nrm, coll))

    # 2. Shoulder belts (L and R): pass out of seat shoulder slots -> over HANS yoke ->
    #    taper from 50 mm (HANS width) to 66 mm (chest comfort width) -> into buckle shoulder latches!
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        raw_pts = []
        # Seat shoulder slot exit behind HANS
        raw_pts.append(Vector((sgn * 0.098, 0.610, 0.025)))
        raw_pts.append(Vector((sgn * 0.097, 0.634, 0.068)))
        # Riding right on top of the HANS shoulder yoke (z = 0.11..0.25)
        for z in (0.11, 0.16, 0.21, 0.25):
            x = sgn * C.lerp(0.096, 0.088, (z - 0.11) / 0.14)
            y = torso_front_y(z, x) + C.lerp(0.024, 0.017, (z - 0.11) / 0.14)
            raw_pts.append(Vector((x, y, z)))
        # Dropping smoothly from front of HANS onto chest down to rotary buckle latch
        for z in (0.30, 0.35, 0.395):
            t_c = (z - 0.25) / (buckle_z - 0.044 - 0.25)
            x = sgn * C.lerp(0.086, 0.028, C.smoothstep(0.0, 1.0, t_c))
            y = torso_front_y(z, x) + 0.006
            raw_pts.append(Vector((x, y, z)))
        raw_pts.append(buckle_pos + Vector((sgn * 0.020, 0.006, -0.044)))

        pts = C.catmull_rom_centripetal(raw_pts, 30)
        nrms = []
        widths = []
        for k, p in enumerate(pts):
            nv = torso_normal(p.z, p.x)
            if p.z < 0.09:
                nv = Vector((sgn * 0.05, 0.72, -0.69)).normalized()
            nrms.append(nv)
            if p.z < 0.23:
                w = 0.050
            elif p.z < 0.36:
                w = C.lerp(0.050, 0.066, C.smoothstep(0.23, 0.28, p.z))
            else:
                w = C.lerp(0.066, 0.046, C.smoothstep(0.36, 0.43, p.z))
            widths.append(w)

        parts.append(C.build_strap(
            f'Harness_ShoulderBelt_{tag}', pts, nrms, widths=widths, thick=0.0028,
            role='belt', coll=coll, uv_mode='belt'
        ))

        # Aluminum adjuster on mid-upper chest (z ~ 0.315)
        adj_idx = min(range(len(pts)), key=lambda i: abs(pts[i].z - 0.315))
        t_dir = (pts[min(len(pts) - 1, adj_idx + 1)] - pts[max(0, adj_idx - 1)]).normalized()
        parts.append(_build_belt_adjuster(
            f'Harness_Adjuster_{tag}', pts[adj_idx] + nrms[adj_idx] * 0.001,
            t_dir, nrms[adj_idx], width=0.060, coll=coll
        ))

        # Short pull-loop strap hanging below adjuster
        p_pull_0 = pts[adj_idx] + t_dir * 0.016 + nrms[adj_idx] * 0.0055
        p_pull_1 = p_pull_0 + t_dir * 0.030 + nrms[adj_idx] * 0.0030
        parts.append(C.build_strap(
            f'Harness_PullLoop_{tag}', [p_pull_0, p_pull_1], [nrms[adj_idx], nrms[adj_idx]],
            widths=0.018, thick=0.0020, role='belt', coll=coll, uv_mode='belt'
        ))

        # FIA belt homologation label quad stitched on upper chest strap (z ~ 0.268)
        tag_idx = min(range(len(pts)), key=lambda i: abs(pts[i].z - 0.268))
        pt_t = pts[tag_idx] + nrms[tag_idx] * 0.0025
        tt_dir = (pts[min(len(pts) - 1, tag_idx + 1)] - pts[max(0, tag_idx - 1)]).normalized()
        lat_t = nrms[tag_idx].cross(tt_dir).normalized()
        parts.append(C.add_decal_quad(
            f'Decal_Belt_{tag}', pt_t, lat_t, -tt_dir, 0.036, 0.018, coll=coll
        ))

    # 3. Lap belts (L and R): emerge from tub side anchor slots -> wrap smoothly over seated hips -> side latches
    y_bk = torso_front_y(buckle_z, 0.0)
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        raw_lap = [
            Vector((sgn * 0.198, max(0.22, y_bk - 0.14), buckle_z + 0.005)),
            Vector((sgn * 0.168, max(0.26, y_bk - 0.08), buckle_z + 0.003)),
            Vector((sgn * 0.125, torso_front_y(buckle_z, sgn * 0.125) + 0.006, buckle_z + 0.002)),
            Vector((sgn * 0.078, torso_front_y(buckle_z, sgn * 0.078) + 0.006, buckle_z + 0.002)),
            buckle_pos + Vector((sgn * 0.046, 0.006, 0.002)),
        ]
        pts = C.catmull_rom_centripetal(raw_lap, 18)
        nrms = []
        for p in pts:
            s_lat = C.clamp(abs(p.x) / 0.195, 0.0, 1.0)
            nv = Vector((sgn * 0.78 * (s_lat ** 1.4), 0.88, -0.25)).normalized()
            nrms.append(nv)
        parts.append(C.build_strap(
            f'Harness_LapBelt_{tag}', pts, nrms, widths=0.050, thick=0.0028,
            role='belt', coll=coll, uv_mode='belt'
        ))

    # 4. Sub / crotch straps (L and R): rise from floor anchor between thighs -> bottom of buckle
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        raw_sub = [
            Vector((sgn * 0.034, max(0.20, y_bk - 0.12), buckle_z + 0.115)),
            Vector((sgn * 0.030, max(0.24, y_bk - 0.06), buckle_z + 0.088)),
            Vector((sgn * 0.025, torso_front_y(buckle_z + 0.058, sgn * 0.025) + 0.005, buckle_z + 0.062)),
            buckle_pos + Vector((sgn * 0.019, 0.004, 0.043)),
        ]
        pts = C.catmull_rom_centripetal(raw_sub, 14)
        nrms = [Vector((sgn * 0.08, 0.88, 0.46)).normalized() for _ in pts]
        parts.append(C.build_strap(
            f'Harness_SubStrap_{tag}', pts, nrms, widths=0.044, thick=0.0026,
            role='belt', coll=coll, uv_mode='belt'
        ))

    return parts


def build_hans_and_harness(hans_anchors=None, coll=None, body_ob=None):
    """Build complete HANS device + tethers + 6-point FIA harness conforming to seated body_ob."""
    coll = coll or f1.collection('driver')
    set_body_surface(body_ob)
    hans_parts = _build_hans_device(hans_anchors or {}, coll)
    harness_parts = _build_six_point_harness(coll)

    # Separate decal tags (so driver.js can remap their UV to labels.texture cleanly!)
    decal_objs = [o for o in harness_parts if o.name.startswith('Decal_')]
    harness_geo_parts = [o for o in harness_parts if not o.name.startswith('Decal_')]

    hans_ob = C.join_objects(hans_parts, 'HANS_Device', coll=coll)
    harness_ob = C.join_objects(harness_geo_parts, 'Harness_6Pt', coll=coll)
    set_body_surface(None)
    return [hans_ob, harness_ob] + decal_objs
