"""Create and animate the Kuta crowd in Blender 4.4+ using MPFB's CC0 assets.

Run blender -b --factory-startup -P street/people/build_characters.py -- /path/to/assets.
The asset directory contains the mpfb2-master checkout and the extracted CC0 packs.
"""
from math import cos, pi, sin, sqrt
from pathlib import Path
import sys

import addon_utils
import bpy
from mathutils import Quaternion, Vector
from mathutils.geometry import convex_hull_2d

assets = Path(sys.argv[sys.argv.index("--") + 1])
output = Path(__file__).resolve().parents[2] / "public" / "street" / "people"
sys.path.insert(0, str(assets / "mpfb2-master" / "src"))
extension_path = bpy.utils.extension_path_user
bpy.utils.extension_path_user = lambda package, **kwargs: (
    str(assets / "profile") if package == "mpfb" else extension_path(package, **kwargs)
)
addon_utils.enable("mpfb", default_set=True)

from mpfb.services.exportservice import ExportService
from mpfb.services.humanservice import HumanService
from mpfb.services.targetservice import TargetService

X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
TAU = 2 * pi
characters = [
    # Shape, visible clothing and hair are varied independently.
    ("putu", 1, .51, .54, .47, (.92, .05, .03), "short02",
     ("namuhekam_male_polo_shirt", "cortu_jeans_shorts"), "sandals"),
    ("ayu", 0, .48, .46, .40, (.92, .03, .05), "ponytail01",
     ("toigo_camisole_top", "cortu_jeans_shorts"), "sandals"),
    ("made", 1, .59, .43, .56, (.77, .06, .17), "short01",
     ("elvs_crude_t-shirt_male", "cortu_cargo_pants"), "sneakers"),
    ("dewi", 0, .53, .44, .52, (.86, .07, .07), "long01",
     ("toigo_halter_dress_knee_length",), "sandals"),
    ("leo", 1, .47, .61, .46, (.08, .89, .03), "short03",
     ("elvs_crude_t-shirt_male", "cortu_jeans_shorts"), "sneakers"),
    ("nina", 0, .49, .5, .47, (.06, .88, .06), "bob01",
     ("toigo_keyhole_tank_top", "toigo_harem_pants"), "sandals"),
    ("amara", 0, .45, .52, .46, (.10, .11, .79), "afro01",
     ("joepal_crude_t-shirt_female", "cortu_jeans_shorts"), "sneakers"),
]
packs = ("makehuman_system_assets", "hair01", "pants01", "shirts01", "dress01")
files = {
    (file.stem.lower(), file.suffix.lower()): file
    for pack in packs
    for file in (assets / pack).rglob("*")
    if file.suffix.lower() in {".mhclo", ".mhmat"}
}


def asset(source, body, tag, name=None):
    path = files.get((source.lower(), ".mhclo"))
    if not path or path.suffix.lower() != ".mhclo":
        raise FileNotFoundError(source)
    mesh = HumanService.add_mhclo_asset(
        str(path), body, asset_type=tag, material_type="GAMEENGINE", subdiv_levels=0
    )
    mesh.name = name or tag
    for material in mesh.data.materials:
        if material:
            material.name = name or tag
    return mesh


