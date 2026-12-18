"""
rim_brake_geom.py — Wheel cover, center-lock nut, forged 5-twin-Y rim,
vented carbon brake disc, titanium bell, 6-piston monobloc caliper,
carbon brake drum + cooling scoops/winglets, and CNC wheel upright.

All geometry built in local wheel frame around (0, 0, 0):
  car-local (lx, ly, lz) -> Blender-local (lx, -lz, ly)
  side_sign = +1 for Left (FL/RL, outboard = +X), -1 for Right (FR/RR, outboard = -X).
Zero negative scales; all normals strictly outward; supports lod in (0, 1, 2).
"""
import math
import bpy
import bmesh
from mathutils import Vector, Matrix


def _bl(lx, ly, lz):
    """Car-frame local (x=axle, y=up, z=forward) -> Blender local (x, -z, y)."""
    return Vector((lx, -lz, ly))


def _new_obj(name, bm, mat):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def _set_smooth(bm, sharp_angle_deg=None):
    for f in bm.faces:
        f.smooth = True
    if sharp_angle_deg is not None:
        thresh = math.radians(sharp_angle_deg)
        edges_to_split = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > thresh]
        if edges_to_split:
            bmesh.ops.split_edges(bm, edges=edges_to_split)


def _add_revolved_profile(bm, profile_xr, n_circ, side_sign, uv_mode='planar',
                          uv_r_max=0.2286, flip_normal=False):
    """
    Revolve an ordered 2D profile [(x_local, r), ...] around the X axle.
    x_local > 0 is outboard. Normal direction follows outward convention when
    traversing profile in standard direction; flip_normal=True reverses winding.
    """
    uv_layer = bm.loops.layers.uv.verify()
    rings = []
    for i in range(n_circ):
        phi = 2.0 * math.pi * i / n_circ
        c_p = math.cos(phi)
        s_p = math.sin(phi)
        ring = []
        for x_l, r in profile_xr:
            ring.append(bm.verts.new(_bl(side_sign * x_l, r * c_p, r * s_p)))
        rings.append(ring)

    n_p = len(profile_xr)
    # Accumulate arc length along profile for cylindrical UV mode
    arc = [0.0]
    for k in range(1, n_p):
        dx = profile_xr[k][0] - profile_xr[k - 1][0]
        dr = profile_xr[k][1] - profile_xr[k - 1][1]
        arc.append(arc[-1] + math.hypot(dx, dr))
    tot_arc = max(arc[-1], 1e-6)

    def get_uv(k, i_ang):
        x_l, r = profile_xr[k]
        phi = 2.0 * math.pi * i_ang / n_circ
        if uv_mode == 'planar':
            # Upright non-mirrored planar UV0 on [0..1]x[0..1], center (0.5, 0.5)
            # Viewed from outside (+X on left, -X on right):
            # +V = +Y (up), +U = right-hand horizontal = -side_sign * lz
            ly = r * math.cos(phi)
            lz = r * math.sin(phi)
            u = 0.5 - side_sign * (lz / (2.0 * uv_r_max))
            v = 0.5 + (ly / (2.0 * uv_r_max))
            return (u, v)
        elif uv_mode == 'polar_disc':
            # Polar mapping filling [0..1]x[0..1] centered at (0.5, 0.5)
            ly = r * math.cos(phi)
            lz = r * math.sin(phi)
            u = 0.5 - side_sign * (lz / (2.0 * uv_r_max))
            v = 0.5 + (ly / (2.0 * uv_r_max))
            return (u, v)
        else:
            return (i_ang / n_circ, arc[k] / tot_arc)

    faces = []
    # For standard profile moving from outer radius r_max INWARD to inner radius r_min:
    # dr < 0 => on left side (side_sign = +1), (r0[j], r1[j], r1[j+1], r0[j+1]) faces +X (OUTBOARD!)
    # If profile moves from inner to outer or flip_normal is True, reverse winding.
    rev = (side_sign < 0) ^ flip_normal

    for i in range(n_circ):
        i_next = (i + 1) % n_circ
        r0 = rings[i]
        r1 = rings[i_next]
        for j in range(n_p - 1):
            # Skip degenerate zero-radius pole quads
            if profile_xr[j][1] < 1e-6 and profile_xr[j + 1][1] < 1e-6:
                continue
            if not rev:
                vs = (r0[j], r1[j], r1[j + 1], r0[j + 1])
                uvs = (get_uv(j, i), get_uv(j, i + 1), get_uv(j + 1, i + 1), get_uv(j + 1, i))
            else:
                vs = (r0[j], r0[j + 1], r1[j + 1], r1[j])
                uvs = (get_uv(j, i), get_uv(j + 1, i), get_uv(j + 1, i + 1), get_uv(j, i + 1))
            f = bm.faces.new(vs)
            f.smooth = True
            for lp, uv in zip(f.loops, uvs):
                lp[uv_layer].uv = uv
            faces.append(f)
    return rings, faces


