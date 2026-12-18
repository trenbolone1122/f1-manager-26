"""Clean measuring-reference target extraction from /root/ref/parts/ref_all.blend.

Isolates the car body + floor/diffuser/fences/crash-structure/exhaust from non-body parts
(wheels, front/rear/beam wings, halo, mirrors, T-cam, suspension arms, brake scoops) so we
can fit our own clean quad topology cleanly to the exact reference surfaces.
"""
import os, sys, math
import bpy, bmesh
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'lib'))
import f1


def _mono_nose_w(z):
    """Tight half-width envelope of nose & front monocoque (z in [1.15, 3.05])
    that cleanly excludes the 4 front suspension wishbone/pushrod stubs (x=0.20..0.30)."""
    if z >= 2.85:
        return 0.125
    if z >= 2.20:
        t = (z - 2.20) / (2.85 - 2.20)
        return 0.152 * (1 - t) + 0.125 * t
    if z >= 1.24:
        # Measured real nose/monocoque half-width: 0.140 at z=2.20 -> 0.219 at z=1.25.
        # Add +12 mm margin so true skin stays intact while all wishbone stubs are stripped!
        t = (z - 1.24) / (2.20 - 1.24)
        return 0.232 * (1 - t) + 0.152 * t
    if z >= 1.05:
        t = (z - 1.05) / (1.24 - 1.05)
        return 0.265 * (1 - t) + 0.232 * t
    return 0.315


def _nose_bot_y(z):
    """Bottom height of the nose cleanly above front wing & front-wing pylon stubs (z in [2.15, 3.05])."""
    if z <= 2.25:
        return 0.252
    if z <= 2.65:
        t = (z - 2.25) / 0.40
        return 0.252 * (1 - t) + 0.215 * t
    if z <= 2.88:
        t = (z - 2.65) / 0.23
        return 0.215 * (1 - t) + 0.205 * t
    t = min(1.0, (z - 2.88) / 0.14)
    return 0.205 * (1 - t) + 0.195 * t


def is_excluded_face(cx, cy, cz):
    """Return True if face centre (car frame: x left, y up, z fwd) belongs to a NOT-ours part."""
    ax = abs(cx)

    # 1) T-cam & T-cam stalk
    if cy > 1.006:
        return True

    # 2) Front wing, endplates, flaps, and front wing pylons
    if cz > 2.18:
        if ax > _mono_nose_w(cz):
            return True
        if cy < _nose_bot_y(cz):
            return True

    # 3) Front suspension arms, pushrods, trackrods, brake ducts, and nose cameras
    if 1.16 < cz <= 2.22:
        if ax > _mono_nose_w(cz):
            return True
        if cz > 1.38 and cy < 0.195:
            return True

    # 4) Halo hoop & front pillar (above cockpit rim / front monocoque deck)
    if -0.02 < cz < 1.06:
        t_h = max(0.0, min(1.0, (0.95 - cz) / 0.97))
        y_halo_cut = 0.680 + 0.048 * t_h
        if cy > y_halo_cut:
            return True
    if -0.14 < cz <= -0.02 and ax > 0.145 and cy > 0.728:
        return True

    # 5) Mirrors & mirror stalks (keep sidepod top shoulder up to y = 0.638 intact!)
    if 0.35 < cz < 1.02 and ax > 0.36 and cy > 0.638:
        return True
    if 0.58 < cz < 0.88 and ax > 0.30 and cy > 0.650:
        return True

    # 6) Rear wing, rear wing endplates, rear wing pylons, and beam wing
    if cz < -1.62 and cy > 0.575:
        return True
    if cz < -1.76 and cy > 0.445 and ax > 0.085:
        return True
    if cz < -1.96 and cy > 0.355 and ax > 0.075:
        return True
    if cz < -1.80 and cy > 0.440:
        return True

    # 7) Rear suspension wishbones, driveshafts, pushrods, rear brake-duct winglets
    if -2.18 < cz < -1.24:
        t_d = max(0.0, min(1.0, (-1.28 - cz) / 0.90))
        y_diff_cap = 0.115 + 0.235 * (t_d ** 1.35)
        if cz < -1.35 and ax > 0.520 and cy > 0.105:
            return True
        if cz > -1.78:
            t_ec = (-1.24 - cz) / 0.54
            x_ec = 0.355 * (1 - t_ec) + 0.155 * t_ec
        else:
            t_ec = min(1.0, (-1.78 - cz) / 0.40)
            x_ec = 0.155 * (1 - t_ec) + 0.075 * t_ec
        if cy > y_diff_cap and ax > x_ec:
            return True

    if cz < -1.65 and ax > 0.515:
        return True

    return False


