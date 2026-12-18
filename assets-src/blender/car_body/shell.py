"""Hero painted bodywork (Body_shell), exposed carbon intake internals/louvres (Body_floor),
and deep recessed dark intake/cooling ducts (Body_ducts).

M2 Class-A quad subdivision architecture in the car frame (+X left, +Y up, +Z forward):
  1. Blunt, structural 2026 nose & continuous-top-line monocoque with real 2 mm recessed
     nose-joint shut-line groove (z = 1.88) and rolled O-grid cockpit opening.
  2. Unified single-surface Engine Cover + integrated compact triangular Roll-Hoop Intake
     (0.165 m wide x 0.132 m tall, thin rolled lip, exposed carbon inner splitter, zero neck!)
     tapering smoothly to the rear cannon shroud (z = -1.90) with tight coke-bottle waist
     and a long thin (12 mm) dorsal shark fin ending at z = -1.76.
  3. Separate sculpted Overbite Letterbox Sidepods (0.30 m x 0.085 m recessed horizontal
     letterbox under a flat forward-reaching upper visor, zero horn scoops), deep undercut,
     broad livery-friendly flanks, and one clean monotonic downwash ramp down to the floor
     near z = -1.34.
  4. Surface-conformal bevelled carbon cooling louvre cassettes along the upper engine cover.
"""
import math
import bmesh
from mathutils import Vector
import f1
from geom import (
    Curve1D, clamp, lerp, smoothstep, smootherstep, linspace,
    add_vert_car, loft_grid, mirror_bmesh_x, get_crease_layer,
    add_extruded_plate,
)


# ---------------------------------------------------------------------------
# 1. Master analytical curves — Blunt Structural Nose & Continuous Chassis
# ---------------------------------------------------------------------------

MONO_Y_TOP = Curve1D([
    (-0.24, 0.712),
    (-0.10, 0.705),   # SPEC cockpit_opening rim_y_rear
    (0.80,  0.654),   # SPEC cockpit_opening rim_y_front
    (0.82,  0.668),   # SPEC dash_top
    (1.01,  0.645),   # SPEC halo pillar_foot
    (1.25,  0.628),   # single smooth continuous top line — zero kink ahead of sidepod!
    (1.50,  0.598),
    (1.75,  0.556),   # front bulkhead (~0.56 at z=1.75)
    (1.95,  0.500),   # SPEC nose_cam (0, 0.50, 1.95)
    (2.25,  0.432),   # nearly straight gentle descent toward blunt tip
    (2.55,  0.368),
    (2.78,  0.322),
    (2.90,  0.302),   # full structural nose depth (~0.118 m tall near tip!)
    (2.955, 0.289),
    (2.985, 0.274),
    (3.000, 0.252),   # blunt rounded tip centre y ~ 0.252 at z = 3.00!
])

MONO_Y_BOT = Curve1D([
    (-0.24, 0.048),
    (0.00,  0.046),
    (0.85,  0.040),   # meets front floor tray seamlessly
    (1.12,  0.042),   # meets front bib rear seamlessly
    (1.28,  0.128),   # clean upward keel transition behind front axle
    (1.46,  0.194),
    (1.70,  0.214),   # front axle keel height
    (2.00,  0.210),   # nearly flat / very slightly convex underside (>= 0.184 m above ground!)
    (2.35,  0.200),
    (2.65,  0.190),
    (2.86,  0.184),   # clean pylon mating flat (0.184..0.200 across z=2.38..2.94)
    (2.945, 0.186),
    (2.982, 0.204),
    (3.000, 0.236),
])

MONO_W_MID = Curve1D([
    (-0.24, 0.296),   # matches engine cover shoulder seamlessly
    (-0.10, 0.298),   # frames halo rear mount (+-0.268) cleanly
    (0.30,  0.298),
    (0.80,  0.285),
    (1.10,  0.262),
    (1.40,  0.234),
    (1.68,  0.208),   # smooth chassis width (~0.42 m) tapering linearly with zero pinch
    (1.95,  0.182),
    (2.30,  0.150),
    (2.62,  0.120),
    (2.86,  0.094),
    (2.945, 0.080),   # blunt rounded nose: 0.160 m wide!
    (2.982, 0.064),
    (3.000, 0.038),
])

MONO_W_TOP = Curve1D([
    (-0.24, 0.280),
    (-0.115, 0.286),
    (0.25,  0.288),
    (0.80,  0.272),
    (1.10,  0.248),
    (1.40,  0.220),
    (1.68,  0.194),
    (1.95,  0.168),
    (2.30,  0.138),
    (2.62,  0.110),
    (2.86,  0.086),
    (2.945, 0.072),
    (2.982, 0.056),
    (3.000, 0.032),
])

MONO_W_BOT = Curve1D([
    (-0.24, 0.252),
    (0.25,  0.254),
    (0.85,  0.242),
    (1.12,  0.206),
    (1.32,  0.175),
    (1.65,  0.164),
    (2.00,  0.146),
    (2.38,  0.122),
    (2.70,  0.098),
    (2.90,  0.078),
    (2.955, 0.068),
    (2.985, 0.052),
    (3.000, 0.030),
])


def floor_ref_y(z):
    """Reference plane height (linear rake from SPEC floor_y_front to floor_y_rear)."""
    S = f1.SPEC
    t = clamp((1.30 - z) / (1.30 - (-1.30)), 0.0, 1.0)
    return lerp(S['floor_y_front'], S['floor_y_rear'], t)


def mono_top_surface_pt(z, u_frac):
    """Exact point on the monocoque/nose upper deck for u_frac in [-1, 1] (+1 = left shoulder)."""
    yt = MONO_Y_TOP(z)
    yb = MONO_Y_BOT(z)
    wt = MONO_W_TOP(z)
    h = max(0.015, yt - yb)
    crown = h * lerp(0.040, 0.072, smoothstep(1.20, 2.95, z))
    x = u_frac * wt
    y = yt - crown * (abs(u_frac) ** 2.2)
    return (x, y, z)


def mono_section_pts(z, n_top=12, n_side=7, n_bot=6, groove_inset=0.0):
    """Closed cross-section ring (symmetric about x=0) of the monocoque/nose at z."""
    yt = MONO_Y_TOP(z)
    yb = MONO_Y_BOT(z)
    wt = MONO_W_TOP(z)
    wm = MONO_W_MID(z)
    wb = MONO_W_BOT(z)

    h = max(0.015, yt - yb)
    crown = h * lerp(0.040, 0.072, smoothstep(1.20, 2.95, z))
    y_sh = yt - crown

    pts = []
    # 1) Top deck: u from +1 (+X shoulder) to -1 (-X shoulder)
    for i in range(n_top + 1):
        u = 1.0 - 2.0 * i / n_top
        pts.append((u * wt, yt - crown * (abs(u) ** 2.2), z))

    # 2) Right sidewall (-X) from top shoulder down to lower chine
    for j in range(1, n_side):
        v = j / n_side
        if v < 0.24:
            t = v / 0.24
            x = -lerp(wt, wm, math.sin(t * math.pi * 0.5))
            y = lerp(y_sh, y_sh - 0.20 * h, t)
        elif v < 0.78:
            t = (v - 0.24) / 0.54
            bulge = math.sin(t * math.pi) * 0.004 * smoothstep(2.96, 1.40, z)
            x = -(lerp(wm, lerp(wm, wb, 0.45), t) + bulge)
            y = lerp(y_sh - 0.20 * h, yb + 0.16 * h, t)
        else:
            t = (v - 0.78) / 0.22
            x = -lerp(lerp(wm, wb, 0.45), wb, t)
            y = lerp(yb + 0.16 * h, yb + 0.02 * h, t)
        pts.append((x, y, z))

    # 3) Flat / very slightly convex structural nose belly (-wb -> +wb)
    belly_crown = h * 0.022 * smoothstep(1.30, 2.95, z)
    for i in range(n_bot + 1):
        u = -1.0 + 2.0 * i / n_bot
        pts.append((u * wb, yb + belly_crown * (abs(u) ** 2.0), z))

    # 4) Left sidewall (+X) from lower chine up to top shoulder
    for j in range(n_side - 1, 0, -1):
        v = j / n_side
        if v < 0.24:
            t = v / 0.24
            x = lerp(wt, wm, math.sin(t * math.pi * 0.5))
            y = lerp(y_sh, y_sh - 0.20 * h, t)
        elif v < 0.78:
            t = (v - 0.24) / 0.54
            bulge = math.sin(t * math.pi) * 0.004 * smoothstep(2.96, 1.40, z)
            x = lerp(wm, lerp(wm, wb, 0.45), t) + bulge
            y = lerp(y_sh - 0.20 * h, yb + 0.16 * h, t)
        else:
            t = (v - 0.78) / 0.22
            x = lerp(lerp(wm, wb, 0.45), wb, t)
            y = lerp(yb + 0.16 * h, yb + 0.02 * h, t)
        pts.append((x, y, z))

    if groove_inset > 0.0:
        # True inward radial shut-line groove offset (uniform ~2 mm!)
        cy = 0.5 * (yt + yb)
        out = []
        for x, y, zp in pts:
            dx = x
            dy = y - cy
            ln = math.hypot(dx, dy) or 1.0
            out.append((x - dx / ln * groove_inset, y - dy / ln * groove_inset, zp))
        return out
    return pts


