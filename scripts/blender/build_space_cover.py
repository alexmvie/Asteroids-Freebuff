"""build_space_cover.py — 3D reconstruction of the classic space-battle cover.

The reference is the well-known painted cover with:
  - a twin-engine interceptor in the foreground (seen from above/behind,
    engine flames running off the bottom of the frame),
  - a huge blue capital ship crossing the middle distance,
  - a red giant star in a purple nebula (upper left),
  - white ring structures, a planet, a spiky station, rocks and escorts,
  - yellow/red laser beams criss-crossing the frame.

Everything is authored procedurally in Blender (bmesh + generated textures),
rendered in EEVEE, and exported as GLB for real-time viewing.

Run:
  blender --background --python scripts/blender/build_space_cover.py
  blender --background --python scripts/blender/build_space_cover.py -- --quick
"""

import math
import os
import random
import subprocess
import sys

import bpy
import bmesh
from mathutils import Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)

from lib.hardsurface import (  # noqa: E402
    add_object, annulus_bm, beam_object, box_bm, box_uv, cylinder_bm,
    cylindrical_uv, disc_bm, join, look_at, loft_bm, loft_profile_bm,
    make_material,
    mirror_poly, new_collection, parent_group, recalc_normals, reset_scene,
    slab_bm, sphere_bm, sphere_uv, torus_bm,
)
from lib.textures import (  # noqa: E402
    glow_texture, nebula_texture, panel_texture, planet_texture, rock_texture,
)

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
QUICK = '--quick' in argv
NO_RENDER = '--no-render' in argv
OUT_DIR = os.path.join(ROOT, 'artifacts', 'space-cover')
os.makedirs(OUT_DIR, exist_ok=True)

RNG = random.Random(1977)  # the year the cover art was made


# ---------------------------------------------------------------------------
# Scene + materials
# ---------------------------------------------------------------------------
scene = reset_scene()
scene.render.engine = 'BLENDER_EEVEE'
scene.eevee.taa_render_samples = 16 if QUICK else 48
scene.render.film_transparent = False
scene.render.image_settings.file_format = 'PNG'
scene.render.resolution_percentage = 100
try:
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception:
    pass
scene.view_settings.exposure = -0.15

world = bpy.data.worlds.new('Space')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.012, 0.018, 0.040, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8

COLL = {
    'fighter': new_collection('Fighter'),
    'cruiser': new_collection('Cruiser'),
    'escorts': new_collection('Escorts'),
    'props': new_collection('Props'),
    'backdrop': new_collection('Backdrop'),
    'beams': new_collection('Beams'),
}

tex_cruiser = panel_texture('hull_cruiser', '#46677d', seed=4, size=1024,
                            accent_hex='#7fa8bd')
tex_fighter = panel_texture('hull_fighter', '#93a9b8', seed=9, size=512,
                            accent_hex='#4f89ae', dark=0.30, plates=48)
tex_rock = rock_texture('rock', '#5a3f2c', seed=5, size=1024)
tex_planet = planet_texture('planet')
tex_nebula = nebula_texture('nebula')

MAT = {
    'hull': make_material('HullBlue', '#46677d', metallic=0.15, roughness=0.5,
                          texture=tex_cruiser, bump=0.25),
    'hull_dark': make_material('HullBlueDark', '#2b3d4c', metallic=0.25,
                               roughness=0.55),
    'hull_panel': make_material('HullPanel', '#7d9caf', metallic=0.12,
                                roughness=0.45),
    'fighter': make_material('FighterHull', '#93a9b8', metallic=0.12,
                             roughness=0.42, texture=tex_fighter, bump=0.2),
    'fighter_panel': make_material('FighterPanel', '#6e8797', metallic=0.18,
                                    roughness=0.45),
    'fighter_blue': make_material('FighterBlue', '#4f89ae', metallic=0.2,
                                  roughness=0.4),
    'fighter_red': make_material('FighterRed', '#c02428', metallic=0.1,
                                 roughness=0.45),
    'glass': make_material('Canopy', '#0b1a24', metallic=0.7, roughness=0.06),
    'dark': make_material('DarkMetal', '#1c252c', metallic=0.3, roughness=0.5),
    'window': make_material('WindowWarm', '#0e0b06', emission='#ffd9a1',
                            strength=4.0),
    'window_cool': make_material('WindowCool', '#060b10', emission='#bfe7ff',
                                 strength=3.5),
    'hangar': make_material('HangarGlow', '#120a04', emission='#ff9a4d',
                            strength=1.1),
    'engine_red': make_material('EngineRed', '#3a0500', emission='#ff1a00',
                                strength=4.5),
    'engine_core': make_material('EngineCore', '#2a0a04', emission='#ffb070',
                                 strength=2.0),
    'flame_blue': make_material('FlameBlue', '#08121e', emission='#5fb8ff',
                                strength=1.4, alpha=0.55),
    'flame_hl': make_material('FlameHighlight', '#101820', emission='#d8f0ff',
                              strength=3.0, alpha=0.85),
    'flame_white': make_material('FlameWhite', '#101014', emission='#ffffff',
                                 strength=4.5),
    'beam_yellow': make_material('BeamYellow', '#1a1200', emission='#ffe066',
                                 strength=6.0),
    'beam_red': make_material('BeamRed', '#1a0000', emission='#ff2a1a',
                              strength=5.0),
    'rock': make_material('Rock', '#3d2a1e', metallic=0.08, roughness=0.85,
                          texture=tex_rock, bump=0.6),
    'rock_dark': make_material('RockDark', '#2a1c14', metallic=0.05,
                               roughness=0.9, texture=tex_rock, bump=0.6),
    'planet': make_material('Planet', '#c0ccd6', metallic=0.0, roughness=0.75,
                            texture=tex_planet),
    'planet_ring': make_material('PlanetRing', '#4e565e', metallic=0.0,
                                 roughness=0.9),
    'glass': make_material('Canopy', '#0b1a24', metallic=0.25, roughness=0.18),
    'ring': make_material('RingGate', '#20262c', emission='#eaf6ff',
                          strength=4.5),
    'star': make_material('RedGiant', '#2a0400', emission='#ff2200',
                          strength=5.0),
    'star_hot': make_material('RedGiantCore', '#2a0400', emission='#ffd0a0',
                              strength=9.0),
}


def sky_material(image):
    mat = bpy.data.materials.new('NebulaSky')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (0, 0, 0, 1)
    bsdf.inputs['Roughness'].default_value = 1.0
    bsdf.inputs['Metallic'].default_value = 0.0
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = image
    tex.extension = 'REPEAT'
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = 2.4
    return mat


