"""2026 F1 carbon floor, front bib, bargeboards, Venturi fences, edge wing, diffuser, plank, and rear crash structure.

Populates:
  - bm_floor    (role: carbon)
  - bm_ducts    (role: carbon_matte — underfloor skid plank & exhaust interior)
  - bm_titanium (role: titanium — skid wear blocks, exhaust pipe, floor brackets, bib stays)
"""
import math
import bmesh
import f1
from geom import (
    Curve1D, clamp, lerp, smoothstep, linspace,
    loft_grid, mirror_bmesh_x, add_extruded_plate, add_box_car, add_tube_car,
)
from shell import floor_ref_y, _merge_bmesh_into


# ---------------------------------------------------------------------------
# Floor planform half-width curve (strictly clear of front & rear tyres!)
# Front tyre: z in [1.3475, 2.0525], |x| in [0.670, 0.950]
# Rear tyre:  z in [-2.060, -1.340], |x| in [0.575, 0.950]
# ---------------------------------------------------------------------------

FLOOR_HALF_W = Curve1D([
    (-2.40, 0.505),   # diffuser exit width (70 mm clear of rear tyre inner wall 0.575)
    (-2.05, 0.510),
    (-1.65, 0.512),   # alongside rear tyre: 63 mm clearance to tyre inner sidewall
    (-1.38, 0.515),
    (-1.30, 0.560),   # crisp rear-tyre cutout sweep (ahead of tyre z=-1.34!)
    (-1.24, 0.688),
    (-1.05, 0.702),
    (-0.55, 0.715),
    (0.05,  0.730),
    (0.50,  0.742),   # meets trailing end of 2026 front floor board cleanly
    (0.75,  0.742),
    (0.88,  0.715),   # Venturi inlet leading edge
    (0.94,  0.620),
])


def diffuser_ramp_y(z):
    """Height of the diffuser Venturi expansion ceiling (bottom surface of rear floor)."""
    y0 = floor_ref_y(z)
    if z >= -1.28:
        return y0
    t = clamp((-1.28 - z) / (-1.28 - (-2.40)), 0.0, 1.0)
    # Smooth accelerating expansion ramp: gentle throat curving up to y = 0.285 at z = -2.40
    ramp = 0.232 * (t ** 1.65)
    return y0 + ramp


