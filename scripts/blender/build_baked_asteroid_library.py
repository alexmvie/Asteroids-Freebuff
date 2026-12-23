#!/usr/bin/env blender --background --python
"""Rebuild the in-game asteroid library with the Blender-baked recipe.

The old library was baked from NASA shape models with 512x256 photo
albedos (blurry) and two synthetic dark-regolith albedos (67P / Toutatis),
which read as flat dark-grey clay in the game and the asset viewer.

This script generates all eight SHAPE_TYPES archetypes x 3 variants x 4 LOD
tiers with the same recipe as the six "Baked Asteroids" the user liked:

  * UV-sphere grid with a split u seam (equirect UVs) at four LOD sizes
    (16x9 / 32x18 / 64x32 / 96x54 -> 256 / 1088 / 3968 / 10176 tris), all
    normalized so the farthest vertex is at radius 1.0,
  * radial LOLA lunar DEM displacement (artifacts/moon-data), analytic
    2048x1024 tangent-space normal map from the true surface derivative,
  * 1024x512 lunar albedo rolled per variant, same green-inverted GLTF
    normal encoding as build_baked_asteroids.py,
  * per-variant own material (albedo + normal), exported as one WebP GLB
    per archetype with mesh names a_<shape>_v<variant>_l<lod>.

The six baked base bodies are reused directly (the moon potato stands in
for the comet nucleus); contact_binary (two-lobe peanut) and dwarf_planet
(near-sphere) get their own baked base shapes.

Run:
  blender --background --python scripts/blender/build_baked_asteroid_library.py
  blender --background --python scripts/blender/build_baked_asteroid_library.py -- --only spinning_top
"""

import json
import os
import sys
import time

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
import build_baked_asteroids as bb  # noqa: E402

DATA = os.path.join(REPO, 'artifacts', 'moon-data')
OUT_MODELS = os.path.join(REPO, 'public', 'models', 'asteroids')
OUT_MAPS = os.path.join(REPO, 'artifacts', 'baked-asteroids', 'library')

# (u segments, v rings) -> tris = 2 * u * (v - 1)
LOD_GRIDS = [(16, 9), (32, 18), (64, 32), (96, 54)]
LOD_TRIS = [2 * u * (v - 1) for (u, v) in LOD_GRIDS]

# Variant warp table: (radial warp amount, warp frequency, non-uniform scale)
VARIANT_WARPS = [
    (0.00, 1.0, (1.00, 1.00, 1.00)),
    (0.07, 1.6, (1.00, 1.00, 1.00)),
    (0.11, 2.1, (1.06, 0.93, 0.97)),
]


# ------------------------------------------------------------ base bodies ---
def base_comet_nucleus(dx, dy, dz):
    """67P-style bilobed nucleus: two unequal lobes joined along y."""
    lobes = [((0.0, -0.30, 0.0), 0.70), ((0.05, 0.43, 0.03), 0.47)]
    ts = []
    for (cx, cy, cz), rad in lobes:
        c2 = cx * cx + cy * cy + cz * cz
        cd = cx * dx + cy * dy + cz * dz
        disc = rad * rad - c2 + cd * cd
        ts.append((cd + np.sqrt(np.maximum(disc, 0.0))) * bb.RADIUS)
    k = 12.0 / bb.RADIUS
    t1, t2 = ts
    r = np.logaddexp(k * t1, k * t2) / k
    n1 = bb.fbm3_np(dx * 0.8 + 13.0, dy * 0.8, dz * 0.8, 2)
    r = r * (1.0 + (n1 - 0.5) * 0.10)
    return (r * dx, r * dy, r * dz)


def base_contact_binary(dx, dy, dz):
    """Toutatis-style two-lobe peanut, lobes side by side along x."""
    lobes = [((-0.36, 0.04, 0.0), 0.62), ((0.42, -0.04, 0.02), 0.54)]
    ts = []
    for (cx, cy, cz), rad in lobes:
        c2 = cx * cx + cy * cy + cz * cz
        cd = cx * dx + cy * dy + cz * dz
        disc = rad * rad - c2 + cd * cd
        ts.append((cd + np.sqrt(np.maximum(disc, 0.0))) * bb.RADIUS)
    k = 11.0 / bb.RADIUS
    t1, t2 = ts
    r = np.logaddexp(k * t1, k * t2) / k
    n1 = bb.fbm3_np(dx * 0.9 + 23.0, dy * 0.9, dz * 0.9, 2)
    r = r * (1.0 + (n1 - 0.5) * 0.09)
    return (r * dx, r * dy, r * dz * 0.88)


def base_dwarf_planet(dx, dy, dz):
    """Ceres-style near-sphere with a slight equatorial bulge and flattening."""
    n1 = bb.fbm3_np(dx * 0.5 + 31.0, dy * 0.5, dz * 0.5, 2)
    r = 1.0 + (n1 - 0.5) * 0.06
    return (bb.RADIUS * dx * r, bb.RADIUS * dy * r * 0.93, bb.RADIUS * dz * r)


