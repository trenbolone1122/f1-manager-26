"""Precision hard-surface geometry helpers in the car frame (+X left, +Y up, +Z forward)."""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix
import f1


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def smootherstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def cubic_bezier(p0, p1, p2, p3, t):
    u = 1.0 - t
    return (
        u * u * u * p0
        + 3.0 * u * u * t * p1
        + 3.0 * u * t * t * p2
        + t * t * t * p3
    )


def eval_polyline(pts, t):
    """Evaluate a piecewise linear or Catmull-Rom curve over tuples/Vectors."""
    n = len(pts)
    if n == 1:
        return Vector(pts[0])
    t = max(0.0, min(1.0, t))
    s = t * (n - 1)
    i = min(int(s), n - 2)
    u = s - i
    p0 = Vector(pts[max(0, i - 1)])
    p1 = Vector(pts[i])
    p2 = Vector(pts[i + 1])
    p3 = Vector(pts[min(n - 1, i + 2)])
    # Catmull-Rom spline
    u2 = u * u
    u3 = u2 * u
    return 0.5 * (
        (2.0 * p1)
        + (-p0 + p2) * u
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3
    )


def airfoil_2d(n_side=20, thickness=0.10, camber=0.06, camber_pos=0.38,
               te_thick=0.0025, chord=0.25, inverted=True):
    """
    Generate a closed, high-downforce motorsport airfoil section in chord-normalized coords.
    Returns list of (s, t, is_upper) going around the perimeter:
      s in [0, 1] from leading edge (0) to trailing edge (1)
      t = vertical offset in chord units (positive = upward in car +Y)
    The trailing edge has real physical thickness `te_thick` (in metres) divided by `chord`,
    with 2 extra vertices closing the blunted trailing edge cleanly (zero pinched normals).
    """
    te_half = max(0.001, 0.5 * te_thick / max(chord, 1e-4))
    sign = -1.0 if inverted else 1.0

    def camber_line(x):
        m = sign * camber
        p = camber_pos
        if x < p:
            yc = m / (p * p) * (2.0 * p * x - x * x)
            dyc = 2.0 * m / (p * p) * (p - x)
        else:
            yc = m / ((1.0 - p) ** 2) * ((1.0 - 2.0 * p) + 2.0 * p * x - x * x)
            dyc = 2.0 * m / ((1.0 - p) ** 2) * (p - x)
        return yc, dyc

    def half_thickness(x):
        # Modified 4-digit thickness distribution terminating cleanly at te_half
        yt = 5.0 * thickness * (
            0.2969 * math.sqrt(max(x, 0.0))
            - 0.1260 * x
            - 0.3516 * x * x
            + 0.2843 * x * x * x
            - 0.1015 * x * x * x * x
        )
        # Blend smoothly so at x=1, yt == te_half
        base_te = 5.0 * thickness * (0.2969 - 0.1260 - 0.3516 + 0.2843 - 0.1015)
        return yt + (te_half - base_te) * (x * x)

    upper = []
    lower = []
    # Cosine spacing concentrates vertices cleanly at leading edge and near trailing edge
    for i in range(n_side + 1):
        beta = math.pi * i / n_side
        x = 0.5 * (1.0 - math.cos(beta))
        yc, dyc = camber_line(x)
        yt = half_thickness(x)
        ang = math.atan(dyc)
        sx = math.sin(ang)
        cx = math.cos(ang)
        xu = x - yt * sx
        yu = yc + yt * cx
        xl = x + yt * sx
        yl = yc - yt * cx
        upper.append((xu, yu))
        lower.append((xl, yl))

    # Build continuous closed loop:
    # Start at upper TE -> go along upper surface to LE (idx 0) -> go along lower surface to lower TE
    # Add 1 midpoint on the blunted TE face for clean chamfered speculars
    ring = []
    # Upper surface from TE (index n_side) down to LE (index 0)
    for i in range(n_side, 0, -1):
        ring.append((upper[i][0], upper[i][1], True))
    # Leading edge point
    ring.append((0.0, 0.0, True))
    # Lower surface from LE+1 up to TE (index n_side)
    for i in range(1, n_side + 1):
        ring.append((lower[i][0], lower[i][1], False))
    # Blunted TE bevel midpoint (slightly aft by 0.25*te_half for rounded 2mm trailing edge)
    te_mid_x = 0.5 * (upper[-1][0] + lower[-1][0]) + 0.35 * te_half
    te_mid_y = 0.5 * (upper[-1][1] + lower[-1][1])
    ring.append((te_mid_x, te_mid_y, False))
    return ring


