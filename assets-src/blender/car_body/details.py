"""Scale-selling external hardware and panel details for the 2026 F1 body.

Every shut line, bezel, duct, and fastener is evaluated directly on the parametric
body surfaces so it hugs the painted skin cleanly with zero floating edges or clipping:
  - Nose-cone bulkhead recessed shut-line gasket (z = 1.88)
  - Flush forward vanity panel shut-line frame on monocoque top
  - Subtle flush-recessed NACA electronics/driver cooling inlet on upper nose spine
  - Machined pitot mounting stubs on nose spine
  - Overhead roll-hoop crane/tow loop pocket (cleanly below roll_hoop_top = 1.030)
  - Nose-tip front jack pad & surface-conformal fuel/service hatch + flush Dzus fasteners
"""
import math
import bmesh
from mathutils import Vector
from geom import (
    lerp, linspace, add_box_car, add_tube_car,
    loft_grid, mirror_bmesh_x,
)
from shell import (
    MONO_Y_TOP, MONO_Y_BOT, AIRBOX_Y_TOP,
    mono_top_surface_pt, sidepod_surface_pt_and_normal, _merge_bmesh_into,
)


def _add_surface_seam_strip(bm_ducts, pts_and_normals, width=0.0028, proud=0.00055, depth=0.0022):
    """Create a razor-thin dark gasket strip following exact surface points & outward unit normals."""
    n = len(pts_and_normals)
    if n < 2:
        return
    rings = []
    for i, (p, nrm) in enumerate(pts_and_normals):
        pv = Vector(p)
        nv = Vector(nrm).normalized()
        if i == 0:
            tang = Vector(pts_and_normals[1][0]) - pv
        elif i == n - 1:
            tang = pv - Vector(pts_and_normals[-2][0])
        else:
            tang = Vector(pts_and_normals[i + 1][0]) - Vector(pts_and_normals[i - 1][0])
        if tang.length < 1e-6:
            tang = Vector((0.0, 0.0, 1.0))
        else:
            tang.normalize()
        side = nv.cross(tang)
        if side.length < 1e-6:
            side = Vector((1.0, 0.0, 0.0))
        else:
            side.normalize()
        hw = 0.5 * width
        rings.append([
            tuple(pv + side * hw + nv * proud),
            tuple(pv - side * hw + nv * proud),
            tuple(pv - side * hw - nv * depth),
            tuple(pv + side * hw - nv * depth),
        ])
    loft_grid(bm_ducts, rings, closed_u=True, closed_v=False,
              crease_u_edges={0: 0.85, 1: 0.85}, cap_start=True, cap_end=True)


def _mono_pt_and_n(z, u_frac):
    """Exact point & outward unit normal on the monocoque/nose upper deck."""
    p = Vector(mono_top_surface_pt(z, u_frac))
    pf = Vector(mono_top_surface_pt(min(3.01, z + 0.015), u_frac))
    pr = Vector(mono_top_surface_pt(max(0.85, z - 0.015), u_frac))
    pu_p = Vector(mono_top_surface_pt(z, min(0.99, u_frac + 0.05)))
    pu_m = Vector(mono_top_surface_pt(z, max(-0.99, u_frac - 0.05)))
    # +X is left (pu_p - pu_m), +Z is forward (pf - pr): (+Z) x (+X) = +Y (upward!)
    n = (pf - pr).cross(pu_p - pu_m)
    if n.length < 1e-6:
        n = Vector((0.0, 1.0, 0.0))
    else:
        n.normalize()
    if n.y < 0.0:
        n = -n
    return p, n


