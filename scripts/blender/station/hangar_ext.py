"""hangar_ext.py — hangar block exterior: mouth portal, front armour, roof,
flanks, buttress wings and rear cargo pods."""

import math

from .dims import (
    BAY_W, BAY_H, BLOCK_W, BLOCK_H, FRONT, BLOCK_FRONT, BLOCK_END,
    TUNNEL_END, BW, BH, HW, HH,
)
from .kit import (
    put_box, put_cyl, put_prism, put_sign, put_sphere, lamp_front,
    vent_front, vent_side, rack_front, pipes_y, greeble_roof, rl,
)
from lib.hardsurface import make_material

PLATE_Y = FRONT - 2.25       # front face of the front armour plates
PLATE_TOP = HH + 1.4         # top face of the roof deck plates


def _mirror_z(pts):
    return [(p[0], -p[1]) for p in reversed(pts)]


def _mirror_y(pts):
    return [(p[0], -p[1]) for p in reversed(pts)]


def _mirror_x(pts):
    return [(-p[0], p[1]) for p in reversed(pts)]


def _front_plate(key, x0, x1, z0, z1, thick=2.6):
    put_box(key, (x1 - x0, thick, z1 - z0),
            ((x0 + x1) * 0.5, FRONT - thick * 0.5 + 0.35, (z0 + z1) * 0.5), bevel=1.4)


def _beacon_side(loc, r=2.8, axis='y', back=1.4):
    put_sphere('beacon_red', r, loc, seg=12, rings=8)
    if axis == 'y':
        put_cyl('hull_dark', (loc[0], loc[1] + back, loc[2]), (loc[0], loc[1] + r * 0.7, loc[2]),
                r * 1.15, r * 0.85, seg=10)
    else:
        put_cyl('hull_dark', (loc[0], loc[1], loc[2] - back - r * 0.6), (loc[0], loc[1], loc[2] - r * 0.5),
                r * 1.15, r * 0.85, seg=10)


