"""Entry point to build, verify, export, bake, and render the 2026 F1 car body.

Run headless on the render pod from project root:
  tools/pod.sh blender body assets-src/blender/car_body/build_body.py [-- --fast | --nobake | --norender]

Outputs (owned by body_modeler):
  - assets/models/parts/car_body.glb
  - assets/textures/car/body_ao.png
  - out/body/*.png  (studio review renders + clearance/orthographic checks)
"""
import sys
import os
import math
import bpy
import bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'lib'))
sys.path.insert(0, HERE)

import f1
from geom import bmesh_to_object
import ref_target
import fit_upper
from shell import build_shell_and_ducts
from floor import build_floor_assembly
from details import build_details
from uv_bake import ensure_clean_uvs, bake_body_ao


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return {
        'upper_only': '--upper-only' in argv,
        'fast': '--fast' in argv,
        'nobake': '--nobake' in argv,
        'norender': '--norender' in argv,
        'samples': 64 if '--fast' in argv else 96,
        'ao_samples': 32 if '--fast' in argv else 64,
        'res': (1280, 720) if '--fast' in argv else (1600, 900),
    }


def verify_bounds_and_clearances(body_objs):
    """Print car-frame bounds, triangle counts, and tyre/cockpit clearance diagnostics."""
    S = f1.SPEC
    all_pts = []
    per_obj_tris = {}
    for ob in body_objs:
        if ob.type != 'MESH':
            continue
        me = ob.data
        nt = sum(len(p.vertices) - 2 for p in me.polygons)
        per_obj_tris[ob.name] = nt
        for v in me.vertices:
            all_pts.append(f1.to_car(ob.matrix_world @ v.co))

    xs = [p[0] for p in all_pts]
    ys = [p[1] for p in all_pts]
    zs = [p[2] for p in all_pts]
    total_tris = sum(per_obj_tris.values())
    print('[car_body] === GEOMETRY REPORT ===')
    print(f'[car_body] Total triangles: {total_tris:,}')
    for k, v in per_obj_tris.items():
        print(f'[car_body]   {k:16s}: {v:7,d} tris')
    print(f'[car_body] Bounds (car frame): X [{min(xs):.3f}, {max(xs):.3f}]  Y [{min(ys):.3f}, {max(ys):.3f}]  Z [{min(zs):.3f}, {max(zs):.3f}]')

    # Tyre clearance check (minimum Euclidean distance from any body vertex to tyre cylinder!)
    for label, ax, az in (('FRONT', 'front', S['axle_front_z']), ('REAR', 'rear', S['axle_rear_z'])):
        t = S[ax]
        x_in = t['x'] - 0.5 * t['tyre_width']
        x_out = t['x'] + 0.5 * t['tyre_width']
        r = t['tyre_radius']
        cy = r
        min_pen = 999.0
        n_inside = 0
        for px, py, pz in all_pts:
            axp = abs(px)
            # Distance to cylinder box in X and circle in (Y, Z)
            dx = max(0.0, x_in - axp, axp - x_out)
            dr = math.hypot(py - cy, pz - az) - r
            if dx == 0.0 and dr < 0.0:
                n_inside += 1
                min_pen = min(min_pen, dr)
            else:
                d = math.hypot(dx, max(0.0, dr))
                min_pen = min(min_pen, d)
        print(f'[car_body] {label} tyre clearance: min_dist = {min_pen*1000:.1f} mm, verts_inside = {n_inside}')

    # Cockpit open interior check: verify no vertices inside driver volume (|x| < 0.19, z in [-0.05, 0.72], y in [0.46, 0.90])
    ck_hits = [p for p in all_pts if abs(p[0]) < 0.195 and -0.06 < p[2] < 0.74 and 0.46 < p[1] < 0.95]
    print(f'[car_body] Cockpit interior obstruction verts (should be 0): {len(ck_hits)}')
    if ck_hits:
        print(f'[car_body]   sample obstruction: {ck_hits[:3]}')