def airfoil_section_3d(x_span, z_le, y_le, chord, aoa_deg,
                       thickness=0.10, camber=0.06, camber_pos=0.38,
                       te_thick=0.0025, n_side=20, inverted=True,
                       roll_deg=0.0, yaw_deg=0.0):
    """
    Build a 3D car-frame ring of points for an airfoil at span station `x_span`.
    `aoa_deg` > 0 pitches the trailing edge UP (generating downforce).
    `roll_deg` tilts the section in the X-Y plane (for curved wing-to-endplate blends).
    `yaw_deg` sweeps the chord slightly in X-Z.
    Returns (pts_car, upper_flags).
    """
    ring2d = airfoil_2d(
        n_side=n_side, thickness=thickness, camber=camber,
        camber_pos=camber_pos, te_thick=te_thick, chord=chord, inverted=inverted
    )
    aoa = math.radians(aoa_deg)
    ca, sa = math.cos(aoa), math.sin(aoa)
    roll = math.radians(roll_deg)
    cr, sr = math.cos(roll), math.sin(roll)
    yaw = math.radians(yaw_deg)
    cy, sy = math.cos(yaw), math.sin(yaw)

    pts = []
    flags = []
    for s, t, is_up in ring2d:
        # Local airfoil coords: along chord aft is -Z, up is +Y
        # Positive aoa raises TE: dy = +s*sin(aoa) + t*cos(aoa), dz = -s*cos(aoa) + t*sin(aoa)
        lc = s * chord
        lt = t * chord
        dz_local = -lc * ca + lt * sa
        dy_local = lc * sa + lt * ca
        # Optional yaw (around Y) and roll (around Z)
        dx = -dz_local * sy - dy_local * sr
        dy = dy_local * cr
        dz = dz_local * cy
        pts.append((x_span + dx, y_le + dy, z_le + dz))
        flags.append(is_up)
    return pts, flags


def make_mesh_from_bmesh(name, bm, parent=None, coll=None, origin_car=(0.0, 0.0, 0.0),
                         mat_roles=None, smooth=True):
    """
    Convert a bmesh built in car-frame world coords into a Blender object whose
    origin is placed at `origin_car` (with vertices shifted into local space so
    the mesh sits at exact world position while its pivot is `origin_car`).
    """
    ox, oy, oz = origin_car
    ob_loc = f1.V(ox, oy, oz)
    # Transform all car-frame vertices in bm into local Blender coordinates
    for v in bm.verts:
        cx, cy, cz = v.co.x, v.co.y, v.co.z
        v.co = f1.V(cx - ox, cy - oy, cz - oz)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if smooth:
        for f in bm.faces:
            f.smooth = True

    me = bpy.data.meshes.new(name)
    # Assign material slots BEFORE bm.to_mesh(me) so polygon.material_index values are preserved!
    if mat_roles:
        for role in mat_roles:
            me.materials.append(f1.material(role))
    bm.to_mesh(me)
    bm.free()
    me.update()

    ob = bpy.data.objects.new(name, me)
    ob.location = ob_loc
    f1.link(ob, coll)
    if parent:
        ob.parent = parent

    # Ensure UVMap and UVMap_AO exist
    if not me.uv_layers:
        me.uv_layers.new(name='UVMap')
    if len(me.uv_layers) < 2:
        me.uv_layers.new(name='UVMap_AO')
    return ob