# ---------------------------------------------------------------------------
# 1. WHEEL COVER (EXTERIOR — deep conical aero dish, planar upright UV0)
# ---------------------------------------------------------------------------
def build_wheel_cover(name, rim_r, width, side_sign, mat_cover, lod=0):
    """
    Build the two-piece molded carbon aerodynamic wheel cover (`WheelCover_XX`):
      1. Floating curved outer aero ring (`r = 0.155..0.2165`, `+0.875..+0.936*hw` front,
         `+0.848..+0.905*hw` rear) creating the real-world annular brake-heat extraction gap.
      2. Recessed central aero disc (`r = 0.032..0.215`, `+0.665*hw` central face stepping to
         `+0.747*hw` outer flange, closed back at `+0.597*hw` / `+0.508*hw` hub collar).
    Planar UV0 covers [0..1]x[0..1], centered at (0.5, 0.5), upright and non-mirrored
    on both left and right sides for livery decals/team logos.
    """
    hw = 0.5 * width
    n_circ = {0: 64, 1: 32, 2: 16}[lod]

    bm = bmesh.new()

    # --- Piece 1: Floating curved outer aero shroud ring (r = 0.155..0.2165) ---
    if lod == 0:
        ring_norm = [
            (0.905, 0.2160),
            (0.933, 0.2150),
            (0.936, 0.2050),
            (0.934, 0.1950),
            (0.928, 0.1850),
            (0.918, 0.1750),
            (0.904, 0.1650),
            (0.894, 0.1600),
            (0.878, 0.1555),
            # Smooth thin inner lip returning along rear of outer ring
            (0.850, 0.1560),
            (0.846, 0.1650),
            (0.849, 0.1750),
            (0.858, 0.1850),
            (0.872, 0.1950),
            (0.888, 0.2050),
            (0.905, 0.2160),
        ]
    elif lod == 1:
        ring_norm = [
            (0.905, 0.2160),
            (0.936, 0.2050),
            (0.918, 0.1750),
            (0.878, 0.1555),
            (0.848, 0.1650),
            (0.872, 0.1950),
            (0.905, 0.2160),
        ]
    else:
        ring_norm = [
            (0.935, 0.2150),
            (0.918, 0.1750),
            (0.878, 0.1555),
        ]
    _add_revolved_profile(
        bm, [(f * hw, r) for f, r in ring_norm], n_circ, side_sign,
        uv_mode='planar', uv_r_max=rim_r,
    )

    # --- Piece 2: Recessed central aero disc & outer mounting step (r = 0.032..0.215) ---
    if lod == 0:
        disc_norm = [
            (0.750, 0.2150),
            (0.747, 0.2050),
            (0.734, 0.1850),
            (0.665, 0.1800),
            (0.665, 0.1500),
            (0.665, 0.1000),
            (0.665, 0.0490),
            # Recessed center-lock nut pocket
            (0.650, 0.0400),
            (0.517, 0.0320),
            # Closed rear face of central disc
            (0.480, 0.0400),
            (0.597, 0.0550),
            (0.597, 0.1500),
            (0.597, 0.1950),
            (0.750, 0.2150),
        ]
    elif lod == 1:
        disc_norm = [
            (0.748, 0.2140),
            (0.734, 0.1850),
            (0.665, 0.1780),
            (0.665, 0.0490),
            (0.517, 0.0320),
            (0.597, 0.0550),
            (0.597, 0.1920),
            (0.748, 0.2140),
        ]
    else:
        disc_norm = [
            (0.745, 0.2120),
            (0.665, 0.1750),
            (0.665, 0.0480),
            (0.517, 0.0320),
        ]
    _add_revolved_profile(
        bm, [(f * hw, r) for f, r in disc_norm], n_circ, side_sign,
        uv_mode='planar', uv_r_max=rim_r,
    )

    # At LOD0, add 6 sleek aero mounting fasteners around the outer shroud ring
    if lod == 0:
        uv_layer = bm.loops.layers.uv.verify()
        for k in range(6):
            ang = 2.0 * math.pi * k / 6.0 + math.pi / 6.0
            r_b = 0.204
            x_b = 0.9365 * hw + 0.0008
            res = bmesh.ops.create_cone(
                bm, cap_ends=True, cap_tris=False, segments=8,
                radius1=0.0048, radius2=0.0036, depth=0.0018
            )
            verts_b = res['verts']
            rot_m = Matrix.Rotation(math.pi / 2.0 * side_sign, 4, 'Y')
            ctr_bl = _bl(side_sign * x_b, r_b * math.cos(ang), r_b * math.sin(ang))
            bmesh.ops.transform(bm, matrix=Matrix.Translation(ctr_bl) @ rot_m, verts=verts_b)
            vset = set(verts_b)
            for f in bm.faces:
                if f.verts[0] in vset:
                    f.smooth = True
                    for lp in f.loops:
                        co = lp.vert.co
                        ly = co.z
                        lz = -co.y
                        lp[uv_layer].uv = (
                            0.5 - side_sign * (lz / (2.0 * rim_r)),
                            0.5 + (ly / (2.0 * rim_r)),
                        )

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=38.0)
    return _new_obj(name, bm, mat_cover)


