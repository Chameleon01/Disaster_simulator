"""Author the Kuta rubble library; run with Blender 4.4+ from the repository root."""

import random
import sys
from math import cos, sin, pi
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent / "props"))
from build import Model, material  # Shared Blender mesh authoring helpers.

rng = random.Random(1977)
PLASTER = material("Weathered lime plaster", (.62, .49, .33), .94)
MORTAR = material("Fresh mortar fracture", (.36, .29, .21), .93)
CLAY = material("Kiln-fired brick", (.46, .146, .073), .91)
TILE = material("Dark coastal terracotta", (.32, .106, .065), .83)
CHIP = material("Terracotta fracture", (.62, .247, .128), .93)
DUST = material("Packed mineral rubble", (.30, .241, .174), .96)
STONE = material("Rough concrete aggregate", (.46, .419, .35), .91)
WOOD = material("Weathered timber", (.255, .121, .057), .9)
FIBER = material("Fresh split timber", (.67, .383, .178), .89)
RUST = material("Oxidized steel reinforcement", (.234, .102, .055), .71, .49)


def fracture(model, center, size, mats, angle=0, sides=7):
    x, y, z = center
    length, width, height = size
    vertices = []
    radii = [rng.uniform(.84, 1.14) for _ in range(sides)]
    for level, factor in ((-.5, .77), (-.31, 1), (.25, .94), (.5, .65)):
        for i, radius in enumerate(radii):
            t = 2*pi*i/sides
            u = cos(t)*length*.5*radius*factor
            v = sin(t)*width*.5*radius*factor
            vertices.append((x + cos(angle)*u-sin(angle)*v, y + sin(angle)*u+cos(angle)*v,
                             z + height*(level+rng.uniform(-.08,.08))))
    # Split the broken rims into uneven planes and place smaller areas of freshly exposed material.
    buckets = {m: [] for m in mats}
    buckets[mats[0]].append(tuple(reversed(range(sides))))
    for layer in range(3):
        for i in range(sides):
            a=layer*sides+i
            b=layer*sides+(i+1)%sides
            mat=rng.choice(mats) if layer != 1 or rng.random()<.21 else mats[0]
            buckets[mat].append((a,b,b+sides))
            buckets[mat].append((a,b+sides,a+sides))
    for i in range(1, sides-1):
        buckets[mats[0]].append((sides*3,sides*3+i,sides*3+i+1))
    for mat, faces in buckets.items():
        if faces:
            model.polygon_mesh(mat,vertices,faces)


def masonry():
    m=Model("masonry")
    fracture(m, (0,0,.21), (1.55,.77,.43), (MORTAR,PLASTER), .11, 8)
    for row in range(2):
        for col in range(4):
            x = (col-1.5)*.305+(.12 if row else 0)
            y = -.233+row*.30+rng.uniform(-.035,.035)
            h = rng.uniform(.11,.18)
            fracture(m,(x,y,.215+h*.58),(.29,.256,h), (CLAY,CHIP), .1+rng.uniform(-.2,.2),6)
            if rng.random()<.57:
                fracture(m,(x+.018,y+.01,.36+h*.34),(.28,.196,.073),(PLASTER,MORTAR),.18,6)
    for _ in range(17):
        x,y=(rng.uniform(-.70,.70),rng.uniform(-.36,.36))
        fracture(m,(x,y,.32+rng.uniform(-.04,.14)),(rng.uniform(.025,.11),.057,.029),(MORTAR,PLASTER),rng.uniform(0,pi),5)
    return m


def tiles():
    m=Model("tiles")
    for i in range(11):
        x,y,z=rng.uniform(-.46,.46),rng.uniform(-.39,.39),rng.uniform(.078,.30)
        heading=rng.uniform(-pi,pi)
        length=rng.uniform(.17,.41)
        vertices=[]
        for slab in (0,-.019):
            for end in (-1,1):
                for edge in range(6):
                    p=pi*(edge/5-.5)
                    u=.122*sin(p)
                    v=end*length*.5+rng.uniform(-.038,.038)
                    vertices.append((x+u*cos(heading)-v*sin(heading),y+u*sin(heading)+v*cos(heading),z+.078*cos(p)+slab+end*.019))
        top=[(j,j+6,j+7,j+1) for j in range(5)]
        lower=[tuple(reversed(tuple(j+12 for j in face))) for face in top]
        rims=[(i,i+1,i+13,i+12) for i in (*range(5),*range(6,11))]
        rims.extend([(0,6,18,12),(5,17,23,11)])
        m.polygon_mesh(TILE,vertices,top+lower,True)
        m.polygon_mesh(CHIP,vertices,rims)
    return m


