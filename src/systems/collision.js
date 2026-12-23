/**
 * Narrow-phase collision — sphere-sphere overlap tests for ship↔asteroid
 * and bullet↔asteroid. Pure: no Three.js, no DOM, no allocations in the
 * hot path. The caller (main.js) handles the side effects of a hit
 * (despawning bullets, splitting asteroids, scoring, lives, game over).
 *
 * Conventions:
 *   - All positions are {x, y, z}.
 *   - All radii are scalar.
 *   - "Hit" means the spheres overlap (center distance < sum of radii).
 *   - A bullet can only hit one asteroid per frame (we break out of the
 *     inner loop on the first hit) but an asteroid can be hit by multiple
 *     bullets per frame (we keep iterating bullets). The caller is
 *     responsible for de-duplicating asteroid removals.
 *
 * @module collision
 */

// ---- Tunables (inline; extract later) -----------------------------------

/** Bullet collision radius (matches BULLET_RADIUS in src/entities/bullet.js). */
export const BULLET_RADIUS = 0.15;

/** Ship collision radius (approximate bounding sphere of the ship mesh).
 * Increased to 3.0 in v0.42.x to match the 3x-scaled visual mesh
 * (the ship body cone has radius 1.0 at the base × 3 = ~3 units
 * wide; the full wingspan is ~6 units). The previous 2.0 was still
 * too tight, causing the visual wings and nose to overlap asteroids
 * without registering hits. */
export const SHIP_RADIUS = 3.0;

/**
 * Score table by asteroid size (classic Asteroids convention + the
 * v0.71.0 HUGE apex tier). Mirrors `ASTEROID_SCORE_BY_SIZE` in
 * `src/world/chunk-constants.js` — kept in sync manually so the
 * collision layer (UI/feedback concern) doesn't have to import
 * from the world data-model layer for what is essentially a
 * presentation table.
 *
 *   - 0 = large:  20 pts
 *   - 1 = medium: 50 pts
 *   - 2 = small:  100 pts
 *   - 3 = huge:   200 pts  (v0.71.0 — 2× small reward for the rare
 *                           apex kill; balances the rarity with
 *                           a meaningful payoff)
 */
export const SCORE_BY_SIZE = Object.freeze({
  0: 20,   // large
  1: 50,   // medium
  2: 100,  // small
  3: 200,  // huge (v0.71.0)
});

// ---- Pure geometry ------------------------------------------------------

/**
 * Sphere-sphere overlap test. Returns true if the two spheres intersect.
 * Squared-distance compare avoids a Math.sqrt.
 *
 * @param {{x:number,y:number,z:number,r:number}} a
 * @param {{x:number,y:number,z:number,r:number}} b
 * @returns {boolean}
 */
export function spheresOverlap(a, b) {
  return overlapXYZ(a.x, a.y, a.z, a.r, b.x, b.y, b.z, b.r);
}

/**
 * Allocation-free core of `spheresOverlap`. Every call site inside a
 * per-frame loop passes scalars, so no `{x,y,z,r}` object literal is
 * created and thrown away.
 *
 * v0.76.0 — why this exists: the asteroid↔asteroid pair sweep used to
 * build two object literals per tested pair. At ~300 asteroids that is
 * ~45K pairs → ~90K short-lived objects per frame, ~5.4M per second at
 * 60fps. That is not a throughput cost, it is GC pressure, which shows
 * up as frame stutter. Numbers in, boolean out.
 *
 * @param {number} ax @param {number} ay @param {number} az @param {number} ar
 * @param {number} bx @param {number} by @param {number} bz @param {number} br
 * @returns {boolean}
 */
function overlapXYZ(ax, ay, az, ar, bx, by, bz, br) {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  const r = ar + br;
  return dx * dx + dy * dy + dz * dz < r * r;
}

// ---- Bullet ↔ asteroid --------------------------------------------------

/**
 * Squared distance from a point to a line segment in 2D (XZ plane).
 * Used for swept-sphere bullet collision so fast bullets don't tunnel
 * through small asteroids between frames.
 *
 * @param {{x:number,z:number}} p
 * @param {{x:number,z:number}} a segment start
 * @param {{x:number,z:number}} b segment end
 * @returns {number}
 */
function distSqToSegment2D(p, a, b) {
  return distSqToSegmentXZ(p.x, p.z, a.x, a.z, b.x, b.z);
}

/**
 * Allocation-free core of `distSqToSegment2D`. The bullet loops call this
 * once per candidate asteroid per bullet, so the previous `{x, z}` literals
 * (three objects per call) were pure garbage on the hottest path of the
 * frame. Numbers in, number out.
 *
 * @param {number} px @param {number} pz point
 * @param {number} ax @param {number} az segment start
 * @param {number} bx @param {number} bz segment end
 * @returns {number} squared distance from the point to the segment
 */
export function distSqToSegmentXZ(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq === 0) {
    const ddx = px - ax;
    const ddz = pz - az;
    return ddx * ddx + ddz * ddz;
  }
  let t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ddx = px - (ax + t * dx);
  const ddz = pz - (az + t * dz);
  return ddx * ddx + ddz * ddz;
}

// ---- v0.93.0 — screen-accurate bullet narrow-phase ----------------------
//
// Why the sphere test is not enough: the play plane is y = 0, but the camera
// sits above it (FOLLOW_HEIGHT = 7) and looks down. A rock's rendered
// silhouette is the projection of its 3D mesh along the camera rays onto the
// play plane, and that projection is LARGER than the rock's cross-section in
// the plane (a tall rock bulges toward the camera). A bullet at the visible
// rim could therefore be outside the `spec.radius` sphere and pass through
// the picture without a hit.
//
// The fix is the textbook two-stage query:
//   1. Broad-phase: the infinite camera wedge through the bullet's swept
//      segment (camera → previous position → current position) against the
//      asteroid's bounding sphere. Cheap, conservative.
//   2. Narrow-phase: the same wedge against the asteroid's actual mesh
//      triangles (in the mesh's local space, where the affine transform
//      preserves the wedge). A triangle hits when it crosses the camera
//      plane inside the wedge.
//
// The wedge is the set of rays from the camera through the bullet segment,
// extended infinitely, so a rock in front of OR behind the bullet along the
// same screen ray counts — exactly what the player sees.

/** Squared distance from a point to a ray (origin + t·dir, t ≥ 0). */
function pointRayDistSq(px, py, pz, dx, dy, dz) {
  const lenSq = dx * dx + dy * dy + dz * dz;
  let t = lenSq > 0 ? (px * dx + py * dy + pz * dz) / lenSq : 0;
  if (t < 0) t = 0;
  const qx = px - t * dx;
  const qy = py - t * dy;
  const qz = pz - t * dz;
  return qx * qx + qy * qy + qz * qz;
}

/**
 * Does the infinite camera wedge (apex C, through segment A→B) intersect
 * the sphere (S, r)? Conservative broad-phase for the mesh narrow-phase.
 *
 * @param {number} cx @param {number} cy @param {number} cz camera
 * @param {number} ax @param {number} ay @param {number} az bullet previous
 * @param {number} bx @param {number} by @param {number} bz bullet current
 * @param {number} sx @param {number} sy @param {number} sz sphere centre
 * @param {number} r sphere radius
 * @returns {boolean}
 */
