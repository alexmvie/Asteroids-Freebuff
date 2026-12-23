"""ring.py — rotating habitat ring (ring-local coordinates around the
HabitatRing empty at y = RING_Y): 16 arc segments with window bands,
radiators, running-light rims, 6 truss spokes and the hub drum."""

import math

from .dims import RING_R
from .kit import (
    put_box, put_cyl, put_prism, put_sphere, put_torus, ring_arc, rl, RING,
)

R = RING_R


def _P(a, r, y=0.0, s=0.0):
    return (r * math.cos(a) - s * math.sin(a), y, r * math.sin(a) + s * math.cos(a))


def _ys(side, a, b):
    return (min(side * a, side * b), max(side * a, side * b))


def _segment(k, a, half, step):
    # Main arc body, outer cap, inner keel.
    ring_arc('hull_plates', 270, 330, a - half, a + half, -27, 27, seg=8, bevel=1.6)
    cap_key = 'hull_light' if k % 3 == 1 else 'hull_grimy'
    ring_arc(cap_key, 326, 339, a - half * 0.74, a + half * 0.74, -14, 14, seg=6, bevel=1.4)
    ring_arc('hull_dark', 262, 272, a - half * 0.82, a + half * 0.82, -17, 17, seg=6, bevel=1.2)
    # End ribs: they reach exactly to the mid-plane between two neighbouring
    # segments (0.5 * step from the segment centre) and butt there, so ribs of
    # adjacent segments never overlap.
    for s in (-1, 1):
        a0 = a + s * (half - 0.004 * step)
        a1 = a + s * (half + 0.048 * step)
        ring_arc('hull_dark', 266, 335, min(a0, a1), max(a0, a1), -30, 30, seg=2, bevel=1.2)

    # Window row on both side faces: a narrow glowing strip behind mullions.
    wk = 'win_cool' if k % 4 in (1, 2) else 'win_warm'
    for side in (-1, 1):
        ring_arc('hull_dark', 291, 309, a - half * 0.90, a + half * 0.90,
                 *_ys(side, 26.2, 27.8), seg=6, )
        ring_arc(wk, 295, 305, a - half * 0.86, a + half * 0.86,
                 *_ys(side, 27.6, 28.6), seg=6)
        for j in range(8):
            off = (-0.78 + j * 0.223) * half
            ang = a + off
            put_box('hull_dark', (18, 1.5, 2.2), _P(ang, R, side * 28.9),
                    rot=(0, -ang, 0), bucket=RING)
        # lower deck row: small square windows under the main strip
        for j in range(6):
            off = (-0.66 + j * 0.264) * half
            ang = a + off
            put_box('win_warm' if (j + k) % 3 else 'win_cool', (4.2, 1.2, 5.6),
                    _P(ang, 280, side * 27.9), rot=(0, -ang, 0), bucket=RING)
        # Running lights along the outer rim edges (chase).
        ring_arc('hull_dark', 329, 336, a - half * 0.88, a + half * 0.88,
                 *_ys(side, 15.2, 21.8), seg=6, )
        ring_arc(rl(k), 334.2, 337.6, a - half * 0.82, a + half * 0.82,
                 *_ys(side, 16.4, 20.6), seg=6)

    # Outer details: even segments carry radiator fins, odd ones a service module.
    if k % 2 == 0:
        for s in (-1, 1):
            y = s * 8.0
            # butt joint at r 353: a 353..354 radial overlap made the two
            # sectors' angular end faces coplanar on every radiator fin.
            ring_arc('hull_dark', 338, 353, a - half * 0.30, a + half * 0.30,
                     y - 1.2, y + 1.2, seg=3, )
            ring_arc('hull_light', 353, 357, a - half * 0.30, a + half * 0.30,
                     y - 1.6, y + 1.6, seg=3, )
        ring_arc('hull_dark', 336, 341, a - half * 0.22, a + half * 0.22, -12, 12, seg=3, bevel=0.8)
    else:
        ring_arc('hull_grimy', 337, 350, a - half * 0.26, a + half * 0.26, -11, 11, seg=3, bevel=1.2)
        ring_arc('hull_dark', 349, 352.6, a - half * 0.20, a + half * 0.20, -13, 13, seg=3, )
        put_box('hull_dark', (14, 5, 12), _P(a, 357, 0), rot=(0, -a, 0), bevel=1.0, bucket=RING)
        put_box('em_cool' if k % 4 == 1 else 'em_warm', (3.0, 2.0, 6.0), _P(a, 363, 0),
                rot=(0, -a, 0), bucket=RING)
        put_sphere('beacon_red', 2.2, _P(a, 357, 14.5), seg=8, rings=6, bucket=RING)


