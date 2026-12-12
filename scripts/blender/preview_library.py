import bpy, mathutils, sys, os

path = sys.argv[sys.argv.index("--") + 1]
out = sys.argv[sys.argv.index("--") + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=path)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
# keep the finest tier of each variant, arrange them in a row
finest = {}
for o in meshes:
    if not o.name.startswith("a_"):
        continue
    lvl = int(o.name.rsplit("_l", 1)[1])
    var = int(o.name.rsplit("_v", 1)[1].split("_")[0])
    finest[var] = max(finest.get(var, -1), lvl)
keep = []
for o in meshes:
    if not o.name.startswith("a_"):
        o.hide_render = True
        continue
    lvl = int(o.name.rsplit("_l", 1)[1])
    var = int(o.name.rsplit("_v", 1)[1].split("_")[0])
    if lvl == finest[var]:
        keep.append((var, o))
    else:
        o.hide_render = True
for var, o in keep:
    o.location.x = (var - 1) * 2.6
    for p in o.data.polygons:
        p.use_smooth = True

scene = bpy.context.scene
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 50
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
cam.location = (0, -10.5, 2.4)
cam.rotation_mode = 'QUATERNION'
cam.rotation_quaternion = (mathutils.Vector((0, 10.5, -2.4))).to_track_quat('-Z', 'Y')
scene.camera = cam
light_data = bpy.data.lights.new("sun", type='SUN')
light_data.energy = 3.2
light = bpy.data.objects.new("sun", light_data)
scene.collection.objects.link(light)
light.location = (2.5, -3.0, 4.0)
light.rotation_mode = 'QUATERNION'
light.rotation_quaternion = (-mathutils.Vector(light.location)).to_track_quat('-Z', 'Y')
world = bpy.data.worlds.new("W")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.03, 0.035, 0.05, 1)
scene.world = world
scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x = 900
scene.render.resolution_y = 340
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
print("PREVIEW", out)
