"""hangar_bay.py — Alien-4-style hangar bay interior: rib frames, wall
cladding, catwalks, landing pad, deck guide lights, ceiling lamps, crane and
the blast door."""

import math

from .dims import BAY_W, BAY_H, BW, BH, DECK, TUNNEL_END, BLOCK_FRONT
from .kit import (
    put_box, put_cyl, put_sphere, put_torus, put_sign, lamp_deck, rl,
)

RIBS = (22.0, 54.0, 86.0, 118.0, 150.0)
# First bay starts behind the mouth throat liner (which ends at y = 3), so no
# wall panel ever shares a plane with the liner.
WALL_BAYS = ((3.6, 16.0), (28.0, 48.0), (60.0, 80.0), (92.0, 112.0), (124.0, 144.0), (156.0, 170.0))
PAD_Y = 100.0


def _rib(ry):
    # Side pillars, corner braces, top beam (dark structural steel).
    for sx in (-1, 1):
        put_box('hull_dark', (8.0, 12.0, 62.0), (sx * 53.5, ry, -5.0), bevel=2.0)
        # brace depth 11.0 (y ry-5.45 .. ry+5.55): its front/back faces stay
        # clear of the pillar/beam planes (ry +- 6) and the crane rail front
        # face (144.4 at the ry = 150 rib).
        put_box('hull_dark', (12.0, 11.0, 12.0), (sx * 51.6, ry + 0.05, 31.2),
                rot=(0, math.radians(45), 0), bevel=1.4)
        put_box('hazard', (4.8, 1.2, 11.0), (sx * 50.2, ry - 6.2, -29.5))
        # strip rear face at ry - 5.6 (not flush with the work-light housing's
        # rear face at ry - 5.5 -> no coplanar overlap on the rib front).
        put_box('hull_dark', (3.0, 1.0, 40.0), (sx * 50.4, ry - 6.1, -3.0), )
        # work light on the bay-facing side of the pillar (pillar x 49.5..57.5)
        put_box('hull_dark', (4.4, 1.8, 17.0), (sx * 48.4, ry - 6.4, 8.0), )
        put_box('em_warm', (2.6, 1.4, 13.0), (sx * 48.4, ry - 7.5, 8.0))
    put_box('hull_dark', (96.0, 12.0, 7.0), (0, ry, 32.25), bevel=2.0)
    put_box('hull_dark', (30.0, 1.6, 4.0), (0, ry - 6.2, 31.6), )
    put_box('hazard', (12.0, 1.2, 2.6), (0, ry - 7.1, 31.6))
    # gussets at the beam ends
    for sx in (-1, 1):
        put_box('hull_dark', (3.4, 12.4, 5.0), (sx * 40.0, ry, 29.0), )
        # hanging downlight under the beam
        put_box('hull_dark', (15.0, 4.2, 2.6), (sx * 22.0, ry, 28.0), )
        put_box('em_warm', (11.5, 3.2, 1.4), (sx * 22.0, ry, 26.4))


def _walls():
    for (y0, y1) in WALL_BAYS:
        length = y1 - y0
        cy = (y0 + y1) * 0.5
        bay_idx = WALL_BAYS.index((y0, y1))
        for sx in (-1, 1):
            x = sx * (BW - 0.9)
            put_box('hull_plates' if bay_idx % 2 == 0 else 'hull_grimy',
                    (1.8, length - 2.0, 58.0), (x, cy, -6.0), bevel=1.0)
            # z centre 28.7: top face at 34.2, clear of the blast-door pillar top (34.5)
            put_box('hull_dark', (2.2, length - 2.0, 11.0), (sx * (BW - 1.1), cy, 28.7), bevel=0.8)
            put_box('hull_dark', (1.8, length - 3.0, 4.0), (sx * (BW - 2.4), cy, -33.0), )
            if bay_idx in (1, 4):
                put_box('hazard', (1.4, 9.0, 2.6), (sx * (BW - 3.3), cy, -33.0))
            # vertical cool strip light in a housing
            put_box('hull_dark', (1.6, 11.0, 3.4), (sx * (BW - 2.5), cy + 5.0, 6.0), )
            put_box('em_cool', (1.0, 8.4, 2.0), (sx * (BW - 3.4), cy + 5.0, 6.0))
            # service pipes along the wall
            for zz, r in ((17.5, 1.9), (21.0, 1.4)):
                put_cyl('pipe', (sx * (BW - 3.0), y0 + 1.2, zz), (sx * (BW - 3.0), y1 - 1.2, zz),
                        r, seg=8)
            for yy in (y0 + 4.0, y1 - 4.0):
                put_box('hull_dark', (4.4, 2.4, 9.0), (sx * (BW - 2.6), yy, 19.2), )
            # small junction box
            put_box('hull_dark', (2.6, 7.0, 8.0), (sx * (BW - 2.2), cy - 6.0, -15.0), )
            put_box('hull_light', (1.2, 5.0, 5.4), (sx * (BW - 3.7), cy - 6.0, -15.0), )


