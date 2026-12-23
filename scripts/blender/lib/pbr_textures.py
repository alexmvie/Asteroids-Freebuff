"""pbr_textures.py — tileable PBR texture sets for the space station.

Every set returns three Blender images:
  - albedo  (sRGB)      base colour with plate variation, rust, grime
  - normal  (Non-Color) tangent-space normal map derived from the height field
  - orm     (Non-Color) R = ambient occlusion, G = roughness, B = metallic

All hull maps are periodic in both axes (every blur and noise wraps), so a
world-scale box UV can tile them without visible seams. The plate layout is
calm on purpose: large welded plates with small tone steps, embossed seams,
rivet rows and a few painted accent plates — not a random patchwork.

`pbr_sign_atlas` paints a 4x4 atlas of hull signs (stencilled text, hazard
panels, bay numbers) with a small bitmap font.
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
        idx = (np.arange(size) * g // size) % g
        up = grid[np.ix_(idx, idx)]
    return np.clip(_blur_wrap(up, max(1, int(cell) // 3), passes=1), 0.0, 1.0)


def _fbm(size, cells, rng, weights=None):
    acc = np.zeros((size, size), np.float32)
    for i, cell in enumerate(cells):
        w = weights[i] if weights else 0.55 ** i
        acc += _tile_noise(size, cell, rng) * w
    lo, hi = float(acc.min()), float(acc.max())
    return (acc - lo) / max(1e-6, hi - lo)


def _smoothstep(e0, e1, x):
    t = np.clip((x - e0) / max(1e-6, (e1 - e0)), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _normal_from_height(h, strength):
    """Tangent-space normal map (OpenGL convention, +Y up) from a height
    field. Row 0 is the bottom of the image (v = 0)."""
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5
    nx = -dx * strength
    ny = -dy * strength
    nz = np.ones_like(nx)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.clip(np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5,
                             nz * inv * 0.5 + 0.5], axis=2), 0.0, 1.0).astype(np.float32)


def _draw_line(mask, size, x0, y0, x1, y1, width=1.0):
    n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
    xs = np.linspace(x0, x1, n).astype(np.int32)
    ys = np.linspace(y0, y1, n).astype(np.int32)
    r = int(max(0, round(width * 0.5)))
    for ox in range(-r, r + 1):
        for oy in range(-r, r + 1):
            mask[(ys + oy) % size, (xs + ox) % size] = 1.0


def _plate_cuts(size, n, rng, jitter=0.42):
    w = rng.uniform(1.0 - jitter, 1.0 + jitter, n)
    w /= w.sum()
    cuts = np.cumsum(w) * size
    return np.unique(np.round(cuts).astype(int) % size)


def _wrap_range(a, b, size):
    return np.arange(a, b if b > a else b + size) % size


def _periodic_grime(size, rng):
    """Calm macro variation in [0.90, 1.06] — dirt clouds, not camo."""
    g = _fbm(size, [max(16, size // 2), max(8, size // 4)], rng)
    return 0.905 + 0.15 * g


# ---------------------------------------------------------------------------
# Hull plate set
# ---------------------------------------------------------------------------
def pbr_hull_textures(name, size=1024, seed=1, base='#4a5058', palette=None,
                      rust=0.45, cols=5, rows=4, paint_chance=0.10,
                      contrast=0.06, rivets=True, scratch_count=140,
                      normal_strength=7.0):
    """Weathered hull plating: big welded plates, embossed seams with rivet
    rows, raised hatches, recessed vent grilles, conduits, bolted access
    covers, chipped painted plates, stencilled service codes, rust creeping
    out of seams, oil drips and scratches.

    All pixel constants are authored for a 1024 tile and scaled with the map
    resolution, so a 2048 map shows the same layout with twice the texel
    density. Normal + AO come from the height field; the returned maps are
    {albedo, normal, orm} images (R = AO, G = roughness, B = metallic).
    """
    u = size / 1024.0

    def S(v):
        return max(1, int(round(v * u)))

    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    v = yy / size

    base_rgb = _tint(base)
    img = np.ones((size, size, 3), np.float32) * base_rgb[None, None, :]

    cuts_x = _plate_cuts(size, cols, rng)
    cuts_y = _plate_cuts(size, rows, rng)

    height = np.full((size, size), 0.50, np.float32)
    rough = np.full((size, size), 0.58, np.float32)
    metal = np.full((size, size), 0.80, np.float32)
    paint_mask = np.zeros((size, size), np.float32)

    pal = [_tint(c) for c in (palette or ['#6b5a3e', '#75664c', '#857d70', '#6b3a2a'])]

    # ---- Plates -----------------------------------------------------------
    for ix in range(len(cuts_x)):
        x0 = int(cuts_x[ix])
        x1 = int(cuts_x[(ix + 1) % len(cuts_x)])
        xs = _wrap_range(x0, x1, size)
        for iy in range(len(cuts_y)):
            y0 = int(cuts_y[iy])
            y1 = int(cuts_y[(iy + 1) % len(cuts_y)])
            ys = _wrap_range(y0, y1, size)
            ixf = np.ix_(ys, xs)

            shade = float(rng.uniform(1.0 - contrast, 1.0 + contrast))
            tone = base_rgb * shade * (1.0 + rng.normal(0.0, 0.012, 3)).astype(np.float32)
            img[ixf] = tone[None, None, :]

            h0 = float(rng.uniform(0.49, 0.53))
            height[ixf] = h0
            r0 = float(rng.uniform(0.50, 0.66))
            rough[ixf] = r0
            m0 = float(rng.uniform(0.74, 0.86))

            painted = rng.random() < paint_chance
            if painted:
                col = pal[int(rng.integers(0, len(pal)))] * float(rng.uniform(0.86, 1.02))
                img[ixf] = img[ixf] * 0.18 + col[None, None, :] * 0.82
                paint_mask[ixf] = 1.0
                rough[ixf] = float(rng.uniform(0.46, 0.60))
                m0 = 0.22
            metal[ixf] = m0

            ph, pw = ys.size, xs.size
            # Plate-local features, drawn into small views.
            sub_img = img[ixf].copy()
            sub_h = height[ixf].copy()
            sub_r = rough[ixf].copy()
            sub_m = metal[ixf].copy()

            # Raised hatch panel with a dark gap, hinge lugs and a grab bar.
            if ph > S(110) and pw > S(110) and rng.random() < 0.34:
                mw = int(pw * rng.uniform(0.18, 0.34))
                mh = int(ph * rng.uniform(0.22, 0.40))
                pad = S(14)
                sx0 = int(rng.integers(pad, pw - mw - pad))
                sy0 = int(rng.integers(pad, ph - mh - pad))
                sub_img[sy0:sy0 + mh, sx0:sx0 + mw] *= 1.07
                sub_h[sy0:sy0 + mh, sx0:sx0 + mw] = h0 + 0.06
                sub_r[sy0:sy0 + mh, sx0:sx0 + mw] *= 0.92
                for edge in (0, mh - 1):
                    sub_img[sy0 + edge, sx0:sx0 + mw] *= 0.55
                    sub_h[sy0 + edge, sx0:sx0 + mw] = h0 - 0.04
                for edge in (0, mw - 1):
                    sub_img[sy0:sy0 + mh, sx0 + edge] *= 0.55
                    sub_h[sy0:sy0 + mh, sx0 + edge] = h0 - 0.04
                # bevel highlight along the top/left lip
                if mh > S(10) and mw > S(10):
                    sub_img[sy0 + S(2), sx0 + S(2):sx0 + mw - S(2)] *= 1.16
                    sub_img[sy0 + S(2):sy0 + mh - S(2), sx0 + S(2)] *= 1.16
                lug = max(S(3), mw // 9)
                for lx in (sx0 + mw // 4, sx0 + 3 * mw // 4):
                    sub_img[sy0 - lug:sy0, lx - lug:lx + lug] *= 0.62
                    sub_h[sy0 - lug:sy0, lx - lug:lx + lug] = h0 + 0.10
                    sub_m[sy0 - lug:sy0, lx - lug:lx + lug] = 0.9
                # recessed grab bar near the lower edge
                if mh > S(34) and mw > S(30):
                    hb = S(3)
                    hy = sy0 + mh - S(9)
                    sub_img[hy:hy + hb, sx0 + mw // 3:sx0 + 2 * mw // 3] *= 0.5
                    sub_h[hy:hy + hb, sx0 + mw // 3:sx0 + 2 * mw // 3] = h0 - 0.05

            # Recessed vent grille: frame + dark slats with lit lower edges.
            if ph > S(100) and pw > S(140) and rng.random() < 0.24:
                gw = int(pw * rng.uniform(0.26, 0.42))
                gh = int(ph * rng.uniform(0.16, 0.26))
                pad = S(16)
                gx0 = int(rng.integers(pad, pw - gw - pad))
                gy0 = int(rng.integers(pad, ph - gh - pad))
                sub_img[gy0:gy0 + gh, gx0:gx0 + gw] *= 0.40
                sub_h[gy0:gy0 + gh, gx0:gx0 + gw] = h0 - 0.14
                sub_r[gy0:gy0 + gh, gx0:gx0 + gw] = 0.80
                for k in range(gy0 + S(3), gy0 + gh - S(2), S(5)):
                    sub_img[k:k + S(1), gx0:gx0 + gw] *= 1.85
                    sub_h[k:k + S(1), gx0:gx0 + gw] = h0 - 0.06
                fr = S(2)
                sub_img[gy0 - fr:gy0, gx0 - fr:gx0 + gw + fr] *= 1.18
                sub_img[gy0 + gh:gy0 + gh + fr, gx0 - fr:gx0 + gw + fr] *= 0.62
                sub_h[gy0 - fr:gy0, gx0 - fr:gx0 + gw + fr] = h0 + 0.08
                sub_h[gy0 + gh:gy0 + gh + fr, gx0 - fr:gx0 + gw + fr] = h0 + 0.05
                # corner bolts
                b = S(2)
                for bx, by in ((gx0 - fr - b, gy0 - fr - b), (gx0 + gw + fr, gy0 - fr - b),
                               (gx0 - fr - b, gy0 + gh + fr), (gx0 + gw + fr, gy0 + gh + fr)):
                    sub_img[by:by + b, bx:bx + b] *= 1.5
                    sub_h[by:by + b, bx:bx + b] = h0 + 0.10

            # Conduit run: 2-3 thin raised pipes with clamps.
            if ph > S(90) and pw > S(200) and rng.random() < 0.28:
                cy = int(rng.integers(S(14), ph - S(14)))
                x_a = int(pw * rng.uniform(0.06, 0.25))
                x_b = int(pw * rng.uniform(0.62, 0.90))
                for off, hi in ((-S(3), 1.22), (0, 0.80), (S(3), 1.22)):
                    sub_img[cy + off:cy + off + S(1), x_a:x_b] *= hi
                    sub_img[cy + off + S(1):cy + off + S(2), x_a:x_b] *= 0.58
                    sub_h[cy + off:cy + off + S(1), x_a:x_b] = h0 + 0.09
                for cx in range(x_a + S(10), x_b - S(4), max(S(24), (x_b - x_a) // 3)):
                    sub_img[cy - S(5):cy + S(6), cx - S(2):cx + S(4)] *= 0.66
                    sub_h[cy - S(5):cy + S(6), cx - S(2):cx + S(4)] = h0 + 0.12

            # Bolted access cover (flush, four corner bolts).
            if ph > S(70) and pw > S(90) and rng.random() < 0.26:
                cw = int(pw * rng.uniform(0.16, 0.28))
                ch = int(ph * rng.uniform(0.16, 0.26))
                if cw > S(14) and ch > S(14):
                    pad = S(10)
                    cx0 = int(rng.integers(pad, max(pad + 1, pw - cw - pad)))
                    cy0 = int(rng.integers(pad, max(pad + 1, ph - ch - pad)))
                    sub_img[cy0:cy0 + ch, cx0:cx0 + cw] *= 0.84
                    sub_h[cy0:cy0 + ch, cx0:cx0 + cw] = h0 + 0.035
                    sub_r[cy0:cy0 + ch, cx0:cx0 + cw] *= 0.9
                    sub_img[cy0, cx0:cx0 + cw] *= 0.55
                    sub_img[cy0 + ch - 1, cx0:cx0 + cw] *= 0.55
                    sub_img[cy0:cy0 + ch, cx0] *= 0.55
                    sub_img[cy0:cy0 + ch, cx0 + cw - 1] *= 0.55
                    b = S(3)
                    inset = S(3)
                    for bx, by in ((cx0 + inset, cy0 + inset),
                                   (cx0 + cw - inset - b, cy0 + inset),
                                   (cx0 + inset, cy0 + ch - inset - b),
                                   (cx0 + cw - inset - b, cy0 + ch - inset - b)):
                        if bx >= 0 and by >= 0 and bx + b <= pw and by + b <= ph:
                            sub_img[by:by + b, bx:bx + b] *= 1.55
                            sub_h[by:by + b, bx:bx + b] = h0 + 0.09
                            sub_m[by:by + b, bx:bx + b] = 0.92
                            sub_r[by:by + b, bx:bx + b] = 0.42

            # Stencilled service mark on painted plates.
            if painted and ph > S(80) and pw > S(120):
                col = pal[int(rng.integers(0, len(pal)))]
                brighter = np.clip(col * 1.45 + 0.10, 0, 1)
                bw_ = int(pw * 0.22)
                bh_ = max(S(4), int(ph * 0.05))
                bx = int(rng.integers(int(pw * 0.08), max(int(pw * 0.08) + 1, pw - bw_ - S(8))))
                by = int(rng.integers(S(12), max(S(13), ph - bh_ - S(12))))
                sub_img[by:by + bh_, bx:bx + bw_] = brighter * 0.85

            img[ixf] = sub_img
            height[ixf] = sub_h
            rough[ixf] = sub_r
            metal[ixf] = sub_m

    # ---- Embossed weld seams + rivet rows ----------------------------------
    seam_mask = np.zeros((size, size), np.float32)
    rivet_mask = np.zeros((size, size), np.float32)

    row_ripple = 0.5 + 0.5 * np.sin(np.arange(size, dtype=np.float32) * (2.0 * np.pi / max(3.0, 7.0 * u)))
    mid = max(1, S(2))

    def seam_columns(xs_idx):
        c = int(xs_idx[0])
        for d, mul, dh in ((-mid, 0.62, -0.10), (0, 0.42, -0.17), (mid, 1.20, 0.05), (2 * mid, 0.92, 0.0)):
            k = (c + d) % size
            img[:, k] *= mul
            height[:, k] += dh + (0.035 * row_ripple if -mid <= d <= mid else 0.0)
            if -mid <= d <= mid:
                seam_mask[:, k] = 1.0

    def seam_rows(ys_idx):
        c = int(ys_idx[0])
        for d, mul, dh in ((-mid, 0.62, -0.10), (0, 0.42, -0.17), (mid, 1.20, 0.05), (2 * mid, 0.92, 0.0)):
            k = (c + d) % size
            img[k, :] *= mul
            height[k, :] += dh + (0.035 * row_ripple if -mid <= d <= mid else 0.0)
            if -mid <= d <= mid:
                seam_mask[k, :] = 1.0

    for c in cuts_x:
        seam_columns([c])
    for c in cuts_y:
        seam_rows([c])

    if rivets:
        step = max(S(18), size // 34)
        off = S(6)
        rb = max(2, S(2))
        for c in cuts_x:
            for ry in range(int(rng.integers(S(4), step)), size, step):
                for o in (-off, off):
                    xr = (int(c) + o) % size
                    for dx in range(rb):
                        img[ry % size, (xr + dx) % size] *= 1.5
                        img[(ry - 1) % size, (xr + dx) % size] *= 0.55
                        img[(ry + rb // 2) % size, (xr + dx) % size] *= 0.72
                    height[(ry + rb // 2) % size, (xr + rb // 2) % size] += 0.11
                    height[ry % size, xr % size] += 0.05
                    metal[(ry + rb // 2) % size, (xr + rb // 2) % size] = 0.92
                    rough[(ry + rb // 2) % size, (xr + rb // 2) % size] = 0.42
                    rivet_mask[(ry + rb // 2) % size, (xr + rb // 2) % size] = 1.0
        for c in cuts_y:
            for rx in range(int(rng.integers(S(4), step)), size, step):
                for o in (-off, off):
                    yr = (int(c) + o) % size
                    for dy in range(rb):
                        img[(yr + dy) % size, rx] *= 1.5
                        img[(yr + dy) % size, (rx - 1) % size] *= 0.55
                        img[(yr + dy) % size, (rx + rb // 2) % size] *= 0.72
                    height[(yr + rb // 2) % size, (rx + rb // 2) % size] += 0.11
                    height[yr % size, rx % size] += 0.05
                    metal[(yr + rb // 2) % size, (rx + rb // 2) % size] = 0.92
                    rough[(yr + rb // 2) % size, (rx + rb // 2) % size] = 0.42
                    rivet_mask[(yr + rb // 2) % size, (rx + rb // 2) % size] = 1.0

    # ---- Calm macro tone ---------------------------------------------------
    img *= _periodic_grime(size, rng)[:, :, None]

    # ---- High-frequency detail (grit + pitting) ----------------------------
    fine = _fbm(size, [S(16), S(8), S(4)], rng)
    grit = _fbm(size, [max(2, S(6)), max(2, S(3))], rng)

    # ---- Paint wear on painted plates --------------------------------------
    if paint_mask.any():
        chips = _smoothstep(0.60, 0.78, fine) * paint_mask
        img = img * (1.0 - chips[:, :, None] * 0.55) + base_rgb[None, None, :] * (chips[:, :, None] * 0.55)
        metal = metal + chips * 0.45

    # ---- Stencilled service codes (painted, partly chipped) ----------------
    stencils = ('KD-07', '01', 'A2', 'H2O', 'S-14', 'DANGER', 'NO STEP', '07', 'BAY 1', 'C-3', 'K-9')
    scol_y = _tint('#c9a23c')
    scol_w = _tint('#c9ccd0')
    chip_mask = _smoothstep(0.20, 0.52, fine)
    for _ in range(int(rng.integers(5, 9))):
        txt = stencils[int(rng.integers(0, len(stencils)))]
        sc = max(1, S(2))
        tw = len(txt) * 6 * sc - sc
        if tw + S(28) >= size:
            continue
        x0 = int(rng.integers(S(14), size - tw - S(14)))
        y0 = int(rng.integers(S(40), size - S(40)))
        m = np.zeros((size, size), np.float32)
        _draw_text(m, txt, sc, y0, 1.0, cx=x0 + tw // 2)
        m *= chip_mask * 0.85
        col = scol_y if rng.random() < 0.6 else scol_w
        img = img * (1.0 - 0.78 * m[:, :, None]) + col[None, None, :] * (0.78 * m[:, :, None])
        rough = rough + m * 0.08

    # ---- Grime streaks running down the tile -------------------------------
    col = _blur_wrap1(rng.random(size).astype(np.float32), S(1), 0)
    col2 = _blur_wrap1(rng.random(size).astype(np.float32), S(2), 0)
    streak = _smoothstep(0.54, 0.86, col) * (0.45 + 0.55 * _smoothstep(0.3, 0.8, col2))
    fade = 0.55 + 0.45 * (1.0 - v)
    streak2d = streak[None, :] * fade
    img *= (1.0 - 0.26 * streak2d)[:, :, None]
    rough += 0.10 * streak2d

    # ---- Oil / rain drips on random columns --------------------------------
    drip_mask = _smoothstep(0.70, 0.92, _blur_wrap1(rng.random(size).astype(np.float32), S(1), 0))
    start = (rng.random(size).astype(np.float32) * size)[None, :]
    dlen = (S(24) + rng.random(size).astype(np.float32) * S(70))[None, :]
    drow = (yy - start) % size
    drip = drip_mask[None, :] * np.clip(1.0 - drow / dlen, 0.0, 1.0) ** 1.5
    img *= (1.0 - 0.24 * drip)[:, :, None]
    rough += 0.10 * drip

    # ---- Rust: creeps out of seams, rivets and heavy streaks ---------------
    rust_noise = _fbm(size, [max(8, size // 4), max(4, size // 8), max(4, size // 16), S(8)], rng)
    seam_blur = _blur_wrap(seam_mask, max(2, size // 110), passes=2)
    rivet_blur = _blur_wrap(rivet_mask, max(2, size // 90), passes=2)
    field = rust_noise * 0.62 + seam_blur * 0.34 + rivet_blur * 0.30 + streak2d * 0.22
    lo = 0.74 - 0.22 * rust
    rust_mask = _smoothstep(lo, lo + 0.13, field)
    rust_mask = np.clip(rust_mask * (0.55 + rust * 1.1), 0.0, 1.0)
    rust_mask *= np.clip(0.45 + fine * 0.95, 0.0, 1.0)

    rust_a = _tint('#4e2a17')
    rust_b = _tint('#8a4f2b')
    rust_col = rust_a[None, None, :] * (1.0 - fine[:, :, None]) + rust_b[None, None, :] * fine[:, :, None]
    img = img * (1.0 - rust_mask[:, :, None] * 0.86) + rust_col * rust_mask[:, :, None] * 0.86

    # ---- Bare-metal wear along seams ---------------------------------------
    seam_hi = _blur_wrap(seam_mask, S(2), passes=1)
    edge_field = _fbm(size, [S(22), S(9), S(4)], rng)
    edge_wear = np.clip(_smoothstep(0.66, 0.84, edge_field) * seam_hi * 1.8, 0.0, 1.0)
    edge_wear *= (1.0 - rust_mask * 0.5)
    steel = np.array([0.56, 0.58, 0.60], np.float32)
    img = img * (1.0 - 0.55 * edge_wear[:, :, None]) + steel[None, None, :] * (0.55 * edge_wear[:, :, None])
    metal = metal + edge_wear * 0.5
    rough = rough - edge_wear * 0.25

    # ---- Scratches ---------------------------------------------------------
    scratch = np.zeros((size, size), np.float32)
    for _ in range(int(scratch_count * u * u)):
        x0 = float(rng.uniform(0, size))
        y0 = float(rng.uniform(0, size))
        ln = float(rng.uniform(size * 0.012, size * 0.06))
        ang = float(rng.uniform(-0.35, 0.35) + (math.pi if rng.random() < 0.5 else 0.0))
        _draw_line(scratch, size, x0, y0, x0 + math.cos(ang) * ln,
                   y0 + math.sin(ang) * ln, width=1.0 if rng.random() < 0.75 else 2.0)
    img = img * (1.0 - scratch[:, :, None] * 0.28) + \
        np.array([0.60, 0.62, 0.64], np.float32) * scratch[:, :, None] * 0.28

    # ---- Height finishing + channels ----------------------------------------
    height = height + (fine - 0.5) * 0.035 + (grit - 0.5) * 0.045 \
        - scratch * 0.045 - rust_mask * 0.03
    height = np.clip(height, 0.0, 1.0)

    rough = rough + rust_mask * 0.28 + (fine - 0.5) * 0.12 + (grit - 0.5) * 0.10 - scratch * 0.22
    rough = np.clip(rough, 0.14, 0.97)
    metal = np.clip(metal * (1.0 - rust_mask * 0.93) + scratch * 0.25, 0.03, 1.0)

    h_blur = _blur_wrap(height, max(1, S(2)), passes=1)
    h_wide = _blur_wrap(height, max(2, S(8)), passes=2)
    cavity = np.clip((h_wide - h_blur) * 3.0, 0.0, 1.0)
    ao = np.clip(0.60 + 0.50 * h_blur - 0.18 * seam_blur - 0.12 * rivet_blur - 0.35 * cavity, 0.30, 1.0)

    albedo_img = make_image(f'{name}_albedo', np.clip(img, 0.0, 1.0), 'sRGB')
    normal_img = make_image(f'{name}_normal', _normal_from_height(height, normal_strength * u), 'Non-Color')
    orm_img = make_image(f'{name}_orm', np.stack([ao, rough, metal], axis=2).astype(np.float32), 'Non-Color')
    return {'albedo': albedo_img, 'normal': normal_img, 'orm': orm_img}


# ---------------------------------------------------------------------------
# Worn hazard stripe set
# ---------------------------------------------------------------------------
def pbr_hazard_textures(name='hazard', size=512, seed=41, stripes=6):
    u = size / 1024.0

    def S(v):
        return max(1, int(round(v * u)))

    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    period = (xx + yy)
    band = ((period / (size / float(stripes))) % 2.0) < 1.0
    yellow = _tint('#c9971f')
    black = _tint('#141518')
    img = np.where(band[:, :, None], yellow[None, None, :], black[None, None, :]).astype(np.float32)

    grime = _fbm(size, [max(8, size // 2), max(4, size // 4), max(4, size // 8), S(8)], rng)
    fine = _fbm(size, [S(8), S(4)], rng)
    grit = _fbm(size, [max(2, S(5)), max(2, S(2))], rng)
    scratch = np.zeros((size, size), np.float32)
    for _ in range(int(110 * u * u)):
        x0 = float(rng.uniform(0, size))
        y0 = float(rng.uniform(0, size))
        ln = float(rng.uniform(size * 0.03, size * 0.11))
        ang = float(rng.uniform(-0.8, 0.8))
        _draw_line(scratch, size, x0, y0, x0 + math.cos(ang) * ln,
                   y0 + math.sin(ang) * ln, width=1.0 if rng.random() < 0.7 else 2.0)

    wear = np.clip(_smoothstep(0.66, 0.90, grime) * 0.7 + scratch * 0.4, 0.0, 1.0)
    steel = np.array([0.30, 0.31, 0.33], np.float32)
    img = img * (0.74 + 0.34 * grime[:, :, None])
    img = img * (1.0 - wear[:, :, None] * 0.85) + steel[None, None, :] * wear[:, :, None] * 0.85

    height = 0.5 + (fine - 0.5) * 0.08 + (grit - 0.5) * 0.06 \
        - scratch * 0.22 - wear * 0.05 + (grime - 0.5) * 0.05
    rough = np.clip(0.55 + wear * 0.25 + (grime - 0.5) * 0.22 + (grit - 0.5) * 0.10 - scratch * 0.2, 0.2, 0.97)
    metal = np.clip(0.15 + wear * 0.55, 0.05, 1.0)
    ao = np.clip(0.78 + height * 0.3 - 0.25 * np.clip(_blur_wrap(height, max(2, S(6)), passes=1) - height, 0, 1), 0.4, 1.0)

    return {
        'albedo': make_image(f'{name}_albedo', np.clip(img, 0, 1), 'sRGB'),
        'normal': make_image(f'{name}_normal', _normal_from_height(height, 3.8 * u), 'Non-Color'),
        'orm': make_image(f'{name}_orm', np.stack([ao, rough, metal], axis=2).astype(np.float32), 'Non-Color'),
    }


# ---------------------------------------------------------------------------
# 5x7 bitmap font + sign atlas
# ---------------------------------------------------------------------------
_FONT = {
    'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
    'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
    'D': ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
    'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
    'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
    'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    'I': ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
    'J': ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
    'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
    'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
    'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
    'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    'Q': ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
    'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
    'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
    'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
    'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
    'W': ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
    'X': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
    'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
    'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
    '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
    '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
    '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
    '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
    '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
    '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
    '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
    '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
    ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
}

SIGN_COLS = 4
SIGN_ROWS = 4

_YELLOW = _tint('#e2b23c')
_WHITE = _tint('#d5d9dc')
_RED = _tint('#c04632')
_BLACK = _tint('#131518')
_PLATE = _tint('#23282f')
_PLATE2 = _tint('#2e343d')


def _draw_text(cell, text, scale, y_mid, color, cx=None):
    """Draw `text` in the cell array (row 0 = bottom of the image)."""
    h, w = cell.shape[:2]
    if cx is None:
        scale = min(scale, max(1, (w - 20) // max(1, 6 * len(text) - 1)))
    scale = min(scale, max(1, (h - 10) // 7))
    gap = scale
    tw = len(text) * (5 * scale + gap) - gap
    x0 = (w - tw) // 2 if cx is None else cx - tw // 2
    top = int(y_mid + (7 * scale) // 2)
    for ci, ch in enumerate(text):
        glyph = _FONT.get(ch, _FONT[' '])
        gx = x0 + ci * (5 * scale + gap)
        for r, row in enumerate(glyph):
            for col, bit in enumerate(row):
                if bit != '1':
                    continue
                px = gx + col * scale
                py = top - (r + 1) * scale
                x_a, x_b = max(0, px), min(w, px + scale)
                y_a, y_b = max(0, py), min(h, py + scale)
                if x_a < x_b and y_a < y_b:
                    cell[y_a:y_b, x_a:x_b] = color


def _fill_rect(cell, x0, y0, x1, y1, color, alpha=1.0):
    h, w = cell.shape[:2]
    x0, x1 = max(0, x0), min(w, x1)
    y0, y1 = max(0, y0), min(h, y1)
    if x0 < x1 and y0 < y1:
        cell[y0:y1, x0:x1] = cell[y0:y1, x0:x1] * (1.0 - alpha) + color[None, None, :] * alpha


def _paint_plate(cell, rw, rh, rng, base, border=None, border_w=5):
    cell[:] = base[None, None, :]
    # subtle vertical brush variation
    grad = np.linspace(0.92, 1.06, rh, dtype=np.float32)[:, None, None]
    cell[:] = cell * grad
    noise = rng.normal(0.0, 0.02, (rh, rw, 1)).astype(np.float32)
    cell[:] = np.clip(cell + noise, 0, 1)
    if border is not None:
        _fill_rect(cell, 0, 0, rw, border_w, border)
        _fill_rect(cell, 0, rh - border_w, rw, rh, border)
        _fill_rect(cell, 0, 0, border_w, rh, border)
        _fill_rect(cell, rw - border_w, 0, rw, rh, border)


def _hazard_fill(cell, rw, rh, stripe=14):
    yy, xx = np.mgrid[0:rh, 0:rw]
    band = (((xx + yy) // stripe) % 2) == 0
    cell[:, :] = np.where(band[:, :, None], _YELLOW[None, None, :], _BLACK[None, None, :])


def _chevrons(cell, rw, rh, color, n=3, width=26):
    yy, xx = np.mgrid[0:rh, 0:rw].astype(np.float32)
    for k in range(n):
        cx = rw * 0.22 + k * width * 1.55
        d = np.abs((yy - rh / 2.0)) * 1.15 - (xx - cx)
        m = (d < width * 0.5) & (d > -width * 0.5) & (xx > cx - width) & (xx < cx + width * 2.2)
        cell[m] = color


# aspect: (width, height) of the designed region inside the 256x256 cell.
SIGNS = [
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('KD-07', _YELLOW, 7)]},
    {'aspect': (2, 1), 'bg': 'plate', 'lines': [('KESTREL', _YELLOW, 6, 92), ('DEEP', _WHITE, 7, 36)]},
    {'aspect': (8, 3), 'bg': 'hazard_band', 'lines': [('DANGER', _YELLOW, 7)]},
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('BAY 01', _YELLOW, 7)]},
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('CAUTION', _YELLOW, 6)]},
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('NO STEP', _WHITE, 6)]},
    {'aspect': (2, 1), 'bg': 'plate', 'chevrons': True},
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('SECTOR 7', _YELLOW, 5)]},
    {'aspect': (1, 1), 'bg': 'hazard'},
    {'aspect': (2, 1), 'bg': 'plate', 'lines': [('DOCKING', _YELLOW, 6, 92), ('BAY', _WHITE, 7, 36)]},
    {'aspect': (1, 1), 'bg': 'yellow', 'lines': [('01', _BLACK, 16)]},
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('AIRLOCK', _YELLOW, 6)]},
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('RESTRICTED', _RED, 4)]},
    {'aspect': (8, 3), 'bg': 'plate', 'lines': [('KEEP CLEAR', _YELLOW, 4)]},
    {'aspect': (8, 3), 'bg': 'hazard_band', 'lines': [('WARNING', _YELLOW, 6)]},
    {'aspect': (2, 1), 'bg': 'plate', 'lines': [('HULL 12', _WHITE, 6)]},
]


def _sign_region(idx, size=1024):
    """Pixel rectangle (x0, y0, w, h) of sign `idx` inside the atlas."""
    cell_px = size // SIGN_COLS
    rw, rh = SIGNS[idx]['aspect']
    reg_w = cell_px - 16
    reg_h = int(round(reg_w * rh / rw))
    if reg_h > cell_px - 16:
        reg_h = cell_px - 16
        reg_w = int(round(reg_h * rw / rh))
    col = idx % SIGN_COLS
    row = idx // SIGN_COLS
    x0 = col * cell_px + (cell_px - reg_w) // 2
    y0 = row * cell_px + (cell_px - reg_h) // 2
    return x0, y0, reg_w, reg_h


def pbr_sign_atlas(name='signs', size=1024, seed=77):
    """4x4 atlas of painted hull signs. Returns the albedo image only."""
    rng = np.random.default_rng(seed)
    atlas = np.zeros((size, size, 3), np.float32)
    for idx, spec in enumerate(SIGNS):
        x0, y0, reg_w, reg_h = _sign_region(idx, size)
        cell = np.zeros((reg_h, reg_w, 3), np.float32)
        bg = spec.get('bg', 'plate')
        if bg == 'plate':
            border = _tint('#3c4450')
            _paint_plate(cell, reg_w, reg_h, rng, _PLATE, border=border, border_w=3)
        elif bg == 'hazard':
            _hazard_fill(cell, reg_w, reg_h)
        elif bg == 'hazard_band':
            _hazard_fill(cell, reg_w, reg_h)
            _fill_rect(cell, reg_w // 12, reg_h // 6, reg_w - reg_w // 12, reg_h - reg_h // 6, _PLATE, 1.0)
            _fill_rect(cell, reg_w // 12, reg_h // 6, reg_w - reg_w // 12, reg_h // 6 + 3, _YELLOW, 1.0)
            _fill_rect(cell, reg_w // 12, reg_h - reg_h // 6 - 3, reg_w - reg_w // 12, reg_h - reg_h // 6, _YELLOW, 1.0)
        elif bg == 'yellow':
            _paint_plate(cell, reg_w, reg_h, rng, _tint('#c99a2c'), border=_BLACK, border_w=6)
        if spec.get('chevrons'):
            _chevrons(cell, reg_w, reg_h, _YELLOW, n=3)
        for line in spec.get('lines', []):
            text, color, scale = line[0], line[1], line[2]
            y_mid = line[3] if len(line) > 3 else reg_h // 2
            _draw_text(cell, text, scale, y_mid, color)

        # weathering: grime clouds + paint scratches (row 0 = bottom)
        gr = _fbm(256, [64, 32, 16], rng)[:reg_h, :reg_w]
        cell *= (0.82 + 0.24 * gr)[:, :, None]
        cell += rng.normal(0.0, 0.015, (reg_h, reg_w, 3)).astype(np.float32)

        atlas[y0:y0 + reg_h, x0:x0 + reg_w] = np.clip(cell, 0, 1)

    return {'albedo': make_image(f'{name}_albedo', np.clip(atlas, 0, 1), 'sRGB')}


def sign_uv_rect(index, size=1024):
    """UV rectangle (u0, v0, u1, v1) of sign `index` in the atlas."""
    x0, y0, reg_w, reg_h = _sign_region(index, size)
    return (x0 / size, y0 / size, (x0 + reg_w) / size, (y0 + reg_h) / size)
