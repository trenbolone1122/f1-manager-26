# Shared Blender library for the car, driver and trackside sources (Blender 5.x, run headless on the render pod).
#
#   import sys, os; sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib')); import f1
#
# Car frame used everywhere in the game: +X = the car's left, +Y = up, +Z = forward, metres, origin on the ground under
# the middle of the car (55 mm ahead of mid-wheelbase: axles at z = +1.755 and -1.645). Blender is Z up, so the car frame maps to Blender as (x, y, z)car -> (x, -z, y)blender:
# the car points along Blender -Y. The glTF exporter (+Y up) turns that back into the car frame exactly.
import bpy, os, math, json
from mathutils import Vector, Matrix

# ---------------------------------------------------------------------------------------------------------
# Hard points (car frame, metres). The physics, cameras and cockpit of the game are built on these: do not move them.
# ---------------------------------------------------------------------------------------------------------
SPEC = {
    'wheelbase': 3.400, 'axle_front_z': 1.755, 'axle_rear_z': -1.645,   # measured axle stations (were +-1.700)
    'length': 5.45, 'nose_tip_z': 3.02, 'tail_z': -2.43, 'width': 1.900, 'height': 1.05,
    # tyres: 18 inch rims (bead seat radius 0.2286). x = centre plane of the tyre, outer sidewall at 0.95
    'front': {'tyre_width': 0.280, 'tyre_radius': 0.3595, 'x': 0.810, 'rim_radius': 0.2286},
    'rear': {'tyre_width': 0.375, 'tyre_radius': 0.3600, 'x': 0.7625, 'rim_radius': 0.2286},
    # ride: reference plane (floor) above the ground at rest
    'floor_y_front': 0.030, 'floor_y_rear': 0.055, 'plank_thickness': 0.010,
    # cockpit
    'helmet_centre': (0.0, 0.700, 0.120), 'helmet_radius': (0.124, 0.136, 0.160),      # half width, half height, half length
    'eye': (0.0, 0.722, 0.205),
    'steering_wheel_centre': (0.0, 0.602, 0.632), 'steering_wheel_tilt': 0.22,           # rad, top of the wheel leans away from the driver
    'steering_wheel_size': (0.31, 0.20),                                                # width, height
    'cockpit_opening': {'z_rear': -0.10, 'z_front': 0.80, 'inner_half_width': 0.21, 'rim_y_rear': 0.705, 'rim_y_front': 0.65, 'floor_y': 0.44},
    'dash_top': (0.0, 0.668, 0.82),
    'shoulders': (0.19, 0.615, 0.13),                                                   # +-x
    # halo: tube centreline from each rear mount, forward and up to the front centre, then the pillar down to the chassis
    'halo': {'rear_mount': (0.268, 0.705, -0.115), 'front_centre': (0.0, 0.872, 0.80), 'pillar_foot': (0.0, 0.645, 1.01), 'tube': (0.056, 0.041)},
    'mirror': (0.452, 0.712, 0.80),                                                     # +-x, glass centre
    'roll_hoop_top': (0.0, 1.03, -0.36), 'tcam_lens': (0.0, 1.085, -0.185), 'nose_cam': (0.0, 0.50, 1.95),
    # wings (2026: active front and rear flaps)
    'front_wing': {'half_span': 0.95, 'z_leading': 2.98, 'z_trailing': 2.38, 'y_low': 0.075, 'y_top': 0.33},
    'rear_wing': {'half_span': 0.615, 'z_front': -1.85, 'z_rear': -2.40, 'y_top': 0.935, 'y_bottom': 0.50},
    'rain_light': (0.0, 0.34, -2.40),
}

def V(x, y, z):
    """Car frame point -> Blender vector."""
    return Vector((x, -z, y))

def to_car(v):
    """Blender vector -> car frame tuple."""
    return (v.x, v.z, -v.y)

# ---------------------------------------------------------------------------------------------------------
# Scene
# ---------------------------------------------------------------------------------------------------------
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = 'METRIC'; sc.unit_settings.scale_length = 1.0
    return sc

def collection(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name); bpy.context.scene.collection.children.link(c)
    return c

def link(obj, coll=None):
    (coll or bpy.context.scene.collection).objects.link(obj); return obj

def mesh_object(name, verts, faces, coll=None, smooth=True):
    """Object from car-frame vertices [(x, y, z)...] and faces [(i, j, k, ...)...]."""
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(V(*p)) for p in verts], [], faces); me.update()
    ob = bpy.data.objects.new(name, me); link(ob, coll)
    if smooth:
        for p in me.polygons: p.use_smooth = True
    return ob