def add_loft_to_bmesh(bm, sections, cap_start=True, cap_end=True,
                      face_mat_fn=None, uv_scale_u=1.0, uv_scale_v=1.0,
                      cap_inset=0.002, cap_bulge=0.0015, closed_u=False):
    """
    Loft a sequence of car-frame rings `sections` (N rings x M points) into `bm`
    with clean parametric UV0 coordinates and optional rounded beveled end caps.
    `face_mat_fn(ring_idx, seg_idx)` returns material slot index (default 0).
    """
    uv_layer = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    n_rings = len(sections)
    m = len(sections[0])

    # Precompute cumulative arc lengths along span and around profile for clean UV0
    span_u = [0.0] * n_rings
    for i in range(1, n_rings):
        c0 = sum((Vector(p) for p in sections[i - 1]), Vector()) / m
        c1 = sum((Vector(p) for p in sections[i]), Vector()) / m
        span_u[i] = span_u[i - 1] + (c1 - c0).length

    prof_v = []
    for i in range(n_rings):
        pv = [0.0] * (m + 1)
        ring = sections[i]
        for j in range(1, m + 1):
            p0 = Vector(ring[j - 1])
            p1 = Vector(ring[j % m])
            pv[j] = pv[j - 1] + (p1 - p0).length
        prof_v.append(pv)

    # Create vertices in car-frame coords (converted later by make_mesh_from_bmesh)
    grid = []
    for i in range(n_rings):
        row = [bm.verts.new(Vector(p)) for p in sections[i]]
        grid.append(row)

    ring_pairs = [(i, i + 1) for i in range(n_rings - 1)]
    if closed_u:
        ring_pairs.append((n_rings - 1, 0))

    for i0, i1 in ring_pairs:
        u0 = span_u[i0] * uv_scale_u
        u1 = (span_u[i1] if i1 > i0 else span_u[-1] + (span_u[1] - span_u[0])) * uv_scale_u
        for j in range(m):
            jn = (j + 1) % m
            v00 = grid[i0][j]
            v10 = grid[i1][j]
            v11 = grid[i1][jn]
            v01 = grid[i0][jn]
            try:
                face = bm.faces.new((v00, v10, v11, v01))
            except ValueError:
                continue
            if face_mat_fn:
                face.material_index = face_mat_fn(i0, j)
            va0 = prof_v[i0][j] * uv_scale_v
            va1 = prof_v[i0][j + 1] * uv_scale_v
            vb0 = prof_v[i1][j] * uv_scale_v
            vb1 = prof_v[i1][j + 1] * uv_scale_v
            uvs = ((u0, va0), (u1, vb0), (u1, vb1), (u0, va1))
            for loop, uv in zip(face.loops, uvs):
                loop[uv_layer].uv = uv

    def _cap_ring(ring_verts, neighbor_verts, mat_idx, flip=False):
        n = len(ring_verts)
        center = sum((v.co for v in ring_verts), Vector()) / n
        ncenter = sum((v.co for v in neighbor_verts), Vector()) / n
        out_dir = (center - ncenter)
        if out_dir.length < 1e-6:
            out_dir = Vector((1.0, 0.0, 0.0))
        else:
            out_dir.normalize()

        # First bevel ring slightly inset & pushed out for smooth rounded edge catchlight
        inset_ring = []
        for v in ring_verts:
            to_c = center - v.co
            dist = to_c.length
            step = min(cap_inset, dist * 0.45)
            p = v.co + (to_c.normalized() * step if dist > 1e-6 else Vector()) + out_dir * cap_bulge
            inset_ring.append(bm.verts.new(p))

        # Inner ring close to center (or pair-stitching for thin airfoils)
        c_vert = bm.verts.new(center + out_dir * (cap_bulge * 1.4))

        for j in range(n):
            jn = (j + 1) % n
            quad = (ring_verts[j], inset_ring[j], inset_ring[jn], ring_verts[jn])
            if flip:
                quad = tuple(reversed(quad))
            try:
                f1_cap = bm.faces.new(quad)
                f1_cap.material_index = mat_idx
                for lp in f1_cap.loops:
                    lp[uv_layer].uv = (0.5, 0.5)
            except ValueError:
                pass

            tri = (inset_ring[j], c_vert, inset_ring[jn])
            if flip:
                tri = tuple(reversed(tri))
            try:
                f2_cap = bm.faces.new(tri)
                f2_cap.material_index = mat_idx
                for lp in f2_cap.loops:
                    lp[uv_layer].uv = (0.5, 0.5)
            except ValueError:
                pass

    if not closed_u and cap_start and n_rings >= 2:
        m_start = face_mat_fn(0, m - 1) if face_mat_fn else 0
        _cap_ring(grid[0], grid[1], m_start, flip=False)
    if not closed_u and cap_end and n_rings >= 2:
        m_end = face_mat_fn(n_rings - 1, m - 1) if face_mat_fn else 0
        _cap_ring(grid[-1], grid[-2], m_end, flip=True)


