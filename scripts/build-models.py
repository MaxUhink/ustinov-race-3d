"""Builds all low-poly PBR .glb models for Ustinov-Rennen 3D using Blender 5.2.

Coordinate convention in Blender (exported with export_yup=True):
  +X = forward, +Z = up (ground at Z = 0), -Y = right (+Z in Three.js).
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(SCRIPT_DIR)
OUT_DIR = os.path.join(ROOT_DIR, 'public', 'assets', 'models')
PREVIEW_PNG = os.environ.get(
    'MODEL_PREVIEW_PNG',
    r'C:\Users\maxba\.gemini\antigravity\brain\9cddde1d-3a2b-4ab8-b4ff-5174059eb01e\models_preview.png',
)
BLEND_PATH = os.path.join(SCRIPT_DIR, 'ustinov_models.blend')
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, roughness=0.5, metallic=0.0, coat=0.0, emit=None, emit_strength=0.0, alpha=1.0):
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
    if 'Alpha' in bsdf.inputs and alpha < 1.0:
        bsdf.inputs['Alpha'].default_value = alpha
        m.blend_method = 'BLEND' if hasattr(m, 'blend_method') else m.blend_method
    if emit is not None and 'Emission Color' in bsdf.inputs:
        bsdf.inputs['Emission Color'].default_value = (*emit, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emit_strength
    return m


def make_palette():
    return {
        'primary': make_mat('Paint_Primary', (0.85, 0.16, 0.16), roughness=0.25, metallic=0.25, coat=0.75),
        'dark': make_mat('Paint_Dark', (0.45, 0.08, 0.08), roughness=0.32, metallic=0.20, coat=0.55),
        'light': make_mat('Paint_Light', (0.95, 0.55, 0.55), roughness=0.28, metallic=0.18, coat=0.60),
        'brake': make_mat('BrakeLight', (0.88, 0.12, 0.12), roughness=0.25, metallic=0.10, emit=(0.6, 0.02, 0.02), emit_strength=0.8),
        'head': make_mat('Headlight', (1.0, 0.96, 0.80), roughness=0.15, emit=(1.0, 0.95, 0.72), emit_strength=1.8),
        'glass': make_mat('Glass', (0.08, 0.14, 0.22), roughness=0.06, metallic=0.18, coat=1.0),
        'glass_clear': make_mat('GlassClear', (0.28, 0.45, 0.65), roughness=0.08, metallic=0.1, coat=0.9, alpha=0.65),
        'tire': make_mat('Tire', (0.08, 0.085, 0.095), roughness=0.86, metallic=0.02),
        'rim': make_mat('Rim', (0.76, 0.80, 0.84), roughness=0.22, metallic=0.88),
        'trim': make_mat('Trim', (0.11, 0.12, 0.14), roughness=0.48, metallic=0.10),
        'chrome': make_mat('Chrome', (0.86, 0.89, 0.92), roughness=0.12, metallic=0.95),
        'stripe': make_mat('Stripe', (0.96, 0.96, 0.97), roughness=0.25, coat=0.6),
        'skin': make_mat('Skin', (0.92, 0.72, 0.55), roughness=0.65),
        'rider': make_mat('RiderCloth', (0.18, 0.24, 0.32), roughness=0.72),
        'saddle': make_mat('Saddle', (0.36, 0.20, 0.10), roughness=0.60),
        'hoof': make_mat('Hoof', (0.14, 0.11, 0.09), roughness=0.70),
        'mane': make_mat('Mane', (0.22, 0.13, 0.08), roughness=0.80),
        'acorn': make_mat('Acorn', (0.58, 0.38, 0.18), roughness=0.55),
        'acorn_cap': make_mat('AcornCap', (0.32, 0.20, 0.10), roughness=0.82),
        'snail_foot': make_mat('SnailFoot', (0.78, 0.68, 0.48), roughness=0.55),
        'eye': make_mat('EyeBlack', (0.04, 0.04, 0.04), roughness=0.12, coat=0.8),
        'nose': make_mat('PinkNose', (0.88, 0.52, 0.54), roughness=0.45),
        'bark': make_mat('Bark', (0.35, 0.23, 0.14), roughness=0.90),
        'foliage1': make_mat('Foliage1', (0.24, 0.50, 0.18), roughness=0.78),
        'foliage2': make_mat('Foliage2', (0.30, 0.58, 0.22), roughness=0.78),
        'pole': make_mat('PoleMetal', (0.36, 0.39, 0.43), roughness=0.40, metallic=0.65),
        'lamp_glow': make_mat('LampGlow', (1.0, 0.92, 0.70), roughness=0.15, emit=(1.0, 0.88, 0.58), emit_strength=2.4),
        'gold': make_mat('TrophyGold', (0.95, 0.74, 0.18), roughness=0.18, metallic=0.92, coat=0.5),
        'marble': make_mat('MarbleDark', (0.12, 0.13, 0.15), roughness=0.35, coat=0.4),
        'banana_yellow': make_mat('BananaYellow', (0.98, 0.82, 0.05), roughness=0.42, coat=0.25),
        'rocket_glow': make_mat('RocketGlow', (1.0, 0.45, 0.08), roughness=0.20, emit=(1.0, 0.45, 0.05), emit_strength=2.8),
    }


def link_obj(obj, col=None):
    if col is None:
        col = bpy.context.scene.collection
    col.objects.link(obj)
    return obj


def make_mesh_obj(name, bm, mat, loc=(0, 0, 0), rot=(0, 0, 0), smooth=True, bevel=0.0, bevel_segs=2, edge_split=0.0):
    mesh = bpy.data.meshes.new(name + '_Mesh')
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    if mat is not None:
        obj.data.materials.append(mat)
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    if bevel > 0:
        mod = obj.modifiers.new('Bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = bevel_segs
        mod.limit_method = 'ANGLE'
        mod.angle_limit = math.radians(32)
    if edge_split > 0:
        mod = obj.modifiers.new('EdgeSplit', 'EDGE_SPLIT')
        mod.split_angle = math.radians(edge_split)
    link_obj(obj)
    return obj


def add_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.03, segs=2, smooth=True, edge_split=42.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return make_mesh_obj(name, bm, mat, loc=loc, rot=rot, smooth=smooth, bevel=bevel, bevel_segs=segs, edge_split=edge_split)


def add_cyl(name, r1, r2, depth, segs=16, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, smooth=True, edge_split=45.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    return make_mesh_obj(name, bm, mat, loc=loc, rot=rot, smooth=smooth, edge_split=edge_split)


def add_sphere(name, scale, segs=14, rings=10, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    return make_mesh_obj(name, bm, mat, loc=loc, rot=rot, smooth=smooth)


def add_profile_extrude(name, xz_pts, width, mat, loc=(0, 0, 0), bevel=0.05, segs=2, edge_split=42.0):
    """Creates a symmetric extruded body along Y from a 2D (x, z) side profile."""
    bm = bmesh.new()
    hw = width / 2.0
    front = [bm.verts.new((x, -hw, z)) for (x, z) in xz_pts]
    back = [bm.verts.new((x, hw, z)) for (x, z) in xz_pts]
    bm.faces.new(front)
    bm.faces.new(list(reversed(back)))
    n = len(xz_pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([front[i], back[i], back[j], front[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make_mesh_obj(name, bm, mat, loc=loc, smooth=True, bevel=bevel, bevel_segs=segs, edge_split=edge_split)


def apply_and_join(objs, new_name, origin=(0, 0, 0)):
    bpy.ops.object.select_all(action='DESELECT')
    deps = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        for mod in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = new_name
    if origin != (0, 0, 0):
        bpy.context.scene.cursor.location = origin
        bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    else:
        bpy.context.scene.cursor.location = (0, 0, 0)
        bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    return joined


def build_wheel(name, loc, r, w, M, spokes=5):
    parts = []
    # Tire (torus-like beveled cylinder)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=20, radius1=r, radius2=r, depth=w)
    tire = make_mesh_obj(name + '_t', bm, M['tire'], loc=(0, 0, 0), rot=(math.pi / 2, 0, 0), smooth=True, bevel=min(0.06, w * 0.2), bevel_segs=2, edge_split=50)
    parts.append(tire)
    # Recessed inner rim disc
    rim = add_cyl(name + '_r', r * 0.64, r * 0.64, w * 0.86, segs=18, loc=(0, 0, 0), rot=(math.pi / 2, 0, 0), mat=M['rim'])
    parts.append(rim)
    # Hub center
    hub = add_cyl(name + '_h', r * 0.22, r * 0.22, w * 1.06, segs=12, loc=(0, 0, 0), rot=(math.pi / 2, 0, 0), mat=M['chrome'])
    parts.append(hub)
    # Symmetrical 5 spokes visible on both sides
    for i in range(spokes):
        a = i * 2.0 * math.pi / spokes
        cx = math.cos(a) * r * 0.34
        cz = math.sin(a) * r * 0.34
        sp = add_box(f'{name}_s{i}', (r * 0.56, w * 1.02, r * 0.14), loc=(cx, 0, cz), rot=(0, -a, 0), mat=M['rim'], bevel=0.01, segs=1)
        parts.append(sp)
    wobj = apply_and_join(parts, name, origin=(0, 0, 0))
    wobj.location = loc
    return wobj


def build_rider(parts, x, z, jacket_mat, helmet_mat, M, lean=0.45, arm_target=None):
    # Torso
    parts.append(add_box('r_torso', (0.40, 0.50, 0.66), loc=(x, 0, z + 0.34), rot=(0, lean, 0), mat=jacket_mat, bevel=0.08, segs=2))
    # Helmet
    hx = x + math.sin(lean) * 0.44 + 0.08
    hz = z + math.cos(lean) * 0.44 + 0.40
    parts.append(add_sphere('r_helm', (0.24, 0.22, 0.23), segs=14, rings=10, loc=(hx, 0, hz), mat=helmet_mat))
    # Visor
    parts.append(add_box('r_vis', (0.14, 0.28, 0.11), loc=(hx + 0.15, 0, hz - 0.02), rot=(0, 0.2, 0), mat=M['glass'], bevel=0.02, segs=1))
    # Arms reaching to handlebars / reins
    if arm_target is not None:
        tx, ty_abs, tz = arm_target
        sx = x + math.sin(lean) * 0.25
        sz = z + 0.56
        for s in (-1, 1):
            dx, dy, dz = tx - sx, s * (ty_abs - 0.24), tz - sz
            L = math.sqrt(dx * dx + dy * dy + dz * dz)
            rot = Vector((dx, dy, dz)).to_track_quat('Z', 'Y').to_euler()
            parts.append(add_cyl(f'r_arm_{s}', 0.055, 0.045, L, segs=8, loc=((sx + tx) / 2, s * (0.24 + ty_abs) / 2, (sz + tz) / 2), rot=rot, mat=jacket_mat))


def export_glb(objs, filename):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
    )
    return path


def build_auto(M):
    # Hatchback / sporty compact: length ~4.2 m, width ~1.84 m
    parts = []
    profile = [
        (-2.05, 0.28), (-2.08, 0.72), (-1.65, 0.92), (-1.35, 1.42),
        (0.28, 1.44), (0.98, 0.96), (1.92, 0.78), (2.08, 0.56),
        (2.04, 0.26),
    ]
    parts.append(add_profile_extrude('body', profile, 1.80, M['primary'], bevel=0.07, segs=2))
    # Front & rear dark bumpers
    parts.append(add_box('f_bump', (0.16, 1.78, 0.22), loc=(2.05, 0, 0.34), mat=M['trim'], bevel=0.04))
    parts.append(add_box('r_bump', (0.16, 1.78, 0.22), loc=(-2.05, 0, 0.34), mat=M['trim'], bevel=0.04))
    # Grille
    parts.append(add_box('grille', (0.08, 0.90, 0.20), loc=(2.10, 0, 0.56), mat=M['chrome'], bevel=0.02, segs=1))
    # Exhaust pipe (left side -> +Y in Blender -> -Z in Three.js)
    parts.append(add_cyl('exh', 0.06, 0.06, 0.22, segs=10, loc=(-2.12, 0.52, 0.28), rot=(0, math.pi / 2, 0), mat=M['chrome']))
    # Windshields & side windows
    parts.append(add_box('ws_f', (0.06, 1.44, 0.58), loc=(0.64, 0, 1.18), rot=(0, -0.82, 0), mat=M['glass'], bevel=0.02, segs=1))
    parts.append(add_box('ws_r', (0.06, 1.42, 0.48), loc=(-1.48, 0, 1.18), rot=(0, 0.62, 0), mat=M['glass'], bevel=0.02, segs=1))
    for s in (-1, 1):
        parts.append(add_box(f'win_{s}', (1.38, 0.06, 0.38), loc=(-0.48, s * 0.89, 1.16), mat=M['glass'], bevel=0.02, segs=1))
        parts.append(add_box(f'mir_{s}', (0.18, 0.16, 0.11), loc=(0.72, s * 0.98, 0.95), mat=M['dark'], bevel=0.03))
        parts.append(add_box(f'hl_{s}', (0.08, 0.34, 0.16), loc=(2.05, s * 0.62, 0.62), mat=M['head'], bevel=0.02, segs=1))
        parts.append(add_box(f'tl_{s}', (0.08, 0.32, 0.16), loc=(-2.06, s * 0.62, 0.68), mat=M['brake'], bevel=0.02, segs=1))
    # Subtle roof spoiler
    parts.append(add_box('spoil', (0.28, 1.56, 0.07), loc=(-1.45, 0, 1.46), rot=(0, -0.15, 0), mat=M['dark'], bevel=0.02, segs=1))

    chassis = apply_and_join(parts, 'Chassis')
    wheels = [
        build_wheel('Wheel_FL', (1.30, 0.86, 0.38), 0.38, 0.28, M),
        build_wheel('Wheel_FR', (1.30, -0.86, 0.38), 0.38, 0.28, M),
        build_wheel('Wheel_RL', (-1.30, 0.86, 0.38), 0.38, 0.28, M),
        build_wheel('Wheel_RR', (-1.30, -0.86, 0.38), 0.38, 0.28, M),
    ]
    return [chassis, *wheels]


def build_sport(M):
    # Sleek low supercar: length ~4.4 m, width ~1.92 m
    parts = []
    lower_prof = [
        (-2.18, 0.22), (-2.22, 0.72), (-1.50, 0.86), (-0.75, 0.88),
        (0.70, 0.84), (1.95, 0.62), (2.22, 0.38), (2.18, 0.20),
    ]
    parts.append(add_profile_extrude('lower', lower_prof, 1.90, M['primary'], bevel=0.06, segs=2))
    # Cabin teardrop
    cab_prof = [(-1.35, 0.76), (-0.65, 1.16), (0.30, 1.16), (1.00, 0.76)]
    parts.append(add_profile_extrude('cabin', cab_prof, 1.38, M['glass'], bevel=0.06, segs=2))
    # Roof cap
    parts.append(add_box('roof', (0.90, 1.24, 0.08), loc=(-0.18, 0, 1.16), mat=M['primary'], bevel=0.03, segs=1))
    # Dual racing stripes
    for s in (-1, 1):
        parts.append(add_box(f'str_f{s}', (1.28, 0.16, 0.03), loc=(1.42, s * 0.22, 0.73), rot=(0, 0.17, 0), mat=M['stripe'], bevel=0.005, segs=1))
        parts.append(add_box(f'str_r{s}', (0.72, 0.16, 0.03), loc=(-1.72, s * 0.22, 0.82), rot=(0, -0.14, 0), mat=M['stripe'], bevel=0.005, segs=1))
        parts.append(add_box(f'hl_{s}', (0.10, 0.34, 0.11), loc=(2.12, s * 0.65, 0.48), rot=(0, 0.25, 0), mat=M['head'], bevel=0.02, segs=1))
        parts.append(add_box(f'tl_{s}', (0.06, 0.42, 0.09), loc=(-2.21, s * 0.60, 0.60), mat=M['brake'], bevel=0.01, segs=1))
        parts.append(add_box(f'wing_p{s}', (0.16, 0.06, 0.42), loc=(-2.05, s * 0.56, 0.96), mat=M['trim'], bevel=0.01, segs=1))
        parts.append(add_box(f'intake_{s}', (0.72, 0.12, 0.28), loc=(-0.60, s * 0.94, 0.56), mat=M['trim'], bevel=0.02, segs=1))
        parts.append(add_cyl(f'exh_{s}', 0.06, 0.06, 0.18, segs=10, loc=(-2.24, s * 0.45, 0.32), rot=(0, math.pi / 2, 0), mat=M['chrome']))
    # Front splitter, rear diffuser, GT wing
    parts.append(add_box('split', (0.26, 1.92, 0.06), loc=(2.18, 0, 0.20), mat=M['trim'], bevel=0.02, segs=1))
    parts.append(add_box('diff', (0.18, 1.72, 0.16), loc=(-2.18, 0, 0.28), mat=M['trim'], bevel=0.02, segs=1))
    parts.append(add_box('wing', (0.36, 1.98, 0.06), loc=(-2.12, 0, 1.18), rot=(0, 0.08, 0), mat=M['trim'], bevel=0.02, segs=1))

    chassis = apply_and_join(parts, 'Chassis')
    wheels = [
        build_wheel('Wheel_FL', (1.36, 0.88, 0.36), 0.36, 0.28, M),
        build_wheel('Wheel_FR', (1.36, -0.88, 0.36), 0.36, 0.28, M),
        build_wheel('Wheel_RL', (-1.36, 0.90, 0.40), 0.40, 0.38, M),
        build_wheel('Wheel_RR', (-1.36, -0.90, 0.40), 0.40, 0.38, M),
    ]
    return [chassis, *wheels]


def build_moto(M):
    parts = []
    # Main fairing + tank + tail cowl
    parts.append(add_profile_extrude('fair', [(-1.35, 0.85), (-0.75, 1.05), (-0.15, 0.82), (0.60, 1.08), (1.35, 0.95), (1.45, 0.65), (0.40, 0.42), (-0.90, 0.50)], 0.48, M['primary'], bevel=0.05, segs=2))
    # Front fork & handlebars
    parts.append(add_cyl('fork', 0.06, 0.06, 1.05, segs=10, loc=(1.12, 0, 0.84), rot=(0, -0.42, 0), mat=M['chrome']))
    parts.append(add_cyl('hbar', 0.03, 0.03, 0.72, segs=8, loc=(0.86, 0, 1.24), rot=(math.pi / 2, 0, 0), mat=M['trim']))
    parts.append(add_box('ws', (0.06, 0.42, 0.36), loc=(1.22, 0, 1.22), rot=(0, -0.58, 0), mat=M['glass_clear'], bevel=0.01, segs=1))
    parts.append(add_box('hl', (0.10, 0.26, 0.14), loc=(1.44, 0, 0.90), mat=M['head'], bevel=0.02, segs=1))
    parts.append(add_box('tl', (0.08, 0.18, 0.10), loc=(-1.36, 0, 0.95), mat=M['brake'], bevel=0.01, segs=1))
    parts.append(add_cyl('exh', 0.07, 0.05, 1.0, segs=10, loc=(-0.85, -0.30, 0.52), rot=(0, 1.35, 0), mat=M['chrome']))
    build_rider(parts, -0.15, 0.98, M['dark'], M['light'], M, lean=0.58, arm_target=(0.86, 0.32, 1.24))
    chassis = apply_and_join(parts, 'Chassis')
    wf = build_wheel('Wheel_F', (1.35, 0, 0.40), 0.40, 0.20, M)
    wr = build_wheel('Wheel_R', (-1.35, 0, 0.42), 0.42, 0.26, M)
    return [chassis, wf, wr]


def build_scooter(M):
    parts = []
    parts.append(add_box('deck', (1.75, 0.36, 0.09), loc=(0.0, 0, 0.24), mat=M['trim'], bevel=0.02, segs=1))
    parts.append(add_cyl('stem', 0.04, 0.045, 1.22, segs=10, loc=(0.86, 0, 0.85), rot=(0, -0.15, 0), mat=M['trim']))
    parts.append(add_cyl('bar', 0.03, 0.03, 0.68, segs=8, loc=(0.78, 0, 1.44), rot=(math.pi / 2, 0, 0), mat=M['chrome']))
    parts.append(add_box('hl', (0.08, 0.12, 0.09), loc=(0.88, 0, 1.38), mat=M['head'], bevel=0.01, segs=1))
    # Standing rider legs + backpack + helmet
    for s in (-1, 1):
        parts.append(add_box(f'leg_{s}', (0.16, 0.15, 0.78), loc=(0.0, s * 0.11, 0.66), mat=M['rider'], bevel=0.03, segs=1))
    parts.append(add_box('pack', (0.24, 0.40, 0.46), loc=(-0.24, 0, 1.32), mat=M['dark'], bevel=0.05, segs=2))
    build_rider(parts, 0.02, 1.05, M['primary'], M['light'], M, lean=0.14, arm_target=(0.78, 0.30, 1.44))
    chassis = apply_and_join(parts, 'Chassis')
    wf = build_wheel('Wheel_F', (0.95, 0, 0.19), 0.19, 0.11, M, spokes=4)
    wr = build_wheel('Wheel_R', (-0.90, 0, 0.19), 0.19, 0.11, M, spokes=4)
    return [chassis, wf, wr]


def build_bike(M):
    parts = []
    # Tubular diamond frame
    parts.append(add_cyl('top', 0.035, 0.035, 1.15, segs=8, loc=(0.15, 0, 0.92), rot=(0, math.pi / 2 + 0.08, 0), mat=M['primary']))
    parts.append(add_cyl('down', 0.04, 0.04, 1.22, segs=8, loc=(0.25, 0, 0.65), rot=(0, 1.05, 0), mat=M['primary']))
    parts.append(add_cyl('seat', 0.035, 0.035, 0.85, segs=8, loc=(-0.38, 0, 0.75), rot=(0, -0.28, 0), mat=M['primary']))
    parts.append(add_cyl('fork', 0.032, 0.032, 0.82, segs=8, loc=(0.95, 0, 0.76), rot=(0, -0.35, 0), mat=M['primary']))
    parts.append(add_cyl('hbar', 0.025, 0.025, 0.62, segs=8, loc=(0.82, 0, 1.14), rot=(math.pi / 2, 0, 0), mat=M['trim']))
    parts.append(add_box('sad', (0.34, 0.18, 0.08), loc=(-0.48, 0, 1.16), mat=M['trim'], bevel=0.02, segs=1))
    for s in (-1, 1):
        parts.append(add_box(f'leg_{s}', (0.14, 0.14, 0.62), loc=(-0.15, s * 0.14, 0.68), rot=(0, 0.25, 0), mat=M['rider'], bevel=0.03, segs=1))
    build_rider(parts, -0.22, 1.02, M['primary'], M['light'], M, lean=0.48, arm_target=(0.82, 0.28, 1.14))
    chassis = apply_and_join(parts, 'Chassis')

    def bike_wheel(name, x):
        wp = []
        bm = bmesh.new()
        # Thin tire ring via bevelled circle/torus approximation
        segs = 22
        r, tr = 0.45, 0.048
        for i in range(segs):
            a0 = i * 2 * math.pi / segs
            a1 = (i + 1) * 2 * math.pi / segs
            cx, cz = math.cos((a0 + a1) / 2) * r, math.sin((a0 + a1) / 2) * r
            seg_len = 2 * r * math.sin(math.pi / segs) * 1.08
            wp.append(add_box(f'{name}_t{i}', (tr * 2, tr * 2, seg_len), loc=(cx, 0, cz), rot=(0, -(a0 + a1) / 2, 0), mat=M['tire'], bevel=0.01, segs=1))
        bm.free()
        for i in range(4):
            a = i * math.pi / 4
            wp.append(add_box(f'{name}_sp{i}', (0.025, 0.025, r * 1.88), loc=(0, 0, 0), rot=(0, a, 0), mat=M['chrome'], bevel=0, segs=1))
        wp.append(add_cyl(name + '_hub', 0.06, 0.06, 0.12, segs=10, loc=(0, 0, 0), rot=(math.pi / 2, 0, 0), mat=M['chrome']))
        wobj = apply_and_join(wp, name, origin=(0, 0, 0))
        wobj.location = (x, 0, 0.45)
        return wobj

    return [chassis, bike_wheel('Wheel_F', 1.15), bike_wheel('Wheel_R', -1.15)]


def build_horse(M):
    parts = []
    # Sculpted barrel torso + chest + hindquarters
    parts.append(add_sphere('torso', (1.15, 0.44, 0.48), segs=16, rings=10, loc=(0.0, 0, 1.28), mat=M['primary']))
    parts.append(add_sphere('chest', (0.48, 0.42, 0.46), segs=12, rings=8, loc=(0.75, 0, 1.32), mat=M['primary']))
    parts.append(add_sphere('rump', (0.50, 0.44, 0.46), segs=12, rings=8, loc=(-0.72, 0, 1.30), mat=M['primary']))
    # Arched neck & sculpted head
    parts.append(add_cyl('neck', 0.24, 0.34, 0.95, segs=12, loc=(1.12, 0, 1.72), rot=(0, 0.55, 0), mat=M['primary']))
    parts.append(add_box('head', (0.72, 0.26, 0.30), loc=(1.58, 0, 2.02), rot=(0, 0.38, 0), mat=M['primary'], bevel=0.08, segs=2))
    parts.append(add_box('blaze', (0.48, 0.08, 0.06), loc=(1.68, 0, 2.12), rot=(0, 0.38, 0), mat=M['stripe'], bevel=0.02, segs=1))
    for s in (-1, 1):
        parts.append(add_cyl(f'ear_{s}', 0.02, 0.06, 0.22, segs=6, loc=(1.38, s * 0.10, 2.28), rot=(s * 0.2, -0.2, 0), mat=M['dark']))
    # Mane
    parts.append(add_box('mane', (0.18, 0.10, 0.78), loc=(1.02, 0, 1.85), rot=(0, 0.55, 0), mat=M['mane'], bevel=0.03, segs=1))
    # Saddle + pad + jockey
    parts.append(add_box('pad', (0.86, 0.96, 0.06), loc=(-0.05, 0, 1.75), mat=M['stripe'], bevel=0.02, segs=1))
    parts.append(add_box('sad', (0.64, 0.56, 0.14), loc=(-0.05, 0, 1.82), mat=M['saddle'], bevel=0.04, segs=2))
    build_rider(parts, -0.10, 1.88, M['rider'], M['light'], M, lean=0.22, arm_target=(0.90, 0.20, 1.80))
    chassis = apply_and_join(parts, 'Chassis')

    def horse_leg(name, x, y):
        lp = [
            add_cyl(name + '_up', 0.11, 0.09, 0.55, segs=10, loc=(x, y, 0.80), mat=M['dark']),
            add_cyl(name + '_lo', 0.08, 0.065, 0.50, segs=10, loc=(x, y, 0.34), mat=M['dark']),
            add_cyl(name + '_hf', 0.09, 0.075, 0.14, segs=10, loc=(x, y, 0.07), mat=M['hoof']),
        ]
        return apply_and_join(lp, name, origin=(x, y, 1.05))

    legs = [
        horse_leg('Leg_FL', 0.78, 0.28),
        horse_leg('Leg_FR', 0.78, -0.28),
        horse_leg('Leg_RL', -0.78, 0.28),
        horse_leg('Leg_RR', -0.78, -0.28),
    ]
    tail = apply_and_join([add_cyl('t_a', 0.06, 0.11, 0.82, segs=8, loc=(-1.28, 0, 1.12), rot=(0, -0.48, 0), mat=M['mane'])], 'Tail', origin=(-1.08, 0, 1.40))
    return [chassis, *legs, tail]


def build_squirrel(M):
    parts = []
    # Plump body + chest + rounded head
    parts.append(add_sphere('torso', (0.78, 0.44, 0.48), segs=16, rings=10, loc=(0.05, 0, 0.52), rot=(0, -0.18, 0), mat=M['primary']))
    parts.append(add_sphere('belly', (0.56, 0.34, 0.36), segs=12, rings=8, loc=(0.18, 0, 0.44), mat=M['light']))
    parts.append(add_sphere('head', (0.40, 0.36, 0.36), segs=14, rings=10, loc=(0.82, 0, 0.86), mat=M['primary']))
    for s in (-1, 1):
        parts.append(add_sphere(f'ear_{s}', (0.10, 0.08, 0.22), segs=10, rings=8, loc=(0.76, s * 0.18, 1.24), rot=(s * 0.22, -0.15, 0), mat=M['dark']))
        parts.append(add_sphere(f'eye_{s}', (0.06, 0.05, 0.06), segs=8, rings=6, loc=(1.14, s * 0.15, 0.96), mat=M['eye']))
        parts.append(add_sphere(f'foot_{s}', (0.24, 0.12, 0.10), segs=10, rings=6, loc=(-0.32, s * 0.30, 0.10), mat=M['dark']))
        parts.append(add_sphere(f'paw_{s}', (0.16, 0.10, 0.10), segs=8, rings=6, loc=(0.72, s * 0.22, 0.56), mat=M['dark']))
    parts.append(add_sphere('nose', (0.06, 0.06, 0.05), segs=8, rings=6, loc=(1.22, 0, 0.84), mat=M['nose']))
    # Acorn held in front
    parts.append(add_sphere('acorn', (0.16, 0.15, 0.18), segs=10, rings=8, loc=(1.02, 0, 0.52), mat=M['acorn']))
    parts.append(add_sphere('acap', (0.17, 0.16, 0.09), segs=10, rings=6, loc=(1.02, 0, 0.65), mat=M['acorn_cap']))
    body = apply_and_join(parts, 'Body')

    # Bushy curved S-tail
    tp = [
        add_sphere('t1', (0.34, 0.28, 0.48), segs=12, rings=8, loc=(-0.82, 0, 0.86), rot=(0, -0.45, 0), mat=M['primary']),
        add_sphere('t2', (0.38, 0.32, 0.54), segs=12, rings=8, loc=(-1.05, 0, 1.38), rot=(0, 0.25, 0), mat=M['primary']),
        add_sphere('t3', (0.32, 0.26, 0.36), segs=12, rings=8, loc=(-0.88, 0, 1.82), rot=(0, 0.65, 0), mat=M['light']),
    ]
    tail = apply_and_join(tp, 'Tail', origin=(-0.62, 0, 0.60))
    return [body, tail]


def build_snail(M):
    parts = []
    # Smooth foot + tapered head + eyestalks
    parts.append(add_sphere('foot', (1.75, 0.42, 0.24), segs=18, rings=10, loc=(0.15, 0, 0.24), mat=M['snail_foot']))
    parts.append(add_sphere('head', (0.42, 0.30, 0.28), segs=12, rings=8, loc=(1.68, 0, 0.40), mat=M['snail_foot']))
    for s in (-1, 1):
        parts.append(add_cyl(f'stalk_{s}', 0.04, 0.025, 0.62, segs=8, loc=(1.88, s * 0.16, 0.72), rot=(s * 0.18, 0.35, 0), mat=M['snail_foot']))
        parts.append(add_sphere(f'eye_{s}', (0.08, 0.08, 0.08), segs=10, rings=8, loc=(1.98, s * 0.22, 1.02), mat=M['eye']))
    body = apply_and_join(parts, 'Body')

    # True smooth 3D helical spiral shell using lofted rings in bmesh
    bm = bmesh.new()
    turns, steps, r_segs = 2.35, 42, 10
    rings = []
    for i in range(steps):
        u = i / (steps - 1)
        ang = u * turns * 2.0 * math.pi
        rad = 0.78 * (1.0 - 0.86 * u)
        tube = 0.43 * (1.0 - 0.84 * u) + 0.04
        cx = -0.25 + math.cos(ang) * rad
        cz = 0.96 + math.sin(ang) * rad
        cy = (u - 0.15) * 0.56
        tx, tz = -math.sin(ang), math.cos(ang)
        ring = []
        for j in range(r_segs):
            a = j * 2.0 * math.pi / r_segs
            ca, sa = math.cos(a), math.sin(a)
            # Local frame: radial = (cos(ang), 0, sin(ang)), side = (0, 1, 0)
            px = cx + math.cos(ang) * ca * tube
            pz = cz + math.sin(ang) * ca * tube
            py = cy + sa * tube * 0.88
            ring.append(bm.verts.new((px, py, pz)))
        rings.append((ring, u))
    for i in range(steps - 1):
        r0, u0 = rings[i]
        r1, _ = rings[i + 1]
        mat_idx = 0 if int(u0 * 12) % 3 else 1
        for j in range(r_segs):
            jn = (j + 1) % r_segs
            f = bm.faces.new([r0[j], r0[jn], r1[jn], r1[j]])
            f.material_index = mat_idx
    bm.faces.new(list(reversed(rings[0][0])))
    bm.faces.new(rings[-1][0])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    shell = make_mesh_obj('Shell', bm, M['primary'], smooth=True)
    shell.data.materials.append(M['dark'])
    return [body, shell]


def build_tree(M):
    # Tapered trunk with root flare + 5 organic multi-tone foliage clusters
    trunk = apply_and_join([
        add_cyl('tr', 0.26, 0.15, 1.9, segs=8, loc=(0, 0, 0.95), mat=M['bark'], smooth=False, edge_split=0),
    ], 'Trunk')
    fol = []
    clusters = [
        ((0.0, 0.0, 2.55), (1.05, 1.05, 0.92), 'foliage1'),
        ((0.55, 0.35, 2.25), (0.72, 0.70, 0.64), 'foliage2'),
        ((-0.55, 0.30, 2.30), (0.68, 0.68, 0.62), 'foliage1'),
        ((0.20, -0.55, 2.28), (0.70, 0.72, 0.62), 'foliage2'),
        ((-0.25, -0.35, 2.95), (0.66, 0.66, 0.58), 'foliage2'),
    ]
    for idx, (loc, sc, mk) in enumerate(clusters):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
        bmesh.ops.scale(bm, vec=sc, verts=bm.verts)
        fol.append(make_mesh_obj(f'f_{idx}', bm, M[mk], loc=loc, smooth=False))
    crown = apply_and_join(fol, 'Crown')
    return [trunk, crown]


def build_lamp(M):
    parts = [
        add_cyl('base', 0.18, 0.14, 0.5, segs=10, loc=(0, 0, 0.25), mat=M['trim']),
        add_cyl('pole', 0.11, 0.07, 6.2, segs=10, loc=(0, 0, 3.1), mat=M['pole']),
        add_cyl('arm', 0.06, 0.05, 1.6, segs=8, loc=(0.72, 0, 6.32), rot=(0, math.pi / 2 - 0.18, 0), mat=M['pole']),
        add_box('head', (0.56, 0.28, 0.12), loc=(1.48, 0, 6.46), mat=M['trim'], bevel=0.03, segs=1),
        add_box('bulb', (0.44, 0.20, 0.05), loc=(1.48, 0, 6.39), mat=M['lamp_glow'], bevel=0.01, segs=1),
    ]
    return [apply_and_join(parts, 'StreetLamp')]


def build_trophy(M):
    # Hollow lathed championship cup
    bm = bmesh.new()
    prof = [(0.0, 0.20), (0.24, 0.20), (0.14, 0.34), (0.10, 0.56), (0.18, 0.68), (0.42, 1.14), (0.45, 1.20), (0.39, 1.20), (0.35, 1.10), (0.14, 0.72), (0.0, 0.72)]
    verts = [bm.verts.new((r, 0, z)) for (r, z) in prof]
    edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=20)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cup = make_mesh_obj('cup', bm, M['gold'], smooth=True, edge_split=48.0)
    parts = [
        add_box('b1', (0.68, 0.68, 0.18), loc=(0, 0, 0.09), mat=M['marble'], bevel=0.02, segs=1),
        cup,
    ]
    for s in (-1, 1):
        parts.append(add_box(f'h_t{s}', (0.06, 0.20, 0.06), loc=(0, s * 0.44, 1.06), mat=M['gold'], bevel=0.02, segs=1))
        parts.append(add_box(f'h_s{s}', (0.06, 0.06, 0.30), loc=(0, s * 0.52, 0.92), mat=M['gold'], bevel=0.02, segs=1))
        parts.append(add_box(f'h_b{s}', (0.06, 0.22, 0.06), loc=(0, s * 0.41, 0.78), mat=M['gold'], bevel=0.02, segs=1))
    return [apply_and_join(parts, 'Trophy')]


def build_rocket(M):
    # Forward = +X, centered around (0,0,0), length ~1.8 m
    parts = [
        add_cyl('nose', 0.24, 0.01, 0.56, segs=14, loc=(0.66, 0, 0), rot=(0, math.pi / 2, 0), mat=M['primary']),
        add_cyl('body', 0.24, 0.24, 0.84, segs=14, loc=(-0.04, 0, 0), rot=(0, math.pi / 2, 0), mat=M['stripe']),
        add_cyl('band', 0.248, 0.248, 0.16, segs=14, loc=(0.24, 0, 0), rot=(0, math.pi / 2, 0), mat=M['primary']),
        add_cyl('noz', 0.15, 0.20, 0.22, segs=12, loc=(-0.56, 0, 0), rot=(0, math.pi / 2, 0), mat=M['trim']),
        add_sphere('glow', (0.14, 0.12, 0.12), segs=10, rings=6, loc=(-0.70, 0, 0), mat=M['rocket_glow']),
    ]
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2
        fy, fz = math.cos(a) * 0.27, math.sin(a) * 0.27
        parts.append(add_box(f'fin_{i}', (0.34, 0.04, 0.26), loc=(-0.38, fy, fz), rot=(a, -0.25, 0), mat=M['dark'], bevel=0.01, segs=1))
    return [apply_and_join(parts, 'Rocket')]


def build_banana(M):
    # Grounded at z = 0, curved banana + 3 splayed peel petals + stem tip
    parts = [
        add_sphere('core1', (0.18, 0.18, 0.34), segs=12, rings=8, loc=(0.0, 0, 0.44), rot=(0, 0.18, 0), mat=M['banana_yellow']),
        add_sphere('core2', (0.14, 0.14, 0.26), segs=12, rings=8, loc=(0.12, 0, 0.72), rot=(0, 0.48, 0), mat=M['banana_yellow']),
        add_cyl('stem', 0.05, 0.03, 0.16, segs=8, loc=(0.24, 0, 0.90), rot=(0, 0.62, 0), mat=M['bark']),
    ]
    for i in range(3):
        a = i * 2.0 * math.pi / 3.0 + 0.3
        ca, sa = math.cos(a), math.sin(a)
        parts.append(add_box(f'petal_{i}', (0.48, 0.22, 0.06), loc=(ca * 0.28, sa * 0.28, 0.14), rot=(0, 0.42, a), mat=M['banana_yellow'], bevel=0.025, segs=2))
        parts.append(add_box(f'tip_{i}', (0.24, 0.18, 0.05), loc=(ca * 0.48, sa * 0.48, 0.05), rot=(0, -0.15, a), mat=M['banana_yellow'], bevel=0.02, segs=1))
    return [apply_and_join(parts, 'Banana')]


def build_arch(M):
    # Twin beveled racing pillars at y = +1 / -1 + overhead gantry bar at z = 5.9 (scaled in Three.js)
    def pillar(name, y):
        pp = [
            add_box(name + '_b', (0.72, 0.56, 0.40), loc=(0, y, 0.20), mat=M['trim'], bevel=0.04, segs=1),
            add_box(name + '_m', (0.46, 0.38, 5.80), loc=(0, y, 3.10), mat=M['trim'], bevel=0.04, segs=1),
            add_box(name + '_s1', (0.49, 0.40, 0.45), loc=(0, y, 1.80), mat=M['primary'], bevel=0.02, segs=1),
            add_box(name + '_s2', (0.49, 0.40, 0.45), loc=(0, y, 2.50), mat=M['stripe'], bevel=0.02, segs=1),
            add_box(name + '_s3', (0.49, 0.40, 0.45), loc=(0, y, 3.20), mat=M['primary'], bevel=0.02, segs=1),
            add_box(name + '_cap', (0.56, 0.44, 0.34), loc=(0, y, 6.08), mat=M['primary'], bevel=0.04, segs=1),
        ]
        return apply_and_join(pp, name, origin=(0, y, 0))

    p_l = pillar('Pillar_L', 1.0)
    p_r = pillar('Pillar_R', -1.0)
    gp = [
        add_box('g_top', (0.56, 2.0, 0.46), loc=(0, 0, 5.92), mat=M['trim'], bevel=0.03, segs=1),
        add_box('g_str', (0.58, 2.0, 0.14), loc=(0, 0, 5.92), mat=M['primary'], bevel=0.01, segs=1),
    ]
    gantry = apply_and_join(gp, 'Gantry', origin=(0, 0, 0))
    return [p_l, p_r, gantry]


def build_ped_kid(M):
    # Stylized school child, grounded at z = 0, height ~1.38 m
    parts = [
        # Legs & shoes
        add_box('leg_l', (0.16, 0.16, 0.44), loc=(0, 0.11, 0.28), mat=M['rider'], bevel=0.03, segs=1),
        add_box('leg_r', (0.16, 0.16, 0.44), loc=(0, -0.11, 0.28), mat=M['rider'], bevel=0.03, segs=1),
        add_box('sh_l', (0.24, 0.17, 0.09), loc=(0.04, 0.11, 0.045), mat=M['trim'], bevel=0.02, segs=1),
        add_box('sh_r', (0.24, 0.17, 0.09), loc=(0.04, -0.11, 0.045), mat=M['trim'], bevel=0.02, segs=1),
        # Torso & arms
        add_box('torso', (0.30, 0.44, 0.46), loc=(0, 0, 0.72), mat=M['primary'], bevel=0.06, segs=2),
        add_box('arm_l', (0.13, 0.12, 0.38), loc=(0.02, 0.29, 0.72), rot=(0.15, 0, 0), mat=M['primary'], bevel=0.03, segs=1),
        add_box('arm_r', (0.13, 0.12, 0.38), loc=(0.02, -0.29, 0.72), rot=(-0.15, 0, 0), mat=M['primary'], bevel=0.03, segs=1),
        # Backpack
        add_box('pack', (0.18, 0.34, 0.38), loc=(-0.22, 0, 0.74), mat=M['light'], bevel=0.04, segs=2),
        # Head, eyes, cap
        add_sphere('head', (0.22, 0.22, 0.22), segs=14, rings=10, loc=(0, 0, 1.16), mat=M['skin']),
        add_sphere('eye_l', (0.035, 0.035, 0.04), segs=8, rings=6, loc=(0.20, 0.08, 1.18), mat=M['eye']),
        add_sphere('eye_r', (0.035, 0.035, 0.04), segs=8, rings=6, loc=(0.20, -0.08, 1.18), mat=M['eye']),
        add_sphere('cap', (0.23, 0.23, 0.15), segs=12, rings=8, loc=(-0.02, 0, 1.28), mat=M['dark']),
        add_box('visor', (0.18, 0.26, 0.04), loc=(0.16, 0, 1.26), rot=(0, 0.12, 0), mat=M['dark'], bevel=0.01, segs=1),
    ]
    return [apply_and_join(parts, 'PedKid')]


def build_ped_senior(M):
    # Stylized senior pedestrian with coat, white hair, and cane; grounded at z = 0, height ~1.68 m
    parts = [
        add_box('leg_l', (0.16, 0.16, 0.56), loc=(0, 0.12, 0.32), mat=M['trim'], bevel=0.03, segs=1),
        add_box('leg_r', (0.16, 0.16, 0.56), loc=(0, -0.12, 0.32), mat=M['trim'], bevel=0.03, segs=1),
        add_box('sh_l', (0.24, 0.17, 0.09), loc=(0.04, 0.12, 0.045), mat=M['trim'], bevel=0.02, segs=1),
        add_box('sh_r', (0.24, 0.17, 0.09), loc=(0.04, -0.12, 0.045), mat=M['trim'], bevel=0.02, segs=1),
        add_box('coat', (0.34, 0.48, 0.72), loc=(0, 0, 0.86), mat=M['primary'], bevel=0.06, segs=2),
        add_box('arm_l', (0.13, 0.12, 0.44), loc=(0.0, 0.31, 0.92), mat=M['primary'], bevel=0.03, segs=1),
        add_box('arm_r', (0.13, 0.12, 0.44), loc=(0.08, -0.31, 0.90), rot=(0, -0.32, 0), mat=M['primary'], bevel=0.03, segs=1),
        add_sphere('head', (0.22, 0.22, 0.23), segs=14, rings=10, loc=(0, 0, 1.44), mat=M['skin']),
        add_sphere('hair', (0.23, 0.23, 0.14), segs=12, rings=8, loc=(-0.03, 0, 1.56), mat=M['stripe']),
        add_sphere('eye_l', (0.035, 0.035, 0.04), segs=8, rings=6, loc=(0.20, 0.08, 1.46), mat=M['eye']),
        add_sphere('eye_r', (0.035, 0.035, 0.04), segs=8, rings=6, loc=(0.20, -0.08, 1.46), mat=M['eye']),
        # Walking cane
        add_cyl('cane', 0.035, 0.03, 0.88, segs=8, loc=(0.22, -0.34, 0.44), rot=(0, 0.10, 0), mat=M['bark']),
        add_box('cane_h', (0.16, 0.06, 0.06), loc=(0.20, -0.34, 0.88), mat=M['bark'], bevel=0.02, segs=1),
    ]
    return [apply_and_join(parts, 'PedSenior')]


def build_item_box(M):
    # Centered at (0,0,0), outer size 2.2 x 2.2 x 2.2 m: chrome frame + glowing tinted Core
    frame_parts = []
    t = 0.14
    L = 2.16
    for sx in (-1, 1):
        for sy in (-1, 1):
            frame_parts.append(add_box(f'vz_{sx}_{sy}', (t, t, L), loc=(sx * 1.02, sy * 1.02, 0), mat=M['chrome'], bevel=0.02, segs=1))
            frame_parts.append(add_box(f'vx_{sx}_{sy}', (L, t, t), loc=(0, sx * 1.02, sy * 1.02), mat=M['chrome'], bevel=0.02, segs=1))
            frame_parts.append(add_box(f'vy_{sx}_{sy}', (t, L, t), loc=(sx * 1.02, 0, sy * 1.02), mat=M['chrome'], bevel=0.02, segs=1))
    frame = apply_and_join(frame_parts, 'Frame')
    core = apply_and_join([add_box('c', (1.88, 1.88, 1.88), loc=(0, 0, 0), mat=M['primary'], bevel=0.08, segs=2)], 'Core')
    return [frame, core]


def main():
    reset_scene()
    M = make_palette()
    builders = [
        ('auto.glb', build_auto),
        ('sport.glb', build_sport),
        ('moto.glb', build_moto),
        ('scooter.glb', build_scooter),
        ('bike.glb', build_bike),
        ('horse.glb', build_horse),
        ('squirrel.glb', build_squirrel),
        ('snail.glb', build_snail),
        ('tree_oak.glb', build_tree),
        ('lamp.glb', build_lamp),
        ('trophy.glb', build_trophy),
        ('rocket.glb', build_rocket),
        ('banana.glb', build_banana),
        ('arch.glb', build_arch),
        ('ped_kid.glb', build_ped_kid),
        ('ped_senior.glb', build_ped_senior),
        ('item_box.glb', build_item_box),
    ]
    lineup = []
    for idx, (fname, fn) in enumerate(builders):
        objs = fn(M)
        path = export_glb(objs, fname)
        sz = os.path.getsize(path)
        print(f'EXPORTED {fname}: {sz} bytes')
        col = idx % 5
        row = idx // 5
        ox, oy = (col - 2.0) * 5.0, (1.5 - row) * 5.2
        for o in objs:
            o.location.x += ox
            o.location.y += oy
            lineup.append(o)

    # Save showcase .blend & render fast preview PNG
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    floor = add_box('StudioFloor', (36, 28, 0.2), loc=(0, 0, -0.1), mat=make_mat('Floor', (0.78, 0.84, 0.76), roughness=0.85), bevel=0, segs=0, smooth=False, edge_split=0)

    world = bpy.data.worlds.new('Sky')
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.58, 0.76, 0.94, 1.0)
    bg.inputs['Strength'].default_value = 0.9

    sun_data = bpy.data.lights.new('Sun', 'SUN')
    sun_data.energy = 3.2
    sun = bpy.data.objects.new('Sun', sun_data)
    sun.rotation_euler = Euler((math.radians(48), math.radians(18), math.radians(-35)), 'XYZ')
    link_obj(sun)

    cam_data = bpy.data.cameras.new('Cam')
    cam_data.lens = 34
    cam = bpy.data.objects.new('Cam', cam_data)
    cam.location = (20.0, -21.0, 13.5)
    direction = Vector((0.0, 0.0, 1.0)) - cam.location
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(cam)
    bpy.context.scene.camera = cam

    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 800
    scene.render.filepath = PREVIEW_PNG
    bpy.ops.render.render(write_still=True)
    print(f'PREVIEW_SAVED {PREVIEW_PNG}')


if __name__ == '__main__':
    main()
