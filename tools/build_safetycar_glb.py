"""
Procedural CAD builder for the F1 Manager 26 original modern GT Safety Car ("Apex GT-SC").
100% original geometry, proportions, and styling (no real OEM silhouette or brand badges).

Outputs one multi-LOD GLB with 5 named meshes ready for meshopt compression:
  - SC_Body_LOD0    (broadcast GT coupe body, smooth DLO glass, conformal lights, carbon aero, swan-neck wing, arched lightbar, calipers)
  - SC_Wheel_LOD0   (single wheel prototype at origin for 4x InstancedMesh: contoured tyre + 10-spoke Y-split rim + rotor)
  - SC_Body_LOD1    (mid-distance sculpted body + aero + lightbar, ~4.5k tris)
  - SC_Wheel_LOD1   (mid-distance wheel prototype for 4x InstancedMesh, ~650 tris)
  - SC_Merged_LOD2  (far TV single-draw-call merged body + 4 static wheels, ~1.8k tris)

Coordinate convention in exported glTF (+Y up, +Z forward, +X left, ground y=0):
  Blender build frame uses +X left, -Y forward, +Z up so glTF export (export_yup=True)
  writes exact Three.js coordinates: glTF(x, y, z) = Blender(x, z, -y).

Vertex attribute packing (COLOR_0 linear FLOAT_COLOR RGBA on CORNER domain):
  Body meshes:
    R = material zone:
        0.00 = clearcoat metallic car paint (drive-build paint shader + livery UV)
        0.25 = satin exposed carbon / grilles / dark rubber trim / wheel wells
        0.50 = flush dark tinted glass (interior shadow + clearcoat sky reflection)
        0.75 = brushed titanium / metallic exhaust / mirror glass / brake caliper accent
        1.00 = emissive light optics / polycarbonate roof lightbar
    G = emissive / sub-zone channel ID:
        (when R == 1.00):
          0.10 = LED DRL boomerang
          0.20 = Headlight main projector
          0.32 = Rear LED tail light blade
          0.45 = Brake light cluster + high-mount stop lamp (CHMSL)
          0.56 = Central pulsing FIA rain light
          0.68 = Roof lightbar Left bank (amber/green)
          0.78 = Roof lightbar Right bank (amber/green)
          0.88 = Roof lightbar Center bank (amber/green)
          0.98 = Roof lightbar center SAFETY CAR backlit plate
        (when R == 0.75):
          0.20 = brushed titanium exhaust / mirror glass / reflector
          0.80 = anodized motorsport gold brake caliper
    B = baked physical ambient occlusion (BVH hemisphere + ground bounce)
    A = panel shut-line / crevice mask (1.0 = open surface, 0.0 = recessed shut line / dark recess)

  Wheel meshes:
    R = 0.00 tyre rubber | 0.50 forged metallic rim | 1.00 ventilated steel brake disc
    G = 0.00 tread/barrel | 0.50 sidewall/spokes | 1.00 hub/center-lock accent
    B = baked AO
    A = 1.00
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

OUT_GLB = os.environ.get(
    "SC_OUT_GLB",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "models", "parts", "safetycar_raw.glb"),
)
RENDER_PREVIEW = os.environ.get("SC_PREVIEW_DIR", "")

# ---------------------------------------------------------------------------
# Car dimensional constants (in car space: x=left, z=forward, y=up)
# ---------------------------------------------------------------------------
Z_FRONT_AXLE = +1.35
Z_REAR_AXLE = -1.35
Y_HUB = 0.345
TYRE_R = 0.345
RIM_R = 0.258
# Tight track-tuned GT coilover arch fitment (~3.1cm front, ~3.4cm rear radial clearance)
ARCH_R_FRONT = 0.377
ARCH_R_REAR = 0.381
TRACK_HALF_F = 0.840
TRACK_HALF_R = 0.850
Z_MIN = -2.23
Z_MAX = +2.26


def clamp(v, a, b):
    return a if v < a else (b if v > b else v)


def smoothstep(e0, e1, x):
    t = clamp((x - e0) / max(1e-6, e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def hermite_piecewise(z, knots):
    """Smooth monotone cubic interpolation over sorted [(z, val), ...]."""
    n = len(knots)
    if z <= knots[0][0]:
        return knots[0][1]
    if z >= knots[-1][0]:
        return knots[-1][1]
    i = 0
    while i < n - 2 and z > knots[i + 1][0]:
        i += 1
    z0, y0 = knots[i]
    z1, y1 = knots[i + 1]
    h = max(1e-6, z1 - z0)

    def slope_at(idx):
        if idx == 0:
            return (knots[1][1] - knots[0][1]) / max(1e-6, knots[1][0] - knots[0][0])
        if idx == n - 1:
            return (knots[-1][1] - knots[-2][1]) / max(1e-6, knots[-1][0] - knots[-2][0])
        dl = (knots[idx][1] - knots[idx - 1][1]) / max(1e-6, knots[idx][0] - knots[idx - 1][0])
        dr = (knots[idx + 1][1] - knots[idx][1]) / max(1e-6, knots[idx + 1][0] - knots[idx][0])
        if dl * dr <= 0.0:
            return 0.0
        return 2.0 * dl * dr / (dl + dr)

    m0 = slope_at(i)
    m1 = slope_at(i + 1)
    t = (z - z0) / h
    t2 = t * t
    t3 = t2 * t
    return (
        (2.0 * t3 - 3.0 * t2 + 1.0) * y0
        + (t3 - 2.0 * t2 + t) * h * m0
        + (-2.0 * t3 + 3.0 * t2) * y1
        + (t3 - t2) * h * m1
    )


def to_bl(x, y, z):
    """Car coords (+X left, +Y up, +Z forward) -> Blender coords (+X left, -Y forward, +Z up)."""
    return Vector((x, -z, y))


# ---------------------------------------------------------------------------
# Smooth Class-A GT Silhouette Profiles (100% original Apex GT-SC)
# ---------------------------------------------------------------------------
K_WIDTH = [
    (-2.23, 0.770),
    (-2.12, 0.888),
    (-1.82, 0.962),
    (-1.35, 1.015),  # muscular rear haunch
    (-0.82, 0.990),
    (-0.20, 0.952),  # taut coke-bottle door waist
    (+0.48, 0.950),
    (+0.92, 0.976),
    (+1.35, 1.002),  # flared front fender
    (+1.82, 0.942),
    (+2.08, 0.825),
    (+2.21, 0.655),
    (+2.26, 0.490),
]

K_SILL = [
    (-2.23, 0.355),
    (-2.06, 0.255),
    (-1.80, 0.165),
    (-1.35, 0.145),
    (-0.78, 0.140),
    (+0.78, 0.138),
    (+1.35, 0.144),
    (+1.90, 0.148),
    (+2.16, 0.162),
    (+2.26, 0.215),
]

K_BELT = [
    (-2.23, 0.858),
    (-2.04, 0.878),
    (-1.66, 0.905),
    (-1.26, 0.918),  # sculpted rear haunch crest
    (-0.72, 0.866),
    (+0.05, 0.826),  # low taut door beltline -> taller sleek side glass!
    (+0.80, 0.798),  # A-pillar base
    (+1.35, 0.758),  # crisp crest over front wheel
    (+1.78, 0.680),
    (+2.06, 0.568),
    (+2.20, 0.468),
    (+2.26, 0.410),
]

K_CENTER = [
    (-2.23, 0.892),  # subtle integrated ducktail lip
    (-2.04, 0.876),
    (-1.74, 0.880),  # rear deck transition
    (-1.36, 1.005),  # sweeping fastback glass
    (-0.88, 1.158),
    (-0.46, 1.244),
    (-0.10, 1.258),  # sleek GT roof crown
    (+0.24, 1.224),  # windshield header
    (+0.64, 1.008),  # steeply raked windshield
    (+1.00, 0.804),  # windshield cowl
    (+1.42, 0.724),  # lower central aero hood channel
    (+1.84, 0.630),
    (+2.10, 0.520),
    (+2.21, 0.438),
    (+2.26, 0.392),
]

K_CABIN_BASE_W = [
    (-2.23, 0.550),
    (-1.75, 0.575),
    (-1.30, 0.635),
    (-0.75, 0.715),
    (-0.10, 0.750),
    (+0.55, 0.735),
    (+0.98, 0.695),
    (+1.40, 0.635),
    (+1.88, 0.545),
    (+2.26, 0.380),
]

K_ROOF_W = [
    (-2.23, 0.455),
    (-1.74, 0.465),
    (-1.30, 0.492),
    (-0.84, 0.525),
    (-0.18, 0.558),
    (+0.25, 0.550),
    (+0.72, 0.562),
    (+1.00, 0.558),
    (+1.50, 0.512),
    (+2.26, 0.340),
]


def arch_cutout_y(z):
    y = 0.0
    dzf = abs(z - Z_FRONT_AXLE)
    if dzf < ARCH_R_FRONT:
        y = max(y, Y_HUB + math.sqrt(max(0.0, ARCH_R_FRONT * ARCH_R_FRONT - dzf * dzf)))
    dzr = abs(z - Z_REAR_AXLE)
    if dzr < ARCH_R_REAR:
        y = max(y, Y_HUB + math.sqrt(max(0.0, ARCH_R_REAR * ARCH_R_REAR - dzr * dzr)))
    return y


def arch_flare_x(z, y):
    flare = 0.0
    for z_ax, r_arch, amp in ((Z_FRONT_AXLE, ARCH_R_FRONT, 0.028), (Z_REAR_AXLE, ARCH_R_REAR, 0.042)):
        dist = math.hypot(z - z_ax, y - Y_HUB)
        if r_arch - 0.02 < dist < r_arch + 0.17:
            u = clamp((dist - r_arch) / 0.17, 0.0, 1.0)
            bell = math.sin((1.0 - u) * math.pi * 0.5)
            flare = max(flare, amp * (bell * bell) * smoothstep(0.10, 0.30, y))
    return flare


def eval_body_section(z, v):
    """
    Evaluate sculpted half-body cross section (x >= 0, y, z_warped) at nominal z and section v in [0, 1].
    Includes smooth plan-view nose & tail curvature so front/rear ends wrap gracefully instead of flat cliffs!
    """
    w_max = hermite_piecewise(z, K_WIDTH)
    y_sill = hermite_piecewise(z, K_SILL)
    y_arch = arch_cutout_y(z)
    y_bot = max(y_sill, y_arch)
    y_belt = hermite_piecewise(z, K_BELT)
    y_cen = hermite_piecewise(z, K_CENTER)
    w_cab = hermite_piecewise(z, K_CABIN_BASE_W)
    w_roof = hermite_piecewise(z, K_ROOF_W)

    cab_front = 1.0 - smoothstep(0.84, 1.08, z)
    cab_rear = smoothstep(-1.76, -1.50, z)
    cab_k = cab_front * cab_rear

    y_rail = y_belt + (y_cen - y_belt) * (0.87 if cab_k > 0.01 else 0.72)
    y_shoulder_top = y_belt + 0.018 * (1.0 - cab_k * 0.35)

    door_zone = smoothstep(-0.82, -0.35, z) * (1.0 - smoothstep(0.55, 0.88, z))
    hood_zone = smoothstep(0.98, 1.24, z) * (1.0 - smoothstep(1.96, 2.18, z))
    haunch_zone = smoothstep(-1.82, -1.32, z) * (1.0 - smoothstep(-0.68, -0.32, z))

    if v <= 0.44:
        t = v / 0.44
        y = y_bot + (y_belt - y_bot) * (t ** 0.92)
        barrel = math.sin(t * math.pi * 0.72 + 0.16)
        x_base = w_max * (0.89 + 0.11 * barrel)
        # Sleek sculpted door air-curtain scallop + crisp rising shoulder crease
        undercut = -0.046 * door_zone * math.sin(clamp((t - 0.08) / 0.56, 0.0, 1.0) * math.pi)
        crease = 0.015 * door_zone * math.exp(-((t - 0.72) / 0.13) ** 2)
        # Subtle recessed front fender gill cove behind front wheel (z in [0.68..0.92])
        gill_z = math.exp(-((z - 0.80) / 0.095) ** 2)
        gill_t = math.sin(clamp((t - 0.14) / 0.56, 0.0, 1.0) * math.pi)
        gill_indent = -0.032 * gill_z * gill_t
        nose_tuck = 1.0 - 0.13 * smoothstep(1.88, 2.26, z) * (1.0 - t)
        x = (x_base + undercut + crease + gill_indent) * nose_tuck + arch_flare_x(z, y)
        if y_arch > y_sill + 0.004 and t < 0.10:
            x = max(x, w_max * 0.968 + arch_flare_x(z, y) * 0.5)
    elif v <= 0.62:
        t = (v - 0.44) / 0.18
        st = t * t * (3.0 - 2.0 * t)
        x_start = w_max * 0.972 + arch_flare_x(z, y_belt) * 0.6
        x_end = w_max * 0.72 * (1.0 - cab_k) + w_cab * cab_k
        x = x_start + (x_end - x_start) * st
        y = y_belt + (y_shoulder_top - y_belt) * st + 0.016 * haunch_zone * math.sin(t * math.pi)
    elif v <= 0.88:
        t = (v - 0.62) / 0.26
        x0 = w_max * 0.72 * (1.0 - cab_k) + w_cab * cab_k
        x1 = w_max * 0.34 * (1.0 - cab_k) + w_roof * cab_k
        x = x0 + (x1 - x0) * (t ** 1.04)
        camber = (0.024 * cab_k + 0.014 * (1.0 - cab_k)) * math.sin(t * math.pi)
        bulge = 0.019 * hood_zone * math.sin(t * math.pi)
        y = y_shoulder_top + (y_rail - y_shoulder_top) * t + camber + bulge
    else:
        t = (v - 0.88) / 0.12
        x1 = w_max * 0.34 * (1.0 - cab_k) + w_roof * cab_k
        x = x1 * (1.0 - t)
        bubble = -0.008 * cab_k * smoothstep(-0.65, -0.35, z) * (1.0 - smoothstep(0.05, 0.25, z)) * (t * t)
        hood_dip = -0.013 * hood_zone * (t * t)
        y = y_rail + (y_cen - y_rail) * math.sin(t * math.pi * 0.5) + bubble + hood_dip

    # Graceful plan-view nose & tail wrap-around curvature (eliminates flat cliff ends!)
    z_out = z
    if z > 1.88:
        k_front = smoothstep(1.88, 2.26, z)
        z_out -= 0.155 * k_front * ((x / 0.92) ** 2)
    elif z < -1.86:
        k_rear = smoothstep(-1.86, -2.23, z)
        z_out += 0.105 * k_rear * ((x / 0.92) ** 2)

    return x, y, z_out


def eval_body_normal_half(z, v):
    """Numerical outward unit normal on +X half-body at (z, v)."""
    dz = 0.015
    dv = 0.015
    p0 = Vector(eval_body_section(clamp(z - dz, Z_MIN, Z_MAX), v))
    p1 = Vector(eval_body_section(clamp(z + dz, Z_MIN, Z_MAX), v))
    q0 = Vector(eval_body_section(z, clamp(v - dv, 0.0, 1.0)))
    q1 = Vector(eval_body_section(z, clamp(v + dv, 0.0, 1.0)))
    n = (q1 - q0).cross(p1 - p0)
    if n.length < 1e-6:
        return Vector((0.0, 1.0, 0.0))
    n.normalize()
    pm = Vector(eval_body_section(z, v))
    if n.x * pm.x + n.y * max(0.0, pm.y - 0.35) < 0.0:
        n = -n
    return n


def build_z_stations(lod):
    n_arch = 24 if lod == 0 else (12 if lod == 1 else 6)
    zs = set()
    for z_ax, r_arch in ((Z_FRONT_AXLE, ARCH_R_FRONT), (Z_REAR_AXLE, ARCH_R_REAR)):
        for k in range(n_arch + 1):
            ang = math.pi * k / n_arch
            zs.add(round(z_ax - r_arch * math.cos(ang), 5))
    key_zs = [
        -2.23, -2.19, -2.12, -2.02, -1.86, -1.68,
        -0.94, -0.80, -0.60, -0.34, -0.06, 0.22, 0.50, 0.72, 0.86, 0.98,
        1.78, 1.92, 2.04, 2.14, 2.21, 2.26,
    ]
    for z in key_zs:
        zs.add(round(z, 5))
    sorted_z = sorted(zs)
    max_step = 0.080 if lod == 0 else (0.15 if lod == 1 else 0.28)
    out = [sorted_z[0]]
    for z in sorted_z[1:]:
        prev = out[-1]
        gap = z - prev
        if gap > max_step:
            steps = int(math.ceil(gap / max_step))
            for s in range(1, steps):
                out.append(round(prev + gap * s / steps, 5))
        if z - out[-1] > 0.008:
            out.append(z)
    if out[-1] < Z_MAX - 1e-4:
        out.append(Z_MAX)
    return out


def build_v_stations(lod):
    if lod == 0:
        return [
            0.00, 0.04, 0.10, 0.18, 0.26, 0.34, 0.40, 0.44,
            0.49, 0.55, 0.60, 0.62,
            0.66, 0.72, 0.79, 0.85, 0.88,
            0.92, 0.96, 1.00,
        ]
    if lod == 1:
        return [
            0.00, 0.08, 0.20, 0.34, 0.44,
            0.54, 0.62,
            0.72, 0.84, 0.88,
            0.95, 1.00,
        ]
    return [0.00, 0.22, 0.44, 0.62, 0.88, 1.00]


def classify_outer_shell(x, y, z, v):
    """
    Only paint, carbon roof panel, flush door handle, and subtle panel shut lines live on the outer painted
    shell. Glass openings stay STRICTLY inside the smooth curved DLO glass panels so zero jagged grid steps
    ever peek outside the sleek teardrop side window, windshield, or fastback rear glass!
    """
    ax = abs(x)
    zone = 0.00
    ch = 0.00
    seam = 1.0
    recess = 0.0

    # Carbon motorsport roof center insert
    if -0.50 <= z <= 0.18 and v >= 0.90 and ax < 0.42:
        zone = 0.25
        recess = 0.0015

    # Strictly interior backing recess tucked well INSIDE each curved DLO panel (zero ragged spillover!)
    if 0.28 <= z <= 0.90 and v >= 0.72 and ax < (0.520 - 0.06 * smoothstep(0.90, 0.28, z)):
        recess = 0.020
        zone = 0.25
        seam = 0.20
    elif -1.52 <= z <= -0.62 and v >= 0.74 and ax < (0.33 + 0.10 * smoothstep(-1.52, -0.62, z)):
        recess = 0.020
        zone = 0.25
        seam = 0.20
    elif -0.82 <= z <= 0.50:
        u_s = clamp((z + 0.96) / 1.62, 0.0, 1.0)
        arch = math.sin(u_s * math.pi) ** 0.58
        v_lo = 0.652 + 0.050 * (1.0 - arch) + 0.020 * (1.0 - u_s)
        v_hi = 0.630 + 0.195 * arch
        if v_lo < v < v_hi:
            recess = 0.020
            zone = 0.25
            seam = 0.20

    # Keep outer painted Class-A surfacing completely smooth (no coarse vertex-loop dents or wide dark bands);
    # crisp 2mm shut lines live at 2048px resolution in the safety-car livery texture.
    return zone, ch, seam, recess


# ---------------------------------------------------------------------------
# Conformal Parametric Patch Helpers (ZERO blocky boxes!)
# ---------------------------------------------------------------------------
def add_conformal_patch(bm, uv_layer, col_layer, eval_fn, nu, nv, rgba, side_sign=+1.0, uv_rect=(0.02, 0.02, 0.10, 0.10), smooth=True, double_sided=False):
    """
    Build a smooth parametric surface grid from eval_fn(u, v) -> (x, y, z) in car coords.
    u, v in [0, 1]. Automatically computes outward winding.
    """
    u0, v0, u1, v1 = uv_rect
    grid = [[None] * (nv + 1) for _ in range(nu + 1)]
    for i in range(nu + 1):
        fu = i / nu
        for j in range(nv + 1):
            fv = j / nv
            px, py, pz = eval_fn(fu, fv)
            grid[i][j] = bm.verts.new(to_bl(px, py, pz))

    for i in range(nu):
        for j in range(nv):
            v00, v10, v11, v01 = grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]
            verts = [v00, v01, v11, v10] if side_sign > 0 else [v00, v10, v11, v01]
            ua = u0 + (u1 - u0) * (i / nu)
            ub = u0 + (u1 - u0) * ((i + 1) / nu)
            va = v0 + (v1 - v0) * (j / nv)
            vb = v0 + (v1 - v0) * ((j + 1) / nv)
            uvs = [(ua, va), (ua, vb), (ub, vb), (ub, va)] if side_sign > 0 else [(ua, va), (ub, va), (ub, vb), (ua, vb)]
            try:
                f = bm.faces.new(verts)
                f.smooth = smooth
                for loop, uv in zip(f.loops, uvs):
                    loop[uv_layer].uv = uv
                    loop[col_layer] = rgba
            except ValueError:
                pass


def add_curved_loft(bm, uv_layer, col_layer, rings_car, rgba, uv_rect=(0.02, 0.02, 0.10, 0.10), closed_ring=True, cap_ends=True, smooth=True):
    """Loft smoothly across a list of cross-section rings (each ring = list of (x,y,z) car points)."""
    n_rings = len(rings_car)
    n_pts = len(rings_car[0])
    v_rings = [[bm.verts.new(to_bl(*p)) for p in ring] for ring in rings_car]
    u0, v0, u1, v1 = uv_rect

    for r in range(n_rings - 1):
        ua = u0 + (u1 - u0) * (r / max(1, n_rings - 1))
        ub = u0 + (u1 - u0) * ((r + 1) / max(1, n_rings - 1))
        limit = n_pts if closed_ring else n_pts - 1
        for k in range(limit):
            nk = (k + 1) % n_pts
            va = v0 + (v1 - v0) * (k / n_pts)
            vb = v0 + (v1 - v0) * ((k + 1) / n_pts)
            try:
                f = bm.faces.new([v_rings[r][k], v_rings[r][nk], v_rings[r + 1][nk], v_rings[r + 1][k]])
                f.smooth = smooth
                for loop, uv in zip(f.loops, [(ua, va), (ua, vb), (ub, vb), (ub, va)]):
                    loop[uv_layer].uv = uv
                    loop[col_layer] = rgba
            except ValueError:
                pass

    if cap_ends and closed_ring and n_pts >= 3:
        for ring, rev in ((v_rings[0], True), (v_rings[-1], False)):
            verts = list(reversed(ring)) if rev else list(ring)
            try:
                f = bm.faces.new(verts)
                f.smooth = False
                for loop in f.loops:
                    loop[uv_layer].uv = ((u0 + u1) * 0.5, (v0 + v1) * 0.5)
                    loop[col_layer] = rgba
            except ValueError:
                pass


def add_box_part(bm, uv_layer, col_layer, center, half_size, rgba, rot_xyz=(0.0, 0.0, 0.0), uv_box=(0.02, 0.02, 0.06, 0.06), smooth=False):
    cx, cy, cz = center
    hx, hy, hz = half_size
    rx, ry, rz = rot_xyz
    R = Matrix.Rotation(ry, 3, 'Y') @ Matrix.Rotation(rx, 3, 'X') @ Matrix.Rotation(rz, 3, 'Z')
    local = [
        (-hx, -hy, -hz), (+hx, -hy, -hz), (+hx, +hy, -hz), (-hx, +hy, -hz),
        (-hx, -hy, +hz), (+hx, -hy, +hz), (+hx, +hy, +hz), (-hx, +hy, +hz),
    ]
    bverts = []
    for lx, ly, lz in local:
        v = R @ Vector((lx, ly, lz))
        bverts.append(bm.verts.new(to_bl(cx + v.x, cy + v.y, cz + v.z)))
    faces_idx = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 4, 7, 3), (1, 2, 6, 5), (3, 7, 6, 2), (0, 1, 5, 4)]
    u0, v0, u1, v1 = uv_box
    uvq = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    for idxs in faces_idx:
        try:
            f = bm.faces.new([bverts[i] for i in idxs])
            f.smooth = smooth
            for loop, uv in zip(f.loops, uvq):
                loop[uv_layer].uv = uv
                loop[col_layer] = rgba
        except ValueError:
            pass


def add_cylinder_x(bm, uv_layer, col_layer, center_yz, x0, x1, radius, segs, rgba, smooth=True):
    cy, cz = center_yz
    r0, r1 = [], []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        y = cy + radius * math.sin(a)
        z = cz + radius * math.cos(a)
        r0.append(bm.verts.new(to_bl(x0, y, z)))
        r1.append(bm.verts.new(to_bl(x1, y, z)))
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
        f.smooth = smooth
        for loop in f.loops:
            loop[uv_layer].uv = (0.04, 0.04)
            loop[col_layer] = rgba
    for ring, rev in ((r0, True), (r1, False)):
        f = bm.faces.new(list(reversed(ring)) if rev else ring)
        f.smooth = False
        for loop in f.loops:
            loop[uv_layer].uv = (0.04, 0.04)
            loop[col_layer] = rgba


def add_exhaust_pipe(bm, uv_layer, col_layer, cx, cy, z0, z1, r_out, r_in, segs, rgba_out, rgba_in):
    o0, o1, i0, i1 = [], [], [], []
    for k in range(segs):
        a = 2.0 * math.pi * k / segs
        ca, sa = math.cos(a), math.sin(a)
        o0.append(bm.verts.new(to_bl(cx + r_out * ca, cy + r_out * sa, z0)))
        o1.append(bm.verts.new(to_bl(cx + r_out * ca, cy + r_out * sa, z1)))
        i0.append(bm.verts.new(to_bl(cx + r_in * ca, cy + r_in * sa, z0)))
        i1.append(bm.verts.new(to_bl(cx + r_in * ca, cy + r_in * sa, z1 + 0.04)))
    for k in range(segs):
        nk = (k + 1) % segs
        for verts, col in (
            ([o0[k], o1[k], o1[nk], o0[nk]], rgba_out),
            ([o0[k], o0[nk], i0[nk], i0[k]], rgba_out),
            ([i0[k], i0[nk], i1[nk], i1[k]], rgba_in),
        ):
            try:
                f = bm.faces.new(verts)
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (0.04, 0.04)
                    loop[col_layer] = col
            except ValueError:
                pass


def map_body_uv(x, y, z, v, side_sign):
    if z < -2.14 and v < 0.78:
        u = 0.75 + 0.25 * clamp((x / 1.05 + 1.0) * 0.5, 0.02, 0.98)
        vv = 0.50 + 0.25 * clamp((y - 0.12) / 0.85, 0.02, 0.98)
        return (u, vv)
    if z > 2.13 and v < 0.72:
        u = 0.50 + 0.25 * clamp((-x / 1.05 + 1.0) * 0.5, 0.02, 0.98)
        vv = 0.50 + 0.25 * clamp((y - 0.10) / 0.75, 0.02, 0.98)
        return (u, vv)
    if v >= 0.56:
        u = 0.02 + 0.46 * clamp((x / 1.06 + 1.0) * 0.5, 0.0, 1.0)
        vv = 0.52 + 0.46 * clamp((z - Z_MIN) / (Z_MAX - Z_MIN), 0.0, 1.0)
        return (u, vv)
    t_z = clamp((z - Z_MIN) / (Z_MAX - Z_MIN), 0.0, 1.0)
    t_y = clamp((y - 0.12) / 0.92, 0.0, 1.0)
    if side_sign > 0:
        return (0.02 + 0.46 * t_z, 0.02 + 0.46 * t_y)
    return (0.52 + 0.46 * (1.0 - t_z), 0.02 + 0.46 * t_y)


# ---------------------------------------------------------------------------
# Smooth Curved Conformal Glass DLO (ZERO stair-stepping!)
# ---------------------------------------------------------------------------
def build_smooth_glass_dlo(bm, uv_layer, col_layer, lod):
    """Build razor-smooth curved windshield, teardrop side windows + black ceramic frit & B-pillar, and fastback rear glass."""
    GLASS = (0.50, 0.0, 1.0, 1.0)
    FRIT = (0.25, 0.0, 0.90, 0.65)
    nu_w = 14 if lod == 0 else (8 if lod == 1 else 4)
    nv_w = 10 if lod == 0 else (6 if lod == 1 else 3)

    # 1. Curved Panoramic Windshield (z from +0.24 header down to +0.95 cowl)
    def eval_windshield(u, v, pad=0.0):
        # u in [0,1] left->right (-1..+1), v in [0,1] cowl->header
        s = (u - 0.5) * 2.0
        z_base = 0.945 - 0.715 * v
        # Curved bottom cowl & top header sweep
        z = z_base - 0.042 * (s * s) * (1.0 - 0.4 * v)
        w_half = (0.602 - 0.095 * v) + pad
        x = s * w_half
        y_c = hermite_piecewise(z, K_CENTER)
        # Convex wrap curvature across windshield width, seated cleanly flush above A-pillar lip
        y = y_c - 0.036 * (s * s) * (1.0 - 0.18 * v) + 0.005
        return (x, y, z)

    # Subtle glossy-black ceramic windshield frit border slightly beneath outer glass
    add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_windshield(u, v, pad=0.018), max(6, nu_w // 2), max(4, nv_w // 2), FRIT, side_sign=+1.0, smooth=True)
    # Main flush tinted windshield glass
    def eval_ws_main(u, v):
        x, y, z = eval_windshield(u, v, pad=0.0)
        return (x, y + 0.006, z + 0.005)
    add_conformal_patch(bm, uv_layer, col_layer, eval_ws_main, nu_w, nv_w, GLASS, side_sign=+1.0, smooth=True)

    # 2. Sleek Teardrop Side Windows (Left +X and Right -X) with smooth arched roof contour & slim B-pillar!
    nu_s = 16 if lod == 0 else (9 if lod == 1 else 4)
    nv_s = 6 if lod == 0 else (4 if lod == 1 else 2)
    for side in (+1.0, -1.0):
        def eval_side_glass(u, v, recess_x=0.0, pad_v=0.0):
            # u in [0,1]: rear quarter (-0.94) -> front A-pillar corner (+0.64)
            z = -0.94 + 1.58 * u
            # Smooth teardrop height aperture with guaranteed v_hi > v_lo at both tips (zero bow-tie pinch!)
            arch = math.sin(u * math.pi) ** 0.62
            v_mid = 0.658 + 0.024 * (1.0 - u)
            half_h = 0.008 + 0.105 * arch + pad_v
            v_lo = clamp(v_mid - half_h * 0.42, 0.624, 0.720)
            v_hi = clamp(v_mid + half_h * 1.48, v_lo + 0.008, 0.868)
            vv = clamp(v_lo + (v_hi - v_lo) * v, 0.618, 0.868)
            x0, y0, z0 = eval_body_section(z, vv)
            tip_taper = (math.sin(u * math.pi) ** 0.35) * (math.sin(clamp(v, 0.02, 0.98) * math.pi) ** 0.22)
            lift_x = (-recess_x) * (0.28 + 0.72 * tip_taper)
            return ((x0 + lift_x) * side, y0, z0)

        # Black rubber/ceramic surround seal (tapered razor-flush into A-pillar & C-pillar)
        add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_side_glass(u, v, recess_x=-0.006, pad_v=0.012), max(8, nu_s // 2), 3, FRIT, side_sign=side, smooth=True)
        # Main flush curved side glass cleanly seated on top of surround seal
        add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_side_glass(u, v, recess_x=-0.011, pad_v=0.0), nu_s, nv_s, GLASS, side_sign=side, smooth=True)

        # Sleek angled glossy-black B-pillar divider flush on side glass
        if lod <= 1:
            def eval_bpillar(u, v):
                z = -0.34 + (u - 0.5) * 0.056 - v * 0.052
                vv = 0.648 + 0.194 * v
                x0, y0, z0 = eval_body_section(z, vv)
                return ((x0 + 0.012) * side, y0, z0)
            add_conformal_patch(bm, uv_layer, col_layer, eval_bpillar, 2, 4, FRIT, side_sign=side, smooth=True)

    # 3. Sloping Fastback Rear Glass (tapered gracefully between muscular C-pillar flying buttresses!)
    def eval_rear_glass(u, v, pad=0.0, lift=0.0):
        # u in [0,1] left->right, v in [0,1] rear bottom (-1.62) -> roof top (-0.54)
        s = (u - 0.5) * 2.0
        z = -1.62 + 1.08 * v
        # Taper cleanly toward rear deck
        w_half = (0.370 + 0.130 * (v ** 0.85)) + pad
        x = s * w_half
        y_c = hermite_piecewise(z, K_CENTER)
        y = y_c - 0.030 * (s * s) + lift
        return (x, y, z)

    add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_rear_glass(u, v, pad=0.025, lift=-0.004), max(4, nu_w // 2), max(3, nv_w // 2), FRIT, side_sign=+1.0, smooth=True)
    add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_rear_glass(u, v, pad=0.0, lift=+0.002), nu_w, nv_w, GLASS, side_sign=+1.0, smooth=True)


# ---------------------------------------------------------------------------
# Conformal Headlights, Rear Blade Lights, Hood Louvers, Aero Mirrors & Arched Lightbar
# ---------------------------------------------------------------------------
def build_conformal_lighting_and_aero(bm, uv_layer, col_layer, lod):
    CARBON = (0.25, 0.0, 0.92, 0.82)
    CARBON_DARK = (0.25, 0.0, 0.55, 0.30)
    METAL = (0.75, 0.20, 0.96, 0.90)
    CALIPER = (0.75, 0.80, 0.98, 0.95)

    EM_DRL = (1.0, 0.10, 1.0, 1.0)
    EM_HEAD = (1.0, 0.20, 1.0, 1.0)
    EM_TAIL = (1.0, 0.32, 1.0, 1.0)
    EM_BRAKE = (1.0, 0.45, 1.0, 1.0)
    EM_RAIN = (1.0, 0.56, 1.0, 1.0)
    EM_BAR_L = (1.0, 0.68, 1.0, 1.0)
    EM_BAR_R = (1.0, 0.78, 1.0, 1.0)
    EM_BAR_C = (1.0, 0.88, 1.0, 1.0)
    EM_BAR_PLATE = (1.0, 0.98, 1.0, 1.0)

    # --- 1. Conformal Sharp Angular Twin-Blade Endurance-GT Headlight Housings (original wedge geometry!) ---
    for side in (+1.0, -1.0):
        def eval_hl_wedge(u, v, lift=0.003):
            # Sharp low-slung horizontal angular wedge sweeping back from outer nose brow along fender shoulder
            # u in [0,1]: rear sharp outer corner (z=1.78) -> inner nose corner (z=2.21)
            z = 1.78 + 0.43 * u
            # Sharp geometric trapezoid width (wider at front outer corner, razor-tapered back along fender!)
            half_v = 0.014 + 0.046 * (u ** 0.72) * (1.0 - 0.28 * smoothstep(0.75, 1.0, u))
            vm = 0.43 + 0.095 * (1.0 - u)
            vv = clamp(vm + (v - 0.5) * 2.0 * half_v, 0.34, 0.62)
            x0, y0, z0 = eval_body_section(z, vv)
            n = eval_body_normal_half(z, vv)
            return ((x0 + n.x * lift) * side, y0 + n.y * lift, z0 + n.z * lift)

        # Sleek smoked-carbon angular headlight housing
        add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_hl_wedge(u, v, lift=0.009), 8 if lod == 0 else 4, 3, CARBON_DARK, side_sign=side, smooth=True)

        # Razor-sharp angular L-blade upper LED DRL eyebrow (distinctive original endurance-GT light signature!)
        def eval_drl_top(u, v):
            return eval_hl_wedge(0.05 + 0.90 * u, 0.80 + 0.16 * v, lift=0.014)
        add_conformal_patch(bm, uv_layer, col_layer, eval_drl_top, 8 if lod == 0 else 4, 1, EM_DRL, side_sign=side, smooth=True)
        # Inner downward angular DRL fang at nose end
        def eval_drl_fang(u, v):
            return eval_hl_wedge(0.84 + 0.13 * u, 0.14 + 0.74 * v, lift=0.014)
        add_conformal_patch(bm, uv_layer, col_layer, eval_drl_fang, 2, 4, EM_DRL, side_sign=side, smooth=True)

        # Twin sleek horizontal rectangular LED matrix projector modules inside smoked housing
        for u0_p, u1_p in ((0.38, 0.58), (0.62, 0.80)):
            def eval_proj_rect(u, v, a=u0_p, b=u1_p):
                return eval_hl_wedge(a + (b - a) * u, 0.28 + 0.38 * v, lift=0.015)
            add_conformal_patch(bm, uv_layer, col_layer, eval_proj_rect, 3, 2, EM_HEAD, side_sign=side, smooth=False)

        # Sleek swept aerodynamic front-fender extractor gill behind front wheel (angled chevron, zero bleed!)
        if lod <= 1:
            def eval_fender_gill(u, v, lift=0.010):
                # u in [0,1] bottom->top, sweeping backward smoothly along fender trailing edge
                z = 0.855 - 0.105 * u + (v - 0.5) * (0.068 * math.sin(u * math.pi) ** 0.45 + 0.018)
                vv = 0.14 + 0.23 * u
                x0, y0, z0 = eval_body_section(z, vv)
                n = eval_body_normal_half(z, vv)
                return ((x0 + n.x * lift) * side, y0 + n.y * lift, z0 + n.z * lift)
            add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_fender_gill(u, v, lift=0.010), 6, 2, CARBON_DARK, side_sign=side, smooth=True)
            # Sleek painted horizontal aero strake bisecting the gill opening
            add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_fender_gill(0.45 + 0.11 * u, v, lift=0.015), 2, 2, (0.0, 0.0, 1.0, 1.0), side_sign=side, smooth=True)

            # Flush sculpted door-handle pocket on upper door shoulder
            def eval_handle(u, v):
                z = -0.45 + 0.13 * u
                vv = 0.39 + 0.034 * v
                x0, y0, z0 = eval_body_section(z, vv)
                n = eval_body_normal_half(z, vv)
                return ((x0 + n.x * 0.008) * side, y0 + n.y * 0.008, z0 + n.z * 0.008)
            add_conformal_patch(bm, uv_layer, col_layer, eval_handle, 3, 2, CARBON_DARK, side_sign=side, smooth=False)

    # --- 2. Conformal Flush Hood Extractor Louvers (recessed into hood slope, zero sticking-up bricks!) ---
    if lod <= 1:
        for side in (+1.0, -1.0):
            # Flush dark extractor recess curving with the hood
            def eval_louver_well(u, v, lift=0.002):
                z = 1.24 + 0.38 * u
                # V-angled outward slightly toward front
                vv = 0.78 - 0.04 * u + (v - 0.5) * 0.115
                x0, y0, z0 = eval_body_section(z, vv)
                n = eval_body_normal_half(z, vv)
                return ((x0 + n.x * lift) * side, y0 + n.y * lift, z0 + n.z * lift)
            add_conformal_patch(bm, uv_layer, col_layer, eval_louver_well, 6, 3, CARBON_DARK, side_sign=side, smooth=True)
            # Thin flush chamfered louver blades following exact hood tangent
            n_slats = 4 if lod == 0 else 2
            for k in range(n_slats):
                uk = 0.14 + 0.72 * (k / max(1, n_slats - 1))
                def eval_slat(u, v, uk0=uk):
                    uu = uk0 + (u - 0.5) * 0.11
                    lift = 0.003 + 0.011 * u  # sleek rising aero vane exit!
                    return eval_louver_well(uu, 0.08 + 0.84 * v, lift=lift)
                add_conformal_patch(bm, uv_layer, col_layer, eval_slat, 2, 3, CARBON, side_sign=side, smooth=False)

    # --- 3. Sculpted Swept Front Carbon Splitter + Curved Corner Endplates + Sleek Aero Flicks ---
    # Curved horseshoe front splitter hugging exact curved front nose contour!
    n_sp = 18 if lod == 0 else (10 if lod == 1 else 6)
    sp_rings = []
    for i in range(n_sp + 1):
        s = -1.0 + 2.0 * (i / n_sp)
        x = s * 0.955
        # Curved forward lip following plan-view nose sweep!
        z_tip = 2.295 - 0.225 * (s * s)
        z_back = 1.78 - 0.10 * (s * s)
        y_bot = 0.112
        y_top = 0.136 + 0.012 * (1.0 - abs(s))
        sp_rings.append([
            (x, y_bot, z_back),
            (x, y_bot, z_tip - 0.025),
            (x, y_bot + 0.012, z_tip),
            (x, y_top, z_tip - 0.028),
            (x, y_top + 0.010, z_back),
        ])
    add_curved_loft(bm, uv_layer, col_layer, sp_rings, CARBON, closed_ring=True, cap_ends=True, smooth=False)

    # Sleek tapered splitter endplates & sculpted curved dive-plane flicks (NOT square bricks!)
    for side in (+1.0, -1.0):
        ep_rings = []
        for t in (0.0, 1.0):
            ex = side * (0.946 + 0.012 * t)
            ep_rings.append([
                (ex, 0.112, 1.76),
                (ex, 0.112, 2.09),
                (ex, 0.158, 2.05),
                (ex, 0.205, 1.90),
                (ex, 0.195, 1.76),
            ])
        add_curved_loft(bm, uv_layer, col_layer, ep_rings, CARBON, closed_ring=True, cap_ends=True, smooth=False)

        if lod <= 1:
            # Solid 3D curved carbon corner aero dive-plane canard protruding cleanly off front bumper cheek
            c_rings = []
            for ic in range(6):
                u = ic / 5.0
                z = 1.86 + 0.24 * u
                w_out = 0.012 + 0.038 * math.sin(u * math.pi) ** 0.72
                x0, y0, z0 = eval_body_section(z, 0.20 + 0.07 * (1.0 - u))
                xi = (x0 - 0.012) * side
                xo = (x0 + w_out) * side
                yt = y0 + 0.012 * (w_out / 0.05) + 0.005
                yb = y0 + 0.012 * (w_out / 0.05) - 0.005
                ring = [(xi, yb, z0), (xo, yb, z0), (xo, yt, z0), (xi, yt, z0)] if side > 0 else [(xo, yb, z0), (xi, yb, z0), (xi, yt, z0), (xo, yt, z0)]
                c_rings.append(ring)
            add_curved_loft(bm, uv_layer, col_layer, c_rings, CARBON, closed_ring=True, cap_ends=True, smooth=False)

            # Front lower intake aero splitter vane + twin intake pylons (tucked inside nose mouth)
            add_box_part(bm, uv_layer, col_layer, (0.0, 0.232, 2.185), (0.52, 0.008, 0.055), CARBON)
            add_box_part(bm, uv_layer, col_layer, (side * 0.42, 0.248, 2.135), (0.010, 0.098, 0.055), CARBON)

        # Tapered sculpted carbon side skirts with sleek swept rear barge-blade (NOT square plank!)
        sk_rings = []
        for iz, (zk, x_out, y_h) in enumerate([
            (-0.92, 0.968, 0.225), (-0.82, 0.964, 0.178), (-0.45, 0.942, 0.160),
            (+0.45, 0.940, 0.158), (+0.84, 0.956, 0.160), (+0.93, 0.952, 0.152),
        ]):
            sx = side * x_out
            in_x = side * (x_out - 0.095)
            ring = [
                (in_x, 0.122, zk), (sx, 0.122, zk), (sx, y_h, zk), (in_x, y_h, zk)
            ] if side > 0 else [
                (sx, 0.122, zk), (in_x, 0.122, zk), (in_x, y_h, zk), (sx, y_h, zk)
            ]
            sk_rings.append(ring)
        add_curved_loft(bm, uv_layer, col_layer, sk_rings, CARBON, closed_ring=True, cap_ends=True, smooth=False)

    # --- 4. Streamlined Teardrop Aero Side Mirrors (NO boxy cubes!) ---
    if lod <= 1:
        for side in (+1.0, -1.0):
            # Swept aerodynamic stalk rising cleanly out of front door shoulder
            stalk_rings = []
            for t in (0.0, 0.45, 1.0):
                sx = side * (0.815 + 0.125 * t)
                sy = 0.818 + 0.058 * t
                sz = 0.585 - 0.042 * t
                rx = 0.010; rz = 0.030 * (1.0 - 0.25 * t)
                stalk_rings.append([
                    (sx, sy - rx, sz - rz), (sx, sy - rx, sz + rz),
                    (sx, sy + rx, sz + rz * 0.6), (sx, sy + rx, sz - rz),
                ])
            add_curved_loft(bm, uv_layer, col_layer, stalk_rings, CARBON, closed_ring=True, cap_ends=True, smooth=True)

            # Smooth teardrop mirror pod (lofted oval cross-sections from sharp aerodynamic nose to flat mirror face!)
            m_segs = 10 if lod == 0 else 6
            pod_rings = []
            # Cross-sections along Z from front rounded nose (+0.61) to rear mirror face (+0.485)
            for (dz, rx, ry, x_off) in (
                (+0.068, 0.012, 0.008, -0.012),
                (+0.048, 0.048, 0.028, -0.005),
                (+0.015, 0.074, 0.042, +0.002),
                (-0.022, 0.078, 0.044, +0.004),
                (-0.055, 0.072, 0.040, +0.003),
            ):
                ring = []
                for k in range(m_segs):
                    a = 2.0 * math.pi * k / m_segs
                    px = side * (0.952 + x_off + rx * math.cos(a))
                    py = 0.882 + ry * math.sin(a)
                    pz = 0.542 + dz
                    ring.append((px, py, pz))
                if side < 0:
                    ring.reverse()
                pod_rings.append(ring)
            add_curved_loft(bm, uv_layer, col_layer, pod_rings, CARBON, closed_ring=True, cap_ends=True, smooth=True)
            # Flush metallic mirror glass inside rear face
            add_box_part(bm, uv_layer, col_layer, (side * 0.955, 0.882, 0.484), (0.058, 0.030, 0.004), METAL)

        # Stationary anodized gold 6-piston brake calipers tucked behind spinning spokes!
        for z_ax, tx in ((Z_FRONT_AXLE, TRACK_HALF_F), (Z_REAR_AXLE, TRACK_HALF_R)):
            z_off = -0.140 if z_ax > 0 else +0.140
            for side in (+1.0, -1.0):
                add_box_part(bm, uv_layer, col_layer, (side * (tx - 0.038), Y_HUB + 0.022, z_ax + z_off), (0.034, 0.078, 0.045), CALIPER, smooth=True)

    # --- 5. Flush Curved Rear Fascia Cove + Razor-Slim Blade LED Tail & Brake Lights + Integrated 4-Fin Diffuser ---
    def eval_rear_curve(s, y, z_off=0.0):
        # Smooth curved rear fascia contour matching body wrap-around
        x = s * 0.84
        z = -2.23 + 0.105 * (s * s) + z_off
        return (x, y, z)

    # Full-width recessed satin-black rear light fascia cove (hugging exact curved tail!)
    add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_rear_curve((u - 0.5) * 2.0, 0.655 + 0.135 * v, z_off=0.012), 14 if lod == 0 else 8, 2, CARBON_DARK, side_sign=-1.0, smooth=True)

    # Slim continuous upper crimson LED tail light blade wrapping across the full curved tail!
    add_conformal_patch(bm, uv_layer, col_layer, lambda u, v: eval_rear_curve((u - 0.5) * 2.0, 0.752 + 0.014 * v, z_off=-0.004), 16 if lod == 0 else 8, 1, EM_TAIL, side_sign=-1.0, smooth=True)
    # Lower outboard twin LED tail blades + bright nested brake light clusters!
    for side in (+1.0, -1.0):
        def s_out(u, sd=side):
            return sd * (0.46 + 0.50 * u)
        add_conformal_patch(bm, uv_layer, col_layer, lambda u, v, f=s_out: eval_rear_curve(f(u), 0.688 + 0.013 * v, z_off=-0.005), 8 if lod == 0 else 4, 1, EM_TAIL, side_sign=-side, smooth=True)
        add_conformal_patch(bm, uv_layer, col_layer, lambda u, v, f=s_out: eval_rear_curve(f(u), 0.712 + 0.028 * v, z_off=-0.006), 8 if lod == 0 else 4, 1, EM_BRAKE, side_sign=-side, smooth=True)

    # Flush High-Mount Center Stop Lamp (CHMSL) under rear glass top header
    add_conformal_patch(
        bm, uv_layer, col_layer,
        lambda u, v: ((u - 0.5) * 0.38, 1.198 + 0.012 * v, -0.60 - 0.022 * ((u - 0.5) * 2.0) ** 2 + 0.006 * v),
        6, 1, EM_BRAKE, side_sign=-1.0, smooth=True,
    )
    # Central vertical FIA pulsing rain light nestled cleanly in diffuser center keel
    add_box_part(bm, uv_layer, col_layer, (0.0, 0.275, -2.238), (0.022, 0.052, 0.018), EM_RAIN)

    # Integrated Flush Curved 4-Fin Carbon Rear Diffuser (tucked cleanly inside curved rear bumper, zero overhang!)
    n_df = 12 if lod == 0 else 6
    df_rings = []
    for i in range(n_df + 1):
        s = -1.0 + 2.0 * (i / n_df)
        x = s * 0.70
        z_end = -2.228 + 0.105 * (s * s)
        z_in = -1.80
        y_lo_out = 0.228 + 0.045 * (s * s)
        y_hi = 0.345 - 0.022 * (s * s)
        df_rings.append([
            (x, 0.162, z_in), (x, y_lo_out, z_end), (x, y_hi, z_end + 0.015), (x, y_hi, z_in),
        ])
    add_curved_loft(bm, uv_layer, col_layer, df_rings, CARBON_DARK, closed_ring=True, cap_ends=True, smooth=False)

    # 4 sleek curved vertical diffuser venturi strakes tucked cleanly inside the diffuser exit!
    fin_xs = (-0.42, -0.16, +0.16, +0.42) if lod <= 1 else (-0.28, +0.28)
    for fx in fin_xs:
        s = fx / 0.70
        z_end = -2.208 + 0.105 * (s * s)
        y_fin_end = 0.228 + 0.040 * (s * s)
        f_rings = []
        for t in (-1.0, +1.0):
            xx = fx + 0.008 * t
            f_rings.append([
                (xx, 0.175, -1.88), (xx, y_fin_end, z_end), (xx, 0.312, z_end + 0.022), (xx, 0.290, -1.88),
            ])
        add_curved_loft(bm, uv_layer, col_layer, f_rings, CARBON, closed_ring=True, cap_ends=True, smooth=False)

    # Quad outboard hollow beveled brushed-titanium exhaust tips integrated cleanly into diffuser outlets
    if lod <= 1:
        ex_segs = 14 if lod == 0 else 8
        for side in (+1.0, -1.0):
            add_exhaust_pipe(bm, uv_layer, col_layer, side * 0.34, 0.246, -2.244, -2.06, 0.047, 0.037, ex_segs, METAL, CARBON_DARK)
            add_exhaust_pipe(bm, uv_layer, col_layer, side * 0.46, 0.246, -2.232, -2.06, 0.047, 0.037, ex_segs, METAL, CARBON_DARK)

    # --- 6. Sculpted High-Mounted Swan-Neck GT Rear Wing (Cambered Airfoil + Swept Notched Endplates!) ---
    # Gently arched cambered carbon airfoil across span (-0.84 .. +0.84)
    n_wspan = 12 if lod == 0 else 6
    wing_rings = []
    airfoil_base = [
        (1.064, -1.985), (1.084, -2.035), (1.094, -2.110), (1.112, -2.225),
        (1.118, -2.268), (1.104, -2.270), (1.078, -2.170), (1.058, -2.055),
    ]
    for i in range(n_wspan + 1):
        s = -1.0 + 2.0 * (i / n_wspan)
        wx = s * 0.84
        # Slight elegant downward sweep at tips + mild plan-view sweepback!
        dy = -0.014 * (s * s)
        dz = -0.022 * (s * s)
        wing_rings.append([(wx, y + dy, z + dz) for (y, z) in airfoil_base])
    add_curved_loft(bm, uv_layer, col_layer, wing_rings, CARBON, uv_rect=(0.52, 0.77, 0.98, 0.87), closed_ring=True, cap_ends=True, smooth=True)

    for side in (+1.0, -1.0):
        # Swept notched GT3-style sculpted wing endplate (NOT a square plank!)
        ep_prof = [
            (1.032, -1.975), (1.088, -1.968), (1.132, -2.060),
            (1.148, -2.292), (1.060, -2.305), (0.985, -2.265),
            (0.992, -2.135), (1.015, -2.065),
        ]
        e_rings = [[(side * (0.838 + 0.012 * t), y, z) for (y, z) in ep_prof] for t in (0.0, 1.0)]
        if side < 0:
            e_rings.reverse()
        add_curved_loft(bm, uv_layer, col_layer, e_rings, CARBON, closed_ring=True, cap_ends=True, smooth=False)

        # Curved swan-neck dark-metal upright pylon rising from rear deck and arcing gracefully over the wing!
        pylon_prof = [
            (0.865, -1.925), (0.865, -2.020), (1.020, -2.045),
            (1.118, -2.035), (1.124, -2.115), (1.095, -2.125),
            (1.092, -2.060), (0.990, -1.990),
        ]
        p_rings = [[(side * (0.31 + 0.016 * t), y, z) for (y, z) in pylon_prof] for t in (0.0, 1.0)]
        if side < 0:
            p_rings.reverse()
        add_curved_loft(bm, uv_layer, col_layer, p_rings, METAL, closed_ring=True, cap_ends=True, smooth=False)

    # --- 7. Sleek Low-Profile Arched Aerodynamic Roof Lightbar (Amber deployed / Green ending) ---
    # Streamlined thin airfoil lens section (only 5.6cm tall, gracefully arched to follow roof curvature!)
    bar_sec = [
        (0.000, -0.095), (0.000, +0.088), (0.018, +0.112), (0.044, +0.080),
        (0.056, +0.000), (0.044, -0.082), (0.018, -0.108),
    ]

    def add_arched_bar_seg(x0, x1, rgba, taper_end=0, uv_rect=(0.52, 0.88, 0.98, 0.98)):
        n_seg = 5 if lod == 0 else 3
        rings = []
        for i in range(n_seg + 1):
            t = i / n_seg
            x = x0 + (x1 - x0) * t
            # Roof arch curve: drops slightly toward outer edges + mild V-sweep backward at tips!
            u_norm = abs(x) / 0.50
            y_base = 1.288 - 0.030 * (u_norm * u_norm)
            z_base = -0.055 - 0.032 * (u_norm * u_norm)
            sc = 1.0
            if taper_end == +1 and t > 0.5:
                sc = 1.0 - 0.42 * ((t - 0.5) * 2.0) ** 1.4
            elif taper_end == -1 and t < 0.5:
                sc = 1.0 - 0.42 * ((0.5 - t) * 2.0) ** 1.4
            rings.append([(x, y_base + dy * sc, z_base + dz * (0.75 + 0.25 * sc)) for (dy, dz) in bar_sec])
        add_curved_loft(bm, uv_layer, col_layer, rings, rgba, uv_rect=uv_rect, closed_ring=True, cap_ends=True, smooth=True)

    # Sleek tapered outer aerodynamic endcaps (carbon)
    add_arched_bar_seg(+0.465, +0.525, CARBON, taper_end=+1)
    add_arched_bar_seg(-0.525, -0.465, CARBON, taper_end=-1)
    # Left & right high-intensity outer strobe banks
    add_arched_bar_seg(+0.190, +0.464, EM_BAR_L, uv_rect=(0.52, 0.88, 0.68, 0.98))
    add_arched_bar_seg(-0.464, -0.190, EM_BAR_R, uv_rect=(0.82, 0.88, 0.98, 0.98))
    # Inner dual strobe modules
    add_arched_bar_seg(+0.098, +0.188, EM_BAR_C, uv_rect=(0.68, 0.88, 0.74, 0.98))
    add_arched_bar_seg(-0.188, -0.098, EM_BAR_C, uv_rect=(0.76, 0.88, 0.82, 0.98))
    # Center low-drag carbon bridge housing + flush backlit SAFETY CAR lens strip front & rear
    add_arched_bar_seg(-0.097, +0.097, CARBON)
    add_box_part(bm, uv_layer, col_layer, (0.0, 1.314, +0.056), (0.088, 0.016, 0.006), EM_BAR_PLATE, uv_box=(0.70, 0.88, 0.80, 0.98))
    add_box_part(bm, uv_layer, col_layer, (0.0, 1.314, -0.160), (0.088, 0.016, 0.006), EM_BAR_PLATE, uv_box=(0.70, 0.88, 0.80, 0.98))

    # Sleek contoured low-drag carbon mounting pedestals seated flush on roof rails
    for side in (+1.0, -1.0):
        mt_rings = [
            [(side * 0.43, 1.225, -0.145), (side * 0.43, 1.225, +0.025), (side * 0.43, 1.275, +0.015), (side * 0.43, 1.275, -0.135)],
            [(side * 0.49, 1.210, -0.150), (side * 0.49, 1.210, +0.020), (side * 0.49, 1.262, +0.010), (side * 0.49, 1.262, -0.140)],
        ]
        if side < 0:
            mt_rings.reverse()
        add_curved_loft(bm, uv_layer, col_layer, mt_rings, CARBON, closed_ring=True, cap_ends=True, smooth=False)


# ---------------------------------------------------------------------------
# Main GT Safety Car Body Builder (LOD0, LOD1, LOD2)
# ---------------------------------------------------------------------------
def build_body_bmesh(lod=0):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    col_layer = bm.loops.layers.float_color.new("Color")

    z_list = build_z_stations(lod)
    v_list = build_v_stations(lod)
    nz = len(z_list)
    nv = len(v_list)

    surf_pts = [[eval_body_section(z, v) for v in v_list] for z in z_list]

    half_grids = {}
    for side_sign in (+1.0, -1.0):
        grid_v = [[None] * nv for _ in range(nz)]
        grid_info = [[None] * nv for _ in range(nz)]
        for iz, z in enumerate(z_list):
            for iv, v in enumerate(v_list):
                x0, y0, z0 = surf_pts[iz][iv]
                zone, ch, seam, recess = classify_outer_shell(x0, y0, z, v)
                if lod >= 2:
                    recess *= 0.35
                nout = eval_body_normal_half(z, v)
                px = (x0 - nout.x * recess) * side_sign
                py = y0 - nout.y * recess
                pz = z0 - nout.z * recess
                if iv == nv - 1:
                    px = 0.0
                grid_v[iz][iv] = bm.verts.new(to_bl(px, py, pz))
                grid_info[iz][iv] = (px, py, pz, zone, ch, seam)
        half_grids[side_sign] = (grid_v, grid_info)

        for iz in range(nz - 1):
            for iv in range(nv - 1):
                v00, v10, v11, v01 = grid_v[iz][iv], grid_v[iz + 1][iv], grid_v[iz + 1][iv + 1], grid_v[iz][iv + 1]
                verts = [v00, v01, v11, v10] if side_sign > 0 else [v00, v10, v11, v01]
                infos = [
                    grid_info[iz][iv],
                    grid_info[iz][iv + 1] if side_sign > 0 else grid_info[iz + 1][iv],
                    grid_info[iz + 1][iv + 1],
                    grid_info[iz + 1][iv] if side_sign > 0 else grid_info[iz][iv + 1],
                ]
                zm = (z_list[iz] + z_list[iz + 1]) * 0.5
                vm = (v_list[iv] + v_list[iv + 1]) * 0.5
                xm = sum(abs(inf[0]) for inf in infos) * 0.25
                ym = sum(inf[1] for inf in infos) * 0.25
                f_zone, f_ch, f_seam, _ = classify_outer_shell(xm, ym, zm, vm)
                try:
                    f = bm.faces.new(verts)
                    f.smooth = True
                    for loop, inf in zip(f.loops, infos):
                        loop[uv_layer].uv = map_body_uv(inf[0], inf[1], inf[2], vm, side_sign)
                        loop[col_layer] = (f_zone, f_ch, 1.0, min(f_seam, inf[5]))
                except ValueError:
                    pass

    # Close curved front & rear fascias with deep sculpted intake / light recesses
    for end_iz, is_front in ((nz - 1, True), (0, False)):
        gL, infL = half_grids[+1.0]
        gR, infR = half_grids[-1.0]
        inset_z = -0.058 if is_front else +0.052
        ringL, ringR = [], []
        for iv in range(nv):
            px, py, pz, _, _, _ = infL[end_iz][iv]
            sx = px * (0.91 if iv < nv - 3 else 0.96)
            ringL.append(bm.verts.new(to_bl(sx, py, pz + inset_z)))
            ringR.append(bm.verts.new(to_bl(-sx, py, pz + inset_z)))

        for iv in range(nv - 1):
            vc_mid = (v_list[iv] + v_list[iv + 1]) * 0.5
            for side_sign, gS, rS in ((+1.0, gL, ringL), (-1.0, gR, ringR)):
                o0, o1 = gS[end_iz][iv], gS[end_iz][iv + 1]
                i0, i1 = rS[iv], rS[iv + 1]
                if is_front:
                    verts = [o0, o1, i1, i0] if side_sign > 0 else [o0, i0, i1, o1]
                else:
                    verts = [o0, i0, i1, o1] if side_sign > 0 else [o0, o1, i1, i0]
                bezel_zone = 0.25 if vc_mid < 0.36 else 0.00
                try:
                    f = bm.faces.new(verts)
                    f.smooth = True
                    for loop in f.loops:
                        co = loop.vert.co
                        loop[uv_layer].uv = map_body_uv(co.x, co.z, -co.y, vc_mid, side_sign)
                        loop[col_layer] = (bezel_zone, 0.0, 1.0, 0.78)
                except ValueError:
                    pass

            l0, l1, r0, r1 = ringL[iv], ringL[iv + 1], ringR[iv], ringR[iv + 1]
            verts = [l0, l1, r1, r0] if is_front else [l0, r0, r1, l1]
            # Front lower intake is dark carbon grille; rear mid bumper is body-color paint with recessed dark light cove on top & carbon diffuser below!
            if is_front:
                cap_zone = 0.25 if vc_mid < 0.44 else 0.00
            else:
                cap_zone = 0.25 if (vc_mid < 0.12 or 0.32 <= vc_mid <= 0.48) else 0.00
            cap_seam = 0.35 if cap_zone == 0.25 else 0.92
            try:
                f = bm.faces.new(verts)
                f.smooth = False
                for loop in f.loops:
                    co = loop.vert.co
                    loop[uv_layer].uv = map_body_uv(co.x, co.z, -co.y, vc_mid, +1.0)
                    loop[col_layer] = (cap_zone, 0.0, 1.0, cap_seam)
            except ValueError:
                pass

    # Rolled wheel-arch lips + dark wheel-well liner barrels + closed underbody floorpan
    gL, infL = half_grids[+1.0]
    gR, infR = half_grids[-1.0]
    for side_sign, gS, infS in ((+1.0, gL, infL), (-1.0, gR, infR)):
        lip_verts, well_verts = [], []
        for iz in range(nz):
            px, py, pz, _, _, _ = infS[iz][0]
            in_arch = arch_cutout_y(z_list[iz]) > hermite_piecewise(z_list[iz], K_SILL) + 0.004
            lip_abs_x = max(0.24, abs(px) - (0.044 if in_arch else 0.032))
            lip_x = lip_abs_x * side_sign
            well_abs_x = min(0.48 if in_arch else 0.52, max(0.18, lip_abs_x - 0.045))
            well_x = well_abs_x * side_sign
            # Follow the rising front/rear bumper silhouette upward so no underbody skirt ever protrudes below bumper!
            well_y = py if in_arch else max(0.140, py)
            lip_verts.append(bm.verts.new(to_bl(lip_x, py, pz)))
            well_verts.append(bm.verts.new(to_bl(well_x, well_y, pz)))

        for iz in range(nz - 1):
            o0, o1 = gS[iz][0], gS[iz + 1][0]
            l0, l1 = lip_verts[iz], lip_verts[iz + 1]
            w0, w1 = well_verts[iz], well_verts[iz + 1]
            verts_lip = [o0, o1, l1, l0] if side_sign > 0 else [o0, l0, l1, o1]
            verts_well = [l0, l1, w1, w0] if side_sign > 0 else [l0, w0, w1, l1]
            for verts, rgba in ((verts_lip, (0.25, 0.0, 0.72, 0.35)), (verts_well, (0.25, 0.0, 0.25, 0.15))):
                try:
                    f = bm.faces.new(verts)
                    f.smooth = True
                    for loop in f.loops:
                        loop[uv_layer].uv = (0.04, 0.04)
                        loop[col_layer] = rgba
                except ValueError:
                    pass

        for z_ax, r_arch in ((Z_FRONT_AXLE, ARCH_R_FRONT), (Z_REAR_AXLE, ARCH_R_REAR)):
            segs = 12 if lod == 0 else (8 if lod == 1 else 5)
            hub_v = bm.verts.new(to_bl(0.47 * side_sign, 0.135, z_ax))
            arc_vs = []
            for k in range(segs + 1):
                ang = math.pi * k / segs
                za = z_ax - r_arch * math.cos(ang)
                ya = max(0.135, Y_HUB + r_arch * math.sin(ang))
                arc_vs.append(bm.verts.new(to_bl(0.47 * side_sign, ya, za)))
            for k in range(segs):
                verts = [hub_v, arc_vs[k], arc_vs[k + 1]] if side_sign > 0 else [hub_v, arc_vs[k + 1], arc_vs[k]]
                try:
                    f = bm.faces.new(verts)
                    f.smooth = False
                    for loop in f.loops:
                        loop[uv_layer].uv = (0.04, 0.04)
                        loop[col_layer] = (0.25, 0.0, 0.22, 0.15)
                except ValueError:
                    pass

    # Flat central undertray kept strictly inside wheelbase & ahead of rear diffuser upsweep (zero protruding corners!)
    add_box_part(bm, uv_layer, col_layer, (0.0, 0.142, +0.02), (0.50, 0.012, 1.78), (0.25, 0.0, 0.22, 0.2))

    # Add smooth curved DLO glazing + conformal headlights, tail lights, carbon aero, swan-neck wing & arched lightbar!
    build_smooth_glass_dlo(bm, uv_layer, col_layer, lod)
    build_conformal_lighting_and_aero(bm, uv_layer, col_layer, lod)

    # On LOD2 ONLY: merge 4 simplified static wheels into SC_Merged_LOD2 for 1 single draw call!
    if lod >= 2:
        for z_ax, tx, w_half in ((Z_FRONT_AXLE, TRACK_HALF_F, 0.140), (Z_REAR_AXLE, TRACK_HALF_R, 0.155)):
            for side in (+1.0, -1.0):
                add_cylinder_x(bm, uv_layer, col_layer, (Y_HUB, z_ax), side * tx - w_half, side * tx + w_half, TYRE_R, 14, (0.25, 0.0, 0.42, 0.25))
                face_x = side * (tx + w_half + 0.003)
                in_x = side * (tx + w_half - 0.020)
                x0, x1 = (in_x, face_x) if face_x > in_x else (face_x, in_x)
                add_cylinder_x(bm, uv_layer, col_layer, (Y_HUB, z_ax), x0, x1, RIM_R * 0.96, 12, (0.75, 0.20, 0.78, 0.85))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


# ---------------------------------------------------------------------------
# Precision GT Wheel Builder (LOD0 / LOD1) — Centered at Origin for 4x InstancedMesh
# ---------------------------------------------------------------------------
def build_wheel_bmesh(lod=0):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    col_layer = bm.loops.layers.float_color.new("Color")

    segs = 36 if lod == 0 else 18
    w_half = 0.148

    if lod == 0:
        tyre_prof = [
            (-w_half + 0.014, RIM_R - 0.006, 0.00, 0.5),
            (-w_half - 0.002, RIM_R + 0.025, 0.08, 0.5),
            (-w_half - 0.006, TYRE_R - 0.032, 0.18, 0.5),
            (-w_half + 0.008, TYRE_R - 0.007, 0.26, 0.2),
            (-w_half + 0.034, TYRE_R + 0.000, 0.34, 0.0),
            (0.0,             TYRE_R + 0.002, 0.50, 0.0),
            (+w_half - 0.034, TYRE_R + 0.000, 0.66, 0.0),
            (+w_half - 0.008, TYRE_R - 0.007, 0.74, 0.2),
            (+w_half + 0.006, TYRE_R - 0.032, 0.82, 0.5),
            (+w_half + 0.002, RIM_R + 0.025, 0.92, 0.5),
            (+w_half - 0.014, RIM_R - 0.006, 1.00, 0.5),
        ]
    else:
        tyre_prof = [
            (-w_half + 0.014, RIM_R - 0.006, 0.00, 0.5),
            (-w_half - 0.004, TYRE_R - 0.026, 0.16, 0.5),
            (-w_half + 0.022, TYRE_R,         0.32, 0.0),
            (+w_half - 0.022, TYRE_R,         0.68, 0.0),
            (+w_half + 0.004, TYRE_R - 0.026, 0.84, 0.5),
            (+w_half - 0.014, RIM_R - 0.006, 1.00, 0.5),
        ]

    n_p = len(tyre_prof)
    rings = []
    for k in range(segs):
        ang = 2.0 * math.pi * k / segs
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([bm.verts.new(to_bl(px, pr * sa, pr * ca)) for (px, pr, _, _) in tyre_prof])

    for k in range(segs):
        nk = (k + 1) % segs
        v0, v1 = k / segs, (k + 1) / segs
        for p in range(n_p - 1):
            try:
                f = bm.faces.new([rings[k][p], rings[k][p + 1], rings[nk][p + 1], rings[nk][p]])
                f.smooth = True
                u0, g0 = tyre_prof[p][2], tyre_prof[p][3]
                u1, g1 = tyre_prof[p + 1][2], tyre_prof[p + 1][3]
                gm = 0.5 * (g0 + g1)
                for loop, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_layer].uv = uv
                    loop[col_layer] = (0.0, gm, 1.0, 1.0)
            except ValueError:
                pass

    rim_prof = [
        (+w_half - 0.010, RIM_R + 0.002),
        (+w_half - 0.004, RIM_R - 0.008),
        (+w_half - 0.026, RIM_R - 0.016),
        (-w_half + 0.028, RIM_R - 0.022),
        (-w_half + 0.012, RIM_R - 0.004),
    ]
    n_r = len(rim_prof)
    r_rings = []
    for k in range(segs):
        ang = 2.0 * math.pi * k / segs
        ca, sa = math.cos(ang), math.sin(ang)
        r_rings.append([bm.verts.new(to_bl(px, pr * sa, pr * ca)) for (px, pr) in rim_prof])
    for k in range(segs):
        nk = (k + 1) % segs
        for p in range(n_r - 1):
            try:
                f = bm.faces.new([r_rings[k][p], r_rings[k][p + 1], r_rings[nk][p + 1], r_rings[nk][p]])
                f.smooth = True
                ao_b = 0.96 if p == 0 else (0.74 if p == 1 else 0.42)
                for loop in f.loops:
                    loop[uv_layer].uv = (p / n_r, k / segs)
                    loop[col_layer] = (0.50, 0.25, ao_b, 1.0)
            except ValueError:
                pass

    RIM_SPOKE = (0.50, 0.50, 0.96, 1.0)
    RIM_HUB = (0.50, 1.00, 0.96, 1.0)
    for p in range(5):
        a_base = 2.0 * math.pi * p / 5
        for s_dir in (-1.0, +1.0):
            a_in = a_base + s_dir * 0.11
            a_out = a_base + s_dir * 0.285
            pts_seg = [
                (+0.056, 0.058, a_in),
                (+0.098, 0.146, 0.5 * (a_in + a_out) - s_dir * 0.02),
                (+w_half - 0.022, RIM_R - 0.012, a_out),
            ]
            w_spoke = 0.0125 if lod == 0 else 0.016
            t_spoke = 0.016
            sec_rings = []
            for (sx, sr, sa) in pts_seg:
                cy, cz = sr * math.sin(sa), sr * math.cos(sa)
                ty, tz = math.cos(sa), -math.sin(sa)
                sec_rings.append([
                    bm.verts.new(to_bl(sx + t_spoke * 0.5, cy - w_spoke * ty, cz - w_spoke * tz)),
                    bm.verts.new(to_bl(sx + t_spoke * 0.5, cy + w_spoke * ty, cz + w_spoke * tz)),
                    bm.verts.new(to_bl(sx - t_spoke * 0.5, cy + w_spoke * ty, cz + w_spoke * tz)),
                    bm.verts.new(to_bl(sx - t_spoke * 0.5, cy - w_spoke * ty, cz - w_spoke * tz)),
                ])
            for si in range(len(sec_rings) - 1):
                rA, rB = sec_rings[si], sec_rings[si + 1]
                for ci in range(4):
                    cj = (ci + 1) % 4
                    try:
                        f = bm.faces.new([rA[ci], rA[cj], rB[cj], rB[ci]])
                        f.smooth = False
                        for loop in f.loops:
                            loop[uv_layer].uv = (0.5, 0.5)
                            loop[col_layer] = RIM_SPOKE
                    except ValueError:
                        pass

    add_cylinder_x(bm, uv_layer, col_layer, (0.0, 0.0), +0.020, +0.072, 0.068, 16 if lod == 0 else 10, RIM_SPOKE)
    add_cylinder_x(bm, uv_layer, col_layer, (0.0, 0.0), +0.068, +0.088, 0.032, 6, RIM_HUB)

    ROTOR = (1.00, 0.50, 0.90, 1.0)
    add_cylinder_x(bm, uv_layer, col_layer, (0.0, 0.0), -0.024, +0.008, 0.204, 24 if lod == 0 else 12, ROTOR)
    add_cylinder_x(bm, uv_layer, col_layer, (0.0, 0.0), -0.040, +0.022, 0.112, 16 if lod == 0 else 10, (0.50, 0.0, 0.45, 1.0))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def bake_bvh_ao(bm, n_rays=48, ray_dist=0.95, include_ground=True):
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bm.normal_update()
    bvh = BVHTree.FromBMesh(bm)
    col_layer = bm.loops.layers.float_color.get("Color")
    if not col_layer:
        return

    golden = math.pi * (3.0 - math.sqrt(5.0))
    hemi = []
    for i in range(n_rays):
        u = (i + 0.5) / n_rays
        r = math.sqrt(u)
        theta = golden * i
        z = math.sqrt(max(0.0, 1.0 - u))
        hemi.append((r * math.cos(theta), r * math.sin(theta), z))

    vert_ao = {}
    for v in bm.verts:
        p = v.co
        n = v.normal
        if n.length < 1e-6:
            vert_ao[v.index] = 1.0
            continue
        n = n.normalized()
        up = Vector((0.0, 0.0, 1.0)) if abs(n.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        t1 = up.cross(n).normalized()
        t2 = n.cross(t1).normalized()
        origin = p + n * 0.005
        occ = 0.0
        for (hx, hy, hz) in hemi:
            d = t1 * hx + t2 * hy + n * hz
            hit, _, _, dist = bvh.ray_cast(origin, d, ray_dist)
            if hit is not None:
                occ += (1.0 - dist / ray_dist) ** 0.78
            elif include_ground and d.z < -0.02:
                t_g = -origin.z / d.z
                if 0.0 < t_g < 1.1:
                    occ += 0.70 * (1.0 - t_g / 1.1) ** 0.85
        vert_ao[v.index] = clamp(1.0 - (occ / n_rays) * 1.10, 0.18, 1.0)

    for f in bm.faces:
        for loop in f.loops:
            c = loop[col_layer]
            # Keep emissive zones clean (no self-shadow darkening on LED blades/lightbar)
            ao_final = 1.0 if c[0] > 0.9 else clamp(c[2] * vert_ao[loop.vert.index], 0.16, 1.0)
            loop[col_layer] = (c[0], c[1], ao_final, c[3])


def bmesh_to_object(name, bm, mat):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    # Explicitly mark the FLOAT_COLOR layer active & render-default so Blender 5.2 glTF exporter writes COLOR_0
    if len(mesh.color_attributes) > 0:
        mesh.color_attributes.active_color_index = 0
        mesh.color_attributes.render_color_index = 0
        try:
            mesh.color_attributes.default_color_name = mesh.color_attributes[0].name
        except Exception:
            pass
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def make_neutral_mat(name):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF") if nt else None
    if bsdf:
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Color"
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.35
    return mat


def make_preview_mat(name, ramp_stops, roughness=0.22, coat=0.9):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "Color"
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = 'CONSTANT'
    elts = ramp.color_ramp.elements
    elts[0].position, elts[0].color = ramp_stops[0]
    elts[1].position, elts[1].color = ramp_stops[1]
    for pos, col in ramp_stops[2:]:
        e = elts.new(pos)
        e.color = col
    mul_ao = nt.nodes.new("ShaderNodeVectorMath")
    mul_ao.operation = 'SCALE'
    nt.links.new(attr.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Red"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], mul_ao.inputs[0])
    nt.links.new(sep.outputs["Blue"], mul_ao.inputs["Scale"])
    nt.links.new(mul_ao.outputs["Vector"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def render_blender_previews(out_dir, body_obj, wheel_obj):
    os.makedirs(out_dir, exist_ok=True)
    wheel_insts = []
    wheel_specs = [
        (+TRACK_HALF_F, Y_HUB, Z_FRONT_AXLE, 0.96, +1.0),
        (-TRACK_HALF_F, Y_HUB, Z_FRONT_AXLE, 0.96, -1.0),
        (+TRACK_HALF_R, Y_HUB, Z_REAR_AXLE, 1.06, +1.0),
        (-TRACK_HALF_R, Y_HUB, Z_REAR_AXLE, 1.06, -1.0),
    ]
    for idx, (wx, wy, wz, sx, flip) in enumerate(wheel_specs):
        w = bpy.data.objects.new(f"__prev_w{idx}", wheel_obj.data)
        bpy.context.collection.objects.link(w)
        w.location = to_bl(wx, wy, wz)
        w.scale = (sx, 1.0, 1.0)
        if flip < 0:
            w.rotation_euler = (0.0, 0.0, math.pi)
        wheel_insts.append(w)

    pmat_body = make_preview_mat("__prev_body", [
        (0.00, (0.68, 0.035, 0.055, 1.0)),  # metallic racing crimson paint
        (0.20, (0.04, 0.042, 0.048, 1.0)),  # satin carbon aero
        (0.45, (0.015, 0.025, 0.042, 1.0)), # dark tinted glass
        (0.70, (0.52, 0.54, 0.58, 1.0)),    # brushed titanium / gold
        (0.92, (1.00, 0.62, 0.06, 1.0)),    # lights & amber lightbar
    ], roughness=0.20, coat=0.95)
    pmat_wheel = make_preview_mat("__prev_wheel", [
        (0.00, (0.03, 0.032, 0.035, 1.0)),  # black rubber tyre
        (0.40, (0.14, 0.16, 0.19, 1.0)),    # dark graphite forged rim
        (0.90, (0.48, 0.50, 0.54, 1.0)),    # steel brake disc
    ], roughness=0.45, coat=0.15)

    saved_mats = [body_obj.data.materials[0], wheel_obj.data.materials[0]]
    body_obj.data.materials[0] = pmat_body
    wheel_obj.data.materials[0] = pmat_wheel

    hidden = []
    for o in bpy.context.collection.objects:
        if o not in (body_obj, *wheel_insts):
            o.hide_render = True
            hidden.append(o)

    bpy.ops.mesh.primitive_plane_add(size=30.0, location=(0, 0, -0.002))
    ground = bpy.context.active_object
    gmat = bpy.data.materials.new("__gmat")
    gmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.14, 0.15, 0.17, 1.0)
    gmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.72
    ground.data.materials.append(gmat)

    sun_data = bpy.data.lights.new("Sun", type='SUN')
    sun_data.energy = 3.8
    sun = bpy.data.objects.new("Sun", sun_data)
    bpy.context.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(46), math.radians(15), math.radians(-35))

    world = bpy.context.scene.world or bpy.data.worlds.new("World")
    bpy.context.scene.world = world
    bg = world.node_tree.nodes.get("Background") if world.node_tree else None
    if bg:
        bg.inputs["Color"].default_value = (0.55, 0.64, 0.78, 1.0)
        bg.inputs["Strength"].default_value = 0.90

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 55.0
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam

    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = 'PNG'

    shots = [
        ("blender_front34.png", to_bl(3.8, 1.28, 4.4), to_bl(0.0, 0.56, 0.12)),
        ("blender_rear34.png",  to_bl(-3.9, 1.32, -4.5), to_bl(0.0, 0.60, -0.14)),
        ("blender_side.png",    to_bl(6.2, 0.90, 0.0), to_bl(0.0, 0.56, 0.0)),
    ]
    for fname, pos, tgt in shots:
        cam.location = pos
        cam.rotation_euler = (tgt - pos).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(out_dir, fname)
        bpy.ops.render.render(write_still=True)

    body_obj.data.materials[0] = saved_mats[0]
    wheel_obj.data.materials[0] = saved_mats[1]
    for o in hidden:
        o.hide_render = False
    for o in [ground, sun, cam, *wheel_insts]:
        bpy.data.objects.remove(o, do_unlink=True)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body_mat = make_neutral_mat("SC_BodyMat")
    wheel_mat = make_neutral_mat("SC_WheelMat")

    print("[build_safetycar] Building LOD0 body...")
    bm_b0 = build_body_bmesh(lod=0)
    bake_bvh_ao(bm_b0, n_rays=48, ray_dist=0.95, include_ground=True)
    obj_b0 = bmesh_to_object("SC_Body_LOD0", bm_b0, body_mat)

    print("[build_safetycar] Building LOD0 wheel...")
    bm_w0 = build_wheel_bmesh(lod=0)
    bake_bvh_ao(bm_w0, n_rays=32, ray_dist=0.45, include_ground=False)
    obj_w0 = bmesh_to_object("SC_Wheel_LOD0", bm_w0, wheel_mat)

    print("[build_safetycar] Building LOD1 body + wheel...")
    bm_b1 = build_body_bmesh(lod=1)
    bake_bvh_ao(bm_b1, n_rays=32, ray_dist=0.95, include_ground=True)
    obj_b1 = bmesh_to_object("SC_Body_LOD1", bm_b1, body_mat)

    bm_w1 = build_wheel_bmesh(lod=1)
    bake_bvh_ao(bm_w1, n_rays=20, ray_dist=0.45, include_ground=False)
    obj_w1 = bmesh_to_object("SC_Wheel_LOD1", bm_w1, wheel_mat)

    print("[build_safetycar] Building LOD2 single-draw merged mesh...")
    bm_m2 = build_body_bmesh(lod=2)
    bake_bvh_ao(bm_m2, n_rays=20, ray_dist=0.95, include_ground=True)
    obj_m2 = bmesh_to_object("SC_Merged_LOD2", bm_m2, body_mat)

    for o in (obj_b0, obj_w0, obj_b1, obj_w1, obj_m2):
        o.data.calc_loop_triangles()
        tris = len(o.data.loop_triangles)
        bb = [Vector(c) for c in o.bound_box]
        gx = (min(c.x for c in bb), max(c.x for c in bb))
        gy = (min(c.z for c in bb), max(c.z for c in bb))
        gz = (min(-c.y for c in bb), max(-c.y for c in bb))
        print(
            f"  {o.name:16s}: {tris:6d} tris | glTF X=[{gx[0]:+.3f},{gx[1]:+.3f}] "
            f"Y=[{gy[0]:+.3f},{gy[1]:+.3f}] Z=[{gz[0]:+.3f},{gz[1]:+.3f}]"
        )

    if RENDER_PREVIEW:
        print(f"[build_safetycar] Rendering Blender EEVEE previews to {RENDER_PREVIEW}...")
        render_blender_previews(RENDER_PREVIEW, obj_b0, obj_w0)

    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=True,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
    )
    print(f"[build_safetycar] Exported {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1024:.1f} KiB)")


if __name__ == "__main__":
    main()
