#!/usr/bin/env python
"""
Build the two pirate ship variants from the player's Skyfighter GLB.

The player ship (public/models/skyfighter.glb) is a single baked PBR mesh
(orange + charcoal panels). The pirates are the SAME hull family in different
faction colours, built here so the look is reproducible and the shipped GLBs
stay small:

  pirate-raider  — Crimson Raider: blood-red paint, blackened steel, a
                   slightly squatter / wider stance.
  pirate-vulture — Violet Marauder: violet paint, violet-steel trim, a
                   slightly longer / taller silhouette.

What the script does per variant:
  1. imports skyfighter.glb (unchanged geometry, one mesh + one material),
  2. recolours the baked BaseColor map in HSV space:
       - every saturated "paint" pixel is hue-shifted to the faction colour,
       - neutral / steel pixels are tinted + darkened to match the faction,
       - black background / cavity pixels stay black,
  3. scales the mesh vertices per variant (different proportions),
  4. downsizes both baked maps 2048 -> 1024 px and exports one GLB with
     WebP-embedded textures (same compression as the asteroid library;
     three r160 reads EXT_texture_webp natively),
  5. re-imports the exported GLB to verify geometry + maps.

Runtime consumer: src/main.js (loadShipModel) + src/systems/showcase.js.

Run (Blender 5.x on PATH):
  blender -b --python scripts/blender/build_pirate_ships.py -- \
    --src public/models/skyfighter.glb --out public/models --preview
"""

import argparse
import os
import sys

import bpy
import numpy as np


TEXTURE_SIZE = 1024

VARIANTS = [
    {
        "id": "pirate-raider",
        "label": "Crimson Raider",
        # HSV faction target for saturated paint pixels.
        "hue": 0.992,        # ~357 deg crimson
        "sat": 1.05,
        "val": 0.82,
        # Neutral steel pixels: tint RGB + darken.
        "steelTint": (0.94, 0.64, 0.64),
        "steelDarken": 0.76,
        # Blender axes after import: X length, Y width, Z height.
        "scale": (0.97, 1.06, 0.94),
        "accent": "#8c1018",
    },
    {
        "id": "pirate-vulture",
        "label": "Violet Marauder",
        "hue": 0.770,        # ~277 deg violet
        "sat": 0.96,
        "val": 0.74,
        "steelTint": (0.72, 0.62, 0.94),
        "steelDarken": 0.82,
        "scale": (1.10, 0.92, 1.05),
        "accent": "#4a1e8a",
    },
]


def script_args():
    argv = sys.argv
    needle = os.path.basename(__file__)
    for i, a in enumerate(argv):
        if a.endswith(needle):
            rest = argv[i + 1:]
            return rest[1:] if rest and rest[0] == "--" else rest
    return argv[1:]


# ---------------------------------------------------------------------------
# Vectorised RGB <-> HSV (input/output: H in [0,1), S in [0,1], V in [0,1])
# ---------------------------------------------------------------------------
def rgb_to_hsv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    delta = maxc - minc
    v = maxc
    s = np.where(maxc > 1e-6, delta / np.maximum(maxc, 1e-6), 0.0)
    rc = np.where(delta > 1e-6, (maxc - r) / np.maximum(delta, 1e-6), 0.0)
    gc = np.where(delta > 1e-6, (maxc - g) / np.maximum(delta, 1e-6), 0.0)
    bc = np.where(delta > 1e-6, (maxc - b) / np.maximum(delta, 1e-6), 0.0)
    h = np.zeros_like(maxc)
    mask_r = (maxc == r) & (delta > 1e-6)
    mask_g = (maxc == g) & (delta > 1e-6)
    mask_b = (maxc == b) & (delta > 1e-6)
    h = np.where(mask_r, bc - gc, h)
    h = np.where(mask_g, 2.0 + rc - bc, h)
    h = np.where(mask_b, 4.0 + gc - rc, h)
    h = np.mod(h / 6.0, 1.0)
    return h, np.clip(s, 0.0, 1.0), np.clip(v, 0.0, 1.0)


def hsv_to_rgb(h, s, v):
    h = np.mod(h, 1.0) * 6.0
    i = np.floor(h).astype(np.int32)
    f = h - i
    p = v * (1.0 - s)
    q = v * (1.0 - s * f)
    t = v * (1.0 - s * (1.0 - f))
    i = i % 6
    r = np.choose(i, [v, q, p, p, t, v])
    g = np.choose(i, [t, v, v, q, p, p])
    b = np.choose(i, [p, p, t, v, v, q])
    return np.stack([r, g, b], axis=-1)


def recolor_pixels(px, variant):
    """px: (h, w, 4) float32. Returns recoloured copy."""
    out = px.copy()
    rgb = px[..., :3]
    h, s, v = rgb_to_hsv(rgb)

    # "Paint" = saturated, not-black pixels. Everything else with brightness
    # is metal/steel trim. Very dark pixels (cavities / empty UV background)
    # stay untouched.
    paint = (s > 0.14) & (v > 0.03)
    steel = (s <= 0.14) & (v > 0.03)

    # Paint: hue-shift into the faction colour, keep the original hue's small
    # variation so panel details do not flatten. Boost saturation lightly and
    # darken the value for a menacing, non-toy look.
    new_h = np.mod(variant["hue"] + (h - 0.06) * 0.10, 1.0)
    new_s = np.clip(s * variant["sat"], 0.0, 1.0)
    new_v = np.clip(np.power(np.clip(v, 0.0, 1.0), 1.08) * variant["val"], 0.0, 1.0)
    paint_rgb = hsv_to_rgb(new_h, new_s, new_v)

    # Steel: multiply by the faction tint and darken.
    tint = np.array(variant["steelTint"], dtype=np.float32)
    steel_rgb = np.clip(rgb * tint * variant["steelDarken"], 0.0, 1.0)

    out_rgb = np.where(paint[..., None], paint_rgb, np.where(steel[..., None], steel_rgb, rgb))
    out[..., :3] = out_rgb
    return out


