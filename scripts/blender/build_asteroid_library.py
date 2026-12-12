#!/usr/bin/env python
"""
Build the game's asteroid model library from REAL NASA shape models.

Sources (all public domain, NASA/JPL/UA):
  Bennu   - OSIRIS-REx OLA v21 (NASA SVS). The NEAR tier uses the 322 MB
            very-high-resolution model (17.9 M triangles), which carries the
            real boulder field; the photo albedo comes from the textured
            2.7 k-triangle companion model.
  Itokawa - Hayabusa shape model (NASA 3D Resources)
  Eros    - NEAR Shoemaker shape model (NASA 3D Resources)
  Phobos  - Mars Express / MOLA model (NASA 3D Resources)
  Vesta   - Dawn FC HAMO model (NASA 3D Resources)

For each archetype the script:
  1. imports the geometry, centers it and normalizes it to radius 1,
  2. caps the geometry at HIGH_CAP triangles (the bake/warp source),
  3. builds 3 shape variants (identity + 2 low-frequency noise warps),
  4. decimates every variant to 4 LOD tiers: 280 / 1100 / 4000 / 10000 tris,
     the last being the NEAR tier shown within 10 world units,
  5. gives every LOD spherical UVs (uniform, seam-safe, independent of the
     source model's own UV garbage),
  6. bakes the REAL photographic albedo onto those UVs, then derives the
     other two variants' albedo by rolling the equirect map by 1/3 and 2/3
     of a turn, so the texture does not repeat per variant,
  7. bakes a tangent-space normal map per variant from the warped high-poly
     mesh onto the near tier - the real boulder relief now survives at
     every LOD,
  8. exports one GLB per archetype with embedded textures (3 materials,
     one per variant, each with its own albedo + normal map).

Runtime consumer: src/entities/asteroid-models.js

Run (Blender 5.x on PATH):
  blender -b --python scripts/blender/build_asteroid_library.py -- \
    --src /tmp/astro-models --out public/models/asteroids
"""

import argparse
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np

# ---------------------------------------------------------------------------
# Archetype table: (geometry file, albedo file, archetype id, source label).
# `shape` matches the game's SHAPE_TYPES ids.
# ---------------------------------------------------------------------------
ARCHETYPES = [
    ("bennu-hi.glb", "bennu.glb", "spinning_top", "Bennu (OSIRIS-REx OLA v21)"),
    ("itokawa.glb", "itokawa.glb", "rubble_pile", "Itokawa (Hayabusa)"),
    ("eros.glb", "eros.glb", "elongated_potato", "Eros (NEAR Shoemaker)"),
    ("phobos.glb", "phobos.glb", "craggy_rock", "Phobos (Mars Express)"),
    ("vesta.glb", "vesta.glb", "cratered_potato", "Vesta (Dawn)"),
    # v0.82.0 — three more bodies for field variety. None of these three is
    # 2.6 k-triangle preview: Ryugu-class detail with real relief.
    ("chury.obj", None, "comet_nucleus", "67P/Churyumov-Gerasimenko (Rosetta)"),
    ("toutatis.obj", None, "contact_binary", "4179 Toutatis (Goldstone radar)"),
    ("ceres.glb", "ceres.glb", "dwarf_planet", "Ceres (Dawn)"),
]

# Bodies that ship without a photographic map (comet nucleus, radar models)
# get a synthetic dark regolith albedo instead of a photo bake. Real C-type
# reflectance is ~0.05, so the base stays very dark.
SYNTHETIC_ALBEDO = {
    # Real 67P reflects ~6% of the light, but a 0.085 albedo reads as a black
    # hole in the field. These values keep the bodies visibly rock (near the
    # rendered brightness of the photo-mapped archetypes) without going bright.
    "comet_nucleus": (0.135, 0.130, 0.126),
    "contact_binary": (0.150, 0.144, 0.138),
}

# LOD triangle targets: [far, mid, close] plus an optional NEAR tier that is
# only used when the source model is detailed enough to fill it (Bennu's
# 17.9 M-triangle OLA model). The four public NASA 3D Resources models are
# ~2.6 k-triangle preview meshes, so a 10 k near tier would only duplicate
# the close tier there.
LOD_TRIS = [280, 1100, 4000]
NEAR_TRIS = 10000
NEAR_MIN_SOURCE_TRIS = 20_000
# Upper cap for the bake/warp source mesh (keeps Cycles BVH + Python warp fast).
HIGH_CAP = 150_000
# Variant warp: (radial noise amount, noise frequency, non-uniform scale)
VARIANTS = [
    (0.00, 1.0, (1.0, 1.0, 1.0)),
    (0.10, 1.7, (1.00, 1.00, 1.00)),
    (0.14, 2.3, (1.12, 0.92, 1.00)),
]
# Embedded texture sizes. Equirect albedo (2:1) + square normal map.
ALBEDO_W, ALBEDO_H = 512, 256
NORMAL_SIZE = 512


