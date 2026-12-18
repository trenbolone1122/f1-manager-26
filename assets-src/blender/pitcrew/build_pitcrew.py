# Build high-craft F1 pit-crew mechanics & equipment GLBs (LOD0 + LOD1) from driver_body.glb & car_wheels_lod1.glb.
# Read-only on source assets; writes:
#   assets/models/parts/pitcrew.glb       (LOD0: 11 grounded poses + equipment + CAD wheels)
#   assets/models/parts/pitcrew_lod1.glb  (LOD1: lightweight distance / phone tier)
#   out/controls_modeler/blender_crew_preview.png & blender_crew_closeup.png (when --preview passed)
#
# Lossless glTF 2.0 vertex encoding (meshopt-safe, ZERO alpha stripping, ZERO blurry vertex-color bleed):
#   COLOR_0    (VEC3 float):
#     R = baked high-res fold AO / cavity shade [0.42 .. 1.00]
#     G = secondary/accent mix weight (0.0 = Primary/Helmet, 1.0 = Team Secondary accent)
#     B = dark technical material mix weight (0.0 = Team Color / White, 1.0 = Carbon / Rubber / Gloves / Visor)
#   TEXCOORD_0 ("UVMap"):
#     (u, v) in [0, 1] for curved sponsor & team logo patches (chest team, back team, crewSuit, crewHelmet)
#   TEXCOORD_1 ("MatClass"):
#     x = surface class [0.0 .. 1.0] (never flipped by glTF):
#         0.10 -> Matte Nomex fire suit & balaclava (roughness 0.86, coat 0)
#         0.40 -> FIA Nomex gloves & satin racing boots (roughness 0.64, coat 0)
#         0.55 -> Molded Kevlar kneepads, rubber tyre, intercom, comms cups (roughness 0.50, coat 0)
#         0.70 -> Brushed aluminum/titanium wheel gun, lug nut, rim, visor hardware (roughness 0.24, metal 0.88)
#         0.84 -> Glossy clearcoat FIA helmet shell (uses team helmet color iHelm, roughness 0.14, coat 1.0)
#         0.90 -> Glossy clearcoat helmet racing stripe / visor strip (uses team stripe/sec, roughness 0.14, coat 1.0)
#         0.97 -> Mirror dark smoked visor (B=1, roughness 0.05, metal 0.45, coat 1.0)
#     y (stored as 1.0 - markKind in Blender so glTF V-flip yields uv1.y == markKind in Three.js!):
#         0.00 -> Standard shaded mesh (no brand atlas lookup)
#         0.25 -> Back team mark patch  (slot 0)
#         0.50 -> Chest crewSuit patch  (slot 1)
#         0.75 -> Helmet crewHelmet     (slot 2)
#         1.00 -> Chest team mark patch (slot 3)

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Quaternion, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..', '..'))
BODY_GLB = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'driver_body.glb')
WHEELS_GLB = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'car_wheels_lod1.glb')
OUT_NEAR = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'pitcrew_near.glb')
OUT_LOD0 = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'pitcrew.glb')
OUT_LOD1 = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'pitcrew_lod1.glb')
PREVIEW_PNG = os.path.join(ROOT_DIR, 'out', 'controls_modeler', 'blender_crew_preview.png')
CLOSEUP_PNG = os.path.join(ROOT_DIR, 'out', 'controls_modeler', 'blender_crew_closeup.png')
NEAR_CLOSEUP_PNG = os.path.join(ROOT_DIR, 'out', 'controls_modeler', 'crew_def', 'blender_near_closeup.png')

# Active static service poses used by js/race/pitcrew.js ('still' mode)
NEAR_POSE_NAMES = (
    'Crew_StandIdle',
    'Crew_GunnerReady',
    'Crew_GunnerWork',
    'Crew_TyreHold',
    'Crew_TyreEmpty',
    'Crew_JackLift',
    'Crew_Stabilizer',
)

os.makedirs(os.path.dirname(OUT_LOD0), exist_ok=True)
os.makedirs(os.path.dirname(PREVIEW_PNG), exist_ok=True)
os.makedirs(os.path.dirname(NEAR_CLOSEUP_PNG), exist_ok=True)

# Material presets: (wSec, wDark, matClass, markKind)
MAT_SUIT_TEX    = (0.00, 0.00, 0.08, 0.00)  # Near-LOD UV-mapped suit (samples shared menu-crew suit atlas + fabric normal)
MAT_SUIT_PRI    = (0.00, 0.00, 0.10, 0.00)
MAT_SUIT_SEC    = (1.00, 0.00, 0.14, 0.00)
MAT_BALACLAVA   = (0.00, 0.96, 0.12, 0.00)
MAT_BOOT_TEX    = (0.00, 0.00, 0.22, 0.00)  # Near-LOD UV-mapped satin leather racing boots (roughness 0.46)
# Gloves: dorsal back carries team glove color (wDark=0.06), palm carries matte dark Nomex grip (wDark=0.98), cuff trim carries team accent
MAT_GLOVE_BACK  = (0.00, 0.06, 0.40, 0.00)
MAT_GLOVE_PALM  = (0.00, 0.98, 0.36, 0.00)
MAT_GLOVE_TRIM  = (0.90, 0.08, 0.42, 0.00)
MAT_BOOT_DARK   = (0.00, 0.94, 0.46, 0.00)
MAT_DARK_TECH   = (0.00, 0.98, 0.55, 0.00)
MAT_TYRE_RUBBER = (0.00, 1.00, 0.54, 0.00)
MAT_WHEEL_COVER = (0.00, 0.94, 0.50, 0.00)
MAT_METAL       = (0.00, 0.08, 0.70, 0.00)
MAT_HELM_SHELL  = (0.00, 0.00, 0.84, 0.00)
MAT_HELM_STRIPE = (1.00, 0.00, 0.90, 0.00)
MAT_VISOR       = (0.00, 1.00, 0.97, 0.00)

# Brand-mapped patch presets (UVMap = [0..1] logo rect, MatClass.y encodes markKind)
MAT_MARK_BACK   = (0.00, 0.00, 0.14, 0.25)
MAT_MARK_SUIT   = (0.00, 0.00, 0.14, 0.50)
MAT_MARK_HELM   = (0.00, 0.00, 0.84, 0.75)
MAT_MARK_CHEST  = (0.00, 0.00, 0.14, 1.00)


def clamp(v, a, b):
    return a if v < a else (b if v > b else v)


def smoothstep(e0, e1, x):
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def ensure_uv_layers(mesh):
    uv0 = mesh.uv_layers.get('UVMap') or mesh.uv_layers.new(name='UVMap')
    uv1 = mesh.uv_layers.get('MatClass') or mesh.uv_layers.new(name='MatClass')
    return uv0, uv1


def bm_ensure_layers(bm):
    col_l = bm.verts.layers.float_color.get('COLOR_0') or bm.verts.layers.float_color.new('COLOR_0')
    uv0_l = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    uv1_l = bm.loops.layers.uv.get('MatClass') or bm.loops.layers.uv.new('MatClass')
    return col_l, uv0_l, uv1_l


def stamp_faces_matclass(faces, uv0_l, uv1_l, mat_tuple, uv0_default=(0.0, 0.0)):
    mc = mat_tuple[2]
    mk = mat_tuple[3]
    # Store 1.0 - mk in Blender UV.y so glTF V-flip yields exact uv1.y == mk in Three.js!
    uv1_val = (mc, 1.0 - mk)
    for f in faces:
        for lp in f.loops:
            lp[uv0_l].uv = uv0_default
            lp[uv1_l].uv = uv1_val