def find_images(obj):
    base = None
    mr = None
    for mat in obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        for node in mat.node_tree.nodes:
            if node.type != "TEX_IMAGE" or not node.image:
                continue
            name = (node.image.name + " " + node.image.colorspace_settings.name).lower()
            if "metal" in name or "rough" in name or node.image.colorspace_settings.name == "Non-Color":
                mr = node.image
            else:
                base = node.image
    return base, mr


def import_source(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise SystemExit(f"no mesh in {path}")
    return meshes[0]


def build_variant(src_path, out_dir, variant, preview):
    obj = import_source(src_path)
    base_img, mr_img = find_images(obj)
    if base_img is None:
        raise SystemExit("skyfighter.glb: no BaseColor image found")

    # --- 1. recolour the base colour map on its original 2048 buffer ---
    w, h = base_img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    base_img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    orig = px.copy()
    px = recolor_pixels(px, variant)
    base_img.pixels.foreach_set(px.reshape(-1))
    base_img.update()

    # Report the paint mask share once (sanity: we did hit the hull paint).
    _, s0, v0 = rgb_to_hsv(orig[..., :3])
    paint_share = float(((s0 > 0.14) & (v0 > 0.03)).sum()) / (w * h)
    print(f"  {variant['id']}: {w}x{h} base map, paint px {paint_share * 100:.1f}%")

    # --- 2. downsize both maps (12 MB GLB -> ~1 MB) ---
    for img in (base_img, mr_img):
        if img is None:
            continue
        if img.size[0] > TEXTURE_SIZE:
            img.scale(TEXTURE_SIZE, TEXTURE_SIZE)
        img.pack()

    # --- 3. per-variant proportions ---
    sx, sy, sz = variant["scale"]
    for vert in obj.data.vertices:
        vert.co.x *= sx
        vert.co.y *= sy
        vert.co.z *= sz
    obj.data.update()
    obj.name = variant["id"]

    # Make sure the material keeps its original name convention.
    for i, mat in enumerate(obj.data.materials):
        if mat:
            mat.name = f"mat_{variant['id']}"

    # --- 4. export GLB (WebP embedded, same settings as asteroid library) ---
    out_path = os.path.join(out_dir, f"{variant['id']}.glb")
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_image_webp_fallback=False,
        export_yup=True,
    )
    size = os.path.getsize(out_path)
    print(f"  -> {out_path} ({size / 1024:.0f} KB)")

    # --- 5. verify the shipped GLB by re-importing it ---
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=out_path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    tris = sum(len(o.data.polygons) for o in meshes)
    imgs = [(im.name, tuple(im.size)) for im in bpy.data.images if im.size[0] > 0]
    print(f"  VERIFY {variant['id']}: {len(meshes)} mesh(es), {tris} tris, images={imgs}")

    if preview:
        render_preview(out_dir, variant, preview)
    return out_path


def render_preview(out_dir, variant, preview_dir):
    """Quick EEVEE 3/4 render of the exported GLB for visual review."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(out_dir, f"{variant['id']}.glb"))
    import mathutils
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new("cam")
    cam_data.lens = 55
    cam = bpy.data.objects.new("cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    loc = (2.9, -3.0, 2.0)
    cam.location = loc
    cam.rotation_mode = "QUATERNION"
    cam.rotation_quaternion = (-mathutils.Vector(loc)).to_track_quat("-Z", "Y")
    sun_data = bpy.data.lights.new("sun", type="SUN")
    sun_data.energy = 4.0
    sun = bpy.data.objects.new("sun", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_mode = "QUATERNION"
    sun.rotation_quaternion = (-mathutils.Vector((2.0, -3.0, 4.0))).to_track_quat("-Z", "Y")
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.04, 0.045, 0.06, 1)
    scene.world = world
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else "BLENDER_EEVEE"
    scene.render.resolution_x = 800
    scene.render.resolution_y = 620
    os.makedirs(preview_dir, exist_ok=True)
    scene.render.filepath = os.path.join(preview_dir, f"{variant['id']}.png")
    bpy.ops.render.render(write_still=True)
    print(f"  PREVIEW {scene.render.filepath}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="public/models/skyfighter.glb")
    ap.add_argument("--out", default="public/models")
    ap.add_argument("--only", default="", help="comma list of variant ids")
    ap.add_argument("--preview", default="", help="optional directory for preview renders")
    args = ap.parse_args(script_args())
    os.makedirs(args.out, exist_ok=True)
    only = {s for s in args.only.split(",") if s}
    for variant in VARIANTS:
        if only and variant["id"] not in only:
            continue
        print(f"\n=== {variant['id']} ({variant['label']})")
        build_variant(args.src, args.out, variant, args.preview)


if __name__ == "__main__":
    main()
