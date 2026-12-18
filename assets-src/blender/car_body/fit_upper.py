"""Reference-fitted upper bodywork builder (pure original quad topology).

Constructs our own clean, symmetrical quad meshes for:
  - Body_shell (paint):
      1. Nose + front monocoque (z = 2.999 .. 0.78) via outside-in radial raycasts
      2. Cockpit coaming + front monocoque sidewalls (z = 0.78 .. 0.48) via outside-in radial raycasts
      3. Mid sidepods + cockpit shoulders + deep concave undercut (z = +0.54 .. -0.075)
         via 2D exterior flood-fill (bridging the halo-mount slot cleanly)
      4. Engine cover + roll-hoop fairing + rear downwash (z = -0.075 .. -1.02) via 2D exterior flood-fill
         + sleek coke-bottle tail (z = -1.02 .. -1.65) via outside-in radial raycasts
      5. Sidepod overbite visor + recessed letterbox lip + front undercut cheek
         (x = 0.24 .. 0.665, z = +0.44 .. +0.82) via vertical x=const exterior contour tracing
      6. Dorsal shark fin (z = -0.56 .. -1.51) flush on the engine cover spine
  - Body_ducts (carbon_matte, interior):
      - Recessed roll-hoop intake tunnel
      - Recessed sidepod letterbox radiator inlet tunnels
      - Rear engine-cover cooling exit dark recess

Every exterior surface is fitted directly to REF_BODY_TARGET / REF_UPPER_TARGET
(from /root/ref/parts/ref_all.blend via ref_target.py) followed by BVHTree shrinkwrap
and tangential Laplacian relaxation. No reference triangles are ever copied or exported.
"""
import math
import numpy as np
from collections import deque
import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import f1
from geom import bmesh_to_object


def car_to_bl(x, y, z):
    return f1.V(x, y, z)


def bl_to_car(v):
    return f1.to_car(v)


# ---------------------------------------------------------------------------
# Fast NumPy triangle extractor & 2D exterior flood-fill contour tracer
# ---------------------------------------------------------------------------

def extract_car_tris(bm):
    """Return (V0, V1, V2) arrays in CAR coordinates (x left, y up, z fwd)."""
    bm_t = bm.copy()
    bmesh.ops.triangulate(bm_t, faces=bm_t.faces)
    bm_t.verts.ensure_lookup_table()
    bm_t.faces.ensure_lookup_table()
    nf = len(bm_t.faces)
    v0 = np.empty((nf, 3), dtype=np.float64)
    v1 = np.empty((nf, 3), dtype=np.float64)
    v2 = np.empty((nf, 3), dtype=np.float64)
    for i, f in enumerate(bm_t.faces):
        a, b, c = f.verts[0].co, f.verts[1].co, f.verts[2].co
        v0[i] = (a.x, a.z, -a.y)
        v1[i] = (b.x, b.z, -b.y)
        v2[i] = (c.x, c.z, -c.y)
    bm_t.free()
    return v0, v1, v2


def slice_tris_axis(v0, v1, v2, axis, val):
    """Vectorized plane intersection on `axis` == `val`.
    Returns (P0, P1) arrays of shape (M, 2):
      - axis=2 (z=const): (x, y)
      - axis=0 (x=const): (z, y)
    """
    a0 = v0[:, axis] - val
    a1 = v1[:, axis] - val
    a2 = v2[:, axis] - val
    mn = np.minimum(np.minimum(a0, a1), a2)
    mx = np.maximum(np.maximum(a0, a1), a2)
    mask = (mn <= 0.0) & (mx >= 0.0) & (mx > mn)
    if not np.any(mask):
        return np.empty((0, 2)), np.empty((0, 2))

    V0, V1, V2 = v0[mask], v1[mask], v2[mask]
    d0, d1, d2 = a0[mask], a1[mask], a2[mask]
    cA, cB = (0, 1) if axis == 2 else (2, 1)

    hits_a = np.full((len(V0), 3), np.nan)
    hits_b = np.full((len(V0), 3), np.nan)
    for ei, (VA, VB, dA, dB) in enumerate(((V0, V1, d0, d1), (V1, V2, d1, d2), (V2, V0, d2, d0))):
        cross = ((dA <= 0.0) & (dB > 0.0)) | ((dB <= 0.0) & (dA > 0.0))
        if np.any(cross):
            t = -dA[cross] / (dB[cross] - dA[cross])
            hits_a[cross, ei] = VA[cross, cA] + t * (VB[cross, cA] - VA[cross, cA])
            hits_b[cross, ei] = VA[cross, cB] + t * (VB[cross, cB] - VA[cross, cB])

    valid = ~np.isnan(hits_a)
    good = valid.sum(axis=1) >= 2
    if not np.any(good):
        return np.empty((0, 2)), np.empty((0, 2))

    ha, hb, va = hits_a[good], hits_b[good], valid[good]
    idx0 = np.argmax(va, axis=1)
    va_c = va.copy()
    va_c[np.arange(len(idx0)), idx0] = False
    idx1 = np.argmax(va_c, axis=1)
    rows = np.arange(len(idx0))
    P0 = np.stack([ha[rows, idx0], hb[rows, idx0]], axis=1)
    P1 = np.stack([ha[rows, idx1], hb[rows, idx1]], axis=1)
    return P0, P1


