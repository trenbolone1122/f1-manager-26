"""Mathematical spline, cross-section, and quad-topology helpers for the 2026 F1 car body.

All input/output coordinates are in the car frame:
  +X = left, +Y = up, +Z = forward, origin on ground at mid-wheelbase.
Conversion to Blender coordinates uses f1.V(x, y, z).
"""
import math
import bpy
import bmesh
from mathutils import Vector
import f1


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else (hi if v > hi else v)


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0 if x < edge0 else 1.0
    t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def smootherstep(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0 if x < edge0 else 1.0
    t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def eval_pchip(xs, ys, x):
    """Monotone cubic Hermite (Fritsch-Carlson / PCHIP) interpolation.

    Produces C1-smooth curves with zero overshoot between control stations,
    preventing wavy specular highlights on painted bodywork.
    `xs` may be strictly increasing or strictly decreasing.
    """
    n = len(xs)
    if n == 1:
        return ys[0]
    if xs[0] > xs[-1]:
        xs = list(reversed(xs))
        ys = list(reversed(ys))
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]

    # Compute secants and monotone tangents
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0] = d[0]
    m[-1] = d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0.0:
            m[i] = 0.0
        else:
            w1 = 2.0 * h[i] + h[i - 1]
            w2 = h[i] + 2.0 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    # Endpoint slope limiting
    if n >= 3:
        m0 = ((2.0 * h[0] + h[1]) * d[0] - h[0] * d[1]) / (h[0] + h[1])
        if m0 * d[0] <= 0.0:
            m0 = 0.0
        elif d[0] * d[1] <= 0.0 and abs(m0) > 3.0 * abs(d[0]):
            m0 = 3.0 * d[0]
        m[0] = m0

        mn = ((2.0 * h[-1] + h[-2]) * d[-1] - h[-1] * d[-2]) / (h[-1] + h[-2])
        if mn * d[-1] <= 0.0:
            mn = 0.0
        elif d[-1] * d[-2] <= 0.0 and abs(mn) > 3.0 * abs(d[-1]):
            mn = 3.0 * d[-1]
        m[-1] = mn

    # Find interval
    lo, hi = 0, n - 2
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if xs[mid] <= x:
            lo = mid
        else:
            hi = mid - 1
    i = lo
    t = (x - xs[i]) / h[i]
    t2 = t * t
    t3 = t2 * t
    h00 = 2.0 * t3 - 3.0 * t2 + 1.0
    h10 = t3 - 2.0 * t2 + t
    h01 = -2.0 * t3 + 3.0 * t2
    h11 = t3 - t2
    return h00 * ys[i] + h10 * h[i] * m[i] + h01 * ys[i + 1] + h11 * h[i] * m[i + 1]


class Curve1D:
    """Reusable monotone cubic curve from [(x, y), ...] stations."""
    def __init__(self, pts):
        pts = sorted(pts, key=lambda p: p[0])
        self.xs = [float(p[0]) for p in pts]
        self.ys = [float(p[1]) for p in pts]
        n = len(self.xs)
        self.h = [self.xs[i + 1] - self.xs[i] for i in range(n - 1)]
        d = [(self.ys[i + 1] - self.ys[i]) / self.h[i] for i in range(n - 1)]
        m = [0.0] * n
        m[0] = d[0]
        m[-1] = d[-1]
        for i in range(1, n - 1):
            if d[i - 1] * d[i] <= 0.0:
                m[i] = 0.0
            else:
                w1 = 2.0 * self.h[i] + self.h[i - 1]
                w2 = self.h[i] + 2.0 * self.h[i - 1]
                m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
        if n >= 3:
            m0 = ((2.0 * self.h[0] + self.h[1]) * d[0] - self.h[0] * d[1]) / (self.h[0] + self.h[1])
            if m0 * d[0] <= 0.0:
                m0 = 0.0
            elif d[0] * d[1] <= 0.0 and abs(m0) > 3.0 * abs(d[0]):
                m0 = 3.0 * d[0]
            m[0] = m0

            mn = ((2.0 * self.h[-1] + self.h[-2]) * d[-1] - self.h[-1] * d[-2]) / (self.h[-1] + self.h[-2])
            if mn * d[-1] <= 0.0:
                mn = 0.0
            elif d[-1] * d[-2] <= 0.0 and abs(mn) > 3.0 * abs(d[-1]):
                mn = 3.0 * d[-1]
            m[-1] = mn
        self.m = m

    def __call__(self, x):
        if x <= self.xs[0]:
            return self.ys[0]
        if x >= self.xs[-1]:
            return self.ys[-1]
        lo, hi = 0, len(self.xs) - 2
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if self.xs[mid] <= x:
                lo = mid
            else:
                hi = mid - 1
        i = lo
        h = self.h[i]
        t = (x - self.xs[i]) / h
        t2 = t * t
        t3 = t2 * t
        return ((2.0 * t3 - 3.0 * t2 + 1.0) * self.ys[i]
                + (t3 - 2.0 * t2 + t) * h * self.m[i]
                + (-2.0 * t3 + 3.0 * t2) * self.ys[i + 1]
                + (t3 - t2) * h * self.m[i + 1])