def add_review_ghost_reference(coll):
    """Create non-exported translucent/dark stand-in tyres and hard-point markers for clearance review shots."""
    S = f1.SPEC
    ghosts = []
    # Stand-in tyres at exact SPEC coordinates
    for name, ax, sx in (('review-tyre-FL', 'front', 1), ('review-tyre-FR', 'front', -1),
                         ('review-tyre-RL', 'rear', 1), ('review-tyre-RR', 'rear', -1)):
        t = S[ax]
        z = S['axle_front_z'] if ax == 'front' else S['axle_rear_z']
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=48, radius=t['tyre_radius'], depth=t['tyre_width'],
            location=f1.V(sx * t['x'], t['tyre_radius'], z),
            rotation=(0.0, math.pi / 2.0, 0.0),
        )
        w = bpy.context.object
        w.name = name
        f1.assign(w, 'tyre')
        ghosts.append(w)

    # Tiny bright marker spheres for key mating hard points (halo mounts, rain light, nose cam, roll hoop top)
    hp_mat = f1.material('led', name='review-hp-marker', color=(0.05, 0.95, 0.35))
    markers = [
        ('review-hp-halo-L', S['halo']['rear_mount']),
        ('review-hp-halo-R', (-S['halo']['rear_mount'][0], S['halo']['rear_mount'][1], S['halo']['rear_mount'][2])),
        ('review-hp-halo-F', S['halo']['pillar_foot']),
        ('review-hp-rain', S['rain_light']),
        ('review-hp-roll', S['roll_hoop_top']),
        ('review-hp-nosecam', S['nose_cam']),
    ]
    for mname, pt in markers:
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.015, location=f1.V(*pt))
        m = bpy.context.object
        m.name = mname
        m.data.materials.clear()
        m.data.materials.append(hp_mat)
        ghosts.append(m)
    return ghosts


def render_ortho_views(out_dir, res=(1800, 720), samples=48):
    """Render orthographic side and top views for exact blueprint proportion verification."""
    sc = bpy.context.scene
    # Orthographic side view (nose pointing right, matching blueprint side.png orientation!)
    cam = f1.camera((8.0, 0.52, 0.30), (0.0, 0.52, 0.30), fov_deg=40, name='review-ortho')
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 5.8
    f1.render(os.path.join(out_dir, 'ortho_side.png'), res=res, samples=samples)

    # Orthographic top view (car length horizontal or vertical)
    cam = f1.camera((0.0, 8.0, 0.30), (0.0, 0.0, 0.30), fov_deg=40, name='review-ortho')
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 5.8
    cam.rotation_euler = (0.0, 0.0, math.pi / 2.0)  # horizontal nose-left like top.png
    f1.render(os.path.join(out_dir, 'ortho_top.png'), res=(1800, 760), samples=samples)