def beams():
    m=Model("timber")
    for x,y,z,length,a in [(-.13,0,.13,1.79,.15),(.04,.11,.23,1.28,-.62)]:
        vertices=[]
        for end in (-1,1):
            for side,h in ((-1,-1),(1,-1),(1,1),(-1,1)):
                u=end*length*.5+rng.uniform(-.096,.096)
                v=side*.09+rng.uniform(-.015,.015)
                vertices.append((x+u*cos(a)-v*sin(a), y+u*sin(a)+v*cos(a), z+h*.084+end*.039))
        m.polygon_mesh(WOOD,vertices,[(i,i+4,(i+1)%4+4,(i+1)%4) for i in range(4)])
        m.polygon_mesh(FIBER,vertices,[(0,1,2,3),(7,6,5,4)])
        for end in (-1,1):
            for j in range(4):
                u=end*(length*.49+rng.uniform(.02,.13))
                v=rng.uniform(-.07,.07)
                tip=(x+u*cos(a)-v*sin(a),y+u*sin(a)+v*cos(a),z+rng.uniform(-.04,.065))
                base=(tip[0]-.15*end*cos(a),tip[1]-.15*end*sin(a),tip[2]-.015)
                m.rod(FIBER,base,tip,rng.uniform(.008,.026),.002,sides=5)
    return m


def concrete():
    m=Model("concrete")
    fracture(m,(0,0,.18),(1.34,.47,.33),(STONE,MORTAR),.19,8)
    for y,z in [(-.132,.146),(.107,.223),(.031,.261)]:
        m.chain(RUST,[(-.69,y-.035,z+.019),(-.40,y,z),(.42,y+.05,z+.012),(.73,y+.11,z+.11),(.94,y+.15,z+.08)],.014)
        for i in range(8):
            x=.49+i*.045
            m.rod(RUST,(x,y+.09,z+.03),(x-.019,y+.101,z+.06),.019,.015,sides=6)
    for _ in range(17):
        fracture(m,(rng.uniform(-.61,.61),rng.uniform(-.21,.21),rng.uniform(.28,.36)),(.069,.064,.047),(MORTAR,STONE),rng.uniform(0,pi),5)
    return m


def aggregate():
    m=Model("aggregate")
    sides=13
    vertices=[]
    for ring in (.005,.29,.55,.80,1.0):
        for i in range(sides):
            angle=2*pi*i/sides+ring*.34
            radius=ring*rng.uniform(.91,1.11)
            height=.34*max(0,1-radius**1.8)
            vertices.append((1.40*radius*cos(angle),.79*radius*sin(angle),
                             max(.012,height+rng.uniform(-.038,.027))))
    faces=[tuple(range(sides))]
    for ring in range(4):
        for i in range(sides):
            a=ring*sides+i
            b=ring*sides+(i+1)%sides
            faces.extend(((a,a+sides,b+sides),(a,b+sides,b)))
    m.polygon_mesh(DUST,vertices,faces)
    for i in range(66):
        radius=rng.uniform(.08,1.10)
        angle=rng.uniform(0,2*pi)
        x,y=1.4*radius*cos(angle),.79*radius*sin(angle)
        size=rng.uniform(.13,.35) if i<25 else rng.uniform(.038,.17)
        z=max(size*.31,.34*max(0,1-radius**1.8)+size*.15+rng.uniform(-.038,.015))
        fracture(m,(x,y,z),(size*1.21,size,size*.69),
                 rng.choice([(DUST,MORTAR),(CLAY,CHIP),(PLASTER,STONE)]),rng.uniform(0,pi),6)
    return m


def main():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.context.scene.unit_settings.system="METRIC"
    out=HERE.parents[1]/"public"/"street"/"collapse"
    out.mkdir(parents=True,exist_ok=True)
    groups=[]
    for index, make in enumerate((masonry,tiles,beams,concrete,aggregate)):
        model=make()
        collection=model.build()
        root=bpy.data.objects.new(model.name,None)
        collection.objects.link(root)
        for child in tuple(collection.objects):
            if child != root:
                child.parent=root
        root.location.x=index*3.7
        groups.append(root)
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"rubble.blend"),compress=True)
    for root in groups:
        root.location.x=0
    bpy.ops.export_scene.gltf(filepath=str(out/"rubble.glb"),export_format="GLB",export_yup=True)


if __name__ == "__main__":
    main()
