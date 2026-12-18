"""Review-only stand-in car body and wheels (or read-only import of real parts if available).
All created/imported objects are prefixed with `review-` so they are never exported."""
import os
import math
import bpy
import bmesh
from mathutils import Vector
import f1
import geom


def _import_glb_readonly(path, prefix):
    if not os.path.isfile(path):
        return []
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    added = [o for o in bpy.data.objects if o not in before]
    for o in added:
        if not o.name.startswith('review-'):
            o.name = f'{prefix}{o.name}'
    print(f'[aero-review] imported read-only {path}: {len(added)} objects')
    return added


def _make_standin_mat(name, color, rough=0.45, metal=0.0, coat=0.3):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1.0)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if 'Coat Weight' in p.inputs:
        p.inputs['Coat Weight'].default_value = coat
    return m


def _build_standin_body(coll):
    """Clean neutral-grey stand-in body shell matching f1.SPEC for fit & visual inspection."""
    S = f1.SPEC
    bm = bmesh.new()

    # Lofted nose + monocoque + engine cover + rear crash structure along Z
    # Each station: (z, half_w_top, half_w_bot, y_top, y_bot)
    body_stations = [
        (3.02, 0.045, 0.040, 0.255, 0.195),  # nose tip
        (2.88, 0.095, 0.092, 0.315, 0.225),  # above front wing nose pylons (pylons end at y=0.250)
        (2.65, 0.118, 0.110, 0.385, 0.240),
        (2.15, 0.145, 0.135, 0.495, 0.265),  # nose camera pod zone (x=+-0.115..0.268, y=0.430)
        (1.65, 0.185, 0.170, 0.585, 0.220),
        (1.15, 0.225, 0.210, 0.640, 0.100),  # ahead of halo pillar foot (0, 0.645, 1.01)
        (0.95, 0.245, 0.230, 0.650, 0.055),
        (0.80, 0.265, 0.250, 0.652, 0.045),  # front of cockpit / mirror inner stay
        (0.35, 0.285, 0.270, 0.675, 0.042),  # cockpit sides
        (-0.11, 0.285, 0.260, 0.708, 0.045), # halo rear mounts (+-0.268, 0.705, -0.115)
        (-0.34, 0.220, 0.250, 1.028, 0.048), # roll hoop top (0, 1.03, -0.36)
        (-0.85, 0.190, 0.230, 0.900, 0.052),
        (-1.45, 0.140, 0.190, 0.740, 0.055),
        (-1.90, 0.105, 0.125, 0.560, 0.220), # gearbox / rear pylon base
        (-2.38, 0.045, 0.042, 0.400, 0.280), # rear crash structure tip -> rain light (0, 0.34, -2.40)
    ]
    secs = []
    for z, wt, wb, yt, yb in body_stations:
        n_p = 20
        ring = []
        for k in range(n_p):
            ang = 2.0 * math.pi * k / n_p
            ca, sa = math.cos(ang), math.sin(ang)
            hw = wt if sa >= 0 else wb
            ym = 0.5 * (yt + yb)
            hy = 0.5 * (yt - yb)
            # Soft super-ellipse cross-section
            px = math.copysign(abs(ca) ** 0.85, ca) * hw
            py = ym + math.copysign(abs(sa) ** 0.85, sa) * hy
            ring.append((px, py, z))
        secs.append(ring)
    geom.add_loft_to_bmesh(bm, secs, cap_start=True, cap_end=True)

    # Simple sidepods (left & right) so mirror outer stays & wake deflectors read in context
    for side in (1.0, -1.0):
        sp_stations = [
            (0.75, 0.44, 0.22, 0.555, 0.12),
            (0.45, 0.66, 0.24, 0.560, 0.07),
            (-0.15, 0.68, 0.24, 0.520, 0.06),
            (-0.85, 0.56, 0.20, 0.440, 0.07),
            (-1.35, 0.32, 0.14, 0.360, 0.12),
        ]
        sp_secs = []
        for z, xo, xi, yt, yb in sp_stations:
            cx = 0.5 * (xo + xi)
            hw = 0.5 * (xo - xi)
            cy = 0.5 * (yt + yb)
            hy = 0.5 * (yt - yb)
            ring = []
            for k in range(16):
                ang = 2.0 * math.pi * k / 16
                px = side * (cx + hw * math.cos(ang))
                py = cy + hy * math.sin(ang)
                ring.append((px, py, z))
            if side < 0:
                ring.reverse()
            sp_secs.append(ring)
        geom.add_loft_to_bmesh(bm, sp_secs, cap_start=True, cap_end=True)

    # Simple flat floor slab (y = 0.030..0.055, z = -1.65..1.15, |x| <= 0.72)
    f_pts = [
        (-0.22, 0.032, 1.12), (0.22, 0.032, 1.12),
        (0.72, 0.038, 0.55), (0.72, 0.048, -1.25),
        (0.54, 0.055, -1.85), (-0.54, 0.055, -1.85),
        (-0.72, 0.048, -1.25), (-0.72, 0.038, 0.55),
    ]
    fl_secs = [
        [(x, y, z) for x, y, z in f_pts],
        [(x, y + 0.014, z) for x, y, z in f_pts],
    ]
    # Add floor as simple box
    v_bot = [bm.verts.new(Vector(p)) for p in fl_secs[0]]
    v_top = [bm.verts.new(Vector(p)) for p in fl_secs[1]]
    try:
        bm.faces.new(v_top)
        bm.faces.new(list(reversed(v_bot)))
        n_f = len(v_bot)
        for i in range(n_f):
            inxt = (i + 1) % n_f
            bm.faces.new((v_bot[i], v_bot[inxt], v_top[inxt], v_top[i]))
    except ValueError:
        pass

    # Exhaust pipe stub at rear centre (0, 0.50, -2.02..-2.18) to check rear pylon clearance
    geom.add_cylinder_to_bmesh(
        bm, (0.0, 0.495, -1.88), (0.0, 0.495, -2.14),
        0.042, 0.040, segs=18, mat_idx=0
    )

    body_ob = geom.make_mesh_from_bmesh('review-standin-body', bm, coll=coll)
    body_ob.data.materials.clear()
    body_ob.data.materials.append(_make_standin_mat('review-standin-mat', (0.14, 0.15, 0.17), rough=0.42, coat=0.2))
    return [body_ob]


