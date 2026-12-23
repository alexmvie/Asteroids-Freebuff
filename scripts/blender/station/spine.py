"""spine.py — spine from the hangar block to the tail: neck, open truss,
cargo band with pods and tanks, static hub sleeve with service arms, tank
farm, reactor drum with radiator fins, tail cone, engine bells and mast."""

import math

from .kit import put_box, put_cyl, put_sign, put_sphere, put_torus, rl

RING_PLANE = 660.0


def rad(a, r, y, s=0.0):
    """World point at angle a, radius r, height y, tangential offset s."""
    return (r * math.cos(a) - s * math.sin(a), y, r * math.sin(a) + s * math.cos(a))


# ===========================================================================
def _neck():
    put_cyl('hull_grimy', (0, 308, 0), (0, 432, 0), 58, seg=24)
    for k, yy in enumerate((318, 342, 366, 390, 414)):
        key = 'hull_dark' if k % 2 else 'hull_plates'
        put_cyl(key, (0, yy - 3.4, 0), (0, yy + 3.4, 0), 68, seg=24)
        for j in range(12):
            a = math.radians(j * 30 + k * 15)
            put_box('hull_dark', (5.0, 7.4, 5.0), rad(a, 70.5, yy), rot=(0, -a, 0), )
    for k in range(12):
        a = math.radians(k * 30 + 15)
        put_box('hull_dark', (9, 92, 7), rad(a, 62, 374), rot=(0, -a, 0), bevel=1.0)
        if k % 2 == 0:
            put_box('hazard', (2.0, 10, 6), rad(a, 67.4, 374), rot=(0, -a, 0))
    for k in range(6):
        a = math.radians(k * 60)
        put_cyl('pipe', rad(a, 66, 318), rad(a, 66, 430), 2.6, seg=8)
        for yy in (336, 380, 422):
            put_box('hull_dark', (8, 3, 8), rad(a, 66, yy), rot=(0, -a, 0), )
    # end collar + hazard blocks
    put_cyl('hull_plates', (0, 424, 0), (0, 436, 0), 76, seg=24)
    for k in range(8):
        a = math.radians(k * 45 + 22.5)
        put_box('hazard', (2.2, 9, 12), rad(a, 76.5, 430), rot=(0, -a, 0))
    put_sign(7, 30, 13.5, rad(math.radians(-90), 68.4, 374), yaw=-math.pi / 2)


# ===========================================================================
def _truss():
    put_cyl('hull_grimy', (0, 432, 0), (0, 522, 0), 24, seg=18)
    for yy in (436, 470, 504, 520):
        put_cyl('hull_plates', (0, yy - 3.0, 0), (0, yy + 3.0, 0), 30, seg=18)
    for k in range(6):
        a = math.radians(k * 60 + 30)
        put_cyl('hull_light', rad(a, 56, 434), rad(a, 56, 520), 4.4, seg=10)
        for yy in (434, 520):
            put_sphere('hull_dark', 6.2, rad(a, 56, yy), seg=12, rings=8)
    stations = (444, 468, 492, 516)
    for i, yy in enumerate(stations):
        put_torus('hull_dark', 56, 2.0, (0, yy, 0), rot=(math.pi / 2, 0, 0), seg=(40, 6))
        put_torus('hull_dark', 25, 1.6, (0, yy, 0), rot=(math.pi / 2, 0, 0), seg=(24, 6))
        if i < len(stations) - 1:
            y2 = stations[i + 1]
            for k in range(6):
                a0 = math.radians(k * 60 + 30)
                a1 = math.radians((k + 1) * 60 + 30)
                put_cyl('hull_dark', rad(a0, 56, yy), rad(a1, 56, y2), 1.5, seg=6)
                put_cyl('hull_dark', rad(a0, 25, yy), rad(a1, 56, y2), 1.2, seg=6)
    # cool strip lights along the core
    for k in range(4):
        a = math.radians(k * 90 + 45)
        put_box('em_cool', (1.4, 6, 9), rad(a, 24.5, 452 + k * 16), rot=(0, -a, 0))


