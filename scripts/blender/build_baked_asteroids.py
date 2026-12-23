#!/usr/bin/env blender --background --python
"""v0.95.1 — rebuild the six Blender-baked asteroid GLBs with the
Moon-Potato recipe (real LOLA lunar DEM relief + analytic tangent-space
normal map + equirect UVs).

Why: the five non-moon baked GLBs were the v0.73.8 interactive rebuilds
(icosphere displacement with sharp crater rims) and rendered as black
spiky/faceted shards with planar UVs. The Moon Potato was the one asset
that still looked right (regular UV-sphere grid, asteroidized LOLA DEM
displacement, analytic normal map, lunar albedo), only a bit too
elongated (1.32x).

This script rebuilds all six headless from the SAME data set:
  artifacts/moon-data/moon_disp_asteroid.png   (crater-scale DEM, 0..1)
  artifacts/moon-data/moon_color_asteroid.png  (uniform lunar albedo)
and a shape-specific base body:
  moon-potato       potato (elongation 1.14 instead of 1.32)
  spinning_top      Bennu/Ryugu lathe shape (squashed poles, bulged equator)
  cratered_potato   superellipsoid capsule (rounded ends)
  rubble_pile       two-lobe contact pile (star-shaped radial union,
                    watertight, NO overlapping shells)
  elongated_potato  Eros: elongated + bent + tapered
  craggy_rock       lumpy fbm body

Every asset gets:
  * 256x128 UV-sphere grid (65 024 tris), equirect UVs, u-seam split
    (no texture wrap stripe), smooth normals
  * radial DEM displacement (strength ~0.55..0.7 world units on radius 8)
  * analytic tangent-space normal map (2048x1024) computed from the TRUE
    surface derivative of base body + DEM vs. the base-body tangent frame
  * lunar albedo (1024x512, rolled per shape so they don't look cloned)
  * WebP-embedded GLB (albedo + normal only; per-shape tint is applied at
    load in src/systems/showcase.js)

Run:
  blender --background --python scripts/blender/build_baked_asteroids.py
  blender --background --python scripts/blender/build_baked_asteroids.py -- --only moon-potato
"""

import bpy
import math
import os
import struct
import sys
import time
import zlib

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
DATA = os.path.join(REPO, 'artifacts', 'moon-data')
OUT_MODELS = os.path.join(REPO, 'public', 'models')
OUT_MAPS = os.path.join(REPO, 'artifacts', 'baked-asteroids')

RADIUS = 8.0
U_SEG = 256
V_SEG = 128
NORMAL_W, NORMAL_H = 2048, 1024
ALBEDO_W, ALBEDO_H = 1024, 512

# ---------------------------------------------------------------- helpers ---


def write_png(path, arr):
    """arr: H x W x C uint8 (row 0 = top of file)."""
    arr = np.ascontiguousarray(arr)
    h, w, c = arr.shape
    ctype = {1: 0, 3: 2, 4: 6}[c]
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        raw.extend(arr[y].tobytes())

    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data
                + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff))

    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, ctype, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(bytes(raw), 6))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)


def load_image_array(path, colorspace='Non-Color'):
    """Load a PNG through Blender as float RGBA, row 0 = bottom (v=0)."""
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = colorspace
    w, h = img.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    arr = buf.reshape(h, w, 4).copy()
    bpy.data.images.remove(img)
    return arr


def smoothstep(t):
    return t * t * (3.0 - 2.0 * t)


def hash3_np(x, y, z):
    s = np.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return s - np.floor(s)