export function cameraWedgeHitsSphere(cx, cy, cz, ax, ay, az, bx, by, bz, sx, sy, sz, r) {
  const aX = ax - cx, aY = ay - cy, aZ = az - cz;
  const bX = bx - cx, bY = by - cy, bZ = bz - cz;
  const sX = sx - cx, sY = sy - cy, sZ = sz - cz;
  if (sX * sX + sY * sY + sZ * sZ <= r * r) return true;
  const nX = aY * bZ - aZ * bY;
  const nY = aZ * bX - aX * bZ;
  const nZ = aX * bY - aY * bX;
  const nLenSq = nX * nX + nY * nY + nZ * nZ;
  const aLenSq = aX * aX + aY * aY + aZ * aZ;
  const bLenSq = bX * bX + bY * bY + bZ * bZ;
  if (nLenSq < 1e-12 * aLenSq * bLenSq || aLenSq < 1e-12) {
    // Degenerate wedge: stationary bullet or motion along the view ray.
    return pointRayDistSq(sX, sY, sZ, aX, aY, aZ) <= r * r;
  }
  const nLen = Math.sqrt(nLenSq);
  const signed = nX * sX + nY * sY + nZ * sZ;
  const d = signed / nLen;
  if (Math.abs(d) > r) return false;
  // Project the sphere centre onto the camera plane and express it in the
  // cone basis (a, b): P = α·a + β·b with α, β ≥ 0 inside the wedge.
  const k = signed / nLenSq;
  const px = sX - k * nX, py = sY - k * nY, pz = sZ - k * nZ;
  const alpha = ((py * bZ - pz * bY) * nX + (pz * bX - px * bZ) * nY + (px * bY - py * bX) * nZ) / nLenSq;
  const beta = ((aY * pz - aZ * py) * nX + (aZ * px - aX * pz) * nY + (aX * py - aY * px) * nZ) / nLenSq;
  let inPlaneDistSq = 0;
  if (alpha < 0 || beta < 0) {
    const dA = pointRayDistSq(px, py, pz, aX, aY, aZ);
    const dB = pointRayDistSq(px, py, pz, bX, bY, bZ);
    inPlaneDistSq = dA < dB ? dA : dB;
  }
  return d * d + inPlaneDistSq <= r * r;
}

/**
 * Infinite-ray / triangle intersection (Möller–Trumbore, t ≥ 0).
 * Used for the degenerate wedge (bullet stationary or moving along the
 * view ray, so its screen position is a single point).
 *
 * @returns {boolean}
 */
export function rayIntersectsTriangle(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (det > -1e-12 && det < 1e-12) return false;
  const inv = 1 / det;
  const sx = ox - ax, sy = oy - ay, sz = oz - az;
  const u = (sx * hx + sy * hy + sz * hz) * inv;
  if (u < -1e-6 || u > 1 + 1e-6) return false;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -1e-6 || u + v > 1 + 1e-6) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t >= 0;
}

/**
 * Does the infinite camera wedge (apex C, through segment A→B) intersect
 * any triangle in a flat triangle soup? `tris` is 9 floats per triangle
 * (3 vertices × xyz), in the same space as C, A, B.
 *
 * A triangle hits when it crosses the camera plane (C, A, B) and the
 * intersection segment lies inside the cone spanned by (A−C) and (B−C)
 * with non-negative coefficients — i.e. some camera ray through the
 * bullet's swept screen path passes through the triangle.
 *
 * @param {number} cx @param {number} cy @param {number} cz camera
 * @param {number} ax @param {number} ay @param {number} az bullet previous
 * @param {number} bx @param {number} by @param {number} bz bullet current
 * @param {Float32Array} tris flat triangle soup (9 floats per triangle)
 * @param {number} triCount number of triangles
 * @returns {boolean}
 */
export function cameraWedgeIntersectsMesh(cx, cy, cz, ax, ay, az, bx, by, bz, tris, triCount) {
  if (!tris || triCount <= 0) return false;
  const aX = ax - cx, aY = ay - cy, aZ = az - cz;
  const bX = bx - cx, bY = by - cy, bZ = bz - cz;
  const nX = aY * bZ - aZ * bY;
  const nY = aZ * bX - aX * bZ;
  const nZ = aX * bY - aY * bX;
  const nLenSq = nX * nX + nY * nY + nZ * nZ;
  const aLenSq = aX * aX + aY * aY + aZ * aZ;
  const bLenSq = bX * bX + bY * bY + bZ * bZ;
  const degenerate = nLenSq < 1e-12 * aLenSq * bLenSq || aLenSq < 1e-12;
  const EPS = 1e-9;
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const t0x = tris[o], t0y = tris[o + 1], t0z = tris[o + 2];
    const t1x = tris[o + 3], t1y = tris[o + 4], t1z = tris[o + 5];
    const t2x = tris[o + 6], t2y = tris[o + 7], t2z = tris[o + 8];
    if (degenerate) {
      if (rayIntersectsTriangle(cx, cy, cz, aX, aY, aZ, t0x, t0y, t0z, t1x, t1y, t1z, t2x, t2y, t2z)) return true;
      continue;
    }
    const d0 = nX * (t0x - cx) + nY * (t0y - cy) + nZ * (t0z - cz);
    const d1 = nX * (t1x - cx) + nY * (t1y - cy) + nZ * (t1z - cz);
    const d2 = nX * (t2x - cx) + nY * (t2y - cy) + nZ * (t2z - cz);
    if ((d0 > EPS && d1 > EPS && d2 > EPS) || (d0 < -EPS && d1 < -EPS && d2 < -EPS)) continue;
    // Intersection of the triangle with the camera plane: up to 2 points.
    let p0x = 0, p0y = 0, p0z = 0, p1x = 0, p1y = 0, p1z = 0, count = 0;
    const add = (x, y, z) => {
      if (count === 0) { p0x = x; p0y = y; p0z = z; count = 1; }
      else if (count === 1) {
        const dx = x - p0x, dy = y - p0y, dz = z - p0z;
        if (dx * dx + dy * dy + dz * dz > 1e-12) { p1x = x; p1y = y; p1z = z; count = 2; }
      }
    };
    if (Math.abs(d0) <= EPS) add(t0x, t0y, t0z);
    if (Math.abs(d1) <= EPS) add(t1x, t1y, t1z);
    if (Math.abs(d2) <= EPS) add(t2x, t2y, t2z);
    if ((d0 > EPS && d1 < -EPS) || (d0 < -EPS && d1 > EPS)) {
      const k = d0 / (d0 - d1);
      add(t0x + k * (t1x - t0x), t0y + k * (t1y - t0y), t0z + k * (t1z - t0z));
    }
    if ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) {
      const k = d1 / (d1 - d2);
      add(t1x + k * (t2x - t1x), t1y + k * (t2y - t1y), t1z + k * (t2z - t1z));
    }
    if ((d2 > EPS && d0 < -EPS) || (d2 < -EPS && d0 > EPS)) {
      const k = d2 / (d2 - d0);
      add(t2x + k * (t0x - t2x), t2y + k * (t0y - t2y), t2z + k * (t0z - t2z));
    }
    if (count === 0) continue;
    // Cone coordinates: P − C = α·a + β·b, inside the wedge iff α, β ≥ 0.
    const alphaOf = (px, py, pz) => {
      const x = px - cx, y = py - cy, z = pz - cz;
      return ((y * bZ - z * bY) * nX + (z * bX - x * bZ) * nY + (x * bY - y * bX) * nZ) / nLenSq;
    };
    const betaOf = (px, py, pz) => {
      const x = px - cx, y = py - cy, z = pz - cz;
      return ((aY * z - aZ * y) * nX + (aZ * x - aX * z) * nY + (aX * y - aY * x) * nZ) / nLenSq;
    };
    if (count === 1) {
      if (alphaOf(p0x, p0y, p0z) >= -EPS && betaOf(p0x, p0y, p0z) >= -EPS) return true;
      continue;
    }
    const a0 = alphaOf(p0x, p0y, p0z), a1 = alphaOf(p1x, p1y, p1z);
    const b0 = betaOf(p0x, p0y, p0z), b1 = betaOf(p1x, p1y, p1z);
    if (a0 < -EPS && a1 < -EPS) continue;
    if (b0 < -EPS && b1 < -EPS) continue;
    let lo = 0, hi = 1;
    if (a0 < -EPS) { const k = a0 / (a0 - a1); if (k > lo) lo = k; }
    else if (a1 < -EPS) { const k = a0 / (a0 - a1); if (k < hi) hi = k; }
    if (b0 < -EPS) { const k = b0 / (b0 - b1); if (k > lo) lo = k; }
    else if (b1 < -EPS) { const k = b0 / (b0 - b1); if (k < hi) hi = k; }
    if (lo <= hi + 1e-9) return true;
  }
  return false;
}

