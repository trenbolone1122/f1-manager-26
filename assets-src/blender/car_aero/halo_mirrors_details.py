"""Refitted mirrors (housings, dual stalks, exact planar mirror glass), T-cam,
nose cameras, and front-wheel wake-deflector / bargeboard assembly.

All meshes are original quad-lofted car-frame geometry built from the parametric
section tables in md_sections.py.
"""

import math
import bpy
import bmesh
from mathutils import Vector

import f1
import geom
import md_sections as ms


# Exported mating constants for build report & integration notes
MIRROR_INNER_STAY_END = (0.240, 0.684, 0.736)
MIRROR_OUTER_STAY_END = (0.551, 0.618, 0.585)
MIRROR_GLASS_BOUNDS = (
    (ms.MIRROR_GLASS_L["x0"], ms.MIRROR_GLASS_L["x1"]),
    (ms.MIRROR_GLASS_L["y0"], ms.MIRROR_GLASS_L["y1"]),
    (ms.MIRROR_GLASS_L["z_out"], ms.MIRROR_GLASS_L["z_in"]),
)
WAKE_DEFLECTOR_BOUNDS = "x=+-0.650..0.881, y=0.081..0.483, z=0.435..1.105"


def _x_sections_to_rings(sections, side=+1):
    """Convert [(x, [(z, y), ...]), ...] into car-space 3D rings (mirrored cleanly if side < 0)."""
    rings = []
    for x, pts in sections:
        sx = side * x
        ring = [(sx, y, z) for z, y in pts]
        if side < 0:
            ring.reverse()
        rings.append(ring)
    return rings


def _y_sections_to_rings(sections, side=+1):
    """Convert [(y, [(x, z), ...]), ...] into car-space 3D rings (mirrored cleanly if side < 0)."""
    rings = []
    for y, pts in sections:
        ring = [(side * x, y, z) for x, z in pts]
        if side < 0:
            ring.reverse()
        rings.append(ring)
    return rings


def _add_mirror_endwall(bm, x_outer, x_inner, c_pts, side=+1, mat_idx=0):
    """Build a crisp closed solid side-wall cap at the inboard or outboard end of the mirror shell."""
    outer_indices = [0, 1, 2, 3, 4, 5, 6, 18, 19, 20, 21, 22, 23]
    profile = [c_pts[k] for k in outer_indices]
    cz = sum(p[0] for p in profile) / len(profile)
    cy = sum(p[1] for p in profile) / len(profile)
    shrunk = [(cz + 0.94 * (z - cz), cy + 0.94 * (y - cy)) for z, y in profile]

    if x_outer < x_inner:
        secs = [(x_outer, shrunk), (x_inner, profile)]
    else:
        secs = [(x_inner, profile), (x_outer, shrunk)]

    rings = _x_sections_to_rings(secs, side=side)
    geom.add_loft_to_bmesh(
        bm, rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: mat_idx,
    )