def build_ring():
    n_seg = 16
    step = 2.0 * math.pi / n_seg
    for k in range(n_seg):
        a = k * step
        half = step * 0.452
        _segment(k, a, half, step)

    # ---- Six truss spokes ---------------------------------------------------
    for k in range(6):
        a = math.radians(k * 60 + 15)
        r0, r1 = 88.0, 266.0
        put_cyl('hull_plates', _P(a, r0), _P(a, r1), 6.4, seg=14, bucket=RING)
        for t in (0.08, 0.24, 0.40, 0.56, 0.72, 0.88):
            rr = r0 + (r1 - r0) * t
            put_cyl('hull_dark', _P(a, rr - 2.2), _P(a, rr + 2.2), 8.6, seg=14, bucket=RING)
        for ys in (-11.5, 11.5):
            for ss in (-5.4, 5.4):
                put_cyl('hull_light', _P(a, r0 + 6, ys, ss), _P(a, r1 - 6, ys, ss), 2.3,
                        seg=8, bucket=RING)
        frames = [r0 + 15.0 + i * 31.0 for i in range(6)]
        for i, rr in enumerate(frames):
            for ys in (-11.5, 11.5):
                put_box('hull_dark', (7.5, 2.2, 12.5), _P(a, rr, ys), rot=(0, -a, 0), bucket=RING)
            for ss in (-5.4, 5.4):
                put_box('hull_dark', (2.2, 25.5, 3.0), _P(a, rr, 0.0, ss), rot=(0, -a, 0), bucket=RING)
            if i < len(frames) - 1:
                r2 = frames[i + 1]
                ys = 11.5 if i % 2 == 0 else -11.5
                put_cyl('hull_dark', _P(a, rr, ys, -5.4), _P(a, r2, ys, 5.4), 1.2,
                        seg=6, bucket=RING)
                put_cyl('hull_dark', _P(a, rr, -ys, 5.4), _P(a, r2, -ys, -5.4), 1.2,
                        seg=6, bucket=RING)
        for rr in (130.0, 170.0, 210.0):
            put_box('em_cool', (10, 1.8, 1.4), _P(a, rr, 6.2), rot=(0, -a, 0), bucket=RING)
        # Ring-side housing + hazard band
        put_box('hull_grimy', (26, 54, 40), _P(a, 258), rot=(0, -a, 0), bevel=2.0, bucket=RING)
        put_box('hazard', (6, 55, 41), _P(a, 244.5), rot=(0, -a, 0), bucket=RING)
        # Hub-side housing + hazard band. Radius 94: outer face at r 103, 1.1 u
        # behind the spoke frame post outer face (r 104.1) - at 95 the two
        # faces sat 0.1 u apart and z-fought on every spoke.
        put_box('hull_light', (18, 44, 34), _P(a, 94), rot=(0, -a, 0), bevel=1.8, bucket=RING)
        put_box('hazard', (5, 45, 35), _P(a, 87), rot=(0, -a, 0), bucket=RING)

    # ---- Hub drum -----------------------------------------------------------
    put_cyl('hull_grimy', (0, -26, 0), (0, 26, 0), 78, seg=32, bucket=RING)
    for yy in (-26, 26):
        put_cyl('hull_plates', (0, yy - 4, 0), (0, yy + 4, 0), 90, seg=32, bucket=RING)
    for k in range(12):
        a = math.radians(k * 30 + 15)
        put_box('hull_dark', (10, 52, 15), _P(a, 83.4), rot=(0, -a, 0), bevel=1.2, bucket=RING)
        for side in (-1, 1):
            put_box('win_cool' if k % 3 else 'win_warm', (11.0, 1.4, 2.8),
                    _P(a, 84.0, side * 30.7), rot=(0, -a, 0), bucket=RING)
        # light bars between the ribs on the hub rim
        a2 = a + math.radians(15)
        put_box(rl(k), (2.0, 4.6, 5.0), _P(a2, 91.2), rot=(0, -a2, 0), bucket=RING)
    for yy in (-20, 20):
        put_torus('hull_dark', 79, 2.4, (0, yy, 0), rot=(math.pi / 2, 0, 0), seg=(44, 6),
                  bucket=RING)
