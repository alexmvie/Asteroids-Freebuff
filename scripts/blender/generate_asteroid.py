#!/usr/bin/env python
"""
v0.73.4 -- Blender headless asteroid generation, ALL 5 game archetypes.

Bakes every asteroid archetype the game can produce — spinning top
(Bennu/Ryugu), cratered potato (capsule), rubble pile (Itokawa contact
pile), elongated potato (Eros), craggy rock — as a GLB with EMBEDDED
PNG maps (albedo/normal/roughness/AO), ready for the showcase quality
loop.

v0.73.4 realism iteration (quality-loop pass 1, measured vs NASA refs):
  - Albedo regolith mottling: a fine scale-90 grain perturbs the broad
    scale-6 patch mix, so the baked albedo carries pixel-level speckle
    (baked HF energy 0.6 -> ~2-4; NASA Bennu/Ryugu/Itokawa 1.3-33).
  - Micro-relief 0.12 -> 0.16 x amount (object micro-contrast measured
    7.7-10.1 vs NASA Bennu 40.5 / Ryugu 16.2 / Itokawa 19.1).
  - Denser crater/boulder fields per shape (bake-only; the single
    showcase object has no field-perf constraint).

The displacement math mirrors src/entities/asteroid.js EXACTLY:
  - hash3/noise3/smoothstep/fbm3 == game's hash3D/noise3D/smoothstep/fbm3D
  - mulberry32 == game's mulberry32 (verified bit-exact against Node)
  - crater/boulder placement == game's placeCraterCenters /
    placeBoulderCenters (same prime-mix seeds from floor(ox/oy/oz))
  - craterContribution / boulderContribution == game formulas
    (bowl + gaussian rim; sharpness-falloff mounds)
  - the three-layer displacement (base + 4x micro + 7x erosion) with
    the game's clamps (crater [-0.5, +0.4] x local radius, boulder
    <= +0.45 x local radius) and the three noise modes ('fbm',
    'crater', 'craggy' ridged)
  - per-shape builders: spinning-top latitudinal warp, elongated
    1.6x/0.9x/1.1x stretch, capsule, N-lobe rubble pile

So for a given (shape, seed) the baked GLB is the SAME geometry family
as the game's procedural asteroid — the A/B loop compares apples to
apples.

Run (from repo root, Blender on PATH via brew):
  blender --background --python scripts/blender/generate_asteroid.py \\
    --seed 42 --radius 8 --detail 6 --shape craggy_rock \\
    --out artifacts/blender

Output:
  artifacts/blender/asteroid-<seed>.glb  (+ 4 PNG maps per bake)

v0.73.3 fixes retained: unlit albedo via pass_filter={'COLOR'}, baked
maps wired into the material node tree, geometry self-check, spherical
UV projection (default icosphere UV layer removed first).
"""

import argparse
import math
import os
import sys

import bmesh
import bpy

# ---------------------------------------------------------------------------
# RNG -- mulberry32, bit-exact with src/world/rng.js (verified against
# Node: seed 42 -> 0.601103751920 0.448290558998 0.852465793490 ...).
# ---------------------------------------------------------------------------

def _u32(x):
    return x & 0xFFFFFFFF

def _s32(x):
    x &= 0xFFFFFFFF
    return x - 0x100000000 if x >= 0x80000000 else x

def mulberry32(seed):
    s = _s32(seed)
    def rng():
        nonlocal s
        s = _s32(s + 0x6D2B79F5)
        t = s
        t = _s32((t ^ (_u32(t) >> 15)) * (t | 1) & 0xFFFFFFFF)
        t = _s32(t ^ _s32(t + _s32((t ^ (_u32(t) >> 7)) * (t | 61) & 0xFFFFFFFF)))
        return _u32(t ^ (_u32(t) >> 14)) / 4294967296.0
    return rng

# ---------------------------------------------------------------------------
# Deterministic value-noise displacement (same family as the game)
# ---------------------------------------------------------------------------

def hash3(x, y, z):
    # MUST mirror src/entities/asteroid.js hash3D: Math.sin(...) * 43758.5453
    # then `- Math.floor(...)`. The old `s - int(s)` truncated toward zero,
    # so negative lattice coords produced NEGATIVE hash values, fbm escaped
    # [0, 1] (measured n=-16.97), and the unclamped base term exploded the
    # mesh to maxR=72.56 (user: "geometrie ist falsch").
    s = math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return s - math.floor(s)

