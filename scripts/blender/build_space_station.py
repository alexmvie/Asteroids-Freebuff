"""build_space_station.py — huge orbital station 'Kestrel Deep' (AAA target).

Design brief: an Elite-style station that dwarfs the classic Coriolis — a
~2.4 km industrial dock with a docking bay that echoes the Alien 4
(USM Auriga / Betty docking bay) look: old riveted steel, submarine-like
rib frames, catwalks, hazard stripes, sodium work lights, chasing running
lights and red/green position lights.

Real-world scale used by the game: 1 world unit ~ 2 m. The player ship is
6 u (~12 m) long, titans are up to 600 u across. The station is ~1000 u
(~2 km) long, its habitat ring 600 u across, and the hangar mouth
112 x 72 u — a capital-ship bay that reads as enormous next to the ship.

Blender layout (Z up, station axis = +Y, mouth faces -Y):
  y = 0 .. 310     hangar block (mouth at y = 0)
  y = 310 .. 1150  spine, habitat hub (ring at y = 660), tanks, reactor, tail
  HabitatRing      empty at (0, 660, 0) — the rotating ring node
glTF export maps Blender +Y to three.js -Z, so in game the station extends
along -Z from its group origin (the mouth).

Run:
  blender --background --python scripts/blender/build_space_station.py
  blender --background --python scripts/blender/build_space_station.py -- --no-render
  blender --background --python scripts/blender/build_space_station.py -- --quick
"""

import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)

from lib.hardsurface import (  # noqa: E402
    add_object, box_bm, cylinder_bm, join, look_at, make_material,
    reset_scene, sphere_bm, torus_bm,
)
from lib.pbr_textures import pbr_hazard_textures, pbr_hull_textures  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
QUICK = '--quick' in argv
NO_RENDER = '--no-render' in argv

ART_DIR = os.path.join(ROOT, 'artifacts', 'space-station')
os.makedirs(ART_DIR, exist_ok=True)
OUT_GLB = os.path.join(ROOT, 'public', 'models', 'space-station.glb')

RNG = random.Random(2184)

# ---------------------------------------------------------------------------
# Dimensions (world units, 1 u ~ 2 m)
# ---------------------------------------------------------------------------
BAY_W = 112.0          # hangar mouth width
BAY_H = 72.0           # hangar mouth height
BAY_DEPTH = 170.0      # tunnel floor to blast door
BLOCK_W = 330.0
BLOCK_H = 250.0
BLOCK_FRONT = 43.0     # rear face of the front armour slabs
BLOCK_END = 310.0
RING_Y = 660.0         # habitat ring centre along the spine
RING_R = 300.0         # ring major radius
RING_TUBE = 32.0
SPINE_END = 1150.0

# ---------------------------------------------------------------------------
# Scene + collections
# ---------------------------------------------------------------------------
scene = reset_scene()
COLL = bpy.data.collections.new('Station')
scene.collection.children.link(COLL)

# ---------------------------------------------------------------------------
# Textures + materials
# ---------------------------------------------------------------------------
print('[station] generating PBR texture sets ...')
TX_GRIMY = pbr_hull_textures('hull_grimy', size=1024, seed=11, base='#4a5058',
                             palette=['#7a5a33', '#6b4436', '#55606c', '#8c8068'],
                             rust=0.55, cols=9, rows=7, paint_chance=0.20)
TX_PLATE = pbr_hull_textures('hull_plates', size=1024, seed=23, base='#5c646d',
                             palette=['#8a6a33', '#6b4a3a', '#4f5a66', '#9a8a6a'],
                             rust=0.32, cols=7, rows=5, paint_chance=0.26)
TX_HAZ = pbr_hazard_textures('hazard', size=512, seed=41, stripes=6)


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


MAT = {
    # textured PBR sets
    'hull_grimy': make_pbr_material('hull_grimy', TX_GRIMY, normal_strength=1.15),
    'hull_plates': make_pbr_material('hull_plates', TX_PLATE, normal_strength=1.0),
    'hazard': make_pbr_material('hazard', TX_HAZ, normal_strength=0.9),
    # plain metals / glass
    'trim': make_material('trim', '#23282e', metallic=0.85, roughness=0.42),
    'pipe': make_material('pipe', '#4c4640', metallic=0.8, roughness=0.5),
    'glass': make_material('glass', '#050a10', metallic=0.9, roughness=0.08),
    # emissive practicals (animated in game by material name)
    'em_warm': make_material('em_warm', '#050403', metallic=0.0, roughness=0.5,
                             emission='#ffb35c', strength=7.0),
    'em_cool': make_material('em_cool', '#030507', metallic=0.0, roughness=0.5,
                             emission='#bfe4ff', strength=5.0),
    'win_warm': make_material('win_warm', '#060504', metallic=0.0, roughness=0.4,
                              emission='#ffd9a1', strength=2.4),
    'win_cool': make_material('win_cool', '#04060a', metallic=0.0, roughness=0.4,
                              emission='#a8d8ff', strength=2.6),
    'beacon_red': make_material('beacon_red', '#060100', metallic=0.0, roughness=0.4,
                                emission='#ff1e0c', strength=9.0),
    'pos_green': make_material('pos_green', '#010603', metallic=0.0, roughness=0.4,
                               emission='#2bff6a', strength=7.0),
}
for _i in range(6):
    MAT[f'rl_{_i}'] = make_material(
        f'rl_{_i}', '#0a0703', metallic=0.0, roughness=0.4,
        emission='#ffcc66', strength=6.0 if _i < 3 else 1.6)