def add_sculpted_plate_to_bmesh(bm, outline_uv, thickness_fn, pos_fn,
                                bevel_w=0.002, mat_outer=0, mat_inner=1, mat_edge=1,
                                uv_scale=1.5):
    """
    Build a smooth, thick, beveled curved plate (endplate, diveplane, footplate, deflector).
    - `outline_uv`: closed CCW loop of 2D (u, v) points defining the plate silhouette.
    - `pos_fn(u, v, w)` returns car-frame (x, y, z) where w in [-1, +1] across thickness
      (+1 = outer/top painted face, -1 = inner/bottom carbon face).
    - `thickness_fn(u, v)` returns local full thickness in metres.
    Adds crisp 2-ring beveled perimeter + clean subdivided interior grid or fan so shading
    on curved plates is silky smooth with zero flat-ngon pinching!
    """
    uv_layer = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    n = len(outline_uv)
    # Compute 2D centroid for clean inset bevel rings
    cu = sum(p[0] for p in outline_uv) / n
    cv = sum(p[1] for p in outline_uv) / n

    # Build 4 profile rings around the perimeter:
    # r_in_inner  (inset on w=-1 face)
    # r_in_edge   (perimeter at w=-0.65)
    # r_mid_edge  (perimeter at w=0.0, pushed slightly outward in (u,v) for crisp rounded edge)
    # r_out_edge  (perimeter at w=+0.65)
    # r_out_inner (inset on w=+1 face)
    def inset_uv(u, v, dist):
        du, dv = cu - u, cv - v
        L = math.hypot(du, dv)
        if L < 1e-6:
            return (u, v)
        d = min(dist, L * 0.35)
        return (u + du / L * d, v + dv / L * d)

    def outset_uv(u, v, dist):
        du, dv = u - cu, v - cv
        L = math.hypot(du, dv)
        if L < 1e-6:
            return (u, v)
        return (u + du / L * dist, v + dv / L * dist)

    # Estimate scale of uv to world for bevel inset
    p_c = Vector(pos_fn(cu, cv, 0.0))
    p_u = Vector(pos_fn(cu + 0.01, cv, 0.0))
    p_v = Vector(pos_fn(cu, cv + 0.01, 0.0))
    uv_to_m = 0.5 * ((p_u - p_c).length + (p_v - p_c).length) / 0.01
    bevel_uv = bevel_w / max(uv_to_m, 1e-4)

    rings = []
    # 7 rings for smooth multi-segment bevel + subtle curved interior ring
    specs = [
        ('inner_mid', -1.0, 0.50, False),
        ('inner_in', -1.0, 1.0, True),    # inset by bevel_uv
        ('inner_ed', -0.68, 0.0, False),
        ('mid_ed',    0.0, -0.35, False), # tiny outset for rounded edge
        ('outer_ed',  0.68, 0.0, False),
        ('outer_in',  1.0, 1.0, True),
        ('outer_mid', 1.0, 0.50, False),
    ]

    for tag, w_val, factor, is_bevel in specs:
        row = []
        for u, v in outline_uv:
            if is_bevel:
                uu, vv = inset_uv(u, v, bevel_uv * 1.15)
            elif factor > 0.0:
                uu = lerp(u, cu, factor)
                vv = lerp(v, cv, factor)
            elif factor < 0.0:
                uu, vv = outset_uv(u, v, bevel_uv * abs(factor))
            else:
                uu, vv = u, v
            t = thickness_fn(uu, vv)
            p = pos_fn(uu, vv, w_val * 0.5 * t)
            row.append((bm.verts.new(Vector(p)), uu, vv))
        rings.append((tag, row))

    # Stitch adjacent rings
    def stitch(r0, r1, mat_idx):
        for j in range(n):
            jn = (j + 1) % n
            v00, u00, w00 = r0[j]
            v10, u10, w10 = r1[j]
            v11, u11, w11 = r1[jn]
            v01, u01, w01 = r0[jn]
            try:
                f = bm.faces.new((v00, v10, v11, v01))
                f.material_index = mat_idx
                for lp, (uu, vv) in zip(f.loops, ((u00, w00), (u10, w10), (u11, w11), (u01, w01))):
                    lp[uv_layer].uv = (uu * uv_scale, vv * uv_scale)
            except ValueError:
                pass

    stitch(rings[0][1], rings[1][1], mat_inner)
    stitch(rings[1][1], rings[2][1], mat_inner)
    stitch(rings[2][1], rings[3][1], mat_edge)
    stitch(rings[3][1], rings[4][1], mat_edge)
    stitch(rings[4][1], rings[5][1], mat_outer)
    stitch(rings[5][1], rings[6][1], mat_outer)

    # Cap centers smoothly on inner and outer faces
    t_c = thickness_fn(cu, cv)
    v_ci = bm.verts.new(Vector(pos_fn(cu, cv, -0.5 * t_c)))
    v_co = bm.verts.new(Vector(pos_fn(cu, cv, +0.5 * t_c)))

    r_in = rings[0][1]
    r_out = rings[6][1]
    for j in range(n):
        jn = (j + 1) % n
        try:
            fi = bm.faces.new((v_ci, r_in[j][0], r_in[jn][0]))
            fi.material_index = mat_inner
            for lp, (uu, vv) in zip(fi.loops, ((cu, cv), (r_in[j][1], r_in[j][2]), (r_in[jn][1], r_in[jn][2]))):
                lp[uv_layer].uv = (uu * uv_scale, vv * uv_scale)
        except ValueError:
            pass
        try:
            fo = bm.faces.new((v_co, r_out[jn][0], r_out[j][0]))
            fo.material_index = mat_outer
            for lp, (uu, vv) in zip(fo.loops, ((cu, cv), (r_out[jn][1], r_out[jn][2]), (r_out[j][1], r_out[j][2]))):
                lp[uv_layer].uv = (uu * uv_scale, vv * uv_scale)
        except ValueError:
            pass