MAT['sky'] = sky_material(tex_nebula)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def profile_at(sections, y):
    ss = sorted(sections, key=lambda s: s[0])
    for a, b in zip(ss, ss[1:]):
        if a[0] <= y <= b[0]:
            t = (y - a[0]) / (b[0] - a[0]) if b[0] != a[0] else 0.0
            return a[1] + (b[1] - a[1]) * t
    return ss[0][1] if y < ss[0][0] else ss[-1][1]


def rows_of_windows(name, sections, ys, zs, side_signs, coll, mat, size=(0.06, 0.18, 0.05)):
    """zs are fractions of the local hull half-height, not world heights, so
    rows follow the taper instead of floating off the bow."""
    boxes = []
    y_min = min(s[0] for s in sections) + 1.0
    y_max = max(s[0] for s in sections) - 1.6
    height_profile = [(s[0], s[2]) for s in sections]
    for sgn in side_signs:
        for frac in zs:
            for y in ys:
                if not (y_min <= y <= y_max):
                    continue
                w = profile_at(sections, y) * 0.985 + 0.005
                z = profile_at(height_profile, y) * frac
                boxes.append(add_object(
                    name, box_bm(size), mat, coll,
                    loc=(sgn * w, y, z)))
    return join(boxes, name)


def turret(name, loc, mat, coll, scale=1.0):
    x, y, z = loc
    parts = [
        add_object(name + '_base', cylinder_bm(0.32 * scale, 0.26 * scale,
                                              0.18 * scale, 14), mat, coll,
                   loc=(x, y, z + 0.09 * scale), smooth=True),
        add_object(name + '_dome', sphere_bm(0.24 * scale, 14, 8), mat, coll,
                   loc=(x, y, z + 0.20 * scale), smooth=True),
    ]
    for s in (-1, 1):
        b = add_object(name + '_barrel', cylinder_bm(0.035 * scale, 0.035 * scale,
                                                    1.0 * scale, 8), mat, coll,
                       loc=(x + s * 0.08 * scale, y + 0.52 * scale, z + 0.22 * scale),
                       rot=(math.radians(90), 0, 0), smooth=True)
        parts.append(b)
    return parts