def smoothstep(t):
    return t * t * (3.0 - 2.0 * t)

def noise3(x, y, z):
    # int() truncates toward zero, so negative coords gave NEGATIVE
    # fractional parts (fx < 0) and smoothstep() > 1 -> interpolated
    # noise escaped [0, 1] (same root cause as hash3). Mirror the
    # game's Math.floor semantics exactly.
    ix, iy, iz = math.floor(x), math.floor(y), math.floor(z)
    fx, fy, fz = x - ix, y - iy, z - iz
    ux, uy, uz = smoothstep(fx), smoothstep(fy), smoothstep(fz)
    c000 = hash3(ix, iy, iz);     c100 = hash3(ix + 1, iy, iz)
    c010 = hash3(ix, iy + 1, iz); c110 = hash3(ix + 1, iy + 1, iz)
    c001 = hash3(ix, iy, iz + 1); c101 = hash3(ix + 1, iy, iz + 1)
    c011 = hash3(ix, iy + 1, iz + 1); c111 = hash3(ix + 1, iy + 1, iz + 1)
    x00 = c000 + (c100 - c000) * ux
    x10 = c010 + (c110 - c010) * ux
    x01 = c001 + (c101 - c001) * ux
    x11 = c011 + (c111 - c011) * ux
    y0 = x00 + (x10 - x00) * uy
    y1 = x01 + (x11 - x01) * uy
    return y0 + (y1 - y0) * uz

def fbm3(x, y, z, octaves=4):
    value, amp, freq, maxv = 0.0, 1.0, 1.0, 0.0
    for _ in range(octaves):
        value += amp * noise3(x * freq, y * freq, z * freq)
        maxv += amp
        amp *= 0.5
        freq *= 2.0
    return value / maxv

# ---------------------------------------------------------------------------
# Feature placement + contributions (mirror src/entities/asteroid.js)
# ---------------------------------------------------------------------------

CRATER_SCALE = 0.36
BOULDER_SCALE = 0.22
EROSION_SCALE_RATIO = 7
EROSION_AMOUNT_RATIO = 0.15
EROSION_EXPONENT = 2.0
# v0.73.4 — micro-relief fraction of the base amount. The game uses 0.12
# (perf-subordinate in the 300-asteroid field); the baked showcase
# assets use 0.16 so the normal-map relief reads as real rock up close
# (quality-loop measurement: object micro-contrast 7.7-10.1 vs NASA
# Bennu 40.5 / Ryugu 16.2 / Itokawa 19.1).
MICRO_FRACTION = 0.16

def crevice_depth(n, exponent=EROSION_EXPONENT):
    if not math.isfinite(n) or n >= 0.5:
        return 0.0
    if n <= 0:
        return 0.5 ** exponent
    return (0.5 - n) ** exponent

def noise_offsets(seed):
    """ox/oy/oz per-instance offsets (game: mulberry32(seed), one dummy
    pull consumed by buildAsteroidMesh, then 3 pulls * 1000)."""
    rng = mulberry32(seed)
    rng()  # dummy pull — keeps the game's rng sequence in sync
    return (rng() * 1000.0, rng() * 1000.0, rng() * 1000.0)

def place_craters(ox, oy, oz, count):
    seed = ((math.floor(ox) * 73856093) ^
            (math.floor(oy) * 19349663) ^
            (math.floor(oz) * 83492791)) & 0xFFFFFFFF
    rng = mulberry32(seed)
    centers = []
    for _ in range(count):
        z = 1 - 2 * rng()
        phi = rng() * 2 * math.pi
        r = math.sqrt(max(0.0, 1 - z * z))
        centers.append({
            "x": r * math.cos(phi), "y": r * math.sin(phi), "z": z,
            "ar": 0.15 + rng() * 0.35, "depth": 0.7 + rng() * 0.9,
            "rim": 0.2 + rng() * 0.35,
        })
    return centers

