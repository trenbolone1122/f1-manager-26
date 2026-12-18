"""
tyre_geom.py — Analytical 18-inch F1 tyre carcass + compound sidewall band.

All geometry is built directly in local wheel coordinates around (0, 0, 0)
(wheel spin axis = local X, up = +Y, forward = +Z in car frame; converted to
Blender local coordinates (lx, -lz, ly) so that after glTF export:
  car +X = Blender +X (axle out for FL/RL, axle in for FR/RR)
  car +Y = Blender +Z (up)
  car +Z = Blender -Y (forward)

Supports lod = 0 (hero), 1 (mid, ~5k/wheel total), 2 (far, ~1.2k/wheel total).
Zero negative scales: left (+1) and right (-1) sides mirror cleanly with outward
winding and non-mirrored upright sidewall lettering on both sides.
"""
import math
import bpy
import bmesh
from mathutils import Vector

# Wheel geometry constants (car frame, metres)
FRONT_TYRE_WIDTH = 0.33445
FRONT_TYRE_RADIUS = 0.35946
FRONT_AXLE_X = 0.76350
FRONT_AXLE_Z = 1.75500

REAR_TYRE_WIDTH = 0.42630
REAR_TYRE_RADIUS = 0.35939
REAR_AXLE_X = 0.72771
REAR_AXLE_Z = -1.64502

RIM_BEAD_R = 0.2286  # 18-inch rim outer flange radius (m)


def _catmull_interp(xs, ys, x):
    """Monotonic-clamped piecewise cubic interpolation for smooth profile curves."""
    n = len(xs)
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    # Locate interval
    i = 0
    while i < n - 2 and xs[i + 1] < x:
        i += 1
    x0, x1 = xs[i], xs[i + 1]
    h = max(x1 - x0, 1e-9)
    t = (x - x0) / h

    # Finite-difference tangents with Fritsch-Carlson clamping (zero overshoot!)
    def slope(k):
        if k == 0:
            return (ys[1] - ys[0]) / max(xs[1] - xs[0], 1e-9)
        if k == n - 1:
            return (ys[-1] - ys[-2]) / max(xs[-1] - xs[-2], 1e-9)
        d0 = (ys[k] - ys[k - 1]) / max(xs[k] - xs[k - 1], 1e-9)
        d1 = (ys[k + 1] - ys[k]) / max(xs[k + 1] - xs[k], 1e-9)
        if d0 * d1 <= 0.0:
            return 0.0
        return 0.5 * (d0 + d1)

    m0 = slope(i)
    m1 = slope(i + 1)
    t2 = t * t
    t3 = t2 * t
    h00 = 2 * t3 - 3 * t2 + 1
    h10 = t3 - 2 * t2 + t
    h01 = -2 * t3 + 3 * t2
    h11 = t3 - t2
    return h00 * ys[i] + h10 * h * m0 + h01 * ys[i + 1] + h11 * h * m1


# Normalized radial sidewall profile dx_out/hw as a function of radius r (m),
# from rim bead flange (0.2286 m) through sculpted rim-protector lip (0.238 m),
# concave lower-sidewall waist (0.245 m), full mid-sidewall bulge (0.285 m),
# into upper shoulder transition (0.315 m).
_SW_R = [0.2286, 0.2340, 0.2385, 0.2450, 0.2550, 0.2650, 0.2750, 0.2850, 0.2950, 0.3050, 0.3150]
_SW_F = [0.9358, 0.9395, 0.9420, 0.9358, 0.9612, 0.9794, 0.9910, 0.9926, 0.9845, 0.9678, 0.9410]

# Normalized tread crown radius r as a function of |dx|/hw in [0.0, 0.941]
_TR_F = [0.000, 0.100, 0.200, 0.300, 0.400, 0.500, 0.600, 0.700, 0.800, 0.850, 0.900, 0.941]
_TR_R = [0.3594, 0.3591, 0.3586, 0.3576, 0.3561, 0.3540, 0.3512, 0.3474, 0.3420, 0.3339, 0.3253, 0.3150]


def outer_sidewall_x(r, half_w):
    """Return local axial distance (+X direction) of the outer sidewall at radius r."""
    return half_w * _catmull_interp(_SW_R, _SW_F, r)


def inner_sidewall_x(r, half_w):
    """Return local axial distance (-X direction, negative value) of inner sidewall at radius r."""
    return -(half_w * _catmull_interp(_SW_R, _SW_F, r) + 0.0006)


def tread_crown_r(abs_frac, outer_r):
    """Return radial height r at normalized axial coordinate |dx|/hw in [0, 0.941]."""
    scale = outer_r / 0.3594
    return scale * _catmull_interp(_TR_F, _TR_R, abs_frac)


