"""hardsurface.py — small bmesh kit for procedural hard-surface models.

Design notes (Blender 5.2 headless):
- Everything is built with bmesh and written through `bpy.data`, never
  through context-dependent operators (except join), so the builders work
  in `blender --background`.
- Geometry is generated at the origin, then the object transform places it.
  Scale is baked into the vertices so bevels stay uniform.
- Every mesh can get a box-projected UV (world-scale tiling) so a generated
  panel texture maps consistently across parts of very different sizes.
"""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

TAU = math.pi * 2.0


# ---------------------------------------------------------------------------
# Scene / collections
# ---------------------------------------------------------------------------
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    return scene


def new_collection(name, parent=None):
    coll = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(coll)
    return coll


# ---------------------------------------------------------------------------
# Colour helpers
# ---------------------------------------------------------------------------
def _s2l(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(value, alpha=1.0):
    """'#4a6f8f' -> linear RGBA tuple for shader inputs."""
    if isinstance(value, (tuple, list)):
        rgb = value[:3]
        return (*(_s2l(float(c)) for c in rgb), alpha)
    h = str(value).lstrip('#')
    rgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return (*(_s2l(c) for c in rgb), alpha)


# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------
def make_material(name, color, metallic=0.2, roughness=0.5, emission=None,
                  strength=0.0, texture=None, alpha=1.0, bump=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = hex_rgba(color, alpha)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if emission is not None:
        bsdf.inputs['Emission Color'].default_value = hex_rgba(emission)
        bsdf.inputs['Emission Strength'].default_value = strength
    if texture is not None:
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = texture
        tex.extension = 'REPEAT'
        tex.location = (-420, 220)
        nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        if bump > 0:
            bump_node = nt.nodes.new('ShaderNodeBump')
            bump_node.inputs['Strength'].default_value = bump
            bump_node.inputs['Distance'].default_value = 0.08
            bump_node.location = (-220, -260)
            nt.links.new(tex.outputs['Color'], bump_node.inputs['Height'])
            nt.links.new(bump_node.outputs['Normal'], bsdf.inputs['Normal'])
    if alpha < 1.0:
        bsdf.inputs['Alpha'].default_value = alpha
        for prop, val in (('surface_render_method', 'DITHERED'),
                          ('blend_method', 'BLEND')):
            try:
                setattr(mat, prop, val)
            except Exception:
                pass
    mat.use_backface_culling = False
    return mat


# ---------------------------------------------------------------------------
# Low-level bmesh primitives
# ---------------------------------------------------------------------------
def bevel_bm(bm, width, segments=2):
    if width <= 0 or not bm.edges:
        return
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=width, segments=segments,
                    affect='EDGES', clamp_overlap=True)


def box_bm(size, bevel=0.0, segments=2):
    bm = bmesh.new()
    sx, sy, sz = size
    verts = []
    for z in (-0.5, 0.5):
        for y in (-0.5, 0.5):
            for x in (-0.5, 0.5):
                verts.append(bm.verts.new((x * sx, y * sy, z * sz)))
    idx = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1),
           (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    for f in idx:
        bm.faces.new([verts[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bevel_bm(bm, bevel, segments)
    return bm


def cylinder_bm(r_bottom, r_top, depth, segments=24, cap=True):
    bm = bmesh.new()
    lo, hi = [], []
    z0, z1 = -depth * 0.5, depth * 0.5
    for i in range(segments):
        a = TAU * i / segments
        c, s = math.cos(a), math.sin(a)
        lo.append(bm.verts.new((r_bottom * c, r_bottom * s, z0)))
        hi.append(bm.verts.new((r_top * c, r_top * s, z1)))
    for i in range(segments):
        j = (i + 1) % segments
        bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
    if cap:
        bm.faces.new(list(reversed(lo)))
        bm.faces.new(hi)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def sphere_bm(radius, segments=32, rings=16):
    bm = bmesh.new()
    top = bm.verts.new((0, 0, radius))
    bot = bm.verts.new((0, 0, -radius))
    grid = []
    for j in range(1, rings):
        phi = math.pi * j / rings
        z = radius * math.cos(phi)
        r = radius * math.sin(phi)
        row = []
        for i in range(segments):
            a = TAU * i / segments
            row.append(bm.verts.new((r * math.cos(a), r * math.sin(a), z)))
        grid.append(row)
    for i in range(segments):
        j = (i + 1) % segments
        bm.faces.new((top, grid[0][i], grid[0][j]))
        bm.faces.new((bot, grid[-1][j], grid[-1][i]))
    for k in range(len(grid) - 1):
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((grid[k][i], grid[k][j], grid[k + 1][j], grid[k + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def torus_bm(major_r, minor_r, major_segments=64, minor_segments=10):
    bm = bmesh.new()
    grid = []
    for i in range(major_segments):
        a = TAU * i / major_segments
        ca, sa = math.cos(a), math.sin(a)
        row = []
        for j in range(minor_segments):
            b = TAU * j / minor_segments
            cb, sb = math.cos(b), math.sin(b)
            x = (major_r + minor_r * cb) * ca
            y = (major_r + minor_r * cb) * sa
            z = minor_r * sb
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for i in range(major_segments):
        ni = (i + 1) % major_segments
        for j in range(minor_segments):
            nj = (j + 1) % minor_segments
            bm.faces.new((grid[i][j], grid[ni][j], grid[ni][nj], grid[i][nj]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def loft_bm(sections, segments=14, exponent=0.8, caps=True):
    """Loft rounded-rectangle rings along +Y.

    sections: [(y, half_width, half_height[, center_x, center_z]), ...]
    exponent < 1 squares the cross-section off, > 1 rounds it.
    """
    bm = bmesh.new()
    rings = []
    for sec in sections:
        y, hw, hh = sec[0], sec[1], sec[2]
        cx = sec[3] if len(sec) > 3 else 0.0
        cz = sec[4] if len(sec) > 4 else 0.0
        ring = []
        for i in range(segments):
            a = TAU * i / segments
            c, s = math.cos(a), math.sin(a)
            x = cx + hw * math.copysign(abs(c) ** exponent, c)
            z = cz + hh * math.copysign(abs(s) ** exponent, s)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    if caps:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def loft_profile_bm(sections, profile, caps=True):
    """Loft an explicit normalized cross-section along +Y.

    sections: [(y, half_width, half_height[, center_x, center_z]), ...]
    profile:  [(x, z), ...] normalized to -1..1, traced counter-clockwise.
    Gives hard chines and a flat bottom that the superellipse loft cannot.
    """
    bm = bmesh.new()
    rings = []
    for sec in sections:
        y, hw, hh = sec[0], sec[1], sec[2]
        cx = sec[3] if len(sec) > 3 else 0.0
        cz = sec[4] if len(sec) > 4 else 0.0
        rings.append([bm.verts.new((cx + px * hw, y, cz + pz * hh))
                      for px, pz in profile])
    n = len(profile)
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    if caps:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def slab_bm(points_xy, thickness):
    """Extrude a 2D polygon (XY) along Z by `thickness`."""
    bm = bmesh.new()
    t = thickness * 0.5
    lo = [bm.verts.new((x, y, -t)) for x, y in points_xy]
    hi = [bm.verts.new((x, y, t)) for x, y in points_xy]
    bm.faces.new(list(reversed(lo)))
    bm.faces.new(hi)
    n = len(points_xy)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def disc_bm(radius, segments=64):
    bm = bmesh.new()
    center = bm.verts.new((0, 0, 0))
    ring = [bm.verts.new((radius * math.cos(TAU * i / segments),
                          radius * math.sin(TAU * i / segments), 0))
            for i in range(segments)]
    for i in range(segments):
        bm.faces.new((center, ring[i], ring[(i + 1) % segments]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def annulus_bm(inner_r, outer_r, segments=64, thickness=0.02):
    """Flat ring band (planet rings, engine cowls) with two faces."""
    bm = bmesh.new()
    t = thickness * 0.5
    rings = []
    for r, z in ((inner_r, -t), (outer_r, -t), (outer_r, t), (inner_r, t)):
        rings.append([bm.verts.new((r * math.cos(TAU * i / segments),
                                    r * math.sin(TAU * i / segments), z))
                      for i in range(segments)])
    for k in range(4):
        a, b = rings[k], rings[(k + 1) % 4]
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def mirror_poly(poly):
    return [(-x, y) for x, y in reversed(poly)]


# ---------------------------------------------------------------------------
# Object creation
# ---------------------------------------------------------------------------
def add_object(name, bm, material=None, coll=None, loc=(0, 0, 0), rot=(0, 0, 0),
               scale=(1, 1, 1), smooth=False, uv_scale=None):
    scale_baked = False
    if scale != (1, 1, 1):
        for v in bm.verts:
            v.co.x *= scale[0]
            v.co.y *= scale[1]
            v.co.z *= scale[2]
        scale_baked = True
    bm.normal_update()
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    ob = bpy.data.objects.new(name, mesh)
    (coll or bpy.context.scene.collection).objects.link(ob)
    if material is not None:
        mesh.materials.append(material)
    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True
    ob.location = loc
    ob.rotation_euler = Euler(rot, 'XYZ')
    if uv_scale is not None:
        box_uv(ob, uv_scale)
    if scale_baked:
        ob.scale = (1, 1, 1)
    return ob


def box_uv(ob, scale=0.1):
    mesh = ob.data
    uv = mesh.uv_layers.new(name='UVMap')
    for poly in mesh.polygons:
        n = poly.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        a1, a2 = [(1, 2), (0, 2), (0, 1)][ax]
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            uv.data[li].uv = (co[a1] * scale, co[a2] * scale)
    return uv


def cylindrical_uv(ob, v_scale=0.1, u_repeat=1.0):
    """Wrap a texture around an object whose long axis is Y.

    Box projection stamps a separate (axis, coords) pair on every face, so a
    lofted hull shows the texture tile boundaries as a bright grid. A
    cylindrical projection follows the hull surface instead.
    """
    mesh = ob.data
    uv = mesh.uv_layers.new(name='UVMap')
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            u = math.atan2(co.x, co.z) / TAU + 0.5
            uv.data[li].uv = (u * u_repeat, co.y * v_scale)
    return uv


def sphere_uv(ob):
    mesh = ob.data
    uv = mesh.uv_layers.new(name='UVMap')
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            u = math.atan2(co.x, co.y) / TAU + 0.5
            v = math.asin(max(-1.0, min(1.0, co.z / max(1e-6, co.length)))) / math.pi + 0.5
            uv.data[li].uv = (u, v)
    return uv


def join(objects, name):
    objs = [o for o in objects if o is not None]
    if not objs:
        return None
    if len(objs) == 1:
        objs[0].name = name
        return objs[0]
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    return joined


def recalc_normals(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()


def parent_group(name, objects, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    empty = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(empty)
    empty.empty_display_type = 'PLAIN_AXES'
    empty.empty_display_size = 1.0
    for ob in objects:
        ob.parent = empty
        ob.matrix_parent_inverse = Matrix.Identity(4)
    empty.location = loc
    empty.rotation_euler = Euler(rot, 'XYZ')
    empty.scale = scale
    return empty


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def beam_object(name, start, end, radius, material, coll=None):
    a, b = Vector(start), Vector(end)
    d = b - a
    length = d.length
    if length < 1e-5:
        return None
    ob = add_object(name, cylinder_bm(radius, radius, length, 8), material,
                    coll=coll, loc=tuple((a + b) * 0.5), smooth=True)
    ob.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    return ob
