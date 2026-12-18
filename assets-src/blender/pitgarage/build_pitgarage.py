# Reproducible Blender 5.x generator for high-detail modular pit garage bays (LOD0 + LOD1)
# and matching architectural end wing (pit_end_bay).
#
# Coordinate frame:
#   Game frame: +X along pit lane, +Y up (pit lane at y = 0), +Z into building depth, front wall at z = 0.
#   Blender Z-up mapping: V(x, y, z) = (x, -z, y) so glTF export (+Y up) restores (x, y, z) exactly.
#
# Outputs (raw uncompressed GLBs before meshopt + KTX2 packing via tools/pack_pitgarage_glb.mjs):
#   assets-src/blender/pitgarage/pit_garage_bay_raw.glb       (LOD0 ~24.5k tris + 2048px baked PBR/AO)
#   assets-src/blender/pitgarage/pit_garage_bay_lod1_raw.glb  (LOD1 ~5.0k tris, shares LOD0 2048px atlas)
#   assets-src/blender/pitgarage/pit_end_bay_raw.glb          (End wing ~2.2k tris, shares 2048px atlas)
#   assets-src/blender/pitgarage/textures/garage_{albedo,normal,orm,emissive}.png
#
# Vertex color (COLOR_0, face-corner) runtime contract for js/drive/world/kit/garage-glb.js:
#   R = team primary colour mask   (1.0 -> tintA / wear.body)
#   G = team secondary colour mask (1.0 -> tintB / wear.trim)
#   B = baked vertex ambient occlusion multiplier [0.42..1.00]
#   A = 1.0
#
# Usage on GPU pod:
#   tools/pod.sh blender prop_modeler assets-src/blender/pitgarage/build_pitgarage.py -- --preview

import math
import os
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..', '..'))
TEX_DIR = os.path.join(SCRIPT_DIR, 'textures')
OUT_DIR = os.path.join(ROOT_DIR, 'out', 'prop_modeler')
os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)

RAW_LOD0 = os.path.join(SCRIPT_DIR, 'pit_garage_bay_raw.glb')
RAW_LOD1 = os.path.join(SCRIPT_DIR, 'pit_garage_bay_lod1_raw.glb')
RAW_END = os.path.join(SCRIPT_DIR, 'pit_end_bay_raw.glb')

# Exact PIT_GEO invariants (must stay identical to js/drive/world/kit/pitcomplex.js & colliders.js)
BAY_W = 17.0
HW = BAY_W * 0.5         # 8.50
IW = 8.16                # inner side wall X
DEPTH = 15.0
GF = 4.20
DOOR_H = 3.90
GD = 7.40                # interior garage back-wall depth
HT = 9.60                # roof wing base height
OV = 2.60                # roof wing forward overhang
PIER_W = 0.44
D0 = -HW + PIER_W        # -8.06
D1 = HW - PIER_W         # +8.06
REVEAL = 0.46
SKIRT_DROP = 3.00
FLOOR_Y = 0.12
APRON_Y = 0.04

ATLAS_SIZE = 2048


def V(x, y, z):
    """Game frame (+X lane, +Y up, +Z into building) -> Blender Z-up (+X, -Z, +Y)."""
    return Vector((float(x), float(-z), float(y)))


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = 'METRIC'
    sc.unit_settings.scale_length = 1.0
    sc.render.engine = 'CYCLES'
    # Enable OptiX or CUDA GPU baking if present
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.refresh_devices()
    chosen = None
    for backend in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = backend
            prefs.refresh_devices()
            gpus = [d for d in prefs.devices if d.type == backend]
            if gpus:
                for d in prefs.devices:
                    d.use = (d.type == backend)
                chosen = backend
                break
        except Exception:
            pass
    if chosen:
        sc.cycles.device = 'GPU'
        print(f'[pitgarage] Cycles device: GPU ({chosen})')
    else:
        sc.cycles.device = 'CPU'
        print('[pitgarage] Cycles device: CPU')
    return sc


# ---------------------------------------------------------------------------
# Material library (bake-source procedural PBR materials)
# Each material returns (bpy.types.Material, team_r, team_g, is_emissive, uv_weight)
# ---------------------------------------------------------------------------
MAT_SPECS = {
    # Architectural concrete & epoxy
    'concrete_dark':   ((0.23, 0.24, 0.26), 0.88, 0.00, 0.0, 0.0, False, 0.70, 'concrete', 0.35),
    'concrete_mid':    ((0.36, 0.37, 0.39), 0.84, 0.00, 0.0, 0.0, False, 0.85, 'concrete', 0.28),
    'concrete_light':  ((0.56, 0.58, 0.60), 0.80, 0.00, 0.0, 0.0, False, 0.80, 'concrete', 0.20),
    'epoxy_floor':     ((0.40, 0.42, 0.46), 0.24, 0.04, 0.0, 0.0, False, 1.35, 'epoxy',    0.08),
    'bay_mat_dark':    ((0.10, 0.11, 0.13), 0.42, 0.04, 0.0, 0.0, False, 1.25, 'epoxy',    0.12),
    'marking_white':   ((0.88, 0.89, 0.90), 0.34, 0.02, 0.0, 0.0, False, 1.00, 'flat',     0.02),
    'hazard_yellow':   ((0.86, 0.64, 0.04), 0.38, 0.04, 0.0, 0.0, False, 1.15, 'flat',     0.04),

    # Modular interior wall panels & architectural metals
    'wall_panel_light':((0.76, 0.78, 0.81), 0.36, 0.12, 0.0, 0.0, False, 1.15, 'panel',    0.06),
    'wall_panel_mid':  ((0.52, 0.55, 0.60), 0.40, 0.18, 0.0, 0.0, False, 1.00, 'panel',    0.06),
    'wall_seam_dark':  ((0.08, 0.09, 0.11), 0.52, 0.30, 0.0, 0.0, False, 0.80, 'flat',     0.04),
    'steel_graphite':  ((0.12, 0.13, 0.15), 0.36, 0.62, 0.0, 0.0, False, 1.05, 'brushed',  0.10),
    'steel_charcoal':  ((0.07, 0.08, 0.09), 0.46, 0.52, 0.0, 0.0, False, 0.90, 'brushed',  0.10),
    'steel_mid':       ((0.36, 0.38, 0.42), 0.34, 0.78, 0.0, 0.0, False, 1.15, 'brushed',  0.12),
    'stainless':       ((0.72, 0.74, 0.77), 0.22, 0.92, 0.0, 0.0, False, 1.45, 'brushed',  0.12),
    'aluminium':       ((0.64, 0.67, 0.70), 0.28, 0.88, 0.0, 0.0, False, 1.35, 'brushed',  0.10),
    'shutter_slat':    ((0.46, 0.49, 0.53), 0.34, 0.74, 0.0, 0.0, False, 1.55, 'shutter',  0.22),
    'drain_grate':     ((0.48, 0.50, 0.54), 0.30, 0.86, 0.0, 0.0, False, 1.40, 'brushed',  0.16),

    # Team-tinted white-albedo materials (multiplied by aInstA / aInstB in WebGL2!)
    'team_primary':    ((0.96, 0.96, 0.96), 0.28, 0.18, 1.0, 0.0, False, 1.45, 'panel',    0.05),
    'team_pri_matte':  ((0.94, 0.94, 0.94), 0.62, 0.04, 1.0, 0.0, False, 1.45, 'fabric',   0.18),
    'team_pri_gloss':  ((0.98, 0.98, 0.98), 0.18, 0.22, 1.0, 0.0, False, 1.55, 'flat',     0.03),
    'team_secondary':  ((0.96, 0.96, 0.96), 0.26, 0.16, 0.0, 1.0, False, 1.35, 'panel',    0.04),

    # Equipment & prop materials
    'carbon_weave':    ((0.08, 0.09, 0.10), 0.26, 0.18, 0.0, 0.0, False, 1.70, 'carbon',   0.18),
    'rubber_black':    ((0.05, 0.055, 0.06),0.72, 0.00, 0.0, 0.0, False, 1.35, 'rubber',   0.14),
    'blanket_dark':    ((0.09, 0.10, 0.12), 0.76, 0.00, 0.0, 0.0, False, 1.75, 'quilted',  0.30),
    'tyre_soft_red':   ((0.86, 0.08, 0.08), 0.52, 0.00, 0.0, 0.0, False, 1.40, 'rubber',   0.08),
    'tyre_med_yellow': ((0.92, 0.74, 0.06), 0.52, 0.00, 0.0, 0.0, False, 1.40, 'rubber',   0.08),
    'tyre_hard_white': ((0.88, 0.90, 0.92), 0.52, 0.00, 0.0, 0.0, False, 1.40, 'rubber',   0.08),
    'fire_red':        ((0.76, 0.05, 0.05), 0.22, 0.16, 0.0, 0.0, False, 1.65, 'flat',     0.04),
    'brass':           ((0.76, 0.58, 0.18), 0.24, 0.92, 0.0, 0.0, False, 1.60, 'brushed',  0.08),
    'bottle_blue':     ((0.12, 0.28, 0.52), 0.26, 0.35, 0.0, 0.0, False, 1.50, 'brushed',  0.08),
    'hose_yellow':     ((0.82, 0.62, 0.06), 0.50, 0.02, 0.0, 0.0, False, 1.40, 'rubber',   0.10),
    'wood_deck':       ((0.36, 0.26, 0.17), 0.58, 0.00, 0.0, 0.0, False, 0.65, 'concrete', 0.14),
    'roof_light':      ((0.68, 0.70, 0.72), 0.44, 0.10, 0.0, 0.0, False, 0.35, 'flat',     0.06),
    'case_dark':       ((0.14, 0.15, 0.18), 0.48, 0.12, 0.0, 0.0, False, 1.15, 'panel',    0.10),
    'screen_bezel':    ((0.06, 0.065, 0.075),0.32,0.28, 0.0, 0.0, False, 1.40, 'flat',     0.04),

    # Emissive surfaces (separated into GarageEmissive primitive)
    'em_led_cool':     ((0.92, 0.96, 1.00), 0.15, 0.00, 0.0, 0.0, True,  1.00, 'em_cool',  0.00),
    'em_led_warm':     ((1.00, 0.91, 0.76), 0.15, 0.00, 0.0, 0.0, True,  1.00, 'em_warm',  0.00),
    'em_led_green':    ((0.16, 0.95, 0.36), 0.15, 0.00, 0.0, 0.0, True,  1.00, 'em_green', 0.00),
    'em_telemetry':    ((0.18, 0.50, 0.85), 0.12, 0.05, 0.0, 0.0, True,  1.00, 'em_tele',  0.00),
}


def build_bake_materials():
    mats = {}
    for name, (col, rough, metal, tr, tg, is_em, _uv_w, kind, bump_amp) in MAT_SPECS.items():
        m = bpy.data.materials.new(f'M_{name}')
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
        bsdf.inputs['Base Color'].default_value = (col[0], col[1], col[2], 1.0)
        bsdf.inputs['Roughness'].default_value = rough
        bsdf.inputs['Metallic'].default_value = metal
        nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

        if is_em:
            if 'Emission Color' in bsdf.inputs:
                bsdf.inputs['Emission Color'].default_value = (col[0], col[1], col[2], 1.0)
                bsdf.inputs['Emission Strength'].default_value = 2.6 if kind != 'em_tele' else 1.8
        elif bump_amp > 0.005:
            tc = nt.nodes.new('ShaderNodeTexCoord')
            mp = nt.nodes.new('ShaderNodeMapping')
            nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])

            bump = nt.nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = bump_amp
            bump.inputs['Distance'].default_value = 0.012

            if kind == 'brushed':
                mp.inputs['Scale'].default_value = (28.0, 4.0, 28.0)
                ns = nt.nodes.new('ShaderNodeTexNoise')
                ns.inputs['Scale'].default_value = 18.0
                ns.inputs['Detail'].default_value = 6.0
                nt.links.new(mp.outputs['Vector'], ns.inputs['Vector'])
                nt.links.new(ns.outputs['Fac'], bump.inputs['Height'])
                # Subtle roughness breakup
                mr = nt.nodes.new('ShaderNodeMapRange')
                mr.inputs['To Min'].default_value = max(0.08, rough - 0.06)
                mr.inputs['To Max'].default_value = min(0.95, rough + 0.06)
                nt.links.new(ns.outputs['Fac'], mr.inputs['Value'])
                nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])
            elif kind == 'carbon':
                ck = nt.nodes.new('ShaderNodeTexChecker')
                ck.inputs['Scale'].default_value = 115.0
                ck.inputs['Color1'].default_value = (0.06, 0.065, 0.075, 1.0)
                ck.inputs['Color2'].default_value = (0.14, 0.15, 0.17, 1.0)
                nt.links.new(mp.outputs['Vector'], ck.inputs['Vector'])
                nt.links.new(ck.outputs['Color'], bsdf.inputs['Base Color'])
                nt.links.new(ck.outputs['Fac'], bump.inputs['Height'])
            elif kind == 'quilted':
                wv1 = nt.nodes.new('ShaderNodeTexWave')
                wv1.wave_type = 'BANDS'
                wv1.bands_direction = 'DIAGONAL'
                wv1.inputs['Scale'].default_value = 16.0
                wv1.inputs['Distortion'].default_value = 0.8
                nt.links.new(mp.outputs['Vector'], wv1.inputs['Vector'])
                nt.links.new(wv1.outputs['Fac'], bump.inputs['Height'])
            elif kind == 'shutter':
                wv = nt.nodes.new('ShaderNodeTexWave')
                wv.wave_type = 'BANDS'
                wv.bands_direction = 'Z'
                wv.inputs['Scale'].default_value = 26.0
                nt.links.new(mp.outputs['Vector'], wv.inputs['Vector'])
                nt.links.new(wv.outputs['Fac'], bump.inputs['Height'])
            elif kind == 'epoxy':
                ns = nt.nodes.new('ShaderNodeTexNoise')
                ns.inputs['Scale'].default_value = 14.0
                ns.inputs['Detail'].default_value = 5.0
                nt.links.new(mp.outputs['Vector'], ns.inputs['Vector'])
                nt.links.new(ns.outputs['Fac'], bump.inputs['Height'])
                mixc = nt.nodes.new('ShaderNodeMix')
                mixc.data_type = 'RGBA'
                mixc.inputs[6].default_value = (col[0] * 0.90, col[1] * 0.90, col[2] * 0.90, 1.0)
                mixc.inputs[7].default_value = (min(1, col[0] * 1.12), min(1, col[1] * 1.12), min(1, col[2] * 1.12), 1.0)
                nt.links.new(ns.outputs['Fac'], mixc.inputs[0])
                nt.links.new(mixc.outputs[2], bsdf.inputs['Base Color'])
            elif kind == 'concrete':
                ns = nt.nodes.new('ShaderNodeTexNoise')
                ns.inputs['Scale'].default_value = 9.0
                ns.inputs['Detail'].default_value = 8.0
                ns.inputs['Roughness'].default_value = 0.65
                nt.links.new(mp.outputs['Vector'], ns.inputs['Vector'])
                nt.links.new(ns.outputs['Fac'], bump.inputs['Height'])
                mixc = nt.nodes.new('ShaderNodeMix')
                mixc.data_type = 'RGBA'
                mixc.inputs[6].default_value = (col[0] * 0.84, col[1] * 0.84, col[2] * 0.84, 1.0)
                mixc.inputs[7].default_value = (min(1, col[0] * 1.12), min(1, col[1] * 1.12), min(1, col[2] * 1.12), 1.0)
                nt.links.new(ns.outputs['Fac'], mixc.inputs[0])
                nt.links.new(mixc.outputs[2], bsdf.inputs['Base Color'])
            else:
                ns = nt.nodes.new('ShaderNodeTexNoise')
                ns.inputs['Scale'].default_value = 22.0
                ns.inputs['Detail'].default_value = 4.0
                nt.links.new(mp.outputs['Vector'], ns.inputs['Vector'])
                nt.links.new(ns.outputs['Fac'], bump.inputs['Height'])

            nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
        mats[name] = m
    return mats