def _deck():
    # Deck slab: starts at the rear face of the front armour (y = BLOCK_FRONT),
    # so its top never overlaps the armour slab's bottom face at the mouth.
    deck_len = TUNNEL_END - BLOCK_FRONT
    put_box('hull_plates', (BAY_W, deck_len, 3.0),
            (0, (BLOCK_FRONT + TUNNEL_END) * 0.5, DECK - 1.5))
    # ceiling panel (kept 0.3 u below the ceiling slab so the faces never meet)
    put_box('hull_dark', (BAY_W, 185.0, 1.4), (0, 77.5, 35.0))

    # ---- Landing pad ---------------------------------------------------------
    put_cyl('hull_dark', (0, PAD_Y, DECK + 0.06), (0, PAD_Y, DECK + 0.6), 27.0, seg=44, smooth=False)
    put_cyl('hull_plates', (0, PAD_Y, DECK + 0.5), (0, PAD_Y, DECK + 0.95), 23.0, seg=44, smooth=False)
    put_torus('hazard', 24.6, 1.3, (0, PAD_Y, DECK + 0.85), rot=(0, 0, 0), seg=(56, 6), scale=(1, 1, 0.34))
    put_torus('hull_dark', 14.6, 0.9, (0, PAD_Y, DECK + 1.0), rot=(0, 0, 0), seg=(40, 6), scale=(1, 1, 0.28))
    put_box('em_warm', (14.0, 1.8, 0.5), (0, PAD_Y, DECK + 1.2))
    # 0.1 u higher than the cross bar: the two strips never share a top plane.
    put_box('em_warm', (1.8, 14.0, 0.5), (0, PAD_Y, DECK + 1.3))
    # perimeter lights (chase)
    for k in range(8):
        a = math.radians(k * 45 + 22.5)
        px, py = math.cos(a) * 25.8, PAD_Y + math.sin(a) * 25.8
        put_box('hull_dark', (3.6, 3.6, 0.8), (px, py, DECK + 0.7), )
        put_box(rl(k + 3), (2.6, 2.6, 0.7), (px, py, DECK + 1.1))
    # clamp arms
    for k in range(4):
        a = math.radians(45 + k * 90)
        rot = (0, 0, a - math.pi / 2)
        ca, sa = math.cos(a), math.sin(a)

        def at(r, z, w, l, h, key, bevel=0.8):
            put_box(key, (w, l, h), (ca * r, PAD_Y + sa * r, z), rot=rot, bevel=bevel)

        at(35.0, DECK + 2.3, 12.0, 10.0, 4.6, 'hull_dark', 1.0)
        at(27.5, DECK + 4.4, 7.4, 13.0, 3.4, 'hull_plates', 0.9)
        at(21.5, DECK + 5.0, 9.8, 5.6, 8.4, 'hull_grimy', 1.0)
        at(21.5, DECK + 9.6, 10.6, 6.4, 1.3, 'hazard', 0.3)
        at(30.5, DECK + 6.4, 2.4, 2.4, 0.8, 'pos_green', 0.2)

    # Big bay number on the deck in front of the pad
    put_sign(10, 11.0, 11.0, (0, 62.0, DECK + 0.35), up=True)

    # ---- Deck guide lines + lamps ------------------------------------------
    for sx in (-1, 1):
        put_box('hull_dark', (2.6, 152.0, 0.9), (sx * 10.6, 77.0, DECK + 0.5), )
        for k in range(9):
            yy = 22.0 + k * 16.5
            # yy > 148 sits inside the door-sill hazard band (same top plane).
            if abs(yy - PAD_Y) < 34.0 or abs(yy - 62.0) < 9.0 or yy > 148.0:
                continue
            put_box('hazard', (1.9, 7.0, 0.5), (sx * 14.0, yy, DECK + 0.25))
    rows = ((-16.5, 0, 12), (16.5, 0, 12), (-39.5, 3, 10), (39.5, 3, 10))
    for row_x, phase, count in rows:
        for i in range(count):
            yy = 14.0 + i * (150.0 / (count - 1))
            dx = abs(row_x - 0.0)
            if row_x < 0:
                dx = -row_x
            if dx < 20 and abs(yy - PAD_Y) < 30.0:
                continue
            lamp_deck(rl(i + phase), (2.8, 5.2, 0.9), (row_x, yy, DECK))
    # hazard band along the pad entry and door sill
    put_box('hazard', (44.0, 2.6, 0.5), (0, PAD_Y - 31.0, DECK + 0.25))

    # ---- Ceiling lamps + edge strips ----------------------------------------
    for yy in (38.0, 70.0, 102.0, 134.0, 162.0):
        for sx in (-1, 1):
            put_box('hull_dark', (31.5, 11.0, 4.4), (sx * 25.0, yy, 32.6), bevel=1.0)
            put_box('em_warm', (25.0, 6.8, 1.5), (sx * 25.0, yy, 30.1))
    for sx in (-1, 1):
        put_box('hull_dark', (4.8, 152.0, 3.2), (sx * 43.8, 77.0, 32.8), )
        put_box('em_cool', (2.4, 146.0, 1.4), (sx * 43.8, 77.0, 30.9))
        # long ceiling pipes with brackets
        put_cyl('pipe', (sx * 36.0, -8.0, 32.4), (sx * 36.0, 167.0, 32.4), 2.0, seg=10)
        put_cyl('pipe', (sx * 8.5, 0.0, 33.1), (sx * 8.5, 167.0, 33.1), 1.6, seg=8)
        for yy in range(10, 168, 26):
            put_box('hull_dark', (6.0, 2.6, 6.0), (sx * 36.0, yy, 32.2), )


