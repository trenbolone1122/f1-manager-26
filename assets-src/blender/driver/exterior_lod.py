# Multi-LOD static exterior driver builder for rivals and player outside views.
# Produces assets/models/parts/driver_lod1.glb containing:
#   - DriverExt_LOD0:
#       DriverExt_Helmet     (~1,200 tris, polar UV0 matching js/helmet.js)
#       DriverExt_Body       (~6,000 tris, decimated posed 0-deg body + HANS + shoulder harness,
#                             UV0 = fabric normal map, UV1 = 4-texel team palette, COLOR_0 = crease AO)
#       DriverExt_VisorWheel (~1,310 tris, glossy curved visor + Zylon brow + Wheel_ExteriorProxy)
#       DriverExt_Visor      (~250 tris, visor + brow alone for player chase view where wheel.js draws the wheel)
#   - DriverExt_LOD1:
#       DriverMid_Helmet     (~620 tris, polar UV0)
#       DriverMid_Shoulders  (~1,350 tris, visor strip + HANS + shoulders/upper-chest/upper-arms silhouette)
#   - DriverExt_LOD2:
#       DriverFar_Helmet     (~290 tris, polar UV0)
#
# Never modifies driver_body.glb; consumes read-only posed snapshots produced by export_posed_body.mjs.

import json
import math
import os
import struct
import bpy
import bmesh
from mathutils import Vector

import f1
import common as C
import helmet as HELMET

HERE = os.path.dirname(os.path.abspath(__file__))
HC = Vector(f1.SPEC['helmet_centre'])   # (0.0, 0.700, 0.120)

# UV1 palette slots (4x1 DataTexture, Nearest/Linear at texel centres):
#   0 -> u = 0.125 : team suit primary
#   1 -> u = 0.375 : team glove colour
#   2 -> u = 0.625 : harness straps / suit secondary
#   3 -> u = 0.875 : dark carbon HANS / balaclava neck / mid-LOD visor
PALETTE_U = (0.125, 0.375, 0.625, 0.875)


def _ensure_color_attr(me, name='Col'):
    ca = me.color_attributes.get(name)
    if ca is None:
        ca = me.color_attributes.new(name=name, type='FLOAT_COLOR', domain='CORNER')
    me.color_attributes.active_color = ca
    try:
        me.color_attributes.render_color_index = me.color_attributes.find(name)
    except Exception:
        pass
    return ca