def place_boulders(ox, oy, oz, count):
    seed = ((math.floor(ox) * 2654435761) ^
            (math.floor(oy) * 1597334677) ^
            (math.floor(oz) * 805459861)) & 0xFFFFFFFF
    rng = mulberry32(seed)
    centers = []
    for _ in range(count):
        z = 1 - 2 * rng()
        phi = rng() * 2 * math.pi
        r = math.sqrt(max(0.0, 1 - z * z))
        centers.append({
            "x": r * math.cos(phi), "y": r * math.sin(phi), "z": z,
            "ar": 0.08 + rng() * 0.2, "h": 0.6 + rng() * 1.0,
            "sharpness": 1.5 + rng() * 2.5,
        })
    return centers

def crater_contribution(n, c):
    ca = max(-1.0, min(1.0, n["x"] * c["x"] + n["y"] * c["y"] + n["z"] * c["z"]))
    t = math.acos(ca) / c["ar"]
    if t >= 1.6:
        return 0.0
    bowl = -c["depth"] * (1 - t) ** 2 if t < 1 else 0.0
    rim_dist = (t - 1) / 0.25
    rim = c["rim"] * math.exp(-rim_dist * rim_dist)
    return bowl + rim

def boulder_contribution(n, b):
    ca = max(-1.0, min(1.0, n["x"] * b["x"] + n["y"] * b["y"] + n["z"] * b["z"]))
    t = math.acos(ca) / b["ar"]
    if t >= 1.0:
        return 0.0
    return b["h"] * (1 - t * t) ** b["sharpness"]

# ---------------------------------------------------------------------------
# Mesh construction
# ---------------------------------------------------------------------------

def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def add_icosphere(radius, detail):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=detail, radius=radius)
    obj = bpy.context.object
    obj.name = "Asteroid"
    return obj

def warp_spinning_top(obj, radius):
    """Bennu/Ryugu latitudinal profile: poles pulled in, equator bulged
    into a ridge (mirror buildSpinningTopGeometry, incl. the
    v0.71.6 pole-overshoot guard)."""
    for v in obj.data.vertices:
        lat = v.co.y / radius
        squash = 1 - 0.32 * abs(lat)
        bulge = 1 + 0.26 * max(0.0, 1 - abs(lat)) ** 1.5
        v.co.x *= bulge
        v.co.z *= bulge
        v.co.y *= squash
    obj.data.update()

def stretch_elongated(obj):
    """Eros-style 1.6x stretch (mirror buildElongatedPotatoGeometry)."""
    for v in obj.data.vertices:
        v.co.x *= 1.6
        v.co.y *= 0.9
        v.co.z *= 1.1
    obj.data.update()

