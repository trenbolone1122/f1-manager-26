"""
build_wheels.py — Entry point to generate wheel/tyre/brake textures, build
LOD0 / LOD1 / LOD2 wheels + brakes + suspension GLBs, and render studio review shots.

Usage (from project root /home/user/workspace/f1-drive):
  /opt/blender/blender -b -P assets-src/blender/car_wheels/build_wheels.py -- [--fast] [--skip-tex]

Outputs:
  assets/textures/car/{tyre_*,wheel_*,brake_disc_*}.png
  assets/models/parts/car_wheels.glb       (LOD0, texture-stripped, PNG paths in material extras)
  assets/models/parts/car_wheels_lod1.glb  (LOD1, ~5k tris/wheel, identical node names)
  assets/models/parts/car_wheels_lod2.glb  (LOD2, ~1.2k tris/wheel, identical node names)
  out/wheels/studio_*.png
"""
import os
import sys
import math
import time
import json
import subprocess
import bpy
from mathutils import Vector

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(THIS_DIR, '..', '..', '..'))
LIB_DIR = os.path.join(PROJECT_ROOT, 'assets-src', 'blender', 'lib')
for p in (LIB_DIR, THIS_DIR):
    if p not in sys.path:
        sys.path.insert(0, p)

import f1
import tyre_geom
import rim_brake_geom
import suspension_geom

TEX_DIR = os.path.join(PROJECT_ROOT, 'assets', 'textures', 'car')
PARTS_DIR = os.path.join(PROJECT_ROOT, 'assets', 'models', 'parts')
OUT_DIR = os.path.join(PROJECT_ROOT, 'out', 'wheels')

# Exact wheel corner table in car frame (metres):
#   FL = front left (+X), FR = front right (-X)
#   RL = rear left  (+X), RR = rear right  (-X)
CORNERS = [
    {
        'id': 'FL', 'side': +1, 'is_front': True,
        'pos': (+tyre_geom.FRONT_AXLE_X, tyre_geom.FRONT_TYRE_RADIUS, tyre_geom.FRONT_AXLE_Z),
        'width': tyre_geom.FRONT_TYRE_WIDTH,
        'radius': tyre_geom.FRONT_TYRE_RADIUS,
    },
    {
        'id': 'FR', 'side': -1, 'is_front': True,
        'pos': (-tyre_geom.FRONT_AXLE_X, tyre_geom.FRONT_TYRE_RADIUS, tyre_geom.FRONT_AXLE_Z),
        'width': tyre_geom.FRONT_TYRE_WIDTH,
        'radius': tyre_geom.FRONT_TYRE_RADIUS,
    },
    {
        'id': 'RL', 'side': +1, 'is_front': False,
        'pos': (+tyre_geom.REAR_AXLE_X, tyre_geom.REAR_TYRE_RADIUS, tyre_geom.REAR_AXLE_Z),
        'width': tyre_geom.REAR_TYRE_WIDTH,
        'radius': tyre_geom.REAR_TYRE_RADIUS,
    },
    {
        'id': 'RR', 'side': -1, 'is_front': False,
        'pos': (-tyre_geom.REAR_AXLE_X, tyre_geom.REAR_TYRE_RADIUS, tyre_geom.REAR_AXLE_Z),
        'width': tyre_geom.REAR_TYRE_WIDTH,
        'radius': tyre_geom.REAR_TYRE_RADIUS,
    },
]


