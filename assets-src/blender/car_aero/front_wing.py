"""2026-regulation Formula 1 Front Wing assembly (car frame: +X left, +Y up, +Z forward).

Built from parametric aerodynamic section tables in fw_sections.py:
- FrontWing_Mainplane  : Continuous gull-wing E1 mainplane (-0.668..+0.668) + under-wing strakes
- FrontWing_MidFlap    : Continuous E2 mid flap (-0.666..+0.666) + recessed titanium slot brackets
- FlapFront_L / _R     : Active upper E3 flaps with origins on their measured LE local-X pivot axis
- FrontWing_Endplates  : In-wash vertical endplates, S-wave footplates (to +-0.900), curved diveplanes
- FrontWing_Pylons     : Twin swept airfoil nose pylons up to nose underside
"""
import bmesh
from mathutils import Vector
import f1
import geom
import fw_sections as S

# Exported pivot & mating constants (car frame, metres)
FRONT_FLAP_PIVOT_X = S.FLAP_PIVOT[0]
FRONT_FLAP_PIVOT_Y = S.FLAP_PIVOT[1]
FRONT_FLAP_PIVOT_Z = S.FLAP_PIVOT[2]
NOSE_PYLON_TOP_Y = S.PYLON_SECTIONS[-1][0]
NOSE_PYLON_X = 0.086
NOSE_PYLON_Z_RANGE = (2.804, 2.943)


def _mirror_x_sections(pos_sections, include_center=True):
    """Build symmetric spanwise section list from +X sections [(x, [(z,y), ...]), ...].
    Returns list of 3D car-frame rings [(x, y, z), ...] ordered from -X to +X.
    """
    neg_rings = [[(-x, y, z) for (z, y) in pts] for x, pts in reversed(pos_sections)]
    mid_rings = [[(0.0, y, z) for (z, y) in pos_sections[0][1]]] if include_center else []
    pos_rings = [[(x, y, z) for (z, y) in pts] for x, pts in pos_sections]
    return neg_rings + mid_rings + pos_rings