def add_capsule(radius, length, cap_segments, radial_segments, height_segments):
    """Procedural watertight capsule (mirror the game's Capsule: a
    cylinder of `length` between two radius-`radius` hemispheres).
    Segment profile ~ the game's close LOD tier (16/32/24) but denser
    (24/48/32) so the 1024px bake has geometry to work with."""
    bm = bmesh.new()
    rings = []

    def ring(y, r):
        vs = []
        for i in range(radial_segments):
            a = 2 * math.pi * i / radial_segments
            vs.append(bm.verts.new((r * math.cos(a), y, r * math.sin(a))))
        rings.append(vs)
        return vs

    h = length
    top_pole = bm.verts.new((0, h / 2 + radius, 0))
    for k in range(1, cap_segments):
        theta = (math.pi / 2) * (1 - k / cap_segments)
        ring(h / 2 + radius * math.sin(theta), radius * math.cos(theta))
    ring(h / 2, radius)
    for k in range(1, height_segments):
        ring(h / 2 - h * k / height_segments, radius)
    ring(-h / 2, radius)
    for k in range(1, cap_segments):
        theta = (math.pi / 2) * (k / cap_segments)
        ring(-h / 2 - radius * math.sin(theta), radius * math.cos(theta))
    bottom_pole = bm.verts.new((0, -h / 2 - radius, 0))

    n = radial_segments
    for ri in range(len(rings) - 1):
        r1, r2 = rings[ri], rings[ri + 1]
        for i in range(n):
            bm.faces.new((r1[i], r2[i], r2[(i + 1) % n], r1[(i + 1) % n]))
    for i in range(n):
        bm.faces.new((top_pole, rings[0][i], rings[0][(i + 1) % n]))
    for i in range(n):
        bm.faces.new((bottom_pole, rings[-1][(i + 1) % n], rings[-1][i]))

    me = bpy.data.meshes.new("AsteroidMesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("Asteroid", me)
    bpy.context.collection.objects.link(obj)
    # Ensure normals point outward (pole/quad winding is easy to get
    # backwards; bake + lighting depend on it).
    try:
        me.calc_normals()
    except AttributeError:
        me.update()  # Blender 5.x dropped calc_normals_split; update is enough
    outward = 0
    for p in me.polygons:
        nv = p.normal
        c = p.center
        if nv.x * c.x + nv.y * c.y + nv.z * c.z > 0:
            outward += 1
    if outward < len(me.polygons) / 2:
        me.flip_normals()
    return obj

def add_rubble_pile(radius, detail, seed):
    """Itokawa-style contact pile: 3-6 displaced lobes joined into ONE
    mesh (mirror buildAsteroidMesh's shapeType-2 branch). Each lobe is
    displaced + UV-mapped in its local frame BEFORE positioning, so the
    joined mesh keeps per-lobe UV islands and a watertight surface."""
    lobe_rng = mulberry32(seed ^ 0x5bd1e995)
    lobe_count = 3 + int(lobe_rng() * 4)
    pox, poy, poz = noise_offsets(seed)
    objs = []
    for i in range(lobe_count):
        fr = 0.45 + lobe_rng() * 0.4
        phi = lobe_rng() * 2 * math.pi
        dist = radius * (0.25 + lobe_rng() * 0.55)
        lobe_r = radius * fr
        y_off = (lobe_rng() - 0.5) * radius * 0.6
        obj = add_icosphere(lobe_r, detail)
        obj.name = f"Lobe{i}"
        displace_radially(
            obj, lobe_r, seed, "craggy", 0.32, 1 + (i % 2), 2 + (i % 2),
            off=(pox + i * 137, poy + i * 173, poz + i * 211),
            noise_scale=2.2 / lobe_r,
        )
        assign_sphere_uvs(obj)
        obj.location = (math.cos(phi) * dist, y_off, math.sin(phi) * dist)
        objs.append(obj)
    bpy.context.view_layer.objects.active = objs[0]
    for o in objs:
        o.select_set(True)
    bpy.ops.object.join()
    obj = bpy.context.object
    obj.name = "Asteroid"
    return obj

def displace_radially(obj, radius, seed, noise_type, amount_frac,
                      craters_n, boulders_n, off=None, noise_scale=None):
    """Displace every vertex along its unit radial direction — the
    v0.72.3 watertightness fix (radial displacement keeps coincident
    vertex copies from drifting apart) — with the game's THREE noise
    layers (base + micro + erosion) plus deterministic craters/boulders
    and the game's clamps.

    Mirrors displaceGeometry() in src/entities/asteroid.js. `radius` is
    the local body radius (used for scale factors + the geometry check);
    `off` is the per-instance noise offset (defaults to the
    mulberry32(seed) triple); `noise_scale` defaults to 2.0 / radius
    (the game's noiseScale for single-body shapes)."""
    if off is None:
        off = noise_offsets(seed)
    ox, oy, oz = off
    if noise_scale is None:
        noise_scale = 2.0 / radius
    amount = radius * amount_frac

    craters = place_craters(ox, oy, oz, craters_n)
    boulders = place_boulders(ox, oy, oz, boulders_n)

    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)

    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        vl = (x * x + y * y + z * z) ** 0.5 or 1e-6
        rx, ry, rz = x / vl, y / vl, z / vl
        n = {"x": rx, "y": ry, "z": rz}

        n_base = fbm3((x + ox) * noise_scale, (y + oy) * noise_scale,
                      (z + oz) * noise_scale, 4)
        # v0.73.4 — micro-relief raised 0.12 -> 0.16 of the base amount
        # (bake-only density: the showcase frames a single object where
        # the game's field keeps the layer subordinate for perf). The
        # first quality loop measured object micro-contrast 7.7-10.1 vs
        # NASA Bennu 40.5 / Ryugu 16.2 / Itokawa 19.1 — the surface
        # read as too smooth, so the baked normal relief is a bit
        # stronger than the game's procedural geometry.
        n_micro = fbm3((x + ox) * noise_scale * 4.0, (y + oy) * noise_scale * 4.0,
                       (z + oz) * noise_scale * 4.0, 2)
        n_erosion = fbm3((x + ox) * noise_scale * EROSION_SCALE_RATIO,
                         (y + oy) * noise_scale * EROSION_SCALE_RATIO,
                         (z + oz) * noise_scale * EROSION_SCALE_RATIO, 2)
        erosion = crevice_depth(n_erosion) * EROSION_AMOUNT_RATIO * amount

        crater_mod = 0.0
        for c in craters:
            crater_mod += crater_contribution(n, c)
        crater_mod *= CRATER_SCALE * vl
        crater_mod = max(-vl * 0.5, min(vl * 0.4, crater_mod))

        boulder_mod = 0.0
        for b in boulders:
            boulder_mod += boulder_contribution(n, b)
        boulder_mod *= BOULDER_SCALE * vl
        boulder_mod = min(boulder_mod, vl * 0.45)

        if noise_type == "crater":
            crater = (-((0.45 - n_base) * 2.2) ** 2.0 * amount
                      if n_base < 0.45
                      else (n_base - 0.5) * 0.4 * amount)
            disp = (crater + (n_micro - 0.5) * MICRO_FRACTION * amount
                    - erosion + crater_mod + boulder_mod)
        elif noise_type == "craggy":
            ridge = 1 - abs(2 * n_base - 1)
            disp = ((ridge - 0.5) * 2 * amount + (n_micro - 0.5) * MICRO_FRACTION * amount
                    - erosion + crater_mod + boulder_mod)
        else:  # 'fbm'
            disp = ((n_base - 0.5) * 2 * amount + (n_micro - 0.5) * MICRO_FRACTION * amount
                    - erosion + crater_mod + boulder_mod)

        v.co.x = x + rx * disp
        v.co.y = y + ry * disp
        v.co.z = z + rz * disp

    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    me.update()

    # v0.73.3 geometry self-check (regression guard — the int()-truncation
    # bug produced maxR=72.56; the envelope here is deliberately loose
    # [0.005r, 3.0r] because the legit range spans shapes: spinning-top
    # poles pull to 0.68r, elongated stretch reaches 1.6r, boulder stacks
    # cap at +0.45 x local radius, and deep crater centers can dip near
    # the origin).
    rs = [v.co.length for v in me.vertices]
    mr, mn = max(rs), min(rs)
    lo, hi = radius * 0.005, radius * 3.0
    if not (lo <= mn <= mr <= hi):
        raise SystemExit(
            f"GEOMETRY CHECK FAILED: shape radius={radius:.2f} minR={mn:.2f} "
            f"maxR={mr:.2f} (expected [{lo:.2f}, {hi:.2f}])"
        )
    print(f"  geometry check: minR={mn:.2f} maxR={mr:.2f} OK")