def noise3_np(x, y, z):
    ix = np.floor(x)
    iy = np.floor(y)
    iz = np.floor(z)
    fx = x - ix
    fy = y - iy
    fz = z - iz
    ux = smoothstep(fx)
    uy = smoothstep(fy)
    uz = smoothstep(fz)
    c000 = hash3_np(ix, iy, iz)
    c100 = hash3_np(ix + 1, iy, iz)
    c010 = hash3_np(ix, iy + 1, iz)
    c110 = hash3_np(ix + 1, iy + 1, iz)
    c001 = hash3_np(ix, iy, iz + 1)
    c101 = hash3_np(ix + 1, iy, iz + 1)
    c011 = hash3_np(ix, iy + 1, iz + 1)
    c111 = hash3_np(ix + 1, iy + 1, iz + 1)
    x00 = c000 + (c100 - c000) * ux
    x10 = c010 + (c110 - c010) * ux
    x01 = c001 + (c101 - c001) * ux
    x11 = c011 + (c111 - c011) * ux
    y0 = x00 + (x10 - x00) * uy
    y1 = x01 + (x11 - x01) * uy
    return y0 + (y1 - y0) * uz


def fbm3_np(x, y, z, octaves):
    val = np.zeros_like(x)
    amp = 1.0
    freq = 1.0
    mx = 0.0
    for _ in range(octaves):
        val = val + amp * noise3_np(x * freq, y * freq, z * freq)
        mx += amp
        amp *= 0.5
        freq *= 2.0
    return val / mx


def sample_dem(dem, u, v, shift):
    """Bilinear sample of the DEM (H x W, row 0 = v=0) at u (wrapped) + shift."""
    h, w = dem.shape
    xs = ((u + shift) % 1.0) * w
    ys = np.clip(v, 0.0, 1.0) * (h - 1)
    x0 = np.floor(xs).astype(np.int64) % w
    x1 = (x0 + 1) % w
    y0 = np.floor(ys).astype(np.int64)
    y1 = np.minimum(y0 + 1, h - 1)
    tx = xs - np.floor(xs)
    ty = ys - np.floor(ys)
    a = dem[y0, x0] * (1 - tx) + dem[y0, x1] * tx
    b = dem[y1, x0] * (1 - tx) + dem[y1, x1] * tx
    return a * (1 - ty) + b * ty


# ---------------------------------------------------------------- shapes ---
# Each base shape returns the un-displaced body point (in world units) for
# unit direction (dx, dy, dz). All are star-shaped around the origin so the
# radial DEM displacement keeps the body watertight and single-shelled.

def _dirs(u, v):
    lam = 2.0 * math.pi * (u - 0.5)
    phi = math.pi * (v - 0.5)
    cp = np.cos(phi)
    return (cp * np.cos(lam), cp * np.sin(lam), np.sin(phi))


def base_moon(dx, dy, dz):
    # potato fbm (same family as the original moon potato), elongation 1.14
    freq = 0.5
    n1 = fbm3_np(dx * freq, dy * freq, dz * freq, 3)
    n2 = fbm3_np(dx * freq * 2.1 + 3.0, dy * freq * 2.1 + 3.0, dz * freq * 2.1 + 3.0, 2)
    potato = 1.0 + (n1 - 0.5) * 0.26 + (n2 - 0.5) * 0.08
    return (RADIUS * dx * potato, RADIUS * dy * potato * 1.14, RADIUS * dz * potato)


def base_spinning_top(dx, dy, dz):
    lat = dz
    squash = 1.0 - 0.30 * np.abs(lat)
    bulge = 1.0 + 0.24 * np.maximum(0.0, 1.0 - np.abs(lat)) ** 1.4
    n1 = fbm3_np(dx * 0.6 + 7.0, dy * 0.6, dz * 0.6, 2)
    k = 1.0 + (n1 - 0.5) * 0.10
    return (RADIUS * dx * bulge * k, RADIUS * dy * bulge * k, RADIUS * dz * squash)


def base_cratered_potato(dx, dy, dz):
    p = 2.4
    e = 1.45
    r = 1.0 / (np.abs(dx) ** p + (np.abs(dy) / e) ** p + np.abs(dz) ** p) ** (1.0 / p)
    n1 = fbm3_np(dx * 0.7 + 11.0, dy * 0.7, dz * 0.7, 2)
    r = r * (1.0 + (n1 - 0.5) * 0.10)
    return (RADIUS * r * dx, RADIUS * r * dy, RADIUS * r * dz)


