# Shared geometry, curve, UV, and material helpers for the F1 driver and cockpit interior.
# Car frame everywhere: +X = car's left, +Y = up, +Z = forward (metres).
# Blender frame via f1.V(x, y, z) = (x, -z, y).
import os, sys, math
import bpy, bmesh
from mathutils import Vector, Matrix

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
import f1

S = f1.SPEC
WHEEL_POS = Vector(S['steering_wheel_centre'])
WHEEL_TILT = float(S['steering_wheel_tilt'])  # +0.22 rad around +X (top leans forward/+Z)


def clamp(v, a, b):
    return a if v < a else b if v > b else v


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(a, b, v):
    if abs(b - a) < 1e-12:
        return 0.0 if v < a else 1.0
    t = clamp((v - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def v3(p):
    return p if isinstance(p, Vector) else Vector((p[0], p[1], p[2]))


def wheel_to_car(pt, angle=0.0):
    """Transform a point (x, y, z) from wheel frame (+x left, +y up face, -z toward driver)
    into car frame (+X left, +Y up, +Z forward) matching js/drive/cockpit/index.js:
    steer.rotation.order = 'XZY'; steer.rotation.x = WHEEL_TILT; steer.rotation.z = -angle.
    """
    x, y, z = pt[0], pt[1], pt[2]
    # 1. Rotation around Z by -angle
    ca, sa = math.cos(-angle), math.sin(-angle)
    x1 = x * ca - y * sa
    y1 = x * sa + y * ca
    z1 = z
    # 2. Rotation around X by +WHEEL_TILT
    ct, st = math.cos(WHEEL_TILT), math.sin(WHEEL_TILT)
    x2 = x1
    y2 = y1 * ct - z1 * st
    z2 = y1 * st + z1 * ct
    return Vector((WHEEL_POS.x + x2, WHEEL_POS.y + y2, WHEEL_POS.z + z2))


def wheel_dir_to_car(vec, angle=0.0):
    """Transform a direction vector from wheel frame into car frame."""
    p0 = wheel_to_car((0.0, 0.0, 0.0), angle)
    p1 = wheel_to_car(vec, angle)
    return p1 - p0


def car_to_wheel(pt, angle=0.0):
    """Inverse of wheel_to_car: car frame -> wheel frame."""
    dx = pt[0] - WHEEL_POS.x
    dy = pt[1] - WHEEL_POS.y
    dz = pt[2] - WHEEL_POS.z
    ct, st = math.cos(-WHEEL_TILT), math.sin(-WHEEL_TILT)
    x1 = dx
    y1 = dy * ct - dz * st
    z1 = dy * st + dz * ct
    ca, sa = math.cos(angle), math.sin(angle)
    return Vector((x1 * ca - y1 * sa, x1 * sa + y1 * ca, z1))


# ---------------------------------------------------------------------------------------------------------
# Centripetal Catmull-Rom spline (matches Three.js CatmullRomCurve3(..., false, 'centripetal'))
# ---------------------------------------------------------------------------------------------------------
def catmull_rom_centripetal(pts, num_samples=44):
    """Sample a centripetal Catmull-Rom spline through Vector3 points (open curve)."""
    P = [v3(p) for p in pts]
    n = len(P)
    if n < 2:
        return P[:]
    # Phantom endpoints matching Three.js CatmullRomCurve3
    p_first = P[0] + (P[0] - P[1])
    p_last = P[-1] + (P[-1] - P[-2])
    ext = [p_first] + P + [p_last]

    def eval_seg(p0, p1, p2, p3, u):
        def dt(a, b):
            d = (b - a).length_squared
            return max(1e-6, d ** 0.25)
        t0 = 0.0
        t1 = t0 + dt(p0, p1)
        t2 = t1 + dt(p1, p2)
        t3 = t2 + dt(p2, p3)
        t = lerp(t1, t2, u)
        A1 = ((t1 - t) / (t1 - t0)) * p0 + ((t - t0) / (t1 - t0)) * p1
        A2 = ((t2 - t) / (t2 - t1)) * p1 + ((t - t1) / (t2 - t1)) * p2
        A3 = ((t3 - t) / (t3 - t2)) * p2 + ((t - t2) / (t3 - t2)) * p3
        B1 = ((t2 - t) / (t2 - t0)) * A1 + ((t - t0) / (t2 - t0)) * A2
        B2 = ((t3 - t) / (t3 - t1)) * A2 + ((t - t1) / (t3 - t1)) * A3
        return ((t2 - t) / (t2 - t1)) * B1 + ((t - t1) / (t2 - t1)) * B2

    # First oversample to arc-length parameterize (matches Three.js getPoints)
    dense = []
    segs = n - 1
    per = 12
    for i in range(segs):
        for j in range(per):
            dense.append(eval_seg(ext[i], ext[i + 1], ext[i + 2], ext[i + 3], j / per))
    dense.append(P[-1].copy())
    cum = [0.0]
    for i in range(1, len(dense)):
        cum.append(cum[-1] + (dense[i] - dense[i - 1]).length)
    total = cum[-1] or 1.0
    out = []
    idx = 0
    for k in range(num_samples + 1):
        target = total * k / num_samples
        while idx < len(cum) - 2 and cum[idx + 1] < target:
            idx += 1
        dlen = max(1e-9, cum[idx + 1] - cum[idx])
        f = clamp((target - cum[idx]) / dlen, 0.0, 1.0)
        out.append(dense[idx].lerp(dense[idx + 1], f))
    return out


# Exact grip geometry constants from js/drive/cockpit/wheel.js
GRIP_PTS_L = [
    (0.096, 0.071, -0.0015),
    (0.117, 0.0795, -0.0015),
    (0.1335, 0.066, -0.0015),
    (0.1405, 0.034, -0.0015),
    (0.1415, -0.006, -0.0015),
    (0.139, -0.046, -0.0015),
    (0.1285, -0.080, -0.0015),
    (0.107, -0.0935, -0.0015),
    (0.088, -0.081, -0.0015),
    (0.078, -0.064, -0.0015),
]


def grip_curve(sgn=1, samples=60):
    pts = [Vector((p[0] * sgn, p[1], p[2])) for p in GRIP_PTS_L]
    return catmull_rom_centripetal(pts, samples)


def grip_radius(t):
    """Exact grip cross-section radii (rz_along_z, rx_in_xy) matching wheel.js lines 122-127."""
    end = smoothstep(0.0, 1.0, min(t, 1.0 - t) / 0.12)
    hold = smoothstep(0.0, 1.0, (t - 0.22) / 0.1) * smoothstep(0.0, 1.0, (0.78 - t) / 0.1)
    fingers = hold * 0.0007 * math.cos((t - 0.5) * math.pi * 2.0 * 5.2)
    return (lerp(0.0118, 0.0172, end) + fingers, lerp(0.0108, 0.0138, end) + fingers * 0.6)


def grip_at_y(y_target, sgn=1):
    """Return (center_wheel, rz, rx, tangent_xy) on the grip's outer vertical bar near y_target."""
    curve = grip_curve(sgn, 120)
    best_i = 0
    best_d = 1e9
    # Outer vertical hold region is t in [0.20, 0.80]
    i0 = int(0.18 * len(curve))
    i1 = int(0.82 * len(curve))
    for i in range(i0, i1 + 1):
        d = abs(curve[i].y - y_target)
        if d < best_d:
            best_d = d
            best_i = i
    t = best_i / (len(curve) - 1)
    rz, rx = grip_radius(t)
    c = curve[best_i]
    tang = (curve[min(len(curve) - 1, best_i + 1)] - curve[max(0, best_i - 1)]).normalized()
    return c, rz, rx, tang


# ---------------------------------------------------------------------------------------------------------
# Materials with rich Cycles review shaders (preserving exact glTF role names!)
# ---------------------------------------------------------------------------------------------------------
EXTRA_ROLES = {
    'glove_palm': ((0.014, 0.014, 0.016), 0.0, 0.62, 0.0, 0.0),
    'suede':      ((0.024, 0.024, 0.028), 0.0, 0.92, 0.0, 0.0),
}


def ensure_role_material(role, name=None, **over):
    """Get or create a role-named material (compatible with f1.ROLES + extra cockpit roles)
    with subtle procedural micro-texture in Blender for photoreal Cycles review renders.
    """
    mname = name or role
    m = bpy.data.materials.get(mname)
    if m:
        return m
    if role in f1.ROLES:
        m = f1.material(role, name=mname, **over)
    else:
        base, met, rough, coat, coat_r = EXTRA_ROLES.get(role, ((0.2, 0.2, 0.2), 0.0, 0.5, 0.0, 0.0))
        m = bpy.data.materials.new(mname)
        m.use_nodes = True
        p = m.node_tree.nodes.get('Principled BSDF')
        p.inputs['Base Color'].default_value = (*over.get('color', base), 1.0)
        p.inputs['Metallic'].default_value = over.get('metallic', met)
        p.inputs['Roughness'].default_value = over.get('roughness', rough)
        for key, val in (('Coat Weight', over.get('coat', coat)), ('Coat Roughness', over.get('coat_roughness', coat_r))):
            if key in p.inputs:
                p.inputs[key].default_value = val
        m['role'] = role

    # Add subtle procedural micro-bump in Cycles only (doesn't affect glTF material name)
    nt = m.node_tree
    p = nt.nodes.get('Principled BSDF')
    if p and not p.inputs['Normal'].is_linked:
        bump_cfg = {
            'suit': (650.0, 0.14, 0.0012),
            'suit_b': (650.0, 0.14, 0.0012),
            'glove': (850.0, 0.16, 0.0010),
            'glove_palm': (520.0, 0.22, 0.0014),
            'belt': (420.0, 0.24, 0.0015),
            'foam': (380.0, 0.20, 0.0018),
            'suede': (1100.0, 0.15, 0.0008),
            'carbon': (480.0, 0.09, 0.0007),
            'carbon_matte': (480.0, 0.14, 0.0010),
            'rubber': (400.0, 0.12, 0.0009),
        }.get(mname)
        if bump_cfg:
            scale, strength, dist = bump_cfg
            tc = nt.nodes.new('ShaderNodeTexCoord')
            noise = nt.nodes.new('ShaderNodeTexNoise')
            noise.inputs['Scale'].default_value = scale
            noise.inputs['Detail'].default_value = 6.0
            bump = nt.nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = strength
            bump.inputs['Distance'].default_value = dist
            nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])
            nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
            nt.links.new(bump.outputs['Normal'], p.inputs['Normal'])
    return m