def superellipse_pt(a, b, theta, p=2.0):
    """Point on a superellipse (|x/a|^p + |y/b|^p = 1)."""
    c = math.cos(theta)
    s = math.sin(theta)
    sc = 1.0 if c >= 0 else -1.0
    ss = 1.0 if s >= 0 else -1.0
    e = 2.0 / p
    return sc * a * (abs(c) ** e), ss * b * (abs(s) ** e)


def linspace(a, b, n):
    if n <= 1:
        return [a]
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def get_crease_layer(bm):
    layer = bm.edges.layers.float.get("crease_edge")
    if layer is None:
        layer = bm.edges.layers.float.new("crease_edge")
    return layer


def add_vert_car(bm, pt):
    return bm.verts.new(f1.V(pt[0], pt[1], pt[2]))


def loft_grid(bm, rings, closed_u=False, closed_v=False,
              crease_u_edges=None, crease_v_edges=None,
              seam_u_edges=None, seam_v_edges=None,
              cap_start=False, cap_end=False):
    """Build a structured quad grid from a 2D list of car-frame points rings[v][u].

    Returns (vert_grid, faces).
    crease_u_edges: dict mapping u_index -> crease float along longitudinal edge u
    crease_v_edges: dict mapping v_index -> crease float along ring v
    seam_u_edges: set of u_indices to mark UV seam along longitudinal edges
    seam_v_edges: set of v_indices to mark UV seam along ring edges
    """
    nv = len(rings)
    nu = len(rings[0])
    vgrid = [[add_vert_car(bm, p) for p in ring] for ring in rings]
    faces = []
    v_max = nv if closed_v else nv - 1
    u_max = nu if closed_u else nu - 1

    for iv in range(v_max):
        iv2 = (iv + 1) % nv
        for iu in range(u_max):
            iu2 = (iu + 1) % nu
            v00 = vgrid[iv][iu]
            v10 = vgrid[iv][iu2]
            v11 = vgrid[iv2][iu2]
            v01 = vgrid[iv2][iu]
            if len({v00, v10, v11, v01}) == 4:
                try:
                    faces.append(bm.faces.new((v00, v10, v11, v01)))
                except ValueError:
                    pass

    if cap_start and closed_u and nu >= 3:
        try:
            faces.append(bm.faces.new(list(reversed(vgrid[0]))))
        except ValueError:
            pass
    if cap_end and closed_u and nu >= 3:
        try:
            faces.append(bm.faces.new(list(vgrid[-1])))
        except ValueError:
            pass

    bm.edges.ensure_lookup_table()
    cl = get_crease_layer(bm)

    if crease_u_edges:
        for iu, val in crease_u_edges.items():
            iu = iu % nu
            for iv in range(v_max):
                iv2 = (iv + 1) % nv
                e = bm.edges.get((vgrid[iv][iu], vgrid[iv2][iu]))
                if e is not None:
                    e[cl] = max(e[cl], float(val))

    if crease_v_edges:
        for iv, val in crease_v_edges.items():
            iv = iv % nv
            for iu in range(u_max):
                iu2 = (iu + 1) % nu
                e = bm.edges.get((vgrid[iv][iu], vgrid[iv][iu2]))
                if e is not None:
                    e[cl] = max(e[cl], float(val))

    if seam_u_edges:
        for iu in seam_u_edges:
            iu = iu % nu
            for iv in range(v_max):
                iv2 = (iv + 1) % nv
                e = bm.edges.get((vgrid[iv][iu], vgrid[iv2][iu]))
                if e is not None:
                    e.seam = True

    if seam_v_edges:
        for iv in seam_v_edges:
            iv = iv % nv
            for iu in range(u_max):
                iu2 = (iu + 1) % nu
                e = bm.edges.get((vgrid[iv][iu], vgrid[iv][iu2]))
                if e is not None:
                    e.seam = True

    return vgrid, faces