def base_rubble_pile(dx, dy, dz):
    # two-lobe contact pile: ray-sphere distance from the origin, max-union
    # with a soft shoulder so the neck stays a smooth crease.
    lobes = [((0.0, -0.38, 0.0), 0.82), ((0.10, 0.46, 0.08), 0.64)]
    ts = []
    for (cx, cy, cz), rad in lobes:
        c2 = cx * cx + cy * cy + cz * cz
        cd = cx * dx + cy * dy + cz * dz
        disc = rad * rad - c2 + cd * cd
        t = cd + np.sqrt(np.maximum(disc, 0.0))
        ts.append(t * RADIUS)
    k = 8.0 / RADIUS
    t1, t2 = ts
    r = np.logaddexp(k * t1, k * t2) / k
    n1 = fbm3_np(dx * 0.8 + 3.0, dy * 0.8, dz * 0.8, 2)
    r = r * (1.0 + (n1 - 0.5) * 0.09)
    return (r * dx, r * dy, r * dz)


def base_elongated_potato(dx, dy, dz):
    n1 = fbm3_np(dx * 0.6 + 5.0, dy * 0.6, dz * 0.6, 2)
    n2 = fbm3_np(dx * 1.4 + 1.5, dy * 1.4, dz * 1.4, 2)
    k = 1.0 + (n1 - 0.5) * 0.14 + (n2 - 0.5) * 0.05
    taper = 1.0 - 0.16 * dy * dy
    x = RADIUS * dx * k * taper + 0.16 * RADIUS * dy * dy
    y = RADIUS * dy * k * 1.80
    z = RADIUS * dz * k * 0.92 * taper
    return (x, y, z)


def base_craggy_rock(dx, dy, dz):
    n1 = fbm3_np(dx * 0.55 + 21.0, dy * 0.55, dz * 0.55, 3)
    n2 = fbm3_np(dx * 1.3 + 4.0, dy * 1.3, dz * 1.3, 2)
    k = 1.0 + (n1 - 0.5) * 0.80 + (n2 - 0.5) * 0.28
    return (RADIUS * dx * k, RADIUS * dy * k * 0.90, RADIUS * dz * k)


BASE_FN = {
    'moon': base_moon,
    'spinning_top': base_spinning_top,
    'cratered_potato': base_cratered_potato,
    'rubble_pile': base_rubble_pile,
    'elongated_potato': base_elongated_potato,
    'craggy_rock': base_craggy_rock,
}

# id -> shape recipe. `dem` = radial DEM strength (world units, radius 8),
# `shift` = u roll of the DEM (so every body has its own crater geography),
# `alb_roll` = u roll of the albedo (same value keeps albedo tied to relief).
SHAPES = [
    dict(id='moon-potato', file='asteroid-moon-potato.glb', base='moon',
         dem=0.60, shift=0.0, alb_roll=0.0, tint='#ffffff'),
    dict(id='spinning_top', file='asteroid-spinning_top-42.glb', base='spinning_top',
         dem=0.58, shift=0.31, alb_roll=0.31, tint='#dedad2'),
    dict(id='cratered_potato', file='asteroid-cratered_potato-42.glb', base='cratered_potato',
         dem=0.66, shift=0.57, alb_roll=0.57, tint='#cfc8bd'),
    dict(id='rubble_pile', file='asteroid-rubble_pile-42.glb', base='rubble_pile',
         dem=0.62, shift=0.73, alb_roll=0.15, tint='#c4beb4'),
    dict(id='elongated_potato', file='asteroid-elongated_potato-42.glb', base='elongated_potato',
         dem=0.64, shift=0.12, alb_roll=0.42, tint='#dcc5ac'),
    dict(id='craggy_rock', file='asteroid-42.glb', base='craggy_rock',
         dem=0.70, shift=0.88, alb_roll=0.68, tint='#b9b3aa'),
]


