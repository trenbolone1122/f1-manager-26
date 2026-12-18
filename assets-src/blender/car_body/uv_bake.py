"""UV unwrapping (non-overlapping UV0 + UV1) and Cycles GPU Ambient Occlusion bake (body_ao.png).

Per the updated production workflow:
  - UV0 on Body_shell: clean, non-overlapping atlas with consistent texel density
  - UV1 on Body_shell: non-overlapping lightmap / AO layout (matches clean packed atlas)
  - Cycles GPU AO bake saved to assets/textures/car/body_ao.png (2048x2048)
  - Other meshes (Body_floor, Body_ducts, Body_titanium, Body_metal) also get clean non-overlapping UVs
    so carbon weave & metallic shaders tile cleanly without distortion.
"""
import os
import math
import bpy
import bmesh
import f1


def ensure_clean_uvs(ob, island_margin=0.008, make_uv1=False, use_seams=True):
    """Create a clean, non-overlapping UV0 (and optional UV1) on `ob` (after modifiers are applied)."""
    me = ob.data
    if not me.uv_layers:
        uv0 = me.uv_layers.new(name='UVMap')
    else:
        uv0 = me.uv_layers[0]
        uv0.name = 'UVMap'
    me.uv_layers.active = uv0
    uv0.active_render = True

    bpy.context.view_layer.objects.active = ob
    for o in bpy.context.selected_objects:
        o.select_set(False)
    ob.select_set(True)

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')

    has_seams = any(e.use_seam for e in me.edges)
    if use_seams and has_seams:
        try:
            bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=island_margin)
            bpy.ops.uv.average_islands_scale()
            bpy.ops.uv.pack_islands(margin=island_margin, rotate=True)
        except Exception as e:
            print('[car_body] seam unwrap fallback to smart_project:', e)
            bpy.ops.uv.smart_project(angle_limit=math.radians(58.0), island_margin=island_margin)
    else:
        bpy.ops.uv.smart_project(angle_limit=math.radians(58.0), island_margin=island_margin)

    bpy.ops.object.mode_set(mode='OBJECT')

    if make_uv1:
        uv1 = me.uv_layers.get('UVMap_AO') or me.uv_layers.new(name='UVMap_AO')
        # Copy clean non-overlapping UV0 coordinates directly into UV1
        src_data = uv0.data
        dst_data = uv1.data
        for i in range(len(src_data)):
            dst_data[i].uv = src_data[i].uv


def bake_body_ao(shell_ob, occluders, out_path, res=2048, samples=64, margin_px=16):
    """Bake Cycles GPU ambient occlusion onto `shell_ob`'s UV1 (UVMap_AO) and save PNG."""
    sc = bpy.context.scene
    f1.gpu_cycles(sc, samples=samples)
    sc.cycles.use_denoising = True

    # Ensure UV1 is active for baking
    me = shell_ob.data
    uv1 = me.uv_layers.get('UVMap_AO') or me.uv_layers[0]
    me.uv_layers.active = uv1

    # Create target image
    img_name = 'body_ao_bake'
    if img_name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[img_name])
    img = bpy.data.images.new(img_name, width=res, height=res, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'Non-Color'

    # Temporarily attach an AO-shader bake setup on shell_ob (preserving original material to restore!)
    orig_mats = list(me.materials)
    bake_mat = bpy.data.materials.new('_tmp_ao_bake')
    bake_mat.use_nodes = True
    nt = bake_mat.node_tree
    nt.nodes.clear()
    out_node = nt.nodes.new('ShaderNodeOutputMaterial')
    emit = nt.nodes.new('ShaderNodeEmission')
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 16
    ao.inputs['Distance'].default_value = 0.65  # realistic crevice radius (65 cm for sidepod undercut & cockpit rim)
    ao.inputs['Color'].default_value = (1.0, 1.0, 1.0, 1.0)
    # Gentle contrast curve so crevices look rich without crushing open surfaces
    gamma = nt.nodes.new('ShaderNodeGamma')
    gamma.inputs['Gamma'].default_value = 1.15
    nt.links.new(ao.outputs['AO'], gamma.inputs['Color'])
    nt.links.new(gamma.outputs['Color'], emit.inputs['Color'])
    nt.links.new(emit.outputs['Emission'], out_node.inputs['Surface'])

    tex_node = nt.nodes.new('ShaderNodeTexImage')
    tex_node.image = img
    nt.nodes.active = tex_node

    me.materials.clear()
    me.materials.append(bake_mat)

    # Make sure ground plane & all body parts contribute to occlusion, hide review cameras/helpers
    for o in sc.objects:
        o.select_set(False)
    shell_ob.select_set(True)
    bpy.context.view_layer.objects.active = shell_ob

    sc.render.bake.use_selected_to_active = False
    sc.render.bake.margin = margin_px
    sc.render.bake.margin_type = 'EXTEND'
    sc.render.bake.use_clear = True

    print(f'[car_body] baking {res}x{res} AO ({samples} samples) -> {out_path} ...')
    bpy.ops.object.bake(type='EMIT')

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    img.filepath_raw = os.path.abspath(out_path)
    img.file_format = 'PNG'
    img.save()
    print('[car_body] saved AO bake:', out_path, os.path.getsize(out_path), 'bytes')

    # Restore original material & UV0 active
    me.materials.clear()
    for m in orig_mats:
        me.materials.append(m)
    me.uv_layers.active = me.uv_layers[0]
    me.uv_layers[0].active_render = True
    bpy.data.materials.remove(bake_mat)
    bpy.data.images.remove(img)