def add_structured_plate_to_bmesh(bm, nu, nv, pos_fn, thickness_fn,
                                  mat_outer=0, mat_inner=1, mat_edge=1,
                                  edge_bevel=0.025, uv_scale=1.5):
    """
    Build a curved thick plate as a clean structured quad grid over (u, v) in [0, 1]^2
    with crisp rounded/beveled perimeter edges. Eliminates center-fan shading artifacts
    on strongly curved endplates and wake deflectors.
    `pos_fn(u, v, w_off)` -> (x, y, z) car frame, w_off > 0 = outer (+), w_off < 0 = inner (-).
    """
    uv_layer = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')

    # Build u and v parameter samples with tight edge bevel rows near 0 and 1
    def _samples(n, bev):
        # 0.0, bev, interior..., 1-bev, 1.0
        inner = [bev + (1.0 - 2.0 * bev) * (i / max(1, n - 3)) for i in range(n - 2)]
        return [0.0] + inner + [1.0]

    us = _samples(max(5, nu), edge_bevel)
    vs = _samples(max(5, nv), edge_bevel)
    Nu, Nv = len(us), len(vs)

    # Outer & inner grids: slightly chamfered at perimeter indices (0 or N-1)
    out_grid = [[None] * Nv for _ in range(Nu)]
    in_grid = [[None] * Nv for _ in range(Nu)]
    for i, u in enumerate(us):
        on_u_edge = (i == 0 or i == Nu - 1)
        for j, v in enumerate(vs):
            on_v_edge = (j == 0 or j == Nv - 1)
            t = thickness_fn(u, v)
            w_fac = 0.62 if (on_u_edge or on_v_edge) else 1.0
            out_grid[i][j] = bm.verts.new(Vector(pos_fn(u, v, +0.5 * t * w_fac)))
            in_grid[i][j] = bm.verts.new(Vector(pos_fn(u, v, -0.5 * t * w_fac)))

    # Outer & inner quad grids
    for i in range(Nu - 1):
        for j in range(Nv - 1):
            is_rim = (i == 0 or i == Nu - 2 or j == 0 or j == Nv - 2)
            # Outer face
            try:
                fo = bm.faces.new((out_grid[i][j], out_grid[i + 1][j], out_grid[i + 1][j + 1], out_grid[i][j + 1]))
                fo.material_index = mat_edge if is_rim and False else mat_outer
                for lp, (uu, vv) in zip(fo.loops, ((us[i], vs[j]), (us[i + 1], vs[j]), (us[i + 1], vs[j + 1]), (us[i], vs[j + 1]))):
                    lp[uv_layer].uv = (uu * uv_scale, vv * uv_scale)
            except ValueError:
                pass
            # Inner face (reversed winding)
            try:
                fi = bm.faces.new((in_grid[i][j], in_grid[i][j + 1], in_grid[i + 1][j + 1], in_grid[i + 1][j]))
                fi.material_index = mat_inner
                for lp, (uu, vv) in zip(fi.loops, ((us[i], vs[j]), (us[i], vs[j + 1]), (us[i + 1], vs[j + 1]), (us[i + 1], vs[j]))):
                    lp[uv_layer].uv = (uu * uv_scale, vv * uv_scale)
            except ValueError:
                pass

    # Build continuous perimeter loop (CCW in u-v) and stitch outer -> mid_rounded -> inner
    perim_idx = []
    for i in range(Nu - 1):
        perim_idx.append((i, 0))
    for j in range(Nv - 1):
        perim_idx.append((Nu - 1, j))
    for i in range(Nu - 1, 0, -1):
        perim_idx.append((i, Nv - 1))
    for j in range(Nv - 1, 0, -1):
        perim_idx.append((0, j))

    # Mid-thickness rounded perimeter ring (pushed slightly outward along tangent for soft chamfer)
    mid_ring = []
    n_p = len(perim_idx)
    for k, (i, j) in enumerate(perim_idx):
        u, v = us[i], vs[j]
        # Nudge slightly outward in (u, v) beyond [0, 1] by 0.25*edge_bevel
        du = -0.22 * edge_bevel if i == 0 else (0.22 * edge_bevel if i == Nu - 1 else 0.0)
        dv = -0.22 * edge_bevel if j == 0 else (0.22 * edge_bevel if j == Nv - 1 else 0.0)
        p_mid = pos_fn(max(-0.02, min(1.02, u + du)), max(-0.02, min(1.02, v + dv)), 0.0)
        mid_ring.append(bm.verts.new(Vector(p_mid)))

    for k in range(n_p):
        kn = (k + 1) % n_p
        i0, j0 = perim_idx[k]
        i1, j1 = perim_idx[kn]
        for quad in (
            (out_grid[i0][j0], mid_ring[k], mid_ring[kn], out_grid[i1][j1]),
            (mid_ring[k], in_grid[i0][j0], in_grid[i1][j1], mid_ring[kn]),
        ):
            try:
                fe = bm.faces.new(quad)
                fe.material_index = mat_edge
                for lp in fe.loops:
                    lp[uv_layer].uv = (0.5, 0.5)
            except ValueError:
                pass


