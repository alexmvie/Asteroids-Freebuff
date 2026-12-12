/**
 * Space-lighting tunables — the single source of truth for the v0.68.0
 * sun system.
 *
 * @fileoverview Mirrors the SSOT pattern of `src/scene/camera-constants.js`
 * and `src/entities/ship-constants.js`: a dedicated module that owns
 * the literal values, with consumers importing the names rather than
 * inlining magic numbers. Adjust here — every consumer follows.
 */

/**
 * Direction of the sun in world space (unit vector). The sun mesh +
 * lights sit at `ship.position + SUN_DIRECTION * SUN_DISTANCE` so the
 * sun is always on the same screen side relative to the ship, no matter
 * which chunk the ship flies through.
 *
 * The chosen vector points up-and-to-the-right-IN-FRONT-LOW, so the
 * player sees a "sun near the horizon" by default in the camera's
 * normal view cone (the camera at ship + (0, 7, +22) looks toward
 * -Z + look-ahead with a 62° vertical FOV centred ~14° below
 * horizontal; sun at ship + (~410, ~136, -640) lands near the top
 * of the visible field, clearly above the play plane).
 *
 * History:
 *   - v0.68.0: z = +0.7, behind follow camera for yaw=0 ships.
 *   - v0.69.0: z flipped to -0.7, in front of camera again.
 *   - v0.69.2: y reduced 0.55 -> 0.15. The v0.69.0 y=0.55 placed the
 *     sun ~33° above horizontal (above the camera's +17° upper FOV
 *     edge) so default-yaw ships saw only the sky glow. The user
 *     complained "ich sehe keine sonnenkugel — vielleicht weil ich
 *     nicht rauf und runterdrehen kann? die sonne sollte aus
 *     unserer 2d ebene sichtbar sein — versatz: nach oben". y=0.15
 *     yields ~10° above horizontal — comfortably inside the FOV.
 *     Side effect: shadows are longer and duskier (cinematic).
 *
 * MUST be a unit vector. The factory does not normalize on read.
 */
export const SUN_DIRECTION = Object.freeze({
  x: 0.45,
  y: 0.15,
  z: -0.7,
});

/**
 * Distance from the ship's position to the sun's position (world
 * units). 800 is far enough that rays from a PointLight with
 * `distance:0` are effectively parallel for the visible asteroid field,
 * yet close enough that the sun is a clearly visible (not microscopic)
 * mesh on screen.
 */
export const SUN_DISTANCE = 800;

/**
 * Radius of the visible sun sphere.
 */
export const SUN_MESH_RADIUS = 30;

/**
 * Radius of the corona/halo sphere. Renders behind the sun sphere with
 * transparent material — gives the sun a soft glow without true bloom
 * post-processing (which v0.68.0 does not have).
 *
 * v0.69.4: bumped 70 -> 100u per user "make sun twice bright" — larger
 * halo extends visibly past the 30u core mesh for a more pronounced
 * soft glow.
 */
export const SUN_CORONA_RADIUS = 100;

/**
 * Intensity of the directional (shadow-casting) sun light. The
 * directional light is the "real" sun for shadow casting; the
 * PointLight + HemisphereLight add fill.
 *
 * Tuned for MeshStandardMaterial with PBR albedo/normal/roughness maps
 * (the asteroid textures). The sun is bright enough to cast defined
 * shadows without washing out the asteroid colors.
 *
 * v0.69.4: bumped 2.6 -> 5.2 per user "make sun twice bright". Doubled
 * to push the asteroid field visibly closer to the illumination limit
 * (white albedo values saturate). HemisphereLight fill unchanged so
 * shaded undersides don’t crush to pure black — the proportional gap
 * between lit and shaded sides widens to look more "sun-washed".
 */
export const DIRECTIONAL_INTENSITY = 5.2;