def mirror_bmesh_x(bm, merge_dist=1e-4):
    """Mirror existing geometry in `bm` across X = 0 (car-frame & Blender X = 0) and weld centreline.

    Preserves edge creases and UV seams on mirrored copies, and recalculates consistent normals.
    """
    cl = get_crease_layer(bm)
    orig_verts = list(bm.verts)
    orig_edges = list(bm.edges)
    orig_faces = list(bm.faces)

    vmap = {}
    for v in orig_verts:
        if abs(v.co.x) <= merge_dist:
            v.co.x = 0.0
            vmap[v] = v
        else:
            nv = bm.verts.new((-v.co.x, v.co.y, v.co.z))
            vmap[v] = nv

    for f in orig_faces:
        mverts = [vmap[v] for v in reversed(f.verts)]
        if len(set(mverts)) == len(mverts):
            try:
                nf = bm.faces.new(mverts)
                nf.smooth = f.smooth
                nf.material_index = f.material_index
            except ValueError:
                pass

    bm.edges.ensure_lookup_table()
    for e in orig_edges:
        v0, v1 = vmap[e.verts[0]], vmap[e.verts[1]]
        if v0 is v1:
            continue
        me = bm.edges.get((v0, v1))
        if me is not None:
            me[cl] = e[cl]
            me.seam = e.seam
            me.smooth = e.smooth

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge_dist)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def mirror_pts_x(pts):
    """Return mirrored car-frame points across x = 0."""
    return [(-p[0], p[1], p[2]) for p in pts]


def add_extruded_plate(bm, outline_pts, thickness_vec, bevel_crease=0.85,
                       both_sides=False, cap_front=True, cap_back=True):
    """Extrude a closed 3D polyline outline along thickness_vec into a solid quad-strip plate.

    outline_pts: list of (x, y, z) forming a closed polygon loop.
    thickness_vec: (dx, dy, dz) offset in car frame.
    """
    n = len(outline_pts)
    if both_sides:
        p0 = [(p[0] - 0.5 * thickness_vec[0], p[1] - 0.5 * thickness_vec[1], p[2] - 0.5 * thickness_vec[2]) for p in outline_pts]
        p1 = [(p[0] + 0.5 * thickness_vec[0], p[1] + 0.5 * thickness_vec[1], p[2] + 0.5 * thickness_vec[2]) for p in outline_pts]
    else:
        p0 = list(outline_pts)
        p1 = [(p[0] + thickness_vec[0], p[1] + thickness_vec[1], p[2] + thickness_vec[2]) for p in outline_pts]

    v0 = [add_vert_car(bm, p) for p in p0]
    v1 = [add_vert_car(bm, p) for p in p1]
    cl = get_crease_layer(bm)

    for i in range(n):
        i2 = (i + 1) % n
        try:
            bm.faces.new((v0[i], v0[i2], v1[i2], v1[i]))
        except ValueError:
            pass

    if cap_front:
        try:
            bm.faces.new(list(reversed(v0)))
        except ValueError:
            pass
    if cap_back:
        try:
            bm.faces.new(list(v1))
        except ValueError:
            pass

    if bevel_crease > 0.0:
        bm.edges.ensure_lookup_table()
        for i in range(n):
            i2 = (i + 1) % n
            for a, b in ((v0[i], v0[i2]), (v1[i], v1[i2])):
                e = bm.edges.get((a, b))
                if e is not None:
                    e[cl] = max(e[cl], bevel_crease)
    return v0, v1


