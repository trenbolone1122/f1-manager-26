"""Entry point for 2026 F1 Car Aero assembly (re-runnable from scratch on the render pod).

Usage on pod:
  tools/pod.sh blender aero assets-src/blender/car_aero/build_aero.py [--options]
Options (after --):
  --skip-bake        Skip Cycles AO bake (faster geometry iterations)
  --skip-render      Skip review renders
  --samples N        Review render Cycles samples (default 64)
  --bake-samples N   AO bake Cycles samples (default 48)
  --views a,b,c      Comma-separated subset of review views
  --res WxH          Review render resolution (default 1600x900)
"""
import sys
import os
import math
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..', '..'))
sys.path.insert(0, os.path.join(SCRIPT_DIR, '..', 'lib'))
sys.path.insert(0, SCRIPT_DIR)

import bpy
from mathutils import Vector
import f1
import front_wing
import rear_wing
import halo
import halo_mirrors_details
import standin


DEFAULT_VIEWS = [
    'chase', 'front34', 'rear34', 'side', 'top', 'front', 'rear',
    'nose_close', 'rearwing', 'cockpit', 'tcam'
]


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {
        'skip_bake': False,
        'skip_render': False,
        'skip_lods': False,
        'only_fw': False,
        'only_rwh': False,
        'samples': 64,
        'bake_samples': 48,
        'views': DEFAULT_VIEWS,
        'res': (1600, 900),
    }
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--skip-bake':
            opts['skip_bake'] = True
        elif a == '--skip-render':
            opts['skip_render'] = True
        elif a == '--skip-lods':
            opts['skip_lods'] = True
        elif a == '--only-fw':
            opts['only_fw'] = True
        elif a == '--only-rwh':
            opts['only_rwh'] = True
        elif a == '--samples' and i + 1 < len(argv):
            opts['samples'] = int(argv[i + 1]); i += 1
        elif a == '--bake-samples' and i + 1 < len(argv):
            opts['bake_samples'] = int(argv[i + 1]); i += 1
        elif a == '--views' and i + 1 < len(argv):
            opts['views'] = [v.strip() for v in argv[i + 1].split(',') if v.strip()]; i += 1
        elif a == '--res' and i + 1 < len(argv):
            w, h = argv[i + 1].lower().split('x')
            opts['res'] = (int(w), int(h)); i += 1
        i += 1
    return opts


def _smart_project_safe(angle_deg=66.0, margin=0.004):
    """Run Blender smart UV project compatibly across Blender 4.x / 5.x."""
    try:
        bpy.ops.uv.smart_project(
            angle_limit=math.radians(angle_deg),
            island_margin=margin,
            correct_aspect=True,
            scale_to_bounds=False,
        )
    except TypeError:
        bpy.ops.uv.smart_project(
            angle_limit=math.radians(angle_deg),
            island_margin=margin,
        )


def prepare_uvs(mesh_objs):
    """
    Ensure every aero mesh has:
      - UV0 (`UVMap`): clean non-overlapping unwrap (preserving MirrorGlass_L/R exact 0..1 planar UVs!)
      - UV1 (`UVMap_AO`): unified non-overlapping atlas packed across ALL aero meshes in [0, 1]^2
    """
    t0 = time.time()
    bpy.ops.object.select_all(action='DESELECT')

    # 1. Clean non-overlapping UV0 per object (preserve custom planar UV0s on MirrorGlass_L/R, FlapRear, RearWing_Endplates)
    for ob in mesh_objs:
        if ob.name in ('MirrorGlass_L', 'MirrorGlass_R', 'FlapRear', 'RearWing_Endplates'):
            continue
        me = ob.data
        uv0 = me.uv_layers.get('UVMap') or me.uv_layers.new(name='UVMap')
        me.uv_layers.active = uv0
        bpy.ops.object.select_all(action='DESELECT')
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        _smart_project_safe(angle_deg=66.0, margin=0.004)
        bpy.ops.object.mode_set(mode='OBJECT')

    # 2. Unified non-overlapping UV1 (`UVMap_AO`) across ALL aero meshes simultaneously
    bpy.ops.object.select_all(action='DESELECT')
    for ob in mesh_objs:
        me = ob.data
        uv1 = me.uv_layers.get('UVMap_AO') or me.uv_layers.new(name='UVMap_AO')
        me.uv_layers.active = uv1
        ob.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    _smart_project_safe(angle_deg=66.0, margin=0.004)
    try:
        bpy.ops.uv.pack_islands(margin=0.004, rotate=True)
    except Exception as e:
        print('[aero] pack_islands note:', e)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Restore UVMap (UV0) as active & active_render by default
    for ob in mesh_objs:
        uv0 = ob.data.uv_layers.get('UVMap')
        if uv0:
            ob.data.uv_layers.active = uv0
            uv0.active_render = True

    print(f'[aero] UV0 + unified UV1 atlas built for {len(mesh_objs)} meshes in {time.time() - t0:.2f}s')