# ---------------------------------------------------------------------------
# Mesh Builder using BMesh (exact game-frame coordinates, real bevels, clean normals)
# ---------------------------------------------------------------------------
class GarageBuilder:
    def __init__(self, mat_names, lod=0):
        self.lod = lod
        self.mat_idx = {n: i for i, n in enumerate(mat_names)}
        self.mat_names = mat_names
        self.bm = bmesh.new()
        self.uv_layer = self.bm.loops.layers.uv.new('UVMap')
        self.col_layer = self.bm.loops.layers.color.new('COLOR_0')
        # Track custom telemetry screen faces (assigned dedicated UV rectangle after smart-pack!)
        self.screen_tag = self.bm.faces.layers.int.new('ScreenTag')
        self.uv_w_layer = self.bm.faces.layers.float.new('UvWeight')

    def _tag_faces(self, faces, mat_name, smooth=False, screen_id=0):
        mi = self.mat_idx[mat_name]
        spec = MAT_SPECS[mat_name]
        tr, tg, uv_w = spec[3], spec[4], spec[6]
        col = (tr, tg, 1.0, 1.0)
        for f in faces:
            if not f.is_valid:
                continue
            f.material_index = mi
            f.smooth = smooth
            f[self.screen_tag] = screen_id
            f[self.uv_w_layer] = uv_w
            for l in f.loops:
                l[self.col_layer] = col

    def box(self, x0, y0, z0, x1, y1, z1, mat_name, bevel=0.0, segments=1, smooth=False):
        if x1 < x0:
            x0, x1 = x1, x0
        if y1 < y0:
            y0, y1 = y1, y0
        if z1 < z0:
            z0, z1 = z1, z0
        sx, sy, sz = x1 - x0, y1 - y0, z1 - z0
        if sx < 1e-4 or sy < 1e-4 or sz < 1e-4:
            return []
        cx, cy, cz = 0.5 * (x0 + x1), 0.5 * (y0 + y1), 0.5 * (z0 + z1)
        # In Blender Z-up: X=x, Y=-z, Z=y
        mat = Matrix.Translation(V(cx, cy, cz)) @ Matrix.Diagonal((sx, sz, sy, 1.0))
        ret = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = ret['verts']
        faces = list({f for v in verts for f in v.link_faces})
        self._tag_faces(faces, mat_name, smooth=smooth)
        if bevel > 0.0 and self.lod == 0:
            edges = list({e for f in faces for e in f.edges})
            b = min(bevel, 0.38 * min(sx, sy, sz))
            if b > 0.0015:
                bev = bmesh.ops.bevel(
                    self.bm,
                    geom=edges,
                    offset=b,
                    offset_type='OFFSET',
                    segments=segments,
                    profile=0.5,
                    affect='EDGES',
                    clamp_overlap=True,
                )
                all_bev_faces = set(f for f in bev.get('faces', []) if f.is_valid)
                for v in bev.get('verts', []):
                    if v.is_valid:
                        for f in v.link_faces:
                            if f.is_valid:
                                all_bev_faces.add(f)
                faces = list(all_bev_faces)
                self._tag_faces(faces, mat_name, smooth=smooth)
        return faces

    def quad(self, p0, p1, p2, p3, mat_name, screen_id=0):
        vs = [self.bm.verts.new(V(*p)) for p in (p0, p1, p2, p3)]
        try:
            f = self.bm.faces.new(vs)
        except ValueError:
            return None
        self._tag_faces([f], mat_name, smooth=False, screen_id=screen_id)
        return f

    def cylinder(self, p0, p1, r0, r1=None, segs=12, mat_name='steel_mid', cap=True, smooth=True):
        if r1 is None:
            r1 = r0
        v0, v1 = V(*p0), V(*p1)
        dv = v1 - v0
        length = dv.length
        if length < 1e-4:
            return []
        mid = 0.5 * (v0 + v1)
        z_axis = dv.normalized()
        up = Vector((0, 0, 1)) if abs(z_axis.z) < 0.92 else Vector((1, 0, 0))
        x_axis = up.cross(z_axis).normalized()
        y_axis = z_axis.cross(x_axis).normalized()
        rot = Matrix((
            (x_axis.x, y_axis.x, z_axis.x, 0.0),
            (x_axis.y, y_axis.y, z_axis.y, 0.0),
            (x_axis.z, y_axis.z, z_axis.z, 0.0),
            (0.0,      0.0,      0.0,      1.0),
        ))
        mat = Matrix.Translation(mid) @ rot
        ret = bmesh.ops.create_cone(
            self.bm,
            cap_ends=cap,
            cap_tris=False,
            segments=max(5, int(segs)),
            radius1=r0,
            radius2=r1,
            depth=length,
            matrix=mat,
        )
        verts = ret['verts']
        faces = list({f for v in verts for f in v.link_faces})
        self._tag_faces(faces, mat_name, smooth=smooth)
        # Keep circular end caps crisp/flat if capped
        if cap:
            for f in faces:
                if abs(f.normal.dot(z_axis)) > 0.92:
                    f.smooth = False
        return faces

    def lathe(self, center, axis_game, profile_rz, segs=16, mat_name='rubber_black', smooth=True):
        """Revolve (radius, axial_offset) profile around an axis in game frame."""
        c = V(*center)
        ax = Vector((axis_game[0], -axis_game[2], axis_game[1])).normalized()
        up = Vector((0, 0, 1)) if abs(ax.z) < 0.92 else Vector((1, 0, 0))
        u = up.cross(ax).normalized()
        w = ax.cross(u).normalized()

        rings = []
        n_seg = max(6, int(segs))
        for r, z_off in profile_rz:
            ring = []
            for s in range(n_seg):
                ang = (2.0 * math.pi * s) / n_seg
                ca, sa = math.cos(ang), math.sin(ang)
                pt = c + ax * z_off + (u * ca + w * sa) * max(1e-4, r)
                ring.append(self.bm.verts.new(pt))
            rings.append(ring)

        faces = []
        for i in range(len(rings) - 1):
            rA, rB = rings[i], rings[i + 1]
            for s in range(n_seg):
                sn = (s + 1) % n_seg
                try:
                    faces.append(self.bm.faces.new((rA[s], rA[sn], rB[sn], rB[s])))
                except ValueError:
                    pass
        self._tag_faces(faces, mat_name, smooth=smooth)
        return faces

    def sweep_tube(self, pts_game, radius, segs=8, mat_name='rubber_black', smooth=True):
        """Sweep a smooth circular tube along a 3D polyline in game frame."""
        if len(pts_game) < 2:
            return []
        pts = [V(*p) for p in pts_game]
        n_seg = max(5, int(segs))
        rings = []
        prev_u = None
        for i, p in enumerate(pts):
            if i == 0:
                t = (pts[1] - pts[0]).normalized()
            elif i == len(pts) - 1:
                t = (pts[-1] - pts[-2]).normalized()
            else:
                t = (pts[i + 1] - pts[i - 1]).normalized()
            if prev_u is None:
                ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
                u = ref.cross(t).normalized()
            else:
                u = (prev_u - t * prev_u.dot(t))
                u = u.normalized() if u.length > 1e-4 else Vector((1, 0, 0)).cross(t).normalized()
            prev_u = u
            w = t.cross(u).normalized()
            ring = []
            for s in range(n_seg):
                ang = (2.0 * math.pi * s) / n_seg
                ring.append(self.bm.verts.new(p + (u * math.cos(ang) + w * math.sin(ang)) * radius))
            rings.append(ring)
        faces = []
        for i in range(len(rings) - 1):
            rA, rB = rings[i], rings[i + 1]
            for s in range(n_seg):
                sn = (s + 1) % n_seg
                try:
                    faces.append(self.bm.faces.new((rA[s], rA[sn], rB[sn], rB[s])))
                except ValueError:
                    pass
        # End caps
        for r_end, rev in ((rings[0], True), (rings[-1], False)):
            try:
                faces.append(self.bm.faces.new(list(reversed(r_end)) if rev else r_end))
            except ValueError:
                pass
        self._tag_faces(faces, mat_name, smooth=smooth)
        return faces

    def oriented_box(self, center, dims, rot_x=0.0, rot_y=0.0, rot_z=0.0, mat_name='steel_graphite', bevel=0.0):
        """Box in game frame rotated around game X/Y/Z axes."""
        sx, sy, sz = dims
        # Game rotation (rx, ry, rz) -> Blender mapping: game (x,y,z) <-> Blender (x, -z, y)
        mx = Matrix.Rotation(rot_x, 4, 'X')
        my = Matrix.Rotation(rot_y, 4, 'Y')
        mz = Matrix.Rotation(rot_z, 4, 'Z')
        # Convert game Euler matrix to Blender basis via conjugation P * M_game * P^-1
        # P maps game (x, y, z) -> blender (x, -z, y)
        P = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
        P_inv = P.inverted()
        R_game = my @ mx @ mz
        R_bl = P @ R_game @ P_inv
        mat = Matrix.Translation(V(*center)) @ R_bl @ Matrix.Diagonal((sx, sz, sy, 1.0))
        ret = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = ret['verts']
        faces = list({f for v in verts for f in v.link_faces})
        if bevel > 0.0 and self.lod == 0:
            edges = list({e for f in faces for e in f.edges})
            b = min(bevel, 0.35 * min(sx, sy, sz))
            if b > 0.0015:
                bev = bmesh.ops.bevel(
                    self.bm, geom=edges, offset=b, offset_type='OFFSET',
                    segments=1, profile=0.5, affect='EDGES', clamp_overlap=True,
                )
                faces = list(set(faces) | set(bev.get('faces', [])))
        self._tag_faces(faces, mat_name, smooth=False)
        return faces

    def build_airfoil_wing(self, x_stations, chord_fn, y_fn, z_fn, thick_fn, mat_name, smooth=True):
        """Build a true cambered swept 3D aerofoil wing element from span stations."""
        # 7-point cambered airfoil cross-section (t from 0 LE to 1 TE)
        n_prof = 8 if self.lod == 0 else 5
        rings = []
        for x in x_stations:
            ch = chord_fn(x)
            yc = y_fn(x)
            zc = z_fn(x)
            th = thick_fn(x)
            pts = []
            # Upper surface LE -> TE, then lower surface TE -> LE
            for k in range(n_prof):
                ang = (2.0 * math.pi * k) / n_prof
                s = 0.5 * (1.0 - math.cos(ang))   # 0..1 along chord
                is_top = math.sin(ang) >= 0.0
                # Cambered arch + airfoil thickness envelope
                camber = 0.14 * ch * math.sin(math.pi * s)
                env = th * math.sin(math.pi * (s ** 0.72))
                y_off = camber + (env if is_top else -0.55 * env)
                z_off = (s - 0.5) * ch
                pts.append(self.bm.verts.new(V(x, yc + y_off, zc + z_off)))
            rings.append(pts)
        faces = []
        for i in range(len(rings) - 1):
            rA, rB = rings[i], rings[i + 1]
            for k in range(n_prof):
                kn = (k + 1) % n_prof
                try:
                    faces.append(self.bm.faces.new((rA[k], rA[kn], rB[kn], rB[k])))
                except ValueError:
                    pass
        # Cap wing tips
        for r_end, rev in ((rings[0], True), (rings[-1], False)):
            try:
                faces.append(self.bm.faces.new(list(reversed(r_end)) if rev else r_end))
            except ValueError:
                pass
        self._tag_faces(faces, mat_name, smooth=smooth)
        return faces


# ---------------------------------------------------------------------------
# Detailed Sub-Assemblies (every single item from the spec!)
# ---------------------------------------------------------------------------