# ---------------------------------------------------------------------------
# 2. CENTER-LOCK WHEEL NUT (EXTERIOR — protruding 12-flute racing nut)
# ---------------------------------------------------------------------------
def build_wheel_nut(name, width, side_sign, mat_metal, lod=0):
    """
    Build the protruding 12-flute center-lock nut & safety retaining nose cone
    (`WheelNut_XX`). Fits snugly inside the wheel cover nut pocket (`+0.517*hw`)
    and protrudes cleanly to `+1.000*hw`. Completely capped (zero open pole).
    """
    hw = 0.5 * width
    n_flutes = 12
    n_circ = {0: 48, 1: 24, 2: 12}[lod]

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    # Profile stations: (x_frac, r_base, flute_amp) from inner flange to outer tip
    if lod <= 1:
        stations = [
            (0.515, 0.0320, 0.0000),
            (0.560, 0.0300, 0.0014),
            (0.618, 0.0258, 0.0022),
            (0.790, 0.0232, 0.0020),
            (0.925, 0.0200, 0.0016),
            (0.972, 0.0162, 0.0004),
            (0.992, 0.0125, 0.0000),
            (0.998, 0.0065, 0.0000),
        ]
    else:
        stations = [
            (0.515, 0.0315, 0.0000),
            (0.620, 0.0255, 0.0012),
            (0.965, 0.0165, 0.0008),
            (0.996, 0.0080, 0.0000),
        ]

    rings = []
    for i in range(n_circ):
        phi = 2.0 * math.pi * i / n_circ
        c_p = math.cos(phi)
        s_p = math.sin(phi)
        flute = math.cos(n_flutes * phi)
        ring = []
        for xf, rb, fa in stations:
            r = rb + fa * flute
            ring.append(bm.verts.new(_bl(side_sign * xf * hw, r * c_p, r * s_p)))
        rings.append(ring)

    # Outer nose center cap vertex (cleanly seals the tip at +1.000 * hw!)
    tip_v = bm.verts.new(_bl(side_sign * 1.000 * hw, 0.0, 0.0))

    n_st = len(stations)
    for i in range(n_circ):
        i_next = (i + 1) % n_circ
        r0 = rings[i]
        r1 = rings[i_next]
        u0 = i / n_circ
        u1 = (i + 1) / n_circ
        for j in range(n_st - 1):
            v0 = j / n_st
            v1 = (j + 1) / n_st
            if side_sign > 0:
                # As j increases, x increases (outboard) and r decreases:
                # normal = Cross(d/dphi, d/dj) = +X outward!
                vs = (r0[j], r1[j], r1[j + 1], r0[j + 1])
                uvs = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
            else:
                vs = (r0[j], r0[j + 1], r1[j + 1], r1[j])
                uvs = ((u0, v0), (u0, v1), (u1, v1), (u1, v0))
            f = bm.faces.new(vs)
            f.smooth = True
            for lp, uv in zip(f.loops, uvs):
                lp[uv_layer].uv = uv

        # Tip triangle fan cap
        if side_sign > 0:
            vs_cap = (r0[-1], r1[-1], tip_v)
        else:
            vs_cap = (r0[-1], tip_v, r1[-1])
        fc = bm.faces.new(vs_cap)
        fc.smooth = True
        for lp in fc.loops:
            lp[uv_layer].uv = (0.5, 0.98)

    _set_smooth(bm, sharp_angle_deg=35.0)
    return _new_obj(name, bm, mat_metal)


# ---------------------------------------------------------------------------
# 3. FORGED 5-TWIN-Y MAGNESIUM RIM (INTERIOR — deep barrel + smooth spokes)
# ---------------------------------------------------------------------------
def build_rim(name, rim_r, width, side_sign, mat_rim, lod=0):
    """
    Build the 18-inch forged magnesium racing rim (`Rim_XX`):
      - Full-depth inner & outer rim barrel (`r_outer = 0.228` bead flanges,
        `r_inner = 0.2195` deep hollow barrel clearing the carbon brake drum at r=0.216)
      - Smooth seamless 5-twin-Y sculpted spoke spider (10 spokes curving cleanly
        from hub bell to outer barrel rim with zero joint steps).
    """
    hw = 0.5 * width
    n_circ = {0: 72, 1: 32, 2: 14}[lod]
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    # --- A) Full-depth forged rim barrel (closed hollow ring profile) ---
    # Profile traverses outer bead -> outer barrel -> inner barrel -> inner bead -> inner bore -> outer bore
    # Outward normals everywhere!
    if lod == 0:
        barrel_prof = [
            # Outer tyre bead flange & recessed cover-to-bead channel (matches r=0.220 groove at +0.860*hw!)
            (0.935 * hw, rim_r - 0.0004),
            (0.915 * hw, rim_r - 0.0012),
            (0.860 * hw, 0.2215),
            (0.860 * hw, 0.2170),
            # Drop-center well
            (0.450 * hw, rim_r - 0.0090),
            (-0.450 * hw, rim_r - 0.0090),
            (-0.850 * hw, rim_r - 0.0065),
            (-0.885 * hw, rim_r - 0.0015),
            (-0.915 * hw, rim_r - 0.0015),
            # Inner lip face -> return along inner barrel bore (r = 0.2215, clears carbon brake drum r=0.2195!)
            (-0.915 * hw, 0.2215),
            (-0.840 * hw, 0.2215),
            (0.000 * hw, 0.2215),
            (0.820 * hw, 0.2215),
            (0.860 * hw, 0.2215),
            (0.935 * hw, rim_r - 0.0004),
        ]
    elif lod == 1:
        barrel_prof = [
            (0.935 * hw, rim_r - 0.0006),
            (0.860 * hw, 0.2210),
            (0.450 * hw, rim_r - 0.0085),
            (-0.450 * hw, rim_r - 0.0085),
            (-0.915 * hw, rim_r - 0.0015),
            (-0.915 * hw, 0.2215),
            (0.860 * hw, 0.2215),
            (0.935 * hw, rim_r - 0.0006),
        ]
    else:
        barrel_prof = [
            (0.935 * hw, rim_r - 0.0008),
            (-0.915 * hw, rim_r - 0.0015),
            (-0.915 * hw, 0.2215),
            (0.860 * hw, 0.2215),
            (0.935 * hw, rim_r - 0.0008),
        ]

    # Notice: as j goes outer->inner on the outer barrel, x DECREASES (-dx),
    # so Cross(d/dphi, d/dj) = (0,-1,0) x (-1,0,0) = (0,0,-1) = INWARD!
    # Therefore flip_normal=True gives radially OUTWARD on outer barrel and radially INWARD on inner bore!
    _add_revolved_profile(bm, barrel_prof, n_circ, side_sign, uv_mode='cyl', flip_normal=True)

    # --- B) Central forged hub bell (recessed cleanly behind wheel cover backing shell) ---
    hub_prof = [
        (0.455 * hw, 0.0320),
        (0.470 * hw, 0.0440),
        (0.490 * hw, 0.0640),
        (0.440 * hw, 0.0680),
        (0.360 * hw, 0.0600),
        (0.360 * hw, 0.0320),
        (0.455 * hw, 0.0320),
    ]
    _add_revolved_profile(bm, hub_prof, max(20, n_circ // 2), side_sign, uv_mode='planar',
                          uv_r_max=rim_r, flip_normal=True)

    # --- C) Smooth seamless 5-twin-Y forged spokes (10 individual sculpted curved beams) ---
    if lod <= 1:
        n_pairs = 5
        n_seg = 10 if lod == 0 else 5
        # Cross-section shape of each forged spoke (8-pt chamfered I-beam profile at LOD0, 4-pt at LOD1)
        if lod == 0:
            sec_base = [
                (-1.00, 0.65), (-0.72, 1.00), (0.72, 1.00), (1.00, 0.65),
                (0.88, -0.70), (0.55, -1.00), (-0.55, -1.00), (-0.88, -0.70),
            ]
        else:
            sec_base = [(-0.90, 0.85), (0.90, 0.85), (0.75, -0.85), (-0.75, -0.85)]
        n_sec = len(sec_base)

        for pair_i in range(n_pairs):
            base_ang = 2.0 * math.pi * pair_i / n_pairs
            for branch in (-1.0, 1.0):
                # Smoothly curve from shared twin-root near hub (delta_ang ~ +/-6.2 deg)
                # fanning out smoothly in a concave Y-curve to outer rim (delta_ang ~ +/-20.4 deg)!
                spoke_rings = []
                for s_i in range(n_seg + 1):
                    t = s_i / n_seg  # 0 at hub -> 1 at rim barrel
                    r = 0.056 + t * (0.2220 - 0.056)
                    # Smooth S-curve angular fan (zero kink, seamless Y-branch!)
                    ang_off = branch * math.radians(6.2 + 14.2 * (t ** 1.35))
                    ang = base_ang + ang_off

                    # Concave dish sweep from hub (+0.455*hw) peaking at +0.505*hw mid-spoke
                    # and locking into the barrel bore (+0.420*hw) — ~15 mm clear behind wheel cover!
                    x_ctr = hw * (0.455 + 0.055 * t - 0.090 * (t ** 3.0))

                    # Tapered forged spoke half-width & axial depth
                    half_w = 0.0085 * (1.0 - 0.28 * t + 0.16 * (t ** 3))
                    half_d = 0.0090 * (1.0 - 0.28 * t)

                    # Local basis on wheel plane: radial u_r, tangential u_t, axial u_x
                    c_a, s_a = math.cos(ang), math.sin(ang)
                    ring_v = []
                    for st, sx_off in sec_base:
                        # Tangential offset st * half_w, axial offset sx_off * half_d
                        ly = r * c_a - (st * half_w) * s_a
                        lz = r * s_a + (st * half_w) * c_a
                        lx = side_sign * (x_ctr + sx_off * half_d)
                        ring_v.append(bm.verts.new(_bl(lx, ly, lz)))
                    spoke_rings.append(ring_v)

                # Stitch spoke tube quads with outward normals on both sides
                for s_i in range(n_seg):
                    r0 = spoke_rings[s_i]
                    r1 = spoke_rings[s_i + 1]
                    for k in range(n_sec):
                        kn = (k + 1) % n_sec
                        if side_sign > 0:
                            vs = (r0[k], r0[kn], r1[kn], r1[k])
                        else:
                            vs = (r0[k], r1[k], r1[kn], r0[kn])
                        f = bm.faces.new(vs)
                        f.smooth = True
                        for lp in f.loops:
                            co = lp.vert.co
                            lp[uv_layer].uv = (
                                0.5 - side_sign * (-co.y / (2.0 * rim_r)),
                                0.5 + (co.z / (2.0 * rim_r)),
                            )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=42.0)
    return _new_obj(name, bm, mat_rim)