# ===========================================================================
def _cargo_band():
    put_cyl('hull_plates', (0, 520, 0), (0, 642, 0), 74, seg=28)
    for yy in (524, 638):
        put_cyl('hull_grimy', (0, yy - 5, 0), (0, yy + 5, 0), 85, seg=28)
    for k in range(6):
        a = math.radians(k * 60)
        cx, cz = math.cos(a), math.sin(a)
        # cargo pod with end collars
        put_cyl('hull_light', (cx * 97, 540, cz * 97), (cx * 97, 622, cz * 97), 20, seg=20)
        for yy in (540, 622):
            put_cyl('hull_dark', (cx * 97, yy - 4, cz * 97), (cx * 97, yy + 4, cz * 97), 22, seg=20)
        put_box('hazard', (1.6, 56, 9), rad(a, 117.0, 581), rot=(0, -a, 0))
        put_box('hull_dark', (22, 7, 16), rad(a, 82, 556), rot=(0, -a, 0), bevel=1.0)
        put_box('hull_dark', (22, 7, 16), rad(a, 82, 606), rot=(0, -a, 0), bevel=1.0)
        put_cyl('pipe', rad(a, 97, 528, 23.8), rad(a, 97, 634, 23.8), 2.0, seg=8)
        put_box(rl(k + 1), (2.0, 40, 2.0), rad(a, 116.6, 581, 14), rot=(0, -a, 0))
        # small tank between the pods
        a2 = math.radians(k * 60 + 30)
        c2x, c2z = math.cos(a2), math.sin(a2)
        put_sphere('hull_light', 17, (c2x * 97, 581, c2z * 97), seg=20, rings=12)
        put_cyl('hull_dark', (c2x * 97, 577, c2z * 97), (c2x * 97, 585, c2z * 97), 18.4, seg=20)
        put_cyl('pipe', (c2x * 78, 581, c2z * 78), (c2x * 98, 581, c2z * 98), 2.2, seg=8)
        put_cyl('pipe', (c2x * 97, 581, c2z * 97), (c2x * 97, 650, c2z * 97), 2.2, seg=8)
        # window column on the core
        for row in range(6):
            put_box('win_warm' if (row + k) % 3 else 'win_cool', (1.3, 5.0, 3.0),
                    rad(a2, 74.4, 545 + row * 13.0), rot=(0, -a2, 0))


# ===========================================================================
def _hub_sleeve():
    put_cyl('hull_grimy', (0, 630, 0), (0, 774, 0), 42, seg=22)
    for yy in (646, 674):
        put_cyl('hull_plates', (0, yy - 5, 0), (0, yy + 5, 0), 60, seg=24)
        for k in range(16):
            a = math.radians(k * 22.5)
            put_box('hull_dark', (6, 11, 6), rad(a, 61.5, yy), rot=(0, -a, 0), bevel=0.8)
    # static service arms reaching into the ring gap (clear of the spokes)
    for k in range(6):
        a = math.radians(k * 60 + 45)
        put_box('hull_plates', (62, 9, 12), rad(a, 132, RING_PLANE), rot=(0, -a, 0), bevel=1.2)
        put_box('hull_dark', (14, 19, 22), rad(a, 165, RING_PLANE), rot=(0, -a, 0), bevel=1.2)
        put_box('hazard', (2.2, 20, 23), rad(a, 172.4, RING_PLANE), rot=(0, -a, 0))
        put_sphere('beacon_red', 2.4, rad(a, 176.0, RING_PLANE), seg=10, rings=6)
        put_box(rl(k + 1), (16, 2.0, 2.4), rad(a, 130, RING_PLANE - 5.6), rot=(0, -a, 0))
        put_cyl('pipe', rad(a, 58, RING_PLANE - 12), rad(a, 120, RING_PLANE - 3), 2.2, seg=8)
    for k in range(4):
        a = math.radians(k * 90 + 90)
        put_box('win_cool', (2.0, 8, 3.0), rad(a, 42.6, 690), rot=(0, -a, 0))