def empty(name, pos_car=(0, 0, 0), parent=None, coll=None):
    e = bpy.data.objects.new(name, None); e.empty_display_size = 0.1; e.location = V(*pos_car); link(e, coll)
    if parent: e.parent = parent
    return e

def subsurf(ob, levels=2, crease_edges=False):
    m = ob.modifiers.new('subd', 'SUBSURF'); m.levels = levels; m.render_levels = levels; return m

def bevel(ob, width=0.002, segments=2, angle_deg=30):
    m = ob.modifiers.new('bevel', 'BEVEL'); m.width = width; m.segments = segments; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(angle_deg); m.harden_normals = True; return m

def apply_modifiers(ob):
    bpy.context.view_layer.objects.active = ob
    for o in bpy.context.selected_objects: o.select_set(False)
    ob.select_set(True)
    for m in list(ob.modifiers):
        try: bpy.ops.object.modifier_apply(modifier=m.name)
        except Exception as e: print('[f1] modifier', m.name, 'not applied:', e); ob.modifiers.remove(m)

def tris(objs):
    n = 0
    dg = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != 'MESH': continue
        me = o.evaluated_get(dg).to_mesh(); n += sum(len(p.vertices) - 2 for p in me.polygons); o.evaluated_get(dg).to_mesh_clear()
    return n

# ---------------------------------------------------------------------------------------------------------
# Materials. The glTF keeps the material NAME; the game replaces each by its own shader for that role, so only the
# name, the UV sets and (where given) the textures matter in the file. The values here are for review renders.
# ---------------------------------------------------------------------------------------------------------
ROLES = {
    # name: (base colour, metallic, roughness, coat, coat roughness)
    'paint':        ((0.90, 0.32, 0.02), 0.0, 0.40, 1.0, 0.04),   # team colour, clearcoat. UV0 = livery layout, UV1 = AO/light bake
    'paint_b':      ((0.02, 0.02, 0.025), 0.0, 0.40, 1.0, 0.04),  # second team colour
    'carbon':       ((0.018, 0.018, 0.020), 0.0, 0.42, 0.6, 0.12),  # bare lacquered carbon (floor edges, wing elements, suspension)
    'carbon_matte': ((0.020, 0.020, 0.022), 0.0, 0.62, 0.0, 0.0),
    'metal':        ((0.55, 0.56, 0.58), 1.0, 0.32, 0.0, 0.0),
    'titanium':     ((0.42, 0.40, 0.38), 1.0, 0.38, 0.0, 0.0),
    'gold':         ((0.83, 0.62, 0.22), 1.0, 0.30, 0.0, 0.0),
    'plastic':      ((0.02, 0.02, 0.022), 0.0, 0.50, 0.0, 0.0),
    'rubber':       ((0.020, 0.020, 0.021), 0.0, 0.85, 0.0, 0.0),
    'tyre':         ((0.022, 0.022, 0.023), 0.0, 0.88, 0.0, 0.0),   # tread and sidewall; sidewall print in UV0
    'rim':          ((0.035, 0.035, 0.038), 0.6, 0.36, 0.0, 0.0),
    'wheel_cover':  ((0.03, 0.03, 0.032), 0.2, 0.45, 0.3, 0.2),
    'brake_disc':   ((0.10, 0.10, 0.11), 0.2, 0.55, 0.0, 0.0),
    'caliper':      ((0.50, 0.05, 0.04), 0.3, 0.40, 0.0, 0.0),
    'glass':        ((0.02, 0.022, 0.026), 0.0, 0.05, 1.0, 0.02),
    'mirror_glass': ((0.75, 0.78, 0.80), 1.0, 0.03, 0.0, 0.0),
    'light_rain':   ((0.30, 0.0, 0.01), 0.0, 0.25, 1.0, 0.03),      # rear rain light, endplate lights
    'led':          ((0.9, 0.9, 0.9), 0.0, 0.3, 0.0, 0.0),
    'suit':         ((0.75, 0.25, 0.02), 0.0, 0.85, 0.0, 0.0),      # driver overalls (team colour)
    'suit_b':       ((0.02, 0.02, 0.025), 0.0, 0.85, 0.0, 0.0),
    'glove':        ((0.03, 0.03, 0.035), 0.0, 0.8, 0.0, 0.0),
    'helmet':       ((0.9, 0.9, 0.9), 0.0, 0.35, 1.0, 0.03),         # helmet shell (per-driver design drawn by the game in UV0)
    'visor':        ((0.01, 0.012, 0.016), 0.0, 0.04, 1.0, 0.02),
    'belt':         ((0.02, 0.03, 0.06), 0.0, 0.8, 0.0, 0.0),
    'foam':         ((0.03, 0.03, 0.032), 0.0, 0.9, 0.0, 0.0),
    'decal':        ((1, 1, 1), 0.0, 0.4, 1.0, 0.04),                # quads that carry numbers and sponsor marks (UV0 0..1)
}