def add_box_car(bm, x0, x1, y0, y1, z0, z1, crease=0.85, subdiv_x=1, subdiv_y=1, subdiv_z=1):
    """Add an axis-aligned box in car frame with optional subdivisions and creases."""
    xs = linspace(x0, x1, subdiv_x + 1)
    ys = linspace(y0, y1, subdiv_y + 1)
    zs = linspace(z0, z1, subdiv_z + 1)
    # Build via 8 corners or simple cube when subdiv=1
    if subdiv_x == 1 and subdiv_y == 1 and subdiv_z == 1:
        pts = [
            (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
            (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1),
        ]
        vs = [add_vert_car(bm, p) for p in pts]
        fidx = [
            (0, 3, 2, 1), (4, 5, 6, 7),
            (0, 1, 5, 4), (2, 3, 7, 6),
            (0, 4, 7, 3), (1, 2, 6, 5),
        ]
        cl = get_crease_layer(bm)
        for fi in fidx:
            bm.faces.new([vs[i] for i in fi])
        bm.edges.ensure_lookup_table()
        if crease > 0.0:
            for v in vs:
                for e in v.link_edges:
                    e[cl] = max(e[cl], crease)
        return vs

    # Subdivided box using surface rings along z
    rings = []
    for z in zs:
        ring = []
        for x in xs[:-1]:
            ring.append((x, y0, z))
        for y in ys[:-1]:
            ring.append((x1, y, z))
        for x in reversed(xs[1:]):
            ring.append((x, y1, z))
        for y in reversed(ys[1:]):
            ring.append((x0, y, z))
        rings.append(ring)
    vgrid, _ = loft_grid(bm, rings, closed_u=True, closed_v=False,
                         crease_v_edges={0: crease, len(rings) - 1: crease} if crease > 0 else None,
                         cap_start=True, cap_end=True)
    return vgrid


def add_tube_car(bm, spine_pts, radii, n_seg=24, cap_start=False, cap_end=False,
                 crease_ends=0.85, wall_thickness=0.0):
    """Build a smooth cylindrical/elliptical tube along car-frame spine_pts.

    radii: float, (rx, ry), or list of float/(rx, ry) per spine point.
    If wall_thickness > 0, makes a hollow open tube with rolled/crisp ends.
    """
    n = len(spine_pts)
    pts = [Vector(p) for p in spine_pts]
    if isinstance(radii, (int, float)):
        rlist = [(float(radii), float(radii))] * n
    elif isinstance(radii, tuple) and len(radii) == 2 and isinstance(radii[0], (int, float)):
        rlist = [(float(radii[0]), float(radii[1]))] * n
    else:
        rlist = [(r, r) if isinstance(r, (int, float)) else (float(r[0]), float(r[1])) for r in radii]

    # Parallel-transport frames along spine
    frames = []
    for i in range(n):
        if i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        up_ref = Vector((0.0, 1.0, 0.0)) if abs(t.y) < 0.95 else Vector((1.0, 0.0, 0.0))
        right = t.cross(up_ref).normalized()
        up = right.cross(t).normalized()
        frames.append((pts[i], right, up, t))

    def make_rings(offset_r=0.0):
        rings = []
        for (c, right, up, _), (rx, ry) in zip(frames, rlist):
            rrx = max(0.001, rx + offset_r)
            rry = max(0.001, ry + offset_r)
            ring = []
            for k in range(n_seg):
                ang = 2.0 * math.pi * k / n_seg
                p = c + right * (rrx * math.cos(ang)) + up * (rry * math.sin(ang))
                ring.append((p.x, p.y, p.z))
            rings.append(ring)
        return rings

    outer_rings = make_rings(0.0)
    if wall_thickness <= 0.0:
        cv = {0: crease_ends, n - 1: crease_ends} if crease_ends > 0 else None
        return loft_grid(bm, outer_rings, closed_u=True, closed_v=False,
                         crease_v_edges=cv, cap_start=cap_start, cap_end=cap_end)

    inner_rings = make_rings(-wall_thickness)
    # Build closed loop: outer start -> outer end -> inner end -> inner start
    all_rings = outer_rings + list(reversed(inner_rings))
    cv = {
        0: crease_ends,
        n - 1: crease_ends,
        n: crease_ends,
        2 * n - 1: crease_ends,
    } if crease_ends > 0 else None
    return loft_grid(bm, all_rings, closed_u=True, closed_v=True, crease_v_edges=cv)


def bmesh_to_object(name, bm, parent=None, coll=None, smooth=True,
                    subsurf_levels=0, role=None):
    """Convert a BMesh into a Blender mesh object with optional subsurf and material."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = smooth
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    if parent is not None:
        ob.parent = parent
    if subsurf_levels > 0:
        m = f1.subsurf(ob, levels=subsurf_levels)
        m.boundary_smooth = 'PRESERVE_CORNERS'
    if role is not None:
        f1.assign(ob, role)
    return ob