# ---------------------------------------------------------------------------
# 4. VENTED CARBON-CARBON BRAKE DISC (INTERIOR — 3D edge vanes + polar UV0)
# ---------------------------------------------------------------------------
def build_brake_disc(name, width, side_sign, mat_disc, is_front=True, lod=0):
    """
    Build the carbon-carbon brake rotor (`BrakeDisc_XX`):
      - Outer diameter 328 mm (r_out = 0.164 m) front, 316 mm (r_out = 0.158 m) rear
      - Inner rotor radius r_in = 0.104 m, thickness 32 mm (front) / 28 mm (rear)
      - 3D recessed perimeter radial cooling vanes at LOD0
      - Clean polar UV0 mapping onto `brake_disc_*.png` (cross-drilled holes & wear rings).
    """
    hw = 0.5 * width
    r_out = 0.164 if is_front else 0.158
    r_in = 0.104
    thick = 0.032 if is_front else 0.028
    # Sit centered inside the carbon brake drum
    x_ctr = -0.18 * hw if is_front else -0.22 * hw
    x_o = x_ctr + 0.5 * thick
    x_i = x_ctr - 0.5 * thick
    bev = 0.0022

    n_circ = {0: 64, 1: 32, 2: 12}[lod]
    bm = bmesh.new()

    # Main rotor annulus (outer cheek -> beveled rim -> inner cheek -> inner bore)
    if lod <= 1:
        prof = [
            (x_i + bev, r_in),
            (x_o - bev, r_in),
            (x_o, r_in + bev),
            (x_o, r_out - bev),
            (x_o - bev, r_out),
            (x_i + bev, r_out),
            (x_i, r_out - bev),
            (x_i, r_in + bev),
            (x_i + bev, r_in),
        ]
    else:
        prof = [(x_i, r_in), (x_o, r_in), (x_o, r_out), (x_i, r_out), (x_i, r_in)]
    _add_revolved_profile(bm, prof, n_circ, side_sign, uv_mode='polar_disc',
                          uv_r_max=r_out * 1.04, flip_normal=True)

    # At LOD0, add 32 real 3D recessed perimeter radial cooling vane fins around the disc edge!
    if lod == 0:
        uv_layer = bm.loops.layers.uv.verify()
        n_vanes = 32
        vane_w = 0.0045
        vane_d = 0.0055
        vane_t = thick * 0.52
        for k in range(n_vanes):
            ang = 2.0 * math.pi * k / n_vanes
            c_a, s_a = math.cos(ang), math.sin(ang)
            r_v = r_out - 0.0020
            res = bmesh.ops.create_cube(bm, size=1.0)
            verts_v = res['verts']
            # Scale box: X=vane_t (axial), Y=vane_w (tangential), Z=vane_d (radial)
            S = Matrix.Diagonal((vane_t, vane_w, vane_d, 1.0))
            # Rotate around Blender X axis by -ang so Z points along radial (cos a, sin a)
            R = Matrix.Rotation(-ang, 4, 'X')
            T = Matrix.Translation(_bl(side_sign * x_ctr, r_v * c_a, r_v * s_a))
            bmesh.ops.transform(bm, matrix=T @ R @ S, verts=verts_v)
            vset = set(verts_v)
            for f in bm.faces:
                if f.verts[0] in vset:
                    f.smooth = False
                    for lp in f.loops:
                        lp[uv_layer].uv = (0.04, 0.04)  # dark carbon edge area

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=35.0)
    return _new_obj(name, bm, mat_disc)


