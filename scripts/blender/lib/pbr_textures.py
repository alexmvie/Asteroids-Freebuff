"""pbr_textures.py — tileable PBR texture sets for the space station.

Every set returns three Blender images:
  - albedo  (sRGB)      base colour with plate variation, rust, grime
  - normal  (Non-Color) tangent-space normal map derived from the height field
  - orm     (Non-Color) R = ambient occlusion, G = roughness, B = metallic

All maps are periodic in both axes (every blur and noise wraps), so a
world-scale box UV can tile them without visible seams. Sizes are powers
of two; noise cells divide the size exactly.
"""

import math
import numpy as np
from .textures import make_image


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _tint(hex_color):
    h = hex_color.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], np.float32)


def _blur_wrap1(a, r, axis):
    if r <= 0:
        return a
    pad = [(r, r) if i == axis else (0, 0) for i in range(a.ndim)]
    p = np.pad(a, pad, mode='wrap')
    c = np.cumsum(p, axis=axis, dtype=np.float64)
    z_shape = list(c.shape)
    z_shape[axis] = 1
    c = np.concatenate([np.zeros(z_shape, np.float64), c], axis=axis)
    n = a.shape[axis]
    hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
    lo = np.take(c, np.arange(0, n), axis=axis)
    return ((hi - lo) / float(2 * r + 1)).astype(np.float32)


def _blur_wrap(a, r, passes=2):
    for _ in range(passes):
        for axis in range(a.ndim):
            a = _blur_wrap1(a, r, axis)
    return a