def material(role, name=None, **over):
    """Principled material for a role. name defaults to the role (that name is what the game keys on)."""
    name = name or role
    m = bpy.data.materials.get(name)
    if m: return m
    base, metal, rough, coat, coat_r = ROLES[role]
    m = bpy.data.materials.new(name); m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*over.get('color', base), 1); p.inputs['Metallic'].default_value = over.get('metallic', metal); p.inputs['Roughness'].default_value = over.get('roughness', rough)
    for key, val in (('Coat Weight', over.get('coat', coat)), ('Coat Roughness', over.get('coat_roughness', coat_r))):
        if key in p.inputs: p.inputs[key].default_value = val
    m['role'] = role
    return m

def assign(ob, role, name=None, **over):
    ob.data.materials.clear(); ob.data.materials.append(material(role, name, **over)); return ob

# ---------------------------------------------------------------------------------------------------------
# Review renders (Cycles on the GPU): a clear-sky day over dark tarmac, the same for every part, so parts made by
# different people can be judged side by side.
# ---------------------------------------------------------------------------------------------------------
def gpu_cycles(sc, samples=96):
    sc.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        for kind in ('OPTIX', 'CUDA'):
            try:
                prefs.compute_device_type = kind; prefs.get_devices()
                on = False
                for d in prefs.devices:
                    d.use = d.type == kind; on = on or d.use
                if on: break
            except Exception as e: print('[f1] cycles device', kind, e)
        sc.cycles.device = 'GPU'
    except Exception as e: print('[f1] GPU not enabled:', e)
    sc.cycles.samples = samples; sc.cycles.use_denoising = True; sc.cycles.use_adaptive_sampling = True
    sc.cycles.max_bounces = 6; sc.cycles.glossy_bounces = 4; sc.cycles.diffuse_bounces = 3
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'None' if 'None' in [i.identifier for i in type(sc.view_settings).bl_rna.properties['look'].enum_items] else sc.view_settings.look

def studio(sun_elevation_deg=38, sun_azimuth_deg=215, strength=1.0, ground=True, samples=96):
    """Outdoor review lighting: physical sky and a tarmac ground at y = 0. Returns the scene."""
    sc = bpy.context.scene
    gpu_cycles(sc, samples)
    w = bpy.data.worlds.new('review-sky'); sc.world = w; w.use_nodes = True
    nt = w.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld'); bg = nt.nodes.new('ShaderNodeBackground'); sky = nt.nodes.new('ShaderNodeTexSky')
    kinds = [i.identifier for i in sky.bl_rna.properties['sky_type'].enum_items]
    for k in ('MULTIPLE_SCATTERING', 'NISHITA', 'SINGLE_SCATTERING', 'HOSEK_WILKIE'):
        if k in kinds: sky.sky_type = k; break
    for attr, val in (('sun_elevation', math.radians(sun_elevation_deg)), ('sun_rotation', math.radians(sun_azimuth_deg)), ('sun_intensity', 1.0), ('sun_size', math.radians(0.8))):
        if hasattr(sky, attr): setattr(sky, attr, val)
    bg.inputs['Strength'].default_value = 0.22 * strength
    sc.view_settings.exposure = -2.4          # the physical sky is several stops hotter than a display white
    nt.links.new(sky.outputs[0], bg.inputs['Color']); nt.links.new(bg.outputs[0], out.inputs['Surface'])
    if ground and not bpy.data.objects.get('review-ground'):
        me = bpy.data.meshes.new('review-ground'); s = 60
        me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
        g = bpy.data.objects.new('review-ground', me); link(g)
        m = bpy.data.materials.new('review-tarmac'); m.use_nodes = True; p = m.node_tree.nodes['Principled BSDF']
        p.inputs['Base Color'].default_value = (0.045, 0.045, 0.048, 1); p.inputs['Roughness'].default_value = 0.55
        noise = m.node_tree.nodes.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 900; bump = m.node_tree.nodes.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.25; bump.inputs['Distance'].default_value = 0.002
        m.node_tree.links.new(noise.outputs[0], bump.inputs['Height']); m.node_tree.links.new(bump.outputs[0], p.inputs['Normal'])
        me.materials.append(m); g.hide_select = True
    return sc