# ---------------------------------------------------------------------------
# 5. TITANIUM FLOATING BRAKE BELL (INTERIOR — machined top-hat + 10 bobbins)
# ---------------------------------------------------------------------------
def build_brake_bell(name, width, side_sign, mat_ti, is_front=True, lod=0):
    """Build machined titanium brake bell + floating drive bobbins (`BrakeBell_XX`)."""
    hw = 0.5 * width
    x_disc = -0.18 * hw if is_front else -0.22 * hw
    x_hub = 0.42 * hw

    n_circ = {0: 40, 1: 20, 2: 8}[lod]
    bm = bmesh.new()

    # Stepped top-hat bell linking disc inner drive spline (r=0.106) to hub flange (r=0.056)
    if lod <= 1:
        prof = [
            (x_disc - 0.014, 0.098),
            (x_disc - 0.014, 0.112),
            (x_disc + 0.014, 0.112),
            (x_disc + 0.016, 0.102),
            (x_disc + 0.028, 0.090),
            (x_hub - 0.008, 0.072),
            (x_hub + 0.002, 0.068),
            (x_hub + 0.002, 0.044),
            (x_hub - 0.014, 0.044),
            (x_disc + 0.012, 0.076),
            (x_disc - 0.014, 0.098),
        ]
    else:
        prof = [
            (x_disc, 0.108),
            (x_hub, 0.068),
            (x_hub, 0.044),
            (x_disc, 0.080),
            (x_disc, 0.108),
        ]
    _add_revolved_profile(bm, prof, n_circ, side_sign, uv_mode='planar', uv_r_max=0.12, flip_normal=True)

    # 10 CNC floating drive bobbins around r = 0.105 at LOD0
    if lod == 0:
        uv_layer = bm.loops.layers.uv.verify()
        for k in range(10):
            ang = 2.0 * math.pi * k / 10.0
            r_b = 0.106
            res = bmesh.ops.create_cone(
                bm, cap_ends=True, cap_tris=False, segments=10,
                radius1=0.0068, radius2=0.0068, depth=0.036
            )
            verts_b = res['verts']
            rot_m = Matrix.Rotation(math.pi / 2.0, 4, 'Y')
            ctr_bl = _bl(side_sign * (x_disc + 0.001), r_b * math.cos(ang), r_b * math.sin(ang))
            bmesh.ops.transform(bm, matrix=Matrix.Translation(ctr_bl) @ rot_m, verts=verts_b)
            vset = set(verts_b)
            for f in bm.faces:
                if f.verts[0] in vset:
                    f.smooth = True
                    for lp in f.loops:
                        lp[uv_layer].uv = (0.5, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=38.0)
    return _new_obj(name, bm, mat_ti)