def surface_point(shape, dem, u, v, with_dem=True):
    """Final surface point for parameter coords u, v (arrays)."""
    dx, dy, dz = _dirs(u, v)
    bx, by, bz = BASE_FN[shape['base']](dx, dy, dz)
    if not with_dem:
        return np.stack([bx, by, bz], axis=-1)
    d = sample_dem(dem, u, v, shape['shift']) - 0.5  # -0.5 .. 0.5
    h = d * shape['dem']
    r = np.sqrt(bx * bx + by * by + bz * bz) + 1e-9
    scale = 1.0 + h / r
    return np.stack([bx * scale, by * scale, bz * scale], axis=-1)


# ------------------------------------------------------------ mesh + maps ---

def build_mesh_arrays(shape, dem):
    """UV-sphere grid with a split u seam; returns verts, faces, loop uvs."""
    # rings i = 1..V-1 have U+1 columns (seam duplicate at j=U)
    rows = V_SEG - 1
    cols = U_SEG + 1
    us = np.arange(cols) / U_SEG
    vs = np.arange(1, V_SEG) / V_SEG
    U, V = np.meshgrid(us, vs)  # (rows, cols)
    P = surface_point(shape, dem, U, V)
    verts = [tuple(P[0, 0] * 0)]  # placeholder for south pole (v=0)
    # south pole
    sp = surface_point(shape, dem, np.array([0.0]), np.array([0.0]))[0]
    npole = surface_point(shape, dem, np.array([0.0]), np.array([1.0]))[0]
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
    # south fan: south pole -> ring 0 (counter-clockwise from outside)
    r0 = ring_start[0]
    for j in range(U_SEG):
        faces.append((0, r0 + j + 1, r0 + j))
    # ring quads
    for i in range(rows - 1):
        a = ring_start[i]
        b = ring_start[i + 1]
        for j in range(U_SEG):
            faces.append((a + j, a + j + 1, b + j + 1, b + j))
    # north fan
    rn = ring_start[-1]
    for j in range(U_SEG):
        faces.append((np_idx, rn + j, rn + j + 1))

    # orientation check: face normal must point outward
    def face_normal(face):
        p0 = np.array(verts[face[0]])
        p1 = np.array(verts[face[1]])
        p2 = np.array(verts[face[2]])
        n = np.cross(p1 - p0, p2 - p0)
        c = (p0 + p1 + p2) / 3.0
        return float(np.dot(n, c))

    if face_normal(faces[0]) < 0:
        faces = [tuple(reversed(f)) for f in faces]

    verts = np.array(verts, dtype=np.float64)
    return verts, faces, np.array(vu), np.array(vv)


def make_normal_map(shape, dem):
    W, H = NORMAL_W, NORMAL_H
    u = (np.arange(W) + 0.5) / W
    v = (np.arange(H) + 0.5) / H
    U, V = np.meshgrid(u, v)
    Pb = surface_point(shape, dem, U, V, with_dem=False)
    Pt = surface_point(shape, dem, U, V, with_dem=True)

    du = 1.0 / W
    dv = 1.0 / H
    # periodic derivative in u, one-sided at the poles in v
    dPb_du = (np.roll(Pb, -1, axis=1) - np.roll(Pb, 1, axis=1)) / (2.0 * du)
    dPt_du = (np.roll(Pt, -1, axis=1) - np.roll(Pt, 1, axis=1)) / (2.0 * du)
    dPb_dv = np.gradient(Pb, dv, axis=0)
    dPt_dv = np.gradient(Pt, dv, axis=0)

    def unit(a):
        n = np.sqrt(np.sum(a * a, axis=-1, keepdims=True)) + 1e-12
        return a / n

    Nb = unit(np.cross(dPb_du, dPb_dv))
    Nt = unit(np.cross(dPt_du, dPt_dv))
    # orient both outward (away from the origin)
    out = np.sum(Nb * Pb, axis=-1, keepdims=True)
    Nb = np.where(out < 0, -Nb, Nb)
    outt = np.sum(Nt * Pt, axis=-1, keepdims=True)
    Nt = np.where(outt < 0, -Nt, Nt)

    T = unit(dPb_du - np.sum(dPb_du * Nb, axis=-1, keepdims=True) * Nb)
    B = unit(np.cross(Nb, T))
    # make B point along +v
    flip = np.sum(B * dPb_dv, axis=-1, keepdims=True) < 0
    B = np.where(flip, -B, B)

    nx = np.sum(Nt * T, axis=-1)
    ny = np.sum(Nt * B, axis=-1)
    nz = np.sum(Nt * Nb, axis=-1)
    # keep the normal in the upper hemisphere (no grazing backfaces)
    nz = np.maximum(nz, 0.05)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx / ln, ny / ln, nz / ln

    # encoding identical to artifacts/moon-data/gen_normal_asteroid.py:
    # glTF/OpenGL convention with the green channel pre-inverted.
    rgb = np.stack([nx * 0.5 + 0.5, (1.0 - ny) * 0.5 + 0.5, nz * 0.5 + 0.5], axis=-1)
    return np.clip(rgb * 255.0, 0, 255).astype(np.uint8)