def _cockpit_rim_y(z):
    """Height of cockpit opening inner rim along z in [-0.10, 0.80]."""
    S = f1.SPEC['cockpit_opening']
    t = clamp((S['z_front'] - z) / (S['z_front'] - S['z_rear']), 0.0, 1.0)
    rise = 0.20 * t + 0.80 * (t ** 2.1)
    return lerp(S['rim_y_front'], S['rim_y_rear'], rise)


def _cockpit_inner_xz(theta):
    """Rounded stadium cockpit opening contour in (x, z) for angle theta."""
    S = f1.SPEC['cockpit_opening']
    zf = S['z_front']
    zr = S['z_rear']
    hw = S['inner_half_width'] + 0.004  # 0.214 m clear half-width
    zc = 0.5 * (zf + zr)
    hz = 0.5 * (zf - zr)

    c = math.cos(theta)
    s = math.sin(theta)
    p = lerp(4.2, 2.8, smoothstep(-0.3, 0.5, c))
    e = 2.0 / p
    sc = 1.0 if c >= 0 else -1.0
    ss = 1.0 if s >= 0 else -1.0
    z = zc + sc * hz * (abs(c) ** e)
    w_mod = hw * (1.0 - 0.05 * smoothstep(0.66, 0.80, z))
    x = ss * w_mod * (abs(s) ** e)
    return x, z


def build_monocoque(bm_shell, bm_ducts):
    """Build blunt structural nose + continuous-line monocoque + real bevelled nose groove + rolled cockpit."""
    n_top = 12
    n_side = 7
    n_bot = 6
    n_ck_z = 12

    # Real 5-ring bevelled 2 mm shut-line groove at nose-cone / bulkhead split z = 1.88!
    z_front_spec = [
        (3.000, 0.0), (2.985, 0.0), (2.955, 0.0), (2.900, 0.0),
        (2.800, 0.0), (2.660, 0.0), (2.500, 0.0), (2.320, 0.0),
        (2.140, 0.0), (1.980, 0.0),
        # Real 2 mm bevelled nose shut-line groove (indices 10..14)
        (1.888, 0.0), (1.8825, 0.0006), (1.880, 0.0028), (1.8775, 0.0006), (1.872, 0.0),
        (1.760, 0.0), (1.620, 0.0), (1.460, 0.0), (1.300, 0.0),
        (1.140, 0.0), (1.010, 0.0), (0.900, 0.0),
    ]
    front_rings = [mono_section_pts(z, n_top, n_side, n_bot, groove_inset=gi) for z, gi in z_front_spec]

    nu = len(front_rings[0])  # 32 verts per ring
    belly_mid_idx = n_top + n_side + n_bot // 2
    vgrid_front, _ = loft_grid(
        bm_shell, front_rings,
        closed_u=True, closed_v=False,
        crease_u_edges={0: 0.34, n_top: 0.34},
        # Bevelled crisp groove lips at indices 11 & 13, deep groove floor at 12!
        crease_v_edges={11: 0.68, 12: 0.85, 13: 0.68},
        seam_u_edges={0, n_top, n_top + n_side, n_top + n_side + n_bot, belly_mid_idx},
        seam_v_edges={12},
    )

    # Smooth, full, blunt rounded nose tip cap (z = 3.000 -> 3.014, pure clean quads!)
    tip_ring = vgrid_front[0]
    ym_tip = 0.5 * (MONO_Y_TOP(3.00) + MONO_Y_BOT(3.00))
    inset_ring = [(p[0] * 0.62, lerp(ym_tip, p[1], 0.58), 3.009) for p in front_rings[0]]
    v_inset = [add_vert_car(bm_shell, p) for p in inset_ring]
    for i in range(nu):
        i2 = (i + 1) % nu
        bm_shell.faces.new((v_inset[i], v_inset[i2], tip_ring[i2], tip_ring[i]))

    upper_tip = [(30 + i) % nu for i in range(17)]
    lower_tip = [(30 - i) % nu for i in range(17)]
    mid_tip = [v_inset[30]]
    for ui, li in zip(upper_tip[1:-1], lower_tip[1:-1]):
        pu = inset_ring[ui]
        pl = inset_ring[li]
        mid_tip.append(add_vert_car(bm_shell, (0.5 * (pu[0] + pl[0]), 0.5 * (pu[1] + pl[1]), 3.014)))
    mid_tip.append(v_inset[14])
    for i in range(16):
        if i == 0:
            bm_shell.faces.new((v_inset[upper_tip[0]], mid_tip[1], v_inset[upper_tip[1]]))
            bm_shell.faces.new((v_inset[lower_tip[0]], v_inset[lower_tip[1]], mid_tip[1]))
        elif i == 15:
            bm_shell.faces.new((v_inset[upper_tip[15]], mid_tip[15], v_inset[upper_tip[16]]))
            bm_shell.faces.new((mid_tip[15], v_inset[lower_tip[15]], v_inset[lower_tip[16]]))
        else:
            bm_shell.faces.new((v_inset[upper_tip[i]], mid_tip[i], mid_tip[i + 1], v_inset[upper_tip[i + 1]]))
            bm_shell.faces.new((mid_tip[i], v_inset[lower_tip[i]], v_inset[lower_tip[i + 1]], mid_tip[i + 1]))

    # 2) Cockpit zone sidewalls & belly: z from 0.900 down to -0.220
    z_ck = linspace(0.900, -0.220, n_ck_z + 1)
    side_belly_idx = list(range(n_top, nu)) + [0]
    sb_rows = [[vgrid_front[-1][k] for k in side_belly_idx]]
    sb_pts_rows = [[front_rings[-1][k] for k in side_belly_idx]]

    for z in z_ck[1:]:
        sec = mono_section_pts(z, n_top, n_side, n_bot)
        row_pts = [sec[k] for k in side_belly_idx]
        y_sh_target = _cockpit_rim_y(clamp(z, -0.10, 0.80)) - 0.008
        if z < 0.84:
            blend = smoothstep(0.88, 0.68, z)
            p_r = row_pts[0]
            p_l = row_pts[-1]
            row_pts[0] = (p_r[0], lerp(p_r[1], y_sh_target, blend), p_r[2])
            row_pts[-1] = (p_l[0], lerp(p_l[1], y_sh_target, blend), p_l[2])
            dy_r = row_pts[0][1] - sec[side_belly_idx[0]][1]
            for k in range(1, 4):
                w = (4 - k) / 4.0 * blend
                pr = row_pts[k]
                pl = row_pts[-1 - k]
                row_pts[k] = (pr[0], pr[1] + dy_r * w, pr[2])
                row_pts[-1 - k] = (pl[0], pl[1] + dy_r * w, pl[2])
        sb_pts_rows.append(row_pts)
        sb_rows.append([add_vert_car(bm_shell, p) for p in row_pts])

    cl = get_crease_layer(bm_shell)
    for iv in range(n_ck_z):
        for iu in range(len(side_belly_idx) - 1):
            bm_shell.faces.new((sb_rows[iv][iu], sb_rows[iv][iu + 1],
                                sb_rows[iv + 1][iu + 1], sb_rows[iv + 1][iu]))

    # Rear monocoque top edge at z = -0.220
    rear_top_pts = mono_section_pts(-0.220, n_top, n_side, n_bot)[:n_top + 1]
    y_rear_sh = sb_pts_rows[-1][-1][1]
    rear_top_pts_adj = []
    for i, p in enumerate(rear_top_pts):
        u = 1.0 - 2.0 * i / n_top
        y_val = lerp(0.714, y_rear_sh, abs(u) ** 1.8)
        rear_top_pts_adj.append((p[0], y_val, p[2]))
    rear_top_verts = [sb_rows[-1][-1]] + [add_vert_car(bm_shell, p) for p in rear_top_pts_adj[1:-1]] + [sb_rows[-1][0]]

    # 3) Cockpit O-grid (pure quads, silky smooth arch & rolled rim)
    outer_verts = (
        [vgrid_front[-1][i] for i in range(n_top + 1)]
        + [sb_rows[j][0] for j in range(1, n_ck_z + 1)]
        + [rear_top_verts[i] for i in range(n_top - 1, -1, -1)]
        + [sb_rows[j][-1] for j in range(n_ck_z - 1, 0, -1)]
    )
    outer_pts = (
        [front_rings[-1][i] for i in range(n_top + 1)]
        + [sb_pts_rows[j][0] for j in range(1, n_ck_z + 1)]
        + [rear_top_pts_adj[i] for i in range(n_top - 1, -1, -1)]
        + [sb_pts_rows[j][-1] for j in range(n_ck_z - 1, 0, -1)]
    )
    n_loop = len(outer_verts)

    inner_pts = []
    for p in outer_pts:
        dx = p[0]
        dz = p[2] - 0.35
        theta = math.atan2(dx / 0.25, dz / 0.48)
        ix, iz = _cockpit_inner_xz(theta)
        iy = _cockpit_rim_y(iz)
        inner_pts.append((ix, iy, iz))

    ogrid_rings = [outer_verts]
    ogrid_pts_rings = [outer_pts]

    ring_specs = [
        (0.42,  0.008),  # smooth coaming shoulder
        (0.80,  0.009),  # rolled rim outer crest
        (0.95,  0.006),  # rolled rim top
        (1.00, -0.006),  # rolled rim inner edge
        (1.00, -0.036),  # painted inner collar bottom
    ]
    for frac, dy_extra in ring_specs:
        r_pts = []
        r_verts = []
        for op, ip in zip(outer_pts, inner_pts):
            px = lerp(op[0], ip[0], frac)
            pz = lerp(op[2], ip[2], frac)
            py = lerp(op[1], ip[1], frac) + dy_extra
            if frac < 0.85 and pz > 0.74:
                brow = smoothstep(0.28, 0.0, abs(px)) * smoothstep(0.74, 0.83, pz) * smoothstep(0.92, 0.83, pz)
                py = lerp(py, 0.668, brow * 0.75)
            if frac < 0.65 and pz < -0.06:
                hm = smoothstep(0.08, 0.0, abs(abs(px) - 0.268)) * smoothstep(0.07, 0.0, abs(pz - (-0.115)))
                py = lerp(py, 0.705, hm * 0.9)
            r_pts.append((px, py, pz))
            r_verts.append(add_vert_car(bm_shell, (px, py, pz)))
        ogrid_pts_rings.append(r_pts)
        ogrid_rings.append(r_verts)

    for r in range(len(ogrid_rings) - 1):
        r0 = ogrid_rings[r]
        r1 = ogrid_rings[r + 1]
        for i in range(n_loop):
            i2 = (i + 1) % n_loop
            bm_shell.faces.new((r0[i], r1[i], r1[i2], r0[i2]))

    bm_shell.edges.ensure_lookup_table()
    for i in range(n_loop):
        i2 = (i + 1) % n_loop
        e_crest = bm_shell.edges.get((ogrid_rings[2][i], ogrid_rings[2][i2]))
        if e_crest is not None:
            e_crest[cl] = 0.30
        e_in = bm_shell.edges.get((ogrid_rings[4][i], ogrid_rings[4][i2]))
        if e_in is not None:
            e_in[cl] = 0.42
            e_in.seam = True
    belly_sb_col = n_side + n_bot // 2
    for j in range(n_ck_z):
        for col in (0, -1, n_side, n_side + n_bot, belly_sb_col):
            e = bm_shell.edges.get((sb_rows[j][col], sb_rows[j + 1][col]))
            if e is not None:
                e.seam = True
                if col in (0, -1):
                    e[cl] = max(e[cl], 0.34)
    for i in range(n_top):
        e = bm_shell.edges.get((vgrid_front[-1][i], vgrid_front[-1][i + 1]))
        if e is not None:
            e.seam = True

    # 4) Deep dark inner cockpit collar sleeve + low inner dark baffle (well below floor_y = 0.44!)
    sleeve_rings = []
    for y_t in (0.0, 0.35, 0.72, 1.0):
        sleeve_rings.append([(p[0], lerp(p[1], 0.420, y_t), p[2]) for p in ogrid_pts_rings[-1]])
    loft_grid(bm_ducts, sleeve_rings, closed_u=True, closed_v=False)

    baffle = [
        (-0.23, 0.14, 0.85), (0.23, 0.14, 0.85),
        (0.23, 0.14, -0.18), (-0.23, 0.14, -0.18),
    ]
    add_extruded_plate(bm_ducts, baffle, (0.0, 0.012, 0.0), bevel_crease=0.6)