def add_shell_and_apron(gb):
    hi = (gb.lod == 0)
    # 1. Concrete pit apron + bevelled curb + recessed linear trench drain (z = -1.12..0.0)
    gb.box(-HW, -0.38, -1.12, HW, APRON_Y, -1.06, 'concrete_dark', bevel=0.015)
    gb.box(-HW, -0.38, -0.92, HW, APRON_Y, -0.14, 'concrete_mid', bevel=0.012)
    # Recessed trench drain trough + stainless slotted grating along z = -1.06..-0.92
    gb.box(-HW, -0.05, -1.06, HW, APRON_Y - 0.035, -0.92, 'steel_charcoal')
    gb.box(-HW, APRON_Y - 0.012, -1.06, HW, APRON_Y + 0.002, -1.045, 'drain_grate')
    gb.box(-HW, APRON_Y - 0.012, -0.935, HW, APRON_Y + 0.002, -0.92, 'drain_grate')
    n_slots = 20 if hi else 10
    for i in range(n_slots):
        sx = -HW + 0.30 + (BAY_W - 0.60) * (i / max(1, n_slots - 1))
        gb.box(sx - 0.04, APRON_Y - 0.014, -1.045, sx + 0.04, APRON_Y + 0.002, -0.935, 'drain_grate')

    # Bevelled ramp threshold from apron (y=0.04) up to garage epoxy floor (y=0.12)
    gb.quad((-HW, APRON_Y, -0.14), (HW, APRON_Y, -0.14), (HW, FLOOR_Y, 0.0), (-HW, FLOOR_Y, 0.0), 'concrete_mid')
    # Stainless steel garage threshold strip
    gb.box(-IW, FLOOR_Y - 0.005, -0.02, IW, FLOOR_Y + 0.005, 0.08, 'stainless', bevel=0.004)

    # 2. Architectural bevelled front piers (x = ±8.50..±8.06) + foundation skirt
    for sx in (-1, 1):
        px0 = -HW if sx < 0 else D1
        px1 = D0 if sx < 0 else HW
        # Foundation skirt down to -3.0 m
        gb.box(px0, -SKIRT_DROP, 0.0, px1, 0.04, 0.56, 'concrete_dark')
        # Lower team-primary plinth cladding (y = 0.04..1.05) with crisp bevel
        gb.box(px0, 0.04, -0.02, px1, 1.04, 0.54, 'team_primary', bevel=0.020)
        # Team-secondary accent stripe
        gb.box(px0 - 0.004, 1.04, -0.025, px1 + 0.004, 1.12, 0.545, 'team_secondary', bevel=0.008)
        # Upper architectural composite pier column (y = 1.12..4.20)
        gb.box(px0, 1.12, 0.0, px1, GF, 0.54, 'concrete_light', bevel=0.020)
        # Corner stainless bumper guard on interior edge of pier
        ix = D0 if sx < 0 else D1
        gb.box(ix - 0.03, 0.04, -0.03, ix + 0.03, 1.30, 0.08, 'stainless', bevel=0.008)
        # Hazard safety strip along lower inner pier reveal
        gb.box(ix - (0.01 if sx < 0 else 0.05), 0.12, 0.08, ix + (0.05 if sx < 0 else 0.01), 0.72, 0.20, 'hazard_yellow')
        # Vertical pier-to-pier reveal joint molding
        ox = -HW + 0.02 if sx < 0 else HW - 0.02
        gb.box(ox - 0.018, 0.04, -0.03, ox + 0.018, GF, 0.04, 'steel_graphite')

    # 3. Roller-shutter housing, vertical U-channel door guides & partially-rolled corrugated curtain
    # Heavy extruded aluminium roller-shutter headbox above door opening (y = 3.74..4.20, z = 0.02..0.56)
    gb.box(D0 - 0.02, 3.82, 0.02, D1 + 0.02, GF, 0.54, 'steel_graphite', bevel=0.022)
    # Recessed lower lintel lip + bolted inspection plates
    gb.box(D0, 3.74, 0.00, D1, 3.84, 0.14, 'aluminium', bevel=0.010)
    if hi:
        for hx in (-6.0, -2.0, 2.0, 6.0):
            gb.box(hx - 0.85, 3.86, -0.008, hx + 0.85, 4.14, 0.025, 'steel_mid', bevel=0.006)
    # Partially-rolled interlocking corrugated steel shutter slats hanging cleanly at y = 3.54..3.80 (still well above cars!)
    n_slats = 5 if hi else 2
    for s in range(n_slats):
        sy0 = 3.56 + s * 0.046
        sy1 = sy0 + 0.042
        gb.box(D0 + 0.04, sy0, 0.12, D1 - 0.04, sy1, 0.175, 'shutter_slat', bevel=0.007)
    # Weighted extruded aluminium bottom bar + black rubber weather seal on roller shutter
    gb.box(D0 + 0.02, 3.50, 0.10, D1 - 0.02, 3.56, 0.19, 'aluminium', bevel=0.008)
    gb.box(D0 + 0.04, 3.475, 0.12, D1 - 0.04, 3.50, 0.17, 'rubber_black')

    # Vertical U-channel roller-shutter door guides along both inner pier reveals (x = ±8.02)
    for sx in (-1, 1):
        gx = sx * (HW - PIER_W - 0.05)
        # Front & rear steel guide flanges forming a real U-channel slot around z = 0.145
        gb.box(gx - 0.045, FLOOR_Y, 0.06, gx + 0.045, 3.82, 0.115, 'steel_mid', bevel=0.008)
        gb.box(gx - 0.045, FLOOR_Y, 0.18, gx + 0.045, 3.82, 0.24, 'steel_mid', bevel=0.008)
        gb.box(gx - 0.055 if sx < 0 else gx + 0.015, FLOOR_Y, 0.06,
               gx - 0.015 if sx < 0 else gx + 0.055, 3.82, 0.24, 'steel_graphite')
        if hi:
            # Mounting brackets bolted to pier every 0.85 m
            for by in (0.45, 1.30, 2.15, 3.00, 3.65):
                gb.box(gx - 0.06, by - 0.04, 0.04, gx + 0.06, by + 0.04, 0.26, 'aluminium', bevel=0.005)

    # 4. Garage epoxy floor, two distinct car bays with painted floor markings & recessed interior drain
    gb.box(-IW, -0.02, 0.0, IW, FLOOR_Y, GD, 'epoxy_floor')
    # Recessed linear floor drain channel just inside doorway (z = 0.44..0.56)
    gb.box(-IW + 0.40, FLOOR_Y - 0.015, 0.44, IW - 0.40, FLOOR_Y + 0.003, 0.56, 'drain_grate')
    if hi:
        # Subtle floor expansion-joint dark seams across the bay
        for jx in (-5.4, -2.7, 0.0, 2.7, 5.4):
            gb.box(jx - 0.008, FLOOR_Y - 0.002, 0.58, jx + 0.008, FLOOR_Y + 0.002, GD - 0.72, 'wall_seam_dark')
        for jz in (2.3, 4.5):
            gb.box(-IW + 0.5, FLOOR_Y - 0.002, jz - 0.008, IW - 0.5, FLOOR_Y + 0.002, jz + 0.008, 'wall_seam_dark')

    # Two distinct car service bays (cx = ±4.15, z = 0.85..6.45) with dark service mat, team-colour borders & wheel marks
    for cx in (-4.15, 4.15):
        bw = 1.62
        # Team-primary perimeter frame (y = FLOOR_Y + 0.004)
        gb.box(cx - bw - 0.10, FLOOR_Y, 0.82, cx + bw + 0.10, FLOOR_Y + 0.006, 6.46, 'team_primary')
        # Team-secondary crisp inner pinstripe
        gb.box(cx - bw - 0.03, FLOOR_Y + 0.002, 0.89, cx + bw + 0.03, FLOOR_Y + 0.008, 6.39, 'team_secondary')
        # Anti-slip dark charcoal epoxy service mat
        gb.box(cx - bw + 0.02, FLOOR_Y + 0.004, 0.94, cx + bw - 0.02, FLOOR_Y + 0.010, 6.34, 'bay_mat_dark')
        # Front & rear axle wheel-stop white alignment T-bars & center guide line
        for wz in (1.75, 5.15):
            gb.box(cx - 1.15, FLOOR_Y + 0.006, wz - 0.03, cx + 1.15, FLOOR_Y + 0.013, wz + 0.03, 'marking_white')
            for ws in (-1, 1):
                gb.box(cx + ws * 0.92 - 0.03, FLOOR_Y + 0.006, wz - 0.28, cx + ws * 0.92 + 0.03, FLOOR_Y + 0.013, wz + 0.28, 'marking_white')
        # Center jack-alignment crosshair & floor power/air umbilical access hatch
        gb.box(cx - 0.025, FLOOR_Y + 0.006, 1.35, cx + 0.025, FLOOR_Y + 0.013, 5.55, 'marking_white')
        gb.box(cx - 0.26, FLOOR_Y + 0.004, 3.45, cx + 0.26, FLOOR_Y + 0.016, 3.85, 'stainless', bevel=0.005)

    # 5. Modular wall panel system with vertical shadow seams, team dado band & ceiling I-beams
    # Solid rear backing behind seams (z = 7.39..7.46)
    gb.box(-HW, -SKIRT_DROP, 7.39, HW, GF, 7.46, 'wall_seam_dark')
    # Back wall modular bevelled cassettes (flush face strictly at z = 7.36 so boards at z = 7.24..7.35 NEVER clip!)
    n_back = 12 if hi else 6
    pw = (2.0 * IW) / n_back
    gap = 0.024
    for i in range(n_back):
        x0 = -IW + i * pw + gap * 0.5
        x1 = -IW + (i + 1) * pw - gap * 0.5
        # Lower team-primary panel cassette (y = 0.12..1.07)
        gb.box(x0, FLOOR_Y, 7.355, x1, 1.07, 7.40, 'team_primary')
        # Mid team-primary architectural wall panels (y = 1.13..2.98 — rich team garage identity!)
        gb.box(x0, 1.13, 7.36, x1, 2.98, 7.40, 'team_primary')
        # Upper architectural composite header panel (y = 3.02..3.65)
        gb.box(x0, 3.02, 7.36, x1, 3.65, 7.40, 'wall_panel_light')
    # Continuous horizontal aluminium dado rail & team-secondary hairline across back wall (y = 1.07..1.13)
    gb.box(-IW, 1.07, 7.345, IW, 1.105, 7.40, 'team_secondary')
    gb.box(-IW, 1.105, 7.348, IW, 1.13, 7.40, 'aluminium')
    gb.box(-IW, 2.98, 7.35, IW, 3.02, 7.40, 'team_secondary')
    # Upper back-wall acoustic pelmet fascia + glowing linear cove LED (y = 3.66..3.90)
    gb.box(-IW, 3.66, 7.30, IW, DOOR_H, 7.40, 'steel_graphite', bevel=0.010)
    gb.box(-IW + 0.45, 3.655, 7.28, IW - 0.45, 3.695, 7.31, 'em_led_cool')

    # Side walls (x = ±8.16..±8.48, z = 0.52..7.40) — modular bevelled cassettes with vertical shadow gaps
    n_side = 6 if hi else 3
    sd = (GD - 0.54) / n_side
    for sx in (-1, 1):
        wx_in = sx * IW
        wx_out = sx * (HW - 0.02)
        gb.box(min(wx_in, wx_out) - (0.04 if sx < 0 else 0.0), -SKIRT_DROP, 0.54,
               max(wx_in, wx_out) + (0.04 if sx > 0 else 0.0), GF, GD, 'wall_seam_dark')
        for i in range(n_side):
            z0 = 0.54 + i * sd + 0.015
            z1 = 0.54 + (i + 1) * sd - 0.015
            xa = wx_in if sx > 0 else wx_in - 0.05
            xb = wx_in + 0.05 if sx > 0 else wx_in
            # Lower team-primary panel (y = 0.12..1.07)
            gb.box(xa, FLOOR_Y, z0, xb, 1.07, z1, 'team_primary')
            # Mid architectural panel (y = 1.13..2.58, cleanly behind figure-stage side board at x = ±7.46!)
            gb.box(xa, 1.13, z0, xb, 2.58, z1, 'wall_panel_light')
            # Upper dark acoustic panel (y = 2.62..3.66)
            gb.box(xa, 2.62, z0, xb, 3.66, z1, 'wall_panel_mid')
        # Continuous team-secondary dado rail & upper team-primary racing band along side wall
        xa = wx_in - (0.015 if sx > 0 else 0.03)
        xb = wx_in + (0.03 if sx > 0 else 0.015)
        gb.box(xa, 1.07, 0.54, xb, 1.13, GD - 0.04, 'team_secondary')
        gb.box(xa, 2.46, 0.54, xb, 2.60, GD - 0.04, 'team_primary')
        # Sidewall overhead perforated cable tray (y = 3.66..3.80, x = ±7.80..±8.12)
        tx0 = (IW - 0.34) if sx > 0 else (-IW + 0.04)
        tx1 = (IW - 0.04) if sx > 0 else (-IW + 0.34)
        gb.box(tx0, 3.68, 0.65, tx0 + 0.03, 3.79, GD - 0.15, 'aluminium')
        gb.box(tx1 - 0.03, 3.68, 0.65, tx1, 3.79, GD - 0.15, 'aluminium')
        # Bundled insulated power & telemetry cable looms resting inside cable tray
        gb.cylinder((0.5 * (tx0 + tx1) - 0.05, 3.74, 0.70), (0.5 * (tx0 + tx1) - 0.05, 3.74, GD - 0.20), 0.026, segs=6, mat_name='rubber_black')
        gb.cylinder((0.5 * (tx0 + tx1) + 0.05, 3.74, 0.70), (0.5 * (tx0 + tx1) + 0.05, 3.74, GD - 0.20), 0.022, segs=6, mat_name='hose_yellow')
        if hi:
            # Transverse rungs on perforated cable tray + wall brackets
            for rz in range(8):
                zz = 0.90 + rz * 0.84
                gb.box(tx0, 3.685, zz - 0.015, tx1, 3.705, zz + 0.015, 'aluminium')
            # Vertical stainless conduit drops down side walls
            for cz in (1.75, 4.10, 6.20):
                cx_drop = sx * (IW - 0.05)
                gb.cylinder((cx_drop, 1.12, cz), (cx_drop, 3.68, cz), 0.018, segs=6, mat_name='stainless')

    # Back-wall overhead cable tray running across full width (z = 7.04..7.32, y = 3.68..3.78)
    gb.box(-IW + 0.35, 3.68, 7.04, IW - 0.35, 3.78, 7.07, 'aluminium')
    gb.box(-IW + 0.35, 3.68, 7.28, IW - 0.35, 3.78, 7.31, 'aluminium')
    gb.cylinder((-IW + 0.40, 3.73, 7.16), (IW - 0.40, 3.73, 7.16), 0.026, segs=6, mat_name='rubber_black')
    if hi:
        for rx in range(10):
            xx = -IW + 0.95 + rx * 1.55
            gb.box(xx - 0.015, 3.685, 7.04, xx + 0.015, 3.705, 7.31, 'aluminium')

    # Garage ceiling deck + structural steel I-beams (y = 3.90..4.18)
    gb.box(-IW, DOOR_H, 0.52, IW, DOOR_H + 0.16, GD, 'steel_charcoal')
    for bz in (1.35, 3.25, 5.15, 6.85):
        gb.box(-IW, DOOR_H - 0.12, bz - 0.08, IW, DOOR_H, bz + 0.08, 'steel_graphite')

    # Rear paddock building structural core (z = 7.46..DEPTH) + ground plinth
    gb.box(-HW + 0.34, -SKIRT_DROP, GD + 0.06, HW - 0.34, 0.38, DEPTH, 'concrete_dark')
    gb.box(-HW + 0.34, 0.38, GD + 0.06, HW - 0.34, GF, DEPTH, 'concrete_mid')
    # Recessed rear service shutter door on paddock side (z = 15.0)
    gb.box(-2.4, 0.04, DEPTH - 0.06, 2.4, 3.15, DEPTH + 0.06, 'steel_graphite')
    gb.box(-2.22, 0.04, DEPTH + 0.02, 2.22, 2.98, DEPTH + 0.09, 'shutter_slat')


def add_upper_structure_and_roof(gb):
    hi = (gb.lod == 0)
    # 1. Mezzanine team-name fascia (y = 4.20..5.72, z = 0.0..0.46)
    # Front face kept cleanly at z = 0.0 so structures.js & figure-stage garageHeader (z = -0.09..-0.10) NEVER clip!
    gb.box(-HW, GF, 0.0, HW, 5.72, 0.46, 'steel_graphite', bevel=0.016)
    # Team-primary lower architectural stripe along mezzanine soffit edge (y = 4.20..4.30)
    gb.box(-HW, GF, -0.03, HW, GF + 0.11, 0.04, 'team_primary', bevel=0.008)
    # Architectural brushed aluminium flanking fin dividers at bay boundaries (|x| > 8.32, clear of 14.8m header!)
    for sx in (-1, 1):
        fx = sx * (HW - 0.09)
        gb.box(fx - 0.08, GF, -0.34, fx + 0.08, HT, 0.08, 'aluminium', bevel=0.012)
        gb.box(fx - 0.02, GF, -0.36, fx + 0.02, HT, -0.32, 'team_primary')

    # 2. Cantilevered Paddock Club hospitality balcony (y = 5.66..5.90, z = -2.22..0.05)
    gb.box(-HW, 5.68, -2.22, HW, 5.90, 0.05, 'concrete_dark', bevel=0.018)
    # Sleek graphite & team-primary front nose fascia on balcony edge
    gb.box(-HW, 5.66, -2.26, HW, 5.92, -2.18, 'steel_graphite', bevel=0.014)
    gb.box(-HW + 0.12, 5.84, -2.28, HW - 0.12, 5.90, -2.25, 'team_primary')
    # Shaded balcony soffit + recessed warm LED architectural wash strip
    gb.box(-HW + 0.55, 5.645, -1.72, HW - 0.55, 5.67, -1.56, 'em_led_warm')
    if hi:
        # Exposed structural steel cantilever outrigger beams under balcony
        for bx in (-6.8, -3.4, 0.0, 3.4, 6.8):
            gb.box(bx - 0.08, 5.44, -2.12, bx + 0.08, 5.68, 0.02, 'steel_mid')
        # Balcony balustrade stainless posts & continuous top handrail (glazing panes stay in FAM.GLASS!)
        gb.cylinder((-HW + 0.10, 6.98, -2.16), (HW - 0.10, 6.98, -2.16), 0.032, segs=7, mat_name='stainless')
        gb.box(-HW + 0.10, 5.90, -2.20, HW - 0.10, 5.98, -2.12, 'aluminium')
        for px in (-8.2, -5.45, -2.72, 0.0, 2.72, 5.45, 8.2):
            gb.box(px - 0.028, 5.90, -2.19, px + 0.028, 6.98, -2.13, 'aluminium')
        # Hospitality balcony architectural planters (matches visual warmth of real paddock balconies)
        for px in (-6.4, 6.4):
            gb.box(px - 0.55, 5.90, -1.96, px + 0.55, 6.32, -1.56, 'steel_graphite', bevel=0.012)
            gb.box(px - 0.48, 6.32, -1.90, px + 0.48, 6.50, -1.62, 'wood_deck')
    else:
        gb.box(-HW + 0.10, 6.95, -2.19, HW - 0.10, 7.01, -2.13, 'stainless')

    # Upper storey curtain-wall structural mullions (front glass remains in FAM.FACADE at z = 0.0)
    if hi:
        for mx in (-4.25, 0.0, 4.25):
            gb.box(mx - 0.055, 5.90, -0.06, mx + 0.055, HT, 0.04, 'steel_graphite')
        gb.box(-HW + 0.20, 7.72, -0.05, HW - 0.20, 7.82, 0.04, 'steel_graphite')

    # 3. Cantilevered aerodynamic pit wing roof & roof terrace (y = 9.60..11.28, z = -OV..15.4)
    gb.box(-HW, HT, -OV, HW, HT + 0.56, DEPTH + 0.40, 'roof_light')
    gb.box(-HW - 0.01, HT - 0.02, -OV - 0.08, HW + 0.01, HT + 0.60, -OV + 0.18, 'steel_graphite', bevel=0.020)
    gb.box(-HW + 0.12, HT + 0.44, -OV - 0.095, HW - 0.12, HT + 0.52, -OV - 0.07, 'team_primary')
    # Under-roof warm architectural LED strip
    gb.box(-HW + 0.65, HT - 0.025, -OV + 0.45, HW - 0.65, HT + 0.005, -OV + 0.62, 'em_led_warm')
    if hi:
        # Exposed cantilever outrigger I-ribs under roof wing
        for rx in (-6.8, -3.4, 0.0, 3.4, 6.8):
            gb.box(rx - 0.09, HT - 0.26, -OV + 0.14, rx + 0.09, HT, 0.04, 'steel_mid', bevel=0.010)
        # Roof viewing terrace timber deck + stainless handrail posts (glass panes stay in FAM.GLASS!)
        gb.box(-HW + 0.12, HT + 0.56, -OV + 0.18, HW - 0.12, HT + 0.60, 1.85, 'wood_deck')
        gb.cylinder((-HW + 0.12, HT + 1.60, -OV + 0.10), (HW - 0.12, HT + 1.60, -OV + 0.10), 0.030, segs=8, mat_name='stainless')
        for px in (-8.2, -4.1, 0.0, 4.1, 8.2):
            gb.box(px - 0.026, HT + 0.56, -OV + 0.07, px + 0.026, HT + 1.60, -OV + 0.13, 'aluminium')
    else:
        gb.box(-HW + 0.12, HT + 1.56, -OV + 0.07, HW - 0.12, HT + 1.62, -OV + 0.13, 'stainless')

    # Rear roof parapet coping + rooftop HVAC chiller units with fan shrouds
    gb.box(-HW, HT + 0.54, DEPTH + 0.12, HW, HT + 1.20, DEPTH + 0.42, 'steel_mid', bevel=0.012)
    hvac_xs = (-3.6, 3.6) if hi else (0.0,)
    for hx in hvac_xs:
        gb.box(hx - 1.55, HT + 0.56, 6.5, hx + 1.55, HT + 1.72, 9.2, 'steel_mid', bevel=0.025)
        gb.box(hx - 1.48, HT + 1.72, 6.6, hx + 1.48, HT + 1.80, 9.1, 'steel_graphite', bevel=0.010)
        if hi:
            for fx in (-0.75, 0.75):
                gb.cylinder((hx + fx, HT + 1.78, 7.85), (hx + fx, HT + 2.02, 7.85), 0.44, 0.42, segs=12, mat_name='steel_charcoal')