/**
 * Find all bullet↔asteroid collisions in the current frame.
 *
 * Returns an array of `{ bulletIndex, asteroidIndex }` pairs. Each bullet
 * contributes at most one pair (we break on the first asteroid hit), but
 * the same asteroid may appear in multiple pairs if multiple bullets hit
 * it on the same frame — the caller is expected to de-dup with a `Set`.
 *
 * v0.42.0: swept-sphere check. Fast bullets (400 u/s) can move ~6.7 units
 * per frame at 60 FPS, which is larger than small asteroids. We test the
 * segment from the bullet's previous position to its current position
 * against each asteroid's sphere in the XZ plane (the game is 2DOF on XZ).
 *
 * v0.64.x: optional `spatialHash` (from `src/systems/spatial-hash.js`).
 * When provided, the asteroid list is queried via the hash's 3x3 cell
 * neighborhood scan instead of the O(N²) sweep. The hash's
 * `queryCandidates(x, z)` returns `{ entity, index }` pairs that map
 * directly to the asteroids array. When absent, the original
 * iteration-order scan runs unchanged (every existing test still
 * passes). The hash path is picked at integration time by main.js when
 * the asteroid set is large enough (~50+ asteroids) to make the
 * broad-phase worthwhile.
 *
 * v0.93.0: optional `camera`. When given and the asteroid exposes
 * `hitTestBulletPath` (real asteroid entities do), the bullet↔asteroid
 * test becomes the two-stage screen-accurate query described above:
 * camera-wedge vs bounding sphere (broad-phase), then camera-wedge vs
 * mesh triangles (narrow-phase). The spatial hash is skipped on that
 * path because the visible silhouette can extend far behind the rock's
 * centre, so the bullet's cell is not a valid candidate filter. Entities
 * without `hitTestBulletPath` (test mocks) keep the sphere/swept test.
 *
 * @param {{
 *   asteroids: Array<{ getPosition: () => {x:number,y:number,z:number}, getRadius: () => number, getHitRadius?: () => number, hitTestBulletPath?: Function }>,
 *   bullets: { forEachActive: (fn: (b: any, i: number) => void) => void },
 *   bulletRadius?: number,
 *   dt?: number,
 *   spatialHash?: { queryCandidates: (x:number, z:number) => Array<{ entity: any, index: number }> } | null,
 *   camera?: { position: {x:number,y:number,z:number} } | null,
 * }} opts
 * @returns {Array<{ bulletIndex: number, asteroidIndex: number }>}
 */
export function findBulletHits({
  asteroids,
  bullets,
  bulletRadius = BULLET_RADIUS,
  dt = 0,
  spatialHash = null,
  camera = null,
} = {}) {
  if (!asteroids || !bullets) return [];
  const hits = [];
  const cam = camera && camera.position ? camera.position : null;
  const useScreenPath = !!(cam && typeof cam.x === 'number' && typeof cam.y === 'number' && typeof cam.z === 'number');
  bullets.forEachActive((b, bulletIndex) => {
    const bp = b.position;
    // Previous position: current - velocity * dt. If dt is missing or
    // zero, fall back to a discrete position check.
    const useSwept = dt > 0 && b.velocity;
    const prevX = useSwept ? bp.x - b.velocity.x * dt : bp.x;
    const prevZ = useSwept ? bp.z - b.velocity.z * dt : bp.z;
    const prevY = useSwept ? bp.y - b.velocity.y * dt : bp.y;
    if (useScreenPath) {
      // v0.93.0 — two-stage screen-accurate test. Iterate all asteroids:
      // the visible silhouette can reach far behind the rock's centre, so
      // the bullet's spatial-hash cell is not a valid candidate filter.
      for (let i = 0; i < asteroids.length; i++) {
        const a = asteroids[i];
        if (!a || typeof a.getPosition !== 'function') continue;
        const ap = a.getPosition();
        if (typeof a.hitTestBulletPath === 'function') {
          const ar = typeof a.getHitRadius === 'function' ? a.getHitRadius() : a.getRadius();
          // Stage 1 — broad-phase: camera wedge vs bounding sphere.
          if (!cameraWedgeHitsSphere(cam.x, cam.y, cam.z, prevX, prevY, prevZ, bp.x, bp.y, bp.z, ap.x, ap.y, ap.z, ar + bulletRadius)) continue;
          // Stage 2 — narrow-phase: camera wedge vs mesh triangles.
          if (a.hitTestBulletPath(cam.x, cam.y, cam.z, prevX, prevY, prevZ, bp.x, bp.y, bp.z)) {
            hits.push({ bulletIndex, asteroidIndex: i });
            break;
          }
          continue;
        }
        // Legacy sphere/swept test for entities without the mesh test.
        const ar = a.getRadius();
        if (overlapXYZ(bp.x, bp.y, bp.z, bulletRadius, ap.x, ap.y, ap.z, ar)) {
          hits.push({ bulletIndex, asteroidIndex: i });
          break;
        }
        if (useSwept) {
          const distSq = distSqToSegmentXZ(ap.x, ap.z, prevX, prevZ, bp.x, bp.z);
          const combinedR = bulletRadius + ar;
          if (distSq < combinedR * combinedR) {
            hits.push({ bulletIndex, asteroidIndex: i });
            break;
          }
        }
      }
      return;
    }
    if (spatialHash) {
      // Broad-phase via spatial hash. Skip the O(N²) scan entirely;
      // iterate only the 3x3 cell neighborhood around the bullet.
      const candidates = spatialHash.queryCandidates(bp.x, bp.z);
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c];
        const a = cand.entity;
        const ap = a.getPosition();
        const ar = a.getRadius();
        if (overlapXYZ(bp.x, bp.y, bp.z, bulletRadius, ap.x, ap.y, ap.z, ar)) {
          hits.push({ bulletIndex, asteroidIndex: cand.index });
          break; // one bullet → one asteroid
        }
        if (useSwept) {
          const distSq = distSqToSegmentXZ(ap.x, ap.z, prevX, prevZ, bp.x, bp.z);
          const combinedR = bulletRadius + ar;
          if (distSq < combinedR * combinedR) {
            hits.push({ bulletIndex, asteroidIndex: cand.index });
            break;
          }
        }
      }
      return;
    }
    // Original O(N²) sweep — preserved for the no-hash call path.
    for (let i = 0; i < asteroids.length; i++) {
      const a = asteroids[i];
      const ap = a.getPosition();
      const ar = a.getRadius();
      // Discrete check first (handles slow/stationary bullets).
      if (overlapXYZ(bp.x, bp.y, bp.z, bulletRadius, ap.x, ap.y, ap.z, ar)) {
        hits.push({ bulletIndex, asteroidIndex: i });
        break; // one bullet → one asteroid
      }
      // Swept-sphere check in XZ plane (2DOF play plane).
      if (useSwept) {
        const distSq = distSqToSegment2D(
          { x: ap.x, z: ap.z },
          { x: prevX, z: prevZ },
          { x: bp.x, z: bp.z },
        );
        const combinedR = bulletRadius + ar;
        if (distSq < combinedR * combinedR) {
          hits.push({ bulletIndex, asteroidIndex: i });
          break;
        }
      }
    }
  });
  return hits;
}