# ---------------------------------------------------------------------------
# 2. Unified Single-Surface Engine Cover + Integrated Roll-Hoop Intake + Long Shark Fin
# ---------------------------------------------------------------------------

EC_SPINE_Y = Curve1D([
    (-1.90, 0.618),   # sleek tapered rear cannon top crown
    (-1.75, 0.650),   # shark fin trailing base (~0.14 m below fin top 0.790!)
    (-1.50, 0.712),
    (-1.20, 0.794),
    (-0.90, 0.882),
    (-0.62, 0.968),
    (-0.46, 1.015),
    (-0.36, 1.030),   # EXACT SPEC roll_hoop_top = (0, 1.03, -0.36)!
    (-0.26, 1.024),
    (-0.21, 1.014),   # sleek top lip of compact roll-hoop intake
])

# Roll-hoop upper arch half-width (compact ~0.165 m full width at mouth, blending back into spine!)
EC_ARCH_W = Curve1D([
    (-1.90, 0.068),
    (-1.50, 0.088),
    (-1.05, 0.108),
    (-0.65, 0.115),
    (-0.40, 0.102),
    (-0.26, 0.088),
    (-0.21, 0.082),   # 0.164 m wide compact rounded-triangle intake!
])

# Engine-cover broad cannon shoulder half-width (tapers linearly back to tight rear shroud!)
EC_CANNON_W = Curve1D([
    (-1.90, 0.162),   # slim crisp rear cooling shroud between rear tyres!
    (-1.68, 0.184),   # tight coke-bottle waist ahead of rear axle
    (-1.40, 0.228),
    (-1.05, 0.278),
    (-0.68, 0.318),   # broad smooth engine-cover shoulder
    (-0.36, 0.312),
    (-0.21, 0.296),   # matches monocoque rear shoulder cleanly!
])

EC_CANNON_Y = Curve1D([
    (-1.90, 0.578),
    (-1.65, 0.606),
    (-1.35, 0.642),
    (-0.95, 0.678),
    (-0.55, 0.698),
    (-0.21, 0.706),   # matches cockpit shoulder y = 0.705 seamlessly!
])

# Lower coke-bottle waist half-width (pulls tightly inside rear tyres around gearbox!)
EC_WAIST_W = Curve1D([
    (-1.90, 0.128),
    (-1.65, 0.145),
    (-1.35, 0.185),
    (-1.00, 0.242),
    (-0.60, 0.285),
    (-0.21, 0.282),
])

# Lower edge height of engine cover (sits on floor ahead of gearbox, rises tightly onto gearbox aft of -1.55!)
EC_LOWER_Y = Curve1D([
    (-1.90, 0.340),   # tightly wrapped around gearbox sides!
    (-1.72, 0.275),
    (-1.50, 0.175),
    (-1.28, 0.085),
    (-1.00, 0.062),
    (-0.21, 0.052),
])

# Alias exported for details.py
AIRBOX_Y_TOP = EC_SPINE_Y