BASE_BODIES = {
    'moon': bb.base_moon,
    'spinning_top': bb.base_spinning_top,
    'cratered_potato': bb.base_cratered_potato,
    'rubble_pile': bb.base_rubble_pile,
    'elongated_potato': bb.base_elongated_potato,
    'craggy_rock': bb.base_craggy_rock,
    'comet_nucleus': base_comet_nucleus,
    'contact_binary': base_contact_binary,
    'dwarf_planet': base_dwarf_planet,
}

# Archetype table: shape id -> base body + DEM strength + base shift/roll.
ARCHETYPES = [
    dict(shape='spinning_top', base='spinning_top', dem=0.58, shift=0.05, roll=0.02),
    dict(shape='cratered_potato', base='cratered_potato', dem=0.66, shift=0.31, roll=0.17),
    dict(shape='rubble_pile', base='rubble_pile', dem=0.62, shift=0.57, roll=0.29),
    dict(shape='elongated_potato', base='elongated_potato', dem=0.64, shift=0.73, roll=0.43),
    dict(shape='craggy_rock', base='craggy_rock', dem=0.70, shift=0.12, roll=0.58),
    dict(shape='comet_nucleus', base='moon', dem=0.62, shift=0.46, roll=0.71),
    dict(shape='contact_binary', base='contact_binary', dem=0.60, shift=0.83, roll=0.36),
    dict(shape='dwarf_planet', base='dwarf_planet', dem=0.66, shift=0.64, roll=0.85),
]


def register_variant_base(key, base_fn, warp, freq, scale, seed):
    def fn(dx, dy, dz):
        x, y, z = base_fn(dx, dy, dz)
        k = 1.0
        if warp > 0:
            n = bb.fbm3_np(dx * freq + seed, dy * freq, dz * freq, 2)
            k = 1.0 + (n - 0.5) * 2.0 * warp
        return (x * k * scale[0], y * k * scale[1], z * k * scale[2])
    bb.BASE_FN[key] = fn


def make_shape_dict(arch, vi):
    warp, freq, scale = VARIANT_WARPS[vi]
    base_key = f"{arch['shape']}_v{vi}"
    register_variant_base(
        base_key, BASE_BODIES[arch['base']], warp, freq, scale,
        vi * 7.3 + 2.1,
    )
    return dict(
        base=base_key,
        dem=arch['dem'],
        shift=(arch['shift'] + vi * 0.37) % 1.0,
    )


def build_lod_arrays(shape, dem, u_seg, v_seg):
    """UV-sphere grid with a split u seam; returns verts, faces, vu, vv."""
    rows = v_seg - 1
    cols = u_seg + 1
    us = np.arange(cols) / u_seg
    vs = np.arange(1, v_seg) / v_seg
    U, V = np.meshgrid(us, vs)
    P = bb.surface_point(shape, dem, U, V)
    sp = bb.surface_point(shape, dem, np.array([0.0]), np.array([0.0]))[0]
    npole = bb.surface_point(shape, dem, np.array([0.0]), np.array([1.0]))[0]
    verts = [tuple(sp)]
    vu = [0.5]
    vv = [0.0]
    ring_start = []
    for i in range(rows):
        ring_start.append(len(verts))
        for j in range(cols):
            verts.append(tuple(P[i, j]))
            vu.append(us[j])
            vv.append(vs[i])
    np_idx = len(verts)
    verts.append(tuple(npole))
    vu.append(0.5)
    vv.append(1.0)

    faces = []
    r0 = ring_start[0]
    for j in range(u_seg):
        faces.append((0, r0 + j + 1, r0 + j))
    for i in range(rows - 1):
        a = ring_start[i]
        b = ring_start[i + 1]
        for j in range(u_seg):
            faces.append((a + j, a + j + 1, b + j + 1, b + j))
    rn = ring_start[-1]
    for j in range(u_seg):
        faces.append((np_idx, rn + j, rn + j + 1))

    p0 = np.array(verts[faces[0][0]])
    p1 = np.array(verts[faces[0][1]])
    p2 = np.array(verts[faces[0][2]])
    if float(np.dot(np.cross(p1 - p0, p2 - p0), (p0 + p1 + p2) / 3.0)) < 0:
        faces = [tuple(reversed(f)) for f in faces]

    return np.array(verts, dtype=np.float64), faces, np.array(vu), np.array(vv)


