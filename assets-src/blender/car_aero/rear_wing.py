"""2026-regulation Formula 1 3-Element Rear Wing assembly (car frame: +X left, +Y up, +Z forward).

Built from parametric aerodynamic section tables in rw_sections.py:
- RearWing_Mainplane  : Continuous gull-wing E1 mainplane (-0.568..+0.568)
- RearWing_MidFlap    : Continuous E2 mid flap (-0.568..+0.568)
- FlapRear            : Active upper E3 flap with origin on its measured local-X LE pivot axis
- RearWing_Endplates  : Sculpted hourglass left/right endplates (y=0.316..0.910) with broad painted outer walls
- RearWing_Pylons     : Twin central swan-neck pylons straddling the exhaust into E1 underside
- RearWing_BeamWing   : Lower twin-side beam wing linking crash structure to lower endplates
- Light_Endplate_L/R  : Vertical rear LED rain-light strips flush on endplate trailing edges
- Light_Rain          : FIA central rain light flush on rear crash-structure transom
"""
import bmesh
from mathutils import Vector
import f1
import geom
import rw_sections as S

# Exported pivot & mating constants (car frame, metres)
REAR_FLAP_PIVOT = S.RW_FLAP_PIVOT
REAR_FLAP_PIVOT_X = S.RW_FLAP_PIVOT[0]
REAR_FLAP_PIVOT_Y = S.RW_FLAP_PIVOT[1]
REAR_FLAP_PIVOT_Z = S.RW_FLAP_PIVOT[2]
REAR_PYLON_FOOT_Y = S.RW_PYLON_SECTIONS[0][0]
REAR_PYLON_X = 0.070
REAR_PYLON_FOOT_Z = (-1.860, -1.720)


def _mirror_x_airfoil_rings(pos_sections):
    """Build symmetric spanwise 3D car-frame rings from -X tip through x=0 to +X tip.
    pos_sections[0] must be at x=0.0.
    """
    neg_rings = [[(-x, y, z) for (z, y) in pts] for x, pts in reversed(pos_sections[1:])]
    pos_rings = [[(x, y, z) for (z, y) in pts] for x, pts in pos_sections]
    return neg_rings + pos_rings


def _build_mainplane(parent, coll):
    """Continuous gull-wing E1 mainplane (-0.568..+0.568)."""
    bm = bmesh.new()
    rings = _mirror_x_airfoil_rings(S.RW_E1_SECTIONS)
    half = len(rings[0]) // 2
    # In (z, y) CCW starting at TE (min z): j < half is lower surface (carbon), j >= half is upper surface (paint)
    geom.add_loft_to_bmesh(
        bm, rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: 1 if j < half else 0,
        cap_inset=0.001, cap_bulge=0.0,
    )
    return geom.make_mesh_from_bmesh(
        'RearWing_Mainplane', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon'],
    )


def _build_midflap(parent, coll):
    """Continuous E2 mid flap (-0.568..+0.568)."""
    bm = bmesh.new()
    rings = _mirror_x_airfoil_rings(S.RW_E2_SECTIONS)
    half = len(rings[0]) // 2
    geom.add_loft_to_bmesh(
        bm, rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: 1 if j < half else 0,
        cap_inset=0.001, cap_bulge=0.0,
    )
    return geom.make_mesh_from_bmesh(
        'RearWing_MidFlap', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon'],
    )


def _build_active_flap(parent, coll):
    """Active upper E3 flap (FlapRear) with origin on local-X pivot axis near leading edge.

    Both the broad rear logo face and upper pressure face use 'paint' with clean
    non-overlapping UV0 coordinates so large rear sponsor marks project cleanly.
    """
    px, py, pz = S.RW_FLAP_PIVOT
    bm = bmesh.new()
    raw_rings = _mirror_x_airfoil_rings(S.RW_E3_SECTIONS)
    # make_mesh_from_bmesh subtracts origin_car automatically when transforming to Blender space
    geom.add_loft_to_bmesh(
        bm, raw_rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: 0,
        cap_inset=0.001, cap_bulge=0.0,
    )
    # Assign clean non-overlapping UV0: rear logo face in lower half, upper face in upper half
    uv_layer = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        n = f.normal
        # Rear-facing normal has negative Z in car coords (before car_to_blender transform)
        is_rear = n.z < 0.0
        for lp in f.loops:
            co = lp.vert.co
            u = (co.x + 0.568) / 1.136
            if is_rear:
                v = 0.02 + 0.46 * max(0.0, min(1.0, (co.y - 0.810) / 0.105))
            else:
                v = 0.52 + 0.46 * max(0.0, min(1.0, (co.y - 0.810) / 0.105))
            lp[uv_layer].uv = (max(0.01, min(0.99, u)), v)

    return geom.make_mesh_from_bmesh(
        'FlapRear', bm, parent=parent, coll=coll,
        mat_roles=['paint'],
        origin_car=(px, py, pz),
    )