def camera(pos_car, look_car, fov_deg=45, name='review-cam'):
    sc = bpy.context.scene
    cam = bpy.data.objects.get(name)
    if not cam:
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name)); link(cam)
    cam.data.sensor_fit = 'HORIZONTAL'; cam.data.sensor_width = 36; cam.data.lens = 18 / math.tan(math.radians(fov_deg) / 2)
    cam.data.clip_start = 0.02; cam.data.clip_end = 2000
    p, t = V(*pos_car), V(*look_car); f = (t - p).normalized(); r = f.cross(Vector((0, 0, 1))).normalized(); u = r.cross(f)
    m = Matrix((r, u, -f)).transposed().to_4x4(); m.translation = p; cam.matrix_world = m
    sc.camera = cam
    return cam

def render(path, res=(1600, 900), samples=None):
    sc = bpy.context.scene
    if samples: sc.cycles.samples = samples
    sc.render.resolution_x, sc.render.resolution_y = res; sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'; sc.render.filepath = path
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    print('[f1] rendered', path)

# The views every car part is judged from (car frame). 'chase' is the gameplay camera: what must look right first.
VIEWS = {
    'chase':      ((0.0, 1.38, -5.3), (0.0, 0.78, 3.2), 56),
    'chase_low':  ((1.9, 0.55, -4.6), (0.0, 0.45, 0.6), 48),
    'front34':    ((-2.9, 1.15, 4.6), (0.0, 0.42, 0.5), 38),
    'rear34':     ((3.0, 1.2, -4.9), (0.0, 0.45, -0.4), 38),
    'side':       ((7.5, 0.75, 0.25), (0.0, 0.5, 0.25), 42),
    'top':        ((0.0, 9.0, 0.3), (0.0, 0.0, 0.29), 40),
    'front':      ((0.0, 0.62, 7.5), (0.0, 0.48, 0.0), 30),
    'rear':       ((0.0, 0.72, -7.2), (0.0, 0.5, 0.0), 30),
    'cockpit':    ((0.0, 0.722, 0.205), (0.0, 0.66, 2.2), 76),
    'tcam':       ((0.0, 1.085, -0.185), (0.0, 0.62, 0.86), 68),
    'wheel_fl':   ((1.9, 0.5, 2.555), (0.81, 0.33, 1.755), 30),
    'wheel_rl':   ((1.9, 0.5, -2.545), (0.76, 0.34, -1.645), 30),
    'nose_close': ((-1.2, 0.55, 3.9), (0.0, 0.25, 2.6), 36),
    'rearwing':   ((1.6, 1.25, -3.6), (0.0, 0.72, -2.1), 36),
}

def review(outdir, prefix='', views=None, res=(1600, 900), samples=None):
    """Renders the named views (default: all) into outdir as <prefix><view>.png."""
    for name in (views or list(VIEWS)):
        pos, look, fov = VIEWS[name]
        camera(pos, look, fov)
        if name == 'top': bpy.context.scene.camera.rotation_euler = (0, 0, math.pi)   # nose up the picture
        render(os.path.join(outdir, f'{prefix}{name}.png'), res, samples)

# ---------------------------------------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------------------------------------
def export_glb(path, objects=None, apply=True):
    """Writes the given objects (default: every mesh and empty that is not a review helper) as one GLB in the car frame."""
    sc = bpy.context.scene
    objs = objects or [o for o in sc.objects if o.type in ('MESH', 'EMPTY', 'ARMATURE') and not o.name.startswith('review-')]
    for o in sc.objects: o.select_set(False)
    for o in objs: o.select_set(True)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_apply=apply, export_yup=True, export_tangents=False, export_normals=True, export_texcoords=True,
              export_materials='EXPORT', export_cameras=False, export_lights=False, export_extras=True, export_animations=True, export_skins=True)
    try: bpy.ops.export_scene.gltf(**kw)
    except TypeError as e:
        print('[f1] exporter option not accepted, retrying with the basic set:', e)
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=apply, export_yup=True, export_extras=True)
    print('[f1] exported', path, os.path.getsize(path), 'bytes,', tris(objs), 'triangles')

def save_blend(path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(path), compress=True)