// ---- Asteroid ↔ asteroid (push apart + elastic bounce) -----------------

/**
 * Find all overlapping asteroid-asteroid pairs.
 *
 * When called with the no-options shape `(asteroids)` runs the original
 * O(n²) sweep — every existing test still passes through this path.
 * When called with `(asteroids, { spatialHash })` the function uses
 * the hash as a broad-phase: each asteroid queries its 3x3 cell
 * neighborhood and deduplicates by `j > i` so the same pair is never
 * reported twice.
 *
 * v0.96.1 — optional `directSet` (a Set of the bodies kept OUT of the
 * hash, radius > 60u up to the 30 000u giants). The caller's hash is built
 * over the small field bodies only (cell ~ 2 x 60 + gap); a cell sized for
 * giants (60 000u) would swallow the whole field and turn the 3x3 query
 * into a full O(N²) sweep. The few direct bodies (~21) are tested against
 * every body directly. Pair indices always refer to `asteroids`.
 *
 * @param {Array<{getPosition: () => {x:number,y:number,z:number}, getRadius: () => number}>} asteroids
 * @param {{
 *   spatialHash?: { queryCandidates: (x:number, z:number) => Array<{ entity: any, index: number }> } | null,
 *   directSet?: Set<any> | null,
 * }} [opts]
 * @returns {Array<{i:number, j:number}>}
 */
export function findAsteroidPairs(asteroids, opts = {}) {
  if (!asteroids || asteroids.length < 2) return [];
  const spatialHash = opts.spatialHash || null;
  const directSet = opts.directSet || null;
  const pairs = [];
  if (spatialHash) {
    for (let i = 0; i < asteroids.length; i++) {
      const a = asteroids[i];
      // Direct bodies are handled by the direct scan below (not in the hash).
      if (directSet && directSet.has(a)) continue;
      const ap = a.getPosition();
      const ar = a.getRadius();
      const candidates = spatialHash.queryCandidates(ap.x, ap.z);
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c];
        // Skip self (cand.index === i) AND already-reported pairs
        // (cand.index < i, which means we processed B→A when we
        // reached B in the outer loop). Requires `i < j` invariant.
        if (cand.index <= i) continue;
        const b = cand.entity;
        // Guard for callers whose hash still contains direct bodies.
        if (directSet && directSet.has(b)) continue;
        const bp = b.getPosition();
        const br = b.getRadius();
        if (overlapXYZ(ap.x, ap.y, ap.z, ar, bp.x, bp.y, bp.z, br)) {
          pairs.push({ i, j: cand.index });
        }
      }
    }
    if (directSet) {
      for (let i = 0; i < asteroids.length; i++) {
        const a = asteroids[i];
        if (!directSet.has(a)) continue;
        const ap = a.getPosition();
        const ar = a.getRadius();
        for (let j = 0; j < asteroids.length; j++) {
          if (j === i) continue;
          const b = asteroids[j];
          // Direct↔direct is reported once, from the lower index.
          if (j < i && directSet.has(b)) continue;
          const bp = b.getPosition();
          if (overlapXYZ(ap.x, ap.y, ap.z, ar, bp.x, bp.y, bp.z, b.getRadius())) {
            pairs.push({ i: i < j ? i : j, j: i < j ? j : i });
          }
        }
      }
    }
    return pairs;
  }
  // Original O(n²) sweep — preserved for the no-options call path. The
  // broad-phase (hash) path above is preferred for >50 asteroids; this
  // path is the opt-out default for tests and any caller that hasn't
  // built a hash yet. Documented cost: ~45K Pythagorean checks for the
  // ~300-asteroid MVP field, ~0.3ms in V8.
  for (let i = 0; i < asteroids.length; i++) {
    const a = asteroids[i];
    const ap = a.getPosition();
    const ar = a.getRadius();
    for (let j = i + 1; j < asteroids.length; j++) {
      const b = asteroids[j];
      const bp = b.getPosition();
      if (overlapXYZ(ap.x, ap.y, ap.z, ar, bp.x, bp.y, bp.z, b.getRadius())) {
        pairs.push({ i, j });
      }
    }
  }
  return pairs;
}

/**
 * Resolve an asteroid-asteroid collision: separate overlapping spheres
 * (push apart equally) and exchange velocity components along the
 * collision normal (mass-weighted elastic bounce with restitution 0.5).
 *
 * @param {{
 *   getPosition: () => {x:number,y:number,z:number},
 *   getRadius: () => number,
 *   getVelocity: () => {x:number,z:number},
 *   setVelocity: (vx:number, vz:number) => void,
 * }} a
 * @param {{
 *   getPosition: () => {x:number,y:number,z:number},
 *   getRadius: () => number,
 *   getVelocity: () => {x:number,z:number},
 *   setVelocity: (vx:number, vz:number) => void,
 * }} b
 */