def _build_mirror_side(side, parent, coll):
    """Build Mirror_L or Mirror_R (hollow C-shell housing, dual stalks, exact planar MirrorGlass)."""
    tag = "L" if side > 0 else "R"

    # 1. Open-backed C-shaped aerodynamic mirror housing (paint outer shell, carbon inner shroud)
    bm_h = bmesh.new()
    c_secs = ms.MIRROR_HOUSING_L_SECTIONS[1:]
    rings_h = _x_sections_to_rings(c_secs, side=side)
    n_pts = len(rings_h[0])

    def _mh_mat(i, j):
        # Inner cavity runs along original ring indices 6..17
        orig_j = j if side > 0 else (n_pts - 2 - j) % n_pts
        return 1 if 6 <= orig_j <= 17 else 0

    geom.add_loft_to_bmesh(
        bm_h, rings_h, cap_start=False, cap_end=False,
        face_mat_fn=_mh_mat,
    )
    _add_mirror_endwall(bm_h, 0.4740, c_secs[0][0], c_secs[0][1], side=side, mat_idx=0)
    _add_mirror_endwall(bm_h, 0.6755, c_secs[-1][0], c_secs[-1][1], side=side, mat_idx=0)

    obj_h = geom.make_mesh_from_bmesh(
        f"Mirror_Housing_{tag}", bm_h, parent=parent, coll=coll,
        mat_roles=["paint", "carbon"], smooth=True,
    )

    # 2. Horizontal inner aero stay + swept vertical outer stay (carbon, uncapped buried ends)
    bm_s = bmesh.new()
    rings_in = _x_sections_to_rings(ms.MIRROR_INNER_STAY_L_SECTIONS, side=side)
    geom.add_loft_to_bmesh(bm_s, rings_in, cap_start=False, cap_end=False, face_mat_fn=lambda i, j: 0)
    rings_out = _y_sections_to_rings(ms.MIRROR_OUTER_STAY_L_SECTIONS, side=side)
    geom.add_loft_to_bmesh(bm_s, rings_out, cap_start=False, cap_end=False, face_mat_fn=lambda i, j: 0)

    obj_s = geom.make_mesh_from_bmesh(
        f"Mirror_Stalks_{tag}", bm_s, parent=parent, coll=coll,
        mat_roles=["carbon"], smooth=True,
    )

    # 3. Exact flat planar MirrorGlass_L / MirrorGlass_R facing driver with strict UV0 0..1
    mg = ms.MIRROR_GLASS_L
    x0, x1 = mg["x0"], mg["x1"]
    y0, y1 = mg["y0"], mg["y1"]
    z_in, z_out = mg["z_in"], mg["z_out"]

    bm_g = bmesh.new()
    uv_layer = bm_g.loops.layers.uv.new("UVMap")
    if side > 0:
        # Left mirror (+X): viewer-left is outboard (+x1), viewer-right is inboard (+x0)
        corners = [
            ((+x1, y0, z_out), (0.0, 0.0)),
            ((+x0, y0, z_in),  (1.0, 0.0)),
            ((+x0, y1, z_in),  (1.0, 1.0)),
            ((+x1, y1, z_out), (0.0, 1.0)),
        ]
    else:
        # Right mirror (-X): viewer-left is inboard (-x0), viewer-right is outboard (-x1)
        corners = [
            ((-x0, y0, z_in),  (0.0, 0.0)),
            ((-x1, y0, z_out), (1.0, 0.0)),
            ((-x1, y1, z_out), (1.0, 1.0)),
            ((-x0, y1, z_in),  (0.0, 1.0)),
        ]
    verts = [bm_g.verts.new(Vector(co)) for co, _ in corners]
    f = bm_g.faces.new(verts)
    f.smooth = False
    for loop, (_, uv) in zip(f.loops, corners):
        loop[uv_layer].uv = uv

    obj_g = geom.make_mesh_from_bmesh(
        f"MirrorGlass_{tag}", bm_g, parent=parent, coll=coll,
        mat_roles=["mirror_glass"], smooth=False,
    )
    # Guarantee the planar mirror glass normal points rearward (-Z car = +Y Blender) toward the driver
    me = obj_g.data
    if me.polygons and f1.to_car(me.polygons[0].normal)[2] > 0.0:
        bm_fix = bmesh.new()
        bm_fix.from_mesh(me)
        bmesh.ops.reverse_faces(bm_fix, faces=bm_fix.faces)
        bm_fix.to_mesh(me)
        bm_fix.free()
        me.update()

    return [obj_h, obj_s, obj_g]


def _build_tcam(parent, coll):
    """Build roll-hoop T-cam vertical stalk and asymmetric twin-pod horizontal bar."""
    bm = bmesh.new()

    # Vertical stalk (uncapped buried root on roll hoop & top inside horizontal T-bar)
    rings_stalk = _y_sections_to_rings(ms.TCAM_STALK_SECTIONS, side=+1)
    geom.add_loft_to_bmesh(bm, rings_stalk, cap_start=False, cap_end=False, face_mat_fn=lambda i, j: 0)

    # Horizontal T-bar across x = -0.117..+0.117 (paint top stripe, carbon body)
    rings_bar = _x_sections_to_rings(ms.TCAM_BAR_SECTIONS, side=+1)
    n_b = len(rings_bar[0])

    def _tbar_mat(i, j):
        i1 = min(i + 1, len(rings_bar) - 1)
        y_avg = 0.25 * (
            rings_bar[i][j][1] + rings_bar[i][(j + 1) % n_b][1]
            + rings_bar[i1][j][1] + rings_bar[i1][(j + 1) % n_b][1]
        )
        return 1 if y_avg > 1.095 else 0

    geom.add_loft_to_bmesh(bm, rings_bar, cap_start=True, cap_end=True, face_mat_fn=_tbar_mat)

    # Recessed forward broadcast lens disc on front face of T-bar (glass)
    lens_n = 16
    lens_r = 0.0085
    ly, lz = 1.079, -0.1066
    l_ring = [
        bm.verts.new(Vector((lens_r * math.cos(2.0 * math.pi * k / lens_n),
                             ly + lens_r * math.sin(2.0 * math.pi * k / lens_n),
                             lz)))
        for k in range(lens_n)
    ]
    try:
        lf = bm.faces.new(l_ring)
        lf.smooth = False
        lf.material_index = 2
    except ValueError:
        pass

    return geom.make_mesh_from_bmesh(
        "Details_TCam", bm, parent=parent, coll=coll,
        mat_roles=["carbon", "paint", "glass"], smooth=True,
    )