def is_floor_face(cx, cy, cz):
    """Classify a face in REF_BODY_TARGET as Floor/Diffuser/Fences/Bib/CrashBox vs Upper Body."""
    ax = abs(cx)
    if cz < -1.67:
        return True
    # Outboard front floor bargeboard / winglet (strictly outboard of sidepod body x > 0.695)
    if 0.44 < cz < 1.28 and ax > 0.695 and cy < 0.48:
        return True
    # Front floor deck / tunnel roof outboard of monocoque sidewalls (keep monocoque ax <= 0.345 intact!)
    if 0.66 < cz < 1.28 and ax > 0.345 and cy < 0.25:
        return True
    if 0.85 < cz < 1.42 and ax > 0.32 and cy < 0.165:
        return True
    if cz <= 0.95 and cy < 0.105:
        return True
    if -1.67 <= cz <= -1.25:
        t = (-1.25 - cz) / 0.42
        if cy < 0.09 + 0.21 * t:
            return True
    return False


def extract_reference_bmeshes():
    """Return (bm_all_target, bm_upper, bm_floor) in Blender car frame from /root/ref/parts/ref_all.blend."""
    bpy.ops.wm.open_mainfile(filepath='/root/ref/parts/ref_all.blend')
    o = bpy.data.objects['REF_ALL']
    bm = bmesh.new()
    bm.from_mesh(o.data)
    cl = bm.faces.layers.int.get('comp')

    del_faces = []
    for f in bm.faces:
        cid = f[cl] if cl else 0
        if cid not in (0, 4):
            del_faces.append(f)
            continue
        if cid == 0:
            c = f.calc_center_median()
            if is_excluded_face(c.x, c.z, -c.y):
                del_faces.append(f)

    bmesh.ops.delete(bm, geom=del_faces, context='FACES')

    bm.faces.ensure_lookup_table()
    visited = set()
    small = []
    for f in bm.faces:
        if f.index in visited:
            continue
        comp_f = []
        stack = [f]
        visited.add(f.index)
        while stack:
            cur = stack.pop()
            comp_f.append(cur)
            for e in cur.edges:
                for lf in e.link_faces:
                    if lf.index not in visited:
                        visited.add(lf.index)
                        stack.append(lf)
        if len(comp_f) < 60:
            small.extend(comp_f)
    if small:
        bmesh.ops.delete(bm, geom=small, context='FACES')

    bm_upper = bm.copy()
    bm_floor = bm.copy()
    bmesh.ops.delete(bm_upper, geom=[f for f in bm_upper.faces if is_floor_face(f.calc_center_median().x, f.calc_center_median().z, -f.calc_center_median().y)], context='FACES')
    bmesh.ops.delete(bm_floor, geom=[f for f in bm_floor.faces if not is_floor_face(f.calc_center_median().x, f.calc_center_median().z, -f.calc_center_median().y)], context='FACES')
    return bm, bm_upper, bm_floor


def load_reference_target_objects(coll=None):
    """Build REF_BODY_TARGET, REF_UPPER_TARGET, REF_FLOOR_TARGET into scene."""
    bm_all, bm_up, bm_fl = extract_reference_bmeshes()
    f1.reset()
    if coll is None:
        coll = f1.collection('RefTarget')
    objs = {}
    for name, bm in (('REF_BODY_TARGET', bm_all), ('REF_UPPER_TARGET', bm_up), ('REF_FLOOR_TARGET', bm_fl)):
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        for p in me.polygons:
            p.use_smooth = True
        objs[name] = ob
        print(f'[ref_target] {name:18s}: {len(me.vertices):7,d} verts, {len(me.polygons):7,d} faces')
    return objs


if __name__ == '__main__':
    objs = load_reference_target_objects()
    bpy.ops.wm.save_as_mainfile(filepath='/tmp/ref_targets.blend')
    print('[ref_target] saved /tmp/ref_targets.blend')