# ---------------------------------------------------------------------------
# Hero interceptor
# ---------------------------------------------------------------------------
def build_fighter():
    coll = COLL['fighter']
    parts = []
    sections = [
        (-4.5, 0.62, 0.46), (-3.9, 0.88, 0.57), (-2.6, 1.02, 0.64),
        (-0.7, 0.95, 0.60), (1.1, 0.78, 0.52), (2.5, 0.55, 0.40),
        (3.7, 0.30, 0.24), (4.50, 0.055, 0.07),
    ]
    fuselage = add_object('Fuselage', loft_bm(sections, 18, 0.62), MAT['fighter'],
                          coll, smooth=True)
    cylindrical_uv(fuselage, v_scale=0.11)
    parts.append(fuselage)

    # Dorsal spine + cockpit.
    parts.append(add_object('Spine', box_bm((0.34, 2.7, 0.18), 0.04), MAT['fighter_blue'],
                            coll, loc=(0, 0.45, 0.57), uv_scale=0.4))
    canopy_sections = [
        (1.60, 0.22, 0.06, 0, 0.55), (1.05, 0.34, 0.16, 0, 0.58),
        (0.30, 0.37, 0.19, 0, 0.59), (-0.40, 0.27, 0.13, 0, 0.57),
        (-0.85, 0.11, 0.05, 0, 0.54),
    ]
    parts.append(add_object('Canopy', loft_bm(canopy_sections, 14, 1.4), MAT['glass'],
                            coll, smooth=True))
    # Canopy frame rails and a roll bar break up the black bubble.
    for sgn in (-1, 1):
        parts.append(add_object('CanopyRail', box_bm((0.045, 2.3, 0.05), 0.012),
                                MAT['fighter_panel'], coll,
                                loc=(sgn * 0.30, 0.35, 0.585),
                                rot=(0, math.radians(4 * sgn), 0)))
    parts.append(add_object('RollBar', box_bm((0.62, 0.08, 0.10), 0.015),
                            MAT['fighter_panel'], coll, loc=(0, -0.35, 0.60)))

    # Wings (swept, slight dihedral), blue leading edge, red trim.
    wing_poly = [(0.55, 0.95), (4.15, -1.30), (4.35, -2.15), (0.72, -3.05)]
    for s, sgn in (('R', 1), ('L', -1)):
        poly = wing_poly if sgn > 0 else mirror_poly(wing_poly)
        rot_y = math.radians(-7.0 * sgn)
        parts.append(add_object(f'Wing{s}', slab_bm(poly, 0.16), MAT['fighter'], coll,
                                loc=(0, 0, -0.10), rot=(0, rot_y, 0), uv_scale=0.35))
        edge = [(0.55, 0.95), (4.15, -1.30), (4.15, -1.55), (0.60, 0.72)]
        if sgn < 0:
            edge = mirror_poly(edge)
        parts.append(add_object(f'WingEdge{s}', slab_bm(edge, 0.17), MAT['fighter_blue'],
                                coll, loc=(0, 0, -0.095), rot=(0, rot_y, 0)))
        stripe = box_bm((1.25, 0.26, 0.04))
        parts.append(add_object(f'WingStripe{s}', stripe, MAT['fighter_red'], coll,
                                loc=(sgn * 1.55, -0.75, 0.04), rot=(0, rot_y, 0)))
        # Panel lines + hatches on the upper wing surface.
        for k, (px, py, plen) in enumerate(((1.0, -0.15, 1.6), (1.9, -0.55, 1.9),
                                            (2.8, -0.95, 1.7))):
            parts.append(add_object(f'WingLine{s}{k}', box_bm((0.035, plen, 0.012)),
                                    MAT['fighter_panel'], coll,
                                    loc=(sgn * px, py, 0.055), rot=(0, rot_y, 0),
                                    scale=(1, 1, 1)))
        parts.append(add_object(f'WingHatch{s}', box_bm((0.50, 0.34, 0.012)),
                                MAT['fighter_panel'], coll,
                                loc=(sgn * 1.35, -1.85, 0.045), rot=(0, rot_y, 0)))
        panel = [(0.65, 0.55), (2.7, -0.55), (2.7, -1.35), (0.75, -1.5)]
        if sgn < 0:
            panel = mirror_poly(panel)
        parts.append(add_object(f'WingPanel{s}', slab_bm(panel, 0.03),
                                MAT['fighter_blue'], coll, loc=(0, 0, 0.015),
                                rot=(0, rot_y, 0)))
        tip = box_bm((0.55, 0.16, 0.03))
        parts.append(add_object(f'WingTip{s}', tip, MAT['fighter_red'], coll,
                                loc=(sgn * 3.55, -1.55, 0.02), rot=(0, rot_y, 0)))
        canard = [(0.45, 2.35), (1.75, 2.02), (1.80, 1.78), (0.48, 1.95)]
        if sgn < 0:
            canard = mirror_poly(canard)
        parts.append(add_object(f'Canard{s}', slab_bm(canard, 0.10), MAT['fighter'],
                                coll, rot=(0, math.radians(-4.0 * sgn), 0)))

    # Twin engines with red nozzles and long flames.
    for sgn in (-1, 1):
        x = sgn * 1.22
        nac = add_object('Nacelle', cylinder_bm(0.35, 0.46, 2.7, 20),
                         MAT['fighter'], coll, loc=(x, -2.95, -0.06),
                         rot=(math.radians(90), 0, 0), smooth=True)
        cylindrical_uv(nac, v_scale=0.11)
        parts.append(nac)
        parts.append(add_object('NacelleRing', torus_bm(0.44, 0.055, 28, 8),
                                MAT['dark'], coll, loc=(x, -1.60, -0.06),
                                rot=(math.radians(90), 0, 0), smooth=True))
        parts.append(add_object('NozzleRing', torus_bm(0.40, 0.075, 28, 8),
                                MAT['dark'], coll, loc=(x, -4.32, -0.06),
                                rot=(math.radians(90), 0, 0), smooth=True))
        parts.append(add_object('NozzleDisc', cylinder_bm(0.33, 0.33, 0.10, 20),
                                MAT['flame_white'], coll, loc=(x, -4.36, -0.06),
                                rot=(math.radians(90), 0, 0), smooth=True))
        # Outer flame + white core. Short, strongly tapered cones; the first
        # pass looked like a solid cyan pipe.
        parts.append(add_object('FlameOuter', cylinder_bm(0.36, 0.010, 4.2, 16),
                                MAT['flame_blue'], coll, loc=(x, -6.46, -0.06),
                                rot=(math.radians(90), 0, 0), smooth=True))
        parts.append(add_object('FlameMid', cylinder_bm(0.22, 0.006, 2.8, 12),
                                MAT['flame_hl'], coll, loc=(x, -5.80, -0.06),
                                rot=(math.radians(90), 0, 0), smooth=True))
        parts.append(add_object('FlameCore', cylinder_bm(0.085, 0.003, 2.0, 10),
                                MAT['flame_white'], coll, loc=(x, -5.40, -0.06),
                                rot=(math.radians(90), 0, 0), smooth=True))
        # Pylon.
        parts.append(add_object('Pylon', box_bm((0.55, 1.5, 0.12), 0.02),
                                MAT['fighter_blue'], coll, loc=(sgn * 0.85, -2.6, -0.12)))

    # Canted tail fins.
    for sgn in (-1, 1):
        fin = slab_bm([(0.0, 0.4), (0.55, 2.2), (0.95, 2.15), (0.65, 0.1)], 0.09)
        parts.append(add_object('Fin', fin, MAT['fighter_blue'], coll,
                                loc=(sgn * 0.75, -3.55, 0.35),
                                rot=(0, math.radians(58 * sgn), math.radians(-12 * sgn)),
                                uv_scale=0.5))

    # Details: intakes, antennae, hull strips.
    for sgn in (-1, 1):
        parts.append(add_object('Intake', box_bm((0.22, 0.9, 0.26), 0.02),
                                MAT['dark'], coll, loc=(sgn * 0.52, 1.55, -0.12)))
        parts.append(add_object('Antenna', cylinder_bm(0.018, 0.012, 1.4, 6),
                                MAT['dark'], coll, loc=(sgn * 0.35, 3.1, 0.34),
                                rot=(math.radians(78), 0, 0), smooth=True))
    for i, (y, z, wth) in enumerate(((-1.5, 0.62, 0.7), (-2.4, 0.55, 0.55),
                                     (0.9, 0.62, 0.5))):
        parts.append(add_object('HullStrip', box_bm((wth, 0.08, 0.03)),
                                MAT['dark'], coll, loc=(0, y, z)))
    parts.append(add_object('Serial', box_bm((0.6, 0.05, 0.03)),
                            MAT['fighter_red'], coll, loc=(0.6, 1.6, 0.66)))

    return parent_group('Fighter', parts)


