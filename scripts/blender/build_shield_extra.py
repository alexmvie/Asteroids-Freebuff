#!/usr/bin/env python
"""
v0.3 -- Shield-Extra (power-up) for the Freebuff Asteroids game.

v0.3 (user: "noch immer hässlich, schau pinterest/ähnliches für inspiration
durch"). Researched current game art via Pinterest idea streams, Sketchfab
and ArtStation (2024-2025): modern energy shields are either

  A) HOLO FORCEFIELD DOMES -- transparent sphere, glowing hex panel lines
     (Voronoi "distance to edge"), Fresnel rim, bright energy core inside,
     thin tilted containment ring, dark hex emitter base (Halo overshield /
     Overwatch bubble / Apex / Starfield look), or

  B) FACETED CRYSTAL SHARDS -- flat-shaded gem with glowing inner core in
     a slim dark hex cradle (Hades / Deep Rock / Vampire Survivors gems).

Both concepts are built SIDE BY SIDE in one scene so the artist can pick.
Y-symmetric-ish so the in-game Y spin never makes them vanish edge-on.

Game constants (locked):
  - Longest bbox axis ~3.0 units == POWERUP_GLB_TARGET_SIZE in
    src/entities/powerup.js (loader normalizes to exactly 3.0).
  - Mint #6effa8 = POWERUP_TYPE_VARIANTS.shield color.
  - The game has NO bloom (src/scene/lighting-constants.js fakes sun glow
    with a corona sphere) and uses ACESFilmicToneMapping -- so the pickups
    must read from raw emissive + Fresnel rim, not post FX.

Blender 5.x notes (learned in v0.2):
  - Principled BSDF has NO Emission input -> emission via Mix Shader.
  - ShaderNodeTexGrid does not exist -> Voronoi for the hex grid.
  - Scene view_transform must be 'Filmic' for previews (AgX kills the mint).

Staged functions (driven live via blender-mcp execute_blender_code):
  exec(open("<repo>/scripts/blender/build_shield_extra.py").read())
  build_pad_shield()        # step 1: holo teleport pad
  setup_concept_materials() # step 2: all materials + assignment
  setup_concept_preview()   # step 3: camera + product lights + Filmic
  restore_collections()     # un-hide everything after preview renders

  main() -- headless fallback: builds everything.
"""

import math

import bmesh
import bpy
import mathutils

COLLECTION_NAME = "ShieldExtra"
HOLO_POS = (-3.2, 0.0, 12.0)   # concept A (legacy, unused)
GEM_POS = (3.2, 0.0, 12.0)     # concept B (legacy, unused)
PAD_POS = (0.0, 0.0, 12.0)     # v0.3.5 holo teleport pad (current)

# --- geometry ---------------------------------------------------------
BASE_R = 1.05
BASE_H = 0.18
HOLO_DOME_R = 1.30
HOLO_CORE_R = 0.30
HOLO_RING_R = 1.50
HOLO_RING_TUBE = 0.035
HOLO_RING_TILT = 25.0          # deg, gyroscope band around the dome
GEM_BASE_R = 1.17
GEM_BASE_H = 0.16
HALO_R = 2.00
HALO_H = 0.02
PAD_BASE_R = 1.55
PAD_BASE_H = 0.16
PAD_RING_OUT = 1.28
PAD_RING_IN = 0.52
PAD_DASH_R = 1.02
PAD_ARC_R = 0.76

# --- materials --------------------------------------------------------
MINT = (0.431, 1.0, 0.659, 1.0)      # 0x6effa8
MINT_BRIGHT = (0.72, 1.0, 0.82, 1.0) # highlight-tinted mint for rims
MINT_DEEP = (0.28, 0.85, 0.52, 1.0)  # saturated deep mint (soft glow)
FRAME_COLOR = (0.07, 0.075, 0.09, 1.0)  # dark charcoal metal -- v0.3.5: the pad platform must stay DARK so the glow rings pop (a big flat disc catches all the key light)


def _collection():
    col = bpy.data.collections.get(COLLECTION_NAME)
    if col is None:
        col = bpy.data.collections.new(COLLECTION_NAME)
        bpy.context.scene.collection.children.link(col)
    return col


def _preserve_selection(fn):
    active = bpy.context.view_layer.objects.active
    selected = [o for o in bpy.context.selected_objects]
    try:
        return fn()
    finally:
        bpy.ops.object.select_all(action="DESELECT")
        for o in selected:
            try:
                o.select_set(True)
            except Exception:
                pass
        if active is not None:
            bpy.context.view_layer.objects.active = active


