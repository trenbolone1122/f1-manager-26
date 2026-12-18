# Review-only loader for the actual steering_wheel.glb (falling back to a procedural replica if
# missing) mounted on a rotatable 'review-wheel-pivot' empty whose matrix matches js/drive/cockpit/wheel.js
# exactly at any steering angle (0, +90, -90 deg).
# Every object created here is prefixed 'review-' so f1.export_glb() NEVER exports it.
import os, math
import bpy, bmesh
from mathutils import Vector, Matrix
import f1
import common as C

ROOT_DIR = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
WHEEL_GLB = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'steering_wheel.glb')
CAR_BODY_GLB = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'car_body.glb')


def wheel_pivot_matrix_bl(steer_rad=0.0):
    """Exact 4x4 Blender world matrix mapping steering_wheel.glb local coords -> car Blender coords
    at steering lock `steer_rad`, matching wheel.js (rotation.order='XZY', rx=+0.22, rz=-steer_rad).
    """
    o = f1.V(*C.wheel_to_car((0.0, 0.0, 0.0), steer_rad))
    vx = f1.V(*C.wheel_to_car((1.0, 0.0, 0.0), steer_rad)) - o
    vy = f1.V(*C.wheel_to_car((0.0, 0.0, -1.0), steer_rad)) - o  # local +Y Blender = -Z wheel
    vz = f1.V(*C.wheel_to_car((0.0, 1.0, 0.0), steer_rad)) - o   # local +Z Blender = +Y wheel
    m = Matrix((vx, vy, vz)).transposed().to_4x4()
    m.translation = o
    return m


def set_review_wheel_steer(pivot, steer_rad=0.0):
    """Rotate review-wheel-pivot to exact steering angle `steer_rad`."""
    if pivot is not None:
        pivot.matrix_world = wheel_pivot_matrix_bl(steer_rad)
        bpy.context.view_layer.update()


def build_review_wheel(coll=None):
    """Import actual steering_wheel.glb as review-only objects under review-wheel-pivot.
    Returns (pivot_empty, list_of_review_objects).
    """
    coll = coll or f1.collection('review-helpers')
    pivot = bpy.data.objects.new('review-wheel-pivot', None)
    f1.link(pivot, coll)
    pivot.matrix_world = wheel_pivot_matrix_bl(0.0)
    objs = [pivot]

    if os.path.exists(WHEEL_GLB):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=WHEEL_GLB)
        imported = [o for o in bpy.data.objects if o not in before]
        for o in imported:
            o.name = f'review-sw-{o.name}'
            # Reparent top-level imported nodes cleanly under review-wheel-pivot
            if o.parent is None:
                o.parent = pivot
            f1.link(o, coll)
            objs.append(o)
        bpy.context.view_layer.update()
        print(f'[review] loaded real steering_wheel.glb ({len(imported)} nodes)')
        return pivot, objs

    # Fallback procedural wheel if steering_wheel.glb is unavailable
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        pts_w = C.grip_curve(sgn, 40)
        ob_grip = C.build_tube(
            f'review-wheel-grip-{tag}', pts_w, C.grip_radius, seg=16,
            role='rubber', ref=(0, 0, 1), cap_a=True, cap_b=True, coll=coll
        )
        ob_grip.parent = pivot
        objs.append(ob_grip)
    return pivot, objs


def load_review_car_body(coll=None):
    """Optionally load car_body.glb as review-only exterior context (prefixed review-)."""
    if not os.path.exists(CAR_BODY_GLB):
        return []
    coll = coll or f1.collection('review-helpers')
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=CAR_BODY_GLB)
    imported = [o for o in bpy.data.objects if o not in before]
    for o in imported:
        o.name = f'review-car-{o.name}'
        f1.link(o, coll)
    print(f'[review] loaded car_body.glb ({len(imported)} nodes)')
    return imported