# ---------------------------------------------------------------------------
# Capital ship
# ---------------------------------------------------------------------------
def build_cruiser():
    coll = COLL['cruiser']
    parts = []
    sections = [
        (-24.0, 2.55, 1.55), (-22.0, 3.25, 2.05), (-19.0, 3.95, 2.45),
        (-14.0, 4.30, 2.75), (-7.0, 4.50, 3.00), (0.0, 4.40, 3.00),
        (6.0, 4.05, 2.70), (11.0, 3.35, 2.20), (15.0, 2.45, 1.45),
        (18.0, 1.55, 0.85), (20.2, 0.80, 0.42), (21.4, 0.16, 0.14),
    ]
    height_profile = [(s[0], s[2]) for s in sections]

    def deck_top(y):
        """Top of the main deck: flat amidships, following the hull taper
        fore and aft so nothing floats above the narrowing bow. The deck box
        is 0.22 thick and overlaps the hull by 0.02."""
        return min(3.20, profile_at(height_profile, y) + 0.20)

    # Flat sides, a flat keel and two hard chines instead of a rounded loft:
    # the first hull rendered as a submarine, not a plated capital ship.
    hull_profile = [
        (-0.60, 1.00), (0.60, 1.00),
        (1.00, 0.58), (1.00, -0.28),
        (0.78, -0.82), (0.30, -1.00),
        (-0.30, -1.00), (-0.78, -0.82),
        (-1.00, -0.28), (-1.00, 0.58),
    ]
    hull = add_object('CruiserHull', loft_profile_bm(sections, hull_profile),
                      MAT['hull'], coll, smooth=False)
    cylindrical_uv(hull, v_scale=0.065)
    parts.append(hull)
    # Armour belt along the upper chine, broken into plates.
    for sgn in (-1, 1):
        for i, y in enumerate((-20.0, -16.4, -12.8, -9.2, -5.6, -2.0, 1.6, 5.2,
                               8.8, 12.4, 16.0)):
            w = profile_at(sections, y) * 0.985
            parts.append(add_object('BeltPlate', box_bm((0.10, 3.2, 0.26), 0.03),
                                    MAT['hull_panel'], coll,
                                    loc=(sgn * w, y, 0.58 * profile_at(height_profile, y))))
    # Dorsal armour ridge along the spine, following the deck height (a fixed
    # z made it hover over the sloping bow as a loose blade).
    spine = [(y, w, h, 0.0, deck_top(y)) for y, w, h in
             ((-20.0, 0.55, 0.22), (-10.0, 0.75, 0.30), (2.0, 0.80, 0.32),
              (10.0, 0.62, 0.24), (15.0, 0.34, 0.12))]
    ridge = add_object('DorsalSpine', loft_bm(spine, 8, 0.30),
                       MAT['hull_panel'], coll)
    cylindrical_uv(ridge, v_scale=0.12)
    parts.append(ridge)

    # Keel follows the hull taper, so it does not stick out like a loose bar
    # under the bow and stern.
    # Short keel block amidships. The long tapered keel floated free of the
    # bow and read as a loose bar in the first render.
    parts.append(add_object('Keel', box_bm((2.6, 15.0, 0.9), 0.16), MAT['hull_dark'],
                            coll, loc=(0, -2.0, -2.95), uv_scale=0.12))
    # Deck follows the hull taper. A straight box deck hung over the bow
    # like a shelf.
    deck_plan = [(-13.0, 2.9), (-8.0, 3.7), (-2.0, 4.1), (5.0, 3.9),
                 (10.0, 3.3), (14.0, 2.3), (16.0, 1.3)]
    deck_sections = [(y, w, 0.22, 0.0, deck_top(y) - 0.22) for y, w in deck_plan]
    deck = add_object('Deck', loft_profile_bm(
        deck_sections, [(-1, 0), (1, 0), (1, 1), (-1, 1)]), MAT['hull'],
        coll, uv_scale=0.12)
    parts.append(deck)
    deck_lip = add_object('DeckLip', loft_profile_bm(
        [(y, w * 1.03, 0.06, 0.0, deck_top(y) - 0.06) for y, w in deck_plan],
        [(-1, 0), (1, 0), (1, 1), (-1, 1)]), MAT['hull_panel'], coll)
    parts.append(deck_lip)
    parts.append(add_object('DeckStripe', box_bm((0.10, 18.0, 0.05)),
                            MAT['window_cool'], coll, loc=(2.30, -2.0, 3.21)))

    # Stepped superstructure and bridge tower.
    # Towers sit on the flat amidships deck (the deck slopes down after y=10,
    # so a tower placed there hovered above the bow).
    steps = [(-1.0, 12.0, 4.4, 0.9), (-1.5, 10.0, 3.6, 1.4),
             (-2.0, 7.5, 2.6, 1.8), (-2.5, 5.5, 1.7, 2.2)]
    for i, (y, length, width, height) in enumerate(steps):
        parts.append(add_object('Superstructure', box_bm((width, length, height), 0.10),
                                MAT['hull'], coll, loc=(0, y, 3.20 + height / 2),
                                uv_scale=0.14))
    parts.append(add_object('Bridge', box_bm((2.6, 3.2, 1.1), 0.07),
                            MAT['hull_panel'], coll, loc=(0, -2.5, 5.95),
                            uv_scale=0.3))
    parts.append(add_object('BridgeGlass', box_bm((2.2, 0.08, 0.28)),
                            MAT['window_cool'], coll, loc=(0, -0.86, 6.05)))
    # Lit windows along the superstructure sides, on the faces that exist at
    # those heights (the first row hovered above the lowest step).
    sup_win = []
    for sgn in (-1, 1):
        for y in [v * 0.7 - 7.0 for v in range(0, 17)]:
            sup_win.append(add_object('SupWindow', box_bm((0.05, 0.22, 0.05)),
                                      MAT['window'], coll, loc=(sgn * 2.22, y, 3.75)))
            sup_win.append(add_object('SupWindowB', box_bm((0.05, 0.20, 0.05)),
                                      MAT['window'], coll, loc=(sgn * 1.82, y, 4.25)))
    parts.append(join(sup_win, 'SuperstructureWindows'))
    for sgn in (-1, 1):
        parts.append(add_object('Mast', cylinder_bm(0.07, 0.04, 3.2, 8),
                                MAT['dark'], coll, loc=(sgn * 0.8, -2.5, 8.1),
                                smooth=True))
    parts.append(add_object('MastCross', box_bm((1.6, 0.05, 0.05)),
                            MAT['dark'], coll, loc=(0, -2.5, 9.0)))
    parts.append(add_object('Dish', sphere_bm(0.7, 16, 8), MAT['hull_panel'], coll,
                            loc=(0, -4.6, 7.5), scale=(1.0, 0.35, 1.0), smooth=True))

    # Side sponsons, hangar and hull bands.
    for sgn in (-1, 1):
        parts.append(add_object('Sponson', box_bm((0.55, 19.0, 1.0), 0.07),
                                MAT['hull_panel'], coll, loc=(sgn * 4.35, -1.0, 0.15),
                                uv_scale=0.11))
        for y in (-9.0, -4.0, 2.0, 8.0):
            parts.append(add_object('Band', box_bm((0.10, 3.4, 0.16)),
                                    MAT['hull_dark'], coll, loc=(sgn * 4.62, y, 0.7)))
    for sgn in (-1, 1):
        parts.append(add_object('HangarPortal', box_bm((0.06, 4.0, 1.6), 0.04),
                                MAT['hull_dark'], coll, loc=(sgn * 4.58, -2.0, -0.3)))
        parts.append(add_object('Hangar', box_bm((0.35, 3.6, 1.3), 0.05), MAT['dark'],
                                coll, loc=(sgn * 4.55, -2.0, -0.3)))
        parts.append(add_object('HangarGlow', box_bm((0.05, 3.0, 0.95), 0.02),
                                MAT['hangar'], coll, loc=(sgn * 4.74, -2.0, -0.3)))
        for y in (-6.0, 3.0, 9.0):
            parts.append(add_object('DockLight', sphere_bm(0.07, 8, 5),
                                    MAT['window_cool'], coll,
                                    loc=(sgn * 4.80, y, 0.9), smooth=True))

    # Rows of lit windows.
    ys = [y * 0.6 - 18.0 for y in range(0, 74)]
    parts.append(rows_of_windows('WindowsA', sections, ys, [0.18, 0.38], (-1, 1), coll,
                                 MAT['window'], size=(0.05, 0.22, 0.05)))
    # Long dark panel seams along the flanks (short segments follow the hull).
    seams = []
    height_profile = [(s[0], s[2]) for s in sections]
    for sgn in (-1, 1):
        for frac in (-0.45, 0.07, 0.55):
            for y in [v * 1.4 - 19.0 for v in range(0, 26)]:
                w = profile_at(sections, y) * 0.995
                z = profile_at(height_profile, y) * frac
                seams.append(add_object('Seam', box_bm((0.035, 1.25, 0.05)),
                                        MAT['hull_dark'], coll, loc=(sgn * w, y, z)))
    parts.append(join(seams, 'HullSeams'))
    # Big armour plates on the flat flanks, alternating tones so the hull
    # reads as plated at cover distance.
    plates = []
    for sgn in (-1, 1):
        for i, y in enumerate((-17.5, -14.0, -10.5, -7.0, -3.5, 0.0, 3.5,
                               7.0, 10.5, 14.0)):
            w = profile_at(sections, y) * 1.004
            mat = MAT['hull_panel'] if i % 3 == 1 else MAT['hull_dark']
            plates.append(add_object('FlankPlate',
                                     box_bm((0.07, 2.8, 1.35 if i % 2 else 0.9), 0.02),
                                     mat, coll, loc=(sgn * w, y, -0.45)))
    parts.append(join(plates, 'FlankPlates'))

    # Engine block + fins.
    for sgn in (-1, 0, 1):
        x = sgn * 1.5
        parts.append(add_object('EngineBell', cylinder_bm(0.95, 1.05, 1.4, 20),
                                MAT['hull_dark'], coll, loc=(x, -24.4, 0.0),
                                rot=(math.radians(90), 0, 0), smooth=True))
        parts.append(add_object('EngineGlow', cylinder_bm(0.72, 0.72, 0.08, 20),
                                MAT['flame_blue'], coll, loc=(x, -25.13, 0.0),
                                rot=(math.radians(90), 0, 0), smooth=True))
    parts.append(add_object('SternFin', slab_bm([(0, 0), (1.2, 0), (1.2, 3.6), (0, 3.6)], 0.18),
                            MAT['hull_dark'], coll, loc=(0, -21.5, 1.2),
                            rot=(math.radians(90), 0, 0)))
    parts.append(add_object('SternFin2', slab_bm([(0, 0), (1.1, 0), (1.1, 2.2), (0, 2.2)], 0.16),
                            MAT['hull_dark'], coll, loc=(0, -16.0, -3.3),
                            rot=(math.radians(90), 0, 0)))

    # Turrets sit on the deck, whose height follows the hull taper.
    for y in (-16.0, -13.0, -8.0, -5.0, -2.0, 6.0, 9.5):
        parts.extend(turret('Turret', (0, y, deck_top(y) - 0.04),
                            MAT['hull_dark'], coll, scale=1.45))
    for sgn in (-1, 1):
        for y in (-11.0, 2.0):
            parts.extend(turret('Broadside', (sgn * 2.6, y, deck_top(y)),
                                MAT['hull_dark'], coll, scale=1.0))

    # Greebles: small machinery boxes along the deck and the flanks.
    greebles = []
    for _ in range(150):
        y = RNG.uniform(-12.0, 12.0)
        x = RNG.uniform(-2.0, 2.0)
        w = RNG.uniform(0.10, 0.55)
        h = RNG.uniform(0.05, 0.35)
        greebles.append(add_object('Greeble', box_bm((w, RNG.uniform(0.2, 1.2), h), 0.015),
                                   MAT['hull_dark'], coll,
                                   loc=(x, y, deck_top(y) + h / 2)))
    for _ in range(24):
        y = RNG.uniform(-10.0, 12.0)
        greebles.append(add_object('Pipe', cylinder_bm(0.05, 0.05, RNG.uniform(1.0, 4.0), 6),
                                   MAT['hull_dark'], coll,
                                   loc=(RNG.uniform(-1.8, 1.8), y, deck_top(y) + 0.07),
                                   rot=(math.radians(90), 0, 0), smooth=True))
    for _ in range(55):
        y = RNG.uniform(-20.0, 17.0)
        sgn = RNG.choice((-1, 1))
        w = profile_at(sections, y)
        z = RNG.uniform(-0.3, 0.55) * profile_at(height_profile, y)
        greebles.append(add_object('GreebleSide',
                                   box_bm((0.08, RNG.uniform(0.2, 1.0), RNG.uniform(0.1, 0.45)), 0.01),
                                   MAT['hull_dark'], coll,
                                   loc=(sgn * (w + 0.04), y, z)))
    parts.append(join(greebles, 'CruiserGreebles'))
    # Raised deck housings. The wide flat deck read as an empty ironing board.
    for i in range(16):
        y = RNG.uniform(-15.0, 12.0)
        sgn = RNG.choice((-1, 1))
        h = RNG.uniform(0.35, 1.15)
        parts.append(add_object('DeckModule',
                                box_bm((RNG.uniform(0.7, 1.5),
                                        RNG.uniform(1.0, 2.8), h), 0.05),
                                MAT['hull_panel'] if i % 3 == 0 else MAT['hull'],
                                coll, loc=(sgn * RNG.uniform(1.0, 2.4), y,
                                           deck_top(y) + h / 2),
                                uv_scale=0.22))
    for y in (-15.0, -4.0, 7.0):
        base = deck_top(y)
        parts.append(add_object('DeckCrane', box_bm((0.18, 0.18, 1.6), 0.02),
                                MAT['dark'], coll, loc=(1.9, y, base + 0.8)))
        parts.append(add_object('DeckCraneArm', box_bm((0.14, 1.5, 0.14), 0.02),
                                MAT['dark'], coll, loc=(1.9, y + 0.7, base + 1.55)))

    # Antennae / running lights.
    for y in (-18.0, -6.0, 4.0, 13.0):
        parts.append(add_object('NavLight', sphere_bm(0.09, 8, 5), MAT['engine_red'],
                                coll, loc=(4.6, y, 0.55), smooth=True))

    return parent_group('Cruiser', parts)