def _add_grid_sheet_to_bmesh(bm, grid_a, grid_b, mat_a, mat_b, mat_edge):
    """Build a watertight structured quad sheet in CAR-FRAME coords between two (nu x nv) point grids."""
    uv_layer = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    nu = len(grid_a)
    nv = len(grid_a[0])

    va = [[bm.verts.new(Vector(grid_a[i][j])) for j in range(nv)] for i in range(nu)]
    vb = [[bm.verts.new(Vector(grid_b[i][j])) for j in range(nv)] for i in range(nu)]

    for i in range(nu - 1):
        u0, u1 = i / max(nu - 1, 1), (i + 1) / max(nu - 1, 1)
        for j in range(nv - 1):
            v0, v1 = j / max(nv - 1, 1), (j + 1) / max(nv - 1, 1)
            try:
                fa = bm.faces.new((va[i][j], va[i + 1][j], va[i + 1][j + 1], va[i][j + 1]))
                fa.material_index = mat_a
                fa.smooth = True
                for lp, uv in zip(fa.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    lp[uv_layer].uv = uv
            except ValueError:
                pass
            try:
                fb = bm.faces.new((vb[i][j], vb[i][j + 1], vb[i + 1][j + 1], vb[i + 1][j]))
                fb.material_index = mat_b
                fb.smooth = True
                for lp, uv in zip(fb.loops, ((u0, v0), (u0, v1), (u1, v1), (u1, v0))):
                    lp[uv_layer].uv = uv
            except ValueError:
                pass

    perim = []
    for i in range(nu - 1):
        perim.append((i, 0))
    for j in range(nv - 1):
        perim.append((nu - 1, j))
    for i in range(nu - 1, 0, -1):
        perim.append((i, nv - 1))
    for j in range(nv - 1, 0, -1):
        perim.append((0, j))

    n_p = len(perim)
    for k in range(n_p):
        kn = (k + 1) % n_p
        i0, j0 = perim[k]
        i1, j1 = perim[kn]
        try:
            fe = bm.faces.new((va[i0][j0], vb[i0][j0], vb[i1][j1], va[i1][j1]))
            fe.material_index = mat_edge
            fe.smooth = False
        except ValueError:
            pass


def _build_mainplane(parent, coll):
    """Continuous gull-wing E1 mainplane + left/right under-wing carbon strakes."""
    bm = bmesh.new()
    rings = _mirror_x_sections(S.E1_SECTIONS, include_center=True)
    half = len(rings[0]) // 2
    geom.add_loft_to_bmesh(
        bm, rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: 0 if j < half else 1,
        cap_inset=0.001, cap_bulge=0.0,
    )

    # Under-wing longitudinal carbon strakes at x = +-0.4665 (3.2 mm thick)
    nv_s = 4
    for side in (+1, -1):
        xc = side * S.STRAKE_X
        ht = S.STRAKE_HALF_T
        g_out, g_in = [], []
        for z, yb, yt in S.STRAKE_PROFILE:
            col_o, col_i = [], []
            for j in range(nv_s):
                y = yb + (yt - yb) * (j / (nv_s - 1))
                col_o.append((xc + side * ht, y, z))
                col_i.append((xc - side * ht, y, z))
            g_out.append(col_o)
            g_in.append(col_i)
        _add_grid_sheet_to_bmesh(bm, g_out, g_in, mat_a=1, mat_b=1, mat_edge=1)

    return geom.make_mesh_from_bmesh(
        'FrontWing_Mainplane', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon'],
    )


def _build_midflap(parent, coll):
    """Continuous E2 mid flap + subtle recessed titanium slot brackets strictly inside E1-E2 gap."""
    bm = bmesh.new()
    rings = _mirror_x_sections(S.E2_SECTIONS, include_center=True)
    half = len(rings[0]) // 2
    geom.add_loft_to_bmesh(
        bm, rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: 0 if j < half else 1,
        cap_inset=0.001, cap_bulge=0.0,
    )

    # Subtle recessed titanium slot-gap brackets strictly inside the E1-E2 slot
    for side in (+1, -1):
        for bx in (0.170, 0.350, 0.540):
            p1 = min(S.E1_SECTIONS, key=lambda s: abs(s[0] - bx))[1]
            p2 = min(S.E2_SECTIONS, key=lambda s: abs(s[0] - bx))[1]
            z_e1, y_e1 = p1[1]
            z_e2, y_e2 = p2[16]
            z_mid = 0.5 * (z_e1 + z_e2)
            y_bot = min(y_e1, y_e2) - 0.002
            y_top = max(y_e1, y_e2) + 0.001
            geom.add_slot_bracket_to_bmesh(
                bm, (side * bx, y_bot, z_mid), (side * bx, y_top, z_mid),
                chord=0.012, thick=0.0025, mat_idx=2,
            )

    return geom.make_mesh_from_bmesh(
        'FrontWing_MidFlap', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon', 'titanium'],
    )


def _build_active_flap(side, parent, coll):
    """Active upper E3 flap FlapFront_L (+1) or FlapFront_R (-1) with origin on measured LE pivot."""
    name = 'FlapFront_L' if side > 0 else 'FlapFront_R'
    piv_car = (side * FRONT_FLAP_PIVOT_X, FRONT_FLAP_PIVOT_Y, FRONT_FLAP_PIVOT_Z)

    bm = bmesh.new()
    sec_list = list(S.E3_SECTIONS) if side > 0 else list(reversed(S.E3_SECTIONS))
    rings = [[(side * x, y, z) for (z, y) in pts] for x, pts in sec_list]
    half = len(rings[0]) // 2
    geom.add_loft_to_bmesh(
        bm, rings, cap_start=True, cap_end=True,
        face_mat_fn=lambda i, j: 0 if j < half else 1,
        cap_inset=0.001, cap_bulge=0.0,
    )

    return geom.make_mesh_from_bmesh(
        name, bm, parent=parent, coll=coll,
        origin_car=piv_car,
        mat_roles=['paint', 'carbon'],
    )


def _build_pylons(parent, coll):
    """Twin swept airfoil nose pylons from E1 upper surface up into nose underside."""
    bm = bmesh.new()
    for side in (+1, -1):
        rings = [[(side * x, y, z) for (x, z) in pts_xz] for y, pts_xz in S.PYLON_SECTIONS]
        geom.add_loft_to_bmesh(
            bm, rings, cap_start=True, cap_end=True,
            face_mat_fn=lambda i, j: 0,
            cap_inset=0.001, cap_bulge=0.0,
        )

    return geom.make_mesh_from_bmesh(
        'FrontWing_Pylons', bm, parent=parent, coll=coll,
        mat_roles=['carbon'],
    )


def _build_endplates(parent, coll):
    """In-wash vertical endplates, S-wave footplates (to +-0.900), and outboard curved diveplanes."""
    bm = bmesh.new()

    for side in (+1, -1):
        # 1. Sculpted vertical endplate wall (outer = paint, inner & edges = carbon)
        g_out, g_in = [], []
        for z, yt, prof in S.ENDPLATE_STATIONS:
            g_out.append([(side * xo, y, z) for y, xi, xo in prof])
            g_in.append([(side * xi, y, z) for y, xi, xo in prof])
        _add_grid_sheet_to_bmesh(bm, g_out, g_in, mat_a=0, mat_b=1, mat_edge=1)

        # 2. S-wave footplate extending from endplate base out to x = +-0.900 (carbon)
        g_top, g_bot = [], []
        for z, x0, x1, row in S.FOOTPLATE_STATIONS:
            g_top.append([(side * x, yt, z) for x, yb, yt in row])
            g_bot.append([(side * x, yb, z) for x, yb, yt in row])
        _add_grid_sheet_to_bmesh(bm, g_top, g_bot, mat_a=1, mat_b=1, mat_edge=1)

        # 3. Outboard curved diveplane / canard (x = 0.672..0.900)
        dp_rings = [[(side * x, y, z) for (z, y) in pts] for x, pts in S.DIVEPLANE_SECTIONS]
        last_x, last_pts = S.DIVEPLANE_SECTIONS[-1]
        cz_mid = sum(p[0] for p in last_pts) / len(last_pts)
        cy_mid = sum(p[1] for p in last_pts) / len(last_pts)
        tip_ring = [(side * 0.900, cy_mid + 0.35 * (y - cy_mid), cz_mid + 0.35 * (z - cz_mid)) for (z, y) in last_pts]
        dp_rings.append(tip_ring)
        if side < 0:
            dp_rings = list(reversed(dp_rings))
        geom.add_loft_to_bmesh(
            bm, dp_rings, cap_start=True, cap_end=True,
            face_mat_fn=lambda i, j: 1,
            cap_inset=0.001, cap_bulge=0.0,
        )

    return geom.make_mesh_from_bmesh(
        'FrontWing_Endplates', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon'],
    )


def build(aero_root, coll):
    """Build complete fitted FrontWing hierarchy under aero_root."""
    fw_empty = f1.empty('FrontWing', (0.0, 0.0, 0.0), parent=aero_root, coll=coll)
    objs = [
        fw_empty,
        _build_mainplane(fw_empty, coll),
        _build_midflap(fw_empty, coll),
        _build_active_flap(+1, fw_empty, coll),
        _build_active_flap(-1, fw_empty, coll),
        _build_endplates(fw_empty, coll),
        _build_pylons(fw_empty, coll),
    ]
    return fw_empty, objs