/**
 * Intensity of the PointLight at the sun position. Per user request
 * ("ein pointlight von dort") — kept as a small omnidirectional
 * contribution with `distance:0` + `decay:0` so it acts like a far-
 * away uniform fill (functionally a DirectionalLight for the visible
 * field, but technically a PointLight so the user's literal request
 * is satisfied). The PointLight does NOT cast shadows — the
 * DirectionalLight handles that with cheaper runtime cost.
 *
 * v0.69.4: 0.45 -> 0.90 per user "make sun twice bright" — doubled
 * to support the doubled directional intensity without deadening
 * shadow contrast.
 *
 * v0.73.6: 0.90 -> 10 per user "setze sun point intensity auf 10".
 * With distance:0 + decay:0 the PointLight acts as a strong
 * omnidirectional fill anchored at the sun. BUT 10 drowned every
 * other fill: lit and unlit sides measured nearly identical
 * (137.7 vs 127.7) — the objects looked flat/uniform — and the
 * hemisphere slider became invisible next to a 10-intensity
 * omnidirectional light.
 *
 * v0.73.8: 10 -> 1.0 rebalance (user "hemi intensity ohne funktion").
 * The point light goes back to a SUBTLE sun-anchored fill; the
 * hemisphere light (now 1.5) owns the shadow-side illumination so
 * its slider has a real 0-2 visible range. Lit/unlit contrast is
 * restored: the directional sun owns the lit side, hemi+ambient
 * keep the shadow side readable.
 *
 * v0.73.14: 1.0 -> 10 (user hardcoded the extracted object-view
 * settings as standard — POINT 10 + AMBIENT 2). With the ambient
 * floor raised to 2 the omnidirectional sun fill no longer flattens
 * the whole surface: the directional sun still owns the lit side,
 * the strong point fill lifts the mid-tones, and the high ambient
 * keeps the unlit side readable. The older flat-look failure mode
 * (point 10 with ambient 0.35) is gone because the shadow side is
 * now carried by the ambient floor instead of the point light.
 *
 * v0.73.15: 10 -> 5 (user "der moon potatoe hat nun auf einmal so
 * einen metall effekt"). POINT 10 + AMBIENT 2 lit the surface from
 * every direction — measured contrast collapsed (object-region
 * std/mean 0.28 vs Bennu ~1.0) and the dark albedo read as flat
 * polished metal. Rebalanced: POINT 5 + AMBIENT 1.0 restores the
 * sun-driven shading contrast (ratio 0.53) while the ambient floor
 * keeps the unlit side clearly readable (28% dark pixels, no
 * pitch-black).
 */
export const POINT_INTENSITY = 5;

/**
 * Intensity of the hemisphere environment fill. Sky/ground colors give
 * a cool→warm gradient so the asteroid shadows are not all the same
 * tone — the underside reads slightly warm (bounced light from the
 * "ground"), the top reads slightly cool (space background tint).
 *
 * v0.69.5: 0.55 -> 0.20 per user "schatten sollten aber eher hart sein
 * im weltraum". Lower hemisphere fill means the directional light's
 * shadow side of each asteroid falls more cleanly toward shadow-tone;
 * the difference between lit and shaded surfaces widens to look more
 * "harsh sun on airless rock" (Star Wars belt aesthetic). Was clamping
 * lit surfaces to albedo saturation while keeping shaded side too
 * washed-out for vacuum realism.
 *
 * v0.71.5: 0.20 -> 0.06 (research-backed). Real asteroids have NO
 * atmospheric fill — the shadow side of a boulder is effectively
 * pitch-black next to sunlit rock (Bennu/Ryugu photos). 0.06 keeps
 * shadowed undersides just barely readable for gameplay while the
 * lit/shaded contrast reads as "vacuum", not "diffuse studio light".
 * Combined with ACESFilmicToneMapping (v0.71.5) the lit side keeps
 * albedo detail instead of saturating.
 *
 * v0.73.3: 0.06 -> 0.22 per user "wir brauchen ein bisschen ambient
 * light weil alles nicht beleuchtete im schwarz absäuft. ich weiss es
 * ist realistisch aber fürs game nicht so gut." Gameplay readability
 * beats strict vacuum realism: shadow sides stay clearly visible while
 * the directional sun still provides the dominant lit/shaded contrast.
 *
 * v0.73.6: 0.22 -> 1.0 per user "das fill und ambient light zeigt fast
 * keine wirkung. die unbeleuchtete seite der objekte bleibt immer
 * dunkel". The hemisphere sky color is dark (#3a3f4a ≈ 0.24
 * luminance), so even 0.22 intensity delivered only ~0.05 of fill —
 * the unlit side read as black. 1.0 gives a clearly visible sky/ground
 * gradient on the unlit hemisphere while the directional sun keeps
 * the dominant lit/shaded contrast.
 *
 * v0.73.8: 1.0 -> 1.5 (user "hemi intensity ohne funktion"). With the
 * point light cut from 10 to 1.0 the hemisphere is now the primary
 * shadow-side light, so its panel slider (0-2) has a clearly visible
 * range instead of being drowned by the omnidirectional fill.
 */
export const HEMISPHERE_INTENSITY = 1.5;

