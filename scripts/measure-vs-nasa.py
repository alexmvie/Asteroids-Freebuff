#!/usr/bin/env python3
"""
v0.73.4 -- Game-render vs NASA-reference pixel-metric comparer.

Feeds the realism quality loop: for each baked archetype we capture a
showcase screenshot and compare it numerically against the matching
spacecraft photo (Bennu / Ryugu / Itokawa / Eros). The metrics answer
"does our render read like a real asteroid photo?" without eyeballing:

  silhouette AR  = aspect ratio of the lit object's bounding box
                   (elongation — spinning top ~1.0, Eros ~1.6+).
  fill ratio     = fraction of the central crop covered by the object
                   (framing sanity — neither a speck nor cropped).
  mean luminance = overall exposure of the object (should be a
                   midtone, NOT clipped black or blown white).
  micro-contrast = RMS neighbor-luminance diff over the object
                   (surface relief: craters/boulders/crevices).
  histogram corr = Pearson correlation of the object's luminance
                   histogram vs the NASA photo's (same exposure
                   family, similar tonal spread).
  color distance = mean |RGB - RGB_ref| on the object (grayscale
                   refs are treated as neutral; small distance means
                   the albedo hue family matches the real rock).

Run: python3 scripts/measure-vs-nasa.py <game.png> <nasa.jpg> [--out json]
"""

import sys
from PIL import Image

OBJ_THRESHOLD = 40  # luminance below this = space background


def luminance(px):
    return 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]


def central_crop(img, frac=0.8):
    w, h = img.size
    cw, ch = int(w * frac), int(h * frac)
    x0 = (w - cw) // 2
    y0 = (h - ch) // 2
    return img.crop((x0, y0, x0 + cw, y0 + ch))


def object_mask(img):
    """Segment the object: BFS flood-fill from the crop center over
    pixels above the space-background threshold. Isolated bright specks
    (starfield points) are excluded because they are not connected to
    the centered asteroid — the old all-bright-pixels mask let stars
    widen the silhouette bbox to a constant 2.02 for every shape."""
    g = img.convert("L")
    px = g.load()
    w, h = g.size
    border = int(min(w, h) * 0.12)
    mask = [[False] * w for _ in range(h)]
    # BFS from the crop center.
    from collections import deque
    cx, cy = w // 2, h // 2
    q = deque()
    if px[cx, cy] > OBJ_THRESHOLD:
        q.append((cx, cy))
    while q:
        x, y = q.popleft()
        if not (border <= x < w - border and border <= y < h - border):
            continue
        if mask[y][x]:
            continue
        if px[x, y] <= OBJ_THRESHOLD:
            continue
        mask[y][x] = True
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            q.append((x + dx, y + dy))
    return mask


def silhouette_metrics(img, mask):
    w, h = img.size
    xs, ys = [], []
    for y in range(h):
        for x in range(w):
            if mask[y][x]:
                xs.append(x)
                ys.append(y)
    if not xs:
        return 0.0, 0.0
    bw = max(xs) - min(xs) + 1
    bh = max(ys) - min(ys) + 1
    aspect = bw / max(1, bh)
    fill = len(xs) / ((w - 2 * int(w * 0.12)) * (h - 2 * int(h * 0.12)))
    return aspect, fill


def micro_contrast(img, mask):
    g = img.convert("L")
    px = g.load()
    w, h = g.size
    total, count = 0, 0
    for y in range(h - 1):
        for x in range(w - 1):
            if not mask[y][x]:
                continue
            d = px[x, y] - px[x + 1, y]
            d2 = px[x, y] - px[x, y + 1]
            total += d * d + d2 * d2
            count += 2
    return (total / max(1, count)) ** 0.5


def mean_luminance(img, mask):
    px = img.load()
    w, h = img.size
    total, count = 0, 0
    for y in range(h):
        for x in range(w):
            if mask[y][x]:
                total += luminance(px[x, y])
                count += 1
    return total / max(1, count)