def create_role_materials():
    """
    Create clean role materials via f1.material WITHOUT embedding PNG textures yet,
    so exported GLBs stay lightweight and reference external PNGs via material extras.
    """
    mats = {}
    mats['tyre'] = f1.material('tyre', name='tyre', color=(0.032, 0.033, 0.036), roughness=0.72)
    mats['tyre']['textures'] = {
        'albedo': 'assets/textures/car/tyre_albedo.png',
        'normal': 'assets/textures/car/tyre_normal.png',
        'roughness': 'assets/textures/car/tyre_rough.png',
        'inter_normal': 'assets/textures/car/tyre_inter_normal.png',
        'wet_normal': 'assets/textures/car/tyre_wet_normal.png',
    }

    # tyre_band is its own material role (ring UV0; runtime swaps compound tint / mask)
    mats['tyre_band'] = f1.material('tyre', name='tyre_band', color=(0.82, 0.08, 0.08), roughness=0.42)
    mats['tyre_band']['role'] = 'tyre_band'
    mats['tyre_band']['textures'] = {
        'albedo': 'assets/textures/car/tyre_band.png',
    }

    mats['wheel_cover'] = f1.material('wheel_cover', name='wheel_cover', color=(0.045, 0.047, 0.052), roughness=0.34, metallic=0.15)
    mats['wheel_cover']['textures'] = {
        'normal': 'assets/textures/car/wheel_normal.png',
        'roughness': 'assets/textures/car/wheel_rough.png',
    }

    mats['rim'] = f1.material('rim', name='rim', color=(0.14, 0.145, 0.155), roughness=0.28, metallic=0.88)
    mats['rim']['textures'] = {
        'normal': 'assets/textures/car/wheel_normal.png',
        'roughness': 'assets/textures/car/wheel_rough.png',
    }

    mats['brake_disc'] = f1.material('brake_disc', name='brake_disc', color=(0.09, 0.092, 0.098), roughness=0.48, metallic=0.25)
    mats['brake_disc']['textures'] = {
        'albedo': 'assets/textures/car/brake_disc_albedo.png',
        'normal': 'assets/textures/car/brake_disc_normal.png',
        'roughness': 'assets/textures/car/brake_disc_rough.png',
    }

    mats['caliper'] = f1.material('caliper', name='caliper', color=(0.76, 0.06, 0.05), roughness=0.26, metallic=0.72)
    mats['carbon'] = f1.material('carbon', name='carbon', color=(0.038, 0.040, 0.044), roughness=0.38, metallic=0.08)
    mats['metal'] = f1.material('metal', name='metal', color=(0.72, 0.74, 0.78), roughness=0.22, metallic=0.95)
    mats['titanium'] = f1.material('titanium', name='titanium', color=(0.56, 0.54, 0.50), roughness=0.30, metallic=0.90)
    return mats