def assign_shared_material(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def make_material(name='PitCrewExport', pri=(0.80, 0.05, 0.07), sec=(0.98, 0.84, 0.08), helm=(0.84, 0.06, 0.08), col_attr='Color', mc_uv='UVMap.001'):
    """Export material binds COLOR_0 + UVMap + MatClass cleanly; Preview material decodes exact PBR classes."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.72
    bsdf.inputs['Metallic'].default_value = 0.0

    if name == 'PitCrewExport':
        vc = nt.nodes.new('ShaderNodeVertexColor')
        vc.layer_name = 'COLOR_0'
        nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
        nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
        return mat

    # Preview PBR decoder matching js/race/pitcrew.js fragment shader 1:1
    vc = nt.nodes.new('ShaderNodeVertexColor')
    vc.layer_name = col_attr
    sep_c = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(vc.outputs['Color'], sep_c.inputs['Color'])

    uv_mc = nt.nodes.new('ShaderNodeUVMap')
    uv_mc.uv_map = mc_uv
    sep_u = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(uv_mc.outputs['UV'], sep_u.inputs['Vector'])
    mat_cls = sep_u.outputs['X']

    # Re-imported GLB flips V back to Blender convention, so markKind = 1.0 - uv1.y
    mk_sub = nt.nodes.new('ShaderNodeMath')
    mk_sub.operation = 'SUBTRACT'
    mk_sub.inputs[0].default_value = 1.0
    nt.links.new(sep_u.outputs['Y'], mk_sub.inputs[1])
    mark_kind = mk_sub.outputs['Value']

    def cnode(rgb):
        n = nt.nodes.new('ShaderNodeRGB')
        n.outputs[0].default_value = (rgb[0], rgb[1], rgb[2], 1.0)
        return n.outputs[0]

    def mix_rgb(fac, a, b):
        m = nt.nodes.new('ShaderNodeMix')
        m.data_type = 'RGBA'
        m.clamp_factor = True
        nt.links.new(fac, m.inputs['Factor'])
        nt.links.new(a, m.inputs['A'])
        nt.links.new(b, m.inputs['B'])
        return m.outputs['Result']

    def math_op(op, a, b):
        n = nt.nodes.new('ShaderNodeMath')
        n.operation = op
        if isinstance(a, (int, float)):
            n.inputs[0].default_value = float(a)
        else:
            nt.links.new(a, n.inputs[0])
        if isinstance(b, (int, float)):
            n.inputs[1].default_value = float(b)
        else:
            nt.links.new(b, n.inputs[1])
        return n.outputs['Value']

    is_helm = math_op('MULTIPLY', math_op('GREATER_THAN', mat_cls, 0.78), math_op('LESS_THAN', mat_cls, 0.94))
    is_metal = math_op('MULTIPLY', math_op('GREATER_THAN', mat_cls, 0.64), math_op('LESS_THAN', mat_cls, 0.78))
    is_visor = math_op('GREATER_THAN', mat_cls, 0.94)
    is_glove = math_op('MULTIPLY', math_op('GREATER_THAN', mat_cls, 0.28), math_op('LESS_THAN', mat_cls, 0.48))
    is_tech = math_op('MULTIPLY', math_op('GREATER_THAN', mat_cls, 0.48), math_op('LESS_THAN', mat_cls, 0.64))
    is_mark = math_op('GREATER_THAN', mark_kind, 0.12)

    # Base team color: pri (or helm on helmet shell) mixed with sec via G
    base_pri = mix_rgb(is_helm, cnode(pri), cnode(helm))
    team_col = mix_rgb(sep_c.outputs['Green'], base_pri, cnode(sec))
    # Metallic brushed alloy color
    col_m = mix_rgb(is_metal, team_col, cnode((0.76, 0.79, 0.83)))
    # Sponsor/team mark preview (crisp light-neutral panel so badges read cleanly in Blender preview)
    col_mk = mix_rgb(is_mark, col_m, cnode((0.92, 0.93, 0.95)))
    # Dark technical mix via B (carbon / rubber / charcoal Nomex gloves / smoked visor)
    dark_col = mix_rgb(is_visor, cnode((0.068, 0.072, 0.084)), cnode((0.015, 0.020, 0.032)))
    final_col = mix_rgb(sep_c.outputs['Blue'], col_mk, dark_col)

    # Multiply by R (baked high-res fold AO)
    ao_mix = nt.nodes.new('ShaderNodeMix')
    ao_mix.data_type = 'RGBA'
    ao_mix.blend_type = 'MULTIPLY'
    ao_mix.inputs['Factor'].default_value = 1.0
    nt.links.new(final_col, ao_mix.inputs['A'])
    nt.links.new(sep_c.outputs['Red'], ao_mix.inputs['B'])
    nt.links.new(ao_mix.outputs['Result'], bsdf.inputs['Base Color'])

    # Discrete physically accurate roughness per class:
    # suit=0.88, glove/boot=0.90 (matte Nomex), tech/rubber=0.52, metal=0.24, helmet=0.14, visor=0.05
    def lerp_f(fac, v0, v1):
        m = nt.nodes.new('ShaderNodeMix')
        m.data_type = 'FLOAT'
        m.clamp_factor = True
        nt.links.new(fac, m.inputs['Factor'])
        if isinstance(v0, (int, float)):
            m.inputs['A'].default_value = float(v0)
        else:
            nt.links.new(v0, m.inputs['A'])
        if isinstance(v1, (int, float)):
            m.inputs['B'].default_value = float(v1)
        else:
            nt.links.new(v1, m.inputs['B'])
        return m.outputs['Result']

    r = lerp_f(is_glove, 0.88, 0.90)
    r = lerp_f(is_tech, r, 0.52)
    r = lerp_f(is_metal, r, 0.24)
    r = lerp_f(is_helm, r, 0.14)
    r = lerp_f(is_visor, r, 0.05)
    nt.links.new(r, bsdf.inputs['Roughness'])

    # Clearcoat ONLY on helmet shell & smoked visor (ZERO on Nomex fabric, gloves, tyres!)
    coat = math_op('GREATER_THAN', mat_cls, 0.78)
    nt.links.new(coat, bsdf.inputs['Coat Weight'])
    bsdf.inputs['Coat Roughness'].default_value = 0.06

    # Metallic ONLY on machined metal & subtle visor sheen
    met = math_op('MAXIMUM', math_op('MULTIPLY', is_metal, 0.88), math_op('MULTIPLY', is_visor, 0.42))
    nt.links.new(met, bsdf.inputs['Metallic'])

    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


# ---------------------------------------------------------------------------
# 1. Anatomical Glove / Finger / Gauntlet Cuff Shaping in Bind Space
#    Matches driver_modeler's Glove v2 proportions:
#      rounded fingers (17-22 mm diameter, zero spikes), palm 34 mm, gauntlet cuff >= 84 mm
# ---------------------------------------------------------------------------

def refine_gloves_and_cuffs(mesh_obj, arm_obj):
    """Sculpt rounded FIA Nomex mechanic gloves (zero claw/spike tips) & crisp gauntlets."""
    me = mesh_obj.data
    vg_names = {g.index: g.name for g in mesh_obj.vertex_groups}
    bones = arm_obj.data.bones
    aw = arm_obj.matrix_world

    b_seg = {}
    for b in bones:
        h = aw @ b.head_local
        t = aw @ b.tail_local
        m3 = (aw @ b.matrix_local).to_3x3()
        b_seg[b.name] = (h, t, m3)

    # Rounded Nomex finger radii matching driver_modeler glove v2 (min floor prevents spiky needles)
    finger_r = {'1': (0.0086, 0.0108), '2': (0.0080, 0.0098), '3': (0.0074, 0.0090)}
    thumb_r  = {'1': (0.0098, 0.0118), '2': (0.0088, 0.0106), '3': (0.0080, 0.0094)}

    n_verts = len(me.vertices)
    dom_bone = [''] * n_verts
    glove_part = [0] * n_verts   # 0=none, 1=glove back/finger, 2=palm grip, 3=cuff hem trim
    hand_protect = [0.0] * n_verts
    hand_vert_set = set()

    for v in me.vertices:
        if not v.groups:
            continue
        best_g = max(v.groups, key=lambda g: g.weight)
        bname = vg_names.get(best_g.group, '')
        dom_bone[v.index] = bname
        if not bname:
            continue
        co = v.co.copy()

        # Rounded Nomex fingers (bounded min & max radius so fingertips stay plump, never spiky)
        is_finger = any(k in bname for k in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'))
        if is_finger and bname in b_seg:
            side = 'Left' if bname.startswith('Left') else 'Right'
            hand_vert_set.add(v.index)
            glove_part[v.index] = 1
            hand_protect[v.index] = 0.62
            h, t, _ = b_seg[bname]
            seg = t - h
            slen = seg.length
            if slen > 1e-4:
                u = clamp((co - h).dot(seg) / (slen * slen), -0.15, 1.18)
                proj = h + seg * clamp(u, 0.0, 1.0)
                rad_v = co - proj
                r = rad_v.length
                lvl = bname[-1] if bname[-1] in ('1', '2', '3') else '2'
                rmin, rmax = thumb_r[lvl] if 'Thumb' in bname else finger_r[lvl]
                # Hemispherical cap taper only on the very distal tip (u > 0.78 on lvl 3)
                if lvl == '3' and u > 0.78:
                    cap_k = math.sqrt(max(0.28, 1.0 - ((u - 0.78) / 0.42) ** 2))
                    rmin *= cap_k
                    rmax *= cap_k
                if r > 1e-4:
                    if r > rmax:
                        r_new = rmax + 0.14 * (r - rmax)
                        co = proj + rad_v * (r_new / r)
                    elif r < rmin and u < 0.92:
                        r_new = r + 0.55 * (rmin - r)
                        co = proj + rad_v * (r_new / r)
                # Classify palmar underside of fingers as dark Nomex grip pad
                mid_k = b_seg[f'{side}HandMiddle1'][0]
                hh = b_seg[f'{side}Hand'][0]
                h_dir = (mid_k - hh).normalized()
                idx_k = b_seg[f'{side}HandIndex1'][0]
                pnk_k = b_seg[f'{side}HandPinky1'][0]
                palm_n = h_dir.cross((idx_k - pnk_k).normalized()).normalized()
                if side == 'Right':
                    palm_n = -palm_n
                if rad_v.dot(palm_n) < -0.0032:
                    glove_part[v.index] = 2
                v.co = co
            continue

        # Palm sculpting (34 mm dorsal-palmar thickness, team color back / dark Nomex grip palm)
        if bname in ('LeftHand', 'RightHand') and bname in b_seg:
            hand_vert_set.add(v.index)
            glove_part[v.index] = 1
            hand_protect[v.index] = 0.52
            h, t, _ = b_seg[bname]
            side = 'Left' if bname.startswith('Left') else 'Right'
            mid_k = b_seg[f'{side}HandMiddle1'][0]
            h_dir = (mid_k - h).normalized()
            idx_k = b_seg[f'{side}HandIndex1'][0]
            pnk_k = b_seg[f'{side}HandPinky1'][0]
            across = (idx_k - pnk_k).normalized()
            palm_n = h_dir.cross(across).normalized()
            if side == 'Right':
                palm_n = -palm_n

            rel = co - (h + h_dir * clamp((co - h).dot(h_dir), 0.0, (mid_k - h).length))
            d_thick = rel.dot(palm_n)
            max_half = 0.0172  # 34.4 mm full palm thickness
            if abs(d_thick) > max_half:
                sign = 1.0 if d_thick >= 0 else -1.0
                excess = abs(d_thick) - max_half
                co -= palm_n * (sign * excess * 0.82)
            if d_thick < -0.0035:
                glove_part[v.index] = 2
            v.co = co
            continue

        # Forearm gauntlet cuff (>= 84 mm above wrist) + slimmed upper sleeve
        if bname in ('LeftForeArm', 'RightForeArm') and bname in b_seg:
            h, t, _ = b_seg[bname]
            seg = t - h
            slen = seg.length
            if slen > 1e-4:
                s_along = (co - h).dot(seg) / slen
                d_wrist = slen - s_along
                proj = h + seg * clamp(s_along / slen, 0.0, 1.0)
                rad_v = co - proj
                r = rad_v.length
                if r > 1e-4:
                    if d_wrist <= 0.090:
                        glove_part[v.index] = 3 if d_wrist >= 0.074 else 1
                        hand_protect[v.index] = 0.36
                        tuck = math.exp(-((d_wrist - 0.014) / 0.016) ** 2) * (-0.0034)
                        flare = smoothstep(0.026, 0.056, d_wrist) * (1.0 - smoothstep(0.082, 0.092, d_wrist)) * 0.0032
                        r_target = min(r, 0.042) + tuck + flare
                        co = proj + rad_v * (max(0.025, r_target) / r)
                    else:
                        cuff_step = smoothstep(0.088, 0.104, d_wrist)
                        r_max = 0.041 + 0.010 * smoothstep(0.10, 0.22, d_wrist)
                        if r > r_max:
                            r_new = r_max + 0.22 * (r - r_max)
                            co = proj + rad_v * ((r * (1.0 - cuff_step) + r_new * cuff_step) / r)
                    v.co = co

    # Gentle local Taubin relaxation on hand/finger vertices to remove lumpy polygons & spiky ridges
    if hand_vert_set:
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.verts.ensure_lookup_table()
        # Clamp isolated forearm/elbow/wrist outlier polygon spikes on the AI source mesh
        arm_bones = {'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand'}
        for _ in range(2):
            spike_fixes = {}
            for v in bm.verts:
                if dom_bone[v.index] not in arm_bones or len(v.link_edges) < 3:
                    continue
                nbrs = [e.other_vert(v).co for e in v.link_edges]
                avg = sum(nbrs, Vector((0, 0, 0))) / len(nbrs)
                diff = v.co - avg
                if diff.length > 0.0085:
                    spike_fixes[v.index] = avg + diff.normalized() * 0.0055
            for idx, nco in spike_fixes.items():
                bm.verts[idx].co = nco
        for lam in (0.28, -0.22, 0.24, -0.18):
            deltas = {}
            for idx in hand_vert_set:
                v = bm.verts[idx]
                nbrs = [e.other_vert(v).co for e in v.link_edges]
                if nbrs:
                    avg = sum(nbrs, Vector((0, 0, 0))) / len(nbrs)
                    deltas[idx] = (avg - v.co) * lam
            for idx, dco in deltas.items():
                bm.verts[idx].co += dco
        bm.to_mesh(me)
        bm.free()

    me.update()
    return dom_bone, glove_part, hand_protect


# ---------------------------------------------------------------------------
# 2. High-Res Fold AO + Clean Tailored FIA Nomex Suit (ZERO blurry bleed)
# ---------------------------------------------------------------------------

def bake_body_ao_and_tailoring(mesh_obj, dom_bone, glove_part, hand_protect, is_near=False):
    """Cut bare head cleanly, bake fold AO, paint clean Nomex suit zones & MatClass UV1."""
    bm = bmesh.new()
    bm.from_mesh(mesh_obj.data)
    bm.verts.ensure_lookup_table()
    bm.normal_update()

    orig_idx_layer = bm.verts.layers.int.new('orig_idx')
    for i, v in enumerate(bm.verts):
        v[orig_idx_layer] = i + 1

    if is_near:
        # 1. Remove baked driver Head vertices cleanly while keeping full shoulders intact!
        del_verts = []
        for v in bm.verts:
            oi = v[orig_idx_layer] - 1
            bn = dom_bone[oi] if oi >= 0 else ''
            r_neck = math.hypot(v.co.x, v.co.y - 0.010)
            if bn == 'Head' or (v.co.z > 1.434 and r_neck < 0.092) or v.co.z > 1.505:
                del_verts.append(v)
        if del_verts:
            bmesh.ops.delete(bm, geom=del_verts, context='VERTS')
        bm.verts.ensure_lookup_table()

        # 2. Flatten the built-in HANS horseshoe collar wall & front collarbone HANS pads on driver_body.glb
        #    so the pit mechanic has natural sloped human shoulders with ZERO raised red hood/trench behind neck!
        shoulder_verts = []
        for v in bm.verts:
            x, y, z = v.co.x, v.co.y, v.co.z
            ax = abs(x)
            r_neck = math.hypot(x, y - 0.010)
            if z > 1.335:
                shoulder_verts.append(v)
                if r_neck > 0.064:
                    # Smooth anatomical trapezius / shoulder ceiling (no HANS flange behind neck!)
                    z_ceil = 1.416 - 0.050 * smoothstep(0.068, 0.220, ax) - 0.056 * smoothstep(0.030, 0.160, y)
                    # Also flatten front collarbone HANS pad lumps (|x| ~ 0.05..0.15, y < -0.01)
                    if y < -0.005:
                        z_ceil -= 0.022 * smoothstep(0.035, 0.115, ax) * (1.0 - smoothstep(0.115, 0.195, ax)) * smoothstep(-0.005, -0.070, y)
                    if z > z_ceil:
                        v.co.z = z_ceil + 0.06 * (z - z_ceil)
                # Tuck protruding folded driver-suit lapel flaps on upper clavicles cleanly into chest
                if 1.335 < z < 1.430 and ax < 0.115 and y < -0.072:
                    y_lim = -0.078 - 0.030 * smoothstep(1.385, 1.335, z)
                    if v.co.y < y_lim:
                        v.co.y = y_lim + 0.12 * (v.co.y - y_lim)
                if v.is_boundary and z > 1.37:
                    # Tuck open neck rim cleanly inside our 3D closed FIA stand-up collar (r <= 0.060)
                    if r_neck > 0.058:
                        sc = 0.058 / r_neck
                        v.co.x *= sc
                        v.co.y = 0.010 + (v.co.y - 0.010) * sc
                    v.co.z = min(v.co.z, 1.418)

        # Gentle volume-preserving Taubin fairing on the flattened shoulder/collar zone
        sh_set = set(shoulder_verts)
        for lam in (0.34, -0.26, 0.30, -0.22, 0.24, -0.18):
            deltas = {}
            for v in sh_set:
                if v.is_boundary or len(v.link_edges) < 3:
                    continue
                nbrs = [e.other_vert(v).co for e in v.link_edges]
                avg = sum(nbrs, Vector((0, 0, 0))) / len(nbrs)
                deltas[v] = (avg - v.co) * lam
            for v, dco in deltas.items():
                v.co += dco
        bm.verts.ensure_lookup_table()
        bm.normal_update()
    else:
        # Razor-clean horizontal bisect across the neck opening (preserves legacy LOD0/LOD1)
        bmesh.ops.bisect_plane(
            bm,
            geom=bm.verts[:] + bm.edges[:] + bm.faces[:],
            plane_co=(0.0, 0.0, 1.446),
            plane_no=(0.0, 0.0, 1.0),
            clear_outer=True,
            use_snap_center=False,
        )
        bm.verts.ensure_lookup_table()
        bm.normal_update()

    # Smooth dihedral concavity AO on the welded high-res mesh
    ao_vals = {}
    for v in bm.verts:
        n = v.normal
        occ = 0.0
        cnt = 0
        for e in v.link_edges:
            o = e.other_vert(v)
            dv = o.co - v.co
            dl = dv.length
            if dl > 1e-5:
                conc = dv.dot(n) / dl
                if conc > 0.0:
                    occ += conc
                cnt += 1
        mean_conc = (occ / cnt) if cnt else 0.0
        macro = 0.88 + 0.10 * smoothstep(0.12, 1.40, v.co.z)
        if 0.72 < v.co.z < 0.90 and abs(v.co.x) < 0.07:
            macro -= 0.13
        if 1.18 < v.co.z < 1.36 and 0.12 < abs(v.co.x) < 0.24:
            macro -= 0.09
        ao_vals[v.index] = clamp(macro - 1.15 * mean_conc, 0.44, 1.0)

    for _ in range(3):
        nxt = {}
        for v in bm.verts:
            s = ao_vals[v.index] * 2.0
            w = 2.0
            for e in v.link_edges:
                o = e.other_vert(v)
                s += ao_vals[o.index]
                w += 1.0
            nxt[v.index] = s / w
        ao_vals = nxt

    col_l, uv0_l, uv1_l = bm_ensure_layers(bm)
    vert_mat = [MAT_SUIT_PRI] * len(bm.verts)

    for i, v in enumerate(bm.verts):
        oi_raw = v[orig_idx_layer]
        oi = (oi_raw - 1) if oi_raw > 0 else -1
        co = v.co
        x, y, z = co.x, co.y, co.z
        ao = ao_vals[i]
        bn = dom_bone[oi] if oi >= 0 else 'neck'
        gp = glove_part[oi] if oi >= 0 else 0

        is_torso = bn in ('Hips', 'Spine02', 'Spine01', 'Spine', 'neck')
        is_foot = bn in ('LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase', 'Bone_016', 'Bone_011')

        # Clean solid fire suit with strictly anatomical dark zones (gloves, boots, inner neck balaclava).
        # Near-LOD encodes bind-space front/back suit UVs matching js/stage/teamwear.js paintPitCrewSuitTextures!
        if gp == 1 or gp == 3:
            mt = MAT_GLOVE_BACK
        elif gp == 2:
            mt = MAT_GLOVE_PALM
        elif is_foot or z < 0.172:
            mt = MAT_BOOT_TEX if is_near else MAT_BOOT_DARK
        elif z > 1.442 and abs(x) < 0.082:
            mt = MAT_BALACLAVA
        else:
            mt = MAT_SUIT_TEX if is_near else MAT_SUIT_PRI

        vert_mat[i] = mt
        v[col_l] = (ao, mt[0], mt[1], 1.0)

    # Write MatClass UV1 + (on near-LOD) exact bind-space Front/Back suit UVs in UVMap
    if is_near:
        face_back = {}
        for f in bm.faces:
            is_back = f.normal.y > 0.0
            face_back[f.index] = is_back
            for lp in f.loops:
                vi = lp.vert.index
                mt = vert_mat[vi]
                co = lp.vert.co
                if is_back:
                    u_loc = clamp(0.5 - co.x / 1.18, 0.008, 0.992)
                    u_at = 0.5 + 0.5 * u_loc
                else:
                    u_loc = clamp(0.5 + co.x / 1.18, 0.008, 0.992)
                    u_at = 0.5 * u_loc
                v_at = clamp((co.z + 0.04) / 1.66, 0.006, 0.994)
                lp[uv0_l].uv = (u_at, v_at)
                lp[uv1_l].uv = (mt[2], 1.0 - mt[3])
        # Mark UV seam edges between Front and Back faces so DECIMATE (delimit={'SEAM'}) NEVER stretches triangles across the split!
        for e in bm.edges:
            if len(e.link_faces) == 2:
                f0, f1 = e.link_faces[0], e.link_faces[1]
                e.seam = (face_back[f0.index] != face_back[f1.index])
    else:
        for f in bm.faces:
            for lp in f.loops:
                mt = vert_mat[lp.vert.index]
                lp[uv0_l].uv = (0.0, 0.0)
                lp[uv1_l].uv = (mt[2], 1.0 - mt[3])

    # Balanced decimation weights: keep smooth rounded hands without starving torso, arms, and legs
    dec_weights = []
    for i, v in enumerate(bm.verts):
        oi_raw = v[orig_idx_layer]
        oi = (oi_raw - 1) if oi_raw > 0 else -1
        hp = hand_protect[oi] if oi >= 0 else 0.0
        prot = max(hp, 0.55 if v.co.z > 1.38 else 0.0)
        if is_near:
            dec_weights.append(clamp(1.0 - 0.50 * prot, 0.46, 1.0))
        else:
            dec_weights.append(clamp(1.0 - 0.62 * prot, 0.34, 1.0))

    bm.to_mesh(mesh_obj.data)
    bm.free()
    me = mesh_obj.data
    me.update()

    dec_vg = mesh_obj.vertex_groups.new(name='_DecimateMask')
    for i, w in enumerate(dec_weights):
        dec_vg.add([i], w, 'REPLACE')


# ---------------------------------------------------------------------------
# 3. Sculpted 3D Pit-Crew Helmet (~7.5 heads tall proportion) + Comms + Gear
# ---------------------------------------------------------------------------

def _helmet_shell_pt(th, ph, inset=0.0, sculpted=False):
    """FIA pit-crew sculpted helmet shell in local (+X left, -Y forward, +Z up) meters.
    Sized to authentic Stilo/Bell pit-crew proportions (~0.205 m wide, ~0.264 m deep, ~0.228 m tall)
    so total standing figure height (~1.74 m) reads ~7.5 heads tall (never oversized)."""
    rx, ry, rz = 0.098, 0.125, 0.114
    st, ct = math.sin(th), math.cos(th)
    sp, cp = math.sin(ph), math.cos(ph)

    x = rx * sp * st
    y = -ry * sp * ct
    z = rz * cp

    front = max(0.0, ct)
    back = max(0.0, -ct)

    chin_band = smoothstep(math.radians(80), math.radians(104), ph) * (
        1.0 - 0.35 * smoothstep(math.radians(126), math.radians(144), ph)
    )
    chin_push = 0.026 if sculpted else 0.020
    y -= chin_push * chin_band * (front ** 1.35)
    z -= (0.008 if sculpted else 0.006) * chin_band * (front ** 1.35)
    x *= 1.0 - (0.15 if sculpted else 0.13) * chin_band * (front ** 1.2)
    if sculpted:
        # Aerodynamic V-crease along lower chin bar + sculpted jaw ridge
        chin_v = (front ** 3.2) * smoothstep(math.radians(88), math.radians(120), ph)
        y -= 0.0065 * chin_v
        # Twin subtle crown aero channels & lower-rear neck clearance cutout
        crown_rib = math.exp(-((abs(th) - 0.40) / 0.18) ** 2) * math.exp(-((ph - math.radians(38)) / math.radians(20)) ** 2)
        z += 0.0026 * crown_rib
        neck_cut = smoothstep(math.radians(114), math.radians(144), ph) * (back ** 1.5)
        y -= 0.010 * neck_cut
        z += 0.011 * neck_cut

    brow = math.exp(-((ph - math.radians(58)) / math.radians(7.5)) ** 2) * (front ** 1.5)
    y -= (0.007 if sculpted else 0.006) * brow

    tail = smoothstep(math.radians(52), math.radians(90), ph) * (1.0 - smoothstep(math.radians(108), math.radians(138), ph))
    y += (0.015 if sculpted else 0.011) * tail * (back ** 1.5)

    rim = smoothstep(math.radians(122), math.radians(144), ph)
    x *= 1.0 - 0.10 * rim

    eye_az = 1.0 - smoothstep(math.radians(66), math.radians(78), abs(th))
    eye_top = smoothstep(math.radians(62), math.radians(68), ph)
    eye_bot = 1.0 - smoothstep(math.radians(97), math.radians(103), ph)
    rec = (0.0065 if sculpted else 0.0055) * eye_az * eye_top * eye_bot + inset

    p = Vector((x, y, z))
    if abs(rec) > 1e-6 and p.length > 1e-6:
        n_approx = Vector((x / (rx * rx), y / (ry * ry), z / (rz * rz))).normalized()
        p -= n_approx * rec
    return p


def build_mechanic_helmet_object(arm_obj, head_center, lod=0):
    """Build sculpted FIA pit-crew helmet + glossy visor + chin bar + comms + curved crewHelmet brand patches."""
    is_near = (lod == -1)
    n_th = 44 if is_near else (48 if lod == 0 else 20)
    n_ph = 22 if is_near else (26 if lod == 0 else 12)
    bm = bmesh.new()
    col_l, uv0_l, uv1_l = bm_ensure_layers(bm)

    def add_v(co, ao, mt):
        v = bm.verts.new(co + head_center)
        v[col_l] = (ao, mt[0], mt[1], 1.0)
        return v

    def add_face(verts, mt, uvs=None):
        f = bm.faces.new(verts)
        uv1_val = (mt[2], 1.0 - mt[3])
        for k, lp in enumerate(f.loops):
            lp[uv0_l].uv = uvs[k] if uvs else (0.0, 0.0)
            lp[uv1_l].uv = uv1_val
        return f

    # 1. Main glossy painted outer shell
    ph_max = math.radians(144.0)
    rings = []
    ring_mt = []
    top_v = add_v(_helmet_shell_pt(0.0, 0.0, sculpted=is_near), 0.98, MAT_HELM_STRIPE)
    for j in range(1, n_ph + 1):
        ph = ph_max * (j / n_ph)
        row = []
        row_m = []
        for i in range(n_th):
            th = -math.pi + 2.0 * math.pi * (i / n_th)
            p = _helmet_shell_pt(th, ph, sculpted=is_near)
            # Clean crown center stripe (front crown to rear spoiler)
            in_stripe = abs(th) < 0.14 and (ph < math.radians(52) or (math.cos(th) < -0.5 and ph < math.radians(118)))
            is_rim = ph > math.radians(136)
            is_vent = abs(th) < 0.24 and math.radians(112) < ph < math.radians(131)
            is_brow_vent = is_near and (0.18 < abs(th) < 0.34) and math.radians(36) < ph < math.radians(44)
            if is_rim or is_vent or is_brow_vent:
                mt = MAT_DARK_TECH
                ao = 0.72
            elif in_stripe:
                mt = MAT_HELM_STRIPE
                ao = 0.97
            else:
                mt = MAT_HELM_SHELL
                ao = 0.96 - 0.14 * smoothstep(math.radians(95), math.radians(144), ph)
            row.append(add_v(p, ao, mt))
            row_m.append(mt)
        rings.append(row)
        ring_mt.append(row_m)

    for i in range(n_th):
        ni = (i + 1) % n_th
        add_face((top_v, rings[0][i], rings[0][ni]), MAT_HELM_STRIPE)
    for j in range(len(rings) - 1):
        for i in range(n_th):
            ni = (i + 1) % n_th
            mt = ring_mt[j][i]
            add_face((rings[j][i], rings[j + 1][i], rings[j + 1][ni], rings[j][ni]), mt)

    # 2. Glossy dark smoked flip-down pit visor + crisp eyeport rubber rim
    v_th = 28 if is_near else (28 if lod == 0 else 12)
    v_ph = 10 if is_near else (10 if lod == 0 else 4)
    v_rings = []
    for j in range(v_ph + 1):
        ph = math.radians((58.5 + 42.5 * (j / v_ph)) if is_near else (61.0 + 39.5 * (j / v_ph)))
        row = []
        for i in range(v_th + 1):
            th = math.radians(-74.0 + 148.0 * (i / v_th))
            p = _helmet_shell_pt(th, ph, inset=-0.0044, sculpted=is_near)
            if j == 0:
                vmt = MAT_HELM_STRIPE
            elif is_near and j == v_ph:
                vmt = MAT_DARK_TECH  # lower rubber visor lip seal
            else:
                vmt = MAT_VISOR
            row.append(add_v(p, 0.96 if vmt != MAT_DARK_TECH else 0.78, vmt))
        v_rings.append(row)
    for j in range(v_ph):
        for i in range(v_th):
            if j == 0:
                mt = MAT_HELM_STRIPE
            elif is_near and j == v_ph - 1:
                mt = MAT_DARK_TECH
            else:
                mt = MAT_VISOR
            add_face((v_rings[j][i], v_rings[j + 1][i], v_rings[j + 1][i + 1], v_rings[j][i + 1]), mt)

    # 3. Curved forehead & left/right temple crewHelmet partner logo patches (0.0038 m proud, UV-mapped!)
    def add_helm_patch(th0_deg, th1_deg, ph0_deg, ph1_deg, nu=6, nv=3):
        grid = []
        for j in range(nv + 1):
            fv = j / nv
            ph = math.radians(ph0_deg + (ph1_deg - ph0_deg) * fv)
            row = []
            for i in range(nu + 1):
                fu = i / nu
                th = math.radians(th0_deg + (th1_deg - th0_deg) * fu)
                p = _helmet_shell_pt(th, ph, inset=-0.0038, sculpted=is_near)
                row.append((add_v(p, 0.98, MAT_MARK_HELM), (fu, 1.0 - fv)))
            grid.append(row)
        for j in range(nv):
            for i in range(nu):
                v00, u00 = grid[j][i]
                v10, u10 = grid[j + 1][i]
                v11, u11 = grid[j + 1][i + 1]
                v01, u01 = grid[j][i + 1]
                add_face((v00, v10, v11, v01), MAT_MARK_HELM, (u00, u10, u11, u01))

    if is_near or lod == 0:
        add_helm_patch(-32.0, 32.0, 38.0, 56.5, nu=10 if is_near else 8, nv=3 if is_near else 2)     # Forehead sponsor
        add_helm_patch(62.0, 114.0, 44.0, 62.0, nu=8 if is_near else 6, nv=3 if is_near else 2)      # Left temple sponsor
        add_helm_patch(-114.0, -62.0, 44.0, 62.0, nu=8 if is_near else 6, nv=3 if is_near else 2)    # Right temple sponsor
    else:
        add_helm_patch(-32.0, 32.0, 38.0, 56.5, nu=3, nv=1)

    # 4. Fireproof Nomex balaclava & compact inner neck gaiter (tucked strictly inside helmet rim & FIA suit collar)
    s_n = 28 if is_near else (20 if lod == 0 else 10)
    skirt_z = [-0.072, -0.088, -0.104]
    skirt_rx = [0.064, 0.056, 0.052]
    skirt_ry = [0.066, 0.058, 0.052]
    s_rings = []
    for kz, krx, kry in zip(skirt_z, skirt_rx, skirt_ry):
        row = []
        for i in range(s_n):
            a = 2.0 * math.pi * (i / s_n)
            co = Vector((krx * math.sin(a), -kry * math.cos(a) - 0.003, kz))
            row.append(add_v(co, 0.72 if kz < -0.10 else 0.62, MAT_BALACLAVA))
        s_rings.append(row)
    for j in range(len(s_rings) - 1):
        for i in range(s_n):
            ni = (i + 1) % s_n
            add_face((s_rings[j][i], s_rings[j + 1][i], s_rings[j + 1][ni], s_rings[j][ni]), MAT_BALACLAVA)

    # 5. Sleek Stilo-style pit-radio comms ear-cups, visor pivots, gooseneck boom mic & stubby antenna
    def add_prim_cyl(p0, p1, r0, r1, segs=10, ao=0.82, mt=MAT_DARK_TECH):
        a = Vector(p0) + head_center
        b = Vector(p1) + head_center
        d = b - a
        l = d.length
        if l < 1e-5:
            return
        q = Vector((0, 0, 1)).rotation_difference(d.normalized())
        m = Matrix.Translation((a + b) * 0.5) @ q.to_matrix().to_4x4()
        before_f = set(bm.faces)
        res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=l, matrix=m)
        for v in res['verts']:
            v[col_l] = (ao, mt[0], mt[1], 1.0)
        new_f = [f for f in bm.faces if f not in before_f]
        stamp_faces_matclass(new_f, uv0_l, uv1_l, mt)

    c_seg = 18 if is_near else (12 if lod == 0 else 6)
    for sx in (-1.0, 1.0):
        add_prim_cyl((sx * 0.088, 0.005, -0.020), (sx * 0.114, 0.005, -0.020), 0.032, 0.026, c_seg, 0.80, MAT_DARK_TECH)
        add_prim_cyl((sx * 0.112, 0.005, -0.020), (sx * 0.119, 0.005, -0.020), 0.019, 0.018, c_seg, 0.95, MAT_HELM_STRIPE)
        add_prim_cyl((sx * 0.092, -0.036, 0.016), (sx * 0.106, -0.036, 0.016), 0.0105, 0.0095, 14 if is_near else (10 if lod == 0 else 5), 0.92, MAT_METAL)
        if is_near:
            # Machined visor pivot center screw + chin bar side air deflector boss
            add_prim_cyl((sx * 0.105, -0.036, 0.016), (sx * 0.109, -0.036, 0.016), 0.0045, 0.0040, 10, 0.72, MAT_DARK_TECH)
            add_prim_cyl((sx * 0.102, 0.005, -0.002), (sx * 0.104, 0.005, 0.022), 0.0065, 0.0055, 8, 0.86, MAT_METAL)

    if is_near:
        # Smooth 8-segment gooseneck boom mic curving cleanly around chin bar + pill acoustic foam windscreen
        mic_pts = [
            (0.108, -0.004, -0.028),
            (0.108, -0.038, -0.038),
            (0.100, -0.074, -0.047),
            (0.082, -0.106, -0.053),
            (0.058, -0.130, -0.056),
            (0.032, -0.144, -0.057),
            (0.010, -0.149, -0.057),
        ]
        for k in range(len(mic_pts) - 1):
            add_prim_cyl(mic_pts[k], mic_pts[k + 1], 0.0042, 0.0038, 10, 0.78, MAT_DARK_TECH)
        add_prim_cyl((0.016, -0.148, -0.057), (0.008, -0.149, -0.057), 0.0056, 0.0056, 10, 0.90, MAT_METAL)
        add_prim_cyl((0.010, -0.149, -0.057), (-0.014, -0.150, -0.057), 0.0092, 0.0082, 12, 0.64, MAT_DARK_TECH)
        add_prim_cyl((0.108, 0.018, 0.004), (0.114, 0.026, 0.058), 0.0040, 0.0022, 8, 0.78, MAT_DARK_TECH)
    else:
        mic_pts = [
            (0.106, -0.006, -0.030),
            (0.096, -0.078, -0.048),
            (0.056, -0.128, -0.056),
            (0.010, -0.142, -0.056),
        ]
        for k in range(len(mic_pts) - 1):
            add_prim_cyl(mic_pts[k], mic_pts[k + 1], 0.0044, 0.0040, 8 if lod == 0 else 4, 0.78, MAT_DARK_TECH)
        add_prim_cyl((0.016, -0.141, -0.056), (-0.010, -0.143, -0.056), 0.0090, 0.0085, 8 if lod == 0 else 5, 0.65, MAT_DARK_TECH)
        add_prim_cyl((0.108, 0.018, 0.004), (0.114, 0.026, 0.054), 0.0038, 0.0022, 6, 0.78, MAT_DARK_TECH)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(f'MechHelmet_L{lod}')
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    me.update()

    ob = bpy.data.objects.new(f'MechHelmet_L{lod}', me)
    bpy.context.collection.objects.link(ob)
    vg = ob.vertex_groups.new(name='Head')
    vg.add(list(range(len(me.vertices))), 1.0, 'REPLACE')
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm_obj
    return ob


def build_mechanic_gear_object(arm_obj, body_obj, lod=0):
    """Build molded Kevlar kneepads + belt + hip radio + FIA stand collar + wrist cuffs + boot trim."""
    is_near = (lod == -1)
    bm = bmesh.new()
    col_l, uv0_l, uv1_l = bm_ensure_layers(bm)
    v_bone = []

    aw = arm_obj.matrix_world
    bones = arm_obj.data.bones
    # Ensure body_obj BVH is up-to-date for surface-conforming curved gear & patches!
    bpy.context.view_layer.update()

    def add_box(bone_name, center, size, rot=(0, 0, 0), ao=0.86, mt=MAT_DARK_TECH):
        m = Matrix.Translation(center) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        before_f = set(bm.faces)
        res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        for v in res['verts']:
            v[col_l] = (ao, mt[0], mt[1], 1.0)
            v_bone.append(bone_name)
        new_f = [f for f in bm.faces if f not in before_f]
        stamp_faces_matclass(new_f, uv0_l, uv1_l, mt)

    def add_cyl_g(bone_name, p0, p1, r0, r1, segs=10, ao=0.84, mt=MAT_DARK_TECH):
        a = Vector(p0)
        b = Vector(p1)
        d = b - a
        l = d.length
        if l < 1e-5:
            return
        q = Vector((0, 0, 1)).rotation_difference(d.normalized())
        m = Matrix.Translation((a + b) * 0.5) @ q.to_matrix().to_4x4()
        before_f = set(bm.faces)
        res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=l, matrix=m)
        for v in res['verts']:
            v[col_l] = (ao, mt[0], mt[1], 1.0)
            v_bone.append(bone_name)
        new_f = [f for f in bm.faces if f not in before_f]
        stamp_faces_matclass(new_f, uv0_l, uv1_l, mt)

    def add_wrapped_band(bone_name, center_xy, z_prof, segs=24, lift_out=0.004, filter_bones=None, z_tol=0.045, r_clamp=(0.03, 0.22), mt=MAT_DARK_TECH, ao_base=0.82):
        """Sample exact angular surface radii strictly from body_obj vertices belonging to filter_bones (never hits hanging arms or opposite leg!)."""
        cx, cy = center_xy
        z_mid = 0.5 * (z_prof[0][0] + z_prof[-1][0])
        allowed = set(filter_bones) if filter_bones else {bone_name}
        vg_by_idx = {g.index: g.name for g in body_obj.vertex_groups}
        buckets = [[] for _ in range(segs)]
        for v in body_obj.data.vertices:
            if abs(v.co.z - z_mid) > z_tol:
                continue
            # Check dominant vertex group belongs strictly to allowed bones
            best_g = None
            best_w = -1.0
            for g in v.groups:
                if g.weight > best_w:
                    best_w = g.weight
                    best_g = g.group
            if best_g is None or vg_by_idx.get(best_g) not in allowed:
                continue
            dx = v.co.x - cx
            dy = v.co.y - cy
            ang = math.atan2(dy, dx)
            if ang < 0.0:
                ang += 2.0 * math.pi
            bi = int(ang / (2.0 * math.pi) * segs) % segs
            buckets[bi].append(math.hypot(dx, dy))

        radii = [None] * segs
        for i in range(segs):
            if buckets[i]:
                sb = sorted(buckets[i])
                # 95th percentile radius hugs the outer garment contour cleanly (even across lumbar hollow)
                radii[i] = clamp(sb[min(len(sb) - 1, int(0.95 * len(sb)))], r_clamp[0], r_clamp[1])
        # Fill any sparse angular bin from nearest populated neighbors
        for i in range(segs):
            if radii[i] is None:
                for off in range(1, segs // 2 + 1):
                    l_r = radii[(i - off) % segs]
                    r_r = radii[(i + off) % segs]
                    if l_r is not None and r_r is not None:
                        radii[i] = 0.5 * (l_r + r_r)
                        break
                    elif l_r is not None:
                        radii[i] = l_r
                        break
                    elif r_r is not None:
                        radii[i] = r_r
                        break
                if radii[i] is None:
                    radii[i] = 0.5 * (r_clamp[0] + r_clamp[1])

        # Two-pass circular smoothing for tailored fit with zero polygon jitters
        sm_r = list(radii)
        for _ in range(2):
            nxt = []
            for i in range(segs):
                r_avg = 0.25 * sm_r[(i - 1) % segs] + 0.50 * sm_r[i] + 0.25 * sm_r[(i + 1) % segs]
                nxt.append(max(r_avg, radii[i] - 0.0015))
            sm_r = nxt

        before_f = set(bm.faces)
        rings = []
        for pz, r_extra, ao_mul in z_prof:
            row = []
            for i in range(segs):
                a = 2.0 * math.pi * i / segs
                rr = sm_r[i] + lift_out + r_extra
                v = bm.verts.new(Vector((cx + rr * math.cos(a), cy + rr * math.sin(a), pz)))
                v[col_l] = (clamp(ao_base * ao_mul, 0.45, 0.99), mt[0], mt[1], 1.0)
                v_bone.append(bone_name)
                row.append(v)
            rings.append(row)
        n_r = len(rings)
        for r in range(n_r):
            r_next = (r + 1) % n_r
            for i in range(segs):
                j = (i + 1) % segs
                bm.faces.new((rings[r][i], rings[r][j], rings[r_next][j], rings[r_next][i]))
        stamp_faces_matclass([f for f in bm.faces if f not in before_f], uv0_l, uv1_l, mt)
        return sm_r

    def add_conformed_patch(bone_name, x0, x1, z0, z1, y_ray_start, ray_dir, lift, mt, nu=6, nv=2, ao=0.96, flip_u=False):
        """Ray-conform a razor-thin curved UV-mapped patch right onto the suit chest/back surface!"""
        grid = []
        for j in range(nv + 1):
            fv = j / nv
            pz = z0 + (z1 - z0) * fv
            row = []
            for i in range(nu + 1):
                fu = i / nu
                px = x0 + (x1 - x0) * fu
                orig = Vector((px, y_ray_start, pz))
                hit, loc, norm, _ = body_obj.ray_cast(orig, Vector(ray_dir))
                if hit:
                    pt = loc - Vector(ray_dir).normalized() * lift
                else:
                    pt = Vector((px, -0.125 if ray_dir[1] > 0 else 0.125, pz))
                v = bm.verts.new(pt)
                v[col_l] = (ao, mt[0], mt[1], 1.0)
                v_bone.append(bone_name)
                u_val = (1.0 - fu) if flip_u else fu
                row.append((v, (u_val, fv)))
            grid.append(row)
        uv1_val = (mt[2], 1.0 - mt[3])
        for j in range(nv):
            for i in range(nu):
                v00, u00 = grid[j][i]
                v10, u10 = grid[j + 1][i]
                v11, u11 = grid[j + 1][i + 1]
                v01, u01 = grid[j][i + 1]
                if ray_dir[1] > 0:
                    f = bm.faces.new((v00, v01, v11, v10))
                    uvs = (u00, u01, u11, u10)
                else:
                    f = bm.faces.new((v00, v10, v11, v01))
                    uvs = (u00, u10, u11, u01)
                for k, lp in enumerate(f.loops):
                    lp[uv0_l].uv = uvs[k]
                    lp[uv1_l].uv = uv1_val

    def add_shell_pad(bone_name, center, rx, ry, rz, ao=0.76, mt=MAT_DARK_TECH):
        nu = 10 if is_near else (8 if lod == 0 else 5)
        nv = 6 if is_near else (6 if lod == 0 else 4)
        before_f = set(bm.faces)
        grid = []
        for j in range(nv + 1):
            fv = -1.0 + 2.0 * (j / nv)
            row = []
            for i in range(nu + 1):
                fu = -1.0 + 2.0 * (i / nu)
                ang = fu * 1.12
                r_scale = 1.0 - 0.16 * fv * fv
                px = center.x + rx * math.sin(ang) * r_scale
                py = center.y - ry * math.cos(ang) * r_scale
                pz = center.z + rz * fv
                rib = 0.0055 * (1.0 - min(1.0, abs(fu) * 1.7)) * (1.0 - min(1.0, abs(fv) * 1.4))
                if is_near:
                    rib += 0.0022 * math.cos(fv * math.pi * 2.2) * (1.0 - abs(fu) * 0.55)
                v = bm.verts.new(Vector((px, py - rib, pz)))
                v[col_l] = (ao + 0.10 * (1.0 - abs(fv)), mt[0], mt[1], 1.0)
                v_bone.append(bone_name)
                row.append(v)
            grid.append(row)
        grid_b = []
        for j in range(nv + 1):
            row = []
            for i in range(nu + 1):
                v = bm.verts.new(grid[j][i].co + Vector((0.0, 0.017, 0.0)))
                v[col_l] = (ao * 0.72, mt[0], mt[1], 1.0)
                v_bone.append(bone_name)
                row.append(v)
            grid_b.append(row)
        for j in range(nv):
            for i in range(nu):
                bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
                bm.faces.new((grid_b[j][i], grid_b[j + 1][i], grid_b[j + 1][i + 1], grid_b[j][i + 1]))
        for i in range(nu):
            bm.faces.new((grid[0][i], grid_b[0][i], grid_b[0][i + 1], grid[0][i + 1]))
            bm.faces.new((grid[nv][i], grid[nv][i + 1], grid_b[nv][i + 1], grid_b[nv][i]))
        for j in range(nv):
            bm.faces.new((grid[j][0], grid[j + 1][0], grid_b[j + 1][0], grid_b[j][0]))
            bm.faces.new((grid[j][nu], grid_b[j][nu], grid_b[j + 1][nu], grid[j + 1][nu]))
        new_f = [f for f in bm.faces if f not in before_f]
        stamp_faces_matclass(new_f, uv0_l, uv1_l, mt)

    # 1. Left & Right articulated molded Kevlar kneepads (+ twin 3D rear retaining straps on near-LOD!)
    for side in ('Left', 'Right'):
        bname = f'{side}Leg'
        upname = f'{side}UpLeg'
        kh = aw @ bones[bname].head_local
        add_shell_pad(bname, kh + Vector((0.0, -0.012, -0.022 if is_near else -0.010)), 0.066, 0.066, 0.088, 0.74, MAT_DARK_TECH)
        if is_near:
            for sz_off, fbones in ((0.036, (upname, bname)), (-0.060, (bname,))):
                strap_prof = [
                    (kh.z + sz_off - 0.010, -0.002, 0.72),
                    (kh.z + sz_off - 0.009,  0.004, 0.88),
                    (kh.z + sz_off + 0.009,  0.004, 0.90),
                    (kh.z + sz_off + 0.010, -0.002, 0.72),
                ]
                add_wrapped_band(bname, (kh.x, kh.y), strap_prof, segs=16, lift_out=0.002, filter_bones=fbones, z_tol=0.035, r_clamp=(0.048, 0.084), mt=MAT_DARK_TECH, ao_base=0.78)

    # 2. Chest/back sponsor patches (only on far LOD0/LOD1; near-LOD paints crisp logos + seams directly onto suit via tSuit!)
    if not is_near:
        nu_p = 6 if lod == 0 else 3
        add_conformed_patch('Spine01', -0.102, 0.102, 1.264, 1.318, -0.45, (0.0, 1.0, 0.0), 0.0110, MAT_MARK_SUIT, nu=nu_p, nv=2, ao=0.96, flip_u=True)
        add_conformed_patch('Spine01', -0.100, 0.100, 1.202, 1.252, -0.45, (0.0, 1.0, 0.0), 0.0110, MAT_MARK_CHEST, nu=nu_p, nv=2, ao=0.96, flip_u=True)
        add_conformed_patch('Spine01', -0.112, 0.112, 1.184, 1.196, -0.45, (0.0, 1.0, 0.0), 0.0115, MAT_SUIT_SEC, nu=nu_p, nv=1, ao=0.95)
        add_conformed_patch('Spine01', -0.115, 0.115, 1.235, 1.318, 0.45, (0.0, -1.0, 0.0), 0.0115, MAT_MARK_BACK, nu=nu_p, nv=2, ao=0.94, flip_u=False)

    # 3. FIA Waist Belt & Machined Buckle (strictly sampled from torso Spine02/Spine01/Hips vertices — NEVER hits hanging arms!)
    sp_h = aw @ bones['Spine02'].head_local
    if is_near:
        belt_prof = [
            (0.974, -0.003, 0.70),
            (0.976,  0.007, 0.88),
            (1.018,  0.007, 0.92),
            (1.020, -0.003, 0.74),
        ]
        belt_r = add_wrapped_band('Spine02', (0.0, 0.0), belt_prof, segs=24, lift_out=0.007, filter_bones=('Spine02', 'Spine01', 'Hips'), z_tol=0.055, r_clamp=(0.100, 0.188), mt=MAT_DARK_TECH, ao_base=0.82)
        # Front buckle anchored directly to the belt's sampled front radius (angle = -pi/2 -> bin 3*segs//4)
        front_r = belt_r[(3 * 24) // 4]
        by_front = -(front_r + 0.017)
        add_box('Spine02', Vector((0.0, by_front, 0.997)), (0.066, 0.012, 0.050), (0, 0, 0), 0.94, MAT_METAL)
        add_box('Spine02', Vector((0.0, by_front - 0.005, 0.997)), (0.042, 0.007, 0.030), (0, 0, 0), 0.96, MAT_SUIT_SEC)
        # Side webbing keeper loops hugging belt contour
        for sx in (-1.0, 1.0):
            add_box('Spine02', Vector((sx * 0.092, by_front + 0.018, 0.997)), (0.014, 0.016, 0.052), (0, 0, sx * -0.45), 0.84, MAT_DARK_TECH)
    else:
        nu_p = 6 if lod == 0 else 3
        add_conformed_patch('Spine02', -0.135, 0.135, 0.980, 1.016, -0.45, (0.0, 1.0, 0.0), 0.0110, MAT_DARK_TECH, nu=nu_p, nv=1, ao=0.84)
        add_conformed_patch('Spine02', -0.036, 0.036, 0.978, 1.018, -0.45, (0.0, 1.0, 0.0), 0.0135, MAT_SUIT_SEC, nu=2, nv=1, ao=0.96)
        add_conformed_patch('Spine02', -0.125, 0.125, 0.982, 1.016, 0.45, (0.0, -1.0, 0.0), 0.0115, MAT_DARK_TECH, nu=nu_p, nv=1, ao=0.82)

    # 4. Hip pit-radio intercom transceiver box on Spine02 (tucked snug on rear-left belt)
    radio_c = sp_h + Vector((0.146, 0.066, -0.016))
    add_box('Spine02', radio_c, (0.034, 0.048, 0.088), (0, 0, 0.25), 0.78, MAT_DARK_TECH)
    if is_near:
        add_box('Spine02', radio_c + Vector((0.013, 0.004, 0.006)), (0.009, 0.032, 0.048), (0, 0, 0.25), 0.88, MAT_SUIT_SEC)
        add_cyl_g('Spine02', radio_c + Vector((0.002, -0.012, 0.044)), radio_c + Vector((0.002, -0.012, 0.058)), 0.0065, 0.0055, 8, 0.92, MAT_METAL)
        add_cyl_g('Spine02', radio_c + Vector((0.005,  0.006, 0.044)), radio_c + Vector((0.005,  0.006, 0.056)), 0.0055, 0.0045, 8, 0.92, MAT_METAL)
        add_cyl_g('Spine02', radio_c + Vector((0.006,  0.016, 0.044)), radio_c + Vector((0.013,  0.024, 0.135)), 0.0038, 0.0018, 6, 0.76, MAT_DARK_TECH)

    # 5. Seamless skinned FIA Nomex balaclava neck column (athletic neck proportion, tucked cleanly into helmet base)
    nk_h = aw @ bones['neck'].head_local
    nk_segs = 22 if is_near else (20 if lod == 0 else 10)
    neck_rings = [
        (-0.036, 0.064, 0.066, 'Spine', 0.62),
        ( 0.008, 0.060, 0.062, 'neck',  0.66),
        ( 0.048, 0.059, 0.061, 'neck',  0.70),
        ( 0.088, 0.060, 0.062, 'Head',  0.64),
    ] if is_near else [
        (-0.038, 0.062, 0.064, 'Spine', 0.62),
        ( 0.008, 0.056, 0.058, 'neck',  0.66),
        ( 0.056, 0.055, 0.057, 'neck',  0.70),
        ( 0.114, 0.056, 0.058, 'Head',  0.64),
    ]
    n_rows = []
    before_nk = set(bm.faces)
    for nz, rx_n, ry_n, bn_n, ao_n in neck_rings:
        row = []
        for i in range(nk_segs):
            a = 2.0 * math.pi * i / nk_segs
            p = nk_h + Vector((rx_n * math.cos(a), ry_n * math.sin(a) + 0.006, nz))
            v = bm.verts.new(p)
            v[col_l] = (ao_n, MAT_BALACLAVA[0], MAT_BALACLAVA[1], 1.0)
            v_bone.append(bn_n)
            row.append(v)
        n_rows.append(row)
    for r in range(len(n_rows) - 1):
        for i in range(nk_segs):
            j = (i + 1) % nk_segs
            bm.faces.new((n_rows[r][i], n_rows[r][j], n_rows[r + 1][j], n_rows[r + 1][i]))
    stamp_faces_matclass([f for f in bm.faces if f not in before_nk], uv0_l, uv1_l, MAT_BALACLAVA)

    # 5b. Sculpted FIA Nomex mandarin stand-collar ring (+ upper accent piping & Velcro closure tab on near-LOD!)
    col_rings = [
        (-0.052, 0.104, 0.102, 'Spine', 0.80),
        (-0.020, 0.092, 0.090, 'Spine', 0.88),
        ( 0.008, 0.084, 0.084, 'Spine', 0.94),
        ( 0.032, 0.079, 0.079, 'Spine', 0.96),
        ( 0.038, 0.075, 0.075, 'Spine', 0.92),
        ( 0.036, 0.064, 0.066, 'Spine', 0.72),
    ] if is_near else [
        (-0.024, 0.086, 0.086, 'Spine', 0.84),
        ( 0.008, 0.079, 0.079, 'Spine', 0.94),
        ( 0.032, 0.075, 0.075, 'Spine', 0.96),
        ( 0.034, 0.062, 0.064, 'Spine', 0.72),
    ]
    c_rows = []
    before_col = set(bm.faces)
    for cz, rx_c, ry_c, bn_c, ao_c in col_rings:
        row = []
        for i in range(nk_segs):
            a = 2.0 * math.pi * i / nk_segs
            p = nk_h + Vector((rx_c * math.cos(a), ry_c * math.sin(a) + 0.006, cz))
            v = bm.verts.new(p)
            v[col_l] = (ao_c, MAT_SUIT_PRI[0], MAT_SUIT_PRI[1], 1.0)
            v_bone.append(bn_c)
            row.append(v)
        c_rows.append(row)
    for r in range(len(c_rows) - 1):
        for i in range(nk_segs):
            j = (i + 1) % nk_segs
            bm.faces.new((c_rows[r][i], c_rows[r][j], c_rows[r + 1][j], c_rows[r + 1][i]))
    stamp_faces_matclass([f for f in bm.faces if f not in before_col], uv0_l, uv1_l, MAT_SUIT_PRI)

    if is_near:
        pip_rows = []
        before_pip = set(bm.faces)
        for cz, rx_p, ry_p in ((0.029, 0.082, 0.082), (0.037, 0.080, 0.080), (0.039, 0.073, 0.073)):
            row = []
            for i in range(nk_segs):
                a = 2.0 * math.pi * i / nk_segs
                p = nk_h + Vector((rx_p * math.cos(a), ry_p * math.sin(a) + 0.006, cz))
                v = bm.verts.new(p)
                v[col_l] = (0.95, MAT_SUIT_SEC[0], MAT_SUIT_SEC[1], 1.0)
                v_bone.append('Spine')
                row.append(v)
            pip_rows.append(row)
        for r in range(len(pip_rows) - 1):
            for i in range(nk_segs):
                j = (i + 1) % nk_segs
                bm.faces.new((pip_rows[r][i], pip_rows[r][j], pip_rows[r + 1][j], pip_rows[r + 1][i]))
        stamp_faces_matclass([f for f in bm.faces if f not in before_pip], uv0_l, uv1_l, MAT_SUIT_SEC)
        add_box('Spine', nk_h + Vector((0.0, -0.077, 0.017)), (0.056, 0.012, 0.028), (0, 0, 0), 0.90, MAT_DARK_TECH)

    # 6. Modeled FIA Nomex glove wrist Velcro cuff straps
    for side in ('Left', 'Right'):
        hb = bones[f'{side}Hand']
        wh = aw @ hb.head_local
        wt = aw @ hb.tail_local
        w_dir = (wt - wh).normalized()
        q_w = Vector((0, 0, 1)).rotation_difference(w_dir)
        m_cuff = Matrix.Translation(wh - w_dir * 0.012) @ q_w.to_matrix().to_4x4()
        c_segs = 14 if (is_near or lod == 0) else 8
        cuff_prof = [
            (-0.019, 0.035, 0.030, f'{side}ForeArm', 0.72),
            (-0.015, 0.045, 0.039, f'{side}ForeArm', 0.86),
            ( 0.015, 0.044, 0.038, f'{side}Hand',    0.90),
            ( 0.019, 0.034, 0.029, f'{side}Hand',    0.72),
        ]
        wf_rows = []
        before_c = set(bm.faces)
        for cz, rx_w, ry_w, bn_w, ao_w in cuff_prof:
            row = []
            for i in range(c_segs):
                a = 2.0 * math.pi * i / c_segs
                v = bm.verts.new(m_cuff @ Vector((rx_w * math.cos(a), ry_w * math.sin(a), cz)))
                v[col_l] = (ao_w, MAT_DARK_TECH[0], MAT_DARK_TECH[1], 1.0)
                v_bone.append(bn_w)
                row.append(v)
            wf_rows.append(row)
        for r in range(len(wf_rows) - 1):
            for i in range(c_segs):
                j = (i + 1) % c_segs
                bm.faces.new((wf_rows[r][i], wf_rows[r][j], wf_rows[r + 1][j], wf_rows[r + 1][i]))
        stamp_faces_matclass([f for f in bm.faces if f not in before_c], uv0_l, uv1_l, MAT_DARK_TECH)

    # 7. Near-LOD 3D Boot Ankle Velcro Straps (hugs ankle cuff cleanly; sculpted boots handle sole/heel silhouette!)
    if is_near:
        for side in ('Left', 'Right'):
            fb = bones[f'{side}Foot']
            fh = aw @ fb.head_local
            foot_bones = (f'{side}Foot', f'{side}Leg')
            ankle_prof = [
                (fh.z + 0.024, -0.002, 0.72),
                (fh.z + 0.026,  0.004, 0.88),
                (fh.z + 0.048,  0.004, 0.90),
                (fh.z + 0.050, -0.002, 0.72),
            ]
            add_wrapped_band(f'{side}Foot', (fh.x, fh.y + 0.008), ankle_prof, segs=16, lift_out=0.002, filter_bones=foot_bones, z_tol=0.028, r_clamp=(0.036, 0.064), mt=MAT_DARK_TECH, ao_base=0.78)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(f'MechGear_L{lod}')
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    me.update()

    ob = bpy.data.objects.new(f'MechGear_L{lod}', me)
    bpy.context.collection.objects.link(ob)
    groups = {}
    for idx, bn in enumerate(v_bone):
        groups.setdefault(bn, []).append(idx)
    for bn, idxs in groups.items():
        vg = ob.vertex_groups.new(name=bn)
        vg.add(idxs, 1.0, 'REPLACE')
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = arm_obj
    return ob


# ---------------------------------------------------------------------------
# 4. World-Space Analytical 2-Bone IK + Grounded Pose Solver
# ---------------------------------------------------------------------------

def reset_pose(arm_obj):
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
        pb.location = Vector((0.0, 0.0, 0.0))
        pb.scale = Vector((1.0, 1.0, 1.0))
    bpy.context.view_layer.update()


def rotate_bone_world(arm_obj, bone_name, world_axis, angle_deg):
    pb = arm_obj.pose.bones.get(bone_name)
    if pb is None or abs(angle_deg) < 1e-4:
        return
    bpy.context.view_layer.update()
    dq_w = Quaternion(Vector(world_axis).normalized(), math.radians(angle_deg))
    m_cur = (arm_obj.matrix_world @ pb.matrix).to_3x3()
    dq_loc = (m_cur.inverted() @ dq_w.to_matrix() @ m_cur).to_quaternion()
    pb.rotation_quaternion = (pb.rotation_quaternion @ dq_loc).normalized()
    bpy.context.view_layer.update()


def aim_bone_world(arm_obj, bone_name, target_dir_world, blend=1.0):
    pb = arm_obj.pose.bones.get(bone_name)
    if pb is None:
        return
    bpy.context.view_layer.update()
    aw = arm_obj.matrix_world
    cur_dir = ((aw @ pb.tail) - (aw @ pb.head)).normalized()
    tgt_dir = Vector(target_dir_world).normalized()
    dq_w = cur_dir.rotation_difference(tgt_dir)
    if blend < 1.0:
        dq_w = Quaternion((1, 0, 0, 0)).slerp(dq_w, blend)
    m_cur = (aw @ pb.matrix).to_3x3()
    dq_loc = (m_cur.inverted() @ dq_w.to_matrix() @ m_cur).to_quaternion()
    pb.rotation_quaternion = (pb.rotation_quaternion @ dq_loc).normalized()
    bpy.context.view_layer.update()


def solve_2bone_ik(arm_obj, upper_name, lower_name, end_name, target_world, pole_world):
    bpy.context.view_layer.update()
    aw = arm_obj.matrix_world
    pb_u = arm_obj.pose.bones[upper_name]
    pb_l = arm_obj.pose.bones[lower_name]
    pb_e = arm_obj.pose.bones[end_name]

    A = aw @ pb_u.head
    B = aw @ pb_l.head
    C = aw @ pb_e.head
    T = Vector(target_world)
    P = Vector(pole_world)

    L1 = (B - A).length
    L2 = (C - B).length
    at = T - A
    d = clamp(at.length, abs(L1 - L2) + 0.015, L1 + L2 - 0.008)
    at_dir = at.normalized()

    ap = P - A
    pole_perp = ap - at_dir * ap.dot(at_dir)
    if pole_perp.length < 1e-4:
        pole_perp = Vector((0.0, -1.0, 0.0))
    pole_perp.normalize()

    cos_a = clamp((L1 * L1 + d * d - L2 * L2) / (2.0 * L1 * d), -1.0, 1.0)
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    B_new = A + at_dir * (L1 * cos_a) + pole_perp * (L1 * sin_a)

    aim_bone_world(arm_obj, upper_name, B_new - A)
    bpy.context.view_layer.update()
    B_actual = aw @ pb_l.head
    aim_bone_world(arm_obj, lower_name, T - B_actual)
    bpy.context.view_layer.update()


def curl_fingers(arm_obj, side, curl_deg, thumb_deg=None, splay_close=1.0):
    """Close T-pose starfish finger splay first, then curl all 4 fingers + thumb into a natural Nomex glove grip."""
    if thumb_deg is None:
        thumb_deg = curl_deg * 0.62
    bpy.context.view_layer.update()
    aw = arm_obj.matrix_world
    hand = arm_obj.pose.bones[f'{side}Hand']
    mid1 = arm_obj.pose.bones[f'{side}HandMiddle1']
    mid_dir = ((aw @ mid1.tail) - (aw @ mid1.head)).normalized()

    # 1. Close starfish splay by pulling Index, Ring, Pinky proximal directions snugly toward Middle1
    if splay_close > 0.01:
        for fname, bld in (('Index', 0.46), ('Ring', 0.50), ('Pinky', 0.64)):
            pb = arm_obj.pose.bones.get(f'{side}Hand{fname}1')
            if pb:
                cur_d = ((aw @ pb.tail) - (aw @ pb.head)).normalized()
                tgt = cur_d.lerp(mid_dir, clamp(bld * splay_close, 0.0, 0.85)).normalized()
                aim_bone_world(arm_obj, f'{side}Hand{fname}1', tgt, blend=1.0)
        bpy.context.view_layer.update()

    # 2. Curl all 4 fingers cleanly around knuckle line with natural cascade (Pinky curls deeper than Index)
    idx = arm_obj.pose.bones[f'{side}HandIndex1']
    pnk = arm_obj.pose.bones[f'{side}HandPinky1']
    curl_ax = ((aw @ idx.head) - (aw @ pnk.head)).normalized()
    if side == 'Right':
        curl_ax = -curl_ax

    for fname, fmult in (('Index', 0.90), ('Middle', 1.00), ('Ring', 1.08), ('Pinky', 1.16)):
        for lvl, mult in ((1, 0.78), (2, 0.90), (3, 0.62)):
            rotate_bone_world(arm_obj, f'{side}Hand{fname}{lvl}', curl_ax, curl_deg * fmult * mult)

    # 3. Oppose thumb cleanly across Index/Middle fingers using sign-proof world-space bone targets
    #    (never sticks outward on either Left or Right hand!)
    th1 = arm_obj.pose.bones.get(f'{side}HandThumb1')
    th2 = arm_obj.pose.bones.get(f'{side}HandThumb2')
    th3 = arm_obj.pose.bones.get(f'{side}HandThumb3')
    idx2 = arm_obj.pose.bones.get(f'{side}HandIndex2')
    mid2 = arm_obj.pose.bones.get(f'{side}HandMiddle2')
    idx3 = arm_obj.pose.bones.get(f'{side}HandIndex3')
    grip_k = clamp(curl_deg / 75.0, 0.25, 1.0)
    if th1 and idx2 and mid2:
        bpy.context.view_layer.update()
        cur_th1 = ((aw @ th1.tail) - (aw @ th1.head)).normalized()
        tgt1 = ((aw @ idx2.head).lerp(aw @ mid2.head, 0.35) - (aw @ th1.head)).normalized()
        aim_bone_world(arm_obj, f'{side}HandThumb1', cur_th1.lerp(tgt1, 0.55 + 0.25 * grip_k).normalized(), blend=1.0)
        bpy.context.view_layer.update()
    if th2 and mid2 and idx3:
        cur_th2 = ((aw @ th2.tail) - (aw @ th2.head)).normalized()
        tgt2 = ((aw @ mid2.head).lerp(aw @ idx3.head, 0.50) - (aw @ th2.head)).normalized()
        aim_bone_world(arm_obj, f'{side}HandThumb2', cur_th2.lerp(tgt2, 0.58 + 0.28 * grip_k).normalized(), blend=1.0)
        bpy.context.view_layer.update()
    if th3 and mid2 and idx3:
        cur_th3 = ((aw @ th3.tail) - (aw @ th3.head)).normalized()
        tgt3 = ((aw @ mid2.tail).lerp(aw @ idx3.tail, 0.45) - (aw @ th3.head)).normalized()
        aim_bone_world(arm_obj, f'{side}HandThumb3', cur_th3.lerp(tgt3, 0.62 + 0.28 * grip_k).normalized(), blend=1.0)
        bpy.context.view_layer.update()


def level_feet(arm_obj, l_pitch=0.0, r_pitch=0.0):
    for foot_name, toe_name, extra in (('LeftFoot', 'LeftToeBase', l_pitch), ('RightFoot', 'RightToeBase', r_pitch)):
        pb = arm_obj.pose.bones.get(foot_name)
        if not pb:
            continue
        bpy.context.view_layer.update()
        aw = arm_obj.matrix_world
        dir_cur = ((aw @ pb.tail) - (aw @ pb.head)).normalized()
        # Keep boot soles flush with z=0 asphalt (-20 deg natural ankle->ball slope; kneeling back foot pitches toes down)
        tgt = Vector((dir_cur.x * 0.28, -1.0, math.sin(math.radians(-20.0 + extra)))).normalized()
        aim_bone_world(arm_obj, foot_name, tgt, blend=0.92)
        pb_toe = arm_obj.pose.bones.get(toe_name)
        if pb_toe:
            bpy.context.view_layer.update()
            t_cur = ((aw @ pb_toe.tail) - (aw @ pb_toe.head)).normalized()
            t_z = math.sin(math.radians(extra * 0.35)) if abs(extra) > 5.0 else 0.0
            aim_bone_world(arm_obj, toe_name, Vector((t_cur.x * 0.25, -1.0, t_z)).normalized(), blend=0.88)


def pose_mechanic(arm_obj, spec):
    reset_pose(arm_obj)
    pb_hips = arm_obj.pose.bones['Hips']

    dh = Vector(spec.get('hips_d', (0.0, 0.0, 0.0)))
    m_h_inv = (arm_obj.matrix_world @ arm_obj.data.bones['Hips'].matrix_local).to_3x3().inverted()
    pb_hips.location = m_h_inv @ dh
    bpy.context.view_layer.update()

    # Right-hand rule around +X (mechanic's left): +pitch tilts +Z spine FORWARD toward -Y (into the car/wheel!)
    # and -head_p counter-tilts the neck/head UPWARD so the mechanic looks straight ahead at the hub/nose.
    pitch = spec.get('pitch', 0.0)
    yaw = spec.get('yaw', 0.0)
    roll = spec.get('roll', 0.0)
    for bn, w in (('Hips', 0.22), ('Spine02', 0.26), ('Spine01', 0.28), ('Spine', 0.24)):
        if abs(pitch) > 0.1:
            rotate_bone_world(arm_obj, bn, (1, 0, 0), pitch * w)
        if abs(yaw) > 0.1:
            rotate_bone_world(arm_obj, bn, (0, 0, 1), yaw * w)
        if abs(roll) > 0.1:
            rotate_bone_world(arm_obj, bn, (0, -1, 0), roll * w)

    head_p = spec.get('head_pitch', pitch * 0.65)
    head_y = spec.get('head_yaw', 0.0)
    rotate_bone_world(arm_obj, 'neck', (1, 0, 0), -head_p * 0.45)
    rotate_bone_world(arm_obj, 'Head', (1, 0, 0), -head_p * 0.55)
    if abs(head_y) > 0.1:
        rotate_bone_world(arm_obj, 'neck', (0, 0, 1), head_y * 0.4)
        rotate_bone_world(arm_obj, 'Head', (0, 0, 1), head_y * 0.6)

    lf = spec.get('l_foot', (0.17, -0.02, 0.10))
    rf = spec.get('r_foot', (-0.17, -0.02, 0.10))
    lk_pole = spec.get('l_knee_pole', (0.28, -0.75, 0.48))
    rk_pole = spec.get('r_knee_pole', (-0.28, -0.75, 0.48))
    solve_2bone_ik(arm_obj, 'LeftUpLeg', 'LeftLeg', 'LeftFoot', lf, lk_pole)
    solve_2bone_ik(arm_obj, 'RightUpLeg', 'RightLeg', 'RightFoot', rf, rk_pole)
    level_feet(arm_obj, spec.get('l_foot_pitch', 0.0), spec.get('r_foot_pitch', 0.0))

    # Natural clavicle protraction when arms reach forward so upper deltoids flow smoothly (no boxy corner)
    if 'l_hand' in spec and spec['l_hand'][1] < -0.18:
        rotate_bone_world(arm_obj, 'LeftShoulder', (0, 0, 1), -10.0)
        rotate_bone_world(arm_obj, 'LeftShoulder', (0, -1, 0), -5.0)
    if 'r_hand' in spec and spec['r_hand'][1] < -0.18:
        rotate_bone_world(arm_obj, 'RightShoulder', (0, 0, 1), 10.0)
        rotate_bone_world(arm_obj, 'RightShoulder', (0, -1, 0), 5.0)

    if 'l_hand' in spec:
        solve_2bone_ik(arm_obj, 'LeftArm', 'LeftForeArm', 'LeftHand',
                       spec['l_hand'], spec.get('l_elbow_pole', (0.48, 0.20, 1.02)))
    if 'r_hand' in spec:
        solve_2bone_ik(arm_obj, 'RightArm', 'RightForeArm', 'RightHand',
                       spec['r_hand'], spec.get('r_elbow_pole', (-0.48, 0.20, 1.02)))

    # Optional wrist roll / aim so palms orient naturally onto tyres, wheel guns, car airbox, and jack bars
    if 'l_hand_aim' in spec:
        aim_bone_world(arm_obj, 'LeftHand', spec['l_hand_aim'], blend=0.80)
    if 'r_hand_aim' in spec:
        aim_bone_world(arm_obj, 'RightHand', spec['r_hand_aim'], blend=0.80)
    if 'l_hand_roll' in spec:
        pb = arm_obj.pose.bones['LeftHand']
        ax = ((arm_obj.matrix_world @ pb.tail) - (arm_obj.matrix_world @ pb.head)).normalized()
        rotate_bone_world(arm_obj, 'LeftHand', ax, spec['l_hand_roll'])
    if 'r_hand_roll' in spec:
        pb = arm_obj.pose.bones['RightHand']
        ax = ((arm_obj.matrix_world @ pb.tail) - (arm_obj.matrix_world @ pb.head)).normalized()
        rotate_bone_world(arm_obj, 'RightHand', ax, spec['r_hand_roll'])

    splay = spec.get('splay_close', 1.0)
    curl_fingers(arm_obj, 'Left', spec.get('l_curl', spec.get('curl', 44.0)), splay_close=splay)
    curl_fingers(arm_obj, 'Right', spec.get('r_curl', spec.get('curl', 44.0)), splay_close=splay)
    bpy.context.view_layer.update()


POSE_SPECS = {
    'Crew_StandIdle': dict(
        # Relaxed garage stance, arms bent naturally beside hips (zero stiff T-pose or mannequin reach)
        hips_d=(0.0, 0.0, -0.02), pitch=3.0, yaw=5.0, head_pitch=2.0, head_yaw=-6.0,
        l_foot=(0.16, -0.02, 0.11), r_foot=(-0.16, 0.04, 0.11),
        l_hand=(0.24, -0.05, 0.82), r_hand=(-0.23, -0.07, 0.83),
        l_elbow_pole=(0.42, 0.26, 1.12), r_elbow_pole=(-0.42, 0.26, 1.12),
        curl=46.0,
    ),
    'Crew_StandReady': dict(
        # Standing pit chief / lollipop / light operator: left hand braced on hip radio belt,
        # right hand cleanly up at helmet comms earcup / release button (zero zombie reach!)
        hips_d=(0.0, 0.0, -0.04), pitch=4.0, yaw=-4.0, head_pitch=3.0, head_yaw=4.0,
        l_foot=(0.18, -0.05, 0.11), r_foot=(-0.18, 0.06, 0.11),
        l_knee_pole=(0.28, -0.78, 0.46), r_knee_pole=(-0.28, -0.72, 0.46),
        l_hand=(0.20, -0.06, 0.96), r_hand=(-0.16, -0.11, 1.46),
        l_elbow_pole=(0.44, 0.20, 1.08), r_elbow_pole=(-0.44, -0.14, 1.16),
        l_hand_aim=(-0.3, -0.5, -0.8), r_hand_aim=(0.55, 0.25, 0.75),
        l_curl=56.0, r_curl=48.0,
    ),
    'Crew_WalkA': dict(
        # Brisk athletic pit jog with bent runner's elbows & closed fists
        hips_d=(0.0, 0.0, -0.07), pitch=14.0, yaw=-8.0, head_pitch=10.0, head_yaw=6.0,
        l_foot=(0.15, -0.25, 0.12), r_foot=(-0.15, 0.25, 0.15),
        l_knee_pole=(0.22, -0.82, 0.48), r_knee_pole=(-0.22, -0.35, 0.44),
        l_hand=(0.25, 0.12, 0.96), r_hand=(-0.20, -0.26, 0.98),
        l_elbow_pole=(0.46, 0.42, 1.06), r_elbow_pole=(-0.44, 0.18, 0.98),
        curl=56.0, r_foot_pitch=-24.0,
    ),
    'Crew_WalkB': dict(
        hips_d=(0.0, 0.0, -0.07), pitch=14.0, yaw=8.0, head_pitch=10.0, head_yaw=-6.0,
        l_foot=(0.15, 0.25, 0.15), r_foot=(-0.15, -0.25, 0.12),
        l_knee_pole=(0.22, -0.35, 0.44), r_knee_pole=(-0.22, -0.82, 0.48),
        l_hand=(0.20, -0.26, 0.98), r_hand=(-0.25, 0.12, 0.96),
        l_elbow_pole=(0.44, 0.18, 0.98), r_elbow_pole=(-0.46, 0.42, 1.06),
        curl=56.0, l_foot_pitch=-24.0,
    ),
    'Crew_GunnerReady': dict(
        # Low one-knee kneel ready (also used for crouched front-wing adjusters beside endplates):
        # Torso leans athletically FORWARD (+pitch) over left thigh, right knee grounded flat on asphalt!
        hips_d=(0.0, 0.06, -0.46), pitch=20.0, yaw=4.0, head_pitch=14.0,
        l_foot=(0.32, -0.24, 0.10), r_foot=(-0.18, 0.38, 0.12),
        l_knee_pole=(0.56, -0.82, 0.44), r_knee_pole=(-0.22, -0.58, 0.05),
        l_hand=(0.10, -0.46, 0.52), r_hand=(-0.03, -0.38, 0.48),
        l_elbow_pole=(0.44, -0.02, 0.68), r_elbow_pole=(-0.40, 0.06, 0.64),
        l_hand_aim=(-0.3, -1.0, -0.15), r_hand_aim=(0.15, -1.0, -0.15),
        curl=72.0, r_foot_pitch=-52.0,
    ),
    'Crew_GunnerWork': dict(
        # Iconic real-F1 wheel gunner kneeling solidly on right knee, leaning FORWARD into the wheel nut,
        # left knee splayed cleanly outside left arm (zero kneepad/gun overlap!)
        hips_d=(0.0, 0.04, -0.50), pitch=26.0, yaw=4.0, head_pitch=18.0,
        l_foot=(0.34, -0.26, 0.10), r_foot=(-0.18, 0.42, 0.13),
        l_knee_pole=(0.58, -0.84, 0.42), r_knee_pole=(-0.22, -0.60, 0.03),
        l_hand=(0.10, -0.50, 0.44), r_hand=(-0.02, -0.42, 0.39),
        l_elbow_pole=(0.44, -0.06, 0.60), r_elbow_pole=(-0.38, 0.02, 0.58),
        l_hand_aim=(-0.25, -1.0, -0.15), r_hand_aim=(0.10, -1.0, -0.10),
        curl=78.0, r_foot_pitch=-56.0,
    ),
    'Crew_TyreHold': dict(
        # Tyre-ON: athletic forward crouch, wide flat boots, gloved palms at X=+-0.355 m cupping outer
        # 9-and-3 o'clock rubber tread of 72 cm F1 wheel (zero rim or sidewall clipping!)
        hips_d=(0.0, 0.08, -0.34), pitch=30.0, yaw=0.0, head_pitch=20.0,
        l_foot=(0.28, -0.14, 0.10), r_foot=(-0.28, 0.14, 0.10),
        l_knee_pole=(0.44, -0.88, 0.42), r_knee_pole=(-0.44, -0.78, 0.42),
        l_hand=(0.385, -0.46, 0.58), r_hand=(-0.385, -0.46, 0.58),
        l_elbow_pole=(0.60, -0.02, 0.78), r_elbow_pole=(-0.60, -0.02, 0.78),
        l_hand_aim=(-0.30, -0.95, -0.08), r_hand_aim=(0.30, -0.95, -0.08),
        curl=54.0,
    ),
    'Crew_TyreEmpty': dict(
        # Tyre-OFF: deep athletic catcher crouch leaning FORWARD into hub, wide flat boots, hands poised to pull wheel off
        hips_d=(0.0, 0.08, -0.38), pitch=34.0, yaw=0.0, head_pitch=22.0,
        l_foot=(0.28, -0.15, 0.10), r_foot=(-0.28, 0.15, 0.10),
        l_knee_pole=(0.44, -0.88, 0.40), r_knee_pole=(-0.44, -0.78, 0.40),
        l_hand=(0.32, -0.48, 0.50), r_hand=(-0.32, -0.48, 0.50),
        l_elbow_pole=(0.56, -0.02, 0.72), r_elbow_pole=(-0.56, -0.02, 0.72),
        l_hand_aim=(-0.32, -0.92, -0.16), r_hand_aim=(0.32, -0.92, -0.16),
        curl=52.0,
    ),
    'Crew_JackReady': dict(
        # Front/Rear jackman: braced low athletic split lunge leaning FORWARD onto raised jack T-handlebar
        hips_d=(0.0, 0.08, -0.26), pitch=26.0, yaw=0.0, head_pitch=18.0,
        l_foot=(0.24, -0.24, 0.10), r_foot=(-0.24, 0.24, 0.10),
        l_knee_pole=(0.34, -0.86, 0.42), r_knee_pole=(-0.34, -0.62, 0.40),
        l_hand=(0.21, -0.46, 0.70), r_hand=(-0.21, -0.46, 0.70),
        l_elbow_pole=(0.48, -0.04, 0.86), r_elbow_pole=(-0.48, -0.04, 0.86),
        l_hand_aim=(0.0, -1.0, -0.26), r_hand_aim=(0.0, -1.0, -0.26),
        curl=76.0,
    ),
    'Crew_JackLift': dict(
        # Jackman counterbalance: wide athletic squat driving T-bar firmly down to lift car nose/rear, boots flat!
        hips_d=(0.0, 0.12, -0.36), pitch=18.0, yaw=0.0, head_pitch=12.0,
        l_foot=(0.25, -0.26, 0.10), r_foot=(-0.25, 0.26, 0.10),
        l_knee_pole=(0.36, -0.90, 0.42), r_knee_pole=(-0.36, -0.58, 0.38),
        l_hand=(0.21, -0.42, 0.54), r_hand=(-0.21, -0.42, 0.54),
        l_elbow_pole=(0.48, 0.04, 0.76), r_elbow_pole=(-0.48, 0.04, 0.76),
        l_hand_aim=(0.0, -1.0, -0.38), r_hand_aim=(0.0, -1.0, -0.38),
        curl=80.0,
    ),
    'Crew_Stabilizer': dict(
        # Sidepod / airbox stabilizers: braced forward athletic stance, boots flat, palms resting firmly on sidepod/airbox
        hips_d=(0.0, 0.05, -0.18), pitch=24.0, yaw=0.0, head_pitch=16.0,
        l_foot=(0.25, -0.12, 0.10), r_foot=(-0.25, 0.12, 0.10),
        l_knee_pole=(0.36, -0.86, 0.46), r_knee_pole=(-0.36, -0.78, 0.46),
        l_hand=(0.23, -0.46, 0.88), r_hand=(-0.23, -0.46, 0.88),
        l_elbow_pole=(0.48, -0.02, 0.96), r_elbow_pole=(-0.48, -0.02, 0.96),
        l_hand_aim=(-0.08, -0.88, -0.46), r_hand_aim=(0.08, -0.88, -0.46),
        curl=28.0,
    ),
}


def compute_angle_weighted_loop_normals(me, sharp_angle_deg=None):
    """Compute true angle-weighted smooth vertex normals welded by quantized position.
    If sharp_angle_deg is provided, split edges whose adjacent face dihedral exceeds that threshold
    (e.g. visor rims, earcup flat end caps, belt hardware, mechanical equipment)."""
    cos_thresh = math.cos(math.radians(sharp_angle_deg)) if sharp_angle_deg is not None else -2.0

    # Precompute face normals and vertex corners
    f_normals = []
    f_verts = []
    for p in me.polygons:
        vs = list(p.vertices)
        f_verts.append(vs)
        f_normals.append(p.normal.copy())

    # Group faces by quantized vertex position (welding UV/attribute seam duplicates!)
    pos_faces = {}
    v_keys = []
    for v in me.vertices:
        k = (round(v.co.x * 2000.0), round(v.co.y * 2000.0), round(v.co.z * 2000.0))
        v_keys.append(k)
        pos_faces.setdefault(k, [])

    # Accumulate angle-weighted contribution of each polygon corner
    for fi, vs in enumerate(f_verts):
        fn = f_normals[fi]
        if fn.length_squared < 1e-12:
            continue
        nv = len(vs)
        for ci in range(nv):
            vi = vs[ci]
            v_prev = me.vertices[vs[(ci - 1) % nv]].co
            v_curr = me.vertices[vi].co
            v_next = me.vertices[vs[(ci + 1) % nv]].co
            e1 = v_prev - v_curr
            e2 = v_next - v_curr
            l1, l2 = e1.length, e2.length
            ang = math.acos(clamp(e1.dot(e2) / (l1 * l2), -1.0, 1.0)) if (l1 > 1e-7 and l2 > 1e-7) else 1.0
            pos_faces[v_keys[vi]].append((fn, ang))

    # Build per-loop normals
    loop_normals = []
    if sharp_angle_deg is None:
        # Fully welded smooth angle-weighted normals across the entire mesh (suit, gloves, boots)
        welded = {}
        for k, flist in pos_faces.items():
            acc = Vector((0.0, 0.0, 0.0))
            for fn, ang in flist:
                acc += fn * ang
            welded[k] = acc.normalized() if acc.length_squared > 1e-12 else Vector((0.0, 0.0, 1.0))
        for p in me.polygons:
            for li in p.loop_indices:
                vi = me.loops[li].vertex_index
                loop_normals.append(welded[v_keys[vi]])
    else:
        for fi, p in enumerate(me.polygons):
            fn0 = f_normals[fi]
            for li in p.loop_indices:
                vi = me.loops[li].vertex_index
                acc = Vector((0.0, 0.0, 0.0))
                for fn, ang in pos_faces[v_keys[vi]]:
                    if fn.dot(fn0) >= cos_thresh:
                        acc += fn * ang
                loop_normals.append(acc.normalized() if acc.length_squared > 1e-12 else fn0)

    for p in me.polygons:
        p.use_smooth = True
    me.normals_split_custom_set(loop_normals)
    me.update()


def bake_pose_mesh(name, arm_obj, body_obj, helm_obj, gear_obj, spec, target_tris_body, export_mat, lod=0):
    """Pose high-res rig -> apply armature -> smooth decimate -> welded angle-weighted normals -> ground at Z=0."""
    pose_mechanic(arm_obj, spec)
    depsgraph = bpy.context.evaluated_depsgraph_get()

    aw = arm_obj.matrix_world
    lh_raw = aw @ arm_obj.pose.bones['LeftHand'].head
    rh_raw = aw @ arm_obj.pose.bones['RightHand'].head

    def eval_to_obj(src_obj, tmp_name):
        eo = src_obj.evaluated_get(depsgraph)
        me = bpy.data.meshes.new_from_object(eo, preserve_all_data_layers=True, depsgraph=depsgraph)
        ob = bpy.data.objects.new(tmp_name, me)
        bpy.context.collection.objects.link(ob)
        return ob

    b_copy = eval_to_obj(body_obj, f'{name}_body_tmp')
    h_copy = eval_to_obj(helm_obj, f'{name}_helm_tmp')
    g_copy = eval_to_obj(gear_obj, f'{name}_gear_tmp')

    cur_tris = sum(max(1, len(p.vertices) - 2) for p in b_copy.data.polygons)
    if cur_tris > target_tris_body:
        mod = b_copy.modifiers.new('Decimate', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = clamp(target_tris_body / float(cur_tris), 0.008, 1.0)
        mod.use_collapse_triangulate = True
        if lod <= 0 and '_DecimateMask' in b_copy.vertex_groups:
            mod.vertex_group = '_DecimateMask'
            mod.vertex_group_factor = 1.0
        bpy.context.view_layer.objects.active = b_copy
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Gentle volume-preserving Taubin fairing on decimated body suit (removes jagged polygon ridges without shrinking)
    if lod <= 0:
        bm = bmesh.new()
        bm.from_mesh(b_copy.data)
        bm.verts.ensure_lookup_table()
        # Keep boundary & fingertips pinned while relaxing interior suit creases
        lam_seq = (0.28, -0.26, 0.22, -0.20) if lod == -1 else (0.24, -0.22)
        for lam in lam_seq:
            deltas = {}
            for v in bm.verts:
                if v.is_boundary or len(v.link_edges) < 3:
                    continue
                nbrs = [e.other_vert(v).co for e in v.link_edges]
                avg = sum(nbrs, Vector((0, 0, 0))) / len(nbrs)
                deltas[v.index] = (avg - v.co) * lam
            for idx, dco in deltas.items():
                bm.verts[idx].co += dco
        bm.to_mesh(b_copy.data)
        bm.free()
        b_copy.data.update()

    # Compute welded angle-weighted smooth normals per sub-part BEFORE joining:
    # - Body (suit + gloves + boots): 100% smooth welded across UV/zone seams (zero polygon facets!)
    # - Helmet: smooth shell & glossy visor, hard edges ONLY on visor rim & comms cylinder caps (>44 deg)
    # - Gear: smooth curved kneepads & conformed patches, crisp edges on belt buckle/intercom box (>42 deg)
    compute_angle_weighted_loop_normals(b_copy.data, sharp_angle_deg=None)
    compute_angle_weighted_loop_normals(h_copy.data, sharp_angle_deg=44.0)
    compute_angle_weighted_loop_normals(g_copy.data, sharp_angle_deg=42.0)

    for o in (b_copy, h_copy, g_copy):
        assign_shared_material(o, export_mat)
        o.vertex_groups.clear()
        ensure_uv_layers(o.data)

    bpy.ops.object.select_all(action='DESELECT')
    for o in (b_copy, h_copy, g_copy):
        o.select_set(True)
    bpy.context.view_layer.objects.active = b_copy
    bpy.ops.object.join()

    b_copy.name = name
    me = b_copy.data
    me.name = name

    min_z = min(v.co.z for v in me.vertices)
    if abs(min_z) > 1e-5:
        for v in me.vertices:
            v.co.z -= min_z
    me.update()

    lh_g = lh_raw - Vector((0.0, 0.0, min_z))
    rh_g = rh_raw - Vector((0.0, 0.0, min_z))
    return b_copy, (lh_g, rh_g)


# ---------------------------------------------------------------------------
# 5. Sculpted F1 Pit Equipment Meshes
# ---------------------------------------------------------------------------

def _new_eq_mesh(name, bm, export_mat, smooth=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        compute_angle_weighted_loop_normals(me, sharp_angle_deg=42.0)
    else:
        for p in me.polygons:
            p.use_smooth = False
        me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    assign_shared_material(ob, export_mat)
    return ob


def _bm_cyl(bm, col_l, uv0_l, uv1_l, p0, p1, r0, r1, segs, ao, mt):
    a, b = Vector(p0), Vector(p1)
    d = b - a
    l = d.length
    if l < 1e-5:
        return
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    m = Matrix.Translation((a + b) * 0.5) @ q.to_matrix().to_4x4()
    before_f = set(bm.faces)
    res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=l, matrix=m)
    for v in res['verts']:
        v[col_l] = (ao, mt[0], mt[1], 1.0)
    stamp_faces_matclass([f for f in bm.faces if f not in before_f], uv0_l, uv1_l, mt)


def _bm_box(bm, col_l, uv0_l, uv1_l, center, size, rot=(0, 0, 0), ao=0.84, mt=MAT_DARK_TECH):
    m = Matrix.Translation(center) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    before_f = set(bm.faces)
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    for v in res['verts']:
        v[col_l] = (ao, mt[0], mt[1], 1.0)
    stamp_faces_matclass([f for f in bm.faces if f not in before_f], uv0_l, uv1_l, mt)


def build_equipment_meshes(export_mat, lod=0):
    segs = 12 if lod == 0 else 6
    out = []

    # 1. Paoli-style F1 Pneumatic Wheel Gun (nose points -Y in Blender -> +Z in Three.js)
    #    Rear pistol grip at (0, +0.09, -0.07), left side handle at (+0.11, -0.01, -0.03)
    bm = bmesh.new()
    cl, u0, u1 = bm_ensure_layers(bm)
    _bm_cyl(bm, cl, u0, u1, (0, -0.265, 0), (0, -0.180, 0), 0.036, 0.032, segs, 0.94, MAT_METAL)
    _bm_cyl(bm, cl, u0, u1, (0, -0.180, 0), (0, -0.070, 0), 0.035, 0.048, segs, 0.84, MAT_DARK_TECH)
    _bm_cyl(bm, cl, u0, u1, (0, -0.070, 0), (0, 0.120, 0), 0.056, 0.052, segs, 0.78, MAT_DARK_TECH)
    _bm_box(bm, cl, u0, u1, (0, 0.025, 0.044), (0.068, 0.165, 0.030), (0, 0, 0), 0.95, MAT_SUIT_PRI)
    _bm_box(bm, cl, u0, u1, (0, -0.055, 0.046), (0.074, 0.042, 0.022), (0, 0, 0), 0.96, MAT_SUIT_SEC)
    # Pistol grip (right hand)
    _bm_cyl(bm, cl, u0, u1, (0, 0.078, -0.024), (0, 0.105, -0.135), 0.021, 0.019, 8 if lod == 0 else 5, 0.76, MAT_DARK_TECH)
    # Side stabilizer grip (left hand)
    _bm_cyl(bm, cl, u0, u1, (0.045, -0.010, -0.008), (0.140, -0.010, -0.052), 0.018, 0.016, 8 if lod == 0 else 5, 0.76, MAT_DARK_TECH)
    # Rear pneumatic coupler
    _bm_cyl(bm, cl, u0, u1, (0, 0.120, 0), (0, 0.175, 0), 0.022, 0.015, 8 if lod == 0 else 5, 0.92, MAT_METAL)
    out.append(_new_eq_mesh('Eq_WheelGun', bm, export_mat))

    # 2. Front Quick-Lift Swivel Jack BASE
    bm = bmesh.new()
    cl, u0, u1 = bm_ensure_layers(bm)
    for sx in (-1.0, 1.0):
        _bm_cyl(bm, cl, u0, u1, (sx * 0.130, 0.0, 0.068), (sx * 0.185, 0.0, 0.068), 0.068, 0.068, segs, 0.76, MAT_DARK_TECH)
        _bm_cyl(bm, cl, u0, u1, (sx * 0.184, 0.0, 0.068), (sx * 0.194, 0.0, 0.068), 0.036, 0.036, segs, 0.94, MAT_SUIT_SEC)
    _bm_cyl(bm, cl, u0, u1, (-0.15, 0.0, 0.068), (0.15, 0.0, 0.068), 0.022, 0.022, 8, 0.90, MAT_METAL)
    _bm_box(bm, cl, u0, u1, (0.0, -0.05, 0.088), (0.20, 0.14, 0.052), (0, 0, 0), 0.94, MAT_SUIT_PRI)
    _bm_box(bm, cl, u0, u1, (0.0, -0.25, 0.042), (0.24, 0.34, 0.026), (math.radians(4), 0, 0), 0.78, MAT_DARK_TECH)
    _bm_box(bm, cl, u0, u1, (0.0, -0.39, 0.058), (0.20, 0.07, 0.032), (0, 0, 0), 0.95, MAT_SUIT_SEC)
    out.append(_new_eq_mesh('Eq_JackFrontBase', bm, export_mat))

    # 3. Front Jack ARM (pivot at axle (0,0,0), T-handlebar grips at (+-0.20, +0.82, +0.66))
    bm = bmesh.new()
    cl, u0, u1 = bm_ensure_layers(bm)
    for sx in (-1.0, 1.0):
        _bm_cyl(bm, cl, u0, u1, (sx * 0.085, 0.02, 0.0), (sx * 0.145, 0.82, 0.66), 0.020, 0.018, 8 if lod == 0 else 5, 0.80, MAT_DARK_TECH)
    _bm_box(bm, cl, u0, u1, (0.0, 0.42, 0.33), (0.24, 0.08, 0.035), (math.radians(-40), 0, 0), 0.94, MAT_SUIT_PRI)
    _bm_cyl(bm, cl, u0, u1, (-0.28, 0.82, 0.66), (0.28, 0.82, 0.66), 0.022, 0.022, 8 if lod == 0 else 5, 0.74, MAT_DARK_TECH)
    for sx in (-1.0, 1.0):
        _bm_cyl(bm, cl, u0, u1, (sx * 0.14, 0.82, 0.66), (sx * 0.27, 0.82, 0.66), 0.025, 0.025, 8 if lod == 0 else 5, 0.95, MAT_SUIT_SEC)
    out.append(_new_eq_mesh('Eq_JackFrontArm', bm, export_mat))

    # 4. Rear Crash-Structure Jack BASE
    bm = bmesh.new()
    cl, u0, u1 = bm_ensure_layers(bm)
    for sx in (-1.0, 1.0):
        _bm_cyl(bm, cl, u0, u1, (sx * 0.165, 0.0, 0.072), (sx * 0.220, 0.0, 0.072), 0.072, 0.072, segs, 0.76, MAT_DARK_TECH)
        _bm_cyl(bm, cl, u0, u1, (sx * 0.218, 0.0, 0.072), (sx * 0.228, 0.0, 0.072), 0.038, 0.038, segs, 0.94, MAT_SUIT_SEC)
    _bm_cyl(bm, cl, u0, u1, (-0.19, 0.0, 0.072), (0.19, 0.0, 0.072), 0.024, 0.024, 8, 0.90, MAT_METAL)
    _bm_box(bm, cl, u0, u1, (0.0, -0.10, 0.15), (0.14, 0.16, 0.16), (0, 0, 0), 0.94, MAT_SUIT_PRI)
    _bm_box(bm, cl, u0, u1, (0.0, -0.24, 0.23), (0.20, 0.18, 0.036), (0, 0, 0), 0.78, MAT_DARK_TECH)
    for sx in (-1.0, 1.0):
        _bm_box(bm, cl, u0, u1, (sx * 0.085, -0.24, 0.27), (0.030, 0.16, 0.058), (0, 0, 0), 0.94, MAT_SUIT_SEC)
    out.append(_new_eq_mesh('Eq_JackRearBase', bm, export_mat))

    # 5. Rear Jack ARM
    bm = bmesh.new()
    cl, u0, u1 = bm_ensure_layers(bm)
    for sx in (-1.0, 1.0):
        _bm_cyl(bm, cl, u0, u1, (sx * 0.08, 0.02, 0.0), (sx * 0.12, 0.48, 0.42), 0.020, 0.018, 8 if lod == 0 else 5, 0.80, MAT_DARK_TECH)
        _bm_cyl(bm, cl, u0, u1, (sx * 0.12, 0.48, 0.42), (sx * 0.16, 0.94, 0.64), 0.018, 0.018, 8 if lod == 0 else 5, 0.94, MAT_SUIT_PRI)
    _bm_cyl(bm, cl, u0, u1, (-0.29, 0.94, 0.64), (0.29, 0.94, 0.64), 0.022, 0.022, 8 if lod == 0 else 5, 0.74, MAT_DARK_TECH)
    for sx in (-1.0, 1.0):
        _bm_cyl(bm, cl, u0, u1, (sx * 0.15, 0.94, 0.64), (sx * 0.28, 0.94, 0.64), 0.025, 0.025, 8 if lod == 0 else 5, 0.95, MAT_SUIT_SEC)
    out.append(_new_eq_mesh('Eq_JackRearArm', bm, export_mat))

    # 6. Spare 2026 F1 Front Wing Assembly
    bm = bmesh.new()
    cl, u0, u1 = bm_ensure_layers(bm)
    _bm_box(bm, cl, u0, u1, (0.0, 0.06, 0.14), (0.20, 0.44, 0.13), (math.radians(-10), 0, 0), 0.94, MAT_SUIT_PRI)
    for sx in (-1.0, 1.0):
        _bm_box(bm, cl, u0, u1, (sx * 0.44, -0.02, 0.03), (0.86, 0.34, 0.026), (math.radians(4), 0, sx * math.radians(5)), 0.94, MAT_SUIT_PRI)
        _bm_box(bm, cl, u0, u1, (sx * 0.46, 0.14, 0.09), (0.76, 0.18, 0.020), (math.radians(18), 0, sx * math.radians(6)), 0.95, MAT_SUIT_SEC)
        _bm_box(bm, cl, u0, u1, (sx * 0.48, 0.24, 0.155), (0.68, 0.14, 0.018), (math.radians(28), 0, sx * math.radians(7)), 0.84, MAT_DARK_TECH)
        _bm_box(bm, cl, u0, u1, (sx * 0.87, 0.08, 0.16), (0.026, 0.52, 0.28), (0, sx * math.radians(-8), 0), 0.94, MAT_SUIT_PRI)
        _bm_box(bm, cl, u0, u1, (sx * 0.895, 0.10, 0.14), (0.040, 0.24, 0.018), (math.radians(14), 0, 0), 0.95, MAT_SUIT_SEC)
    out.append(_new_eq_mesh('Eq_SpareWing', bm, export_mat, smooth=False))

    return out


# ---------------------------------------------------------------------------
# 6. Extract Real CAD Wheels Directly From assets/models/parts/car_wheels_lod1.glb
# ---------------------------------------------------------------------------

def extract_cad_wheels(export_mat, band_mat, lod=0):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=WHEELS_GLB)
    imported = [o for o in bpy.data.objects if o not in before]
    by_name = {o.name: o for o in imported}

    results = []
    specs = [
        ('Eq_WheelF', 'Eq_WheelF_Band', ['Tyre_FL', 'Rim_FL', 'WheelCover_FL', 'WheelNut_FL'], 'TyreBand_FL'),
        ('Eq_WheelR', 'Eq_WheelR_Band', ['Tyre_RL', 'Rim_RL', 'WheelCover_RL', 'WheelNut_RL'], 'TyreBand_RL'),
    ]
    target_tris = 1800 if lod == 0 else 280

    for w_name, b_name, part_names, band_name in specs:
        parts = [by_name[n] for n in part_names if n in by_name]
        band_src = by_name.get(band_name)
        if not parts or not band_src:
            continue

        tyre_o = by_name[part_names[0]]
        pts_w = [tyre_o.matrix_world @ v.co for v in tyre_o.data.vertices]
        cx = 0.5 * (min(p.x for p in pts_w) + max(p.x for p in pts_w))
        cy = 0.5 * (min(p.y for p in pts_w) + max(p.y for p in pts_w))
        cz = 0.5 * (min(p.z for p in pts_w) + max(p.z for p in pts_w))
        center = Vector((cx, cy, cz))

        clones = []
        for p in parts:
            me = p.data.copy()
            mw = p.matrix_world
            for v in me.vertices:
                v.co = (mw @ v.co) - center
            if 'WheelNut' in p.name or 'Rim' in p.name:
                mt, ao = MAT_METAL, 0.90
            elif 'WheelCover' in p.name:
                mt, ao = MAT_WHEEL_COVER, 0.78
            else:
                mt, ao = MAT_TYRE_RUBBER, 0.66

            bm = bmesh.new()
            bm.from_mesh(me)
            # Clear old UVs and rebuild canonical UVMap + MatClass
            for ul in list(bm.loops.layers.uv):
                bm.loops.layers.uv.remove(ul)
            cl, u0, u1 = bm_ensure_layers(bm)
            for v in bm.verts:
                v[cl] = (ao, mt[0], mt[1], 1.0)
            stamp_faces_matclass(bm.faces, u0, u1, mt)
            bm.to_mesh(me)
            bm.free()
            me.update()

            ob = bpy.data.objects.new(f'_{w_name}_{p.name}', me)
            bpy.context.collection.objects.link(ob)
            assign_shared_material(ob, export_mat)
            clones.append(ob)

        bpy.ops.object.select_all(action='DESELECT')
        for c in clones:
            c.select_set(True)
        bpy.context.view_layer.objects.active = clones[0]
        bpy.ops.object.join()
        w_obj = clones[0]
        w_obj.name = w_name
        w_obj.data.name = w_name

        cur_tris = sum(max(1, len(p.vertices) - 2) for p in w_obj.data.polygons)
        if cur_tris > target_tris:
            mod = w_obj.modifiers.new('Decimate', 'DECIMATE')
            mod.ratio = clamp(target_tris / float(cur_tris), 0.05, 1.0)
            mod.use_collapse_triangulate = True
            bpy.context.view_layer.objects.active = w_obj
            bpy.ops.object.modifier_apply(modifier=mod.name)
        compute_angle_weighted_loop_normals(w_obj.data, sharp_angle_deg=46.0)
        results.append(w_obj)

        # Compound sidewall stripe mirrored to both sides
        b_me = band_src.data.copy()
        mw = band_src.matrix_world
        for v in b_me.vertices:
            v.co = (mw @ v.co) - center
        bm = bmesh.new()
        bm.from_mesh(b_me)
        orig_verts = list(bm.verts)
        orig_faces = list(bm.faces)
        vmap = {}
        for v in orig_verts:
            vmap[v] = bm.verts.new(Vector((-v.co.x, v.co.y, v.co.z)))
        for f in orig_faces:
            try:
                bm.faces.new([vmap[v] for v in reversed(f.verts)])
            except ValueError:
                pass
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for ul in list(bm.loops.layers.uv):
            bm.loops.layers.uv.remove(ul)
        bm.to_mesh(b_me)
        bm.free()
        b_me.name = b_name
        b_obj = bpy.data.objects.new(b_name, b_me)
        bpy.context.collection.objects.link(b_obj)
        assign_shared_material(b_obj, band_mat)
        results.append(b_obj)

    for o in imported:
        if o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)
    return results


# ---------------------------------------------------------------------------
# 7. Export GLB + Studio Verification Renders
# ---------------------------------------------------------------------------

def export_lod(out_path, lod):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=BODY_GLB)

    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    body = next(o for o in bpy.data.objects if o.type == 'MESH' and len(o.data.vertices) > 10000)
    for o in list(bpy.data.objects):
        if o not in (arm, body):
            bpy.data.objects.remove(o, do_unlink=True)

    # Weld split vertices on driver_body.glb before posing/decimating (preserves all 69 vertex groups)
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0008)
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')

    # Strip original UV layers on driver_body so UVMap + MatClass are clean canonical layers
    while len(body.data.uv_layers) > 0:
        body.data.uv_layers.remove(body.data.uv_layers[0])

    is_near = (lod == -1)
    dom_bone, glove_part, hand_protect = refine_gloves_and_cuffs(body, arm)
    bake_body_ao_and_tailoring(body, dom_bone, glove_part, hand_protect, is_near=is_near)

    head_center = arm.matrix_world @ arm.data.bones['Head'].head_local + Vector((0.0, -0.008, 0.080 if is_near else 0.106))
    helm = build_mechanic_helmet_object(arm, head_center, lod=lod)
    gear = build_mechanic_gear_object(arm, body, lod=lod)

    export_mat = make_material('PitCrewExport')
    band_mat = bpy.data.materials.new('TyreBandExport')
    band_mat.use_nodes = True
    band_mat.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.50

    target_body_tris = 9500 if is_near else (5600 if lod == 0 else 760)
    pose_items = [(k, POSE_SPECS[k]) for k in NEAR_POSE_NAMES] if is_near else list(POSE_SPECS.items())
    export_objs = []
    hand_anchors = {}
    for pname, spec in pose_items:
        ob, (lh, rh) = bake_pose_mesh(pname, arm, body, helm, gear, spec, target_body_tris, export_mat, lod=lod)
        export_objs.append(ob)
        hand_anchors[pname] = (lh, rh)

    for o in (body, helm, gear, arm):
        bpy.data.objects.remove(o, do_unlink=True)

    if not is_near:
        export_objs.extend(build_equipment_meshes(export_mat, lod=lod))
        export_objs.extend(extract_cad_wheels(export_mat, band_mat, lod=lod))

    total_tris = 0
    anchor_dump = {}
    for o in export_objs:
        nt = sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
        total_tris += nt
        extra = ''
        if o.name in hand_anchors:
            lh, rh = hand_anchors[o.name]
            max_z = max(v.co.z for v in o.data.vertices)
            # glTF Y-up coordinates: (x, y_up=z_bl, z_fwd=-y_bl)
            anchor_dump[o.name] = {
                'H': round(max_z, 4),
                'tris': nt,
                'L_gltf': [round(lh.x, 4), round(lh.z, 4), round(-lh.y, 4)],
                'R_gltf': [round(rh.x, 4), round(rh.z, 4), round(-rh.y, 4)],
            }
            extra = f'  H={max_z:.2f}m  L=({lh.x:+.2f},{lh.y:+.2f},{lh.z:+.2f}) R=({rh.x:+.2f},{rh.y:+.2f},{rh.z:+.2f})'
        print(f'  [LOD{lod}] {o.name:20s} tris={nt:5d} verts={len(o.data.vertices):5d}{extra}', flush=True)
    print(f'  [LOD{lod}] TOTAL tris={total_tris}', flush=True)
    if lod == 0:
        import json
        os.makedirs(os.path.dirname(PREVIEW_PNG), exist_ok=True)
        with open(os.path.join(os.path.dirname(PREVIEW_PNG), 'pitcrew_anchors.json'), 'w') as fh:
            json.dump(anchor_dump, fh, indent=2)

    bpy.ops.object.select_all(action='DESELECT')
    for o in export_objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_normals=True,
        export_attributes=True,
        export_texcoords=True,
        export_materials='EXPORT',
        export_yup=True,
    )
    print(f'Exported {out_path} ({os.path.getsize(out_path) / 1024:.1f} KB)')
    return hand_anchors


def render_studio_preview(hand_anchors):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=OUT_LOD0)

    objs = {o.name: o for o in bpy.data.objects if o.type == 'MESH'}
    sample_me = objs['Crew_GunnerWork'].data
    col_attr = sample_me.color_attributes[0].name if len(sample_me.color_attributes) else 'Color'
    mc_uv = sample_me.uv_layers[1].name if len(sample_me.uv_layers) > 1 else 'UVMap'
    print(f'Preview imported attributes: color={col_attr} uvs={[u.name for u in sample_me.uv_layers]}')

    mat_fer = make_material('PreviewFer', pri=(0.74, 0.04, 0.06), sec=(0.98, 0.84, 0.08), helm=(0.80, 0.05, 0.07), col_attr=col_attr, mc_uv=mc_uv)
    mat_mcl = make_material('PreviewMcl', pri=(0.92, 0.36, 0.03), sec=(0.12, 0.14, 0.18), helm=(0.92, 0.36, 0.03), col_attr=col_attr, mc_uv=mc_uv)
    mat_mer = make_material('PreviewMer', pri=(0.10, 0.12, 0.15), sec=(0.02, 0.80, 0.70), helm=(0.74, 0.78, 0.82), col_attr=col_attr, mc_uv=mc_uv)
    mat_band = bpy.data.materials.new('PreviewBandSoft')
    mat_band.use_nodes = True
    mat_band.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.95, 0.10, 0.08, 1.0)
    mat_band.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.45

    for o in objs.values():
        o.location = (0, 0, -50)

    lineup = {
        'Crew_StandIdle':  (Vector((-2.50,  0.00, 0.0)),  0.16, mat_mer),
        'Crew_StandReady': (Vector((-1.50,  0.00, 0.0)),  0.10, mat_mcl),
        'Crew_GunnerWork': (Vector((-0.52, -0.08, 0.0)),  0.22, mat_fer),
        'Crew_TyreHold':   (Vector(( 0.56, -0.04, 0.0)), -0.14, mat_fer),
        'Crew_JackLift':   (Vector(( 1.58,  0.04, 0.0)), -0.12, mat_mcl),
        'Crew_Stabilizer': (Vector(( 2.58,  0.00, 0.0)), -0.16, mat_mer),
    }
    for nm, (loc, rotz, mat) in lineup.items():
        o = objs.get(nm)
        if o:
            o.location = loc
            o.rotation_euler = (0, 0, rotz)
            assign_shared_material(o, mat)

    def local_to_world(pose_name, local_pt):
        loc, rotz, _ = lineup[pose_name]
        return loc + Euler((0, 0, rotz)).to_matrix() @ Vector(local_pt)

    # 1. Wheel Gun locked directly into GunnerWork's grounded Right/Left hands!
    if 'Eq_WheelGun' in objs:
        lh, rh = hand_anchors['Crew_GunnerWork']
        gun_loc_local = Vector((0.0, rh.y - 0.095, rh.z + 0.068))
        g = objs['Eq_WheelGun']
        g.location = local_to_world('Crew_GunnerWork', gun_loc_local)
        g.rotation_euler = (0, 0, lineup['Crew_GunnerWork'][1])
        assign_shared_material(g, mat_fer)

    # 2. CAD Front Wheel centered cleanly between TyreHold's grounded hands!
    lh_t, rh_t = hand_anchors['Crew_TyreHold']
    tyre_local = Vector((0.0, 0.5 * (lh_t.y + rh_t.y) - 0.14, 0.5 * (lh_t.z + rh_t.z) - 0.02))
    for wn in ('Eq_WheelF', 'Eq_WheelF_Band'):
        w = objs.get(wn)
        if w:
            w.location = local_to_world('Crew_TyreHold', tyre_local)
            w.rotation_euler = (0, 0, lineup['Crew_TyreHold'][1])
            assign_shared_material(w, mat_band if 'Band' in wn else mat_fer)

    # 3. Front Jack aligned strictly along JackLift's forward axis, arm bolted to axle z=0.068!
    if 'Eq_JackFrontBase' in objs and 'Eq_JackFrontArm' in objs:
        lh_j, rh_j = hand_anchors['Crew_JackLift']
        hx = 0.5 * (lh_j.x + rh_j.x)
        hy = 0.5 * (lh_j.y + rh_j.y)
        hz = 0.5 * (lh_j.z + rh_j.z)
        # Arm T-bar is at (0, +0.82, +0.66) from pivot (0, 0, 0.068) -> radius R = hypot(0.82, 0.66)
        r_arm = math.hypot(0.82, 0.66)
        ang0 = math.atan2(0.66, 0.82)
        dz_hand = clamp(hz - 0.068, 0.15, r_arm - 0.02)
        ang_tgt = math.asin(clamp(dz_hand / r_arm, -0.95, 0.95))
        arm_pitch = ang_tgt - ang0
        dy_arm = r_arm * math.cos(ang_tgt)
        jack_y = hy - dy_arm
        rz = lineup['Crew_JackLift'][1]
        jb = objs['Eq_JackFrontBase']
        ja = objs['Eq_JackFrontArm']
        jb.location = local_to_world('Crew_JackLift', (hx, jack_y, 0.0))
        jb.rotation_euler = (0, 0, rz)
        ja.location = local_to_world('Crew_JackLift', (hx, jack_y, 0.068))
        ja.rotation_euler = (arm_pitch, 0, rz)
        assign_shared_material(jb, mat_mcl)
        assign_shared_material(ja, mat_mcl)

    bpy.ops.mesh.primitive_plane_add(size=18.0, location=(0, 0, 0))
    fl = bpy.context.active_object
    fl_mat = bpy.data.materials.new('Floor')
    fl_mat.use_nodes = True
    fl_mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.09, 0.10, 0.12, 1.0)
    fl_mat.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.72
    fl.data.materials.append(fl_mat)

    world = bpy.data.worlds.new('Studio')
    bpy.context.scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.14, 0.16, 0.20, 1.0)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.85

    for lname, ltype, loc, energy, size in [
        ('Key', 'AREA', (3.2, -5.2, 4.6), 460.0, 3.0),
        ('Fill', 'AREA', (-4.5, -3.5, 2.8), 200.0, 4.0),
        ('Rim', 'AREA', (0.0, 4.0, 3.8), 300.0, 3.5),
    ]:
        ld = bpy.data.lights.new(lname, ltype)
        ld.energy = energy
        ld.size = size
        lo = bpy.data.objects.new(lname, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 0.9)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo)

    cam_d = bpy.data.cameras.new('Cam')
    cam_d.lens = 50.0
    cam = bpy.data.objects.new('Cam', cam_d)
    cam.location = (0.0, -5.8, 1.52)
    cam.rotation_euler = (Vector((0.0, -0.1, 0.86)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam

    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 28
    sc.cycles.use_denoising = False
    sc.render.resolution_x = 1280
    sc.render.resolution_y = 640
    sc.render.filepath = PREVIEW_PNG
    bpy.ops.render.render(write_still=True)

    # Tight close-up portrait of Ferrari Gunner + WheelGun + TyreHold + Gloves + Helmet/Comms
    cam_d.lens = 64.0
    cam.location = (0.02, -2.75, 1.06)
    cam.rotation_euler = (Vector((0.02, -0.20, 0.82)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.resolution_x = 1280
    sc.render.resolution_y = 720
    sc.render.filepath = CLOSEUP_PNG
    bpy.ops.render.render(write_still=True)
    print(f'Rendered studio preview & closeup: {PREVIEW_PNG}, {CLOSEUP_PNG}')


def render_near_preview(hand_anchors):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=OUT_NEAR)

    objs = {o.name: o for o in bpy.data.objects if o.type == 'MESH'}
    sample_me = objs['Crew_StandIdle'].data
    col_attr = sample_me.color_attributes[0].name if len(sample_me.color_attributes) else 'Color'
    mc_uv = sample_me.uv_layers[1].name if len(sample_me.uv_layers) > 1 else 'UVMap'
    print(f'Near preview imported attributes: color={col_attr} uvs={[u.name for u in sample_me.uv_layers]}')

    mat_fer = make_material('PreviewFer', pri=(0.74, 0.04, 0.06), sec=(0.98, 0.84, 0.08), helm=(0.80, 0.05, 0.07), col_attr=col_attr, mc_uv=mc_uv)
    mat_mcl = make_material('PreviewMcl', pri=(0.92, 0.36, 0.03), sec=(0.12, 0.14, 0.18), helm=(0.92, 0.36, 0.03), col_attr=col_attr, mc_uv=mc_uv)
    mat_mer = make_material('PreviewMer', pri=(0.10, 0.12, 0.15), sec=(0.02, 0.80, 0.70), helm=(0.74, 0.78, 0.82), col_attr=col_attr, mc_uv=mc_uv)

    for o in objs.values():
        o.location = (0, 0, -50)

    # Duplicate StandIdle so we see Front + Back 3/4 side-by-side plus kneeling GunnerWork + TyreHold
    back_copy = objs['Crew_StandIdle'].copy()
    back_copy.data = objs['Crew_StandIdle'].data.copy()
    back_copy.name = 'Crew_StandIdle_Back'
    bpy.context.collection.objects.link(back_copy)
    objs['Crew_StandIdle_Back'] = back_copy

    lineup = {
        'Crew_StandIdle':      (Vector((-1.32,  0.00, 0.0)),  0.22, mat_fer),
        'Crew_StandIdle_Back': (Vector((-0.44,  0.00, 0.0)),  2.78, mat_mcl),
        'Crew_GunnerWork':     (Vector(( 0.44, -0.06, 0.0)), -0.28, mat_fer),
        'Crew_TyreHold':       (Vector(( 1.32, -0.02, 0.0)), -0.24, mat_mer),
    }
    for nm, (loc, rotz, mat) in lineup.items():
        o = objs.get(nm)
        if o:
            o.location = loc
            o.rotation_mode = 'XYZ'
            o.rotation_euler = (0, 0, rotz)
            assign_shared_material(o, mat)

    bpy.ops.mesh.primitive_plane_add(size=14.0, location=(0, 0, 0))
    fl = bpy.context.active_object
    fl_mat = bpy.data.materials.new('Floor')
    fl_mat.use_nodes = True
    fl_mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.10, 0.11, 0.13, 1.0)
    fl_mat.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.72
    fl.data.materials.append(fl_mat)

    world = bpy.data.worlds.new('Studio')
    bpy.context.scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.15, 0.17, 0.21, 1.0)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.85

    for lname, ltype, loc, energy, size in [
        ('Key', 'AREA', (3.0, -4.5, 4.2), 460.0, 2.8),
        ('Fill', 'AREA', (-4.0, -3.2, 2.6), 220.0, 3.6),
        ('Rim', 'AREA', (0.0, 3.8, 3.4), 320.0, 3.2),
    ]:
        ld = bpy.data.lights.new(lname, ltype)
        ld.energy = energy
        ld.size = size
        lo = bpy.data.objects.new(lname, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 0.9)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo)

    cam_d = bpy.data.cameras.new('Cam')
    cam_d.lens = 48.0
    cam = bpy.data.objects.new('Cam', cam_d)
    cam.location = (0.0, -5.2, 1.16)
    cam.rotation_euler = (Vector((0.0, 0.0, 0.86)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam

    os.makedirs(os.path.dirname(NEAR_CLOSEUP_PNG), exist_ok=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 24
    sc.cycles.use_denoising = False
    sc.render.resolution_x = 1280
    sc.render.resolution_y = 640
    sc.render.filepath = NEAR_CLOSEUP_PNG
    bpy.ops.render.render(write_still=True)
    print(f'Rendered near closeup: {NEAR_CLOSEUP_PNG}')


if __name__ == '__main__':
    if '--near' in sys.argv:
        print('=== Building pitcrew NEAR LOD (~14k tris/figure) ===')
        anchors = export_lod(OUT_NEAR, lod=-1)
        for k, (lh, rh) in anchors.items():
            print(f'NEAR ANCHOR {k}: LH_gltf=({lh.x:.3f}, {lh.z:.3f}, {-lh.y:.3f}) RH_gltf=({rh.x:.3f}, {rh.z:.3f}, {-rh.y:.3f})')
        if '--preview' in sys.argv:
            print('=== Rendering near-LOD studio preview ===')
            render_near_preview(anchors)
    else:
        print('=== Building pitcrew LOD0 ===')
        anchors = export_lod(OUT_LOD0, lod=0)
        for k, (lh, rh) in anchors.items():
            print(f'ANCHOR {k}: LH_gltf=({lh.x:.3f}, {lh.z:.3f}, {-lh.y:.3f}) RH_gltf=({rh.x:.3f}, {rh.z:.3f}, {-rh.y:.3f})')
        print('=== Building pitcrew LOD1 ===')
        export_lod(OUT_LOD1, lod=1)
        if '--preview' in sys.argv:
            print('=== Rendering studio preview ===')
            render_studio_preview(anchors)