# ---------------------------------------------------------------------------
# Escort ships
# ---------------------------------------------------------------------------
def build_escort(name, loc, rot_z, scale, coll):
    parts = []
    sections = [(-2.4, 0.20, 0.18), (-1.6, 0.38, 0.30), (-0.2, 0.44, 0.34),
                (1.2, 0.34, 0.28), (2.3, 0.15, 0.14), (3.0, 0.02, 0.03)]
    parts.append(add_object(name + '_hull', loft_bm(sections, 10, 0.8), MAT['fighter'],
                            coll, uv_scale=0.4, smooth=True))
    for sgn in (-1, 1):
        poly = [(0.25, 0.5), (1.7, -0.75), (1.8, -1.2), (0.3, -1.3)]
        if sgn < 0:
            poly = mirror_poly(poly)
        parts.append(add_object(name + '_wing', slab_bm(poly, 0.08), MAT['fighter_blue'],
                                coll, loc=(0, 0, -0.05)))
        parts.append(add_object(name + '_fin', slab_bm([(0, 0), (1.5, 0.2), (1.4, 0.35), (0, 0.5)], 0.06),
                                MAT['fighter_blue'], coll, loc=(sgn * 0.25, -0.6, 0.1),
                                rot=(0, math.radians(80 * sgn), 0)))
    parts.append(add_object(name + '_mast', cylinder_bm(0.03, 0.015, 2.2, 6),
                            MAT['dark'], coll, loc=(0, -0.2, 0.9), smooth=True))
    parts.append(add_object(name + '_mast2', cylinder_bm(0.025, 0.012, 1.5, 6),
                            MAT['dark'], coll, loc=(0.35, -0.9, 0.7), smooth=True))
    parts.append(add_object(name + '_cockpit', sphere_bm(0.18, 10, 6), MAT['window_cool'],
                            coll, loc=(0, 0.9, 0.25), scale=(1.0, 2.0, 0.7), smooth=True))
    parts.append(add_object(name + '_engine', sphere_bm(0.13, 10, 6), MAT['engine_red'],
                            coll, loc=(0, -2.5, 0.0), smooth=True))
    return parent_group(name, parts, loc=loc, rot=(0, 0, rot_z), scale=(scale, scale, scale))