def engine_cover_section_plus_x(z, n_prof=22):
    """Unified smooth +X cross-section from dorsal spine/roll-hoop over cannon flank to coke-bottle base.

    Indices 0..4 form the compact rounded-triangle roll-hoop arch at z = -0.21, seamlessly
    relaxing into one continuous cathedral engine cover back to z = -1.90 (ZERO floating neck!).
    """
    y_top = EC_SPINE_Y(z)
    w_arch = EC_ARCH_W(z)
    w_can = EC_CANNON_W(z)
    y_can = EC_CANNON_Y(z)
    w_wst = EC_WAIST_W(z)
    y_low = EC_LOWER_Y(z)

    # Blend factor: 1.0 right at roll-hoop mouth (z = -0.21), 0.0 along smooth tapered rear cover (z <= -1.25)
    mouth_t = smoothstep(-1.15, -0.21, z)
    chin_y = lerp(y_can + 0.025, 0.876, mouth_t)  # 1.014 - 0.876 = 0.138 m tall outer arch!

    # Smooth continuous cathedral-arch anchors (10 anchors -> smooth cubic Hermite!)
    # Top arch (0..3) -> smooth concave cheek blend (4) -> broad cannon shoulder (5) -> smooth flank (6..7) -> coke-bottle waist (8..9)
    a0 = (0.0,            y_top)
    a1 = (w_arch * 0.56,  y_top - 0.011 * (0.4 + 0.6 * mouth_t))
    a2 = (w_arch * 0.98,  lerp(y_top, chin_y, 0.48))
    a3 = (w_arch * 0.92,  chin_y)
    # Smooth blended cheek between arch and cannon shoulder (broad organic fillet, zero neck pinch!)
    x_fillet = lerp(lerp(w_arch, w_can, 0.45), lerp(w_arch, w_can, 0.36), mouth_t)
    y_fillet = lerp(lerp(y_top, y_can, 0.65), y_can + 0.048, mouth_t)
    a4 = (x_fillet,       y_fillet)
    a5 = (w_can * 0.90,   y_can + 0.008)
    a6 = (w_can,          y_can - 0.030 * smoothstep(-1.90, -0.35, z) - 0.012)
    a7 = (lerp(w_can, w_wst, 0.35), lerp(y_can, y_low, 0.42))
    a8 = (w_wst,          lerp(y_can, y_low, 0.78))
    a9 = (max(0.085, w_wst - 0.022), y_low)

    anchors = [a0, a1, a2, a3, a4, a5, a6, a7, a8, a9]
    m = len(anchors)
    tx = [0.0] * m
    ty = [0.0] * m
    for i in range(m):
        if i == 0:
            tx[i] = (anchors[1][0] - anchors[0][0]) * 1.15
            ty[i] = 0.0  # tangent horizontal across x = 0 spine!
        elif i == m - 1:
            tx[i] = anchors[-1][0] - anchors[-2][0]
            ty[i] = anchors[-1][1] - anchors[-2][1]
        else:
            tx[i] = 0.44 * (anchors[i + 1][0] - anchors[i - 1][0])
            ty[i] = 0.44 * (anchors[i + 1][1] - anchors[i - 1][1])

    pts = []
    for k in range(n_prof):
        u = k / (n_prof - 1) * (m - 1)
        i = min(int(u), m - 2)
        t = u - i
        t2 = t * t
        t3 = t2 * t
        h00 = 2.0 * t3 - 3.0 * t2 + 1.0
        h10 = t3 - 2.0 * t2 + t
        h01 = -2.0 * t3 + 3.0 * t2
        h11 = t3 - t2
        x = h00 * anchors[i][0] + h10 * tx[i] + h01 * anchors[i + 1][0] + h11 * tx[i + 1]
        y = h00 * anchors[i][1] + h10 * ty[i] + h01 * anchors[i + 1][1] + h11 * ty[i + 1]
        if k == 0:
            x = 0.0
        pts.append((x, y, z))
    return pts


def engine_cover_pt_and_normal(z, u_idx_float, n_prof=22):
    """Exact point & outward unit normal on the +X engine cover surface."""
    dz = 0.015
    sec0 = engine_cover_section_plus_x(z, n_prof)
    sec_f = engine_cover_section_plus_x(min(-0.21, z + dz), n_prof)
    sec_r = engine_cover_section_plus_x(max(-1.90, z - dz), n_prof)

    def sample(sec, uf):
        i0 = clamp(int(uf), 0, n_prof - 2)
        f = clamp(uf - i0, 0.0, 1.0)
        a, b = sec[i0], sec[i0 + 1]
        return Vector((lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)))

    p = sample(sec0, u_idx_float)
    pu_p = sample(sec0, min(n_prof - 1, u_idx_float + 0.35))
    pu_m = sample(sec0, max(0.0, u_idx_float - 0.35))
    t_u = (pu_p - pu_m).normalized()
    t_z = (sample(sec_f, u_idx_float) - sample(sec_r, u_idx_float)).normalized()
    n = t_z.cross(t_u)
    if n.length < 1e-6:
        n = Vector((0.5, 0.866, 0.0))
    else:
        n.normalize()
    if n.x < 0.0 and n.y < 0.0:
        n = -n
    return p, n