def _build_standin_wheels(coll):
    """Four stand-in tyres at exact f1.SPEC positions and dimensions."""
    S = f1.SPEC
    objs = []
    tyre_mat = _make_standin_mat('review-standin-tyre', (0.025, 0.025, 0.027), rough=0.82, coat=0.0)
    rim_mat = _make_standin_mat('review-standin-rim', (0.06, 0.06, 0.065), rough=0.35, metal=0.6, coat=0.0)
    for name, ax, sx in (
        ('review-standin-wheel-fl', 'front', 1.0),
        ('review-standin-wheel-fr', 'front', -1.0),
        ('review-standin-wheel-rl', 'rear', 1.0),
        ('review-standin-wheel-rr', 'rear', -1.0),
    ):
        t = S[ax]
        z = S['axle_front_z'] if ax == 'front' else S['axle_rear_z']
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=48, radius=t['tyre_radius'], depth=t['tyre_width'],
            location=f1.V(sx * t['x'], t['tyre_radius'], z),
            rotation=(0.0, math.pi / 2.0, 0.0)
        )
        w = bpy.context.object
        w.name = name
        for p in w.data.polygons:
            p.use_smooth = True
        w.data.materials.clear()
        w.data.materials.append(tyre_mat)
        objs.append(w)

        # Rim face cylinder
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=32, radius=t['rim_radius'], depth=t['tyre_width'] + 0.004,
            location=f1.V(sx * t['x'], t['tyre_radius'], z),
            rotation=(0.0, math.pi / 2.0, 0.0)
        )
        r = bpy.context.object
        r.name = name + '-rim'
        r.data.materials.clear()
        r.data.materials.append(rim_mat)
        objs.append(r)
    return objs


def add_review_context(root_dir):
    """Import real car_body/car_wheels GLBs if present; otherwise create accurate SPEC stand-ins."""
    coll = f1.collection('ReviewContext')
    parts_dir = os.path.join(root_dir, 'assets', 'models', 'parts')
    body_glb = os.path.join(parts_dir, 'car_body.glb')
    wheels_glb = os.path.join(parts_dir, 'car_wheels.glb')
    susp_glb = os.path.join(parts_dir, 'car_susp.glb')

    added = []
    if os.path.isfile(body_glb):
        added.extend(_import_glb_readonly(body_glb, 'review-body-'))
    else:
        added.extend(_build_standin_body(coll))

    if os.path.isfile(wheels_glb):
        added.extend(_import_glb_readonly(wheels_glb, 'review-wheels-'))
    else:
        added.extend(_build_standin_wheels(coll))

    if os.path.isfile(susp_glb):
        added.extend(_import_glb_readonly(susp_glb, 'review-susp-'))

    return added