def _build_endplates(parent, coll):
    """Sculpted hourglass left and right endplates (y=0.316..0.910)."""
    bm = bmesh.new()
    n_ring = len(S.RW_ENDPLATE_SECTIONS[0][1])
    half = n_ring // 2

    for side in (+1, -1):
        # Left (+1): rings ascending in Y; in (x, z) CCW from TE: j < half is outer wall (+X -> paint), j >= half is inner wall (carbon)
        # Right (-1): mirror X -> to keep outward normals consistent, reverse ring order AND flip ring index mapping
        if side == +1:
            rings = [[(x, y, z) for (x, z) in pts] for y, pts in S.RW_ENDPLATE_SECTIONS]
            mat_fn = lambda i, j, h=half: 0 if j < h else 1
        else:
            # Mirroring X flips handedness; reversing station order restores outward normals while keeping j < half as outer (-X) wall!
            rings = [[(-x, y, z) for (x, z) in pts] for y, pts in reversed(S.RW_ENDPLATE_SECTIONS)]
            mat_fn = lambda i, j, h=half: 0 if j < h else 1

        geom.add_loft_to_bmesh(
            bm, rings, cap_start=True, cap_end=True,
            face_mat_fn=mat_fn,
            cap_inset=0.001, cap_bulge=0.0,
        )

    # Assign clean planar non-overlapping UV0 on the broad painted outer endplate walls (left in U=[0.02..0.48], right in U=[0.52..0.98])
    uv_layer = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        cx = sum(v.co.x for v in f.verts) / len(f.verts)
        is_left = cx >= 0.0
        for lp in f.loops:
            co = lp.vert.co
            # Map z in [-2.395, -1.800] -> u, y in [0.316, 0.910] -> v
            u_norm = max(0.0, min(1.0, (co.z + 2.395) / 0.595))
            v_norm = max(0.0, min(1.0, (co.y - 0.316) / 0.594))
            if is_left:
                u = 0.02 + 0.46 * u_norm
            else:
                u = 0.52 + 0.46 * (1.0 - u_norm)
            lp[uv_layer].uv = (u, 0.02 + 0.96 * v_norm)

    return geom.make_mesh_from_bmesh(
        'RearWing_Endplates', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon'],
    )


def _build_pylons(parent, coll):
    """Twin central swan-neck carbon pylons straddling the exhaust up into E1 underside."""
    bm = bmesh.new()
    for side in (+1, -1):
        if side == +1:
            rings = [[(x, y, z) for (x, z) in pts] for y, pts in S.RW_PYLON_SECTIONS]
        else:
            rings = [[(-x, y, z) for (x, z) in pts] for y, pts in reversed(S.RW_PYLON_SECTIONS)]
        geom.add_loft_to_bmesh(
            bm, rings, cap_start=False, cap_end=False,
            face_mat_fn=lambda i, j: 0,
        )
    return geom.make_mesh_from_bmesh(
        'RearWing_Pylons', bm, parent=parent, coll=coll,
        mat_roles=['carbon'],
    )


def _build_beam_wing(parent, coll):
    """Lower carbon beam wing linking rear crash structure to lower endplate inner walls."""
    bm = bmesh.new()
    for side in (+1, -1):
        if side == +1:
            rings = [[(x, y, z) for (z, y) in pts] for x, pts in S.RW_BEAM_SECTIONS]
        else:
            rings = [[(-x, y, z) for (z, y) in pts] for x, pts in reversed(S.RW_BEAM_SECTIONS)]
        geom.add_loft_to_bmesh(
            bm, rings, cap_start=True, cap_end=True,
            face_mat_fn=lambda i, j: 0,
            cap_inset=0.001, cap_bulge=0.0,
        )
    return geom.make_mesh_from_bmesh(
        'RearWing_BeamWing', bm, parent=parent, coll=coll,
        mat_roles=['carbon'],
    )