def add_overhead_truss_and_wheel_gun_booms(gb):
    """Real 3D triangular/box aluminium lighting trusses, real LED light bars,
    and articulated overhead wheel-gun gantry arms with retractable hose reels."""
    hi = (gb.lod == 0)
    truss_segs = 6 if hi else 5
    for cx in (-4.15, 4.15):
        gw = 1.82
        y_bot = 3.38
        y_top = 3.60
        z0 = 0.88
        z1 = 6.28

        # 1. Longitudinal twin-chord aluminium space-frame rails on left & right of each car bay
        for sx in (-1, 1):
            rx = cx + sx * gw
            if hi:
                # Top & bottom tubular aluminium chords
                gb.cylinder((rx - 0.04, y_bot, z0), (rx - 0.04, y_bot, z1), 0.022, segs=truss_segs, mat_name='aluminium')
                gb.cylinder((rx + 0.04, y_bot, z0), (rx + 0.04, y_bot, z1), 0.022, segs=truss_segs, mat_name='aluminium')
                gb.cylinder((rx, y_top, z0), (rx, y_top, z1), 0.024, segs=truss_segs, mat_name='aluminium')
                # Diagonal web lacing struts along the truss
                n_lac = 5
                dz = (z1 - z0) / n_lac
                for k in range(n_lac):
                    za = z0 + k * dz
                    zb = z0 + (k + 1) * dz
                    zm = 0.5 * (za + zb)
                    gb.cylinder((rx - 0.04, y_bot, za), (rx, y_top, zm), 0.012, segs=5, mat_name='aluminium')
                    gb.cylinder((rx + 0.04, y_bot, za), (rx, y_top, zm), 0.012, segs=5, mat_name='aluminium')
                    gb.cylinder((rx, y_top, zm), (rx - 0.04, y_bot, zb), 0.012, segs=5, mat_name='aluminium')
                    gb.cylinder((rx, y_top, zm), (rx + 0.04, y_bot, zb), 0.012, segs=5, mat_name='aluminium')
            else:
                gb.box(rx - 0.05, y_bot, z0, rx + 0.05, y_top, z1, 'aluminium')

            # Team-primary fascia valance plate clipped onto outer side of truss
            vx = rx + sx * 0.065
            gb.box(vx - 0.012, y_bot + 0.02, z0 + 0.08, vx + 0.012, y_top - 0.01, z1 - 0.08, 'team_primary', bevel=0.005)
            # Steel suspension hanger rods bolted to ceiling deck (y = 3.60..3.90)
            for hz in (z0 + 0.22, 0.5 * (z0 + z1), z1 - 0.22):
                gb.cylinder((rx, y_top, hz), (rx, DOOR_H, hz), 0.018, segs=6, mat_name='steel_graphite')

        # 2. Transverse cross-trusses & real recessed bevelled LED light bar fixtures (4 per car bay)
        cross_zs = (z0 + 0.14, z0 + 1.88, z0 + 3.62, z1 - 0.14) if hi else (z0 + 0.14, 0.5 * (z0 + z1), z1 - 0.14)
        for idx, cz in enumerate(cross_zs):
            gb.box(cx - gw, y_bot + 0.02, cz - 0.07, cx + gw, y_top - 0.01, cz + 0.07, 'steel_graphite', bevel=0.008)
            # Front cross-bar carries team-primary nose strip facing pit lane
            if idx == 0:
                gb.box(cx - gw + 0.05, y_bot + 0.04, cz - 0.082, cx + gw - 0.05, y_top - 0.02, cz - 0.068, 'team_primary')
            # Real extruded aluminium LED light bar housing suspended cleanly below cross-truss
            gb.box(cx - gw + 0.22, y_bot - 0.045, cz - 0.055, cx + gw - 0.22, y_bot + 0.015, cz + 0.055, 'aluminium', bevel=0.006)
            # Glowing frosted LED diffuser strip facing down (GarageEmissive!)
            gb.box(cx - gw + 0.28, y_bot - 0.055, cz - 0.038, cx + gw - 0.28, y_bot - 0.042, cz + 0.038, 'em_led_cool')

        # Longitudinal studio linear LED bars mounted inside each truss side rail
        for sx in (-1, 1):
            lx = cx + sx * (gw - 0.14)
            gb.box(lx - 0.04, y_bot - 0.03, z0 + 0.45, lx + 0.04, y_bot + 0.02, z1 - 0.45, 'steel_mid')
            gb.box(lx - 0.026, y_bot - 0.04, z0 + 0.50, lx + 0.026, y_bot - 0.028, z1 - 0.50, 'em_led_cool')

        # 3. Articulated Overhead Wheel-Gun Gantry Swing Arms + Retractable Pneumatic Hose Reels!
        # Two forward-swept overhead arms per car bay (clearly visible from pit lane & cockpit!)
        boom_specs = [
            (cx - gw + 0.10, z0 + 0.55, -1, 1.05),
            (cx + gw - 0.10, z0 + 0.55,  1, 1.05),
        ]
        if hi:
            boom_specs.append((cx - gw + 0.10, z0 + 3.45, -1, 0.90))
            boom_specs.append((cx + gw - 0.10, z0 + 3.45,  1, 0.90))

        for bx, bz, side_s, reach in boom_specs:
            # Heavy swivel pivot column hanging from truss rail
            gb.cylinder((bx, y_bot, bz), (bx, y_bot - 0.34, bz), 0.042, 0.036, segs=8 if hi else 6, mat_name='steel_graphite')
            # Articulated inward/forward swing boom arm (sweeps toward wheel station!)
            tip_x = bx - side_s * (reach * 0.72)
            tip_z = bz - 0.34
            tip_y = y_bot - 0.26
            gb.cylinder((bx, y_bot - 0.22, bz), (tip_x, tip_y, tip_z), 0.026, 0.022, segs=7 if hi else 5, mat_name='aluminium')
            if hi:
                # Diagonal tension brace
                gb.cylinder((bx, y_bot - 0.05, bz), (0.5 * (bx + tip_x), tip_y + 0.04, 0.5 * (bz + tip_z)), 0.014, segs=5, mat_name='steel_mid')
            # Retractable pneumatic hose-reel drum mounted under the boom tip
            reel_y = tip_y - 0.18
            gb.cylinder((tip_x - 0.085, reel_y, tip_z), (tip_x + 0.085, reel_y, tip_z), 0.165, 0.165, segs=10 if hi else 6, mat_name='team_primary')
            gb.cylinder((tip_x - 0.060, reel_y, tip_z), (tip_x + 0.060, reel_y, tip_z), 0.135, 0.135, segs=8 if hi else 6, mat_name='rubber_black')
            # Smooth naturally-curved air umbilical hose dropping to suspended wheel-gun holster at y ~ 2.08 m
            if hi:
                hose_pts = [
                    (tip_x, reel_y - 0.15, tip_z),
                    (tip_x + side_s * 0.035, reel_y - 0.36, tip_z + 0.035),
                    (tip_x + side_s * 0.045, reel_y - 0.60, tip_z + 0.045),
                    (tip_x + side_s * 0.015, reel_y - 0.84, tip_z + 0.010),
                ]
                gb.sweep_tube(hose_pts, 0.015, segs=5, mat_name='hose_yellow')
                # Suspended pneumatic wheel gun at end of umbilical
                gx, gy, gz = hose_pts[-1]
                gb.cylinder((gx, gy - 0.02, gz - 0.12), (gx, gy - 0.02, gz + 0.10), 0.036, 0.032, segs=7, mat_name='steel_graphite')
                gb.cylinder((gx, gy - 0.02, gz - 0.18), (gx, gy - 0.02, gz - 0.12), 0.022, 0.026, segs=6, mat_name='stainless')
                gb.box(gx - 0.022, gy - 0.14, gz + 0.01, gx + 0.022, gy - 0.02, gz + 0.06, 'team_primary')
            else:
                gb.cylinder((tip_x, reel_y - 0.15, tip_z), (tip_x, reel_y - 0.80, tip_z), 0.018, segs=5, mat_name='hose_yellow')

    # Additional doorway overhead studio spotlights aimed cleanly into the pit apron
    for lx in (-5.6, -2.6, 2.6, 5.6):
        gb.box(lx - 0.18, 3.66, 0.56, lx + 0.18, 3.82, 0.74, 'steel_graphite', bevel=0.008)
        gb.box(lx - 0.14, 3.645, 0.58, lx + 0.14, 3.67, 0.72, 'em_led_cool')


def add_blanketed_tyre(gb, center, axis_game, compound_mat, radius=0.355, width=0.34):
    """Model a REAL round F1 slick tyre wrapped in a quilted thermal tyre blanket
    (curved tread crown, sculpted sidewalls, quilted blanket cuff, team band,
    compound ring, and recessed alloy wheel hub dish)."""
    hi = (gb.lod == 0)
    segs = 12 if hi else 7
    hw = width * 0.5
    # Toroidal blanketed tyre profile: (radius, axial_offset)
    if hi:
        profile = [
            (0.14, -hw + 0.04),
            (0.22, -hw),
            (radius - 0.035, -hw),
            (radius + 0.004, -hw * 0.55),
            (radius + 0.008,  0.0),
            (radius + 0.004,  hw * 0.55),
            (radius - 0.035,  hw),
            (0.22,  hw),
            (0.14,  hw - 0.04),
        ]
    else:
        profile = [
            (0.18, -hw),
            (radius - 0.02, -hw),
            (radius + 0.006, 0.0),
            (radius - 0.02, hw),
            (0.18, hw),
        ]
    gb.lathe(center, axis_game, profile, segs=segs, mat_name='blanket_dark', smooth=True)

    # Team-primary center heated blanket strap around tread circumference
    band_prof = [
        (radius + 0.012, -hw * 0.30),
        (radius + 0.012,  hw * 0.30),
    ]
    gb.lathe(center, axis_game, band_prof, segs=segs, mat_name='team_pri_matte', smooth=True)

    # Compound colour shoulder rings (Soft Red / Medium Yellow / Hard White)
    for sz in (-1, 1):
        ring_prof = [
            (radius - 0.045, sz * (hw + 0.004)),
            (radius - 0.006, sz * (hw + 0.005)),
        ]
        gb.lathe(center, axis_game, ring_prof, segs=segs, mat_name=compound_mat, smooth=True)

    # Recessed dark alloy wheel hub dish inside the blanket opening
    if hi:
        c = Vector(center)
        ax = Vector(axis_game).normalized()
        p0 = tuple(c - ax * (hw - 0.045))
        p1 = tuple(c + ax * (hw - 0.045))
        gb.cylinder(p0, p1, 0.145, 0.145, segs=8, mat_name='steel_graphite')


def add_tyre_racks(gb):
    """Left & right welded tubular steel 2-tier mobile tyre racks holding 12 REAL round
    tyres in quilted thermal blankets (exact colliders.js bounds: tx = ±7.12, z = 2.39..4.67)."""
    hi = (gb.lod == 0)
    compounds = ['tyre_soft_red', 'tyre_med_yellow', 'tyre_hard_white']
    tube_s = 7 if hi else 5

    for sx in (-1, 1):
        tx = sx * (HW - 1.38)  # ±7.12
        z0, z1 = 2.44, 4.62
        rw = 0.31              # rack half-width in X (stays inside tx ± 0.36 collider!)
        # 4 heavy-duty swivel castor wheels + steel caster plates
        for cx in (tx - rw + 0.05, tx + rw - 0.05):
            for cz in (z0 + 0.08, z1 - 0.08):
                gb.cylinder((cx - 0.02, FLOOR_Y + 0.045, cz), (cx + 0.02, FLOOR_Y + 0.045, cz), 0.045, segs=8 if hi else 6, mat_name='rubber_black')
                gb.box(cx - 0.035, FLOOR_Y + 0.07, cz - 0.045, cx + 0.035, FLOOR_Y + 0.11, cz + 0.045, 'steel_mid')

        # Base perimeter steel frame + 4 vertical corner uprights + top tie bar
        y_base = FLOOR_Y + 0.11
        y_tier1 = FLOOR_Y + 0.22
        y_tier2 = FLOOR_Y + 0.98
        y_top = FLOOR_Y + 1.66
        for cz in (z0, z1):
            gb.cylinder((tx - rw, y_base, cz), (tx + rw, y_base, cz), 0.024, segs=tube_s, mat_name='steel_graphite')
            gb.cylinder((tx - rw, y_top, cz), (tx + rw, y_top, cz), 0.022, segs=tube_s, mat_name='steel_graphite')
            for ux in (tx - rw, tx + rw):
                gb.cylinder((ux, y_base, cz), (ux, y_top, cz), 0.024, segs=tube_s, mat_name='steel_graphite')
            # Diagonal A-frame side gussets
            if hi:
                gb.cylinder((tx - rw, y_base + 0.10, cz), (tx + rw, y_tier2, cz), 0.016, segs=5, mat_name='steel_mid')
                gb.cylinder((tx + rw, y_base + 0.10, cz), (tx - rw, y_tier2, cz), 0.016, segs=5, mat_name='steel_mid')

        # Dual longitudinal cradle rails on both lower and upper tyre tiers
        for yt in (y_tier1, y_tier2):
            for ux in (tx - 0.22, tx + 0.22):
                gb.cylinder((ux, yt, z0), (ux, yt, z1), 0.022, segs=tube_s, mat_name='aluminium')

        # Team-primary header name bar + electronic blanket temp controller box with green status LEDs
        gb.box(tx - rw, y_top - 0.12, z0 - 0.03, tx + rw, y_top, z0 + 0.02, 'team_primary', bevel=0.008)
        # Controller box facing pit lane at front upright
        gb.box(tx - 0.18, y_tier2 + 0.08, z0 - 0.08, tx + 0.18, y_tier2 + 0.34, z0 + 0.02, 'steel_charcoal', bevel=0.006)
        gb.box(tx - 0.12, y_tier2 + 0.22, z0 - 0.088, tx + 0.12, y_tier2 + 0.28, z0 - 0.075, 'em_led_green')

        # 6 REAL ROUND TYRES IN QUILTED THERMAL BLANKETS (3 lower tier + 3 upper tier)!
        # Standing upright along Z (axis along Z so curved tread faces inward/outward cleanly!)
        for tier_i, yt in enumerate((y_tier1 + 0.33, y_tier2 + 0.33)):
            for ti in range(3):
                tz = z0 + 0.42 + ti * 0.67
                comp = compounds[(ti + tier_i) % 3]
                # Slightly tilt or sit squarely in cradle; axis along Z makes round profile unmistakable from pit lane!
                add_blanketed_tyre(gb, (tx, yt, tz), (0.0, 0.0, 1.0), comp, radius=0.335, width=0.35)