def make_material(name, alb_path, nrm_path):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.95
    bsdf.inputs['Metallic'].default_value = 0.0
    cimg = bpy.data.images.load(alb_path, check_existing=False)
    cimg.colorspace_settings.name = 'sRGB'
    ctex = nt.nodes.new('ShaderNodeTexImage')
    ctex.image = cimg
    nimg = bpy.data.images.load(nrm_path, check_existing=False)
    nimg.colorspace_settings.name = 'Non-Color'
    ntex = nt.nodes.new('ShaderNodeTexImage')
    ntex.image = nimg
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(ctex.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(ntex.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def build_archetype(arch, dem, albedo_src):
    t0 = time.time()
    shape_id = arch['shape']
    print(f'--- {shape_id}')

    # Per-variant LOD vertex arrays + shared normalization factor.
    variant_data = []
    for vi in range(3):
        shape = make_shape_dict(arch, vi)
        lods = [build_lod_arrays(shape, dem, u, v) for (u, v) in LOD_GRIDS]
        max_r = max(float(np.linalg.norm(verts, axis=1).max()) for (verts, _, _, _) in lods)
        variant_data.append((shape, lods, max_r))
    # A single normalization factor for the whole archetype would make the
    # variants differently sized; normalize each variant to radius 1 (its
    # longest vertex at 1.0, like the NASA library).
    bpy.ops.wm.read_factory_settings(use_empty=True)
    export_objs = []
    mats = []
    os.makedirs(OUT_MAPS, exist_ok=True)
    for vi, (shape, lods, max_r) in enumerate(variant_data):
        alb = bb.make_albedo(albedo_src, (arch['roll'] + vi / 3.0) % 1.0)
        bb.NORMAL_W, bb.NORMAL_H = 1024, 1024
        nrm = bb.make_normal_map(shape, dem)
        alb_path = os.path.join(OUT_MAPS, f'{shape_id}-v{vi}-albedo.png')
        nrm_path = os.path.join(OUT_MAPS, f'{shape_id}-v{vi}-normal.png')
        bb.write_png(alb_path, alb[::-1])
        bb.write_png(nrm_path, nrm[::-1])
        mat = make_material(f'baked_{shape_id}_v{vi}', alb_path, nrm_path)
        mats.append(mat)
        for li, (verts, faces, vu, vv) in enumerate(lods):
            vv_norm = verts / max_r
            mesh = bpy.data.meshes.new(f'a_{shape_id}_v{vi}_l{li}')
            mesh.from_pydata([tuple(v) for v in vv_norm], [], faces)
            mesh.update()
            uvl = mesh.uv_layers.new(name='UVMap')
            loop_vidx = np.empty(len(mesh.loops), dtype=np.int32)
            mesh.loops.foreach_get('vertex_index', loop_vidx)
            loop_uv = np.stack([vu[loop_vidx], vv[loop_vidx]], axis=1).astype(np.float32)
            uvl.data.foreach_set('uv', loop_uv.ravel())
            mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
            mesh.update()
            mesh.materials.append(mat)
            obj = bpy.data.objects.new(f'a_{shape_id}_v{vi}_l{li}', mesh)
            bpy.context.collection.objects.link(obj)
            export_objs.append(obj)
        print(f'  v{vi}: {len(lods)} LODs, maxR {max_r:.2f}, '
              f'albedo 1024x512, normal 1024x1024')

    bpy.ops.object.select_all(action='DESELECT')
    for o in export_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = export_objs[0]
    out_path = os.path.join(OUT_MODELS, f'asteroid-{shape_id}.glb')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='WEBP',
        export_image_quality=84,
    )
    size = os.path.getsize(out_path)
    print(f'  -> {out_path} ({size / 1024 / 1024:.2f} MB, {time.time() - t0:.1f}s)')
    return {
        'shape': shape_id,
        'source': 'Blender baked recipe (LOLA DEM + lunar albedo)',
        'file': os.path.basename(out_path),
        'bytes': size,
        'variants': 3,
        'lods': LOD_TRIS,
        'materials': 3,
        'albedoPx': [1024, 512],
        'normalPx': [1024, 1024],
    }


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = None
    if '--only' in argv:
        only = argv[argv.index('--only') + 1]
    os.makedirs(OUT_MODELS, exist_ok=True)
    os.makedirs(OUT_MAPS, exist_ok=True)
    dem = bb.load_image_array(os.path.join(DATA, 'moon_disp_asteroid.png'), 'Non-Color')[..., 0]
    albedo_src = bb.load_image_array(os.path.join(DATA, 'moon_color_asteroid.png'), 'Non-Color')
    print('DEM', dem.shape, 'range', dem.min(), dem.max())
    manifest = []
    for arch in ARCHETYPES:
        if only and arch['shape'] != only:
            continue
        manifest.append(build_archetype(arch, dem, albedo_src))

    # Merge with an existing manifest for --only runs.
    path = os.path.join(OUT_MODELS, 'manifest.json')
    merged = {}
    if os.path.exists(path):
        try:
            with open(path) as f:
                for entry in json.load(f).get('archetypes', []):
                    merged[entry['shape']] = entry
        except (OSError, ValueError):
            merged = {}
    for entry in manifest:
        merged[entry['shape']] = entry
    ordered = [merged[a['shape']] for a in ARCHETYPES if a['shape'] in merged]
    with open(path, 'w') as f:
        json.dump({'lodTris': LOD_TRIS, 'archetypes': ordered}, f, indent=1)
    print('=== BAKED ASTEROID LIBRARY DONE ===')


if __name__ == '__main__':
    main()