# ===========================================================================
def _tank_farm():
    put_cyl('hull_grimy', (0, 772, 0), (0, 884, 0), 50, seg=22)
    for yy in (780, 876):
        put_cyl('hull_plates', (0, yy - 4, 0), (0, yy + 4, 0), 60, seg=22)
    for sx in (-1, 1):
        put_sphere('hull_light', 41, (sx * 76, 822, 0), seg=26, rings=14)
        put_cyl('hull_dark', (sx * 76, 818, 0), (sx * 76, 826, 0), 43.4, seg=26)
        put_box('hull_dark', (36, 18, 24), (sx * 40, 822, 0), bevel=1.5)
        for yy in (802, 842):
            for zz in (-22, 22):
                put_cyl('hull_dark', (sx * 76, yy, zz), (sx * 42, yy, zz * 0.45), 2.6, seg=8)
        put_cyl('pipe', (sx * 76, 822, 0), (sx * 76, 888, 0), 4.6, seg=10)
        put_box('hazard', (2.0, 12, 26), (sx * 117.6, 822, 0))
        # pendant tanks on the core
        put_cyl('hull_light', (sx * 56, 850, 44), (sx * 56, 902, 44), 13, seg=16)
        for yy in (850, 902):
            put_cyl('hull_dark', (sx * 56, yy - 2.4, 44), (sx * 56, yy + 2.4, 44), 14.4, seg=16)
        th = math.atan2(44, 56)
        for yy in (862, 890):
            put_cyl('pipe', (sx * 50 * math.cos(th), yy, 50 * math.sin(th)), (sx * 55, yy, 43.4), 2.2, seg=8)
    # core windows + pipe coils
    for k in range(3):
        a = math.radians(k * 120 + 60)
        for row in range(3):
            put_box('win_warm', (1.3, 4.6, 2.8), rad(a, 50.4, 800 + row * 14), rot=(0, -a, 0))
    # Pipe coils around the core (built once - not duplicated per angle).
    for j in range(3):
        put_torus('pipe', 53, 1.5, (0, 792 + j * 6, 0), rot=(math.pi / 2, 0, 0), seg=(28, 6))


# ===========================================================================
def _reactor():
    put_cyl('hull_grimy', (0, 884, 0), (0, 1014, 0), 96, seg=32)
    for k, yy in enumerate((892, 922, 952, 982, 1008)):
        key = 'hull_plates' if k % 2 == 0 else 'hull_dark'
        put_cyl(key, (0, yy - 4, 0), (0, yy + 4, 0), 104, seg=32)
    # glowing slits + hazard band
    for k in range(12):
        a = math.radians(k * 30 + 15)
        key = 'em_warm' if k % 2 else 'em_cool'
        put_box(key, (1.5, 8, 18), rad(a, 96.6, 967), rot=(0, -a, 0))
    for k in range(8):
        a = math.radians(k * 45)
        # odd k = 45, 135, 225, 315: the radiator root fairings cover the drum
        # there. On the four free angles the bands sit proud on the 104 u
        # collars (105.7 -> 0.95 u clear); at 108.9 their side faces were
        # coplanar with the fairing flanks and the rest floated 4 u out.
        if k % 2 == 0:
            put_box('hazard', (1.5, 6, 24), rad(a, 105.7, 892), rot=(0, -a, 0))
            put_box('hazard', (1.5, 6, 24), rad(a, 105.7, 1008), rot=(0, -a, 0))

    # 4 radiator fin arrays
    for k in range(4):
        a = math.radians(45 + k * 90)
        # root fairing + backing plate
        put_box('hull_plates', (26, 168, 24), rad(a, 108, 964), rot=(0, -a, 0), bevel=1.6)
        put_box('hull_dark', (168, 152, 3.0), rad(a, 188, 964), rot=(0, -a, 0), bevel=1.0)
        for yy in (886, 1042):
            put_box('hull_plates', (176, 8, 10), rad(a, 188, yy), rot=(0, -a, 0), bevel=1.2)
        put_box('hull_plates', (10, 160, 12), rad(a, 274, 964), rot=(0, -a, 0), bevel=1.2)
        put_box('hazard', (2.4, 150, 6.4), rad(a, 280.4, 964), rot=(0, -a, 0))
        # coolant pipes on both faces
        for j in range(6):
            r = 120.0 + j * 29.0
            for side in (-1, 1):
                put_cyl('hull_light', rad(a, r, 892, side * 2.6), rad(a, r, 1036, side * 2.6),
                        1.9, seg=6)
        # mount struts
        for yy in (900, 1028):
            put_cyl('hull_dark', rad(a, 96, yy), rad(a, 112, yy), 4.0, seg=8)
        # position lights: green at the outer top corner, red at the outer bottom corner
        put_sphere('pos_green', 3.2, rad(a, 280, 1048), seg=10, rings=6)
        put_sphere('beacon_red', 2.8, rad(a, 280, 880), seg=10, rings=6)