def main():
    args = parse_args()

    if args['upper_only']:
        bm_all, bm_up, bm_fl = ref_target.extract_reference_bmeshes()
        bm_fl.free()

        f1.reset()
        coll = f1.collection('CarBody')
        body_root = f1.empty('Body', (0.0, 0.0, 0.0), coll=coll)

        ob_shell, ob_ducts = fit_upper.build_upper_body(bm_up, bm_all, coll=coll, parent=body_root)
        bm_up.free()
        bm_all.free()

        mesh_objs = [ob_shell, ob_ducts]
        export_objs = [body_root] + mesh_objs
        verify_bounds_and_clearances(mesh_objs)

        glb_path = os.path.abspath('assets/models/parts/car_body.glb')
        f1.export_glb(glb_path, objects=export_objs, apply=False)
        print(f'[car_body] Exported upper-only fitted GLB -> {glb_path}')
        return

    f1.reset()
    coll = f1.collection('CarBody')
    body_root = f1.empty('Body', (0.0, 0.0, 0.0), coll=coll)

    # 1) Construct raw subdivision control cages in car frame
    bm_shell, bm_ducts, bm_floor = build_shell_and_ducts()
    bm_titanium = bmesh.new()
    bm_metal = bmesh.new()

    build_floor_assembly(bm_floor, bm_ducts, bm_titanium)
    build_details(bm_ducts, bm_titanium, bm_metal)

    # 2) Convert to Blender objects parented to `Body` with Class-A subdivision levels
    # Target budget: ~90-140k tris after modifiers!
    ob_shell = bmesh_to_object('Body_shell', bm_shell, parent=body_root, coll=coll,
                               smooth=True, subsurf_levels=2, role='paint')
    ob_floor = bmesh_to_object('Body_floor', bm_floor, parent=body_root, coll=coll,
                               smooth=True, subsurf_levels=2, role='carbon')
    ob_ducts = bmesh_to_object('Body_ducts', bm_ducts, parent=body_root, coll=coll,
                               smooth=True, subsurf_levels=1, role='carbon_matte')
    ob_titanium = bmesh_to_object('Body_titanium', bm_titanium, parent=body_root, coll=coll,
                                  smooth=True, subsurf_levels=1, role='titanium')
    ob_metal = bmesh_to_object('Body_metal', bm_metal, parent=body_root, coll=coll,
                               smooth=True, subsurf_levels=1, role='metal')

    mesh_objs = [ob_shell, ob_floor, ob_ducts, ob_titanium, ob_metal]
    export_objs = [body_root] + mesh_objs

    # 3) Apply subdivision modifiers cleanly so UVs, AO bake, and GLB export match vertex-for-vertex!
    for ob in mesh_objs:
        f1.apply_modifiers(ob)

    # 4) Unwrap clean non-overlapping UVs on every mesh (UV0 + UV1 on Body_shell!)
    ensure_clean_uvs(ob_shell, island_margin=0.008, make_uv1=True, use_seams=True)
    for ob in (ob_floor, ob_ducts, ob_titanium, ob_metal):
        ensure_clean_uvs(ob, island_margin=0.006, make_uv1=False, use_seams=False)

    # 5) Verify hard points, clearances, and triangle budget
    verify_bounds_and_clearances(mesh_objs)

    # 6) Export pure car_body.glb (before adding any review ground/sky/ghost tyres!)
    glb_path = os.path.abspath('assets/models/parts/car_body.glb')
    f1.export_glb(glb_path, objects=export_objs, apply=False)

    # 7) Set up outdoor studio & bake UV1 ambient occlusion (body_ao.png)
    f1.studio(samples=args['samples'])
    if not args['nobake']:
        ao_path = os.path.abspath('assets/textures/car/body_ao.png')
        bake_body_ao(ob_shell, mesh_objs, ao_path, res=2048, samples=args['ao_samples'], margin_px=16)

    # 8) Render review views
    if not args['norender']:
        out_dir = os.path.abspath('out/body')
        os.makedirs(out_dir, exist_ok=True)

        # Standard clean body review views
        base_views = ['chase', 'chase_low', 'front34', 'rear34', 'side', 'top', 'front', 'rear', 'cockpit', 'tcam']
        f1.review(out_dir, '', base_views, res=args['res'], samples=args['samples'])

        # Dedicated close-ups of our highest-scrutiny areas: sidepod undercut/inlet, cockpit/airbox, rear diffuser/louvres
        closeups = [
            ('close_sidepod',   ((-1.75, 0.72, 1.45), (-0.42, 0.36, 0.15), 36)),
            ('close_cockpit',   ((0.95, 1.32, 0.95),  (0.0, 0.68, 0.15),   38)),
            ('close_rear',      ((1.45, 0.85, -3.15), (0.0, 0.42, -1.65),  36)),
        ]
        for cname, (pos, look, fov) in closeups:
            f1.camera(pos, look, fov)
            f1.render(os.path.join(out_dir, f'{cname}.png'), res=args['res'], samples=args['samples'])

        # Orthographic side & top + ghost tyre/hardpoint clearance shots
        ghosts = add_review_ghost_reference(coll)
        render_ortho_views(out_dir, samples=max(32, args['samples'] // 2))
        for gname, view_key in (('check_chase', 'chase'), ('check_front34', 'front34'), ('check_rear34', 'rear34')):
            pos, look, fov = f1.VIEWS[view_key]
            f1.camera(pos, look, fov)
            f1.render(os.path.join(out_dir, f'{gname}.png'), res=args['res'], samples=max(32, args['samples'] // 2))
        for g in ghosts:
            bpy.data.objects.remove(g, do_unlink=True)


if __name__ == '__main__':
    main()