def build_engine_cover_and_rollhoop(bm_shell, bm_ducts, bm_carbon):
    """Build ONE unified seamless Engine Cover + Roll-Hoop Intake + Long Shark Fin + Louvre Cassettes."""
    n_prof = 22
    bm_half = bmesh.new()
    bm_ducts_half = bmesh.new()
    bm_carb_half = bmesh.new()

    # Longitudinal stations with a crisp 2 mm bevelled rear service shut-line groove at z = -1.36!
    z_ec_spec = [
        (-0.21,  0.0), (-0.25, 0.0), (-0.31, 0.0), (-0.37, 0.0),
        (-0.46,  0.0), (-0.58, 0.0), (-0.72, 0.0), (-0.88, 0.0),
        (-1.05,  0.0), (-1.22, 0.0),
        # Subtle real 1.8 mm bevelled vertical rear engine-cover panel seam at z = -1.36
        (-1.352, 0.0), (-1.358, 0.0005), (-1.360, 0.0020), (-1.362, 0.0005), (-1.368, 0.0),
        (-1.50,  0.0), (-1.64, 0.0), (-1.76, 0.0), (-1.85, 0.0), (-1.90, 0.0),
    ]
    rings = []
    for z, inset in z_ec_spec:
        sec = engine_cover_section_plus_x(z, n_prof)
        if inset > 0.0:
            adj = []
            for k, p in enumerate(sec):
                # Inset cleanly along flank (k >= 4) so dorsal spine/shark fin stays unbroken!
                w_in = smoothstep(3.0, 6.0, float(k)) * smoothstep(20.0, 17.0, float(k))
                adj.append((p[0] - inset * w_in, p[1] - inset * 0.4 * w_in, p[2]))
            sec = adj
        rings.append(sec)

    # Rear cannon rolled exit rim at z = -1.90
    rear_outer = rings[-1]
    rc_x, rc_y = 0.095, 0.500
    rear_lip = []
    rear_in = []
    for k, p in enumerate(rear_outer):
        if k == 0:
            rear_lip.append((0.0, p[1] - 0.006, p[2] - 0.008))
            rear_in.append((0.0, p[1] - 0.015, p[2] + 0.050))
        else:
            rear_lip.append((lerp(p[0], rc_x, 0.14), lerp(p[1], rc_y, 0.14), p[2] - 0.006))
            rear_in.append((lerp(p[0], rc_x, 0.24), lerp(p[1], rc_y, 0.24), p[2] + 0.055))
    all_ec_rings = rings + [rear_lip, rear_in]

    vgrid_ec, _ = loft_grid(
        bm_half, all_ec_rings,
        closed_u=False, closed_v=False,
        crease_u_edges={13: 0.25, 20: 0.40},
        crease_v_edges={11: 0.65, 12: 0.82, 13: 0.65, len(all_ec_rings) - 2: 0.58},
        seam_u_edges={0, 13, 21},
        seam_v_edges={0, 12, len(all_ec_rings) - 2},
    )

    # -----------------------------------------------------------------------
    # Close front chin & seamless headrest bridge below roll-hoop mouth (z = -0.21)
    # -----------------------------------------------------------------------
    # At z = -0.21 (ring 0):
    #   indices 0..7 are the compact rounded-triangle roll-hoop arch (y = 0.876..1.014, x <= 0.082)!
    #   indices 7..14 sweep smoothly down the chin fillet to cockpit headrest shoulder (x = 0.296, y = 0.706)!
    # Build clean quad chin wall bridging from arch chin corner (idx 7) -> x=0 centreline, sweeping cleanly
    # down into the rear cockpit headrest deck (y = 0.714, z = -0.22)!
    arch_end_k = 7  # u = 7/21 * 9 = 3.0 -> anchor a3 = (w_arch*0.92, chin_y = 0.876)!
    p_chin_corner = rings[0][arch_end_k]
    p_deck_corner = rings[0][12]  # near cockpit shoulder (y ~ 0.706)

    # Chin rows from arch bottom (y = 0.876) smoothly down to headrest deck (y = 0.712, z = -0.22)
    chin_verts_outer = [vgrid_ec[0][k] for k in range(arch_end_k, 13)]  # 6 verts along outer cheek fillet
    chin_grid = []
    n_cx = 4  # across from outer fillet curve -> x = 0 centreline
    for idx_r, v_out in enumerate(chin_verts_outer):
        po = f1.to_car(v_out.co)
        t_r = idx_r / max(1, len(chin_verts_outer) - 1)
        row = [v_out]
        for ix in range(1, n_cx):
            fx = ix / (n_cx - 1)  # 0 at outer fillet -> 1 at x = 0
            px = lerp(po[0], 0.0, fx)
            # Gentle rounded convex chin prow blending seamlessly into headrest!
            pz = lerp(po[2], -0.210 - 0.008 * math.sin(t_r * math.pi), fx)
            py = lerp(po[1], lerp(p_chin_corner[1], 0.714, t_r ** 1.1), fx)
            row.append(add_vert_car(bm_half, (px, py, pz)))
        chin_grid.append(row)
    for ir in range(len(chin_grid) - 1):
        for ix in range(n_cx - 1):
            bm_half.faces.new((chin_grid[ir][ix], chin_grid[ir][ix + 1],
                               chin_grid[ir + 1][ix + 1], chin_grid[ir + 1][ix]))

    # Close front shoulder & lower bulkhead cleanly at z = -0.22 (inside monocoque rear, zero gaps!)
    for k in range(12, n_prof - 1):
        p0 = rings[0][k]
        p1 = rings[0][k + 1]
        v_in0 = add_vert_car(bm_half, (0.0, p0[1], -0.225))
        v_in1 = add_vert_car(bm_half, (0.0, p1[1], -0.225))
        bm_half.faces.new((vgrid_ec[0][k], v_in0, v_in1, vgrid_ec[0][k + 1]))

    # -----------------------------------------------------------------------
    # Compact Rounded-Triangle Roll-Hoop Intake Thin Rolled Lip + Exposed Carbon Duct + Splitter
    # -----------------------------------------------------------------------
    # Outer lip rim on +X half runs from top centre (vgrid_ec[0][0]) -> outer arch (vgrid_ec[0][1..7])
    # -> chin bar (chin_grid[0][1..3] back to x=0)!
    mouth_half_verts = [vgrid_ec[0][k] for k in range(arch_end_k + 1)] + chin_grid[0][1:]
    mouth_half_pts = [f1.to_car(v.co) for v in mouth_half_verts]
    cy_ab = 0.5 * (rings[0][0][1] + p_chin_corner[1])  # ~0.945

    # Thin crisp 10.5 mm rolled lip -> sleek automotive intake edge!
    lip0_pts, lip1_pts, lip2_pts = [], [], []
    for idx_m, p in enumerate(mouth_half_pts):
        dx = 0.0 - p[0]
        dy = cy_ab - p[1]
        ln = math.hypot(dx, dy) or 1.0
        ux, uy = dx / ln, dy / ln
        # Keep x=0 vertices strictly on symmetry plane x = 0!
        is_sym = (idx_m == 0 or idx_m == len(mouth_half_pts) - 1)
        lip0_pts.append((0.0 if is_sym else p[0] + ux * 0.0035, p[1] + uy * 0.0035, p[2] + 0.004))
        lip1_pts.append((0.0 if is_sym else p[0] + ux * 0.0105, p[1] + uy * 0.0105, p[2] - 0.005))
        lip2_pts.append((0.0 if is_sym else p[0] + ux * 0.0125, p[1] + uy * 0.0125, p[2] - 0.036))

    lip0_v = [add_vert_car(bm_half, p) for p in lip0_pts]
    lip1_v = [add_vert_car(bm_half, p) for p in lip1_pts]
    lip2_v = [add_vert_car(bm_half, p) for p in lip2_pts]

    cl_h = get_crease_layer(bm_half)
    nm = len(mouth_half_verts)
    for i in range(nm - 1):
        bm_half.faces.new((mouth_half_verts[i], lip0_v[i], lip0_v[i + 1], mouth_half_verts[i + 1]))
        bm_half.faces.new((lip0_v[i], lip1_v[i], lip1_v[i + 1], lip0_v[i + 1]))
        bm_half.faces.new((lip1_v[i], lip2_v[i], lip2_v[i + 1], lip1_v[i + 1]))
    bm_half.edges.ensure_lookup_table()
    for i in range(nm - 1):
        for rv, cr in ((lip0_v, 0.42), (lip1_v, 0.52)):
            e = bm_half.edges.get((rv[i], rv[i + 1]))
            if e is not None:
                e[cl_h] = cr
                if rv is lip1_v:
                    e.seam = True

    # Exposed woven carbon forward throat (z = -0.24..-0.36) -> deep dark carbon_matte intake plenum (-0.36..-0.80)
    carb_throat_rings = [
        lip2_pts,
        [(0.0 if i in (0, nm - 1) else p[0] * 0.94, lerp(cy_ab, p[1], 0.94) - 0.008, p[2] - 0.12)
         for i, p in enumerate(lip2_pts)],
    ]
    loft_grid(bm_carb_half, carb_throat_rings, closed_u=False, closed_v=False)

    duct_ab_rings = [carb_throat_rings[-1]]
    for dz_d, sc_d, dy_d in ((0.24, 0.80, -0.028), (0.48, 0.56, -0.068)):
        duct_ab_rings.append([
            (0.0 if i in (0, nm - 1) else p[0] * sc_d, lerp(cy_ab, p[1], sc_d) + dy_d, p[2] - dz_d)
            for i, p in enumerate(lip2_pts)
        ])
    loft_grid(bm_ducts_half, duct_ab_rings, closed_u=False, closed_v=False)

    # Rear cannon recessed dark cooling cavity + internal rear bulkhead (strictly inside shell: x <= 0.128!)
    rear_cav_rings = []
    for dz_c, scale_c in ((0.0, 1.0), (0.14, 0.90), (0.30, 0.78)):
        ring_c = []
        for k in range(14):
            ang = 2.0 * math.pi * k / 14
            px = 0.088 + 0.038 * scale_c * math.cos(ang)
            py = 0.510 + 0.042 * scale_c * math.sin(ang)
            ring_c.append((px, py, -1.87 + dz_c))
        rear_cav_rings.append(ring_c)
    loft_grid(bm_ducts_half, rear_cav_rings, closed_u=True, closed_v=False, cap_end=True)

    rear_bulk = [(0.0, 0.37, -1.85), (0.124, 0.38, -1.85), (0.124, 0.56, -1.85), (0.0, 0.57, -1.85)]
    add_extruded_plate(bm_ducts_half, rear_bulk, (0.0, 0.0, 0.04), bevel_crease=0.7)

    # -----------------------------------------------------------------------
    # Surface-Conformal Bevelled Carbon Cooling Louvre Cassette (z = -0.44 .. -1.16)
    # -----------------------------------------------------------------------
    # Sits cleanly along upper engine cover flank (u in [8.4, 12.0]) — 100% normal-offset, ZERO clipping!
    z_g_start, z_g_end = -0.44, -1.16
    u_in, u_out = 8.4, 11.8

    pan_rings = []
    for z_g in linspace(z_g_start + 0.015, z_g_end - 0.015, 14):
        pts_surf, pts_back = [], []
        for u_s in linspace(u_in - 0.15, u_out + 0.15, 5):
            p, n = engine_cover_pt_and_normal(z_g, u_s, n_prof)
            pts_surf.append(tuple(p + n * 0.0020))
            pts_back.append(tuple(p - n * 0.0040))
        pan_rings.append(pts_surf + list(reversed(pts_back)))
    loft_grid(bm_ducts_half, pan_rings, closed_u=True, closed_v=False,
              crease_u_edges={0: 0.82, 4: 0.82}, crease_v_edges={0: 0.82, 13: 0.82},
              cap_start=True, cap_end=True)

    # Bevelled carbon perimeter cassette bezel (all 4 sides!)
    for u_rail in (u_in - 0.16, u_out + 0.16):
        rail_rings = []
        for z_g in linspace(z_g_start + 0.018, z_g_end - 0.018, 12):
            p, n = engine_cover_pt_and_normal(z_g, u_rail, n_prof)
            p_next, _ = engine_cover_pt_and_normal(z_g, u_rail + 0.14, n_prof)
            t_u = (p_next - p).normalized()
            w_r = 0.0055
            rail_rings.append([
                tuple(p - t_u * w_r + n * 0.0042),
                tuple(p + t_u * w_r + n * 0.0042),
                tuple(p + t_u * w_r - n * 0.0020),
                tuple(p - t_u * w_r - n * 0.0020),
            ])
        loft_grid(bm_carb_half, rail_rings, closed_u=True, closed_v=False,
                  crease_u_edges={0: 0.72, 1: 0.72}, crease_v_edges={0: 0.72, 11: 0.72},
                  cap_start=True, cap_end=True)
    # Front & rear bezel end caps
    for z_end in (z_g_start + 0.016, z_g_end - 0.016):
        end_rings = []
        for u_s in linspace(u_in - 0.20, u_out + 0.20, 6):
            p, n = engine_cover_pt_and_normal(z_end, u_s, n_prof)
            end_rings.append([
                tuple(p + Vector((0, 0, 0.0055)) + n * 0.0042),
                tuple(p + Vector((0, 0, -0.0055)) + n * 0.0042),
                tuple(p + Vector((0, 0, -0.0055)) - n * 0.0020),
                tuple(p + Vector((0, 0, 0.0055)) - n * 0.0020),
            ])
        loft_grid(bm_carb_half, end_rings, closed_u=True, closed_v=False,
                  crease_u_edges={0: 0.72, 1: 0.72}, cap_start=True, cap_end=True)

    # 13 uniform curved surface-conformal bevelled carbon cooling louvre slats
    n_gills = 13
    for ig in range(n_gills):
        z0 = lerp(z_g_start - 0.014, z_g_end + 0.046, ig / max(1, n_gills - 1))
        z1 = z0 - 0.025
        blade_rings = []
        for frac_u in linspace(0.0, 1.0, 4):
            us = lerp(u_in, u_out, frac_u)
            zs0 = z0 - 0.007 * frac_u
            zs1 = z1 - 0.007 * frac_u
            p0, n0 = engine_cover_pt_and_normal(zs0, us, n_prof)
            p1, n1 = engine_cover_pt_and_normal(zs1, us, n_prof)
            blade_rings.append([
                tuple(p0 + n0 * 0.0024),
                tuple(p1 + n1 * 0.0078),
                tuple(p1 + n1 * 0.0050),
                tuple(p0 + n0 * 0.0004),
            ])
        loft_grid(bm_carb_half, blade_rings, closed_u=True, closed_v=False,
                  crease_u_edges={0: 0.72, 1: 0.72}, crease_v_edges={0: 0.72, 3: 0.72},
                  cap_start=True, cap_end=True)

    # Mirror +X half -> symmetric complete Engine Cover!
    mirror_bmesh_x(bm_half, merge_dist=2e-4)
    mirror_bmesh_x(bm_ducts_half, merge_dist=2e-4)
    mirror_bmesh_x(bm_carb_half, merge_dist=2e-4)

    _merge_bmesh_into(bm_half, bm_shell)
    _merge_bmesh_into(bm_ducts_half, bm_ducts)
    _merge_bmesh_into(bm_carb_half, bm_carbon)

    # -----------------------------------------------------------------------
    # Internal Exposed Carbon Roll-Hoop Central Splitter Blade + Twin Diagonal Struts
    # -----------------------------------------------------------------------
    # Central vertical carbon splitter blade visible right inside the roll-hoop mouth!
    splitter = [
        (0.0, 0.998, -0.232),
        (0.0, 0.882, -0.228),
        (0.0, 0.875, -0.450),
        (0.0, 0.960, -0.450),
    ]
    add_extruded_plate(bm_carbon, splitter, (0.0045, 0.0, 0.0), bevel_crease=0.72, both_sides=True)
    # Twin compact diagonal structural carbon blades inside triangular roll-hoop arch
    for sx in (-1.0, 1.0):
        diag = [
            (sx * 0.012, 0.992, -0.238),
            (sx * 0.056, 0.885, -0.234),
            (sx * 0.054, 0.878, -0.430),
            (sx * 0.012, 0.960, -0.430),
        ]
        add_extruded_plate(bm_carbon, diag, (sx * 0.0038, 0.0, 0.0), bevel_crease=0.72, both_sides=True)

    # -----------------------------------------------------------------------
    # Proper Long Thin Dorsal Shark Fin (~12 mm thick, trailing edge at z = -1.76,
    # top following dorsal spine 0.10-0.14 m above it!)
    # -----------------------------------------------------------------------
    z_fin = linspace(-0.52, -1.76, 18)
    fin_top_curve = Curve1D([
        (-1.76, 0.788),   # +0.140 m above spine (0.648) — crisp vertical trailing edge at z = -1.76!
        (-1.55, 0.822),   # +0.123 m above spine (0.699)
        (-1.30, 0.865),   # +0.100 m above spine (0.765)
        (-1.02, 0.914),   # +0.068 m above spine (0.846)
        (-0.76, 0.962),   # +0.036 m above spine (0.926)
        (-0.52, 0.998),   # merges seamlessly into dorsal ridge
    ])
    fin_rings = []
    for z in z_fin:
        y_top = fin_top_curve(z)
        y_base = EC_SPINE_Y(z) - 0.026  # deeply anchored inside dorsal ridge
        y_fillet = y_base + 0.022
        y_mid = lerp(y_fillet, y_top, 0.52)
        t_lead = smoothstep(-0.52, -0.72, z)
        hw_base = lerp(0.012, 0.018, t_lead)  # crisp root fillet
        hw_mid = lerp(0.005, 0.006, t_lead)   # ~12 mm thin shark fin!
        hw_top = 0.0042                        # crisp bevelled top edge catches highlight!
        # Subtle clean trailing edge verticality (slight 10 mm rake at very rear)
        z_top = z - 0.010 * smoothstep(-1.66, -1.76, z)
        fin_rings.append([
            (0.0,      y_top + 0.002,  z_top),
            (hw_top,   y_top - 0.003,  z_top),
            (hw_mid,   y_mid,          lerp(z, z_top, 0.5)),
            (hw_base,  y_base,         z),
            (0.0,      y_base - 0.006, z),
            (-hw_base, y_base,         z),
            (-hw_mid,  y_mid,          lerp(z, z_top, 0.5)),
            (-hw_top,  y_top - 0.003,  z_top),
        ])
    loft_grid(
        bm_shell, fin_rings,
        closed_u=True, closed_v=False,
        crease_u_edges={0: 0.65, 1: 0.58, 7: 0.58},
        crease_v_edges={len(fin_rings) - 1: 0.85},
        seam_u_edges={0, 4},
        seam_v_edges={len(fin_rings) - 1},
        cap_start=True, cap_end=True,
    )


