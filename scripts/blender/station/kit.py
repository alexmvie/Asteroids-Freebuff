"""kit.py — shared scene state, materials and hard-surface helpers for the
'Kestrel Deep' station builder.

Blender layout: Z up, station axis = +Y, mouth faces -Y. Lengths are world
units (1 u ~ 2 m). glTF export maps Blender +Y to three.js -Z.
"""

import math
import random

import bmesh
import bpy
from mathutils import Vector

from lib.hardsurface import (
    add_object, bevel_bm, box_bm, cylinder_bm, make_material, slab_bm,
    sphere_bm, torus_bm,
)
from lib.pbr_textures import (
    pbr_hazard_textures, pbr_hull_textures, pbr_sign_atlas, sign_uv_rect,
)

# ---------------------------------------------------------------------------
# Scene state (filled by setup)
# ---------------------------------------------------------------------------
COLL = None
MAT = {}
UV_SCALE = {}
STATIC = {}
RING = {}
SIGN_SIZE = 1024

UV_TILE = {
    'hull_grimy': 80.0,
    'hull_plates': 96.0,
    'hull_light': 72.0,
    'hull_dark': 56.0,
    'hazard': 16.0,
}

HULL_SETS = {
    'hull_grimy': dict(size=2048, seed=11, base='#3b424c',
                       palette=['#564e40', '#5f5746', '#47505a', '#5c3c2e'],
                       rust=0.50, cols=5, rows=4, paint_chance=0.08,
                       contrast=0.07, normal_strength=7.5),
    'hull_plates': dict(size=2048, seed=23, base='#56606c',
                        palette=['#6b6350', '#5c6470', '#7a7367', '#6a4535'],
                        rust=0.34, cols=6, rows=4, paint_chance=0.10,
                        contrast=0.06, normal_strength=7.0),
    'hull_light': dict(size=1024, seed=37, base='#9a9488',
                       palette=['#b0aa9a', '#7d786c', '#8f8478', '#a07458'],
                       rust=0.28, cols=6, rows=4, paint_chance=0.08,
                       contrast=0.05, normal_strength=7.0),
    'hull_dark': dict(size=1024, seed=51, base='#262b32',
                      palette=['#343a42', '#3f3a33', '#2e3238'],
                      rust=0.28, cols=4, rows=3, paint_chance=0.04,
                      contrast=0.08, normal_strength=9.0),
}


