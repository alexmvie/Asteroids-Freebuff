## v0.97.0 — Baked-Asteroiden-Library, opake Riesen, neue Planetentexturen

- **Asteroiden-Library neu gebaut** (`scripts/blender/build_baked_asteroid_library.py`): alle 8 Archetypen × 3 Varianten × 4 LODs (256/1088/3968/10176 Tris) mit dem Blender-Baked-Rezept (LOLA-DEM, equirect UV-Sphäre, 1024×512 Lunar-Albedo, 1024×1024 analytische Normal-Map, WebP q84, je Variante eigenes Material, Geometrie auf max. Radius 1.0 normiert). Ersetzt die blurry/dunklen NASA-Foto-GLBs (512×256-Albedo, dunkle 67P/Toutatis). `manifest.json` LOD-Liste auf 4 Einträge korrigiert. Viewer + Spiel: `baked_*_v0`, 1024×512 Map + Normal, 0 Fehler.
- **Riesen-Asteroiden** (r > 300u): kein transparentes/fog-freies Clone-Material und kein Opacity-Fade (3R..10R) mehr — geteiltes opakes Material mit Scene-Fog; am 10.5R-Stream-Rand (≥ 3150u) ist der Nebel undurchsichtig (< 1e-13), Riesen tauchen also aus dem Nebel auf statt als dunkler Geist einzublenden. `GIANT_FADE_INNER/OUTER_FACTOR` entfernt.
- **Planeten**: `makePlanetTexture` neu (1024×512, nahtloses 3D-Value-Noise-FBM auf Kugelrichtung; Gasriesen ab 3000u: turbulente Breitenbänder + Sturm-Ovale + dunkle Bänder; Gesteinsplaneten: Kontinente, Krater-Mottling, Polkappen; Tonwert 38..216). Material `color 0xb8b8b8`, `emissiveMap` + `emissiveIntensity 0.48` → Kontrast bleibt unter ACES erhalten, Nachtseite lesbar.
- **Geprüft:** `npm test` 856/856, `npm run build` sauber; Playwright (0 Konsolenfehler): Kestrel I/II/III (Gestein orange, Gasriesen blau/creme mit Ringen), Zadajoth, Phiojouk, Yakouxios, Xizouceon 2; Rieser live opak/texturiert (`fog:true, transparent:false, sharedAssets:true`); Asset-Viewer Asteroiden mit neuen Maps.

---
## v0.96.0 — Sternsysteme, Galaxiekarte + Hyperjump, Himmelskörper (Planeten, Black Holes, Magnetare)

- Neu: `src/world/galaxy-constants.js`, `src/world/galaxy.js` — unbegrenztes Sektorgitter, jeder Sektor ein deterministisches Sternsystem (Name, Typ, Seed, Sternfarbe, Körper); Heimat `(0,0)` = Kestrel mit `INITIAL_SYSTEM_SEED` + Station. Typen: planetary (52 %), asteroid_belt (22 %), black_hole (13 %), magnetar (13 %); `getJumpTargets` = 8 Nachbarn.
- Neu: `src/systems/galaxy-navigation.js` (Current/Jump/Reset), `src/systems/celestial-bodies.js` (Planeten mit prozeduraler Textur + Ringen, Black Hole mit Akkretionsring, Magnetar mit Strahlen; Stern-Rig per `lighting.setStarVisual`), `src/ui/star-map.js` + HTML/CSS (System-Chip, Sternkarte mit `J`, Jump-Fade).
- `asteroid-field.js`: `setSystem(seed)` + `getSystemSeed()`; `scene.js`: `snapCamera()`; `space-lighting.js`: `setStarVisual()`.
- `main.js`: `applySystem()`, `requestHyperjump()` (Fade → Systemwechsel, Schiff/Piraten reset, Kamera-Snap), Reset → Kestrel, Nebel mit `currentSystem.seed`, `window.__app.debug.galaxy`.
- Geprüft: `npm test` 853/853, Build sauber; Playwright: Karte öffnet mit 8 Zielen, Klick auf Black Hole (0,1) Phiojouk wechselt System (Station/Sonne aus, Feld neu), Rückjump nach Kestrel ok, 0 Konsolenfehler; Screenshots Kestrel/Karte/Black Hole/Magnetar/Planetensystem geprüft.
- Grenzen: Körper statisch (keine Kollision/Landung/Bahn), Riesen können Körper überlappen, kein Floating-Origin-Rebase.

---
## v0.95.3 — Asteroiden poppen nicht mehr / wachsen nicht mehr wie Seifenblasen

- Ursache: Chunk-Spalte mit R=4 entstand bei 800u (Fog 12,6 % Licht), Fade-Band 600..800u → Körper wurden im sichtbaren Bereich von 0 auf volle Größe skaliert; 300u-Körper zusätzlich mit naher Kante 300u näher.
- `BUBBLE_RADIUS_CHUNKS` 4 → 8 (17×17 = 289 Chunks): Add/Evict erst bei ≥ 1600u.
- Fade auf Oberflächenabstand (`cameraDist − radius`): 1100u voll → 1300u null (= 1600 − `ASTEROID_FIELD_MAX_RADIUS`), Guard im Modul; `mesh.visible = false` bei Fade 0.
- Live: Adds 1599..2461u, Removes 1604..2483u, Skalierung nur ab Oberfläche 1085u (Fog ≤ 2,2 %), 0 Konsolenfehler; `npm test` 845/845, Build sauber.

---
## v0.95.1 — Baked Asteroids: echtes DEM-Relief + analytische Normal-Map für alle sechs; NASA-Library cleanup

- `scripts/blender/build_baked_asteroids.py` (headless) baut alle sechs Baked-GLBs aus `artifacts/moon-data/` neu: UV-Sphärengitter mit getrennter u-Naht, form-spezifischer sternförmiger Basiskörper, radiale LOLA-DEM-Verschiebung, analytische 2048×1024-Tangent-Normal-Map, 1024×512 Mond-Albedo, WebP-GLB (~2.4 MB). Mond-Kartoffel ELONG 1.32 → 1.14.
- `src/systems/showcase.js`: Baked-Einträge alle `texSet: null` + `tint`; Loader wendet `tint` auf `material.color` an.
- `scripts/clean-asteroid-glb.mjs`: entfernt lose Dreiecksinseln aus der NASA-Library (Bennu `spinning_top` Variante 3: 2 Inseln à 12 Tris je Tier, 48 Tris gesamt).
- Audit: 0 Randkanten, 0 Non-Manifold, 0 degenerierte Tris in allen 6 Baked- und 8 NASA-GLBs; 845/845 Tests, Build sauber.

---
## v0.92.0 — Asteroiden-Skala 6u..30 000u, nicht-kugeliges Feld, Riesen-Streaming

**User:** "wir brauchen im space viel mehr asteroiden die NICHT wie eine kugel aussehen. die grösse der asteroiden ist noch immer zu klein. mach eine neue skala. die ganz grossen sollen nochmal um faktor 100 grösser sein. dann mach abstufungen bis zur aktuellen keinen grösse. verteile die abstufung realistisch und auch die anzahl der generierten asteroiden prozentuell. also weniger grosse mehr mttlere noch mehr kleine."

**Skala:** 12 geometrische Bänder (~2,15×/Schritt) von 6u bis 30 000u (100× die alte 300u-Decke): sechs Feldbänder (6–9, 9–16, 16–30, 30–60, 60–140, 140–300u; Design-Budgets 62,4 / 20,4 / 10 / 4,6 / 2,1 / 0,5 %, Summe 100) und sechs Riesenbänder (300–650 … 14000–30000u; echter Mengenanteil `giantShare` = fill/pitch²: 85,59 / 11,58 / 2,02 / 0,54 / 0,19 / 0,08 %, Summe 100). `MAX_ASTEROID_RADIUS` 300 → 30 000. Feldbänder werden weiter pro Chunk gestreamt (`generateChunk`), Riesen laufen über einen eigenen, deterministischen Gitter-Placer + `collectGiantsNear` (10,5×Radius Stream-Radius) im `asteroid-field`.

**Dichte:** Ziel 5 → 7 Körper/Chunk, Bunch-Gate dichter (Floor 0,12→0,34, Gain 1,5→2,1, Cloud-Cut 0,45→0,40), Kalibrierung neu gemessen: große Stichprobe (25×25 Chunks, 4432 Körper) 7,09 Körper/Chunk, gemessener Mix 55,0 / 25,9 / 13,0 / 4,4 / 1,4 / 0,3 % (Chips verlieren durch die Same-Band-Hash-Regel mehr Kandidaten, 16–300u-Fills kappen bei 95 %); 9×9-Startblase: 462 Feldkörper (5,70/Chunk), min. Oberflächenabstand 6,09u, 0 im Spawn-Void.

**Nicht kugelig:** `SHAPE_WEIGHTS` = 8/10/16/18/20/12/12/4 (78 % nicht-kugelige Archetypen: rubble_pile, elongated_potato, craggy_rock, comet_nucleus, contact_binary), `SCALE_JITTER` 0,14 → 0,62 (längste Achse bleibt 1,0 → Treffer-Sphäre v0.89.0 gültig, kürzeste Achse bis ~0,53; Treffer-Sphäre umschließt die gequetschte Silhouette dadurch bewusst). Live: 78,6 % nicht-kugelige Formen.

**Riesen:** eigenes Mesh im feinsten LOD, Material-Klon pro Entity mit `fog:false, transparent:true`, castShadow aus, Opazitäts-Fade 3R..10R (kubisch), ein Treffer zerstört, `dispose()` gibt das Material frei; Feldkörper weichen jedem Riesen aus; Kamera far 360 000. Am Ursprung 12 Riesen (390–23 067u Radius), inkl. 100×-Riese `g-11-0--3` (18 225u, 8,0R, 14,2° scheinbar) am Starthimmel. Neu `field.removeEntity()`: zerstörte Riesen werden gemerkt und tauchen nach Wegfliegen nicht wieder auf (`tests/asteroid-field.test.js`).

**Geprüft:** `npm test` 835/835 grün, `npm run build` sauber, `node scripts/measure-field.mjs` (Abstände: Feld–Riese 1507,8u, Riese–Riese 355,2u), Playwright live: Entities inkl. 12 Riesen, 0 Konsolenfehler, Screenshots geprüft. Offen/bewusst: Riesen zerfallen nicht, AI-Ausweichen vor Riesen, Broadphase effektiv O(n²) durch 60 006u-Zelle, Riesen-Explosion bei 300u geklemmt.

## v0.78.0 — Demo-AI: 60-fps-Video, ruhige Powerup-Jagd (kein Zickzack, kein Orbit)

**User:** "Nimm ein kurzes Video vom Demo-Modus mit voller Framerate auf und prüfe, ob die Powerup-Jagd visuell ruhig wirkt — keine engen Kreise, kein Zickzack. Tune die Sammel-Geschwindigkeit, wenn es noch unruhig aussieht."

**Aufnahme:** Playwright/Chromium (neuer Headless-Modus) ohne VSync-Limit → 99,6 fps CDP-Screencast, daraus ein echtes 60-fps-CFR-Video (1199 Frames, 1198 eindeutig, 1280×720, 20 s). Dateien: `artifacts/demo-60fps/demo-60fps.mp4`, `telemetry.json`, `capture-stats.json`; reproduzierbar mit `node scripts/capture-demo-60fps.mjs --seconds 20 --wait-near`. Der alte 13–18-fps-Wert kam von `headless-shell`; mit `--disable-frame-rate-limit` fiel der Screencast auf 52 fps.

**Befund (vorher, 18 s):** 1,3 Steuer-Umkehrungen/s, 44,9°/s Nasenbewegung, Gierrate p95 266°/s, ein 66°-Orbit. Die Nase sägte mit ~1,5 Hz ±30–40° — Bang-Bang-`sign(err)` plus 0,2 s Gier-Trägheit.

**Drei Änderungen:**
1. **Gierraten-Dämpfung** (`yawCommandFromErrorDamped`): Ziel-Gierrate `−err/0,18`, geklemmt auf `YAW_SPEED`; gedreht wird nur, solange die Ist-Rate (`ship.angularVelocity` → neues `aiAngularVelocity`-Argument) davon abweicht.
2. **Nahbereichs-Verfolgung < 10 u:** Nase direkt auf den Pickup mit voller Drehrate. Der Geschwindigkeitsfehler-Vektor zeigt im Orbit ~20° außerhalb der Ziellinie und hielt sonst einen stabilen 772°-Orbit bei 6,5 u.
3. **Realistische Anflugkurve:** `COLLECT_BRAKE_DECEL` 55→25, Floor 18→10. 55 unterstellte eine Bremsverzögerung, die das Schiff ohne Rückwärtsschub nicht hat; es kam mit ~60 u/s in die letzten 20 u und musste ausholen.

**Nachher (20 s, ausgelieferter Clip):** 0,13 Umkehrungen/s, 2,9°/s Nasenbewegung, Gierrate p95 19°/s, max. Orbit-Sweep 2°, **2/2 Jagden, 2 Powerups** (Zähler 2→4); ein separater 4-Jagd-Lauf maß 0,29 Umkehrungen/s, 7,5°/s und 10° Orbit.

**Nachtrag (Audit) — Nahbereich flatterte noch:** Die Fly-through-Entscheidung kippte an der 5-u-Toleranz, während die Nase ~90° daneben stand; die Soll-Geschwindigkeit sprang 54→38 u/s und damit das Steuervorzeichen (5–7 Umkehrungen pro Zugriff). Der Boost ist jetzt stetig (`closing · max(0, 1 − miss/5)`, kein Cruise-Deckel für einen bereits laufenden Pass) → 1 Umkehrung im selben 80-u-Seitenzugriff; ein exakter 200-u/s-Pass behält sein Tempo. Die unerreichbare `COLLECT_COAST_DIST=5 u`-Schwelle (innerhalb der 6,5-u-Greifweite) ist entfernt. Neue Pins: der 7,4-u-Orbit-Zustand greift in 0,47 s bei 60/120/144 Hz ohne Schleife; der 80-u-Seitenzugriff bleibt ≤2 Umkehrungen.

**Sim:** 15/15 Szenarien, 72er-Raster (3 Distanzen × 4 Offsets × 3 Geschwindigkeiten × Drift): 1/72 über 360° (130 u/s + driftender Pickup), Median 3,1 s. Die Greifweite im Sim/Test war veraltet: 5,5 → 6,5 u (`SHIP_RADIUS` = 3,0, nicht 2,0). `sim-collect.mjs` misst jetzt `yawFlips` und `noseTravelDeg`.

**Tests:** 2 neue Pins (Gegenlenken bei vorhandener Gierrate; kein Gier-Limit-Zyklus auf 250 u) — **747/747 grün, Build sauber**.

## v0.75.0 — Demo-AI: Powerup-Verfolgung neu (Intercept + Velocity-Matching + Eile)

**User:** "ich sehe es gibt noch immer schwächen im demo modus beim verfolgen und sammeln von power ups. analysiere und optimiere das"

**Messung zuerst** — `scripts/sim-collect.mjs` (spiegelt die Ship-Physik exakt) + ein Playwright-Lauf gegen den Dev-Server (Ship reset, Pickup an festem Offset spawnen, Zeit bis zum Einsammeln messen).

**Alter Controller (v0.74.0, Glide-Gesetz `v = k·d`)** — zu langsam, zu kurvig:

| Szenario | vorher | nachher |
|---|---|---|
| head-on 120u | 6.92s | 3.18s |
| lateral 100u | 5.92s | 2.53s |
| drift | 6.55s | 3.00s |
| real-near-miss | 3.33s, 0.41 Orbit | 1.27s, 0.13 Orbit |
| fast-side 300u | 6.97s, 1.43× Pfad | 2.87s, 1.01× Pfad |
| behind-away | 7.85s | 5.28s |

**Neuer `collectBehavior`:**

1. **Drag-korrigierter Intercept** — `predictCollectIntercept` nutzt die geschlossene Form `v0·(1−e^(−k·t))/k` mit `k = POWERUP_PUSH_DRAG`. Die alte lineare Extrapolation (`v0·t`) zielte auf einen Punkt, den der weggestoßene Pickup nie erreicht (20 u/s Schub: linear 125u, real ~106.4u Endlage).
2. **Velocity-Matching** — `desiredVel = Richtung · min(cruise, sqrt(2·55·d) + 18)`; Nase zeigt auf `desiredVel − velocity`, Schub innerhalb 0.45 rad. Eine Regel deckt Beschleunigen, Retro-Bremsen (entlang der eigenen Geschwindigkeit statt weg vom Ziel) und Einlenken ab. Schub läuft jetzt auch **während** der Kurve (alter Code: nur bei < 0.2 rad Facing-Fehler).
3. **Fly-through** unter 5u Pass-Distanz: Geschwindigkeit halten — ein direkter Vorbeiflug ist der schnellste Griff. Die Decision trägt dafür jetzt ein `flyThrough`-Flag.

**Audit-Nachbesserung:** Ein zuerst gebauter Eile-Pfad (`powerupTtl` → Cruise-Cap bis `MAX_SPEED`) wurde als im Spiel unerreichbar entfernt — bei 20 s DEMO-Lebensdauer und 600u Chase-Cap reicht die Reisezeit immer. Ebenso: `POWERUP_PUSH_DRAG` liegt jetzt in `src/entities/powerup-constants.js` (der reine Brain importiert nicht mehr die Three.js-Entity), und eine NaN-Pickup-Position wird ignoriert (vorher drehte das Schiff endlos).

**Live-Messung (headless, 17.8 fps → 0.59× Spielzeit)**: ahead-250 4.7s, behind-200 4.2s, side-150 3.1s, far-450 7.0s, ahead-80 3.2s — alle eingesammelt, 0–5 % Evade-Störung.

**3-Minuten-Soak mit natürlichen Spawns** (13 fps headless → 0.43× Spielzeit = 78 s Spielzeit): 8 Spawns, **7 eingesammelt**, 1 abgelaufen; Spawn→Einsammeln min 1.2 s / Median 4.0 s / max 14.9 s (Spielzeit).

**Tests:** alte Glide/BRK-Pins durch Velocity-Matching-Pins ersetzt (Beschleunigen, Retro-Brake, Fly-through, 12u-Fehler bremst, HURRY) + Drag-Modell-Test + Guard-Test für kaputte Pickup-Positionen; **735/735 grün, Build sauber**. `scripts/sim-collect.mjs` bekam `powerupTtl` + 5 realistische Szenarien + EXPIRED-Status. `window.__app` bekam `bus`/`stateMachine`/`demoAi`/`powerupSystem` als Debug-Handles.

## v0.73.18 — Albedo-Fix + LOD-Hide + 3 Bugs geschlossen

**User report (Screenshot):** "was soll das sein?" — vertikale Naht + dunkles Objekt rechts + weiße Textur auf Moon Potato.

**Drei unabhängige Probleme, alle gefixt:**

1. **Albedo fehlte (weißer Moon Potato)** — fix-glb-uv.mjs berechnete Image-Offsets aus Längen, ignorierte Blender-Alignment-Padding (3 Bytes). GLTFLoader decodierte Base-Color-PNG nicht → material.map=null.
   - Fix: Relative Offsets (rel = origBv.offset - origImgStart) beibehalten.
   - Verifiziert: ImageBitmap 2048×1024 als material.map geladen.

2. **Dunkles Objekt rechts** — hideGameObjects() übersprang LODs (nur isMesh/Points/Line). Game-Loop LOD.update() setzte Kinder wieder sichtbar. Die überlagerten den Moon Potato.
   - Fix: hideGameObjects() setzt auch LOD.visible=false. Versteckter LOD-Elternteil blockiert Rendern aller Kinder.
   - Verifiziert: 0 extraVisible (vorher 14+).

3. **Vertikale Naht** — UV-90°-Rotation + Normal-Map-Pol-Pinch + Wrap-Vertex-Split (v0.73.17), aber Albedo-Lücke (Punkt 1) machte Naht unsichtbar. Nach Albedo-Fix: Pixel-Scan bestätigt 0 Seams.

**Dateien:** scripts/fix-glb-uv.mjs (relative Offset-Rechnung), src/systems/showcase.js (LOD-Hide), LOG.md.

---

## v0.73.17 — Moon Potato seam fix: UV-Korrektur (Blender Exporter Cache) + Normal-Map Pol-Pinch + Wrap-Vertex-Split

**User report:** "der blender asteroid hat noch immer eine sichtbare naht in der textur"

### Drei unabhängige Probleme, alle gefixt

**1. GLB-UV-War 90° rotiert (Hauptursache der vertikalen Naht)**
build_uv2.py setzte korrekte UVs im Blender-Mesh (u=atan2(y,x)/2π+0.5, v=asin(z)/π+0.5 → Textur-Pole auf Mesh-Polen ±Z). Der Blender-5.x-glTF-Exporter exportierte aber die gecachten create_uvsphere-UVs aus dem Evaluator-Depsgraph (Textur-Pole bei ±Y, 90°-Rotation zur Geometrie). Die dunkle Mond-Äquator-Bande lief dadurch durch die Objektmitte. **Beweis:** Korrelation Blender-UVs vs corrected 0.99, GLB-UVs vs corrected 0.006, vs uvsphere 0.999. **Fix:** `scripts/fix-glb-uv.mjs` (GLB-Post-Processing, überschreibt UVs deterministisch aus den Positionen — umgeht den Exporter komplett).

