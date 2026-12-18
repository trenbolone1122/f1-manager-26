"""2026-regulation Formula 1 Cockpit Halo assembly (car frame: +X left, +Y up, +Z forward).

Built from parametric cross-section tables in halo_sections.py:
- Halo_Hoop   : Continuous U-shaped titanium-cored aero hoop from left rear cockpit mount
                around the front arch to right rear mount (exact inner cockpit profile & outer fairing)
- Halo_Pillar : Swept central teardrop pillar rising from the front chassis coaming into the Y-junction
"""
import bmesh
import f1
import geom
import halo_sections as S


def _build_hoop(parent, coll):
    """Continuous U-hoop with exact inner cockpit-facing carbon face and painted outer/top fairing."""
    bm = bmesh.new()
    rings = S.HALO_HOOP_RINGS
    n_ring = len(rings[0])
    # Ring index 0 is inner cockpit-facing face (min u), CCW in (u_out, v_up):
    #   j in [0..10] -> inner lower & underside (carbon anti-glare)
    #   j in [11..23] -> outer & upper aerodynamic fairing (paint)
    #   j in [24..27] -> upper inner cockpit-facing edge (carbon anti-glare)
    j_paint_lo = int(n_ring * 0.38)
    j_paint_hi = int(n_ring * 0.86)

    geom.add_loft_to_bmesh(
        bm, rings, cap_start=False, cap_end=False,
        face_mat_fn=lambda i, j: 0 if (j_paint_lo <= j < j_paint_hi) else 1,
    )
    return geom.make_mesh_from_bmesh(
        'Halo_Hoop', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon'],
    )


def _build_pillar(parent, coll):
    """Swept central teardrop front pillar rising cleanly from nose coaming into hoop Y-junction."""
    bm = bmesh.new()
    rings = [[(x, y, z) for (x, z) in pts] for y, pts in S.HALO_PILLAR_SECTIONS]
    n_ring = len(rings[0])
    # Ring index 0 is front leading edge (max z), CCW in (x, z):
    #   front half (j < n/4 or j >= 3n/4) -> paint outer spine
    #   rear cockpit-facing teardrop half -> carbon anti-glare
    q1 = n_ring // 4
    q3 = (3 * n_ring) // 4

    geom.add_loft_to_bmesh(
        bm, rings, cap_start=False, cap_end=False,
        face_mat_fn=lambda i, j: 0 if (j < q1 or j >= q3) else 1,
    )
    return geom.make_mesh_from_bmesh(
        'Halo_Pillar', bm, parent=parent, coll=coll,
        mat_roles=['paint', 'carbon'],
    )


def build(aero_parent, coll):
    """Build complete Halo sub-hierarchy under Aero."""
    halo_empty = f1.empty('Halo', (0.0, 0.0, 0.0), parent=aero_parent, coll=coll)
    objs = [
        halo_empty,
        _build_hoop(halo_empty, coll),
        _build_pillar(halo_empty, coll),
    ]
    return halo_empty, objs