def _tile_noise(size, cell, rng):
    """Periodic band-limited value noise in [0, 1]."""
    g = max(2, size // int(cell))
    grid = rng.random((g, g), dtype=np.float32)
    up = np.repeat(np.repeat(grid, int(cell), axis=0), int(cell), axis=1)
    if up.shape[0] != size:
        # Non-divisor cell: resample periodically to size.
        idx = (np.arange(size) * g // size) % g
        up = grid[np.ix_(idx, idx)]
    return np.clip(_blur_wrap(up, max(1, int(cell) // 3), passes=1), 0.0, 1.0)


def _fbm(size, cells, rng, weights=None):
    acc = np.zeros((size, size), np.float32)
    for i, cell in enumerate(cells):
        w = weights[i] if weights else 0.6 ** i
        acc += _tile_noise(size, cell, rng) * w
    lo, hi = float(acc.min()), float(acc.max())
    return (acc - lo) / max(1e-6, hi - lo)


def _smoothstep(e0, e1, x):
    t = np.clip((x - e0) / max(1e-6, (e1 - e0)), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _normal_from_height(h, strength):
    """Tangent-space normal map (OpenGL convention, +Y up) from a height
    field in [0, 1]. Row 0 is the bottom of the image (v = 0)."""
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5
    nx = -dx * strength
    ny = -dy * strength
    nz = np.ones_like(nx)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nx *= inv
    ny *= inv
    nz *= inv
    rgb = np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], axis=2)
    return np.clip(rgb, 0.0, 1.0).astype(np.float32)


def _draw_line(mask, size, x0, y0, x1, y1, width=1.0):
    """Rasterise a short line into `mask` (float, accumulates max)."""
    n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
    xs = np.linspace(x0, x1, n).astype(np.int32)
    ys = np.linspace(y0, y1, n).astype(np.int32)
    r = int(max(0, round(width * 0.5)))
    for ox in range(-r, r + 1):
        for oy in range(-r, r + 1):
            mask[(ys + oy) % size, (xs + ox) % size] = 1.0


# ---------------------------------------------------------------------------
# Hull plate set (grimy old steel / painted plates)
# ---------------------------------------------------------------------------
def pbr_hull_textures(name, size=1024, seed=1, base='#4a5058', palette=None,
                      rust=0.5, cols=8, rows=6, paint_chance=0.18,
                      scratch_count=220):
    """Weathered hull plating: irregular plates, seams, rivets, hatches,
    louvres, rust streaks, scratches, grime. Returns the three images."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    v = (yy / size)  # 0 at bottom (v=0) .. 1 at top

    base_rgb = _tint(base)
    img = np.ones((size, size, 3), np.float32) * base_rgb[None, None, :]

    cuts_x = np.sort(np.unique(np.array([
        int(((i + rng.uniform(0.2, 0.8)) / cols) * size) % size for i in range(cols)])))
    cuts_y = np.sort(np.unique(np.array([
        int(((i + rng.uniform(0.2, 0.8)) / rows) * size) % size for i in range(rows)])))

    height = np.full((size, size), 0.52, np.float32)
    seam_mask = np.zeros((size, size), np.float32)
    paint_mask = np.zeros((size, size), np.float32)
    rough = np.full((size, size), 0.60, np.float32)
    metal = np.full((size, size), 0.80, np.float32)

    pal = [_tint(c) for c in (palette or ['#7a5a33', '#6b4436', '#55606c', '#8c8068'])]

    # ---- Plates -----------------------------------------------------------
    for ix in range(len(cuts_x)):
        x0 = int(cuts_x[ix])
        x1 = int(cuts_x[(ix + 1) % len(cuts_x)])
        xs = np.arange(x0, x1 if x1 > x0 else x1 + size) % size
        for iy in range(len(cuts_y)):
            y0 = int(cuts_y[iy])
            y1 = int(cuts_y[(iy + 1) % len(cuts_y)])
            ys = np.arange(y0, y1 if y1 > y0 else y1 + size) % size
            ixg = np.ix_(ys, xs)

            shade = float(rng.uniform(0.86, 1.12))
            tone = base_rgb * shade
            # slight per-plate hue drift
            tone = tone * (1.0 + rng.normal(0.0, 0.025, 3)).astype(np.float32)
            arr = img[ixg]
            img[ixg] = arr * 0.35 + tone[None, None, :] * 0.65

            height[ixg] = float(rng.uniform(0.48, 0.56))
            rough[ixg] = float(rng.uniform(0.52, 0.70))

            if rng.random() < paint_chance:
                col = pal[int(rng.integers(0, len(pal)))]
                col = col * float(rng.uniform(0.8, 1.05))
                img[ixg] = img[ixg] * 0.25 + col[None, None, :] * 0.75
                paint_mask[ixg] = 1.0
                rough[ixg] = float(rng.uniform(0.45, 0.62))
                metal[ixg] = 0.25

            ph, pw = ys.size, xs.size
            # Inner hatch outline.
            if ph > 60 and pw > 60 and rng.random() < 0.42:
                m = int(rng.integers(14, 30))
                hx0, hx1 = m, pw - m
                hy0, hy1 = int(ph * rng.uniform(0.2, 0.4)), int(ph * rng.uniform(0.55, 0.75))
                if hx1 - hx0 > 12 and hy1 - hy0 > 12:
                    sub = img[np.ix_(ys[hy0:hy1], xs[hx0:hx1])]
                    sub *= 0.90
                    hl = np.zeros((size, size), np.float32)
                    # outline via 1-px dark frame slices
                    for yy2 in (ys[hy0], ys[hy1 - 1]):
                        img[yy2, xs[hx0:hx1]] *= 0.45
                    for xx2 in (xs[hx0], xs[hx1 - 1]):
                        img[ys[hy0:hy1], xx2] *= 0.45
                    height[ys[hy0], xs[hx0:hx1]] -= 0.06
                    height[ys[hy1 - 1], xs[hx0:hx1]] += 0.05
            # Louvres / vent grille.
            if ph > 60 and pw > 90 and rng.random() < 0.20:
                gy0 = int(ph * rng.uniform(0.2, 0.5))
                gx0 = int(pw * rng.uniform(0.15, 0.45))
                gw = min(pw - gx0 - 8, int(pw * 0.4))
                gh = min(ph - gy0 - 8, 26)
                for k in range(gy0, gy0 + gh, 4):
                    sel = xs[gx0:gx0 + gw]
                    img[ys[k], sel] *= 0.35
                    img[ys[min(ph - 1, k + 1)], sel] *= 1.28
                    height[ys[k], sel] -= 0.12
                    height[ys[min(ph - 1, k + 1)], sel] += 0.06

    # ---- Seams + rivets ----------------------------------------------------
    for cx in cuts_x:
        c = int(cx)
        img[:, [(c - 1) % size, c % size]] *= 0.42
        img[:, (c + 1) % size] *= 1.22
        img[:, (c + 2) % size] *= 0.86
        height[:, (c - 1) % size] -= 0.16
        height[:, c % size] -= 0.20
        height[:, (c + 1) % size] += 0.10
        seam_mask[:, (c - 2) % size] = 1.0
        seam_mask[:, (c - 1) % size] = 1.0
        seam_mask[:, c % size] = 1.0
        seam_mask[:, (c + 1) % size] = 1.0
        seam_mask[:, (c + 2) % size] = 1.0
        for ry in range(int(rng.integers(8, 22)), size, int(rng.integers(22, 34))):
            for off in (-5, 5):
                xr = int(c + off) % size
                img[(ry - 1) % size, xr] *= 0.55
                img[ry % size, xr] *= 0.50
                img[(ry + 1) % size, xr] *= 1.18
                height[ry % size, xr] += 0.12
                metal[ry % size, xr] = 0.9
                rough[ry % size, xr] = 0.40
    for cy in cuts_y:
        c = int(cy)
        img[[(c - 1) % size, c % size], :] *= 0.42
        img[(c + 1) % size, :] *= 1.22
        img[(c + 2) % size, :] *= 0.86
        height[(c - 1) % size, :] -= 0.16
        height[c % size, :] -= 0.20
        height[(c + 1) % size, :] += 0.10
        seam_mask[(c - 2) % size, :] = 1.0
        seam_mask[(c - 1) % size, :] = 1.0
        seam_mask[c % size, :] = 1.0
        seam_mask[(c + 1) % size, :] = 1.0
        seam_mask[(c + 2) % size, :] = 1.0
        for rx in range(int(rng.integers(8, 22)), size, int(rng.integers(22, 34))):
            for off in (-5, 5):
                yr = int(c + off) % size
                img[yr, (rx - 1) % size] *= 0.55
                img[yr, rx % size] *= 0.50
                img[yr, (rx + 1) % size] *= 1.18
                height[yr, rx % size] += 0.12
                metal[yr, rx % size] = 0.9
                rough[yr, rx % size] = 0.40

    # ---- Scratches ---------------------------------------------------------
    scratch = np.zeros((size, size), np.float32)
    for _ in range(scratch_count):
        x0 = float(rng.uniform(0, size))
        y0 = float(rng.uniform(0, size))
        ln = float(rng.uniform(size * 0.015, size * 0.09))
        ang = float(rng.uniform(-0.5, 0.5) + (math.pi if rng.random() < 0.5 else 0.0))
        _draw_line(scratch, size, x0, y0, x0 + math.cos(ang) * ln,
                   y0 + math.sin(ang) * ln, width=1.0)

    # ---- Grime + rust ------------------------------------------------------
    grime = _fbm(size, [max(8, size // 4), max(8, size // 8), max(4, size // 16),
                        max(4, size // 32), 8], rng)
    fine = _fbm(size, [16, 8, 4], rng)
    img *= (0.80 + 0.34 * grime)[:, :, None]

    # Vertical drip streaks (columns), strongest in the lower half of a tile.
    col_noise = _tile_noise(size, max(2, size // 160), rng)
    streak = np.clip((col_noise - 0.56) * 5.0, 0.0, 1.0)
    streak = _blur_wrap1(streak, 1, 0) if size < 2048 else streak
    drip_fade = (0.45 + 0.55 * (1.0 - v))  # fades toward the top of the tile
    streak = streak * drip_fade

    rust_noise = _fbm(size, [max(8, size // 4), max(8, size // 8),
                             max(4, size // 16), 8], rng)
    seam_blur = _blur_wrap(seam_mask, max(2, size // 96), passes=2)
    rust_mask = _smoothstep(0.56, 0.86, rust_noise * 0.75 + seam_blur * 0.45 + streak * 0.30)
    rust_mask = np.clip(rust_mask * (0.45 + rust * 1.25), 0.0, 1.0)
    # fine break-up so rust is speckled, not a flat fill
    rust_mask *= np.clip(0.55 + fine * 0.75, 0.0, 1.0)

    rust_a = _tint('#6e3c1e')
    rust_b = _tint('#96552c')
    rust_col = rust_a[None, None, :] * (1.0 - fine[:, :, None]) + rust_b[None, None, :] * fine[:, :, None]
    img = img * (1.0 - rust_mask[:, :, None] * 0.88) + rust_col * rust_mask[:, :, None] * 0.88

    # Scratches: bare bright metal.
    img = img * (1.0 - scratch[:, :, None] * 0.35) + np.array([0.62, 0.64, 0.66], np.float32) * scratch[:, :, None] * 0.35
    height = height - scratch * 0.05 + (grime - 0.5) * 0.05 + (fine - 0.5) * 0.04 - rust_mask * 0.05

    # ---- PBR channels ------------------------------------------------------
    rough = rough + rust_mask * 0.30 + (grime - 0.5) * 0.18 - scratch * 0.25
    rough = np.clip(rough, 0.12, 0.98)
    metal = metal * (1.0 - paint_mask * 0.7) * (1.0 - rust_mask * 0.92) + scratch * 0.3
    metal = np.clip(metal, 0.02, 1.0)
    ao = np.clip(0.72 + height * 0.38 - seam_mask * 0.10, 0.35, 1.0)
    height = np.clip(height, 0.0, 1.0)
    img = np.clip(img, 0.0, 1.0)

    albedo_img = make_image(f'{name}_albedo', img, 'sRGB')
    normal_img = make_image(f'{name}_normal', _normal_from_height(height, 5.0 * size / 256.0), 'Non-Color')
    orm = np.stack([ao, rough, metal], axis=2).astype(np.float32)
    orm_img = make_image(f'{name}_orm', orm, 'Non-Color')
    return {'albedo': albedo_img, 'normal': normal_img, 'orm': orm_img}


# ---------------------------------------------------------------------------
# Worn hazard stripe set
# ---------------------------------------------------------------------------
def pbr_hazard_textures(name='hazard', size=512, seed=41, stripes=6):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    period = (xx + yy)
    band = ((period / (size / float(stripes))) % 2.0) < 1.0
    yellow = _tint('#c9971f')
    black = _tint('#131417')
    img = np.where(band[:, :, None], yellow[None, None, :], black[None, None, :]).astype(np.float32)

    grime = _fbm(size, [size // 2, size // 4, size // 8, 8], rng)
    fine = _fbm(size, [8, 4], rng)
    scratch = np.zeros((size, size), np.float32)
    for _ in range(140):
        x0 = float(rng.uniform(0, size))
        y0 = float(rng.uniform(0, size))
        ln = float(rng.uniform(size * 0.03, size * 0.14))
        ang = float(rng.uniform(-0.8, 0.8))
        _draw_line(scratch, size, x0, y0, x0 + math.cos(ang) * ln,
                   y0 + math.sin(ang) * ln, width=1.0)

    wear = _smoothstep(0.62, 0.88, grime) * 0.75 + scratch * 0.45
    wear = np.clip(wear, 0.0, 1.0)
    steel = np.array([0.34, 0.35, 0.37], np.float32)
    img = img * (0.72 + 0.38 * grime[:, :, None])
    img = img * (1.0 - wear[:, :, None] * 0.85) + steel[None, None, :] * wear[:, :, None] * 0.85

    height = 0.5 + (fine - 0.5) * 0.08 - scratch * 0.20 - wear * 0.06 + (grime - 0.5) * 0.06
    rough = np.clip(0.55 + wear * 0.25 + (grime - 0.5) * 0.25 - scratch * 0.2, 0.2, 0.97)
    metal = np.clip(0.15 + wear * 0.55, 0.05, 1.0)
    ao = np.clip(0.78 + height * 0.3, 0.4, 1.0)

    albedo_img = make_image(f'{name}_albedo', np.clip(img, 0, 1), 'sRGB')
    normal_img = make_image(f'{name}_normal', _normal_from_height(height, 3.0 * size / 256.0), 'Non-Color')
    orm_img = make_image(f'{name}_orm', np.stack([ao, rough, metal], axis=2).astype(np.float32), 'Non-Color')
    return {'albedo': albedo_img, 'normal': normal_img, 'orm': orm_img}