# World-scale UV tiling: one texture tile covers this many world units.
UV_TILE = {'hull_grimy': 64.0, 'hull_plates': 72.0, 'hazard': 18.0}
UV_SCALE = {k: 1.0 / v for k, v in UV_TILE.items()}

STATIC = {}   # material key -> list of objects (world space)
RING = {}     # material key -> list of objects (ring-local space)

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
    a, b = Vector(p0), Vector(p1)
    d = b - a
    length = d.length
    if length < 1e-4:
        return None
    bm = cylinder_bm(r0, r1, length, seg)
    ob = add_object(f'{key}_cyl', bm, MAT[key], COLL, loc=tuple((a + b) * 0.5),
                    uv_scale=UV_SCALE.get(key), smooth=smooth)
    ob.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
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


def lights_along(start, end, count, size, key_fn, rot=(0.0, 0.0, 0.0),
                 bucket=None, phase_offset=0):
    for i in range(count):
        t = (i + 0.5) / count
        loc = tuple(start[k] + (end[k] - start[k]) * t for k in range(3))
        put_box(key_fn(i + phase_offset), size, loc, rot=rot, bucket=bucket)


def rl(i):
    return f'rl_{i % 6}'


# ===========================================================================
# 1. HANGAR BLOCK  (y = -15 .. 310)
# ===========================================================================
def build_hangar_block():
    hw, hh = BLOCK_W / 2.0, BLOCK_H / 2.0
    bw, bh = BAY_W / 2.0, BAY_H / 2.0
    front_y = -15.0
    f_depth = BLOCK_FRONT - front_y          # 58 (y -15 .. 43)
    f_cy = front_y + f_depth / 2.0

    # ---- Front armour slabs around the mouth ------------------------------
    top_h = hh - bh                          # 89
    put_box('hull_grimy', (BLOCK_W, f_depth, top_h), (0, f_cy, bh + top_h / 2), bevel=3)
    put_box('hull_grimy', (BLOCK_W, f_depth, top_h), (0, f_cy, -bh - top_h / 2), bevel=3)
    pil_w = hw - bw                          # 109
    put_box('hull_grimy', (pil_w, f_depth, BAY_H + 12), (bw + pil_w / 2, f_cy, 0), bevel=3)
    put_box('hull_grimy', (pil_w, f_depth, BAY_H + 12), (-bw - pil_w / 2, f_cy, 0), bevel=3)

    # ---- Stepped armour portal around the mouth ---------------------------
    a_t = 14.0
    put_box('trim', (BAY_W + 2 * a_t, 18, a_t), (0, -22, bh + a_t / 2), bevel=1.5)
    put_box('trim', (BAY_W + 2 * a_t, 18, a_t), (0, -22, -bh - a_t / 2), bevel=1.5)
    put_box('trim', (a_t, 18, BAY_H), (bw + a_t / 2, -22, 0), bevel=1.5)
    put_box('trim', (a_t, 18, BAY_H), (-bw - a_t / 2, -22, 0), bevel=1.5)

    b_t = 16.0
    iw, ih = BAY_W + 2 * a_t, BAY_H + 2 * a_t   # 140 x 100
    put_box('hull_plates', (iw + 2 * b_t, 12, b_t), (0, -18, ih / 2 + b_t / 2), bevel=1.5)
    put_box('hull_plates', (iw + 2 * b_t, 12, b_t), (0, -18, -ih / 2 - b_t / 2), bevel=1.5)
    put_box('hull_plates', (b_t, 12, ih), (iw / 2 + b_t / 2, -18, 0), bevel=1.5)
    put_box('hull_plates', (b_t, 12, ih), (-iw / 2 - b_t / 2, -18, 0), bevel=1.5)

    # Hazard border on the outer frame face (y = -24.6).
    put_box('hazard', (iw, 1.4, 5.5), (0, -24.6, ih / 2 + 4.5))
    put_box('hazard', (iw, 1.4, 5.5), (0, -24.6, -ih / 2 - 4.5))
    put_box('hazard', (5.5, 1.4, ih), (iw / 2 + 4.5, -24.6, 0))
    put_box('hazard', (5.5, 1.4, ih), (-iw / 2 - 4.5, -24.6, 0))

    # ---- Chasing running lights around the portal -------------------------
    lx = iw / 2 + 12.0
    lz = ih / 2 + 11.5
    lights_along((-lx, -25.2, lz), (lx, -25.2, lz), 11, (5.0, 1.6, 2.8), rl, phase_offset=0)
    lights_along((lx, -25.2, -lz), (-lx, -25.2, -lz), 11, (5.0, 1.6, 2.8), rl, phase_offset=5)
    lights_along((lx, -25.2, lz - 16), (lx, -25.2, -(lz - 16)), 6, (2.8, 1.6, 5.0), rl, phase_offset=2)
    lights_along((-lx, -25.2, -(lz - 16)), (-lx, -25.2, lz - 16), 6, (2.8, 1.6, 5.0), rl, phase_offset=4)

    # Green threshold lights along the lower lip (runway style).
    lights_along((-50, -25.4, -ih / 2 - 11.5), (50, -25.4, -ih / 2 - 11.5), 7,
                 (4.2, 1.6, 3.0), lambda i: 'pos_green')
    # Approach bar under the mouth sill.
    put_box('trim', (154, 8, 6), (0, -20, -118), bevel=1.5)
    put_box('hazard', (150, 1.2, 2.2), (0, -24.3, -118))
    lights_along((-66, -24.6, -118), (66, -24.6, -118), 9, (4.0, 1.6, 3.0), lambda i: 'pos_green')

    # Red obstruction beacons on the front corners + above the mouth.
    for sx in (-1, 1):
        put_sphere('beacon_red', 3.4, (sx * 155, -15, 114), seg=12, rings=8)
        put_sphere('beacon_red', 2.6, (sx * 62, -33, 37), seg=12, rings=8)

    # ---- Tunnel shell + rear block ---------------------------------------
    wall_t = hw - bw                         # 109
    tun_len = BAY_DEPTH - BLOCK_FRONT        # 127
    tun_cy = BLOCK_FRONT + tun_len / 2.0
    put_box('hull_grimy', (wall_t, tun_len, BLOCK_H), (bw + wall_t / 2, tun_cy, 0), bevel=2)
    put_box('hull_grimy', (wall_t, tun_len, BLOCK_H), (-bw - wall_t / 2, tun_cy, 0), bevel=2)
    slab_h = hh - bh                         # 89
    put_box('hull_grimy', (BAY_W + 16, tun_len, slab_h), (0, tun_cy, bh + slab_h / 2), bevel=2)
    put_box('hull_grimy', (BAY_W + 16, tun_len, slab_h), (0, tun_cy, -bh - slab_h / 2), bevel=2)
    rear_len = BLOCK_END - BAY_DEPTH         # 140
    put_box('hull_grimy', (BLOCK_W, rear_len, BLOCK_H), (0, BAY_DEPTH + rear_len / 2, 0), bevel=3)

    # ---- Exterior armour, flank blocks -----------------------------------
    for sx in (-1, 1):
        put_box('hull_plates', (30, 46, 150), (sx * 178, 4, 0), bevel=3)
        put_box('hull_plates', (12, 150, 152), (sx * 169, 140, 0), bevel=2)
        put_box('hazard', (2.0, 12, 148), (sx * 175.6, 140, 0))
        put_box('trim', (14, 10, 170), (sx * 172, 60, 0), bevel=1.5)

    # ---- Side cargo pods with windows ------------------------------------
    for sx in (-1, 1):
        put_box('hull_grimy', (46, 150, 86), (sx * 186, 214, 0), bevel=4)
        put_box('hazard', (2.2, 138, 13), (sx * 209.4, 214, 24))
        for yy in (154, 214, 274):
            put_box('trim', (50, 8, 92), (sx * 186, yy, 0), bevel=1.5)
        for k in range(5):
            put_box('win_cool' if k % 2 else 'win_warm', (6, 1.4, 3),
                    (sx * 186 + (-24 + k * 12), 138.4, 22))
        for k in range(4):
            put_box('trim', (3, 1.4, 18), (sx * 186 + (-27 + k * 18), 138.4, -24))

    # ---- Front face dressing (pipes, vents) -------------------------------
    for sx in (-1, 1):
        for px in (112, 138, 156):
            put_cyl('pipe', (sx * px, -17.2, -112), (sx * px, -17.2, 112), 2.6, seg=10)
            for zz in (-84, -28, 28, 84):
                put_box('trim', (7, 4, 3), (sx * px, -16.2, zz))
        put_box('hull_plates', (58, 3, 36), (sx * 126, -16.6, 94), bevel=1)
        for k in range(4):
            put_box('trim', (52, 1.8, 2.6), (sx * 126, -18.4, 82 + k * 8))
        put_box('hazard', (58, 1.0, 3.5), (sx * 126, -18.3, 72))

    # ---- Roof: tanks, command tower, antennas, greebles -------------------
    for sx in (-1, 1):
        put_cyl('hull_plates', (sx * 120, 10, 110), (sx * 120, 86, 110), 22, seg=18)
        put_cyl('trim', (sx * 120, 8, 110), (sx * 120, 16, 110), 24, seg=18)
        put_cyl('trim', (sx * 120, 80, 110), (sx * 120, 88, 110), 24, seg=18)
        put_box('trim', (12, 12, 18), (sx * 120, 48, 127), bevel=1)

    # Command tower
    put_box('hull_plates', (112, 96, 48), (0, 240, 149), bevel=3)
    put_box('hull_grimy', (78, 62, 28), (0, 244, 187), bevel=2)
    put_box('hazard', (112.6, 5, 4), (0, 192.4, 152))
    for k in range(10):
        put_box('win_cool' if k % 3 else 'win_warm', (5.6, 1.4, 3.0),
                (-40.5 + k * 9, 191.4, 160))
    for k in range(6):
        put_box('win_warm' if k % 2 else 'win_cool', (5.0, 1.4, 2.8),
                (-27.5 + k * 11, 212.4, 189))
    for sx in (-1, 1):
        for k in range(7):
            put_box('win_cool' if k % 2 else 'win_warm', (1.4, 5.2, 2.8),
                    (sx * 56.4, 202 + k * 12, 160))
        put_box('trim', (4, 70, 3), (sx * 48, 240, 175))
        # tier-2 side ribs
        put_box('trim', (3, 54, 24), (sx * 40, 244, 187))

    # Roof plant
    put_box('hull_plates', (46, 54, 12), (-76, 196, 131), bevel=2)
    put_box('trim', (38, 46, 3), (-76, 196, 138))
    put_box('hull_plates', (54, 44, 14), (76, 292, 132), bevel=2)
    put_box('trim', (46, 36, 3), (76, 292, 140))
    for k in range(3):
        put_box('hull_grimy', (32, 28, 8), (-118 + k * 0, 60 + k * 34, 129), bevel=1)
    for sx in (-1, 1):
        put_cyl('pipe', (sx * 92, 60, 129), (sx * 92, 190, 129), 4.0, seg=10)
        for yy in (74, 118, 162):
            put_box('trim', (12, 4, 7), (sx * 92, yy, 128))
    # rear roof radiators
    for k in range(4):
        put_box('hull_grimy', (30, 5, 34), (-112 + k * 12, 270 + k * 9, 140), bevel=1)
        put_box('hull_grimy', (30, 5, 34), (112 - k * 12, 270 + k * 9, 140), bevel=1)

    # Command masts + dishes
    put_cyl('trim', (24, 240, 201), (24, 240, 266), 1.8, 1.2, seg=8)
    put_cyl('trim', (16, 240, 240), (34, 240, 240), 1.0, seg=6)
    put_sphere('beacon_red', 2.8, (24, 240, 268), seg=10, rings=6)
    put_cyl('trim', (-32, 252, 201), (-32, 252, 240), 1.4, 1.0, seg=8)
    put_sphere('beacon_red', 2.2, (-32, 252, 242), seg=10, rings=6)

    # Dishes
    put_cyl('hull_plates', (-46, 232, 203), (-56, 216, 230), 3.0, 20.0, seg=20)
    put_cyl('trim', (-56, 216, 230), (-60, 208, 242), 0.9, 0.5, seg=6)
    put_cyl('hull_plates', (48, 262, 174), (76, 280, 188), 2.4, 15.0, seg=18)
    put_cyl('trim', (48, 262, 174), (44, 258, 171), 1.4, seg=6)

    # Approach masts rising out of the front top corners
    for sx in (-1, 1):
        put_cyl('trim', (sx * 150, 2, 124), (sx * 150, -46, 160), 2.2, 1.4, seg=8)
        put_sphere('beacon_red', 2.8, (sx * 150, -48, 162), seg=10, rings=6)
        put_box('trim', (5, 9, 3), (sx * 150, -30, 141))

    # ---- Bottom keel + clamps --------------------------------------------
    put_box('hull_grimy', (150, 190, 40), (0, 220, -145), bevel=3)
    put_box('hazard', (144, 10, 2.4), (0, 220, -165.4))
    put_box('hull_plates', (90, 70, 20), (0, 150, -172), bevel=2)
    for sx in (-1, 1):
        put_box('trim', (12, 28, 46), (sx * 60, 130, -148), bevel=1.5)
        put_box('trim', (22, 22, 22), (sx * 60, 130, -170), bevel=1.5)
        put_sphere('pos_green', 2.0, (sx * 60, 130, -183), seg=8, rings=6)
        put_cyl('pipe', (sx * 40, 60, -128), (sx * 40, 310, -128), 3.2, seg=10)

    # =======================================================================
    # HANGAR INTERIOR (Alien 4 / Auriga docking bay)
    # =======================================================================
    deck_top = -33.0
    deck_cy = (BLOCK_FRONT + 4 + BAY_DEPTH - 2) / 2.0   # ~109
    deck_len = BAY_DEPTH - 6 - BLOCK_FRONT              # 121
    put_box('hull_plates', (BAY_W - 2, deck_len, 3.0), (0, deck_cy, deck_top - 1.5))

    # Submarine-style rib frames along the tunnel
    for ry in (76.0, 108.0, 138.0):
        put_box('trim', (100, 10, 6), (0, ry, 33), bevel=1.5)
        for sx in (-1, 1):
            put_box('trim', (6, 10, 60), (sx * 53, ry, 0), bevel=1.5)
            put_box('trim', (10, 10, 10), (sx * 50.5, ry, 30.5),
                    rot=(0, math.radians(45), 0), bevel=1)
            put_box('trim', (10, 10, 10), (sx * 50.5, ry, -29.0),
                    rot=(0, math.radians(45), 0), bevel=1)
            put_box('hazard', (4.6, 1.4, 56), (sx * 50.2, ry - 5.6, 0))
        put_box('hazard', (98, 1.4, 3.4), (0, ry - 5.6, 30))
        # frame work lights
        for sx in (-1, 1):
            put_box('em_warm', (2.4, 1.6, 10), (sx * 48, ry - 5.8, 12))

    # Light cladding panels between the rib frames + vertical work lights
    for sx in (-1, 1):
        for py in (60.0, 92.0, 123.0, 154.0):
            put_box('hull_plates', (1.4, 26, 66), (sx * 55.2, py, -2))
            put_box('em_warm', (1.2, 2.4, 26), (sx * 54.2, py, 10))
            put_box('em_cool', (1.2, 2.4, 5), (sx * 54.2, py, -23))

    # Wall pipe runs + brackets
    for sx in (-1, 1):
        put_cyl('pipe', (sx * 53.0, 48, 20), (sx * 53.0, 166, 20), 2.4, seg=10)
        put_cyl('trim', (sx * 53.6, 48, 14), (sx * 53.6, 166, 14), 1.5, seg=8)
        put_cyl('pipe', (sx * 53.2, 48, -21), (sx * 53.2, 166, -21), 2.0, seg=10)
        for yy in (56, 80, 104, 128, 152):
            put_box('trim', (4.5, 2.4, 7.5), (sx * 54.2, yy, 20))
            put_box('trim', (4.5, 2.4, 5.5), (sx * 54.2, yy, -21))

    # Catwalks with railings + hazard edging
    for sx in (-1, 1):
        put_box('hull_grimy', (12, 122, 1.8), (sx * 50, 107, -15), bevel=1)
        put_box('hazard', (1.8, 122, 0.8), (sx * 44.3, 107, -13.9))
        for k in range(13):
            yy = 48 + k * 9.8
            put_box('trim', (0.9, 0.9, 9.5), (sx * 44.2, yy, -9.6))
        put_box('trim', (1.0, 122, 1.0), (sx * 44.2, 107, -4.9))
        put_box('trim', (0.8, 122, 0.8), (sx * 44.2, 107, -9.5))
        # cool strip light under the catwalk lip
        put_box('em_cool', (0.8, 112, 0.8), (sx * 44.6, 107, -16.2))

    # Landing pad
    put_cyl('hull_plates', (0, 106, deck_top - 0.4), (0, 106, deck_top + 0.5), 21, seg=36, smooth=False)
    put_torus('hazard', 24.5, 1.5, (0, 106, deck_top + 0.4), rot=(0, 0, 0), seg=(52, 6),
              scale=(1, 1, 0.35))
    for k in range(4):
        a = math.radians(45 + k * 90)
        put_box('trim', (7.5, 7.5, 5.0), (math.cos(a) * 33, 106 + math.sin(a) * 33, deck_top + 2.2),
                rot=(0, -a, 0), bevel=1)
        put_box('hazard', (8.2, 8.2, 1.2), (math.cos(a) * 33, 106 + math.sin(a) * 33, deck_top + 5.0),
                rot=(0, -a, 0))
    for k in range(4):
        a = math.radians(k * 90)
        put_box('em_warm', (4.5, 4.5, 0.7),
                (math.cos(a) * 40, 106 + math.sin(a) * 40, deck_top + 0.4))

    # Floor guide lights (chasing, both rows run into the bay)
    for row_x, phase in ((-9.0, 0), (9.0, 0), (-39.0, 3), (39.0, 3)):
        count = 13 if abs(row_x) < 20 else 10
        y0 = 50.0 if abs(row_x) < 20 else 58.0
        y1 = 163.0 if abs(row_x) < 20 else 160.0
        lights_along((row_x, y0, deck_top + 0.5), (row_x, y1, deck_top + 0.5),
                     count, (2.6, 4.6, 0.9), lambda i, p=phase: rl(i + p))
    for sx in (-1, 1):
        put_box('hazard', (4.5, 118, 0.4), (sx * 33.5, 107, deck_top + 0.25))

    # Ceiling: lamps, strip lights, crane bridge
    for yy in (58, 82, 106, 130, 154):
        for sx in (-1, 1):
            put_box('trim', (27, 9.5, 3.6), (sx * 26, yy, 34.4), bevel=1)
            put_box('em_warm', (22, 6.2, 1.5), (sx * 26, yy, 32.3))
    for sx in (-1, 1):
        put_box('em_cool', (2.2, 118, 3.0), (sx * 41, 107, 34.6))
        put_box('em_cool', (1.3, 112, 1.3), (sx * 8, 107, 34.8))
        put_box('trim', (4.2, 124, 5.0), (sx * 16, 107, 33.3))
    put_box('trim', (104, 7.0, 6.0), (0, 124, 30.2), bevel=1.5)
    put_box('hazard', (98, 1.2, 2.4), (0, 120.2, 33.0))
    put_box('hull_plates', (10, 13, 8.5), (18, 124, 25.6), bevel=1)
    put_cyl('trim', (18, 124, 21.5), (18, 124, 12.0), 0.7, seg=6)
    put_box('trim', (4.5, 4.5, 4.5), (18, 124, 10.0), bevel=1)
    put_box('hazard', (5.0, 5.0, 1.2), (18, 124, 7.2))

    # Back blast door (y = 170 face)
    put_box('trim', (118, 8, 10), (0, 168, 30), bevel=1.5)
    put_box('trim', (10, 8, 72), (53, 168, 0), bevel=1.5)
    put_box('trim', (10, 8, 72), (-53, 168, 0), bevel=1.5)
    put_box('trim', (118, 8, 6), (0, 168, -33), bevel=1.5)
    for sx in (-1, 1):
        put_box('hull_plates', (46, 4, 62), (sx * 24, 168.6, -1.5), bevel=1.5)
        for k in range(3):
            put_box('trim', (3.0, 2.4, 60), (sx * 24 + (-13 + k * 13), 166.0, -1.5))
        put_box('hazard', (45, 1.4, 11), (sx * 24, 165.0, 9))
        put_box('em_cool', (20, 1.4, 2.0), (sx * 24, 165.2, 24.5))
        put_sphere('beacon_red', 2.4, (sx * 50, 163.2, 28.5), seg=10, rings=6)
        put_sphere('beacon_red', 2.4, (sx * 50, 163.2, -29.5), seg=10, rings=6)
        put_box('em_warm', (9, 1.6, 2.4), (sx * 18, 163.3, 30))
        put_box('hazard', (5.4, 1.4, 56), (sx * 50.5, 163.6, 0))
    put_box('trim', (2.6, 5.2, 62), (0, 168.2, -1.5))
    # interior back glow strip under the tunnel roof
    put_box('em_warm', (60, 1.4, 1.8), (0, 166.0, 35.2))
    # hazard floor sill in front of the blast door
    put_box('hazard', (104, 7, 0.5), (0, 162, deck_top + 0.3))