def tyre_profile_points(outer_r, rim_r, width, lod=0):
    """
    Generate ordered cross-section profile points (x_local, r, region, u_param)
    starting from inner bead seat -> inner sidewall -> inner shoulder -> tread crown
    -> outer shoulder -> outer sidewall -> outer bead seat.

    x_local > 0 = outboard (visible side), x_local < 0 = inboard.
    region in ('inner_sw', 'tread', 'outer_sw').
    """
    hw = 0.5 * width
    pts = []

    if lod == 0:
        n_sw = 11
        n_tr_half = 10
    elif lod == 1:
        n_sw = 6
        n_tr_half = 5
    else:
        n_sw = 3
        n_tr_half = 2

    r_sh = 0.3150 * (outer_r / 0.3594)
    r_bead_seat = rim_r - 0.0055

    # 1. Inner bead lip (tucked snugly onto rim bead seat)
    pts.append((-(hw * 0.895), r_bead_seat, 'inner_sw', 0.0))
    pts.append((inner_sidewall_x(rim_r, hw), rim_r, 'inner_sw', 0.02))

    # 2. Inner sidewall from rim_r to r_sh
    for k in range(1, n_sw + 1):
        t = k / n_sw
        r = rim_r + t * (r_sh - rim_r)
        # Map r smoothly into normalized sidewall UV [0.04..0.98]
        x = inner_sidewall_x(r, hw)
        pts.append((x, r, 'inner_sw', 0.04 + 0.94 * t))

    # 3. Tread surface from inner shoulder (-0.941) across crown (0) to outer shoulder (+0.941)
    # Use cosine-clustered spacing near shoulders so curvature stays crisp even at LOD1/LOD2!
    f_max = 0.941
    fracs = []
    for k in range(-n_tr_half, n_tr_half + 1):
        s = k / n_tr_half  # -1..+1
        # Mild shoulder clustering: blend linear + sin
        s_cl = 0.65 * s + 0.35 * math.sin(0.5 * math.pi * s)
        fracs.append(f_max * s_cl)

    for idx_f, f in enumerate(fracs):
        x = hw * f
        if f < 0.0:
            x -= 0.0006 * abs(f / f_max)
        r = tread_crown_r(abs(f), outer_r)
        # Tread v maps from 0.52 (inner shoulder) -> 0.98 (outer shoulder)
        v_t = 0.52 + 0.46 * (0.5 + 0.5 * (f / f_max))
        pts.append((x, r, 'tread', v_t))

    # 4. Outer sidewall from r_sh down to rim_r
    for k in range(n_sw - 1, -1, -1):
        t = k / n_sw
        r = rim_r + t * (r_sh - rim_r)
        x = outer_sidewall_x(r, hw)
        pts.append((x, r, 'outer_sw', 0.04 + 0.94 * t))

    # 5. Outer bead lip (seals cleanly against rim bead lip)
    pts.append((hw * 0.895, r_bead_seat, 'outer_sw', 0.0))

    return pts


def _to_blender_local(lx, ly, lz):
    """Car-frame local offset (x=axle, y=up, z=forward) -> Blender local (x, -z, y)."""
    return Vector((lx, -lz, ly))


def build_tyre_mesh(name, outer_r, rim_r, width, side_sign, mat_tyre, lod=0):
    """
    Build tyre mesh in local wheel coordinates.
    side_sign: +1 for Left (FL/RL, outboard = +X), -1 for Right (FR/RR, outboard = -X).
    """
    n_circ = {0: 88, 1: 36, 2: 20}[lod]
    prof = tyre_profile_points(outer_r, rim_r, width, lod=lod)
    n_prof = len(prof)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    # Create vertices ring by ring around circumference
    # phi = 0 at top (+Y), advancing toward forward (+Z) as phi increases:
    # ly = r * cos(phi), lz = r * sin(phi)
    rings = []
    for i in range(n_circ):
        phi = 2.0 * math.pi * i / n_circ
        c_phi = math.cos(phi)
        s_phi = math.sin(phi)
        ring = []
        for x_local, r, _reg, _up in prof:
            lx = side_sign * x_local
            ly = r * c_phi
            lz = r * s_phi
            ring.append(bm.verts.new(_to_blender_local(lx, ly, lz)))
        rings.append(ring)

    # Helper to compute UV for a profile point at circumference index i (allowing i == n_circ for seam wrap)
    def calc_uv(p_idx, i_ang, face_reg):
        _x, _r, _reg, u_param = prof[p_idx]
        phi = 2.0 * math.pi * i_ang / n_circ
        if face_reg == 'tread':
            u = i_ang / n_circ
            v = u_param
            return (u, v)
        # Sidewall polar ring UV:
        # Outer sidewall centered at (0.25, 0.25), inner sidewall at (0.75, 0.25).
        # Active radius in UV space: r_in = 0.145, r_out = 0.232.
        # Non-mirrored upright lettering on BOTH left (+1) and right (-1) sides:
        # theta_cw = -side_sign * phi (0 at 12 o'clock, +pi/2 at 3 o'clock viewed from outside).
        r_uv = 0.145 + u_param * (0.232 - 0.145)
        if face_reg == 'outer_sw':
            theta_cw = -side_sign * phi
            cu, cv = 0.25, 0.25
        else:
            theta_cw = side_sign * phi
            cu, cv = 0.75, 0.25
        u = cu + r_uv * math.sin(theta_cw)
        v = cv + r_uv * math.cos(theta_cw)
        return (u, v)

    # Create quad faces with outward normals on BOTH sides (no negative scale!)
    for i in range(n_circ):
        i_next = (i + 1) % n_circ
        r0 = rings[i]
        r1 = rings[i_next]
        for j in range(n_prof - 1):
            reg0 = prof[j][2]
            reg1 = prof[j + 1][2]
            if reg0 == 'tread' and reg1 == 'tread':
                f_reg = 'tread'
            elif reg0 == 'outer_sw' or reg1 == 'outer_sw':
                f_reg = 'outer_sw'
            else:
                f_reg = 'inner_sw'

            # Winding check:
            # As j increases on left side (side_sign = +1), x goes -hw -> +hw (along +X).
            # As i increases, phi advances from +Y toward +Z (in Blender: +Z toward -Y).
            # Cross(d/dphi, d/dj) on outer tread points radially OUTWARD when side_sign = +1!
            if side_sign > 0:
                verts = (r0[j], r1[j], r1[j + 1], r0[j + 1])
                uvs = (
                    calc_uv(j, i, f_reg),
                    calc_uv(j, i + 1, f_reg),
                    calc_uv(j + 1, i + 1, f_reg),
                    calc_uv(j + 1, i, f_reg),
                )
            else:
                verts = (r0[j], r0[j + 1], r1[j + 1], r1[j])
                uvs = (
                    calc_uv(j, i, f_reg),
                    calc_uv(j + 1, i, f_reg),
                    calc_uv(j + 1, i + 1, f_reg),
                    calc_uv(j, i + 1, f_reg),
                )

            f = bm.faces.new(verts)
            f.smooth = True
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_tyre)
    return obj


