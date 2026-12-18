"""
Entry point (re-runnable from scratch on the render pod) to build:
  1. assets/textures/controls/wheel_print.png (4096x4096) & cockpit_print.png (2048x2048)
  2. assets/models/parts/steering_wheel.glb (WHEEL FRAME)
  3. assets/models/parts/cockpit_controls.glb (CAR FRAME, when build_cockpit_controls.py is present)
  4. Cycles GPU close-up review renders in out/controls/blender/

Usage on pod:
  tools/pod.sh blender controls assets-src/blender/controls/build_controls.py -- [--only wheel|cockpit|all] [--samples 64] [--no-render]
"""
import math
import os
import subprocess
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..', '..'))
LIB_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, '..', 'lib'))
sys.path.insert(0, LIB_DIR)
sys.path.insert(0, SCRIPT_DIR)

import bpy
from mathutils import Vector
import f1
import build_wheel

TEX_DIR = os.path.join(PROJECT_ROOT, 'assets', 'textures', 'controls')
MODEL_DIR = os.path.join(PROJECT_ROOT, 'assets', 'models', 'parts')
OUT_DIR = os.path.join(PROJECT_ROOT, 'out', 'controls', 'blender')


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {'only': 'all', 'samples': 64, 'render': True, 'res': (1440, 1080)}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--only' and i + 1 < len(argv):
            opts['only'] = argv[i + 1]
            i += 2
        elif a == '--samples' and i + 1 < len(argv):
            opts['samples'] = int(argv[i + 1])
            i += 2
        elif a == '--no-render':
            opts['render'] = False
            i += 1
        elif a == '--fast':
            opts['samples'] = 24
            opts['res'] = (960, 540)
            i += 1
        else:
            i += 1
    return opts


def generate_atlases():
    gen_script = os.path.join(SCRIPT_DIR, 'gen_print_atlas.py')
    # Use system python3 (has Pillow on both sandbox and render pod)
    res = subprocess.run(['python3', gen_script], capture_output=True, text=True)
    if res.stdout:
        print(res.stdout.strip())
    if res.returncode != 0:
        print('[build_controls] atlas gen stderr:', res.stderr)
        raise RuntimeError(f'gen_print_atlas.py failed with code {res.returncode}')


def add_review_fill_lights(center=(0.0, 0.0, 0.0), scale=1.0):
    """Add soft photographic key/rim lights (prefixed review- so never exported) to reveal bevels & weave."""
    lights = [
        ('review-key',  (-0.55 * scale, +0.45 * scale, -0.70 * scale), 160.0 * scale * scale, 0.45 * scale, (1.00, 0.96, 0.90)),
        ('review-fill', (+0.65 * scale, +0.25 * scale, -0.55 * scale),  65.0 * scale * scale, 0.65 * scale, (0.82, 0.90, 1.00)),
        ('review-rim',  (+0.35 * scale, +0.55 * scale, +0.65 * scale), 120.0 * scale * scale, 0.50 * scale, (0.95, 0.97, 1.00)),
        ('review-back', (-0.45 * scale, +0.20 * scale, +0.75 * scale),  95.0 * scale * scale, 0.55 * scale, (0.98, 0.95, 0.90)),
    ]
    c_bl = f1.V(*center)
    for name, pos, energy, size, col in lights:
        ld = bpy.data.lights.new(name, type='AREA')
        ld.energy = energy
        ld.size = size
        ld.color = col
        lo = bpy.data.objects.new(name, ld)
        lo.location = f1.V(center[0] + pos[0], center[1] + pos[1], center[2] + pos[2])
        direction = (c_bl - lo.location).normalized()
        lo.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        bpy.context.scene.collection.objects.link(lo)