# ---------------------------------------------------------------------------
# 3. Sculpted Overbite Letterbox Sidepods + Pure Monotonic Downwash Ramp (z = 0.74 .. -1.36)
# ---------------------------------------------------------------------------

POD_W_OUTER = Curve1D([
    (-1.36, 0.255),   # tucks seamlessly into lower coke-bottle waist ahead of rear tyres!
    (-1.12, 0.355),
    (-0.82, 0.482),
    (-0.48, 0.592),
    (-0.12, 0.664),
    (0.22,  0.692),   # broad, taut, smoothly curved outer livery flank!
    (0.46,  0.684),
    (0.58,  0.654),
    (0.64,  0.616),   # clean horizontal letterbox outer cheek (zero horn scoops!)
])

# Strictly monotonic smooth downwash shoulder ramp (ZERO upward jump anywhere!)
POD_Y_SHOULDER = Curve1D([
    (-1.36, 0.082),   # smoothly meets floor edge ahead of rear tyres (z ~ -1.34)!
    (-1.14, 0.148),
    (-0.86, 0.248),
    (-0.54, 0.362),
    (-0.20, 0.466),
    (0.14,  0.538),
    (0.42,  0.566),   # flat crisp shoulder line forward to overbite visor!
    (0.58,  0.568),
    (0.64,  0.566),
])

POD_W_UNDERCUT = Curve1D([
    (-1.36, 0.210),
    (-1.05, 0.268),
    (-0.65, 0.325),
    (-0.20, 0.355),
    (0.22,  0.348),   # deep sweeping concave undercut canyon!
    (0.50,  0.328),
    (0.64,  0.315),
])