def resample_closed_2d(pts, n_total=64, corner_round=0.0):
    """
    Resample a closed 2D polygon evenly by arc length, optionally smoothing corners
    via Chaikin subdivision before resampling so endplates and deflectors have crisp
    machined corner fillets rather than sharp polygonal kinks.
    """
    poly = [Vector((p[0], p[1])) for p in pts]
    if corner_round > 0:
        for _ in range(int(corner_round)):
            nxt = []
            k = len(poly)
            for i in range(k):
                a, b = poly[i], poly[(i + 1) % k]
                nxt.append(a.lerp(b, 0.22))
                nxt.append(a.lerp(b, 0.78))
            poly = nxt

    k = len(poly)
    cum = [0.0]
    for i in range(k):
        cum.append(cum[-1] + (poly[(i + 1) % k] - poly[i]).length)
    total = cum[-1]
    out = []
    idx = 0
    for s_i in range(n_total):
        target = total * s_i / n_total
        while idx < k - 1 and cum[idx + 1] < target:
            idx += 1
        seg = cum[idx + 1] - cum[idx]
        f = (target - cum[idx]) / seg if seg > 1e-9 else 0.0
        p = poly[idx].lerp(poly[(idx + 1) % k], f)
        out.append((p.x, p.y))
    return out


def parallel_transport_frames(spine, up_hint=Vector((0.0, 1.0, 0.0))):
    """
    Compute twist-free (tangent, normal, binormal) orthonormal frames along a 3D spine
    in car-frame coordinates.
    """
    pts = [Vector(p) for p in spine]
    n = len(pts)
    tangents = []
    for i in range(n):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == n - 1:
            t = pts[-1] - pts[-2]
        else:
            t = pts[i + 1] - pts[i - 1]
        tangents.append(t.normalized())

    # Initial frame aligned to up_hint
    t0 = tangents[0]
    b0 = t0.cross(up_hint)
    if b0.length < 1e-5:
        b0 = t0.cross(Vector((1.0, 0.0, 0.0)))
    b0.normalize()
    n0 = b0.cross(t0).normalized()

    frames = [(t0, n0, b0)]
    for i in range(1, n):
        t_prev, n_prev, b_prev = frames[-1]
        t_cur = tangents[i]
        axis = t_prev.cross(t_cur)
        if axis.length > 1e-6:
            axis.normalize()
            angle = math.acos(max(-1.0, min(1.0, t_prev.dot(t_cur))))
            rot = Matrix.Rotation(angle, 3, axis)
            n_cur = (rot @ n_prev).normalized()
        else:
            n_cur = n_prev.copy()
        # Re-orthogonalize
        n_cur = (n_cur - t_cur * n_cur.dot(t_cur)).normalized()
        b_cur = t_cur.cross(n_cur).normalized()
        frames.append((t_cur, n_cur, b_cur))
    return frames


