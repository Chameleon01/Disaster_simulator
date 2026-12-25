"""Build the display-only Kuta plant library. Run in Blender 4.4 with --background."""
import math
import random
from pathlib import Path

import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
DEST = Path(__file__).resolve().parents[1] / "public" / "bay"

class Plant:
    def __init__(self):
        self.vertices = []
        self.faces = []
        self.colors = []

    def vertex(self, p, color):
        i = len(self.vertices)
        self.vertices.append(p)
        self.colors.append((*color,1))
        return i

    def face(self, *vertices):
        self.faces.append(vertices)

    def export_mesh(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        color = mesh.color_attributes.new(name="Plant color", type="FLOAT_COLOR", domain="POINT")
        for i,c in enumerate(self.colors):
            color.data[i].color = c
        mesh.color_attributes.active_color = color
        for poly in mesh.polygons:
            poly.use_smooth = True
        node = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(node)
        return node

def tint(color, multiplier):
    return tuple(c * multiplier for c in color)

def trunk(out, head, width, bark, sides=8, rows=12, bend=0.6):
    path = []
    for i in range(rows+1):
        t = i / rows
        center = Vector((bend*t*t, bend*0.37*t*t, head*t))
        path.append(center)
        radius = width * (1 - 0.41*t + 0.61*math.exp(-12*t))
        color = tint(bark, 0.92 + 0.12 * math.cos(i*2.1))
        for j in range(sides):
            az = j * math.tau / sides
            out.vertex(center + Vector((radius*math.cos(az), radius*math.sin(az), 0)), color)
        if i:
            a = (i-1)*sides
            b = i*sides
            for j in range(sides):
                k = (j+1)%sides
                out.face(a+j, a+k, b+k, b+j)
    return path[-1]

def palm():
    rng = random.Random(361)
    out = Plant()
    root = trunk(out, 6.5, 0.16, (0.23,0.14,0.07))
    for frond in range(11):
        a = frond * math.tau / 11 + rng.uniform(-0.26,0.26)
        radial = Vector((math.cos(a),math.sin(a),0))
        sideways = Vector((-math.sin(a),math.cos(a),0))
        length = rng.uniform(2.15,3.55)
        tip_drop = rng.uniform(0.5,1.8) - (1.4 if frond > 7 else 0.0)
        lift = rng.uniform(0.65,1.9)
        green = (rng.uniform(0.065,0.12),rng.uniform(0.22,0.36),rng.uniform(0.015,0.033))
        def spine(t):
            return root + radial * (length*t) + Vector((0,0,lift*math.sin(t*math.pi)-tip_drop*t*t))
        previous = None
        for j in range(14):
            t = j/13
            p = spine(t)
            width = 0.045 * (1-t) + 0.003
            ridge = (out.vertex(p - sideways*width, tint(green,1.38)),
                     out.vertex(p + sideways*width, tint(green,1.38)))
            if previous:
                out.face(previous[0], ridge[0], ridge[1], previous[1])
            previous = ridge
            if j == 13:
                continue
            for side in [-1,1]:
                reach = (math.sin(t*math.pi)**0.7) * rng.uniform(0.58,0.85) + 0.05
                base = p
                outer = base + radial*(0.17+0.28*t) + sideways*(reach*side) - Vector((0,0,reach*0.40))
                middle = base.lerp(outer,0.48) + Vector((0,0,0.033))
                v0 = out.vertex(p, tint(green,0.77))
                v1 = out.vertex(middle - radial*0.055, green)
                v2 = out.vertex(outer, tint(green,1.12))
                v3 = out.vertex(middle + radial*0.058, green)
                out.face(v0,v1,v3)
                out.face(v1,v2,v3)
    out.export_mesh("Coconut palm")

def canopy():
    out = Plant()
    rng = random.Random(196)
    root = trunk(out, 3.4, 0.18, (0.17,0.105,0.063), sides=6, rows=3, bend=0.15)
    for i in range(7):
        azimuth = i * math.tau/6
        offset = rng.uniform(0.65,1.82) if i else 0
        center = root + Vector((math.cos(azimuth)*offset, math.sin(azimuth)*offset, 0.6 + rng.uniform(-0.2,0.65) + (1.25 if i == 0 else 0)))
        radius = rng.uniform(1.15,1.65)
        c = (rng.uniform(0.050,0.105),rng.uniform(0.14,0.23),rng.uniform(0.022,0.047))
        rings = []
        for row in range(1,5):
            phi = row * math.pi/5
            ring = []
            for j in range(7):
                az = (j + (row%2)*0.5)*math.tau/7
                n = rng.uniform(0.83,1.13)
                off = Vector((math.cos(az)*math.sin(phi)*radius*n,
                              math.sin(az)*math.sin(phi)*radius*n,
                              math.cos(phi)*radius*0.86))
                ring.append(out.vertex(center + off, tint(c,1.0 + 0.26*math.cos(phi) + rng.uniform(-0.09,0.11))))
            rings.append(ring)
        top = out.vertex(center + Vector((0,0,radius*0.86)), tint(c,1.35))
        bottom = out.vertex(center - Vector((0,0,radius*0.86)), tint(c,0.67))
        for j in range(7):
            k = (j+1)%7
            out.face(top,rings[0][j],rings[0][k])
            for row in range(3):
                a,b = rings[row],rings[row+1]
                out.face(a[j],b[j],b[k],a[k])
            out.face(bottom,rings[-1][k],rings[-1][j])
    original = out.export_mesh("Tropical canopy")
    distant = original.copy()
    distant.name = "Tropical silhouette"
    distant.data = original.data.copy()
    bpy.context.collection.objects.link(distant)
    modifier = distant.modifiers.new("Low detail canopy", "DECIMATE")
    modifier.ratio = 0.30
    bpy.context.view_layer.objects.active = distant
    bpy.ops.object.modifier_apply(modifier=modifier.name)

palm()
canopy()
bpy.ops.wm.save_as_mainfile(filepath=str(Path(__file__).resolve().parent / "vegetation.blend"))
bpy.ops.export_scene.gltf(filepath=str(DEST / "vegetation.glb"), export_format="GLB", export_materials="NONE", export_vertex_color="ACTIVE", export_all_vertex_colors=False)