def sidepod_wing_section_plus_x(z, n_prof=22):
    """Smooth Class-A +X cross-section of the sculpted downwash sidepod (z in [-1.36, 0.64]).

    Runs from inboard root (cleanly nested against chassis / engine cover) across the flat-ish
    sculpted upper deck, smooth convex outer flank, deep undercut, down to the floor join!
    """
    w_out = POD_W_OUTER(z)
    y_sh = POD_Y_SHOULDER(z)
    w_uc = POD_W_UNDERCUT(z)
    y_fl = floor_ref_y(z) + 0.012

    # Inboard root hugs cleanly into chassis sidewall (z > -0.22) or engine cover waist (z <= -0.22)
    x_root = MONO_W_MID(z) - 0.028 if z >= -0.22 else EC_WAIST_W(z) - 0.025
    x_root = min(x_root, w_out - 0.08)

    # Subtle clean shallow concave waterslide gully across middle of downwash ramp (ripple-free!)
    gully_env = smoothstep(0.54, 0.16, z) * smoothstep(-1.18, -0.60, z)
    y_in = y_sh + 0.004 * smoothstep(0.40, -0.40, z)
    y_mid_deck = y_sh - 0.024 * gully_env

    # Outer flank height tapers monotonically to floor at rear (z = -1.36)
    flank_h = max(0.028, y_sh - y_fl)
    uc_t = smoothstep(-1.15, -0.05, z)

    # 8 clean, tension-free anchors (zero high-frequency ripples on glossy dark clearcoat!)
    a0 = (x_root,                       y_in)                           # inboard root under panel shut line
    a1 = (lerp(x_root, w_out, 0.44),    y_mid_deck)                     # gently concave waterslide deck
    a2 = (w_out - 0.040 * smoothstep(-1.30, 0.30, z), y_sh)             # flat-topped horizontal shoulder crest (ZERO upturned ear!)
    a3 = (w_out,                        y_sh - 0.16 * flank_h)          # taut upper outer shoulder roll
    a4 = (w_out + 0.004 * uc_t,         y_sh - 0.42 * flank_h)          # broad clean convex side livery billboard!
    a5 = (lerp(w_out, w_uc, 0.62),      y_fl + 0.38 * flank_h)          # smooth roll into deep undercut!
    a6 = (w_uc,                         y_fl + 0.18 * flank_h)          # undercut throat
    a7 = (lerp(w_uc, x_root, 0.15) + 0.025 * uc_t, y_fl - 0.004)        # crisp floor mounting flange

    anchors = [a0, a1, a2, a3, a4, a5, a6, a7]
    m = len(anchors)
    tx = [0.0] * m
    ty = [0.0] * m
    for i in range(m):
        if i == 0:
            tx[i] = anchors[1][0] - anchors[0][0]
            ty[i] = 0.0
        elif i == m - 1:
            tx[i] = anchors[-1][0] - anchors[-2][0]
            ty[i] = anchors[-1][1] - anchors[-2][1]
        else:
            tx[i] = 0.44 * (anchors[i + 1][0] - anchors[i - 1][0])
            ty[i] = 0.44 * (anchors[i + 1][1] - anchors[i - 1][1])

    pts = []
    for k in range(n_prof):
        u = k / (n_prof - 1) * (m - 1)
        i = min(int(u), m - 2)
        t = u - i
        t2 = t * t
        t3 = t2 * t
        h00 = 2.0 * t3 - 3.0 * t2 + 1.0
        h10 = t3 - 2.0 * t2 + t
        h01 = -2.0 * t3 + 3.0 * t2
        h11 = t3 - t2
        x = h00 * anchors[i][0] + h10 * tx[i] + h01 * anchors[i + 1][0] + h11 * tx[i + 1]
        y = h00 * anchors[i][1] + h10 * ty[i] + h01 * anchors[i + 1][1] + h11 * ty[i + 1]
        pts.append((x, y, z))
    return pts


def sidepod_surface_pt_and_normal(z, u_idx_float, n_prof=22):
    """Exact point & outward unit normal on the +X downwash sidepod (or engine cover if z < -0.22)."""
    # Keep compatibility with details.py: fuel hatch sits on engine cover shoulder!
    return engine_cover_pt_and_normal(z, u_idx_float, n_prof=22)