def rig_clip(rig, name, frames, speed):
    """Bake a place-cycle. Foot targets move at the inverse of the travel speed in stance."""
    scene = bpy.context.scene
    action = bpy.data.actions.new(name)
    rig.animation_data_create()
    rig.animation_data.action = action
    pose = rig.pose.bones
    rest = {b.name: b.matrix_local.to_quaternion() for b in rig.data.bones}
    heads = {b.name: b.head_local.copy() for b in rig.data.bones}
    lengths = {b.name: b.length for b in rig.data.bones}
    settle = name in {"Idle", "Chat"}
    chat = name == "Chat"
    run = name == "Run"

    driven = ["Root", "pelvis", "spine_01", "spine_02", "head"]
    for side in ("l", "r"):
        driven.extend(f"{part}_{side}" for part in ("thigh", "calf", "foot", "upperarm", "lowerarm", "hand"))
    for bone in rig.pose.bones:
        bone.rotation_mode = "QUATERNION"
        bone.rotation_quaternion = Quaternion()
        bone.location = (0, 0, 0)

    for frame in range(frames + 1):
        p = frame / frames
        cycle = TAU * p
        world_delta = {}

        def set_delta(bone, delta):
            current = pose[bone]
            ancestor = current.parent
            while ancestor and ancestor.name not in world_delta:
                ancestor = ancestor.parent
            inherited = world_delta[ancestor.name] if ancestor else Quaternion()
            world_delta[bone] = delta
            current.rotation_quaternion = rest[bone].inverted() @ inherited.inverted() @ delta @ rest[bone]

        def aim(bone, direction):
            return (rest[bone] @ Y).rotation_difference(direction.normalized())

        # Shift the pelvis over a supporting hip, counter-rotate the rib cage,
        # and hold eyes upright while the body leans into the stride.
        bob = (.008 * sin(cycle) if settle else
               (-.009 if run else -.037) + (.036 if run else .016) * cos(2 * cycle))
        sway = (.022 if settle else .016) * sin(cycle)
        move = Vector((sway, 0, bob))
        pose["Root"].location = rest["Root"].inverted() @ move
        hip_yaw = Quaternion(Z, (.13 if run else .075) * cos(cycle) if not settle else .035 * sin(cycle))
        set_delta("Root", Quaternion())
        set_delta("pelvis", hip_yaw)
        lean = .17 if run else .035 if not settle else .012
        upper_delta = Quaternion(X, lean) @ Quaternion(Z, -.095 * cos(cycle) if not settle else .044 * sin(cycle))
        set_delta("spine_01", Quaternion(X, lean * .52) @ hip_yaw)
        set_delta("spine_02", upper_delta)
        set_delta("head", Quaternion(Z, (.20 if chat else .062) * sin(cycle)) @ Quaternion(X, .032 * sin(2 * cycle)))

        for side, offset in (("l", 0), ("r", .5)):
            sign = 1 if side == "l" else -1
            thigh, calf, foot = (f"{part}_{side}" for part in ("thigh", "calf", "foot"))
            hip = heads["pelvis"] + move + hip_yaw @ (heads[thigh] - heads["pelvis"])
            q = (p + offset) % 1
            stance = .36 if run else .60
            reach = speed * frames / 30 * stance / 2
            lift = 0
            pitch = 0
            travel = 0
            if not settle:
                if q < stance:
                    u = q / stance
                    travel = reach * (1 - 2 * u)
                    pitch = -.15 * max(0, 1 - 5 * u) + (.48 if run else .31) * max(0, 4 * u - 3)
                else:
                    u = (q - stance) / (1 - stance)
                    travel = reach * (2 * u - 1)
                    lift = (.29 if run else .11) * sin(pi * u)
                    pitch = .41 * cos(pi * u)
            target = Vector((heads[thigh].x * .93, heads[foot].y - travel, heads[foot].z + lift + abs(pitch) * .036))
            to_target = target - hip
            direction = to_target.normalized()
            a, b = lengths[thigh], lengths[calf]
            distance = min(a + b - .001, max(abs(a - b) + .001, to_target.length))
            along = (a * a + distance * distance - b * b) / (2 * distance)
            forward = -Y
            knee_plane = (forward - direction * direction.dot(forward)).normalized()
            knee = hip + direction * along + knee_plane * sqrt(max(0, a * a - along * along))
            ankle = hip + direction * distance
            set_delta(thigh, aim(thigh, knee - hip))
            set_delta(calf, aim(calf, ankle - knee))
            set_delta(foot, Quaternion(X, pitch))

            arm, forearm, hand = (f"{part}_{side}" for part in ("upperarm", "lowerarm", "hand"))
            arm_swing = 0 if settle else (.58 if run else .29) * cos(TAU * q)
            elbow_bend = (1.39 if run else .21 if not settle else .15) + max(0, -arm_swing) * .29
            if chat and side == "r":
                arm_swing = -.36 - .11 * sin(cycle)
                elbow_bend = .78 + .25 * sin(cycle + .4)
            arm_direction = Vector((sign * (.18 if run else .12), sin(arm_swing), -cos(arm_swing)))
            forearm_direction = Vector((-sign * .09, sin(arm_swing - elbow_bend), -cos(arm_swing - elbow_bend)))
            arm_delta = aim(arm, arm_direction)
            set_delta(arm, arm_delta)
            forearm_delta = aim(forearm, forearm_direction)
            # Align the palm with the forearm so relaxed hands do not splay during the cycle.
            hand_delta = aim(hand, forearm_direction + Vector((-sign * .07, -.05, 0)))
            set_delta(forearm, forearm_delta)
            set_delta(hand, hand_delta)

        pose["Root"].keyframe_insert("location", frame=frame + 1)
        for bone in driven:
            pose[bone].keyframe_insert("rotation_quaternion", frame=frame + 1)
    for curve in action.fcurves:
        for point in curve.keyframe_points:
            point.interpolation = "LINEAR"
    return action