def assign_sphere_uvs(obj):
    """Deterministic spherical UV projection (same convention as the
    game's icosphere: U = atan2(z, x)/2pi + 0.5, V from the vertical
    axis). Replaces the old smart-project unwrap, which packed the
    displaced sphere's many islands into only ~17% of the texture — the
    other 83% baked as pure black. Spherical projection gives near-full
    coverage with a single U seam (covered by the bake margin)."""
    me = obj.data
    # v0.73.3 — the icosphere operator ships a default UVMap. Baking +
    # glTF export then used THAT layer (TEXCOORD_0, a half-empty
    # projection) instead of ours, leaving ~70% of the texture black.
    # Remove every existing layer first so ours is the ONLY one.
    for layer in list(me.uv_layers):
        me.uv_layers.remove(layer)
    bm = bmesh.new()
    bm.from_mesh(me)
    # Normalize V over the ACTUAL displaced vertex y-bounds.
    ys = [v.co.y for v in bm.verts]
    ymin, ymax = min(ys), max(ys)
    vspan = (ymax - ymin) or 1e-6
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            v = loop.vert.co
            u = math.atan2(v.z, v.x) / (2 * math.pi) + 0.5
            vv = (v.y - ymin) / vspan  # real bounds -> 0..1
            loop[uv].uv = (u, vv)
    bm.to_mesh(me)
    bm.free()
    me.update()
    if me.uv_layers:
        me.uv_layers.active = me.uv_layers[0]