def build_tyre_band_mesh(name, outer_r, rim_r, width, side_sign, mat_band, lod=0):
    """
    Build the outer sidewall compound colour & lettering ring (`TyreBand_XX`).
    Sits 1.2 mm proudly outside the exact analytical outer sidewall curve so it
    never clips or z-fights at any LOD, with clean ring UVs:
      u = 0..1 around circumference (clockwise from 12 o'clock viewed from outside,
          so lettering reads left-to-right upright on BOTH left and right sides!)
      v = 0..1 from inner edge to outer edge of the ring.
    """
    n_circ = {0: 88, 1: 36, 2: 20}[lod]
    n_rad = {0: 4, 1: 2, 2: 1}[lod]

    hw = 0.5 * width
    r_sh = 0.3150 * (outer_r / 0.3594)
    # Match outer sidewall mid-band rn in [0.30..0.74]
    r_inner = rim_r + 0.30 * (r_sh - rim_r)
    r_outer = rim_r + 0.74 * (r_sh - rim_r)
    offset = 0.0012  # 1.2 mm proud of outer sidewall

    rad_pts = []
    for k in range(n_rad + 1):
        t = k / n_rad
        r = r_inner + t * (r_outer - r_inner)
        x = outer_sidewall_x(r, hw) + offset
        rad_pts.append((x, r, t))

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')

    rings = []
    for i in range(n_circ):
        phi = 2.0 * math.pi * i / n_circ
        c_phi = math.cos(phi)
        s_phi = math.sin(phi)
        ring = []
        for x_local, r, _v in rad_pts:
            lx = side_sign * x_local
            ly = r * c_phi
            lz = r * s_phi
            ring.append(bm.verts.new(_to_blender_local(lx, ly, lz)))
        rings.append(ring)

    # Ring UV u advances CLOCKWISE viewed from outside (theta_cw = -side_sign * phi):
    # - On left side (side_sign = +1): as phi goes 0 -> 2pi (12 -> 9 -> 6 -> 3), clockwise u goes 1 -> 0.
    # - On right side (side_sign = -1): as phi goes 0 -> 2pi (12 -> 3 -> 6 -> 9), clockwise u goes 0 -> 1.
    for i in range(n_circ):
        i_next = (i + 1) % n_circ
        r0 = rings[i]
        r1 = rings[i_next]

        if side_sign > 0:
            u0 = 1.0 - (i / n_circ)
            u1 = 1.0 - ((i + 1) / n_circ)
        else:
            u0 = i / n_circ
            u1 = (i + 1) / n_circ

        for j in range(n_rad):
            v0 = rad_pts[j][2]
            v1 = rad_pts[j + 1][2]
            if side_sign > 0:
                # Outward normal = +X: (r0[j], r0[j+1], r1[j+1], r1[j])
                verts = (r0[j], r0[j + 1], r1[j + 1], r1[j])
                uvs = ((u0, v0), (u0, v1), (u1, v1), (u1, v0))
            else:
                # Outward normal = -X
                verts = (r0[j], r1[j], r1[j + 1], r0[j + 1])
                uvs = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))

            f = bm.faces.new(verts)
            f.smooth = True
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_band)
    return obj
