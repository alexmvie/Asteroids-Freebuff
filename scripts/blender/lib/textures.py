"""textures.py — procedurally generated albedo / nebula maps (numpy).

All maps are written as display-space (sRGB-encoded) RGB values into Blender
images tagged 'sRGB', so what the renderer samples is what the arrays show.
Nothing here needs an external image file; images are packed into the .blend
and embedded into the GLB.
"""

import math
import bpy
import numpy as np


# ---------------------------------------------------------------------------
# Image IO
# ---------------------------------------------------------------------------
def make_image(name, rgb, colorspace='sRGB'):
    h, w = rgb.shape[:2]
    rgba = np.ones((h, w, 4), np.float32)
    if rgb.shape[2] == 4:
        rgba[:, :, :] = np.clip(rgb, 0.0, 1.0)
    else:
        rgba[:, :, :3] = np.clip(rgb, 0.0, 1.0)
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    # Order matters: assigning the colour space AFTER writing the buffer makes
    # Blender re-init the image and silently zeroes every pixel (found by
    # exporting a black nebula). Set it first, then write, then pack.
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


# ---------------------------------------------------------------------------
# Tiny signal helpers
# ---------------------------------------------------------------------------
def _blur1(a, r, axis):
    if r <= 0:
        return a
    pad = [(r, r) if i == axis else (0, 0) for i in range(a.ndim)]
    p = np.pad(a, pad, mode='edge')
    c = np.cumsum(p, axis=axis, dtype=np.float32)
    z_shape = list(c.shape)
    z_shape[axis] = 1
    c = np.concatenate([np.zeros(z_shape, np.float32), c], axis=axis)
    n = a.shape[axis]
    hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
    lo = np.take(c, np.arange(0, n), axis=axis)
    return (hi - lo) / float(2 * r + 1)


def blur(a, r, passes=2):
    for _ in range(passes):
        for axis in range(a.ndim):
            a = _blur1(a, r, axis)
    return a


def noise_field(h, w, cell, rng):
    gh = max(2, int(math.ceil(h / cell)))
    gw = max(2, int(math.ceil(w / cell)))
    grid = rng.random((gh, gw), dtype=np.float32)
    up = np.repeat(np.repeat(grid, cell, axis=0), cell, axis=1)[:h, :w]
    return blur(up, max(2, cell // 2), passes=2)


def _tint(hex_color):
    h = hex_color.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], np.float32)