def add_tool_cabinets_and_workbenches(gb):
    """Modular rear workbench + drawer banks with individual bevelled drawer fronts & pulls,
    sidewall modular cabinets + overhead flight-case shelves, and 2 rolling mechanic tool trolleys."""
    hi = (gb.lod == 0)

    def draw_cabinet_bank(x0, x1, y0, y1, z0, z1, face_axis='-Z', n_bays=4, n_drawers=5, team_body=True):
        """Build a multi-bay tool cabinet with thick brushed stainless worktop, dark toe-kick,
        and individually bevelled recessed drawer fronts + extruded aluminium pulls."""
        # Dark recessed toe-kick base
        gb.box(x0 + 0.02, y0, z0 + 0.03, x1 - 0.02, y0 + 0.08, z1 - 0.02, 'steel_charcoal')
        # Main cabinet body carcass
        gb.box(x0, y0 + 0.08, z0 + 0.02, x1, y1 - 0.045, z1, 'steel_graphite', bevel=0.008)
        # Thick brushed stainless-steel worktop + backsplash
        gb.box(x0 - 0.015, y1 - 0.045, z0 - 0.015, x1 + 0.015, y1, z1 + 0.01, 'stainless', bevel=0.008)
        if face_axis == '-Z':
            gb.box(x0 - 0.01, y1, z1 - 0.04, x1 + 0.01, y1 + 0.075, z1, 'stainless', bevel=0.004)
            bw = (x1 - x0) / n_bays
            dh_total = (y1 - 0.06) - (y0 + 0.10)
            for b in range(n_bays):
                bx0 = x0 + b * bw + 0.035
                bx1 = x0 + (b + 1) * bw - 0.035
                # Individual bevelled drawer fronts (graduated heights: slimmer top, deeper bottom!)
                weights = [0.13, 0.15, 0.18, 0.24, 0.30][:n_drawers] if hi else [0.28, 0.34, 0.38]
                wsum = sum(weights)
                cur_y = y1 - 0.065
                for w in weights:
                    dh = dh_total * (w / wsum)
                    dy1 = cur_y - 0.008
                    dy0 = cur_y - dh + 0.008
                    cur_y -= dh
                    dmat = 'team_primary' if team_body else 'steel_mid'
                    gb.box(bx0, dy0, z0 - 0.012, bx1, dy1, z0 + 0.025, dmat)
                    # Extruded aluminium pull handle along upper lip of every drawer
                    gb.box(bx0 + 0.04, dy1 - 0.026, z0 - 0.030, bx1 - 0.04, dy1 - 0.008, z0 - 0.010, 'aluminium')
        else:
            # Facing +X or -X (sidewall cabinets)
            sx = 1.0 if face_axis == '+X' else -1.0
            face_x = x1 if sx > 0 else x0
            back_x = x0 if sx > 0 else x1
            gb.box(back_x - (0.0 if sx > 0 else 0.04), y1, z0, back_x + (0.04 if sx > 0 else 0.0), y1 + 0.07, z1, 'stainless')
            bw = (z1 - z0) / n_bays
            dh_total = (y1 - 0.06) - (y0 + 0.10)
            for b in range(n_bays):
                bz0 = z0 + b * bw + 0.035
                bz1 = z0 + (b + 1) * bw - 0.035
                weights = [0.18, 0.22, 0.26, 0.34] if hi else [0.45, 0.55]
                wsum = sum(weights)
                cur_y = y1 - 0.065
                for w in weights:
                    dh = dh_total * (w / wsum)
                    dy1 = cur_y - 0.008
                    dy0 = cur_y - dh + 0.008
                    cur_y -= dh
                    xa = face_x - 0.02 if sx > 0 else face_x - 0.012
                    xb = face_x + 0.012 if sx > 0 else face_x + 0.02
                    gb.box(xa, dy0, bz0, xb, dy1, bz1, 'team_primary' if team_body else 'steel_mid')
                    ha = face_x + 0.010 if sx > 0 else face_x - 0.028
                    hb = face_x + 0.028 if sx > 0 else face_x - 0.010
                    gb.box(ha, dy1 - 0.024, bz0 + 0.04, hb, dy1 - 0.008, bz1 - 0.04, 'aluminium')

    # 1. Full-width Rear Workbench & Drawer Bank (z = 6.64..7.35, y = 0.12..0.98 — cleanly below back-wall boards!)
    # Left & Right 4-bay drawer banks flanking the center telemetry spine
    draw_cabinet_bank(-7.42, -0.58, FLOOR_Y, FLOOR_Y + 0.86, 6.66, 7.34, face_axis='-Z', n_bays=4, n_drawers=5, team_body=True)
    draw_cabinet_bank( 0.58,  7.42, FLOOR_Y, FLOOR_Y + 0.86, 6.66, 7.34, face_axis='-Z', n_bays=4, n_drawers=5, team_body=True)

    # Workbench props resting on rear stainless worktop (y = 0.98): diagnostic laptops, vice, tool trays
    if hi:
        for lx in (-5.8, -2.3, 2.3, 5.8):
            # Open rugged diagnostic laptop on workbench
            gb.box(lx - 0.22, FLOOR_Y + 0.86, 6.82, lx + 0.22, FLOOR_Y + 0.885, 7.12, 'steel_charcoal', bevel=0.004)
            gb.oriented_box((lx, FLOOR_Y + 1.00, 7.14), (0.42, 0.26, 0.018), rot_x=-0.22, mat_name='screen_bezel', bevel=0.003)
            # Glowing laptop telemetry screen
            gb.quad(
                (lx - 0.19, FLOOR_Y + 0.90, 7.11), (lx + 0.19, FLOOR_Y + 0.90, 7.11),
                (lx + 0.19, FLOOR_Y + 1.11, 7.155), (lx - 0.19, FLOOR_Y + 1.11, 7.155),
                'em_telemetry', screen_id=2,
            )
        # Bench-mounted torque-wrench & socket organizer boxes
        for tx in (-4.1, 4.1):
            gb.box(tx - 0.45, FLOOR_Y + 0.86, 6.80, tx + 0.45, FLOOR_Y + 0.94, 7.18, 'case_dark', bevel=0.006)
            gb.box(tx - 0.43, FLOOR_Y + 0.94, 6.82, tx + 0.43, FLOOR_Y + 0.955, 7.16, 'team_secondary')

    # 2. Sidewall Modular Tool Cabinets (x = ±7.64..±8.14, cleanly outside ±7.46 side-wall board plane!)
    draw_cabinet_bank(-IW + 0.02, -IW + 0.52, FLOOR_Y, FLOOR_Y + 0.86, 4.82, 6.62, face_axis='+X', n_bays=2, n_drawers=4, team_body=True)
    draw_cabinet_bank( IW - 0.52,  IW - 0.02, FLOOR_Y, FLOOR_Y + 0.86, 4.82, 6.62, face_axis='-X', n_bays=2, n_drawers=4, team_body=True)

    # Overhead Sidewall Aluminium Parts Shelving + Bevelled Flight Cases (y = 2.62..3.42, above side boards!)
    for sx in (-1, 1):
        x_in = sx * (IW - 0.56)
        x_wall = sx * (IW - 0.02)
        xa, xb = min(x_in, x_wall), max(x_in, x_wall)
        # Two cantilevered brushed-aluminium shelf decks + diagonal brackets
        for sy in (2.64, 3.16):
            gb.box(xa, sy, 1.45, xb, sy + 0.04, 6.65, 'aluminium', bevel=0.006)
            if hi:
                for bz in (1.75, 3.35, 4.95, 6.35):
                    gb.box(xa + 0.04, sy - 0.14, bz - 0.025, xb - 0.02, sy, bz + 0.025, 'steel_graphite')
        # Labelled spare-parts flight cases sitting cleanly on the upper shelves
        case_zs = (2.10, 3.30, 4.55, 5.80) if hi else (2.40, 5.10)
        for ci, cz in enumerate(case_zs):
            cw = 0.44
            ch = 0.36
            cl = 0.82
            ca = (sx * (IW - 0.50)) if sx > 0 else (-IW + 0.06)
            cb = (sx * (IW - 0.06)) if sx > 0 else (-IW + 0.50)
            gb.box(min(ca, cb), 2.68, cz - cl * 0.5, max(ca, cb), 2.68 + ch, cz + cl * 0.5, 'case_dark', bevel=0.012)
            # Aluminium edge framing + team-primary label stripe on flight case
            gb.box(min(ca, cb) - 0.006, 2.68 + ch - 0.06, cz - cl * 0.46, max(ca, cb) + 0.006, 2.68 + ch - 0.02, cz + cl * 0.46, 'team_primary')
            if hi and ci % 2 == 0:
                gb.box(min(ca, cb), 3.20, cz - 0.34, max(ca, cb), 3.48, cz + 0.34, 'steel_mid', bevel=0.010)

    # 3. Two Front Rolling Mechanic Tool Trolleys (EXACT colliders.js: cx = ±6.00, cz = 1.55, x=±0.42, z=1.29..1.81)
    for sx in (-1, 1):
        cx = sx * 6.00
        cz = 1.55
        tw, td = 0.41, 0.25
        y_top = FLOOR_Y + 0.93
        # 4 rubber castor wheels
        for ox in (-tw + 0.06, tw - 0.06):
            for oz in (-td + 0.06, td - 0.06):
                gb.cylinder((cx + ox - 0.018, FLOOR_Y + 0.04, cz + oz), (cx + ox + 0.018, FLOOR_Y + 0.04, cz + oz), 0.04, segs=8 if hi else 6, mat_name='rubber_black')
        # Main bevelled steel trolley chest (team-primary body + dark frame corners)
        gb.box(cx - tw, FLOOR_Y + 0.08, cz - td, cx + tw, y_top - 0.04, cz + td, 'team_primary', bevel=0.012)
        # Black protective bumper corners
        if hi:
            for ox in (-tw, tw):
                for oz in (-td, td):
                    gb.box(cx + ox - 0.022, FLOOR_Y + 0.08, cz + oz - 0.022, cx + ox + 0.022, y_top - 0.03, cz + oz + 0.022, 'rubber_black', bevel=0.005)
        # Stainless worktop with raised perimeter organizer rim
        gb.box(cx - tw - 0.01, y_top - 0.04, cz - td - 0.01, cx + tw + 0.01, y_top, cz + td + 0.01, 'stainless', bevel=0.008)
        gb.box(cx - tw - 0.01, y_top, cz + td - 0.02, cx + tw + 0.01, y_top + 0.035, cz + td + 0.01, 'steel_graphite')
        # 6 individually bevelled front drawer fronts facing pit lane (-Z) with extruded aluminium pulls!
        n_dr = 6 if hi else 3
        dh = (y_top - 0.14) / n_dr
        for d in range(n_dr):
            dy0 = FLOOR_Y + 0.11 + d * dh + 0.008
            dy1 = FLOOR_Y + 0.11 + (d + 1) * dh - 0.008
            gb.box(cx - tw + 0.045, dy0, cz - td - 0.012, cx + tw - 0.045, dy1, cz - td + 0.01, 'steel_charcoal')
            gb.box(cx - tw + 0.08, dy1 - 0.022, cz - td - 0.026, cx + tw - 0.08, dy1 - 0.007, cz - td - 0.010, 'aluminium')
        # Tubular stainless push handle on outer side
        hx = cx + sx * (tw + 0.055)
        gb.cylinder((hx, y_top - 0.02, cz - td + 0.05), (hx, y_top - 0.02, cz + td - 0.05), 0.015, segs=6, mat_name='stainless')
        for oz in (-td + 0.06, td - 0.06):
            gb.cylinder((cx + sx * tw, y_top - 0.02, cz + oz), (hx, y_top - 0.02, cz + oz), 0.012, segs=6, mat_name='stainless')


def add_telemetry_desk_and_stands(gb):
    """Central dual-car engineers' telemetry partition + work desks + 8 widescreen telemetry
    monitors (4 per car bay), plus 2 mobile pit-perch telemetry stands."""
    hi = (gb.lod == 0)
    # 1. Central Dual-Car Engineers' Telemetry Partition (exact colliders.js: x = ±0.14, z = 2.82..6.62, y <= 2.62)
    z0, z1 = 2.86, 6.60
    # Heavy bevelled architectural steel-and-carbon central spine
    gb.box(-0.12, FLOOR_Y, z0, 0.12, 2.58, z1, 'steel_graphite', bevel=0.016)
    # Team-primary vertical illuminated-trim end pillars on front & back of partition
    gb.box(-0.135, FLOOR_Y, z0 - 0.04, 0.135, 2.60, z0 + 0.14, 'team_primary', bevel=0.014)
    gb.box(-0.135, FLOOR_Y, z1 - 0.14, 0.135, 2.60, z1 + 0.02, 'team_primary', bevel=0.014)
    # Top brushed-aluminium cable cap rail + subtle team-secondary hairline
    gb.box(-0.14, 2.54, z0 - 0.02, 0.14, 2.62, z1 + 0.02, 'aluminium', bevel=0.010)
    gb.box(-0.142, 1.06, z0 + 0.14, 0.142, 1.12, z1 - 0.14, 'team_secondary')
    # Front-facing Pit-Perch Status Display on the nose of the central spine (facing pit lane -Z!)
    gb.box(-0.11, 1.38, z0 - 0.08, 0.11, 2.28, z0 - 0.03, 'screen_bezel', bevel=0.008)
    gb.quad((-0.09, 1.44, z0 - 0.084), (0.09, 1.44, z0 - 0.084), (0.09, 2.22, z0 - 0.084), (-0.09, 2.22, z0 - 0.084), 'em_telemetry', screen_id=3)

    # Cantilevered Engineer Desks on BOTH left & right sides of the partition (y = 0.86..0.92, z = 3.15..6.35)
    for sx in (-1, 1):
        dx0 = sx * 0.12
        dx1 = sx * 0.56
        xa, xb = min(dx0, dx1), max(dx0, dx1)
        gb.box(xa, FLOOR_Y + 0.74, 3.15, xb, FLOOR_Y + 0.80, 6.35, 'carbon_weave', bevel=0.010)
        # Desk support gusset legs
        for gz in (3.35, 4.75, 6.15):
            gb.box(xa + 0.04, FLOOR_Y + 0.52, gz - 0.025, xb - 0.04, FLOOR_Y + 0.74, gz + 0.025, 'aluminium')
        if hi:
            # Engineer keyboards & intercom button boxes resting on desk
            for kz in (3.85, 5.35):
                gb.box(xa + 0.06, FLOOR_Y + 0.80, kz - 0.24, xb - 0.08, FLOOR_Y + 0.835, kz + 0.24, 'steel_charcoal')
                gb.box(xa + 0.10, FLOOR_Y + 0.835, kz - 0.18, xb - 0.12, FLOOR_Y + 0.848, kz + 0.18, 'steel_mid')

        # 4 Widescreen Telemetry Monitors per side (2x2 broadcast array in housings on VESA arms!)
        for col_i, mz in enumerate((3.90, 5.45)):
            for row_i, my in enumerate((1.56, 2.12)):
                mw = 1.24
                mh = 0.46
                mx_b = sx * 0.175
                # Articulated VESA tilt bracket linking monitor to central spine
                if hi:
                    gb.box(min(sx * 0.11, mx_b), my - 0.05, mz - 0.06, max(sx * 0.11, mx_b), my + 0.05, mz + 0.06, 'steel_mid')
                # Monitor bezel frame
                gb.box(mx_b - 0.028, my - mh * 0.5, mz - mw * 0.5, mx_b + 0.028, my + mh * 0.5, mz + mw * 0.5, 'screen_bezel')
                # Glowing high-res telemetry display screen (facing outward into each car bay!)
                fx = mx_b + sx * 0.032
                if sx > 0:
                    gb.quad((fx, my - mh * 0.43, mz + mw * 0.46), (fx, my - mh * 0.43, mz - mw * 0.46),
                            (fx, my + mh * 0.43, mz - mw * 0.46), (fx, my + mh * 0.43, mz + mw * 0.46),
                            'em_telemetry', screen_id=1 + ((col_i + row_i) % 2))
                else:
                    gb.quad((fx, my - mh * 0.43, mz - mw * 0.46), (fx, my - mh * 0.43, mz + mw * 0.46),
                            (fx, my + mh * 0.43, mz + mw * 0.46), (fx, my + mh * 0.43, mz - mw * 0.46),
                            'em_telemetry', screen_id=1 + ((col_i + row_i) % 2))

    # 2. Two Mobile Pit-Perch Telemetry Stands (tucked alongside rear benches/sidewalls so every
    #    back-wall and side-wall brand panel stays 100% unobstructed from pit lane!)
    for sx in (-1, 1):
        px = sx * 6.62
        pz = 5.60
        # Rolling H-frame base on castors
        gb.box(px - 0.34, FLOOR_Y + 0.05, pz - 0.28, px + 0.34, FLOOR_Y + 0.10, pz + 0.28, 'steel_graphite', bevel=0.008)
        for ox in (-0.28, 0.28):
            for oz in (-0.22, 0.22):
                gb.cylinder((px + ox - 0.015, FLOOR_Y + 0.035, pz + oz), (px + ox + 0.015, FLOOR_Y + 0.035, pz + oz), 0.035, segs=6, mat_name='rubber_black')
        # Twin vertical telescopic stainless masts + mid utility shelf
        for ox in (-0.17, 0.17):
            gb.cylinder((px + ox, FLOOR_Y + 0.10, pz), (px + ox, FLOOR_Y + 1.64, pz), 0.022, segs=8 if hi else 5, mat_name='stainless')
        gb.box(px - 0.32, FLOOR_Y + 0.88, pz - 0.20, px + 0.32, FLOOR_Y + 0.92, pz + 0.16, 'carbon_weave', bevel=0.006)
        # Dual-screen hooded telemetry console facing pit lane (-Z) at eye level (y = 1.32..1.78)
        gb.box(px - 0.42, FLOOR_Y + 1.18, pz - 0.08, px + 0.42, FLOOR_Y + 1.68, pz + 0.12, 'screen_bezel', bevel=0.012)
        # Team-primary sun-visor top hood
        gb.box(px - 0.44, FLOOR_Y + 1.67, pz - 0.20, px + 0.44, FLOOR_Y + 1.72, pz + 0.14, 'team_primary', bevel=0.008)
        # Crisp glowing telemetry screen facing pit lane (-Z)
        gb.quad((px - 0.38, FLOOR_Y + 1.24, pz - 0.085), (px + 0.38, FLOOR_Y + 1.24, pz - 0.085),
                (px + 0.38, FLOOR_Y + 1.64, pz - 0.085), (px - 0.38, FLOOR_Y + 1.64, pz - 0.085),
                'em_telemetry', screen_id=1)