def _catwalks():
    for sx in (-1, 1):
        put_box('hull_grimy', (11.0, 152.0, 1.8), (sx * 50.4, 77.0, -20.0), bevel=1.0)
        put_box('hazard', (1.7, 152.0, 0.8), (sx * 45.1, 77.0, -18.9))
        for k in range(9):
            yy = 6.0 + k * 18.0
            put_box('hull_dark', (7.5, 3.2, 4.4), (sx * 51.4, yy, -23.8), )
            put_box('hull_dark', (1.0, 1.0, 11.0), (sx * 45.2, yy, -14.2))
        put_box('hull_dark', (1.2, 152.0, 1.2), (sx * 45.2, 77.0, -8.8))
        put_box('hull_dark', (0.8, 152.0, 0.8), (sx * 45.2, 77.0, -13.6))
        put_box('em_cool', (0.7, 142.0, 0.7), (sx * 45.5, 77.0, -21.3))


def _crane():
    y = 146.0
    put_box('hull_dark', (94.0, 3.2, 3.2), (0, y, 29.4), )
    put_box('hull_dark', (94.0, 3.2, 3.2), (0, y, 26.0), )
    for i in range(9):
        x0 = -40.0 + i * 10.0
        x1 = x0 + 10.0
        z0, z1 = (29.4, 26.0) if i % 2 == 0 else (26.0, 29.4)
        put_cyl('hull_dark', (x0, y, z0), (x1, y, z1), 0.75, seg=6)
    for sx in (-1, 1):
        put_box('hull_dark', (8.5, 11.0, 5.0), (sx * 44.0, y, 30.8), bevel=1.0)
        # top stays below the ceiling edge-strip housing (top at 34.4)
        put_box('hazard', (6.2, 11.4, 1.2), (sx * 44.0, y, 33.5))
    put_box('hull_plates', (11.5, 12.5, 6.6), (16.0, y, 21.3), bevel=1.0)
    put_box('hull_dark', (12.5, 13.5, 1.6), (16.0, y, 25.2), )
    put_cyl('hull_dark', (16.0, y, 18.0), (16.0, y, 10.6), 0.6, seg=6)
    put_box('hull_grimy', (5.2, 5.2, 5.2), (16.0, y, 9.0), bevel=1.0)
    put_box('hazard', (5.8, 5.8, 1.4), (16.0, y, 5.8))
    put_box('em_warm', (2.0, 2.0, 1.6), (16.0, y, 3.6))