def rasterize_and_trace_outer_contour(
    P0, P1, u_min, u_max, v_min, v_max, cell=0.0025,
    extra_segs=None, seed_sides=('right', 'top'), seal_bottom=False,
):
    """Rasterize 2D segments onto a fine grid, flood-fill exterior from chosen border
    sides, and trace ordered CW exterior boundary chains (solid on right).

    When seal_bottom=True, the bottom grid row iy=0 is marked solid so exterior flood-fill
    seeded from ('right', 'top') can NEVER leak underneath an open-bottom section into the
    hollow interior of the car."""
    nu = int(math.ceil((u_max - u_min) / cell)) + 1
    nv = int(math.ceil((v_max - v_min) / cell)) + 1
    wall = np.zeros((nu, nv), dtype=np.bool_)

    def draw_segs(A, B):
        if len(A) == 0:
            return
        du = (B[:, 0] - A[:, 0]) / cell
        dv = (B[:, 1] - A[:, 1]) / cell
        steps = np.maximum(np.ceil(np.hypot(du, dv) * 1.5).astype(np.int32), 1)
        for i in range(len(A)):
            s = int(steps[i])
            if s <= 1:
                for pt in (A[i], B[i]):
                    ix = int(round((pt[0] - u_min) / cell))
                    iy = int(round((pt[1] - v_min) / cell))
                    if 0 <= ix < nu and 0 <= iy < nv:
                        wall[ix, iy] = True
            else:
                ts = np.linspace(0.0, 1.0, s + 1)
                us = A[i, 0] + ts * (B[i, 0] - A[i, 0])
                vs = A[i, 1] + ts * (B[i, 1] - A[i, 1])
                ixs = np.rint((us - u_min) / cell).astype(np.int32)
                iys = np.rint((vs - v_min) / cell).astype(np.int32)
                ok = (ixs >= 0) & (ixs < nu) & (iys >= 0) & (iys < nv)
                wall[ixs[ok], iys[ok]] = True

    draw_segs(P0, P1)
    if extra_segs:
        A_e = np.array([s[0] for s in extra_segs], dtype=np.float64)
        B_e = np.array([s[1] for s in extra_segs], dtype=np.float64)
        draw_segs(A_e, B_e)

    # Dilate wall by 1 cell (4-connected) to bridge sub-2.5mm mesh cracks
    w_dil = wall.copy()
    w_dil[1:, :] |= wall[:-1, :]
    w_dil[:-1, :] |= wall[1:, :]
    w_dil[:, 1:] |= wall[:, :-1]
    w_dil[:, :-1] |= wall[:, 1:]

    if seal_bottom:
        w_dil[:, 0] = True

    outside = np.zeros((nu, nv), dtype=np.bool_)
    q = deque()

    def seed(ix, iy):
        if not w_dil[ix, iy] and not outside[ix, iy]:
            outside[ix, iy] = True
            q.append((ix, iy))

    if 'right' in seed_sides:
        for iy in range(nv):
            seed(nu - 1, iy)
    if 'left' in seed_sides:
        for iy in range(nv):
            seed(0, iy)
    if 'top' in seed_sides:
        for ix in range(nu):
            seed(ix, nv - 1)
    if 'bottom' in seed_sides:
        for ix in range(nu):
            seed(ix, 0)

    while q:
        x, y = q.popleft()
        if x > 0 and not outside[x - 1, y] and not w_dil[x - 1, y]:
            outside[x - 1, y] = True
            q.append((x - 1, y))
        if x + 1 < nu and not outside[x + 1, y] and not w_dil[x + 1, y]:
            outside[x + 1, y] = True
            q.append((x + 1, y))
        if y > 0 and not outside[x, y - 1] and not w_dil[x, y - 1]:
            outside[x, y - 1] = True
            q.append((x, y - 1))
        if y + 1 < nv and not outside[x, y + 1] and not w_dil[x, y + 1]:
            outside[x, y + 1] = True
            q.append((x, y + 1))

    solid = ~outside
    edge_next = {}
    # TOP edge of solid[ix, iy] (outside at iy+1): (ix, iy+1) -> (ix+1, iy+1)
    m = solid[:, :-1] & outside[:, 1:]
    xs, ys = np.nonzero(m)
    for ix, iy in zip(xs.tolist(), ys.tolist()):
        edge_next.setdefault((ix, iy + 1), []).append((ix + 1, iy + 1))
    # RIGHT edge of solid[ix, iy] (outside at ix+1): (ix+1, iy+1) -> (ix+1, iy)
    m = solid[:-1, :] & outside[1:, :]
    xs, ys = np.nonzero(m)
    for ix, iy in zip(xs.tolist(), ys.tolist()):
        edge_next.setdefault((ix + 1, iy + 1), []).append((ix + 1, iy))
    # BOTTOM edge of solid[ix, iy+1] (outside at iy): (ix+1, iy+1) -> (ix, iy+1)
    m = solid[:, 1:] & outside[:, :-1]
    xs, ys = np.nonzero(m)
    for ix, iy in zip(xs.tolist(), ys.tolist()):
        edge_next.setdefault((ix + 1, iy + 1), []).append((ix, iy + 1))
    # LEFT edge of solid[ix+1, iy] (outside at ix): (ix+1, iy) -> (ix+1, iy+1)
    m = solid[1:, :] & outside[:-1, :]
    xs, ys = np.nonzero(m)
    for ix, iy in zip(xs.tolist(), ys.tolist()):
        edge_next.setdefault((ix + 1, iy), []).append((ix + 1, iy + 1))

    used = set()
    chains = []
    in_deg = {}
    for a, bs in edge_next.items():
        for b in bs:
            in_deg[b] = in_deg.get(b, 0) + 1
    starts = [k for k in edge_next if in_deg.get(k, 0) == 0] + list(edge_next.keys())

    for st in starts:
        for nxt in edge_next.get(st, ()):
            if (st, nxt) in used:
                continue
            used.add((st, nxt))
            pts = [st, nxt]
            prev, cur = st, nxt
            while cur in edge_next:
                cands = [c for c in edge_next[cur] if (cur, c) not in used]
                if not cands:
                    break
                if len(cands) == 1:
                    chosen = cands[0]
                else:
                    # Always take sharpest right turn at saddle vertices (solid stays on right!)
                    dx, dy = cur[0] - prev[0], cur[1] - prev[1]
                    pref = [(dy, -dx), (dx, dy), (-dy, dx), (-dx, -dy)]
                    chosen = min(
                        cands,
                        key=lambda c: pref.index((c[0] - cur[0], c[1] - cur[1]))
                        if (c[0] - cur[0], c[1] - cur[1]) in pref else 9,
                    )
                used.add((cur, chosen))
                pts.append(chosen)
                prev, cur = cur, chosen
            if len(pts) >= 6:
                uv = [(u_min + (gx - 0.5) * cell, v_min + (gy - 0.5) * cell) for gx, gy in pts]
                chains.append(uv)

    chains.sort(key=lambda c: -len(c))
    return chains


def smooth_polyline_2d(pts, iters=3, lam=0.30, closed=False):
    pts = [list(p) for p in pts]
    n = len(pts)
    if n < 3:
        return [tuple(p) for p in pts]
    for _ in range(iters):
        nxt = [list(p) for p in pts]
        rng = range(n) if closed else range(1, n - 1)
        for i in rng:
            p0 = pts[(i - 1) % n]
            p1 = pts[i]
            p2 = pts[(i + 1) % n]
            nxt[i][0] = p1[0] + lam * (0.5 * (p0[0] + p2[0]) - p1[0])
            nxt[i][1] = p1[1] + lam * (0.5 * (p0[1] + p2[1]) - p1[1])
        pts = nxt
    return [tuple(p) for p in pts]