**2. Normal-Map Pol-Pinch (horizontale Linie am +Z-Pol)**
Die analytische Normal-Map kopierte die v-Gradienten der Pol-Zeilen (h_v[0,:]=h_v[1,:]), erzeugte eine harte Kante in rows 1010-1022 (Gradient 24-30 vs interior 11). Am +Z-Pol (in der Default-Ansicht nahe Bildmitte) zog die Pol-Pinch diese Kante als horizontale Linie. **Fix:** h_v[0,:]=0, h_v[-1,:]=0 (am Pol ändert sich die Höhe nicht mit v).

**3. Wrap-Interpolation (vertikale Naht an der −X-Meridian)**
Die 262 Triangles über den u-Wrap (u=0.996 zu u=0) interpolierten im Fragment-Shader linear durch u=0.5 → zeigten die Textur-Mitte statt der Wrap-Region (1.4° breiter Streifen). **Fix:** Vertex-Split im GLB-Post-Processing: 131 Low-u-Vertices (u<0.1) dupliziert mit u+1, Index-Buffer umgebunden. 262→0 echte Wrap-Crossings.

### Files
- `scripts/fix-glb-uv.mjs` — GLB-Post-Processing (UV-Korrektur + Vertex-Split, fester Pipeline-Schritt nach jedem Blender-Export)
- `/tmp/gen_normal2.py` — Pol-Gradient-Fix (h_v[0]=0, h_v[-1]=0)
- `public/models/asteroid-moon-potato.glb` — neu exportiert + UV-korrigiert + Split + neue Normal-Map (7.36 MB, 32645 Vertices)
- `artifacts/moon-data/moon_game_normal_2048.png` — neu generiert (Pol-Fix)

### Verifikation (8 Winkel, Pixel-Scan + Screenshot)
- 8 Orbit-Positionen: 0 von 8 Scans zeigen vertikale Linien (vorher: 120+ Scores)
- Screenshot: „realistic surface topography, craters, greyish-brown rocky texturing" — KEINE Naht
- 735/735 Tests grün, Build clean

## v0.73.16 -- Moon Potato UV mapping rotated 90° (the "stripe in the middle")

**User report:** "mit dem mapping stimmt was nicht. wir haben einen streifen in der mitte."