export function resolveAsteroidCollision(a, b) {
  const ap = a.getPosition();
  const bp = b.getPosition();
  const ar = a.getRadius();
  const br = b.getRadius();

  const dx = bp.x - ap.x;
  const dz = bp.z - ap.z;
  const dist = Math.hypot(dx, dz);
  const minDist = ar + br;

  if (dist >= minDist || dist < 0.001) return;

  // Normalised direction from A to B
  const nx = dx / dist;
  const nz = dz / dist;

  // Separate: push both apart equally (mass-weighted)
  const massA = ar * ar * ar;
  const massB = br * br * br;
  const totalMass = massA + massB;
  const overlap = minDist - dist;
  const pushA = overlap * (massB / totalMass);
  const pushB = overlap * (massA / totalMass);
  ap.x -= nx * pushA;
  ap.z -= nz * pushA;
  bp.x += nx * pushB;
  bp.z += nz * pushB;

  // Mass-weighted elastic bounce along collision normal (restitution 0.5)
  const av = a.getVelocity();
  const bv = b.getVelocity();
  const relVn = (bv.x - av.x) * nx + (bv.z - av.z) * nz;
  if (relVn > 0) return; // already separating

  const restitution = 0.5;
  const impulse = -(1 + restitution) * relVn / totalMass;

  a.setVelocity(
    av.x - impulse * massB * nx,
    av.z - impulse * massB * nz,
  );
  b.setVelocity(
    bv.x + impulse * massA * nx,
    bv.z + impulse * massA * nz,
  );
}

// ---- Asteroid ↔ powerup (push powerup out of asteroid) ------------------

/**
 * Find the first asteroid that overlaps a power-up. Returns the asteroid
 * index, or -1 if no overlap.
 *
 * @param {{
 *   asteroids: Array<{getPosition: () => {x:number,y:number,z:number}, getRadius: () => number}>,
 *   powerup: { getPosition: () => {x:number,y:number,z:number}, getRadius: () => number },
 *   spatialHash?: { queryCandidates: (x:number, z:number) => Array<{ entity: any, index: number }> } | null,
 * }} opts
 * @returns {number} asteroid index, or -1
 */
export function findAsteroidPowerupIndex({ asteroids, powerup, spatialHash = null, large = null } = {}) {
  if (!asteroids || !powerup) return -1;
  const pp = powerup.getPosition();
  const pr = powerup.getRadius();
  if (spatialHash) {
    const candidates = spatialHash.queryCandidates(pp.x, pp.z);
    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      const a = cand.entity;
      const ap = a.getPosition();
      if (overlapXYZ(ap.x, ap.y, ap.z, a.getRadius(), pp.x, pp.y, pp.z, pr)) {
        return cand.index;
      }
    }
    // v0.96.1 — bodies > 60u live outside the hash.
    if (large) {
      for (let g = 0; g < large.length; g++) {
        const entry = large[g];
        const a = entry.entity;
        const ap = a.getPosition();
        if (overlapXYZ(ap.x, ap.y, ap.z, a.getRadius(), pp.x, pp.y, pp.z, pr)) {
          return entry.index;
        }
      }
    }
    return -1;
  }
  // Original O(n²) sweep — preserved for the no-hash call path.
  for (let i = 0; i < asteroids.length; i++) {
    const a = asteroids[i];
    const ap = a.getPosition();
    if (overlapXYZ(ap.x, ap.y, ap.z, a.getRadius(), pp.x, pp.y, pp.z, pr)) {
      return i;
    }
  }
  return -1;
}

/**
 * Resolve an asteroid-powerup collision: push the power-up outside the
 * asteroid and give it a velocity kick away from the asteroid surface.
 *
 * @param {{
 *   getPosition: () => {x:number,y:number,z:number},
 *   getRadius: () => number,
 * }} asteroid
 * @param {{
 *   getPosition: () => {x:number,y:number,z:number},
 *   pushAway: (vx:number, vz:number) => void,
 * }} powerup
 */
export function resolveAsteroidPowerupCollision(asteroid, powerup) {
  if (!asteroid || !powerup) return;
  const ap = asteroid.getPosition();
  const pp = powerup.getPosition();
  const ar = asteroid.getRadius();
  const pr = powerup.getRadius();

  const dx = pp.x - ap.x;
  const dz = pp.z - ap.z;
  const dist = Math.hypot(dx, dz);
  const minDist = ar + pr;

  if (dist >= minDist || dist < 0.001) return;

  // Normalised direction from asteroid to powerup
  const nx = dx / dist;
  const nz = dz / dist;

  // Push powerup out of the asteroid with a small buffer
  const overlap = minDist - dist;
  pp.x += nx * (overlap + 0.5);
  pp.z += nz * (overlap + 0.5);

  // Kick the powerup away (stronger for deeper overlaps)
  const kickStrength = 8 + overlap * 3;
  powerup.pushAway(nx * kickStrength, nz * kickStrength);
}

// ---- Ship ↔ asteroid ---------------------------------------------------

/**
 * Find the first asteroid that hits the ship. Returns the asteroid index
 * in the provided list, or -1 if no collision. (Only the first is
 * returned because the ship dies and is reset on any hit — there is no
 * "damage threshold" in the MVP.)
 *
 * v0.64.x: optional `spatialHash` for the broad-phase. Cost goes
 * from O(asteroids) to O(asteroids in 3x3 cells) — for a single ship
 * query this isn't a big win in node count, but gathers the asteroid
 * array sort + comparison cost into a single Map.get × 9 sweep (~9
 * Map lookups vs ~300 array index reads).
 *
 * @param {{
 *   ship: { position: {x:number,y:number,z:number} },
 *   asteroids: Array<{ getPosition: () => {x:number,y:number,z:number}, getRadius: () => number }>,
 *   shipRadius?: number,
 *   spatialHash?: { queryCandidates: (x:number, z:number) => Array<{ entity: any, index: number }> } | null,
 * }} opts
 * @returns {number} asteroid index, or -1
 */
export function findShipHit({ ship, asteroids, shipRadius = SHIP_RADIUS, spatialHash = null } = {}) {
  if (!ship || !asteroids) return -1;
  const sp = ship.position;
  if (spatialHash) {
    const candidates = spatialHash.queryCandidates(sp.x, sp.z);
    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      const a = cand.entity;
      const ap = a.getPosition();
      if (overlapXYZ(sp.x, sp.y, sp.z, shipRadius, ap.x, ap.y, ap.z, a.getRadius())) {
        return cand.index;
      }
    }
    return -1;
  }
  // Original O(n²) sweep — preserved for the no-hash call path.
  for (let i = 0; i < asteroids.length; i++) {
    const a = asteroids[i];
    const ap = a.getPosition();
    if (overlapXYZ(sp.x, sp.y, sp.z, shipRadius, ap.x, ap.y, ap.z, a.getRadius())) {
      return i;
    }
  }
  return -1;
}

/**
 * Score awarded for destroying an asteroid of a given size.
 * Unknown sizes return 0.
 * @param {number} size  0 (large), 1 (medium), 2 (small)
 * @returns {number}
 */
export function scoreForSize(size) {
  return SCORE_BY_SIZE[size] || 0;
}

// ---- Bullet ↔ ship (v0.60.0 — pirate combat loop) ----------------------