# ===========================================================================
# 1. MOUTH PORTAL + FRONT FACE
# ===========================================================================
def build_portal():
    hw, hh, bw, bh = HW, HH, BW, BH

    # ---- Armour slabs with chamfered front corners (y -15 .. 43) ----------
    put_prism('hull_grimy', [(-hw, bh), (hw, bh), (hw, 105), (145, hh), (-145, hh), (-hw, 105)],
              58, axis='y', at=14, bevel=2.6, seg=2)
    put_prism('hull_grimy', [(-hw, -105), (-145, -hh), (145, -hh), (hw, -105), (hw, -bh), (-hw, -bh)],
              58, axis='y', at=14, bevel=2.6, seg=2)
    for sx in (-1, 1):
        # Butt against the top/bottom slabs at z = +/-bh (no overlapping
        # coplanar front/side faces).
        put_box('hull_grimy', (hw - bw, 58, 2 * bh),
                (sx * (bw + hw) * 0.5, 14, 0), bevel=2.6)

    # ---- Layered armour plates on the front face --------------------------
    plates = [
        ('hull_plates', -78, 78, 66, 112),
        ('hull_grimy', -158, -86, 66, 112),
        ('hull_grimy', 86, 158, 66, 112),
        ('hull_plates', -78, 78, -112, -66),
        ('hull_grimy', -158, -86, -112, -66),
        ('hull_grimy', 86, 158, -112, -66),
        ('hull_grimy', -158, -86, 2, 58),
        ('hull_plates', -158, -86, -58, -2),
        ('hull_grimy', 86, 158, 2, 58),
        ('hull_plates', 86, 158, -58, -2),
    ]
    for key, x0, x1, z0, z1 in plates:
        _front_plate(key, x0, x1, z0, z1)

    # ---- Throat liner (dark steel lining inside the opening) --------------
    # The horizontal pieces stop at z = +/-35.9 so they never share the
    # ceiling plane (z = 36) with the armour slab above.
    put_box('hull_dark', (BAY_W, 20, 4.2), (0, -7, bh - 2.3), bevel=1.0)
    put_box('hull_dark', (BAY_W, 20, 4.2), (0, -7, -bh + 2.3), bevel=1.0)
    put_box('hull_dark', (4.4, 20, BAY_H - 8.8), (bw - 2.2, -7, 0), bevel=1.0)
    put_box('hull_dark', (4.4, 20, BAY_H - 8.8), (-bw + 2.2, -7, 0), bevel=1.0)

    # ---- Collar A: inner frame (outer 140 x 100) ---------------------------
    put_box('hull_plates', (140, 16, 14), (0, -19, 43), bevel=2.4)
    put_box('hull_plates', (140, 16, 14), (0, -19, -43), bevel=2.4)
    put_box('hull_plates', (14, 16, 72), (63, -19, 0), bevel=2.4)
    put_box('hull_plates', (14, 16, 72), (-63, -19, 0), bevel=2.4)

    # ---- Collar B: heavy outer frame (outer 168 x 128) ---------------------
    put_box('hull_grimy', (168, 14, 14), (0, -16, 57), bevel=2.0)
    put_box('hull_grimy', (168, 14, 14), (0, -16, -57), bevel=2.0)
    put_box('hull_grimy', (14, 14, 100), (77, -16, 0), bevel=2.0)
    put_box('hull_grimy', (14, 14, 100), (-77, -16, 0), bevel=2.0)
    put_box('hazard', (150, 1.0, 5.5), (0, -23.3, 59.5))
    put_box('hazard', (150, 1.0, 5.5), (0, -23.3, -59.5))
    put_box('hazard', (5.5, 1.0, 92), (78.5, -23.3, 0))
    put_box('hazard', (5.5, 1.0, 92), (-78.5, -23.3, 0))

    # ---- Docking guide fins (serrated mouth) --------------------------------
    fin_top = [(-38, 52), (-38, 47), (-23, 40), (-14, 40), (-14, 46)]
    for x in (-44, -22, 0, 22, 44):
        put_prism('hull_dark', fin_top, 7, axis='x', at=x, bevel=1.2)
        put_prism('hull_dark', _mirror_z(fin_top), 7, axis='x', at=x, bevel=1.2)
    fin_side = [(57, -38), (64, -38), (69, -23), (69, -14), (64, -14)]
    for z in (-26, 0, 26):
        put_prism('hull_dark', fin_side, 7, axis='z', at=z, bevel=1.2)
        put_prism('hull_dark', _mirror_x(fin_side), 7, axis='z', at=z, bevel=1.2)

    # ---- Signs on the front plates ----------------------------------------
    yf = PLATE_Y - 0.7
    put_sign(3, 44, 16.5, (0, yf, 99))                  # BAY 01
    put_sign(0, 40, 15, (-122, yf, 101))                # KD-07
    put_sign(1, 36, 18, (122, yf, 100))                 # KESTREL DEEP
    put_sign(2, 38, 14.25, (-122, yf, 38))              # DANGER
    put_sign(4, 38, 14.25, (122, yf, 38))               # CAUTION
    put_sign(13, 38, 14.25, (-122, yf, -38))            # KEEP CLEAR
    put_sign(7, 36, 13.5, (122, yf, -38))               # SECTOR 7
    put_sign(14, 42, 15.75, (0, yf, -96))               # WARNING (hazard band)
    put_sign(8, 12, 12, (-122, yf, -99))                # hazard panel
    put_sign(8, 12, 12, (122, yf, -99))
    put_sign(5, 30, 11.25, (-122, yf, -76))             # NO STEP
    put_sign(5, 30, 11.25, (122, yf, -76))

    # ---- Front face dressing ----------------------------------------------
    # Vents under the sign plates.
    for cx, cz, w, h in ((0, 77, 34, 11), (-124, 78, 34, 11), (124, 78, 34, 11)):
        vent_front(cx, cz, w, h, y=PLATE_Y)
    # Junction boxes.
    rack_front(-46, 90, 18, 20, y=PLATE_Y, seed=3)
    rack_front(46, 90, 18, 20, y=PLATE_Y, seed=5)
    rack_front(-124, 14, 30, 16, y=PLATE_Y, seed=7)
    rack_front(124, 14, 30, 16, y=PLATE_Y, seed=9)
    rack_front(0, -78, 44, 13, y=PLATE_Y, seed=11)
    # Pipe bank along both pillars (outside the light rail).
    for sx in (-1, 1):
        for px, r in ((104, 2.2), (110, 1.6)):
            put_cyl('pipe', (sx * px, -18.6, -56), (sx * px, -18.6, 56), r, seg=10)
            for zz in (-44, -22, 0, 22, 44):
                put_box('hull_dark', (r * 3.0, 3.6, 2.6), (sx * px, -18.2, zz), )

    # ---- Running-light rails around the mouth -------------------------------
    for i in range(11):
        x = -72 + i * 14.4
        lamp_front(rl(i), (4.8, 1.3, 2.8), (x, PLATE_Y, 70))
        lamp_front(rl(10 - i), (4.8, 1.3, 2.8), (x, PLATE_Y, -70))
    for i in range(7):
        z = -48 + i * 16
        lamp_front(rl(i + 2), (2.8, 1.3, 4.8), (-96, PLATE_Y, z))
        lamp_front(rl(i + 5), (2.8, 1.3, 4.8), (96, PLATE_Y, z))

    # ---- Approach bar under the mouth ------------------------------
    put_box('hull_dark', (150, 10, 7), (0, -20, -120), bevel=2.0)
    put_box('hazard', (138, 1.0, 2.6), (0, -25.2, -120))
    for i in range(9):
        x = -64 + i * 16
        lamp_front('pos_green', (5.2, 1.3, 3.0), (x, -25.0, -120))
    put_box('hull_dark', (166, 8, 4.5), (0, -20, -111), bevel=1.5)

    # ---- Beacons on the top corners -----------------------------------------
    for sx in (-1, 1):
        _beacon_side((sx * 152, -18.5, 124), r=3.3, back=1.8)

    # ---- Roof-edge approach masts -------------------------------------------
    for sx in (-1, 1):
        put_cyl('hull_dark', (sx * 150, 2, 125), (sx * 150, -42, 162), 2.2, 1.4, seg=8)
        put_sphere('beacon_red', 2.8, (sx * 150, -44, 164), seg=10, rings=6)
        put_box('hull_dark', (5.5, 9, 3), (sx * 150, -28, 143), )