def build_main_floor_and_diffuser(bm_floor):
    """Build the main carbon floor deck, Venturi inlet arch, rear-tyre cutout, and curved rear diffuser."""
    bm_half = bmesh.new()

    # Stations from Venturi leading edge (z = 0.90) back to diffuser trailing lip (z = -2.40)
    z_fl = [
        0.90, 0.85, 0.77, 0.65, 0.50, 0.30, 0.05, -0.25, -0.58,
        -0.88, -1.10, -1.21, -1.26, -1.30, -1.34, -1.39, -1.48,
        -1.60, -1.75, -1.92, -2.10, -2.26, -2.35, -2.395,
    ]
    n_x = 14  # smooth cross-floor contour with subsurf=1

    rings = []
    for z in z_fl:
        w = FLOOR_HALF_W(z)
        y_ref = floor_ref_y(z)
        y_dif = diffuser_ramp_y(z)

        # Venturi tunnel inlet arch at front of floor (z in [0.42, 0.90], outboard of bib |x| > 0.22)
        inlet_t = smoothstep(0.42, 0.90, z)
        # Rear diffuser ramp zone (z < -1.28, outboard of central keel |x| > 0.09)
        diff_t = smoothstep(-1.26, -1.55, z)
        # Central boat-tail keel rises smoothly aft of skid plank (z = -1.60 -> -2.395) to meet crash box (y = 0.258)!
        keel_t = smoothstep(-1.58, -2.395, z)
        y_keel = lerp(y_ref, 0.258, keel_t ** 1.35)

        top_pts = []
        bot_pts = []
        for i in range(n_x):
            u = i / (n_x - 1)  # 0 (x=0) .. 1 (outer edge w)
            x = u * w

            # Central tunnel / plank flat zone: |x| <= 0.16 stays flat at reference plane
            # Rear keel narrows to |x| <= 0.055 under the rear crash structure
            keel_w = lerp(0.165, 0.055, smoothstep(-1.25, -2.30, z))
            out_keel = smoothstep(keel_w - 0.025, keel_w + 0.065, x)

            # Bottom surface height:
            # - Front Venturi mouth curves up over x in [0.24, w-0.05]
            inlet_arch = inlet_t * 0.115 * smoothstep(0.20, 0.36, x) * smoothstep(w + 0.02, w - 0.08, x)
            # - Mid-floor subtle step plane (+18 mm outboard of central reference plank |x| > 0.22)
            step_plane = 0.018 * smoothstep(0.18, 0.28, x) * (1.0 - diff_t)
            # - Diffuser ramp rises smoothly outboard of tapered boat-tail central keel
            y_b = lerp(y_keel, y_dif, out_keel) + inlet_arch + step_plane
            # Outer sidewall of diffuser drops slightly down to seal diffuser edge at z < -1.35
            if z < -1.32 and u > 0.88:
                wall_t = (u - 0.88) / 0.12
                y_b = lerp(y_b, y_ref + 0.030 + 0.025 * keel_t, wall_t * smoothstep(-1.32, -1.55, z))

            # Top surface height (solid carbon deck thickness ~22 mm, tapering to 7 mm at outer edge)
            thick = lerp(0.022, 0.007, u ** 2.2)
            # Slight sculpted aero hump over front Venturi roof & diffuser tunnel roof
            y_t = y_b + thick
            # Raise rear diffuser outer box cleanly to form a crisp double-walled diffuser shroud
            if z < -1.32 and u > 0.88:
                y_t = max(y_t, y_dif + 0.016)
            # Subtle sculpted stiffening step ridge along mid floor top
            if -1.15 < z < 0.45:
                ridge = 0.008 * smoothstep(0.55, 0.68, u) * smoothstep(0.95, 0.80, u)
                y_t += ridge

            top_pts.append((x, y_t, z))
            bot_pts.append((x, y_b, z))

        # Closed cross-section on +X half: x=0 top -> outer edge top -> outer edge lip -> outer edge bot -> x=0 bot
        # Omit duplicate x=0 closing edge by leaving open at x=0 (mirror_bmesh_x welds x=0 cleanly!)
        p_edge_t = top_pts[-1]
        p_edge_b = bot_pts[-1]
        p_edge_mid = (p_edge_t[0] + 0.003, 0.5 * (p_edge_t[1] + p_edge_b[1]), z)
        ring = top_pts + [p_edge_mid] + list(reversed(bot_pts))
        rings.append(ring)

    # Loft floor half (open at x=0 so mirror_bmesh_x welds centreline cleanly!)
    edge_idx = n_x  # outer edge mid vertex
    loft_grid(
        bm_half, rings,
        closed_u=False, closed_v=False,
        crease_u_edges={edge_idx - 1: 0.65, edge_idx: 0.75, edge_idx + 1: 0.65},
        crease_v_edges={0: 0.75, len(rings) - 1: 0.85},
    )

    # Close front leading edge cap (z = 0.90) & rear trailing diffuser cap (z = -2.395) cleanly on +X half
    # Build quad caps pairing top_pts[i] to bot_pts[i] at rings[0] and rings[-1]
    for r_idx, flip in ((0, True), (len(rings) - 1, False)):
        ring = rings[r_idx]
        # Top is ring[0..n_x-1], bot (reversed) is ring[n_x+1..2*n_x]
        v_top = [bm_half.verts.new(f1.V(*ring[i])) for i in range(n_x)]
        v_bot = [bm_half.verts.new(f1.V(*ring[2 * n_x - i])) for i in range(n_x)]
        for i in range(n_x - 1):
            quad = (v_top[i], v_top[i + 1], v_bot[i + 1], v_bot[i])
            if flip:
                quad = tuple(reversed(quad))
            try:
                bm_half.faces.new(quad)
            except ValueError:
                pass

    # -----------------------------------------------------------------------
    # Rear Diffuser Vertical Sidewalls, Double-Element Gurney Lip & Strakes
    # -----------------------------------------------------------------------
    # 1) Crisp outer diffuser end-wall & upturned double-lip gurney at z = -2.395
    # Upper gurney flap across diffuser exit (x from 0.08 to 0.505, y ~ 0.305)
    gurney_rings = []
    for x in linspace(0.068, 0.506, 10):
        yd = diffuser_ramp_y(-2.395)
        gurney_rings.append([
            (x, yd + 0.014, -2.345),
            (x, yd + 0.022, -2.398),
            (x, yd + 0.036, -2.412),  # crisp 14 mm upturned gurney lip reaching tail_z ~ -2.41!
            (x, yd + 0.032, -2.416),
            (x, yd + 0.012, -2.398),
            (x, yd + 0.008, -2.345),
        ])
    loft_grid(bm_half, gurney_rings, closed_u=True, closed_v=False,
              crease_u_edges={2: 0.85, 3: 0.85}, cap_start=True, cap_end=True)

    # Outer diffuser vertical skirt wall at x = 0.506 (seals diffuser outer edge from z = -1.36 to -2.40)
    skirt_outline = [
        (0.506, floor_ref_y(-1.36) + 0.008, -1.36),
        (0.506, floor_ref_y(-1.90) + 0.015, -1.90),
        (0.506, floor_ref_y(-2.39) + 0.045, -2.395),
        (0.506, diffuser_ramp_y(-2.395) + 0.028, -2.395),
        (0.506, diffuser_ramp_y(-1.90) + 0.022, -1.90),
        (0.506, floor_ref_y(-1.36) + 0.036, -1.36),
    ]
    add_extruded_plate(bm_half, skirt_outline, (-0.008, 0.0, 0.0), bevel_crease=0.82)

    # 2) Twin tall aerodynamic diffuser strakes per side (x = 0.22 and x = 0.37)
    for x_st, z_start in ((0.225, -1.48), (0.370, -1.42)):
        strake_outline = []
        z_pts = linspace(z_start, -2.385, 8)
        # Top edge tucked cleanly into diffuser ceiling (+10 mm inside roof)
        for z in z_pts:
            strake_outline.append((x_st, diffuser_ramp_y(z) + 0.010, z))
        # Bottom edge sweeps down to maintain clean ground clearance (y ~ 0.072 -> 0.105)
        for z in reversed(z_pts):
            t = clamp((z_start - z) / (z_start - (-2.385)), 0.0, 1.0)
            y_bot = lerp(floor_ref_y(z) + 0.012, 0.110, t ** 1.4)
            strake_outline.append((x_st, y_bot, z))
        add_extruded_plate(bm_half, strake_outline, (0.006, 0.0, 0.0), bevel_crease=0.85, both_sides=True)

    # 3) Rear tyre-squirt cutout upturned flick right ahead of rear tyre (z = -1.24..-1.32, x = 0.56..0.70)
    flick_pts = [
        (0.688, floor_ref_y(-1.24) + 0.018, -1.235),
        (0.560, floor_ref_y(-1.30) + 0.018, -1.300),
        (0.555, floor_ref_y(-1.30) + 0.072, -1.308),
        (0.682, floor_ref_y(-1.24) + 0.056, -1.248),
    ]
    add_extruded_plate(bm_half, flick_pts, (0.0, 0.0, 0.006), bevel_crease=0.82)

    mirror_bmesh_x(bm_half, merge_dist=2e-4)
    _merge_bmesh_into(bm_half, bm_floor)