# ---------------------------------------------------------------------------
# 6. 6-PISTON MONOBLOC RACING CALIPER (INTERIOR, non-spinning under Wheel_XX)
# ---------------------------------------------------------------------------
def build_caliper(name, width, side_sign, mat_caliper, is_front=True, lod=0):
    """
    Build authentic low-mounted 6-piston monobloc F1 brake caliper (`Caliper_XX`).
    Mounted low at the front-bottom quadrant (phi = 110..172 deg from top +Y
    toward forward +Z -> low center of gravity, clear of upright & brake drum!).
    """
    hw = 0.5 * width
    r_disc = 0.164 if is_front else 0.158
    x_disc = -0.18 * hw if is_front else -0.22 * hw
    thick_d = 0.032 if is_front else 0.028

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    # Swept C-shaped wrap-around monobloc caliper body hugging the disc arc
    # Arc angles (phi = 0 top +Y, pi/2 forward +Z, pi bottom -Y):
    # Mount low-forward: phi in [115 deg, 175 deg]
    phi0 = math.radians(114.0)
    phi1 = math.radians(176.0)
    n_arc = {0: 14, 1: 8, 2: 5}[lod]

    # C-section around rotor (x_rel relative to x_disc, r):
    # Inner piston housing, outer bridge arch over disc outer edge, outer piston housing
    r_in = r_disc - 0.050
    r_ov = r_disc + 0.024  # stays well inside brake drum r=0.216!
    r_clr = r_disc + 0.004
    x_clr = 0.5 * thick_d + 0.003
    x_outer_h = x_clr + 0.026
    x_inner_h = -(x_clr + 0.026)

    # Closed C-cross-section (12 pts, smooth beveled racing monobloc profile)
    c_prof = [
        (x_inner_h + 0.005, r_in),
        (x_inner_h, r_in + 0.008),
        (x_inner_h, r_ov - 0.008),
        (x_inner_h + 0.010, r_ov),
        (x_outer_h - 0.010, r_ov),
        (x_outer_h, r_ov - 0.008),
        (x_outer_h, r_in + 0.008),
        (x_outer_h - 0.005, r_in),
        (x_clr, r_in),
        (x_clr, r_clr),
        (-x_clr, r_clr),
        (-x_clr, r_in),
    ]
    n_c = len(c_prof)

    rings = []
    for i in range(n_arc + 1):
        t = i / n_arc
        phi = phi0 + t * (phi1 - phi0)
        c_p, s_p = math.cos(phi), math.sin(phi)
        # Taper slightly at the leading/trailing ends for authentic sculpted monobloc look
        end_taper = 1.0 - 0.14 * ((2.0 * t - 1.0) ** 4)
        ring = []
        for xr, rr in c_prof:
            # Slightly sculpt outer radius & axial thickness at ends
            r_eff = r_in + (rr - r_in) * (0.94 + 0.06 * end_taper)
            x_eff = x_disc + xr * end_taper
            ring.append(bm.verts.new(_bl(side_sign * x_eff, r_eff * c_p, r_eff * s_p)))
        rings.append(ring)

    for i in range(n_arc):
        r0 = rings[i]
        r1 = rings[i + 1]
        for k in range(n_c):
            kn = (k + 1) % n_c
            f = bm.faces.new((r0[k], r1[k], r1[kn], r0[kn]))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (i / n_arc, k / n_c)

    # Cap both arc ends cleanly
    f_start = bm.faces.new(rings[0][::-1])
    f_end = bm.faces.new(rings[-1])
    for fc in (f_start, f_end):
        fc.smooth = False
        for lp in fc.loops:
            lp[uv_layer].uv = (0.5, 0.5)

    # At LOD0, add 3 pairs of machined piston caps + bridge cooling ribs!
    if lod == 0:
        for p_idx in range(3):
            tp = 0.20 + 0.30 * p_idx
            phi = phi0 + tp * (phi1 - phi0)
            c_p, s_p = math.cos(phi), math.sin(phi)
            r_p = r_disc - 0.025
            for sgn_x in (-1.0, 1.0):
                res = bmesh.ops.create_cone(
                    bm, cap_ends=True, cap_tris=False, segments=12,
                    radius1=0.0115, radius2=0.0102, depth=0.008
                )
                verts_p = res['verts']
                rot_m = Matrix.Rotation(math.pi / 2.0, 4, 'Y')
                xp = x_disc + sgn_x * (x_outer_h + 0.002)
                ctr = _bl(side_sign * xp, r_p * c_p, r_p * s_p)
                bmesh.ops.transform(bm, matrix=Matrix.Translation(ctr) @ rot_m, verts=verts_p)
                vset = set(verts_p)
                for f in bm.faces:
                    if f.verts[0] in vset:
                        f.smooth = True
                        for lp in f.loops:
                            lp[uv_layer].uv = (0.5, 0.5)

        # 5 machined bridge cooling fins across the outer spine
        for f_idx in range(5):
            tf = 0.14 + 0.18 * f_idx
            phi = phi0 + tf * (phi1 - phi0)
            c_p, s_p = math.cos(phi), math.sin(phi)
            res = bmesh.ops.create_cube(bm, size=1.0)
            verts_f = res['verts']
            S = Matrix.Diagonal((x_outer_h - x_inner_h - 0.010, 0.0045, 0.009, 1.0))
            R = Matrix.Rotation(-phi, 4, 'X')
            T = Matrix.Translation(_bl(side_sign * x_disc, (r_ov + 0.003) * c_p, (r_ov + 0.003) * s_p))
            bmesh.ops.transform(bm, matrix=T @ R @ S, verts=verts_f)
            vset = set(verts_f)
            for f in bm.faces:
                if f.verts[0] in vset:
                    f.smooth = False
                    for lp in f.loops:
                        lp[uv_layer].uv = (0.5, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=35.0)
    return _new_obj(name, bm, mat_caliper)