def apply_review_live_glow():
    """AFTER exporting GLB, give the shift LEDs realistic lit green/red/blue glow for Cycles review renders."""
    for k in range(15):
        ob = bpy.data.objects.get(f'Wheel_LED_{k:02d}')
        if not ob:
            continue
        m = bpy.data.materials.new(f'review-led-{k:02d}')
        m.use_nodes = True
        bsdf = m.node_tree.nodes['Principled BSDF']
        if k < 5:
            col = (0.08, 1.0, 0.20)
        elif k < 10:
            col = (1.0, 0.08, 0.05)
        elif k < 13:
            col = (0.12, 0.42, 1.0)
        else:
            col = (0.04, 0.04, 0.05)
        lit = k < 13
        bsdf.inputs['Base Color'].default_value = (*col, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.14
        if 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = (*col, 1.0)
            bsdf.inputs['Emission Strength'].default_value = 18.0 if lit else 0.0
        ob.data.materials.clear()
        ob.data.materials.append(m)

    # Light one yellow flag LED on left and one blue status LED on right for visual verification
    for name, col in (('Wheel_LED_L0', (1.0, 0.78, 0.04)), ('Wheel_LED_R0', (0.12, 0.55, 1.0))):
        ob = bpy.data.objects.get(name)
        if not ob:
            continue
        m = bpy.data.materials.new(f'review-{name}')
        m.use_nodes = True
        bsdf = m.node_tree.nodes['Principled BSDF']
        bsdf.inputs['Base Color'].default_value = (*col, 1.0)
        if 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = (*col, 1.0)
            bsdf.inputs['Emission Strength'].default_value = 14.0
        ob.data.materials.clear()
        ob.data.materials.append(m)


def join_mesh_list(mesh_objs, target_name):
    """Apply modifiers and join a list of static Blender mesh objects into a single multi-material mesh."""
    if not mesh_objs:
        return None
    if len(mesh_objs) == 1:
        mesh_objs[0].name = target_name
        return mesh_objs[0]
    bpy.ops.object.select_all(action='DESELECT')
    for ob in mesh_objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.convert(target='MESH')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = target_name
    joined.data.name = target_name
    bpy.ops.object.select_all(action='DESELECT')
    return joined


def consolidate_wheel_static(objs):
    """Merge purely static wheel meshes into Wheel_Static_Body + Wheel_Decals, keeping all interactive/live nodes."""
    keep = []
    static_opaque = []
    static_decals = []
    for o in objs:
        n = o.name
        if (o.type != 'MESH' or o.parent is not None
                or n in ('Wheel_Screen', 'Wheel_Screen_Glass', 'Wheel_ExteriorProxy')
                or n.startswith(('Wheel_LED_', 'Button_', 'Rotary_', 'Thumb_', 'Toggle_', 'Paddle_', 'Clutch_'))):
            keep.append(o)
        elif n in ('Wheel_Decals_Front', 'Wheel_Rear_Plate_Decal'):
            static_decals.append(o)
        else:
            static_opaque.append(o)
    j_body = join_mesh_list(static_opaque, 'Wheel_Static_Body')
    j_dec = join_mesh_list(static_decals, 'Wheel_Decals')
    out = list(keep)
    if j_body:
        out.append(j_body)
    if j_dec:
        out.append(j_dec)
    return out


def consolidate_cockpit_static(objs):
    """Merge purely static cockpit hardware into Cockpit_Static_Hardware, keeping all animated/live nodes."""
    keep = []
    static_meshes = []
    for o in objs:
        n = o.name
        if (o.type != 'MESH' or o.parent is not None
                or n in ('Cockpit_BrakeBias_Lever', 'Pedal_Brake', 'Pedal_Throttle',
                         'Cockpit_Marshal_Screen', 'Cockpit_Marshal_Glass')
                or n.startswith('Cockpit_Marshal_LED_')):
            keep.append(o)
        else:
            static_meshes.append(o)
    j_static = join_mesh_list(static_meshes, 'Cockpit_Static_Hardware')
    out = list(keep)
    if j_static:
        out.append(j_static)
    return out


def _attach_decal_image(mat, img_path):
    """Attach an external print PNG to a Blender decal material (for Cycles review only)."""
    if not mat or not mat.use_nodes or not img_path or not os.path.exists(img_path):
        return
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    if not bsdf:
        return
    tex = nt.nodes.new('ShaderNodeTexImage')
    im = bpy.data.images.load(img_path, check_existing=True)
    im.colorspace_settings.name = 'sRGB'
    tex.image = im
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])