def make_albedo(albedo_src, roll):
    # albedo_src: H x W x 4 float (raw sRGB values, row 0 = v=0)
    h, w, _ = albedo_src.shape
    rgb = albedo_src[..., :3]
    # box downsample to 1024 x 512
    fy = h // ALBEDO_H
    fx = w // ALBEDO_W
    small = rgb.reshape(ALBEDO_H, fy, ALBEDO_W, fx, 3).mean(axis=(1, 3))
    # roll in u (periodic)
    shift = int(round(roll * ALBEDO_W)) % ALBEDO_W
    if shift:
        small = np.roll(small, shift, axis=1)
    return np.clip(small * 255.0 + 0.5, 0, 255).astype(np.uint8)


def build_one(shape, dem, albedo_src):
    t0 = time.time()
    sid = shape['id']
    print(f'--- {sid} ({shape["file"]})')
    verts, faces, vu, vv = build_mesh_arrays(shape, dem)

    # sanity: closed surface, no degenerate faces, single shell
    r = np.linalg.norm(verts, axis=1)
    print(f'  verts {len(verts)} faces {len(faces)} radius min {r.min():.2f} '
          f'mean {r.mean():.2f} max {r.max():.2f}')

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new('AsteroidMesh')
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    mesh.update()
    uvl = mesh.uv_layers.new(name='UVMap')
    loop_vidx = np.empty(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get('vertex_index', loop_vidx)
    loop_uv = np.stack([vu[loop_vidx], vv[loop_vidx]], axis=1).astype(np.float32)
    uvl.data.foreach_set('uv', loop_uv.ravel())
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.update()

    obj = bpy.data.objects.new('AsteroidBaked', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    # maps
    alb = make_albedo(albedo_src, shape['alb_roll'])
    nrm = make_normal_map(shape, dem)
    os.makedirs(OUT_MAPS, exist_ok=True)
    alb_path = os.path.join(OUT_MAPS, f'{sid}-albedo.png')
    nrm_path = os.path.join(OUT_MAPS, f'{sid}-normal.png')
    write_png(alb_path, alb[::-1])  # PNG top row = v=1 (north pole)
    write_png(nrm_path, nrm[::-1])

    # material
    mat = bpy.data.materials.new(f'AsteroidBaked_{sid}')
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
    mesh.materials.append(mat)

    glb_path = os.path.join(OUT_MODELS, shape['file'])
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='WEBP',
        export_image_quality=88,
    )
    print(f'  -> {glb_path} ({os.path.getsize(glb_path) / 1e6:.2f} MB, '
          f'{time.time() - t0:.1f}s)')


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = None
    if '--only' in argv:
        only = argv[argv.index('--only') + 1]
    dem = load_image_array(os.path.join(DATA, 'moon_disp_asteroid.png'), 'Non-Color')[..., 0]
    alp = load_image_array(os.path.join(DATA, 'moon_color_asteroid.png'), 'Non-Color')
    print('DEM', dem.shape, 'range', dem.min(), dem.max())
    print('ALBEDO', alp.shape)
    for shape in SHAPES:
        if only and shape['id'] != only:
            continue
        build_one(shape, dem, alp)
    print('=== BAKED ASTEROIDS DONE ===')


if __name__ == '__main__':
    main()