def build_front_bib_and_fences(bm_floor, bm_titanium):
    """Build front bib / T-tray splitter, 2026 in-washing floor boards, Venturi inlet fences, and floor edge wings."""
    bm_half = bmesh.new()
    bm_ti_half = bmesh.new()

    # -----------------------------------------------------------------------
    # 1) Front Bib / T-Tray Splitter (z = 1.38 back to 0.85)
    # -----------------------------------------------------------------------
    z_bib = [1.380, 1.355, 1.300, 1.200, 1.060, 0.920, 0.840]
    bib_w = Curve1D([
        (0.840, 0.245),
        (1.060, 0.210),
        (1.250, 0.168),
        (1.345, 0.145),
        (1.372, 0.115),
        (1.380, 0.065),
    ])
    bib_rings = []
    for z in z_bib:
        w = bib_w(z)
        yb = floor_ref_y(z)
        # Sleek thin leading splitter lip (12 mm) ramping up smoothly into lower monocoque keel
        yt_c = yb + lerp(0.014, 0.052, smoothstep(1.38, 0.88, z))
        yt_e = yb + lerp(0.011, 0.024, smoothstep(1.38, 0.90, z))
        ring = [
            (0.0,       yt_c,            z),
            (w * 0.55,  lerp(yt_c, yt_e, 0.45), z),
            (w * 0.96,  yt_e,            z),
            (w,         0.5 * (yt_e + yb), z),
            (w * 0.96,  yb,              z),
            (w * 0.50,  yb,              z),
            (0.0,       yb,              z),
        ]
        bib_rings.append(ring)
    loft_grid(bm_half, bib_rings, closed_u=False, closed_v=False,
              crease_u_edges={2: 0.70, 3: 0.75, 4: 0.70},
              crease_v_edges={0: 0.75, len(bib_rings) - 1: 0.70})
    # Cap front bib leading face cleanly
    r0 = bib_rings[0]
    for i in range(3):
        v0 = bm_half.verts.new(f1.V(*r0[i]))
        v1 = bm_half.verts.new(f1.V(*r0[i + 1]))
        v2 = bm_half.verts.new(f1.V(*r0[6 - (i + 1)]))
        v3 = bm_half.verts.new(f1.V(*r0[6 - i]))
        try:
            bm_half.faces.new((v0, v3, v2, v1))
        except ValueError:
            pass

    # Twin sleek rearward-angled machined titanium bib stay struts connecting bib to under-nose keel!
    add_tube_car(
        bm_ti_half,
        [(0.068, 0.044, 1.24), (0.088, 0.140, 1.31)],
        radii=0.0040, n_seg=10, cap_start=True, cap_end=True,
    )

    # -----------------------------------------------------------------------
    # 2) 2026 In-Washing Front Floor Board / Bargeboard (z = 1.12 to 0.48)
    # -----------------------------------------------------------------------
    # Sweeps from outer forward prow (x = 0.805, z = 1.11) smoothly inward/rearward to
    # main floor edge (x = 0.742, z = 0.50). Well clear of front tyre (rear edge z = 1.3475)!
    z_bb = linspace(1.11, 0.48, 12)
    bb_x_curve = Curve1D([
        (0.48, 0.742),
        (0.65, 0.752),
        (0.85, 0.778),
        (1.02, 0.802),
        (1.11, 0.812),
    ])
    bb_h_curve = Curve1D([
        (0.48, 0.072),
        (0.58, 0.105),
        (0.72, 0.185),
        (0.88, 0.278),
        (1.02, 0.305),
        (1.09, 0.296),
        (1.11, 0.265),
    ])
    # Sculpted curved vertical board (8 mm thick tapered to 4 mm at top & leading edge)
    bb_rings = []
    for z in z_bb:
        xb = bb_x_curve(z)
        yh = bb_h_curve(z)
        yb = floor_ref_y(z) + 0.006
        ym = lerp(yb, yh, 0.55)
        # Subtle outward camber at top edge for dynamic 2026 in-wash flow look
        dx_top = -0.018 * smoothstep(0.50, 1.05, z)
        t_half = 0.0045
        ring = [
            (xb + dx_top,          yh,        z),
            (xb + dx_top + t_half, yh - 0.005, z),
            (xb + t_half,          ym,        z),
            (xb + t_half,          yb,        z),
            (xb - t_half,          yb,        z),
            (xb - t_half,          ym,        z),
            (xb + dx_top - t_half, yh - 0.005, z),
        ]
        bb_rings.append(ring)
    loft_grid(bm_half, bb_rings, closed_u=True, closed_v=False,
              crease_u_edges={0: 0.75, 3: 0.75, 4: 0.75},
              crease_v_edges={0: 0.80, len(bb_rings) - 1: 0.80},
              cap_start=True, cap_end=True)

    # Horizontal bargeboard footplate (sits cleanly at floor reference height along base of floor board)
    fp_rings = []
    for z in z_bb:
        xb = bb_x_curve(z)
        yb = floor_ref_y(z) + 0.002
        # Extends slightly outboard (+25 mm) with crisp upturned outer edge curl, and inboard onto floor edge
        x_in = min(xb - 0.14, FLOOR_HALF_W(clamp(z, 0.48, 0.90)) - 0.03)
        x_out = xb + 0.028 * smoothstep(0.50, 0.98, z)
        fp_rings.append([
            (x_in,  yb + 0.012, z),
            (xb,    yb + 0.012, z),
            (x_out, yb + 0.022, z),  # upturned outer curl
            (x_out, yb + 0.012, z),
            (xb,    yb,         z),
            (x_in,  yb,         z),
        ])
    loft_grid(bm_half, fp_rings, closed_u=True, closed_v=False,
              crease_u_edges={2: 0.80, 3: 0.80},
              crease_v_edges={0: 0.80, len(fp_rings) - 1: 0.80},
              cap_start=True, cap_end=True)

    # Twin crisp horizontal aero turning vanes on the inside face of the floor board
    for y_v, z_f, z_r in ((0.145, 0.98, 0.74), (0.215, 1.02, 0.80)):
        x_f = bb_x_curve(z_f) - 0.006
        x_r = bb_x_curve(z_r) - 0.006
        vane_pts = [
            (x_f, y_v, z_f),
            (x_f - 0.085, y_v + 0.010, z_f - 0.025),
            (x_r - 0.065, y_v - 0.018, z_r),
            (x_r, y_v - 0.015, z_r),
        ]
        add_extruded_plate(bm_half, vane_pts, (0.0, 0.005, 0.0), bevel_crease=0.85)

    # -----------------------------------------------------------------------
    # 3) Three Curved Underfloor Venturi Inlet Fences (z = 0.93 to 0.42)
    # -----------------------------------------------------------------------
    for x_base, h_lead, sweep_out in (
        (0.335, 0.165, 0.055),
        (0.475, 0.178, 0.075),
        (0.615, 0.168, 0.065),
    ):
        z_fn = linspace(0.93, 0.44, 8)
        fn_rings = []
        for idx, z in enumerate(z_fn):
            t = idx / (len(z_fn) - 1)
            # Sweeps smoothly outward as it travels aft inside the Venturi mouth
            xf = x_base + sweep_out * (t ** 1.35)
            yb = floor_ref_y(z) + 0.006
            # Leading nose tall (~0.17 m), tapering smoothly under floor roof aft
            yt = lerp(h_lead, yb + 0.032, smoothstep(0.05, 0.88, t))
            if idx == 0:
                yt -= 0.018  # rounded aero leading nose
            th = 0.0038
            fn_rings.append([
                (xf,      yt,       z),
                (xf + th, yt - 0.005, z),
                (xf + th, yb,       z),
                (xf - th, yb,       z),
                (xf - th, yt - 0.005, z),
            ])
        loft_grid(bm_half, fn_rings, closed_u=True, closed_v=False,
                  crease_u_edges={0: 0.75, 2: 0.80, 3: 0.80},
                  crease_v_edges={0: 0.80, len(fn_rings) - 1: 0.80},
                  cap_start=True, cap_end=True)

    # -----------------------------------------------------------------------
    # 4) Articulated Floor Edge Wing + Titanium Support Brackets (z = 0.36 .. -1.10)
    # -----------------------------------------------------------------------
    z_ew = linspace(0.36, -1.10, 16)
    ew_rings = []
    for idx, z in enumerate(z_ew):
        t = idx / (len(z_ew) - 1)
        w_fl = FLOOR_HALF_W(z)
        yb = floor_ref_y(z) + 0.018
        # Floats outboard with a crisp 10 mm aero slot gap, scrolled slightly upward along outer tip!
        x_in = w_fl + 0.009
        # Gentle width envelope: tapers smoothly into floor at both ends
        wing_chord = 0.044 * math.sin(clamp(t, 0.0, 1.0) * math.pi) ** 0.35
        x_out = x_in + max(0.008, wing_chord)
        # Forward scoop rises slightly higher to catch outwash air
        scoop_y = 0.026 * smoothstep(0.45, 0.0, t) + 0.012
        ew_rings.append([
            (x_in,                 yb + scoop_y * 0.55 + 0.005, z),
            (lerp(x_in, x_out, 0.5), yb + scoop_y * 0.85 + 0.006, z),
            (x_out,                yb + scoop_y + 0.010, z),
            (x_out,                yb + scoop_y + 0.003, z),
            (lerp(x_in, x_out, 0.5), yb + scoop_y * 0.85, z),
            (x_in,                 yb + scoop_y * 0.55, z),
        ])
    loft_grid(bm_half, ew_rings, closed_u=True, closed_v=False,
              crease_u_edges={2: 0.80, 3: 0.80},
              crease_v_edges={0: 0.80, len(ew_rings) - 1: 0.80},
              cap_start=True, cap_end=True)

    # 4 machined titanium L-brackets bridging the 10 mm slot between main floor and edge wing!
    for z_br in (0.20, -0.18, -0.56, -0.94):
        w_fl = FLOOR_HALF_W(z_br)
        yb = floor_ref_y(z_br) + 0.020
        add_box_car(bm_ti_half, w_fl - 0.014, w_fl + 0.024, yb, yb + 0.009, z_br - 0.008, z_br + 0.008, crease=0.85)

    mirror_bmesh_x(bm_half, merge_dist=2e-4)
    mirror_bmesh_x(bm_ti_half, merge_dist=2e-4)
    _merge_bmesh_into(bm_half, bm_floor)
    _merge_bmesh_into(bm_ti_half, bm_titanium)