def run_wheel(opts):
    f1.reset()
    atlas_png = os.path.join(TEX_DIR, 'wheel_print.png')
    manifest = os.path.join(SCRIPT_DIR, 'atlas_manifest.json')

    # Do NOT embed the print PNG inside steering_wheel.glb; JS loads quality-tiered 2048/1024 externally.
    objs, mats = build_wheel.build_steering_wheel(None, manifest)
    objs = consolidate_wheel_static(objs)
    tri_count = f1.tris(objs)
    print(f'[controls] steering wheel built: {len(objs)} objects (static consolidated), {tri_count} triangles')

    # Print bounding box verification in wheel frame
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    dg = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != 'MESH':
            continue
        eo = o.evaluated_get(dg)
        for corner in eo.bound_box:
            wc = eo.matrix_world @ Vector(corner)
            cf = f1.to_car(wc)
            for k in range(3):
                mins[k] = min(mins[k], cf[k])
                maxs[k] = max(maxs[k], cf[k])
    size = maxs - mins
    print(f'[controls] wheel bounds (wheel frame): x=[{mins.x:.4f}, {maxs.x:.4f}] ({size.x:.4f}m), '
          f'y=[{mins.y:.4f}, {maxs.y:.4f}] ({size.y:.4f}m), z=[{mins.z:.4f}, {maxs.z:.4f}] ({size.z:.4f}m)')

    # Export steering_wheel.glb BEFORE adding review lights or review LED emission overrides
    glb_path = os.path.join(MODEL_DIR, 'steering_wheel.glb')
    f1.export_glb(glb_path, objects=objs, apply=True)

    # Save .blend for inspection
    f1.save_blend(os.path.join(OUT_DIR, 'steering_wheel.blend'))

    if not opts['render']:
        return

    # Hide exterior proxy and attach print atlas for Cycles hero close-ups
    proxy_ob = bpy.data.objects.get('Wheel_ExteriorProxy')
    if proxy_ob:
        proxy_ob.hide_render = True
    _attach_decal_image(mats.get('decal'), atlas_png)

    # Studio Cycles close-up renders (dark backdrop + outdoor sky reflections + soft photographic fill)
    sc = f1.studio(sun_elevation_deg=44, sun_azimuth_deg=205, strength=0.45, ground=False, samples=opts['samples'])
    sc.view_settings.exposure = -1.95
    add_review_fill_lights(center=(0.0, 0.0, 0.0), scale=1.0)
    apply_review_live_glow()

    views = [
        ('wheel_front',        (0.00,  0.00, -0.43), (0.00,  0.00,  0.00), 42),
        ('wheel_34',           (-0.22, 0.11, -0.34), (0.00,  0.00,  0.00), 42),
        ('wheel_macro_rotary', (0.05, -0.05, -0.19), (0.00, -0.036, -0.014), 44),
        ('wheel_back',         (0.20,  0.09, +0.36), (0.00,  0.00, +0.025), 44),
        ('wheel_side',         (0.52,  0.02, +0.01), (0.00,  0.00, +0.015), 36),
    ]
    for name, pos, look, fov in views:
        f1.camera(pos, look, fov)
        f1.render(os.path.join(OUT_DIR, f'{name}.png'), res=opts['res'])