# ===========================================================================
def _tail():
    put_cyl('hull_grimy', (0, 1010, 0), (0, 1084, 0), 95, 70, seg=28)
    put_cyl('hull_grimy', (0, 1084, 0), (0, 1142, 0), 68, 34, seg=28)
    for k, (yy, r) in enumerate(((1018, 101), (1050, 87), (1086, 67), (1118, 45), (1138, 31))):
        key = 'hull_plates' if k % 2 == 0 else 'hull_dark'
        put_cyl(key, (0, yy - 3.4, 0), (0, yy + 3.4, 0), r, seg=28)
    # engine bells (3)
    for k in range(3):
        a = math.radians(k * 120 + 30)
        cx, cz = math.cos(a) * 36, math.sin(a) * 36
        put_sphere('hull_dark', 12, (cx * 0.72, 1132, cz * 0.72), seg=14, rings=8)
        # Outlet radius 30: centres sit 62.3 u apart, so the three bells (and
        # their outlet caps at y = 1178) stay clear of each other.
        put_cyl('hull_plates', (cx, 1132, cz), (cx, 1158, cz), 15.0, 23.0, seg=22)
        put_cyl('hull_dark', (cx, 1156, cz), (cx, 1178, cz), 23.0, 30.0, seg=22)
        put_torus('hull_dark', 24.5, 1.7, (cx, 1158, cz), rot=(math.pi / 2, 0, 0), seg=(26, 6))
        put_torus('hull_dark', 28.4, 1.7, (cx, 1170, cz), rot=(math.pi / 2, 0, 0), seg=(26, 6))
        put_cyl('hull_dark', (cx, 1175, cz), (cx, 1179, cz), 26.5, seg=22, smooth=False)
        put_cyl('em_warm', (cx, 1176.5, cz), (cx, 1180, cz), 21.0, seg=22, smooth=False)
        for j in range(3):
            b = math.radians(j * 120 + k * 40)
            put_box('hull_dark', (3.0, 22, 3.0),
                    (cx + math.cos(b) * 18.5, 1146, cz + math.sin(b) * 18.5), )
    # tail mast, dishes, beacons
    put_cyl('hull_dark', (0, 1136, 0), (0, 1262, 0), 2.4, 1.0, seg=8)
    put_cyl('hull_dark', (-15, 1200, 0), (15, 1200, 0), 1.0, seg=6)
    put_cyl('hull_dark', (0, 1232, -12), (0, 1232, 12), 0.9, seg=6)
    put_sphere('pos_green', 3.2, (0, 1265, 0), seg=10, rings=6)
    put_sphere('beacon_red', 2.4, (0, 1200, 16), seg=10, rings=6)
    put_sphere('beacon_red', 2.4, (0, 1200, -16), seg=10, rings=6)
    put_cyl('hull_dark', (-30, 1060, 60), (-44, 1064, 92), 2.2, seg=8)
    put_cyl('hull_light', (-44, 1064, 92), (-72, 1072, 106), 2.6, 18.0, seg=20)
    put_cyl('hull_dark', (-72, 1072, 106), (-82, 1075, 110), 0.9, 0.5, seg=6)
    put_cyl('hull_dark', (56, 1100, 40), (70, 1102, 58), 1.8, seg=8)
    put_cyl('hull_light', (70, 1102, 58), (88, 1108, 70), 2.0, 12.0, seg=16)


def build_spine():
    _neck()
    _truss()
    _cargo_band()
    _hub_sleeve()
    _tank_farm()
    _reactor()
    _tail()