# ===========================================================================
# 2. MAIN SPINE  (y = 310 .. 1150)
# ===========================================================================
def build_spine():
    # ---- Neck out of the hangar block ------------------------------------
    put_cyl('hull_grimy', (0, 310, 0), (0, 430, 0), 62, seg=20)
    for yy in (320, 358, 396, 428):
        put_cyl('hull_plates', (0, yy - 4.5, 0), (0, yy + 4.5, 0), 74, seg=20)
    for k in range(8):
        a = math.radians(k * 45)
        put_box('trim', (10, 30, 16),
                (math.cos(a) * 66, 376, math.sin(a) * 66), rot=(0, -a, 0))

    # ---- Service / cargo band --------------------------------------------
    put_cyl('hull_plates', (0, 430, 0), (0, 570, 0), 86, seg=24)
    for yy in (434, 566):
        put_cyl('hull_grimy', (0, yy - 5, 0), (0, yy + 5, 0), 96, seg=24)
    for k in range(8):
        a = math.radians(k * 45 + 22.5)
        cx, cz = math.cos(a), math.sin(a)
        put_cyl('pipe', (cx * 90, 442, cz * 90), (cx * 90, 558, cz * 90),
                3.4, seg=8)
        put_box('trim', (14, 40, 18), (cx * 88, 500, cz * 88), rot=(0, -a, 0), bevel=1)
        put_box('hull_grimy', (26, 34, 12), (cx * 86, 464, cz * 86), rot=(0, -a, 0), bevel=1)
    for row_y in (462, 540):
        for k in range(18):
            a = math.radians(k * 20 + (10 if row_y > 500 else 0))
            cx, cz = math.cos(a), math.sin(a)
            key = 'win_warm' if RNG.random() < 0.55 else 'win_cool'
            put_box(key, (1.4, 5.2, 3.4), (cx * 87, row_y, cz * 87), rot=(0, -a, 0))

    # ---- Static hub sleeve (the ring hub turns around it) ----------------
    put_cyl('hull_grimy', (0, 570, 0), (0, 760, 0), 46, seg=20)
    for yy in (592, 736):
        put_cyl('hull_plates', (0, yy - 6, 0), (0, yy + 6, 0), 58, seg=20)
    for k in range(6):
        a = math.radians(k * 60)
        put_box('trim', (12, 46, 16),
                (math.cos(a) * 50, 660, math.sin(a) * 50), rot=(0, -a, 0))

    # ---- Tank farm behind the ring ---------------------------------------
    put_cyl('hull_grimy', (0, 760, 0), (0, 910, 0), 54, seg=20)
    for sx in (-1, 1):
        put_sphere('hull_plates', 43, (sx * 78, 802, 0), seg=22, rings=12)
        put_cyl('trim', (sx * 78, 797, 0), (sx * 78, 807, 0), 45, seg=22)
        put_box('trim', (34, 16, 22), (sx * 40, 802, 0), bevel=1.5)
        put_cyl('pipe', (sx * 78, 802, 0), (sx * 78, 880, 0), 5.0, seg=10)
        put_cyl('hull_plates', (sx * 52, 882, 0), (sx * 52, 948, 0), 19, seg=16)
        put_cyl('trim', (sx * 52, 876, 0), (sx * 52, 886, 0), 21, seg=16)
        put_cyl('trim', (sx * 52, 944, 0), (sx * 52, 954, 0), 21, seg=16)
        put_box('trim', (10, 44, 12), (sx * 30, 900, 0), rot=(0, 0, sx * 0.25))

    # ---- Reactor drum + radiator fins ------------------------------------
    put_cyl('hull_grimy', (0, 905, 0), (0, 1025, 0), 102, seg=28)
    for yy in (912, 944, 980, 1014):
        put_cyl('hull_plates', (0, yy - 4.5, 0), (0, yy + 4.5, 0), 110, seg=28)
    for k in range(4):
        a = math.radians(45 + k * 90)
        cx, cz = math.cos(a), math.sin(a)
        # fin panel: radial length 170, along Y 180, thickness 5
        put_box('hull_grimy', (170, 180, 5.5), (cx * 187, 960, cz * 187),
                rot=(0, -a, 0), bevel=1.0)
        put_box('trim', (172, 7, 9), (cx * 187, 1048, cz * 187), rot=(0, -a, 0))
        put_box('trim', (172, 7, 9), (cx * 187, 872, cz * 187), rot=(0, -a, 0))
        put_box('hazard', (10, 176, 6.6), (cx * 266, 960, cz * 266), rot=(0, -a, 0))
        for yb in (900, 960, 1020):
            put_cyl('trim', (cx * 104, yb, cz * 104), (cx * 176, yb, cz * 176), 2.6, seg=8)
        put_sphere('pos_green', 3.2, (cx * 274, 966, cz * 274), seg=10, rings=6)
    for k in range(8):
        a = math.radians(k * 45)
        cx, cz = math.cos(a), math.sin(a)
        put_box('em_warm', (2.0, 26, 4.0), (cx * 101.5, 962, cz * 101.5), rot=(0, -a, 0))

    # ---- Tail cone, engine bells, sensor mast ----------------------------
    put_cyl('hull_grimy', (0, 1024, 0), (0, 1164, 0), 96, 24, seg=24)
    for yy, rr in ((1034, 100), (1080, 72), (1120, 48), (1154, 32)):
        put_cyl('hull_plates', (0, yy - 4, 0), (0, yy + 4, 0), rr, seg=24)
    for k in range(3):
        a = math.radians(k * 120 + 30)
        cx, cz = math.cos(a) * 36, math.sin(a) * 36
        put_cyl('trim', (cx, 1156, cz), (cx, 1192, cz), 27, 37, seg=18)
        put_cyl('hull_grimy', (cx, 1190, cz), (cx, 1193, cz), 24, seg=18, smooth=False)
        put_cyl('em_warm', (cx, 1191, cz), (cx, 1194, cz), 20, seg=18, smooth=False)
    put_cyl('trim', (0, 1160, 0), (0, 1262, 0), 2.6, 1.2, seg=8)
    put_cyl('trim', (-14, 1214, 0), (14, 1214, 0), 1.0, seg=6)
    put_cyl('trim', (0, 1240, -10), (0, 1240, 10), 0.9, seg=6)
    put_sphere('pos_green', 3.0, (0, 1264, 0), seg=10, rings=6)
    put_sphere('beacon_red', 2.4, (0, 1214, 15), seg=10, rings=6)
    put_sphere('beacon_red', 2.4, (0, 1214, -15), seg=10, rings=6)

    # ---- Spine dressing: dishes, aerials, light strips --------------------
    put_cyl('hull_plates', (-30, 520, 80), (-70, 540, 120), 3.0, 24.0, seg=20)
    put_cyl('trim', (-70, 540, 120), (-84, 548, 137), 1.0, 0.5, seg=6)
    put_cyl('hull_plates', (60, 890, 60), (92, 900, 84), 2.6, 18.0, seg=18)
    put_cyl('trim', (60, 890, 60), (52, 886, 52), 1.4, seg=6)
    for k, yy in enumerate((480, 520, 830, 880, 930, 990)):
        ang = math.radians(k * 60 + 15)
        cx, cz = math.cos(ang), math.sin(ang)
        rr = 90 if yy < 600 else (58 if yy < 900 else 106)
        put_box('em_cool', (1.6, 22, 1.6), (cx * rr, yy, cz * rr), rot=(0, -ang, 0))
    for k in range(8):
        a = math.radians(k * 45 + 10)
        put_box('hazard', (2.0, 10, 8), (math.cos(a) * 63, 366, math.sin(a) * 63),
                rot=(0, -a, 0))