def run_cockpit_controls(opts):
    try:
        import build_cockpit_controls
    except ImportError:
        print('[controls] build_cockpit_controls.py not present yet; skipping cockpit_controls.glb')
        return

    f1.reset()
    atlas_png = os.path.join(TEX_DIR, 'cockpit_print.png')
    manifest = os.path.join(SCRIPT_DIR, 'cockpit_manifest.json')
    # Do NOT embed cockpit_print.png inside cockpit_controls.glb; JS loads 2048/1024 externally.
    objs, mats = build_cockpit_controls.build_cockpit_controls(None, manifest)
    tri_count = f1.tris(objs)
    print(f'[controls] cockpit controls built: {len(objs)} objects before static merge, {tri_count} triangles')

    # Print per-object & overall bounding boxes in CAR FRAME for exact tub-clearance verification
    dg = bpy.context.evaluated_depsgraph_get()
    gmin = Vector((1e9, 1e9, 1e9))
    gmax = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        if o.type != 'MESH':
            continue
        eo = o.evaluated_get(dg)
        mn = Vector((1e9, 1e9, 1e9))
        mx = Vector((-1e9, -1e9, -1e9))
        for corner in eo.bound_box:
            cf = f1.to_car(eo.matrix_world @ Vector(corner))
            for k in range(3):
                mn[k] = min(mn[k], cf[k]); mx[k] = max(mx[k], cf[k])
                gmin[k] = min(gmin[k], cf[k]); gmax[k] = max(gmax[k], cf[k])
        print(f'  [part] {o.name:28s} x=[{mn.x:+.3f},{mx.x:+.3f}] y=[{mn.y:+.3f},{mx.y:+.3f}] z=[{mn.z:+.3f},{mx.z:+.3f}]')
    print(f'[controls] cockpit overall bounds: x=[{gmin.x:+.4f},{gmax.x:+.4f}] y=[{gmin.y:+.4f},{gmax.y:+.4f}] z=[{gmin.z:+.4f},{gmax.z:+.4f}]')

    objs = consolidate_cockpit_static(objs)
    print(f'[controls] cockpit controls consolidated to {len(objs)} objects for export')

    glb_path = os.path.join(MODEL_DIR, 'cockpit_controls.glb')
    f1.export_glb(glb_path, objects=objs, apply=True)
    f1.save_blend(os.path.join(OUT_DIR, 'cockpit_controls.blend'))

    if not opts['render']:
        return

    _attach_decal_image(mats.get('decal'), atlas_png)

    # Give secondary marshalling display & LEDs review glow AFTER export
    for name, col, strength in (
        ('Cockpit_Marshal_Screen', (0.08, 0.72, 0.28), 3.5),
        ('Cockpit_Marshal_LED_0',  (0.10, 1.00, 0.25), 14.0),
        ('Cockpit_Marshal_LED_1',  (1.00, 0.78, 0.04), 14.0),
        ('Cockpit_Marshal_LED_2',  (0.12, 0.55, 1.00), 14.0),
    ):
        ob = bpy.data.objects.get(name)
        if not ob:
            continue
        m = bpy.data.materials.new(f'review-{name}')
        m.use_nodes = True
        bsdf = m.node_tree.nodes['Principled BSDF']
        bsdf.inputs['Base Color'].default_value = (*col, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.20
        if 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = (*col, 1.0)
            bsdf.inputs['Emission Strength'].default_value = strength
        ob.data.materials.clear()
        ob.data.materials.append(m)

    sc = f1.studio(sun_elevation_deg=44, sun_azimuth_deg=205, strength=0.45, ground=False, samples=opts['samples'])
    sc.view_settings.exposure = -1.90
    add_review_fill_lights(center=(0.0, 0.56, 0.76), scale=1.2)

    views = [
        ('cockpit_eye',    (0.00, 0.722, 0.205), (0.00, 0.56, 0.78), 72),
        ('cockpit_left',   (-0.04, 0.65, 0.40),  (0.16, 0.55, 0.67), 50),
        ('cockpit_right',  (0.04, 0.65, 0.40),   (-0.14, 0.57, 0.75), 50),
        ('cockpit_column', (-0.25, 0.65, 0.70),  (0.00, 0.55, 0.82), 48),
        ('cockpit_pedals', (-0.12, 0.66, 0.76),  (0.00, 0.52, 1.05), 46),
    ]
    for name, pos, look, fov in views:
        f1.camera(pos, look, fov)
        f1.render(os.path.join(OUT_DIR, f'{name}.png'), res=opts['res'])


def main():
    opts = parse_args()
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(MODEL_DIR, exist_ok=True)
    generate_atlases()
    if opts['only'] in ('all', 'wheel'):
        run_wheel(opts)
    if opts['only'] in ('all', 'cockpit'):
        run_cockpit_controls(opts)


if __name__ == '__main__':
    main()