def _blast_door():
    y = TUNNEL_END
    # header + pillars: butt joint — the header is exactly as wide as the gap
    # between the pillar inner faces (pillars x +-53.4, half width 4.75 ->
    # +-48.65), so the two front faces (both y - 0.5) never overlap and no
    # 0.65 u slit is left open.
    put_box('hull_dark', (97.3, 10.0, 8.0), (0, y - 5.5, 32.0), bevel=1.6)
    for sx in (-1, 1):
        put_box('hull_dark', (9.5, 10.0, 72.0), (sx * 53.4, y - 5.5, -1.5), bevel=1.6)
    # four leaves
    centers = (-37.1, -12.4, 12.4, 37.1)
    for i, cx in enumerate(centers):
        key = 'hull_plates' if i % 2 == 0 else 'hull_grimy'
        put_box(key, (24.6, 4.6, 68.0), (cx, y - 0.6, -1.5), bevel=1.5)
        for zz in (-16.0, 12.0):
            put_box('hull_dark', (22.6, 2.4, 4.2), (cx, y - 3.6, zz), bevel=0.7)
        put_box('hazard', (24.0, 1.0, 8.0), (cx, y - 3.2, -28.0))
        put_box('em_warm', (3.2, 1.4, 2.2), (cx, y - 3.2, -8.0))
    # locking bars + centre seam
    put_box('hull_dark', (100.0, 3.4, 3.8), (0, y - 3.9, 22.5), bevel=0.8)
    for xx in (-40.0, -20.0, 20.0, 40.0):
        put_box('hull_dark', (4.4, 2.6, 8.0), (xx, y - 4.4, 22.5), )
    put_box('hull_dark', (3.2, 2.8, 66.0), (0, y - 3.5, -1.5), bevel=0.7)
    # signs sit 0.6 u in front of the centre seam box
    put_sign(2, 30.0, 11.25, (0, y - 5.5, -1.0))
    put_sign(8, 8.0, 8.0, (0, y - 5.5, 17.5))
    # door header strip + hazard (mounted on the header front face, y = 164.5)
    put_box('em_cool', (64.0, 1.2, 1.8), (0, y - 6.1, 32.2))
    put_box('hazard', (112.0, 1.0, 3.0), (0, y - 6.1, 28.4))
    # beacons on the pillars
    for sx in (-1, 1):
        for zz in (26.0, -28.0):
            put_box('hull_dark', (2.4, 2.6, 2.4), (sx * 50.2, y - 6.6, zz), )
            put_sphere('beacon_red', 2.3, (sx * 50.2, y - 8.6, zz), seg=10, rings=6)
    # floor sill
    put_box('hazard', (104.0, 7.0, 0.5), (0, y - 13.0, DECK + 0.25))


def build_bay():
    for ry in RIBS:
        _rib(ry)
    _walls()
    _deck()
    _catwalks()
    _crane()
    _blast_door()