def rigid_accessory(name, rig, bone, vertices, faces, color):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color, 1)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = .79
    mesh.materials.append(material)
    group = obj.vertex_groups.new(name=bone)
    group.add(list(range(len(vertices))), 1, "REPLACE")
    modifier = obj.modifiers.new("Skin", "ARMATURE")
    modifier.object = rig
    obj.parent = rig
    for face in mesh.polygons:
        face.use_smooth = True
    return obj


def flip_flops(body, rig):
    for side, sign in (("l", 1), ("r", -1)):
        sole = [Vector((v.co.x, v.co.y)) for v in body.data.vertices
                if .065 < sign * v.co.x < .28 and -.28 < v.co.y < .05 and v.co.z < .047]
        outline = [sole[index] for index in convex_hull_2d(sole)]
        center = sum(outline, Vector((0, 0))) / len(outline)
        outline = [center + (point - center) * 1.045 for point in outline]
        count = len(outline)
        vertices = [(point.x, point.y, z) for z in (-.013, .004) for point in outline]
        faces = [(i, (i + 1) % count, (i + 1) % count + count, i + count) for i in range(count)]
        faces.append(tuple(range(count, 2 * count)))
        faces.append(tuple(reversed(range(count))))
        rigid_accessory("Rubber sole", rig, "foot_" + side, vertices, faces, (.052, .031, .018))

        toe = (center.x - sign * .019, min(v.y for v in outline) + .038)
        heel_line = center.y + .02
        for edge_x in (min(v.x for v in outline) + .011, max(v.x for v in outline) - .011):
            # Two rounded strips meet between the first and second toes.
            controls = [
                (edge_x, heel_line, .010),
                ((edge_x + toe[0]) / 2, (heel_line + toe[1]) / 2, .046),
                (toe[0], toe[1], .023),
            ]
            vertices = []
            for i in range(9):
                t = i / 8
                a, b, c = (Vector(point) for point in controls)
                pos = (1-t)**2 * a + 2 * (1-t) * t * b + t*t*c
                pos.z += .027 * sin(pi * t)
                for edge in range(6):
                    angle = TAU * edge / 6
                    vertices.append((pos.x + .007 * cos(angle), pos.y, pos.z + .0038 * sin(angle)))
            faces = [(row + j, row + (j + 1) % 6, row + (j + 1) % 6 + 6, row + j + 6)
                     for row in range(0, 48, 6) for j in range(6)]
            rigid_accessory("Leather thong", rig, "foot_" + side, vertices, faces, (.029, .068, .059))