def build_details(bm_ducts, bm_titanium, bm_metal):
    """Build crisp scale-selling details into ducts (seams/recesses), titanium, and metal bmeshes."""
    # 1) Recessed dark panel shut-line gasket along the nose-cone joint at z = 1.88
    nose_seam = [_mono_pt_and_n(1.88, u) for u in linspace(-0.96, 0.96, 13)]
    _add_surface_seam_strip(bm_ducts, nose_seam, width=0.0032, proud=0.0004, depth=0.0030)

    # 2) Forward vanity panel shut-line frame on top of monocoque (z = 1.15 .. 1.64)
    # Follows exact surface crown & normal (0.5 mm proud -> razor-clean flush seam in cockpit cam!)
    z_vp = linspace(1.15, 1.64, 11)
    left_vp = [_mono_pt_and_n(z, 0.60) for z in z_vp]
    right_vp = [_mono_pt_and_n(z, -0.60) for z in z_vp]
    _add_surface_seam_strip(bm_ducts, left_vp, width=0.0024, proud=0.0005, depth=0.0022)
    _add_surface_seam_strip(bm_ducts, right_vp, width=0.0024, proud=0.0005, depth=0.0022)
    for z_end in (1.15, 1.64):
        cross = [_mono_pt_and_n(z_end, u) for u in linspace(-0.60, 0.60, 9)]
        _add_surface_seam_strip(bm_ducts, cross, width=0.0024, proud=0.0005, depth=0.0022)

    # 3) Subtle flush NACA driver/electronics cooling duct on nose bulkhead spine (z = 1.50 .. 1.61)
    # Follows the exact slope of the nose deck with ultra-sleek low profile!
    naca_z = linspace(1.61, 1.50, 7)
    naca_rings = []
    for idx, z in enumerate(naca_z):
        t = idx / (len(naca_z) - 1)
        p, n = _mono_pt_and_n(z, 0.0)
        hw = 0.004 + 0.020 * (t ** 1.45)
        proud = 0.0005 + 0.0007 * t
        depth = 0.0025 + 0.0045 * t
        naca_rings.append([
            tuple(p + Vector((-hw, 0.0, 0.0)) + n * proud),
            tuple(p + Vector((hw,  0.0, 0.0)) + n * proud),
            tuple(p + Vector((hw * 0.85,  0.0, 0.0)) - n * depth),
            tuple(p + Vector((-hw * 0.85, 0.0, 0.0)) - n * depth),
        ])
    loft_grid(bm_ducts, naca_rings, closed_u=True, closed_v=False,
              crease_u_edges={0: 0.85, 1: 0.85}, crease_v_edges={6: 0.85},
              cap_start=True, cap_end=True)

    # 4) Machined pitot mounting boss stubs on upper nose ahead of cockpit (z = 1.25 and 1.41)
    for z_pit in (1.25, 1.41):
        p, n = _mono_pt_and_n(z_pit, 0.0)
        add_tube_car(
            bm_metal,
            [tuple(p - n * 0.003), tuple(p + n * 0.0038)],
            radii=0.0040, n_seg=12, cap_start=False, cap_end=True, crease_ends=0.85,
        )
        add_tube_car(
            bm_metal,
            [tuple(p + n * 0.0032), tuple(p + n * 0.0095)],
            radii=0.0017, n_seg=10, cap_start=False, cap_end=True, crease_ends=0.85,
        )

    # 5) Roll-hoop overhead tow/crane lifting recess & machined titanium pin (z = -0.37)
    # Recessed strictly inside airbox crown (never protrudes above SPEC roll_hoop_top y = 1.030!)
    y_rh = AIRBOX_Y_TOP(-0.37)
    add_box_car(bm_ducts, -0.016, 0.016, y_rh - 0.012, y_rh - 0.0005, -0.402, -0.348, crease=0.85)
    add_tube_car(
        bm_titanium,
        [(-0.015, y_rh - 0.004, -0.375), (0.015, y_rh - 0.004, -0.375)],
        radii=0.0028, n_seg=10, cap_start=True, cap_end=True,
    )

    # 6) Front jack point wear pad under nose tip (z = 2.93..2.98, flush with nose underside)
    yb_j = MONO_Y_BOT(2.95)
    add_box_car(bm_titanium, -0.025, 0.025, yb_j - 0.0018, yb_j + 0.005, 2.925, 2.978, crease=0.85)

    # 7) Symmetric surface-conformal fuel / service hatch bezels on upper cannon shoulder
    # Placed cleanly at z = -0.28 .. -0.39, u = 2.2 .. 3.4 using exact surface normal (ZERO clipping!)
    bm_d_half = bmesh.new()
    bm_m_half = bmesh.new()
    hz0, hz1 = -0.28, -0.385
    hu0, hu1 = 2.2, 3.3
    hatch_edges = [
        [sidepod_surface_pt_and_normal(hz0, u) for u in linspace(hu0, hu1, 5)],
        [sidepod_surface_pt_and_normal(z, hu1) for z in linspace(hz0, hz1, 5)],
        [sidepod_surface_pt_and_normal(hz1, u) for u in linspace(hu1, hu0, 5)],
        [sidepod_surface_pt_and_normal(z, hu0) for z in linspace(hz1, hz0, 5)],
    ]
    for seg in hatch_edges:
        _add_surface_seam_strip(bm_d_half, seg, width=0.0024, proud=0.0006, depth=0.0022)

    # Flush machined hatch release latch at centre of service hatch
    p_l, n_l = sidepod_surface_pt_and_normal(0.5 * (hz0 + hz1), 0.5 * (hu0 + hu1))
    add_tube_car(
        bm_m_half,
        [tuple(p_l - n_l * 0.0015), tuple(p_l + n_l * 0.0012)],
        radii=0.0065, n_seg=12, cap_start=False, cap_end=True, crease_ends=0.85,
    )

    # 8) Flush Dzus quarter-turn fasteners along vanity panel & nose bulkhead seam
    for z_f in (1.20, 1.39, 1.58):
        p, n = _mono_pt_and_n(z_f, 0.54)
        add_tube_car(
            bm_m_half,
            [tuple(p - n * 0.0012), tuple(p + n * 0.0009)],
            radii=0.0034, n_seg=10, cap_start=False, cap_end=True, crease_ends=0.85,
        )
    for u_f in (0.28, 0.72):
        p, n = _mono_pt_and_n(1.855, u_f)
        add_tube_car(
            bm_m_half,
            [tuple(p - n * 0.0012), tuple(p + n * 0.0009)],
            radii=0.0032, n_seg=10, cap_start=False, cap_end=True, crease_ends=0.85,
        )

    mirror_bmesh_x(bm_d_half, merge_dist=1e-4)
    mirror_bmesh_x(bm_m_half, merge_dist=1e-4)
    _merge_bmesh_into(bm_d_half, bm_ducts)
    _merge_bmesh_into(bm_m_half, bm_metal)
