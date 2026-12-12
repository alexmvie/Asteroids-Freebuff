# Credits

Third-party assets used in this project, with their required attribution.

## Background nebula — `public/bgnebula/bgnebula-2.png` (and `bgnebula-2k.png`)

**Subject:** user-generated equirectangular skydome / background nebula for the 3D Asteroids game.

**Source:** created with **Nano Banana** (Google's Gemini image model). The user provided the prompt and Gemini rendered the image at 2912×1440 px as an equirectangular projection.

**Files:**

- `public/bgnebula/bgnebula-2.png` — 2912×1440, PNG (lossless), 4.7 MB. Used as the default 2K variant.
- `public/bgnebula/bgnebula-2k.png` — 1024×506, PNG (lossless), ~400 KB. Used by `pickNebulaUrl()` for `navigator.connection.saveData` / `prefers-reduced-data` clients.

**Aspect-ratio note:** the source is **2.02:1 (2912×1440)**, essentially the standard equirectangular 2:1 (the 1% deviation is invisible at game scale). Three.js's `EquirectangularReflectionMapping` uses the texture as-is.

**Provenance / iteration history:**

1. **v0** — Wikipedia Horsehead Nebula image (dropped: returned 404).
2. **v0'** — ESA/Hubble Horsehead `heic1307a.jpg` (dropped: still 404; would have needed offline aspect-ratio crop).
3. **v0''** — ESA/Hubble Carina `heic0707a.jpg` (CC-BY-4.0, processed to 4096×2048 JPEG). Removed in favor of user-generated content.
4. **v1** — Nano Banana skydome `skydome-1.png` (2816×1536, 1.83:1 aspect ratio, caused a small non-uniform longitude scale on the sphere).
5. **v2 (current)** — Nano Banana `bgnebula-2.png` (2912×1440, 2.02:1 — essentially 2:1). See `AGENTS.md` → Nebula background for the full data-flow / streaming context.

**License / attribution:** user-generated for this project. No third-party license required; credit to "Nano Banana (Google Gemini)" is appreciated in any downstream distribution.

## Real asteroid shape models — `public/models/asteroids/*.glb`

**Subject:** the five asteroid bodies the game field is built from (v0.79.0). Every body keeps its **real photographic albedo** (and, at build time, its real normal map).

| Game shape | Body | Mission / instrument | Public source |
|---|---|---|---|
| `spinning_top` | (101955) Bennu | OSIRIS-REx OLA v21 shape model | NASA SVS 5069: `bennu_OLA_v21_PTM_very-high.glb` (geometry, near tier) + science.nasa.gov `Bennu_1_1.glb` (photo albedo) |
| `rubble_pile` | (25143) Itokawa | Hayabusa shape model | NASA 3D Resources `Itokawa_1_1.glb` |
| `elongated_potato` | (433) Eros | NEAR Shoemaker shape model | NASA 3D Resources `Eros_1_10.glb` |
| `craggy_rock` | Phobos | Mars Express / MOLA model | NASA 3D Resources `24878_Phobos_1_1000.glb` |
| `cratered_potato` | (4) Vesta | Dawn FC HAMO model | NASA 3D Resources `Vesta_1_100.glb` |
| `comet_nucleus` | 67P/Churyumov-Gerasimenko | Rosetta SPC shape model (SHAP2, 1 M plates) | PDS/PSA Rosetta SHAPE archive via SBN `cg_mspcd_shap2_001m_cart.obj` |
| `contact_binary` | (4179) Toutatis | Goldstone radar model (Hudson et al. 2003, 39 996 facets) | PDS SBN radar shape models `4179toutatis2.tab.obj` |
| `dwarf_planet` | (1) Ceres | Dawn SPC model | NASA 3D Resources `Ceres_1_1000.glb` |

**Download URLs** (public domain):

```
https://svs.gsfc.nasa.gov/vis/a000000/a005000/a005069/bennu_OLA_v21_PTM_very-high.glb
https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/b/Bennu_1_1.glb
https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/i/Itokawa_1_1.glb
https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/e/Eros_1_10.glb
https://assets.science.nasa.gov/content/dam/science/psd/mars/resources/gltf_files/24878_Phobos_1_1000.glb
https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/v/Vesta_1_100.glb
https://sbn.psi.edu/pds/shape-models/files/67P/cg_mspcd_shap2_001m_cart.obj
https://sbn.psi.edu/pds/shape-models/files/RADAR/4179toutatis2.tab.obj
https://assets.science.nasa.gov/content/dam/science/psd/solar/2023/09/c/Ceres_1_1000.glb
```

The PDS/PSA 67P model is a joint ESA/NASA archive product: credit "ESA/Rosetta/MPS for OSIRIS Team". Nothing here is share-alike.

**Watertightness.** Every source is welded (`remove_doubles`) and hole-filled in the bake before decimation. Without that step, the glTF importer's UV/normal seam splits make collapse decimation shrink each face island on its own and tear the body open (measured up to 499 boundary edges per near tier — visible holes). `scripts/blender/audit_asteroid_meshes.py` re-checks the baked GLBs and `scripts/optimize-asteroid-glb.mjs` drops stray triangles; all 8 files now report **0 boundary edges** (checked byte-wise, not through an importer).

**Size.** The library is 4.8 MB (was 17.6 MB). The bake writes **WebP** textures (quality 82, no PNG fallback) at 512×256 albedo / 512² normal, and `scripts/optimize-asteroid-glb.mjs` stores the geometry with **KHR_mesh_quantization** (POSITION int16, NORMAL int8, TEXCOORD_0 uint16 — 16 instead of 32 bytes per vertex). three.js r160 reads that extension natively, so no Draco/Meshopt decoder is downloaded.

**Processing** (all offline, reproducible): `scripts/blender/build_asteroid_library.py` imports each GLB, normalizes it to a unit radius, caps the geometry at 260 k triangles, builds 3 shape variants (identity + 2 low-frequency normal-direction warps), and decimates each variant to 4 LOD tiers (280 / 1100 / 4000 / 10 000 triangles) with smooth shading. Every tier gets spherical UVs, the real photographic albedo is baked onto them (768×384 equirect), and the other two variants use the same map rolled by a third and two thirds of a turn, so the texture does not repeat. A tangent-space normal map (512×512) is baked per variant from the warped high-poly mesh, so the OLA boulder relief survives at every tier. Output: one GLB per archetype, 12 meshes + 3 materials (albedo + normal each), 0.2–0.9 MB after the optimizer.

**Bennu near tier:** the geometry comes from the 322 MB `bennu_OLA_v21_PTM_very-high.glb` (17.9 M triangles, no UVs, no textures). It is decimated to the 150 k bake cap, and the photo albedo is transferred from the textured 2.7 k-triangle `Bennu_1_1.glb` by a selected-to-active bake.

**Bodies without a photo map:** 67P and Toutatis ship as bare clay meshes (no UVs, no textures). Their albedo is generated in the bake as a seamless dark regolith (base 0.085 / 0.105 sRGB), and the real relief still comes from the baked normal map. Ceres uses its bundled `Ceres_1_1000.glb` texture like the other NASA bodies.

```sh
blender -b --python scripts/blender/build_asteroid_library.py -- \
  --src /path/to/nasa-glbs --out public/models/asteroids
```

**License:** NASA-produced media and PDS/USGS shape models are in the **public domain** (NASA Media Usage Guidelines; USGS Astropedia marks the mosaics "public domain"). Credit the missions above when redistributing.

The normal maps that ship inside the source GLBs are NOT used: they are baked for the original mesh and decimation invalidates their tangent basis. The GLBs therefore carry maps re-baked by the script against the spherical UVs of the final mesh.

## Asteroid PBR texture set — `public/textures/asteroid-{albedo,normal,roughness,bump}.png`

**Subject:** rocky asteroid PBR texture set used by the `MeshStandardMaterial` on every asteroid body (noisy icosphere + capsule). The user provided a single 2048×2048 atlas which is split into 4 separate textures at build time.

**Source atlas:** created with **Nano Banana** (Google's Gemini image model). The user provided the prompt and Gemini rendered the image at 2048×2048 px as a **2×2 texture collection** (left-to-right, top-to-bottom reading order: albedo, normal, roughness, bump) with a ~10 px black outline separating the quadrants.

**Atlas layout (2048×2048):**

```
+---------------+---------------+
|   albedo      |   normal      |   1018x1019
|   (sRGB)      |   (linear)    |
+---------------+---------------+
|   roughness   |   bump        |   ~1018x1018
|   (linear)    |   (linear)    |
+---------------+---------------+
```

**Files (cropped + resized to 1024×1024 each, power-of-two):**

- `public/textures/asteroid-albedo.png` — 1024×1024, ~1.8 MB. sRGB color.
- `public/textures/asteroid-normal.png` — 1024×1024, ~2.0 MB. Linear data (`NoColorSpace`).
- `public/textures/asteroid-roughness.png` — 1024×1024, ~2.0 MB. Linear data (`NoColorSpace`).
- `public/textures/asteroid-bump.png` — 1024×1024, ~1.4 MB. Linear data (`NoColorSpace`).

**Crop + resize commands** (one-liners, run from project root):

```sh
# Each crop uses a 1px margin from the separator so the black
# outline never enters the final material. The `!` forces exact
# 1024×1024 (without it ImageMagick preserves aspect ratio and
# can land at 1023×1024, which loses mipmap support).
magick public/textures/asteroid-1.png -crop 1018x1019+0    +0    +repage -resize 1024x1024! public/textures/asteroid-albedo.png
magick public/textures/asteroid-1.png -crop 1019x1019+1029 +0    +repage -resize 1024x1024! public/textures/asteroid-normal.png
magick public/textures/asteroid-1.png -crop 1018x1018+0    +1030 +repage -resize 1024x1024! public/textures/asteroid-roughness.png
magick public/textures/asteroid-1.png -crop 1019x1018+1029 +1030 +repage -resize 1024x1024! public/textures/asteroid-bump.png
```

The `public/textures/asteroid-1.png` master atlas can be kept as-is or deleted once the 4 crops are committed; the runtime never references it.

**Color-space discipline.** Three.js applies the sRGB gamma curve to color textures and the *inverse* to data textures. Mixing these up silently ruins the look: an albedo loaded as linear washes out, a normal loaded as sRGB double-decodes. The lazy loaders in `src/entities/asteroid.js` set `colorSpace` per texture:

- `getAsteroidAlbedo()` — `SRGBColorSpace`
- `getAsteroidNormal()` — `NoColorSpace`
- `getAsteroidRoughness()` — `NoColorSpace`
- `getAsteroidBump()` — `NoColorSpace`

**Material setup** (`src/entities/asteroid.js`):

```js
new THREE.MeshStandardMaterial({
  map: getAsteroidAlbedo(),
  normalMap: getAsteroidNormal(),
  roughnessMap: getAsteroidRoughness(),
  bumpMap: getAsteroidBump(),
  metalness: 0.1,
  roughness: 0.9,  // icosphere; 0.85 for capsule — becomes a multiplier
                    // when roughnessMap is set
  bumpScale: 0.05, // subtle relief; tunable per-material
  flatShading: true,
})
```

**UV mapping:**

- The **noisy icosphere** body inherits its UV attribute from the underlying `IcosahedronGeometry` (built-in spherical projection — no extra work).
- The **capsule** body uses a custom cylindrical unwrap: `U = atan2(z, x) / (2π) + 0.5` (longitude, [0, 1)), `V = (y - yMin) / (yMax - yMin)` (latitude, [0, 1]). See `Capsule.computeUVs()` in `src/geometry/capsule.js`. Called AFTER `geom.jitter(...)` so the UVs align with the displaced surface.

**Regression tests** in `tests/asteroid-textures.test.js`:

- All 4 files exist, are non-trivial (>100 KB), and have a valid PNG signature.
- All 4 are exactly 1024×1024 (power-of-two, full mipmap support).
- The black separator outline is not in any crop (no pure-black corner pixels in any of the 4 maps).

**License / attribution:** user-generated for this project. No third-party license required; credit to "Nano Banana (Google Gemini)" is appreciated in any downstream distribution.