def add_tube_sweep_to_bmesh(bm, spine, section_fn, up_hint=Vector((0.0, 1.0, 0.0)),
                            cap_start=True, cap_end=True, face_mat_fn=None,
                            uv_scale_u=2.0, uv_scale_v=2.0, stabilized_up=False):
    """
    Sweep a 2D cross-section along a 3D spine in car-frame coords.
    `section_fn(t_norm)` returns list of (local_b, local_n) 2D offsets in the
    frame's (binormal, normal) plane.
    If `stabilized_up=True`, projects `up_hint` into the normal plane at every station
    (ideal for horizontal hoops like the Halo where 'up' should stay +Y everywhere!).
    """
    pts = [Vector(p) for p in spine]
    n = len(pts)
    if stabilized_up:
        frames = []
        for i in range(n):
            if i == 0:
                t = (pts[1] - pts[0]).normalized()
            elif i == n - 1:
                t = (pts[-1] - pts[-2]).normalized()
            else:
                t = (pts[i + 1] - pts[i - 1]).normalized()
            b = t.cross(up_hint)
            if b.length < 1e-5:
                b = t.cross(Vector((0.0, 0.0, 1.0)))
            b.normalize()
            nr = b.cross(t).normalized()
            frames.append((t, nr, b))
    else:
        frames = parallel_transport_frames(pts, up_hint=up_hint)

    sections = []
    for i in range(n):
        t_norm = i / max(1, n - 1)
        p = pts[i]
        _, nr, b = frames[i]
        prof = section_fn(t_norm)
        ring = [tuple(p + b * lb + nr * ln) for lb, ln in prof]
        sections.append(ring)

    add_loft_to_bmesh(
        bm, sections, cap_start=cap_start, cap_end=cap_end,
        face_mat_fn=face_mat_fn, uv_scale_u=uv_scale_u, uv_scale_v=uv_scale_v,
        cap_inset=0.002, cap_bulge=0.001,
    )


def add_cylinder_to_bmesh(bm, p0, p1, r0, r1=None, segs=16, mat_idx=0, cap=True):
    """Add a clean tapered cylinder / pin / bracket strut between car-frame p0 and p1."""
    if r1 is None:
        r1 = r0
    v0, v1 = Vector(p0), Vector(p1)
    axis = v1 - v0
    if axis.length < 1e-6:
        return
    t = axis.normalized()
    ref = Vector((0.0, 1.0, 0.0)) if abs(t.y) < 0.9 else Vector((1.0, 0.0, 0.0))
    b = t.cross(ref).normalized()
    nr = b.cross(t).normalized()

    sections = []
    for frac, rad in ((0.0, r0), (1.0, r1)):
        c = v0.lerp(v1, frac)
        ring = []
        for k in range(segs):
            ang = 2.0 * math.pi * k / segs
            ring.append(tuple(c + (b * math.cos(ang) + nr * math.sin(ang)) * rad))
        sections.append(ring)
    add_loft_to_bmesh(
        bm, sections, cap_start=cap, cap_end=cap,
        face_mat_fn=lambda i, j: mat_idx,
        cap_inset=min(r0, r1) * 0.25, cap_bulge=min(r0, r1) * 0.12,
    )