def _link(obj):
    col = _collection()
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def _remove_old():
    """Drop every object/mesh this script ever created (v0.1-v0.3)."""
    for o in list(bpy.data.objects):
        if o.name.startswith("Shield") or o.name in (
                "ShieldCam", "ShieldKey", "ShieldRim", "ShieldFill"):
            bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes):
        if m.name.startswith("Shield") and m.users == 0:
            bpy.data.meshes.remove(m)


def _flip_if_inward(obj):
    """Flip the mesh if most faces point toward the mesh centroid. Uses the
    centroid (not the world origin) so it is correct for meshes built at
    absolute world coords too (v0.3.1 lesson: the gem shard was built at
    absolute coords and got mis-flipped)."""
    me = obj.data
    if not me.vertices:
        return
    center = mathutils.Vector((0.0, 0.0, 0.0))
    for v in me.vertices:
        center += v.co
    center /= len(me.vertices)
    outward = 0
    for p in me.polygons:
        n = p.normal
        c = p.center
        if n.dot(c - center) > 0:
            outward += 1
    if outward < len(me.polygons) / 2:
        me.flip_normals()
    me.update()


def _hex_prism(name, radius, height, y_center, rim_weight, corner_weight):
    """Hex prism along Y (flat faces in XZ) with per-edge bevel weights.
    Returns the object (unbeveled) ready for the Bevel modifier."""
    bm = bmesh.new()
    y0, y1 = y_center - height / 2, y_center + height / 2
    ring0, ring1 = [], []
    for i in range(6):
        a = math.radians(60 * i + 30)  # flat side up
        ring0.append(bm.verts.new((radius * math.cos(a), y0, radius * math.sin(a))))
        ring1.append(bm.verts.new((radius * math.cos(a), y1, radius * math.sin(a))))
    for i in range(6):
        bm.faces.new((ring0[i], ring1[i], ring1[(i + 1) % 6], ring0[(i + 1) % 6]))
    bm.faces.new(ring0)
    bm.faces.new(ring1)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    bm.edges.layers.float.new("bevel_weight_edge")
    wl = bm.edges.layers.float["bevel_weight_edge"]
    for e in bm.edges:
        v0, v1 = e.verts
        is_rim = (abs(v0.co.y - y0) < 1e-4 and abs(v1.co.y - y0) < 1e-4) or \
                 (abs(v0.co.y - y1) < 1e-4 and abs(v1.co.y - y1) < 1e-4)
        e[wl] = rim_weight if is_rim else corner_weight

    me = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    _link(obj)
    _flip_if_inward(obj)
    bpy.ops.object.shade_smooth()
    return obj


def _apply_bevel(obj, width, segments=3):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bev = obj.modifiers.new("Bevel", "BEVEL")
    bev.width = width
    bev.segments = segments
    bev.limit_method = "WEIGHT"
    bev.profile = 0.7
    bpy.ops.object.modifier_apply(modifier="Bevel")


def _repos(obj, pos):
    obj.location = pos


def _sphere(name, radius, pos, segments=48, rings=24):
    bpy.ops.mesh.primitive_uv_sphere_add(
        radius=radius, segments=segments, ring_count=rings,
        location=pos)
    obj = bpy.context.object
    obj.name = name
    _link(obj)
    bpy.ops.object.shade_smooth()
    return obj


def _cylinder(name, radius, depth, pos, vertices=16, rot=(0.0, 0.0, 0.0)):
    bpy.ops.mesh.primitive_cylinder_add(
        radius=radius, depth=depth, vertices=vertices, location=pos)
    obj = bpy.context.object
    obj.name = name
    _link(obj)
    if rot != (0.0, 0.0, 0.0):
        obj.rotation_euler = rot
    bpy.ops.object.shade_smooth()
    return obj


STAND_UP = (math.radians(-90), 0.0, 0.0)  # default cylinder axis is Z;
# the pad lies in the XZ plane, so pad cylinders must stand along Y.
# MINUS 90 deg: a +90 rotation maps the top cap normal (0,0,1) to -Y
# (pad inside-out), -90 maps it to +Y -- the pad's visible top must face
# +Y, toward the camera (v0.3.5 bug: base/pool/core/beam/dashes were
# left along Z, and the camera stood BELOW the pad at y=-6.5, so the
# render showed the occluding underside of the platform).