def add_spare_front_wings_on_stands(gb):
    """Two detailed 2026 multi-element carbon spare front wings mounted on rolling tubular stands
    (EXACT colliders.js bounds: cx = ±1.92, cz = 1.48, x = ±1.92 ± 0.88, z = 1.22..1.72)."""
    hi = (gb.lod == 0)
    tube_s = 7 if hi else 5

    for sx in (-1, 1):
        cx = sx * 1.92
        cz = 1.48
        # 1. Rolling tubular steel wing trolley stand
        for ox in (-0.54, 0.54):
            gb.cylinder((cx + ox, FLOOR_Y + 0.09, cz - 0.20), (cx + ox, FLOOR_Y + 0.09, cz + 0.20), 0.020, segs=tube_s, mat_name='steel_graphite')
            for oz in (-0.18, 0.18):
                gb.cylinder((cx + ox - 0.015, FLOOR_Y + 0.038, cz + oz), (cx + ox + 0.015, FLOOR_Y + 0.038, cz + oz), 0.038, segs=7 if hi else 5, mat_name='rubber_black')
            # Angled A-frame upright legs supporting wing cradle
            gb.cylinder((cx + ox, FLOOR_Y + 0.09, cz - 0.16), (cx + ox * 0.82, FLOOR_Y + 0.62, cz), 0.018, segs=tube_s, mat_name='steel_mid')
            gb.cylinder((cx + ox, FLOOR_Y + 0.09, cz + 0.16), (cx + ox * 0.82, FLOOR_Y + 0.62, cz), 0.018, segs=tube_s, mat_name='steel_mid')
            # Rubber-padded cradle forks
            gb.box(cx + ox * 0.82 - 0.04, FLOOR_Y + 0.59, cz - 0.10, cx + ox * 0.82 + 0.04, FLOOR_Y + 0.66, cz + 0.10, 'rubber_black')
        gb.cylinder((cx - 0.54, FLOOR_Y + 0.09, cz), (cx + 0.54, FLOOR_Y + 0.09, cz), 0.022, segs=tube_s, mat_name='steel_graphite')
        gb.cylinder((cx - 0.45, FLOOR_Y + 0.62, cz), (cx + 0.45, FLOOR_Y + 0.62, cz), 0.020, segs=tube_s, mat_name='aluminium')

        # 2. Real Sculpted Multi-Element Carbon Front Wing resting at y = 0.66..1.04!
        wy = FLOOR_Y + 0.68
        span_xs = [cx + u * 0.84 for u in (-1.0, -0.72, -0.38, 0.0, 0.38, 0.72, 1.0)] if hi else [cx - 0.84, cx, cx + 0.84]

        # Element 1: Swept cambered carbon mainplane
        gb.build_airfoil_wing(
            span_xs,
            chord_fn=lambda x: 0.24 - 0.04 * abs((x - cx) / 0.84),
            y_fn=lambda x: wy + 0.025 * (1.0 - abs((x - cx) / 0.84)),
            z_fn=lambda x: cz - 0.08 + 0.07 * abs((x - cx) / 0.84),
            thick_fn=lambda x: 0.026,
            mat_name='carbon_weave',
        )
        # Element 2: Team-primary secondary aero flap (raised slightly behind mainplane)
        gb.build_airfoil_wing(
            span_xs,
            chord_fn=lambda x: 0.17 - 0.02 * abs((x - cx) / 0.84),
            y_fn=lambda x: wy + 0.085 + 0.03 * abs((x - cx) / 0.84),
            z_fn=lambda x: cz + 0.04 + 0.06 * abs((x - cx) / 0.84),
            thick_fn=lambda x: 0.020,
            mat_name='team_pri_gloss',
        )
        # Element 3: Team-secondary active upper flap
        gb.build_airfoil_wing(
            span_xs,
            chord_fn=lambda x: 0.12,
            y_fn=lambda x: wy + 0.155 + 0.035 * abs((x - cx) / 0.84),
            z_fn=lambda x: cz + 0.14 + 0.05 * abs((x - cx) / 0.84),
            thick_fn=lambda x: 0.015,
            mat_name='team_secondary',
        )

        # Central sculpted nose-cone stub (tapered bevelled profile protruding forward!)
        gb.oriented_box((cx, wy + 0.13, cz - 0.02), (0.19, 0.13, 0.44), rot_x=0.06, mat_name='team_pri_gloss', bevel=0.032)
        gb.oriented_box((cx, wy + 0.11, cz - 0.20), (0.13, 0.08, 0.14), rot_x=0.10, mat_name='carbon_weave', bevel=0.020)

        # Sculpted curved outer carbon endplates + diveplane winglets at x = cx ± 0.85
        for ex_s in (-1, 1):
            ex = cx + ex_s * 0.845
            gb.oriented_box((ex, wy + 0.13, cz + 0.04), (0.022, 0.26, 0.46), rot_z=ex_s * 0.08, mat_name='carbon_weave', bevel=0.006)
            # Painted team-primary accent stripe along upper endplate edge
            gb.oriented_box((ex + ex_s * 0.012, wy + 0.22, cz + 0.05), (0.010, 0.055, 0.36), rot_z=ex_s * 0.08, mat_name='team_pri_gloss')
            if hi:
                # Outward curved aero diveplane
                gb.oriented_box((ex + ex_s * 0.045, wy + 0.14, cz + 0.02), (0.065, 0.014, 0.24), rot_x=-0.16, mat_name='carbon_weave')
                # Miniature machined aluminium flap-adjuster brackets
                for fx in (-0.42, 0.42):
                    gb.box(cx + fx - 0.012, wy + 0.05, cz - 0.02, cx + fx + 0.012, wy + 0.18, cz + 0.12, 'aluminium')


def add_apron_equipment(gb):
    """Apron pit-stop equipment strip (EXACT colliders.js bounds in z = [-0.70, -0.16],
    >= 0.77 m clear of every pit box!):
      - Fuel/air & nitrogen cooling rigs (cx = ±1.48)
      - Wheel-gun & hose-reel service carts (cx = ±5.55)
      - Sculpted carbon quick-lift pit jacks (x = ±2.64..±3.80)
      - FIA safety fire extinguishers with brass valves & discharge horns (cx = ±7.82)"""
    hi = (gb.lod == 0)
    cyl_s = 10 if hi else 6
    tube_s = 6 if hi else 5

    # 1. Two Fuel / Pressurized Nitrogen & Engine-Cooling Rigs (cx = ±1.48, z = -0.70..-0.27, y = 0.04..1.22)
    for sx in (-1, 1):
        cx = sx * 1.48
        cz = -0.48
        # Heavy wheeled trolley base + twin pneumatic wheels
        gb.box(cx - 0.34, APRON_Y + 0.08, cz - 0.19, cx + 0.34, APRON_Y + 0.14, cz + 0.19, 'steel_graphite', bevel=0.010)
        for ox in (-0.34, 0.34):
            gb.cylinder((cx + ox - 0.025, APRON_Y + 0.10, cz + 0.12), (cx + ox + 0.025, APRON_Y + 0.10, cz + 0.12), 0.10, segs=cyl_s, mat_name='rubber_black')
            gb.cylinder((cx + ox - 0.028, APRON_Y + 0.10, cz + 0.12), (cx + ox + 0.028, APRON_Y + 0.10, cz + 0.12), 0.045, segs=8 if hi else 6, mat_name='aluminium')
        # Tubular steel protective roll-cage frame
        for ox in (-0.30, 0.30):
            gb.cylinder((cx + ox, APRON_Y + 0.14, cz - 0.16), (cx + ox, APRON_Y + 1.08, cz - 0.16), 0.018, segs=tube_s, mat_name='steel_mid')
            gb.cylinder((cx + ox, APRON_Y + 0.14, cz + 0.16), (cx + ox, APRON_Y + 1.08, cz + 0.16), 0.018, segs=tube_s, mat_name='steel_mid')
            gb.cylinder((cx + ox, APRON_Y + 1.08, cz - 0.16), (cx + ox, APRON_Y + 1.08, cz + 0.16), 0.018, segs=tube_s, mat_name='steel_mid')
        gb.cylinder((cx - 0.30, APRON_Y + 1.08, cz + 0.16), (cx + 0.30, APRON_Y + 1.08, cz + 0.16), 0.018, segs=tube_s, mat_name='stainless')
        # Team-primary side fairing panel on lower rig body
        gb.box(cx - 0.31, APRON_Y + 0.16, cz - 0.18, cx + 0.31, APRON_Y + 0.56, cz + 0.18, 'team_primary', bevel=0.010)
        gb.box(cx - 0.315, APRON_Y + 0.52, cz - 0.185, cx + 0.315, APRON_Y + 0.57, cz + 0.185, 'team_secondary')

        # Twin pressurized cylindrical nitrogen/air bottles with domed shoulders & brass regulator manifolds!
        for bx in (cx - 0.14, cx + 0.14):
            prof = [
                (0.095, 0.0),
                (0.095, 0.72),
                (0.075, 0.81),
                (0.036, 0.86),
                (0.022, 0.90),
            ]
            gb.lathe((bx, APRON_Y + 0.14, cz + 0.02), (0, 1, 0), prof, segs=cyl_s, mat_name='bottle_blue', smooth=True)
            # Brass valve & dual pressure-regulator gauge dial
            gb.cylinder((bx, APRON_Y + 1.03, cz + 0.02), (bx, APRON_Y + 1.13, cz + 0.02), 0.022, 0.018, segs=8 if hi else 6, mat_name='brass')
            if hi:
                gb.cylinder((bx, APRON_Y + 1.09, cz - 0.06), (bx, APRON_Y + 1.09, cz - 0.02), 0.036, segs=10, mat_name='brass')
                gb.cylinder((bx, APRON_Y + 1.09, cz - 0.065), (bx, APRON_Y + 1.09, cz - 0.058), 0.028, segs=8, mat_name='marking_white')

        # Compact forced-air brake/engine cooling blower mounted cleanly upright on front deck of rig
        gb.box(cx - 0.16, APRON_Y + 0.56, cz - 0.16, cx + 0.16, APRON_Y + 0.78, cz - 0.02, 'carbon_weave', bevel=0.008)
        gb.cylinder((cx, APRON_Y + 0.67, cz - 0.19), (cx, APRON_Y + 0.67, cz - 0.14), 0.075, 0.085, segs=cyl_s, mat_name='steel_graphite')
        if hi:
            # Braided flexible air whip looping between manifold and blower
            gb.sweep_tube([
                (cx - 0.14, APRON_Y + 1.04, cz + 0.01),
                (cx - 0.22, APRON_Y + 0.90, cz - 0.08),
                (cx - 0.14, APRON_Y + 0.74, cz - 0.11),
            ], 0.013, segs=5, mat_name='hose_yellow')

    # 2. Two Pit-Apron Wheel-Gun & Hose-Reel Service Carts (exact collider cx = ±5.55, z = -0.68..-0.26,
    #    low-slung chest + open gun holsters so behind-cart cabinet/tyre brand boards remain cleanly visible)
    for sx in (-1, 1):
        cx = sx * 5.55
        cz = -0.47
        gb.box(cx - 0.28, APRON_Y + 0.06, cz - 0.18, cx + 0.28, APRON_Y + 0.50, cz + 0.18, 'team_primary', bevel=0.014)
        gb.box(cx - 0.29, APRON_Y + 0.48, cz - 0.19, cx + 0.29, APRON_Y + 0.53, cz + 0.19, 'stainless', bevel=0.008)
        gb.box(cx - 0.285, APRON_Y + 0.18, cz - 0.185, cx + 0.285, APRON_Y + 0.24, cz + 0.185, 'team_secondary')
        for ox in (-0.22, 0.22):
            for oz in (-0.13, 0.13):
                gb.cylinder((cx + ox - 0.016, APRON_Y + 0.036, cz + oz), (cx + ox + 0.016, APRON_Y + 0.036, cz + oz), 0.036, segs=7 if hi else 5, mat_name='rubber_black')
        # Side-mounted circular air hose reel drum + coiled hose
        rx = cx + sx * 0.29
        gb.cylinder((rx - 0.05, APRON_Y + 0.34, cz), (rx + 0.05, APRON_Y + 0.34, cz), 0.15, segs=cyl_s, mat_name='steel_graphite')
        gb.cylinder((rx - 0.035, APRON_Y + 0.34, cz), (rx + 0.035, APRON_Y + 0.34, cz), 0.125, segs=cyl_s, mat_name='hose_yellow')
        # Open tubular wheel-gun cradle resting cleanly on stainless worktop holding 2 pneumatic wheel guns
        gb.cylinder((cx - 0.22, APRON_Y + 0.62, cz + 0.10), (cx + 0.22, APRON_Y + 0.62, cz + 0.10), 0.014, segs=6, mat_name='steel_graphite')
        for ox in (-0.22, 0.22):
            gb.cylinder((cx + ox, APRON_Y + 0.52, cz + 0.10), (cx + ox, APRON_Y + 0.63, cz + 0.10), 0.014, segs=6, mat_name='steel_graphite')
        for gx in (cx - 0.12, cx + 0.12):
            gb.cylinder((gx, APRON_Y + 0.66, cz - 0.14), (gx, APRON_Y + 0.66, cz + 0.06), 0.034, 0.030, segs=8 if hi else 6, mat_name='steel_charcoal')
            gb.cylinder((gx, APRON_Y + 0.66, cz - 0.21), (gx, APRON_Y + 0.66, cz - 0.14), 0.020, 0.024, segs=8 if hi else 6, mat_name='stainless')
            gb.box(gx - 0.018, APRON_Y + 0.53, cz - 0.03, gx + 0.018, APRON_Y + 0.66, cz + 0.03, 'team_primary', bevel=0.005)

    # 3. Two Sculpted Carbon Quick-Lift Front Pit Jacks (x = ±2.64..±3.80, z = -0.70..-0.16, y = 0.04..1.02)
    for sx in (-1, 1):
        # Parked along apron with lifting head toward outer side & swept carbon handle angled inward
        hx = sx * 3.55
        cz = -0.44
        # Twin machined roller wheels + axle block
        for oz in (-0.14, 0.14):
            gb.cylinder((hx - 0.05, APRON_Y + 0.055, cz + oz), (hx + 0.05, APRON_Y + 0.055, cz + oz), 0.055, segs=cyl_s, mat_name='rubber_black')
            gb.cylinder((hx - 0.055, APRON_Y + 0.055, cz + oz), (hx + 0.055, APRON_Y + 0.055, cz + oz), 0.026, segs=8 if hi else 5, mat_name='aluminium')
        # Machined billet cam-pivot housing
        gb.box(hx - 0.09, APRON_Y + 0.03, cz - 0.12, hx + 0.09, APRON_Y + 0.16, cz + 0.12, 'aluminium', bevel=0.010)
        # Bevelled low-profile carbon front lifting cradle fork (team-primary accents)
        fx_tip = hx + sx * 0.22
        gb.box(min(hx, fx_tip), APRON_Y + 0.02, cz - 0.15, max(hx, fx_tip), APRON_Y + 0.065, cz + 0.15, 'team_pri_gloss', bevel=0.008)
        # Long swept tubular carbon lever handle angled up & inward (within ±2.64..±3.80!)
        handle_pts = [
            (hx, APRON_Y + 0.12, cz),
            (hx - sx * 0.34, APRON_Y + 0.56, cz),
            (hx - sx * 0.78, APRON_Y + 0.92, cz),
        ]
        gb.sweep_tube(handle_pts, 0.022, segs=8 if hi else 5, mat_name='carbon_weave')
        # Crossbar T-grip handle & anodized release trigger
        tx, ty, tz = handle_pts[-1]
        gb.cylinder((tx, ty, tz - 0.18), (tx, ty, tz + 0.18), 0.020, segs=8 if hi else 5, mat_name='team_secondary')

    # 4. Two FIA Safety Fire Extinguishers (cx = ±7.82, z = -0.50..-0.26, y = 0.04..0.78)
    for sx in (-1, 1):
        fx = sx * (HW - 0.68)  # ±7.82
        fz = -0.38
        # Tubular steel floor stand cradle
        gb.cylinder((fx, APRON_Y, fz), (fx, APRON_Y + 0.04, fz), 0.135, 0.135, segs=cyl_s, mat_name='steel_charcoal')
        # Gloss FIA safety-red cylindrical pressurized canister with domed top shoulder!
        ext_prof = [
            (0.115, 0.04),
            (0.118, 0.07),
            (0.118, 0.50),
            (0.104, 0.56),
            (0.068, 0.60),
            (0.028, 0.63),
        ]
        gb.lathe((fx, APRON_Y, fz), (0, 1, 0), ext_prof, segs=cyl_s, mat_name='fire_red', smooth=True)
        # White instruction label band around canister
        gb.lathe((fx, APRON_Y, fz), (0, 1, 0), [(0.120, 0.22), (0.120, 0.38)], segs=cyl_s, mat_name='marking_white', smooth=True)
        # Brass squeeze-grip valve head + lever + pressure gauge
        gb.cylinder((fx, APRON_Y + 0.62, fz), (fx, APRON_Y + 0.72, fz), 0.024, 0.020, segs=8 if hi else 6, mat_name='brass')
        gb.box(fx - 0.08, APRON_Y + 0.69, fz - 0.015, fx + 0.04, APRON_Y + 0.73, fz + 0.015, 'brass', bevel=0.004)
        # Curved black rubber discharge hose + flared CO2 discharge horn
        if hi:
            hpts = [
                (fx + 0.02, APRON_Y + 0.66, fz),
                (fx + 0.14, APRON_Y + 0.58, fz - 0.04),
                (fx + 0.16, APRON_Y + 0.32, fz - 0.07),
                (fx + 0.13, APRON_Y + 0.22, fz - 0.09),
            ]
            gb.sweep_tube(hpts, 0.012, segs=6, mat_name='rubber_black')
            hx, hy, hz = hpts[-1]
            gb.cylinder((hx, hy, hz), (hx, hy + 0.14, hz - 0.02), 0.036, 0.016, segs=8, mat_name='rubber_black')