# ---------------------------------------------------------------------------
# 7. CARBON BRAKE DRUM + COOLING SCOOP / REAR WINGLETS (EXTERIOR, under Wheel_XX)
# ---------------------------------------------------------------------------
def _add_lofted_tube(bm, sections_pts, cap_start=True, cap_end=True, uv_layer=None):
    """
    Loft a closed loop of car-frame points [(lx, ly, lz), ...] along a sequence of stations.
    Returns list of newly created faces.
    """
    if uv_layer is None:
        uv_layer = bm.loops.layers.uv.verify()
    rings = []
    for sec in sections_pts:
        rings.append([bm.verts.new(_bl(p[0], p[1], p[2])) for p in sec])
    n_st = len(rings)
    n_p = len(rings[0])
    new_faces = []
    for i in range(n_st - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for k in range(n_p):
            kn = (k + 1) % n_p
            f = bm.faces.new((r0[k], r1[k], r1[kn], r0[kn]))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (i / max(n_st - 1, 1), k / n_p)
            new_faces.append(f)
    if cap_start:
        fs = bm.faces.new(rings[0][::-1])
        fs.smooth = False
        for lp in fs.loops:
            lp[uv_layer].uv = (0.0, 0.5)
        new_faces.append(fs)
    if cap_end:
        fe = bm.faces.new(rings[-1])
        fe.smooth = False
        for lp in fe.loops:
            lp[uv_layer].uv = (1.0, 0.5)
        new_faces.append(fe)
    return new_faces


def build_brake_duct(name, width, side_sign, mat_carbon, is_front=True, lod=0):
    """
    Build the carbon brake drum enclosure, front twin-inlet cooling scoop,
    and rear brake-duct aero winglet cascade (`BrakeDuct_XX`).
    Fitted directly to the measured inner wheel drum & inboard aero envelope:
      Front drum: r = 0.2195 m (3 mm thin carbon shell), x_in = -0.1625 (|x_car| = 0.601 m), x_out = +0.080
                  + forward cooling scoop at x_local -0.205..-0.1625, y_local +0.006..+0.125, z_local +0.020..+0.171
      Rear drum:  r = 0.2195 m (3 mm thin carbon shell), x_in = -0.2022 (|x_car| = 0.5255 m), x_out = +0.095
                  + rear inboard curved fence, diagonal 3-winglet cascade & lower wheel-wake floor winglet.
    """
    n_circ = {0: 56, 1: 24, 2: 12}[lod]
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    r_drum = 0.2195
    r_inner = 0.2165  # authentic 3.0 mm carbon layup wall thickness
    if is_front:
        x_in = -0.1625   # |x_car| = 0.7635 - 0.1625 = 0.6010 m (exact inboard backing plate!)
        x_out = 0.0800   # |x_car| = 0.7635 + 0.0800 = 0.8435 m
    else:
        x_in = -0.2022   # |x_car| = 0.7277 - 0.2022 = 0.5255 m (exact inboard backing plate!)
        x_out = 0.0950   # |x_car| = 0.7277 + 0.0950 = 0.8227 m

    # --- A) Full-depth thin-walled carbon brake drum barrel (with outboard brake-viewing aperture!) ---
    if lod <= 1:
        drum_prof = [
            (x_in, 0.055),
            (x_in, r_drum - 0.003),
            (x_in + 0.003, r_drum),
            (x_out - 0.003, r_drum),
            (x_out, r_drum - 0.002),
            (x_out, 0.198),
            (x_out - 0.003, 0.198),
            (x_out - 0.003, r_inner),
            (x_in + 0.003, r_inner),
            (x_in + 0.003, 0.055),
            (x_in, 0.055),
        ]
    else:
        drum_prof = [
            (x_in, 0.055),
            (x_in, r_drum),
            (x_out, r_drum),
            (x_out, 0.198),
            (x_in + 0.004, 0.198),
            (x_in, 0.055),
        ]
    _add_revolved_profile(bm, drum_prof, n_circ, side_sign, uv_mode='cyl', flip_normal=False)

    # --- B) Front sculpted carbon twin-inlet brake cooling scoop ---
    if is_front and lod <= 1:
        # Sweeps cleanly from forward open intake mouth (z_local = +0.171, z_car = +1.926)
        # flush into the exact inboard drum backing plate (x_local = -0.1625, x_car = 0.601)!
        def rect_loop(xc, yc, zc, wx, wy, r_chamf=0.007):
            hwx, hwy = 0.5 * wx, 0.5 * wy
            c = min(r_chamf, hwx * 0.4, hwy * 0.4)
            pts2d = [
                (-hwx + c, -hwy), (hwx - c, -hwy),
                (hwx, -hwy + c), (hwx, hwy - c),
                (hwx - c, hwy), (-hwx + c, hwy),
                (-hwx, hwy - c), (-hwx, -hwy + c),
            ]
            return [(side_sign * (xc + px), yc + py, zc) for px, py in pts2d]

        scoop_secs = [
            rect_loop(-0.202, 0.067, 0.172, 0.072, 0.090, 0.009),  # forward intake mouth (x_car 0.526..0.598, y_car 0.381..0.471)
            rect_loop(-0.198, 0.065, 0.130, 0.068, 0.092, 0.009),  # main scoop throat
            rect_loop(-0.188, 0.061, 0.075, 0.052, 0.090, 0.008),  # curving into inboard drum
            rect_loop(-0.172, 0.056, 0.020, 0.024, 0.084, 0.006),  # flush into x_local = -0.1625 backing plate
        ]
        _add_lofted_tube(bm, scoop_secs, cap_start=True, cap_end=True, uv_layer=uv_layer)

        # Horizontal internal intake splitter vane inside the front scoop mouth (LOD0)
        if lod == 0:
            res = bmesh.ops.create_cube(bm, size=1.0)
            verts_s = res['verts']
            S = Matrix.Diagonal((0.066, 0.036, 0.004, 1.0))
            T = Matrix.Translation(_bl(side_sign * (-0.202), 0.067, 0.156))
            bmesh.ops.transform(bm, matrix=T @ S, verts=verts_s)

    # --- C) Rear brake-duct vertical endplate fence + diagonal stacked curved aero winglet cascade ---
    if (not is_front) and lod <= 1:
        def rect_loop(xc, yc, zc, wx, wy, r_chamf=0.004):
            hwx, hwy = 0.5 * wx, 0.5 * wy
            c = min(r_chamf, hwx * 0.4, hwy * 0.4)
            pts2d = [
                (-hwx + c, -hwy), (hwx - c, -hwy),
                (hwx, -hwy + c), (hwx, hwy - c),
                (hwx - c, hwy), (-hwx + c, hwy),
                (-hwx, hwy - c), (-hwx, -hwy + c),
            ]
            return [(side_sign * (xc + px), yc + py, zc) for px, py in pts2d]

        # 1. Curved vertical carbon inboard endplate fence hugging rear-lower drum perimeter
        # Exact measured slab: x_local -0.214..-0.202 (x_car 0.514..0.525), sweeping diagonally behind drum
        fence_secs = [
            rect_loop(-0.207, -0.132, -0.155, 0.006, 0.085, 0.002),
            rect_loop(-0.209, -0.108, -0.210, 0.006, 0.112, 0.002),
            rect_loop(-0.211, -0.075, -0.265, 0.006, 0.112, 0.002),
            rect_loop(-0.212, -0.045, -0.310, 0.005, 0.080, 0.002),
        ]
        _add_lofted_tube(bm, fence_secs, cap_start=True, cap_end=True, uv_layer=uv_layer)

        # 2. Diagonal stacked curved horizontal aero winglets projecting inboard from fence (x_car 0.445..0.520)
        if lod == 0:
            winglet_specs = [
                # (y_local, z_front, z_rear, span_x) matching exact measured diagonal staircase
                (-0.025, -0.260, -0.325, 0.072),
                (-0.068, -0.195, -0.305, 0.076),
                (-0.118, -0.145, -0.255, 0.078),
            ]
        else:
            winglet_specs = [
                (-0.045, -0.220, -0.315, 0.074),
                (-0.115, -0.145, -0.255, 0.076),
            ]

        for wy_ctr, z_f0, z_r0, span_x in winglet_specs:
            w_secs = []
            for k in range(5):
                t = k / 4.0  # 0 at fence (-0.207) -> 1 at inboard tip
                x_w = -0.207 - span_x * t
                y_w = wy_ctr - 0.004 * t
                z_front = z_f0 - 0.008 * t
                z_rear = z_r0
                chord = z_front - z_rear
                thk = 0.0060 * (1.0 - 0.22 * t)
                sec = [
                    (side_sign * x_w, y_w, z_front),
                    (side_sign * x_w, y_w + 0.55 * thk, z_front - 0.28 * chord),
                    (side_sign * x_w, y_w + 0.45 * thk, z_front - 0.68 * chord),
                    (side_sign * x_w, y_w + 0.14 * thk, z_rear),
                    (side_sign * x_w, y_w - 0.14 * thk, z_rear),
                    (side_sign * x_w, y_w - 0.45 * thk, z_front - 0.68 * chord),
                    (side_sign * x_w, y_w - 0.55 * thk, z_front - 0.28 * chord),
                ]
                w_secs.append(sec)
            _add_lofted_tube(bm, w_secs, cap_start=True, cap_end=True, uv_layer=uv_layer)

        # 3. Sleek lower-inboard rear wheel-wake floor winglet (y_car ~ 0.180, z_car -1.89..-1.53)
        wake_secs = []
        for k in range(5):
            t = k / 4.0
            x_w = -0.207 - 0.075 * t
            y_w = -0.178 + 0.004 * t
            z_f = 0.105 - 0.015 * t
            z_r = -0.235 - 0.010 * t
            chord = z_f - z_r
            thk = 0.0090 * (1.0 - 0.20 * t)
            sec = [
                (side_sign * x_w, y_w, z_f),
                (side_sign * x_w, y_w + 0.50 * thk, z_f - 0.30 * chord),
                (side_sign * x_w, y_w + 0.45 * thk, z_f - 0.70 * chord),
                (side_sign * x_w, y_w + 0.15 * thk, z_r),
                (side_sign * x_w, y_w - 0.15 * thk, z_r),
                (side_sign * x_w, y_w - 0.45 * thk, z_f - 0.70 * chord),
                (side_sign * x_w, y_w - 0.50 * thk, z_f - 0.30 * chord),
            ]
            wake_secs.append(sec)
        _add_lofted_tube(bm, wake_secs, cap_start=True, cap_end=True, uv_layer=uv_layer)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=38.0)
    return _new_obj(name, bm, mat_carbon)