def build_escorts():
    coll = COLL['escorts']
    build_escort('EscortA', (8.0, 33.0, 10.0), math.radians(-118), 1.5, coll)
    build_escort('EscortB', (-11.0, 27.0, 15.5), math.radians(-62), 1.2, coll)
    build_escort('EscortC', (17.0, 42.0, 9.0), math.radians(-140), 0.9, coll)
    build_escort('EscortD', (-17.0, 36.0, 7.0), math.radians(-80), 0.7, coll)


# ---------------------------------------------------------------------------
# Ring gate, station, planet, rocks, star
# ---------------------------------------------------------------------------
def build_rings():
    coll = COLL['props']
    parts = []
    base = (11.0, 36.0, 6.5)
    for i, (r, tilt) in enumerate(((4.6, 76.0), (3.4, 70.0), (2.3, 64.0))):
        ob = add_object(f'Ring{i}', torus_bm(r, 0.075, 96, 8), MAT['ring'], coll,
                        loc=(base[0] + i * 0.35, base[1], base[2] + i * 0.25),
                        rot=(math.radians(tilt), math.radians(18), math.radians(-24)),
                        smooth=True)
        parts.append(ob)
    return parts


def build_station():
    coll = COLL['props']
    parts = []
    pos = (-19.0, 30.0, 6.0)
    parts.append(add_object('StationCore', cylinder_bm(0.8, 1.4, 4.5, 12),
                            MAT['hull_dark'], coll, loc=pos, smooth=True))
    # Vertical wheel: ring and spokes must lie in the same plane, the first
    # pass had a tilted ring with horizontal spokes that did not connect.
    plane_z = pos[2] + 0.6
    parts.append(add_object('StationRing', torus_bm(2.6, 0.13, 48, 7), MAT['hull_panel'],
                            coll, loc=(pos[0], pos[1], plane_z),
                            rot=(math.radians(90), 0, 0), smooth=True))
    for i in range(8):
        a = math.radians(45 * i)
        parts.append(add_object('StationSpoke', box_bm((2.6, 0.10, 0.10), 0.02),
                                MAT['hull_dark'], coll,
                                loc=(pos[0] + math.cos(a) * 1.45, pos[1],
                                     plane_z + math.sin(a) * 1.45),
                                rot=(0, -a, 0)))
    for i in range(8):
        a = math.radians(45 * i + 22)
        parts.append(add_object('StationSpike', cylinder_bm(0.08, 0.0, 1.1, 6),
                                MAT['hull_panel'], coll,
                                loc=(pos[0] + math.cos(a) * 3.2, pos[1],
                                     plane_z + math.sin(a) * 3.2),
                                rot=(0, math.radians(90) - a, 0), smooth=True))
    for i in range(6):
        h = RNG.uniform(1.2, 4.0)
        parts.append(add_object('StationSpire', cylinder_bm(0.06, 0.02, h, 6),
                                MAT['hull_panel'], coll,
                                loc=(pos[0] + RNG.uniform(-1.2, 1.2),
                                     pos[1] + RNG.uniform(-1.2, 1.2),
                                     pos[2] + 2.0 + h / 2), smooth=True))
    for i in range(10):
        parts.append(add_object('StationLight', sphere_bm(0.05, 6, 4), MAT['window_cool'],
                                coll, loc=(pos[0] + RNG.uniform(-2.0, 2.0),
                                           pos[1] + RNG.uniform(-2.0, 2.0),
                                           pos[2] + RNG.uniform(-1.0, 1.0)), smooth=True))
    return parts


def build_planet():
    coll = COLL['props']
    parts = []
    pos = (-12.0, 38.0, 0.0)
    p = add_object('Planet', sphere_bm(3.4, 48, 24), MAT['planet'], coll, loc=pos,
                   smooth=True)
    sphere_uv(p)
    parts.append(p)
    # A thin, dark dust ring. The wide grey band read as a barrel hoop and
    # the reference planet has no prominent ring system.
    parts.append(add_object('PlanetRing', annulus_bm(4.9, 5.45, 96, 0.02),
                            MAT['planet_ring'], coll, loc=pos,
                            rot=(math.radians(74), math.radians(12), 0), smooth=False))
    return parts


def build_rock(name, loc, radius, mat=None, scale=(1, 1, 1), rot=(0, 0, 0), seed=0):
    bm = sphere_bm(radius, 48, 26)
    rng = random.Random(seed)
    offset = Vector((rng.uniform(-50, 50), rng.uniform(-50, 50), rng.uniform(-50, 50)))
    for v in bm.verts:
        d = v.co.normalized()
        n = (0.55 * noise.noise(d * 1.7 + offset)
             + 0.28 * noise.noise(d * 4.3 + offset * 0.7)
             + 0.14 * noise.noise(d * 9.0 + offset * 0.3))
        v.co += d * (n * radius * 0.32)
    # Carve impact craters into the geometry: a bowl plus a raised rim, so the
    # silhouette shows impacts at cover distance, not just a painted map.
    verts = list(bm.verts)
    dirs = [v.co.normalized() for v in verts]
    cr = random.Random(seed * 977 + 13)
    for _ in range(9):
        axis = Vector((cr.uniform(-1, 1), cr.uniform(-1, 1), cr.uniform(-1, 1)))
        if axis.length < 1e-3:
            continue
        axis.normalize()
        ang = cr.uniform(0.10, 0.28)
        depth = cr.uniform(0.05, 0.11) * radius
        for v, dv in zip(verts, dirs):
            a = dv.angle(axis)
            if a > ang * 1.4:
                continue
            t = a / ang
            if t < 1.0:
                v.co -= dv * depth * (1.0 - t * t)
            else:
                v.co += dv * depth * 0.30 * (1.4 - t) / 0.4
    ob = add_object(name, bm, mat or MAT['rock'], COLL['props'], loc=loc, rot=rot,
                    scale=scale, smooth=True)
    sphere_uv(ob)
    return ob


