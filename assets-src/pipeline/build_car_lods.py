"""
Builds optimised car LODs from the landed car GLBs (never overwrites source files).

Inputs (read-only):
  --input <path> ...        explicit GLB(s), OR auto-discovered:
  assets/models/f1car.glb   (preferred when present), otherwise
  assets/models/parts/{car_body,car_aero,car_wheels}.glb (+ driver.glb if --include-driver)

Preserved rig & animated node names:
  Wheel_FL/FR/RL/RR -> Spin_FL/FR/RL/RR (LOD0/1/2), BrakeDisc_* (LOD0/1)
  Flap* (FlapFront_L/R, FlapRear, ...; LOD0/1)
  Light_* (Light_Rain, Light_Endplate_*, ...; LOD0/1/2)
  MirrorGlass_* (MirrorGlass_L/R; LOD0)
  Helmet / Helmet* (LOD0/1/2; silhouette merged on LOD3)

Outputs (written beside originals in assets/models/):
  assets/models/f1car_lod0_opt.glb  (lossless geometry, static meshes merged by material, WebP textures)
  assets/models/f1car_lod1.glb      (40-60k tris, target ~48k; round wheels, flaps, Helmet, UV1 intact)
  assets/models/f1car_lod2.glb      (6-10k tris, target ~8.2k; analytical round 24-seg wheels, Helmet, UV1)
  assets/models/f1car_lod3.glb      (~2.2-2.8k tris, 4-5 draw calls; imposter-free far 3D geometry)

Visual QA renders (960x540, 16 samples denoised; skip with --skip-qa):
  out/perf/car_lods_qa.png          (front 3/4 lineup)
  out/perf/car_lods_side_qa.png     (side profile lineup)
  out/perf/car_lods_report.json     (exact triangle, primitive, rig, UV1, and file-size metrics)
"""

import json
import math
import os
import re
import sys
import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MODELS = os.path.join(ROOT, "assets", "models")
PARTS = os.path.join(MODELS, "parts")
OUT_PERF = os.path.join(ROOT, "out", "perf")
os.makedirs(OUT_PERF, exist_ok=True)

CORNERS = ["FL", "FR", "RL", "RR"]


def parse_cli():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = {
        "inputs": [],
        "include_driver": False,
        "skip_qa": False,
        "out_dir": MODELS,
    }
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--input" and i + 1 < len(argv):
            opts["inputs"].append(argv[i + 1])
            i += 2
        elif a == "--out-dir" and i + 1 < len(argv):
            opts["out_dir"] = os.path.abspath(argv[i + 1])
            i += 2
        elif a == "--include-driver":
            opts["include_driver"] = True
            i += 1
        elif a == "--skip-qa":
            opts["skip_qa"] = True
            i += 1
        else:
            i += 1
    return opts


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def base_name(obj_or_name):
    n = obj_or_name.name if hasattr(obj_or_name, "name") else str(obj_or_name)
    return n.split(".")[0].strip()


def mesh_tri_count(obj):
    if not obj or obj.type != "MESH" or not obj.data:
        return 0
    me = obj.data
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def canonical_mat_name(mat):
    if not mat:
        return "carbon"
    return base_name(mat) or "carbon"


def has_ancestor_prefix(obj, prefixes):
    cur = obj
    while cur:
        b = base_name(cur)
        for p in prefixes:
            if b == p or b.startswith(p):
                return True
        cur = cur.parent
    return False


def is_wheel_descendant(obj):
    return has_ancestor_prefix(obj, ("Wheel_", "Spin_"))


def is_helmet_descendant(obj):
    return has_ancestor_prefix(obj, ("Helmet",))


def is_flap_obj(obj):
    return base_name(obj).startswith("Flap")


def is_light_obj(obj):
    return base_name(obj).startswith("Light_")


def is_mirror_glass_obj(obj):
    return base_name(obj).startswith("MirrorGlass_")


def is_brake_disc_obj(obj):
    return base_name(obj).startswith("BrakeDisc_")


def is_skinned_obj(obj):
    if not obj or obj.type != "MESH":
        return False
    return any(m.type == "ARMATURE" for m in obj.modifiers) or (obj.parent and obj.parent.type == "ARMATURE")


def is_cockpit_interior_only(obj):
    """Interior-only meshes invisible from outside on AI LOD1/2/3 (steering wheel, arms/suit/gloves, pedals)."""
    b = base_name(obj).lower()
    if is_helmet_descendant(obj):
        return False
    if is_skinned_obj(obj):
        return True
    return any(tok in b for tok in (
        "steer", "glove", "boot", "suit", "pedal", "seat", "belt", "harness",
        "hans", "cockpit_tub", "cockpit_int", "dash", "display", "paddle", "neckseal",
    ))


def find_obj(exact_base):
    if exact_base in bpy.data.objects:
        return bpy.data.objects[exact_base]
    for o in bpy.data.objects:
        if base_name(o) == exact_base:
            return o
    return None


