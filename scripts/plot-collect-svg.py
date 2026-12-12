#!/usr/bin/env python3
"""
scripts/plot-collect-svg.py

Turn artifacts/ai-demo-capture/telemetry.json into a standalone SVG
trajectory plot: ship path, powerup spawn positions, collection points,
and distance-vs-game-time strip. Lets you *see* whether the AI collects
powerups optimally (straight glide paths, no orbiting loops) without
opening the MP4.

Usage:
  python3 scripts/plot-collect-svg.py [telemetry.json] [out.svg]
"""

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEL = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "artifacts/ai-demo-capture/telemetry.json"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else TEL.with_name("trajectory.svg")

t = json.loads(TEL.read_text())
if not t:
    print("empty telemetry")
    sys.exit(1)

# ---- Game-time reconstruction ------------------------------------------
# The game clamps physics dt to 1/30s, so game-time advances at
# (render fps)/30 × wall-clock. Reconstruct game-time from the
# measured rafFps so chase speeds are honest.
gtime = 0.0
rows = []
for i, f in enumerate(t):
    if i > 0:
        wall_dt = max(0.0, f["t"] - t[i - 1]["t"])
        fps = f.get("rafFps") or t[i - 1].get("rafFps") or 6.0
        gtime += wall_dt * fps / 30.0
    rows.append((gtime, f))

# ---- Events -------------------------------------------------------------
collections = []
for i in range(1, len(t)):
    if t[i]["collected"] > t[i - 1]["collected"]:
        collections.append(i)

pw_events = []
prev = None
for i, f in enumerate(t):
    if f["pw"] != prev and i > 0:
        pw_events.append(i)
    prev = f["pw"]

def pos(f):
    return (f["ai"]["x"], f["ai"]["z"])

xs = [pos(f)[0] for _, f in rows]
zs = [pos(f)[1] for _, f in rows]
allx = xs + [f["pw"]["x"] for _, f in rows if f["pw"]]
allz = zs + [f["pw"]["z"] for _, f in rows if f["pw"]]
minx, maxx = min(allx), max(allx)
minz, maxz = min(allz), max(allz)
pad = max(20, (maxx - minx) * 0.08)
W, H = 900, 640
def sx(x): return (x - (minx - pad)) / (maxx - minx + 2 * pad) * W
def sz(z): return H - (z - (minz - pad)) / (maxz - minz + 2 * pad) * H

# ---- SVG -----------------------------------------------------------------
svg = []
svg.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" font-family="system-ui, sans-serif">')
svg.append(f'<rect width="{W}" height="{H}" fill="#0b0e17"/>')

# Ship path (polyline)
pts = " ".join(f"{sx(x):.1f},{sz(z):.1f}" for x, z in zip(xs, zs))
svg.append(f'<polyline points="{pts}" fill="none" stroke="#48dbfb" stroke-width="2" stroke-linejoin="round" opacity="0.9"/>')

# Powerup positions (live markers; one segment per spawn)
seg = []
last_pw = None
for i, (g, f) in enumerate(rows):
    pw = f["pw"]
    if pw != last_pw:
        if seg:
            svg.append(f'<line x1="{sx(seg[0][0]):.1f}" y1="{sz(seg[0][1]):.1f}" x2="{sx(seg[-1][0]):.1f}" y2="{sz(seg[-1][1]):.1f}" stroke="#ffd166" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.8"/>')
            svg.append(f'<text x="{sx(seg[-1][0]) + 6:.1f}" y="{sz(seg[-1][1]) + 14:.1f}" fill="#ffd166" font-size="11">pw@{len(seg)}u</text>')
        seg = []
    if pw:
        seg.append((pw["x"], pw["z"]))
    last_pw = pw
if seg:
    svg.append(f'<line x1="{sx(seg[0][0]):.1f}" y1="{sz(seg[0][1]):.1f}" x2="{sx(seg[-1][0]):.1f}" y2="{sz(seg[-1][1]):.1f}" stroke="#ffd166" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.8"/>')
    svg.append(f'<text x="{sx(seg[-1][0]) + 6:.1f}" y="{sz(seg[-1][1]) + 14:.1f}" fill="#ffd166" font-size="11">pw@end</text>')

# Collection points
for i in collections:
    x, z = pos(t[i])
    svg.append(f'<circle cx="{sx(x):.1f}" cy="{sz(z):.1f}" r="6" fill="#2ecc71" stroke="#0b0e17" stroke-width="2"/>')
    svg.append(f'<text x="{sx(x) + 8:.1f}" y="{sz(z) + 4:.1f}" fill="#2ecc71" font-size="12" font-weight="bold">grab {rows[i][0]:.1f}s</text>')

# Start marker
x0, z0 = pos(t[0])
svg.append(f'<circle cx="{sx(x0):.1f}" cy="{sz(z0):.1f}" r="5" fill="#fff" opacity="0.8"/>')
svg.append(f'<text x="{sx(x0) + 8:.1f}" y="{sz(z0) - 6:.1f}" fill="#fff" font-size="11">start</text>')

# ---- Distance-vs-game-time strip ----------------------------------------
dist_pts = []
for g, f in rows:
    if f["pw"]:
        d = f.get("dist")
        if d is not None:
            dist_pts.append((g, d))
if len(dist_pts) > 1:
    maxd = max(d for _, d in dist_pts) or 1
    y0 = H - 40
    yh = 96
    dpts = " ".join(f"{sx(g):.1f},{y0 - d / maxd * yh:.1f}" for g, d in dist_pts)
    svg.append(f'<polyline points="{dpts}" fill="none" stroke="#ff6b6b" stroke-width="1.5" opacity="0.9"/>')
    svg.append(f'<line x1="0" y1="{y0:.1f}" x2="{W}" y2="{y0:.1f}" stroke="#ff6b6b" stroke-width="1" opacity="0.35"/>')
    svg.append(f'<text x="8" y="{y0 + 16:.1f}" fill="#ff6b6b" font-size="11">distance to powerup (game-time, red strip) — spikes = orbiting/overshoot</text>')
    for i in collections:
        g = rows[i][0]
        svg.append(f'<line x1="{sx(g):.1f}" y1="{y0 - yh - 6:.1f}" x2="{sx(g):.1f}" y2="{y0 + 4:.1f}" stroke="#2ecc71" stroke-width="1" opacity="0.6"/>')

svg.append('<text x="8" y="20" fill="#97a3c4" font-size="13">AI powerup collection — ship path (cyan), powerup drift (yellow), grabs (green)</text>')
svg.append('</svg>')
OUT.write_text("\n".join(svg))
print(f"wrote {OUT}  ({len(t)} frames, {len(collections)} collections)")