/**
 * Find all bullet↔ship collisions in the current frame. Sister to
 * `findBulletHits` (asteroids) but the ship targets use a live
 * `.position` object instead of an asteroid-style `getPosition()`
 * method. Same swept-sphere fast-bullet defense as `findBulletHits`.
 *
 * The returned `shipIndex` indexes into the `ships` array the caller
 * passed. One bullet can hit at most one ship per frame (we break on
 * the first hit), but the same ship can be hit by multiple bullets.
 *
 * Ships with a `null` / missing / non-finite `position` are skipped
 * (the AI factory uses this to filter dead pirates out of the
 * target list).
 *
 * v0.94.1: a bullet may carry `b.owner` (the ship that fired it). The
 * owner is never a hit target for its own bullet — every weapon spawns
 * the bullet at the shooter's centre, so without this filter the bullet
 * would hit the shooter on its first frame and never leave the muzzle.
 *
 * v0.64.x: optional `spatialHash` for the broad-phase. The hash is
 * built from the `ships` array the caller passes; each bullet
 * queries the 3x3 cell neighborhood at its position and runs
 * narrow-phase on the (typically tiny) candidate set.
 *
 * @param {{
 *   bullets: { forEachActive: (fn: (b: any, i: number) => void) => void },
 *   ships: Array<{ position: {x:number,y:number,z:number} }>,
 *   bulletRadius?: number,
 *   shipRadius?: number,
 *   dt?: number,
 *   spatialHash?: { queryCandidates: (x:number, z:number) => Array<{ entity: any, index: number }> } | null,
 * }} opts
 * @returns {Array<{ bulletIndex: number, shipIndex: number }>}
 */
export function findBulletShipHits({
  bullets,
  ships,
  bulletRadius = BULLET_RADIUS,
  shipRadius = SHIP_RADIUS,
  dt = 0,
  spatialHash = null,
} = {}) {
  if (!bullets || !ships) return [];
  const hits = [];
  bullets.forEachActive((b, bulletIndex) => {
    const bp = b.position;
    const useSwept = dt > 0 && b.velocity;
    const prevX = useSwept ? bp.x - b.velocity.x * dt : bp.x;
    const prevZ = useSwept ? bp.z - b.velocity.z * dt : bp.z;
    if (spatialHash) {
      // Broad-phase via spatial hash over the ship set.
      const candidates = spatialHash.queryCandidates(bp.x, bp.z);
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c];
        const s = cand.entity;
        if (!s || !s.position) continue;
        if (b.owner && s === b.owner) continue; // never hit the shooter
        const sp = s.position;
        if (typeof sp.x !== 'number' || typeof sp.z !== 'number') continue;
        if (overlapXYZ(bp.x, bp.y, bp.z, bulletRadius, sp.x, sp.y, sp.z, shipRadius)) {
          hits.push({ bulletIndex, shipIndex: cand.index });
          break;
        }
        if (useSwept) {
          const distSq = distSqToSegmentXZ(sp.x, sp.z, prevX, prevZ, bp.x, bp.z);
          const combinedR = bulletRadius + shipRadius;
          if (distSq < combinedR * combinedR) {
            hits.push({ bulletIndex, shipIndex: cand.index });
            break;
          }
        }
      }
      return;
    }
    // Original O(n²) sweep — preserved for the no-hash call path.
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (!s || !s.position) continue;
      if (b.owner && s === b.owner) continue; // never hit the shooter
      const sp = s.position;
      if (typeof sp.x !== 'number' || typeof sp.z !== 'number') continue;
      // Discrete check first (handles slow/stationary bullets).
      if (overlapXYZ(bp.x, bp.y, bp.z, bulletRadius, sp.x, sp.y, sp.z, shipRadius)) {
        hits.push({ bulletIndex, shipIndex: i });
        break;
      }
      // Swept-sphere check in XZ plane (2DOF play plane).
      if (useSwept) {
        const distSq = distSqToSegment2D(
          { x: sp.x, z: sp.z },
          { x: prevX, z: prevZ },
          { x: bp.x, z: bp.z },
        );
        const combinedR = bulletRadius + shipRadius;
        if (distSq < combinedR * combinedR) {
          hits.push({ bulletIndex, shipIndex: i });
          break;
        }
      }
    }
  });
  return hits;
}

// ---- v0.80.0 — physical response (ship ↔ ship, ship ↔ asteroid) --------
//
// Before this section the layer only DETECTED ship hits: the player lost
// energy, the asteroid was deleted and the hull teleported back to the
// spawn. Ships flew through each other and pirates flew through rocks.
// This section adds the missing RESPONSE: mass-weighted separation plus a
// momentum exchange along the contact normal, so a hit pushes both bodies
// apart instead of one of them vanishing.
//
// All functions are pure and allocation-free in the hot path. Positions
// and velocities are the live objects the entities expose, so the
// response is written straight into the entities. The caller decides the
// consequences (energy, HP, game over).

/** Restitution (bounciness) of a ship ↔ ship contact. */
export const SHIP_SHIP_RESTITUTION = 0.6;
/** Restitution of a ship ↔ asteroid contact. Rock is not springy. */
export const SHIP_ASTEROID_RESTITUTION = 0.35;
/**
 * Hull damage per unit of impact speed (u/s).
 *
 * v0.80.1 — measured before tuning (live, hull 100, regen 5/s): a full
 * speed ram (terminal cruise 150 u/s) cost 60 damage = 60% of the hull,
 * and an 80 u/s cruise arrival cost 44. Two rocks ended a run. That felt
 * too hard, so the curve is now 0.22/u/s with a 30 cap: 150 u/s → 30
 * (three full-speed rams kill), 80 u/s → 18, a 30 u/s nudge → 7.
 */
export const IMPACT_DAMAGE_PER_SPEED = 0.22;
export const IMPACT_DAMAGE_MIN = 6;
export const IMPACT_DAMAGE_MAX = 30;
/** Slowest ram that still counts as a damaging ram (u/s). */
export const RAM_DAMAGE_MIN_SPEED = 25;

/**
 * Collision radius of a ship-shaped body. Ships carry no radius of
 * their own (their visual is a hierarchy of meshes), so the caller's
 * default is used unless the entity exposes one.
 *
 * @param {any} ship
 * @param {number} fallback
 * @returns {number}
 */
function shipRadiusOf(ship, fallback) {
  if (!ship) return fallback;
  const r = ship.collisionRadius ?? ship.radius;
  return Number.isFinite(r) && r > 0 ? r : fallback;
}

/**
 * Live velocity of a ship-shaped body, or a zero vector when the body
 * has none. Read-only use: the response functions write through
 * `velocity.x` / `velocity.z`.
 *
 * @param {any} ship
 * @returns {{x:number, y?:number, z:number}}
 */
function shipVelocityOf(ship) {
  const v = ship && ship.velocity;
  return v && typeof v.x === 'number' && typeof v.z === 'number' ? v : { x: 0, z: 0 };
}

