import os, sys, numpy as np
import bpy, bmesh
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'lib'))
sys.path.insert(0, HERE)
import ref_target, fit_upper

bm_all, bm_up, bm_fl = ref_target.extract_reference_bmeshes()
bvh_all = BVHTree.FromBMesh(bm_all)

# Check where Body_shell vertices lie along Z and where OURS->REF > 6mm!
ob_glb = None
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.abspath('assets/models/parts/car_body.glb'))
shell = bpy.data.objects['Body_shell']
me = shell.data
pts = []
errs = []
for p in me.polygons:
    c = shell.matrix_world @ p.center
    loc, n, i, d = bvh_all.find_nearest(c)
    pts.append((c.x, c.z, -c.y, p.area, d * 1000.0))

print('=== Body_shell FACE-AREA ERROR BY Z BAND ===')
for z0 in np.arange(-1.75, 3.00, 0.25):
    z1 = z0 + 0.25
    sub = [q for q in pts if z0 <= q[2] < z1]
    if not sub:
        print(f'  z[{z0:+.2f},{z1:+.2f}]: NO FACES!')
        continue
    area = sum(q[3] for q in sub)
    bad_area = sum(q[3] for q in sub if q[4] > 6.0)
    xs = [abs(q[0]) for q in sub]
    ys = [q[1] for q in sub]
    ds = [q[4] for q in sub]
    print(f'  z[{z0:+.2f},{z1:+.2f}]: n={len(sub):4d} area={area:.3f}m2 w6={100*(1-bad_area/area):5.1f}% p50={np.median(ds):5.1f} max={max(ds):5.1f} | Xmax={max(xs):.2f} Y[{min(ys):.2f},{max(ys):.2f}]')

bm_all.free(); bm_up.free(); bm_fl.free()