def _build_nose_cams(parent, coll):
    """Build left and right airfoil nose camera pods mounted cleanly on the nose flanks."""
    bm = bmesh.new()
    for side in (+1, -1):
        rings = _x_sections_to_rings(ms.NOSE_CAM_L_SECTIONS, side=side)
        geom.add_loft_to_bmesh(
            bm, rings, cap_start=False, cap_end=True,
            face_mat_fn=lambda i, j: 0,
        )
    return geom.make_mesh_from_bmesh(
        "Details_NoseCams", bm, parent=parent, coll=coll,
        mat_roles=["carbon"], smooth=True,
    )


def _build_wake_deflectors(parent, coll):
    """Build left and right front-wheel wake-deflector / bargeboard assemblies:
    horizontal floor-edge footplate, forward tall deflector vane, and rear curved in-wash fence.
    """
    bm = bmesh.new()
    for side in (+1, -1):
        # 1. Forward tall outer deflector board (uncapped base buried in footplate, capped top)
        rings_fwd = _y_sections_to_rings(ms.BB_FWD_L_SECTIONS, side=side)
        geom.add_loft_to_bmesh(bm, rings_fwd, cap_start=False, cap_end=True, face_mat_fn=lambda i, j: 0)

        # 2. Rear sculpted curved in-wash fence (capped bottom lip above slot gap, capped top)
        rings_rear = _y_sections_to_rings(ms.BB_REAR_L_SECTIONS, side=side)
        geom.add_loft_to_bmesh(bm, rings_rear, cap_start=True, cap_end=True, face_mat_fn=lambda i, j: 0)

        # 3. Horizontal floor-edge footplate (closed 10 mm rounded-edge carbon slab along car Z)
        fp_rings = []
        for z, x_in, x_out, y_bot, y_top in ms.BB_FOOTPLATE_L_SECTIONS:
            ym = 0.5 * (y_bot + y_top)
            rad = 0.5 * (y_top - y_bot)
            pts_xy = [
                (x_in,                 ym),
                (x_in + rad,           y_top),
                (0.5 * (x_in + x_out), y_top),
                (x_out - rad,          y_top),
                (x_out,                ym),
                (x_out - rad,          y_bot),
                (0.5 * (x_in + x_out), y_bot),
                (x_in + rad,           y_bot),
            ]
            ring = [(side * x, y, z) for x, y in pts_xy]
            if side < 0:
                ring.reverse()
            fp_rings.append(ring)
        geom.add_loft_to_bmesh(bm, fp_rings, cap_start=True, cap_end=True, face_mat_fn=lambda i, j: 0)

    return geom.make_mesh_from_bmesh(
        "Details_WakeDeflectors", bm, parent=parent, coll=coll,
        mat_roles=["carbon"], smooth=True,
    )


def build_mirrors_and_details(aero_root, coll):
    """Build Mirror_L, Mirror_R (with exact MirrorGlass_L/R), and Details under Aero."""
    mirror_l = f1.empty("Mirror_L", (0.0, 0.0, 0.0), parent=aero_root, coll=coll)
    mirror_r = f1.empty("Mirror_R", (0.0, 0.0, 0.0), parent=aero_root, coll=coll)
    details = f1.empty("Details", (0.0, 0.0, 0.0), parent=aero_root, coll=coll)

    objs = [mirror_l, mirror_r, details]
    objs.extend(_build_mirror_side(+1, mirror_l, coll))
    objs.extend(_build_mirror_side(-1, mirror_r, coll))
    objs.append(_build_tcam(details, coll))
    objs.append(_build_nose_cams(details, coll))
    objs.append(_build_wake_deflectors(details, coll))
    return objs
