# Gear-only and multi-LOD exterior driver builder:
#   - assets/models/parts/driver.glb       (Hero gear: Helmet + HANS + 6-point harness + belt tags)
#   - assets/models/parts/driver_lod1.glb  (Multi-LOD static exterior driver: LOD0/LOD1/LOD2 for rivals
#                                           and player outside views, <= 9k tris / 3 draws at LOD0)
#
# The rigged driver body & five-finger gloved hands live untouched in
# assets/models/parts/driver_body.glb (byte-identical copy of the generated skinned rig)
# and are posed, animated, and tinted at runtime in js/drive/cockpit/driver.js.
#
# Run from workspace root (via tools/pod.sh blender driver ...):
#   blender --background --python assets-src/blender/driver/build_driver.py
import os
import sys
import time
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
if os.path.join(ROOT, 'assets-src', 'blender', 'lib') not in sys.path:
    sys.path.insert(0, os.path.join(ROOT, 'assets-src', 'blender', 'lib'))

import f1
import helmet as HELMET
import hans_harness as HH
import exterior_lod as EXT_LOD

OUT_MODELS = os.path.join(ROOT, 'assets', 'models', 'parts')


def _count_tris(objs):
    deps = bpy.context.evaluated_depsgraph_get()
    tot = 0
    for o in objs:
        if o.type != 'MESH':
            continue
        eo = o.evaluated_get(deps)
        me = eo.to_mesh()
        me.calc_loop_triangles()
        tot += len(me.loop_triangles)
        eo.to_mesh_clear()
    return tot


def main():
    t0 = time.time()
    os.makedirs(OUT_MODELS, exist_ok=True)
    ext_only = '--ext-only' in sys.argv

    f1.reset()

    coll_gear = f1.collection('driver_gear')
    coll_lod1 = f1.collection('driver_lod1')

    # 1. Build F1 helmet at SPEC['helmet_centre'] (polar UV0 matching js/helmet.js)
    print('=== Building helmet ===')
    helmet_root, helmet_objs, hans_anchors = HELMET.build_helmet(coll=coll_gear)

    # 2. Build carbon HANS device + 6-point FIA harness (conforms to seated torso profile)
    print('=== Building HANS & 6-point harness ===')
    hh_objs = HH.build_hans_and_harness(hans_anchors=hans_anchors, coll=coll_gear, body_ob=None)

    gear_objs = list(helmet_objs) + list(hh_objs)

    # 3. Build multi-LOD static exterior driver pack (LOD0/LOD1/LOD2) from posed 0-deg body + gear + Wheel_ExteriorProxy
    print('=== Building multi-LOD exterior driver (driver_lod1.glb) ===')
    lod1_objs = EXT_LOD.build_exterior_driver_lods(gear_objs, coll=coll_lod1)

    gear_tris = _count_tris(gear_objs)
    lod1_tris = _count_tris(lod1_objs)
    print(f'[budget] driver.glb (hero gear only)      : {gear_tris:,} tris')
    print(f'[budget] driver_lod1.glb (all ext LODs)   : {lod1_tris:,} tris')

    driver_glb = os.path.join(OUT_MODELS, 'driver.glb')
    driver_lod1_glb = os.path.join(OUT_MODELS, 'driver_lod1.glb')

    if not ext_only:
        f1.export_glb(driver_glb, gear_objs, apply=True)
    EXT_LOD.export_exterior_glb(driver_lod1_glb, lod1_objs)
    print(f'[export] completed ({time.time() - t0:.1f}s)')


if __name__ == '__main__':
    main()