def build_skid_plank(bm_ducts, bm_titanium):
    """Build regulation 300 mm wide, 10 mm thick centreline skid plank + flush titanium skid wear blocks."""
    S = f1.SPEC
    thick = S['plank_thickness']  # 0.010 m
    hw = 0.150                    # 300 mm regulation width

    # Plank runs from front bib nose (z = 1.32) back to rear diffuser throat (z = -1.60)
    z_pl = [1.32, 1.24, 0.90, 0.30, -0.30, -0.90, -1.30, -1.52, -1.60]
    rings = []
    for z in z_pl:
        y_top = floor_ref_y(z) + 0.002  # overlaps floor underside by 2 mm
        y_bot = floor_ref_y(z) - thick
        # Taper nose tip of plank cleanly to follow bib outline
        w = hw * smoothstep(1.36, 1.20, z) if z > 1.20 else hw
        w = max(0.065, w)
        if z < -1.45:
            w = lerp(hw, 0.075, smoothstep(-1.45, -1.60, z))
        rings.append([
            (-w, y_top, z),
            (w,  y_top, z),
            (w,  y_bot, z),
            (-w, y_bot, z),
        ])
    loft_grid(bm_ducts, rings, closed_u=True, closed_v=False,
              crease_u_edges={0: 0.85, 1: 0.85, 2: 0.85, 3: 0.85},
              crease_v_edges={0: 0.85, len(rings) - 1: 0.85},
              cap_start=True, cap_end=True)

    # 6 flush titanium skid wear blocks along the plank bottom (protruding 1.5 mm below plank for crisp metallic glint!)
    skid_zones = [
        (1.26, 1.10, 0.085),
        (0.75, 0.55, 0.115),
        (0.15, -0.05, 0.115),
        (-0.45, -0.65, 0.115),
        (-1.05, -1.25, 0.115),
        (-1.38, -1.54, 0.085),
    ]
    for z0, z1, sw in skid_zones:
        ym = floor_ref_y(0.5 * (z0 + z1)) - thick
        add_box_car(bm_titanium, -sw, sw, ym - 0.0015, ym + 0.004, z1, z0, crease=0.88)