# ===========================================================================
# 2. TUNNEL SHELL, SIDES AND BUTTRESS WINGS
# ===========================================================================
def build_block_shell():
    bw, bh, hw, hh = BW, BH, HW, HH

    # ---- Tunnel shell (y 43 .. 170) ---------------------------------------
    # Slabs span exactly the bay width so they butt against the side walls
    # instead of overlapping their outer faces. The bottom slab ends 4 u
    # below the bay floor (DECK), so its top face cannot z-fight with the
    # deck plate.
    wall_t = hw - bw
    tun_len = TUNNEL_END - BLOCK_FRONT
    tun_cy = BLOCK_FRONT + tun_len * 0.5
    put_box('hull_grimy', (wall_t, tun_len, BLOCK_H), (bw + wall_t * 0.5, tun_cy, 0), bevel=2.4)
    put_box('hull_grimy', (wall_t, tun_len, BLOCK_H), (-bw - wall_t * 0.5, tun_cy, 0), bevel=2.4)
    slab_h = hh - bh
    put_box('hull_grimy', (BAY_W, tun_len, slab_h), (0, tun_cy, bh + slab_h * 0.5), bevel=2.4)
    slab_top = -40.0
    put_box('hull_grimy', (BAY_W, tun_len, slab_top + hh),
            (0, tun_cy, (slab_top - hh) * 0.5), bevel=2.4)

    # ---- Rear block (y 170 .. 310) -----------------------------------------
    rear_len = BLOCK_END - TUNNEL_END
    put_prism('hull_grimy', [(-hw, TUNNEL_END), (hw, TUNNEL_END), (hw, BLOCK_END - 18),
                             (hw - 18, BLOCK_END), (-hw + 18, BLOCK_END), (-hw, BLOCK_END - 18)],
              BLOCK_H, axis='z', at=0.0, bevel=2.6, seg=2)
    _ = rear_len

    # ---- Side dressing: ribs, plates, pipe runs, signs ---------------------
    for sx in (-1, 1):
        xface = sx * hw
        # Structural ribs every 26 u from y = 4 to 304.
        ry = 4.0
        idx = 0
        while ry <= 306.0:
            put_box('hull_dark', (5.5, 6.0, 242), (xface + sx * 2.2, ry, 0), bevel=1.2)
            ry += 26.0
            idx += 1
        # Plates in the bays between ribs.
        keys_cycle = ('hull_plates', 'hull_grimy', 'hull_grimy', 'hull_plates', 'hull_light')
        ry = 4.0
        k = 0
        while ry + 26.0 <= 306.0:
            cy = ry + 13.0
            key = keys_cycle[(k + (0 if sx > 0 else 2)) % len(keys_cycle)]
            # Inner face sits 0.2 u inside the block so it never coincides
            # with the block side face or the cargo pod's inner face.
            if cy < BLOCK_END - 24:
                put_box(key, (2.6, 18.0, 222), (xface + sx * 1.1, cy, 0), bevel=1.2)
            else:
                put_box(key, (2.6, 18.0, 190), (xface + sx * 1.1, cy, 0), bevel=1.2)
            # bay details
            if k % 3 == 1:
                vent_side(sx, cy, 44, 12, 30, xface + sx * 2.3)
                vent_side(sx, cy, -52, 12, 30, xface + sx * 2.3)
            if k % 3 == 2:
                for zz in (-30, 0, 30):
                    put_box('hull_dark', (3.4, 12, 9), (xface + sx * 3.2, cy, zz), bevel=0.8)
                    put_box('em_cool', (1.0, 9, 3.2), (xface + sx * 4.9, cy, zz))
            ry += 26.0
            k += 1
        # Big pipe runs along the upper flank.
        for zz, r in ((100, 3.0), (92, 2.0)):
            put_cyl('pipe', (xface + sx * 5.2, 2, zz), (xface + sx * 5.2, 306, zz), r, seg=10)
            # the two clamp rows are staggered: flush clamp faces at the same
            # y overlapped each other (coplanar front/rear faces, 280 u2).
            for yy in range(14, 300, 28):
                put_box('hull_dark', (r * 3.2, 3.4, r * 3.6), (xface + sx * 4.6, yy + (0.0 if r > 2.5 else 6.0), zz), )
        # Side signs: in the middle of a plate bay (clear of the dark ribs,
        # which stand 2.4 u further out than the plates).
        put_sign(1 if sx < 0 else 9, 16, 8,
                 (xface + sx * 3.2, 43, 56), yaw=sx * math.pi / 2)
        put_sign(15, 16, 8, (xface + sx * 3.2, 199, 58), yaw=sx * math.pi / 2)
        # Running lights along the side top and bottom edges.
        for i in range(20):
            yy = 8 + i * 15.2
            put_box(rl(i + (0 if sx > 0 else 3)), (1.4, 5.0, 2.4), (xface + sx * 4.0, yy, 114))
            put_box('hull_dark', (1.8, 6.6, 3.8), (xface + sx * 3.2, yy, 114), )
            if i % 2 == 0:
                put_box(rl(i + 2 + (0 if sx > 0 else 3)), (1.4, 4.2, 2.0), (xface + sx * 4.0, yy, -114))
        # Hazard panels around the tunnel / rear joint.
        put_box('hazard', (1.2, 8, 200), (xface + sx * 3.0, TUNNEL_END, 0))

    # ---- Buttress wings (tapered wedges on the front block flanks) ---------
    for sx in (-1, 1):
        # rear face at y 78.8 (clear of the flank plate end face at y 78)
        wing = [(hw - 5, -13), (hw + 30, -13), (hw + 30, 34), (hw + 12, 78.8), (hw - 5, 78.8)]
        if sx < 0:
            wing = _mirror_x(wing)
        put_prism('hull_plates', wing, 128, axis='z', at=0, bevel=2.2, seg=2)
        xo = sx * (hw + 30)
        # outer face trim + hazard stripe + light rail
        put_box('hull_dark', (3.0, 40, 112), (xo + sx * 1.2, 8, 0), bevel=1.2)
        put_box('hazard', (1.2, 34, 12), (xo + sx * 2.9, 8, 38))
        put_box('hazard', (1.2, 34, 12), (xo + sx * 2.9, 8, -38))
        for i in range(5):
            z = -26 + i * 13
            put_box(rl(i + 1), (1.3, 3.0, 4.6), (xo + sx * 2.9, -4, z))
        # support struts under the wing slope
        put_cyl('hull_dark', (sx * (hw + 26), 4, -64), (sx * (hw + 22), 52, -78), 2.4, seg=8)
        put_cyl('hull_dark', (sx * (hw + 26), 4, 64), (sx * (hw + 22), 52, 78), 2.4, seg=8)
        # wedge plates on the slope
        put_box('hull_grimy', (28, 2.4, 100), (sx * (hw + 21), 44, 0), rot=(0, 0, 0), bevel=1.2)
        # lower chine block
        chine = [(hw - 4, TUNNEL_END - 86), (hw + 14, TUNNEL_END - 86),
                 (hw + 14, TUNNEL_END + 10), (hw, TUNNEL_END + 22), (hw - 4, TUNNEL_END + 22)]
        if sx < 0:
            chine = _mirror_x(chine)
        put_prism('hull_grimy', chine, 64, axis='z', at=-88, bevel=2.0)