def _build_endplate_lights(parent, coll):
    """Vertical rear rain-light LED strips embedded flush along the upper endplate trailing edge."""
    # Sample exact trailing-edge spine from RW_ENDPLATE_SECTIONS for y in [0.650, 0.880]
    te_pts = []
    for y, pts in S.RW_ENDPLATE_SECTIONS:
        if 0.648 <= y <= 0.882:
            # Index 0 is min-z (trailing edge apex)
            x_te, z_te = pts[0]
            te_pts.append((x_te, y, z_te))

    objs = []
    for side, name in ((+1, 'Light_Endplate_L'), (-1, 'Light_Endplate_R')):
        bm = bmesh.new()
        rings = []
        hw = 0.0038   # 7.6 mm wide LED bar (fits inside 10-14 mm endplate edge)
        hd = 0.0020   # protrudes 2 mm behind z_te for crisp visibility while staying <= 2 mm of CAD
        for (x_te, y, z_te) in te_pts:
            xc = side * x_te
            z_f = z_te + 0.0025
            z_b = z_te - hd
            ring = [
                (xc - hw, y, z_f),
                (xc + hw, y, z_f),
                (xc + hw, y, z_b),
                (xc - hw, y, z_b),
            ]
            rings.append(ring)
        geom.add_loft_to_bmesh(
            bm, rings, cap_start=True, cap_end=True,
            face_mat_fn=lambda i, j: 0,
            cap_inset=0.0005, cap_bulge=0.0,
        )
        objs.append(
            geom.make_mesh_from_bmesh(
                name, bm, parent=parent, coll=coll,
                mat_roles=['light_rain'],
            )
        )
    return objs


def _build_rain_light(parent, coll):
    """FIA central rear rain light flush on the rear crash-structure transom."""
    cx, cy, cz = S.RAIN_LIGHT_CENTER
    wx, hy, dz = S.RAIN_LIGHT_SIZE
    hx, hh = 0.5 * wx, 0.5 * hy

    # Light_Rain glowing lens flush at rear transom (z = cz - dz .. cz + 0.002)
    bm = bmesh.new()
    # Slight chamfered rectangular LED lens (3 stations in Z)
    z0 = cz + 0.002
    z1 = cz - dz * 0.65
    z2 = cz - dz
    rings = [
        [(cx - hx, cy - hh, z0), (cx + hx, cy - hh, z0), (cx + hx, cy + hh, z0), (cx - hx, cy + hh, z0)],
        [(cx - hx, cy - hh, z1), (cx + hx, cy - hh, z1), (cx + hx, cy + hh, z1), (cx - hx, cy + hh, z1)],
        [(cx - hx * 0.90, cy - hh * 0.92, z2), (cx + hx * 0.90, cy - hh * 0.92, z2),
         (cx + hx * 0.90, cy + hh * 0.92, z2), (cx - hx * 0.90, cy + hh * 0.92, z2)],
    ]
    geom.add_loft_to_bmesh(
        bm, rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: 0,
        cap_inset=0.001, cap_bulge=0.0,
    )
    return geom.make_mesh_from_bmesh(
        'Light_Rain', bm, parent=parent, coll=coll,
        mat_roles=['light_rain'],
    )


def build(aero_parent, coll):
    """Build complete RearWing sub-hierarchy under Aero."""
    rw_empty = f1.empty('RearWing', (0.0, 0.0, 0.0), parent=aero_parent, coll=coll)
    objs = [
        rw_empty,
        _build_mainplane(rw_empty, coll),
        _build_midflap(rw_empty, coll),
        _build_active_flap(rw_empty, coll),
        _build_endplates(rw_empty, coll),
        _build_pylons(rw_empty, coll),
        _build_beam_wing(rw_empty, coll),
        *_build_endplate_lights(rw_empty, coll),
        _build_rain_light(rw_empty, coll),
    ]
    return rw_empty, objs