# ---------------------------------------------------------------------------
# Hull panel map
# ---------------------------------------------------------------------------
def panel_texture(path_name, base_hex, seed=1, size=1024, dark=0.45,
                  accent_hex=None, streaks=0.5, plates=150):
    rng = np.random.default_rng(seed)
    img = np.ones((size, size, 3), np.float32) * _tint(base_hex)

    # Big plate blocks with a slightly different reflectivity.
    for _ in range(plates):
        w = int(rng.integers(size // 24, size // 4))
        h = int(rng.integers(size // 32, size // 6))
        x = int(rng.integers(0, size - w))
        y = int(rng.integers(0, size - h))
        shade = float(1.0 + (rng.random() - 0.5) * 0.10)
        img[y:y + h, x:x + w] *= shade

    # Panel seams: random long horizontal + vertical strips.
    for _ in range(46):
        if rng.random() < 0.5:
            y = int(rng.integers(0, size))
            t = int(rng.integers(1, 3))
            img[y:y + t, :] *= 1.0 - dark * 0.45
        else:
            x = int(rng.integers(0, size))
            t = int(rng.integers(1, 3))
            img[:, x:x + t] *= 1.0 - dark * 0.45

    # Tile seams: irregular plate spacing, faint. A uniform grid read as
    # graph paper on the white fighter hull.
    gx = 0
    while gx < size:
        img[:, gx:gx + 1] *= 1.0 - dark * 0.14
        gx += int(rng.integers(size // 14, size // 5))
    gy = 0
    while gy < size:
        img[gy:gy + 1, :] *= 1.0 - dark * 0.14
        gy += int(rng.integers(size // 12, size // 4))

    # Rivets.
    for _ in range(400):
        x = int(rng.integers(2, size - 2))
        y = int(rng.integers(2, size - 2))
        img[y:y + 1, x:x + 1] *= 1.0 - dark * 0.35

    # Streaks of grime running "down" the hull.
    for _ in range(int(40 * streaks)):
        x = int(rng.integers(0, size))
        w = int(rng.integers(2, 9))
        strength = float(rng.random() * 0.25)
        column = np.linspace(1.0, 1.0 - strength, size, dtype=np.float32)
        img[:, x:x + w] *= column[:, None, None]

    # Faint accent trim patches.
    if accent_hex:
        acc = _tint(accent_hex)
        for _ in range(18):
            w = int(rng.integers(size // 30, size // 10))
            h = int(rng.integers(3, 10))
            x = int(rng.integers(0, size - w))
            y = int(rng.integers(0, size - h))
            img[y:y + h, x:x + w] = img[y:y + h, x:x + w] * 0.35 + acc * 0.65

    img += rng.normal(0.0, 0.018, (size, size, 3)).astype(np.float32)
    return make_image(path_name, np.clip(img, 0, 1))


# ---------------------------------------------------------------------------
# Rock / regolith map
# ---------------------------------------------------------------------------
def rock_texture(name, base_hex='#6d4d36', seed=3, size=1024):
    rng = np.random.default_rng(seed)
    base = _tint(base_hex)
    fine = noise_field(size, size, 6, rng)
    mid = noise_field(size, size, 42, rng)
    coarse = noise_field(size, size, 160, rng)
    mix = (fine * 0.35 + mid * 0.4 + coarse * 0.25)
    mix = (mix - mix.min()) / (mix.max() - mix.min() + 1e-6)
    img = base[None, None, :] * (0.45 + 1.30 * mix[:, :, None])

    # Dark crevices, broad dust bands and thin red-brown strata. The first
    # pass used per-pixel rust noise, which came out looking like camouflage.
    crev = np.clip((0.50 - mid) * 9.0, 0, 1)
    img *= (1.0 - 0.45 * crev[:, :, None])
    broad = noise_field(size, size, 120, rng)
    broad = (broad - broad.mean()) / (broad.std() + 1e-6)
    img *= (0.92 + 0.16 * np.tanh(broad * 0.8))[:, :, None]
    strata = 0.5 + 0.5 * np.sin((np.mgrid[0:size, 0:size][0].astype(np.float32)
                                 / size * 34.0) + mid * 7.0)
    strata = np.clip((strata - 0.78) * 2.4, 0, 1)
    img = img * (1.0 - strata[:, :, None] * 0.10) + np.array([0.34, 0.19, 0.12]) * strata[:, :, None] * 0.10

    # Small craters (bright rim, dark pit).
    for _ in range(220):
        cx = int(rng.integers(0, size))
        cy = int(rng.integers(0, size))
        r = int(rng.integers(3, 22))
        yy, xx = np.ogrid[-r:r + 1, -r:r + 1]
        d = np.sqrt(xx * xx + yy * yy) / max(1, r)
        patch = img[max(0, cy - r):cy + r + 1, max(0, cx - r):cx + r + 1]
        mask = d[:patch.shape[0], :patch.shape[1]]
        patch *= (0.65 + 0.5 * np.clip(mask - 0.75, 0, 0.3))[:, :, None]
        patch *= (1.0 - 0.35 * np.clip(1.0 - mask * 2.2, 0, 1))[:, :, None]

    # Warm dust tint: under the cool fill light the rocks looked grey-green.
    img *= np.array([1.12, 0.93, 0.78], np.float32)[None, None, :]
    img += rng.normal(0.0, 0.02, (size, size, 3)).astype(np.float32)
    return make_image(name, np.clip(img, 0, 1))


# ---------------------------------------------------------------------------
# Planet map
# ---------------------------------------------------------------------------
def planet_texture(name, size_w=1024, size_h=512, seed=11):
    rng = np.random.default_rng(seed)
    h, w = size_h, size_w
    img = np.zeros((h, w, 3), np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    v = yy / h
    u = xx / w
    land = noise_field(h, w, 46, rng)
    land = (land - land.min()) / (land.max() - land.min() + 1e-6)
    sea = np.array([0.10, 0.20, 0.30], np.float32)
    shallow = np.array([0.17, 0.36, 0.47], np.float32)
    ground = np.array([0.30, 0.31, 0.27], np.float32)
    img += sea[None, None, :]
    water_mask = np.clip((0.55 - land) * 4.0, 0, 1)
    img = img * (1 - water_mask[:, :, None]) + shallow * water_mask[:, :, None]
    land_mask = np.clip((land - 0.55) * 3.0, 0, 1)
    img = img * (1 - land_mask[:, :, None]) + ground * land_mask[:, :, None]
    # Cloud bands.
    clouds = noise_field(h, w, 28, rng)
    clouds = np.clip((clouds - 0.58) * 4.5, 0, 1) * (0.35 + 0.65 * (1 - abs(v - 0.5) * 1.6))
    img = img * (1 - clouds[:, :, None] * 0.7) + np.array([0.82, 0.87, 0.92]) * clouds[:, :, None] * 0.7
    # Ice caps.
    cap = np.clip((abs(v - 0.5) - 0.40) * 9.0, 0, 1)
    img = img * (1 - cap[:, :, None]) + np.array([0.83, 0.90, 0.96]) * cap[:, :, None]
    # Terminator shading is light, not paint.
    img *= (0.85 + 0.15 * np.cos((u - 0.5) * math.pi * 2) ** 2)[:, :, None]
    return make_image(name, np.clip(img, 0, 1))


# ---------------------------------------------------------------------------
# Nebula sky (equirect: 2:1)
# ---------------------------------------------------------------------------
def nebula_texture(name, width=3072, height=1536, seed=23):
    rng = np.random.default_rng(seed)
    h, w = height, width
    img = np.zeros((h, w, 3), np.float32) + np.array([0.008, 0.010, 0.028])
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    v = yy / h
    u = xx / w

    layers = [
        (140, np.array([0.05, 0.09, 0.20]), 1.0),
        (54, np.array([0.10, 0.04, 0.16]), 0.7),
        (18, np.array([0.02, 0.05, 0.10]), 0.35),
    ]
    for cell, tint, amp in layers:
        f = noise_field(h, w, cell, rng)
        f = (f - f.mean()) / (f.std() + 1e-6)
        f = np.clip(f * 0.55 + 0.48, 0, 1) ** 2.2
        img += f[:, :, None] * tint * amp

    # Milky-way style band across the lower third.
    band = np.exp(-((v - (0.62 + 0.10 * np.sin(u * 6.2))) ** 2) / 0.0025)
    grain = noise_field(h, w, 10, rng)
    img += band[:, :, None] * (0.35 + 0.65 * grain[:, :, None]) * np.array([0.05, 0.07, 0.13])

    # Red glow around the battle-star (upper left of the frame).
    red = np.exp(-(((u - 0.20) ** 2) / 0.012 + ((v - 0.16) ** 2) / 0.008))
    img += red[:, :, None] * np.array([0.50, 0.045, 0.03])
    red2 = np.exp(-(((u - 0.44) ** 2) / 0.020 + ((v - 0.64) ** 2) / 0.012))
    img += red2[:, :, None] * np.array([0.12, 0.018, 0.012])

    # Stars. Small on purpose: the sky sphere maps 360 degrees onto the
    # texture, so a 6 px sprite becomes a 20 px blob in a 60 degree frame.
    for _ in range(5200):
        x = int(rng.integers(0, w))
        y = int(rng.integers(0, h))
        bright = float(rng.random() ** 3.0)
        if bright < 0.02:
            continue
        sigma = 0.45 + float(rng.random()) * 0.65
        color = np.array([1.0, 0.98, 0.95])
        pick = rng.random()
        if pick < 0.18:
            color = np.array([0.72, 0.84, 1.0])
        elif pick < 0.30:
            color = np.array([1.0, 0.82, 0.64])
        rad = int(max(1, min(3, sigma * 2.4)))
        y0, y1 = max(0, y - rad), min(h, y + rad + 1)
        x0, x1 = max(0, x - rad), min(w, x + rad + 1)
        gy, gx = np.ogrid[-rad:rad + 1, -rad:rad + 1]
        g = np.exp(-(gx * gx + gy * gy) / (2 * sigma * sigma))
        g = g[:y1 - y0, :x1 - x0]
        img[y0:y1, x0:x1] += g[:, :, None] * color * (0.15 + bright * 1.4)

    # The sky is a light source, not an albedo: lift it so the nebula reads in
    # the render (the first pass at 1x was almost pure black).
    return make_image(name, np.clip(img * 1.4, 0, 1))


# ---------------------------------------------------------------------------
# Radial glow (used for the red giant + billboard corona)
# ---------------------------------------------------------------------------
def glow_texture(name, size=512, inner=(1.0, 0.98, 0.9), outer=(0.6, 0.03, 0.02)):
    h = w = size
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.sqrt((xx - w / 2) ** 2 + (yy - h / 2) ** 2) / (w / 2)
    core = np.exp(-(d / 0.16) ** 2)
    halo = np.exp(-(d / 0.55) ** 2)
    fall = np.exp(-(d / 0.95) ** 4)
    inner_c = np.array(inner, np.float32)
    outer_c = np.array(outer, np.float32)
    rgb = outer_c[None, None, :] * halo[:, :, None] * 1.2
    rgb = rgb * (1 - core[:, :, None]) + inner_c * core[:, :, None]
    rgb += outer_c * fall[:, :, None] * 0.6
    alpha = np.clip(halo * 1.1 + core, 0, 1) * (d < 0.99)
    rgba = np.concatenate([np.clip(rgb, 0, 1), alpha[:, :, None]], axis=2)
    return make_image(name, rgba)