def add_fastener_to_bmesh(bm, pos, normal, radius=0.0042, height=0.0022, segs=12, mat_idx=0):
    """Add a low-profile countersunk titanium motorsport fastener / bolt head."""
    n = Vector(normal).normalized()
    p = Vector(pos)
    ref = Vector((0.0, 1.0, 0.0)) if abs(n.y) < 0.9 else Vector((1.0, 0.0, 0.0))
    u = n.cross(ref).normalized()
    v = n.cross(u).normalized()

    # Flanged bevelled button head + recessed hex socket dimple
    rings_spec = [
        (0.0, radius * 1.05),
        (height * 0.45, radius * 1.00),
        (height * 0.92, radius * 0.80),
        (height * 1.00, radius * 0.48),
        (height * 0.55, radius * 0.42),
    ]
    sections = []
    for h, r in rings_spec:
        ring = []
        for k in range(segs):
            ang = 2.0 * math.pi * k / segs
            ring.append(tuple(p + n * h + (u * math.cos(ang) + v * math.sin(ang)) * r))
        sections.append(ring)
    add_loft_to_bmesh(
        bm, sections, cap_start=False, cap_end=True,
        face_mat_fn=lambda i, j: mat_idx,
        cap_inset=radius * 0.15, cap_bulge=0.0,
    )


def add_slot_bracket_to_bmesh(bm, p_bot, p_top, chord=0.022, thick=0.004, mat_idx=0):
    """Add a streamlined airfoil slot-gap separator bracket between two wing elements."""
    v0, v1 = Vector(p_bot), Vector(p_top)
    axis = v1 - v0
    if axis.length < 1e-4:
        return
    # Slight vertical extension so it seats cleanly into both elements
    v0_ext = v0 - axis.normalized() * 0.003
    v1_ext = v1 + axis.normalized() * 0.003
    n_prof = 12
    sections = []
    for frac in (0.0, 0.5, 1.0):
        c = v0_ext.lerp(v1_ext, frac)
        scale = 1.0 if frac == 0.5 else 1.15
        ring = []
        for k in range(n_prof):
            ang = 2.0 * math.pi * k / n_prof
            # Streamlined diamond-ellipse along Z (chord) and X (thick)
            dz = 0.5 * chord * scale * math.cos(ang)
            dx = 0.5 * thick * scale * math.sin(ang) * (1.0 + 0.2 * math.cos(ang))
            ring.append((c.x + dx, c.y, c.z + dz))
        sections.append(ring)
    add_loft_to_bmesh(
        bm, sections, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: mat_idx,
        cap_inset=0.0008, cap_bulge=0.0004,
    )


def add_teardrop_pod_to_bmesh(bm, center_car, length_z=0.085, width_x=0.016, height_y=0.015,
                              pitch_deg=14.0, yaw_deg=0.0, n_u=14, n_v=14, mat_idx=0):
    """Add a sculpted aerodynamic adjuster/actuator teardrop pod (e.g., front wing flap adjuster)."""
    cx, cy, cz = center_car
    cp, sp = math.cos(math.radians(pitch_deg)), math.sin(math.radians(pitch_deg))
    cyw, syw = math.cos(math.radians(yaw_deg)), math.sin(math.radians(yaw_deg))
    sections = []
    for i in range(n_u):
        # s from 0 (front nose) to 1 (tail tip)
        s = 0.02 + 0.96 * (i / (n_u - 1))
        # Teardrop radius envelope peaking around s=0.32
        r_env = math.sin(math.pi * (s ** 0.68))
        r_env = max(0.06, r_env)
        zl = (0.35 - s) * length_z
        ring = []
        for j in range(n_v):
            ang = 2.0 * math.pi * j / n_v
            xl = 0.5 * width_x * r_env * math.cos(ang)
            yl = 0.5 * height_y * r_env * math.sin(ang)
            # Apply pitch (around X) then yaw (around Y)
            y1 = yl * cp - zl * sp
            z1 = yl * sp + zl * cp
            x2 = xl * cyw + z1 * syw
            z2 = -xl * syw + z1 * cyw
            ring.append((cx + x2, cy + y1, cz + z2))
        sections.append(ring)
    add_loft_to_bmesh(
        bm, sections, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: mat_idx,
        cap_inset=0.001, cap_bulge=0.001,
    )
