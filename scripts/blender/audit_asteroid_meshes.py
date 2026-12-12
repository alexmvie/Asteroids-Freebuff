"""Audit the baked asteroid GLBs and the NASA source models for holes.

The game renders with backface culling ON, so any boundary edge is a hole you
can see straight through. This script welds the imported meshes first (the glTF
importer splits vertices at UV/normal seams, which would otherwise fake
thousands of boundary edges), then counts real boundary edges, non-manifold
edges and loose geometry per mesh.

Two weld tolerances are reported: 1e-5 is the strict test (any gap wider than
that counts as a hole), 1e-4 is the tolerance the bake itself uses.

Run:
  blender -b --python scripts/blender/audit_asteroid_meshes.py -- <file.glb> [...]
"""

import bpy
import bmesh
import sys
import os
import json


def count(obj, dist):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bm.edges.ensure_lookup_table()
    boundary = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    nonmanifold = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    loose_edges = sum(1 for e in bm.edges if not e.link_faces)
    bm.free()
    return boundary, nonmanifold, loose_edges


def audit_mesh(obj):
    boundary, nonmanifold, loose_edges = count(obj, 1e-5)
    boundary_coarse, _, _ = count(obj, 1e-4)
    return {
        "name": obj.name,
        "tris": len(obj.data.polygons),
        "boundaryEdges": boundary,
        "boundaryEdgesWeld1e4": boundary_coarse,
        "nonManifoldEdges": nonmanifold,
        "looseEdges": loose_edges,
    }


def audit(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    rows = [audit_mesh(o) for o in meshes]
    print("AUDIT " + json.dumps({
        "file": os.path.basename(path),
        "meshes": len(rows),
        "totalBoundaryEdges": sum(r["boundaryEdges"] for r in rows),
        "totalBoundaryEdgesWeld1e4": sum(r["boundaryEdgesWeld1e4"] for r in rows),
        "worst": sorted(rows, key=lambda r: -r["boundaryEdges"])[:3],
    }))


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
for p in args:
    audit(p)