# ---------------------------------------------------------------------------
# Small deterministic noise (value noise + fbm).
# ---------------------------------------------------------------------------
def _hash3(x, y, z):
    s = math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return s - math.floor(s)


def _smooth(t):
    return t * t * (3.0 - 2.0 * t)


def _noise3(x, y, z):
    ix, iy, iz = math.floor(x), math.floor(y), math.floor(z)
    fx, fy, fz = x - ix, y - iy, z - iz
    ux, uy, uz = _smooth(fx), _smooth(fy), _smooth(fz)
    c = {}
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                c[(dx, dy, dz)] = _hash3(ix + dx, iy + dy, iz + dz)
    x00 = c[(0, 0, 0)] + (c[(1, 0, 0)] - c[(0, 0, 0)]) * ux
    x10 = c[(0, 1, 0)] + (c[(1, 1, 0)] - c[(0, 1, 0)]) * ux
    x01 = c[(0, 0, 1)] + (c[(1, 0, 1)] - c[(0, 0, 1)]) * ux
    x11 = c[(0, 1, 1)] + (c[(1, 1, 1)] - c[(0, 1, 1)]) * ux
    y0 = x00 + (x10 - x00) * uy
    y1 = x01 + (x11 - x01) * uy
    return y0 + (y1 - y0) * uz


def _fbm(x, y, z, octaves=3):
    value = 0.0
    amp = 1.0
    freq = 1.0
    norm = 0.0
    for _ in range(octaves):
        value += amp * _noise3(x * freq, y * freq, z * freq)
        norm += amp
        amp *= 0.5
        freq *= 2.0
    return value / norm


# ---------------------------------------------------------------------------
# Mesh helpers
# ---------------------------------------------------------------------------
def import_glb(path):
    """Import one GLB/OBJ into the current scene and return the joined mesh."""
    before = {o.name for o in bpy.context.scene.objects}
    if path.lower().endswith(".obj"):
        bpy.ops.wm.obj_import(filepath=path)
    else:
        # merge_vertices welds the UV/normal seam splits, so decimation sees
        # one closed surface instead of hundreds of face islands.
        try:
            bpy.ops.import_scene.gltf(filepath=path, merge_vertices=True)
        except TypeError:
            bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.context.scene.objects if o.name not in before and o.type == "MESH"]
    if not new:
        raise SystemExit(f"no mesh in {path}")
    for o in bpy.context.scene.objects:
        o.select_set(o in new)
    bpy.context.view_layer.objects.active = new[0]
    if len(new) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    return obj


def normalize_unit(obj):
    """Center on the origin and scale so the largest vertex radius is 1.

    numpy path: the Bennu near-tier source has 8.9 M vertices, and a Python
    per-vertex loop over that took minutes.
    """
    me = obj.data
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    me.vertices.foreach_get("co", co)
    co = co.reshape(n, 3)
    mw = np.array(obj.matrix_world)
    co = co @ mw[:3, :3].T + mw[:3, 3]
    obj.matrix_world.identity()
    ctr = (co.min(axis=0) + co.max(axis=0)) / 2.0
    co -= ctr
    max_r = float(np.linalg.norm(co, axis=1).max()) or 1.0
    co /= max_r
    me.vertices.foreach_set("co", co.reshape(-1))
    me.update()
    return obj