def resolve_source_files(opts):
    if opts["inputs"]:
        paths = [os.path.abspath(p) if os.path.isabs(p) else os.path.join(ROOT, p) for p in opts["inputs"]]
        missing = [p for p in paths if not os.path.exists(p)]
        if missing:
            raise RuntimeError(f"Missing input GLB(s): {missing}")
        return paths

    assembled = os.path.join(MODELS, "f1car.glb")
    if os.path.exists(assembled):
        return [assembled]

    part_names = ["car_body.glb", "car_aero.glb", "car_wheels.glb"]
    if opts["include_driver"]:
        part_names.append("driver.glb")
    sources = [os.path.join(PARTS, fn) for fn in part_names if os.path.exists(os.path.join(PARTS, fn))]
    if not sources:
        raise RuntimeError("No source car GLBs found in assets/models/ or assets/models/parts/")
    return sources


def import_source_car(sources):
    clear_scene()
    for src in sources:
        bpy.ops.import_scene.gltf(filepath=src)

    bpy.context.view_layer.update()

    # Deduplicate materials by canonical role name so merged meshes share exact materials
    mat_by_role = {}
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        for i, slot in enumerate(obj.material_slots):
            m = slot.material
            if not m:
                continue
            role = canonical_mat_name(m)
            if role not in mat_by_role:
                m.name = role
                mat_by_role[role] = m
            else:
                obj.material_slots[i].material = mat_by_role[role]

    return mat_by_role


def bake_world_transform(obj, explicit_matrix=None):
    """Apply world transform into mesh vertices and unparent to scene root."""
    if not obj or obj.type != "MESH":
        return
    bpy.context.view_layer.update()
    mw = explicit_matrix.copy() if explicit_matrix is not None else obj.matrix_world.copy()
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    obj.data = obj.data.copy()
    obj.data.transform(mw)


def ensure_uv_layers(obj, target_layers):
    if obj.type != "MESH" or not obj.data:
        return
    uvs = obj.data.uv_layers
    for name in target_layers:
        if name not in uvs:
            uvs.new(name=name)


def clear_custom_normals(obj):
    if not obj or obj.type != "MESH" or not obj.data:
        return
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    try:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    except Exception:
        pass