def bake_aero_ao(mesh_objs, out_path, size=2048, samples=48):
    """Bake 2048x2048 Ambient Occlusion into UV1 (`UVMap_AO`) for all aero meshes using GPU Cycles."""
    t0 = time.time()
    sc = bpy.context.scene
    f1.gpu_cycles(sc, samples=samples)
    sc.cycles.use_denoising = False  # clean raw AO bake without denoiser blotches
    sc.render.bake.margin = 8
    try:
        sc.render.bake.margin_type = 'EXTEND'
    except Exception:
        pass
    sc.render.bake.use_clear = True
    if hasattr(sc.world, 'light_settings'):
        sc.world.light_settings.distance = 0.65

    # Set world AO distance if world exists
    if not sc.world:
        w = bpy.data.worlds.new('ao-bake-world')
        sc.world = w
    if hasattr(sc.world, 'light_settings'):
        sc.world.light_settings.distance = 0.65

    img = bpy.data.images.new('aero_ao', width=size, height=size, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    img.generated_color = (1.0, 1.0, 1.0, 1.0)

    # Collect unique materials on aero meshes and add temporary unconnected Image Texture nodes
    mats = set()
    for ob in mesh_objs:
        for m in ob.data.materials:
            if m:
                mats.add(m)

    temp_nodes = []
    for m in mats:
        m.use_nodes = True
        nt = m.node_tree
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.name = '__temp_ao_bake__'
        tex.image = img
        for n in nt.nodes:
            n.select = False
        tex.select = True
        nt.nodes.active = tex
        temp_nodes.append((m, tex))

    # Activate UV1 (`UVMap_AO`) on every aero mesh for baking
    bpy.ops.object.select_all(action='DESELECT')
    for ob in mesh_objs:
        uv1 = ob.data.uv_layers.get('UVMap_AO')
        if uv1:
            ob.data.uv_layers.active = uv1
            uv1.active_render = True
        ob.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]

    bpy.ops.object.bake(type='AO', margin=8, use_clear=True)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    img.filepath_raw = os.path.abspath(out_path)
    img.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.image_settings.color_depth = '8'
    img.save_render(os.path.abspath(out_path)) if False else img.save()
    print(f'[aero] baked AO ({size}x{size}, {samples} samples) -> {out_path} ({os.path.getsize(out_path)} bytes) in {time.time() - t0:.2f}s')

    # Clean up temporary bake nodes & restore UV0 active
    for m, tex in temp_nodes:
        try:
            m.node_tree.nodes.remove(tex)
        except Exception:
            pass
    bpy.data.images.remove(img)
    for ob in mesh_objs:
        uv0 = ob.data.uv_layers.get('UVMap')
        if uv0:
            ob.data.uv_layers.active = uv0
            uv0.active_render = True