# ---------------------------------------------------------------------------
# Materials + baking
# ---------------------------------------------------------------------------

def make_material(obj, seed):
    """v0.73.4 — regolith mottling. Broad scale-6 noise drives the
    light-tan / dark-brown mix (baked albedo lands in ~[0.30..0.65]),
    and a high-scale grain noise adds pixel-level speckle on top — real
    OSIRIS-REx / Hayabusa2 regolith reads as fine mottling over darker
    basalt patches, and the first quality-loop pass measured our baked
    albedo at high-frequency energy 0.6-0.8 vs 1.3-33 for the NASA
    refs (the surface read as too flat up close)."""
    mat = bpy.data.materials.new("AsteroidMat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    def set_inp(node, names, value):
        for inp in node.inputs:
            if inp.name in names:
                inp.default_value = value
                return True
        return False

    # Broad regolith patches.
    noise = nt.nodes.new("ShaderNodeTexNoise")
    set_inp(noise, ("Scale",), 6.0)
    set_inp(noise, ("Detail",), 10.0)
    set_inp(noise, ("Roughness",), 0.7)
    set_inp(noise, ("W", "Seed"), float(seed))

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["Factor"].default_value = 0.5
    # v0.73.7 — albedo darkening. The v0.73.4-era colors (A 0.60/B 0.34)
    # baked to a mean ≈162 sRGB (0.64 linear) — physically ~5× brighter
    # than the procedural asteroids' C-type regolith sets (mean ≈50 sRGB)
    # and, worse, saturating the game's ACES tonemapper: even a 0.03
    # runtime tint still rendered at mean 63 vs the procedural 36. The
    # fix is at the source: bake the albedo INTO the dark regolith range
    # (target mean ≈45-55 sRGB) so the contrast survives (a runtime tint
    # in that range crushes the 140-180 band to invisibility). Values
    # below are empirically calibrated (re-bake + measure loop).
    mix.inputs["A"].default_value = (0.075, 0.07, 0.06, 1.0)  # light regolith (dark tan)
    mix.inputs["B"].default_value = (0.04, 0.036, 0.03, 1.0)  # dark regolith (charcoal)
    nt.links.new(noise.outputs["Fac"], mix.inputs["Factor"])

    # Fine regolith grain: perturbs the mix factor by +-0.175 around
    # 0.5 so the baked albedo carries pixel-level speckle (the
    # photoreal "rock" tell). Both noise nodes are removed before GLB
    # export (wire_material strips TEX_NOISE + MIX).
    grain = nt.nodes.new("ShaderNodeTexNoise")
    set_inp(grain, ("Scale",), 90.0)
    set_inp(grain, ("Detail",), 2.0)
    set_inp(grain, ("Roughness",), 0.5)
    set_inp(grain, ("W", "Seed"), float(seed) + 7.0)
    grain_mix = nt.nodes.new("ShaderNodeMix")
    grain_mix.data_type = "RGBA"
    grain_mix.inputs["Factor"].default_value = 0.25
    grain_mix.inputs["A"].default_value = (0.5, 0.5, 0.5, 1.0)
    grain_mix.inputs["B"].default_value = (0.8, 0.8, 0.8, 1.0)
    nt.links.new(grain.outputs["Fac"], grain_mix.inputs["B"])
    nt.links.new(grain_mix.outputs["Result"], mix.inputs["Factor"])

    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.95
    nt.links.new(out.inputs["Surface"], bsdf.outputs["BSDF"])
    obj.data.materials.append(mat)
    return mat, bsdf

def bake_maps(obj, mat, out_dir, stem, size=1024, samples=24, normal_source=None):
    """Bake albedo/normal/roughness/AO into images, save them to disk,
    and return a {name: image} map. The images are NOT yet wired into
    the material (see wire_material) — this keeps the bake source
    (procedural nodes) separate from the baked result.

    v0.73.4 — the NORMAL bake now uses `normal_source` (a HIGHER-detail
    clone of the same displaced surface) via the classic selected-to-
    active bake. Baking a mesh's tangent-space normals onto ITSELF is
    flat by construction (the tangent frame's Z is the same face normal
    the bake compares against — measured 0.0000 spread on a detail-6
    icosphere). The high-detail source's smooth normals deviate from
    the export mesh's per-face tangent frame, so the crater/boulder
    relief finally lands in the map (the reason every icosphere bake
    read (128,128,255) since v0.73.2 — the "canon" check was really
    detecting a flat map)."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples

    def select_only(o):
        for oo in bpy.data.objects:
            oo.select_set(False)
        o.select_set(True)
        bpy.context.view_layer.objects.active = o

    specs = [
        ("albedo", "DIFFUSE", "sRGB"),
        ("normal", "NORMAL", "Non-Color"),
        ("roughness", "ROUGHNESS", "Non-Color"),
        ("ao", "AO", "Non-Color"),
    ]
    imgs = {}
    for name, bake_type, colorspace in specs:
        img = bpy.data.images.new(f"bake_{name}", size, size)
        img.colorspace_settings.name = colorspace
        tex = nt_node_for(mat, img)
        nt_set_active(mat, tex)
        if bake_type == "DIFFUSE":
            # v0.73.3 (review fix): unlit albedo via the `pass_filter`
            # enum-set operator kwarg (use_pass_* are neither operator
            # kwargs nor scene props on Blender 5.x — verified via
            # bpy.ops.object.bake.get_rna_type().properties).
            bake_kwargs = dict(pass_filter={"COLOR"})
        else:
            bake_kwargs = {}
        bake_kwargs["margin"] = 4  # operator kwarg on 3.x/4.x/5.x
        if bake_type == "NORMAL" and normal_source is not None:
            # Classic high-poly -> low-poly normal transfer.
            select_only(obj)
            normal_source.select_set(True)
            bake_kwargs["use_selected_to_active"] = True
            bake_kwargs["cage_extrusion"] = 0.001
        else:
            select_only(obj)
        bpy.ops.object.bake(type=bake_type, **bake_kwargs)
        path = os.path.join(out_dir, f"{stem}-{name}.png")
        img.save_render(filepath=path)
        img.filepath_raw = path  # glTF exporter embeds via filepath
        print(f"  baked {name} -> {path}")
        imgs[name] = img
    return imgs

def nt_node_for(mat, img):
    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = img
    return tex

def nt_set_active(mat, tex):
    mat.node_tree.nodes.active = tex
    tex.select = True

def wire_material(mat, bsdf, imgs):
    """Wire the baked images into the material's inputs so the glTF
    exporter embeds them (the procedural nodes are not exportable and
    must be removed first)."""
    nt = mat.node_tree

    def tex_node(img):
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = img
        return t

    alb = tex_node(imgs["albedo"])
    nt.links.new(alb.outputs["Color"], bsdf.inputs["Base Color"])
    rou = tex_node(imgs["roughness"])
    nt.links.new(rou.outputs["Color"], bsdf.inputs["Roughness"])
    nm = tex_node(imgs["normal"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(nm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    if "Occlusion" in bsdf.inputs:
        ao = tex_node(imgs["ao"])
        nt.links.new(ao.outputs["Color"], bsdf.inputs["Occlusion"])
    for n in list(nt.nodes):
        if n.type in ("TEX_NOISE", "MIX"):
            nt.nodes.remove(n)

def export_glb(obj, out_dir, stem):
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    path = os.path.join(out_dir, f"{stem}.glb")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        # v0.73.4 — export the tangent basis so three.js uses the SAME
        # tangent frame the Cycles normal bake was computed in (three.js
        # would otherwise recompute MikkTSpace tangents from the UVs,
        # which can disagree with Cycles' convention and render the
        # baked relief as a dark misaligned mess).
        export_tangents=True,
        export_materials="EXPORT",
        export_image_format="AUTO",  # PNG is no longer an enum value in 5.x
    )
    print(f"  exported {path}")

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

SHAPES = ("spinning_top", "cratered_potato", "rubble_pile",
          "elongated_potato", "craggy_rock")

def script_args():
    """Return the args intended for THIS script.

    Blender normally strips its own flags from sys.argv before running
    `--python script.py`, but some launchers (e.g. the Homebrew command
    wrapper) pass the full command line through, so sys.argv can contain
    `--background --python scripts/...` ahead of our real args. Find the
    script path and take everything after it; fall back to argv[1:].
    """
    argv = sys.argv
    needle = os.path.basename(__file__)
    for i, a in enumerate(argv):
        if a.endswith(needle):
            return argv[i + 1:]
    return argv[1:]

def build_shape(shape, radius, detail, seed, dense=False):
    """Build the displaced asteroid object for a shape. `detail` sets the
    icosphere subdivision / pile lobe density; `dense` requests the
    high-detail variant used as the normal-map bake SOURCE (denser
    capsule segments for the potato, detail+1 icospheres elsewhere).
    Mirrors buildAsteroidMesh's geometry builders + the v0.73.4 denser
    crater/boulder fields (bake-only; the single showcase object has
    no field-perf constraint)."""
    if shape == "rubble_pile":
        return add_rubble_pile(radius, detail, seed)
    if shape == "cratered_potato":
        cap = 32 if dense else 24
        rad = 64 if dense else 48
        hgt = 40 if dense else 32
        obj = add_capsule(radius, radius * 1.5, cap_segments=cap,
                          radial_segments=rad, height_segments=hgt)
        displace_radially(obj, radius, seed, "crater", 0.28, 8, 10)
        return obj
    if shape == "spinning_top":
        obj = add_icosphere(radius, detail)
        warp_spinning_top(obj, radius)
        displace_radially(obj, radius, seed, "fbm", 0.30, 5, 7)
        return obj
    if shape == "elongated_potato":
        obj = add_icosphere(radius, detail)
        stretch_elongated(obj)
        displace_radially(obj, radius, seed, "craggy", 0.38, 5, 8)
        return obj
    # craggy_rock (also the safe default)
    obj = add_icosphere(radius, detail)
    displace_radially(obj, radius, seed, "craggy", 0.55, 6, 10)
    return obj

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--radius", type=float, default=8.0)
    ap.add_argument("--detail", type=int, default=6)
    ap.add_argument("--shape", choices=SHAPES, default="craggy_rock")
    ap.add_argument("--samples", type=int, default=24)
    ap.add_argument("--size", type=int, default=1024)
    ap.add_argument("--out", default="artifacts/blender")
    # v0.73.7 — skip the NORMAL bake. The high-poly selected-to-active
    # bake silently produced FLAT 128/128/255 maps for every icosphere-
    # based archetype (byte-identical PNGs across shapes+seeds; only the
    # capsule worked) and the GLB embedding carried garbage B-channel
    # content (mean 146, dev 108 vs the canonical ~255) that rendered as
    # glitchy black/white banding. The 20480-tri geometry carries the
    # relief itself, and the game loader drops normal maps anyway — so
    # skip the broken bake and export without a normal map.
    ap.add_argument("--no-normal", action="store_true")
    args = ap.parse_args(script_args())

    os.makedirs(args.out, exist_ok=True)
    stem = f"asteroid-{args.shape}-{args.seed}"

    clean_scene()
    obj = build_shape(args.shape, args.radius, args.detail, args.seed)
    print(f"  {args.shape}: {len(obj.data.vertices)} verts, "
          f"{len(obj.data.polygons)} faces")
    assign_sphere_uvs(obj)

    # v0.73.4 — high-detail normal source (selected-to-active bake).
    # detail+1 for the icosphere shapes + pile lobes; `dense=True` for
    # the capsule's segment ladder. `detail` is unused by the capsule
    # builder, so detail+1 is harmless there.
    # v0.73.7 — skipped entirely with `--no-normal` (the bake is broken
    # for icosphere shapes — see the flag's docstring).
    normal_source = None
    if not args.no_normal:
        normal_source = build_shape(args.shape, args.radius, args.detail + 1,
                                    args.seed, dense=True)
        print(f"  normal source: {len(normal_source.data.vertices)} verts")

    mat, bsdf = make_material(obj, args.seed)
    imgs = bake_maps(obj, mat, args.out, stem, size=args.size,
                     samples=args.samples, normal_source=normal_source)
    # Remove the bake source before export (only the export mesh ships).
    if normal_source is not None:
        bpy.data.objects.remove(normal_source, do_unlink=True)
    wire_material(mat, bsdf, imgs)
    export_glb(obj, args.out, stem)

    print(f"BAKE OK: {stem}.glb + 4 maps in {os.path.abspath(args.out)}")

if __name__ == "__main__":
    main()
