import os, sys, numpy as np
import bpy, bmesh
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'lib'))
sys.path.insert(0, HERE)
import ref_target, fit_upper

bm_all, bm_up, bm_fl = ref_target.extract_reference_bmeshes()
bvh_all = BVHTree.FromBMesh(bm_all)

patches = {
    'nose': fit_upper.build_fitted_nose_monocoque(bm_up),
    'cockpit_bridge': fit_upper.build_fitted_cockpit_monocoque(bm_up),
    'visor': fit_upper.build_fitted_sidepod_front(bm_up),
    'shark_fin': fit_upper.build_fitted_shark_fin(bm_up),
}
bm_rear, bm_mid = fit_upper.build_fitted_main_body(bm_up)
patches['mid_sidepod'] = bm_mid
patches['rear_cover'] = bm_rear

for name, bm in patches.items():
    if len(bm.verts) == 0:
        print(f'{name:16s}: EMPTY!')
        continue
    xs = [v.co.x for v in bm.verts]
    ys = [v.co.z for v in bm.verts]
    zs = [-v.co.y for v in bm.verts]
    dists = []
    for v in bm.verts:
        loc, n, i, d = bvh_all.find_nearest(v.co)
        dists.append(d * 1000.0)
    d = np.array(dists)
    w6 = 100.0 * np.mean(d <= 6.0)
    print(f'{name:16s}: f={len(bm.faces):4d}  X[{min(xs):+.2f},{max(xs):+.2f}] Y[{min(ys):.2f},{max(ys):.2f}] Z[{min(zs):+.2f},{max(zs):+.2f}]  p50={np.median(d):5.1f} p95={np.percentile(d,95):5.1f} w6={w6:5.1f}%')
    bm.free()

bm_all.free(); bm_up.free(); bm_fl.free()