def build_rocks():
    build_rock('CeilingRock', (15.0, 15.0, 18.0), 5.5, MAT['rock'],
               scale=(1.5, 1.1, 0.9), rot=(math.radians(15), math.radians(-20), 0), seed=1)
    build_rock('RockA', (19.0, 42.0, 11.0), 2.4, MAT['rock'], seed=2)
    build_rock('RockB', (6.0, 36.0, 16.0), 1.5, MAT['rock'], seed=3)
    build_rock('RockC', (-5.0, 45.0, 9.0), 1.2, MAT['rock_dark'], seed=4)
    build_rock('RockD', (24.0, 50.0, 6.0), 3.0, MAT['rock'], seed=5,
               scale=(1.2, 1.0, 0.9), rot=(0, 0, math.radians(30)))


def build_star():
    coll = COLL['backdrop']
    pos = (-22.0, 52.0, 27.0)
    parts = []
    parts.append(add_object('RedGiant', sphere_bm(5.0, 48, 24), MAT['star'], coll,
                            loc=pos, smooth=True))

    # Soft corona + lens streak as alpha-glow billboards. They sit IN FRONT of
    # the star sphere (the first version was buried inside it and never showed).
    glow_img = glow_texture('star_glow', 512)
    glow_mat = bpy.data.materials.new('StarCorona')
    glow_mat.use_nodes = True
    nt = glow_mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (0, 0, 0, 1)
    bsdf.inputs['Emission Strength'].default_value = 2.6
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = glow_img
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Emission Color'])
    nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
    for prop, val in (('surface_render_method', 'DITHERED'), ('blend_method', 'BLEND')):
        try:
            setattr(glow_mat, prop, val)
        except Exception:
            pass
    cam_pos = Vector((1.5, -16.0, 9.0))
    for name, size, offset, strength in (
            ('StarCorona', (26.0, 26.0), 7.0, 1.2),
            ('StarStreak', (40.0, 8.0), 5.0, 0.6)):
        mat = glow_mat.copy()
        mat.name = name + 'Mat'
        mat.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = strength
        ob = add_object(name, box_bm((size[0], size[1], 0.01)), mat, coll,
                        loc=(pos[0], pos[1] - offset, pos[2]))
        # The glow texture needs UVs in 0..1 across the billboard, otherwise
        # the image node samples one corner and the corona is invisible.
        mesh = ob.data
        uv = mesh.uv_layers.new(name='UVMap')
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                uv.data[li].uv = (co.x / size[0] + 0.5, co.y / size[1] + 0.5)
        d = cam_pos - Vector(pos)
        ob.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
        parts.append(ob)
    return parts


def build_sky():
    bm = sphere_bm(260.0, 64, 32)
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    ob = add_object('NebulaSky', bm, MAT['sky'], COLL['backdrop'], smooth=True)
    sphere_uv(ob)
    ob.visible_shadow = False
    return ob


# ---------------------------------------------------------------------------
# Beams
# ---------------------------------------------------------------------------
def build_beams():
    coll = COLL['beams']
    beams = [
        ((-22, 44, 19), (2, 6, 2), MAT['beam_yellow'], 0.045),
        ((14, 40, 12), (-12, 8, 3), MAT['beam_yellow'], 0.038),
        ((-6, 30, 8), (-17, 12, -0.5), MAT['beam_red'], 0.05),
        ((8, 30, 9), (24, 10, 6), MAT['beam_yellow'], 0.035),
        ((-20, 34, 6), (6, 14, 1.5), MAT['beam_red'], 0.042),
        ((6, 36, 8), (-4, 40, 9), MAT['beam_yellow'], 0.032),
        ((3, 34, 10), (0.5, 38.5, 12.5), MAT['beam_red'], 0.03),
    ]
    for i, (a, b, mat, r) in enumerate(beams):
        beam_object(f'Beam{i}', a, b, r, mat, coll=coll)
        # Small impact/tracer flares at both ends of every bolt.
        for k, p in enumerate((a, b)):
            add_object(f'BeamFlash{i}{k}', sphere_bm(r * 1.8, 10, 7), mat, coll,
                       loc=p, smooth=True)


# ---------------------------------------------------------------------------
# Camera + light rig
# ---------------------------------------------------------------------------
def setup_camera():
    cam_data = bpy.data.cameras.new('CoverCamera')
    cam_data.lens = 32
    cam_data.sensor_width = 36
    cam_data.clip_start = 0.05
    cam_data.clip_end = 3000.0
    # No depth of field on the cover: it turned every background star into a
    # soft bokeh disc. The model close-ups switch DOF back on.
    cam_data.dof.use_dof = False
    cam_data.dof.focus_distance = 16.0
    cam_data.dof.aperture_fstop = 11.0
    cam = bpy.data.objects.new('CoverCamera', cam_data)
    scene.collection.objects.link(cam)
    cam.location = (1.5, -16.0, 9.0)
    look_at(cam, (0.0, 12.0, 4.5))
    scene.camera = cam
    return cam


def add_area(name, loc, target, power, color, size):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = power
    data.color = color
    data.size = size
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    ob.location = loc
    look_at(ob, target)
    return ob


