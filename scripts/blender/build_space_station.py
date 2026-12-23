"""build_space_station.py — huge orbital station 'Kestrel Deep' (v0.92 visual pass).

An Elite-style station that dwarfs the classic Coriolis: a ~2.5 km industrial
dock whose hangar bay echoes the Alien 4 (USM Auriga) look — old riveted
steel, deep rib frames, layered armour plates, catwalks, hazard stripes,
sodium work lights, chasing running lights and red/green position lights.

Real-world scale used by the game: 1 world unit ~ 2 m. The player ship is
6 u (~12 m) long. The station is ~1270 u (~2.5 km) long, its habitat ring
664 u across, and the hangar mouth is 112 x 72 u — a capital-ship bay.

Builder modules (scripts/blender/station/):
  kit.py        textures, materials, placement helpers, hull signs
  dims.py       shared dimensions
  hangar_ext.py mouth portal, armour, roof, flanks, cargo pods
  hangar_bay.py hangar bay interior (ribs, pad, catwalks, crane, blast door)
  spine.py      neck, truss, cargo band, hub sleeve, tanks, reactor, tail
  ring.py       rotating habitat ring (children of the HabitatRing node)

Blender layout (Z up, station axis = +Y, mouth faces -Y):
  y = 0 .. 310     hangar block (mouth at y = 0)
  y = 310 .. 1270  spine, habitat hub (ring at y = 660), tanks, reactor, tail
glTF export maps Blender +Y to three.js -Z, so in game the station extends
along -Z from its group origin (the mouth).

Run:
  blender --background --python scripts/blender/build_space_station.py
  blender --background --python scripts/blender/build_space_station.py -- --no-render
  blender --background --python scripts/blender/build_space_station.py -- --quick
"""

import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)

from lib.hardsurface import join, look_at, reset_scene  # noqa: E402
from station import kit  # noqa: E402
from station import hangar_ext, hangar_bay, spine, ring  # noqa: E402
from station.dims import RING_Y, RING_R  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
QUICK = '--quick' in argv
NO_RENDER = '--no-render' in argv

ART_DIR = os.path.join(ROOT, 'artifacts', 'space-station')
os.makedirs(ART_DIR, exist_ok=True)
OUT_GLB = os.path.join(ROOT, 'public', 'models', 'space-station.glb')

# ---------------------------------------------------------------------------
# Scene, textures, geometry
# ---------------------------------------------------------------------------
scene = reset_scene()
COLL = bpy.data.collections.new('Station')
scene.collection.children.link(COLL)
kit.setup(scene, COLL)

print('[station] building geometry ...')
hangar_ext.build_portal()
hangar_ext.build_block_shell()
hangar_ext.build_roof()
hangar_ext.build_cargo_pods()
hangar_bay.build_bay()
spine.build_spine()
ring.build_ring()

# ---- Rotating ring node ----------------------------------------------------
ring_empty = bpy.data.objects.new('HabitatRing', None)
ring_empty.empty_display_type = 'ARROWS'
ring_empty.empty_display_size = 40.0
scene.collection.objects.link(ring_empty)
ring_empty.location = (0, RING_Y, 0)
_ = RING_R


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


static_objs = finalize_bucket(kit.STATIC, 'ST')
ring_objs = finalize_bucket(kit.RING, 'RING', parent=ring_empty)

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
        scene.eevee.taa_render_samples = 16 if QUICK else 40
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
    scene.view_settings.exposure = 0.85

    world = bpy.data.worlds.new('StationSpace')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.016, 0.021, 0.042, 1.0)
    bg.inputs['Strength'].default_value = 1.25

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

    def add_point(name, loc, energy, color, radius=3.0):
        data = bpy.data.lights.new(name, 'POINT')
        data.energy = energy
        data.color = color
        data.shadow_soft_size = radius
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        ob.location = loc
        temp.append(ob)
        return ob

    # Key light = the game sun direction (three (0.45, 0.15, -0.7) -> Blender (0.45, 0.7, 0.15)).
    add_sun('KeySun', (-0.45, -0.7, -0.15), 5.5, (1.0, 0.95, 0.88))
    # Cool fill from the viewer side (stand-in for the game's hemisphere fill).
    add_sun('FillSun', (0.5, 0.8, -0.3), 1.9, (0.62, 0.75, 1.0))
    # Warm bounce from the bay.
    add_sun('WarmBounce', (0.05, 0.85, 0.25), 0.7, (1.0, 0.62, 0.36))
    # Practical lights inside the bay (preview only, not exported).
    add_point('BayLightA', (0.0, 46.0, 8.0), 90000.0, (1.0, 0.74, 0.48), 6.0)
    add_point('BayLightB', (0.0, 104.0, 10.0), 120000.0, (1.0, 0.76, 0.50), 6.0)
    add_point('BayLightC', (0.0, 152.0, 8.0), 80000.0, (1.0, 0.72, 0.46), 6.0)
    add_point('PortalSpill', (0.0, -34.0, 2.0), 60000.0, (1.0, 0.78, 0.55), 5.0)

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
    render_shot(cam, 'station-hero.png', (-330, -470, 150), (0, 250, 10), 30)
    render_shot(cam, 'station-mouth.png', (105, -205, 24), (-4, 90, -4), 24)
    render_shot(cam, 'station-mouth-front.png', (16, -268, 6), (0, 95, -2), 32)
    render_shot(cam, 'station-bay-inside.png', (0, 48, -6), (0, 150, -6), 15)
    render_shot(cam, 'station-overview.png', (-900, -640, 470), (0, 520, 0), 36)
    render_shot(cam, 'station-ring.png', (700, 330, 250), (0, 640, 0), 40)
    render_shot(cam, 'station-tail.png', (360, 950, 210), (0, 1150, 0), 32)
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
    bpy.ops.export_scene.gltf(export_image_format='WEBP', export_image_quality=78, **export_kwargs)
    print('[station] exported GLB with WebP textures')
except TypeError as exc:
    print('[station] WebP option unavailable, falling back to AUTO:', exc)
    bpy.ops.export_scene.gltf(**export_kwargs)

size_mb = os.path.getsize(OUT_GLB) / (1024 * 1024)
print(f'[station] wrote {OUT_GLB} ({size_mb:.2f} MB)')