def _make_helmet_shell(name, n_th, n_ph, parent, coll):
    """Build smooth closed FIA helmet shell centered at HC (local origin 0,0,0) with exact polar UV0."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    p_top = HELMET._shell_point(0.0, 0.002)
    v_top = bm.verts.new(HELMET._to_local_bl(p_top))

    rings = []
    phs = [C.lerp(math.radians(4.0), HELMET.PHMAX, i / (n_ph - 1)) for i in range(n_ph)]
    for ph in phs:
        row = []
        for j in range(n_th):
            th = -math.pi + (j / n_th) * math.tau
            p = HELMET._shell_point(th, ph)
            row.append((bm.verts.new(HELMET._to_local_bl(p)), th, ph))
        rings.append(row)

    # Crown fan
    for j in range(n_th):
        j2 = (j + 1) % n_th
        v1, th1, ph1 = rings[0][j]
        v2, th2, ph2 = rings[0][j2]
        f = bm.faces.new([v_top, v2, v1])
        f.smooth = True
        th_mid = 0.5 * (th1 + th2) if abs(th2 - th1) < 1.0 else math.pi
        for lp, uv in zip(f.loops, [
            HELMET.helmet_polar_uv(th_mid, 0.0),
            HELMET.helmet_polar_uv(th2, ph2),
            HELMET.helmet_polar_uv(th1, ph1),
        ]):
            lp[uv_layer].uv = uv

    # Main shell rings
    for i in range(n_ph - 1):
        for j in range(n_th):
            j2 = (j + 1) % n_th
            v00, th00, ph00 = rings[i][j]
            v01, th01, ph01 = rings[i][j2]
            v11, th11, ph11 = rings[i + 1][j2]
            v10, th10, ph10 = rings[i + 1][j]
            f = bm.faces.new([v00, v01, v11, v10])
            f.smooth = True
            for lp, uv in zip(f.loops, [
                HELMET.helmet_polar_uv(th00, ph00),
                HELMET.helmet_polar_uv(th01, ph01),
                HELMET.helmet_polar_uv(th11, ph11),
                HELMET.helmet_polar_uv(th10, ph10),
            ]):
                lp[uv_layer].uv = uv

    # Close bottom opening into a neat dark underside cap so underside never reads hollow
    bot_center = bm.verts.new(HELMET._to_local_bl(Vector((0.0, -0.075, 0.015))))
    last_ring = rings[-1]
    for j in range(n_th):
        j2 = (j + 1) % n_th
        f = bm.faces.new([last_ring[j][0], last_ring[j2][0], bot_center])
        f.smooth = False
        for lp in f.loops:
            lp[uv_layer].uv = (0.02, 0.02)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    me.update()

    ob = bpy.data.objects.new(name, me)
    ob.location = f1.V(*HC)
    f1.link(ob, coll)
    ob.parent = parent
    C.assign_role(ob, 'helmet', 'helmet')
    return ob


def _add_visor_patch_to_bm(bm, uv0_layer, uv1_layer, col_layer, offset_car, nu, nv,
                           with_brow=True, visor_uv0=(0.125, 0.5), brow_uv0=(0.875, 0.5),
                           uv1_slot=(0.875, 0.5), visor_col=(0.014, 0.022, 0.042, 1.0),
                           brow_col=(0.010, 0.011, 0.014, 1.0), visor_inset=-0.0062, brow_inset=-0.0068):
    """Append outward-facing curved visor (+ optional Zylon brow strip) into a bmesh."""
    th_max = math.radians(73.0)
    ph_top = math.radians(65.5)
    ph_bot = math.radians(98.5)

    def add_strip(ph_a, ph_b, inset_outer, n_u, n_v, uv0_pt, col_rgba):
        grid = []
        for i in range(n_v + 1):
            t_v = i / n_v
            ph = C.lerp(ph_a, ph_b, t_v)
            row = []
            for j in range(n_u + 1):
                t_u = j / n_u
                th = C.lerp(-th_max, th_max, t_u)
                edge_lift = 0.05 * ((abs(th) / th_max) ** 2.4) * (ph - ph_a)
                ph_adj = ph - edge_lift
                p_car = offset_car + HELMET._shell_point(th, ph_adj, inset=inset_outer)
                row.append(bm.verts.new(f1.V(*p_car)))
            grid.append(row)
        for i in range(n_v):
            for j in range(n_u):
                f = bm.faces.new([grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]])
                f.smooth = True
                for lp in f.loops:
                    lp[uv0_layer].uv = uv0_pt
                    if uv1_layer is not None:
                        lp[uv1_layer].uv = uv1_slot
                    if col_layer is not None:
                        lp[col_layer] = col_rgba

    add_strip(ph_top + math.radians(3.4), ph_bot, visor_inset, nu, nv, visor_uv0, visor_col)
    if with_brow:
        add_strip(ph_top - math.radians(2.2), ph_top + math.radians(3.8), brow_inset, nu, 2, brow_uv0, brow_col)


def _load_crease_sampler():
    img_path = os.path.join(HERE, '_body_crease_512.png')
    if not os.path.exists(img_path):
        return None
    img = bpy.data.images.load(img_path, check_existing=True)
    w, h = img.size[0], img.size[1]
    pix = list(img.pixels[:])
    return (w, h, pix)


def _sample_crease(sampler, u, v_blender):
    if sampler is None:
        return 0.90
    w, h, pix = sampler
    ix = max(0, min(w - 1, int(u * (w - 1) + 0.5)))
    iy = max(0, min(h - 1, int(v_blender * (h - 1) + 0.5)))
    val = pix[(iy * w + ix) * 4]  # linear 0..1 in Blender Image.pixels
    # Gentle linear fabric fold shading (0.68..1.00) so bright white suits stay crisp without dark blotches
    return max(0.68, min(1.0, 0.66 + 0.36 * val))


def _load_posed_body_mesh(name, coll, crease_sampler):
    meta_path = os.path.join(HERE, '_posed_body_0deg.json')
    bin_path = os.path.join(HERE, '_posed_body_0deg.bin')
    with open(meta_path, 'r', encoding='utf-8') as f:
        meta = json.load(f)
    raw = open(bin_path, 'rb').read()
    bl = meta['byteLengths']
    off = 0
    vcount = meta['vertexCount']
    tcount = meta['triCount']

    pos_f = struct.unpack_from(f'<{vcount * 3}f', raw, off)
    off += bl['pos']
    uv0_f = struct.unpack_from(f'<{vcount * 2}f', raw, off)
    off += bl['uv0']
    reg_b = raw[off:off + bl['reg']]
    off += bl['reg']
    idx_u = struct.unpack_from(f'<{tcount * 3}I', raw, off)

    verts = [tuple(f1.V(pos_f[i * 3], pos_f[i * 3 + 1], pos_f[i * 3 + 2])) for i in range(vcount)]
    faces = [(idx_u[t * 3], idx_u[t * 3 + 1], idx_u[t * 3 + 2]) for t in range(tcount)]

    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()

    uv0_layer = me.uv_layers.new(name='UVMap')
    uv1_layer = me.uv_layers.new(name='UVMap1')
    col_attr = _ensure_color_attr(me, 'Col')

    # Precompute per-vertex shading and UV values for fast loop fill
    v_u0 = [uv0_f[i * 2] for i in range(vcount)]
    v_v0 = [1.0 - uv0_f[i * 2 + 1] for i in range(vcount)]  # glTF -> Blender V flip
    v_u1 = [PALETTE_U[min(3, reg_b[i])] for i in range(vcount)]
    v_shade = [_sample_crease(crease_sampler, v_u0[i], v_v0[i]) for i in range(vcount)]

    uv0_data = uv0_layer.data
    uv1_data = uv1_layer.data
    col_data = col_attr.data
    loops = me.loops
    for li in range(len(loops)):
        vi = loops[li].vertex_index
        uv0_data[li].uv = (v_u0[vi], v_v0[vi])
        uv1_data[li].uv = (v_u1[vi], 0.5)
        s = v_shade[vi]
        col_data[li].color = (s, s, s, 1.0)

    # CRITICAL: glTF splits vertices along UV/normal seams! Weld coincident vertices in bmesh
    # (preserving per-loop UVMap, UVMap1 & Col!) BEFORE decimation so Decimate never tears open
    # cracks along UV seams. Then mark UV0 seams & wrist/collar region boundaries as e.seam = True.
    bm_s = bmesh.new()
    bm_s.from_mesh(me)
    bmesh.ops.remove_doubles(bm_s, verts=bm_s.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
    bm_uv0 = bm_s.loops.layers.uv.get('UVMap')
    bm_uv1 = bm_s.loops.layers.uv.get('UVMap1')
    bm_s.edges.ensure_lookup_table()
    for e in bm_s.edges:
        if len(e.link_faces) == 2:
            f0, f1_ = e.link_faces[0], e.link_faces[1]
            # Mark seam if UV1 palette region differs across edge (crisp wrist cuff & collar!)
            u1_a = sum(lp[bm_uv1].uv[0] for lp in f0.loops) / len(f0.loops)
            u1_b = sum(lp[bm_uv1].uv[0] for lp in f1_.loops) / len(f1_.loops)
            if abs(u1_a - u1_b) > 0.08:
                e.seam = True
                continue
            # Also mark UV0 island discontinuities so Decimate preserves UV islands cleanly
            v0, v1_ = e.verts[0], e.verts[1]
            uv_a0 = next((lp[bm_uv0].uv for lp in f0.loops if lp.vert == v0), None)
            uv_b0 = next((lp[bm_uv0].uv for lp in f1_.loops if lp.vert == v0), None)
            if uv_a0 is not None and uv_b0 is not None:
                if (uv_a0 - uv_b0).length > 0.02:
                    e.seam = True
    bm_s.to_mesh(me)
    bm_s.free()
    me.validate(verbose=False)
    for p in me.polygons:
        p.use_smooth = True
    me.update()

    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)

    # Recompute decimation priority vertex group on the welded mesh (higher weight = collapsed first).
    # Keep hands/gloves & wrist cuff 8x denser than legs/hidden lower torso so fingers stay smooth!
    vg = ob.vertex_groups.new(name='decimate_easy')
    # Determine per-vertex region from UV1 loops on welded mesh
    v_is_glove = [False] * len(me.vertices)
    v_is_cuff = [False] * len(me.vertices)
    uv1_d = me.uv_layers['UVMap1'].data
    for poly in me.polygons:
        has_g = False
        has_s = False
        for li in poly.loop_indices:
            u = uv1_d[li].uv[0]
            if 0.25 < u < 0.55:
                has_g = True
            elif u <= 0.25:
                has_s = True
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            if has_g:
                v_is_glove[vi] = True
            if has_g and has_s:
                v_is_cuff[vi] = True

    glove_ids = []
    upper_ids = []
    lower_ids = []
    for vi, v in enumerate(me.vertices):
        # Blender coords: x = car X, y = -car Z, z = car Y
        car_y = v.co.z
        car_z = -v.co.y
        if v_is_glove[vi] or v_is_cuff[vi]:
            glove_ids.append(vi)
        elif car_y < 0.36 or car_z > 0.68:
            lower_ids.append(vi)
        else:
            upper_ids.append(vi)
    if glove_ids:
        vg.add(glove_ids, 0.12, 'REPLACE')
    if upper_ids:
        vg.add(upper_ids, 0.55, 'REPLACE')
    if lower_ids:
        vg.add(lower_ids, 1.0, 'REPLACE')

    return ob


def _decimate_object(ob, target_tris, vg_name=None, vg_factor=3.5, preserve_seams=False):
    cur_tris = f1.tris([ob])
    if cur_tris <= target_tris:
        return
    ratio = max(0.015, min(0.98, target_tris / float(cur_tris)))
    mod = ob.modifiers.new('DecimateExt', 'DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    if preserve_seams:
        mod.delimit = {'UV', 'SEAM'}
    if vg_name and vg_name in ob.vertex_groups:
        mod.vertex_group = vg_name
        mod.vertex_group_factor = vg_factor
    f1.apply_modifiers(ob)
    # Safety pass if weighted decimate stopped slightly above target
    after_tris = f1.tris([ob])
    if after_tris > int(target_tris * 1.08):
        mod2 = ob.modifiers.new('DecimateExact', 'DECIMATE')
        mod2.decimate_type = 'COLLAPSE'
        mod2.ratio = max(0.05, min(0.98, target_tris / float(after_tris)))
        mod2.use_collapse_triangulate = True
        if preserve_seams:
            mod2.delimit = {'SEAM'}
        f1.apply_modifiers(ob)


def _append_gear_mesh_into_bmesh(dst_bm, dst_uv0, dst_uv1, dst_col, src_ob, palette_slot,
                                 col_rgba=(0.95, 0.95, 0.95, 1.0), min_y=None):
    """Bake an evaluated Blender gear object (HANS or upper harness) into a target bmesh."""
    deps = bpy.context.evaluated_depsgraph_get()
    eo = src_ob.evaluated_get(deps)
    me = eo.to_mesh()
    me.calc_loop_triangles()
    mw = src_ob.matrix_world
    u1 = PALETTE_U[palette_slot]

    # Map mesh verts -> bmesh verts lazily for kept triangles
    vmap = {}
    for tri in me.loop_triangles:
        v_ids = tri.vertices
        pts_w = [mw @ me.vertices[vi].co for vi in v_ids]
        if min_y is not None:
            # Blender Z == car-frame Y
            cy = (pts_w[0].z + pts_w[1].z + pts_w[2].z) / 3.0
            if cy < min_y:
                continue
        bm_verts = []
        for vi, pw in zip(v_ids, pts_w):
            bv = vmap.get(vi)
            if bv is None:
                bv = dst_bm.verts.new(pw)
                vmap[vi] = bv
            bm_verts.append(bv)
        try:
            f = dst_bm.faces.new(bm_verts)
            f.smooth = True
            for lp in f.loops:
                lp[dst_uv0].uv = (0.97, 0.97)  # flat-normal corner patch in _body_normal_512.png
                lp[dst_uv1].uv = (u1, 0.5)
                lp[dst_col] = col_rgba
        except ValueError:
            pass  # skip degenerate / duplicate face
    eo.to_mesh_clear()


def _make_ext_body_material(name, pack_normal=True):
    mat = bpy.data.materials.get(name)
    if mat is not None:
        bpy.data.materials.remove(mat)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.84
    bsdf.inputs['Metallic'].default_value = 0.0
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    # Link Vertex Color ('Col') to Base Color so glTF exporter always includes COLOR_0
    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = 'Col'
    nt.links.new(vcol.outputs['Color'], bsdf.inputs['Base Color'])

    # Optional 512x512 sculpted fabric normal map (shared across all 22 cars at runtime!)
    if pack_normal:
        norm_path = os.path.join(HERE, '_body_normal_512.png')
        if os.path.exists(norm_path):
            img = bpy.data.images.load(norm_path, check_existing=True)
            img.colorspace_settings.name = 'Non-Color'
            try:
                img.pack()
            except Exception:
                pass
            tex = nt.nodes.new('ShaderNodeTexImage')
            tex.image = img
            uvn = nt.nodes.new('ShaderNodeUVMap')
            uvn.uv_map = 'UVMap'
            nmap = nt.nodes.new('ShaderNodeNormalMap')
            nmap.inputs['Strength'].default_value = 0.85
            nt.links.new(uvn.outputs['UV'], tex.inputs['Vector'])
            nt.links.new(tex.outputs['Color'], nmap.inputs['Color'])
            nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def _make_hardware_material(name):
    mat = bpy.data.materials.get(name)
    if mat is not None:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.40
    bsdf.inputs['Metallic'].default_value = 0.25
    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = 'Col'
    nt.links.new(vcol.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def _build_visor_wheel_mesh(name, parent, coll, include_wheel=True):
    """Build combined glossy visor + Zylon brow (+ Wheel_ExteriorProxy for rivals) in 1 draw."""
    bm = bmesh.new()
    uv0 = bm.loops.layers.uv.new('UVMap')
    col = bm.loops.layers.float_color.new('Col')

    # Local origin: (0,0,0) when wheel included (car frame); HC when visor-only (player helmet pivot!)
    offset_car = HC if include_wheel else Vector((0.0, 0.0, 0.0))
    _add_visor_patch_to_bm(
        bm, uv0, None, col,
        offset_car=offset_car,
        nu=18, nv=6, with_brow=True,
        visor_uv0=(0.125, 0.5),
        brow_uv0=(0.875, 0.5),
        visor_col=(0.014, 0.022, 0.042, 1.0),
        brow_col=(0.010, 0.011, 0.014, 1.0),
        visor_inset=-0.0062,
        brow_inset=-0.0068,
    )

    if include_wheel:
        meta_path = os.path.join(HERE, '_wheel_proxy_0deg.json')
        bin_path = os.path.join(HERE, '_wheel_proxy_0deg.bin')
        with open(meta_path, 'r', encoding='utf-8') as f:
            meta = json.load(f)
        raw = open(bin_path, 'rb').read()
        bl = meta['byteLengths']
        vc = meta['vertexCount']
        tc = meta['triCount']
        off = 0
        pos_f = struct.unpack_from(f'<{vc * 3}f', raw, off)
        off += bl['pos']
        reg_b = raw[off:off + bl['reg']]
        off += bl['reg']
        idx_u = struct.unpack_from(f'<{tc * 3}I', raw, off)

        wverts = [bm.verts.new(f1.V(pos_f[i * 3], pos_f[i * 3 + 1], pos_f[i * 3 + 2])) for i in range(vc)]
        for t in range(tc):
            i0, i1, i2 = idx_u[t * 3], idx_u[t * 3 + 1], idx_u[t * 3 + 2]
            is_rubber = reg_b[i0] == 2
            uv_pt = (0.625, 0.5) if is_rubber else (0.375, 0.5)
            # Linear RGB (FLOAT_COLOR exports as linear glTF COLOR_0):
            #   rubber grips: linear 0.0065 -> sRGB ~#141518 (deep matte black rubber)
            #   carbon body:  linear 0.017  -> sRGB ~#25272d (dark satin carbon fiber)
            rgba = (0.006, 0.0065, 0.0075, 1.0) if is_rubber else (0.016, 0.018, 0.022, 1.0)
            try:
                f = bm.faces.new([wverts[i0], wverts[i1], wverts[i2]])
                f.smooth = True
                for lp in f.loops:
                    lp[uv0].uv = uv_pt
                    lp[col] = rgba
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.validate(verbose=False)
    _ensure_color_attr(me, 'Col')
    for p in me.polygons:
        p.use_smooth = True
    me.update()

    ob = bpy.data.objects.new(name, me)
    if not include_wheel:
        ob.location = f1.V(*HC)
    f1.link(ob, coll)
    ob.parent = parent
    mat = _make_hardware_material('driver_ext_hardware')
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    return ob


def _build_body_with_gear(name, base_body_ob, hans_ob, harness_ob, target_body_tris,
                          parent, coll, crop_mid=False, pack_normal=True):
    """Decimate posed body, optionally crop for mid-LOD shoulders, and merge HANS (+ harness/visor)."""
    cp = base_body_ob.copy()
    cp.data = base_body_ob.data.copy()
    cp.name = name + '_work'
    f1.link(cp, coll)

    if crop_mid:
        # Keep clean shoulders, upper chest, neck, upper arms (car Y >= 0.36, Z <= 0.36 — no ragged forearm/glove stubs)
        bm_crop = bmesh.new()
        bm_crop.from_mesh(cp.data)
        del_faces = []
        for f in bm_crop.faces:
            c = f.calc_center_median()
            car_y = c.z
            car_z = -c.y
            if car_y < 0.36 or car_z > 0.36:
                del_faces.append(f)
        if del_faces:
            bmesh.ops.delete(bm_crop, geom=del_faces, context='FACES')
        bm_crop.to_mesh(cp.data)
        bm_crop.free()
        cp.data.update()

    _decimate_object(cp, target_body_tris, vg_name=None if crop_mid else 'decimate_easy',
                     vg_factor=3.5, preserve_seams=True)

    # Convert to bmesh, snap any slightly interpolated UV1/Col from Decimate cleanly to palette texels
    bm = bmesh.new()
    bm.from_mesh(cp.data)
    uv0 = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    uv1 = bm.loops.layers.uv.get('UVMap1') or bm.loops.layers.uv.new('UVMap1')
    col = bm.loops.layers.float_color.get('Col') or bm.loops.layers.float_color.new('Col')

    for f in bm.faces:
        # Snap face UV1 uniformly to nearest discrete body palette slot (0=suit, 1=glove, 3=neck)
        u_avg = sum(lp[uv1].uv[0] for lp in f.loops) / max(1, len(f.loops))
        if u_avg > 0.62:
            snapped_u = PALETTE_U[3]
        elif u_avg > 0.25:
            snapped_u = PALETTE_U[1]
        else:
            snapped_u = PALETTE_U[0]
        for lp in f.loops:
            lp[uv1].uv = (snapped_u, 0.5)
            c0 = lp[col]
            lum = max(0.68, min(1.0, c0[0] if c0[0] > 0.01 else 0.88))
            lp[col] = (lum, lum, lum, 1.0)

    if hans_ob is not None:
        h_cp = hans_ob.copy()
        h_cp.data = hans_ob.data.copy()
        f1.link(h_cp, coll)
        _decimate_object(h_cp, 140 if crop_mid else 360)
        _append_gear_mesh_into_bmesh(bm, uv0, uv1, col, h_cp, palette_slot=3, col_rgba=(0.95, 0.95, 0.95, 1.0))
        bpy.data.objects.remove(h_cp, do_unlink=True)

    if harness_ob is not None and not crop_mid:
        hr_cp = harness_ob.copy()
        hr_cp.data = harness_ob.data.copy()
        f1.link(hr_cp, coll)
        _decimate_object(hr_cp, 420)
        _append_gear_mesh_into_bmesh(bm, uv0, uv1, col, hr_cp, palette_slot=2,
                                     col_rgba=(0.95, 0.95, 0.95, 1.0), min_y=0.44)
        bpy.data.objects.remove(hr_cp, do_unlink=True)

    if crop_mid:
        # Include dark visor + brow strip directly in DriverMid_Shoulders (2 draws total) with
        # generous -9.5 mm outward clearance so coarser DriverMid_Helmet chords never poke through!
        _add_visor_patch_to_bm(
            bm, uv0, uv1, col,
            offset_car=HC, nu=14, nv=5, with_brow=True,
            visor_uv0=(0.97, 0.97),
            brow_uv0=(0.97, 0.97),
            uv1_slot=(PALETTE_U[3], 0.5),
            visor_col=(0.18, 0.26, 0.42, 1.0),
            brow_col=(0.30, 0.32, 0.38, 1.0),
            visor_inset=-0.0095,
            brow_inset=-0.0102,
        )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.validate(verbose=False)
    _ensure_color_attr(me, 'Col')
    for p in me.polygons:
        p.use_smooth = True
    me.update()

    # Remove work copy
    bpy.data.objects.remove(cp, do_unlink=True)

    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    ob.parent = parent
    mat = _make_ext_body_material('driver_mid_body' if crop_mid else 'driver_ext_body', pack_normal=pack_normal)
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    return ob


def build_exterior_driver_lods(gear_objs, coll):
    """Build DriverExt_LOD0 / LOD1 / LOD2 hierarchy for assets/models/parts/driver_lod1.glb."""
    hans_ob = next((o for o in gear_objs if o.name == 'HANS_Device'), None)
    harness_ob = next((o for o in gear_objs if o.name == 'Harness_6Pt'), None)

    crease_sampler = _load_crease_sampler()
    work_coll = f1.collection('driver_ext_work')
    base_body = _load_posed_body_mesh('_PosedBodyBase', work_coll, crease_sampler)

    export_objs = []

    # --- LOD0 (nearest rival & player exterior): strictly <= 12,000 tris and <= 3 draws ---
    lod0_root = f1.empty('DriverExt_LOD0', (0, 0, 0), coll=coll)
    export_objs.append(lod0_root)
    h0 = _make_helmet_shell('DriverExt_Helmet', n_th=32, n_ph=18, parent=lod0_root, coll=coll)
    b0 = _build_body_with_gear(
        'DriverExt_Body', base_body, hans_ob, harness_ob,
        target_body_tris=8200, parent=lod0_root, coll=coll, crop_mid=False, pack_normal=True,
    )
    vw0 = _build_visor_wheel_mesh('DriverExt_VisorWheel', parent=lod0_root, coll=coll, include_wheel=True)
    v0 = _build_visor_wheel_mesh('DriverExt_Visor', parent=lod0_root, coll=coll, include_wheel=False)
    export_objs.extend([h0, b0, vw0, v0])

    # --- LOD1 (middle rival): strictly <= 3,000 tris and <= 2 draws (helmet + shoulders) ---
    lod1_root = f1.empty('DriverExt_LOD1', (0, 0, 0), coll=coll)
    export_objs.append(lod1_root)
    h1 = _make_helmet_shell('DriverMid_Helmet', n_th=24, n_ph=13, parent=lod1_root, coll=coll)
    s1 = _build_body_with_gear(
        'DriverMid_Shoulders', base_body, hans_ob, None,
        target_body_tris=1200, parent=lod1_root, coll=coll, crop_mid=True, pack_normal=False,
    )
    export_objs.extend([h1, s1])

    # --- LOD2 (far rival): strictly <= 800 tris and <= 1 draw (helmet alone) ---
    lod2_root = f1.empty('DriverExt_LOD2', (0, 0, 0), coll=coll)
    export_objs.append(lod2_root)
    h2 = _make_helmet_shell('DriverFar_Helmet', n_th=16, n_ph=9, parent=lod2_root, coll=coll)
    export_objs.append(h2)

    # Clean up temporary working body object
    bpy.data.objects.remove(base_body, do_unlink=True)

    # Print exact per-LOD budget report
    t_h0, t_b0, t_vw0, t_v0 = f1.tris([h0]), f1.tris([b0]), f1.tris([vw0]), f1.tris([v0])
    t_h1, t_s1 = f1.tris([h1]), f1.tris([s1])
    t_h2 = f1.tris([h2])
    print(f'[ext-lod] LOD0 rival  : {t_h0 + t_b0 + t_vw0:,} tris, 3 draws (Helmet={t_h0}, Body={t_b0}, VisorWheel={t_vw0})')
    print(f'[ext-lod] LOD0 player : {t_h0 + t_b0 + t_v0:,} tris, 3 draws (Helmet={t_h0}, Body={t_b0}, Visor={t_v0})')
    print(f'[ext-lod] LOD1 mid    : {t_h1 + t_s1:,} tris, 2 draws (Helmet={t_h1}, Shoulders={t_s1})')
    print(f'[ext-lod] LOD2 far    : {t_h2:,} tris, 1 draw (Helmet={t_h2})')

    assert t_h0 + t_b0 + t_vw0 <= 12000, f'LOD0 rival exceeds 12,000 tris: {t_h0 + t_b0 + t_vw0}'
    assert t_h1 + t_s1 <= 3000, f'LOD1 mid exceeds 3,000 tris: {t_h1 + t_s1}'
    assert t_h2 <= 800, f'LOD2 far exceeds 800 tris: {t_h2}'

    return export_objs


def export_exterior_glb(filepath, objects):
    sc = bpy.context.scene
    for o in sc.objects:
        o.select_set(False)
    for o in objects:
        o.select_set(True)
    os.makedirs(os.path.dirname(os.path.abspath(filepath)), exist_ok=True)
    kw = dict(
        filepath=filepath,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_tangents=False,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
        export_extras=True,
        export_animations=False,
        export_skins=False,
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=True,
    )
    try:
        bpy.ops.export_scene.gltf(**kw)
    except TypeError:
        kw.pop('export_vertex_color', None)
        kw.pop('export_all_vertex_colors', None)
        try:
            bpy.ops.export_scene.gltf(**kw, export_colors=True)
        except TypeError:
            bpy.ops.export_scene.gltf(**kw)
    print('[ext-lod] exported', filepath, os.path.getsize(filepath), 'bytes')