def _chamfer(obj, width=0.03, segments=3):
    """Bevel the sharp edges (angle limit) -- the modern machined look."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bev = obj.modifiers.new("Bevel", "BEVEL")
    bev.width = width
    bev.segments = segments
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(35)
    bev.profile = 0.5
    bpy.ops.object.modifier_apply(modifier="Bevel")
    return obj


def _flat_ring(name, major_r, minor_r, y, tilt=0.0, major_segments=64):
    """Flat (XZ) torus ring for the pad -- the holographic circle rings."""
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r, minor_radius=minor_r,
        major_segments=major_segments, minor_segments=12,
        location=(PAD_POS[0], y, PAD_POS[2]))
    obj = bpy.context.object
    obj.name = name
    _link(obj)
    # -90 deg so the ring's top (+Z on the default XY torus) faces +Y.
    obj.rotation_euler = (math.radians(-(90 + tilt)), 0.0, 0.0)
    bpy.ops.object.shade_smooth()
    return obj


# --- concept A: holographic forcefield dome ---------------------------

def build_holo_shield():
    """Step 1 -- concept A (left): dark hex emitter base + transparent
    dome + inner energy core + tilted containment ring + ground glow."""
    def fn():
        bpy.ops.object.select_all(action="DESELECT")
        bx, by, bz = HOLO_POS

        # Hex emitter base (dark metal plinth).
        base = _hex_prism("ShieldHoloBase", BASE_R, BASE_H, BASE_H / 2,
                          rim_weight=1.0, corner_weight=0.4)
        _repos(base, HOLO_POS)
        _apply_bevel(base, 0.06, segments=4)

        # 6 emitter nubs on the base rim (tech detail).
        for i in range(6):
            a = math.radians(60 * i + 30)
            _cylinder(
                f"ShieldHoloNub{i}", 0.035, 0.06,
                (bx + 0.88 * math.cos(a), by + BASE_H + 0.03,
                 bz + 0.88 * math.sin(a)), vertices=10)

        # Transparent forcefield dome (bubble) sitting on the base.
        dome = _sphere("ShieldHoloDome", HOLO_DOME_R,
                       (bx, by + 0.55, bz))
        dome.scale = (1.0, 0.92, 1.0)  # slight squish reads "shield bubble"

        # Bright energy core inside the bubble (the light source).
        _sphere("ShieldHoloCore", HOLO_CORE_R, (bx, by + 0.5, bz),
                segments=32, rings=16)

        # Thin tilted containment ring (gyroscope band around the dome).
        bpy.ops.mesh.primitive_torus_add(
            major_radius=HOLO_RING_R, minor_radius=HOLO_RING_TUBE,
            major_segments=6, minor_segments=16,
            location=(bx, by + 0.95, bz))
        ring = bpy.context.object
        ring.name = "ShieldHoloRing"
        _link(ring)
        ring.rotation_euler = (math.radians(HOLO_RING_TILT), 0.0, 0.0)
        bpy.ops.object.shade_smooth()

        # Soft ground glow pool (echoes the game's halo ring).
        halo = _cylinder("ShieldHoloHalo", HALO_R, HALO_H,
                         (bx, by - 0.01, bz), vertices=48)
        halo.scale = (1.0, 1.0, 1.0)

        bpy.ops.object.select_all(action="DESELECT")
        print(f"holo dome: {len(dome.data.vertices)} dome verts")
        return {"parts": [base.name, dome.name, ring.name]}
    return _preserve_selection(fn)


# --- v0.4: holographic HUD ring system -------------------------------
# The user's Unity reference (paste-1786394237144-50238.png) shows
# HOLOGRAPHIC RING SYSTEMS -- vertical nested target rings, crosshair,
# segmented arc bars, dashed rings, dotted particle rings and rising
# beams/sparks from a core -- NOT a flat saucer. v0.4 rebuilds the pad
# as that: a vertical ring stack (XY plane, facing the camera) with
# crosshair + arcs + dashes + dots + core + beams, a tilted gyro band,
# a horizontal base ring, all floating over a small dark emitter
# pedestal + ground-glow halo. The whole stack leans ~20 deg toward the
# camera (render) and spins around Y in game (multiple ring planes, so
# it never goes edge-on). All primitives + emission materials (proven).

RIG = (0.0, 1.5, 12.0)        # ring-system center
RIG_TILT = -20.0              # lean top toward the camera (deg, about X)


def _vring(name, major_r, minor_r, pos, rot=(0.0, 0.0, 0.0),
           major_segments=64):
    """Vertical ring: default torus in the XY plane (faces +Z), plus an
    optional extra rotation -- the HUD target rings from the reference."""
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r, minor_radius=minor_r,
        major_segments=major_segments, minor_segments=12,
        location=pos)
    obj = bpy.context.object
    obj.name = name
    _link(obj)
    if rot != (0.0, 0.0, 0.0):
        obj.rotation_euler = rot
    bpy.ops.object.shade_smooth()
    return obj


def build_pad_shield():
    """Step 1 -- v0.4 holographic HUD ring system (see module docstring)."""
    def fn():
        bpy.ops.object.select_all(action="DESELECT")
        cx, cy, cz = RIG

        # 0. ground anchor: small dark emitter pedestal + pool + halo.
        ped = _cylinder("ShieldPadPedestal", 0.55, 0.14,
                        (cx, 0.07, cz), vertices=24, rot=STAND_UP)
        _chamfer(ped, 0.02, 2)
        _cylinder("ShieldPadPool", 0.5, 0.02,
                  (cx, 0.145, cz), vertices=24, rot=STAND_UP)
        _flat_ring("ShieldPadHalo", 1.0, 0.025, 0.02)  # ground glow ring

        # 1. main vertical ring stack (XY plane, faces the camera).
        _vring("ShieldPadRingA", 1.32, 0.035, RIG)     # outer target
        _vring("ShieldPadRingB", 0.60, 0.03, RIG)      # mid target
        _vring("ShieldPadRingC", 0.28, 0.02, RIG)      # crosshair ring

        # 2. dashed ring: 12 tangential dashes on r=1.12.
        for i in range(12):
            a = math.radians(30 * i)
            _cylinder(
                f"ShieldPadDash{i}", 0.028, 0.16,
                (cx + 1.12 * math.cos(a), cy + 1.12 * math.sin(a), cz),
                vertices=6,
                rot=(0.0, math.radians(-90), a + math.radians(90)))

        # 3. segmented arc bars: 3 x ~100 deg, chains of spheres on r=0.85.
        for s in range(3):
            a0 = math.radians(120 * s + 10)
            for k in range(6):
                a = a0 + math.radians(100 * k / 5)
                _sphere(f"ShieldPadArc{s}{k}", 0.05,
                        (cx + 0.85 * math.cos(a), cy + 0.85 * math.sin(a),
                         cz),
                        segments=12, rings=8)

        # 4. dotted particle ring: 20 small spheres on r=1.5.
        for i in range(20):
            a = math.radians(18 * i)
            _sphere(f"ShieldPadDot{i}", 0.028,
                    (cx + 1.5 * math.cos(a), cy + 1.5 * math.sin(a), cz),
                    segments=8, rings=5)

        # 5. crosshair lines through the center (white accents).
        _cylinder("ShieldPadCrossH", 0.022, 1.1, RIG, vertices=6,
                  rot=(0.0, math.radians(-90), 0.0))   # along X
        _cylinder("ShieldPadCrossV", 0.022, 1.1, RIG, vertices=6,
                  rot=STAND_UP)                         # along Y

        # 6. core orb.
        _sphere("ShieldPadCore", 0.16, RIG, segments=24, rings=12)

        # 7. rising beams + sparks (translucent, slightly fanned).
        _cylinder("ShieldPadBeam0", 0.03, 1.0, (cx, cy + 0.62, cz),
                  vertices=8, rot=STAND_UP)
        _cylinder("ShieldPadBeam1", 0.022, 0.8, (cx, cy + 0.55, cz),
                  vertices=8, rot=(math.radians(-80), 0.0, 0.0))
        _cylinder("ShieldPadBeam2", 0.022, 0.8, (cx, cy + 0.55, cz),
                  vertices=8, rot=(math.radians(-100), 0.0, 0.0))
        for i in range(6):
            a = math.radians(60 * i)
            _sphere(f"ShieldPadSpark{i}", 0.03,
                    (cx + 0.9 * math.cos(a), cy + 1.15, cz),
                    segments=8, rings=5)

        # 8. gyroscope depth: tilted band + horizontal base ring.
        _vring("ShieldPadRingTilt", 1.05, 0.025, RIG,
               rot=(math.radians(45), 0.0, 0.0))
        _flat_ring("ShieldPadRingFlat", 1.15, 0.03, cy - 0.6)

        # 9. lean the whole ring system toward the camera; ground stays.
        #    (Spins around Y in game -- multiple planes keep it readable.)
        rig = bpy.data.objects.new("ShieldPadRig", None)
        _link(rig)
        rig.location = RIG
        ground = {"ShieldPadPedestal", "ShieldPadPool", "ShieldPadHalo"}
        for o in list(bpy.data.objects):
            if (o.name.startswith("ShieldPad") and o is not rig
                    and o.name not in ground):
                o.parent = rig
        rig.rotation_euler = (math.radians(RIG_TILT), 0.0, 0.0)
        bpy.context.view_layer.update()

        bpy.ops.object.select_all(action="DESELECT")
        print(f"HUD ring system built: {len(ped.data.vertices)} ped verts")
        return {"parts": [ped.name, "ShieldPadRingA", "ShieldPadCore"]}
    return _preserve_selection(fn)


# --- materials --------------------------------------------------------

def _principled(nt, base, metallic, roughness, emissive=None, strength=0.0,
                emission_mix=0.85):
    """Principled BSDF + optional emission via Mix Shader (Blender 5.x
    removed the Principled `Emission` input). Returns (bsdf, emission)."""
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = base
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    em = None
    if emissive is not None:
        em = nt.nodes.new("ShaderNodeEmission")
        em.inputs["Color"].default_value = emissive
        em.inputs["Strength"].default_value = strength
        mix = nt.nodes.new("ShaderNodeMixShader")
        mix.inputs[0].default_value = emission_mix
        nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
        nt.links.new(em.outputs["Emission"], mix.inputs[2])
        nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    else:
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return bsdf, em


def _fresh_material(name):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.node_tree.nodes.clear()
    return mat


def _noise_roughness(nt, bsdf, scale, lo, hi, mix_color=None, factor=0.0):
    """Wire a noise texture into the roughness (and optionally the base
    color) -- cheap matte-metal richness, the modern game-asset trick."""
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 4.0
    noise.inputs["Roughness"].default_value = 0.6
    rng = nt.nodes.new("ShaderNodeMapRange")
    rng.inputs["From Min"].default_value = 0.0
    rng.inputs["From Max"].default_value = 1.0
    rng.inputs["To Min"].default_value = lo
    rng.inputs["To Max"].default_value = hi
    nt.links.new(noise.outputs["Fac"], rng.inputs["Value"])
    nt.links.new(rng.outputs["Result"], bsdf.inputs["Roughness"])
    if mix_color is not None:
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.inputs["A"].default_value = bsdf.inputs["Base Color"].default_value
        mix.inputs["B"].default_value = mix_color
        mix.inputs["Factor"].default_value = factor
        nt.links.new(noise.outputs["Fac"], mix.inputs["Factor"])
        nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    return noise


def make_base_material():
    """Matte charcoal metal for the pad platform. v0.3.5: metallic 0.55
    made the big horizontal platform mirror the 3500W key into a white
    blowout -- matte metal (low metallic, higher roughness) reads better
    under game lights and keeps the glow rings as the bright elements."""
    mat = _fresh_material("ShieldBaseMat")
    mat.blend_method = "OPAQUE"
    nt = mat.node_tree
    bsdf, _ = _principled(nt, FRAME_COLOR, 0.15, 0.7)
    _noise_roughness(nt, bsdf, 12.0, 0.45, 0.8,
                     mix_color=(0.09, 0.10, 0.12, 1.0), factor=0.3)
    return mat


def make_holo_glass():
    """Transparent shield bubble: faint mint tint + glowing Voronoi hex
    panel lines + Fresnel rim. Reads without bloom (game has none)."""
    mat = _fresh_material("ShieldHoloGlassMat")
    nt = mat.node_tree
    bsdf, _ = _principled(nt, (0.10, 0.85, 0.42, 0.24), 0.0, 0.15)
    bsdf.inputs["Alpha"].default_value = 0.24

    # Hex panel lines: Voronoi distance-to-edge (the classic forcefield
    # pattern; ShaderNodeTexGrid does not exist in this Blender).
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.feature = "DISTANCE_TO_EDGE"
    vor.inputs["Scale"].default_value = 5.0
    hex_rng = nt.nodes.new("ShaderNodeMapRange")
    hex_rng.inputs["From Min"].default_value = 0.0
    hex_rng.inputs["From Max"].default_value = 0.35
    hex_rng.inputs["To Min"].default_value = 0.0
    hex_rng.inputs["To Max"].default_value = 1.0
    nt.links.new(vor.outputs["Distance"], hex_rng.inputs["Value"])

    # Fresnel rim boost.
    fw = nt.nodes.new("ShaderNodeLayerWeight")
    fw.inputs["Blend"].default_value = 0.6

    # fac = max(hex_lines, fresnel) -- both drive the emission mix.
    mx = nt.nodes.new("ShaderNodeMath")
    mx.operation = "MAXIMUM"
    nt.links.new(hex_rng.outputs["Result"], mx.inputs[0])
    nt.links.new(fw.outputs["Fresnel"], mx.inputs[1])

    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = MINT_BRIGHT
    em.inputs["Strength"].default_value = 2.8
    nt.links.new(mx.outputs["Value"], em.inputs["Strength"])

    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    nt.links.new(mx.outputs["Value"], mix.inputs[0])
    # reuse the Output node from _principled (a second Output is ignored).
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    if out.inputs["Surface"].links:
        nt.links.remove(out.inputs["Surface"].links[0])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])

    mat.blend_method = "BLEND"
    mat.use_transparent_shadow = False
    return mat


def make_core_material():
    """Bright mint energy orb: Fresnel-boosted emission (bright rim, soft
    face) -- the light source that makes both concepts read."""
    mat = _fresh_material("ShieldCoreMat")
    mat.blend_method = "OPAQUE"
    nt = mat.node_tree
    bsdf, em = _principled(nt, MINT, 0.0, 0.12,
                           emissive=MINT_BRIGHT, strength=2.8,
                           emission_mix=0.8)
    fw = nt.nodes.new("ShaderNodeLayerWeight")
    fw.inputs["Blend"].default_value = 0.7
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = 0.0
    mr.inputs["From Max"].default_value = 1.0
    mr.inputs["To Min"].default_value = 0.8
    mr.inputs["To Max"].default_value = 2.2
    mul = nt.nodes.new("ShaderNodeMath")
    mul.operation = "MULTIPLY"
    mul.inputs[1].default_value = 2.8
    nt.links.new(fw.outputs["Fresnel"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], mul.inputs[0])
    nt.links.new(mul.outputs["Value"], em.inputs["Strength"])
    return mat


def make_accent_material():
    """Uniform mint glow for the ring + emitter nubs (hard light sources)."""
    mat = _fresh_material("ShieldAccentMat")
    nt = mat.node_tree
    _principled(nt, MINT, 0.25, 0.3, emissive=MINT_BRIGHT, strength=3.0,
                emission_mix=0.95)
    return mat


def make_gem_material():
    """Solid glowing mint crystal (OPAQUE -- EEVEE's transparent pass
    mis-composites a BSDF+Emission mix shader, so a BLEND crystal reads
    as grey glass). Saturated body + body emission with Fresnel edge
    boost: the charged-crystal look from Hades/DRG gems."""
    mat = _fresh_material("ShieldGemMat")
    mat.blend_method = "OPAQUE"
    nt = mat.node_tree
    # BLACK BSDF base: the 3500W key light clipped the mint BSDF to white
    # (v0.3.4 lesson). With a black base the lights add nothing -- the
    # crystal renders PURELY from emission, and the Fresnel edge boost
    # provides the facet shading (bright edges, softer faces).
    bsdf, _ = _principled(nt, (0.0, 0.0, 0.0, 1.0), 0.0, 0.4)

    # Emission: deep mint with LOW red channel -- under Filmic exposure
    # 0.35 the green clips to white, so only a low R keeps the hue mint.
    # Body 2.0 + Fresnel edge ~3.5 (like the working core material).
    fw = nt.nodes.new("ShaderNodeLayerWeight")
    fw.inputs["Blend"].default_value = 0.55
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = 0.0
    mr.inputs["From Max"].default_value = 1.0
    mr.inputs["To Min"].default_value = 2.0
    mr.inputs["To Max"].default_value = 3.5
    nt.links.new(fw.outputs["Fresnel"], mr.inputs["Value"])
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (0.15, 0.85, 0.45, 1.0)
    nt.links.new(mr.outputs["Result"], em.inputs["Strength"])

    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = 0.9
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    # reuse the Output node from _principled (a second Output is ignored).
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    if out.inputs["Surface"].links:
        nt.links.remove(out.inputs["Surface"].links[0])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return mat


def make_halo_material():
    """Faint mint ground-glow pool. v0.3.3: the halo's BSDF must be
    nearly BLACK -- it is a big transparent disc, and with a lit BSDF the
    key light (3500W) washed it white, which then composited over the
    floating crystal (transparent-pass sort) and bleached the crystal.
    Now only the mint emission shows; the lit surface stays dark."""
    mat = _fresh_material("ShieldHaloMat")
    nt = mat.node_tree
    bsdf, em = _principled(nt, (0.02, 0.08, 0.05, 0.22), 0.0, 0.4,
                           emissive=MINT, strength=2.0, emission_mix=0.9)
    bsdf.inputs["Alpha"].default_value = 0.22
    mat.blend_method = "BLEND"
    mat.use_transparent_shadow = False
    return mat


def make_glow_material(name, color, strength):
    """OPAQUE solid glow for rings/nubs/arcs. v0.3.5: the earlier
    'emission' materials used Mix-Shader factors >= 0.8, i.e. 80-95%
    BSDF -- under the 3500W key they clipped to white and the emission
    was nearly invisible. Glow flips that: ~12% black BSDF, ~88% pure
    emission, so the rings READ as light sources without bloom."""
    mat = _fresh_material(name)
    nt = mat.node_tree
    bsdf, _ = _principled(nt, (0.0, 0.0, 0.0, 1.0), 0.0, 0.35)
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = color
    em.inputs["Strength"].default_value = strength
    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = 0.12
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    if out.inputs["Surface"].links:
        nt.links.remove(out.inputs["Surface"].links[0])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return mat


def make_beam_material():
    """Translucent vertical light beam (BLEND, emission-driven)."""
    mat = _fresh_material("ShieldPadBeamMat")
    nt = mat.node_tree
    bsdf, _ = _principled(nt, (0.0, 0.0, 0.0, 1.0), 0.0, 0.3)
    bsdf.inputs["Alpha"].default_value = 0.10
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = MINT
    em.inputs["Strength"].default_value = 2.0
    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = 0.15
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    if out.inputs["Surface"].links:
        nt.links.remove(out.inputs["Surface"].links[0])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    mat.blend_method = "BLEND"
    mat.use_transparent_shadow = False
    return mat


def make_pad_core_material():
    """Pad energy orb: emission-driven (black BSDF) so the lights never
    clip it to white -- the dome's core used a mint BSDF base + bright
    emission and rendered white on the big center sphere."""
    mat = _fresh_material("ShieldPadCoreMat")
    nt = mat.node_tree
    bsdf, _ = _principled(nt, (0.0, 0.0, 0.0, 1.0), 0.0, 0.35)
    fw = nt.nodes.new("ShaderNodeLayerWeight")
    fw.inputs["Blend"].default_value = 0.6
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = 0.0
    mr.inputs["From Max"].default_value = 1.0
    mr.inputs["To Min"].default_value = 1.6
    mr.inputs["To Max"].default_value = 2.8
    nt.links.new(fw.outputs["Fresnel"], mr.inputs["Value"])
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = MINT
    nt.links.new(mr.outputs["Result"], em.inputs["Strength"])
    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = 0.15
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    if out.inputs["Surface"].links:
        nt.links.remove(out.inputs["Surface"].links[0])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return mat


def make_pool_material():
    """Soft mint ground-glow pool on the platform (BLEND, emission)."""
    mat = _fresh_material("ShieldPadPoolMat")
    nt = mat.node_tree
    bsdf, _ = _principled(nt, (0.0, 0.0, 0.0, 1.0), 0.0, 0.4)
    bsdf.inputs["Alpha"].default_value = 0.15
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = MINT_DEEP
    em.inputs["Strength"].default_value = 1.4
    mix = nt.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = 0.22
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    if out.inputs["Surface"].links:
        nt.links.remove(out.inputs["Surface"].links[0])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    mat.blend_method = "BLEND"
    mat.use_transparent_shadow = False
    return mat


def setup_concept_materials():
    """Step 2 -- create + assign all materials to the teleport pad."""
    def fn():
        base = make_base_material()
        core = make_core_material()
        glow_bright = make_glow_material(
            "ShieldPadGlowBright", MINT, 2.4)
        glow_soft = make_glow_material("ShieldPadGlowSoft", MINT_DEEP, 2.0)
        glow_white = make_glow_material(
            "ShieldPadGlowWhite", (1.0, 1.0, 1.0, 1.0), 2.6)
        beam = make_beam_material()
        pool = make_pool_material()

        assign = {}
        assign["ShieldPadPedestal"] = base
        assign["ShieldPadPool"] = pool
        assign["ShieldPadHalo"] = make_halo_material()
        assign["ShieldPadRingA"] = glow_bright
        assign["ShieldPadRingB"] = glow_bright
        assign["ShieldPadRingC"] = glow_white
        assign["ShieldPadRingTilt"] = glow_soft
        assign["ShieldPadRingFlat"] = glow_bright
        assign["ShieldPadCore"] = make_pad_core_material()
        assign["ShieldPadCrossH"] = glow_white
        assign["ShieldPadCrossV"] = glow_white
        assign["ShieldPadBeam0"] = beam
        assign["ShieldPadBeam1"] = beam
        assign["ShieldPadBeam2"] = beam
        for i in range(12):
            assign[f"ShieldPadDash{i}"] = glow_soft
        for s in range(3):
            for k in range(6):
                assign[f"ShieldPadArc{s}{k}"] = glow_soft
        for i in range(20):
            assign[f"ShieldPadDot{i}"] = glow_soft
        for i in range(6):
            assign[f"ShieldPadSpark{i}"] = glow_soft

        for name, mat in assign.items():
            o = bpy.data.objects.get(name)
            if not o:
                continue
            if o.data.materials:
                o.data.materials[0] = mat
            else:
                o.data.materials.append(mat)
        print(f"materials assigned ({len(assign)} objects)")
        return {"materials": sorted({m.name for m in bpy.data.materials
                                     if m.name.startswith("Shield")})}
    return _preserve_selection(fn)


# --- preview ----------------------------------------------------------

def _aim_light(light, target):
    light.rotation_euler = (target - light.location).to_track_quat(
        "-Z", "Y").to_euler()


def setup_concept_preview():
    """Step 4 -- camera framing BOTH concepts + product lighting + Filmic
    view transform (AgX desaturates the mint; the game uses ACES)."""
    def fn():
        # Camera: wide 3/4 top view of the pair (target between them).
        cam = bpy.data.objects.get("ShieldConceptsCam")
        if cam is None:
            bpy.ops.object.camera_add(location=(0.0, -14.0, 19.5))
            cam = bpy.context.object
            cam.name = "ShieldConceptsCam"
            _link(cam)
        cam.data.lens = 50
        # v0.3.6: frame the single pad -- 3/4 view from ABOVE-front.
        # The pad lies flat in the XZ plane (Y-up game space), so the
        # camera must sit at POSITIVE y; v0.3.5 had y=-6.5 (below the
        # pad) and rendered the occluding underside.
        cam.location = (0.0, 7.5, 18.0)
        target = mathutils.Vector((0.0, 1.2, 12.0))  # v0.4: ring center
        # v0.3.6: to_track_quat can roll the camera 180 deg when the
        # view direction is near-opposite the up axis (looking down at
        # the pad) -- the image then comes out UPSIDE DOWN: the beam /
        # gyro rings (world-above the pad) rendered below it. Fix by
        # right-multiplying a pi roll about the camera's LOCAL Z (the
        # view axis). Verified in Blender: `q @ roll` gives forward
        # (0,-0.759,-0.651), up (0,0.651,-0.759) -- upright, target in
        # front. NOTE: q.rotate() would be a WORLD-frame roll (it flipped
        # the camera to look up) -- use explicit right-multiplication.
        q = (target - cam.location).to_track_quat("-Z", "Y")
        roll = mathutils.Euler((0.0, 0.0, math.pi), "XYZ").to_quaternion()
        cam.rotation_mode = "QUATERNION"
        cam.rotation_quaternion = q @ roll
        bpy.context.scene.camera = cam

        # Key: warm from front-top-center (lights both pickups).
        key = bpy.data.objects.get("ShieldKey")
        if key is None:
            bpy.ops.object.light_add(type="AREA",
                                     location=(1.0, 6.0, 19.0))
            key = bpy.context.object
            key.name = "ShieldKey"
            _link(key)
        key.data.energy = 1400
        key.data.size = 4.0
        key.data.color = (1.0, 0.97, 0.9)
        _aim_light(key, mathutils.Vector((0.0, 1.2, 12.0)))

        # Rim: cool from behind-left, ABOVE the pad (silhouette pop).
        rim = bpy.data.objects.get("ShieldRim")
        if rim is None:
            bpy.ops.object.light_add(type="AREA",
                                     location=(-8.0, 7.0, 15.0))
            rim = bpy.context.object
            rim.name = "ShieldRim"
            _link(rim)
        rim.data.energy = 900
        rim.data.size = 3.5
        rim.data.color = (0.55, 0.72, 1.0)
        _aim_light(rim, mathutils.Vector((0.0, 1.2, 12.0)))

        # Fill: soft from front-right, ABOVE the pad (lifts the
        # camera-side faces -- v0.3.5 had it at y=-8, lighting only the
        # invisible underside).
        fill = bpy.data.objects.get("ShieldFill")
        if fill is None:
            bpy.ops.object.light_add(type="AREA",
                                     location=(7.0, 6.0, 16.0))
            fill = bpy.context.object
            fill.name = "ShieldFill"
            _link(fill)
        fill.data.energy = 500
        fill.data.size = 3.5
        fill.data.color = (1.0, 0.95, 0.9)
        _aim_light(fill, mathutils.Vector((0.0, 1.2, 12.0)))

        # Filmic view transform (closer to the game's ACES than AgX).
        bpy.context.scene.view_settings.view_transform = "Filmic"
        bpy.context.scene.view_settings.exposure = 0.25

        hidden = []
        for c in bpy.data.collections:
            if c.name != COLLECTION_NAME and not c.hide_render:
                c.hide_render = True
                hidden.append(c.name)
        print(f"preview staged; hidden collections: {hidden}")
        return {"camera": cam.name, "hidden": hidden}
    return _preserve_selection(fn)


def restore_collections():
    """Un-hide every collection + drop the preview-only lights."""
    for c in bpy.data.collections:
        c.hide_render = False
    for name in ("ShieldKey", "ShieldRim", "ShieldFill"):
        o = bpy.data.objects.get(name)
        if o:
            bpy.data.objects.remove(o, do_unlink=True)
    print("collections restored, preview lights removed")


def main():
    _remove_old()
    build_pad_shield()
    setup_concept_materials()
    setup_concept_preview()
    print("ShieldExtra v0.3.5 build complete (holo teleport pad)")


if __name__ == "__main__":
    main()