def resample_polyline_2d(pts, n_out):
    if len(pts) < 2:
        return [pts[0]] * n_out
    s = [0.0]
    for i in range(1, len(pts)):
        s.append(s[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    total = s[-1]
    if total < 1e-8:
        return [pts[0]] * n_out
    out = []
    j = 0
    for k in range(n_out):
        target = total * (k / (n_out - 1))
        while j + 1 < len(s) - 1 and s[j + 1] < target:
            j += 1
        ds = s[j + 1] - s[j]
        t = 0.0 if ds < 1e-12 else (target - s[j]) / ds
        out.append((
            pts[j][0] + t * (pts[j + 1][0] - pts[j][0]),
            pts[j][1] + t * (pts[j + 1][1] - pts[j][1]),
        ))
    return out


# ---------------------------------------------------------------------------
# Shrinkwrap + tangential Laplacian relaxation on clean quad BMesh
# ---------------------------------------------------------------------------

def shrinkwrap_and_relax(
    bm, bvh, pinned_verts=None, iters=4, relax=0.25, max_snap=0.045,
    lock_x0=True, smooth_boundary=False,
):
    pinned = set(pinned_verts) if pinned_verts else set()
    bm.verts.ensure_lookup_table()
    bm.normal_update()

    for it in range(iters):
        new_pos = {}
        for v in bm.verts:
            if v in pinned:
                continue
            if v.is_boundary and not smooth_boundary:
                continue
            nb = [e.other_vert(v).co for e in v.link_edges]
            if not nb:
                continue
            avg = sum(nb, Vector((0, 0, 0))) / len(nb)
            delta = avg - v.co
            n = v.normal
            if n.length_squared > 1e-8:
                delta = delta - n * delta.dot(n)
            p = v.co + delta * relax
            if lock_x0 and abs(v.co.x) < 1e-4:
                p.x = 0.0
            new_pos[v] = p
        for v, p in new_pos.items():
            v.co = p

        blend = 0.85 if it < iters - 1 else 1.0
        for v in bm.verts:
            if v in pinned:
                continue
            loc, norm, idx, dist = bvh.find_nearest(v.co, max_snap)
            if loc is not None:
                p = v.co.lerp(loc, blend)
                if lock_x0 and abs(v.co.x) < 1e-4:
                    p.x = 0.0
                v.co = p

        bm.normal_update()


def add_symmetric_quad_grid(bm, rings_pos_x, close_x0_top=True, close_x0_bot=False):
    nr = len(rings_pos_x)
    np_ = len(rings_pos_x[0])
    v_pos = [[None] * np_ for _ in range(nr)]
    v_neg = [[None] * np_ for _ in range(nr)]

    for r in range(nr):
        for k in range(np_):
            x, y, z = rings_pos_x[r][k]
            on_sym = (k == 0 and close_x0_top) or (k == np_ - 1 and close_x0_bot) or (abs(x) < 1e-4)
            if on_sym:
                v = bm.verts.new(car_to_bl(0.0, y, z))
                v_pos[r][k] = v
                v_neg[r][k] = v
            else:
                x = max(x, 0.001)
                v_pos[r][k] = bm.verts.new(car_to_bl(x, y, z))
                v_neg[r][k] = bm.verts.new(car_to_bl(-x, y, z))

    def safe_face(vs):
        uniq = list(dict.fromkeys(vs))
        if len(uniq) >= 3:
            try:
                bm.faces.new(uniq)
            except ValueError:
                pass

    for r in range(nr - 1):
        for k in range(np_ - 1):
            safe_face([v_pos[r][k], v_pos[r + 1][k], v_pos[r + 1][k + 1], v_pos[r][k + 1]])
            safe_face([v_neg[r][k], v_neg[r][k + 1], v_neg[r + 1][k + 1], v_neg[r + 1][k]])

    return v_pos, v_neg


# ---------------------------------------------------------------------------
# Sub-BMesh filters & face-area quality report
# ---------------------------------------------------------------------------

def filter_bmesh(bm_src, pred):
    bm = bm_src.copy()
    bm.faces.ensure_lookup_table()
    kill = []
    for f in bm.faces:
        c = f.calc_center_median()
        cx, cy, cz = c.x, c.z, -c.y
        if not pred(cx, cy, cz, f):
            kill.append(f)
    if kill:
        bmesh.ops.delete(bm, geom=kill, context='FACES')
    loose = [v for v in bm.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bm.normal_update()
    return bm


def is_shark_fin_face(cx, cy, cz, f):
    if not (-1.54 <= cz <= -0.52):
        return False
    xs = [abs(v.co.x) for v in f.verts]
    if max(xs) > 0.012:
        return False
    t = max(0.0, min(1.0, (-0.52 - cz) / 1.0))
    spine_y = 0.86 * (1.0 - t) + 0.56 * t
    return cy > spine_y


def report_patch_fit(name, bm, bvh_all):
    if len(bm.faces) == 0:
        print(f'  patch {name:16s}: EMPTY')
        return
    areas, dists = [], []
    for f in bm.faces:
        c = f.calc_center_median()
        loc, n, i, d = bvh_all.find_nearest(c)
        areas.append(f.calc_area())
        dists.append(d * 1000.0)
    a = np.array(areas)
    d = np.array(dists)
    tot = float(a.sum())
    w6 = 100.0 * float(a[d <= 6.0].sum()) / max(tot, 1e-9)
    p95 = float(np.percentile(d, 95))
    print(f'  patch {name:16s}: f={len(bm.faces):4d} area={tot:.2f}m2 face_w6={w6:5.1f}% p95={p95:5.1f}mm max={d.max():5.1f}mm')


# ---------------------------------------------------------------------------
# Outside-in radial raycast helper (100% immune to hollow wishbone/louvre holes!)
# ---------------------------------------------------------------------------

def _radial_slice_section(bvh, z, cy, thetas, R=0.65, z_offsets=(-0.014, 0.0, 0.014)):
    radii = [None] * len(thetas)
    for k, th in enumerate(thetas):
        sx = math.sin(th)
        cy_s = math.cos(th)
        best_r = None
        for dz in z_offsets:
            zz = z + dz
            orig = car_to_bl(R * sx, cy + R * cy_s, zz)
            tgt = car_to_bl(0.0, cy, zz)
            dvec = (tgt - orig).normalized()
            loc, norm, idx, dist = bvh.ray_cast(orig, dvec, R + 0.05)
            if loc is not None:
                r_hit = R - dist
                if r_hit > 0.01:
                    if best_r is None or r_hit > best_r:
                        best_r = r_hit
        radii[k] = best_r

    valid_idx = [i for i, r in enumerate(radii) if r is not None]
    if len(valid_idx) < 4:
        return None

    for i in range(len(radii)):
        if radii[i] is None:
            left = [j for j in valid_idx if j < i]
            right = [j for j in valid_idx if j > i]
            if left and right:
                jl, jr = left[-1], right[0]
                t = (i - jl) / (jr - jl)
                radii[i] = radii[jl] * (1.0 - t) + radii[jr] * t
            elif left:
                radii[i] = radii[left[-1]]
            else:
                radii[i] = radii[right[0]]

    for _ in range(2):
        r_fix = list(radii)
        for i in range(1, len(radii) - 1):
            nb = 0.5 * (radii[i - 1] + radii[i + 1])
            if radii[i] < nb - 0.014:
                r_fix[i] = nb
        radii = r_fix

    return [(max(0.0, radii[k] * math.sin(th)), cy + radii[k] * math.cos(th)) for k, th in enumerate(thetas)]


# ---------------------------------------------------------------------------
# PATCH 1: Nose + Front Monocoque (z = 2.999 .. 0.78) using full REF_BODY_TARGET
# ---------------------------------------------------------------------------

def build_fitted_nose_monocoque(bm_all):
    """Build clean symmetrical quad tube for nose + front monocoque (z = 2.999 .. 0.78).
    Uses bm_all (including the lower monocoque belly down to y=0.08 at z=0.78..1.25)
    so there is never an artificial missing bottom wall at z=0.78..1.05."""
    bm_ref_nose = filter_bmesh(
        bm_all,
        lambda cx, cy, cz, f: abs(cx) < 0.34 and cz > 0.72 and cy >= 0.075,
    )
    bvh = BVHTree.FromBMesh(bm_ref_nose)
    pts_ref = np.array([(v.co.x, v.co.z, -v.co.y) for v in bm_ref_nose.verts], dtype=np.float64)

    zs = [
        2.992, 2.982, 2.968, 2.948, 2.920, 2.880, 2.830, 2.770, 2.700,
        2.620, 2.540, 2.460, 2.380, 2.300, 2.220, 2.140, 2.060, 1.980,
        1.900, 1.820, 1.740, 1.660, 1.580, 1.500, 1.420, 1.340, 1.260,
        1.180, 1.100, 1.020, 0.940, 0.860, 0.780,
    ]
    n_rays = 37
    n_out = 25
    thetas = [k * math.pi / (n_rays - 1) for k in range(n_rays)]
    rings = []

    for z in zs:
        y_min_cut = 0.16 if z > 1.35 else 0.08
        m = (np.abs(pts_ref[:, 2] - z) < 0.04) & (np.abs(pts_ref[:, 0]) < 0.32) & (pts_ref[:, 1] >= y_min_cut)
        if not np.any(m):
            continue
        ys = pts_ref[m, 1]
        cy = 0.5 * (float(ys.min()) + float(ys.max()))
        z_offs = (0.0,) if z > 2.94 else (-0.015, 0.0, 0.015)
        arc = _radial_slice_section(bvh, z, cy, thetas, R=0.65, z_offsets=z_offs)
        if arc is None:
            continue
        # Behind z=1.22, the chassis tub sits cleanly on the flat floor deck at y~0.095..0.11
        y_floor_clamp = 0.100 if z < 1.25 else 0.190
        arc = [(max(0.0, x), max(y_floor_clamp, y)) for x, y in arc]
        arc = smooth_polyline_2d(arc, iters=2, lam=0.20, closed=False)
        arc = resample_polyline_2d(arc, n_out)
        arc[0] = (0.0, arc[0][1])
        arc[-1] = (0.0, arc[-1][1])
        rings.append([(max(0.0, x), y, z) for x, y in arc])

    # Longitudinal spike-suppression filter across front suspension zone (z = 1.25..2.15):
    # strips any residual 2-5mm wishbone collar protrusion so nose flanks stay glass-smooth!
    for _pass in range(2):
        new_rings = [list(r) for r in rings]
        for i in range(1, len(rings) - 1):
            z_cur = rings[i][0][2]
            if not (1.20 <= z_cur <= 2.15):
                continue
            for k in range(1, len(rings[i]) - 1):
                x0, y0, _ = rings[i - 1][k]
                x1, y1, _ = rings[i][k]
                x2, y2, _ = rings[i + 1][k]
                xm = 0.5 * (x0 + x2)
                if x1 > xm + 0.005:
                    new_rings[i][k] = (xm + 0.002, y1, z_cur)
        rings = new_rings

    bm = bmesh.new()
    v_pos, v_neg = add_symmetric_quad_grid(bm, rings, close_x0_top=True, close_x0_bot=True)

    # Cap blunt nose tip cleanly
    r0 = rings[0]
    cy_tip = 0.5 * (r0[0][1] + r0[-1][1])
    prev_p, prev_n = v_pos[0], v_neg[0]
    for frac, z_tip in ((0.70, 2.996), (0.38, 2.9985), (0.10, 2.9995)):
        cur_p, cur_n = [], []
        for k, (x, y, _) in enumerate(r0):
            nx, ny = x * frac, cy_tip + (y - cy_tip) * frac
            if k == 0 or k == len(r0) - 1:
                v = bm.verts.new(car_to_bl(0.0, ny, z_tip))
                cur_p.append(v)
                cur_n.append(v)
            else:
                cur_p.append(bm.verts.new(car_to_bl(nx, ny, z_tip)))
                cur_n.append(bm.verts.new(car_to_bl(-nx, ny, z_tip)))
        for k in range(len(r0) - 1):
            for vs in (
                [cur_p[k], prev_p[k], prev_p[k + 1], cur_p[k + 1]],
                [cur_n[k], cur_n[k + 1], prev_n[k + 1], prev_n[k]],
            ):
                uniq = list(dict.fromkeys(vs))
                if len(uniq) >= 3:
                    try:
                        bm.faces.new(uniq)
                    except ValueError:
                        pass
        prev_p, prev_n = cur_p, cur_n

    mid = len(prev_p) // 2
    for k in range(mid):
        k2 = len(prev_p) - 1 - k
        for vs in (
            [prev_p[k], prev_p[k + 1], prev_p[k2 - 1], prev_p[k2]],
            [prev_n[k], prev_n[k2], prev_n[k2 - 1], prev_n[k + 1]],
        ):
            uniq = list(dict.fromkeys(vs))
            if len(uniq) >= 3:
                try:
                    bm.faces.new(uniq)
                except ValueError:
                    pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # Use a gentle snap budget (15 mm) so cleaned nose flanks never jump back onto wishbone collars
    shrinkwrap_and_relax(bm, bvh, iters=3, relax=0.22, max_snap=0.015, lock_x0=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm_ref_nose.free()
    return bm


# ---------------------------------------------------------------------------
# PATCH 2: Cockpit Coaming & Front Monocoque Sidewalls (z = 0.78 .. 0.48)
# ---------------------------------------------------------------------------

def build_fitted_cockpit_monocoque(bm_all):
    """Build unbroken symmetrical quad sidewalls & cockpit coaming from z = 0.78 back to 0.48
    via watertight exterior flood-fill (ZERO face deletion!), keeping cockpit interior
    (|x| < 0.210 for z <= 0.75) 100% open."""
    bm_ck = filter_bmesh(
        bm_all,
        lambda cx, cy, cz, f: abs(cx) <= 0.34 and 0.44 <= cz <= 0.84 and cy >= 0.085,
    )
    bvh = BVHTree.FromBMesh(bm_ck)
    v0, v1, v2 = extract_car_tris(bm_ck)

    zs = [0.78, 0.74, 0.70, 0.66, 0.62, 0.58, 0.54, 0.50, 0.46]
    n_out = 20
    y_bot = 0.125
    rings = []

    for z in zs:
        P0, P1 = slice_tris_axis(v0, v1, v2, axis=2, val=z)
        if len(P0) < 4:
            continue
        keep = ((P0[:, 0] >= -0.01) | (P1[:, 0] >= -0.01)) & ((P0[:, 0] <= 0.33) | (P1[:, 0] <= 0.33))
        P0, P1 = P0[keep], P1[keep]
        if len(P0) < 4:
            continue
        pts = np.vstack([P0, P1])
        pos = pts[(pts[:, 0] >= 0.0) & (pts[:, 0] <= 0.33) & (pts[:, 1] >= y_bot)]
        if len(pos) < 4:
            continue
        y_hi = float(pos[:, 1].max())
        x_hi = min(0.32, float(pos[:, 0].max()))

        rim_band = pos[pos[:, 1] >= y_hi - 0.045]
        x_rim = max(0.212, float(rim_band[:, 0].min())) if len(rim_band) else 0.220
        if z >= 0.765:
            x_rim = 0.0

        extra = [
            ((0.0, y_bot), (0.0, y_hi)),
            ((0.0, y_hi), (max(x_rim, float(rim_band[:, 0].max()) if len(rim_band) else x_hi), y_hi)),
        ]
        chains = rasterize_and_trace_outer_contour(
            P0, P1, u_min=-0.005, u_max=max(0.36, x_hi + 0.04),
            v_min=y_bot, v_max=y_hi + 0.04, cell=0.0025,
            extra_segs=extra, seed_sides=('right', 'top'), seal_bottom=True,
        )
        if not chains:
            continue
        c = chains[0]
        top_i = max(range(len(c)), key=lambda i: c[i][1] - 2.0 * max(0.0, c[i][0]))
        ordered = c[top_i:] + c[:top_i]
        arc = []
        started = (z >= 0.765)
        for p in ordered:
            if not started and p[0] >= x_rim - 0.004:
                started = True
            if started:
                arc.append((min(0.32, max(0.210 if z < 0.765 else 0.0, p[0])), max(y_bot, p[1])))
                if len(arc) > 6 and p[1] <= y_bot + 0.007:
                    break
        if len(arc) < 6:
            continue
        arc = smooth_polyline_2d(arc, iters=3, lam=0.28, closed=False)
        arc = resample_polyline_2d(arc, n_out - 1)
        # Add 1 clean 20mm floor-skirt point tucking cleanly onto floor deck at y=0.102
        arc.append((arc[-1][0], 0.102))
        rings.append([(x, y, z) for x, y in arc])

    bm = bmesh.new()
    if len(rings) >= 2:
        add_symmetric_quad_grid(bm, rings, close_x0_top=False, close_x0_bot=False)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        shrinkwrap_and_relax(bm, bvh, iters=3, relax=0.22, max_snap=0.018, lock_x0=False)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    bm_ck.free()
    return bm


# ---------------------------------------------------------------------------
# PATCH 3: Unified Sidepods + Cockpit Shoulders + Deep Undercut + Roll Hoop
#          + Engine Cover + Coke-Bottle + Rear Cannon (z = +0.62 .. -1.64)
# ---------------------------------------------------------------------------

def build_fitted_main_body(bm_upper, bm_all):
    """Build clean, seamless, watertight symmetrical quad lofts (ZERO face deletion!):
      (A) Continuous Roll Hoop + Engine Cover + Downwash + Coke-Bottle + Rear Cannon
          from z = -0.06 all the way to z = -1.64 (ONE unbroken loft, watertight seal_bottom=True!)
      (B) Mid Sidepods + Cockpit Shoulders + Deep Concave Undercut
          from z = +0.62 back to z = -0.08 (watertight seal_bottom=True, overlaps rear_cover cleanly!)
    """
    bm_clean = filter_bmesh(
        bm_upper,
        lambda cx, cy, cz, f: (
            not is_shark_fin_face(cx, cy, cz, f)
            and -1.665 <= cz <= 0.66
            and cy >= 0.095
        ),
    )
    bvh = BVHTree.FromBMesh(bm_clean)
    bvh_all = BVHTree.FromBMesh(bm_all)
    v0, v1, v2 = extract_car_tris(bm_clean)

    # --- (A) ONE continuous rear body loft: Roll Hoop -> Engine Cover -> Coke-Bottle -> Rear Cannon ---
    def y_floor_rear(z):
        # Above flat floor deck (y~0.09..0.125) up to z=-1.24, then rises smoothly along diffuser roof
        if z >= -1.24:
            return 0.145
        t = min(1.0, (-1.24 - z) / 0.40)
        return 0.145 + 0.145 * t

    def trace_rear_flood_section(z, n_pts=52):
        P0, P1 = slice_tris_axis(v0, v1, v2, axis=2, val=z)
        if len(P0) < 4:
            return None
        keep = (P0[:, 0] >= -0.015) | (P1[:, 0] >= -0.015)
        P0, P1 = P0[keep], P1[keep]
        if len(P0) < 4:
            return None

        yf = y_floor_rear(z)
        pts_all = np.vstack([P0, P1])
        pos_pts = pts_all[(pts_all[:, 0] >= -0.005) & (pts_all[:, 1] >= yf)]
        if len(pos_pts) < 4:
            return None
        y_hi = float(pos_pts[:, 1].max())
        x_hi = float(pos_pts[:, 0].max())

        extra = [((0.0, yf), (0.0, y_hi))]
        # Seal the 8-15mm chamfer gap at x=0 on the open roll-hoop front collar (z=-0.06..-0.26)
        top_band = pos_pts[pos_pts[:, 1] >= y_hi - 0.030]
        if len(top_band):
            x_top_min = float(top_band[:, 0].min())
            if x_top_min > 0.003:
                extra.append(((0.0, y_hi), (min(0.08, x_top_min + 0.008), y_hi)))

        chains = rasterize_and_trace_outer_contour(
            P0, P1, u_min=-0.005, u_max=max(0.38, x_hi + 0.05),
            v_min=yf, v_max=y_hi + 0.04, cell=0.0025,
            extra_segs=extra, seed_sides=('right', 'top'), seal_bottom=True,
        )
        if not chains:
            return None
        c = chains[0]
        top_i = max(range(len(c)), key=lambda i: c[i][1] - 2.0 * max(0.0, c[i][0]))
        ordered = c[top_i:] + c[:top_i]
        arc = []
        for p in ordered:
            if p[0] < -0.001:
                continue
            arc.append(p)
            # Stop the instant we meet the sealed floor line at y = yf!
            if len(arc) > 8 and p[1] <= yf + 0.007:
                break
        if len(arc) < 8:
            return None
        # Trim any horizontal drift outward along the sealed bottom line
        while len(arc) > 8 and arc[-1][1] <= yf + 0.010 and arc[-1][0] > arc[-2][0] + 0.001:
            arc.pop()
        arc = smooth_polyline_2d(arc, iters=3, lam=0.28, closed=False)
        arc = resample_polyline_2d(arc, n_pts - 1)
        arc[0] = (0.0, arc[0][1])
        # Add 1 clean floor-skirt point tucking cleanly down onto the floor deck (y=0.105)
        y_skirt = 0.105 if z >= -1.24 else max(0.105, yf - 0.015)
        arc.append((max(0.02, arc[-1][0]), y_skirt))
        return [(max(0.0, x), y, z) for x, y in arc]

    zs_rear = (
        [-0.075, -0.095, -0.12, -0.15, -0.18, -0.215, -0.25, -0.30, -0.35, -0.40, -0.46, -0.52]
        + [-0.58, -0.64, -0.70, -0.76, -0.82, -0.88, -0.94, -1.00, -1.06, -1.12, -1.18, -1.24]
        + [-1.30, -1.36, -1.42, -1.48, -1.53, -1.58, -1.62, -1.645]
    )
    rings_rear = [r for z in zs_rear if (r := trace_rear_flood_section(z, 52)) is not None]
    print(f'  rear_cover rings: {len(rings_rear)}/{len(zs_rear)} z=[{rings_rear[0][0][2]:.2f}..{rings_rear[-1][0][2]:.2f}]')

    bm_rear = bmesh.new()
    v_rp, v_rn = add_symmetric_quad_grid(bm_rear, rings_rear, close_x0_top=True, close_x0_bot=False)
    bmesh.ops.recalc_face_normals(bm_rear, faces=bm_rear.faces)
    # Snap exterior cleanly to bm_clean; keep bottom skirt row gently snapped to bm_all
    skirt_r = {row[-1] for row in v_rp} | {row[-1] for row in v_rn}
    shrinkwrap_and_relax(bm_rear, bvh, pinned_verts=skirt_r, iters=4, relax=0.22, max_snap=0.035, lock_x0=True)
    # Snap bottom skirt row to full body target (floor join) with tight 15mm snap so it never walks onto flat floor
    for v in skirt_r:
        loc, n, i, d = bvh_all.find_nearest(v.co)
        if loc is not None and d <= 0.018:
            # Keep x close to the lower wall foot so skirt stays vertical onto floor!
            if abs(loc.x) <= abs(v.co.x) + 0.020:
                v.co = loc.copy()
    bmesh.ops.recalc_face_normals(bm_rear, faces=bm_rear.faces)

    # --- (B) Mid Sidepods + Cockpit Shoulders + Deep Concave Undercut (z = +0.62 .. -0.08) ---
    zs_mid = [
        0.62, 0.59, 0.56, 0.52, 0.48, 0.44, 0.40, 0.35, 0.30, 0.25,
        0.20, 0.15, 0.10, 0.05, 0.00, -0.04, -0.08,
    ]
    rings_mid = []
    y_floor_mid = 0.145
    for z in zs_mid:
        P0, P1 = slice_tris_axis(v0, v1, v2, axis=2, val=z)
        if len(P0) < 4:
            continue
        keep = (P0[:, 0] >= -0.015) | (P1[:, 0] >= -0.015)
        P0, P1 = P0[keep], P1[keep]
        pts_all = np.vstack([P0, P1])
        pos_pts = pts_all[(pts_all[:, 0] >= 0.0) & (pts_all[:, 1] >= y_floor_mid)]
        if len(pos_pts) < 4:
            continue
        y_hi = float(pos_pts[:, 1].max())
        x_hi = float(pos_pts[:, 0].max())

        rim_pts = pos_pts[(pos_pts[:, 0] >= 0.18) & (pos_pts[:, 0] <= 0.42) & (pos_pts[:, 1] >= 0.52)]
        if len(rim_pts):
            y_rim = float(rim_pts[:, 1].max())
            top_rim = rim_pts[rim_pts[:, 1] >= y_rim - 0.040]
            x_rim = max(0.210, float(top_rim[:, 0].min()))
        else:
            x_rim, y_rim = 0.22, 0.64

        sp_top = pos_pts[(pos_pts[:, 0] >= 0.36) & (pos_pts[:, 0] <= 0.64) & (pos_pts[:, 1] >= 0.46)]
        if len(sp_top):
            idx_st = int(np.argmax(sp_top[:, 1]))
            x_sp_top, y_sp_top = float(sp_top[idx_st, 0]), float(sp_top[idx_st, 1])
        else:
            x_sp_top, y_sp_top = 0.48, y_rim - 0.04

        extra = [
            ((0.0, y_floor_mid), (0.0, y_rim)),
            ((0.0, y_rim), (x_rim, y_rim)),
            ((x_rim, y_rim), (x_sp_top, y_sp_top)),
        ]
        chains = rasterize_and_trace_outer_contour(
            P0, P1, u_min=-0.005, u_max=max(0.76, x_hi + 0.05),
            v_min=y_floor_mid, v_max=max(y_hi, y_rim) + 0.04, cell=0.0025,
            extra_segs=extra, seed_sides=('right', 'top'), seal_bottom=True,
        )
        if not chains:
            continue
        c = chains[0]
        top_i = max(range(len(c)), key=lambda i: c[i][1] - 2.0 * max(0.0, c[i][0]))
        ordered = c[top_i:] + c[:top_i]
        arc = []
        started = False
        for p in ordered:
            if not started and p[0] >= x_rim - 0.004:
                started = True
            if started:
                arc.append(p)
                if len(arc) > 12 and max(q[0] for q in arc) >= 0.46 and p[1] <= y_floor_mid + 0.007:
                    break
        if len(arc) < 10 or max(q[0] for q in arc) < 0.46:
            continue
        while len(arc) > 10 and arc[-1][1] <= y_floor_mid + 0.010 and arc[-1][0] > arc[-2][0] + 0.001:
            arc.pop()
        arc = smooth_polyline_2d(arc, iters=3, lam=0.28, closed=False)
        arc = resample_polyline_2d(arc, 47)
        # Add 1 clean floor-skirt point tucking cleanly onto floor deck at y=0.105
        arc.append((max(0.18, arc[-1][0]), 0.105))
        rings_mid.append([(max(0.01, x), y, z) for x, y in arc])

    print(f'  mid_sidepod rings: {len(rings_mid)}/{len(zs_mid)} zs={[round(r[0][2], 2) for r in rings_mid]}')

    bm_mid = bmesh.new()
    if len(rings_mid) >= 2:
        v_mp, v_mn = add_symmetric_quad_grid(bm_mid, rings_mid, close_x0_top=False, close_x0_bot=False)
        # Compact 10mm rolled inward cockpit rim lip (strictly >= 0.210 from centreline!)
        for side_verts, sign in ((v_mp, 1.0), (v_mn, -1.0)):
            prev = [side_verts[r][0] for r in range(len(rings_mid))]
            for dx, dy in ((0.007, -0.004), (0.012, -0.014)):
                cur = []
                for v in prev:
                    xc, yc, zc = bl_to_car(v.co)
                    nx = sign * max(0.210, abs(xc) - dx * 0.5)
                    cur.append(bm_mid.verts.new(car_to_bl(nx, yc + dy * 0.5, zc)))
                for r in range(len(prev) - 1):
                    vs = [prev[r], prev[r + 1], cur[r + 1], cur[r]]
                    if sign < 0:
                        vs.reverse()
                    try:
                        bm_mid.faces.new(vs)
                    except ValueError:
                        pass
                prev = cur

        bmesh.ops.recalc_face_normals(bm_mid, faces=bm_mid.faces)
        ext_verts = {v for row in v_mp for v in row[:-1]} | {v for row in v_mn for v in row[:-1]}
        skirt_m = {row[-1] for row in v_mp} | {row[-1] for row in v_mn}
        pinned = [v for v in bm_mid.verts if v not in ext_verts]
        shrinkwrap_and_relax(bm_mid, bvh, pinned_verts=pinned, iters=4, relax=0.24, max_snap=0.035, lock_x0=False)
        for v in skirt_m:
            loc, n, i, d = bvh_all.find_nearest(v.co)
            if loc is not None and d <= 0.018:
                if abs(loc.x) <= abs(v.co.x) + 0.020:
                    v.co = loc.copy()
        bmesh.ops.recalc_face_normals(bm_mid, faces=bm_mid.faces)

    bm_clean.free()
    return bm_rear, bm_mid


# ---------------------------------------------------------------------------
# PATCH 4: Sidepod Overbite Visor Hood (x = 0.29 .. 0.66, z = +0.56 .. +0.82)
#          ZERO face deletion — traces ONLY the clean upper visor hood + rounded lip!
# ---------------------------------------------------------------------------

def build_fitted_sidepod_front(bm_upper):
    """Build clean symmetrical quad loft for the forward sidepod overbite visor hood
    and wrapped upper intake lip by slicing in x = const vertical planes.
    Traces strictly the upper hood & front leading edge (never spanning across the open
    letterbox intake mouth!), so ZERO faces are deleted."""
    bm_vis = filter_bmesh(
        bm_upper,
        lambda cx, cy, cz, f: 0.26 <= abs(cx) <= 0.70 and 0.50 <= cz <= 0.85 and cy >= 0.44,
    )
    bvh = BVHTree.FromBMesh(bm_vis)
    v0, v1, v2 = extract_car_tris(bm_vis)

    xs = [
        0.29, 0.32, 0.35, 0.38, 0.41, 0.44, 0.47, 0.50,
        0.53, 0.56, 0.59, 0.62, 0.645, 0.662,
    ]
    z_back = 0.56
    n_pts = 26
    rings_pos = []

    for x in xs:
        P0, P1 = slice_tris_axis(v0, v1, v2, axis=0, val=x)  # (z, y)
        if len(P0) < 4:
            continue
        pts_all = np.vstack([P0, P1])
        m = (pts_all[:, 0] >= z_back - 0.015) & (pts_all[:, 1] >= 0.46)
        if np.sum(m) < 6:
            continue
        sub = pts_all[m]
        z_hi = float(sub[:, 0].max())
        y_lo = max(0.47, float(sub[:, 1].min()))
        y_hi = float(sub[:, 1].max())
        if z_hi < z_back + 0.04:
            continue

        back_band = sub[sub[:, 0] <= z_back + 0.03]
        yb_lo = float(back_band[:, 1].min()) if len(back_band) else y_lo
        yb_hi = float(back_band[:, 1].max()) if len(back_band) else y_hi
        extra = [((z_back, yb_lo), (z_back, yb_hi))]

        chains = rasterize_and_trace_outer_contour(
            P0, P1, u_min=z_back, u_max=z_hi + 0.03,
            v_min=max(0.45, y_lo - 0.025), v_max=y_hi + 0.03,
            cell=0.0020, extra_segs=extra, seed_sides=('right', 'top', 'bottom'),
        )
        if not chains:
            continue
        c = chains[0]
        # Walk from back-top (z=z_back, y_top) forward around the leading visor nose (z_hi)
        # and back along the underside of the visor lip to z_back!
        top_i = max(range(len(c)), key=lambda i: c[i][1] - 1.5 * max(0.0, c[i][0] - z_back))
        bot_i = min(range(len(c)), key=lambda i: c[i][1] + 1.5 * max(0.0, c[i][0] - z_back))
        if top_i <= bot_i:
            arc = c[top_i:bot_i + 1]
        else:
            arc = c[top_i:] + c[:bot_i + 1]
        if len(arc) < 8 or max(p[0] for p in arc) < z_hi - 0.03:
            if bot_i <= top_i:
                arc = list(reversed(c[bot_i:top_i + 1]))
            else:
                arc = list(reversed(c[bot_i:] + c[:top_i + 1]))
        if len(arc) < 8:
            continue

        arc = smooth_polyline_2d(arc, iters=3, lam=0.28, closed=False)
        arc = resample_polyline_2d(arc, n_pts)
        rings_pos.append([(x, y, z) for z, y in arc])

    print(f'  visor rings: {len(rings_pos)}/{len(xs)}')
    bm = bmesh.new()
    if len(rings_pos) >= 2:
        add_symmetric_quad_grid(bm, rings_pos, close_x0_top=False, close_x0_bot=False)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        shrinkwrap_and_relax(bm, bvh, iters=4, relax=0.22, max_snap=0.020, lock_x0=False)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    bm_vis.free()
    return bm


# ---------------------------------------------------------------------------
# PATCH 5: Dorsal Shark Fin (z = -0.56 .. -1.51) flush on engine cover spine
# ---------------------------------------------------------------------------

def build_fitted_shark_fin(bm_upper):
    bm_fin_ref = filter_bmesh(bm_upper, is_shark_fin_face)
    v0, v1, v2 = extract_car_tris(bm_fin_ref)
    if len(v0) == 0:
        bm_fin_ref.free()
        return bmesh.new()

    bvh_fin = BVHTree.FromBMesh(bm_fin_ref)
    pts = np.vstack([v0, v1, v2])
    zs = np.linspace(-0.56, -1.51, 30)
    profile = []
    for z in zs:
        m = np.abs(pts[:, 2] - z) < 0.014
        if np.any(m):
            ys = pts[m, 1]
            y_top = float(ys.max())
            y_bot = float(ys.min())
            if y_top > y_bot + 0.012:
                profile.append((float(z), y_bot, y_top))
    if len(profile) < 2:
        bm_fin_ref.free()
        return bmesh.new()

    bm = bmesh.new()
    hw = 0.0032
    rings = []
    for z, yb, yt in profile:
        ym = 0.5 * (yb + yt)
        rings.append([
            (0.0, yt, z),
            (hw * 0.72, yt - 0.003, z),
            (hw, yt - 0.009, z),
            (hw, ym, z),
            (hw, yb, z),
        ])
    v_p, v_n = add_symmetric_quad_grid(bm, rings, close_x0_top=True, close_x0_bot=False)
    last_p, last_n = v_p[-1], v_n[-1]
    for k in range(len(last_p) - 1):
        vs = list(dict.fromkeys([last_p[k], last_p[k + 1], last_n[k + 1], last_n[k]]))
        if len(vs) >= 3:
            try:
                bm.faces.new(vs)
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    shrinkwrap_and_relax(bm, bvh_fin, iters=3, relax=0.14, max_snap=0.025, lock_x0=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm_fin_ref.free()
    return bm


# ---------------------------------------------------------------------------
# INTERIOR DUCTS (Body_ducts, carbon_matte — interior only)
# ---------------------------------------------------------------------------

def build_interior_ducts():
    bm = bmesh.new()

    def add_open_tube(rings_xyz, close_back=True):
        grid = [[bm.verts.new(car_to_bl(*p)) for p in ring] for ring in rings_xyz]
        nr, np_ = len(grid), len(grid[0])
        for r in range(nr - 1):
            for k in range(np_):
                k2 = (k + 1) % np_
                try:
                    bm.faces.new([grid[r][k], grid[r][k2], grid[r + 1][k2], grid[r + 1][k]])
                except ValueError:
                    pass
        if close_back and nr >= 2:
            cx = sum(p[0] for p in rings_xyz[-1]) / np_
            cy = sum(p[1] for p in rings_xyz[-1]) / np_
            cz = sum(p[2] for p in rings_xyz[-1]) / np_
            vc = bm.verts.new(car_to_bl(cx, cy, cz))
            for k in range(np_):
                k2 = (k + 1) % np_
                try:
                    bm.faces.new([grid[-1][k], grid[-1][k2], vc])
                except ValueError:
                    pass

    # 1. Roll-hoop airbox dark tunnel (recessed cleanly INSIDE the roll hoop collar)
    rh_rings = []
    for z, rx, ry_top, ry_bot in (
        (-0.140, 0.072, 0.960, 0.840),
        (-0.230, 0.065, 0.950, 0.850),
        (-0.340, 0.052, 0.935, 0.860),
    ):
        cy, ry = 0.5 * (ry_top + ry_bot), 0.5 * (ry_top - ry_bot)
        ring = []
        for k in range(18):
            th = 2.0 * math.pi * k / 18
            sx, cs = math.sin(th), math.cos(th)
            ring.append((rx * sx * (1.0 - 0.18 * max(0.0, cs)), cy + ry * cs, z))
        rh_rings.append(ring)
    add_open_tube(rh_rings, close_back=True)

    # 2. Sidepod radiator inlet dark tunnels (recessed cleanly INSIDE the open letterbox mouth)
    for sign in (1.0, -1.0):
        sp_rings = []
        for z, x_in, x_out, y_bot, y_top in (
            (0.57, 0.32, 0.54, 0.46, 0.56),
            (0.45, 0.33, 0.52, 0.45, 0.55),
            (0.34, 0.34, 0.48, 0.44, 0.54),
        ):
            cx, cy = 0.5 * (x_in + x_out), 0.5 * (y_bot + y_top)
            rx, ry = 0.5 * (x_out - x_in), 0.5 * (y_top - y_bot)
            ring = []
            for k in range(16):
                th = 2.0 * math.pi * k / 16
                c, s = math.cos(th), math.sin(th)
                px = cx + math.copysign(abs(c) ** 0.65, c) * rx
                py = cy + math.copysign(abs(s) ** 0.65, s) * ry
                ring.append((sign * px, py, z))
            if sign < 0:
                ring.reverse()
            sp_rings.append(ring)
        add_open_tube(sp_rings, close_back=True)

    # 3. Rear engine-cover cooling exit dark recess (tucked cleanly INSIDE rear cannon opening)
    ex_rings = []
    for z, rx, y_bot, y_top in (
        (-1.60, 0.115, 0.370, 0.485),
        (-1.50, 0.120, 0.370, 0.495),
        (-1.38, 0.105, 0.375, 0.490),
    ):
        cy, ry = 0.5 * (y_bot + y_top), 0.5 * (y_top - y_bot)
        ring = []
        for k in range(18):
            th = 2.0 * math.pi * k / 18
            c, s = math.cos(th), math.sin(th)
            ring.append((math.copysign(abs(c) ** 0.6, c) * rx, cy + math.copysign(abs(s) ** 0.6, s) * ry, z))
        ex_rings.append(ring)
    add_open_tube(ex_rings, close_back=True)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


# ---------------------------------------------------------------------------
# Entry point: assemble Body_shell + Body_ducts
# ---------------------------------------------------------------------------

def merge_bmeshes(bms):
    out = bmesh.new()
    for src in bms:
        if len(src.verts) == 0:
            continue
        me = bpy.data.meshes.new('_tmp_merge')
        src.to_mesh(me)
        out.from_mesh(me)
        bpy.data.meshes.remove(me)
    out.normal_update()
    return out


def build_upper_body(bm_upper, bm_all, coll, parent):
    """Build complete fitted upper body: Body_shell (exterior) + Body_ducts (interior)."""
    bvh_all = BVHTree.FromBMesh(bm_all)

    bm_nose = build_fitted_nose_monocoque(bm_all)
    bm_ck = build_fitted_cockpit_monocoque(bm_all)
    bm_rear, bm_mid = build_fitted_main_body(bm_upper, bm_all)
    bm_visor = build_fitted_sidepod_front(bm_upper)
    bm_fin = build_fitted_shark_fin(bm_upper)

    print('[fit_upper] Per-patch face-area fit against REF_BODY_TARGET:')
    for name, b in (
        ('nose', bm_nose), ('cockpit_bridge', bm_ck), ('mid_sidepod', bm_mid),
        ('rear_cover', bm_rear), ('visor', bm_visor), ('shark_fin', bm_fin),
    ):
        report_patch_fit(name, b, bvh_all)

    bm_shell = merge_bmeshes([bm_nose, bm_ck, bm_mid, bm_rear, bm_visor, bm_fin])
    for b in (bm_nose, bm_ck, bm_mid, bm_rear, bm_visor, bm_fin):
        b.free()

    ob_shell = bmesh_to_object(
        'Body_shell', bm_shell, parent=parent, coll=coll,
        smooth=True, subsurf_levels=1, role='paint',
    )
    f1.apply_modifiers(ob_shell)

    # Final micro-shrinkwrap pass on subdivided shell against full REF_BODY_TARGET
    # (pinning shark fin, compact rolled cockpit rim, and bottom floor-skirt edge)
    bm_s = bmesh.new()
    bm_s.from_mesh(ob_shell.data)
    bm_s.verts.ensure_lookup_table()
    pinned = set()
    for v in bm_s.verts:
        xc, yc, zc = bl_to_car(v.co)
        if abs(xc) < 0.015 and -1.54 <= zc <= -0.52 and yc > 0.56:
            pinned.add(v)
        if -0.08 <= zc <= 0.76 and abs(xc) < 0.210 and yc > 0.50:
            pinned.add(v)
        if yc < 0.130 and zc < 1.10:
            pinned.add(v)
    shrinkwrap_and_relax(bm_s, bvh_all, pinned_verts=pinned, iters=2, relax=0.16, max_snap=0.016, lock_x0=True)
    bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
    bm_s.to_mesh(ob_shell.data)
    ob_shell.data.update()
    bm_s.free()

    bm_ducts = build_interior_ducts()
    ob_ducts = bmesh_to_object(
        'Body_ducts', bm_ducts, parent=parent, coll=coll,
        smooth=True, subsurf_levels=0, role='carbon_matte',
    )

    return ob_shell, ob_ducts
