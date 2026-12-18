"""
Precision CAD-style BMesh geometry, UV-in-metres, and PBR material helpers
for the F1 steering wheel and cockpit controls (Blender 5.x).

Wheel frame (and car frame): +X = driver's left, +Y = up, +Z = forward (away from driver).
Blender vector conversion: W(x, y, z) = Vector((x, -z, y)) == f1.V(x, y, z).
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix


def W(x, y, z):
    """Wheel/car frame point -> Blender vector (x, -z, y)."""
    return Vector((x, -z, y))


def W_dir(x, y, z):
    return Vector((x, -z, y))


def clamp(v, a, b):
    return a if v < a else b if v > b else v


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(a, b, v):
    if abs(b - a) < 1e-12:
        return 0.0 if v < a else 1.0
    t = clamp((v - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# -------------------------------------------------------------------------
# 2D Contour Helpers (filleted polygons & rounded rectangles)
# -------------------------------------------------------------------------
def fillet_2d(pts, radius, segs=4):
    """Round every corner of a closed 2D polygon [(x, y), ...].
    radius may be a float or a list of per-vertex floats.
    """
    n = len(pts)
    radii = [radius] * n if isinstance(radius, (int, float)) else list(radius)
    out = []
    for i in range(n):
        p_prev = Vector(pts[(i - 1) % n])
        p_curr = Vector(pts[i])
        p_next = Vector(pts[(i + 1) % n])
        r = radii[i]
        v1 = p_prev - p_curr
        v2 = p_next - p_curr
        l1 = v1.length
        l2 = v2.length
        if r <= 1e-7 or l1 < 1e-7 or l2 < 1e-7:
            out.append((p_curr.x, p_curr.y))
            continue
        u1 = v1 / l1
        u2 = v2 / l2
        dot = clamp(u1.dot(u2), -0.9999, 0.9999)
        ang = math.acos(dot)
        if ang < 1e-4 or abs(math.pi - ang) < 1e-4:
            out.append((p_curr.x, p_curr.y))
            continue
        tan_half = math.tan(ang / 2.0)
        d = min(r / tan_half, l1 * 0.45, l2 * 0.45)
        r_eff = d * tan_half
        t1 = p_curr + u1 * d
        t2 = p_curr + u2 * d
        bis = (u1 + u2)
        if bis.length < 1e-7:
            out.append((p_curr.x, p_curr.y))
            continue
        bis.normalize()
        dist_c = r_eff / math.sin(ang / 2.0)
        c = p_curr + bis * dist_c
        a1 = math.atan2(t1.y - c.y, t1.x - c.x)
        a2 = math.atan2(t2.y - c.y, t2.x - c.x)
        da = a2 - a1
        while da > math.pi:
            da -= 2.0 * math.pi
        while da < -math.pi:
            da += 2.0 * math.pi
        for s in range(segs + 1):
            a = a1 + da * (s / segs)
            out.append((c.x + math.cos(a) * r_eff, c.y + math.sin(a) * r_eff))
    # Deduplicate consecutive near-identical vertices
    clean = []
    for p in out:
        if not clean or math.hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 1e-6:
            clean.append(p)
    if len(clean) > 2 and math.hypot(clean[0][0] - clean[-1][0], clean[0][1] - clean[-1][1]) <= 1e-6:
        clean.pop()
    return clean


def rounded_rect_2d(w, h, r, segs=5, cx=0.0, cy=0.0):
    hw, hh = w * 0.5, h * 0.5
    r = min(r, hw * 0.95, hh * 0.95)
    pts = [(cx - hw, cy - hh), (cx + hw, cy - hh), (cx + hw, cy + hh), (cx - hw, cy + hh)]
    return fillet_2d(pts, r, segs=segs)


def mirror_half_2d(half_pts):
    """Mirror a right-to-top (+X >= 0) open contour into a closed symmetric 2D loop.
    half_pts starts at (0, y_bot) and ends at (0, y_top) with x >= 0.
    """
    pos = list(half_pts)
    neg = [(-x, y) for (x, y) in reversed(half_pts[1:-1])]
    return pos + neg


# -------------------------------------------------------------------------
# UV Assignment (in real-world metres for procedural game shaders)
# -------------------------------------------------------------------------
def apply_box_uv_metres(bm, scale=1.0, rot_deg=0.0):
    """Triplanar box-projection UVs in metres directly on a BMesh (Blender coordinates)."""
    uv_layer = bm.loops.layers.uv.verify()
    ca = math.cos(math.radians(rot_deg))
    sa = math.sin(math.radians(rot_deg))
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for lp in f.loops:
            co = lp.vert.co
            if ay >= ax and ay >= az:
                # Front/back face (Blender Y = -Z_wheel) -> project onto (X, Z_bl = Y_wheel)
                u, v = co.x, co.z
            elif ax >= ay and ax >= az:
                # Side face -> project onto (Y_bl, Z_bl)
                u, v = co.y, co.z
            else:
                # Top/bottom face -> project onto (X, Y_bl)
                u, v = co.x, co.y
            ru = (u * ca - v * sa) * scale
            rv = (u * sa + v * ca) * scale
            lp[uv_layer].uv = (ru, rv)


def apply_cyl_uv_metres(bm, center_bl=Vector((0, 0, 0)), axis='Y', radius=0.015):
    """Cylindrical UVs in metres around a given Blender axis ('X', 'Y', or 'Z')."""
    uv_layer = bm.loops.layers.uv.verify()
    circ = max(1e-4, 2.0 * math.pi * radius)
    for f in bm.faces:
        # Check seam wrap across face
        us = []
        vs = []
        for lp in f.loops:
            p = lp.vert.co - center_bl
            if axis == 'Y':
                ang = math.atan2(p.z, p.x)
                axial = p.y
            elif axis == 'X':
                ang = math.atan2(p.z, p.y)
                axial = p.x
            else:
                ang = math.atan2(p.y, p.x)
                axial = p.z
            us.append((ang / (2.0 * math.pi) + 0.5) * circ)
            vs.append(axial)
        if max(us) - min(us) > circ * 0.5:
            us = [u + circ if u < circ * 0.5 else u for u in us]
        for lp, u, v in zip(f.loops, us, vs):
            lp[uv_layer].uv = (u, v)


# -------------------------------------------------------------------------
# BMesh Builders (all take wheel/car-frame coordinates and transform via W())
# -------------------------------------------------------------------------
def finish_mesh(name, bm, material, coll=None, smooth=True, origin_w=None, weighted_normal=True):
    """Convert BMesh into a Blender object, optionally placing its origin at origin_w (wheel frame)."""
    # Only recalculate normals on connected solid manifolds; never touch standalone open quads (decals/screen/glass)
    manifold_faces = [f for f in bm.faces if any(len(e.link_faces) > 1 for e in f.edges)]
    if manifold_faces:
        bmesh.ops.recalc_face_normals(bm, faces=manifold_faces)
    if origin_w is not None:
        orig_bl = W(*origin_w)
        for v in bm.verts:
            v.co -= orig_bl
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    ob = bpy.data.objects.new(name, me)
    if origin_w is not None:
        ob.location = W(*origin_w)
    (coll or bpy.context.scene.collection).objects.link(ob)
    if material is not None:
        if isinstance(material, (list, tuple)):
            for m in material:
                ob.data.materials.append(m)
        else:
            ob.data.materials.append(material)
    if weighted_normal and smooth:
        wn = ob.modifiers.new('wnorm', 'WEIGHTED_NORMAL')
        wn.weight = 60
        wn.keep_sharp = True
    return ob


def extrude_bevelled_slab(name, outline_2d, z_front, z_back,
                          bevel_front=0.0022, bevel_back=0.0018, segs=3,
                          mat=None, coll=None, uv_scale=1.0, uv_rot=0.0,
                          origin_w=None, hole_2d=None, z_offset_fn=None):
    """Build a smoothly bevelled 3D slab from a 2D wheel-frame XY contour between z_front and z_back.
    z_front < z_back (z_front is closer to the driver, -Z).
    If hole_2d is provided (e.g. display pocket cutout), creates a clean perimeter frame around the hole!
    """
    bm = bmesh.new()
    # Ensure consistent CCW orientation in XY
    area = 0.0
    for i in range(len(outline_2d)):
        x0, y0 = outline_2d[i]
        x1, y1 = outline_2d[(i + 1) % len(outline_2d)]
        area += x0 * y1 - x1 * y0
    pts = list(outline_2d) if area > 0 else list(reversed(outline_2d))

    # Build multi-ring bevelled cross-section directly so there are zero boolean/bevel spikes!
    # Profile parameters along thickness: (inset, z)
    def inset_loop(loop, dist):
        if abs(dist) < 1e-8:
            return list(loop)
        n = len(loop)
        res = []
        for i in range(n):
            p0 = Vector(loop[(i - 1) % n])
            p1 = Vector(loop[i])
            p2 = Vector(loop[(i + 1) % n])
            e1 = (p1 - p0)
            e2 = (p2 - p1)
            if e1.length > 1e-9:
                e1.normalize()
            if e2.length > 1e-9:
                e2.normalize()
            # Inward normals for CCW loop: (-ey, ex)
            n1 = Vector((-e1.y, e1.x))
            n2 = Vector((-e2.y, e2.x))
            n_avg = n1 + n2
            if n_avg.length < 1e-7:
                n_avg = n1
            else:
                n_avg.normalize()
            cos_h = max(0.35, n_avg.dot(n1))
            p_in = p1 + n_avg * (dist / cos_h)
            res.append((p_in.x, p_in.y))
        return res

    # Build ring stations from front face to back face
    stations = []
    bf = max(0.0, min(bevel_front, (z_back - z_front) * 0.45))
    bb = max(0.0, min(bevel_back, (z_back - z_front) * 0.45))

    if bf > 1e-6:
        for s in range(segs + 1):
            a = (math.pi * 0.5) * (s / segs)
            inset = bf * (1.0 - math.sin(a))
            dz = bf * (1.0 - math.cos(a))
            stations.append((inset, z_front + dz))
    else:
        stations.append((0.0, z_front))

    if bb > 1e-6:
        for s in range(segs + 1):
            a = (math.pi * 0.5) * (s / segs)
            inset = bb * (1.0 - math.cos(a))
            dz = bb * math.sin(a)
            stations.append((inset, z_back - bb + dz))
    else:
        stations.append((0.0, z_back))

    rings = []
    for inset, z_val in stations:
        lp = inset_loop(pts, inset)
        ring_v = []
        for (x, y) in lp:
            dz_extra = z_offset_fn(x, y, z_val) if z_offset_fn else 0.0
            ring_v.append(bm.verts.new(W(x, y, z_val + dz_extra)))
        rings.append(ring_v)

    n = len(pts)
    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    if hole_2d is None:
        # Cap front and back cleanly with an inset buffer loop for flat shading
        f_inner = inset_loop(pts, bf + 0.0012)
        b_inner = inset_loop(pts, bb + 0.0012)
        # Only add inner cap loop if polygon is large enough
        if len(pts) >= 4:
            # Simple fan/ngon cap directly on front & back bevel rims
            bm.faces.new(list(reversed(rings[0])))
            bm.faces.new(list(rings[-1]))
    else:
        # Build matching inner bevelled hole and bridge front/back rims with quad strips
        h_area = 0.0
        for i in range(len(hole_2d)):
            x0, y0 = hole_2d[i]
            x1, y1 = hole_2d[(i + 1) % len(hole_2d)]
            h_area += x0 * y1 - x1 * y0
        h_pts = list(hole_2d) if h_area > 0 else list(reversed(hole_2d))
        # Resample hole_2d or directly bridge using earclip/delaunay?
        # Even cleaner: require same vertex count or use bmesh.ops.triangle_fill / bridge_loops!
        h_rings = []
        for inset, z_val in stations:
            lp = inset_loop(h_pts, -inset * 0.65)  # outward bevel around hole
            rv = [bm.verts.new(W(x, y, z_val)) for (x, y) in lp]
            h_rings.append(rv)
        hn = len(h_pts)
        for r_idx in range(len(h_rings) - 1):
            r0 = h_rings[r_idx]
            r1 = h_rings[r_idx + 1]
            for i in range(hn):
                j = (i + 1) % hn
                bm.faces.new((r0[j], r0[i], r1[i], r1[j]))
        # Bridge front outer loop to front hole loop (same count or general bridge_loops)
        edges_f = []
        for i in range(n):
            e = bm.edges.get((rings[0][i], rings[0][(i + 1) % n]))
            if e:
                edges_f.append(e)
        for i in range(hn):
            e = bm.edges.get((h_rings[0][i], h_rings[0][(i + 1) % hn]))
            if e:
                edges_f.append(e)
        bmesh.ops.bridge_loops(bm, edges=edges_f)

        edges_b = []
        for i in range(n):
            e = bm.edges.get((rings[-1][i], rings[-1][(i + 1) % n]))
            if e:
                edges_b.append(e)
        for i in range(hn):
            e = bm.edges.get((h_rings[-1][i], h_rings[-1][(i + 1) % hn]))
            if e:
                edges_b.append(e)
        bmesh.ops.bridge_loops(bm, edges=edges_b)

    apply_box_uv_metres(bm, scale=uv_scale, rot_deg=uv_rot)
    return finish_mesh(name, bm, mat, coll=coll, smooth=True, origin_w=origin_w)


def lathe_z_bm(bm, profile_rz, segs=36, cx=0.0, cy=0.0, z0=0.0,
               rot_mat=None, cap_start=True, cap_end=True, mat_idx=0,
               flutes=0, flute_amp=0.0, flute_range=None):
    """Add a revolved solid around the wheel Z axis into bm.
    profile_rz = [(r, z_local), ...]. Optional axial flutes for machined knurling!
    flute_range = (z_min, z_max) where flutes apply.
    """
    rings = []
    eff_segs = segs if flutes == 0 else max(segs, flutes * 4)
    for (r, zl) in profile_rz:
        in_flute = (flutes > 0 and flute_amp > 0 and
                    (flute_range is None or (flute_range[0] <= zl <= flute_range[1])))
        if r <= 1e-6:
            p = Vector((0.0, 0.0, zl))
            if rot_mat is not None:
                p = rot_mat @ p
            v = bm.verts.new(W(cx + p.x, cy + p.y, z0 + p.z))
            rings.append([v])
            continue
        ring = []
        for k in range(eff_segs):
            a = 2.0 * math.pi * k / eff_segs
            rk = r
            if in_flute:
                # Crisp chamfered flute profile
                w = math.cos(flutes * a)
                rk = r + flute_amp * (1.0 if w > 0.25 else (-1.0 if w < -0.25 else w / 0.25))
            p = Vector((math.cos(a) * rk, math.sin(a) * rk, zl))
            if rot_mat is not None:
                p = rot_mat @ p
            ring.append(bm.verts.new(W(cx + p.x, cy + p.y, z0 + p.z)))
        rings.append(ring)

    for idx in range(len(rings) - 1):
        r0, r1 = rings[idx], rings[idx + 1]
        if len(r0) == 1 and len(r1) > 1:
            c = r0[0]
            for k in range(eff_segs):
                f = bm.faces.new((c, r1[k], r1[(k + 1) % eff_segs]))
                f.material_index = mat_idx
        elif len(r1) == 1 and len(r0) > 1:
            c = r1[0]
            for k in range(eff_segs):
                f = bm.faces.new((r0[k], c, r0[(k + 1) % eff_segs]))
                f.material_index = mat_idx
        elif len(r0) > 1 and len(r1) > 1:
            for k in range(eff_segs):
                k2 = (k + 1) % eff_segs
                f = bm.faces.new((r0[k], r1[k], r1[k2], r0[k2]))
                f.material_index = mat_idx

    if cap_start and len(rings[0]) > 2:
        f = bm.faces.new(list(reversed(rings[0])))
        f.material_index = mat_idx
    if cap_end and len(rings[-1]) > 2:
        f = bm.faces.new(list(rings[-1]))
        f.material_index = mat_idx


def add_rounded_box_bm(bm, sx, sy, sz, bevel_r=0.0015, segs=2,
                       cx=0.0, cy=0.0, cz=0.0, rx=0.0, ry=0.0, rz=0.0, mat_idx=0):
    """Add a bevelled box in wheel frame into bm."""
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.scale(tmp, vec=(sx, sy, sz), verts=tmp.verts)
    if bevel_r > 1e-6:
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=min(bevel_r, min(sx, sy, sz) * 0.42),
                        segments=segs, profile=0.5, affect='EDGES', clamp_overlap=True)
    rot = Matrix.Rotation(rz, 3, 'Z') @ Matrix.Rotation(ry, 3, 'Y') @ Matrix.Rotation(rx, 3, 'X')
    vmap = {}
    for v in tmp.verts:
        p = rot @ v.co
        vmap[v] = bm.verts.new(W(cx + p.x, cy + p.y, cz + p.z))
    for f in tmp.faces:
        nf = bm.faces.new([vmap[v] for v in f.verts])
        nf.material_index = mat_idx
    tmp.free()


def add_torx_bolt_bm(bm, cx, cy, z_surf, r_head=0.0021, h_head=0.0011,
                     dir_z=-1.0, mat_idx=0, segs=18):
    """Add a realistic countersunk/button-head titanium Torx fastener seated at z_surf.
    dir_z = -1.0 means head faces driver (-Z); +1.0 means head faces forward (+Z, rear of wheel).
    """
    d = dir_z
    # Outer domed button head with a real sunken hex/star socket recess!
    r_soc = r_head * 0.44
    prof = [
        (r_head,       0.0),
        (r_head,       d * h_head * 0.42),
        (r_head * 0.86, d * h_head * 0.85),
        (r_head * 0.62, d * h_head),
        (r_soc * 1.05, d * h_head),
        (r_soc,        d * h_head * 0.88),
        (r_soc * 0.88, d * h_head * 0.20),
        (0.0,          d * h_head * 0.12),
    ]
    lathe_z_bm(bm, prof, segs=segs, cx=cx, cy=cy, z0=z_surf,
               cap_start=False, cap_end=False, mat_idx=mat_idx)


def add_decal_quad_bm(bm, cx, cy, z, w, h, uv_rect, rot_z=0.0,
                      facing='-Z', mat_idx=0, rx=0.0, ry=0.0):
    """Add a single UV-mapped decal quad into bm.
    uv_rect = [u0, v0, u1, v1] in Blender UV space (v1 = top of sprite, v0 = bottom).
    facing='-Z' faces the driver (front of wheel); facing='+Z' faces away (rear of wheel).
    rot_z rotates clockwise as read by the viewer when facing='-Z'.
    """
    uv_layer = bm.loops.layers.uv.verify()
    u0, v0, u1, v1 = uv_rect
    hw, hh = w * 0.5, h * 0.5
    if facing == '-Z':
        # Viewer looks along +Z: driver's left is +X, right is -X, up is +Y
        local_pts = [(+hw, +hh), (+hw, -hh), (-hw, -hh), (-hw, +hh)]
    else:
        # Viewer looks along -Z (from back): viewer's left is -X, right is +X, up is +Y
        local_pts = [(-hw, +hh), (-hw, -hh), (+hw, -hh), (+hw, +hh)]
    uvs = [(u0, v1), (u0, v0), (u1, v0), (u1, v1)]

    rot = Matrix.Rotation(rot_z, 3, 'Z') @ Matrix.Rotation(ry, 3, 'Y') @ Matrix.Rotation(rx, 3, 'X')
    verts = []
    for (lx, ly) in local_pts:
        p = rot @ Vector((lx, ly, 0.0))
        verts.append(bm.verts.new(W(cx + p.x, cy + p.y, z + p.z)))
    f = bm.faces.new(verts)
    f.material_index = mat_idx
    for lp, uv in zip(f.loops, uvs):
        lp[uv_layer].uv = uv
    return f


def catmull_rom_sample(pts, num_samples=48):
    """Centripetal Catmull-Rom spline sampler (matches Three.js CatmullRomCurve3)."""
    P = [Vector(p) for p in pts]
    n = len(P)
    if n < 2:
        return P
    p_first = P[0] + (P[0] - P[1])
    p_last = P[-1] + (P[-1] - P[-2])
    ext = [p_first] + P + [p_last]

    def eval_seg(p0, p1, p2, p3, u):
        def dt(a, b):
            return max(1e-6, (b - a).length_squared ** 0.25)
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

    dense = []
    per = 16
    for i in range(n - 1):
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
        span = cum[idx + 1] - cum[idx]
        f = (target - cum[idx]) / span if span > 1e-9 else 0.0
        out.append(dense[idx].lerp(dense[idx + 1], f))
    return out


# -------------------------------------------------------------------------
# Materials for Cycles Review & Canonical Role Naming for Three.js GLB
# -------------------------------------------------------------------------
def build_materials(wheel_atlas_path=None, cockpit_atlas_path=None):
    """Create every role-named material required by steering_wheel.glb and cockpit_controls.glb.
    In Cycles review renders, procedural weave / grain / clearcoat / alpha decal nodes make the
    renders look photorealistic; in Three.js, wheel.js & controls.js match on exact material names.
    """
    mats = {}

    def mk_pbr(name, base, metal=0.0, rough=0.45, coat=0.0, coat_r=0.06,
               emission=None, alpha=1.0, ior=1.48, transmission=0.0):
        m = bpy.data.materials.get(name)
        if m is not None:
            return m
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        bsdf = nt.nodes.get('Principled BSDF')
        bsdf.inputs['Base Color'].default_value = (*base, 1.0)
        bsdf.inputs['Metallic'].default_value = metal
        bsdf.inputs['Roughness'].default_value = rough
        if 'IOR' in bsdf.inputs:
            bsdf.inputs['IOR'].default_value = ior
        if 'Coat Weight' in bsdf.inputs:
            bsdf.inputs['Coat Weight'].default_value = coat
        if 'Coat Roughness' in bsdf.inputs:
            bsdf.inputs['Coat Roughness'].default_value = coat_r
        if 'Alpha' in bsdf.inputs:
            bsdf.inputs['Alpha'].default_value = alpha
        if transmission > 0 and 'Transmission Weight' in bsdf.inputs:
            bsdf.inputs['Transmission Weight'].default_value = transmission
        if emission is not None and 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = (*emission[:3], 1.0)
            if 'Emission Strength' in bsdf.inputs:
                bsdf.inputs['Emission Strength'].default_value = emission[3] if len(emission) > 3 else 1.0
        mats[name] = m
        return m

    # Lacquered 2x2 twill carbon (fine realistic dark diagonal twill for Cycles review; game swaps 'carbon')
    m_carb = mk_pbr('carbon', (0.010, 0.011, 0.013), metal=0.0, rough=0.30, coat=1.0, coat_r=0.04)
    nt = m_carb.node_tree
    bsdf = nt.nodes['Principled BSDF']
    texc = nt.nodes.new('ShaderNodeTexCoord')
    mapping = nt.nodes.new('ShaderNodeMapping')
    mapping.inputs['Rotation'].default_value = (0.0, 0.0, math.radians(45.0))
    brick = nt.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.5
    brick.inputs['Scale'].default_value = 340.0
    brick.inputs['Brick Width'].default_value = 0.5
    brick.inputs['Row Height'].default_value = 0.25
    brick.inputs['Mortar Size'].default_value = 0.03
    brick.inputs['Mortar Smooth'].default_value = 0.2
    brick.inputs['Color1'].default_value = (0.008, 0.009, 0.011, 1.0)
    brick.inputs['Color2'].default_value = (0.022, 0.024, 0.029, 1.0)
    brick.inputs['Mortar'].default_value = (0.004, 0.004, 0.005, 1.0)
    nt.links.new(texc.outputs['UV'], mapping.inputs['Vector'])
    nt.links.new(mapping.outputs['Vector'], brick.inputs['Vector'])
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.14
    bump.inputs['Distance'].default_value = 0.0004
    nt.links.new(brick.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(brick.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])

    # Dry matte carbon
    mk_pbr('carbon_matte', (0.014, 0.015, 0.017), metal=0.0, rough=0.58, coat=0.08, coat_r=0.25)

    # Moulded silicone / pebble rubber grip (deep motorsport charcoal with fine pebble bump)
    m_rub = mk_pbr('rubber', (0.010, 0.010, 0.012), metal=0.0, rough=0.82, coat=0.0)
    nt = m_rub.node_tree
    bsdf = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.inputs['Scale'].default_value = 1400.0
    bmp = nt.nodes.new('ShaderNodeBump')
    bmp.inputs['Strength'].default_value = 0.24
    bmp.inputs['Distance'].default_value = 0.0006
    nt.links.new(tc.outputs['UV'], vor.inputs['Vector'])
    nt.links.new(vor.outputs['Distance'], bmp.inputs['Height'])
    nt.links.new(bmp.outputs['Normal'], bsdf.inputs['Normal'])

    # Structural polymer / matte bead-blasted plastic
    mk_pbr('plastic', (0.015, 0.016, 0.019), metal=0.0, rough=0.46, coat=0.08, coat_r=0.22)

    # Machined metals
    mk_pbr('metal', (0.48, 0.50, 0.54), metal=1.0, rough=0.28)
    mk_pbr('metal_dark', (0.08, 0.085, 0.095), metal=0.92, rough=0.34)
    mk_pbr('knurl', (0.14, 0.145, 0.16), metal=0.95, rough=0.38)
    mk_pbr('gold', (0.85, 0.62, 0.18), metal=1.0, rough=0.24)
    mk_pbr('anodised_red', (0.68, 0.04, 0.045), metal=0.88, rough=0.26)

    # Display glass (clear glossy anti-reflective cover lens)
    m_glass = mk_pbr('glass', (0.01, 0.012, 0.015), metal=0.0, rough=0.04, coat=1.0, coat_r=0.02, alpha=0.14, ior=1.52)
    m_glass.blend_method = 'BLEND' if hasattr(m_glass, 'blend_method') else 'HASHED'

    # Display active TFT picture surface (in Cycles review: crisp emissive test dash look)
    mk_pbr('screen', (0.01, 0.015, 0.022), metal=0.0, rough=0.22, emission=(0.05, 0.12, 0.18, 0.6))

    # LED lens (game replaces each LED's emissive colour at runtime)
    mk_pbr('led', (0.06, 0.06, 0.07), metal=0.0, rough=0.18, coat=1.0, coat_r=0.03)

    # Per-colour push-button & accent materials (exact canonical names from spec)
    mk_pbr('button_red',    (0.76, 0.04, 0.045), metal=0.0, rough=0.34, coat=0.45, coat_r=0.12)
    mk_pbr('button_green',  (0.04, 0.56, 0.14),  metal=0.0, rough=0.34, coat=0.45, coat_r=0.12)
    mk_pbr('button_blue',   (0.04, 0.24, 0.78),  metal=0.0, rough=0.34, coat=0.45, coat_r=0.12)
    mk_pbr('button_yellow', (0.94, 0.70, 0.015), metal=0.0, rough=0.34, coat=0.45, coat_r=0.12)
    mk_pbr('button_white',  (0.86, 0.88, 0.90),  metal=0.0, rough=0.32, coat=0.45, coat_r=0.12)
    mk_pbr('button_orange', (0.92, 0.26, 0.018), metal=0.0, rough=0.34, coat=0.45, coat_r=0.12)
    mk_pbr('button_purple', (0.36, 0.06, 0.74),  metal=0.0, rough=0.34, coat=0.45, coat_r=0.12)
    mk_pbr('button_black',  (0.018, 0.020, 0.024), metal=0.0, rough=0.36, coat=0.45, coat_r=0.12)

    # Decal materials with crisp RGBA alpha from wheel_print.png / cockpit_print.png
    def mk_decal(name, img_path):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        bsdf = nt.nodes['Principled BSDF']
        bsdf.inputs['Roughness'].default_value = 0.42
        bsdf.inputs['Metallic'].default_value = 0.0
        if 'Coat Weight' in bsdf.inputs:
            bsdf.inputs['Coat Weight'].default_value = 0.35
        if img_path and os.path.exists(img_path):
            tex = nt.nodes.new('ShaderNodeTexImage')
            im = bpy.data.images.load(img_path, check_existing=True)
            im.colorspace_settings.name = 'sRGB'
            tex.image = im
            nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
            nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
        if hasattr(m, 'blend_method'):
            m.blend_method = 'BLEND'
        mats[name] = m
        return m

    mk_decal('decal', wheel_atlas_path)
    if cockpit_atlas_path:
        mk_decal('decal_cockpit', cockpit_atlas_path)

    return mats