# ===========================================================================
# 3. HABITAT RING  (ring-local coordinates around the empty at y = 660)
# ===========================================================================
def build_ring():
    B = RING
    # Main torus (axis = Y after the X rotation).
    put_torus('hull_plates', RING_R, RING_TUBE, (0, 0, 0), rot=(math.pi / 2, 0, 0),
              seg=(104, 16), bucket=B)

    # 16 segment housings around the ring + windows on their side faces.
    n_seg = 16
    for k in range(n_seg):
        a = 2 * math.pi * k / n_seg
        cx, cz = math.cos(a), math.sin(a)
        key = 'hull_grimy' if k % 2 == 0 else 'hull_plates'
        put_box(key, (58, 86, 72), (cx * RING_R, 0, cz * RING_R),
                rot=(0, -a, 0), bevel=2.5, bucket=B)
        put_box('trim', (62, 6, 76), (cx * RING_R, 0, cz * RING_R),
                rot=(0, -a, 0), bucket=B)
        # side windows (facing +Y and -Y)
        for side in (-1, 1):
            for j, off in enumerate((-26, -13, 0, 13, 26)):
                if RNG.random() < 0.18:
                    continue
                ang = a + off / RING_R
                wx, wz = math.cos(ang), math.sin(ang)
                wkey = 'win_warm' if RNG.random() < 0.6 else 'win_cool'
                put_box(wkey, (5.2, 1.6, 6.4), (wx * RING_R, side * 43.6, wz * RING_R),
                        rot=(0, -ang, 0), bucket=B)
    # Running lights rows along both side faces, in the gaps between housings.
    n_rl = 48
    for k in range(n_rl):
        a = 2 * math.pi * (k + 0.5) / n_rl
        cx, cz = math.cos(a), math.sin(a)
        for side in (-1, 1):
            put_box(rl(k), (3.6, 3.0, 5.4), (cx * RING_R, side * 35.4, cz * RING_R),
                    rot=(0, -a, 0), bucket=B)

    # 6 spokes from hub to ring.
    for k in range(6):
        a = math.radians(k * 60 + 15)
        cx, cz = math.cos(a), math.sin(a)
        put_cyl('hull_plates', (cx * 76, 0, cz * 76), (cx * 272, 0, cz * 272),
                12.0, seg=14, bucket=B)
        for side in (-1, 1):
            put_cyl('trim', (cx * 84, side * 15, cz * 84),
                    (cx * 265, side * 15, cz * 265), 4.2, seg=8, bucket=B)
        put_box('hull_grimy', (38, 70, 42), (cx * 268, 0, cz * 268),
                rot=(0, -a, 0), bevel=2, bucket=B)
        put_box('trim', (24, 52, 36), (cx * 82, 0, cz * 82),
                rot=(0, -a, 0), bevel=1.5, bucket=B)
        put_box('hazard', (6, 68, 44), (cx * 285.5, 0, cz * 285.5),
                rot=(0, -a, 0), bucket=B)
        for t in (0.32, 0.5, 0.68):
            rr = 76 + (272 - 76) * t
            put_box('trim', (9, 34, 26), (cx * rr, 0, cz * rr),
                    rot=(0, -a, 0), bucket=B)
        # spoke lights
        for side in (-1, 1):
            put_box('em_cool', (2.0, 2.0, 12), (cx * 170, side * 13.6, cz * 170),
                    rot=(0, -a, 0), bucket=B)

    # Hub drum (turns with the ring around the static sleeve).
    put_cyl('hull_grimy', (0, -24, 0), (0, 24, 0), 84, seg=28, bucket=B)
    for yy in (-25, 25):
        put_cyl('hull_plates', (0, yy - 4, 0), (0, yy + 4, 0), 92, seg=28, bucket=B)
    for k in range(12):
        a = math.radians(k * 30)
        cx, cz = math.cos(a), math.sin(a)
        put_box('trim', (14, 46, 20), (cx * 88, 0, cz * 88), rot=(0, -a, 0), bucket=B)
        for side in (-1, 1):
            put_box(rl(k), (3.4, 2.6, 6.0), (cx * 70, side * 28.8, cz * 70),
                    rot=(0, -a, 0), bucket=B)