def sun_hat(body, rig):
    top = max(v.co.z for v in body.data.vertices)
    center_y = rig.data.bones["head"].head_local.y + .018
    rings = [(0.172, -.065), (.158, -.053), (.134, -.049), (.131, -.036),
             (.129, -.017), (.122, .013), (.111, .042), (.088, .058),
             (.052, .066), (.001, .070)]
    segments = 48
    vertices = [
        (radius * cos(TAU * i / segments), center_y + radius * 1.06 * sin(TAU * i / segments),
         top + height + .007 * cos(2 * TAU * i / segments))
        for radius, height in rings for i in range(segments)
    ]
    faces = [(a + i, a + (i + 1) % segments, a + (i + 1) % segments + segments, a + i + segments)
             for a in range(0, segments * (len(rings)-1), segments) for i in range(segments)]
    obj = rigid_accessory("Sun hat", rig, "head", vertices, faces, (.55, .32, .126))
    band = bpy.data.materials.new("Hat band")
    band.diffuse_color = (.055, .033, .02, 1)
    band.use_nodes = True
    band.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = band.diffuse_color
    obj.data.materials.append(band)
    for face in obj.data.polygons[segments * 2:segments * 4]:
        face.material_index = 1
    bpy.context.view_layer.objects.active = obj
    modifier = obj.modifiers.new("Straw thickness", "SOLIDIFY")
    modifier.thickness = .002
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def prepare(spec):
    name, gender, age, muscle, weight, ancestry, hair, clothes, footwear = spec
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    bpy.context.scene.render.fps = 30
    macros = TargetService.get_default_macro_info_dict()
    macros.update(gender=gender, age=age, muscle=muscle, weight=weight)
    macros["race"] = dict(zip(("asian", "caucasian", "african"), ancestry))
    body = HumanService.create_human(macro_detail_dict=macros)
    region = max(macros["race"], key=macros["race"].get)
    sex = "male" if gender else "female"
    skin = files[(f"young_{region}_{sex}", ".mhmat")]
    HumanService.set_character_skin(str(skin), body, skin_type="GAMEENGINE")
    body.name = "Skin"
    body.data.materials[0].name = "Skin"
    TargetService.bake_targets(body)
    rig = HumanService.add_builtin_rig(body, "game_engine")
    rig.name = "Pedestrian"

    asset("low-poly", body, "Eyes")
    asset("eyebrow001", body, "Eyebrows")
    asset("eyelashes01", body, "Eyelashes")
    asset(hair, body, "Hair")
    for i, garment in enumerate(clothes):
        clothing = asset(garment, body, "Clothes", "Shirt" if i == 0 else "Trousers")
        if garment == "elvs_crude_t-shirt_male":
            for vertex in clothing.data.vertices:
                if vertex.co.z < 1.05:
                    vertex.co.x *= 1.095
                    vertex.co.y *= 1.13
        if garment == "cortu_jeans_shorts":
            for vertex in clothing.data.vertices:
                center = .115 if vertex.co.x > 0 else -.115
                vertex.co.x = center + (vertex.co.x - center) * (1.15 if gender else 1.065)
                vertex.co.y *= 1.10
                if gender:
                    vertex.co.z -= max(0, .94 - vertex.co.z) * .40
    if footwear == "sandals":
        flip_flops(body, rig)
    else:
        asset("shoes02", body, "Clothes", "Footwear")
    if name == "nina":
        sun_hat(body, rig)
    if name in {"putu", "made", "ayu", "dewi"}:
        shader = body.data.materials[0].node_tree.nodes.get("Principled BSDF")
        shader.inputs["Roughness"].default_value = .62

    ExportService.bake_modifiers_remove_helpers(
        body, bake_masks=True, bake_subdiv=False, remove_helpers=True, also_proxy=False
    )
    clips = [
        ("Idle", 150, 0),
        ("Chat", 168, 0),
        ("Walk", 36, 1.13),
        ("Run", 23, 3.4),
    ]
    for clip, frames, speed in clips:
        action = rig_clip(rig, clip, frames, speed)
        track = rig.animation_data.nla_tracks.new()
        track.name = clip
        track.strips.new(clip, 1, action)
        track.mute = True
    rig.animation_data.action = None

    # JPG is kept for opaque photos, PNG for alpha cards. Resize oversize textures
    # in Blender before GLB export, with the full face UV preserving visible detail.
    for image in bpy.data.images:
        if image.source != "FILE" or not image.has_data or max(image.size) <= 1536:
            continue
        scale = 1536 / max(image.size)
        image.scale(*(max(1, round(v * scale)) for v in image.size))
        image.pack()

    bpy.ops.export_scene.gltf(
        filepath=str(output / f"{name}.glb"),
        export_format="GLB", export_animation_mode="NLA_TRACKS",
        export_apply=False, export_image_format="AUTO", export_jpeg_quality=87,
        export_leaf_bone=False, export_def_bones=True, export_extras=False,
        export_force_sampling=False,
    )


output.mkdir(parents=True, exist_ok=True)
selected = set(sys.argv[sys.argv.index("--") + 2:])
for spec in characters:
    if not selected or spec[0] in selected:
        print("Building", spec[0], flush=True)
        prepare(spec)