/**
 * Find all overlapping ship pairs.
 *
 * `(ships)` runs the plain O(n²) sweep (tests, small rosters).
 * `(ships, { spatialHash })` queries the 3x3 cell neighborhood of every
 * ship and keeps only `j > i` so a pair is reported once.
 *
 * @param {Array<any>} ships
 * @param {{
 *   shipRadius?: number,
 *   spatialHash?: { queryCandidates: (x:number, z:number) => Array<{ entity: any, index: number }> } | null,
 * }} [opts]
 * @returns {Array<{i:number, j:number}>}
 */
export function findShipPairs(ships, opts = {}) {
  if (!ships || ships.length < 2) return [];
  const shipRadius = opts.shipRadius ?? SHIP_RADIUS;
  const spatialHash = opts.spatialHash || null;
  const pairs = [];
  for (let i = 0; i < ships.length; i++) {
    const a = ships[i];
    if (!a || !a.position) continue;
    const ap = a.position;
    const ar = shipRadiusOf(a, shipRadius);
    if (spatialHash) {
      const candidates = spatialHash.queryCandidates(ap.x, ap.z);
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c];
        if (cand.index <= i) continue;
        const b = cand.entity;
        if (!b || !b.position) continue;
        const bp = b.position;
        if (overlapXYZ(ap.x, ap.y || 0, ap.z, ar, bp.x, bp.y || 0, bp.z, shipRadiusOf(b, shipRadius))) {
          pairs.push({ i, j: cand.index });
        }
      }
      continue;
    }
    for (let j = i + 1; j < ships.length; j++) {
      const b = ships[j];
      if (!b || !b.position) continue;
      const bp = b.position;
      if (overlapXYZ(ap.x, ap.y || 0, ap.z, ar, bp.x, bp.y || 0, bp.z, shipRadiusOf(b, shipRadius))) {
        pairs.push({ i, j });
      }
    }
  }
  return pairs;
}

/**
 * Resolve one ship ↔ ship overlap: separate the two hulls by mass and
 * exchange momentum along the contact normal (elastic with restitution).
 * Adjacent pairs touch exactly after the call, so the next frame does not
 * report the same contact again.
 *
 * Mass is `radius³` — a fat ship shoves a light one aside, as in the real
 * world.
 *
 * @param {any} a first ship (`position` + `velocity`)
 * @param {any} b second ship
 * @param {{ shipRadius?: number, restitution?: number }} [opts]
 * @returns {{ closingSpeed: number, normalX: number, normalZ: number } | null}
 *   `closingSpeed` is the approach speed along the normal in u/s (0 when
 *   the hulls were already separating). `null` means no contact.
 */
export function resolveShipCollision(a, b, opts = {}) {
  if (!a || !b || !a.position || !b.position) return null;
  const shipRadius = opts.shipRadius ?? SHIP_RADIUS;
  const restitution = opts.restitution ?? SHIP_SHIP_RESTITUTION;
  const ap = a.position;
  const bp = b.position;
  const ar = shipRadiusOf(a, shipRadius);
  const br = shipRadiusOf(b, shipRadius);

  const dx = bp.x - ap.x;
  const dz = bp.z - ap.z;
  const minDist = ar + br;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) return null;
  const dist = Math.sqrt(distSq);
  // Exactly coincident centres: pick a deterministic normal so the two
  // hulls still separate instead of staying welded together.
  const nx = dist > 1e-4 ? dx / dist : 1;
  const nz = dist > 1e-4 ? dz / dist : 0;

  const massA = ar * ar * ar;
  const massB = br * br * br;
  const totalMass = massA + massB;
  const overlap = minDist - dist;
  const pushA = overlap * (massB / totalMass);
  const pushB = overlap * (massA / totalMass);
  ap.x -= nx * pushA;
  ap.z -= nz * pushA;
  bp.x += nx * pushB;
  bp.z += nz * pushB;

  const va = shipVelocityOf(a);
  const vb = shipVelocityOf(b);
  const relVn = (vb.x - va.x) * nx + (vb.z - va.z) * nz;
  if (relVn >= 0) return { closingSpeed: 0, normalX: nx, normalZ: nz };

  const impulse = (-(1 + restitution) * relVn) / (1 / massA + 1 / massB);
  if (Number.isFinite(impulse)) {
    va.x -= (impulse / massA) * nx;
    va.z -= (impulse / massA) * nz;
    vb.x += (impulse / massB) * nx;
    vb.z += (impulse / massB) * nz;
  }
  return { closingSpeed: -relVn, normalX: nx, normalZ: nz };
}

/**
 * Find every ship that overlaps an asteroid this frame. One asteroid per
 * ship (`maxPerShip`) — a hull that is wedged between two rocks is pushed
 * out of the first one and re-tested next frame, which avoids one ship
 * resolving against a chain of rocks in a single pass.
 *
 * @param {{
 *   ships: Array<any>,
 *   asteroids: Array<{ getPosition: () => {x:number,y:number,z:number}, getRadius: () => number }>,
 *   shipRadius?: number,
 *   spatialHash?: { queryCandidates: (x:number, z:number) => Array<{ entity: any, index: number }> } | null,
 *   maxPerShip?: number,
 * }} opts
 * @returns {Array<{ shipIndex: number, asteroidIndex: number }>}
 */
export function findShipAsteroidHits({
  ships,
  asteroids,
  shipRadius = SHIP_RADIUS,
  spatialHash = null,
  maxPerShip = 1,
  large = null,
} = {}) {
  if (!ships || !asteroids) return [];
  const hits = [];
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s || !s.position) continue;
    const sp = s.position;
    const sr = shipRadiusOf(s, shipRadius);
    let found = 0;
    if (spatialHash) {
      const candidates = spatialHash.queryCandidates(sp.x, sp.z);
      for (let c = 0; c < candidates.length && found < maxPerShip; c++) {
        const cand = candidates[c];
        const a = cand.entity;
        if (!a || typeof a.getPosition !== 'function') continue;
        const ap = a.getPosition();
        if (overlapXYZ(sp.x, sp.y || 0, sp.z, sr, ap.x, ap.y, ap.z, a.getRadius())) {
          hits.push({ shipIndex: i, asteroidIndex: cand.index });
          found++;
        }
      }
      // v0.96.1 — bodies > 60u are not in the hash (see
      // findAsteroidPairs); test the handful of them directly.
      if (found < maxPerShip && large) {
        for (let g = 0; g < large.length && found < maxPerShip; g++) {
          const entry = large[g];
          const a = entry.entity;
          if (!a || typeof a.getPosition !== 'function') continue;
          const ap = a.getPosition();
          if (overlapXYZ(sp.x, sp.y || 0, sp.z, sr, ap.x, ap.y, ap.z, a.getRadius())) {
            hits.push({ shipIndex: i, asteroidIndex: entry.index });
            found++;
          }
        }
      }
      continue;
    }
    for (let j = 0; j < asteroids.length && found < maxPerShip; j++) {
      const a = asteroids[j];
      if (!a || typeof a.getPosition !== 'function') continue;
      const ap = a.getPosition();
      if (overlapXYZ(sp.x, sp.y || 0, sp.z, sr, ap.x, ap.y, ap.z, a.getRadius())) {
        hits.push({ shipIndex: i, asteroidIndex: j });
        found++;
      }
    }
  }
  return hits;
}

