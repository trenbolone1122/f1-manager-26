import bpy, bmesh, math
from mathutils import Vector

bpy.ops.wm.open_mainfile(filepath='/tmp/ref_targets.blend')
ob = bpy.data.objects['REF_UPPER_TARGET']
bm = bmesh.new()
bm.from_mesh(ob.data)
bm.verts.ensure_lookup_table()

# Extract triangles into simple lists for fast plane slicing
tris = []
bm.faces.ensure_lookup_table()
bmesh.ops.triangulate(bm, faces=bm.faces)
for f in bm.faces:
    vs = [(v.co.x, v.co.z, -v.co.y) for v in f.verts]  # (x_car, y_car, z_car)
    n = (f.normal.x, f.normal.z, -f.normal.y)
    tris.append((vs[0], vs[1], vs[2], n))

def slice_z(z0):
    segs = []
    for p0, p1, p2, n in tris:
        zs = (p0[2], p1[2], p2[2])
        if (zs[0] < z0 and zs[1] < z0 and zs[2] < z0) or (zs[0] > z0 and zs[1] > z0 and zs[2] > z0):
            continue
        pts = []
        edges = ((p0, p1), (p1, p2), (p2, p0))
        for a, b in edges:
            za, zb = a[2], b[2]
            if (za - z0) * (zb - z0) <= 0 and za != zb:
                t = (z0 - za) / (zb - za)
                if 0.0 <= t <= 1.0:
                    pts.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
        if len(pts) >= 2:
            a, b = pts[0], pts[1]
            if (a[0] - b[0])**2 + (a[1] - b[1])**2 > 1e-10:
                # Orient segment so outward 2D normal (nx, ny) is to the RIGHT of (a->b)
                dx, dy = b[0] - a[0], b[1] - a[1]
                # right normal of (dx, dy) is (dy, -dx)
                if dy * n[0] - dx * n[1] < 0:
                    a, b = b, a
                segs.append((a, b))
    return segs

def trace_loops(segs):
    # Snap endpoints to 0.2mm grid
    def key(p): return (round(p[0] * 5000), round(p[1] * 5000))
    nxt = {}
    for a, b in segs:
        ka, kb = key(a), key(b)
        if ka != kb:
            nxt.setdefault(ka, []).append((kb, a, b))
    used = set()
    chains = []
    for ka in list(nxt.keys()):
        for idx, (kb, a, b) in enumerate(nxt[ka]):
            if (ka, idx) in used:
                continue
            used.add((ka, idx))
            pts = [a, b]
            cur = kb
            while cur in nxt:
                found = False
                for j, (kn, pa, pb) in enumerate(nxt[cur]):
                    if (cur, j) not in used:
                        used.add((cur, j))
                        pts.append(pb)
                        cur = kn
                        found = True
                        break
                if not found:
                    break
            if len(pts) >= 5:
                chains.append(pts)
    chains.sort(key=lambda c: -len(c))
    return chains

print('=== Z SLICES (+X outer contour sample) ===')
for z in [2.70, 1.80, 1.10, 0.72, 0.64, 0.56, 0.45, 0.25, 0.05, -0.10, -0.25, -0.50, -0.80, -1.10, -1.35, -1.55, -1.64]:
    segs = [s for s in slice_z(z) if s[0][0] >= -0.005 or s[1][0] >= -0.005]
    # Also compute envelope at several y bands on x >= 0
    xs_pos = [p[0] for s in segs for p in s if p[0] >= 0]
    ys_pos = [p[1] for s in segs for p in s if p[0] >= 0]
    bands = []
    for y_lo, y_hi in [(0.12, 0.22), (0.22, 0.35), (0.35, 0.50), (0.50, 0.65), (0.65, 0.85), (0.85, 1.02)]:
        bx = [p[0] for s in segs for p in s if p[0] >= 0 and y_lo <= p[1] < y_hi]
        if bx:
            bands.append(f'y[{y_lo:.2f}]:{min(bx):.2f}..{max(bx):.2f}')
    print(f'z={z:+.2f}: ' + ' | '.join(bands))

print('=== X SLICES (sidepod visor/inlet z_max by y) ===')
def slice_x(x0):
    pts = []
    for p0, p1, p2, n in tris:
        xs = (p0[0], p1[0], p2[0])
        if (xs[0] < x0 and xs[1] < x0 and xs[2] < x0) or (xs[0] > x0 and xs[1] > x0 and xs[2] > x0):
            continue
        for a, b in ((p0, p1), (p1, p2), (p2, p0)):
            xa, xb = a[0], b[0]
            if (xa - x0) * (xb - x0) <= 0 and xa != xb:
                t = (x0 - xa) / (xb - xa)
                if 0.0 <= t <= 1.0:
                    pts.append((a[2] + t * (b[2] - a[2]), a[1] + t * (b[1] - a[1])))  # (z, y)
    return pts

for x in [0.005, 0.10, 0.22, 0.32, 0.42, 0.52, 0.62, 0.70]:
    pts = slice_x(x)
    bands = []
    for y_lo, y_hi in [(0.15, 0.30), (0.30, 0.45), (0.45, 0.58), (0.58, 0.70), (0.70, 0.85), (0.85, 1.02)]:
        bz = [p[0] for p in pts if y_lo <= p[1] < y_hi]
        if bz:
            bands.append(f'y[{y_lo:.2f}]:z={min(bz):+.2f}..{max(bz):+.2f}')
    print(f'x={x:.3f}: ' + ' | '.join(bands))