/**
 * Intensity of the pure ambient floor. Small enough that shadows are
 * still clearly visible, large enough that absolute-black zero-pixel
 * areas don't appear in deep crevices.
 *
 * v0.69.5: 0.08 -> 0.04 per user "schatten sollten aber eher hart sein
 * im weltraum". Lower ambient = harder shadow contrast at the cost of
 * slightly darker crevices. The dust/regolith textures still have
 * enough albedo detail that crevices remain readable.
 *
 * v0.71.5: 0.04 -> 0.01 (research-backed). Bare floor so no absolute
 * zero-black pixels appear in the deepest crevices, but the shadow
 * sides of asteroids now fall to near-black — the real "airless
 * rock" look (albedo of carbonaceous asteroids is 0.03-0.10, and
 * with ambient 0.01 the unlit side reads as that dark).
 *
 * v0.73.3: 0.01 -> 0.08 per the same user request as HEMISPHERE_INTENSITY
 * ("alles nicht beleuchtete säuft im schwarz ab"). Pairs with the
 * raised hemisphere so deep crevices and unlit sides never read as
 * pure black in gameplay — the cost is a softer (still visible)
 * shadow edge.
 *
 * v0.73.6: 0.08 -> 0.35 per user "die unbeleuchtete seite der objekte
 * bleibt immer dunkel". The pure-white ambient floor lifts the unlit
 * side off black (0.35 × albedo) so no visible surface ever reads as
 * pitch-black in gameplay — the shadow side stays clearly darker than
 * the sunlit side, but it is readable.
 *
 * v0.73.8: kept 0.35 — pairs with the hemisphere at 1.5 as the
 * shadow-side floor; the point-light cut (10 -> 1.0) restores the
 * lit/unlit contrast without blacking out the unlit side.
 *
 * v0.73.14: 0.35 -> 2 (user hardcoded the extracted object-view
 * settings as standard). Combined with POINT_INTENSITY 10: the
 * ambient floor now carries the shadow side (clearly readable, no
 * pitch-black surfaces) while the point fill at the sun lifts
 * mid-tones on the lit side — the tuned look from the object-view
 * shading panel becomes the game default.
 *
 * v0.73.15: 2 -> 1.0 (metallic-effect fix, see POINT_INTENSITY).
 * The 2.0 white floor flattened the diffuse shading so the dark
 * regolith read as shiny metal; 1.0 still lifts the shadow side
 * off black (v0.73.6 readability requirement) while letting the
 * directional sun's shading gradient show through.
 */
export const AMBIENT_INTENSITY = 1.0;

/**
 * Sun color — slightly warm white (yellow tint, like real sunlight).
 * Applied to DirectionalLight.color + PointLight.color + Sun
 * MeshBasicMaterial.color (so the visible sun matches the lighting).
 */
export const SUN_COLOR = 0xfff8e7;

/**
 * Corona color — warmer yellow for the halo glow sphere.
 */
export const SUN_CORONA_COLOR = 0xffeaa0;

/**
 * HemisphereLight sky color (read from the +Y half).
 */
// v0.72.0 — de-blued hemisphere sky. Was 0x4a6a9e (cold blue): the blue
// fill read onto every asteroid shadow side as an unphysical cyan aura
// (NASA photos of Bennu/Ryugu show pitch-black shadow sides — the only
// light in a vacuum comes from the sun + faint warm interplanetary dust
// scattering). Warm dark gray keeps the shadow side near-black while
// still lifting it off pure black for readability.
export const HEMISPHERE_SKY_COLOR = 0x3a3f4a;

/**
 * HemisphereLight ground color (read from the -Y half).
 */
export const HEMISPHERE_GROUND_COLOR = 0x4a3528;

/**
 * AmbientLight color — pure white (let the fill color be decided by
 * the hemisphere + sun).
 */
export const AMBIENT_COLOR = 0xffffff;

/**
 * Shadow map resolution (pixels per side). 2048² is enough for clean
 * shadows on large asteroids without crushing the framerate.
 */
export const SHADOW_MAP_SIZE = 2048;

/**
 * Orthographic shadow camera bounds (half-side, world units). The
 * shadow frustum is `+/- SHADOW_FRUSTUM_HALF_SIZE` around the ship in
 * each axis.
 *
 * v0.77.0 — 300 → 90 (600u × 600u → 180u × 180u volume). The old
 * 600u box meant the shadow pass re-drew almost the whole streamed
 * field every frame, for shadows that are only readable near the
 * camera. 180u still covers the ship plus ~2 chunks of play space, and
 * it RAISES shadow quality: 2048² over 180u is ~11.4 px/world-unit
 * (was ~3.4), so a 16u asteroid's shadow spans ~182 pixels instead of
 * ~54. Anything outside the box simply stops casting a shadow — the
 * player cannot see those shadows anyway.
 */
export const SHADOW_FRUSTUM_HALF_SIZE = 90;

/**
 * v0.77.0 — distance (world units, from the camera) beyond which an
 * asteroid stops being a shadow CASTER entirely. Set well beyond the
 * frustum's half-size (90) so no shadow that is inside the box can be
 * lost: 90·√2 ≈ 127 is the box's horizontal diagonal, and 150 leaves
 * margin for the light direction. Asteroids between the box edge and
 * this radius are culled by the frustum test anyway; this flag also
 * skips objects BEHIND the camera, which the frustum test only catches
 * per-light, not per-view.
 */
export const SHADOW_CAST_DISTANCE = 150;

/**
 * v0.77.0 — the pre-v0.77 shadow frustum half-size (600u box). Kept for
 * exactly one consumer: the `?legacy=1` A/B measurement path in
 * `src/main.js`, which restores the old shadow coverage so before/after
 * numbers come from the same build. Do not use for gameplay tuning.
 */
export const SHADOW_LEGACY_FRUSTUM_HALF_SIZE = 300;

/**
 * Shadow camera near/far (world units). Near is the closest depth the
 * shadow camera should consider (must be > 0 for orthographic); far
 * must reach beyond the sun's offset distance or shadows near the
 * far edge will clip.
 */
export const SHADOW_NEAR = 0.5;
export const SHADOW_FAR = SUN_DISTANCE * 1.5;