def _load_img(fname, colorspace='sRGB'):
    path = os.path.join(TEX_DIR, fname)
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def wire_review_textures(mats, compound_color=(0.86, 0.08, 0.08), brake_glow=0.0):
    """
    Attach generated PNG textures to materials in Blender ONLY for studio Cycles review renders
    (called AFTER exporting the texture-stripped GLBs!).
    """
    def _clear_links(nt, bsdf):
        for n in list(nt.nodes):
            if n != bsdf and n.type != 'OUTPUT_MATERIAL':
                nt.nodes.remove(n)

    # 1. Tyre rubber (albedo + roughness + normal map)
    m = mats['tyre']
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    _clear_links(nt, bsdf)

    t_alb = nt.nodes.new('ShaderNodeTexImage')
    t_alb.image = _load_img('tyre_albedo.png', 'sRGB')
    nt.links.new(t_alb.outputs['Color'], bsdf.inputs['Base Color'])

    t_rgh = nt.nodes.new('ShaderNodeTexImage')
    t_rgh.image = _load_img('tyre_rough.png', 'Non-Color')
    nt.links.new(t_rgh.outputs['Color'], bsdf.inputs['Roughness'])

    t_nrm = nt.nodes.new('ShaderNodeTexImage')
    t_nrm.image = _load_img('tyre_normal.png', 'Non-Color')
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = 1.0
    nt.links.new(t_nrm.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    if 'Specular IOR Level' in bsdf.inputs:
        bsdf.inputs['Specular IOR Level'].default_value = 0.55

    # 2. Tyre compound sidewall band (alpha-masked painted stripe + white/compound crisp text)
    mb = mats['tyre_band']
    mb.blend_method = 'BLEND' if hasattr(mb, 'blend_method') else 'HASHED'
    nt = mb.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    _clear_links(nt, bsdf)

    t_band = nt.nodes.new('ShaderNodeTexImage')
    t_band.image = _load_img('tyre_band.png', 'sRGB')
    # Multiply grayscale/white paint texture by compound colour
    mix_col = nt.nodes.new('ShaderNodeMix')
    mix_col.data_type = 'RGBA'
    mix_col.blend_type = 'MULTIPLY'
    mix_col.inputs['Factor'].default_value = 1.0
    mix_col.inputs['B'].default_value = (*compound_color, 1.0)
    nt.links.new(t_band.outputs['Color'], mix_col.inputs['A'])
    nt.links.new(mix_col.outputs['Result'], bsdf.inputs['Base Color'])
    nt.links.new(t_band.outputs['Alpha'], bsdf.inputs['Alpha'])
    bsdf.inputs['Roughness'].default_value = 0.42

    # 3. Rim & Wheel cover machined textures
    for key, n_str in (('rim', 0.45), ('wheel_cover', 0.25)):
        mr = mats[key]
        nt = mr.node_tree
        bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
        _clear_links(nt, bsdf)
        tr = nt.nodes.new('ShaderNodeTexImage')
        tr.image = _load_img('wheel_rough.png', 'Non-Color')
        nt.links.new(tr.outputs['Color'], bsdf.inputs['Roughness'])
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = _load_img('wheel_normal.png', 'Non-Color')
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nm.inputs['Strength'].default_value = n_str
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])

    # 4. Brake disc (cross-drilled carbon-carbon rotor + optional emissive heat glow!)
    md = mats['brake_disc']
    nt = md.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    _clear_links(nt, bsdf)
    da = nt.nodes.new('ShaderNodeTexImage')
    da.image = _load_img('brake_disc_albedo.png', 'sRGB')
    nt.links.new(da.outputs['Color'], bsdf.inputs['Base Color'])
    dr = nt.nodes.new('ShaderNodeTexImage')
    dr.image = _load_img('brake_disc_rough.png', 'Non-Color')
    nt.links.new(dr.outputs['Color'], bsdf.inputs['Roughness'])
    dn = nt.nodes.new('ShaderNodeTexImage')
    dn.image = _load_img('brake_disc_normal.png', 'Non-Color')
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = 0.95
    nt.links.new(dn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    if 'Emission Color' in bsdf.inputs:
        bsdf.inputs['Emission Color'].default_value = (1.0, 0.22, 0.02, 1.0)
        bsdf.inputs['Emission Strength'].default_value = brake_glow

    # 5. Carbon fibre subtle procedural weave sheen for studio review (for arms & brake ducts)
    mc = mats['carbon']
    nt = mc.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    _clear_links(nt, bsdf)
    tc = nt.nodes.new('ShaderNodeTexCoord')
    ck = nt.nodes.new('ShaderNodeTexChecker')
    ck.inputs['Scale'].default_value = 260.0
    ck.inputs['Color1'].default_value = (0.022, 0.024, 0.027, 1.0)
    ck.inputs['Color2'].default_value = (0.048, 0.052, 0.058, 1.0)
    nt.links.new(tc.outputs['Object'], ck.inputs['Vector'])
    nt.links.new(ck.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.34
    if 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = 0.35
        bsdf.inputs['Coat Roughness'].default_value = 0.18


def build_scene(lod=0):
    """Build complete wheels + brakes + suspension hierarchy for the given LOD (0, 1, or 2)."""
    f1.reset()
    mats = create_role_materials()

    all_export_objs = []
    wheel_roots = {}
    cover_objs = []
    stats = {'lod': lod, 'wheels': {}, 'suspension_tris': 0, 'total_tris': 0}

    for c in CORNERS:
        cid = c['id']
        side = c['side']
        is_front = c['is_front']
        w = c['width']
        r = c['radius']
        rim_r = tyre_geom.RIM_BEAD_R
        pos_bl = f1.V(*c['pos'])

        # 1. Wheel_XX empty at wheel center (steers about vertical axis for FL/FR)
        wheel_empty = bpy.data.objects.new(f'Wheel_{cid}', None)
        wheel_empty.empty_display_type = 'PLAIN_AXES'
        wheel_empty.empty_display_size = 0.12
        wheel_empty.location = pos_bl
        bpy.context.collection.objects.link(wheel_empty)
        all_export_objs.append(wheel_empty)
        wheel_roots[cid] = wheel_empty

        # 2. Spin_XX empty at exact same origin (spins around local X axle)
        spin_empty = bpy.data.objects.new(f'Spin_{cid}', None)
        spin_empty.empty_display_type = 'ARROWS'
        spin_empty.empty_display_size = 0.10
        spin_empty.location = (0.0, 0.0, 0.0)
        spin_empty.parent = wheel_empty
        bpy.context.collection.objects.link(spin_empty)
        all_export_objs.append(spin_empty)

        # Spinning children under Spin_XX
        o_tyre = tyre_geom.build_tyre_mesh(f'Tyre_{cid}', r, rim_r, w, side, mats['tyre'], lod=lod)
        o_band = tyre_geom.build_tyre_band_mesh(f'TyreBand_{cid}', r, rim_r, w, side, mats['tyre_band'], lod=lod)
        o_cover = rim_brake_geom.build_wheel_cover(f'WheelCover_{cid}', rim_r, w, side, mats['wheel_cover'], lod=lod)
        o_nut = rim_brake_geom.build_wheel_nut(f'WheelNut_{cid}', w, side, mats['metal'], lod=lod)
        o_rim = rim_brake_geom.build_rim(f'Rim_{cid}', rim_r, w, side, mats['rim'], lod=lod)
        o_disc = rim_brake_geom.build_brake_disc(f'BrakeDisc_{cid}', w, side, mats['brake_disc'], is_front=is_front, lod=lod)
        o_bell = rim_brake_geom.build_brake_bell(f'BrakeBell_{cid}', w, side, mats['titanium'], is_front=is_front, lod=lod)

        for o in (o_tyre, o_band, o_cover, o_nut, o_rim, o_disc, o_bell):
            o.parent = spin_empty
            all_export_objs.append(o)
        cover_objs.append(o_cover)

        # Non-spinning children directly under Wheel_XX
        o_cal = rim_brake_geom.build_caliper(f'Caliper_{cid}', w, side, mats['caliper'], is_front=is_front, lod=lod)
        o_duct = rim_brake_geom.build_brake_duct(f'BrakeDuct_{cid}', w, side, mats['carbon'], is_front=is_front, lod=lod)
        o_up = rim_brake_geom.build_upright(f'Upright_{cid}', w, side, mats['metal'], is_front=is_front, lod=lod)

        for o in (o_cal, o_duct, o_up):
            o.parent = wheel_empty
            all_export_objs.append(o)

        w_tris = 0
        part_tris = {}
        for o in (o_tyre, o_band, o_cover, o_nut, o_rim, o_disc, o_bell, o_cal, o_duct, o_up):
            o.data.calc_loop_triangles()
            nt = len(o.data.loop_triangles)
            part_tris[o.name] = nt
            w_tris += nt
        stats['wheels'][cid] = {'total': w_tris, 'parts': part_tris}
        stats['total_tris'] += w_tris

    # 3. Suspension empty + 22 individual Arm_<corner>_<part> objects
    susp_empty, arms = suspension_geom.build_all_suspension(mats['carbon'], mats['titanium'], lod=lod)
    all_export_objs.append(susp_empty)
    s_tris = 0
    for arm_name, obj in arms.items():
        all_export_objs.append(obj)
        obj.data.calc_loop_triangles()
        s_tris += len(obj.data.loop_triangles)
    stats['suspension_tris'] = s_tris
    stats['total_tris'] += s_tris

    # Verify ZERO negative scales across every exported object
    neg = [o.name for o in all_export_objs if min(o.scale) < 0.0]
    if neg:
        raise RuntimeError(f'Negative scale detected on: {neg}')

    return mats, all_export_objs, cover_objs, stats


def render_studio_shots(mats, cover_objs, fast=False):
    """Render Cycles studio review shots verifying tyres, covers, rims, brakes & suspension."""
    os.makedirs(OUT_DIR, exist_ok=True)
    samples = 20 if fast else 36
    res = (960, 540) if fast else (1280, 720)
    f1.studio(samples=samples)

    # Wire full high-res PNG textures (soft red compound for crisp sidewall read)
    wire_review_textures(mats, compound_color=(0.88, 0.09, 0.09), brake_glow=0.0)

    shots = [
        # (fname, eye_car, look_car, fov_deg, show_covers, brake_glow)
        # 1. Hero close-up FL (cover ON: dish, protruding nut, compound band, embossed sidewall, slick tread)
        ('studio_hero_fl.png', (1.82, 0.62, 2.52), (0.76, 0.36, 1.755), 38, True, 0.0),
        # 2. Brakes & forged 5-twin-Y rim close-up FL (cover OFF: spokes, drum, vented disc, Ti bell, 6-piston caliper!)
        ('studio_brakes_fl.png', (1.68, 0.44, 2.18), (0.76, 0.35, 1.755), 34, False, 0.0),
        # 3. Rear tread, marbles/graining & brake winglets close-up RL
        ('studio_tread_rl.png', (1.42, 0.88, -2.55), (0.68, 0.35, -1.645), 38, True, 0.0),
        # 4. Front suspension & brake cooling scoops close-up (front 3/4)
        ('studio_susp_front.png', (0.98, 0.82, 2.68), (0.36, 0.40, 1.66), 42, True, 0.0),
        # 5. Rear suspension, shrouded driveshaft & rear brake winglets close-up (rear 3/4)
        ('studio_susp_rear.png', (0.96, 0.78, -2.58), (0.32, 0.36, -1.56), 42, True, 0.0),
        # 6. Full 4-wheel + suspension overview from front-right (-X) (checks symmetry, right-side lettering, wheelbase & track!)
        ('studio_full_set.png', (-2.65, 1.18, 2.55), (0.0, 0.36, 0.08), 46, True, 0.0),
        # 7. Brake glow diagnostic close-up (cover OFF + cherry-red glowing carbon disc!)
        ('studio_brake_glow.png', (1.62, 0.42, 2.15), (0.76, 0.35, 1.755), 34, False, 14.0),
    ]

    for fname, eye, tgt, fov_deg, show_covers, glow in shots:
        for cov in cover_objs:
            cov.hide_render = not show_covers
            cov.hide_viewport = not show_covers
        # Update brake disc emissive glow
        md = mats['brake_disc']
        bsdf = next(n for n in md.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        if 'Emission Strength' in bsdf.inputs:
            bsdf.inputs['Emission Strength'].default_value = glow

        out_path = os.path.join(OUT_DIR, fname)
        f1.camera(eye, tgt, fov_deg=fov_deg)
        f1.render(out_path, res=res, samples=samples)
        print(f'[render] saved {out_path}')

    # Restore wheel covers visible
    for cov in cover_objs:
        cov.hide_render = False
        cov.hide_viewport = False


def main():
    t0 = time.time()
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    fast = '--fast' in argv
    skip_tex = '--skip-tex' in argv
    no_render = '--norender' in argv

    os.makedirs(TEX_DIR, exist_ok=True)
    os.makedirs(PARTS_DIR, exist_ok=True)
    os.makedirs(OUT_DIR, exist_ok=True)

    # 1. Generate high-res PBR PNG textures via system python3 (which has numpy + PIL)
    if not skip_tex:
        subprocess.run(['python3', os.path.join(THIS_DIR, 'gen_textures.py')], check=True)
    else:
        print('[build] skipping texture generation (--skip-tex)')

    # 2. Export LOD2 & LOD1 texture-stripped GLBs first (clean fresh scenes)
    all_stats = {}
    for lod, fname in [
        (2, 'car_wheels_lod2.glb'),
        (1, 'car_wheels_lod1.glb'),
        (0, 'car_wheels.glb'),
    ]:
        mats, export_objs, cover_objs, st = build_scene(lod=lod)
        glb_path = os.path.join(PARTS_DIR, fname)
        f1.export_glb(glb_path, objects=export_objs)
        size_kb = os.path.getsize(glb_path) / 1024.0
        st['glb_kb'] = round(size_kb, 1)
        all_stats[f'lod{lod}'] = st
        w_fl = st['wheels']['FL']['total']
        w_rl = st['wheels']['RL']['total']
        print(
            f"[export] {fname}: {size_kb:.1f} KB | FL={w_fl} tris, RL={w_rl} tris, "
            f"Susp={st['suspension_tris']} tris, Total={st['total_tris']} tris"
        )

    # Save build metrics JSON for inspection
    with open(os.path.join(OUT_DIR, 'build_stats.json'), 'w') as fp:
        json.dump(all_stats, fp, indent=2)

    # 3. Render studio review shots from the active LOD0 scene (with PNG textures wired in!)
    if not no_render:
        render_studio_shots(mats, cover_objs, fast=fast)

    print(f'[build] complete in {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