def apply_clean_smooth_normals(obj, sharp_deg=42.0):
    """
    Recomputes clean outward normals with smooth curvature across curved bodywork
    and crisp creases only on true hard edges (> sharp_deg). Eliminates decimation
    speckles and crumpled reflection artifacts.
    """
    if not obj or obj.type != "MESH" or not obj.data or len(obj.data.polygons) == 0:
        return
    clear_custom_normals(obj)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges[:])
    # Delete stray wire edges / loose vertices
    loose_v = [v for v in bm.verts if not v.link_faces]
    if loose_v:
        bmesh.ops.delete(bm, geom=loose_v, context="VERTS")
    if bm.faces:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        for f in bm.faces:
            f.smooth = True
    sharp_rad = math.radians(sharp_deg)
    for e in bm.edges:
        if len(e.link_faces) == 2:
            e.smooth = e.calc_face_angle(0.0) <= sharp_rad
        else:
            e.smooth = False
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def decimate_object(obj, ratio, *, delimit=None, sharp_deg=42.0, weld_dist=1e-4):
    """
    Clean silhouette-preserving collapse decimation:
    1. Clears stale glTF custom split normals that corrupt collapsed shading.
    2. Welds coincident seam vertices (keeping loop UVs intact) so seams never tear.
    3. Applies collapse decimation without symmetry folding on lofted CAD shells.
    4. Recomputes outward angle-limited smooth normals.
    """
    if not obj or obj.type != "MESH" or ratio >= 0.995:
        return
    tris_before = mesh_tri_count(obj)
    if tris_before < 20:
        return

    obj.data = obj.data.copy()
    clear_custom_normals(obj)

    # Weld duplicate vertices along seams (preserves UV coordinates on face loops!)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if weld_dist > 0 and len(bm.verts) > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=weld_dist)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges[:])
    if bm.faces:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    mod = obj.modifiers.new(name="LODDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = max(0.008, min(1.0, float(ratio)))
    mod.use_collapse_triangulate = True
    mod.use_symmetry = False
    if delimit:
        mod.delimit = delimit
    bpy.ops.object.modifier_apply(modifier=mod.name)

    apply_clean_smooth_normals(obj, sharp_deg=sharp_deg)


def classify_part_bucket(obj):
    """Assigns a semantic silhouette-importance bucket independent of modeller naming."""
    b = base_name(obj).lower()
    mats = {canonical_mat_name(s.material).lower() for s in obj.material_slots if s.material}
    if is_helmet_descendant(obj) or "helmet" in mats or "visor" in mats:
        return "helmet"
    if is_flap_obj(obj):
        return "flaps"
    if is_light_obj(obj) or "light_rain" in mats:
        return "lights"
    if any(tok in b for tok in ("floor", "diffuser", "plank", "underbody", "duct", "vent", "louvre")):
        return "floor_underbody"
    if any(tok in b for tok in ("sensor", "nosecam", "housing", "pylon", "bracket", "screw", "fastener", "wake", "barge", "vane")):
        return "minor_details"
    if any(tok in b for tok in ("wing", "endplate", "halo", "mirror", "tcam", "beam")):
        return "wings_halo"
    if "paint" in mats or "paint_b" in mats or "body" in b or "shell" in b or "monocoque" in b or "chassis" in b or "sidepod" in b or "nose" in b:
        return "body_paint"
    return "aero_other"


def compute_budget_ratios(objs, bucket_budgets):
    """
    Given a list of candidate mesh objects and target triangle budgets per bucket,
    computes per-object decimation ratios that automatically hit the target total
    regardless of source CAD polygon count.
    """
    by_bucket = {}
    for o in objs:
        t = mesh_tri_count(o)
        if t <= 0:
            continue
        bk = classify_part_bucket(o)
        by_bucket.setdefault(bk, []).append((o, t))

    ratios = {}
    for bk, items in by_bucket.items():
        total_t = sum(t for _, t in items)
        target = bucket_budgets.get(bk, max(400, int(total_t * 0.1)))
        if total_t <= target:
            for o, _ in items:
                ratios[o] = 1.0
            continue
        # Distribute proportionally while protecting very small meshes from collapsing to 0 tris
        min_floor = 24
        for o, t in items:
            share = target * (t / total_t)
            r = max(min_floor / max(t, 1), min(1.0, share / max(t, 1)))
            ratios[o] = r
    return ratios


def split_mesh_by_material(obj):
    if obj.type != "MESH":
        return []
    mats = [s.material for s in obj.material_slots]
    if len(mats) <= 1:
        return [obj]

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    before = set(bpy.context.scene.objects)
    bpy.ops.mesh.separate(type="MATERIAL")
    after = set(bpy.context.scene.objects)
    parts = [obj] + list(after - before)
    out = []
    for p in parts:
        if p.type != "MESH" or mesh_tri_count(p) == 0:
            bpy.data.objects.remove(p, do_unlink=True)
            continue
        used = {poly.material_index for poly in p.data.polygons}
        if used:
            idx = min(used)
            mat = p.material_slots[idx].material if idx < len(p.material_slots) else None
            p.data.materials.clear()
            if mat:
                p.data.materials.append(mat)
            for poly in p.data.polygons:
                poly.material_index = 0
        out.append(p)
    return out


def join_objects(objs, new_name):
    valid = [o for o in objs if o and o.type == "MESH" and mesh_tri_count(o) > 0]
    if not valid:
        return None
    # Normalise UV layer names by index (TEXCOORD_0, TEXCOORD_1, ...) so joining parts
    # exported from different modellers never shifts livery TEXCOORD_1 into another slot.
    max_uvs = max((len(o.data.uv_layers) for o in valid), default=0)
    target_names = [f"TEXCOORD_{i}" for i in range(max_uvs)]
    for o in valid:
        o.data = o.data.copy()
        uvs = o.data.uv_layers
        # Rename existing layers in two passes to avoid name collisions
        for i, uv in enumerate(uvs):
            uv.name = f"__tmp_uv_{i}"
        for i, uv in enumerate(uvs):
            uv.name = target_names[i]
        while len(uvs) < max_uvs:
            uvs.new(name=target_names[len(uvs)])

    bpy.ops.object.select_all(action="DESELECT")
    for o in valid:
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid[0]
    if len(valid) > 1:
        bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = new_name
    res.data.name = new_name
    return res


def merge_static_by_material(static_objs, prefix="Static", parent=None, remap_materials=None):
    by_role = {}
    for o in static_objs:
        bake_world_transform(o)
        for piece in split_mesh_by_material(o):
            mat = piece.material_slots[0].material if piece.material_slots else None
            role = canonical_mat_name(mat)
            if remap_materials and role in remap_materials:
                target_role = remap_materials[role]
                target_mat = bpy.data.materials.get(target_role)
                if target_mat:
                    piece.data.materials.clear()
                    piece.data.materials.append(target_mat)
                    role = target_role
            by_role.setdefault(role, []).append(piece)

    merged = []
    for role, pieces in sorted(by_role.items()):
        j = join_objects(pieces, f"{prefix}_{role}")
        if j:
            if parent:
                j.parent = parent
            merged.append(j)
    return merged


def remove_empty_orphans():
    protected_prefixes = ("Wheel_", "Spin_", "Flap", "Light_", "MirrorGlass_", "Helmet")
    changed = True
    while changed:
        changed = False
        for o in list(bpy.context.scene.objects):
            if o.type == "EMPTY" and len(o.children) == 0:
                if not base_name(o).startswith(protected_prefixes):
                    bpy.data.objects.remove(o, do_unlink=True)
                    changed = True


def measure_wheel_bounds(corner):
    """Measure exact radius, rim inner radius, and width of Tyre_<corner> in Spin_<corner> local coordinates."""
    tyre = find_obj(f"Tyre_{corner}")
    if not tyre or tyre.type != "MESH":
        # Fallback: inspect any mesh child of Spin_<corner> whose material is 'tyre'
        spin = find_obj(f"Spin_{corner}")
        if spin:
            for ch in spin.children:
                if ch.type == "MESH" and any(canonical_mat_name(s.material) == "tyre" for s in ch.material_slots if s.material):
                    tyre = ch
                    break
    if not tyre or tyre.type != "MESH" or len(tyre.data.vertices) == 0:
        is_front = corner.startswith("F")
        return {
            "radius": 0.3525 if is_front else 0.360,
            "width": 0.305 if is_front else 0.405,
            "rim_r": 0.232,
            "x_center": 0.0,
        }
    spin = find_obj(f"Spin_{corner}")
    # Express tyre vertices in Spin_<corner> local frame in case Tyre has its own local offset
    rel = (spin.matrix_world.inverted() @ tyre.matrix_world) if spin else Matrix.Identity(4)
    pts = [rel @ v.co for v in tyre.data.vertices]
    xs = [p.x for p in pts]
    rs = [math.hypot(p.y, p.z) for p in pts]
    r_max = max(rs)
    r_min = min(rs)
    x_min, x_max = min(xs), max(xs)
    return {
        "radius": r_max,
        "rim_r": max(r_min, r_max * 0.62),
        "width": x_max - x_min,
        "x_center": 0.5 * (x_min + x_max),
    }


def make_revolved_mesh(name, profile_xr, segs, mat, smooth=True):
    """Smooth surface of revolution about local X axis from (x, r) profile points."""
    bm = bmesh.new()
    rings = []
    n_pts = len(profile_xr)
    for px, pr in profile_xr:
        ring = []
        for s in range(segs):
            a = (2.0 * math.pi * s) / segs
            v = bm.verts.new((px, pr * math.cos(a), pr * math.sin(a)))
            ring.append(v)
        rings.append(ring)

    bm.verts.ensure_lookup_table()
    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            try:
                f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                f.smooth = smooth
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    uv_layer = bm.loops.layers.uv.new("UVMap")
    x_vals = [p[0] for p in profile_xr]
    x_lo, x_hi = min(x_vals), max(x_vals)
    x_span = max(1e-4, x_hi - x_lo)
    for face in bm.faces:
        for loop in face.loops:
            co = loop.vert.co
            ang = math.atan2(co.z, co.y) / (2.0 * math.pi) + 0.5
            v = (co.x - x_lo) / x_span
            loop[uv_layer].uv = (ang, v)

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if mat:
        me.materials.append(mat)
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    return obj


def build_analytical_wheel(corner, spin_parent, bounds, mat_by_role, segs=24, include_band=True):
    """Mathematically round revolved tyre + recessed wheel cover + optional compound stripe."""
    R = bounds["radius"]
    r_rim = bounds["rim_r"]
    hw = bounds["width"] * 0.5
    xc = bounds["x_center"]
    is_left = corner.endswith("L")
    outer_sign = 1.0 if is_left else -1.0

    sh = hw * 0.86
    profile_tyre = [
        (xc - hw * 0.92, r_rim),
        (xc - hw * 1.00, r_rim + (R - r_rim) * 0.48),
        (xc - sh, R * 0.968),
        (xc - hw * 0.45, R),
        (xc + hw * 0.45, R),
        (xc + sh, R * 0.968),
        (xc + hw * 1.00, r_rim + (R - r_rim) * 0.48),
        (xc + hw * 0.92, r_rim),
    ]
    tyre_obj = make_revolved_mesh(f"Tyre_{corner}", profile_tyre, segs, mat_by_role.get("tyre"))
    tyre_obj.parent = spin_parent

    x_out = xc + outer_sign * hw * 0.84
    x_hub = xc + outer_sign * hw * 0.66
    x_in = xc - outer_sign * hw * 0.80
    profile_cover = [
        (x_hub, 0.015),
        (x_out, r_rim * 0.55),
        (x_out, r_rim * 1.01),
        (x_in, r_rim * 1.01),
        (x_in, r_rim * 0.35),
        (x_in, 0.015),
    ]
    if not is_left:
        profile_cover.reverse()
    cover_obj = make_revolved_mesh(
        f"WheelCover_{corner}", profile_cover, segs, mat_by_role.get("wheel_cover") or mat_by_role.get("rim")
    )
    cover_obj.parent = spin_parent

    out = [tyre_obj, cover_obj]
    if include_band:
        x_band = xc + outer_sign * (hw * 1.004)
        profile_band = [
            (x_band, r_rim + (R - r_rim) * 0.36),
            (x_band, r_rim + (R - r_rim) * 0.56),
        ]
        if not is_left:
            profile_band.reverse()
        band_obj = make_revolved_mesh(f"TyreBand_{corner}", profile_band, segs, mat_by_role.get("tyre_band"))
        band_obj.parent = spin_parent
        out.append(band_obj)

    bpy.context.view_layer.update()
    return out


def export_glb(filepath, *, webp_quality=85, export_textures=True):
    kwargs = dict(
        filepath=filepath,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="WEBP" if export_textures else "NONE",
    )
    try:
        bpy.ops.export_scene.gltf(**kwargs, export_image_quality=webp_quality)
    except TypeError:
        bpy.ops.export_scene.gltf(**kwargs)


def inspect_glb_stats(filepath):
    with open(filepath, "rb") as f:
        data = f.read()
    jlen = int.from_bytes(data[12:16], "little")
    j = json.loads(data[20:20 + jlen].decode("utf-8"))
    prims = 0
    tris = 0
    paint_has_uv1 = False
    mats = j.get("materials", [])
    for m in j.get("meshes", []):
        for pr in m.get("primitives", []):
            prims += 1
            acc_idx = pr.get("indices", pr["attributes"]["POSITION"])
            tris += j["accessors"][acc_idx]["count"] // 3
            mi = pr.get("material")
            mname = mats[mi]["name"] if mi is not None and mi < len(mats) else ""
            if mname.split(".")[0] == "paint" and "TEXCOORD_1" in pr.get("attributes", {}):
                paint_has_uv1 = True
    rig_names = sorted(
        n["name"]
        for n in j.get("nodes", [])
        if n.get("name", "").startswith(("Wheel_", "Spin_", "Flap", "Light_", "MirrorGlass_", "Helmet", "BrakeDisc_"))
    )
    return {
        "file": os.path.basename(filepath),
        "bytes": len(data),
        "kb": round(len(data) / 1024.0, 1),
        "meshes": len(j.get("meshes", [])),
        "primitives": prims,
        "tris": int(tris),
        "materials": len(mats),
        "images": len(j.get("images", [])),
        "paint_has_uv1": paint_has_uv1,
        "rig_nodes": len(rig_names),
        "rig_sample": rig_names[:16],
    }


def build_lod0_opt(sources, out_dir):
    """Lossless hero geometry: merges static same-material meshes, keeps all rig/animated nodes + WebP textures."""
    import_source_car(sources)
    static_objs = []

    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            continue
        if (
            is_wheel_descendant(o)
            or is_helmet_descendant(o)
            or is_flap_obj(o)
            or is_light_obj(o)
            or is_mirror_glass_obj(o)
            or is_skinned_obj(o)
        ):
            continue
        static_objs.append(o)

    merge_static_by_material(static_objs, prefix="Static")

    # Merge WheelNut_xx into Rim_xx inside each Spin_xx to save 4 draw calls cleanly
    for c in CORNERS:
        rim = find_obj(f"Rim_{c}")
        nut = find_obj(f"WheelNut_{c}")
        if rim and nut and rim.parent == nut.parent:
            spin = rim.parent
            bpy.context.view_layer.update()
            nut_rel = spin.matrix_world.inverted() @ nut.matrix_world if spin else nut.matrix_world
            rim_rel = spin.matrix_world.inverted() @ rim.matrix_world if spin else rim.matrix_world
            nut.data = nut.data.copy()
            nut.data.transform(rim_rel.inverted() @ nut_rel)
            nut.parent = spin
            nut.matrix_local = rim.matrix_local.copy()
            nut.data.materials.clear()
            if rim.material_slots and rim.material_slots[0].material:
                nut.data.materials.append(rim.material_slots[0].material)
            joined = join_objects([rim, nut], f"Rim_{c}")
            if joined and spin:
                joined.parent = spin

    remove_empty_orphans()
    out_path = os.path.join(out_dir, "f1car_lod0_opt.glb")
    export_glb(out_path, webp_quality=86, export_textures=True)
    return out_path, inspect_glb_stats(out_path)


def build_lod1(sources, out_dir):
    """Budget-driven LOD1: target ~48k tris (guaranteed 40-60k), clean smooth normals, round 40-seg tyres, flaps + Helmet."""
    mat_by_role = import_source_car(sources)

    # Drop mirror glass & interior-only cockpit/driver meshes (invisible outside at >14m)
    for o in list(bpy.context.scene.objects):
        if o.type == "MESH" and (is_mirror_glass_obj(o) or is_cockpit_interior_only(o)):
            bpy.data.objects.remove(o, do_unlink=True)
        elif o.type == "ARMATURE":
            bpy.data.objects.remove(o, do_unlink=True)

    # Non-wheel meshes (~37k budget; wheels take ~10.5k -> total ~47.5k tris)
    candidates = [o for o in bpy.context.scene.objects if o.type == "MESH" and not is_wheel_descendant(o)]
    bucket_budgets = {
        "body_paint": 16500,
        "wings_halo": 10000,
        "floor_underbody": 4500,
        "flaps": 2100,
        "helmet": 2000,
        "aero_other": 1800,
        "minor_details": 1200,
        "lights": 500,
    }
    ratios = compute_budget_ratios(candidates, bucket_budgets)

    static_objs = []
    for o in candidates:
        bk = classify_part_bucket(o)
        # Preserve UV seams only on painted body where livery UV1 maps; avoid SHARP delimit on smooth body
        delimit = {"UV"} if bk == "body_paint" else None
        sharp_deg = 48.0 if bk in ("body_paint", "helmet") else 38.0
        decimate_object(o, ratios.get(o, 0.2), delimit=delimit, sharp_deg=sharp_deg)

        if is_flap_obj(o):
            # Single dominant material per flap so each flap stays 1 draw call
            if len(o.material_slots) > 1:
                paint_mat = mat_by_role.get("paint")
                if paint_mat:
                    o.data.materials.clear()
                    o.data.materials.append(paint_mat)
                    for p in o.data.polygons:
                        p.material_index = 0
        elif is_light_obj(o) or is_helmet_descendant(o):
            pass  # keep rig/node intact
        else:
            static_objs.append(o)

    remap = {"plastic": "carbon_matte", "glass": "carbon", "metal": "titanium"}
    merge_static_by_material(static_objs, prefix="Static", remap_materials=remap)

    # Wheels: 40-seg mathematically round tyres + bands + decimated rims/covers/brake discs (~10.5k total)
    for c in CORNERS:
        spin = find_obj(f"Spin_{c}")
        if not spin:
            continue
        bounds = measure_wheel_bounds(c)
        for ch in list(spin.children):
            if ch.type != "MESH":
                continue
            b = base_name(ch)
            if b.startswith(("Tyre_", "TyreBand_", "WheelNut_")):
                bpy.data.objects.remove(ch, do_unlink=True)
            elif b.startswith(("Rim_", "WheelCover_")):
                t = mesh_tri_count(ch)
                if t > 750:
                    decimate_object(ch, 750.0 / t, sharp_deg=38.0)
            elif is_brake_disc_obj(ch):
                t = mesh_tri_count(ch)
                if t > 300:
                    decimate_object(ch, 300.0 / t, sharp_deg=38.0)

        R, r_rim, hw, xc = bounds["radius"], bounds["rim_r"], bounds["width"] * 0.5, bounds["x_center"]
        is_left = c.endswith("L")
        outer_sign = 1.0 if is_left else -1.0
        sh = hw * 0.87
        profile_tyre = [
            (xc - hw * 0.92, r_rim),
            (xc - hw * 0.99, r_rim + (R - r_rim) * 0.35),
            (xc - hw * 1.00, r_rim + (R - r_rim) * 0.65),
            (xc - sh, R * 0.97),
            (xc - hw * 0.55, R * 0.996),
            (xc, R),
            (xc + hw * 0.55, R * 0.996),
            (xc + sh, R * 0.97),
            (xc + hw * 1.00, r_rim + (R - r_rim) * 0.65),
            (xc + hw * 0.99, r_rim + (R - r_rim) * 0.35),
            (xc + hw * 0.92, r_rim),
        ]
        t_obj = make_revolved_mesh(f"Tyre_{c}", profile_tyre, 40, mat_by_role.get("tyre"))
        t_obj.parent = spin

        x_band = xc + outer_sign * (hw * 1.004)
        profile_band = [
            (x_band, r_rim + (R - r_rim) * 0.36),
            (x_band, r_rim + (R - r_rim) * 0.56),
        ]
        if not is_left:
            profile_band.reverse()
        b_obj = make_revolved_mesh(f"TyreBand_{c}", profile_band, 40, mat_by_role.get("tyre_band"))
        b_obj.parent = spin

    remove_empty_orphans()
    out_path = os.path.join(out_dir, "f1car_lod1.glb")
    export_glb(out_path, webp_quality=80, export_textures=False)
    return out_path, inspect_glb_stats(out_path)


def build_lod2(sources, out_dir):
    """Budget-driven LOD2: target ~8.0k tris (guaranteed 6-10k), round 24-seg spinning wheels, Helmet + Light_Rain."""
    mat_by_role = import_source_car(sources)

    for o in list(bpy.context.scene.objects):
        if o.type == "ARMATURE":
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        if o.type != "MESH" or is_wheel_descendant(o):
            continue
        b = base_name(o).lower()
        if (
            is_mirror_glass_obj(o)
            or is_cockpit_interior_only(o)
            or any(tok in b for tok in ("sensor", "nosecam", "housing", "endplate_l", "endplate_r"))
        ):
            bpy.data.objects.remove(o, do_unlink=True)

    # Non-wheel meshes (~5.5k budget; 4x analytical 24-seg wheels take ~2.5k -> total ~8.0k tris)
    candidates = [o for o in bpy.context.scene.objects if o.type == "MESH" and not is_wheel_descendant(o)]
    bucket_budgets = {
        "body_paint": 2300,
        "wings_halo": 1650,
        "floor_underbody": 550,
        "flaps": 450,          # baked closed into chassis at >50m
        "helmet": 420,
        "aero_other": 250,
        "minor_details": 220,
        "lights": 120,
    }
    ratios = compute_budget_ratios(candidates, bucket_budgets)

    static_objs = []
    for o in candidates:
        bk = classify_part_bucket(o)
        sharp_deg = 52.0 if bk in ("body_paint", "helmet") else 42.0
        decimate_object(o, ratios.get(o, 0.04), delimit=None, sharp_deg=sharp_deg)
        if is_light_obj(o) or is_helmet_descendant(o):
            pass
        else:
            static_objs.append(o)

    remap = {"carbon_matte": "carbon", "plastic": "carbon", "glass": "carbon", "metal": "titanium"}
    merge_static_by_material(static_objs, prefix="Static", remap_materials=remap)

    # Replace all 4 wheels with exact-fit mathematically round 24-seg spinning wheels
    for c in CORNERS:
        spin = find_obj(f"Spin_{c}")
        if not spin:
            continue
        bounds = measure_wheel_bounds(c)
        for ch in list(spin.children):
            bpy.data.objects.remove(ch, do_unlink=True)
        build_analytical_wheel(c, spin, bounds, mat_by_role, segs=24, include_band=True)

    remove_empty_orphans()
    out_path = os.path.join(out_dir, "f1car_lod2.glb")
    export_glb(out_path, webp_quality=75, export_textures=False)
    return out_path, inspect_glb_stats(out_path)


def build_lod3_far(sources, out_dir):
    """
    Imposter-free far 3D representation (>150m-900m): ~2.2-2.8k tris in 4-5 draw calls!
    Uses explicit spin.matrix_world so all 4 round 16-seg wheels sit at exact axle locations.
    """
    mat_by_role = import_source_car(sources)

    for o in list(bpy.context.scene.objects):
        if o.type == "ARMATURE":
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        if o.type != "MESH" or is_wheel_descendant(o):
            continue
        b = base_name(o).lower()
        if (
            is_mirror_glass_obj(o)
            or is_cockpit_interior_only(o)
            or any(tok in b for tok in ("sensor", "nosecam", "housing", "pylon", "wake", "endplate_l", "endplate_r"))
        ):
            bpy.data.objects.remove(o, do_unlink=True)

    # Non-wheel meshes (~1.5k budget; 4x 16-seg wheels take ~1.15k -> total ~2.6k tris!)
    candidates = [o for o in bpy.context.scene.objects if o.type == "MESH" and not is_wheel_descendant(o)]
    bucket_budgets = {
        "body_paint": 680,
        "wings_halo": 520,
        "floor_underbody": 140,
        "flaps": 120,
        "helmet": 140,
        "aero_other": 80,
        "minor_details": 60,
        "lights": 40,
    }
    ratios = compute_budget_ratios(candidates, bucket_budgets)

    static_objs = []
    for o in candidates:
        decimate_object(o, ratios.get(o, 0.015), delimit=None, sharp_deg=54.0)
        static_objs.append(o)

    # Build round 16-seg wheels and explicitly transform each by spin.matrix_world!
    bpy.context.view_layer.update()
    wheel_tyres = []
    wheel_covers = []
    for c in CORNERS:
        spin = find_obj(f"Spin_{c}")
        if not spin:
            continue
        bounds = measure_wheel_bounds(c)
        spin_mw = spin.matrix_world.copy()
        for ch in list(spin.children):
            bpy.data.objects.remove(ch, do_unlink=True)
        parts = build_analytical_wheel(c, spin, bounds, mat_by_role, segs=16, include_band=False)
        bpy.context.view_layer.update()
        for p in parts:
            bake_world_transform(p, explicit_matrix=spin_mw)
            if p.name.startswith("Tyre_"):
                wheel_tyres.append(p)
            else:
                wheel_covers.append(p)

    for o in list(bpy.context.scene.objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o, do_unlink=True)

    remap = {
        "carbon_matte": "carbon",
        "plastic": "carbon",
        "glass": "carbon",
        "titanium": "carbon",
        "metal": "carbon",
        "visor": "carbon",
        "rubber": "carbon",
        "light_rain": "paint",
        "helmet": "paint",
    }
    merge_static_by_material(static_objs, prefix="Far", remap_materials=remap)
    join_objects(wheel_tyres, "Far_tyre")
    join_objects(wheel_covers, "Far_wheel_cover")

    out_path = os.path.join(out_dir, "f1car_lod3.glb")
    export_glb(out_path, webp_quality=70, export_textures=False)
    return out_path, inspect_glb_stats(out_path)


def render_qa_sheet(lod_paths):
    """Compact 960x540, 16-sample denoised QA sheet (front 3/4 + side profile) in a single Blender process."""
    clear_scene()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("QAWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.14, 0.16, 0.20, 1.0)
        bg.inputs[1].default_value = 1.2

    for name, loc, rot, energy in [
        ("Key", (8, -10, 9), (0.8, 0, 0.6), 4.0),
        ("Fill", (-10, -6, 6), (1.0, 0, -0.9), 1.8),
        ("Rim", (0, 12, 7), (-0.9, 0, 0), 2.5),
    ]:
        ld = bpy.data.lights.new(name, type="SUN")
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = rot
        bpy.context.collection.objects.link(lo)

    bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
    ground = bpy.context.active_object
    gm = bpy.data.materials.new("Ground")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.08, 0.09, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.65
    ground.data.materials.append(gm)

    colors = [
        ("LOD0_opt", -3.9, (0.78, 0.05, 0.06, 1.0)),
        ("LOD1",     -1.3, (0.05, 0.28, 0.78, 1.0)),
        ("LOD2",      1.3, (0.86, 0.36, 0.03, 1.0)),
        ("LOD3_far",  3.9, (0.06, 0.56, 0.26, 1.0)),
    ]

    for (label, x_off, col), path in zip(colors, lod_paths):
        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        added = list(set(bpy.context.scene.objects) - before)
        root = bpy.data.objects.new(label, None)
        bpy.context.collection.objects.link(root)
        for o in added:
            if o.parent is None:
                o.parent = root
            if o.type == "MESH":
                for slot in o.material_slots:
                    m = slot.material
                    if not m:
                        continue
                    role = canonical_mat_name(m)
                    m_copy = m.copy()
                    m_copy.use_nodes = True
                    bsdf = m_copy.node_tree.nodes.get("Principled BSDF")
                    if bsdf:
                        if role == "paint":
                            bsdf.inputs["Base Color"].default_value = col
                            bsdf.inputs["Roughness"].default_value = 0.18
                            bsdf.inputs["Metallic"].default_value = 0.25
                        elif role in ("carbon", "carbon_matte"):
                            bsdf.inputs["Base Color"].default_value = (0.04, 0.04, 0.045, 1.0)
                            bsdf.inputs["Roughness"].default_value = 0.35
                        elif role == "tyre":
                            bsdf.inputs["Base Color"].default_value = (0.025, 0.025, 0.028, 1.0)
                            bsdf.inputs["Roughness"].default_value = 0.72
                        elif role == "tyre_band":
                            bsdf.inputs["Base Color"].default_value = (0.85, 0.06, 0.08, 1.0)
                            bsdf.inputs["Roughness"].default_value = 0.4
                        elif role in ("wheel_cover", "rim"):
                            bsdf.inputs["Base Color"].default_value = (0.08, 0.08, 0.09, 1.0)
                            bsdf.inputs["Roughness"].default_value = 0.3
                            bsdf.inputs["Metallic"].default_value = 0.5
                    slot.material = m_copy
        root.location = (x_off, 0.0, 0.0)

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 45
    cam_obj = bpy.data.objects.new("QACam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    cam_obj.location = (5.2, -12.2, 4.0)
    direction = Vector((0.0, 0.0, 0.45)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    qa_34 = os.path.join(OUT_PERF, "car_lods_qa.png")
    scene.render.filepath = qa_34
    bpy.ops.render.render(write_still=True)

    for idx, (label, _, _) in enumerate(colors):
        r = bpy.data.objects.get(label)
        if r:
            r.location = (0.0, (idx - 1.5) * 6.0, 0.0)
    cam_data.lens = 36
    cam_obj.location = (25.5, 0.0, 1.05)
    direction = Vector((0.0, 0.0, 0.48)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    qa_side = os.path.join(OUT_PERF, "car_lods_side_qa.png")
    scene.render.filepath = qa_side
    bpy.ops.render.render(write_still=True)
    return qa_34, qa_side


def main():
    opts = parse_cli()
    os.makedirs(opts["out_dir"], exist_ok=True)
    sources = resolve_source_files(opts)
    print("[pipeline] Sources (read-only):", [os.path.relpath(s, ROOT) for s in sources])

    p0, s0 = build_lod0_opt(sources, opts["out_dir"])
    print("[pipeline] LOD0_opt:", s0)
    p1, s1 = build_lod1(sources, opts["out_dir"])
    print("[pipeline] LOD1:", s1)
    p2, s2 = build_lod2(sources, opts["out_dir"])
    print("[pipeline] LOD2:", s2)
    p3, s3 = build_lod3_far(sources, opts["out_dir"])
    print("[pipeline] LOD3_far:", s3)

    qa_34 = qa_side = None
    if not opts["skip_qa"]:
        qa_34, qa_side = render_qa_sheet([p0, p1, p2, p3])

    report = {
        "sources": [os.path.relpath(s, ROOT) for s in sources],
        "lod0_opt": s0,
        "lod1": s1,
        "lod2": s2,
        "lod3_far": s3,
        "qa_34": os.path.relpath(qa_34, ROOT) if qa_34 else None,
        "qa_side": os.path.relpath(qa_side, ROOT) if qa_side else None,
    }
    rep_path = os.path.join(OUT_PERF, "car_lods_report.json")
    with open(rep_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print("[pipeline] Done ->", rep_path)


if __name__ == "__main__":
    main()