def report_geometry(aero_root, objs, log_path=None):
    """Print detailed verification metrics (tris, car-frame bounds, node tree, pivots, materials)."""
    mesh_objs = [o for o in objs if o.type == 'MESH']
    total_tris = f1.tris(mesh_objs)
    lines = [
        '=== AERO BUILD REPORT ===',
        f'Total meshes: {len(mesh_objs)}, Total triangles: {total_tris}',
    ]

    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    mats_used = set()

    for o in objs:
        parent_name = o.parent.name if o.parent else 'ROOT'
        pos_car = f1.to_car(o.matrix_world.translation)
        if o.type == 'MESH':
            t_cnt = f1.tris([o])
            uvs = [u.name for u in o.data.uv_layers]
            mnames = [m.name for m in o.data.materials if m]
            mats_used.update(mnames)
            # Count polygons per material slot to verify multi-material preservation!
            m_counts = {}
            for p in o.data.polygons:
                mn = mnames[p.material_index] if p.material_index < len(mnames) else '?'
                m_counts[mn] = m_counts.get(mn, 0) + 1
            for corner in o.bound_box:
                wc = o.matrix_world @ Vector(corner)
                cc = Vector(f1.to_car(wc))
                for k in range(3):
                    lo[k] = min(lo[k], cc[k])
                    hi[k] = max(hi[k], cc[k])
            lines.append(f'  [{o.type:5s}] {o.name:28s} parent={parent_name:14s} tris={t_cnt:6d} origin=({pos_car[0]:+.3f},{pos_car[1]:+.3f},{pos_car[2]:+.3f}) uvs={uvs} mats={m_counts}')
        else:
            lines.append(f'  [{o.type:5s}] {o.name:28s} parent={parent_name:14s} origin=({pos_car[0]:+.3f},{pos_car[1]:+.3f},{pos_car[2]:+.3f})')

    lines.extend([
        f'Car-frame bounds: X=[{lo.x:+.3f}, {hi.x:+.3f}], Y=[{lo.y:+.3f}, {hi.y:+.3f}], Z=[{lo.z:+.3f}, {hi.z:+.3f}]',
        f'Materials used: {sorted(mats_used)}',
        'Active pivots (local X):',
        f'  FlapFront_L: (+{front_wing.FRONT_FLAP_PIVOT_X:.3f}, {front_wing.FRONT_FLAP_PIVOT_Y:.3f}, {front_wing.FRONT_FLAP_PIVOT_Z:.3f})',
        f'  FlapFront_R: (-{front_wing.FRONT_FLAP_PIVOT_X:.3f}, {front_wing.FRONT_FLAP_PIVOT_Y:.3f}, {front_wing.FRONT_FLAP_PIVOT_Z:.3f})',
        f'  FlapRear:    {rear_wing.REAR_FLAP_PIVOT}',
        'Mating points:',
        f'  Front nose pylons top: y={front_wing.NOSE_PYLON_TOP_Y:.3f}, x=+-{front_wing.NOSE_PYLON_X:.3f}, z={front_wing.NOSE_PYLON_Z_RANGE}',
        f'  Rear pylons foot:      y={rear_wing.REAR_PYLON_FOOT_Y:.3f}, x=+-{rear_wing.REAR_PYLON_X:.3f}, z={rear_wing.REAR_PYLON_FOOT_Z}',
        f'  Mirror inner stay:     +-x={halo_mirrors_details.MIRROR_INNER_STAY_END}',
        f'  Mirror outer stay:     +-x={halo_mirrors_details.MIRROR_OUTER_STAY_END}',
        f'  Wake deflectors:       {halo_mirrors_details.WAKE_DEFLECTOR_BOUNDS}',
        '=========================',
    ])
    txt = '\n'.join(lines)
    print(txt)
    if log_path:
        os.makedirs(os.path.dirname(os.path.abspath(log_path)), exist_ok=True)
        with open(log_path, 'w') as f:
            f.write(txt + '\n')


LOD_PROTECTED_MESHES = {
    'MirrorGlass_L', 'MirrorGlass_R',
    'Light_Endplate_L', 'Light_Endplate_R', 'Light_Rain',
}


def _apply_decimate_to_target(mesh_objs, target_tris, delimit_mat=True):
    """Decimate non-protected meshes in-place to hit target_tris while preserving node names, pivots, UVs, and materials."""
    protected = [o for o in mesh_objs if o.name in LOD_PROTECTED_MESHES]
    reducible = [o for o in mesh_objs if o.name not in LOD_PROTECTED_MESHES]
    fixed_tris = f1.tris(protected)

    for _pass in range(2):
        cur_red = f1.tris(reducible)
        want_red = max(300, target_tris - fixed_tris)
        if cur_red <= int(want_red * 1.06):
            break
        ratio = max(0.04, min(0.95, want_red / float(max(1, cur_red))))
        # Use material delimiting on LOD1 / first pass; relax only if a second pass is needed to hit tight LOD2 cap
        use_delimit = delimit_mat and (_pass == 0)
        for ob in reducible:
            t_ob = f1.tris([ob])
            if t_ob <= 24:
                continue
            bpy.ops.object.select_all(action='DESELECT')
            ob.select_set(True)
            bpy.context.view_layer.objects.active = ob
            mod = ob.modifiers.new(name='LOD_Decimate', type='DECIMATE')
            mod.decimate_type = 'COLLAPSE'
            mod.ratio = max(24.0 / t_ob, ratio)
            mod.use_collapse_triangulate = True
            if use_delimit:
                mod.delimit = {'MATERIAL'}
            bpy.ops.object.modifier_apply(modifier=mod.name)

    return f1.tris(mesh_objs)