# ===========================================================================
# 3. ROOF: deck plates, tanks, command tower, masts, dishes, greebles
# ===========================================================================
def build_roof():
    hh = HH
    y_plate = 2.4
    ztop = 125.6
    # Deck plates on the roof
    for (x0, x1, y0, y1, key) in (
        (-156, -40, -10, 110, 'hull_plates'), (40, 156, -10, 110, 'hull_plates'),
        (-36, 36, -10, 110, 'hull_grimy'),
        (-156, -74, 114, 190, 'hull_grimy'), (74, 156, 114, 190, 'hull_grimy'),
        (-70, 70, 114, 190, 'hull_plates'),
    ):
        put_box(key, (x1 - x0, y1 - y0, y_plate),
                ((x0 + x1) * 0.5, (y0 + y1) * 0.5, hh + y_plate * 0.5), bevel=1.4)
    z = hh + 2.4

    # ---- Tank farm (front roof): 4 horizontal tanks with domed ends --------
    for sx in (-1, 1):
        for cx in (sx * 136, sx * 100):
            cy0, cy1 = 12.0, 96.0
            r = 16.0
            put_cyl('hull_light', (cx, cy0, z + r), (cx, cy1, z + r), r, seg=20)
            put_sphere('hull_light', r, (cx, cy0, z + r), scale=(1, 0.55, 1), seg=20, rings=10)
            put_sphere('hull_light', r, (cx, cy1, z + r), scale=(1, 0.55, 1), seg=20, rings=10)
            for yy in (cy0 + 10, (cy0 + cy1) * 0.5, cy1 - 10):
                put_cyl('hull_dark', (cx, yy - 1.6, z + r), (cx, yy + 1.6, z + r), r + 1.4, seg=20)
            for yy in (cy0 + 18, cy1 - 18):
                put_box('hull_dark', (r * 1.5, 6.0, r * 0.9), (cx, yy, z + r * 0.45), bevel=1.0)
            put_box('hazard', (r * 0.9, 9.0, 0.8), (cx, (cy0 + cy1) * 0.5, z + 2 * r + 0.5))
            put_cyl('pipe', (cx, cy1, z + r * 0.8), (cx, 118, z + 4), 2.6, seg=8)

    # ---- Command tower (stepped, chamfered plan) ---------------------------
    tier1 = [(-56, 200), (56, 200), (68, 214), (68, 282), (52, 298), (-52, 298), (-68, 282), (-68, 214)]
    put_prism('hull_plates', tier1, 34, axis='z', at=z + 17, bevel=2.4, seg=2)
    put_box('hazard', (110, 1.0, 4.0), (0, 200 - 0.6, z + 27))
    # first-tier windows (band) on a dark frame band
    put_box('hull_dark', (98, 0.8, 6.6), (0, 199.6, z + 12.2), )
    for k in range(9):
        put_box('win_cool' if k % 3 else 'win_warm', (9.5, 1.4, 4.2), (-40 + k * 10, 199.2, z + 12))
    # second tier (lighter, window band all around)
    tier2 = [(-38, 216), (38, 216), (46, 226), (46, 274), (36, 284), (-36, 284), (-46, 274), (-46, 226)]
    put_prism('hull_light', tier2, 32, axis='z', at=z + 34 + 16, bevel=2.2, seg=2)
    zb = z + 34 + 9
    for sx in (-1, 1):
        put_box('hull_dark', (0.8, 48, 6.2), (sx * 46.4, 250, zb), )
        for k in range(7):
            put_box('win_cool' if k % 2 else 'win_warm', (1.4, 5.8, 4.0), (sx * 46.75, 230 + k * 6.8, zb))
    put_box('hull_dark', (76, 0.8, 6.2), (0, 215.6, zb), )
    for k in range(8):
        put_box('win_cool' if k % 3 else 'win_warm', (7.0, 1.4, 4.0), (-31.5 + k * 9, 215.2, zb))
    put_box('hull_plates', (78, 56, 4), (0, 250, z + 66 + 2), bevel=1.4)
    # third tier: bridge head
    tier3 = [(-30, 228), (30, 228), (36, 236), (36, 266), (28, 274), (-28, 274), (-36, 266), (-36, 236)]
    put_prism('hull_grimy', tier3, 24, axis='z', at=z + 70 + 12, bevel=2.0, seg=2)
    zb3 = z + 70 + 8
    for sx in (-1, 1):
        put_box('hull_dark', (0.8, 30, 5.4), (sx * 36.4, 252, zb3), )
        for k in range(5):
            put_box('win_cool', (1.4, 5.0, 3.6), (sx * 36.75, 240 + k * 5.6, zb3))
    put_box('hull_dark', (60, 0.8, 5.4), (0, 227.6, zb3), )
    for k in range(7):
        put_box('win_cool', (6.4, 1.4, 3.6), (-22.5 + k * 7.5, 227.2, zb3))
    put_box('hull_plates', (64, 44, 4), (0, 251, z + 94 + 2), bevel=1.4)
    # roof clutter on the bridge
    put_box('hull_dark', (16, 12, 7), (-14, 246, z + 101), bevel=1.0)
    put_box('hull_dark', (10, 8, 5), (16, 258, z + 100), bevel=1.0)
    put_cyl('hull_dark', (22, 240, z + 96), (22, 240, z + 150), 2.0, 1.3, seg=8)
    for zz in (z + 112, z + 130):
        put_cyl('hull_dark', (15, 240, zz), (29, 240, zz), 1.0, seg=6)
    put_sphere('beacon_red', 3.0, (22, 240, z + 152), seg=10, rings=6)
    put_cyl('hull_dark', (-24, 258, z + 96), (-24, 258, z + 128), 1.6, 1.1, seg=8)
    put_sphere('beacon_red', 2.3, (-24, 258, z + 130), seg=10, rings=6)
    # dishes on the tower (mast + cone + feed)
    put_cyl('hull_dark', (24, 256, z + 96), (24, 256, z + 120), 2.0, seg=8)
    put_cyl('hull_light', (24, 256, z + 114), (0, 240, z + 142), 3.2, 21.0, seg=22)
    put_cyl('hull_dark', (0, 240, z + 142), (-6, 234, z + 154), 0.9, 0.5, seg=6)
    put_cyl('hull_dark', (100, 258, z + 14), (100, 258, z + 38), 2.2, seg=8)
    put_cyl('hull_light', (100, 258, z + 32), (118, 270, z + 56), 2.4, 15.0, seg=18)
    put_cyl('hull_dark', (118, 270, z + 56), (124, 274, z + 63), 0.8, 0.4, seg=6)
    # plant blocks beside the tower
    put_box('hull_plates', (44, 62, 12), (-100, 232, z + 6), bevel=2.0)
    put_box('hull_dark', (34, 50, 3), (-100, 232, z + 13.4))
    for k in range(4):
        put_box('trim', (28, 3.4, 1.6), (-100, 214 + k * 12, z + 15.2))
    put_box('hull_plates', (48, 54, 14), (100, 240, z + 7), bevel=2.0)
    put_box('hull_dark', (40, 46, 3), (100, 240, z + 15.2))
    for k in range(4):
        put_box('trim', (38, 3.4, 1.6), (100, 224 + k * 11, z + 17.2))
    # roof radiators (slatted) on the rear corners
    for sx in (-1, 1):
        for k in range(4):
            yy = 150 + k * 15
            put_box('hull_dark', (34, 3.2, 26), (sx * (112 + k * 3), yy, z + 14), bevel=0.8)
            for j in range(5):
                put_box('trim', (30, 1.0, 2.6), (sx * (112 + k * 3), yy - 2.4, z + 5 + j * 4.6))

    # ---- Roof pipes + cable trays ------------------------------------------
    for sx in (-1, 1):
        put_cyl('pipe', (sx * 84, 106, z + 2.6), (sx * 84, 210, z + 2.6), 3.2, seg=10)
        for yy in range(118, 210, 24):
            put_box('hull_dark', (11, 3.4, 8), (sx * 84, yy, z + 2.4), )
        put_box('hull_dark', (5.0, 138, 2.6), (sx * 64, 158, z + 1.8), )

    # ---- Greebles: roof clutter ---------------------------------------------
    greeble_roof((0, 150, z), (44, 26, 0), 14, seed=3, size=(5, 11), height=(2, 6))
    greeble_roof((-128, 160, z), (16, 18, 0), 8, seed=5, size=(4, 10), height=(2, 5))
    greeble_roof((128, 160, z), (16, 18, 0), 8, seed=7, size=(4, 10), height=(2, 5))
    # stays on the roof deck (y <= 190): the deck plates end at y = 190, so a
    # greeble beyond that would float 1.6 u above the bare block roof.
    greeble_roof((0, 178, z), (40, 10, 0), 8, seed=9, size=(5, 9), height=(2, 5))
    greeble_roof((-40, 24, z), (14, 28, 0), 6, seed=11, size=(4, 8), height=(2, 4))
    greeble_roof((40, 24, z), (14, 28, 0), 6, seed=13, size=(4, 8), height=(2, 4))

    # ---- Running-light strips along the roof edges --------------------------
    for sx in (-1, 1):
        for i in range(16):
            yy = 6 + i * 19.0
            put_box(rl(i + (0 if sx > 0 else 4)), (3.2, 5.4, 1.5), (sx * 158, yy, ztop + 0.9))
            put_box('hull_dark', (4.8, 7.0, 1.6), (sx * 158, yy, ztop + 0.3), )