# ---------------------------------------------------------------------------
# Architectural End Bay (pit_end_bay — matches bevelled piers, closed ribbed shutter & balcony)
# ---------------------------------------------------------------------------
def build_pit_end_bay_bm(mat_names, lod=0):
    gb = GarageBuilder(mat_names, lod=lod)
    hi = (lod == 0)
    ehw = 5.0

    # Ground concrete plinth & lower architectural precast concrete panels with shadow seams
    gb.box(-ehw, -SKIRT_DROP, 0.0, ehw, 0.38, DEPTH, 'concrete_dark')
    gb.box(-ehw, 0.38, 0.0, ehw, GF, DEPTH, 'concrete_light', bevel=0.018)
    # Recessed scrutineering / service roller shutter + bevelled steel door frame + door guides
    gb.box(-2.02, 0.04, -0.06, 2.02, 3.30, 0.10, 'steel_graphite', bevel=0.016)
    n_slats = 16 if hi else 4
    sh = 3.12 / n_slats
    for s in range(n_slats):
        y0 = 0.06 + s * sh + 0.004
        y1 = 0.06 + (s + 1) * sh - 0.004
        gb.box(-1.86, y0, -0.04, 1.86, y1, 0.04, 'shutter_slat', bevel=0.006 if hi else 0.0)
    # Overhead doorway LED wash bar
    gb.box(-1.78, 3.32, -0.09, 1.78, 3.40, -0.06, 'em_led_cool')
    # Matching apron concrete & slotted trench drain
    gb.box(-ehw, -0.38, -1.12, ehw, APRON_Y, 0.0, 'concrete_mid', bevel=0.010)
    gb.box(-ehw, APRON_Y - 0.01, -1.05, ehw, APRON_Y + 0.003, -0.92, 'drain_grate')
    # Matching vertical aluminium divider fins at end boundaries
    for sx in (-1, 1):
        fx = sx * (ehw - 0.10)
        gb.box(fx - 0.08, GF, -0.34, fx + 0.08, HT, 0.08, 'aluminium', bevel=0.012)
    # Matching mezzanine fascia, cantilevered balcony, handrail & roof wing
    gb.box(-ehw, GF, 0.0, ehw, 5.72, 0.46, 'steel_graphite', bevel=0.016)
    gb.box(-ehw, 5.68, -2.22, ehw, 5.90, 0.05, 'concrete_dark', bevel=0.016)
    gb.box(-ehw, 5.66, -2.26, ehw, 5.92, -2.18, 'steel_graphite', bevel=0.012)
    gb.box(-ehw + 0.35, 5.645, -1.72, ehw - 0.35, 5.67, -1.56, 'em_led_warm')
    gb.cylinder((-ehw + 0.10, 6.98, -2.16), (ehw - 0.10, 6.98, -2.16), 0.030, segs=8 if hi else 5, mat_name='stainless')
    if hi:
        for px in (-4.8, -2.4, 0.0, 2.4, 4.8):
            gb.box(px - 0.026, 5.90, -2.19, px + 0.026, 6.98, -2.13, 'aluminium')
            gb.box(px - 0.08, 5.44, -2.12, px + 0.08, 5.68, 0.02, 'steel_mid', bevel=0.006)
    # Roof wing
    gb.box(-ehw, HT, -OV, ehw, HT + 0.56, DEPTH + 0.40, 'roof_light')
    gb.box(-ehw, HT - 0.02, -OV - 0.08, ehw, HT + 0.60, -OV + 0.18, 'steel_graphite', bevel=0.018)
    gb.box(-ehw + 0.35, HT - 0.025, -OV + 0.45, ehw - 0.35, HT + 0.005, -OV + 0.62, 'em_led_warm')
    gb.cylinder((-ehw + 0.10, HT + 1.60, -OV + 0.10), (ehw - 0.10, HT + 1.60, -OV + 0.10), 0.028, segs=8 if hi else 5, mat_name='stainless')
    if hi:
        for rx in (-3.2, 0.0, 3.2):
            gb.box(rx - 0.09, HT - 0.26, -OV + 0.14, rx + 0.09, HT, 0.04, 'steel_mid', bevel=0.008)
    return gb