def export_lods(all_objs, root_dir):
    """Export car_aero_lod1.glb (~14k tris) and car_aero_lod2.glb (~3k tris) with identical node names & pivots."""
    mesh_objs = [o for o in all_objs if o.type == 'MESH']
    parts_dir = os.path.join(root_dir, 'assets', 'models', 'parts')

    t1 = _apply_decimate_to_target(mesh_objs, target_tris=14000, delimit_mat=True)
    lod1_path = os.path.join(parts_dir, 'car_aero_lod1.glb')
    f1.export_glb(lod1_path, objects=all_objs, apply=True)
    print(f'[aero] exported LOD1 -> {lod1_path} ({t1} tris, {os.path.getsize(lod1_path)} bytes)')

    t2 = _apply_decimate_to_target(mesh_objs, target_tris=3000, delimit_mat=True)
    lod2_path = os.path.join(parts_dir, 'car_aero_lod2.glb')
    f1.export_glb(lod2_path, objects=all_objs, apply=True)
    print(f'[aero] exported LOD2 -> {lod2_path} ({t2} tris, {os.path.getsize(lod2_path)} bytes)')
    return t1, t2


def main():
    opts = parse_args()
    f1.reset()
    coll = f1.collection('Aero')

    aero_root = f1.empty('Aero', (0.0, 0.0, 0.0), parent=None, coll=coll)
    all_objs = [aero_root]

    if opts['only_fw']:
        _, fw_objs = front_wing.build(aero_root, coll)
        all_objs.extend(fw_objs)
    elif opts['only_rwh']:
        _, rw_objs = rear_wing.build(aero_root, coll)
        all_objs.extend(rw_objs)
        _, halo_objs = halo.build(aero_root, coll)
        all_objs.extend(halo_objs)
    else:
        _, fw_objs = front_wing.build(aero_root, coll)
        all_objs.extend(fw_objs)
        _, rw_objs = rear_wing.build(aero_root, coll)
        all_objs.extend(rw_objs)
        _, halo_objs = halo.build(aero_root, coll)
        all_objs.extend(halo_objs)
        hmd_objs = halo_mirrors_details.build_mirrors_and_details(aero_root, coll)
        all_objs.extend(hmd_objs)

    # Ensure evaluated transforms are up to date
    bpy.context.view_layer.update()

    mesh_objs = [o for o in all_objs if o.type == 'MESH']
    prepare_uvs(mesh_objs)

    ao_path = os.path.join(ROOT_DIR, 'assets', 'textures', 'car', 'aero_ao.png')
    if not opts['skip_bake']:
        bake_aero_ao(mesh_objs, ao_path, size=2048, samples=opts['bake_samples'])

    if opts['only_fw']:
        report_geometry(aero_root, all_objs, log_path=os.path.join(ROOT_DIR, 'out', 'aero', 'fw_report.txt'))
        os.makedirs(os.path.join(ROOT_DIR, 'out', 'aero', 'fit'), exist_ok=True)
        glb_path = os.path.join(ROOT_DIR, 'out', 'aero', 'fit', 'front_wing.glb')
        f1.export_glb(glb_path, objects=all_objs, apply=True)
    elif opts['only_rwh']:
        report_geometry(aero_root, all_objs, log_path=os.path.join(ROOT_DIR, 'out', 'aero', 'rwh_report.txt'))
        os.makedirs(os.path.join(ROOT_DIR, 'out', 'aero', 'fit'), exist_ok=True)
        glb_path = os.path.join(ROOT_DIR, 'out', 'aero', 'fit', 'rw_halo.glb')
        f1.export_glb(glb_path, objects=all_objs, apply=True)
    else:
        report_geometry(aero_root, all_objs, log_path=os.path.join(ROOT_DIR, 'out', 'aero', 'build_report.txt'))
        glb_path = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'car_aero.glb')
        f1.export_glb(glb_path, objects=all_objs, apply=True)

    # Review renders (using crisp LOD0 + read-only body/wheels or SPEC stand-ins)
    if not opts['skip_render']:
        standin.add_review_context(ROOT_DIR)
        f1.studio(samples=opts['samples'])
        out_dir = os.path.join(ROOT_DIR, 'out', 'aero')
        f1.review(out_dir, prefix='', views=opts['views'], res=opts['res'], samples=opts['samples'])

    # Export LOD1 (~14k) and LOD2 (~3k) after LOD0 export & renders (in-place preserves exact node names!)
    if not opts['only_fw'] and not opts['only_rwh'] and not opts['skip_lods']:
        export_lods(all_objs, ROOT_DIR)


if __name__ == '__main__':
    main()