def build_sidepods(bm_shell, bm_ducts, bm_carbon):
    """Build tight horizontal letterbox overbite sidepods with deep undercut and pure monotonic downwash."""
    n_prof = 22
    bm_half = bmesh.new()
    bm_ducts_half = bmesh.new()
    bm_carb_half = bmesh.new()

    # Longitudinal stations with crisp 1.8 mm forward service panel shut-line groove at z = 0.08!
    z_pod_spec = [
        (0.64,  0.0), (0.58, 0.0), (0.48, 0.0), (0.36, 0.0), (0.22, 0.0),
        # Real 1.8 mm bevelled sidepod panel seam at z = 0.08
        (0.088, 0.0), (0.082, 0.0005), (0.080, 0.0020), (0.078, 0.0005), (0.072, 0.0),
        (-0.06, 0.0), (-0.22, 0.0), (-0.40, 0.0), (-0.58, 0.0),
        (-0.76, 0.0), (-0.94, 0.0), (-1.12, 0.0), (-1.26, 0.0), (-1.36, 0.0),
    ]
    rings = []
    for z, inset in z_pod_spec:
        sec = sidepod_wing_section_plus_x(z, n_prof)
        if inset > 0.0:
            adj = []
            for k, p in enumerate(sec):
                w_in = smoothstep(0.0, 3.0, float(k)) * smoothstep(20.0, 17.0, float(k))
                adj.append((p[0] - inset * 0.8 * w_in, p[1] - inset * 0.6 * w_in, p[2]))
            sec = adj
        rings.append(sec)

    # -----------------------------------------------------------------------
    # Tight Horizontal Letterbox Overbite Visor (z = 0.64 -> 0.745, ZERO horn scoops!)
    # -----------------------------------------------------------------------
    # Indices 0..9 form the flat horizontal upper visor (x = 0.27..0.60, y = 0.566 -> ~0.30 m wide!).
    # Indices 10..11 round tightly down the outer letterbox corner (ONLY 0.088 m tall!).
    # Indices 12..21 form the deeply undercut swept-back lower cheek (y = 0.460 down to floor)!
    ring0 = rings[0]
    overbite_ring = []
    for k, p in enumerate(ring0):
        if k <= 10:
            # Flat-topped forward-reaching visor: +105 mm forward across horizontal top, tapering cleanly at outer corner!
            s = k / 10.0
            fwd = smoothstep(1.0, 0.65, s) * smoothstep(-0.05, 0.12, s)
            dz = 0.105 * fwd
            # Strictly flat/slight nose-down horizontal visor (NEVER curls upward!)
            dy = -0.004 * fwd
            dx = -0.004 * fwd * smoothstep(0.5, 1.0, s)
            overbite_ring.append((p[0] + dx, p[1] + dy, p[2] + dz))
        elif k == 11:
            # Tight lower outer corner of the 0.088 m tall letterbox opening (set BACK at z = 0.635!)
            overbite_ring.append((p[0] - 0.010, 0.456, 0.635))
        else:
            # Deeply recessed undercut chin sweeping cleanly backward beneath the lower letterbox tray!
            s = (k - 12) / max(1, n_prof - 1 - 12)
            dz = -0.038 * math.sin(s * math.pi * 0.85) - 0.010
            dx = -0.015 * math.sin(s * math.pi)
            overbite_ring.append((p[0] + dx, min(p[1], 0.448), p[2] + dz))

    mid_prow = [
        (lerp(a[0], b[0], 0.48), lerp(a[1], b[1], 0.48), lerp(a[2], b[2], 0.48))
        for a, b in zip(overbite_ring, ring0)
    ]

    # Rear taper down cleanly into floor deck at z = -1.36 -> -1.40
    rear_tuck = [(p[0] - 0.012, max(floor_ref_y(-1.40) + 0.006, p[1] - 0.018), -1.40) for p in rings[-1]]
    all_rings = [overbite_ring, mid_prow] + rings[1:] + [rear_tuck]

    vgrid_pod, _ = loft_grid(
        bm_half, all_rings,
        closed_u=False, closed_v=False,
        crease_u_edges={7: 0.32, 11: 0.40, 20: 0.45},
        crease_v_edges={0: 0.42, 7: 0.65, 8: 0.82, 9: 0.65},
        seam_u_edges={0, 9, 21},
        seam_v_edges={0, 8, len(all_rings) - 1},
    )

    # Close sculpted lower undercut chin cheek (k = 11..21) curving smoothly inward to monocoque sidewall!
    uc_rings = [[vgrid_pod[0][k] for k in range(11, n_prof)]]
    uc_pts_0 = [overbite_ring[k] for k in range(11, n_prof)]
    for t_in in (0.33, 0.68, 1.0):
        row = []
        for idx_u, p in enumerate(uc_pts_0):
            x_target = MONO_W_MID(p[2]) - 0.024
            px = lerp(p[0], x_target, t_in)
            # Keep top edge of undercut cheek (idx_u == 0) dead-flat horizontal at y = 0.456, z = 0.635!
            if idx_u == 0:
                py = 0.456
                pz = 0.635 - 0.012 * t_in
            else:
                py = p[1]
                pz = p[2] - 0.010 * t_in
            row.append(add_vert_car(bm_half, (px, py, pz)))
        uc_rings.append(row)
    for ir in range(len(uc_rings) - 1):
        for iu in range(len(uc_rings[0]) - 1):
            bm_half.faces.new((uc_rings[ir][iu], uc_rings[ir + 1][iu],
                               uc_rings[ir + 1][iu + 1], uc_rings[ir][iu + 1]))

    # Closed perimeter of tight horizontal letterbox mouth:
    # Top visor (k = 0..10), outer vertical corner (k = 11), flat lower tray (uc_rings[1..3][0]),
    # inboard vertical chassis wall closing back to k = 0!
    mouth_outer_verts = [vgrid_pod[0][k] for k in range(12)] + [uc_rings[1][0], uc_rings[2][0], uc_rings[3][0]]
    p_bot_in = f1.to_car(uc_rings[3][0].co)
    p_top_in = overbite_ring[0]
    for s in (0.33, 0.67):
        pm = (
            lerp(p_bot_in[0], p_top_in[0], s),
            lerp(p_bot_in[1], p_top_in[1], s),
            lerp(p_bot_in[2], p_top_in[2], s),
        )
        mouth_outer_verts.append(add_vert_car(bm_half, pm))
    mouth_outer_pts = [f1.to_car(v.co) for v in mouth_outer_verts]

    # Compute exact tight letterbox centroid (y_mid ~ 0.506, x_mid ~ 0.44)
    cx_m = sum(p[0] for p in mouth_outer_pts) / len(mouth_outer_pts)
    cy_m = sum(p[1] for p in mouth_outer_pts) / len(mouth_outer_pts)

    # Crisp 12 mm thick rolled automotive letterbox lip -> clean inner opening (~0.30 m x ~0.086 m)!
    lip_r0_pts, lip_r1_pts, lip_r2_pts = [], [], []
    for p in mouth_outer_pts:
        dx = cx_m - p[0]
        dy = cy_m - p[1]
        # Separate horizontal/vertical radial inset so thin horizontal letterbox stays uniform 12 mm thick!
        ux = 0.0 if abs(dx) < 0.02 else (1.0 if dx > 0 else -1.0) * smoothstep(0.02, 0.14, abs(dx))
        uy = 0.0 if abs(dy) < 0.015 else (1.0 if dy > 0 else -1.0) * smoothstep(0.015, 0.045, abs(dy))
        ln = math.hypot(ux, uy) or 1.0
        ux, uy = ux / ln, uy / ln
        lip_r0_pts.append((p[0] + ux * 0.004, p[1] + uy * 0.004, p[2] + 0.004))
        lip_r1_pts.append((p[0] + ux * 0.0115, p[1] + uy * 0.0115, p[2] - 0.006))
        lip_r2_pts.append((p[0] + ux * 0.0135, p[1] + uy * 0.0135, p[2] - 0.042))

    lip_r0_v = [add_vert_car(bm_half, p) for p in lip_r0_pts]
    lip_r1_v = [add_vert_car(bm_half, p) for p in lip_r1_pts]
    lip_r2_v = [add_vert_car(bm_half, p) for p in lip_r2_pts]

    nm = len(mouth_outer_verts)
    for i in range(nm):
        i2 = (i + 1) % nm
        bm_half.faces.new((mouth_outer_verts[i], lip_r0_v[i], lip_r0_v[i2], mouth_outer_verts[i2]))
        bm_half.faces.new((lip_r0_v[i], lip_r1_v[i], lip_r1_v[i2], lip_r0_v[i2]))
        bm_half.faces.new((lip_r1_v[i], lip_r2_v[i], lip_r2_v[i2], lip_r1_v[i2]))
    bm_half.edges.ensure_lookup_table()
    cl_h = get_crease_layer(bm_half)
    for i in range(nm):
        i2 = (i + 1) % nm
        for rv, cr in ((lip_r0_v, 0.42), (lip_r1_v, 0.52)):
            e = bm_half.edges.get((rv[i], rv[i2]))
            if e is not None:
                e[cl_h] = cr
                if rv is lip1_v if False else (rv is lip_r1_v):
                    e.seam = True

    # Exposed woven carbon intake throat (first 14 cm visible under the overbite visor!)
    carb_in_ring = [
        (lerp(p[0], cx_m, 0.10), lerp(p[1], cy_m, 0.14), min(p[2], 0.60) - 0.12)
        for p in lip_r2_pts
    ]
    loft_grid(bm_carb_half, [lip_r2_pts, carb_in_ring], closed_u=True, closed_v=False)

    # Exposed carbon vertical intake splitter fin inside letterbox mouth!
    sp_blade = [
        (0.43, 0.546, 0.615), (0.43, 0.468, 0.610),
        (0.43, 0.462, 0.440), (0.43, 0.535, 0.440),
    ]
    add_extruded_plate(bm_carb_half, sp_blade, (0.004, 0.0, 0.0), bevel_crease=0.75, both_sides=True)

    # Deep dark carbon_matte radiator duct + angled radiator core slats behind carbon throat
    duct_rings = [carb_in_ring]
    for dz_d, sx_d, sy_d, dy_d in ((0.18, 0.22, 0.24, -0.025), (0.36, 0.34, 0.36, -0.055)):
        duct_rings.append([
            (lerp(p[0], cx_m, sx_d), lerp(p[1], cy_m, sy_d) + dy_d, p[2] - dz_d)
            for p in carb_in_ring
        ])
    loft_grid(bm_ducts_half, duct_rings, closed_u=True, closed_v=False, cap_end=True)

    for fy in (0.35, 0.65):
        vy = lerp(0.470, 0.542, fy)
        vane_pts = [
            (0.30, vy, 0.52), (0.57, vy, 0.50),
            (0.55, vy - 0.020, 0.38), (0.30, vy - 0.020, 0.40),
        ]
        add_extruded_plate(bm_ducts_half, vane_pts, (0.0, 0.0038, 0.0), bevel_crease=0.78)

    mirror_bmesh_x(bm_half, merge_dist=2e-4)
    mirror_bmesh_x(bm_ducts_half, merge_dist=2e-4)
    mirror_bmesh_x(bm_carb_half, merge_dist=2e-4)

    _merge_bmesh_into(bm_half, bm_shell)
    _merge_bmesh_into(bm_ducts_half, bm_ducts)
    _merge_bmesh_into(bm_carb_half, bm_carbon)


def _merge_bmesh_into(src_bm, dst_bm):
    """Copy all geometry (verts, faces, creases, seams) from src_bm into dst_bm and free src_bm."""
    src_cl = src_bm.edges.layers.float.get("crease_edge")
    dst_cl = get_crease_layer(dst_bm)

    vmap = {v: dst_bm.verts.new(v.co) for v in src_bm.verts}
    for f in src_bm.faces:
        nverts = [vmap[v] for v in f.verts]
        if len(set(nverts)) == len(nverts):
            try:
                nf = dst_bm.faces.new(nverts)
                nf.smooth = f.smooth
            except ValueError:
                pass
    dst_bm.edges.ensure_lookup_table()
    for e in src_bm.edges:
        de = dst_bm.edges.get((vmap[e.verts[0]], vmap[e.verts[1]]))
        if de is not None:
            if src_cl is not None:
                de[dst_cl] = e[src_cl]
            de.seam = e.seam
            de.smooth = e.smooth
    src_bm.free()


def build_shell_and_ducts():
    """Build and return (bm_shell, bm_ducts, bm_carbon_body) ready for floor/detail assembly."""
    bm_shell = bmesh.new()
    bm_ducts = bmesh.new()
    bm_carbon_body = bmesh.new()

    build_monocoque(bm_shell, bm_ducts)
    build_engine_cover_and_rollhoop(bm_shell, bm_ducts, bm_carbon_body)
    build_sidepods(bm_shell, bm_ducts, bm_carbon_body)

    bmesh.ops.recalc_face_normals(bm_shell, faces=bm_shell.faces)
    bmesh.ops.recalc_face_normals(bm_ducts, faces=bm_ducts.faces)
    bmesh.ops.recalc_face_normals(bm_carbon_body, faces=bm_carbon_body.faces)
    return bm_shell, bm_ducts, bm_carbon_body