# ---------------------------------------------------------------------------
# UV Packing + Telemetry Graphics Painter + Cycles 2048px GPU Baking
# ---------------------------------------------------------------------------
def build_mesh_object(name, gb, mats_list):
    me = bpy.data.meshes.new(name)
    gb.bm.normal_update()
    gb.bm.to_mesh(me)
    gb.bm.free()
    for m in mats_list:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def smart_unwrap_with_weights(ob, u_range=(0.005, 0.840), v_range=(0.005, 0.775), margin=0.0045):
    """Unwrap non-overlapping UV atlas into u_range x v_range, reserving top strip
    [0.01..0.99] x [0.795..0.990] for crisp telemetry screen displays."""
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(52.0), island_margin=margin, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')

    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv_l = bm.loops.layers.uv.verify()
    scr_l = bm.faces.layers.int.get('ScreenTag')

    u0_r, u1_r = u_range
    v0_r, v1_r = v_range
    du, dv = u1_r - u0_r, v1_r - v0_r

    for f in bm.faces:
        st = f[scr_l] if scr_l else 0
        if st > 0 and len(f.loops) == 4:
            u0 = 0.01 + ((st - 1) % 3) * 0.325
            u1 = u0 + 0.315
            v0, v1 = 0.795, 0.990
            coords = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
            for idx, l in enumerate(f.loops):
                l[uv_l].uv = coords[idx]
        else:
            for l in f.loops:
                u, v = l[uv_l].uv
                l[uv_l].uv = (u0_r + u * du, v0_r + v * dv)

    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def paint_telemetry_strip(em_arr, alb_arr, orm_arr):
    """Paint razor-sharp multi-panel F1 telemetry graphics directly into the dedicated
    upper strip [y: 0.795..0.990] of the 2048x2048 atlas (emissive + albedo + orm)."""
    H, W, _ = em_arr.shape
    y0 = int(0.790 * H)
    y1 = int(0.995 * H)
    # Dark glossy screen base
    em_arr[y0:y1, :, :3] = [0.025, 0.038, 0.062]
    em_arr[y0:y1, :, 3] = 1.0
    alb_arr[y0:y1, :, :3] = [0.02, 0.03, 0.05]
    orm_arr[y0:y1, :, 0] = 1.0   # AO = 1
    orm_arr[y0:y1, :, 1] = 0.14  # glossy glass screen
    orm_arr[y0:y1, :, 2] = 0.08

    def rect(xA, yA, xB, yB, col):
        xa, xb = max(0, int(xA)), min(W, int(xB))
        ya, yb = max(y0, int(yA)), min(y1, int(yB))
        if xb > xa and yb > ya:
            em_arr[ya:yb, xa:xb, :3] = col

    def draw_curve(xA, xB, yMid, amp, freq, phase, col, thick=3):
        xs = np.arange(max(0, int(xA)), min(W, int(xB)))
        t = (xs - xA) / max(1.0, (xB - xA))
        ys = (yMid + amp * (0.65 * np.sin(t * freq + phase) + 0.35 * np.cos(t * freq * 2.3 + phase * 0.5))).astype(int)
        for dy in range(-thick // 2, thick // 2 + 1):
            yy = np.clip(ys + dy, y0, y1 - 1)
            em_arr[yy, xs, :3] = col

    # 3 distinct crisp telemetry screen panels across the top band
    for p_idx in range(3):
        px0 = int((0.01 + p_idx * 0.325) * W)
        px1 = int((0.01 + p_idx * 0.325 + 0.315) * W)
        pw = px1 - px0
        ph = y1 - y0
        # Top telemetry header bar + crisp grid lines
        rect(px0 + 6, y1 - 36, px1 - 6, y1 - 10, [0.10, 0.24, 0.44])
        rect(px0 + 14, y1 - 30, px0 + 130, y1 - 16, [0.85, 0.92, 1.00])
        rect(px1 - 110, y1 - 30, px1 - 18, y1 - 16, [0.16, 0.90, 0.42])

        # Subtle telemetry gridlines
        for g in range(1, 6):
            gy = y0 + int(ph * (g / 6.5))
            rect(px0 + 10, gy, px1 - 10, gy + 2, [0.06, 0.11, 0.18])
        for g in range(1, 8):
            gx = px0 + int(pw * (g / 8.0))
            rect(gx, y0 + 14, gx + 2, y1 - 44, [0.06, 0.11, 0.18])

        if p_idx == 0:
            # Panel 1: Speed / Throttle / Brake dual telemetry traces + sector bars
            draw_curve(px0 + 16, px1 - 16, y0 + int(ph * 0.62), ph * 0.18, 12.0, 0.3, [0.18, 0.96, 0.48], thick=4)
            draw_curve(px0 + 16, px1 - 16, y0 + int(ph * 0.36), ph * 0.15, 9.5,  1.8, [0.22, 0.72, 1.00], thick=4)
            draw_curve(px0 + 16, px1 - 16, y0 + int(ph * 0.18), ph * 0.08, 16.0, 0.9, [1.00, 0.28, 0.22], thick=3)
            # Sector purple/green status pills
            rect(px0 + 18, y0 + 14, px0 + 120, y0 + 36, [0.68, 0.22, 0.96])
            rect(px0 + 132, y0 + 14, px0 + 234, y0 + 36, [0.16, 0.88, 0.38])
            rect(px0 + 246, y0 + 14, px0 + 348, y0 + 36, [0.96, 0.76, 0.12])
        elif p_idx == 1:
            # Panel 2: Four-corner tyre thermal bars + timing tower rows
            bar_cols = [[0.96, 0.42, 0.14], [0.94, 0.68, 0.12], [0.18, 0.88, 0.44], [0.20, 0.76, 0.96]]
            for bi in range(4):
                bx = px0 + 24 + (bi % 2) * 115
                by = y0 + 36 + (bi // 2) * 145
                rect(bx, by, bx + 84, by + 118, [0.08, 0.14, 0.22])
                rect(bx + 8, by + 10, bx + 76, by + 108, bar_cols[bi])
            # Timing table rows on right half
            for r in range(8):
                ry = y0 + 28 + r * 38
                rect(px0 + 270, ry, px1 - 24, ry + 22, [0.09, 0.16, 0.28] if r % 2 == 0 else [0.05, 0.10, 0.18])
                rect(px0 + 280, ry + 5, px0 + 370, ry + 17, [0.85, 0.92, 1.00])
                rect(px1 - 110, ry + 5, px1 - 36, ry + 17, [0.18, 0.94, 0.46] if r < 3 else [0.95, 0.78, 0.18])
        else:
            # Panel 3: Pit-perch vertical live-gap & track-temp status
            for r in range(7):
                ry = y0 + 22 + r * 44
                rect(px0 + 18, ry, px1 - 18, ry + 28, [0.10, 0.18, 0.30])
                bar_w = int((pw - 70) * (0.35 + 0.55 * ((r * 37 % 10) / 10.0)))
                col = [0.18, 0.92, 0.50] if r % 3 == 0 else ([0.24, 0.76, 1.0] if r % 3 == 1 else [0.98, 0.62, 0.14])
                rect(px0 + 28, ry + 6, px0 + 28 + bar_w, ry + 22, col)


def bake_pbr_atlas(objs, size=ATLAS_SIZE):
    """Bake 2048x2048 Cycles raytraced AO + Albedo + Normal + Roughness + Metallic + Emissive
    across all provided objects sharing the same single 2048px UV atlas."""
    sc = bpy.context.scene
    bpy.ops.object.select_all(action='DESELECT')
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

    all_mats = []
    seen_m = set()
    for ob in objs:
        for mat in ob.data.materials:
            if mat and mat.name not in seen_m:
                seen_m.add(mat.name)
                all_mats.append(mat)

    def run_bake(img_name, bake_type, colorspace, samples=16, pass_filter=None):
        img = bpy.data.images.new(img_name, width=size, height=size, alpha=False, float_buffer=False)
        img.colorspace_settings.name = colorspace
        created = []
        for mat in all_mats:
            nt = mat.node_tree
            node = nt.nodes.new('ShaderNodeTexImage')
            node.image = img
            nt.nodes.active = node
            created.append((nt, node))

        sc.cycles.samples = samples
        sc.cycles.use_denoising = False
        sc.render.bake.margin = 8
        sc.render.bake.margin_type = 'EXTEND'
        sc.render.bake.use_clear = True
        if pass_filter is not None:
            sc.render.bake.use_pass_direct = False
            sc.render.bake.use_pass_indirect = False
            sc.render.bake.use_pass_color = True
        if bake_type == 'NORMAL':
            sc.render.bake.normal_space = 'TANGENT'

        print(f'[pitgarage] Baking {img_name} ({bake_type}, {size}px, {samples} spp)...')
        if pass_filter is not None:
            bpy.ops.object.bake(type=bake_type, pass_filter=pass_filter)
        else:
            bpy.ops.object.bake(type=bake_type)

        arr = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(arr)
        arr = arr.reshape((size, size, 4)).copy()

        for nt, node in created:
            nt.nodes.remove(node)
        bpy.data.images.remove(img)
        return arr

    if sc.world is None:
        sc.world = bpy.data.worlds.new('BakeWorld')
    sc.world.use_nodes = True
    sc.world.light_settings.distance = 2.4

    alb = run_bake('BakeAlbedo', 'DIFFUSE', 'sRGB', samples=8, pass_filter={'COLOR'})
    nrm = run_bake('BakeNormal', 'NORMAL', 'Non-Color', samples=4)
    rgh = run_bake('BakeRough', 'ROUGHNESS', 'Non-Color', samples=4)
    ao = run_bake('BakeAO', 'AO', 'Non-Color', samples=48)
    em = run_bake('BakeEmissive', 'EMIT', 'sRGB', samples=4)

    saved_links = []
    for mat in all_mats:
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
        if bsdf and out:
            mval = bsdf.inputs['Metallic'].default_value
            em_n = nt.nodes.new('ShaderNodeEmission')
            em_n.inputs['Color'].default_value = (mval, mval, mval, 1.0)
            em_n.inputs['Strength'].default_value = 1.0
            old_link = out.inputs['Surface'].links[0].from_socket if out.inputs['Surface'].links else None
            nt.links.new(em_n.outputs['Emission'], out.inputs['Surface'])
            saved_links.append((nt, out, old_link, em_n))
    met = run_bake('BakeMetal', 'EMIT', 'Non-Color', samples=2)
    for nt, out, old_link, em_n in saved_links:
        if old_link:
            nt.links.new(old_link, out.inputs['Surface'])
        nt.nodes.remove(em_n)

    ao_g = np.clip(0.24 + 0.76 * np.power(np.clip(ao[:, :, 0], 0.0, 1.0), 1.15), 0.24, 1.0)

    orm = np.ones((size, size, 4), dtype=np.float32)
    orm[:, :, 0] = ao_g
    orm[:, :, 1] = np.clip(rgh[:, :, 0], 0.06, 0.98)
    orm[:, :, 2] = np.clip(met[:, :, 0], 0.0, 1.0)

    paint_telemetry_strip(em, alb, orm)

    paths = {}
    for key, arr, cs in [
        ('albedo', alb, 'sRGB'),
        ('normal', nrm, 'Non-Color'),
        ('orm', orm, 'Non-Color'),
        ('emissive', np.clip(em, 0.0, 1.0), 'sRGB'),
    ]:
        out_p = os.path.join(TEX_DIR, f'garage_{key}.png')
        im = bpy.data.images.new(f'Out_{key}', width=size, height=size, alpha=False)
        im.colorspace_settings.name = cs
        im.pixels.foreach_set(arr.ravel())
        im.filepath_raw = out_p
        im.file_format = 'PNG'
        im.save()
        bpy.data.images.remove(im)
        paths[key] = out_p
        print(f'[pitgarage] Saved {out_p}')

    return paths, ao_g


def stamp_vertex_ao_from_atlas(ob, ao_grid):
    """Sample the baked 2048x2048 Cycles AO grid at each face-corner UV and store in COLOR_0.b
    (preserving COLOR_0.r = teamPrimary, COLOR_0.g = teamSecondary)."""
    H, W = ao_grid.shape
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv_l = bm.loops.layers.uv.verify()
    col_l = bm.loops.layers.color.get('COLOR_0') or bm.loops.layers.color.new('COLOR_0')
    for f in bm.faces:
        for l in f.loops:
            u, v = l[uv_l].uv
            ix = min(W - 1, max(0, int(u * (W - 1))))
            iy = min(H - 1, max(0, int(v * (H - 1))))
            ao_val = float(ao_grid[iy, ix])
            # Map mildly to [0.58..1.0] in vertex AO (since orm.r already carries full texture AO!)
            v_ao = 0.58 + 0.42 * ao_val
            c = l[col_l]
            l[col_l] = (c[0], c[1], v_ao, 1.0)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def create_final_baked_materials(tex_paths, embed_textures=True):
    """Create the 2 clean shipped glTF PBR materials: GarageMain + GarageEmissive."""
    m_main = bpy.data.materials.new('GarageMain')
    m_main.use_nodes = True
    nt = m_main.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    if embed_textures:
        im_alb = bpy.data.images.load(tex_paths['albedo'])
        im_alb.colorspace_settings.name = 'sRGB'
        im_alb.pack()

        im_nrm = bpy.data.images.load(tex_paths['normal'])
        im_nrm.colorspace_settings.name = 'Non-Color'
        im_nrm.pack()

        im_orm = bpy.data.images.load(tex_paths['orm'])
        im_orm.colorspace_settings.name = 'Non-Color'
        im_orm.pack()

        n_alb = nt.nodes.new('ShaderNodeTexImage')
        n_alb.image = im_alb
        nt.links.new(n_alb.outputs['Color'], bsdf.inputs['Base Color'])

        n_nrm = nt.nodes.new('ShaderNodeTexImage')
        n_nrm.image = im_nrm
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(n_nrm.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

        n_orm = nt.nodes.new('ShaderNodeTexImage')
        n_orm.image = im_orm
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(n_orm.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])

        # Wire glTF Occlusion group node so glTF exporter writes occlusionTexture = orm!
        grp_tree = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        grp_tree.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
        grp = nt.nodes.new('ShaderNodeGroup')
        grp.node_tree = grp_tree
        nt.links.new(sep.outputs['Red'], grp.inputs['Occlusion'])

    # Emissive material (LED light bars + crisp telemetry screens)
    m_em = bpy.data.materials.new('GarageEmissive')
    m_em.use_nodes = True
    nt2 = m_em.node_tree
    nt2.nodes.clear()
    out2 = nt2.nodes.new('ShaderNodeOutputMaterial')
    bsdf2 = nt2.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf2.inputs['Base Color'].default_value = (0.04, 0.05, 0.07, 1.0)
    bsdf2.inputs['Roughness'].default_value = 0.16
    bsdf2.inputs['Metallic'].default_value = 0.05
    if 'Emission Strength' in bsdf2.inputs:
        bsdf2.inputs['Emission Strength'].default_value = 1.65
    nt2.links.new(bsdf2.outputs['BSDF'], out2.inputs['Surface'])

    if embed_textures:
        im_em = bpy.data.images.load(tex_paths['emissive'])
        im_em.colorspace_settings.name = 'sRGB'
        im_em.pack()
        n_em = nt2.nodes.new('ShaderNodeTexImage')
        n_em.image = im_em
        if 'Emission Color' in bsdf2.inputs:
            nt2.links.new(n_em.outputs['Color'], bsdf2.inputs['Emission Color'])
        nt2.links.new(n_em.outputs['Color'], bsdf2.inputs['Base Color'])

    return m_main, m_em


def split_to_main_and_emissive(src_ob, name_prefix, m_main, m_em, mat_names):
    """Split a combined builder mesh cleanly into exactly 2 objects:
      - {name_prefix}_Main      (material GarageMain)
      - {name_prefix}_Emissive  (material GarageEmissive)"""
    em_indices = {i for i, n in enumerate(mat_names) if MAT_SPECS[n][5]}
    out_objs = []

    for is_em, suffix, mat in ((False, 'Main', m_main), (True, 'Emissive', m_em)):
        bm = bmesh.new()
        bm.from_mesh(src_ob.data)
        to_del = [f for f in bm.faces if (f.material_index in em_indices) != is_em]
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context='FACES')
        # Clean stray verts
        loose = [v for v in bm.verts if not v.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context='VERTS')
        for f in bm.faces:
            f.material_index = 0
        # Remove temporary helper layers before glTF export
        for lname in ('ScreenTag', 'UvWeight'):
            li = bm.faces.layers.int.get(lname)
            if li:
                bm.faces.layers.int.remove(li)
            lf = bm.faces.layers.float.get(lname)
            if lf:
                bm.faces.layers.float.remove(lf)

        me = bpy.data.meshes.new(f'{name_prefix}_{suffix}')
        bm.to_mesh(me)
        bm.free()
        me.materials.append(mat)
        ob = bpy.data.objects.new(f'{name_prefix}_{suffix}', me)
        bpy.context.scene.collection.objects.link(ob)
        out_objs.append(ob)
    return out_objs


def count_tris(objs):
    total = 0
    for ob in objs:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        total += len(bm.faces)
        bm.free()
    return total


def sanitize_mesh_attributes(ob):
    """Ensure exactly one color attribute ('COLOR_0') and clean geometry before glTF export."""
    me = ob.data
    extra = [ca for ca in list(me.color_attributes) if ca.name != 'COLOR_0']
    for ca in extra:
        me.color_attributes.remove(ca)
    if 'COLOR_0' in me.color_attributes:
        me.color_attributes.active_color = me.color_attributes['COLOR_0']
        me.color_attributes.render_color_index = me.color_attributes.find('COLOR_0')
    me.validate(clean_customdata=False)
    me.update()


def export_glb(objs, out_path):
    bpy.ops.object.select_all(action='DESELECT')
    for ob in objs:
        sanitize_mesh_attributes(ob)
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=False,
        export_attributes=False,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    sz = os.path.getsize(out_path)
    print(f'[pitgarage] Exported {out_path} ({sz / 1024:.1f} KiB, {count_tris(objs)} tris)')


def build_lod1_from_lod0(lod0_main, lod0_em, m_main_notex, m_em_notex, mat_names):
    """Build clean ~5,000-triangle LOD1 sharing LOD0's EXACT 2048px UV atlas via
    clean low-detail geometry + DATA_TRANSFER of UVMap & COLOR_0 from LOD0!"""
    gb1 = GarageBuilder(mat_names, lod=1)
    add_shell_and_apron(gb1)
    add_upper_structure_and_roof(gb1)
    add_overhead_truss_and_wheel_gun_booms(gb1)
    add_tyre_racks(gb1)
    add_tool_cabinets_and_workbenches(gb1)
    add_telemetry_desk_and_stands(gb1)
    add_spare_front_wings_on_stands(gb1)
    add_apron_equipment(gb1)

    mats_dummy = [bpy.data.materials.get(f'M_{n}') for n in mat_names]
    raw1 = build_mesh_object('GarageLOD1_Raw', gb1, mats_dummy)
    l1_main, l1_em = split_to_main_and_emissive(raw1, 'GarageLOD1', m_main_notex, m_em_notex, mat_names)
    bpy.data.objects.remove(raw1, do_unlink=True)

    # Transfer baked UVMap directly from LOD0 to LOD1
    for dst, src in ((l1_main, lod0_main), (l1_em, lod0_em)):
        bpy.ops.object.select_all(action='DESELECT')
        dst.select_set(True)
        bpy.context.view_layer.objects.active = dst
        dt = dst.modifiers.new('TransferUV', 'DATA_TRANSFER')
        dt.object = src
        dt.use_loop_data = True
        dt.data_types_loops = {'UV'}
        dt.loop_mapping = 'POLYINTERP_NEAREST'
        bpy.ops.object.modifier_apply(modifier=dt.name)
        sanitize_mesh_attributes(dst)

    # Check triangle budget (~5,000 tris target): gently collapse if above 5,400 tris
    tris = count_tris([l1_main, l1_em])
    if tris > 5400:
        ratio = max(0.35, 4800.0 / max(1, tris))
        bpy.ops.object.select_all(action='DESELECT')
        l1_main.select_set(True)
        bpy.context.view_layer.objects.active = l1_main
        dec = l1_main.modifiers.new('DecimateLOD1', 'DECIMATE')
        dec.decimate_type = 'COLLAPSE'
        dec.ratio = ratio
        dec.delimit = {'UV'}
        bpy.ops.object.modifier_apply(modifier=dec.name)
        sanitize_mesh_attributes(l1_main)
    return l1_main, l1_em


def render_studio_previews(lod0_main, lod0_em, tex_paths):
    """Render Cycles studio previews of the garage bay (Ferrari red team tint)
    so we can inspect bevels, tyre blankets, drawers, wings, truss & baked AO visually."""
    sc = bpy.context.scene
    # Preview material showing Ferrari red team primary + gold yellow secondary + baked AO
    prev_mat = bpy.data.materials.new('PreviewFerrari')
    prev_mat.use_nodes = True
    nt = prev_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    n_alb = nt.nodes.new('ShaderNodeTexImage')
    n_alb.image = bpy.data.images.load(tex_paths['albedo'])
    n_alb.image.colorspace_settings.name = 'sRGB'
    n_nrm = nt.nodes.new('ShaderNodeTexImage')
    n_nrm.image = bpy.data.images.load(tex_paths['normal'])
    n_nrm.image.colorspace_settings.name = 'Non-Color'
    n_orm = nt.nodes.new('ShaderNodeTexImage')
    n_orm.image = bpy.data.images.load(tex_paths['orm'])
    n_orm.image.colorspace_settings.name = 'Non-Color'

    vc = nt.nodes.new('ShaderNodeAttribute')
    vc.attribute_name = 'COLOR_0'
    sep_vc = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(vc.outputs['Color'], sep_vc.inputs['Color'])

    # Blender 5.x ShaderNodeMix (data_type='RGBA'): inputs[0]=Factor, inputs[6]=A, inputs[7]=B, outputs[2]=Result
    m1 = nt.nodes.new('ShaderNodeMix')
    m1.data_type = 'RGBA'
    m1.inputs[6].default_value = (1.0, 1.0, 1.0, 1.0)
    m1.inputs[7].default_value = (0.72, 0.015, 0.02, 1.0)
    nt.links.new(sep_vc.outputs['Red'], m1.inputs[0])

    m2 = nt.nodes.new('ShaderNodeMix')
    m2.data_type = 'RGBA'
    m2.inputs[7].default_value = (0.95, 0.78, 0.05, 1.0)
    nt.links.new(sep_vc.outputs['Green'], m2.inputs[0])
    nt.links.new(m1.outputs[2], m2.inputs[6])

    # Multiply Albedo * TeamTint * ORM.R (baked AO)
    sep_orm = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(n_orm.outputs['Color'], sep_orm.inputs['Color'])
    mul1 = nt.nodes.new('ShaderNodeMix')
    mul1.data_type = 'RGBA'
    mul1.blend_type = 'MULTIPLY'
    mul1.inputs[0].default_value = 1.0
    nt.links.new(n_alb.outputs['Color'], mul1.inputs[6])
    nt.links.new(m2.outputs[2], mul1.inputs[7])

    mul2 = nt.nodes.new('ShaderNodeMix')
    mul2.data_type = 'RGBA'
    mul2.blend_type = 'MULTIPLY'
    mul2.inputs[0].default_value = 1.0
    nt.links.new(mul1.outputs[2], mul2.inputs[6])
    nt.links.new(sep_orm.outputs['Red'], mul2.inputs[7])

    nt.links.new(mul2.outputs[2], bsdf.inputs['Base Color'])
    nt.links.new(sep_orm.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep_orm.outputs['Blue'], bsdf.inputs['Metallic'])

    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(n_nrm.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    # Emissive preview material so LEDs & telemetry screens visibly glow
    prev_em = bpy.data.materials.new('PreviewEmissive')
    prev_em.use_nodes = True
    nt2 = prev_em.node_tree
    nt2.nodes.clear()
    out2 = nt2.nodes.new('ShaderNodeOutputMaterial')
    bsdf2 = nt2.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf2.inputs['Base Color'].default_value = (0.04, 0.05, 0.07, 1.0)
    bsdf2.inputs['Roughness'].default_value = 0.16
    if 'Emission Strength' in bsdf2.inputs:
        bsdf2.inputs['Emission Strength'].default_value = 2.4
    n_em = nt2.nodes.new('ShaderNodeTexImage')
    n_em.image = bpy.data.images.load(tex_paths['emissive'])
    n_em.image.colorspace_settings.name = 'sRGB'
    if 'Emission Color' in bsdf2.inputs:
        nt2.links.new(n_em.outputs['Color'], bsdf2.inputs['Emission Color'])
    nt2.links.new(n_em.outputs['Color'], bsdf2.inputs['Base Color'])
    nt2.links.new(bsdf2.outputs['BSDF'], out2.inputs['Surface'])

    orig_mat = lod0_main.data.materials[0]
    orig_em = lod0_em.data.materials[0]
    lod0_main.data.materials[0] = prev_mat
    lod0_em.data.materials[0] = prev_em

    # Lighting + ground apron
    bpy.ops.mesh.primitive_plane_add(size=40.0, location=(0, 8.0, 0.0))
    gnd = bpy.context.active_object
    gm = bpy.data.materials.new('PrevGnd')
    gm.use_nodes = True
    gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.14, 0.15, 0.17, 1.0)
    gm.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.80
    gnd.data.materials.append(gm)

    w = bpy.data.worlds.new('PrevSky')
    sc.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.68, 0.88, 1.0)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.85

    sun_d = bpy.data.lights.new('Sun', 'SUN')
    sun_d.energy = 3.2
    sun = bpy.data.objects.new('Sun', sun_d)
    sun.rotation_euler = (math.radians(52), math.radians(15), math.radians(-35))
    sc.collection.objects.link(sun)

    # Interior fill lights representing overhead LED bars
    for lx in (-4.15, 4.15):
        ld = bpy.data.lights.new(f'BayFill_{lx}', 'AREA')
        ld.energy = 850.0
        ld.size = 2.6
        lo = bpy.data.objects.new(f'BayFill_{lx}', ld)
        lo.location = V(lx, 3.25, 3.6)
        sc.collection.objects.link(lo)

    cam_d = bpy.data.cameras.new('PrevCam')
    cam_d.lens = 35.0
    cam = bpy.data.objects.new('PrevCam', cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam

    sc.cycles.samples = 36
    sc.cycles.use_denoising = True
    sc.render.resolution_x = 1280
    sc.render.resolution_y = 720

    # Shot 1: Hero front 3/4 view from pit lane looking into the full garage
    cam.location = V(-7.8, 3.1, -11.5)
    cam.rotation_euler = (V(0.8, 2.2, 2.8) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    p1 = os.path.join(OUT_DIR, 'blender_garage_overview.png')
    sc.render.filepath = p1
    bpy.ops.render.render(write_still=True)

    # Shot 2: Tight interior close-up showing tyre rack, tool trolley, front wing, telemetry & cooling rig
    cam_d.lens = 40.0
    cam.location = V(3.6, 1.85, -3.2)
    cam.rotation_euler = (V(-3.4, 1.25, 2.6) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    p2 = os.path.join(OUT_DIR, 'blender_garage_closeup.png')
    sc.render.filepath = p2
    bpy.ops.render.render(write_still=True)

    lod0_main.data.materials[0] = orig_mat
    lod0_em.data.materials[0] = orig_em
    print(f'[pitgarage] Rendered Blender previews: {p1}, {p2}')


def main():
    reset_scene()
    mat_names = list(MAT_SPECS.keys())
    bake_mats = build_bake_materials()
    mats_list = [bake_mats[n] for n in mat_names]

    print('[pitgarage] Building LOD0 garage bay & pit_end_bay geometry...')
    gb0 = GarageBuilder(mat_names, lod=0)
    add_shell_and_apron(gb0)
    add_upper_structure_and_roof(gb0)
    add_overhead_truss_and_wheel_gun_booms(gb0)
    add_tyre_racks(gb0)
    add_tool_cabinets_and_workbenches(gb0)
    add_telemetry_desk_and_stands(gb0)
    add_spare_front_wings_on_stands(gb0)
    add_apron_equipment(gb0)

    raw0 = build_mesh_object('GarageLOD0_Raw', gb0, mats_list)
    print(f'[pitgarage] LOD0 raw triangles: {count_tris([raw0])}')

    gb_e = build_pit_end_bay_bm(mat_names, lod=0)
    raw_e = build_mesh_object('PitEndBay_Raw', gb_e, mats_list)
    # Offset end bay away from garage bay during AO baking so neither shadows the other!
    raw_e.location = Vector((28.0, 0.0, 0.0))

    print('[pitgarage] Unwrapping shared 2048px UV atlas (garage bay 84% + end bay 15% + telemetry strip)...')
    smart_unwrap_with_weights(raw0, u_range=(0.005, 0.840), v_range=(0.005, 0.775), margin=0.0045)
    smart_unwrap_with_weights(raw_e, u_range=(0.850, 0.995), v_range=(0.005, 0.775), margin=0.006)

    tex_paths, ao_grid = bake_pbr_atlas([raw0, raw_e], size=ATLAS_SIZE)
    stamp_vertex_ao_from_atlas(raw0, ao_grid)
    stamp_vertex_ao_from_atlas(raw_e, ao_grid)

    # Restore pit_end_bay back to exact origin (0, 0, 0) before splitting/exporting!
    raw_e.location = Vector((0.0, 0.0, 0.0))

    # External KTX2 + PNG texture atlas in assets/textures/pitgarage/ (shared by LOD0, LOD1, pit_end_bay)
    m_main_notex, m_em_notex = create_final_baked_materials(tex_paths, embed_textures=False)

    lod0_main, lod0_em = split_to_main_and_emissive(raw0, 'GarageLOD0', m_main_notex, m_em_notex, mat_names)
    bpy.data.objects.remove(raw0, do_unlink=True)

    end_main, end_em = split_to_main_and_emissive(raw_e, 'PitEndBay', m_main_notex, m_em_notex, mat_names)
    bpy.data.objects.remove(raw_e, do_unlink=True)

    # Verify exact LOD0 bounding box against PIT_GEO invariants
    xs, ys, zs = [], [], []
    for ob in (lod0_main, lod0_em):
        for v in ob.data.vertices:
            xs.append(v.co.x)
            ys.append(v.co.z)
            zs.append(-v.co.y)
    print(f'[pitgarage] LOD0 game bbox: X=[{min(xs):.3f}, {max(xs):.3f}] Y=[{min(ys):.3f}, {max(ys):.3f}] Z=[{min(zs):.3f}, {max(zs):.3f}]')
    print(f'[pitgarage] LOD0 tris: main={count_tris([lod0_main])}, emissive={count_tris([lod0_em])}, total={count_tris([lod0_main, lod0_em])}')

    export_glb([lod0_main, lod0_em], RAW_LOD0)

    print('[pitgarage] Building LOD1 geometry (sharing LOD0 2048px atlas)...')
    lod1_main, lod1_em = build_lod1_from_lod0(lod0_main, lod0_em, m_main_notex, m_em_notex, mat_names)
    stamp_vertex_ao_from_atlas(lod1_main, ao_grid)
    print(f'[pitgarage] LOD1 tris: main={count_tris([lod1_main])}, emissive={count_tris([lod1_em])}, total={count_tris([lod1_main, lod1_em])}')
    export_glb([lod1_main, lod1_em], RAW_LOD1)

    print(f'[pitgarage] pit_end_bay tris: main={count_tris([end_main])}, emissive={count_tris([end_em])}, total={count_tris([end_main, end_em])}')
    export_glb([end_main, end_em], RAW_END)

    if '--preview' in sys.argv:
        for ob in (lod1_main, lod1_em, end_main, end_em):
            ob.hide_render = True
        render_studio_previews(lod0_main, lod0_em, tex_paths)


if __name__ == '__main__':
    main()