# ===========================================================================
# Build everything
# ===========================================================================
print('[station] building geometry ...')
build_hangar_block()
build_spine()
build_ring()

# ---- Rotating ring node ----------------------------------------------------
ring_empty = bpy.data.objects.new('HabitatRing', None)
ring_empty.empty_display_type = 'ARROWS'
ring_empty.empty_display_size = 40.0
scene.collection.objects.link(ring_empty)
ring_empty.location = (0, RING_Y, 0)


def finalize_bucket(bucket, prefix, parent=None):
    out = []
    for key, objs in sorted(bucket.items()):
        if not objs:
            continue
        ob = join(objs, f'{prefix}_{key}')
        if parent is not None:
            ob.parent = parent
            ob.matrix_parent_inverse = Matrix.Identity(4)
        out.append(ob)
    return out


static_objs = finalize_bucket(STATIC, 'ST')
ring_objs = finalize_bucket(RING, 'RING', parent=ring_empty)

# ---- Stats -----------------------------------------------------------------
total_tris = 0
total_verts = 0
for ob in static_objs + ring_objs:
    m = ob.data
    m.calc_loop_triangles()
    total_tris += len(m.loop_triangles)
    total_verts += len(m.vertices)
    if len(m.materials) != 1:
        raise RuntimeError(f'{ob.name}: expected 1 material, got {len(m.materials)}')