# ===========================================================================
# 4. REAR CARGO PODS (flanks of the rear block)
# ===========================================================================
def build_cargo_pods():
    for sx in (-1, 1):
        cx = sx * 193
        put_box('hull_plates', (56, 158, 100), (cx, 230, 0), bevel=4.0)
        for yy in (158, 202, 250, 302):
            put_box('hull_dark', (62, 8, 108), (cx, yy, 0), bevel=1.6)
        put_box('hull_grimy', (34, 156, 22), (cx, 230, 60), bevel=2.0)
        # outer face: window band + mullions, hazard, sign, vents
        xo = cx + sx * 28.4
        put_box('hull_dark', (1.8, 128, 15), (xo, 230, 8), )
        for side in (-1, 1):
            yy0 = 230 + side * 33
            put_box('win_warm' if sx * side > 0 else 'win_cool', (1.2, 52, 10), (xo + sx * 1.2, yy0, 8))
        for k in range(12):
            # 15.4 tall: top/bottom faces stand 0.2 u proud of the frame band
            put_box('hull_dark', (1.8, 2.2, 15.4), (xo + sx * 1.6, 174 + k * 10.4, 8))
        put_box('hazard', (1.6, 136, 9), (xo + sx * 0.8, 230, 46))
        put_box('hazard', (1.6, 136, 9), (xo + sx * 0.8, 230, -44))
        put_sign(11, 32, 16, (xo + sx * 1.4, 180, -22), yaw=sx * math.pi / 2)
        vent_side(sx, 280, -22, 16, 26, xo + sx * 0.9)
        # running lights along the top edge + end beacons
        for i in range(9):
            yy = 170 + i * 15.0
            put_box('hull_dark', (3.8, 6.6, 1.0), (cx + sx * 20, yy, 50.2))
            put_box(rl(i + 3 + (0 if sx > 0 else 2)), (2.4, 5.0, 1.4),
                    (cx + sx * 20, yy, 50.75))
        _beacon_side((cx + sx * 12, 310, 56), r=2.4, axis='y', back=1.0)
        # pod pipes: on the pod roof so they stay visible
        for px_off, r in ((8.0, 2.4), (-8.0, 2.0)):
            pxx = cx + px_off
            # start inside the pod rib (y 154..162) and roof block (y 152..308):
            # the end cap is hidden instead of lying flush and coplanar on the
            # block's front face (152) or the rib's front face (154).
            put_cyl('pipe', (pxx, 155.0, 51.0), (pxx, 310, 51.0), r, seg=8)
            for yy in (164, 214, 264, 300):
                put_box('hull_dark', (r * 3.0, 3.2, 2.4), (pxx, yy, 51.2))