def setup_lights():
    sun = bpy.data.lights.new('KeySun', 'SUN')
    sun.energy = 3.4
    sun.color = (1.0, 0.93, 0.84)
    sun.angle = math.radians(8)
    ob = bpy.data.objects.new('KeySun', sun)
    scene.collection.objects.link(ob)
    ob.rotation_euler = (math.radians(52), math.radians(-8), math.radians(-38))

    add_area('FillCool', (26, -4, 16), (0, 8, 5), 7000, (0.60, 0.80, 1.0), 30)
    add_area('FillWarm', (-22, 4, 18), (0, 10, 5), 8000, (1.0, 0.86, 0.7), 32)
    add_area('Rim', (8, 32, 26), (0, 14, 9), 15000, (0.62, 0.86, 1.0), 40)
    add_area('CameraFill', (1, -20, 10), (0, 2, 1), 5500, (0.72, 0.86, 1.0), 18)
    add_area('BlueRim', (22, 8, 22), (0, 10, 6), 6000, (0.35, 0.65, 1.0), 24)

    red = bpy.data.lights.new('StarGlow', 'POINT')
    red.energy = 420000
    red.color = (1.0, 0.22, 0.10)
    red.shadow_soft_size = 8.0
    ob = bpy.data.objects.new('StarGlow', red)
    scene.collection.objects.link(ob)
    ob.location = (-17.0, 52.0, 21.0)


# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------
build_sky()
fighter = build_fighter()
fighter.rotation_euler = (0.0, 0.0, math.radians(16))
fighter.scale = (1.15, 1.15, 1.15)
cruiser = build_cruiser()
cruiser.location = (-1.5, 42.0, 13.5)
cruiser.rotation_euler = (math.radians(1.0), math.radians(-2.0), math.radians(96))
cruiser.scale = (0.92, 0.92, 0.92)

build_escorts()
build_rings()
build_station()
build_planet()
build_rocks()
build_star()
build_beams()

cam = setup_camera()
setup_lights()

# Count geometry for the report.
tris = 0
meshes = 0
for ob in bpy.data.objects:
    if ob.type == 'MESH':
        meshes += 1
        ob.data.calc_loop_triangles()
        tris += len(ob.data.loop_triangles)
print(f'[space-cover] objects={meshes} triangles={tris}')

# ---------------------------------------------------------------------------
# Render
# ---------------------------------------------------------------------------
def hide_all_but(names):
    for key, coll in COLL.items():
        coll.hide_render = key not in names


def bloom(path_in, path_out):
    """Screen a blurred bright pass over the render (EEVEE has no bloom)."""
    try:
        subprocess.run([
            'magick', path_in,
            '(', '+clone', '-colorspace', 'RGB', '-black-threshold', '62%',
            '-colorspace', 'sRGB', '-blur', '0x10', ')',
            '-compose', 'screen', '-composite',
            '(', '+clone', '-colorspace', 'RGB', '-black-threshold', '80%',
            '-colorspace', 'sRGB', '-blur', '0x34', ')',
            '-compose', 'screen', '-composite',
            path_out,
        ], check=True, capture_output=True)
    except Exception as exc:
        print('[space-cover] bloom failed:', exc)
        subprocess.run(['cp', path_in, path_out], check=False)


def render(path, res=(900, 1110), samples=None):
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.eevee.taa_render_samples = samples or (16 if QUICK else 48)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('[space-cover] wrote', path)


if not NO_RENDER:
    hide_all_but(set(COLL))
    render(os.path.join(OUT_DIR, 'cover-raw.png'))
    bloom(os.path.join(OUT_DIR, 'cover-raw.png'), os.path.join(OUT_DIR, 'cover.png'))

    # Individual model views for the 3D check.
    hide_all_but({'fighter'})
    cam.location = (7.8, -9.2, 4.2)
    look_at(cam, (0, 0.2, 0.2))
    cam.data.lens = 55
    cam.data.dof.use_dof = True
    cam.data.dof.aperture_fstop = 11.0
    render(os.path.join(OUT_DIR, 'fighter.png'), res=(800, 800))

    hide_all_but({'cruiser'})
    cam.location = (24.0, -26.0, 16.0)
    look_at(cam, (-1.5, 42.0, 13.5))
    cam.data.lens = 58
    cam.data.dof.use_dof = False
    cam.data.dof.focus_distance = 72.0
    render(os.path.join(OUT_DIR, 'cruiser.png'), res=(900, 800))

    hide_all_but(set(COLL))
    cam.location = (34.0, -34.0, 20.0)
    look_at(cam, (0.0, 22.0, 8.0))
    cam.data.lens = 42
    cam.data.dof.use_dof = False
    cam.data.dof.focus_distance = 60.0
    render(os.path.join(OUT_DIR, 'scene-wide.png'), res=(900, 900))

    # Restore the cover camera for the exported scene.
    hide_all_but(set(COLL))
    cam.location = (1.5, -16.0, 9.0)
    look_at(cam, (0.0, 12.0, 4.5))
    cam.data.lens = 32

# ---------------------------------------------------------------------------
# GLB export
# ---------------------------------------------------------------------------
def export_glb(path, roots=None):
    bpy.ops.object.select_all(action='DESELECT')
    if roots is None:
        bpy.ops.object.select_all(action='SELECT')
        active = next(o for o in bpy.data.objects if o.type == 'MESH')
    else:
        for root in roots:
            root.select_set(True)
            for child in root.children_recursive:
                child.select_set(True)
        active = roots[0]
    bpy.context.view_layer.objects.active = active
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )
    print('[space-cover] exported', path, os.path.getsize(path) // 1024, 'KB')


models_dir = os.path.join(ROOT, 'public', 'models')
os.makedirs(models_dir, exist_ok=True)
export_glb(os.path.join(models_dir, 'space-cover-fighter.glb'), [fighter])
export_glb(os.path.join(models_dir, 'space-cover-cruiser.glb'), [cruiser])

# Full diorama (skip the sky sphere in the selection so the loader can use
# its own background; the scene GLB gets the sky too for a finished look).
export_glb(os.path.join(models_dir, 'space-cover-scene.glb'), None)

print('[space-cover] done')

# ---------------------------------------------------------------------------
# Debug projection (only with --debug-views)
# ---------------------------------------------------------------------------
if '--debug-views' in argv:
    from bpy_extras.object_utils import world_to_camera_view
    for name in ('RedGiant', 'NebulaSky', 'Planet', 'Ring0', 'CruiserHull',
                 'Fighter', 'CeilingRock', 'WindowsA'):
        ob = bpy.data.objects.get(name)
        if not ob:
            print('[debug] missing', name)
            continue
        co = world_to_camera_view(scene, cam, ob.matrix_world.translation)
        print(f'[debug] {name}: world={tuple(round(v,1) for v in ob.matrix_world.translation)} '
              f'ndc=({co.x:.2f},{co.y:.2f},{co.z:.1f}) hide_render={ob.hide_render} '
              f'hide_viewport={ob.hide_viewport}')
    for k, c in COLL.items():
        print('[debug] coll', k, 'hide_render', c.hide_render)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    print('[debug] mesh visible count', sum(1 for o in meshes if not o.hide_render))
