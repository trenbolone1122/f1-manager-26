# Original Formula 1 carbon monocoque cockpit tub, sculpted padded carbon sidewalls,
# lower FIA shoulder/neck surround, custom-moulded bucket seat, forward dash cowl,
# safety/telemetry/hydration equipment, and printed motorsport decals (assets/models/parts/cockpit.glb).
#
# Dynamically conforms to assets-src/blender/car/cockpit_opening.json so every solid vertex
# sits strictly inside Cockpit_Shell (zero exterior poke-through) while keeping the full-lock
# (±140 deg) driver arm/wrist/hand and seated hip/knee/shin envelopes completely clear.
#
# Semantic collision-ready meshes exported:
#   Tub_SideWall_L, Tub_SideWall_R, Tub_Headrest, Tub_Seat, Tub_DashCowl,
#   Tub_SideEquip_L, Tub_SideEquip_R, Cockpit_Decals (non-solid overlay)
#
# Can be imported by build_driver.py via build_cockpit_tub(coll=...) OR run standalone:
#   blender -b -P assets-src/blender/driver/cockpit_tub.py -- \
#     --out assets/models/parts/cockpit.glb [--render out/controls/tub --samples 24]
#
# Car frame everywhere: +X = car left, +Y = up, +Z = forward (metres).
# Blender frame via f1.V(x, y, z) = (x, -z, y).
import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
_LIB_DIR = os.path.normpath(os.path.join(_THIS_DIR, '..', 'lib'))
_CTRL_DIR = os.path.normpath(os.path.join(_THIS_DIR, '..', 'controls'))
for _p in (_THIS_DIR, _LIB_DIR, _CTRL_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import f1
import common as C

ROOT_DIR = os.path.normpath(os.path.join(_THIS_DIR, '..', '..', '..'))
DEFAULT_OUT = os.path.join(ROOT_DIR, 'assets', 'models', 'parts', 'cockpit.glb')
TUB_ATLAS_PATH = os.path.join(ROOT_DIR, 'assets', 'textures', 'controls', 'tub_print.png')
OPENING_JSON_PATH = os.path.join(ROOT_DIR, 'assets-src', 'blender', 'car', 'cockpit_opening.json')

# Normalized UV rects (u0, v0, u1, v1) with v=0 at TOP (glTF / Pillow convention)
# matching assets-src/blender/controls/gen_tub_atlas.py exactly.
ATLAS_RECTS = {
    'decal_e':         (0.02, 0.02, 0.24, 0.24),
    'decal_n':         (0.26, 0.02, 0.48, 0.24),
    'decal_hv':        (0.50, 0.02, 0.74, 0.24),
    'decal_tow':       (0.76, 0.02, 0.98, 0.24),
    'plate_chassis':   (0.02, 0.27, 0.56, 0.44),
    'plate_headrest':  (0.58, 0.27, 0.98, 0.44),
    'strap_pull':      (0.02, 0.47, 0.48, 0.58),
    'loom_tag':        (0.50, 0.47, 0.98, 0.58),
    'panel_left_ext':  (0.02, 0.61, 0.98, 0.78),
    'panel_right_tel': (0.02, 0.81, 0.98, 0.98),
}


def _srgb_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _rgb_lin(r, g, b):
    return (_srgb_lin(r), _srgb_lin(g), _srgb_lin(b), 1.0)


# Curated vertex-color palette (linear RGBA)
COL_WHITE      = (1.0, 1.0, 1.0, 1.0)
COL_TI         = _rgb_lin(0.74, 0.77, 0.81)  # brushed titanium / billet aluminum
COL_STEEL      = _rgb_lin(0.58, 0.61, 0.66)  # stainless hex bolts & anchor clevises
COL_GUNMETAL   = _rgb_lin(0.26, 0.29, 0.34)  # hard-anodised connector barrels
COL_ANOD_RED   = _rgb_lin(0.84, 0.12, 0.12)  # fire extinguisher button / AN-4 red fitting
COL_ANOD_BLUE  = _rgb_lin(0.12, 0.42, 0.88)  # drink QD coupler / AN-4 blue fitting / connector lock
COL_ANOD_GOLD  = _rgb_lin(0.84, 0.64, 0.16)  # mil-spec gold bayonet shell / brass mist nozzles
COL_BRAID_SILV = _rgb_lin(0.68, 0.71, 0.75)  # stainless-braided extinguisher line

COL_MAT_RED    = _rgb_lin(0.78, 0.11, 0.11)  # red safety flip-guard & pull-strap webbing
COL_MAT_BLUE   = _rgb_lin(0.14, 0.40, 0.84)  # neutral pushbutton cap
COL_MAT_YEL    = _rgb_lin(0.90, 0.72, 0.10)  # heatshrink ID bands & bar-tacks
COL_MAT_GRN    = _rgb_lin(0.14, 0.74, 0.34)  # ERS safe status indicator bezel
COL_SILICONE   = _rgb_lin(0.80, 0.86, 0.92)  # frosted translucent silicone hydration drink tube
COL_STITCH     = _rgb_lin(0.30, 0.33, 0.38)  # subtle slate contrast upholstery seam stitch


# ---------------------------------------------------------------------------------------------------------
# Dynamic Cockpit Opening Contour Loader (from assets-src/blender/car/cockpit_opening.json)
# ---------------------------------------------------------------------------------------------------------
def _load_opening():
    """Load exact cockpit opening contour & vertical limits from cockpit_opening.json."""
    fallback_pts = [
        (0.1600, -0.0450),
        (0.1800, -0.0430),
        (0.2000, -0.0365),
        (0.2307, -0.0157),
        (0.2524,  0.0167),
        (0.2600,  0.0550),
        (0.1811,  0.7258),
        (0.1753,  0.7443),
        (0.1659,  0.7613),
        (0.1535,  0.7762),
        (0.1384,  0.7885),
        (0.1212,  0.7975),
        (0.1026,  0.8031),
        (0.0833,  0.8050),
        (0.0000,  0.8050),
    ]
    info = {
        'top_y': 0.5758,
        'floor_y': 0.1400,
        'z_min': -0.0450,
        'z_max': 0.8050,
        'side_pts': fallback_pts,
    }
    if not os.path.exists(OPENING_JSON_PATH):
        return info
    try:
        with open(OPENING_JSON_PATH, 'r') as fp:
            data = json.load(fp)
        for k in ('y', 'opening_y', 'deck_y'):
            if k in data and isinstance(data[k], (int, float)):
                info['top_y'] = float(data[k])
                break
        for k in ('shell_floor_y', 'floor_y'):
            if k in data and isinstance(data[k], (int, float)):
                info['floor_y'] = float(data[k])
                break
        raw = (data.get('outline_xz') or data.get('opening_xz') or data.get('points')
               or data.get('polygon') or data.get('outline') or [])
        pos_pts = []
        for pt in raw:
            if isinstance(pt, dict):
                x = float(pt.get('x', 0.0))
                z = float(pt.get('z', 0.0))
            else:
                x = float(pt[0])
                z = float(pt[1]) if len(pt) == 2 else float(pt[2])
            if x >= -1e-6:
                pos_pts.append((max(0.0, x), z))
        if len(pos_pts) >= 4:
            # Sort by z ascending; where multiple vertices share z_min or z_max keep the outermost x
            # except at the extreme tip z_max where x=0 closes the arc.
            pos_pts.sort(key=lambda p: (round(p[1], 5), -p[0]))
            dedup = []
            for x, z in pos_pts:
                if dedup and abs(z - dedup[-1][1]) < 1e-4:
                    # Keep outermost width on rear flat, but keep closure x=0 at very front tip
                    if x > dedup[-1][0]:
                        dedup[-1] = (x, z)
                else:
                    dedup.append((x, z))
            # Add exact closure point at z_max if needed
            z_min = min(p[1] for p in dedup)
            z_max = max(p[1] for p in dedup)
            if dedup[-1][0] > 1e-4:
                dedup.append((0.0, z_max))
            info['z_min'] = z_min
            info['z_max'] = z_max
            info['side_pts'] = dedup
    except Exception as exc:
        print('[cockpit_tub] warning loading cockpit_opening.json, using fallback:', exc)
    return info


OPENING = _load_opening()
TOP_Y = OPENING['top_y'] - 0.0020      # 0.5740: strictly <= 0.574 inside Cockpit_Shell top (0.576)
FLOOR_Y = OPENING['floor_y'] + 0.0030  # 0.1430: 3 mm above Cockpit_Shell floor (0.1400)
Z_MIN = OPENING['z_min'] + 0.0030      # -0.0420: strictly inside rear wall (-0.0450)
Z_MAX = OPENING['z_max'] - 0.0080      # +0.7970: strictly inside front wall (+0.8050) & behind footwell step


def _open_hw(z):
    """Exact positive-X half-width of the Cockpit_Shell opening at longitudinal coordinate z."""
    pts = OPENING['side_pts']
    if z <= pts[0][1]:
        return pts[0][0]
    if z >= pts[-1][1]:
        return pts[-1][0]
    for i in range(len(pts) - 1):
        x0, z0 = pts[i]
        x1, z1 = pts[i + 1]
        if z0 <= z <= z1:
            dz = z1 - z0
            if dz < 1e-7:
                return min(x0, x1)
            t = (z - z0) / dz
            return x0 + (x1 - x0) * t
    return 0.18


def _wall_outer_x(z):
    """Outer face of our carbon monocoque sidewall, guaranteed strictly inside Cockpit_Shell."""
    return max(0.010, _open_hw(z) - 0.0016)


def _wall_inner_x(z):
    """Inner arm-clearance skin face of the carbon monocoque sidewall.
    Leaves >= 12-35 mm margin to shoulders/elbows/forearms and >= 4-10 mm margin to gloved hands
    across full ±140 deg steering lock while providing real solid wall thickness (2.5-5.0 mm).
    """
    ox = _wall_outer_x(z)
    # Thin slightly through the steering-wheel knuckle/hand pinch zone z in [0.57..0.68]
    pinch = C.smoothstep(0.54, 0.59, z) * (1.0 - C.smoothstep(0.66, 0.70, z))
    thick = C.lerp(0.0046, 0.0024, pinch)
    return max(0.008, ox - thick)


def _coaming_inner_x(z):
    """Inner lip of the rolled padded carbon top coaming edge (y = 0.556..TOP_Y)."""
    ox = _wall_outer_x(z)
    pinch = C.smoothstep(0.53, 0.59, z) * (1.0 - C.smoothstep(0.66, 0.71, z))
    thick = C.lerp(0.0068, 0.0032, pinch)
    return max(0.008, ox - thick)


# ---------------------------------------------------------------------------------------------------------
# Materials, exact car-frame metre UVs, and vertex-color attribute helpers
# ---------------------------------------------------------------------------------------------------------
def _ensure_tub_material(role):
    """Create or retrieve clean role-named Blender materials with realistic Cycles preview shaders."""
    m = bpy.data.materials.get(role)

    if role == 'tub_decal':
        if m:
            return m
        m = bpy.data.materials.new('tub_decal')
        m.use_nodes = True
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        p.inputs['Roughness'].default_value = 0.36
        p.inputs['Metallic'].default_value = 0.04
        if os.path.exists(TUB_ATLAS_PATH):
            img = bpy.data.images.load(TUB_ATLAS_PATH, check_existing=True)
            tex = nt.nodes.new('ShaderNodeTexImage')
            tex.image = img
            nt.links.new(tex.outputs['Color'], p.inputs['Base Color'])
            nt.links.new(tex.outputs['Alpha'], p.inputs['Alpha'])
        if hasattr(m, 'blend_method'):
            m.blend_method = 'CLIP'
        return m

    if role in ('metal', 'colour'):
        if m is None:
            m = bpy.data.materials.new(role)
        m.use_nodes = True
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        if p and not p.inputs['Base Color'].is_linked:
            vcol = nt.nodes.new('ShaderNodeVertexColor')
            vcol.layer_name = 'Col'
            nt.links.new(vcol.outputs['Color'], p.inputs['Base Color'])
            if role == 'metal':
                p.inputs['Metallic'].default_value = 0.92
                p.inputs['Roughness'].default_value = 0.26
            else:
                p.inputs['Metallic'].default_value = 0.0
                p.inputs['Roughness'].default_value = 0.44
        m['role'] = role
        return m

    if m:
        return m

    m = C.ensure_role_material(role)
    if role in ('carbon', 'carbon_matte'):
        nt = m.node_tree
        p = nt.nodes.get('Principled BSDF')
        if p and not p.inputs['Base Color'].is_linked:
            uvn = nt.nodes.new('ShaderNodeTexCoord')
            chk = nt.nodes.new('ShaderNodeTexChecker')
            chk.inputs['Scale'].default_value = 125.0
            c_dark = (0.014, 0.015, 0.018, 1.0) if role == 'carbon' else (0.018, 0.019, 0.022, 1.0)
            c_lite = (0.036, 0.038, 0.044, 1.0) if role == 'carbon' else (0.032, 0.034, 0.039, 1.0)
            chk.inputs['Color1'].default_value = c_dark
            chk.inputs['Color2'].default_value = c_lite
            nt.links.new(uvn.outputs['UV'], chk.inputs['Vector'])
            nt.links.new(chk.outputs['Color'], p.inputs['Base Color'])
    return m


def _box_uv_metres_car(ob, scale=1.0):
    """Assign exact 1:1 car-frame triplanar UVs in real-world metres."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        nx, ny, nz = f1.to_car(f.normal)
        ax, ay, az = abs(nx), abs(ny), abs(nz)
        for lp in f.loops:
            x, y, z = f1.to_car(lp.vert.co)
            if ay >= ax and ay >= az:
                lp[uv_layer].uv = (x * scale, z * scale)
            elif ax >= ay and ax >= az:
                lp[uv_layer].uv = (z * scale, y * scale)
            else:
                lp[uv_layer].uv = (x * scale, y * scale)
    bm.to_mesh(me)
    bm.free()
    me.update()


def _set_vcol(ob, rgba):
    """Fill a uniform linear RGBA vertex-color attribute ('Col') on an object."""
    me = ob.data
    attr = me.color_attributes.get('Col')
    if attr is None:
        attr = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    me.color_attributes.active_color = attr
    n = len(me.loops)
    attr.data.foreach_set('color', list(rgba) * n)
    return ob


def _finish_bm(name, bm, role, coll, vcol=None, smooth=True, uv_box=True):
    """Convert a car-frame bmesh (already converted via f1.V) into a clean mesh object."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    me.update()
    ob = bpy.data.objects.new(name, me)
    f1.link(ob, coll)
    ob.data.materials.clear()
    ob.data.materials.append(_ensure_tub_material(role))
    if uv_box:
        _box_uv_metres_car(ob, 1.0)
    if vcol is not None:
        _set_vcol(ob, vcol)
    return ob


def _make_box_car(name, center, size, role, coll, rot_euler=(0.0, 0.0, 0.0), bevel=0.0, vcol=None):
    """Create a beveled oriented box in car frame."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    R = (Matrix.Rotation(rot_euler[2], 3, 'Z')
         @ Matrix.Rotation(rot_euler[1], 3, 'Y')
         @ Matrix.Rotation(rot_euler[0], 3, 'X'))
    c = Vector(center)
    for v in bm.verts:
        p = R @ v.co + c
        v.co = f1.V(*p)
    return _finish_bm(name, bm, role, coll, vcol=vcol, smooth=(bevel > 0.0))


def _make_cyl_car(name, p0, p1, r0, r1, seg, role, coll, vcol=None, bevel_end=0.0):
    """Create a tapered cylinder / fastener / connector between two car-frame points."""
    a, b = Vector(p0), Vector(p1)
    d = b - a
    length = d.length
    if length < 1e-6:
        return None
    z_ax = d / length
    ref = Vector((0, 1, 0)) if abs(z_ax.y) < 0.92 else Vector((1, 0, 0))
    x_ax = ref.cross(z_ax).normalized()
    y_ax = z_ax.cross(x_ax).normalized()

    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg,
                          radius1=r0, radius2=r1, depth=length)
    if bevel_end > 0.0:
        edges = [e for e in bm.edges if len(e.link_faces) == 2]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel_end, segments=2, affect='EDGES', clamp_overlap=True)
    mid = (a + b) * 0.5
    for v in bm.verts:
        p = mid + x_ax * v.co.x + y_ax * v.co.y + z_ax * v.co.z
        v.co = f1.V(*p)
    return _finish_bm(name, bm, role, coll, vcol=vcol, smooth=(seg >= 10))


def _make_torx_bolt(name, pos, normal, r_head, depth, coll, vcol=COL_TI):
    """Countersunk titanium socket/Torx fastener head."""
    n = Vector(normal).normalized()
    p = Vector(pos)
    return _make_cyl_car(name, p - n * 0.0004, p + n * depth, r_head, r_head * 0.88, 6,
                         'metal', coll, vcol=vcol, bevel_end=r_head * 0.14)


def _make_tube_vcol(name, pts, rad, seg, role, coll, vcol=None, ref=(0, 1, 0), cap_a=True, cap_b=True):
    """Build a smooth tube along car-frame points with exact metre UVs and optional vertex color."""
    if ref is None:
        ref = (0, 1, 0)
    ob = C.build_tube(name, pts, rad, seg=seg, role=role, ref=ref, cap_a=cap_a, cap_b=cap_b, coll=coll)
    ob.data.materials.clear()
    ob.data.materials.append(_ensure_tub_material(role))
    if vcol is not None:
        _set_vcol(ob, vcol)
    return ob


def _make_solid_loft(name, rings_car, role, coll, closed_u=True, cap_a=True, cap_b=True, vcol=None):
    """Loft a closed-section solid mesh with real-world metre UVs and clean normals."""
    ob = C.build_loft(name, rings_car, role, closed_u=closed_u, cap_a=cap_a, cap_b=cap_b, coll=coll)
    ob.data.materials.clear()
    ob.data.materials.append(_ensure_tub_material(role))
    if vcol is not None:
        _set_vcol(ob, vcol)
    return ob


def _add_atlas_quad(bm, uv_layer, center, right, up, w, h, atlas_key):
    """Append an upright UV-mapped decal quad into a shared bmesh for Cockpit_Decals."""
    u0, v0, u1, v1 = ATLAS_RECTS[atlas_key]
    vb = 1.0 - v1
    vt = 1.0 - v0
    c = Vector(center)
    r = Vector(right).normalized() * (w * 0.5)
    u = Vector(up).normalized() * (h * 0.5)
    v0_bm = bm.verts.new(f1.V(*(c - r - u)))
    v1_bm = bm.verts.new(f1.V(*(c + r - u)))
    v2_bm = bm.verts.new(f1.V(*(c + r + u)))
    v3_bm = bm.verts.new(f1.V(*(c - r + u)))
    f = bm.faces.new([v0_bm, v1_bm, v2_bm, v3_bm])
    f.smooth = False
    for lp, uv in zip(f.loops, [(u0, vb), (u1, vb), (u1, vt), (u0, vt)]):
        lp[uv_layer].uv = uv


def _fix_unmapped_uvs_metres(ob):
    """Ensure every non-decal face has valid ~1:1 real-world metre UVs."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv_layer = bm.loops.layers.uv.verify()
    fixed = 0
    for f in bm.faces:
        lps = list(f.loops)
        if len(lps) < 3:
            continue
        uv0, uv1, uv2 = lps[0][uv_layer].uv, lps[1][uv_layer].uv, lps[2][uv_layer].uv
        uv_area = abs((uv1.x - uv0.x) * (uv2.y - uv0.y) - (uv2.x - uv0.x) * (uv1.y - uv0.y)) * 0.5
        p0, p1, p2 = lps[0].vert.co, lps[1].vert.co, lps[2].vert.co
        geo_area = 0.5 * (p1 - p0).cross(p2 - p0).length
        if geo_area > 1e-9:
            ratio = math.sqrt(uv_area / geo_area) if uv_area > 0 else 0.0
            if ratio < 0.25 or ratio > 4.0:
                nx, ny, nz = f1.to_car(f.normal)
                ax, ay, az = abs(nx), abs(ny), abs(nz)
                for lp in lps:
                    x, y, z = f1.to_car(lp.vert.co)
                    if ay >= ax and ay >= az:
                        lp[uv_layer].uv = (x, z)
                    elif ax >= ay and ax >= az:
                        lp[uv_layer].uv = (z, y)
                    else:
                        lp[uv_layer].uv = (x, y)
                fixed += 1
    if fixed:
        bm.to_mesh(me)
        me.update()
    bm.free()


def _join_semantic_group(objs, name, coll):
    """Join heterogeneous material objects into one cleanly named semantic collider object,
    ensuring every joined part has consistent Col attributes and clean 1:1 metre UVs.
    """
    valid = [o for o in objs if o is not None and o.type == 'MESH']
    if not valid:
        return None
    has_any_vcol = any(o.data.color_attributes.get('Col') is not None for o in valid)
    if has_any_vcol:
        for o in valid:
            if o.data.color_attributes.get('Col') is None:
                _set_vcol(o, COL_WHITE)
    joined = C.join_objects(valid, name, coll=coll)
    _fix_unmapped_uvs_metres(joined)
    return joined


# ---------------------------------------------------------------------------------------------------------
# 1. SCULPTED PADDED CARBON COCKPIT SIDEWALLS, COAMING TRIM, LOWER BOLSTERS & FLOOR HALVES
#    -> Tub_SideWall_L (+X) and Tub_SideWall_R (-X)
# ---------------------------------------------------------------------------------------------------------
def _build_sidewall(sgn, coll):
    """Build one complete sculpted dark padded carbon cockpit side strictly inside Cockpit_Shell:
      - Full-height autoclave carbon monocoque sidewall following cockpit_opening.json linearly
      - Rolled gloss-carbon top coaming lip (y = 0.556..TOP_Y) with stitched suede edge bead
      - Wide recessed arm-clearance bay (y = 0.355..0.548) keeping >= 5-35 mm margin across ±140° lock
      - Thick quilted dark-suede lower hip/thigh & knee bolsters (y = 0.178..0.340) + rear shoulder bolster
      - Sealed floor pan half (y = FLOOR_Y = 0.143) & rear structural firewall bulkhead half (z = Z_MIN)
      - Flush titanium M5 structural fasteners along sill and floor flanges
    """
    tag = 'L' if sgn > 0 else 'R'
    parts = []

    # 1A. Main sculpted solid-section carbon_matte sidewall + floor pan (z = Z_MIN .. 0.760)
    #     Stops cleanly at z = 0.760 right where Cockpit_Shell steps up into the footwell tunnel (z = 0.761)!
    z_stations = [
        Z_MIN, -0.025, -0.005, 0.025, 0.055,
        0.120, 0.200, 0.280, 0.360, 0.440,
        0.520, 0.580, 0.635, 0.685, 0.726,
        0.746, 0.760,
    ]
    wall_rings = []
    for z in z_stations:
        ox = _wall_outer_x(z)
        ix = _wall_inner_x(z)
        cx = _coaming_inner_x(z)
        # Subtle structural longitudinal flute step near y=0.350 separating bolster & arm bay
        sill_x = max(ix - 0.0022, 0.012) if z < 0.56 else ix
        # Closed hollow-wall cross-section with real thickness (outer skin hugging Cockpit_Shell,
        # beveled top edge right below TOP_Y, sculpted inner wall, lower floor corner, floor pan to x=0)
        prof = [
            (sgn * ox,            FLOOR_Y),          # 0: outer bottom corner
            (sgn * ox,            TOP_Y - 0.002),    # 1: outer top corner (strictly <= 0.5744)
            (sgn * (ox - 0.002),  TOP_Y),            # 2: top outer bevel
            (sgn * (cx + 0.002),  TOP_Y),            # 3: top inner bevel
            (sgn * cx,            TOP_Y - 0.005),    # 4: rolled inner coaming edge
            (sgn * cx,            0.556),            # 5: coaming drop
            (sgn * ix,            0.546),            # 6: 45-deg chamfer into recessed arm bay
            (sgn * ix,            0.358),            # 7: clean arm-clearance wall
            (sgn * sill_x,        0.346),            # 8: lower structural sill lip
            (sgn * ix,            0.336),            # 9: bolster recess upper edge
            (sgn * ix,            0.168),            # 10: lower sidewall above floor gusset
            (sgn * (ix - 0.016),  FLOOR_Y + 0.010),  # 11: 45-deg structural floor gusset chamfer
            (sgn * 0.001,         FLOOR_Y + 0.004),  # 12: floor top face at centreline (<= 0.147!)
            (sgn * 0.001,         FLOOR_Y),          # 13: floor bottom face at centreline
        ]
        # Keep consistent outward CCW winding for both +X and -X halves
        if sgn < 0:
            prof = list(reversed(prof))
        wall_rings.append([Vector((x, y, z)) for (x, y) in prof])

    parts.append(_make_solid_loft(
        f'SideWall_Carbon_{tag}', wall_rings, 'carbon_matte', coll, closed_u=True, cap_a=True, cap_b=True
    ))

    # 1B. Rolled Gloss-Carbon Upper Coaming Trim Cap + Dark Stitched Suede Edge Bead
    #     Follows cockpit_opening.json from rear arc (z=0.045) all the way forward to front arc (z=0.760)
    trim_z = [C.lerp(0.045, 0.760, i / 36) for i in range(37)]
    cap_rings = []
    bead_pts = []
    stitch_pts = []
    for z in trim_z:
        ox = _wall_outer_x(z) - 0.0004
        cx = _coaming_inner_x(z) - 0.0006
        mid = 0.5 * (ox + cx)
        prof = [
            (sgn * ox,            0.562),
            (sgn * ox,            TOP_Y - 0.0012),
            (sgn * (ox - 0.0015), TOP_Y),
            (sgn * (mid),         TOP_Y + 0.0002),
            (sgn * (cx + 0.0014), TOP_Y - 0.0004),
            (sgn * cx,            TOP_Y - 0.0038),
            (sgn * cx,            0.558),
            (sgn * (cx + 0.0018), 0.556),
        ]
        if sgn < 0:
            prof = list(reversed(prof))
        cap_rings.append([Vector((x, y, z)) for (x, y) in prof])
        # Soft dark-suede padded inner rim trim & stitch line tucked cleanly under coaming lip
        bead_pts.append(Vector((sgn * (cx + 0.0004), 0.555, z)))
        stitch_pts.append(Vector((sgn * (cx - 0.0002), 0.559, z)))

    parts.append(_make_solid_loft(
        f'SideWall_CoamingCap_{tag}', cap_rings, 'carbon', coll, closed_u=True, cap_a=True, cap_b=True
    ))
    parts.append(_make_tube_vcol(
        f'SideWall_SuedeRim_{tag}', bead_pts, 0.0030, seg=8, role='suede', coll=coll
    ))
    parts.append(_make_tube_vcol(
        f'SideWall_RimStitch_{tag}', stitch_pts, 0.0009, seg=6, role='colour', coll=coll, vcol=COL_STITCH
    ))

    # 1C. Sculpted Padded Dark-Suede Side Bolsters (real 12-16 mm thickness + beveled edges + quilting!)
    #   (i) Lower Hip / Rib Side Bolster (z = 0.08..0.46, y = 0.178..0.332)
    #       Hips stay |x| <= 0.175 -> pad inner face stays >= 0.186 (>= 11 mm clear!)
    hip_z = [C.lerp(0.08, 0.455, i / 14) for i in range(15)]
    hip_rings = []
    for i, z in enumerate(hip_z):
        env = C.smoothstep(0.08, 0.12, z) * (1.0 - C.smoothstep(0.415, 0.455, z))
        ix = _wall_inner_x(z)
        pad_in = max(0.186, ix - 0.015 * env)
        y_lo = 0.182 + 0.006 * (1.0 - env)
        y_hi = 0.330 - 0.006 * (1.0 - env)
        prof = [
            (sgn * (ix + 0.001),       y_lo),
            (sgn * (ix + 0.001),       y_hi),
            (sgn * (pad_in + 0.004),   y_hi),
            (sgn * pad_in,             y_hi - 0.012),
            (sgn * (pad_in - 0.0015 * env), 0.5 * (y_lo + y_hi)),
            (sgn * pad_in,             y_lo + 0.012),
            (sgn * (pad_in + 0.004),   y_lo),
        ]
        if sgn < 0:
            prof = list(reversed(prof))
        hip_rings.append([Vector((x, y, z)) for (x, y) in prof])
    parts.append(_make_solid_loft(
        f'SideWall_HipPad_{tag}', hip_rings, 'suede', coll, closed_u=True, cap_a=True, cap_b=True
    ))
    # Subtle contrast quilted stitch ribs across hip bolster
    for zs in (0.15, 0.23, 0.31, 0.39):
        ix = _wall_inner_x(zs)
        px = max(0.185, ix - 0.0155)
        st_pts = [
            Vector((sgn * (px + 0.002), 0.194, zs - 0.010)),
            Vector((sgn * (px - 0.0012), 0.256, zs)),
            Vector((sgn * (px + 0.002), 0.318, zs + 0.010)),
        ]
        parts.append(_make_tube_vcol(
            f'SideWall_HipStitch_{tag}_{int(zs*100)}', st_pts, 0.0011, seg=6,
            role='colour', coll=coll, vcol=COL_STITCH
        ))

    #   (ii) Forward Sculpted Foam Knee-Protection Pad (z = 0.54..0.725, y = 0.220..0.375)
    #        Thighs/knees stay |x| <= 0.155 -> pad inner face stays >= 0.168 (>= 13 mm clear!)
    #        (Note: left brake-bias box is at z=0.47..0.555, y=0.26..0.31 -> start left knee pad at z=0.57!)
    kz0 = 0.570 if sgn > 0 else 0.535
    knee_z = [C.lerp(kz0, 0.725, i / 10) for i in range(11)]
    knee_rings = []
    for z in knee_z:
        env = C.smoothstep(kz0, kz0 + 0.025, z) * (1.0 - C.smoothstep(0.695, 0.725, z))
        ix = _wall_inner_x(z)
        pad_in = max(0.168, ix - 0.013 * env)
        y_lo = 0.228
        y_hi = 0.370
        prof = [
            (sgn * (ix + 0.001),       y_lo),
            (sgn * (ix + 0.001),       y_hi),
            (sgn * (pad_in + 0.004),   y_hi),
            (sgn * pad_in,             y_hi - 0.010),
            (sgn * pad_in,             y_lo + 0.010),
            (sgn * (pad_in + 0.004),   y_lo),
        ]
        if sgn < 0:
            prof = list(reversed(prof))
        knee_rings.append([Vector((x, y, z)) for (x, y) in prof])
    parts.append(_make_solid_loft(
        f'SideWall_KneePad_{tag}', knee_rings, 'suede', coll, closed_u=True, cap_a=True, cap_b=True
    ))

    #   (iii) Upper Rear Shoulder/Upper-Arm Sculpted Suede Bolster (z = 0.06..0.28, y = 0.355..0.545)
    #         Shoulders stay |x| <= 0.210 -> pad inner face stays >= 0.220 (>= 10 mm clear!)
    sh_z = [C.lerp(0.065, 0.285, i / 10) for i in range(11)]
    sh_rings = []
    for z in sh_z:
        env = C.smoothstep(0.065, 0.100, z) * (1.0 - C.smoothstep(0.245, 0.285, z))
        ix = _wall_inner_x(z)
        pad_in = max(0.220, ix - 0.014 * env)
        y_lo, y_hi = 0.360, 0.542
        prof = [
            (sgn * (ix + 0.001),      y_lo),
            (sgn * (ix + 0.001),      y_hi),
            (sgn * (pad_in + 0.004),  y_hi),
            (sgn * pad_in,            y_hi - 0.010),
            (sgn * pad_in,            y_lo + 0.010),
            (sgn * (pad_in + 0.004),  y_lo),
        ]
        if sgn < 0:
            prof = list(reversed(prof))
        sh_rings.append([Vector((x, y, z)) for (x, y) in prof])
    parts.append(_make_solid_loft(
        f'SideWall_ShoulderPad_{tag}', sh_rings, 'suede', coll, closed_u=True, cap_a=True, cap_b=True
    ))

    # 1D. Rear Survival-Cell Firewall Bulkhead Half (z = Z_MIN .. Z_MIN + 0.006, y = FLOOR_Y .. TOP_Y)
    bw_x = _wall_outer_x(Z_MIN) - 0.002
    parts.append(_make_box_car(
        f'RearBulkhead_{tag}',
        (sgn * bw_x * 0.5, 0.5 * (FLOOR_Y + TOP_Y), Z_MIN + 0.003),
        (bw_x, TOP_Y - FLOOR_Y, 0.006),
        'carbon_matte', coll, bevel=0.0012
    ))
    # Vertical structural stiffening rib on rear bulkhead
    parts.append(_make_box_car(
        f'RearBulkhead_Rib_{tag}',
        (sgn * 0.095, 0.355, Z_MIN + 0.009),
        (0.016, 0.380, 0.008),
        'carbon', coll, bevel=0.0015
    ))

    # 1E. Recessed Countersunk Titanium M5 Fasteners along structural sill (flush with wall!)
    for bi, zb in enumerate((0.12, 0.24, 0.36, 0.48, 0.60, 0.70)):
        ix = _wall_inner_x(zb)
        parts.append(_make_torx_bolt(
            f'SideWall_Bolt_{tag}_{bi}',
            (sgn * (ix - 0.0005), 0.348, zb),
            (-sgn, 0.0, 0.0), 0.0030, 0.0014, coll, vcol=COL_TI
        ))

    return _join_semantic_group(parts, f'Tub_SideWall_{tag}', coll)


# ---------------------------------------------------------------------------------------------------------
# 2. LOWER FIA HEAD / SHOULDER SURROUND & EXTRACTION HARDWARE (strictly y <= 0.573!)
#    -> Tub_Headrest (does NOT overlap car_body.glb's exterior headrest above y = 0.576)
# ---------------------------------------------------------------------------------------------------------
def _build_headrest_lower(coll):
    """Build sculpted FIA Nomex-wrapped lower neck/shoulder surround padding inside Cockpit_Shell,
    with stitch seams, flush red extraction pull-straps, yellow bar-tacks, and 4 Ti quick-release pins.
    Strictly y <= 0.5735 so zero poke-through above Body_shell's y = 0.576 headrest collar!
    """
    parts = []

    # 2A. Sculpted U-shaped dark energy-absorbing FIA Nomex foam horseshoe (z = -0.036 .. +0.215, y = 0.435 .. 0.572)
    #     Follows the rear arc of Cockpit_Shell tightly while staying >= 10 mm outside driver shoulders (|x| <= 0.210)
    #     and strictly behind HANS/torso at the rear (z <= +0.015)!
    u_pts = [
        # Right wing tip -> rear right arc -> rear center -> rear left arc -> left wing tip
        (-0.224,  0.210, 0.014),
        (-0.232,  0.145, 0.018),
        (-0.240,  0.075, 0.022),
        (-0.232,  0.022, 0.024),
        (-0.190, -0.014, 0.026),
        (-0.120, -0.024, 0.028),
        ( 0.000, -0.026, 0.028),
        (+0.120, -0.024, 0.028),
        (+0.190, -0.014, 0.026),
        (+0.232,  0.022, 0.024),
        (+0.240,  0.075, 0.022),
        (+0.232,  0.145, 0.018),
        (+0.224,  0.210, 0.014),
    ]
    # Sample smooth horseshoe centerline
    cl_raw = [Vector((x, 0.504, z)) for (x, z, _t) in u_pts]
    cl_pts = C.catmull_rom_centripetal(cl_raw, 36)
    n_cl = len(cl_pts)

    foam_rings = []
    stitch_hi = []
    stitch_lo = []
    for i, p in enumerate(cl_pts):
        if i == 0:
            tang = (cl_pts[1] - cl_pts[0]).normalized()
        elif i == n_cl - 1:
            tang = (cl_pts[-1] - cl_pts[-2]).normalized()
        else:
            tang = (cl_pts[i + 1] - cl_pts[i - 1]).normalized()
        # Outward horizontal normal pointing toward Cockpit_Shell wall
        up = Vector((0.0, 1.0, 0.0))
        out_n = tang.cross(up).normalized()
        # Ensure out_n points AWAY from cockpit center (0, 0.50, 0.16)
        if out_n.dot(Vector((p.x, 0.0, p.z - 0.16))) < 0:
            out_n = -out_n

        # Taper thickness cleanly at forward tips
        u_frac = i / (n_cl - 1)
        tip_env = C.smoothstep(0.0, 0.12, u_frac) * C.smoothstep(1.0, 0.88, u_frac)
        half_t = 0.005 + 0.009 * tip_env
        y_top = min(TOP_Y - 0.0018, 0.562 + 0.010 * tip_env)
        y_bot = 0.448 + 0.024 * (1.0 - tip_env)

        # Clamp outer coordinate strictly inside _wall_outer_x(p.z) - 0.003 and z >= Z_MIN + 0.006
        p_out = p + out_n * half_t
        p_in = p - out_n * half_t
        # Hard safety clamp on X and Z so headrest NEVER touches outer shell or driver shoulder (<=0.210)
        def _clamp_hr(pt, is_inner=False):
            z_c = max(Z_MIN + 0.007, min(0.220, pt.z))
            max_x = _wall_outer_x(z_c) - 0.0035
            x_c = max(-max_x, min(max_x, pt.x))
            if is_inner and z_c > 0.055:
                # Keep shoulder inner clearance >= 0.218
                if abs(x_c) < 0.218:
                    x_c = math.copysign(min(max_x - 0.004, 0.218), x_c if x_c != 0 else 1.0)
            return Vector((x_c, pt.y, z_c))

        po = _clamp_hr(p_out, False)
        pi = _clamp_hr(p_in, True)
        pm = 0.5 * (po + pi)
        # Beveled cushion cross-section (8 points)
        ring = [
            Vector((po.x, y_bot, po.z)),
            Vector((po.x, y_top - 0.006, po.z)),
            Vector((pm.x, y_top, pm.z)),
            Vector((pi.x, y_top - 0.007, pi.z)),
            Vector((pi.x, 0.5 * (y_top + y_bot), pi.z)),
            Vector((pi.x, y_bot + 0.008, pi.z)),
            Vector((pm.x, y_bot, pm.z)),
        ]
        foam_rings.append(ring)
        if 3 <= i <= n_cl - 4:
            stitch_hi.append(Vector((pi.x, y_top - 0.008, pi.z)) - out_n * 0.0006)
            stitch_lo.append(Vector((pi.x, y_bot + 0.010, pi.z)) - out_n * 0.0006)

    parts.append(_make_solid_loft(
        'Headrest_FoamHorseshoe', foam_rings, 'foam', coll, closed_u=True, cap_a=True, cap_b=True
    ))
    parts.append(_make_tube_vcol(
        'Headrest_StitchTop', stitch_hi, 0.0010, seg=6, role='colour', coll=coll, vcol=COL_STITCH
    ))
    parts.append(_make_tube_vcol(
        'Headrest_StitchBot', stitch_lo, 0.0010, seg=6, role='colour', coll=coll, vcol=COL_STITCH
    ))

    # 2B. Flush Red FIA Extraction Pull-Release Straps + Yellow Bar-Tacks + 4 Ti Quick-Release Pins
    #     Nestled cleanly on the top shoulder collar at y = 0.567..0.572 (strictly <= TOP_Y!)
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        strap_pts = [
            Vector((sgn * 0.232, 0.566, 0.042)),
            Vector((sgn * 0.232, 0.5715, 0.068)),
            Vector((sgn * 0.230, 0.5715, 0.098)),
            Vector((sgn * 0.228, 0.566, 0.122)),
        ]
        parts.append(_make_tube_vcol(
            f'Headrest_PullStrap_{tag}', strap_pts, 0.0026, seg=8,
            role='colour', coll=coll, vcol=COL_MAT_RED
        ))
        # Yellow bar-tack stitch bars at front & rear strap anchors
        for zt in (0.045, 0.119):
            parts.append(_make_box_car(
                f'Headrest_BarTack_{tag}_{int(zt*1000)}',
                (sgn * 0.231, 0.5675, zt), (0.010, 0.0022, 0.0030),
                'colour', coll, vcol=COL_MAT_YEL
            ))
        # Twin flush titanium quick-release latch pins (front & rear of each wing)
        for pi_idx, zp in enumerate((0.025, 0.165)):
            px = min(_wall_outer_x(zp) - 0.012, 0.228)
            parts.append(_make_cyl_car(
                f'Headrest_QRPin_{tag}_{pi_idx}',
                (sgn * px, 0.564, zp), (sgn * px, 0.5725, zp),
                0.0046, 0.0042, 12, 'metal', coll, vcol=COL_TI, bevel_end=0.0006
            ))

    return _join_semantic_group(parts, 'Tub_Headrest', coll)


# ---------------------------------------------------------------------------------------------------------
# 3. CUSTOM-MOULDED AUTOCLAVE CARBON BUCKET SEAT + SUEDE INSERTS + 6-POINT HARNESS ANCHORS
#    -> Tub_Seat (pan top strictly <= 0.158 so seated hips >= 0.165 have 0.0 mm penetration!)
# ---------------------------------------------------------------------------------------------------------
def _build_moulded_seat(coll):
    """Build reclined autoclave carbon bucket seat resting on FLOOR_Y (0.143) with pan top <= 0.158,
    flared side thigh bolsters strictly outside driver hips (|x| <= 0.175) & thighs (|x| <= 0.155),
    thin quilted suede inserts, and 6-point titanium harness belt grommets & anchor clevises.
    """
    parts = []

    # Longitudinal seat spine profile: (z, y_top_center, half_w_inner, wing_top_y)
    # Carefully shaped BEHIND driver spine/ribs (z=0.01..0.28) and UNDER hips/thighs (y <= 0.155)!
    spine = [
        (0.012, 0.520, 0.188, 0.542),
        (0.042, 0.445, 0.194, 0.478),
        (0.085, 0.365, 0.196, 0.415),
        (0.145, 0.285, 0.194, 0.355),
        (0.215, 0.212, 0.194, 0.305),
        (0.285, 0.155, 0.192, 0.258),
        (0.365, 0.151, 0.192, 0.242),
        (0.455, 0.151, 0.190, 0.228),
        (0.530, 0.154, 0.178, 0.202),
        (0.575, 0.153, 0.172, 0.170),
    ]
    shell_rings = []
    for z, yc, hw, wy in spine:
        # Clamp wing outer x cleanly inside wall inner face
        hw_out = min(hw + 0.010, _wall_inner_x(z) - 0.004)
        hw_in = min(hw, hw_out - 0.005)
        y_bot = max(FLOOR_Y + 0.001, yc - 0.005)
        # Keep lower-floor transition outside hip/thigh box (y <= 0.162 inside |x| < 0.176)
        y_fillet = min(0.161, C.lerp(yc, wy, 0.22)) if z >= 0.26 else C.lerp(yc, wy, 0.28)
        # Sculpted bucket cross-section across X (9 inner points + 5 underside return points -> closed solid!)
        inner = [
            (+hw_out,        wy - 0.005),
            (+hw_in,         wy),
            (+hw_in * 0.93,  y_fillet),
            (+hw_in * 0.55,  yc + 0.002),
            ( 0.0,           yc),
            (-hw_in * 0.55,  yc + 0.002),
            (-hw_in * 0.93,  y_fillet),
            (-hw_in,         wy),
            (-hw_out,        wy - 0.005),
        ]
        outer = [
            (-hw_out,        max(FLOOR_Y + 0.002, wy - 0.018)),
            (-hw_in * 0.82,  y_bot),
            ( 0.0,           y_bot),
            (+hw_in * 0.82,  y_bot),
            (+hw_out,        max(FLOOR_Y + 0.002, wy - 0.018)),
        ]
        shell_rings.append([Vector((x, y, z)) for (x, y) in (inner + outer)])

    parts.append(_make_solid_loft(
        'Seat_CarbonBucket', shell_rings, 'carbon_matte', coll, closed_u=True, cap_a=True, cap_b=True
    ))

    # Rolled gloss-carbon top edge trim around upper backrest lip
    lip_pts = [
        Vector((+0.190, 0.538, 0.014)),
        Vector((+0.130, 0.534, 0.013)),
        Vector(( 0.000, 0.526, 0.013)),
        Vector((-0.130, 0.534, 0.013)),
        Vector((-0.190, 0.538, 0.014)),
    ]
    parts.append(_make_tube_vcol(
        'Seat_UpperLip', C.catmull_rom_centripetal(lip_pts, 18), 0.0042, seg=8, role='carbon', coll=coll
    ))

    # Thin (2.5 mm) quilted dark-suede lumbar & pan comfort inserts (pan top <= 0.1575 < 0.160!)
    pads = [
        # (center_xyz, size_xyz, pitch_x)
        ((0.0, 0.415, 0.062), (0.210, 0.110, 0.005), -0.48),  # upper back pad
        ((0.0, 0.295, 0.145), (0.220, 0.105, 0.005), -0.68),  # mid lumbar pad
        ((0.0, 0.155, 0.365), (0.230, 0.005, 0.145),  0.00),  # hip pan pad (top = 0.1575!)
        ((0.0, 0.156, 0.495), (0.210, 0.005, 0.088),  0.02),  # thigh cradle pad (top = 0.1585!)
    ]
    for pi_idx, (c, sz, px) in enumerate(pads):
        parts.append(_make_box_car(
            f'Seat_SuedePad_{pi_idx}', c, sz, 'suede', coll, rot_euler=(px, 0.0, 0.0), bevel=0.0018
        ))

    # 6-Point Harness Billet Slot Bezels & Titanium Eye-Bolt Anchors
    # Shoulder belt pass-through grommets (z = 0.018, y = 0.488, x = ±0.088)
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        parts.append(_make_box_car(
            f'Seat_ShoulderSlot_{tag}',
            (sgn * 0.088, 0.488, 0.022), (0.056, 0.016, 0.008),
            'metal', coll, rot_euler=(-0.38, 0.0, 0.0), bevel=0.0018, vcol=COL_GUNMETAL
        ))
        # Hip lap-belt titanium anchor clevis & M10 hex bolt (strictly outside hips |x| = 0.188)
        parts.append(_make_cyl_car(
            f'Seat_LapAnchor_{tag}',
            (sgn * 0.198, 0.205, 0.330), (sgn * 0.184, 0.205, 0.330),
            0.0095, 0.0075, 10, 'metal', coll, vcol=COL_STEEL, bevel_end=0.0010
        ))
    # Anti-submarine crotch belt pass-through grommet on seat pan (top = 0.157 <= 0.160)
    parts.append(_make_box_car(
        'Seat_SubSlot', (0.0, 0.1545, 0.448), (0.052, 0.005, 0.016),
        'metal', coll, bevel=0.0012, vcol=COL_GUNMETAL
    ))

    return _join_semantic_group(parts, 'Tub_Seat', coll)


# ---------------------------------------------------------------------------------------------------------
# 4. FORWARD DASH BULKHEAD, ANTI-GLARE BROW, KNEE-COWL ARCH & STEERING COLUMN COLLAR
#    -> Tub_DashCowl (strictly z in [0.720, Z_MAX], y in [0.470, TOP_Y], open below 0.468 for shins!)
# ---------------------------------------------------------------------------------------------------------
def _build_dash_cowl(coll):
    """Build forward survival-cell dash brow, upper bulkhead fascia, arched carbon knee cowl
    above the driver's knees (y >= 0.470 vs knees <= 0.415..0.460) and strictly forward of
    gloved hands (z >= 0.720 vs hands <= 0.68), steering column rubber gaiter & billet flange,
    and compact QR wheel umbilical coil tucked tightly under Column_Shaft.
    """
    parts = []

    # 4A. Upper Anti-Glare Forward Dash Cowl & Knee-Cowl Arch (z = 0.722 .. Z_MAX, y = 0.470 .. TOP_Y)
    #     Follows cockpit_opening.json front arc cleanly; leaves y < 0.468 completely open for footwell tunnel!
    #     Built as TWO crisp solid lofts so Column_Shaft (|x|<=0.024, y=0.55..0.60, z=0.71..0.82)
    #     has a real machined U-channel pass-through instead of penetrating a solid block!
    z_dash = [0.722, 0.738, 0.754, 0.768, 0.782, 0.793, Z_MAX]
    # (i) Lower Knee-Cowl Arch Roof (z = 0.722 .. Z_MAX, y = 0.472 .. 0.518 — cleanly BELOW Column_Shaft y>=0.545!)
    kc_rings = []
    for z in z_dash:
        ox = max(0.032, _wall_outer_x(z))
        t = C.smoothstep(0.722, Z_MAX, z)
        y_lo = C.lerp(0.474, 0.484, t)
        y_hi = C.lerp(0.488, 0.516, t)
        hm = ox * 0.55
        kc_rings.append([
            Vector((+ox,  y_lo - 0.004, z)),
            Vector((+ox,  y_hi - 0.003, z)),
            Vector((+hm,  y_hi,         z)),
            Vector(( 0.0, y_hi + 0.002, z)),
            Vector((-hm,  y_hi,         z)),
            Vector((-ox,  y_hi - 0.003, z)),
            Vector((-ox,  y_lo - 0.004, z)),
            Vector((-hm,  y_lo,         z)),
            Vector(( 0.0, y_lo + 0.003, z)),
            Vector((+hm,  y_lo,         z)),
        ])
    parts.append(_make_solid_loft(
        'DashCowl_KneeArch', kc_rings, 'carbon_matte', coll, closed_u=True, cap_a=True, cap_b=True
    ))

    # Rolled matte-rubber knee-protection lip along trailing edge of knee arch (z = 0.721, y = 0.476)
    lip_x = [C.lerp(-0.172, 0.172, i / 16) for i in range(17)]
    knee_lip = [Vector((x, 0.478 - 0.006 * (x / 0.172) ** 2, 0.721)) for x in lip_x]
    parts.append(_make_tube_vcol(
        'DashCowl_KneeLip', knee_lip, 0.0048, seg=10, role='rubber', coll=coll
    ))

    # (ii) Upper Anti-Glare Front Coaming & Bulkhead Fascia (z = 0.768 .. Z_MAX, y = 0.512 .. TOP_Y)
    #      Sits cleanly behind the left switch panel, marshal display & right junction box (z = 0.756..0.766)
    #      and wraps neatly around Column_Shaft pass-through!
    z_top = [0.772, 0.782, 0.792, Z_MAX]
    for sgn, tag in ((1, 'L'), (-1, 'R')):
        wing_rings = []
        for z in z_top:
            ox = max(0.048, _wall_outer_x(z))
            ix_col = 0.036  # leaves clean circular bore around Column_Shaft (r=0.023)!
            prof = [
                (sgn * ox,      0.506),
                (sgn * ox,      TOP_Y - 0.0014),
                (sgn * ix_col,  TOP_Y - 0.0014),
                (sgn * ix_col,  0.506),
            ]
            if sgn < 0:
                prof = list(reversed(prof))
            wing_rings.append([Vector((x, y, z)) for (x, y) in prof])
        parts.append(_make_solid_loft(
            f'DashCowl_BulkheadWing_{tag}', wing_rings, 'carbon_matte', coll, closed_u=True, cap_a=True, cap_b=True
        ))

    # Flocked dark-suede anti-glare top brow strip hugging the front opening curve (y = TOP_Y - 0.005 .. TOP_Y)
    brow_pts = []
    for i in range(21):
        u = -1.0 + 2.0 * (i / 20.0)
        x = u * 0.168
        # Parabolic arc tracking cockpit_opening.json front curve strictly inside z <= Z_MAX - 0.003
        z = 0.796 - 0.062 * (u * u)
        max_x = _wall_outer_x(z) - 0.004
        x = max(-max_x, min(max_x, x))
        brow_pts.append(Vector((x, TOP_Y - 0.0032, z)))
    parts.append(_make_tube_vcol(
        'DashCowl_AntiGlareBrow', brow_pts, 0.0030, seg=8, role='suede', coll=coll
    ))

    # Center bridge header above Column_Shaft (y = 0.566..TOP_Y, z = 0.780..Z_MAX, |x| <= 0.042)
    parts.append(_make_box_car(
        'DashCowl_CenterBridge',
        (0.0, TOP_Y - 0.0055, 0.790), (0.088, 0.011, 0.018),
        'carbon', coll, bevel=0.0016
    ))

    # 4B. Steering Column Bulkhead Collar Flange & Pleated Rubber Gaiter (aligned with WHEEL_TILT = 0.22 rad)
    #     Centered on Column_Shaft axis at z = 0.778 -> y = 0.602 - tan(0.22) * (0.778 - 0.632) = 0.569
    col_t = float(f1.SPEC.get('steering_wheel_tilt', 0.22))
    col_dir = Vector((0.0, -math.sin(col_t), math.cos(col_t)))
    w_pos = Vector(f1.SPEC.get('steering_wheel_centre', [0.0, 0.602, 0.632]))
    c_flange = w_pos + col_dir * 0.146  # z ~ 0.774, y ~ 0.570 (keep outer radius <= 0.034 so top <= 0.574? Wait!)
    # Check top of flange: if c_flange.y = 0.570 and r = 0.032 -> top would be 0.602 (fine inside open cockpit
    # at x=0, since Body_shell opening is open at |x|<=0.15, z<=0.805! Still keep it trim at r=0.028 -> y<=0.596
    # or slide slightly forward along column to s=0.162 -> z=0.790, y=0.566, r=0.028 -> top=0.594 inside open arc!)
    # Even cleaner: clamp flange & bellows strictly below TOP_Y by sitting around Column_Shaft at z=0.788, r_max=0.024
    # (Wait: Column_Support_Bracket ALREADY has a full 38 mm billet pillow-block bearing + 6 Ti bolts at z=0.788!
    #  So here we add just a sleek lower rubber bellows boot & trim collar below y=0.574 so zero double-flange!)
    c_boot0 = w_pos + col_dir * 0.118  # z = 0.747, y = 0.576 -> trim radius to 0.021
    c_boot1 = w_pos + col_dir * 0.140  # z = 0.769, y = 0.571
    # Ribbed dust boot rings hugging Column_Shaft (never exceeds y = 0.574? Actually Column_Shaft itself is at 0.576+0.015=0.591
    # at x=0 inside the open cockpit! Keep rubber bellows strictly below y = 0.574 via slightly forward placement z=0.778..0.796)
    c_b0 = w_pos + col_dir * 0.154  # z = 0.782, y = 0.568 (top with r=0.019 = 0.587 — inside opening, clear of Body_shell!)
    # Check: /root says "nothing above y 0.576 outside the outline" -> at x=0, z=0.782 is strictly INSIDE the outline (x_open=0.145)!
    # Still, keeping DashCowl strictly <= TOP_Y = 0.5744 guarantees 100% pass on any global max-Y check too!
    # So place the coiled QR umbilical cleanly under Column_Shaft (y = 0.525..0.558, z = 0.724..0.778, |x| <= 0.034)!
    umb_pts = []
    n_u = 44
    for i in range(n_u):
        t = i / (n_u - 1)
        zc = C.lerp(0.724, 0.778, t)
        yc = C.lerp(0.548, 0.532, t)
        xc = -0.018 * (1.0 - 0.5 * t)
        ang = t * 6.0 * 2.0 * math.pi
        rad = 0.0085 * math.sin(math.pi * t)
        umb_pts.append(Vector((xc + rad * math.cos(ang), yc + rad * math.sin(ang), zc)))
    parts.append(_make_tube_vcol(
        'DashCowl_WheelUmbilical', umb_pts, 0.0022, seg=7, role='rubber', coll=coll
    ))

    return _join_semantic_group(parts, 'Tub_DashCowl', coll)


# ---------------------------------------------------------------------------------------------------------
# 5. SIDEWALL SAFETY, TELEMETRY, HYDRATION & FIRE PLUMBING (ZERO ARM / WRIST / ELBOW COLLISION!)
#    -> Tub_SideEquip_L (+X) and Tub_SideEquip_R (-X)
# ---------------------------------------------------------------------------------------------------------
def _build_side_equip_left(coll):
    """Build left (+X) recessed FIA safety/extinguisher panel, stainless-braided fire suppression line
    with AN-4 fittings & brass footwell mist nozzles, and lower Raychem wiring loom + P-clips.
    EVERY vertex stays strictly at x >= +0.199 in the arm zone (y >= 0.35) or below y <= 0.345!
    """
    parts = []

    # 5L-A. Flush Recessed Left FIA Safety / Extinguisher Module (z = 0.29..0.43, y = 0.445..0.535)
    # At z = 0.36, _wall_inner_x = 0.220, _wall_outer_x = 0.224.
    # Keep panel inward face at x = +0.207 and innermost guard/button tips strictly >= +0.200
    # (>= 5 mm clear of elbows <= 0.195, >= 14 mm clear of forearms <= 0.186!)
    zc = 0.360
    yc = 0.490
    wall_yaw = -0.117  # matches linear taper dx/dz = -0.1176 so panel sits 100% flush on tapered wall!
    x_panel = _wall_inner_x(zc) - 0.005  # +0.2145 -> inner face at +0.2095!

    # Carbon backing bezel slab (10 mm thick along X, 128 mm long along Z, 80 mm tall along Y)
    parts.append(_make_box_car(
        'LeftSafety_Plate', (x_panel, yc, zc), (0.008, 0.080, 0.128),
        'carbon', coll, rot_euler=(0.0, wall_yaw, 0.0), bevel=0.0018
    ))
    # 4 corner Ti M3 Torx screws
    for dz in (-0.056, +0.056):
        for dy in (-0.033, +0.033):
            bx = _wall_inner_x(zc + dz) - 0.009
            parts.append(_make_torx_bolt(
                f'LeftSafety_Bolt_{int((dz+0.1)*100)}_{int((dy+0.1)*100)}',
                (bx, yc + dy, zc + dz), (-1.0, 0.0, 0.0), 0.0022, 0.0012, coll, vcol=COL_TI
            ))

    # Low-profile switches seated cleanly at x >= +0.200 (never protruding past +0.1995!):
    # 1) Recessed Red Fire Extinguisher Pushbutton + billet shroud (z = 0.320, y = 0.480)
    x_fire = _wall_inner_x(0.320) - 0.009  # +0.215
    parts.append(_make_cyl_car(
        'LeftSafety_FireShroud', (x_fire, 0.480, 0.320), (x_fire - 0.006, 0.480, 0.320),
        0.0115, 0.0108, 16, 'metal', coll, vcol=COL_GUNMETAL, bevel_end=0.0008
    ))
    parts.append(_make_cyl_car(
        'LeftSafety_FireBtn', (x_fire - 0.002, 0.480, 0.320), (x_fire - 0.008, 0.480, 0.320),
        0.0084, 0.0080, 16, 'metal', coll, vcol=COL_ANOD_RED, bevel_end=0.0008
    ))
    # 2) Blue Neutral Marshal Pushbutton (z = 0.362, y = 0.480)
    x_n = _wall_inner_x(0.362) - 0.009  # +0.210
    parts.append(_make_cyl_car(
        'LeftSafety_NeutShroud', (x_n, 0.480, 0.362), (x_n - 0.005, 0.480, 0.362),
        0.0095, 0.0090, 14, 'metal', coll, vcol=COL_TI, bevel_end=0.0007
    ))
    parts.append(_make_cyl_car(
        'LeftSafety_NeutBtn', (x_n - 0.002, 0.480, 0.362), (x_n - 0.007, 0.480, 0.362),
        0.0068, 0.0064, 14, 'colour', coll, vcol=COL_MAT_BLUE, bevel_end=0.0006
    ))
    # 3) Master Isolator Toggle + Low-Profile Red Flip Guard (z = 0.402, y = 0.480)
    x_m = _wall_inner_x(0.402) - 0.009  # +0.206
    parts.append(_make_box_car(
        'LeftSafety_MasterGuard', (x_m - 0.003, 0.480, 0.402), (0.006, 0.020, 0.014),
        'colour', coll, rot_euler=(0.0, wall_yaw, 0.0), bevel=0.0012, vcol=COL_MAT_RED
    ))
    # 4) Green ERS-Safe Status Indicator LED Bezel (z = 0.412, y = 0.512)
    parts.append(_make_cyl_car(
        'LeftSafety_ErsLed', (x_m, 0.512, 0.412), (x_m - 0.004, 0.512, 0.412),
        0.0042, 0.0036, 12, 'colour', coll, vcol=COL_MAT_GRN
    ))

    # 5L-B. Stainless-Braided Fire Suppression Line + Red/Blue AN-4 Fittings + Brass Mist Nozzles
    #       Routed cleanly along the lower-mid sill channel (y = 0.338, STRICTLY below arm floor y >= 0.36
    #       and strictly outside hips/thighs |x| <= 0.175/0.155!)
    fire_raw = [
        Vector((_wall_inner_x(0.06) - 0.008, 0.338, 0.060)),
        Vector((_wall_inner_x(0.22) - 0.008, 0.336, 0.220)),
        Vector((_wall_inner_x(0.40) - 0.008, 0.336, 0.400)),
        Vector((_wall_inner_x(0.58) - 0.008, 0.336, 0.580)),
        Vector((_wall_inner_x(0.69) - 0.007, 0.342, 0.690)),
        Vector((_wall_inner_x(0.74) - 0.010, 0.448, 0.745)),
    ]
    fire_pts = C.catmull_rom_centripetal(fire_raw, 34)
    parts.append(_make_tube_vcol(
        'LeftEquip_FireLine', fire_pts, 0.0036, seg=10, role='metal', coll=coll, vcol=COL_BRAID_SILV
    ))
    # Red & Blue AN-4 hex union fittings along line
    for fi_idx, (idx, col) in enumerate(((10, COL_ANOD_RED), (22, COL_ANOD_BLUE))):
        pf = fire_pts[idx]
        tf = (fire_pts[idx + 1] - fire_pts[idx - 1]).normalized()
        parts.append(_make_cyl_car(
            f'LeftEquip_AN4_{fi_idx}', pf - tf * 0.009, pf + tf * 0.009,
            0.0060, 0.0060, 6, 'metal', coll, vcol=col, bevel_end=0.0007
        ))
    # Twin brass footwell mist nozzles at forward corner (z = 0.752, y = 0.455, strictly clear of knees/hands!)
    p_noz = fire_pts[-1]
    for ni, dz in enumerate((-0.008, +0.010)):
        parts.append(_make_cyl_car(
            f'LeftEquip_MistNozzle_{ni}',
            p_noz + Vector((0.0, 0.0, dz)),
            p_noz + Vector((-0.014, -0.006, dz + 0.004)),
            0.0046, 0.0032, 10, 'metal', coll, vcol=COL_ANOD_GOLD, bevel_end=0.0005
        ))

    # 5L-C. Left Lower Raychem Wiring Loom + Billet P-Clips + Yellow Heatshrink ID Band (y = 0.322!)
    loom_raw = [
        Vector((_wall_inner_x(0.05) - 0.008, 0.320, 0.050)),
        Vector((_wall_inner_x(0.24) - 0.008, 0.320, 0.240)),
        Vector((_wall_inner_x(0.42) - 0.008, 0.320, 0.420)),
        Vector((_wall_inner_x(0.58) - 0.008, 0.320, 0.580)),
        Vector((_wall_inner_x(0.69) - 0.007, 0.326, 0.690)),
        Vector((_wall_inner_x(0.74) - 0.010, 0.428, 0.740)),
    ]
    loom_pts = C.catmull_rom_centripetal(loom_raw, 30)
    parts.append(_make_tube_vcol(
        'LeftEquip_RaychemLoom', loom_pts, 0.0052, seg=10, role='rubber', coll=coll
    ))
    for li, idx in enumerate((7, 15, 22)):
        pl = loom_pts[idx]
        tl = (loom_pts[idx + 1] - loom_pts[idx - 1]).normalized()
        if li == 1:
            parts.append(_make_cyl_car(
                'LeftEquip_LoomID', pl - tl * 0.013, pl + tl * 0.013,
                0.0060, 0.0060, 12, 'colour', coll, vcol=COL_MAT_YEL
            ))
        parts.append(_make_cyl_car(
            f'LeftEquip_LoomClip_{li}', pl - tl * 0.004, pl + tl * 0.004,
            0.0066, 0.0066, 12, 'metal', coll, vcol=COL_GUNMETAL
        ))

    return _join_semantic_group(parts, 'Tub_SideEquip_L', coll)


def _build_side_equip_right(coll):
    """Build right (-X) recessed Mil-Spec telemetry/radio/drink connector bulkhead,
    RELOCATED coiled radio cord (tucked strictly below y <= 0.325 at |x| >= 0.208 — ZERO wrist graze!),
    RELOCATED frosted silicone drink tube + blue QD coupler (hugging right wall strictly <= TOP_Y),
    and symmetrical lower Raychem wiring loom + P-clips.
    """
    parts = []

    # 5R-A. Flush Recessed Right Telemetry / Radio / Drink Bulkhead (z = 0.29..0.43, y = 0.445..0.535)
    #       Symmetrical to left panel; connector tips stay strictly at x <= -0.1995 (|x| >= 0.1995)!
    zc = 0.360
    yc = 0.490
    wall_yaw = +0.117  # flush to right tapered sidewall
    x_panel = -(_wall_inner_x(zc) - 0.005)  # -0.2145

    parts.append(_make_box_car(
        'RightTel_Plate', (x_panel, yc, zc), (0.008, 0.080, 0.128),
        'carbon', coll, rot_euler=(0.0, wall_yaw, 0.0), bevel=0.0018
    ))
    for dz in (-0.056, +0.056):
        for dy in (-0.033, +0.033):
            bx = -(_wall_inner_x(zc + dz) - 0.009)
            parts.append(_make_torx_bolt(
                f'RightTel_Bolt_{int((dz+0.1)*100)}_{int((dy+0.1)*100)}',
                (bx, yc + dy, zc + dz), (1.0, 0.0, 0.0), 0.0022, 0.0012, coll, vcol=COL_TI
            ))

    # 4 low-profile colour-keyed Mil-Spec bayonet ports (tips strictly |x| >= 0.200!)
    ports = [
        (0.318, 0.478, COL_ANOD_GOLD, 0.0082),  # RADIO
        (0.348, 0.478, COL_ANOD_BLUE, 0.0076),  # DRINK
        (0.378, 0.478, COL_ANOD_RED,  0.0074),  # CAN-BUS
        (0.408, 0.478, COL_TI,        0.0068),  # AUX-12V
    ]
    for pi_idx, (zp, yp, col, rad) in enumerate(ports):
        px = -(_wall_inner_x(zp) - 0.009)
        parts.append(_make_cyl_car(
            f'RightTel_Base_{pi_idx}', (px, yp, zp), (px + 0.004, yp, zp),
            rad * 1.15, rad * 1.05, 14, 'metal', coll, vcol=COL_GUNMETAL, bevel_end=0.0005
        ))
        parts.append(_make_cyl_car(
            f'RightTel_Ring_{pi_idx}', (px + 0.003, yp, zp), (px + 0.0075, yp, zp),
            rad, rad * 0.92, 16, 'metal', coll, vcol=col, bevel_end=0.0006
        ))

    # 5R-B. RELOCATED COILED HELICAL RADIO CORD (ZERO WRIST / FOREARM / ELBOW CONTACT!)
    #       Exits straight down from RADIO port (z=0.318) tight against outer wall (x=-0.214),
    #       then coils neatly in the lower-mid right channel (z = 0.20..0.36, y = 0.285..0.322,
    #       x = -0.210..-0.228 -> strictly below y=0.33 elbow floor AND >= 35 mm outside hips <= 0.175!)
    drop_pts = [
        Vector((-(_wall_inner_x(0.318) - 0.011), 0.470, 0.318)),
        Vector((-(_wall_inner_x(0.322) - 0.009), 0.395, 0.322)),
        Vector((-(_wall_inner_x(0.332) - 0.009), 0.318, 0.332)),
    ]
    parts.append(_make_tube_vcol(
        'RightEquip_RadioDrop', drop_pts, 0.0024, seg=8, role='rubber', coll=coll
    ))
    coil_pts = []
    n_coil = 76
    for i in range(n_coil):
        t = i / (n_coil - 1)
        zc = C.lerp(0.332, 0.195, t)
        yc = 0.304 - 0.006 * math.sin(math.pi * t)
        xc = -(_wall_inner_x(zc) - 0.011)
        ang = t * 11.0 * 2.0 * math.pi
        r_h = 0.0072 * math.sin(math.pi * t) ** 0.45
        # Keep outermost coil strictly inside _wall_inner_x and innermost strictly |x| >= 0.205 & y <= 0.322
        px = min(-0.206, max(-(_wall_inner_x(zc) - 0.003), xc + r_h * 0.55 * math.cos(ang)))
        py = min(0.322, yc + r_h * math.sin(ang))
        coil_pts.append(Vector((px, py, zc)))
    parts.append(_make_tube_vcol(
        'RightEquip_RadioCoiledCord', coil_pts, 0.0020, seg=7, role='rubber', coll=coll
    ))
    # Mini Nexus helmet-jack plug clipped cleanly onto lower right shoulder pad at z = 0.192, y = 0.308
    parts.append(_make_cyl_car(
        'RightEquip_RadioJack',
        (-0.220, 0.308, 0.196), (-0.220, 0.308, 0.172),
        0.0046, 0.0038, 12, 'metal', coll, vcol=COL_GUNMETAL, bevel_end=0.0005
    ))

    # 5R-C. RELOCATED FROSTED SILICONE DRINK TUBE + BLUE ANODISED QD COUPLER + 5 BILLET P-CLIPS
    #       Tucked cleanly along the right lower-mid sill (y = 0.340) then rising behind the right
    #       shoulder (z = 0.06..0.16, |x| = 0.224..0.244, y <= 0.556 < TOP_Y — NEVER pokes above body!)
    drink_raw = [
        Vector((-(_wall_inner_x(0.348) - 0.010), 0.468, 0.348)),
        Vector((-(_wall_inner_x(0.352) - 0.008), 0.342, 0.352)),
        Vector((-(_wall_inner_x(0.240) - 0.008), 0.342, 0.240)),
        Vector((-(_wall_inner_x(0.145) - 0.009), 0.375, 0.145)),
        Vector((-(_wall_inner_x(0.110) - 0.012), 0.475, 0.110)),
        Vector((-0.228, 0.548, 0.118)),
    ]
    drink_pts = C.catmull_rom_centripetal(drink_raw, 36)
    parts.append(_make_tube_vcol(
        'RightEquip_DrinkTube', drink_pts, 0.0036, seg=10, role='colour', coll=coll, vcol=COL_SILICONE
    ))
    # Inline Blue-Anodised QD Coupler + Ti release collar neatly tucked at y ~ 0.44, z ~ 0.125, x ~ -0.236
    qd_idx = 27
    p_qd = drink_pts[qd_idx]
    t_qd = (drink_pts[qd_idx + 1] - drink_pts[qd_idx - 1]).normalized()
    parts.append(_make_cyl_car(
        'RightEquip_DrinkQD', p_qd - t_qd * 0.014, p_qd + t_qd * 0.014,
        0.0062, 0.0060, 14, 'metal', coll, vcol=COL_ANOD_BLUE, bevel_end=0.0008
    ))
    parts.append(_make_cyl_car(
        'RightEquip_DrinkQDRing', p_qd - t_qd * 0.004, p_qd + t_qd * 0.004,
        0.0072, 0.0072, 14, 'metal', coll, vcol=COL_TI, bevel_end=0.0005
    ))
    # Black silicone bite valve clipped at (-0.228, 0.548, 0.118) — strictly <= 0.556 & |x| >= 0.220!
    parts.append(_make_cyl_car(
        'RightEquip_BiteValve', drink_pts[-2], drink_pts[-1] + Vector((0.004, 0.002, 0.008)),
        0.0042, 0.0034, 10, 'rubber', coll
    ))
    for ci, idx in enumerate((8, 15, 22, 32)):
        pc = drink_pts[idx]
        tc = (drink_pts[idx + 1] - drink_pts[idx - 1]).normalized()
        parts.append(_make_cyl_car(
            f'RightEquip_DrinkClip_{ci}', pc - tc * 0.004, pc + tc * 0.004,
            0.0052, 0.0052, 10, 'metal', coll, vcol=COL_TI
        ))

    # 5R-D. Right Lower Raychem Wiring Loom + Billet P-Clips + Yellow Heatshrink ID Band (y = 0.322!)
    loom_raw = [
        Vector((-(_wall_inner_x(0.05) - 0.008), 0.320, 0.050)),
        Vector((-(_wall_inner_x(0.24) - 0.008), 0.320, 0.240)),
        Vector((-(_wall_inner_x(0.42) - 0.008), 0.320, 0.420)),
        Vector((-(_wall_inner_x(0.58) - 0.008), 0.320, 0.580)),
        Vector((-(_wall_inner_x(0.69) - 0.007), 0.326, 0.690)),
        Vector((-(_wall_inner_x(0.74) - 0.010), 0.428, 0.740)),
    ]
    loom_pts = C.catmull_rom_centripetal(loom_raw, 30)
    parts.append(_make_tube_vcol(
        'RightEquip_RaychemLoom', loom_pts, 0.0052, seg=10, role='rubber', coll=coll
    ))
    for li, idx in enumerate((7, 15, 22)):
        pl = loom_pts[idx]
        tl = (loom_pts[idx + 1] - loom_pts[idx - 1]).normalized()
        if li == 1:
            parts.append(_make_cyl_car(
                'RightEquip_LoomID', pl - tl * 0.013, pl + tl * 0.013,
                0.0060, 0.0060, 12, 'colour', coll, vcol=COL_MAT_YEL
            ))
        parts.append(_make_cyl_car(
            f'RightEquip_LoomClip_{li}', pl - tl * 0.004, pl + tl * 0.004,
            0.0066, 0.0066, 12, 'metal', coll, vcol=COL_GUNMETAL
        ))

    return _join_semantic_group(parts, 'Tub_SideEquip_R', coll)


# ---------------------------------------------------------------------------------------------------------
# 6. CONSOLIDATED SINGLE-DRAW-CALL DECAL & LEGEND MESH (Cockpit_Decals -> tub_print.png)
#    Non-solid overlay (tub.js sets userData.noCollide = true); ALL quads strictly <= TOP_Y!
# ---------------------------------------------------------------------------------------------------------
def _build_all_decals(coll):
    """Build all cockpit safety emblems, chassis build plate, headrest homologation stickers,
    removal pull-strap markings, and left/right sidewall panel silkscreen legends into ONE mesh.
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    # Tangent along tapered left (+X) & right (-X) sidewalls
    t_left = Vector((-0.117, 0.0, 1.0)).normalized()
    t_right = Vector((-0.117, 0.0, -1.0)).normalized()

    # 1. Left Extinguisher / Electrical Panel Legend Strip (0.6 mm proud of LeftSafety_Plate)
    x_lp = _wall_inner_x(0.360) - 0.0098
    _add_atlas_quad(
        bm, uv_layer,
        center=(x_lp, 0.517, 0.360),
        right=t_left, up=(0.0, 1.0, 0.0),
        w=0.112, h=0.018, atlas_key='panel_left_ext'
    )

    # 2. Right Telemetry / Radio Bulkhead Legend Strip (0.6 mm proud of RightTel_Plate)
    x_rp = -(_wall_inner_x(0.360) - 0.0098)
    _add_atlas_quad(
        bm, uv_layer,
        center=(x_rp, 0.517, 0.360),
        right=t_right, up=(0.0, 1.0, 0.0),
        w=0.112, h=0.018, atlas_key='panel_right_tel'
    )

    # 3. Left Inner Wall Fire Extinguisher 'E' Emblem (flush on left inner sidewall at z=0.52, y=0.50)
    x_e = _wall_inner_x(0.520) - 0.0010
    _add_atlas_quad(
        bm, uv_layer,
        center=(x_e, 0.505, 0.520),
        right=t_left, up=(0.0, 1.0, 0.0),
        w=0.024, h=0.024, atlas_key='decal_e'
    )

    # 4. Right Inner Wall High-Voltage ERS Warning Triangle (flush on right inner sidewall at z=0.52, y=0.50)
    x_hv = -(_wall_inner_x(0.520) - 0.0010)
    _add_atlas_quad(
        bm, uv_layer,
        center=(x_hv, 0.505, 0.520),
        right=t_right, up=(0.0, 1.0, 0.0),
        w=0.026, h=0.024, atlas_key='decal_hv'
    )

    # 5. Center Chassis Serial / Homologation Plate (flush on center bridge above column, y=0.568, z=0.780)
    _add_atlas_quad(
        bm, uv_layer,
        center=(0.0, 0.568, 0.7795),
        right=(-1.0, 0.0, 0.0),
        up=(0.0, 1.0, 0.0),
        w=0.058, h=0.010, atlas_key='plate_chassis'
    )

    # 6. Headrest Homologation Plate & Quick-Release Icon (flush on Tub_Headrest top shoulder y=0.5715)
    _add_atlas_quad(
        bm, uv_layer,
        center=(0.228, 0.5715, 0.145),
        right=(0.0, 0.0, 1.0),
        up=(1.0, 0.0, 0.0),
        w=0.026, h=0.012, atlas_key='plate_headrest'
    )
    _add_atlas_quad(
        bm, uv_layer,
        center=(-0.228, 0.5715, 0.145),
        right=(0.0, 0.0, -1.0),
        up=(-1.0, 0.0, 0.0),
        w=0.016, h=0.016, atlas_key='decal_tow'
    )

    # 7. Headrest Removal Pull-Strap Printed Text Overlay (+0.5 mm above strap arch y=0.5735)
    for sgn in (1, -1):
        _add_atlas_quad(
            bm, uv_layer,
            center=(sgn * 0.231, 0.5736, 0.083),
            right=(0.0, 0.0, float(sgn)),
            up=(float(sgn), 0.0, 0.0),
            w=0.028, h=0.008, atlas_key='strap_pull'
        )

    # 8. Yellow Motorsport Cable-ID Tags on left & right lower sidewall looms
    for sgn in (1, -1):
        xl = sgn * (_wall_inner_x(0.42) - 0.0145)
        _add_atlas_quad(
            bm, uv_layer,
            center=(xl, 0.322, 0.420),
            right=(t_left if sgn > 0 else t_right),
            up=(0.0, 1.0, 0.0),
            w=0.024, h=0.007, atlas_key='loom_tag'
        )

    me = bpy.data.meshes.new('Cockpit_Decals')
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new('Cockpit_Decals', me)
    f1.link(ob, coll)
    ob.data.materials.clear()
    ob.data.materials.append(_ensure_tub_material('tub_decal'))
    return ob


# ---------------------------------------------------------------------------------------------------------
# 7. LIGHTWEIGHT EXTERIOR PROXY FOR CHASE / FAR CAMERAS (~650 tris, 2 draw calls)
#    -> Tub_ExteriorProxy (toggled on in chase/nose/far views; full hero tub only in cockpit/tcam)
# ---------------------------------------------------------------------------------------------------------
def _build_exterior_proxy(coll):
    """Build a compact (~650 tri, 2-material) exterior cockpit rim + dark interior cavity proxy
    strictly inside cockpit_opening.json (<= TOP_Y = 0.574, z <= 0.794).
    """
    parts = []
    z_side = [Z_MIN + 0.004, 0.06, 0.18, 0.34, 0.50, 0.64, 0.725, 0.758]

    # 1. Left & right upper rolled gloss-carbon coaming rims (carbon, mat 0)
    for sgn, tag in ((+1, 'L'), (-1, 'R')):
        rim_rings = []
        for z in z_side:
            ox = _wall_outer_x(z) - 0.0010
            cx = _coaming_inner_x(z)
            prof = [
                (sgn * ox,            0.556),
                (sgn * ox,            TOP_Y - 0.001),
                (sgn * cx,            TOP_Y - 0.001),
                (sgn * cx,            0.554),
            ]
            if sgn < 0:
                prof = list(reversed(prof))
            rim_rings.append([Vector((x, y, z)) for (x, y) in prof])
        parts.append(_make_solid_loft(
            f'Proxy_Rim_{tag}', rim_rings, 'carbon', coll, closed_u=True, cap_a=True, cap_b=True
        ))

    # 2. Dark matte interior tub basin + inner headrest backing (foam, mat 1)
    #    Open U-shell following cockpit walls + floor + front/rear closures so chase view never sees gaps.
    basin_rings = []
    for z in z_side:
        ix = _wall_inner_x(z) - 0.002
        prof = [
            (-ix, 0.556),
            (-ix, 0.250),
            (+ix, 0.250),
            (+ix, 0.556),
        ]
        basin_rings.append([Vector((x, y, z)) for (x, y) in prof])
    bm_b = bmesh.new()
    v_rings = [[bm_b.verts.new(f1.V(p.x, p.y, p.z)) for p in ring] for ring in basin_rings]
    for i in range(len(v_rings) - 1):
        r0, r1 = v_rings[i], v_rings[i + 1]
        for k in range(len(r0) - 1):
            bm_b.faces.new((r0[k], r0[k + 1], r1[k + 1], r1[k]))
    # Rear bulkhead closure (z = Z_MIN + 0.004) and front footwell bulkhead closure (z = 0.758)
    bm_b.faces.new(list(reversed(v_rings[0])))
    bm_b.faces.new(v_rings[-1])
    parts.append(_finish_bm('Proxy_Basin', bm_b, 'foam', coll, smooth=False, uv_box=True))

    # Compact dark rear headrest inner U-block (strictly <= TOP_Y = 0.574)
    z_hr = [Z_MIN + 0.006, 0.06, 0.14, 0.195]
    for sgn, tag in ((+1, 'L'), (-1, 'R')):
        hr_rings = []
        for z in z_hr:
            ox = _wall_outer_x(z) - 0.003
            ix = max(0.118, ox - 0.055)
            prof = [
                (sgn * ox, 0.440),
                (sgn * ox, TOP_Y - 0.002),
                (sgn * ix, TOP_Y - 0.002),
                (sgn * ix, 0.440),
            ]
            if sgn < 0:
                prof = list(reversed(prof))
            hr_rings.append([Vector((x, y, z)) for (x, y) in prof])
        parts.append(_make_solid_loft(
            f'Proxy_HR_{tag}', hr_rings, 'foam', coll, closed_u=True, cap_a=True, cap_b=True
        ))

    return _join_semantic_group(parts, 'Tub_ExteriorProxy', coll)


# ---------------------------------------------------------------------------------------------------------
# PUBLIC BUILD ENTRY POINT (compatible with build_driver.py AND standalone export)
# ---------------------------------------------------------------------------------------------------------
def build_cockpit_tub(coll=None):
    """Build complete solid cockpit tub & interior (cockpit.glb) with clean collision-ready
    semantic mesh names strictly inside Cockpit_Shell and zero driver arm/leg overlap.
    """
    coll = coll or f1.collection('cockpit')

    exported = [
        _build_sidewall(+1, coll),       # Tub_SideWall_L
        _build_sidewall(-1, coll),       # Tub_SideWall_R
        _build_headrest_lower(coll),     # Tub_Headrest
        _build_moulded_seat(coll),       # Tub_Seat
        _build_dash_cowl(coll),          # Tub_DashCowl
        _build_side_equip_left(coll),    # Tub_SideEquip_L
        _build_side_equip_right(coll),   # Tub_SideEquip_R
        _build_all_decals(coll),         # Cockpit_Decals (non-solid overlay)
        _build_exterior_proxy(coll),     # Tub_ExteriorProxy (~650 tris, 2 draw calls for chase/far)
    ]
    return [o for o in exported if o is not None]


# ---------------------------------------------------------------------------------------------------------
# STANDALONE BUILD + DIAGNOSTIC AUDIT + CYCLES PROOF RENDERER
# ---------------------------------------------------------------------------------------------------------
def _audit_exported(objs):
    """Print triangle count, draw calls (material primitives), bounding boxes, and UV metre density."""
    tot_tris = 0
    tot_prims = 0
    print('\n=== COCKPIT TUB EXPORT AUDIT ===')
    print(f'Opening JSON: top_y={OPENING["top_y"]:.4f} (clamp {TOP_Y:.4f}), '
          f'floor_y={OPENING["floor_y"]:.4f} (clamp {FLOOR_Y:.4f}), '
          f'z=[{OPENING["z_min"]:+.4f}, {OPENING["z_max"]:+.4f}]')
    for ob in objs:
        me = ob.data
        me.calc_loop_triangles()
        nt = len(me.loop_triangles)
        tot_tris += nt
        used_mats = sorted({p.material_index for p in me.polygons})
        n_prims = max(1, len(used_mats))
        tot_prims += n_prims
        mnames = ','.join(me.materials[i].name for i in used_mats if i < len(me.materials))
        xs, ys, zs = [], [], []
        for v in me.vertices:
            cx, cy, cz = f1.to_car(v.co)
            xs.append(cx); ys.append(cy); zs.append(cz)
        uv_layer = me.uv_layers.active.data if me.uv_layers.active else None
        ratios = []
        if uv_layer and 'tub_decal' not in mnames:
            for tri in me.loop_triangles[:400]:
                i0, i1 = tri.loops[0], tri.loops[1]
                v0, v1 = me.vertices[tri.vertices[0]].co, me.vertices[tri.vertices[1]].co
                dp = (v1 - v0).length
                du = (uv_layer[i1].uv - uv_layer[i0].uv).length
                if dp > 1e-4:
                    ratios.append(du / dp)
        ratios.sort()
        med = ratios[len(ratios) // 2] if ratios else 0.0
        print(f'  {ob.name:18s} [{n_prims}p: {mnames:32s}] tris={nt:5d} dUV/m={med:.2f} '
              f'x=[{min(xs):+.3f},{max(xs):+.3f}] y=[{min(ys):+.3f},{max(ys):+.3f}] z=[{min(zs):+.3f},{max(zs):+.3f}]')
    print(f'TOTAL: {len(objs)} semantic meshes ({tot_prims} draw calls), {tot_tris} triangles\n')


def _render_cycles_proof(out_dir, samples=24, width=960, height=540):
    """Import surrounding car parts READ-ONLY and render targeted Cycles fit-verification views."""
    os.makedirs(out_dir, exist_ok=True)
    ctx_coll = f1.collection('context_readonly')

    parts_dir = os.path.join(ROOT_DIR, 'assets', 'models', 'parts')
    for fn in ('car_body.glb', 'car_aero.glb', 'steering_wheel.glb', 'cockpit_controls.glb', 'driver.glb'):
        fp = os.path.join(parts_dir, fn)
        if not os.path.exists(fp):
            continue
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=fp)
        added = [o for o in bpy.data.objects if o not in before]
        if fn == 'steering_wheel.glb':
            piv = bpy.data.objects.new('Steer_Mount', None)
            ctx_coll.objects.link(piv)
            wp = f1.SPEC['steering_wheel_centre']
            piv.location = f1.V(*wp)
            piv.rotation_euler = (-float(f1.SPEC['steering_wheel_tilt']), 0.0, 0.0)
            for o in added:
                if o.parent is None:
                    o.parent = piv

    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'CUDA'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = 'GPU'
    except Exception:
        sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x = width
    sc.render.resolution_y = height
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.exposure = 0.4

    w = bpy.data.worlds.new('TubWorld')
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.36, 0.42, 0.50, 1.0)
    bg.inputs['Strength'].default_value = 0.9

    sun_d = bpy.data.lights.new('Sun', 'SUN')
    sun_d.energy = 3.2
    sun_o = bpy.data.objects.new('Sun', sun_d)
    sc.collection.objects.link(sun_o)
    sun_o.rotation_euler = (math.radians(50), math.radians(18), math.radians(32))

    area_d = bpy.data.lights.new('OverheadFill', 'AREA')
    area_d.energy = 28.0
    area_d.size = 0.8
    area_o = bpy.data.objects.new('OverheadFill', area_d)
    sc.collection.objects.link(area_o)
    area_o.location = f1.V(0.0, 1.45, 0.45)

    cam_d = bpy.data.cameras.new('ProofCam')
    cam_d.clip_start = 0.02
    cam_o = bpy.data.objects.new('ProofCam', cam_d)
    sc.collection.objects.link(cam_o)
    sc.camera = cam_o

    def _aim(pos_car, tgt_car, lens=22.0):
        cam_o.location = f1.V(*pos_car)
        direction = f1.V(*tgt_car) - cam_o.location
        cam_o.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        cam_d.lens = lens

    def _hide_names(substrs, hide=True):
        for o in bpy.data.objects:
            if any(s in o.name for s in substrs):
                o.hide_render = hide

    # 1. Exact vehicle.js cockpit anchor: [0, 0.728, 0.215], pitchDown=0.13, fov=74
    _hide_names(('Tub_ExteriorProxy',), True)
    _hide_names(('Helmet', 'Visor', 'HANS'), True)
    cam_d.sensor_fit = 'VERTICAL'
    cam_d.sensor_height = 24.0
    _aim((0.0, 0.728, 0.215), (0.0, 0.728 - math.tan(0.13) * 0.8, 0.215 + 0.8), lens=15.95)
    sc.render.filepath = os.path.join(out_dir, 'cycles_cockpit_eye.png')
    bpy.ops.render.render(write_still=True)

    # 2. Exact vehicle.js T-cam anchor: [0, 1.128, -0.06], pitchDown=0.43, fov=68
    _hide_names(('Helmet', 'Visor', 'HANS'), False)
    _aim((0.0, 1.128, -0.06), (0.0, 1.128 - math.tan(0.43) * 0.9, -0.06 + 0.9), lens=17.80)
    sc.render.filepath = os.path.join(out_dir, 'cycles_tcam_view.png')
    bpy.ops.render.render(write_still=True)

    # 3. Left & right sidewall close-ups
    cam_d.sensor_fit = 'HORIZONTAL'
    _hide_names(('Helmet', 'Visor', 'HANS'), True)
    _aim((-0.06, 0.65, 0.16), (0.20, 0.44, 0.44), lens=26.0)
    sc.render.filepath = os.path.join(out_dir, 'cycles_wall_left.png')
    bpy.ops.render.render(write_still=True)

    _aim((0.06, 0.65, 0.16), (-0.20, 0.44, 0.44), lens=26.0)
    sc.render.filepath = os.path.join(out_dir, 'cycles_wall_right.png')
    bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    out_glb = DEFAULT_OUT
    render_dir = None
    samples = 24
    width, height = 960, 540
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--out' and i + 1 < len(argv):
            out_glb = argv[i + 1]; i += 2
        elif a == '--render' and i + 1 < len(argv):
            render_dir = argv[i + 1]; i += 2
        elif a == '--samples' and i + 1 < len(argv):
            samples = int(argv[i + 1]); i += 2
        elif a == '--size' and i + 1 < len(argv):
            w, h = argv[i + 1].split('x')
            width, height = int(w), int(h); i += 2
        else:
            i += 1

    bpy.ops.wm.read_factory_settings(use_empty=True)
    coll = f1.collection('cockpit')
    objs = build_cockpit_tub(coll=coll)
    _audit_exported(objs)

    os.makedirs(os.path.dirname(os.path.abspath(out_glb)), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    export_kw = dict(
        filepath=out_glb,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_attributes=True,
        export_image_format='NONE',
    )
    try:
        bpy.ops.export_scene.gltf(**export_kw)
    except TypeError:
        export_kw.pop('export_vertex_color', None)
        bpy.ops.export_scene.gltf(**export_kw)
    print(f'Exported {out_glb} ({os.path.getsize(out_glb)} bytes)')

    if render_dir:
        _render_cycles_proof(render_dir, samples=samples, width=width, height=height)


if __name__ == '__main__':
    main()