def build_gearbox_and_crash_structure(bm_floor, bm_ducts, bm_titanium):
    """Build carbon gearbox housing, tapered rear impact/crash structure (rain light mount), and titanium exhaust."""
    # Rear impact structure + gearbox casing (z = -1.42 down to -2.395)
    # Must leave clean vertical rear boss centred on SPEC['rain_light'] = (0.0, 0.34, -2.40)
    # and clean top mating spine for rear wing pylons (z = -1.90..-2.25, y ~ 0.42..0.46)!
    z_gb = [-1.42, -1.60, -1.78, -1.94, -2.10, -2.26, -2.37, -2.395]
    gb_w = Curve1D([
        (-2.395, 0.050),  # crisp narrow rear crash box tip (100 mm wide -> frames rain light cleanly!)
        (-2.22,  0.058),
        (-1.98,  0.072),  # clear space for rear beam wing & rear wing pylons
        (-1.75,  0.118),  # gearbox casing between rear wishbones
        (-1.42,  0.168),  # blends seamlessly inside rear coke-bottle tail
    ])
    gb_yt = Curve1D([
        (-2.395, 0.415),  # crash box top (rain light centre y = 0.34 sits cleanly centred in [0.265, 0.415]!)
        (-2.20,  0.424),
        (-1.95,  0.442),
        (-1.72,  0.478),
        (-1.42,  0.505),
    ])
    gb_yb = Curve1D([
        (-2.395, 0.265),  # crash box bottom (meets diffuser boat-tail keel cleanly!)
        (-2.20,  0.232),
        (-1.95,  0.185),
        (-1.70,  0.125),
        (-1.42,  0.085),
    ])

    n_gb = 16
    gb_rings = []
    for z in z_gb:
        w = gb_w(z)
        yt = gb_yt(z)
        yb = gb_yb(z)
        ym = 0.5 * (yt + yb)
        ry = 0.5 * (yt - yb)
        ring = []
        for k in range(n_gb):
            ang = 2.0 * math.pi * k / n_gb
            # Rounded-rectangle / octagonal structural carbon crash box profile (p = 3.8)
            s = math.sin(ang)
            c = math.cos(ang)
            ss = 1.0 if s >= 0 else -1.0
            sc = 1.0 if c >= 0 else -1.0
            e = 2.0 / 3.8
            px = ss * w * (abs(s) ** e)
            py = ym + sc * ry * (abs(c) ** e)
            ring.append((px, py, z))
        gb_rings.append(ring)

    loft_grid(
        bm_floor, gb_rings,
        closed_u=True, closed_v=False,
        crease_v_edges={len(gb_rings) - 1: 0.88},  # crisp vertical rear rain-light face at z = -2.395!
        cap_start=True, cap_end=True,
    )

    # Subtle machined rear jack point / crash-box collar ring around rain-light perimeter
    # (framed around y in [0.28, 0.40], x in [-0.042, 0.042], leaving centre recessed flush at z=-2.395 for rain_light!)
    add_box_car(bm_titanium, -0.022, 0.022, 0.252, 0.268, -2.385, -2.310, crease=0.85)  # rear jack pickup tab under crash box!

    # Central hollow titanium exhaust tailpipe emerging cleanly above gearbox at y = 0.500, z = -1.78 .. -2.01!
    ex_spine = [(0.0, 0.505, -1.78), (0.0, 0.502, -1.90), (0.0, 0.498, -2.01)]
    add_tube_car(
        bm_titanium, ex_spine, radii=0.046, n_seg=24,
        crease_ends=0.85, wall_thickness=0.0038,
    )
    # Dark soot-lined interior cap deep inside exhaust pipe (Body_ducts)
    add_tube_car(
        bm_ducts, [(0.0, 0.504, -1.78), (0.0, 0.501, -1.96)],
        radii=0.0415, n_seg=20, cap_start=True, cap_end=False, crease_ends=0.8,
    )


def build_floor_assembly(bm_floor, bm_ducts, bm_titanium):
    """Build the complete carbon floor, aero fences, diffuser, plank, gearbox, and exhaust."""
    build_main_floor_and_diffuser(bm_floor)
    build_front_bib_and_fences(bm_floor, bm_titanium)
    build_skid_plank(bm_ducts, bm_titanium)
    build_gearbox_and_crash_structure(bm_floor, bm_ducts, bm_titanium)