def count_boundary_edges(obj):
    """Open edges of one mesh, after welding the exporter's seam splits."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    n = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    bm.free()
    return n


def make_watertight(obj, label=""):
    """Weld split vertices, close boundary holes, fix face winding.

    The glTF importer keeps vertices split at UV/normal seams. Collapse
    decimation then sees a pile of disconnected face islands and shrinks each
    island on its own, which cracks the surface open along every seam (measured
    499 boundary edges on the 10k Phobos tier). Welding first puts the seams
    back, and the hole fill closes the few genuine gaps in the science meshes.
    """
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    before = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    # Collapse decimation leaves zero-area faces. They still count as faces
    # here, so the boundary count below stays 0 — but the glTF exporter drops
    # them, and every dropped face opens a 3-edge hole in the shipped GLB
    # (measured: 3 zero-area triangles per Bennu mesh, 9 boundary edges in
    # every tier). Delete them ourselves and fill what that reopens.
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
    degenerate = [f for f in bm.faces if f.calc_area() < 1e-9]
    if degenerate:
        bmesh.ops.delete(bm, geom=degenerate, context="FACES")
    # The OLA Bennu source carries three stray triangles per mesh: faces whose
    # three edges are all open, i.e. floating patches that touch nothing. They
    # are not holes (the shell around them is closed), but every boundary-edge
    # audit counts them as 9 open edges. A closed island has 2 faces per edge,
    # so this only ever removes open debris.
    stray = [f for f in bm.faces if all(len(e.link_faces) == 1 for e in f.edges)]
    if stray:
        bmesh.ops.delete(bm, geom=stray, context="FACES")
    bmesh.ops.holes_fill(bm, edges=bm.edges, sides=0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.edges.ensure_lookup_table()
    after = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    bm.to_mesh(me)
    bm.free()
    me.update()

    # Some science meshes carry open slits that no fill operator can close
    # (the OLA Bennu model leaves ~300 unbounded edges). A voxel remesh at
    # 0.6% of the body radius rebuilds a closed manifold shell; boulders
    # larger than 0.6% of the radius survive it.
    remeshed = False
    if after:
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        for mod in list(obj.modifiers):
            obj.modifiers.remove(mod)
        mod = obj.modifiers.new("remesh", "REMESH")
        mod.mode = "VOXEL"
        mod.voxel_size = 0.006
        mod.use_smooth_shade = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
        remeshed = True
        bm = bmesh.new()
        bm.from_mesh(me)
        after = sum(1 for e in bm.edges if len(e.link_faces) == 1)
        bm.free()

    if before or after or remeshed:
        print(f"    watertight{(' ' + label) if label else ''}: {before} -> {after} boundary edges"
              f"{' (voxel remesh)' if remeshed else ''}")
    return after


def warp(obj, amount, freq, nonuniform, seed_offset):
    """Displace along the vertex normal with low-frequency fbm."""
    me = obj.data
    if nonuniform != (1.0, 1.0, 1.0):
        for v in me.vertices:
            v.co.x *= nonuniform[0]
            v.co.y *= nonuniform[1]
            v.co.z *= nonuniform[2]
    if amount > 0:
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.normal_update()
        for v in bm.verts:
            n = v.normal
            x, y, z = v.co.x, v.co.y, v.co.z
            f = _fbm((x + seed_offset[0]) * freq, (y + seed_offset[1]) * freq,
                     (z + seed_offset[2]) * freq, 3) - 0.5
            v.co.x += n.x * f * 2.0 * amount
            v.co.y += n.y * f * 2.0 * amount
            v.co.z += n.z * f * 2.0 * amount
        bm.normal_update()
        bm.to_mesh(me)
        bm.free()
    me.update()
    max_r = max(v.co.length for v in me.vertices) or 1.0
    for v in me.vertices:
        v.co /= max_r
    me.update()


def tri_count(obj):
    # Every source is a triangle soup (glTF), so polygon count == triangle count.
    return len(obj.data.polygons)


def decimate_to(obj, target_tris):
    """Collapse-decimate in stages.

    A single 17.9 M -> 150 k collapse ran for >20 minutes; Blender's collapse
    cost grows sharply with the distance to the target, so stepping down by
    roughly 4x per pass finishes in a fraction of that time.
    """
    cur = tri_count(obj)
    if cur <= target_tris:
        return cur
    while cur > target_tris:
        step = max(target_tris, cur // 4)
        mod = obj.modifiers.new("dec", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.0005, step / cur)
        mod.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
        new_cur = tri_count(obj)
        if new_cur >= cur:  # no progress -> stop instead of looping forever
            break
        cur = new_cur
    return cur


def spherical_uv(obj):
    """Replace the UV layer with a clean spherical (equirect) projection.

    The source models ship wildly different UV layouts (or none at all, like
    the high-resolution OLA mesh). A spherical map is uniform across all 4
    LOD tiers, so one baked normal map works on every tier of a variant.
    """
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    me = obj.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    me.uv_layers.new(name="UVMap", do_init=False)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.sphere_project(direction="ALIGN_TO_OBJECT", align="POLAR_ZX")
    bpy.ops.object.mode_set(mode="OBJECT")


def shade_smooth(obj):
    for poly in obj.data.polygons:
        poly.use_smooth = True


def make_material(name, albedo_img=None, normal_img=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Roughness"].default_value = 0.95
        bsdf.inputs["Metallic"].default_value = 0.0
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.2
    if albedo_img is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = albedo_img
        tex.location = (-700, 300)
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if normal_img is not None:
        ntex = nt.nodes.new("ShaderNodeTexImage")
        ntex.image = normal_img
        ntex.location = (-700, -100)
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.location = (-380, -100)
        nmap.inputs["Strength"].default_value = 1.0
        nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def new_image(name, w, h, is_data=False):
    img = bpy.data.images.new(name, width=w, height=h, alpha=False, is_data=is_data)
    if is_data:
        img.colorspace_settings.name = "Non-Color"
    return img


def synthetic_albedo(name, w, h, base, seed=0):
    """Dark regolith look for bodies without a photographic mosaic.

    Seamless in u (the noise is sampled on a circle) so the rolled variant
    copies stay continuous at the wrap seam.
    """
    yy, xx = np.mgrid[0:h, 0:w]
    u = xx / w
    v = yy / h
    angle = u * 2.0 * np.pi
    cx = np.cos(angle) * 2.2
    cy = np.sin(angle) * 2.2
    field = np.zeros((h, w), dtype=np.float32)
    amp = 1.0
    freq = 1.0
    norm = 0.0
    for octave in range(4):
        field += amp * _value_noise(cx * freq, cy * freq, v * h / w * freq * 6.0 + seed)
        norm += amp
        amp *= 0.5
        freq *= 2.3
    field /= norm
    field = (field - 0.5) * 0.55
    px = np.empty((h, w, 4), dtype=np.float32)
    for c in range(3):
        px[:, :, c] = np.clip(base[c] * (1.0 + field), 0.0, 1.0)
    px[:, :, 3] = 1.0
    img = new_image(name, w, h)
    img.pixels = px.reshape(-1)
    img.pack()
    return img


def _value_noise(x, y, z):
    """Vectorised smooth value noise (bilinear in x/y, linear in z)."""
    xi = np.floor(x)
    yi = np.floor(y)
    zi = np.floor(z)
    fx = x - xi
    fy = y - yi
    fz = z - zi
    ux = fx * fx * (3 - 2 * fx)
    uy = fy * fy * (3 - 2 * fy)
    uz = fz * fz * (3 - 2 * fz)

    def h(dx, dy, dz):
        return np.modf(np.sin((xi + dx) * 12.9898 + (yi + dy) * 78.233 + (zi + dz) * 37.719) * 43758.5453)[0] % 1.0

    def mix(a, b, t):
        return a + (b - a) * t

    x00 = mix(h(0, 0, 0), h(1, 0, 0), ux)
    x10 = mix(h(0, 1, 0), h(1, 1, 0), ux)
    x01 = mix(h(0, 0, 1), h(1, 0, 1), ux)
    x11 = mix(h(0, 1, 1), h(1, 1, 1), ux)
    return mix(mix(x00, x10, uy), mix(x01, x11, uy), uz)


def bake_image(target, image, bake_type, source=None, margin=12):
    """Bake `bake_type` from `source` (selected-to-active) into `image`."""
    mat = target.data.materials[0]
    nt = mat.node_tree
    node = nt.nodes.new("ShaderNodeTexImage")
    node.image = image
    node.select = True
    nt.nodes.active = node

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False
    bake = scene.render.bake
    bake.margin = margin
    bake.use_clear = True
    if source is not None:
        bake.use_selected_to_active = True
        bake.cage_extrusion = 0.06
        bake.use_cage = False
    else:
        bake.use_selected_to_active = False
    bake.normal_space = "TANGENT"
    if bake_type == "DIFFUSE":
        bake.use_pass_direct = False
        bake.use_pass_indirect = False

    bpy.ops.object.select_all(action="DESELECT")
    if source is not None:
        source.select_set(True)
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.bake(type=bake_type, use_clear=True, margin=margin)
    nt.nodes.remove(node)
    image.pack()


def roll_albedo(src, turns, name):
    """Copy an equirect albedo rolled by `turns` (0..1) of a full turn."""
    w, h = src.size
    px = np.array(src.pixels[:], dtype=np.float32).reshape(h, w, 4)
    shift = int(round(w * turns)) % w
    if shift:
        px = np.roll(px, shift, axis=1)
    img = new_image(name, w, h)
    img.pixels = px.ravel()
    img.pack()
    return img


def export_glb(objects, out_path):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        # WebP instead of PNG: the six maps per archetype were 10.8 MB of the
        # 17.6 MB library. three r160 loads EXT_texture_webp natively.
        export_image_format="WEBP",
        export_image_quality=82,
        export_image_webp_fallback=False,
        export_yup=True,
    )


def script_args():
    argv = sys.argv
    needle = os.path.basename(__file__)
    for i, a in enumerate(argv):
        if a.endswith(needle):
            rest = argv[i + 1:]
            return rest[1:] if rest and rest[0] == "--" else rest
    return argv[1:]


def build_archetype(geo_file, albedo_file, shape, label, src_dir):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Cache the capped source: decimating 17.9 M triangles takes minutes, and
    # a crash late in the bake should not pay for it again.
    cache = os.path.join(src_dir, f"cap-{shape}.glb")
    if os.path.exists(cache):
        geo = normalize_unit(import_glb(cache))
        print(f"  geometry: {tri_count(geo)} tris (cached {os.path.basename(cache)})")
        make_watertight(geo)
    else:
        geo = normalize_unit(import_glb(os.path.join(src_dir, geo_file)))
        print(f"  geometry: {tri_count(geo)} tris ({geo_file})")
        # Cap FIRST, weld after. Welding an 8.9 M-vertex bmesh is the single
        # most expensive step of the whole bake (it ran >20 min without
        # finishing); welding the 150 k capped mesh takes seconds and the
        # hole fill then closes the cracks the seam-split decimation left.
        if tri_count(geo) > HIGH_CAP:
            print(f"  decimating bake source -> {HIGH_CAP}")
            decimate_to(geo, HIGH_CAP)
        make_watertight(geo, "source")
        if tri_count(geo) > NEAR_MIN_SOURCE_TRIS:
            bpy.ops.export_scene.gltf(filepath=cache, export_format="GLB", use_selection=False)
            print(f"  cached capped source -> {cache}")
    geo.name = "geo"
    geo_mesh_tris = tri_count(geo)
    targets = list(LOD_TRIS)
    if tri_count(geo) >= NEAR_MIN_SOURCE_TRIS:
        targets.append(NEAR_TRIS)
    print(f"  LOD targets: {targets}")
    # Keep the pristine high mesh as the bake/warp source.
    geo_mesh = geo.data.copy()

    if tri_count(geo) > HIGH_CAP:
        decimate_to(geo, HIGH_CAP)
        make_watertight(geo, "capped")

    # The albedo source is imported SEPARATELY, even when it is the same file:
    # its photo UVs must stay untouched, while the geometry copy gets welded.
    alb = None
    if albedo_file:
        alb = normalize_unit(import_glb(os.path.join(src_dir, albedo_file)))
        alb.name = "albedo_src"
        print(f"  albedo source: {tri_count(alb)} tris ({albedo_file})")

    variant_objs = []
    lod_kinds = []
    for vi, (amount, freq, non_uniform) in enumerate(VARIANTS):
        vhigh = geo.copy()
        vhigh.data = geo_mesh.copy()
        bpy.context.collection.objects.link(vhigh)
        vhigh.name = f"vhi_{shape}_{vi}"
        if vi > 0:
            warp(vhigh, amount, freq, non_uniform, (vi * 313.0, vi * 137.0, vi * 71.0))
        # Placeholder material: the bake needs a material with an image node.
        vhigh.data.materials.clear()
        placeholder = make_material(f"ph_{shape}_v{vi}")
        vhigh.data.materials.append(placeholder)

        lods = []
        for li, target in enumerate(targets):
            m = vhigh.copy()
            m.data = vhigh.data.copy()
            bpy.context.collection.objects.link(m)
            m.data.materials.clear()
            m.data.materials.append(placeholder)
            tris = decimate_to(m, target)
            make_watertight(m, f"v{vi}l{li}")
            # A voxel remesh restores a closed shell but overshoots the target
            # triangle budget, so trim it back and re-check.
            if tri_count(m) > target * 1.3:
                tris = decimate_to(m, target)
                make_watertight(m, f"v{vi}l{li}b")
            shade_smooth(m)
            spherical_uv(m)
            m.name = f"a_{shape}_v{vi}_l{li}"
            print(f"    v{vi} l{li}: {tris} tris")
            lods.append(m)
        variant_objs.append((vhigh, lods))
        lod_kinds.append(targets)

    bpy.context.view_layer.update()

    # ---- Albedo: one per archetype, then rolled copies per variant ----
    if alb is not None:
        base_albedo = new_image(f"albedo_{shape}_v0", ALBEDO_W, ALBEDO_H)
        bake_image(variant_objs[0][1][-1], base_albedo, "DIFFUSE", source=alb)
        print(f"  albedo {ALBEDO_W}x{ALBEDO_H} baked from the photo mosaic")
    else:
        base = SYNTHETIC_ALBEDO.get(shape, (0.10, 0.10, 0.10))
        base_albedo = synthetic_albedo(f"albedo_{shape}_v0", ALBEDO_W, ALBEDO_H, base)
        print(f"  albedo {ALBEDO_W}x{ALBEDO_H} synthetic dark regolith (no photo map)")
    albedo_imgs = [base_albedo]
    for vi in (1, 2):
        albedo_imgs.append(roll_albedo(base_albedo, vi / 3.0, f"albedo_{shape}_v{vi}"))

    # ---- Normal map per variant, from the warped high mesh ----
    mats = []
    for vi, (vhigh, lods) in enumerate(variant_objs):
        nrm = new_image(f"normal_{shape}_v{vi}", NORMAL_SIZE, NORMAL_SIZE, is_data=True)
        bake_image(lods[-1], nrm, "NORMAL", source=vhigh)
        mats.append(make_material(f"mat_{shape}_v{vi}", albedo_imgs[vi], nrm))
        print(f"  normal v{vi}: {NORMAL_SIZE}px baked")

    # ---- Final watertight pass, then materials, then drop the bake sources ----
    # This is the last chance to close a hole: the exporter removes degenerate
    # faces and splits UV seams, so anything still open here ships open.
    export_objects = []
    for vi, (vhigh, lods) in enumerate(variant_objs):
        for m in lods:
            make_watertight(m, f"final v{vi}")
            m.data.materials.clear()
            m.data.materials.append(mats[vi])
            export_objects.append(m)
        bpy.data.objects.remove(vhigh, do_unlink=True)
    if alb is not None:
        bpy.data.objects.remove(alb, do_unlink=True)

    out_path = os.path.join(OUT_DIR, f"asteroid-{shape}.glb")
    export_glb(export_objects, out_path)
    size = os.path.getsize(out_path)
    print(f"  -> {out_path} ({size / 1024 / 1024:.2f} MB)")
    # Read the shipped file back: the in-Blender count cannot see what the
    # exporter drops, so this is the only honest hole check.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=out_path)
    holes = sum(count_boundary_edges(o) for o in bpy.context.scene.objects if o.type == "MESH")
    print(f"  VERIFY {shape}: {holes} boundary edges in the exported GLB")
    return {
        "shape": shape,
        "source": label,
        "file": os.path.basename(out_path),
        "bytes": size,
        "variants": len(VARIANTS),
        "lods": targets,
        "materials": len(mats),
        "albedoPx": [ALBEDO_W, ALBEDO_H],
        "normalPx": [NORMAL_SIZE, NORMAL_SIZE],
    }


def main():
    global OUT_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="/tmp/astro-models")
    ap.add_argument("--out", default="public/models/asteroids")
    ap.add_argument("--only", default="", help="comma list of archetype ids")
    args = ap.parse_args(script_args())
    OUT_DIR = args.out
    os.makedirs(OUT_DIR, exist_ok=True)

    only = {s for s in args.only.split(",") if s}
    manifest = []
    for geo_file, albedo_file, shape, label in ARCHETYPES:
        if only and shape not in only:
            continue
        if not os.path.exists(os.path.join(args.src, geo_file)):
            print(f"SKIP {shape}: missing {geo_file}")
            continue
        print(f"\n=== {shape} <- {geo_file} ({label})")
        manifest.append(build_archetype(geo_file, albedo_file, shape, label, args.src))

    # Merge with an existing manifest so `--only` runs can be split across
    # processes without dropping the already-baked archetypes.
    path = os.path.join(OUT_DIR, "manifest.json")
    merged = {}
    if os.path.exists(path):
        try:
            with open(path) as f:
                for entry in json.load(f).get("archetypes", []):
                    merged[entry["shape"]] = entry
        except (OSError, ValueError):
            merged = {}
    for entry in manifest:
        merged[entry["shape"]] = entry
    ordered = [merged[s] for s in [a[2] for a in ARCHETYPES] if s in merged]
    with open(path, "w") as f:
        json.dump({"lodTris": LOD_TRIS + [NEAR_TRIS], "archetypes": ordered}, f, indent=1)
    print("\nMANIFEST " + json.dumps(manifest))


if __name__ == "__main__":
    main()