/**
 * Resolve one ship ↔ asteroid contact with real momentum exchange.
 *
 * Both bodies move apart along the contact normal, split by mass: the
 * light hull takes `massRock / totalMass` of the overlap, the rock takes
 * `massShip / totalMass` (its live position lives on its mesh, exposed by
 * `getPosition()`). Both bodies also get a velocity change from a
 * two-body impulse along the normal. Mass is `radius³`, so a large
 * asteroid barely moves while a small one is knocked away — exactly the
 * asymmetry a field of rocks should show.
 *
 * The hull keeps its position (no teleport): the separation push and the
 * bounce are what remove the overlap. In the game this response is what a
 * shielded hull gets (v0.89.0); an unshielded hull is destroyed by the
 * contact and that decision belongs to the caller.
 *
 * @param {any} ship `position` + `velocity`
 * @param {{ getPosition: () => any, getRadius: () => number, getVelocity?: () => any, setVelocity?: (vx:number, vz:number) => void }} asteroid
 * @param {{ shipRadius?: number, restitution?: number }} [opts]
 * @returns {{ closingSpeed: number, normalX: number, normalZ: number } | null}
 */
export function resolveShipAsteroidImpact(ship, asteroid, opts = {}) {
  if (!ship || !ship.position || !asteroid) return null;
  const shipRadius = opts.shipRadius ?? SHIP_RADIUS;
  const restitution = opts.restitution ?? SHIP_ASTEROID_RESTITUTION;
  const ap = asteroid.getPosition();
  const ar = asteroid.getRadius();
  const sp = ship.position;
  const sr = shipRadiusOf(ship, shipRadius);

  const dx = sp.x - ap.x;
  const dz = sp.z - ap.z;
  const minDist = ar + sr;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) return null;
  const dist = Math.sqrt(distSq);
  const nx = dist > 1e-4 ? dx / dist : 1;
  const nz = dist > 1e-4 ? dz / dist : 0;

  const massShip = sr * sr * sr;
  const massRock = ar * ar * ar;
  const totalMass = massShip + massRock;
  const overlap = minDist - dist;
  // v0.89.0 — mass-weighted separation on BOTH bodies. The rock's position
  // is its live mesh position (`getPosition()` is the same object its
  // update() integrates), so the lighter body does most of the moving: a
  // 3u hull hitting a 30u rock shifts the rock ~0.03 of the overlap.
  const pushShip = overlap * (massRock / totalMass);
  const pushRock = overlap * (massShip / totalMass);
  sp.x += nx * pushShip;
  sp.z += nz * pushShip;
  ap.x -= nx * pushRock;
  ap.z -= nz * pushRock;

  const sv = shipVelocityOf(ship);
  const rockVel = typeof asteroid.getVelocity === 'function' ? asteroid.getVelocity() : null;
  const rvx = rockVel && typeof rockVel.x === 'number' ? rockVel.x : 0;
  const rvz = rockVel && typeof rockVel.z === 'number' ? rockVel.z : 0;
  // Normal points rock → ship, so the ship is the one approaching when
  // its velocity along that normal is negative.
  const relVn = (sv.x - rvx) * nx + (sv.z - rvz) * nz;
  if (relVn >= 0) return { closingSpeed: 0, normalX: nx, normalZ: nz };

  const impulse = (-(1 + restitution) * relVn) / (1 / massShip + 1 / massRock);
  if (Number.isFinite(impulse)) {
    sv.x += (impulse / massShip) * nx;
    sv.z += (impulse / massShip) * nz;
    if (rockVel && typeof asteroid.setVelocity === 'function') {
      asteroid.setVelocity(rvx - (impulse / massRock) * nx, rvz - (impulse / massRock) * nz);
    }
  }
  return { closingSpeed: -relVn, normalX: nx, normalZ: nz };
}

/**
 * Hull damage for an impact of `impactSpeed` u/s. Linear in the impact
 * speed, clamped so a gentle nudge cannot kill and a full-speed ram
 * cannot one-shot a healthy hull above the cap.
 *
 * @param {number} impactSpeed u/s
 * @param {{ perSpeed?: number, min?: number, max?: number }} [opts]
 * @returns {number} damage points (0 for no approach)
 */
export function impactDamage(impactSpeed, opts = {}) {
  if (!Number.isFinite(impactSpeed) || impactSpeed <= 0) return 0;
  const perSpeed = opts.perSpeed ?? IMPACT_DAMAGE_PER_SPEED;
  const min = opts.min ?? IMPACT_DAMAGE_MIN;
  const max = opts.max ?? IMPACT_DAMAGE_MAX;
  const raw = impactSpeed * perSpeed;
  return raw < min ? min : raw > max ? max : raw;
}

// ---- Laser ↔ ship ------------------------------------------------------

/**
 * Does a sphere intersect a capsule (a beam segment with a radius)?
 * Closest point on the segment to the sphere centre, then a squared
 * distance compare. Works in full 3D.
 *
 * @param {number} cx @param {number} cy @param {number} cz sphere centre
 * @param {number} sphereR
 * @param {number} ox @param {number} oy @param {number} oz beam origin
 * @param {number} dx @param {number} dy @param {number} dz unit direction
 * @param {number} length beam reach
 * @param {number} beamR beam radius
 * @returns {boolean}
 */
export function beamHitsSphere(cx, cy, cz, sphereR, ox, oy, oz, dx, dy, dz, length, beamR) {
  const rx = cx - ox;
  const ry = cy - oy;
  const rz = cz - oz;
  let t = rx * dx + ry * dy + rz * dz;
  t = t < 0 ? 0 : t > length ? length : t;
  const sx = cx - (ox + dx * t);
  const sy = cy - (oy + dy * t);
  const sz = cz - (oz + dz * t);
  const r = sphereR + beamR;
  return sx * sx + sy * sy + sz * sz < r * r;
}

/**
 * Find every ship cut by the laser beam this frame.
 *
 * The beam is a capsule: origin + unit direction + reach + radius, as
 * returned by `laser.getBeam()`. Ship centres are spheres of
 * `shipRadius`. The firer is expected to be filtered out by the caller
 * (pass a `ships` list without it) — a beam cannot cut its own emitter.
 *
 * @param {{
 *   origin: { x:number, y:number, z:number },
 *   direction: { x:number, y:number, z:number },
 *   length: number,
 *   radius?: number,
 *   ships: Array<any>,
 *   shipRadius?: number,
 * }} opts
 * @returns {number[]} indices into `ships`
 */
export function findLaserShipHits({
  origin,
  direction,
  length,
  radius = 0.18,
  ships,
  shipRadius = SHIP_RADIUS,
} = {}) {
  if (!origin || !direction || !ships || !Number.isFinite(length) || length <= 0) return [];
  const indices = [];
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s || !s.position) continue;
    const p = s.position;
    if (beamHitsSphere(
      p.x, p.y || 0, p.z, shipRadiusOf(s, shipRadius),
      origin.x, origin.y || 0, origin.z,
      direction.x, direction.y || 0, direction.z,
      length, radius,
    )) {
      indices.push(i);
    }
  }
  return indices;
}
