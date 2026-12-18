import os, sys, math
import bpy, bmesh
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'lib'))
sys.path.insert(0, HERE)
import ref_target

bm_all, bm_up, bm_fl = ref_target.extract_reference_bmeshes()

# Save clean blend for fast reuse
import f1
f1.reset()
coll = f1.collection('RefTarget')
for name, bm in (('REF_BODY_TARGET', bm_all), ('REF_UPPER_TARGET', bm_up), ('REF_FLOOR_TARGET', bm_fl)):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
bpy.ops.wm.save_as_mainfile(filepath='/tmp/ref_targets.blend')

def trace_slice_chains(bm_src, z_car, min_x=-0.002):
    """Bisect bm_src at y_bl = -z_car and trace connected 2D chains in car (x, y) for x >= min_x."""
    bm = bm_src.copy()
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    res = bmesh.ops.bisect_plane(
        bm, geom=geom, dist=1e-5,
        plane_co=Vector((0.0, -z_car, 0.0)),
        plane_no=Vector((0.0, 1.0, 0.0)),
        clear_inner=False, clear_outer=False,
    )
    cut_edges = [g for g in res['geom_cut'] if isinstance(g, bmesh.types.BMEdge)]
    # Keep edges with at least one vert at x >= min_x
    adj = {}
    for e in cut_edges:
        v0, v1 = e.verts[0], e.verts[1]
        if v0.co.x < min_x and v1.co.x < min_x:
            continue
        adj.setdefault(v0.index, []).append((v1.index, (v1.co.x, v1.co.z)))
        adj.setdefault(v1.index, []).append((v0.index, (v0.co.x, v0.co.z)))
    verts_xy = {}
    for e in cut_edges:
        for v in e.verts:
            verts_xy[v.index] = (v.co.x, v.co.z)

    visited = set()
    chains = []
    for vid in list(adj.keys()):
        if vid in visited:
            continue
        # Walk BFS/chain
        comp = []
        stack = [vid]
        visited.add(vid)
        while stack:
            cur = stack.pop()
            comp.append(verts_xy[cur])
            for nxt, _ in adj.get(cur, []):
                if nxt not in visited:
                    visited.add(nxt)
                    stack.append(nxt)
        if len(comp) >= 4:
            xs = [p[0] for p in comp]
            ys = [p[1] for p in comp]
            chains.append((len(comp), round(min(xs), 3), round(max(xs), 3), round(min(ys), 3), round(max(ys), 3)))
    bm.free()
    chains.sort(key=lambda c: -c[0])
    return chains

for z in [2.90, 2.50, 1.80, 1.10, 0.72, 0.60, 0.40, 0.15, -0.05, -0.15, -0.35, -0.75, -1.15, -1.45, -1.62]:
    ch = trace_slice_chains(bm_up, z)
    print(f'UP z={z:+.2f}: {len(ch)} chains -> top3={ch[:3]}')

print('--- FLOOR SLICES ---')
for z in [1.30, 1.00, 0.80, 0.40, 0.00, -0.60, -1.25, -1.55, -1.85, -2.15, -2.35]:
    ch = trace_slice_chains(bm_fl, z)
    print(f'FL z={z:+.2f}: {len(ch)} chains -> top3={ch[:3]}')

bm_all.free(); bm_up.free(); bm_fl.free()