def histogram_corr(img, ref, mask):
    """Pearson correlation of object-pixel luminance histograms."""
    px = img.convert("L").load()
    rp = ref.convert("L").load()
    w, h = img.size
    rw, rh = ref.size
    a, b = [], []
    for y in range(h):
        for x in range(w):
            if mask[y][x]:
                a.append(px[x, y])
    # Sample the NASA photo (downscale to same pixel count).
    step = max(1, (rw * rh) // max(1, len(a)))
    idx = 0
    for y in range(0, rh, max(1, int(rh / 64))):
        for x in range(0, rw, max(1, int(rw / 64))):
            if idx % max(1, step // 64) == 0:
                b.append(rp[x, y])
            idx += 1
    if not a or not b:
        return 0.0
    # Normalize both to 64-bin histograms.
    NBINS = 64
    def hist(vals):
        hh = [0] * NBINS
        for v in vals:
            hh[min(NBINS - 1, int(v * NBINS / 256))] += 1
        return hh
    ha, hb = hist(a), hist(b)
    ma, mb = sum(ha) / NBINS, sum(hb) / NBINS
    num = sum((ha[i] - ma) * (hb[i] - mb) for i in range(64))
    da = sum((ha[i] - ma) ** 2 for i in range(64)) ** 0.5
    db = sum((hb[i] - mb) ** 2 for i in range(64)) ** 0.5
    return num / max(1e-9, da * db)


def color_distance(img, ref, mask):
    """Mean per-channel |RGB - RGB_ref| on object pixels. The NASA ref
    is resized to the game crop; grayscale refs stay neutral so the
    metric then measures *tonal* match, not hue."""
    px = img.load()
    rp = ref.convert("RGB").resize(img.size).load()
    w, h = img.size
    total, count = 0, 0
    for y in range(h):
        for x in range(w):
            if mask[y][x]:
                p, r = px[x, y], rp[x, y]
                total += abs(p[0] - r[0]) + abs(p[1] - r[1]) + abs(p[2] - r[2])
                count += 1
    return total / max(1, 3 * count)


def main():
    if len(sys.argv) < 3:
        print("usage: measure-vs-nasa.py <game.png> <nasa.jpg> [--out json]")
        sys.exit(1)
    game = central_crop(Image.open(sys.argv[1]).convert("RGB"))
    nasa = central_crop(Image.open(sys.argv[2]).convert("RGB"))
    mask = object_mask(game)

    ar, fill = silhouette_metrics(game, mask)
    ml = mean_luminance(game, mask)
    mc = micro_contrast(game, mask)
    hc = histogram_corr(game, nasa, mask)
    cd = color_distance(game, nasa, mask)

    print("=" * 56)
    print(f"{'metric':<20}{'value':>10}{'target':>16}")
    print("-" * 56)
    print(f"{'silhouette AR':<20}{ar:>10.2f}{'match ref (~1.0-1.7)':>16}")
    print(f"{'fill ratio':<20}{fill:>10.2f}{'0.35-0.85':>16}")
    print(f"{'mean luminance':<20}{ml:>10.1f}{'60-180 (midtone)':>16}")
    print(f"{'micro-contrast':<20}{mc:>10.2f}{'high = relief':>16}")
    print(f"{'histogram corr':<20}{hc:>10.3f}{'closer to 1':>16}")
    print(f"{'color distance':<20}{cd:>10.1f}{'lower = closer':>16}")
    print("=" * 56)
    if "--out" in sys.argv:
        import json
        i = sys.argv.index("--out")
        with open(sys.argv[i + 1], "w") as f:
            json.dump({"silhouette_aspect": ar, "fill_ratio": fill,
                       "mean_luminance": ml, "micro_contrast": mc,
                       "histogram_corr": hc, "color_distance": cd}, f, indent=2)


if __name__ == "__main__":
    main()
