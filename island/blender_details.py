"""Create three compact, vertex-coloured Lombok landscape details for Three.js.

Run with Blender's bundled Python:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python island/blender_details.py
All dimensions are metres; Z is up in Blender and glTF exports Y-up.
"""
import bpy
import math
import os
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "island", "details.glb")

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.materials):
        for block in list(datablocks):
            if block.users == 0:
                datablocks.remove(block)

def make_builder():
    verts, faces, cols = [], [], []
    def add(vs, fs, color):
        base = len(verts)
        verts.extend(vs)
        faces.extend([tuple(base+i for i in f) for f in fs])
        cols.extend([color] * len(fs))
    def cylinder(z0, z1, r0, r1, color, sides=7, cx=0, cy=0):
        vs=[]
        for z,r in ((z0,r0),(z1,r1)):
            for i in range(sides):
                a=2*math.pi*i/sides
                vs.append((cx+r*math.cos(a), cy+r*math.sin(a), z))
        fs=[]
        for i in range(sides): fs.append((i,(i+1)%sides,sides+(i+1)%sides,sides+i))
        fs.extend([tuple(reversed(range(sides))),tuple(sides+i for i in range(sides))])
        add(vs,fs,color)
    def blob(cx,cy,cz,rx,ry,rz,color,segments=7,rings=4):
        vs=[]
        for j in range(rings+1):
            phi=-math.pi/2+math.pi*j/rings
            for i in range(segments):
                th=2*math.pi*i/segments
                vs.append((cx+rx*math.cos(phi)*math.cos(th),cy+ry*math.cos(phi)*math.sin(th),cz+rz*math.sin(phi)))
        fs=[]
        for j in range(rings):
            for i in range(segments):
                a=j*segments+i;b=j*segments+(i+1)%segments;c=(j+1)*segments+(i+1)%segments;d=(j+1)*segments+i
                fs.append((a,b,c,d))
        add(vs,fs,color)
    def leaf(base, tip, width, color):
        b=Vector(base); t=Vector(tip); d=t-b
        side=Vector((-d.y,d.x,0)).normalized()*width
        mid=b+d*.52
        # Two faceted halves give a readable, slender palm frond.
        add([tuple(b),tuple(mid+side),tuple(t),tuple(mid-side)],[(0,1,2),(0,2,3)],color)
    def finish(name, palette):
        mesh=bpy.data.meshes.new(name+"Mesh"); mesh.from_pydata(verts,[],faces); mesh.update()
        obj=bpy.data.objects.new(name,mesh); bpy.context.collection.objects.link(obj)
        attr=mesh.color_attributes.new(name="Col",type='FLOAT_COLOR',domain='CORNER')
        for poly,c in zip(mesh.polygons,cols):
            for li in poly.loop_indices: attr.data[li].color=(*c,1.0)
        mat=bpy.data.materials.new(name+"_vertex_colour"); mat.diffuse_color=(*palette,1)
        mat.use_nodes=True
        bs=mat.node_tree.nodes.get("Principled BSDF")
        bs.inputs["Base Color"].default_value=(*palette,1)
        vc=mat.node_tree.nodes.new("ShaderNodeVertexColor"); vc.layer_name="Col"
        mat.node_tree.links.new(vc.outputs["Color"],bs.inputs["Base Color"])
        # Blender glTF exporter reads the mesh colour attribute and one material.
        obj.data.materials.append(mat)
        return obj
    return cylinder, blob, leaf, finish, add

def build_palm():
    cylinder,blob,leaf,finish,_=make_builder()
    cylinder(0,7.45,.22,.105,(.39,.22,.10),8)
    cylinder(7.35,7.75,.12,.10,(.32,.18,.08),8)
    # Eight broad, arching fronds radiate from a high crown; each is 2 triangles.
    for i in range(8):
        a=2*math.pi*i/8+.16
        reach=1.65+(i%3)*.16
        end=(reach*math.cos(a),reach*math.sin(a),7.0+(i%2)*.18)
        leaf((0,0,7.62),end,.20,(.16+(i%3)*.035,.42+(i%2)*.07,.12))
        # Small paired leaflet facets along the main rachis.
        for k in range(1,5):
            f=k/5; px=reach*f*math.cos(a); py=reach*f*math.sin(a); pz=7.62+(end[2]-7.62)*f
            side=(-math.sin(a),math.cos(a)); length=.36*(1-f*.48)
            for s in (-1,1):
                tip=(px+side[0]*length*s,py+side[1]*length*s,pz-.08)
                leaf((px,py,pz),tip,.065,(.18,.46+(.06 if s>0 else 0),.13))
    obj=finish("palm",(.18,.40,.13))
    for v in obj.data.vertices: v.co.z *= 1.16
    return obj

def build_canopy():
    cylinder,blob,leaf,finish,_=make_builder()
    cylinder(0,4.85,.24,.17,(.37,.23,.13),8)
    # Angular, overlapping crown clusters; the crown tops out near 7 m.
    clusters=[(-.63,-.28,5.66,.93),(.58,-.35,5.76,.92),(-.38,.52,5.88,.95),(.53,.43,5.70,.90),(0,0,6.27,1.0)]
    greens=[(.16,.39,.14),(.21,.46,.16),(.25,.50,.18),(.13,.34,.13),(.29,.52,.19)]
    for (x,y,z,r),c in zip(clusters,greens): blob(x,y,z,r,r*.86,r*.72,c,6,3)
    return finish("canopy",(.20,.44,.16))

def build_lamp():
    cylinder,blob,leaf,finish,add=make_builder()
    cylinder(0,4.35,.105,.075,(.17,.20,.22),6)
    # Short curved-looking outreach arm made from two straight tapered sections.
    cylinder(4.20,4.45,.075,.065,(.17,.20,.22),7,.0,0)
    # Faceted arm: diagonal beam from pole top to lantern.
    start=Vector((0,0,4.36)); end=Vector((-.85,0,4.70)); d=end-start
    side=Vector((0,.055,0)); up=Vector((0,0,.055))
    add([tuple(start-side-up),tuple(start+side-up),tuple(end+side-up),tuple(end-side-up),
         tuple(start-side+up),tuple(start+side+up),tuple(end+side+up),tuple(end-side+up)],
        [(0,1,2,3),(4,7,6,5),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)],(.18,.21,.23))
    # Compact lantern and pale warm lens, both encoded in the lamp's vertex colours.
    blob(-.91,0,4.68,.22,.18,.13,(.30,.34,.32),4,2)
    blob(-.93,0,4.56,.16,.14,.055,(.95,.76,.39),4,1)
    return finish("lamp",(.18,.21,.23))

def main():
    clear_scene()
    objs=[build_palm(),build_canopy(),build_lamp()]
    os.makedirs(os.path.dirname(OUT),exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objs: obj.select_set(True)
    bpy.context.view_layer.objects.active=objs[0]
    bpy.ops.export_scene.gltf(filepath=OUT,export_format='GLB',use_selection=True,
        export_yup=True,export_apply=True,export_materials='EXPORT')
    print("DETAILS_EXPORTED",OUT)
    for obj in objs:
        print("DETAIL",obj.name,"verts",len(obj.data.vertices),"triangles",sum(max(0,len(p.vertices)-2) for p in obj.data.polygons),"bounds",tuple(round(v,3) for v in obj.dimensions),"origin",tuple(round(v,3) for v in obj.location))

if __name__ == '__main__': main()