# ---------------------------------------------------------------------------
# 8. CNC WHEEL UPRIGHT CARRIER (INTERIOR, non-spinning under Wheel_XX)
# ---------------------------------------------------------------------------
def build_upright(name, width, side_sign, mat_metal, is_front=True, lod=0):
    """
    Build the CNC-machined titanium/aluminium wheel upright (`Upright_XX`) tucked
    inside the brake drum backing plate, providing structural pickup bosses for
    the upper wishbone, lower wishbone, pushrod/pullrod, and track rod/toe link.
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()

    x_up = -0.150 if is_front else -0.205  # tucked cleanly just outboard of drum backing wall

    # Central axle bearing housing cylinder
    n_seg = {0: 24, 1: 14, 2: 8}[lod]
    res = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=n_seg,
        radius1=0.056, radius2=0.050, depth=0.044
    )
    rot_m = Matrix.Rotation(math.pi / 2.0, 4, 'Y')
    bmesh.ops.transform(bm, matrix=Matrix.Translation(_bl(side_sign * x_up, 0.0, 0.0)) @ rot_m, verts=res['verts'])

    if lod <= 1:
        # Upper wishbone upright tower (reaches cleanly up to y_local ~ +0.152 m!)
        # Lower wishbone pickup lug (reaches down to y_local ~ -0.038 m!)
        # Front track-rod steering arm lug (reaches forward to z_local ~ +0.120 m!)
        lugs = [
            # (xc, yc, zc, sx, sy_car, sz_car)
            (x_up - 0.004, 0.085, 0.025, 0.024, 0.140, 0.044),    # upper wishbone clevis tower
            (x_up - 0.004, -0.035, 0.008, 0.026, 0.068, 0.048),   # lower wishbone clevis block
        ]
        if is_front:
            lugs.append((x_up - 0.006, -0.018, 0.092, 0.020, 0.028, 0.072))  # front steering arm lug
        else:
            lugs.append((x_up - 0.006, -0.115, -0.075, 0.022, 0.095, 0.045))  # rear lower toe-link lug

        for xc, yc, zc, sx_l, sy_l, sz_l in lugs:
            res_l = bmesh.ops.create_cube(bm, size=1.0)
            # In Blender coords: X=sx_l, Y=sz_l (car Z), Z=sy_l (car Y)
            S = Matrix.Diagonal((sx_l, sz_l, sy_l, 1.0))
            T = Matrix.Translation(_bl(side_sign * xc, yc, zc))
            bmesh.ops.transform(bm, matrix=T @ S, verts=res_l['verts'])

    for f in bm.faces:
        f.smooth = True
        for lp in f.loops:
            lp[uv_layer].uv = (0.5, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _set_smooth(bm, sharp_angle_deg=38.0)
    return _new_obj(name, bm, mat_metal)