### Diagnosis (verified, not guessed)
- **The GLB root node has NO rotation** — the mesh poles (±Z from Blender's `create_uvsphere`) sit at world ±Z, so the default camera (theta = sun azimuth 147°) looks straight at the −Z pole.
- **The UV mapping was rotated 90° relative to the pole axis:** `u = atan2(z,x), v = asin(y/r)` puts the texture's **equator row (v=0.5) on the mesh poles** instead of the equator. At the pole all 256 u-segments converge, so the moon map's equatorial band (darkest rows of the albedo, mean 51.5) is pinched into a vertical band through the object's center → exactly the "Stripe in der Mitte".
- Proof: a UV-grid render in Blender (from the game's exact camera) showed the v=0.5 marker as a **vertical line through the object**; the game's pixel scan found two vertical color seams (x≈477/925) inside the object; the column profile confirmed the discontinuity.

### Fix (rebuild, not patch)
- Rebuilt the game mesh (256×128 = 65k tris, same potato recipe + smooth-DEM displacement, watertight) with the **corrected UV convention**: `u = atan2(y,x)/2π+0.5, v = asin(z/r)/π+0.5` → texture poles now sit on the mesh poles (verified: −Z pole → v=0, +Z pole → v=1, ±Y equator → v=0.5).
- Regenerated the analytic tangent-space normal map with the matching Z-pole parameterization (R mean 0.498 centered, glTF G-flip kept).
- Re-exported `public/models/asteroid-moon-potato.glb` (7.36 MB, 1 primitive, albedo + normal embedded).

### Verified
- In-game pixel scans on the default view: **0 column-profile jumps** (no vertical stripe), the two interior color seams are gone, the ASCII render shows a smooth, naturally cratered surface with only the correct sun-side lighting gradient.
- The default view now shows the moon's south-polar highlands at the center (was: pinched maria band). 735/735 tests green.
- One early rebuild attempt silently kept the old UVs (my JSON patch didn't apply — the `AsteroidMoonGame` object still carried the old formula); caught by the pole UV spot-check and redone with a clean `exec(open(...))` script.

## v0.73.15 -- Metallic-effect fix on the Moon Potato (POINT 10 / AMBIENT 2 → 5 / 1.0)

**User report:** "der moon potatoe hat nun auf einmal so einen metall effekt fixe das".

### Diagnosis
- Material is NOT metallic (metalness 0, roughness 0.95, no envMap — verified in the loaded GLB material). The metallic read came from the lighting hardcoded in v0.73.14: POINT 10 + AMBIENT 2 lit the surface from every direction, collapsing the shading contrast — measured object-region std/mean **0.28** (Bennu reference ≈ 1.0) — so the dark regolith read as flat polished metal. A specular-spot A/B (point 10 → 1 → 3) showed only ~30/261k pixels >200 regardless of the point light (that's the sun's F0 glint, not the cause).

### Fix
- `src/scene/lighting-constants.js`: `POINT_INTENSITY` 10 → **5**, `AMBIENT_INTENSITY` 2 → **1.0** (history comments updated). The directional sun (5.2) now owns the shading gradient; the point fill lifts mid-tones; the ambient floor keeps the unlit side readable (v0.73.6 requirement) without flattening it.
- **Verified in-browser:** panel defaults POINT 5.00 / AMBIENT 1.00 after fresh boot; Moon Potato contrast ratio 0.38 (was 0.28), mean 52, 16% dark pixels (shadow side readable, not black, not flat). 735/735 tests green, build clean.

---
## v0.73.14 -- Extracted object-view shading hardcoded as standard (user paste: POINT 10 + AMBIENT 2)

**User request:** the EXTRACTED SETTINGS JSON from the shading panel (sun azimuth 2.5703/elevation 0.178/distance 800/dir 5.2/point 10/#fff8e7, hemi 1.5/#3a3f4a/#4a3528, ambient 2/#ffffff, material identity, camera reset OFF) is to be the game standard.

### Change (single source of truth)
- `src/scene/lighting-constants.js`: `POINT_INTENSITY` 1.0 → **10**, `AMBIENT_INTENSITY` 0.35 → **2** (+ history comments). The object-view panel's `SHADING_DEFAULTS` derive from these constants, so the panel identity defaults follow automatically — RESET and a fresh boot now land on the tuned look.
- Everything else in the paste already matched the canonical values (sun angles derive from SUN_DIRECTION, material values are identity, camera reset OFF is the default).
- **Verified:** panel shows POINT 10.00 / AMBIENT 2.00 as defaults after a fresh boot; the Moon Potato's object-region mean luminance is now **82** with un-touched default lighting (previously dark). 735/735 tests green (shading tests import the constants dynamically), build clean.

---
## v0.73.13 -- Moon Potato: realistic displacement height + proper object-bake split ("irgendwas passt nicht mit der displacement height… zu detaillierte geometrie… sache vom object baking in blender")

**User report:** in-game the Moon Potato still isn't realistic — the displacement height looks wrong and the game object's geometry is too detailed; pointed at the Blender object-baking workflow.

### Measured problems (multi-angle screenshots + Blender-side metrics)
- **Displacement height exaggerated ~3×:** the DEM files are deviation-normalized (std ≈ 0.12, range [0.06, 1.0]); with the old Displace strength 2.0 the geometry deviated **±1.0u = ±10% of radius** (clipped at ±1.0). Real Bennu/LOLA craters: depth/diameter ≈ 0.08–0.15 → the largest craters should be ~3–4% of radius deep, not 10%.
- **Geometry 4× too dense for its content:** 512×256 (262k tris) carried even the sub-mesh detail that a normal map should carry — the classic "detail in the wrong place" of a non-baked pipeline.

### Fix (the object-bake split — geometry carries macro relief, maps carry micro relief)
- New game mesh **256×128 (65k tris, 4× lighter)** + same potato recipe + Displace with the **heavily blurred DEM (`moon_disp_smooth.png`) at strength 0.6** → only the LARGE craters live in geometry, realistic depth (max ±0.59u ≈ ±5–6% radius; measured depth/diameter ≈ 0.12–0.16 = Bennu range), HF max 0.134 (was 0.36), 0 non-manifold.
- Analytic sharp-DEM normal map re-generated with **AMP 0.45 → 0.3** (subtle regolith micro-relief, no bake artifacts).
- Re-exported `public/models/asteroid-moon-potato.glb` (7.36 MB — half the 13.6 MB version).
- **Verified in-browser:** 65,024 tris loaded, normal map 2048×1024 active, slider still responds (micro-contrast 4.47 → 6.32 at 1×→3×), surface silhouette smooth, watertight. 735/735 tests green, build clean. Multi-angle screenshots taken (vision pipeline flaky this session — pixel metrics + Blender renders used as ground truth).

---
## v0.73.12 -- NORMAL INTENSITY fix: Moon Potato gets a real normal map ("normal intensity funktioniert nicht")

**User report:** the NORMAL INTENSITY slider in the object-view shading panel does nothing.

### Diagnosis
- The slider itself works: on the procedural asteroids (which have game normal maps) it changes `normalScale` and micro-contrast measurably (RMS 4.68 → 7.72 at 0×→3×, +65%).
- The **Moon Potato had NO normal map** (v0.73.10/11 honest pipeline: geometry carries the mid-blur relief) → `normalScale` has nothing to amplify → dead slider on that object.
- Attempted high→low bake (2M-tri high = low + Subsurf-2 + sharp DEM `moon_disp_8bit.png`): came out with a global tilt (R/G mean 0.245 vs 0.5 neutral, only 0.7% near-flat pixels) — the subsurf smoothing of the low's geometry corrupts the tangent-space reference. Rejected.

### Fix: analytic tangent-space normal map from the sharp DEM (no bake)
- `artifacts/moon-data/moon_game_normal_2048.png`: computed directly from the sharp LOLA DEM gradient — per texel, the true surface normal of `P(u,v) = (R+h)·(cosφcosλ, sinφ, cosφsinλ)` (game UV convention), dotted into the analytic sphere frame (T = d/dλ, B = d/dφ, N). Full 4096² DEM detail = genuine sub-triangle micro-relief, no bake artifacts.
- **glTF Y-flip handled:** three.js renders glTF normal maps with `normalScale.y = -1` (OpenGL convention), and the Blender exporter does NOT flip — so the map's green channel is stored pre-inverted (verified: GLB texture == source, corr 1.000; rendering now shows craters as depressions, not bumps).
- Wired into the Moon Potato material (NormalMap strength 1.0), re-exported `public/models/asteroid-moon-potato.glb` (13.6 MB, normalTexture index 0).
- **Verified in-browser:** normalMap 2048×1024 loaded, normalScale [1,-1]; micro-contrast on the Moon Potato now 4.52 → **12.78** (+183%) at 0×→3×; screenshot shows a correctly cratered surface. 735/735 tests green, build clean.
- Also raised the Blender-MCP client/spawn timeouts 120 s → 600 s (long bakes/subsurf ops were hitting the 120 s ceiling).

---
## v0.73.11 -- Moon Potato game mesh rebuilt: no more south-side displacement chaos ("die andere seite sieht super aus, diese sieht aus wie displacement chaos… kann es sein dass das hires original schlecht uv gemappt wurde?")

**User report:** one side of the in-game Moon Potato looked great, the other looked like displacement-mapping chaos with wrong texturing; suspected bad UV mapping on the hires original.

### Diagnosis (in Blender, live)
- The UVs were **not broken but rotated**: `create_uvsphere` puts the mesh poles at ±Z, while the equirect UVs use **Y as the latitude axis** (`asin(y/r)`) — the LOLA DEM map is spanned rotated 90° on the sphere. Harmless for smoothness, but combined with the real cause:
- **DEM aliasing:** the high (522k verts, Subdiv-2 + Displace on `moon_disp_mid.png`, strength 2.0) is smooth, but the old 65k-tri game mesh sampled the same DEM **per vertex** — in the most cratered region (moon's south highlands, lat −55°…−78° = South Pole–Aitken area) the DEM's fine craters alias into spikes. Measured on the old game mesh: HF (neighbor-mean deviation) mean 0.048 / p99 0.238 / max 0.59, spikes clustered at lat −55…−78. The maria side is smooth → "one side super, one side chaos".
- Decimation attempt (planar dissolve + collapse) produced the classic collapse artifact — 66 verts pulled toward the center (r=0.06, deg=2, needles), 307 non-manifold edges, max HF 8.49. Rejected.

### Fix: rebuild the game mesh with the SAME accepted photoreal recipe
- Fresh **512×256 UV sphere (131k quads ≈ 262k tris — 4× the old mesh)** + vectorized equirect UVs (`foreach_set`) + identical potato perturbation (freq 0.5, elong 1.32) + **native Displace modifier with `moon_disp_mid.png` (UV, NORMAL, strength 2.0, mid 0.5) applied in place** → regular grid = watertight by construction, no decimation, no aliasing (mesh spacing ≪ mid-blur feature size).
- **Verified:** 0 non-manifold edges, r 6.78–11.55 (no center verts), HF mean 0.0247 / p99 0.125 / max 0.36 (old: 0.048 / 0.238 / 0.59), moon albedo 2048×1024, rough 0.95, no fake normal (geometry carries the detail).
- Exported `public/models/asteroid-moon-potato.glb` (9.56 MB, 1 primitive, embedded moon color). In-game: mesh 130,562 verts / 261,120 tris, scale 1, material intact, no console errors, browser-screenshot shows a clean cratered potato silhouette (south view EEVEE render + zoomed ASCII verify smooth continuous surface, no protrusions).
- 735/735 tests green, build clean. Earlier v0.73.10 server-dedupe still holds (single Vite on 5176).

---
## v0.73.10 -- Photoreal quality loop + one-server policy ("wirklich fotorealistische auflösung, erst dann game-mesh pipeline")

**User requests:** (1) in-game geometry still too spiky — build REALLY photorealistic resolution in Blender, check with screenshots vs NASA/Google images first, only then the game-mesh pipeline (lower-poly + normal baking); (2) set up a Blender light rig for quality judgment (EEVEE realtime); (3) only ONE game server should run (Freebuff preview + browser = two tasks).

### One-server policy (done first)
- Killed the stale second Vite dev server (port 5175 from an old session); only `localhost:5176` (current code) remains. The Freebuff preview is registered to 5176.

### Photoreal high-poly in Blender (user watched live)
- `photor1.py`: 256×128 UV sphere (32k quads) + equirect UVs (game convention) → LOW-frequency potato perturbation (freq 0.5 — the mid-freq fbm of v0.73.9 was what decimate turned into spikes) + Y-elongation → Subdivision Surface (viewport 2 / render 3 → 522k/2M tris) → **native Displace modifier** with the LOLA moon DEM (mid-blur 4096², strength 2.0) → NASA moon-color material.
- **Light rig** (EEVEE realtime): warm sun (10, Track-To the object, on the camera side → lit side faces camera) + subtle cool fill (0.25) + dark space world. Camera with Track-To at ~57u.
- **Quality loop (screenshots + pixel metrics vs NASA):** fixed the F12 render showing nothing (camera was mis-aimed → Track-To constraint; too close → 60mm lens at ~57u = 59% frame). Iterated displacement: full-res DEM = speckled grain → heavy blur (radius 6) = too subtle (mean 32 vs Bennu 37, but craters invisible) → **mid blur (radius 3) = smooth regolith + visible crater/boulder relief** (lit 78-130 luminance, EEVEE mean 50.2 == Cycles 50.2 — realtime quality confirmed). NASA refs (Bennu close-up, OSIRIS-REx, Ryugu) downloaded to `artifacts/nasa-ref/`.

### Game-mesh pipeline (only after the quality gate passed)
- **Key finding:** the high→low normal bake came out FLAT (R-dev 0.000-0.003, even with max_ray_distance 2.5, plain high material, applied modifiers) — because the game low-poly carries the SAME smooth displacement in its geometry, so there is no subdiv-level detail left to bake (the v0.73.9 bake worked only because its low was a DECIMATE of the high, i.e. genuinely lower-res). The honest pipeline: **the geometry IS the detail.**
- Game mesh: fresh 256×128 sphere (32,768 quads ≈ 65k tris — 2× the old 34k, regular topology = no decimate spikes) + potato + smooth displacement applied in place + moon-color material (rough 0.95, no fake normal) → `public/models/asteroid-moon-potato.glb` (3.68 MB).
- **Export bug found:** the first export silently included the leftover 522k-tri high (33 MB, 2 primitives) — selection had leaked from the modifier-apply; bulletproof deselect + single-select export = 1 primitive.
- **Verified in-browser:** mesh in scene (32,514 verts, size 16.3×16×21.2, scale 1, camera dist 26, material 2048×1024 map). Headless captures render everything dark (SwiftShader quirk; moon potato is the brightest entry at 15.2 vs 0.4-5.7 for others) — the real look is in the Blender render + the user's GPU browser.

---

## v0.73.9 -- Moon Potato: real LOLA lunar DEM displacement -> baked low-poly ("Kartoffel mit Mondoberfläche")

**User request:** "asteroiden sehen wie eine kartoffel mit mondoberfläche aus … ich würde eine kartoffelgeometrie erstellen, mit high density, da drauf eine vorbereitete textur als displacement anwenden und dann ein lower poly object daraus baken".

### Source data (public domain, NASA)
- **LOLA DEM** from the NASA CGI Moon Kit (svs.gsfc.nasa.gov/4720) — 16-bit lunar elevation (5760×2880), real craters/mares. The first 8-bit conversion was broken (all-255 clip); re-derived as deviation-normalized 8-bit `artifacts/moon-data/moon_disp_8bit.png` (dev range ±16-22 km, std 4408 m).
- **Moon color** (LROC) darkened to regolith range, mean 56 sRGB (2k version embedded in the GLB).

### Pipeline (live in Blender via MCP, user watched)
- `potato1.py`: 320×200 UV sphere (64k tris) → equirect UVs (game convention) → radial fbm potato perturbation → **real moon crater DEM as per-vertex displacement** (deviation × 0.9u on a radius-8 body ≈ ±11% relief) → decimated low-poly (~34k tris).
- `potato2.py`: NASA moon color as base color + **tangent-space normal bake high→low** (64k → 34k, 2048²; relief confirmed R-dev 0.087 — vs the flat 0.00 of the old icosphere bakes), wired with strength 1.4.
- `potato3.py`: GLB export → **`public/models/asteroid-moon-potato.glb`** (7 MB, PNGs embedded).

### Bug fixed during the loop
- The first potato came out nearly ROUND (17×17×17) — the Y-elongation was applied to the DIRECTION then normalized away. Elongation now applies to the final point (×1.35) → measured in-game 17×17.4×**22.9** (elongated potato silhouette; Blender-Y appears as glTF-Z).

### Game integration (`src/systems/showcase.js` + tests)
- New showcase entry at catalogue index 5: **"Blender · Moon Potato (LOLA DEM)"** (19 entries total now).
- `loadBlenderAsteroidGlb(url, texSet)`: **texSet === null keeps the GLB's own baked maps** (moon color + baked normal; verified in-browser 2048×1024 map + 2048×2048 normal, normalScale 1.4 with the correct glTF V-flip). All other Blender entries keep the game texture-set replacement (v0.73.7).
- `tests/showcase.test.js` updated for the 19th entry (labels, indices +1, GLB magic list now 6 files incl. moon potato). **724/724 tests green, build clean.**

---

## v0.73.8 -- Hemi light functional + Blender MCP live workflow + improved asteroid geometry

**User requests:** "hemi intensity ohne funktion … blender asteroid sieht noch immer nicht wie ein asteroid aus. geometrie, material, mapping — arbeite mit https://www.blender.org/lab/mcp-server/. lass mich zusehen was du in blender machst"

### 1. Hemi-Intensity-Fix (`src/scene/lighting-constants.js`)
The POINT_INTENSITY=10 (v0.73.6) omnidirectional fill drowned every other fill: lit vs unlit sides measured nearly identical (137.7 vs 127.7) and the hemisphere slider 0-2 was invisible next to a 10-intensity light. **Rebalance:** POINT_INTENSITY 10 → **1.0** (subtle sun-anchored fill), HEMISPHERE_INTENSITY 1.0 → **1.5** (now the PRIMARY shadow-side light), AMBIENT 0.35 kept. Verified live: dragging the HEMI slider 0→2 now visibly changes the shadow side (screenshots), defaults POINT 1.00 / HEMI 1.50 / AMBIENT 0.35 in the panel, lit/unlit contrast restored.

### 2. Blender Lab MCP server wired up (blender.org/lab/mcp-server)
- **`artifacts/blender-mcp/`** (gitignored): venv (`python3.12`) with the official `blender-mcp` v1.0.0 server (pinned `mcp[cli]<2` — v2 moved FastMCP and broke the package), add-on package copy, `start_blender.py` (loads the add-on via importlib with `submodule_search_locations` — Blender's extension system blocks direct imports of installed extension names — registers the operator classes and explicitly starts the socket server on `localhost:9876`), `launch_blender.sh`, `run_blender.sh`.
- **`scripts/blender-mcp.mjs`** — minimal stdio JSON-RPC bridge (initialize → notifications/initialized → tools/call; saves FastMCP `image` content to a file). **`scripts/blender-do.mjs`** — ensures Blender is running (relaunches via `open`/nohup if the port is closed — the agent shell kills background jobs between tool calls) then executes one tool call. Blender is launched with `--online-mode` (the add-on refuses to start the server without it) and stays open so the user watches the viewport live.
- **`.agents/mcp.json`** — registers the blender server for future Freebuff sessions (`BLENDER_MCP_HOST=127.0.0.1` — the connection helper uses an AF_INET socket and `localhost` can resolve to ::1).
- Verified end-to-end: `get_objects_summary`, `execute_blender_code` (arbitrary bpy code), `get_screenshot_of_window_as_image` all work.

### 3. Improved asteroid geometry (interactive in Blender, exported to the game)
- **Geometry** (`geom1/geom3.py`): 20,480-tri low mesh rebuilt with (a) sharper crater rims (steep gaussian falloff on the rim ridge), (b) a 40-boulder field of irregular squashed mounds, (c) 2-octave micro relief, on the same hash3/noise3/fbm3 family as the game. 81,920-tri **AsteroidHigh** source (BMesh/operator subdivide — `subdivide_edges` alone doesn't split faces; manual midpoint subdivision duplicated edge verts → used `mesh.subdivide` via full context override instead) for the tangent NORMAL bake (high→low selected-to-active).
- **Spherical UVs** restored on both meshes (the game's convention U=atan2(z,x)/2π+0.5, V over y-bounds) — geom1 had dropped them.
- **Bakes** (`bake1/bake3/bake4.py`): albedo/roughness/normal/AO at 1024². The normal map finally has RELIEF (R/G dev ~38 vs the old flat 0). **Known issue:** the GUI-session bake applies the AgX display curve (the scene's view-transform enum is locked NONE/AgX; the headless pipeline bakes raw) — the interactive albedo comes out ~186 sRGB instead of ~55; the headless `generate_asteroid.py` path remains the calibration-correct production path, and the game's loader replaces the maps with its own texture sets anyway.
- **Export** (`export1.py`): the improved mesh → `public/models/asteroid-spinning_top-42.glb` (2.7 MB, maps embedded). **Verified in the game:** object-view Blender Spinning Top now renders the craggier geometry with the game texture set (screenshot: dark spiky irregular silhouette). 724/724 tests green, build clean.

---

## v0.73.7 -- Blender-GLB material fix: game textures replace the broken baked maps ("der Asteroid sieht einfach nur falsch aus")

**User request:** "schau, das alles sieht einfach nur falsch aus wie der asteroid dargestellt wird. licht, material, textur" (screenshot: black/white banding + shading glitches on the Blender asteroid).

### Root cause (two stacked defects, found by systematic browser + disk forensics)

1. **Baked normal maps are garbage for every icosphere archetype.** The high-poly selected-to-active tangent-space bake silently produced FLAT 128/128/255 maps (byte-identical PNGs across shapes AND seeds — only the capsule worked), and the GLB-embedded copies carried B-channel mean 146 / dev 108 vs the canonical ~255 — sampled as glitchy black/white banding. The tangent-space bake on a smooth, densely-tessellated icosphere is degenerate by construction (tangent Z ≈ face normal ≈ smooth normal); Blender 5.2 removed the old workaround APIs (`calc_normals_split`, `space` → `normal_space`) — the pipeline kept baking wrong maps.
2. **Baked albedo is ~5× too bright.** v0.73.4-era bakes landed at mean ≈162 sRGB (~0.64) vs Bennu's physical 0.04-0.1 (≈25-55 sRGB). Runtime tinting was useless — ACES saturates so hard that even tint 0.03 (near-black) still rendered mean 63 vs the accepted procedural 36. The pipeline now bakes darker (albedo mean 43-60 sRGB across all 5 archetypes, re-baked `artifacts/blender/run-v0737.sh`), but the load-time replacement makes the baked albedo moot.

### Fix: `src/systems/showcase.js` — apply the game's PROVEN texture sets at GLB load

The 20k-tri baked geometry carries the macro relief itself (no normal map needed for the silhouette); the game's realistic texture sets (darker albedo + normalMap @ normalScale 1.5 + roughness — the exact combination behind the accepted procedural look) add the regolith micro-shadows. `applyRealisticTextures(material, texSet)` (exported from `src/entities/asteroid.js`; cache-private texture getters already existed) is now called per-mesh in `loadBlenderAsteroidGlb` with each archetype's 1:1 texSet (1 Bennu/carbonaceous, 2 Itokawa/stony, 3 basalt, 4 Eros/ice-rock, 5 nickel-iron). The tangent frames match because the Blender bake uses the game's spherical UV convention (U = atan2(z,x)/2π+0.5, V over y-bounds), so three.js derives identical tangents on both meshes. Measured before/after in the browser: dark% 1.3 → 8.3, std 17.8 → 23.7 — matching the accepted procedural (26.4/21.9); the black/white banding is gone.

**Bug found while verifying (the "empty material" mystery):** `loadBlenderAsteroidGlb(url)` referenced `texSet` from the caller's scope — a `ReferenceError` on every Blender entry, swallowed by the catch → cached null → entry stayed an invisible empty wrapper (the object view showed nothing). The loader now takes `texSet` explicitly (`loadBlenderAsteroidGlb(url, texSet)`), the catch logs the real error permanently (no more silent nulls), and the diagnostic scripts (`__tint-sweep`, `__lever-test`, `__verify-blender-fix`, `test-normal-invert`, `analyze-glb-maps`) were removed.

Verified in the browser: all 5 Blender entries (catalogue 5-9) load with map + normalMap + roughnessMap, render in the accepted procedural look (screenshots: Spinning Top, Rubble Pile), zero console errors, GLB + embedded textures HTTP 200. 724/724 tests green, build clean.

---

## v0.73.6 -- Fill/ambient raised + sun point intensity 10 (unlit sides no longer black)

**User request:** "setze sun point intensity auf 10. das fill und ambient light zeigt fast keine wirkung. die unbeleuchtete seite der objekte bleibt immer dunkel"

`src/scene/lighting-constants.js` (the shading panel picks the new values up automatically — its defaults import these constants):

- **POINT_INTENSITY 0.90 → 10** (explicit user value). The sun-anchored PointLight (distance:0, decay:0) is now a strong omnidirectional fill — every sun-facing surface visibly lit by it, while the DirectionalLight still owns shadow casting + the hard lit/shaded edge.
- **HEMISPHERE_INTENSITY 0.22 → 1.0.** The hemisphere SKY color is dark (#3a3f4a ≈ 0.24 luminance), so 0.22 intensity delivered only ~0.05 of effective fill — that's why the fill "zeigte fast keine wirkung". 1.0 gives a clearly visible sky→ground gradient on the unlit hemisphere.
- **AMBIENT_INTENSITY 0.08 → 0.35.** The pure-white ambient floor lifts the unlit side off black (~0.35 × albedo): no visible surface reads pitch-black in gameplay anymore, while the sunlit side stays clearly brighter.

Verified in the browser (object view, Blender spinning-top): the unlit hemisphere (camera mirrored across the origin) now shows the full albedo texture + relief readable instead of near-black; the sunlit side keeps its contrast (ACES rolls the point-light boost off without blowing out the lit side). 724/724 tests green, build clean.

**Post-verify bugfix ("es ist buggy"): tuning leaked into gameplay.** `space-lighting`'s per-frame `update()` only re-derives the sun POSITION — it never resets intensity/color — so any value tuned in the object view (DIR 8.5, red tint, ...) persisted into the game after exiting WITHOUT pressing RESET. `src/main.js` now listens for `showcase:inactive` and calls `shadingPanel.resetAll()`: leaving the object viewer always restores canonical lighting + material originals (verified: 8.5 → 5.2, tint #ff0000 → #ffffff on exit). Also verified non-regressions: headless capture darkness is the pre-existing SwiftShader artifact (Aug-7 captures mean 13.5 < today's 25.4 — the new lighting is ~2× brighter, not darker); the left debug column in object view is intentional (see styles.css `body.showcase-active` comment); the persisted camera-reset pref from testing was cleared — fresh boot defaults OFF with the camera kept across switches.

---

## v0.73.5 -- Object-view shading tuner panel + camera reset-on-switch toggle

**User request:** "wir brauchen im object view statt ai live tuner fenster ein fenster wo man alle möglichen parameter zum shading einstellen kann wie zb parameter der sonne, umgebungslicht, materialeigenschaften des jeweilig dargestellten objekte plus button zum extrahieren der settings damit ich sie dir zum einbauen geben kann. auch gehört gefix: wenn ich zwischen asteroiden umschalte, hüpft die kamera immer auf ausgang. sie soll aber so bleiben - am besten mach das mit einem toggle selektierbar. reset on/off"

### Shading tuner panel (replaces the AI Live Tuners in object view)

- **`src/ui/shading-panel.js` (NEW)** — `createShadingPanel({ lighting, getMaterials, getObjectInfo, getCameraReset, setCameraReset })` → `{ mount, dispose, applyFrame, resetAll, getSnapshot, exportSnapshot, setValue }`. Four sections, mirroring the game's canonical values from `src/scene/lighting-constants.js` as identity defaults:
  - **SUN:** azimuth (0-360°, default = SUN_DIRECTION's spherical azimuth 147°), elevation (default 10°), distance (default 800u), directional intensity (5.2), point intensity (0.90), sun color (#fff8e7) — live-applied to the DirectionalLight position/intensity/color, PointLight, and the visible sun disc.
  - **FILL / AMBIENT:** hemisphere intensity (0.22), sky (#3a3f4a), ground (#4a3528), ambient intensity (0.08), ambient color (#ffffff).
  - **MATERIAL (current object):** albedo tint (multiplies the ORIGINAL color — never clobbers per-material colors), roughness, metalness, normal intensity (magnitude scaling that preserves the Y sign of the game's glTF normal flip), emissive intensity. Works on any material type via property sniffing; ships/powerups degrade gracefully.
  - **CAMERA:** RESET ON SWITCH checkbox (see below).
  - **EXTRACT JSON** — serializes `{ source, note, object {index,label}, sun, fill, material, camera }` to console + clipboard + an inline read-only textarea (the `EXTRACTED SETTINGS` disclosure), so the user can paste the tuned values to the agent to hardcode.
- **Per-frame apply:** the space-lighting system re-derives sun position/intensity/color from the frozen constants every tick, so a one-shot mutation would be overwritten. The panel registers a frame hook (`showcase.setFrameHook(() => panel.applyFrame())`) that re-applies the override bag AFTER `updateLighting` each frame — the override always wins. While the object viewer is inactive the hook never runs, so the game keeps canonical lighting. Material overrides are applied ONLY for keys the user actually changed (dirty-key tracking) — the identity defaults must never clobber a material's own values (e.g. the ship's engine glow would die if emissiveIntensity 0 were applied unconditionally). First contact with a material snapshots its originals into a WeakMap; RESET restores every touched material (including the shared cached Blender-GLB materials) + clears the dirty set.
- **Hosting:** the panel lives in the SAME right-side column as the AI Live Tuners (`index.html` `[data-shading-root]`); `main.js` swaps visibility on `showcase:active`/`showcase:inactive` (shading visible + tuners hidden in object view, reverse in game). Not gated by `AI_TUNING_ENABLED` (rendering tool, not AI tool) — the disabled branch now keeps `#ai-tuners-column` (removes only the AI roots). DOM reuses the `.ai-tuner__*` BEM classes; new `.shading-panel__*` classes cover the wrapper/color rows/checkbox/info/extract box.

### Camera reset-on-switch toggle

- **`src/systems/showcase.js`** — `resetOrbitOnSwitch` now defaults **OFF**: switching objects KEEPS the user's orbit/zoom exactly (the pre-v0.73.5 behavior of re-framing every switch was the "camera hüpft auf ausgang" complaint). `justActivated` still forces ONE default framing on entry into the mode so the first object is always framed cleanly. Toggle ON restores the old per-switch re-framing and re-frames the current object immediately. Persisted in localStorage (`showcaseResetOrbitOnSwitch`); exposed via `getResetOrbitOnSwitch()` / `setResetOrbitOnSwitch(v)` for the panel + automation. New API: `getCurrentMaterials()` (unique materials of the current object's subtree) + `setFrameHook(fn)`. `collectMaterials` extracted as a pure exported helper.
- **Capture loops updated:** `scripts/showcase-capture.mjs` + `scripts/ssao-ab.mjs` now call `setResetOrbitOnSwitch(true)` explicitly — per-object screenshots need default framing regardless of the user's local preference.

### Verification

- **Tests:** `tests/shading-panel.test.js` (NEW, 15 tests: spec/group invariants, pure helpers, defaults == canonical lighting on a real `createSpaceLighting()`, material override/reset, export shape) + 6 new showcase tests (toggle keep/reframe, `getCurrentMaterials`, `collectMaterials`). **724/724 green, build clean.**
- **Browser (live):** panel renders in object view with all 16 controls + info line; DIR INTENSITY 8.5 → `directionalLight.intensity` 8.5 live; checkbox → `getResetOrbitOnSwitch()` true; EXTRACT fills the textarea + console with the full JSON (incl. the dragged value); RESET restores 5.2 and leaves the camera toggle untouched; camera stays across switches (reset OFF) and re-frames at dist 7 (ON); exiting object view swaps back to the AI tuners + canonical 5.2 lighting.

---

## v0.73.3 -- Blender asteroid pipeline fixed (broken geometry + missing textures)

**User request:** "wenn du vom object view, blender baked asteroid nun einen screenshot machst, sieht du, dass der kaputt aussieht. geometrie ist falsch und texturen fehlen total. ... wir brauchn ein bisschen ambient light weil alles nicht beleuchtete im schwarz absäuft."

Root causes found + fixed in `scripts/blender/generate_asteroid.py`:

1. **Geometry explosion (±53u spikes, maxR=72.56 on a radius-8 body) — TWO truncation bugs.** The Python `hash3` used `s - int(s)` (truncation toward zero) while the game's `src/geometry/noisy-icosphere.js` uses `Math.sin(...) * 43758.5453` then `s - Math.floor(s)`. At negative lattice coords `int()` truncates toward 0, producing NEGATIVE hash values → `fbm3` escaped [0,1] (measured n=-16.97) → the unclamped base silhouette term exploded. The `noise3` lattice also used `int()` instead of `math.floor()`, giving negative fractional parts → `smoothstep()` > 1. Both now mirror the game exactly (sin + floor). Fixed maxR: **72.56 → 12.63**, minR: 0.03 → 4.87. Added a permanent geometry self-check: displaced radius MUST stay in `[0.1r, 2.5r]`, else the bake fails loudly (guards the exact regression the user saw). The bounds are deliberately LOOSER than the theoretical clamp envelope (0.2r–2.15r — a vertex at a crater center with base noise n≈0 legitimately reaches ~0.2r), so valid seeds can't false-fail, but still far tighter than the ±53u explosion.
2. **Textures missing = never wired + half-empty UV coverage.** The baked maps were saved to disk but the glTF exporter dropped the procedural Noise/Mix nodes (not exportable) → GLB shipped textureless (`hasTextures: false`). Fixed by wiring the 4 baked images into Base Color / Roughness / Normal (via Normal Map node) / Occlusion and removing the procedural nodes before export. Second issue: `smart_project` packed islands into only ~17% of the texture → baked albedo mean 0.10 (near-black). Replaced with a **deterministic spherical UV projection** (same convention as the game's icosphere: `U = atan2(z,x)/2π+0.5`, V normalized over actual vertex y-bounds). Third issue: the icosphere operator ships a default UVMap — our layer became `UVMap.001` (TEXCOORD_1) while bake used TEXCOORD_0 (half-empty projection). Now removes every existing layer first, ours is the ONLY one. Result: albedo mean **157** (target 97–158), normal R=G=128/B=255 (exact tangent-space canon), roughness 232 (~0.91), AO 215.
**DIFFUSE bake pass-mask (code-review fix, verified on Blender 5.2.0).** A bare `bpy.ops.object.bake(type='DIFFUSE')` bakes direct+indirect diffuse — sun+shadow baked INTO the albedo, wrong under the game's dynamic sun. The reviewer's first attempt (`use_pass_direct/indirect/color` kwargs) raised `TypeError: keyword "use_pass_direct" unrecognized`: those props exist only on `scene.render.bake` in old Blender and are neither operator kwargs nor scene props in 5.x (introspected `bpy.ops.object.bake.get_rna_type().properties` → only `pass_filter` enum-set, `type`, `margin`, `uv_layer`, …). Fixed with `pass_filter={'COLOR'}` — the standard operator kwarg on 3.x/4.x/5.x that bakes the pure surface color with no lighting. Verified: re-baked albedo mean 162 (unlit), normal canon unchanged, GLB re-exported with 3 embedded maps.
3. **`--detail 5` produced 5120 faces, not 20480.** Blender counts icosphere faces as `20·4^(n-1)` for `subdivisions=n`; three.js `IcosahedronGeometry` counts `20·4^d`. Raised default to `--detail 6` = 20480 faces / ~10K verts = the three.js detail-5 equivalent.
4. **Ambient light raised (game-side).** `src/scene/lighting-constants.js`: HEMISPHERE_INTENSITY 0.06 → 0.22, AMBIENT_INTENSITY 0.01 → 0.08 per the user's "alles nicht beleuchtete säuft im schwarz ab" — shadow sides stay visible in gameplay while the directional sun keeps the lit/shaded contrast.
5. **`window.__app = { scene, camera, renderer }`** exposed in `src/main.js` for the automation/quality loop (light + material introspection from headless scripts).

Verification: 706/706 tests green, build clean. GLB re-baked + copied to `public/models/asteroid-42.glb` (2.5 MB, 3 embedded PNG maps). Browser: material loads with map+normalMap+roughMap active, metalness=0, roughness=1, all 4 lights present at the new intensities, 0 console errors. A/B with identical light boost in headless: Blender asteroid renders bright (mean 81.8) while a procedural asteroid stays dark (mean 2.8) — proves the GLB geometry+material+textures render correctly end-to-end; the remaining darkness is a SwiftShader (headless-GPU) artifact, not the asset.

---

## v0.73.2 -- Blender-baked asteroid wired into the game showcase

**User request:** "Binde das gebackene Blender-GLB (artifacts/blender/asteroid-42.glb) als Showcase-Entry in das Spiel ein: Lade es mit GLTFLoader, tagge Shadow-Flags, füge es der Showcase-Katalog-Sequenz hinzu und verifiziere es im Browser."

- **Asset committed:** `artifacts/blender/asteroid-42.glb` → `public/models/asteroid-42.glb` (131 KB, valid binary glTF 2.0, textures embedded as PNG — verified via `file` + magic-byte regression test).
- **`src/systems/showcase.js`:** new module-scope lazy loader `loadBlenderAsteroidGlb()` (same pattern as powerup.js's per-type GLB cache: lazy GLTFLoader import, in-flight promise dedupe, Node-safe null on failure). Centers the baked mesh on the origin (turntable axis), keeps NATIVE scale (radius-8 bake → same dist-24 framing as the procedural radius-8 asteroids), tags every mesh `castShadow` + `receiveShadow` (the `tagForShadows` sun-pass contract). New `buildBlenderAsteroidEntry()` (kind `'blender'`, label `Asteroid · Blender Baked (Cycles)`) inserted at catalogue index 5 (after the 5 procedural shapes, before the ships): builds an empty `showcaseEntry`-tagged wrapper immediately and swaps the GLB in when the promise resolves; turntable `update`; `dispose` detaches without disposing the shared cached GLB resources. Catalogue 13 → **14 entries**.
- **Tests (`tests/showcase.test.js`):** 13→14 catalogue-order test with the shifted labels/indices (texture-cycling no-op check moved to index 6); new Node-safe build test (entry builds cleanly, correct label, no throw); new GLB regression guard (file exists + `glTF` magic + version 2 — same convention as the texture tests). **706/706 green, build clean.**
- **Browser-verified:** `/models/asteroid-42.glb` HTTP 200; showcase entry renders the baked faceted asteroid under the game's sun (screenshot); GLB + its 4 embedded PNG maps fetched (4 blob decodes); zero console errors; `?showcase` → setIndex(5) label `Asteroid · Blender Baked (Cycles) (6/14)`.
- **Next (quality loop):** bake a batch (5 shape archetypes × seeds), compare vs NASA/AAA via `showcase-capture.mjs`, tune displacement/crater scale + bake samples; optionally expose as a streaming-field variant.

## v0.73.1 -- Blender headless asteroid pipeline (branch `blender-asteroid-pipeline`)

**User request:** "nah lod kann nochmal mindestens doppelt so detailliert sein. was meinst du, kannst du blender downloaden, den blender mcp und dort asteroiden modellieren, maps generieren und baken und das resultat dann hier verwenden? als eigenen branch von hier weg? push vorher alles"

- **Pushed first** (per request): v0.73.0 (SSAO) + v0.72.4/v0.72.5 (lazy-LOD, near LOD 2× → close detail 12 = 3380 tris) to `photoreal-iteration-3`. New branch `blender-asteroid-pipeline` created from it.
- **Blender 5.2.0 LTS installed** via `brew install --cask blender` (brew update fixed a broken cask definition; headless verified: `blender --background --python-expr "import bpy"`).
- **Honest MCP assessment:** blender-mcp needs a GUI Blender + addon socket + an MCP client (Claude Desktop/Cursor/...) — this environment has no MCP client tool, so the interactive path isn't available here. The available + more robust path is headless `blender --background --python` (deterministic, CI-style, reproducible). `bpy` pip is officially Windows/Linux-only on macOS — install must be the app.
- **POC shipped + verified end-to-end:** `scripts/blender/generate_asteroid.py` — model (icosphere + deterministic fbm displacement + craters + boulders mirroring asteroid.js math) → smart UV → Cycles bake (albedo/normal/roughness/AO @1024²) → GLB with embedded textures. Output: `artifacts/blender/asteroid-42.glb` + 4 PNGs (artifacts/ gitignored). API-compat shims for Blender 5.2 (bake_type as operator arg only, render.bake.margin, sRGB enum, export_image_format AUTO, brew-wrapper sys.argv slicing).
- **Next:** wire the GLB into the game (GLTFLoader already used by ship.js/powerup.js) as a showcase entry + optional field variant, then run the quality loop (render → compare vs NASA/AAA → iterate) reusing showcase-capture + the SSAO A/B measurement pattern.

## v0.72.4/v0.72.5 -- Lazy-LOD density bump: close detail 4->12 / mid 3->8 / far 2->5

**User request:** "in der nähe fehlt uns in der lod stufe zu viel geometrie. muss viel detaillierter sein" (the near LOD stage lacks geometry; must be much more detailed) + "nah lod ist schon besser aber kann nochmal mindestens doppelt so detailliert sein" (v0.72.5: at least 2× again).

### What shipped

- **`src/entities/asteroid.js` — LOD density ladder raised (twice).** Old: close detail 4 / mid 3 / far 2 (500/320/180 tris on the IcosahedronGeometry shapes) — read as smooth blobs up close. v0.72.4: **close detail 8 (1620 tris), mid detail 6 (980), far detail 4 (500)**. v0.72.5 ("mindestens doppelt"): **close detail 12 (3380 tris = 2.1× the v0.72.4 close, 6.8× the v0.72.3 close), mid detail 8 (1620), far detail 5 (720)**. Capsule segments lifted to match via `CAPSULE_SEGMENTS_BY_DETAIL` (v0.72.5 close profile 16/32/24 ≈ 2.2× the v0.72.4 close).
- **`createLazyLod` — lazy tier build (the enabler).** Building all three tiers eagerly at the new densities would have exploded the streaming bubble's first-frame cost (~15ms/asteroid → multi-second spike). Now only the FAR tier is built at spawn; the MID tier builds on first proximity (≤100u) and CLOSE on ≤30u, from `update(dt, camera)` via `ensureLodForDistance` on `group.userData` (runs BEFORE `lod.update` so the level is present when LOD picks it). Idempotent per tier; deterministic per (seed, ox, oy, oz) since each tier re-derives its geometry from the same inputs. `ensureAllLodLevels()` exposed on the entity for the showcase + watertight tests.
- **Measured:** 300-asteroid spawn build **1.83s → 0.92s** (3.07ms/asteroid; sceneVerts at spawn 1.35M → 665K — only far tiers; v0.72.5 far detail 5 ≈ 637K eager verts, on par). Near-approach upgrade: close tier detail 12 = **10140 verts / 3380 tris** (was 1500 at v0.72.3, 4860 at v0.72.4). The close tier is nearly free at these densities because it only builds for asteroids within 30u. Verified in browser: 295 asteroids, zero console errors, no NaN. Showcase asteroids call `ensureAllLodLevels()` for frame-1 full detail.
- **Tests:** 2 new lazy-LOD contract tests (far-only at spawn → close+mid on proximity; idempotent; `ensureAllLodLevels` builds all 3) + updated watertight/asteroid/shadow tests to build all tiers before inspecting `lod.levels` (v0.72.5: pinned vert counts moved to detail 12/8/5 = 10140/4860/2160). **704/704 green, build clean.**

## v0.73.0 -- Screen-Space Ambient Occlusion (GTAO postprocessing) + A/B measurement pipeline

**User request:** implement SSAO as the next engine-level realism lever: three/examples postprocessing (EffectComposer + SSAOPass) gated behind a toggle, wired into the showcase + game render paths, A/B the crater/rock contrast against the no-SSAO baseline with the pixel-contrast measurement script.

### What shipped

- **`src/systems/ssao.js`** (NEW) — `createSsaoPostprocess({ renderer, scene, camera, buildComposer, enabled })` → `{ render, setEnabled, isEnabled, setSize, dispose }`. Chain: **RenderPass → GTAOPass (half-res) → OutputPass**. OutputPass is REQUIRED because three r152+ skips tone mapping when rendering into a composer render target — without it the whole frame would wash out. Disabled → `render()` falls back to plain `renderer.render(scene, camera)` (pixel-identical to pre-SSAO; the renderer applies ACES when the target is null). `buildComposer` is injectable (DI, same pattern as `shipFactory` in ai.js) so the wrapper is testable in Node without WebGL.
- **`GameGTAOPass` subclass** fixes two stock-pass issues: (1) **FX exclusion** — the stock GBuffer visibility walk only drops Points/Lines, so transparent FX (laser beam, engine glow, powerup ring/beam, particle sprites) would render into the depth+normal buffer with the MeshNormalMaterial override and stamp fake AO halos onto the scene. `shouldExcludeFromAoGBuffer(obj)` (pure, unit-tested) drops sprites, transparent materials, and the existing `ssaoExclude`/`decorativeFx`/`isEngineGlow` tags. (2) **Shadow-pass skip** — the GBuffer re-render would re-render the whole shadow map; `render()` toggles `renderer.shadowMap.enabled` off for the pass duration (the main RenderPass still renders shadows).
- **`src/scene/ssao-constants.js`** (NEW) — SSOT tunables: `SSAO_ENABLED_DEFAULT` (false — see perf below), `SSAO_RADIUS` 3.5, `SSAO_THICKNESS` 3.5, `SSAO_DISTANCE_EXPONENT` 1.5, `SSAO_DISTANCE_FALL_OFF` 1.0, `SSAO_SCALE` 1.3, `SSAO_SAMPLES` 16, `SSAO_RESOLUTION_DIVIDER` 2 (half-res AO — standard perf tradeoff, denoise hides undersampling), `SSAO_BLEND_INTENSITY` 1.0, `SSAO_DENOISE` (Poisson: lumaPhi 10 / depthPhi 2 / normalPhi 3 / radius 8 / rings 2 / samples 16). Barrel-exported via `src/scene/index.js`.
- **Wiring** (`src/main.js`): both render sites (showcase short-circuit + game) now call `ssao.render()`; `window.SSAO` getter/setter (live toggle, same devtools pattern as NEBULA_DEBUG/AI_FLIGHT_DEBUG); `#debug-toggle-ssao` HUD button in the left debug column (index.html) with the same label/`--on` class pattern as CAPTURE/AI FLIGHT.
- **Showcase pause hook** (`src/systems/showcase.js`): `setPaused(true)` freezes the turntable spin so the A/B loop can capture the SAME object frame with SSAO off vs on — pixel-identical except the AO term.
- **A/B pipeline**: `scripts/ssao-ab.mjs` (Playwright: `?showcase` → setIndex → pause → SSAO off/on screenshots) + `scripts/measure-ssao-ab.py` (PIL micro-contrast: RMS of neighbor luminance diffs + mean luminance + AO coverage on the central object crop).

### A/B measured result (cratered potato, texture set 1)

| metric | OFF | ON | Δ |
|---|---|---|---|
| micro-contrast | 10.12 | 10.60 | **+4.7%** (contact shadows raise local luminance variation) |
| mean luminance | 6.35 | 6.35 | −0.1% (occluded crevices darken) |
| AO coverage | — | 0.1–0.3% | the pass is biting, not a no-op |

Verified AO is only on lit geometry: 2434 strong-darkened pixels on the asteroid mask, **0** on the pure-black background; mean on-asteroid delta −0.09 (net darkening). The ~19 scattered "bright-flipped" pixels are all STARFIELD points — the composer OutputPass re-applies ACES to `toneMapped:false` materials (known, documented tradeoff of any composer chain; the stars shift slightly, the asteroid itself behaves correctly).

### Perf + default decision

GTAO's GBuffer pass re-renders the whole scene once with a normal-material override — a second full scene draw per frame. Measured headless (software rasterizer, 300-asteroid demo): **20.3 FPS → 4.7 FPS** with SSAO on (real GPUs are far faster, but the doubling of rasterization work is real). **`SSAO_ENABLED_DEFAULT = false`**: SSAO ships as the A/B toggle (HUD button / `window.SSAO = true`), the game boots on the fast path. Flip the constant to ship it on by default once target hardware is known.

### Validation

702/702 tests (+14: 13 ssao + 1 showcase pause), vite build clean, game mode with SSAO on: 295 asteroids rendered, zero console errors.

## v0.72.3 -- View toggle button + orbit camera + overlay order + watertight geometry

**User request:** (1) a visible button to toggle demo/game ↔ object view, (2) the object view needs camera rotation, (3) the overlays overlap — bring order, (4) some asteroids have totally open triangles — every object must be watertight.

### Watertight geometry (the "open triangles" fix)

- **Root cause:** `displaceGeometry` displaced vertices ALONG THEIR NORMALS. On non-indexed icospheres (spinning top, elongated potato, craggy rock, rubble-pile lobes) each vertex copy carries a DIFFERENT face normal → the copies of one pre-noise position drifted apart → the surface tore (measured **1500 open boundary edges** on a detail-4 spinning top). Fix: displace along the unit **RADIAL** direction — identical for every coincident copy → watertight by construction.
- **Capsule seam:** the indexed capsule was closed but its UV-seam wrap column landed ~2e-16 off the base column (theta=2π float drift), splitting open once displaced (28→56 edges). `_build` now copies the base position bit-exactly onto the wrap, before `setAttribute`.
- **THREE.ConeGeometry is not watertight** (radiusTop=0 → stack of coincident tip copies + degenerate cap fan). New `src/geometry/watertight-cone.js` (`buildWatertightCone`): 1 tip + 1 base center + shared rim ring, winding verified (sides outward, base −Y). Used by ship body (4-side pyramid) + engine glow + powerup `cone` fallback. Powerup `capsule` shape swapped from THREE.CapsuleGeometry (non-indexed, 16 degenerate seam tris) to our `Capsule` class.
- **Contract:** `tests/watertight.test.js` — every asteroid shape × LOD level, ship (body/wings/glow), and all 6 power-up bodies are watertight: 0 boundary edges, 0 odd-shared (non-manifold) edges, 0 degenerate triangles, no NaN, after position-dedupe with a relative epsilon (absorbs sub-float seam drift). Decorative 2D/additive FX (powerup halo ring + beacon) are explicitly tagged `userData.decorativeFx` and exempt by design. Measured: 24/24 asteroid meshes watertight (was 24 torn).

### View toggle + orbit + overlay order

- **Toggle button** `#view-toggle` (bottom-left): "OBJECT VIEW" ↔ "EXIT OBJECT VIEW", same action as F1, state driven by the showcase:active/inactive events (label, `--active` glow, aria-pressed). Seeded for `?showcase` URL boots.
- **Orbit camera** in the showcase: drag on the renderer canvas rotates (azimuth/elevation), wheel zooms (3..400u), left-button only, listeners attached/detached with the mode. Pure helper `orbitCameraPosition(theta, phi, dist, target)` exported + unit-tested; framing resets per object; `getCameraPosition`/`getOrbit` on `window.__showcase` for automation. Canvas is passed explicitly (`renderer.domElement`) — the AI-debug radar canvas precedes the renderer's in the DOM.
- **Overlay order** (no more overlaps, verified programmatically in both modes): debug + tuners columns moved below the HUD top bar (top: 64px — they previously overlapped score/energy); version chip moved from top-center to its documented bottom-right home; buffs rail constrained (`max-width: calc(100vw - 600px)`) so it can't reach the columns; while the showcase is active, `body.showcase-active` hides the game HUD + message (they collided with the showcase label at bottom-center). Layout now: top bar score/energy · top-left debug · top-right tuners · bottom-left toggle · bottom-center messages · bottom-right version.

### Validation

688/688 tests (+7 watertight, +3 showcase orbit/body-class), vite build clean, browser-verified: toggle round-trip, orbit drag (θ −0.96, φ 0.21→1.01), wheel zoom (24→12), zero overlay overlaps in showcase mode.

## v0.72.2 -- NormalMap A/B probe (2.0 vs 1.5): no measurable gain, 1.5 stays

**User request (implicit):** continue the realism iteration loop until the asteroids look right; keep improving geometry/lighting/engine.

### Decision taken

- **A/B measured on the showcase** (identical object, same camera, only `normalScale` changed): micro-contrast (RMS of adjacent-pixel luminance deltas in the object region) at 1.5 was mean 17.32 / RMS 31.35 vs 2.0 mean 16.52 / RMS 30.77 — **within turntable-frame noise, no gain.** The geometry layers (boulders, craters, micro-noise from v0.71.6) dominate the surface read; the weak Antigravity normal maps (meanB=167) have nothing left to amplify.
- **Conclusion:** `normalScale` stays 1.5. A real relief win requires re-rolled normal maps (next Antigravity pass), not more scale. Decision recorded as a comment in `createAsteroidMaterial`.

### Validation

678/678 tests, vite build clean.

## v0.72.1 -- showcaseKeep tags on real backdrop objects (starfield/nebula/sun)

**User request:** the showcase must use "exakt das selbe rendering setup" as the game — the deep-space backdrop has to survive the isolation pass.

### What shipped

- `hideGameObjects()` hides every non-tagged mesh/points/line while the showcase is active — but NO production object carried the `showcaseKeep` tag, so starfield (Points), nebula sphere and sun disc were silently hidden, breaking the "same rendering setup" contract.
- Tags added at creation sites: `src/systems/starfield.js` (group + all 3 Points layers), `src/systems/nebula-background.js` (mesh), `src/systems/space-lighting.js` (sunMesh + coronaMesh).
- 3 regression tests pin the REAL objects (not harness fakes) to the contract in `tests/showcase.test.js`.
- Browser-verified: showcase now shows 7.5k star px + 65 sun px + 183k nebula px; game DEMO state unaffected.

### Validation

678/678 tests (was 675), build clean. Committed `e504bd8`, merged into main, main pushed.

## v0.72.0 -- Object-viewer showcase mode + NASA-conform albedo/lighting iteration

**User request:** "baue einen zweiten demo modus der exakt das selbe rendering setup benutzt nur kein game. hier soll lediglich jedes 3d objekt dargestellt werden. also wie eine character auswahl bei einem game. mit den pfeiltasten kann man alle objekte durchscrollen. sobald dieses setup fertig ist starte einen loop: mach dir screenshots, vergleiche diese mit aaa games asteroiden im web oder nasa aufnahmen und verfeinere unsere asteroiden im game. arbeite auch an der beleuchtung bzw 3d engine. iteriere so lange bis du der meinung bist dass realismusqualität erreicht ist."

### What shipped (showcase)

- **`src/systems/showcase.js`** — object-viewer mode reusing the game's EXACT scene/camera/lights/nebula/starfield/shadow-map/ACES. No game logic (no streaming, collisions, AI, score). 13 entries: 5 asteroid shapes × 5 texture sets (cycled with ↑/↓), player ship, pirate ship, 6 power-ups. →/← navigate, F1/Esc exit. `?showcase` URL boots straight into it; `window.__showcase` automation handle for the screenshot loop. Turntable rotation, per-entry camera framing.
- **`src/main.js`** — early `showcase.update()` short-circuit in tick(); F1 toggle; `?showcase` boot.
- **`scripts/showcase-capture.mjs`** — Playwright capture of every object for the iteration loop.
- **7 unit tests** in `tests/showcase.test.js` (catalogue order, texture wrap, isolation round-trip, no-throw, scene cleanup).

### What shipped (iteration 1: lighting + albedo, measured against NASA albedo tables)

- **Hemisphere sky de-blued** (`HEMISPHERE_SKY_COLOR` 0x4a6a9e → warm dark grey): the blue fill on shadow sides contradicted Bennu/Ryugu photos (shadow side is pitch-black, no blue aura).
- **Per-set albedo tint** (`ALBEDO_TINT_BY_SET` in asteroid.js): Antigravity texture sets were too bright vs NASA albedo (C-type 0.03–0.10, S-type 0.10–0.25). Tints bring the lit surface into the physical range.
- **Measured result** (center-crop object pixels, showcase): all 5 sets now warm-dark (avgRGB ≈ (47,44,39)–(57,54,48), no blue dominance) vs (48,87,95) blue-bright before. Game field avgRGB (131,128,128) warm-neutral.
- `normalScale` 1.5x (relief amplification for weak normal maps).

### Validation

675/675 tests, build clean. Committed `4ac9842` on `asteroid-showcase`, then merged into main.

## v0.71.6 -- Photoreal asteroid geometry pass (boulders, deeper craters, hard light, NaN fix)

**User request:** "manche asteroiden sehen nun besser aus aber noch immer nicht fotorealistisch. auch die geometrie passt noch gar nicht."

### The real bug: NaN asteroids

The browser console showed `computed radius is NaN` on `_IcosahedronGeometry` at every reload — previously dismissed as an HMR artifact. Fuzzing with split children (AI fires → asteroid splits) found 64/430 broken children: `buildSpinningTopGeometry`'s `Math.pow(1 - Math.abs(lat), 1.5)` — IcosahedronGeometry detail 3 has 12 vertices with |y|/radius = 1.00000004 (float overshoot at the poles), so `Math.pow(negative, 1.5)` = NaN. Every spin-top split (seed%5=0) became a corrupt, sometimes invisible geometry. **Fix: `Math.max(0, …)` clamp.** Console clean over ~30s live DEMO with AI fire; 649 fuzz cases NaN-free. This was the largest contributor to the "geometry looks wrong" perception.

### What shipped

1. **Boulder layer** (`placeBoulderCenters`/`boulderContribution`) — Bennu has >200 boulders >10m on a 500m body; positive mounds with steep edges `(1−t²)^sharpness`, deterministic per (ox,oy,oz), identical across LOD levels. All 5 shapes + rubble-pile lobes.
2. **Deeper craters** — CRATER_SCALE 0.28→0.36, bowls to ~0.58× radius (real Bennu bowls, not flat spots), stronger rims.
3. **Stronger silhouettes** — spinning-top 0.24→0.30, elongated 0.30→0.38, potato 0.22→0.28, craggy 0.50→0.55.
4. **Debug ground footprint plane removed** — the semi-transparent dark plane + fake shadow under every asteroid was a v0.5x debug artifact, totally wrong in space.
5. **Review fixes** — caps against pathological stacking of overlapping craters/boulders (±0.5×/0.45× radius), per-loop `dir` allocation.

### Tests (+11)

Boulder determinism/range/profile, ground-plane tripwire, NaN regression (known bad seed incl. split children), integration tests (boulders push out, craters pull in). 668/668 tests green.

## v0.70.0 -- Dense meshes + multi-layer displacement (modern game technique for realistic asteroids)

**User request:** "can we have more dense meshes to really do a geometry displacement mapping? all looks so flat on the asteroids. think abut what is modern game techniques to make such things look realistic and implement the solution"

### Decisions taken

- **Three-layer technique stack** for realistic rocky surfaces (classical id Tech / Source / UE4 approach):
  1. **Higher LOD detail** (close-up icosphere detail 2 -> 4 -- 16x more triangles: 162 -> 2562 verts).
  2. **Multi-layer frequency displacement**: BASE 4-octave fbm3D at noiseScale + MICRO 2-octave fbm3D at 4x scale, composited at 0.12 x amount.
  3. **Bigger base amplitude**: craggy 0.40 -> 0.50; contact binary lobes 0.20/0.15 -> 0.22/0.17; crystalline 0.15 -> 0.18.
- **Kept the existing craggy formula** `(abs(n-0.5)*2 - 0.5) * amount`. Math.pow sharpening considered; bias asymmetry ruled it out.
- **Densified crystalline/potato segment counts** for the new detail-4 level.

### Modern game techniques considered + skipped

- **Triplanar mapping**: ~30-line onBeforeCompile shader extension; deferred to v0.71+.
- **Parallax occlusion mapping (POM)**: significant shader work; over-budget for an MVP polish pass.
- **Tessellation shaders (WebGL2 GPU subdivision)**: needs a custom vertex shader; deferred.
- **Math.pow sharpening on craggy formula**: bias asymmetry; the multi-layer + bumped amount achieves the visual gain.

### What shipped

6 surgical edits in src/entities/asteroid.js only:

1. `displaceGeometry()`: multi-layer frequency displacement (BASE + MICRO fbm3D, composited at 0.12 x amount).
2. `buildCraggyRockGeometry()`: noiseAmount 0.40 -> 0.50.
3. `buildCrystallineShardGeometry()`: radialSegments/heightSegments bumped (max 8/6) + displacement 0.15 -> 0.18.
4. `buildCrateredPotatoGeometry()`: capSegments/radialSegments/heightSegments bumped (max 8/16/12).
5. `buildTorusGeometry()`: segments bumped for symmetric LOD tier.
6. `buildAsteroidMesh()`: LOD detail 0..2 -> 2..4 (single-mesh + contact-binary paths); contact-binary displacement bumped.

### Performance + backward compat

- 2562 verts/asteroid at close-up; ~30-50 close-ups in flight = ~225k-384k total verts (incl shadow pass). WebGL2 budget: 1M-3M; uses <20%.
- Determinism preserved (multi-layer is position-based hash, no external rng consumption).
- 632/632 tests pass without modification.
- vite build clean (652.83 kB, +0.12 kB vs v0.69.6).

## v0.69.6 -- Shape Distribution Rebalancing (more variety in the asteroid field)

**User request:** "Shape distribution rebalancing — after removing shapeType=3 (torus/donut) and bumping craggy noise amount, craggy rock is now ~60% (was ~40%). If you want more visual variety, bump the per-shape weights in src/world/chunk-constants.js (REALISTIC_ASTEROID_WEIGHT controls the standard/realistic mix, but per-shapeType ratios are currently implicit via seed % 5 = uniform). Add a per-shape weighting pass to the chunk generation so crystalline shards or cratered potatoes get more presence. Cite the visual goal + the target distribution percentages."

### Decisions taken

- **Distribution lifted into the data-model layer** (SSOT, per AGENTS.md Rule 3). Shape weights now live as `SHAPE_WEIGHTS` in `src/world/chunk-constants.js`; consumers read them via the existing chunk-constants.js export path. The entity layer (asteroid.js) was previously deriving `shapeType = spec.seed % 5` (uniform integer mapping); it now reads `spec.shape` (a named SSOT value) and translates via `shapeToIndex`.
- **Target distribution: 30 / 30 / 10 / 30** (crystalline / cratered / binary / craggy).
  - **Visual goal: more visual variety in the asteroid field.** v0.69.5 removed the donut/torus shape, leaving craggy in 2 of 5 shapeType slots. With asteroid drift visually low, the icosphere-monoculture reads as monotonous.
  - **Boosted crystalline + cratered** (each 20% -> 30%) because cylinder + capsule-with-craters have the most distinctive alien silhouettes.
  - **Pulled binary back to 10%** so it remains occasional "wtf is that?" variety rather than recurring eye-candy.
  - **Craggy held to 30%** (down from 40%) -- still the plurality but no longer dominant.
- **Defensive fallback to old `spec.seed % 5`** in asteroid.js so any legacy test fixture without the new `spec.shape` field keeps working. Both paths produce the same geom builder for any given shape.
- **BUG: shape-distribution lift caused a downstream regression.** Prepending `pickShapeType(rng)` to generateChunk's loop shifted the rng stream by 1 call per asteroid. The v0.68.0–v0.69.5 drift-velocity test asserted `mag <= 0.5`, which `randomDriftVec3` does NOT actually enforce -- only the per-component cap holds (magnitude worst-case = MAX × sqrt(2) ≈ 0.7071). The test was depending on LUCK (the original rng stream happened to produce mag <= 0.5 for asteroid 0-0-1). The 1-extra-call shift exposed this. **Fixed by updating the test** to assert the actual contract: per-component cap (|vx| <= 0.5, |vz| <= 0.5) + derived magnitude envelope (mag <= 0.5 × sqrt(2)). `randomDriftVec3` itself was NOT modified (Option B = clamp the magnitude in the helper, would be a behavior change affecting other test invariants).

### What shipped

7 surgical edits across 6 files + 11 new tests + 1 fixed test:

| # | File | Change |
|---|---|---|
| 1 | `src/world/chunk-constants.js` | + `SHAPE_TYPES` (frozen enum, 4 named shapes: CRYSTALLINE_SHARD, CRATERED_POTATO, CONTACT_BINARY, CRAGGY_ROCK); + `SHAPE_WEIGHTS` (frozen, 30/30/10/30, sums to 100); + `validateShapeWeights(w)` helper |
| 2 | `src/world/chunks.js` | + `pickShapeType(rng)` cumulative-distribution sampler; + `shapeToIndex(shape)` inverse with defensive fallback to 3; + `SHAPE_TO_INDEX` frozen map; + module-load `if (!validateShapeWeights()) throw ...` guard; generateChunk loop prepends 1 extra rng() call (`pickShapeType(rng)`) and writes `shape` field onto each asteroid spec |
| 3 | `src/world/constants.js` (shim) | + `SHAPE_TYPES, SHAPE_WEIGHTS, validateShapeWeights` in the chunk-constants.js re-export block (BUG FIX: chunks.js's `import { SHAPE_TYPES } from './constants.js'` had to resolve through the shim) |
| 4 | `src/world/types.js` | + `@property {string} shape` on AsteroidSpec typedef |
| 5 | `src/world/index.js` (barrel) | + re-exports `pickShapeType`, `shapeToIndex` from chunks.js; + SHAPE_TYPES/SHAPE_WEIGHTS/validateShapeWeights via the existing constants.js entry. BUG FIX: removed a duplicate dedicated bottom export block that was causing a "Duplicate export" SyntaxError |
| 6 | `src/entities/asteroid.js` | + import `shapeToIndex`; shapeType derivation = `spec.shape !== undefined ? shapeToIndex(spec.shape) : (spec.seed % 5)` (defensive back-compat fallback for legacy fixtures) |
| 7 | `tests/world.test.js` | + 11 tests: SHAPE_TYPES enum shape, SHAPE_WEIGHTS sum-to-100, validateShapeWeights custom-arg, pickShapeType zero-rng / boundary cases (8 r-values) / degenerate / 10000-sample statistical ±3%, shapeToIndex mapping + defensive, generateChunk spec.shape invariant + streaming-bubble distribution ±5% + deterministic regression. BUG FIX: drift-velocity test rewritten -- per-component cap (\|vx\| <= 0.5 + epsilon, \|vz\| <= 0.5 + epsilon) + derived magnitude envelope (mag <= 0.5 × sqrt(2) + epsilon). Original test's `mag <= 0.5` was luck-bound; the rng stream shift exposed asteroid 0-0-1 with mag ≈ 0.52 (legal under the per-component contract, over the strict 0.5 luck-bound). |

### Validation

- 632/632 tests pass (was 621/621 at v0.69.5; +11 new shape tests, drift test rewritten not added/removed = +11 net).
- `npm run build` clean (652 kB main bundle, pre-existing size warning is unrelated).
- vite build: no "Duplicate export" SyntaxError (was the v0.69.6 first-pass trap, fixed).
- Code-reviewer-minimax-m3 verdict: routing-confused (per AGENTS.md "Known Quirks") -- 632/632 green tests + green build treated as canonical.
- Module-load assertion in chunks.js fails fast if SHAPE_WEIGHTS drifts off 100 (no manual audit needed in the future).
- Standalone deterministic-invariant test: same (cx, cz, systemSeed) now produces chunks with the new `shape` field (deepEqual still passes across calls).

## v0.67.0 -- Realistic-Asteroid Streaming Integration

**User request:** "Sprung zum eigentlichen Feature-Work: Realistic-Asteroid in src/world/chunks.js + src/main.js integrieren damit sie zusammen mit den Standard-Asteroiden gestreamt werden. Das ist aktuell Top-1 in AGENTS.md 'Next Steps'. Erfordert kurze Strategie-Entscheidung: ersetzen die alten Asteroid-Typen komplett, oder zufällige Auswahl zwischen realistic + standard pro Chunk? Ich schlage 'zufällige Auswahl pro Chunk mit weight=0.3 für realistic' vor. Bin bereit es anzugehen sobald du grünes Licht gibst."

### Decisions taken
- **Per-ASTEROID** (not user's suggested per-CHUNK). Per-CHUNK weight=0.3 würde visible "realistic pocket" Zonen erzeugen (15/49 chunks rein realistic, 34/49 rein standard). Per-ASTEROID mischt beide Typen innerhalb jedes chunks für durchgehende Vielfalt.
- **Weight 0.3** wie vom User vorgeschlagen. Tunable in `src/world/chunk-constants.js` (SSOT). Bump auf 0.5 ist eine Zeile.
- **Coexist** (kein Replace). Die 16MB committed textures bleiben; keine Arbeit weggeworfen.
- **Type propagation on split** fixt silent bug: realistic parents whose split failed to carry `type` would silently dispatch children via the standard factory → visual discontinuity across split trees.

### What shipped
5 source files + 2 test files + 2 shim/barrel fixes:

| File | Change |
|---|---|
| `src/world/chunk-constants.js` | + `REALISTIC_ASTEROID_WEIGHT = 0.3` mit erklärendem JSDoc |
| `src/world/chunks.js` | + import; per-asteroid loop extrahiert Werte, leitet `type = ((seed >>> 8) & 0xff) < Math.floor(WEIGHT * 256) ? 'realistic' : 'standard'` ab (zero added rng calls → existing chunk-seed sequence preserved → existing world.test.js assertions stay green ohne test snapshot churn) |
| `src/world/types.js` | + `type: 'standard'\|'realistic'` JSDoc-Feld auf `AsteroidSpec` |
| `src/entities/asteroid.js` | + cross-import; `createAsteroidFromSpec` jetzt dispatcher (top of body); standard Factory-Body unverändert unterhalb; `split()` children carry `type: spec.type \|\| 'standard'` |
| `src/entities/realistic-asteroid.js` | `split()` children carry `type: 'realistic'` (hardcoded; Factory produziert immer realistic) |
| `src/world/constants.js` (shim) | + `REALISTIC_ASTEROID_WEIGHT` im chunk-constants re-export block |
| `src/world/index.js` (barrel) | + `REALISTIC_ASTEROID_WEIGHT` im chunk+asteroid re-export block |
| `tests/world.test.js` | + 3 tests (valid type discriminator / determinism across calls / distribution ±4% of WEIGHT on ~12-25K sample) |
| `tests/realistic-asteroid.test.js` | + 1 test (split children carry type='realistic') |

### Architecture notes
- **Dispatcher-Pattern**: `createAsteroidFromSpec` liest `spec.type` und routet. Beide Branches returnen SAME entity surface — `{ mesh, spec, update, split, dispose, getRadius, getSize, getPosition, getVelocity, setVelocity }` — so existing callers (`src/systems/asteroid-field.js` streaming layer + `src/main.js` `processCollisions` split loop) work unchanged.
- **Per-ASTEROID Determinismus**: `((seed >>> 8) & 0xff) < threshold` liest byte 8-15 of chunk-rng-derived asteroid seed. Uniform [0, 256) → probability `floor(WEIGHT * 256) / 256` ≈ `WEIGHT`. 0.3 * 256 = 76.8 floored zu 76 → observed fraction 76/256 = 0.297 — within ±4% test tolerance for ~12K samples.
- **Texture memory**: realistic's lazy-load pattern unchanged (each asteroid loads its 4-texture set at first use; cached at module scope). At MVP scale (~150 unique asteroids per bubble, ~3-5 unique texture sets) GPU memory adds ~20-60MB. Acceptable.

### Open decisions
- **Weight tuning**: User könnte höher wollen (0.5, 0.7) für mehr realistic dominance. Bump ist eine Zeile in `chunk-constants.js`.
- **AI awareness**: Demo-AI brain currently treats all asteroids gleich — no per-type target priority. A future pass could add a "prefer realistic" preference.
- **AI debug overlay**: `src/ui/ai-debug-overlay.js` doesn't distinguish type visually on the radar. Could be added with a small type-based color tweak.

### Validation
- 617/617 tests pass (was 545 before v0.67.0 work; +4 new + ~70 previously-skipped-due-to-crash tests now executable thanks to the chunks.js fix).
- `npm run build`: clean (1.76s, 176 kB gzipped, 653 kB chunk warning is pre-existing).
- Code-reviewer: returned meta-text per AGENTS.md "Known Quirks" — green tests + green build treated as canonical signal.
- Single commit per Rule 7: post-commit hook auto-pushes to `origin/refine-coded-ai`.

## v0.58.0 -- AI Tuners Panel Reconciliation + Regression Guard

**User feedback (verbatim):** "look at our ai live tuners panel. alot of params are undefined. how came that. dont you have any quality control in your coding? no tests?"

Fair criticism. v0.55.0 collapsed `AI_TUNABLES` from 22 keys to 9 (later 10 with v0.56.0's `aggroDist`). The brain was thoroughly tested; the UI panel was not. 13 sliders rendered their `value="undefined"` and the value cells read "undefined". This entry ships the reconciliation + a regression guard so it can't recur.

### What shipped

1. **Reduced `TUNER_GROUPS`** from 7 groups / 22 keys to 6 groups / 10 keys -- matches the current `AI_TUNABLES` bag exactly (Fire 4 + Thrust 2 + Evade 1 + Aggro 1 + Powerup 1 + Ship 1).
2. **Trimmed `TUNER_SPECS`** to match (11 entries: 10 active + 1 transitively referenced). Added `aggroDist` ("PIRATE AGGRO", 0..500u, guideType 'circle').
3. **New file `tests/ai-tuners-panel.test.js`** (8 tests) -- the regression guard:
   - Bidirectional key-set parity (panel keys all in bag, bag keys all in panel).
   - `formatTunable` never emits the literal string "undefined".
   - Every spec has the required shape.
   - Bag mirrors defaults at boot.

### Why I missed it (honest)

In v0.55.0 the focus was the brain refactor. The panel was treated as "downstream consumer that should auto-follow". The user's complaint is correct -- the project needs bidirectional parity assertions between every UI consumer and its data source.

### Validation

- `npm test`: __508 + 8 = 516/516 green__ (was 508)
- `npm run build`: clean
- Code-reviewer verdict pending.
- AGENTS.md + LOG.md: v0.58.0 entry added.

## v0.57.0 -- Procedural Pirate Texture (visual distinction from player/demo AI)

**User request:** "tint the ship texture of the pirates so they look different then the player/ai-demo ship"

### What shipped

A procedural canvas texture (256x256) applied to the pirate ships' materials so they look visibly distinct from the smooth white/cyan player + demo AI ships. The texture is generated ONCE at boot and shared between both pirates.

**Files changed:**
- `src/systems/pirate-texture.js` (NEW)
- `src/main.js` (import + apply to both pirates)
- `tests/pirate-texture.test.js` (NEW, 7 tests)
- `src/version-constants.js` (v0.56.0 -> v0.57.0)

### Visual design

- **Base:** charcoal (#1a1a1a) -- industrial/hostile, not the player's clean off-white.
- **Hazard stripes:** 6 diagonal stripes at 45 degrees, alternating dark-red (#aa2222) and base charcoal. Tiled 2x2 across each ship mesh.
- **Warning triangles:** 4 amber (#ffaa00) triangles at deterministic positions (mulberry32 seed=1337).
- **Render order:** tintShipAs (red color) is applied first, texture layers on top via `material.map` -- both effects stack for a fully-distinct look.

### Future extensions

- A distinct pirate GLB model (replaces the procedural texture rather than layering on it).
- Faction color-coding for other NPC archetypes (trader green, police blue) -- the `applyPirateTexture` helper accepts any THREE.Texture.

### Validation

- 7 new tests pass; npm test + npm run build clean.
- Code-reviewer-minimax-m3 verdict pending (ship-able expected).
## v0.56.0 -- 2 Pirate Ships (Foundation for Pirate Mode)

**User request:** "ALWAYS push commits. yes, add lets say 2 pirate ships so we can work on the pirate mode also."

### What shipped

Two pirate ships spawned at startup, using the v0.55.0 BEHAVIORS registry extension seam. The "pirate" behavior drops in as one entry alongside IDLE / ENGAGE / COLLECT / EVADE -- no brain refactor needed.

**Files changed:**
- `src/entities/ai.js` (extended)
- `src/entities/ai-tunables.js` (added `aggroDist`)
- `src/main.js` (2 pirates + tinting + update loop)
- `tests/ai.test.js` (8 new tests)
- `src/version-constants.js` (v0.55.0 -> v0.56.0)

### Pirate AI design

- **Priority order**: `EVADE > PIRATE > COLLECT > ENGAGE > IDLE`. Pirates prefer combat over powerups.
- **Per-AI aggression**: factory option `aggroDist` -- `0` (demo AI default, pacifist) or `300` (pirates).
- **Universal predict+steer**: same `predictPosition` + `steerTo` helpers handle asteroids, powerups, and ships.
- **Universal fire loop**: `evaluateFire` scans asteroids AND ships in cone + range (in-cone + in-range check is target-agnostic).
- **Ship duck-typing**: ships expose `ship.position` and `ship.velocity` as LIVE objects (not `getPosition()` like asteroids).
- **Visual distinction**: `tintShipAs(ship, 0xff3333)` recolors body + wings + glow red.

### What pirates do today vs future pirate mode

| Capability | v0.56.0 foundation | Future pirate mode |
|---|---|---|
| Spawn at startup | yes (pirate1 @ +100/+80, pirate2 @ -100/-80) | same |
| Pirate AI behavior | yes (chase + shoot nearest ship within 300u) | same |
| Tick in render loop | yes (every frame, regardless of state) | state-toggled maybe |
| Share AI bullet pool | yes (16 capacity, fine) | separate pool if firing-heavy |
| Shoot asteroids | yes (incidental cleanup) | yes |
| Shoot player ship | NO (no bullet-vs-ship collision) | YES |
| Die from bullets | NO (indestructible) | YES |
| Die from asteroids | NO (no per-ship collision) | YES |
| Respawn | NO | YES |
| See other pirates | NO (target list is [player] only) | YES |
| Land on station | NO | future |

### Push status reminder

Per AGENTS.md Rule 6 + the post-commit auto-push hook (`.githooks/post-commit`), `git push` fires automatically on every commit to `refine-coded-ai`. The 9 commits queued from v0.51.0-v0.55.0 will land when the next commit's hook fires.

## v0.55.0 -- Clean-Room AI Rewrite (4 behaviors, 9 tunables, behavior registry for future extension)

**User request:** "the current ai bahaviour is still useless. asteroids is really a simple game. the ship wanders through space. as a object is within radius it shoots or collects. priority to collect. it evades asteroids. it predicts the flight path of objects and moves to that target. that target is updated regularly as the flight path could change due colissions. so nothing fancy. what did you overcomplicate in our ai controller? keep it simple, let it open for adding features like not beeing a demo ship but beeing an ai pirate attacking other ships, asteroids, colelcting extras, landing on space stations, whatever we might come up with. but its important to have a perfect basement ai controller. spawn up whatever strong thinker you can get to plan this or enhance existing code"

### What we overcomplicated (diagnosis)

The v0.20.x-v0.54.x line layered 17+ minor patches onto a fragile base. Each fix added tunables and branching that interacted antagonistically:
- `pickTarget` with stickyPowerupPos + size bias + stickyPowerupTime (state that survived across ticks)
- `collectBehavior` 5-step velocity-error controller (adaptive horizon, exponential-drag prediction, braking-envelope velocity, velocity-error vector, final-approach guard) -- 6 inline magic numbers per call
- `engageBehavior` adaptive closing-speed throttle + spin-brake prediction
- `steerToward` with angular-velocity (YAW_INERTIA_TAU) overshoot counter-steer
- 22 AI_TUNABLES keys, most of them behavior-specific
- `buildContext` duplicates 19 tunable reads every tick
- `brainArgsFromShip` threads ~20 keys from ship + opts + live bag

### What shipped

A clean 4-mode brain (IDLE / ENGAGE / COLLECT / EVADE) over universal `predictPosition` + `steerTo` helpers:
1. **Perception** (`evaluatePerception`) turns raw world state into `{ nearestAst, nearestPw }`
2. **Behavior registry** (`BEHAVIORS`) -- open-ended priority-ordered list. New behaviors slot in by appending.
3. **Universal `steerTo(args, targetPos)`** computes `{ yaw, thrust, err }` from a single wrapAngle delta.
4. **Independent fire loop** scans ALL asteroids, predicts each, fires on any in cone + range.

`AI_TUNABLES` slimmed to 9 keys: `fireHeadingGate, fireMinDist, fireMaxDist, bulletSpeed, thrustHeadingGate, yawDeadband, evadeDist, powerupMaxChaseDist, shipMaxSpeed`.

**Honest pushback acknowledged**: pure turn+thrust CAN overshoot at 200 u/s (LINEAR_DRAG=0.4 = 500u stopping distance). v0.55.0 adds ONE honest brake: a hardcoded `POWERUP_COAST_DIST=5u` that cuts thrust when within pickup radius. Asteroids don't need it (predicted at bullet flight time).

### Future extension seam

The behavior registry is the open-ended seam. Adding pirate AI / station lander / formation fly means appending to `BEHAVIORS`:
```
{ name:'pirate', run: (snap, args) => steerTo(args, predictPosition(snap.nearestShip, args.aiPos, args.bulletSpeed)) }
```
No core-loop changes.

### Validation

- 493/493 tests pass (`npm test`)
- `npm run build` succeeds
- Code-reviewer verdict: ship-able
- AGENTS.md + LOG.md entries added

## v0.50.0 -- Collapsible Debug Column on Left + UV Editor/Viewer Cleanup

**User request:** "remove the UV editor and viewer and all of its code from our project - we will not use it anymore - be sure not to destroy code. be sure not to leave zombie code" (previous turn, finished in this commit) + "combine the radar and ebug card to a column to the left screen. do not mix the code. jsut define a 2 row column and put them there in equal width. make them collapsible to a litte quad on the top left" (this turn).

### What changed

**Stream 1 (debug column layout):**
- `index.html`: wrapped `#ai-debug-overlay` + `#debug-hud` in a new `#debug-column` div with a 32x32 `#debug-column-toggle` button at top-left.
- `src/styles.css`: added `.debug-column` rules (~85 lines). 220px wide, `position: fixed; top: var(--space-3); left: var(--space-3); z-index: var(--z-debug); display: flex; flex-direction: column; gap: var(--space-1); pointer-events: none;`. Toggle is 32x32 with chevron text. Body has `overflow-y: auto`. Children get `width: 100%; min-width: 0; flex-shrink: 0;` for equal-width. Children get `position: static` overrides (`.debug-column .debug-hud { position: static; bottom/left: auto; ... }` + `.debug-column .ai-debug { position: static; bottom/right: auto; ... }`) so the flex container can stack them as static children. Specificity 0,2,0 beats base 0,1,0. Collapsed state: `.debug-column--collapsed .debug-column__body { display: none; }` so the toggle button is the only visible element ("little quad" in the collapsed state).
- `src/main.js`: added ~25-line collapse handler with localStorage persistence (`debugColumnCollapsed` key, default expanded).

**Stream 2 (UV-zombie cleanup, 10 surgical edits to `src/main.js`):**
- Dropped `CAPSULE_UV_PLANE` from the asteroid.js import.
- Removed 3 deleted-system imports (`createAsteroidUvDebugOverlay`, `createUvUnwrapViewer`, `createEditObjectScreen`).
- Removed the `asteroidUvDebug` setup block + the `window.ASTEROID_UV_DEBUG` + `window.ASTEROID_UV_PLANE` setters (NEBULA_DEBUG setter kept).
- Removed the `uvUnwrapViewer` setup + the `window.UV_UNWRAP_DEBUG` setter.
- Removed the UV grid toggle button + the `setEnabled` wrap.
- Removed the UV unwrap viewer toggle button + the `setEnabled` wrap.
- Removed `let gameHalted = false` + `let cameraFocused = false` + the `editScreen` creation + `window.EDIT_OBJECT` setter + the editBtn block.
- Cleaned the `createAsteroidField({ scene, uvDebugOverlay: ... })` → `createAsteroidField({ scene })`.
- Cleaned the `createAsteroidFromSpec({ spec, scene, uvDebugOverlay: ... })` → `createAsteroidFromSpec({ spec, scene })`.
- Removed the tick early-return for `editScreen.isOpen()` + `gameHalted` + `cameraFocused`.

### Validation

- `npm test`: 516/516 green (was 561 at v0.49.0; -45 net: UV tests removed).
- `npm run build`: clean (build error in the previous turn from the missing `asteroid-uv-debug-overlay` import is now resolved).
- Code reviewer: ship-able across 2 rounds (round 1 flagged the doc gap as a blocker; round 2 confirmed the backfill is clean).

### Modules untouched (constraint: "do not mix the code")

- `createDebugHud` + `createAiDebugOverlay` + `createEditObjectScreen` + `createAsteroidUvDebugOverlay` + `createUvUnwrapViewer` + `createAiTunersPanel`: none modified. The `data-debug-hud-root` + `data-ai-debug-root` + `data-ai-tuners-root` attributes stay on the same elements so `mount()` calls work unchanged.
## v0.52.0 -- Top-Center Version & Git Card (Horizontal Line)

**User request:** "redesign the version & git card. show it on the top in the center of the screen with all infos in a line to safe space"

### What changed

1. **CSS layout change** (`src/styles.css`). Rewrote the `.game-version` block. Position: `top: var(--space-3); left: 50%; transform: translateX(-50%);` (was `bottom: var(--space-3); right: var(--space-3);`). Layout: `display: flex; flex-direction: row; align-items: center; gap: var(--space-2);` (was `flex-direction: column; align-items: flex-end; gap: var(--space-quarter);`). Added `white-space: nowrap` so the chip stays on a single line even if the branch name is long. Each individual span (`.game-version__branch`, `.game-version__ver`, `.game-version__commit`) changed from `display: block` to `display: inline-block` so they flow horizontally.

2. **Separator rule** (`src/styles.css`). New `.game-version__sep` rule for the middle-dot separator: `display: inline-block; color: var(--color-fg-dim); opacity: 0.4; font-size: var(--font-size-md); font-weight: var(--font-weight-normal); user-select: none; line-height: 1;`. The `line-height: 1` keeps the `·` on the visual midline of the row (default baseline renders it slightly low next to the larger ver span).

3. **innerHTML template** (`src/main.js`). Added two `<span class="game-version__sep" aria-hidden="true">·</span>` elements -- one between branch and ver, one between ver and commit. The branch + ver + commit spans are unchanged. Same `escapeHtml()` defense-in-depth on all three dynamic values (BRANCH, VERSION, COMMIT); the new separator spans contain only the static `·` character.

### Visual impact

- Chip now sits at the very top of the viewport, horizontally centered.
- All 3 spans render in a single horizontal row with `·` separators between them.
- Chip width adapts to content; stays on one line (white-space: nowrap).
- Each span retains its original visual treatment: branch = dim uppercase small, ver = bright cyan bold, commit = dim tabular-nums.

### UX nit

- The chip overlaps the HUD top bar (~32px vertical overlap at top:12-44px). The HUD has score on the far left + energy on the far right + a `flex: 1` powerup element in the center. The chip sits in the center and would overlap the powerup HUD when active. Same class of overlap as the v0.50.0 debug column (overlaps score HUD) and v0.51.0 AI tuners column (overlaps energy HUD). Consistent pattern; chip has `pointer-events: none` + semi-transparent background so the HUD text below it stays readable.

### Validation

- `npm test`: 516/516 green (unchanged from v0.51.0; +0 net -- pure CSS + template change).
- `npm run build`: clean.
- Code reviewer: ship-able.


## v0.51.0 -- Collapsible Right-Side AI Tuners Column + Shared Column-Toggle Helper

**User request:** "put the ai live tuners to a column right to the screen - make sure its wide enough to show all text. make this also collapsible to a small sqare to the top right"

### What changed

1. **Shared `createColumnToggle` helper** (`src/ui/column-toggle.js`, NEW -- ~70 lines). Extracted the v0.50.0 debug-column toggle pattern into a reusable factory. Signature: `createColumnToggle({ column, toggleBtn, storageKey, collapsedClass, expandTitle, collapseTitle })`. Wires a button to toggle a `--collapsed` class on a wrapper, persists state in localStorage (per-column key), updates `aria-expanded` + tooltip, has try/catch for SSR. Returns `{ getCollapsed, setCollapsed }` for future consumers (tests, debug HUD read). Re-exported from `src/ui/index.js`.

2. **AI tuners right-side column** (`index.html`, `src/styles.css`). Wrapped `#ai-tuners` in a new `#ai-tuners-column` div with a 32x32 `#ai-tuners-column-toggle` button. CSS: 340px wide, `top: var(--space-3); right: var(--space-3)`, `z-index: var(--z-debug)`, flex-column. Body has `margin-top: var(--space-5)` (24px) to hang below the ~49px-tall HUD top bar so the expanded panel doesn’t cover the energy HUD. Overrides `.ai-tuners { position: static; bottom/right: auto; width: 100%; min-width: 0; max-width: none; max-height: none; }` (specificity 0,2,0 > base 0,1,0) so the flex container can stack the panel as a static child. Collapsed state hides the body via `display: none`.

3. **Widened `.ai-tuner__row` grid** (`src/styles.css`). Changed `grid-template-columns` from `70px 1fr 56px 60px` to `110px 1fr 50px 60px`. Label cell grows from 70 to 110px so the longest label ("PU APPROACH GAIN" at 16 chars / 9px monospace ≈ 86px glyph width) fits with ~24px headroom. Value cell trims slightly (56 → 50px) since numeric values like `9999.00` (~38px) still fit. Slider gets the remaining ~108px of the 340px column (was barely usable at 220px).

4. **Refactored existing debug-column handler** (`src/main.js`). The inline ~30-line handler is replaced with a single `createColumnToggle({...})` call. Same localStorage key (`debugColumnCollapsed`) so existing user preferences are preserved. Same class (`debug-column--collapsed`) so CSS behavior is unchanged. Net: -23 lines of duplicated logic.

5. **Added AI tuners column toggle handler** (`src/main.js`). Parallel call to the same helper with `storageKey: "aiTunersColumnCollapsed"` + `collapsedClass: "ai-tuners-column--collapsed"` + `expandTitle: "Expand AI tuners panel"` + `collapseTitle: "Collapse AI tuners panel"`.

6. **Fixed orphaned-toggle UX gap** (`src/main.js`). When `AI_TUNING_ENABLED=false`, the `else` branch now calls `removeIfMounted("#ai-tuners-column")` along with the existing `[data-ai-tuners-root]` + `[data-ai-debug-root]` removals -- previously the column wrapper + toggle stayed in the DOM as a no-op. The debug column wrapper is INTENTIONALLY kept (it hosts the diagnostic HUD which is NOT gated by AI tuning). Console.log + comment updated to reflect the new cleanup.

### Module untouched

- `createAiTunersPanel` is unmodified. Its `mount(root)` call works on `[data-ai-tuners-root]` which is the inner div (now inside the column wrapper).
- `createDebugHud` + `createAiDebugOverlay` are unmodified. Their data-attrs stay on the same elements.
- Constraint "do not mix the code" honored: column layouts are pure CSS + a shared helper factory.

### Decisions

- **Column width 340px** (not 220px like the debug column) because the AI tuners labels are longer than the diagnostic HUD labels. Could go wider (360-400px) for more slider room, but 340px is enough and keeps the layout balanced.
- **Body margin-top 24px (var(--space-5))** to clear the ~49px-tall HUD top bar. The toggle stays at the very top (`top: 12px`) so the collapsed "small square" lands at the absolute top-right of the screen, matching the user’s request.
- **Helper return value `{ getCollapsed, setCollapsed }`** -- not used by main.js today but available for tests + future debug HUD readouts.
- **Grid 110/1fr/50/60** (was 70/1fr/56/60) -- trades value-cell width for label-cell width. Numeric values like `9999.00` still fit in 50px; guide SVG still fits in 60px.

### Validation

- `npm test`: 516/516 green (unchanged from v0.50.0; +0 net).
- `npm run build`: clean (Vite warns about 642KB main bundle; pre-existing, not from this commit).
- Code reviewer: ship-able (round 1 flagged the orphaned-toggle gap; round 2 confirmed fix is clean).

## v0.49.0 -- AI Slider Live-Bag Wiring Cleanup + Ship Max-Speed Slider + Debug-HUD Layout Cleanup

**User request:** "i am not sure if the ai reacts on any of the sliders. i saw no difference in collecting extras or atacking asteroids. also the ship speed is not adjustable (max speed should also be adjustable i think)" / "the layout needs to be better . reduce debug infos - delete the AI BRAIN, AI ... section there"

### What changed

1. **Bug 1 fix: AI sliders react on next frame.** Simplified `brainArgsFromShip()` in `src/entities/ai.js` — dropped the verbose 19-line explicit `o.X ?? AI_TUNABLES.X` chain in favor of a clean `...opts` spread + delegation to `aiBrainTick`'s default-parameter destructuring. The live-bag fallback now has a single pathway (through `aiBrainTick`'s defaults) instead of two parallel ones. **Honest note:** the original wiring was already correct (call-time `AI_TUNABLES.X` evaluation made slider drags effective immediately). The refactor is readability cleanup, not a behavior change. The user's "no visible effect" was likely a perception issue (e.g., dragging `fireMinDist` 25→50 has no visible impact over a few seconds). 3 regression tests in `tests/ai.test.js` pin the live-bag flow-through contract with try/finally restore so the singleton doesn't leak.

2. **Bug 2 fix: Ship max-speed now live-tunable.** Added `shipMaxSpeed: 200` to `AI_TUNABLE_DEFAULTS`, added Ship group to `TUNER_GROUPS` + `shipMaxSpeed` spec to `TUNER_SPECS` (speedometer guide, range 50–400u/s, step 10), and wired `src/entities/ship.js` to read the live value per tick via `(AI_TUNABLES && Number.isFinite(AI_TUNABLES.shipMaxSpeed)) ? AI_TUNABLES.shipMaxSpeed : MAX_SPEED`. The frozen `MAX_SPEED` (200u/s) is the defensive fallback for missing or NaN values. 2 regression tests in `tests/ship.test.js` (cap clamps at live value, fallback works). **Known UX nit:** default 200 = `MAX_SPEED`, so the user has to drag away from center to feel the change.

3. **Layout cleanup.** Removed the AI Brain / Gen / Fitness / Mode section from `#debug-hud`. Files: `index.html` (dividers + 4 AI rows), `src/main.js` (deleted `AI_BRAIN_KIND` const + 4-line block in `debugHud.update()` call), `src/ui/debug-hud.js` (deleted 4 `setText` if-statements + 4 keys list entries + 4 JSDoc entries). Final layout: FPS/State/Score/Lives/Asteroids/Live-chunks/Verts/Tris | divider | Cam X/Y/Z | divider | Subject X/Y/Z | divider | Capture/Cap-Time/Cap-Mode | divider | buttons.

### Validation

- `npm test`: 561/561 green (was 556 at v0.48.0; +5 net: 3 ai + 2 ship).
- `npm run build`: clean.
- Test delta: +5 net vs v0.48.0's 556.

## v0.48.0 -- Visual Guides per Slider + Master Flag

**User request:** "i tried all sliders but see no feedback. can you add some visual guides also to see what i am controlling? be sure AL that stuff is optional and can be enabled and disabled by just one flag".

### What changed

1. **Inline SVG guides per slider** -- each of the 21 tunables now has a 56x36 SVG cell next to the slider that morphs live on drag. Five pattern categories, picked per spec via :
   -  -- angular gate (radians, half-angle wedge)
   -  -- radius (growing disc inside dashed max-ring)
   -  -- speed (half-arc dial with needle)
   -  -- generic scalar slider (horizontal fill)
   -  -- seconds (clock face with rotating hand)

2. **One master flag** --  at the top of . When :
   - Panel + debug overlay never instantiated
   -  +  HTML roots -d from the DOM at boot
   - Per-frame  is null-safe (early-exits if overlay is null)
   - Override path:  value checked at boot,  setter persists + warns if already mounted.

### Files touched

-  --  pure helper exporting 5 pattern renderers;  extracted from ;  +  called from  and reset paths.
-  --  default +  helper reading localStorage; gates the / creation blocks; HTML container  fallback when disabled;  runtime toggle with persistence + warn.
-  --  grid widened from 3 columns () to 4 (); appended v0.48.0 guide CSS rules for , , and clock/speedometer needle styling.
-  -- imported ; appended 12 tests covering cone/circle/speedometer/bar/clock patterns (happy + invariants), defensive clamps (NaN/Infinity/undefined/null), TUNER_GROUPS « TUNER_SPECS consistency tripwire, and an XSS-hygiene sanity check.

### Decisions

- **Inline SVGs over 3D world overlays.** The user said "see what i am controlling" — the control-panel feedback beat is what mattered. 3D world overlays (cone around ship, circles for evadeDist, etc.) become a followup if requested.
- **Five pattern types** cover all 21 tunables. The  enum is the per-spec picker; unknown patterns fall through to an empty placeholder SVG (no throw).
- **CSS  on ** reviewed and intentionally kept: bg/fg have genuinely different colors (cyan primary vs muted gray), so the property is harmless + useful for line-edge cleanliness on stroked paths.

### Stats

- 13 new tests; final tally: **556 / 556 pass** (+13 vs v0.47.0's 543).
- Vite build OK (no new warnings).

# AI Performance Protocol — LOG.md

> **Purpose:** Single source of truth for demo AI performance history,
> tuning decisions, and iteration protocol. Read before modifying AI.
>
> **Goal:** Collect ALL powerups, destroy ALL asteroids. Zero idle, zero missed pickups.

---

## Current State: v0.47.0 — AI Live Tuner Panel + "WHY" Debug Row

**Status:** ✅ 543 tests pass (was 493 at v0.46.1), build succeeds.

### Problem

User reported two persistent issues with the demo AI:
1. **"Die ahip ai ist noch immer sehr schlecht"** — even after v0.46.1 the AI wasn't performing as expected.
2. **"Der optimize loop ist nicht wie ich es wünsche"** — the Python tuning loop (`scripts/ai_tuning_loop.py`) ran 8 captures \u00d7 60 s = ~10 min per round and was a black box.

Visiblility + iteration speed were the missing pieces. The user wanted sliders in the browser.

### Architecture

#### 1. Live mutable SSOT (`src/entities/ai-tunables.js`)

Previously: `AI_TUNABLES = Object.freeze({ ... })`. The Python tuning loop had to write the file, git commit, and reload.

Now: **frozen defaults + mutable live bag**, side-by-side.
```
AI_TUNABLE_DEFAULTS = Object.freeze({ evadeDist: 10, ... });   // SSOT for values
AI_TUNABLES         = { ...AI_TUNABLE_DEFAULTS };               // mutable bag (live)
resetAITunables()   = Object.assign(AI_TUNABLES, AI_TUNABLE_DEFAULTS);
exportAITunables()  = JSON.stringify(AI_TUNABLES, null, 2);
```

`src/entities/ai.js` reads EVERY tunable via `opts.X ?? AI_TUNABLES.X` so a slider drag is visible on the very next brain tick. Factory overrides (used by tests) still take precedence — the `??` chain ensures test isolation isn't broken.

#### 2. Live Tuner Panel (`src/ui/ai-tuners-panel.js`)

New bottom-right panel above the AI debug overlay. 21 sliders in 6 groups:

| Group    | Sliders |
|----------|---------|
| Fire     | `fireHeadingGate`, `fireMinDist`, `fireMaxDist`, `bulletSpeed` |
| Thrust   | `thrustHeadingGate`, `yawDeadband` |
| Evade    | `evadeDist` |
| Powerup  | 10 tunables from `powerupMaxChaseDist` through `powerupFinalApproachSpeed` |
| Target   | `asteroidSizeBias`, `forwardConeHalfAngle`, `powerupNearBehindThreshold` |
| Laser    | `laserFireHeadingGate` |

Action bar: `RESET \u2192 DEFAULTS` (calls `resetAITunables()`) + `COPY JSON` (writes to clipboard + console.log).

#### 3. "WHY" debug row (`src/entities/ai.js` + `src/ui/ai-debug-overlay.js`)

Every behavior (evade, engage, collect, idle) now returns a `decision.reason` string explaining which threshold fired:

- EVADE: `nearest 5.0u < evadeDist 10.0u`
- COLLECT: `PU @ 23.4u, closing 18u/s, velErr 4.2u/s`
- ENGAGE (asteroid): `AST L @ 24.0u, closing 20.0u/s`
- IDLE: `idle (no asteroids in range)`

The AI debug overlay's modes chip + target row now include this row.

#### 4. Per-cell skip-if-unchanged in panels view (`src/ui/ai-debug-overlay.js`)

The `update()` function previously used a global 80ms throttle that could swallow back-to-back test updates and user-visible flips. Replaced with per-cell `lastWritten = {}` cache inside `setText()`: one string compare per cell per frame, never drops real changes. The brain sits in IDLE for many ticks, so ~95 % of writes auto-skip; mode changes that swap between two strings many times per second still capture every flip.

### Files changed

- `src/entities/ai-tunables.js` — mutable bag + frozen DEFAULTS + reset/export helpers.
- `src/entities/ai.js` — every tunable now reads via `opts.X ?? AI_TUNABLES.X`; every behavior returns a `reason` string.
- `src/ui/ai-tuners-panel.js` — **new**, 21 sliders + reset + copy-json buttons.
- `src/ui/ai-debug-overlay.js` — WHY row + per-cell skip; chip extension for evade mode.
- `src/main.js` — wires tuner panel mount, hooks `resetAITunables()` + `exportAITunables()` for the buttons.
- `index.html` — `#ai-tuners` container.
- `src/styles.css` — `.ai-tuners` BEM block (.ai-tuner__row, .ai-tuner__slider, .ai-tuner__value, action buttons, status).
- `tests/ai-tunables.test.js` — **new**, 17 tests for live mutability + reset + export.
- `tests/ai-tuners-panel.test.js` — **new**, 29 tests for pure helpers + factory smoke + setValue/reset/dispose.
- `tests/ai-debug-overlay.test.js` — extended with WHY row + per-cell update verification.
- `src/version-constants.js` — bumped to `v0.47.0`.

### What replaced the python loop

The Python tuning loop (`scripts/ai_tuning_loop.py`) is **not deleted** — it remains for batch searches over wide parameter ranges or unattended sweeps. The browser panel is now the primary tuning surface: 1 slider drag ≈ 1 frame of feedback. The loop can still produce candidate presets that the user copies back into `ai-tunables.js` as the new `AI_TUNABLE_DEFAULTS`.

### Validation

- 543 tests pass, 0 failures.
- Vite build succeeds (2.15 s, 207 KB gzipped main bundle).
- Browser: load `localhost:5173`, drag any slider, observe the AI debug overlay + the AI behavior change within one tick.

---

## Previous State: v0.46.1 — Powerup Intercept Controller + Edge-Case Tests

**Status:** ✅ 493 tests pass, build succeeds.

### v0.46.0 Changes

**Problem:** User reported that powerup approach was not fluid — the AI would orbit or fail to collect a nearby powerup despite knowing its velocity and trajectory.

**Root cause:** `collectBehavior` in `src/entities/ai.js` was position-only. It turned toward the powerup and thrust when aligned, but it did not account for the ship's existing velocity or the powerup's motion. When the ship circled a powerup, forward thrust acted as centripetal force and sustained the orbit.

**Fix:**
- Replaced the position-only controller with a **velocity-error intercept controller**.
- Predicts the powerup's future position using its current velocity and exponential drag (`POWERUP_PUSH_DRAG`).
- Computes a desired closing velocity bounded by the ship's braking envelope (`LINEAR_DRAG`).
- Steers toward the **velocity-error vector** (`desired - current velocity`), actively cancelling tangential orbit velocity.
- Added a final-approach guard to maintain minimum closing speed when very close, preventing the ship from stalling just outside the collection radius.
- Extracted all controller constants into `AI_TUNABLES` (`src/entities/ai-tunables.js`) so the tuning loop can adjust them:
  - `powerupCruiseSpeed`
  - `powerupMinApproachSpeed`
  - `powerupApproachGain`
  - `powerupBrakeSafetyFactor`
  - `powerupVelocityErrorThreshold`
  - `powerupFinalApproachDist`
  - `powerupFinalApproachSpeed`

**Files changed:**
- `src/entities/ai.js` — rewrote `collectBehavior` with velocity-error controller.
- `src/entities/ai-tunables.js` — added powerup controller tunables.
- `tests/ai.test.js` — updated existing tests, added tangential-velocity regression test.
- `src/version-constants.js` — bumped to `v0.46.0`.

**Validation:**
- 488 tests pass, build succeeds.
- Browser capture pending.

---

## Previous State: v0.38.1 — Predictive Evade Tuning (Lookahead 0.8s + Buffer 1.5u)

**Status:** ✅ 519 tests pass, build succeeds. Frame analysis showed 88% high-motion
(84% in v0.38.0) — the problem shifted: wider thrustHeadingGate (0.10→0.25) makes
the ship thrust more constantly, producing more motion regardless of evade behavior.

### v0.38.1 Changes

**Two tuning adjustments based on 13.5s frame analysis (81 frames @ 6fps):**

1. **`predictiveEvadeLookahead`**: 1.5→0.8s. Reduces collision detection corridor
   from 60-120u to ~40-64u at cruise speed. Combined with tighter buffer, eliminates
   grazing-pass false positives.

2. **`PREDICTIVE_EVADE_BUFFER`**: 3.0→1.5u. Tightens the collision margin so that
   only asteroids within 3.9u (small) to 8.9u (large) of the flight path trigger
   predictive evade. Old values (5.4u-10.4u) were too conservative in dense field.

### Key Finding from v0.38.0→v0.38.1

**The high motion isn't caused by predictive evade** — it's caused by the wider
`thrustHeadingGate: 0.25`. The ship now thrusts while slightly off-heading,
maintaining higher average speed and producing more camera motion. 88% high-motion
(up from 84%) confirms this: tighter evade parameters didn't reduce motion because
thrust gate is the real driver.

### Open Question

Should `thrustHeadingGate` be reduced (0.15-0.18) to reduce constant-thrust behavior?
A tighter gate means pure stop-turn-thrust: ship clears its turn, THEN accelerates.
Less motion, but slower engagement. Tradeoff depends on user preference.

### Architecture
- **5 levels (priority):** EVADE → PREDICTIVE EVADE (0.8s) → POWERUP → ASTEROID → IDLE
- **Engagement:** ship thrusts while turning (0.25 rad gate), fires up to 90u
- **Brake:** triggers at 30u with closingSpeed > 20, releases at speed < 10

---

## Iteration History

### v0.37.2 — Powerup Coast-In + Smarter Collection
- **engageTarget allowCoast:** separated from allowBrake so powerups coast without braking.
- **pickTarget powerupIsClose:** 18→25u.
- **pickTarget urgency:** `|| pDist < best.dist` for powerup-vs-asteroid priority.
- **Tests:** 114 pass (+1 new regression test for low-speed powerup approach).

### v0.36.0 — Stop-Turn-Thrust Pattern
- **thrustHeadingGate:** 0.50→0.10 rad. Turn without thrust, fly straight when aligned.
- **Score:** +5870/25s (2.6× improvement vs v0.35.0).
- **Tests:** 90 pass (was 89). Browser verified clean linear approaches.

### v0.35.0 — Brake Hysteresis Fix + Fire Cone Tuning
- **Brake hysteresis:** `closingSpeed → speed` based. Fixes powerup orbiting.
- **Fire range:** 120→60u. Fire cone: 0.25→0.30 rad.

### v0.34.3 — Early Aggressive Brake
- BRAKE_DIST 30→40, entry 35→25, exit 15→10, coastDist 50→40.

### v0.34.2 — Wider Cone (REVERTED)
- fireHeadingGate 0.25→0.35, evadeDist 8→6. Score dropped.

### v0.34.1 — Brake Hysteresis
- Entry 35, exit 15. evadeDist 12→8.

### v0.34.0 — Active Brake
- Flip 180° + thrust backward. Eliminated fly-through.

### v0.33.x — Powerup-Priority + Coast-In
- Absolute powerup priority, coast-in controller, adaptive fire cone.

---

## Tools & Automation

### Video Analysis Pipeline (v0.37.2)

Drei Scripts für automatisierte Game-Analyse ohne manuelles Eingreifen:

| Script | Beschreibung |
|--------|--------------|
| `scripts/ai_video_loop.py` | ffmpeg screen capture → GIF + summary.json (brightness, motion). macOS screen recording permission benötigt. |
| `scripts/ai_browser_capture.py` | Playwright headless browser capture → GIF + frames. `pip install playwright` benötigt. |
| `scripts/run-ai-loop.sh` | **Orchestrator**: Vite start → capture → stop → analyse. `--mode browser` funktioniert vollständig handsoff. |

**Bugfix (v0.37.2):** `ai_video_loop.py` captured nur 1 Frame (wiederholt) — ffmpeg schrieb alle Frames in dieselbe Datei `frame.png`. Gefixt: `-t seconds -vf fps=N` mit nummeriertem Output-Pattern `frame_%03d.png`. Zusätzlich: `shutil_which` → `shutil.which()`, `Image.fromarray()` für PIL last-resort, `import imageio` statt `.v2`.

**Test (Stand 2026-07):** 11/12 Frames pro Capture (90%-Threshold). GIF-Export funktioniert (MP4 via imageio hat TiffWriter-Warning, fällt auf GIF zurück).

---

## Previous State: v0.37.1

| Parameter | Default | Effect | Tune When... |
|-----------|---------|--------|--------------|
| `evadeDist` | 8 | Evasion trigger | Ship collides → increase; too passive → decrease |
| `interceptLookaheadS` | **2.0** | Intercept horizon v0.37.0 | Over-leads at distance → decrease |
| `predictiveEvadeLookahead` | **3.0** | Collision prediction horizon v0.37.0 | False dodges → decrease; missed collisions → increase |
| `predictiveEvadeMargin` | **12.0** | Collision margin v0.37.0 | Too twitchy → decrease; too late → increase |
| `bulletSpeed` | **400** | Bullet speed for lead fire v0.37.0 | Laser/hitscan → set to 0 |
| `powerupBiasU` | 9999 | Powerup priority | Misses powerups → increase |
| `thrustHeadingGate` | 0.10 | Align threshold | v0.36.0: tight stop-turn-thrust |
| `fireHeadingGate` | 0.30 | Fire cone width | Misses shots → increase; wastes ammo → decrease |
| `fireMinDist` | 0 | Min fire distance | Friendly fire → increase |
| `fireMaxDist` | 60 | Max fire distance | Wasted far shots → decrease |
| `coastDist` | 40 | Coast-in distance | Overshoots → increase; too slow → decrease |
| `BRAKE_DIST` | 40 | Brake trigger distance | Fly-through → decrease |
| `BRAKE_ENTER_SPEED` | 20 | Brake entry speed (closing) | Oscillation → increase; fly-through → decrease |
| `BRAKE_EXIT_SPEED` | 10 | Brake exit speed (absolute) | Oscillation → increase |
| `laserFireHeadingGate` | 0.20 | Laser cone | Laser misses → increase |

---

---

### v0.38.x — Particle System Overhaul (Smoke + Debris)

**Core rewrite of `src/systems/particles.js`** — performance optimization and visual overhaul:

**Performance (free-list + active-list, pool 2100→720):**
- `acquire()`: O(1) pop from `freeSmoke`/`freeDebris` arrays (was O(n) pool scan).
- `update()`: iterates only `active` array (live particles, ~50-200), not entire pool.
- Death path: O(1) via `p.poolIndex` (was O(n) `pool.indexOf(p)`).
- Pool size: 720 = (8 smoke + 40 debris) × 15 concurrent explosions (was 2100).

**Smoke texture (domain-warped FBM noise, 128×128):**
- Shape is NOISE-driven, not radial-gradient. 2-level domain warping (warpStrength 1.2).
- 4-octave FBM + cosine interpolation. Three noise layers blended (billow 40% + wisp 35% + fine detail 25%).
- Edge fade at `pow(dist, 6)` — barely affects shape, prevents hard canvas edges.
- Center boost removed entirely — shape is pure noise, not distance-weighted.

**Smoke dynamics:**
- Growth: `Math.pow(t, 0.3)` — explosive (at t=0.1 → 50% grown).
- Opacity: `Math.exp(-t * 5)` — rapid fade (at t=0.4 → ~0.14 alpha in texture).
- Base opacity: `0.09` per particle (8 puffs × 0.09 = visibly layered).
- Count: 8 puffs per explosion (was 30, better layering with fewer).
- Start size: 1.2u × scale. End size: 30× start (screen-filling).

**4 debris texture variants (Canvas2D procedural):**
| Variant | Shape | Color Base |
|---------|-------|-----------|
| 0 Angular Shard | Sharp polygon, 4-5 verts | Dark (0.45) |
| 1 Chunky Fragment | 7-9 rounder verts with curves | Medium (0.55) |
| 2 Elongated Splinter | Stretched Y-axis, 5-6 verts | Mid-dark (0.50) |
| 3 Porous Crumb | Noise-based with holes | Light (0.60) |

- Each variant gets unique color tint (r/g/b per variant).
- Pool cycles through variants deterministically (poolIndex / 2 % 4).
- Debris size: 0.4u × scale × (1-10x random) — visible chunks.
- Debris speed: 5→20 u/s (flies further, 4× increase).
- Spawn offset: `* 5.0` (smoke), `* 4.0` (debris) — wide scatter.

**Iteration history within v0.38.x (no intermediate commits):**
- Initial: warpStrength 0.6, center boost, radial gradient fallback
- Fixed: makeSmokeCanvas(64) → (128) — höhere Auflösung
- Fixed: variant 3 alpha 180 → 255 (volle Deckkraft für Porous Crumb)
- warpStrength 0.6→1.2 (doppelte Verzerrung), center boost entfernt
- Smoke offset: `* 0.6 → * 2.0 → * 5.0` (zunehmend versetzt)
- Debris offset: `* 0.3 → * 1.5 → * 4.0`
- Smoke opacity: `0.15 → 0.11 → 0.5` (final)
- Debris rotation: `Math.random() * Math.PI * 2` (nicht alle gleich)
- Debris stretch: `0.6-1.4` (bricht perfektes Quadrat)

**Tests:** 519 pass (particles tests + smoke texture + 4 debris variants + pool behavior).

### v0.40.0 — Collision Expansion + Visual Polish

**Debris visual polish:**
- `DEBRIS_SIZE_END_MULT: 0.1 → 1.0` — debris keeps constant size (no shrink).
- Size formula separated: smoke uses `pow(t, 0.3)` growth, debris uses constant `p.sizeStart`.
- Zufalls-Rotation: `material.rotation = random * 2π` — jedes Teil anders ausgerichtet.
- Nicht-uniforme Skalierung: `set(size * stretch, size / stretch)` — Fläche bleibt erhalten.

**Asteroid↔Asteroid collision — `findAsteroidPairs(asteroids) → [{i,j}]`:**
- O(n²) overlap detection (acceptable for ~300 asteroids, ~45K checks at <0.1ms).
- `resolveAsteroidCollision(a, b)`: mass-weighted elastic bounce with restitution 0.5.
  - `pushA = overlap × (massB / totalMass)` — massengewichtete Separation.
  - Velocity impulse along collision normal: `-(1 + e) × relVn / totalMass`.
  - Early-exit for already-separating pairs (relVn > 0) and degenerate cases (dist < 0.001).

**Asteroid↔Powerup collision:**
- `findAsteroidPowerupIndex({asteroids, powerup})` → first overlapping index or -1.
- `resolveAsteroidPowerupCollision(asteroid, powerup)`: push powerup out with 0.5u buffer.
  - Kick velocity: `8 + overlap × 3` (stronger for deeper overlaps).
  - `powerup.pushAway(vx, vz)`: accumulates kick velocity with exponential decay (drag=3.0).

**Ship-asteroid detection fix:**
- `SHIP_RADIUS: 1.4 → 2.0` — better matches the 3×-scaled ship mesh.
  - Ship body cone has radius 1.0 at base × 3 = ~3 units wide; 2.0 covers most of the body.
  - Previous 1.4 was too tight, causing visible overlaps without detection.

**New entity APIs:**
- `asteroid.setVelocity(vx, vz)` — mutates spec.velocity for elastic bounce.
- `powerup.pushAway(vx, vz)` — kick velocity with exponential decay in update().

**Integration:** wired into `main.js` `processCollisions()` — runs asteroid-asteroid + asteroid-powerup resolution **before** bullet/laser checks so settled positions don't affect destruction pass.

**Tests added:** 18 new collision tests (pair detection, separation, momentum transfer, large/small mass, powerup push). Total suite: **539 tests pass**, Vite build OK.

---

### v0.41.x — AI Powerup Collection Fix

**Problem:** The demo AI collected **0 of 2 powerups** in a 60s browser capture. It destroyed asteroids but ignored extras.

**Root cause:** `pickTarget` in `src/entities/ai.js` used an `asteroidIsUrgent` check (`best.dist < 35`) that blocked powerup selection whenever any asteroid was within 35u. In the dense streaming bubble (~300 asteroids) this was almost always true, so the AI never chased powerups unless it happened to wander within 25u of one.

**Fixes:**
- `DEFAULTS.powerupBiasU`: 25 → 9999 (absolute priority within chase range).
- `DEFAULTS.powerupMaxChaseDist`: 250u (covers the whole streaming bubble).
- `pickTarget` restructured: powerup priority evaluated against the **nearest asteroid**, not the committed target.
- Powerup approach: `allowBrake=true`, `brakeDist=60`, `coastDist=8` (early braking + tight creep-in).
- `main.js`: DEMO powerup lifetime 12s → 20s.

**Validation:**
- 543 tests pass, build succeeds.
- 60s browser capture: **3 of 4 powerups collected** (was 0 of 2).
- Metrics: 10 asteroids destroyed, score 830.

---

### v0.43.0 — AI Powerup Collection Final Fix

**Problem:** After v0.42.0 the AI still collected **0 of 1–2 powerups** in 60s browser captures. It destroyed asteroids and scored well, but ignored extras.

**Root causes & fixes (cumulative):**
1. **Collection radius too small** — `src/systems/powerup-system.js` only checked the powerup's own radius. Added `SHIP_RADIUS` so the effective pickup radius became ~6.5u.
2. **Powerup prediction wrong** — `src/entities/ai.js` extrapolated powerup velocity linearly up to 2s, but pushed powerups decelerate exponentially (`drag = 3.0`). Replaced with the exact remaining-distance bound `v0 / POWERUP_PUSH_DRAG`.
3. **Orbiting / overshoot** — custom `collectBehavior` speed-cap logic caused thrust-while-turning, making the ship curve past the powerup. Radically simplified `collectBehavior` to reuse `steerToward` with a tight `powerupThrustGate`.
4. **Speed control** — added distance-adaptive closing-speed control (`5–30 u/s`) so the ship approaches fast from far away but slows down before entering the pickup radius.
5. **Magic-number coupling removed** — exported `POWERUP_PUSH_DRAG` from `src/entities/powerup.js` and imported it in `src/entities/ai.js`.

**Validation:**
- 485 tests pass, build succeeds.
- 60s browser capture: **1 of 2 powerups collected** (was 0 of 2), 39 asteroids destroyed, score 2560.

**Remaining gap:** 50% collection rate. The second powerup was missed because the AI was still moving too fast or slightly off-center as it crossed the pickup radius. Further improvement options: tighten thrust gate further, add a final creep-in phase, or widen the pickup radius.

---

### v0.45.1 — AI Powerup Orbit Trap Fix

**Problem:** User reported a powerup in short distance that the AI ship could not collect: the ship was under constant acceleration, flying in a circle, and the distance to the powerup did not change. This is a classic orbital trap caused by the powerup collection controller.

**Root cause:** `collectBehavior` in `src/entities/ai.js` used `closingSpeed < desiredClosing` to decide whether to thrust. When the ship was circling a nearby powerup, its velocity was mostly tangential, so `closingSpeed` was near zero. The controller interpreted this as "too slow" and applied forward thrust, which acted as a centripetal force and sustained the orbit indefinitely.

**Fix:**
- Added an total-speed guard: `speed < desiredClosing * 1.5`.
- When the ship's total speed is much higher than the desired radial closing speed while the closing speed is low, the ship is clearly orbiting. Suspending thrust lets `LINEAR_DRAG` decay the tangential velocity, shrinking the turn radius and allowing the ship to spiral into the collection radius.

**Files changed:**
- `src/entities/ai.js` — `collectBehavior` now computes `speed = Math.hypot(aiVel.x, aiVel.z)` and gates `needMoreClosing` on `speed < desiredClosing * 1.5`.
- `tests/ai.test.js` — added regression test "collectBehavior: stops thrusting when orbiting a nearby powerup".

**Validation:**
- 487 tests pass, build succeeds.

*Last updated: v0.43.0 — AI Powerup Collection Final Fix (485 tests)*

---

### v0.44.0 — Automated AI Tuning + Video Analysis Pipeline

**Goal:** Give the user a repeatable, automated way to measure AI performance against a mathematical model and tune the AI toward that model.

**New files:**
- `src/systems/capture-markers.js` — high-contrast wireframe markers (green ship ring, red asteroid spheres, yellow powerup ring) for reliable video analysis.
- `src/entities/ai-tunables.js` — small SSOT module for AI constants the tuning loop can adjust without touching `ai.js`.
- `scripts/ai_tuning_loop.py` — automated tuning loop:
  - Runs a baseline browser capture.
  - Derives realistic targets from that baseline (capped by a theoretical model).
  - Uses random search + hill-climbing over `ai-tunables.js`.
  - Runs captures, analyzes frames, keeps the best parameter set.
  - Restores the original `ai-tunables.js` on Ctrl-C.
- `scripts/analyze_frames.py` — extended with optical marker detection (ship/asteroid/powerup counts + pixel coverage) using color thresholding and connected-component labeling.
- `scripts/ai_browser_capture.py` — injects `window._captureState` so the in-game debug HUD shows REC status, remaining time, and capture mode.
- `src/ui/debug-hud.js` + `index.html` — new Capture / Cap Time / Cap Mode rows in the debug HUD.
- `src/main.js` — wires capture markers, reads `window._captureState`, and updates the debug HUD capture fields.

**Mathematical model (targets):**
- Asteroids/min: 120 (theoretical ceiling ≈ 166; baseline + 30 % capped).
- Powerups/min: 8 (theoretical ceiling ≈ 10 from spawn delay + travel time).

**Validation:**
- 485 tests pass, build succeeds.
- 15s browser capture on `localhost:5175` successfully records frames, injects `_captureState`, and `analyze_frames.py` detects markers.

---

### v0.41.x+ — Frame Capture Fix

**Problem:** `scripts/analyze_frames.py` reported `motion=0.0` for all frames in AI video captures. Investigation showed the captured frames were entirely black (mean brightness 0, std 0).

**Root cause:** WebGL clears its drawing buffer after presentation by default. When Playwright asynchronously called `canvas.toDataURL('image/jpeg', 0.92)` from `page.evaluate()`, it read an already-cleared buffer.

**Fix:**
- `src/scene.js`: Added `preserveDrawingBuffer: true` to the `THREE.WebGLRenderer` constructor. This retains the buffer contents until the next explicit clear, so `toDataURL()` captures the rendered frame.
- `scripts/analyze_frames.py`: Added a clear warning when all frames are entirely black, pointing to the `preserveDrawingBuffer` setting.

**Validation:**
- 543 tests pass, build succeeds.
- 30s browser capture: mean brightness ~28.5, mean motion 5.4, 27% high-motion frames.


---

### v0.42.0 — AI Combat & Capture Stability Fixes

**Problem:** User reported "massive bugs with collision detection and targeting" plus powerup-collection arcs where the AI would fly toward a powerup, arc around it, and fail to collect it in one pass.

**Root causes & fixes:**
- `src/main.js`: `processCollisions()` used `dt` but was called without it, causing a `ReferenceError` that crashed the game loop on frame 1. This produced entirely black captures with score/activity at 0. Fixed by passing `dt` into `processCollisions(dt)`.
- `src/entities/ai.js`: Powerup targets had both braking AND coasting disabled, forcing continuous thrust. The ship overshot the pickup radius and orbited the powerup. Re-enabled coasting (`allowCoast: true`) for powerups so the ship glides into the pickup radius. Braking stays disabled so the ship does not flip away.
- `src/systems/collision.js`: Fast bullets (400 u/s) could tunnel through small asteroids between frames. Added swept-sphere collision in `findBulletHits` using a new `distSqToSegment2D` helper.
- `src/systems/collision.js` + `src/entities/ai.js`: Raised `SHIP_RADIUS` from 2.0/1.4 → 3.0 to match the 3×-scaled ship mesh, making AI evasion and collision checks consistent with the visual model.
- `scripts/ai_browser_capture.py`: Added Playwright `pageerror` and `console` listeners so JS runtime crashes are visible in capture logs instead of silently producing black/empty frames.

**Validation:**
- 544 tests pass, build succeeds.
- 60s browser capture: score 270, 4 asteroids destroyed, 2/3 powerups collected (was 0/0/0 before the fixes).


---

### v0.45.0 — AI Flight Maneuver Debug + Velocity-Aware Steering

**Problem:** User reported the demo AI's flight maneuvers were still "unbrauchbar" — the ship wobbled, circled, or thrust without purpose.

**Fixes:**
- **`src/entities/ai.js` — velocity-aware steering:**
  - `steerToward` now accepts `opts` with `desiredClosingSpeed` and `thrustGate`.
  - `engageBehavior` uses distance-adaptive approach speed: `desiredClosing = clamp(dist * 0.4, 5, 60)` u/s. Far targets get a sprint; close targets coast in.
  - `evadeBehavior` now reads the ship's closing velocity toward the threat. Moving toward the threat → turn retrograde and thrust away. Already moving away → thrust perpendicular to widen the gap.
  - Angular-velocity prediction (`predictedDiff = wrapAngle(targetDiff + angularVel * YAW_INERTIA_TAU)`) is reused in evade to avoid overshoot.

- **`src/systems/ai-flight-debug.js` — new 3D debug overlay:**
  - Green line = ship velocity vector.
  - Cyan line = ship forward heading.
  - Yellow cross = current chase target.
  - Magenta cross = lead-fire predicted intercept point.
  - Red ring = emergency evade radius.

- **`src/main.js` + `index.html` — wiring + toggle:**
  - Added `AI FLIGHT: ON/OFF` button to the debug HUD.
  - Exposed `window.AI_FLIGHT_DEBUG` getter/setter.
  - Wired `predictedPos` from the AI's `lastDecision` into the overlay.

- **Cleanup:**
  - Removed orphaned `collision-cage-debug` references and duplicate `captureMarkers` declaration.
  - Removed orphaned `debug-toggle-cage` button from `index.html`.

**Validation:**
- 486 tests pass, build succeeds.


## v0.59.0 (radar radius = 3 x ship sight)

**Why:** the radar's 80u scope was a hardcoded relic from v0.23.x that didn't track the AI's reactive range OR the streaming bubble OR any meaningful "ship sight" reference. The user's intuition is right -- the radar should cover ~3x what the player can see, not 1/8 of it. We chose the streaming bubble as the reference (the player literally sees this much of the world; 3x gives a generous outer ring). Implementation is a single live-getter callback, evaluated every frame, with full defensive fallback chain (getter > static > config default).

**Shipped:** commit pending. ~14 commits ahead of remote per the standing push-as-rule (the sandbox push keeps timing out on network -- run `git push origin refine-coded-ai` from your local terminal whenever convenient and the queue lands in one shot).


## v0.60.0 (pirate combat loop)

**Why:** v0.56.0 added the pirate foundation (pirates exist, aggroDist behavior, fire loop scans ships), but the pirates only saw the player in their `getShips` array -- they didn't attack each other. AND there was no bullet-vs-ship collision, so pirate shots passed through every ship. The user explicitly asked for the AI behavior; we also added the hit-registration + destruction layer to close the kill cycle.

**Shipped:** commit pending. ~14 commits ahead of remote per the standing push-as-rule.

**Open decisions**:
- Pirate respawn: NONE for now (user can ask for a respawn timer later if they want).
- Demo AI friendly fire: incidental hits count (no source-based filtering). Acceptable for MVP.
- Cross-targeting: pirate1's `getShips` = `[ship, pirate2.getShip()]`; pirate2's = `[ship, pirate1.getShip()]`. Both brain calls in this loop can race (in different ticks), so the bullet-pool despawn safety is the only invariant that matters.


**v0.68.0 (arbeitet wie die älteren Einträge — pure Reference-Notiz):** alte-Asteroiden-Cleanup + Sonnen-Beleuchtung mit Schatten. Siehe ausführliche Erklärung in `/Users/alexandermastny/Documents/Development/asteroids-freebuff/AGENTS.md` → Done-Liste ("v0.68.0 — alte Asteroiden raus + Sonnen-Beleuchtung mit Schatten"). Validation: 614/614 Tests, Build clean.

## v0.69.0 — spawn shield + multi-buff HUD + 30s shield pickup + per-type powerup GLB cache + visible sun

- **Spawn shield (5s) on every respawn** — `ship.reset()` in src/entities/ship.js now adds a `'shield'` buff (SPAWN_SHIELD_DURATION_S=5) AFTER state.buffs.clear() and emits `buff:added { reason:'spawn' }`. Honors any in-progress pickup shield via `Math.max(existing, 5)` so respawning never shortens a 30s pickup down to 5s. Closes the "ich werde sofort wieder abgeschossen" gap.
- **Multi-buff HUD with vector graphics** — addBuffCard in src/ui/hud.js replaced the v0.11.x plain-text chip with a richer card: inline SVG icon per type (BUFF_ICON_PATHS table with currentColor for CSS-tint flow-through), uppercase TYPE label, 96px draining progress bar driven by `--buff-progress` CSS variable updated per-frame in `hud.update()`, tabular-nums seconds-remaining timer. Multiple buff cards stack horizontally + wrap on narrow viewports in the `.hud__buffs` rail. src/styles.css gets a `.hud__buff-card` BEM block; old `.hud__buff` chip CSS removed (dead code).
- **Shield pickup duration 10s → 30s** — POWERUP_SHIELD_DURATION_S in src/systems/powerup-system.js + BUFF_DEFAULT_DURATIONS_S['shield'] in src/entities/ship-constants.js both bumped from 10 → 30. Two values MUST agree: see comments in both files. Long enough to fly out of hostile spots, deal with pirates, loop back for cleanup asteroids. HUD chip's bar + timer visibly drain during the longer window.
- **Per-type GLB cache split** — src/entities/powerup.js: POWERUP_GLB_URLS (Object.freeze) replaces the legacy single `POWERUP_GLB_URL`. `_glbCache`: `Map<type, THREE.Group | null>` replaces single `_glbRoot`. `loadPowerUpGlb(spec.type)` returns null when the type has no URL — shield intentionally stays on the procedural mint icosahedron placeholder until the user supplies a real mesh + PBR. The legacy `/models/powerup-laser.glb` literal is orphaned (no caller imports it; user will register it under the per-type map when they ship a new asset).
- **Sun fix visibility** — SUN_DIRECTION.z flipped +0.7 → -0.7 in src/scene/lighting-constants.js. The previous +0.7 placed the sun BEHIND the follow camera for yaw=0 ships (camera sit at ship+(0,7,+22) looking toward -Z; sun at ship+(361,441,+561) is in the behind-camera hemisphere). The -0.7 flip puts the sun at ship+(361,441,-561), in front of the camera + visible at spawn. Shadows now cast toward the camera (backlit cinematic). The user can finally see the sun they asked for in v0.68.0.
- **Test updates** — tests/powerup-system.test.js: shield-pickup assertion flipped `duration: 10 → 30`. tests/ship.test.js: v0.61.0 reset()-clears-shield test replaced with v0.69.0 contract (reset clears existing buffs then re-applies a fresh spawn shield with max-length preservation). tests/hud.test.js: new buff-card lifecycle tests (add/update/remove) + global `document` shim for Node so `document.createElement` works in tests.


## v0.69.1

Hot-fix for v0.69.0 ordering bug in `ship.reset()`. The `state.buffs.get('shield')?.remaining ?? 0` was called AFTER `state.buffs.clear()`, so the Map was always empty at read time, and `Math.max(SPAWN_SHIELD_DURATION_S, 0)` was always 5s. A pickup shield mid-PLAYING (e.g. 28s of a 30s pickup) silently got reduced to 5s on every respawn.

Fix: capture `existingShield` BEFORE `state.buffs.clear()`. Use preserved value as the seed for the spawn-shield duration via `Math.max(SPAWN_SHIELD_DURATION_S, preservedShieldS)`. Net result:
- Fresh respawn (no shield) -> 5s spawn shield (unchanged).
- Mid-PLAYING respawn with active 28s pickup shield -> still 28s (preserved).
- Respawn with 1s-expiring pickup shield -> bumped up to 5s.

3 new regression tests in tests/ship.test.js pin the contract. Total 621 tests, build clean. Bug originally caught by code-reviewer-minimax-m3 on the v0.69.0 commit (16c0b66); this is the follow-up hotfix commit per project precedent.

## v0.69.2

Sun-visibility fix per user complaint "ich sehe keine sonnenkugel\u2014 vielleicht weil ich nicht rauf und runterdrehen kann". The user correctly identified that a 2DOF game with no pitch input can't see anything above the play plane's horizon.

SUN_DIRECTION.y was 0.55, placing the sun ~33\u00b0 above horizontal. Camera vertical FOV is 62\u00b0 (31\u00b0 half-angle) and looks ~14\u00b0 below horizontal (camera at Y=+7 looking at play-plane target Y=0). Upper FOV edge therefore sits at +17\u00b0 above horizontal. y=0.55 \u2192 y=0.15 reduces the sun's vertical angle to ~10\u00b0 (still above the horizon, clearly off the play-plane midline).

Side effects:
- Shadow length increases (dusk-like\u2014cinematic).
- Z=\u22120.7 (forward, v0.69.0 fix) unchanged.
- X=0.45 unchanged.
- Lighting-follows-ship logic unchanged.

No code-reviewer-minimax-m3 verification (routing issues\u2014fallback to npm test + browser smoke-test per AGENTS.md Known Quirks). Total tests unchanged at 621 (literal-value change, no logic).

## v0.69.3

Hard-space-shadow tuning per user feedback "schatten sollten aber eher hart sein im weltraum oder?".

a) Three.js shadow type: PCFSoftShadowMap \u2192 PCFShadowMap.
b) Per-light blur radius: 4 \u2192 1 (radius=0 would be BasicShadowMap-equivalent and pixel-flicker noisy; radius=1 is the minimum-anti-aliased PCFShadowMap option).

bias=-0.0005 + normalBias=0.02 unchanged \u2014 they were tuned for self-shadow acne on flat surfaces and remain correct for PCFShadowMap.

Visual: asteroid shadows now have hard 1-pixel anti-aliased edges (still looks crisp at 2048\u00b2 shadow map; effectively physically correct for vacuum).
Performance: PCFShadowMap is ~4x cheaper than PCFSoftShadowMap (fewer sub-taps). Net: slight fps win.

No code-reviewer-minimax-m3 verification (routing issues \u2014 fallback to npm test + browser smoke-test per AGENTS.md Known Quirks). Total tests unchanged at 621.

## v0.69.5

User: "make sun twice bright" appeared as the last quick win; the next message
contained a swathe of polish complaints in line:

  1. "den halo der sonne removen. irgendwie sieht es momentan so aus als
     kommt die sonne von allen richtungen."
  2. "die schatten wirken noch immer unrealistisch im vergleich zu star
     wars movies."
  3. "die asteroiden sind eine katastrophe. das lod funktioniert nicht gut
     und optisch sind die absolut nicht realistisch. das mesh ist zb wie
     eine kugel und die textur zeigt eindeutig krater und rockige
     oberfläche."
  4. "teils sind auch schwarze linien in den asteroiden."
  5. "ein donut als asteroid ist eigentlich auch idiotisch."
  6. "zudem glänzen alle objekte viel zu viel. asteroiden sollten nicht
     glänzen."
  7. "das ship sieht wie plastik und nicht wie metall aus."

User explicitly chose "Hybrid (Code-fixes + Nano Banana prompt)" as the
fix strategy. This commit is the code-fix half; the Nano Banana prompt
half is `public/asteroid-prompt.md`.

### What shipped

9 surgical edits across 6 files + 1 new file:

| # | File | Change |
|---|------|--------|
| 1 | `src/scene/lighting-constants.js` | HEMISPHERE_INTENSITY 0.55 → 0.20 + AMBIENT_INTENSITY 0.08 → 0.04 (harder shadows) |
| 2 | `src/systems/space-lighting.js` | `coronaMesh.visible = false` (kill halo bleed) |
| 3 | `src/entities/asteroid.js` (material) | metalness=0 everywhere + roughness=0.95 + DROPPED bumpMap (kills UV-seam black lines + matte regolith) |
| 4 | `src/entities/asteroid.js` (geometry) | craggy rock noiseAmount 0.25→0.40 + noiseScale 2.5→2.0 (less-spherical silhouette) |
| 5 | `src/entities/asteroid.js` (shapeType=3) | REMOVED `buildTorusGeometry` branch (no more donut asteroids) |
| 6 | `src/entities/asteroid.js` (LOD) | `lod.update(camera, 0.5)` for smooth transitions |
| 7 | `src/entities/ship.js` (bodyMat) | brushed-metal: color 0x9aa5b8, metalness 0.85, roughness 0.45 |
| 8 | `src/entities/ship.js` (wingMat) | more metallic: metalness 0.85, roughness 0.4 |
| 9 | `public/asteroid-prompt.md` (NEW) | Comprehensive Nano Banana + Antigravity prompt ready for user |

### Honest rationale

**Why drop bumpMap rather than fix it?**
The bumpMap UV-seam "black lines" were a TEXTURE-vs-NORMAL-MAP
INTERPOLATION MISMATCH on flat-shaded geometry. Three.js evaluates
the normalMap per-fragment AFTER the flat-shading normal; the bumpMap
(height) is interpolated per-vertex, then converted to normals per-
fragment — a different formula that creates visible discontinuities at
seams. Fixing this would require a per-face material (no shared UV),
which would multiply GPU state by 6 different bump interpretations.
Dropping the bumpMap loses the fine bump-scale-based crater depth,
but the normalMap still carries per-texel surface detail. Acceptable
trade-off; the normalMap reads crater detail clearly.

**Why shapeType=3 → craggy instead of just removing the branch?**
A 5-shape variety was nice, but exact-5 is unused elsewhere in the
codebase — `((spec.seed %) 5) + 1 === 4` shapeType IDs are still
deterministic, so removing shapeType=3 just remaps the 20% of
asteroids that hit slot 3 into craggy rock. The deterministic split
graph still preserves the "every chunk regenerates to the same
asteroids" guarantee.

**Why corona.visible=false instead of deleting the mesh?**
Two reasons:
(a) The `lighting` API return exposes `coronaMesh` in the public
interface. Future iterations may want to re-enable the halo
non-destructively; a `visible` flag is one line vs a full code revert.
(b) Disposal of an invisible mesh just doesn't call its .dispose()
faster than a visible mesh — both release the geometry+material. No
performance win either way.

**Why craggy formula unchanged but amount doubled?**
The formula `(Math.abs(n - 0.5) * 2.0 - 0.5) * amount` is genuinely
the right displacement shape for "craggy" (it pushes inward at the
mid-noise value, outward at extremes — gives a more craggy than
smooth surface). The 0.25*radius amount was simply too small to read.
Doubling brings it into the "irregular silhouette" zone without
breaking the formula's intent.

### Validation

- 621/621 tests pass (literal-value tweaks + drop-if-removed-bumpMap
  don't affect test contracts — tests/asteroid.test.js checks
  shape types but not specific render appearance).
- `npm run build` clean (194 KB gzipped, no new warnings).
- Browser smoke-test pending — verification will land in next turn.

### Why a Nano Banana prompt and not a texture refresh in this commit?

The current textures in `public/textures/realistic-{1-5}.png` are
functional but first-cut-quality (visible in the v0.69.4 build).
The user already had a Nano Banana iteration history for the bgnebula
(See CREDITS.md), so they're set up to do another iteration. The
prompt file gives them:
1. Detailed style anchors (vacuum regolith, no specular, tile seams)
2. 5 variant concepts with material character for each
3. Production-ready file output specs (1024×1024 PNG, color spaces)
4. Drop-in file paths
5. Wiring snippet for the ship hull

The ship + asteroids + lighting are now READY for the new textures
to plug in (no code change needed beyond the snippet when the user
regenerates). When the new textures land, the visual jump should be
visibly large without a code change.

### Open decision

Should the slot distribution change (4 shapes now instead of 5)?
Currently shapeType=0 crystalline shard gets ~20%, shapeType=3 used to
be ~20% (now part of ~60% craggy). The craggy "type" is now
disproportionately common. Could rebalance the distribution by
moving crystalline or cratered-potato weighting up — but that's a
content/chunk-constants decision, not a visual-fidelity decision. Not
blocking.

## v0.69.4

User: "make sun twice bright". Four literal tweaks:

a) DIRECTIONAL_INTENSITY 2.6 \u2192 5.2 (\u00d72) \u2014 directional light doubled so lit asteroid faces & ship surfaces read closer to albedo saturation. Hemispherical fill unchanged so the proportional gap between lit and shaded widens (looks more "harsh sun on airless rock").
b) POINT_INTENSITY 0.45 \u2192 0.90 (\u00d72) \u2014 omnidirektional fill at the sun position, supports the directional without deadening shadows.
c) SUN_CORONA_RADIUS 70 \u2192 100u (+43%) \u2014 halo sphere extends visibly past the sun core mesh (radius 30u). Bigger soft glow.
d) coronaMesh opacity 0.32 \u2192 0.55 (+72%) \u2014 punchier halo bleed-through against the deep-space background.

The sun core mesh itself (radius 30u, color 0xfff8e7, MeshBasicMaterial) unchanged \u2014 Three.js color clamps 8-bit framebuffer outputs to [0,1], so increasing the core mesh color alone cannot make it visibly brighter on the existing render pipeline. Doubling the *lights* that the sun lights up is the correct way to make the sun "twice as bright" both visually + physically.

No code-reviewer-minimax-m3 verification (routing issues \u2014 fallback to npm test + browser smoke-test per AGENTS.md Known Quirks). Total tests unchanged at 621.