def assign_role(ob, role, name=None, **over):
    ob.data.materials.clear()
    ob.data.materials.append(ensure_role_material(role, name, **over))
    return ob


# ---------------------------------------------------------------------------------------------------------
# Clean quad-mesh lofting & tubular builders with real-world metre UVs
# ---------------------------------------------------------------------------------------------------------
def build_loft(name, rings_car, role, mat_name=None, closed_u=True, closed_v=False,
               cap_a=False, cap_b=False, coll=None, uv_mode='metres', uv_scale=(1.0, 1.0),
               smooth=True, reverse_winding=False):
    """Build a Blender mesh object from rings of car-frame 3D points [(x,y,z), ...].
    UV0 is written in metres along (u = ring arc length, v = loft arc length) by default,
    or u in [0..1] when uv_mode == 'belt' (for webbing materials!).
    """
    nr = len(rings_car)
    nu = len(rings_car[0])
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    # Compute arc lengths in car frame
    cen = []
    for r in rings_car:
        c = Vector((0.0, 0.0, 0.0))
        for p in r:
            c += v3(p)
        cen.append(c / nu)

    v_coords = [0.0]
    for i in range(1, nr):
        d = (cen[i] - cen[i - 1]).length
        if d < 1e-5:
            d = sum((v3(rings_car[i][j]) - v3(rings_car[i - 1][j])).length for j in range(nu)) / nu
        v_coords.append(v_coords[-1] + d)

    u_coords = []
    for i in range(nr):
        row = [0.0]
        count = nu if closed_u else nu - 1
        for j in range(1, count + 1):
            p0 = v3(rings_car[i][j - 1])
            p1 = v3(rings_car[i][j % nu])
            row.append(row[-1] + (p1 - p0).length)
        u_coords.append(row)

    # Create Blender vertices
    grid = []
    for i in range(nr):
        row_v = []
        for j in range(nu):
            row_v.append(bm.verts.new(f1.V(*rings_car[i][j])))
        grid.append(row_v)
    bm.verts.ensure_lookup_table()

    v_end = nr if closed_v else nr - 1
    u_end = nu if closed_u else nu - 1

    for i in range(v_end):
        i2 = (i + 1) % nr
        v0 = v_coords[i] * uv_scale[1]
        v1 = (v_coords[i2] if i2 > i else v_coords[i] + (cen[0] - cen[-1]).length) * uv_scale[1]
        tot_u0 = u_coords[i][-1] or 1.0
        tot_u1 = u_coords[i2][-1] or 1.0
        for j in range(u_end):
            j2 = (j + 1) % nu
            verts = [grid[i][j], grid[i][j2], grid[i2][j2], grid[i2][j]]
            if reverse_winding:
                verts = list(reversed(verts))
            try:
                f = bm.faces.new(verts)
            except ValueError:
                continue
            f.smooth = smooth
            u00 = u_coords[i][j] / tot_u0 if uv_mode == 'belt' else u_coords[i][j] * uv_scale[0]
            u01 = u_coords[i][j + 1] / tot_u0 if uv_mode == 'belt' else u_coords[i][j + 1] * uv_scale[0]
            u10 = u_coords[i2][j] / tot_u1 if uv_mode == 'belt' else u_coords[i2][j] * uv_scale[0]
            u11 = u_coords[i2][j + 1] / tot_u1 if uv_mode == 'belt' else u_coords[i2][j + 1] * uv_scale[0]
            uvs = [(u00, v0), (u01, v0), (u11, v1), (u10, v1)]
            if reverse_winding:
                uvs = list(reversed(uvs))
            for lp, uv in zip(f.loops, uvs):
                lp[uv_layer].uv = uv

    def make_cap(ri, rev):
        c_car = cen[ri]
        cv = bm.verts.new(f1.V(*c_car))
        # Local planar axes for cap UVs
        r0 = v3(rings_car[ri][0]) - c_car
        ax = r0.normalized() if r0.length > 1e-6 else Vector((1, 0, 0))
        r1 = v3(rings_car[ri][max(1, nu // 4)]) - c_car
        nrm = ax.cross(r1)
        if nrm.length < 1e-6:
            nrm = Vector((0, 1, 0))
        else:
            nrm.normalize()
        ay = nrm.cross(ax).normalized()
        for j in range(nu):
            j2 = (j + 1) % nu
            vs = [cv, grid[ri][j2], grid[ri][j]] if rev else [cv, grid[ri][j], grid[ri][j2]]
            try:
                f = bm.faces.new(vs)
            except ValueError:
                continue
            f.smooth = smooth
            for lp in f.loops:
                p_c = Vector(f1.to_car(lp.vert.co)) - c_car
                lp[uv_layer].uv = (p_c.dot(ax) * uv_scale[0], p_c.dot(ay) * uv_scale[1])

    if closed_u and not closed_v:
        if cap_a:
            make_cap(0, not reverse_winding)
        if cap_b:
            make_cap(nr - 1, reverse_winding)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    assign_role(ob, role, mat_name)
    return ob


def build_tube(name, points_car, rad_fn, seg=16, role='rubber', mat_name=None,
               ref=(0, 1, 0), cap_a=True, cap_b=True, coll=None, uv_mode='metres',
               round_a=False, round_b=False, dome_steps=3):
    """Sweep an elliptical/circular cross-section along car-frame 3D points using parallel transport."""
    pts = [v3(p) for p in points_car]
    n = len(pts)
    T, N, B = [], [], []
    for k in range(n):
        a = pts[max(0, k - 1)]
        b = pts[min(n - 1, k + 1)]
        t = (b - a)
        T.append(t.normalized() if t.length > 1e-9 else Vector((0, 0, 1)))
    rvec = v3(ref)
    nrm = rvec - T[0] * rvec.dot(T[0])
    if nrm.length < 1e-6:
        nrm = Vector((1, 0, 0)) - T[0] * T[0].x
    if nrm.length < 1e-6:
        nrm = Vector((0, 0, 1)) - T[0] * T[0].z
    nrm.normalize()
    for k in range(n):
        if k > 0:
            nrm = nrm - T[k] * nrm.dot(T[k])
            if nrm.length < 1e-8:
                nrm = N[-1].copy()
            nrm.normalize()
        N.append(nrm.copy())
        B.append(T[k].cross(nrm).normalized())

    def get_r(t):
        r = rad_fn(t) if callable(rad_fn) else rad_fn
        return r if isinstance(r, (tuple, list)) else (r, r)

    def make_ring(k, sc=1.0, off=0.0):
        t = k / max(1, n - 1)
        rn, rb = get_r(t)
        c = pts[k] + T[k] * off
        ring = []
        for j in range(seg):
            a = j / seg * math.tau
            ring.append(c + N[k] * (math.cos(a) * rn * sc) + B[k] * (math.sin(a) * rb * sc))
        return ring

    rings = []
    if round_a:
        rn, rb = get_r(0.0)
        rm = min(rn, rb)
        for j in range(dome_steps, 0, -1):
            a = j / dome_steps * (math.pi * 0.5)
            rings.append(make_ring(0, max(0.06, math.cos(a)), -rm * math.sin(a)))
    for k in range(n):
        rings.append(make_ring(k, 1.0, 0.0))
    if round_b:
        rn, rb = get_r(1.0)
        rm = min(rn, rb)
        for j in range(1, dome_steps + 1):
            a = j / dome_steps * (math.pi * 0.5)
            rings.append(make_ring(n - 1, max(0.06, math.cos(a)), rm * math.sin(a)))

    return build_loft(name, rings, role, mat_name=mat_name, closed_u=True,
                      cap_a=(cap_a or round_a), cap_b=(cap_b or round_b),
                      coll=coll, uv_mode=uv_mode)


def build_strap(name, centerline_car, normals_car, widths, thick=0.0024,
                role='belt', mat_name=None, coll=None, uv_mode='belt'):
    """Build a flat-rounded harness strap following centerline_car with outward surface normals_car.
    UV0 has u in 0..1 across strap width and v in metres along strap length (matching mats.belt!).
    """
    n = len(centerline_car)
    pts = [v3(p) for p in centerline_car]
    nrms = [v3(nv).normalized() for nv in normals_car]
    rings = []
    # 8-point rounded-rectangle cross section around each station
    prof = [
        (-0.50,  0.30), (-0.42,  0.50), (0.00,  0.52), ( 0.42,  0.50),
        ( 0.50,  0.30), ( 0.50, -0.30), (0.42, -0.50), (-0.42, -0.50), (-0.50, -0.30)
    ]
    # Better: 10-pt symmetrical loop so top face spans u=0..1 cleanly!
    # Wait: for mats.belt webbing, u=0..1 spans across the visible top width!
    # Let's build top, edges, and bottom cleanly in a BMesh with exact belt UVs!
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    # Cross section: 10 points going across top (-0.5..+0.5), down right edge, across bottom, up left edge
    sec_u = [0.0, 0.04, 0.25, 0.50, 0.75, 0.96, 1.0, 0.96, 0.50, 0.04]
    sec_xy = [
        (-0.50,  0.00), (-0.46,  0.48), (-0.25,  0.52), ( 0.00,  0.53), ( 0.25,  0.52),
        ( 0.46,  0.48), ( 0.50,  0.00), ( 0.46, -0.48), ( 0.00, -0.50), (-0.46, -0.48),
    ]
    nu = len(sec_xy)
    grid = []
    v_len = [0.0]
    for i in range(n):
        if i > 0:
            v_len.append(v_len[-1] + (pts[i] - pts[i - 1]).length)
        a = pts[max(0, i - 1)]
        b = pts[min(n - 1, i + 1)]
        tang = (b - a).normalized()
        nv = nrms[i]
        # Lateral axis perpendicular to tangent and outward normal
        lat = nv.cross(tang)
        if lat.length < 1e-6:
            lat = Vector((1, 0, 0))
        else:
            lat.normalize()
        nv2 = tang.cross(lat).normalized()
        w = widths[i] if isinstance(widths, (list, tuple)) else widths
        row = []
        for sx, sy in sec_xy:
            p = pts[i] + lat * (sx * w) + nv2 * (sy * thick)
            row.append(bm.verts.new(f1.V(*p)))
        grid.append(row)

    for i in range(n - 1):
        v0, v1 = v_len[i], v_len[i + 1]
        for j in range(nu):
            j2 = (j + 1) % nu
            f = bm.faces.new([grid[i][j], grid[i][j2], grid[i + 1][j2], grid[i + 1][j]])
            f.smooth = True
            u0 = sec_u[j]
            u1 = sec_u[j2]
            if j == nu - 1:
                u1 = 0.0
            for lp, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                lp[uv_layer].uv = uv

    # End caps
    for ri in (0, n - 1):
        try:
            f = bm.faces.new(grid[ri] if ri == n - 1 else list(reversed(grid[ri])))
            f.smooth = False
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, v_len[ri])
        except ValueError:
            pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    assign_role(ob, role, mat_name)
    return ob


def box_uv_metres(ob, scale=1.0):
    """Assign clean tri-planar/box UVs in real-world metres to a mesh object."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for lp in f.loops:
            x, y, z = f1.to_car(lp.vert.co)
            if ay >= ax and ay >= az:
                lp[uv_layer].uv = (x * scale, z * scale)
            elif ax >= ay and ax >= az:
                lp[uv_layer].uv = (z * scale, y * scale)
            else:
                lp[uv_layer].uv = (x * scale, y * scale)
    bm.to_mesh(me)
    bm.free()
    me.update()


def add_decal_quad(name, center_car, right_car, up_car, w, h, coll=None):
    """Create a single upright quad with UV0 in [0..1] x [0..1] and role 'decal'."""
    c = v3(center_car)
    r = v3(right_car).normalized() * (w * 0.5)
    u = v3(up_car).normalized() * (h * 0.5)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')
    v0 = bm.verts.new(f1.V(*(c - r - u)))
    v1 = bm.verts.new(f1.V(*(c + r - u)))
    v2 = bm.verts.new(f1.V(*(c + r + u)))
    v3v = bm.verts.new(f1.V(*(c - r + u)))
    f = bm.faces.new([v0, v1, v2, v3v])
    f.smooth = False
    for lp, uv in zip(f.loops, [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]):
        lp[uv_layer].uv = uv
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    assign_role(ob, 'decal')
    return ob


def join_objects(objs, name, coll=None):
    """Apply non-armature modifiers and join a list of mesh objects into one object."""
    objs = [o for o in objs if o is not None and o.type == 'MESH']
    if not objs:
        return None
    for o in objs:
        bpy.context.view_layer.objects.active = o
        for m in list(o.modifiers):
            if m.type != 'ARMATURE':
                try:
                    bpy.ops.object.modifier_apply(modifier=m.name)
                except Exception as e:
                    print('[driver] modifier apply warning:', o.name, m.name, e)
                    o.modifiers.remove(m)
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    res = bpy.context.active_object
    res.name = name
    if coll and res.name not in coll.objects:
        f1.link(res, coll)
    return res