mn = [1e9, 1e9, 1e9]
mx = [-1e9, -1e9, -1e9]
for ob in static_objs:
    for v in ob.data.vertices:
        co = ob.matrix_world @ v.co
        for i in range(3):
            mn[i] = min(mn[i], co[i])
            mx[i] = max(mx[i], co[i])
print(f'[station] meshes={len(static_objs) + len(ring_objs)} tris={total_tris} verts={total_verts}')
print(f'[station] static bounds X {mn[0]:.1f}..{mx[0]:.1f}  Y {mn[1]:.1f}..{mx[1]:.1f}  Z {mn[2]:.1f}..{mx[2]:.1f}')


# ===========================================================================
# Preview renders (EEVEE)
# ===========================================================================
def setup_preview():
    scene.render.engine = 'BLENDER_EEVEE'
    try:
        scene.eevee.taa_render_samples = 20 if QUICK else 48
    except Exception:
        pass
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.film_transparent = False
    try:
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass
    scene.view_settings.exposure = 0.45

    world = bpy.data.worlds.new('StationSpace')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.012, 0.016, 0.032, 1.0)
    bg.inputs['Strength'].default_value = 1.1

    temp = []

    def add_sun(name, travel_dir, energy, color):
        data = bpy.data.lights.new(name, 'SUN')
        data.energy = energy
        data.color = color
        data.angle = math.radians(0.8)
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        ob.rotation_euler = Vector(travel_dir).normalized().to_track_quat('-Z', 'Y').to_euler()
        temp.append(ob)
        return ob

    # Key light = the game sun direction (three (0.45, 0.15, -0.7) -> Blender (0.45, 0.7, 0.15)).
    add_sun('KeySun', (-0.45, -0.7, -0.15), 5.0, (1.0, 0.95, 0.88))
    # Cool fill from the viewer side (stand-in for the game's hemisphere fill).
    add_sun('FillSun', (0.5, 0.8, -0.3), 1.5, (0.62, 0.75, 1.0))
    # Warm practical bounce from inside the hangar.
    add_sun('WarmBounce', (0.05, 0.85, 0.25), 0.55, (1.0, 0.62, 0.36))

    cam_data = bpy.data.cameras.new('PreviewCam')
    cam_data.clip_start = 0.5
    cam_data.clip_end = 12000.0
    cam = bpy.data.objects.new('PreviewCam', cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    temp.append(cam)
    return cam, temp


def render_shot(cam, name, loc, target, lens):
    cam.location = loc
    cam.data.lens = lens
    look_at(cam, target)
    scene.render.filepath = os.path.join(ART_DIR, name)
    bpy.ops.render.render(write_still=True)
    print(f'[station] rendered {scene.render.filepath}')


if not NO_RENDER:
    print('[station] rendering previews ...')
    cam, temp_objs = setup_preview()
    render_shot(cam, 'station-hero.png', (-320, -470, 160), (0, 250, 10), 30)
    render_shot(cam, 'station-mouth.png', (98, -190, 16), (-6, 100, -2), 24)
    render_shot(cam, 'station-mouth-front.png', (20, -260, 8), (0, 90, -2), 30)
    render_shot(cam, 'station-overview.png', (-900, -640, 470), (0, 520, 0), 36)
    render_shot(cam, 'station-ring.png', (430, 350, 170), (0, 640, 0), 34)
    render_shot(cam, 'station-bay-inside.png', (0, 52, -8), (0, 150, -6), 16)
    for ob in temp_objs:
        bpy.data.objects.remove(ob, do_unlink=True)


# ===========================================================================
# GLB export (station objects only — no lights, cameras or helpers)
# ===========================================================================
bpy.ops.object.select_all(action='DESELECT')
export_objs = list(static_objs) + list(ring_objs) + [ring_empty]
for ob in export_objs:
    ob.select_set(True)
bpy.context.view_layer.objects.active = static_objs[0]

export_kwargs = dict(
    filepath=OUT_GLB,
    export_format='GLB',
    use_selection=True,
    export_apply=True,
    export_yup=True,
    export_animations=False,
    export_cameras=False,
    export_lights=False,
    export_extras=False,
)
try:
    bpy.ops.export_scene.gltf(export_image_format='WEBP', export_image_quality=88, **export_kwargs)
    print('[station] exported GLB with WebP textures')
except TypeError as exc:
    print('[station] WebP option unavailable, falling back to AUTO:', exc)
    bpy.ops.export_scene.gltf(**export_kwargs)

size_mb = os.path.getsize(OUT_GLB) / (1024 * 1024)
print(f'[station] wrote {OUT_GLB} ({size_mb:.2f} MB)')