def make_pbr_material(name, maps, normal_strength=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Specular IOR Level'].default_value = 0.5

    tex_a = nt.nodes.new('ShaderNodeTexImage')
    tex_a.image = maps['albedo']
    tex_a.location = (-760, 320)
    nt.links.new(tex_a.outputs['Color'], bsdf.inputs['Base Color'])

    tex_n = nt.nodes.new('ShaderNodeTexImage')
    tex_n.image = maps['normal']
    tex_n.location = (-760, 40)
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nmap.inputs['Strength'].default_value = normal_strength
    nmap.location = (-380, 20)
    nt.links.new(tex_n.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    tex_o = nt.nodes.new('ShaderNodeTexImage')
    tex_o.image = maps['orm']
    tex_o.location = (-760, -260)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    sep.location = (-380, -260)
    nt.links.new(tex_o.outputs['Color'], sep.inputs[0])
    nt.links.new(sep.outputs[1], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs[2], bsdf.inputs['Metallic'])
    return mat


def make_sign_material(name, albedo):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = 0.58
    bsdf.inputs['Metallic'].default_value = 0.22
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = albedo
    tex.extension = 'EXTEND'
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    return mat


def setup(scene, collection):
    """Generate textures + materials and reset the buckets."""
    global COLL
    COLL = collection
    STATIC.clear()
    RING.clear()
    SIGN_SIZE = 1024

    print('[station] generating PBR texture sets ...')
    for key, cfg in HULL_SETS.items():
        cfg = dict(cfg)
        size = cfg.pop('size', 1024)
        maps = pbr_hull_textures(key, size=size, **cfg)
        MAT[key] = make_pbr_material(key, maps, normal_strength=1.0)
    TX_HAZ = pbr_hazard_textures('hazard', size=1024, seed=41, stripes=6)
    MAT['hazard'] = make_pbr_material('hazard', TX_HAZ, normal_strength=1.0)
    TX_SIGNS = pbr_sign_atlas('signs', size=SIGN_SIZE, seed=77)
    MAT['signs'] = make_sign_material('signs', TX_SIGNS['albedo'])

    MAT['trim'] = make_material('trim', '#1c2127', metallic=0.85, roughness=0.42)
    MAT['pipe'] = make_material('pipe', '#4a443c', metallic=0.85, roughness=0.46)
    MAT['glass'] = make_material('glass', '#050a10', metallic=0.9, roughness=0.08)

    # Emissive practicals (animated in game by material name).
    MAT['em_warm'] = make_material('em_warm', '#050403', metallic=0.0, roughness=0.5,
                                   emission='#ffb35c', strength=7.0)
    MAT['em_cool'] = make_material('em_cool', '#030507', metallic=0.0, roughness=0.5,
                                   emission='#bfe4ff', strength=5.0)
    MAT['win_warm'] = make_material('win_warm', '#060504', metallic=0.0, roughness=0.4,
                                    emission='#ffcf8a', strength=1.5)
    MAT['win_cool'] = make_material('win_cool', '#04060a', metallic=0.0, roughness=0.4,
                                    emission='#9fd2ff', strength=1.7)
    MAT['beacon_red'] = make_material('beacon_red', '#060100', metallic=0.0, roughness=0.4,
                                      emission='#ff1e0c', strength=9.0)
    MAT['pos_green'] = make_material('pos_green', '#010603', metallic=0.0, roughness=0.4,
                                     emission='#2bff6a', strength=7.0)
    for i in range(6):
        MAT[f'rl_{i}'] = make_material(
            f'rl_{i}', '#0a0703', metallic=0.0, roughness=0.4,
            emission='#ffcc66', strength=5.5)

    # Single-sided materials: glTF then exports doubleSided=false, so Three.js
    # culls back faces. Coincident interior faces of nested solids can no
    # longer z-fight with the outer surface.
    for mat in MAT.values():
        mat.use_backface_culling = True

    UV_SCALE.clear()
    for key, tile in UV_TILE.items():
        UV_SCALE[key] = 1.0 / tile


# ---------------------------------------------------------------------------
# Placement helpers
# ---------------------------------------------------------------------------
def put_box(key, size, loc, rot=(0.0, 0.0, 0.0), bevel=0.0, bucket=None, seg=1):
    bucket = STATIC if bucket is None else bucket
    bm = box_bm(size, bevel, seg) if bevel > 0 else box_bm(size)
    ob = add_object(f'{key}_box', bm, MAT[key], COLL, loc=loc, rot=rot,
                    uv_scale=UV_SCALE.get(key))
    bucket.setdefault(key, []).append(ob)
    return ob


def put_cyl(key, p0, p1, r0, r1=None, seg=16, bucket=None, smooth=True):
    r1 = r0 if r1 is None else r1
    av, bv = Vector(p0), Vector(p1)
    dv = bv - av
    length = dv.length
    if length < 1e-4:
        return None
    bm = cylinder_bm(r0, r1, length, seg)
    ob = add_object(f'{key}_cyl', bm, MAT[key], COLL, loc=tuple((av + bv) * 0.5),
                    uv_scale=UV_SCALE.get(key), smooth=smooth)
    ob.rotation_euler = dv.to_track_quat('Z', 'Y').to_euler()
    bucket = STATIC if bucket is None else bucket
    bucket.setdefault(key, []).append(ob)
    return ob


def put_sphere(key, r, loc, scale=(1, 1, 1), seg=18, rings=10, bucket=None):
    bucket = STATIC if bucket is None else bucket
    bm = sphere_bm(r, seg, rings)
    ob = add_object(f'{key}_sph', bm, MAT[key], COLL, loc=loc, scale=scale,
                    uv_scale=UV_SCALE.get(key), smooth=True)
    bucket.setdefault(key, []).append(ob)
    return ob


def put_torus(key, major_r, minor_r, loc, rot=(math.pi / 2, 0, 0),
              seg=(64, 10), scale=(1, 1, 1), bucket=None):
    bucket = STATIC if bucket is None else bucket
    bm = torus_bm(major_r, minor_r, seg[0], seg[1])
    ob = add_object(f'{key}_torus', bm, MAT[key], COLL, loc=loc, rot=rot,
                    scale=scale, uv_scale=UV_SCALE.get(key), smooth=True)
    bucket.setdefault(key, []).append(ob)
    return ob


def put_prism(key, pts, thickness, axis='y', at=0.0, loc=(0.0, 0.0, 0.0),
              bevel=0.0, seg=1, bucket=None):
    """Extrude a 2D polygon along Y, X or Z.

    axis='y': pts are (x, z), thickness centred on y = loc[1] + at
    axis='x': pts are (y, z), thickness centred on x = loc[0] + at
    axis='z': pts are (x, y), thickness centred on z = loc[2] + at
    """
    bucket = STATIC if bucket is None else bucket
    if axis == 'y':
        bm = slab_bm([(p[0], -p[1]) for p in pts], thickness)
        rot = (-math.pi / 2, 0.0, 0.0)
        pos = (loc[0], loc[1] + at, loc[2])
    elif axis == 'x':
        bm = slab_bm(list(pts), thickness)
        rot = (math.pi / 2, 0.0, math.pi / 2)
        pos = (loc[0] + at, loc[1], loc[2])
    else:
        bm = slab_bm(list(pts), thickness)
        rot = (0.0, 0.0, 0.0)
        pos = (loc[0], loc[1], loc[2] + at)
    if bevel > 0:
        bevel_bm(bm, bevel, seg)
    ob = add_object(f'{key}_prism', bm, MAT[key], COLL, loc=pos, rot=rot,
                    uv_scale=UV_SCALE.get(key))
    bucket.setdefault(key, []).append(ob)
    return ob


def mirror_x(pts):
    """Mirror a 2D polygon across x = 0 (keeps winding)."""
    return [(-x, y) for x, y in reversed(pts)]


def put_sign(index, w, h, loc, yaw=0.0, up=False, bucket=None):
    """Flat sign quad from the atlas.

    Default: vertical sign on a wall. Normal = (sin yaw, -cos yaw, 0);
    yaw 0 faces -Y, +90deg faces +X, -90deg faces -X, 180deg faces +Y.
    up=True: sign on a floor, top of the text points to +Y.
    """
    bucket = STATIC if bucket is None else bucket
    u0, v0, u1, v1 = sign_uv_rect(index, SIGN_SIZE)
    ux, uy = math.cos(yaw), math.sin(yaw)
    if up:
        ux, uy = 0.0, 0.0
    corners = []
    for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        if up:
            px, py, pz = loc[0] + sx * w * 0.5, loc[1] + sz * h * 0.5, loc[2]
        else:
            px, py, pz = loc[0] + ux * sx * w * 0.5, loc[1] + uy * sx * w * 0.5, loc[2] + sz * h * 0.5
        corners.append((px, py, pz))
    uvs = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')
    verts = [bm.verts.new(c) for c in corners]
    face = bm.faces.new(verts)
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # recalc may flip the normal to face away from the viewer: enforce -Y/+Z.
    n = bm.faces[0].normal
    want = (0.0, 0.0, 1.0) if up else (math.sin(yaw), -math.cos(yaw), 0.0)
    if n.x * want[0] + n.y * want[1] + n.z * want[2] < 0:
        bm.faces[0].normal_flip()
    ob = add_object(f'sign_{index:02d}', bm, MAT['signs'], COLL, loc=(0, 0, 0))
    bucket.setdefault('signs', []).append(ob)
    return ob


def rl(i):
    return f'rl_{i % 6}'


def lamp_front(key, size, face_pt, housing=True):
    """Lamp facing -Y mounted on a surface whose front is at face_pt[1]."""
    x, yf, z = face_pt
    put_box(key, size, (x, yf - 1.95, z))
    if housing:
        put_box('hull_dark', (size[0] + 1.8, 1.8, size[2] + 1.8),
                (x, yf - 0.9, z))


def lamp_deck(key, size, loc, housing=True):
    """Lamp facing +Z sitting on a floor at loc[2]."""
    x, y, zf = loc
    if housing:
        put_box('hull_dark', (size[0] + 1.6, size[1] + 1.6, 1.0),
                (x, y, zf + 0.5))
        # Lens sits on top of the housing so it stays visible.
        put_box(key, size, (x, y, zf + 0.6 + size[2] * 0.5))
    else:
        put_box(key, size, (x, y, zf + size[2] * 0.5))


def vent_front(cx, cz, w, h, y=-17.3, slats=None):
    """Recessed-looking louvre grille on a -Y facing surface."""
    put_box('hull_dark', (w + 2.6, 1.8, h + 2.6), (cx, y - 0.8, cz))
    n = slats or max(3, int(h // 3.4))
    sh = h / n
    for i in range(n):
        zz = cz - h * 0.5 + (i + 0.5) * sh
        put_box('trim', (w, 1.4, sh * 0.56), (cx, y - 1.9, zz),
                rot=(math.radians(-32), 0, 0))


def vent_side(sx, cy, cz, w, h, xface):
    """Louvre grille on a +/-X facing surface (sx = +1 or -1)."""
    put_box('hull_dark', (1.8, w + 2.6, h + 2.6), (xface + sx * 0.8, cy, cz))
    n = max(3, int(h // 3.4))
    sh = h / n
    for i in range(n):
        zz = cz - h * 0.5 + (i + 0.5) * sh
        put_box('trim', (1.4, w, sh * 0.56), (xface + sx * 1.9, cy, zz),
                rot=(0, math.radians(32) * sx, 0))


def rack_front(cx, cz, w, h, y=-17.3, seed=0):
    """Junction box / equipment cabinet cluster on a -Y surface."""
    r = random.Random(seed)
    key = r.choice(('hull_light', 'hull_grimy', 'hull_dark', 'hull_plates'))
    put_box(key, (w, 3.0, h), (cx, y - 1.5, cz), bevel=0.9)
    n = max(2, int(w // 7))
    for i in range(n):
        xx = cx - w * 0.5 + (i + 0.5) * w / n
        put_box('trim', (w / n * 0.62, 1.2, h * 0.42),
                (xx, y - 3.4, cz + h * 0.16))
        put_box('hull_dark' if i % 2 else 'hazard', (w / n * 0.30, 1.0, 1.4),
                (xx, y - 3.2, cz - h * 0.28))


def pipes_y(key, x, z, y0, y1, r, clamp_key='hull_dark', clamps=4, cy=0.0):
    """Pipe run along Y with clamp bands."""
    put_cyl(key, (x, y0, z), (x, y1, z), r, seg=10)
    for i in range(clamps):
        t = (i + 0.5) / clamps
        yy = y0 + (y1 - y0) * t
        put_box(clamp_key, (r * 2.9, 2.2, r * 2.9), (x, yy, z))


def greeble_roof(center, spans, count, seed=0, keys=('hull_grimy', 'hull_dark', 'hull_plates'),
                 size=(4, 12), height=(2, 7)):
    r = random.Random(seed)
    for _ in range(count):
        x = center[0] + r.uniform(-spans[0], spans[0])
        y = center[1] + r.uniform(-spans[1], spans[1])
        w = r.uniform(size[0], size[1])
        l = r.uniform(size[0], size[1])
        h = r.uniform(height[0], height[1])
        key = keys[r.randrange(len(keys))]
        # sunk 0.8 u into the roof so neighbouring boxes never share a bottom plane
        put_box(key, (w, l, h), (x, y, center[2] + h * 0.5 - 0.8))
        if r.random() < 0.35:
            put_box('trim', (w * 0.5, l * 0.5, 1.2),
                    (x, y, center[2] + h - 0.3))


def ring_arc(key, r0, r1, a0, a1, y0, y1, seg=8, bevel=0.0, bucket=None):
    """Annular sector prism around the Y axis (ring-local coordinates)."""
    pts = []
    for i in range(seg + 1):
        a = a0 + (a1 - a0) * i / seg
        pts.append((r1 * math.cos(a), r1 * math.sin(a)))
    for i in range(seg + 1):
        a = a1 + (a0 - a1) * i / seg
        pts.append((r0 * math.cos(a), r0 * math.sin(a)))
    return put_prism(key, pts, y1 - y0, axis='y', at=(y0 + y1) * 0.5,
                     bevel=bevel, bucket=RING if bucket is None else bucket)
