"""Build and export original streetscape modules for the Kuta eye-level scene.

Run from any directory with Blender 4.4+:
    blender --background --python street/buildings/generate.py
"""
import math
import random
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parents[1] / "public" / "street" / "buildings"
PUBLIC.mkdir(parents=True, exist_ok=True)
MATERIALS = PUBLIC.parent / "mats"
TEXTURED = ("stucco", "wood", "stone")
TAU = math.tau
SERIF = "/System/Library/Fonts/Supplemental/Baskerville.ttc"
SANS = "/System/Library/Fonts/Supplemental/DIN Alternate Bold.ttf"
CONDENSED = "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf"
FONTS = {file: bpy.data.fonts.load(file) for file in (SERIF, SANS, CONDENSED) if Path(file).is_file()}

STORES = [
    dict(slug="warung", name="WARUNG SEGARA", sub="NASI CAMPUR  /  IKAN BAKAR", width=9.1,
         plaster="e3ab73", trim="326561", accent="da663f", panel="295553", ink="fce5b7", roof="a74d32", type="warung"),
    dict(slug="kopi", name="KOPI BUKIT", sub="KOPI LOMBOK   •   SARAPAN", width=9.5,
         plaster="deb96e", trim="653b27", accent="b94c36", panel="54736b", ink="fff0d5", roof="874735", type="cafe"),
    dict(slug="surf", name="SELATAN SURF", sub="BOARD RENTAL   /   SURF LESSONS", width=8.7,
         plaster="acad83", trim="594f35", accent="337a83", panel="ebc282", ink="233b33", roof="9e7b4d", type="surf"),
    dict(slug="pasar", name="PASAR KECIL", sub="BUAH SEGAR  •  MINUMAN", width=8.55,
         plaster="d2c38b", trim="2d6b61", accent="ea9b4a", panel="f1d7a2", ink="395c47", roof="915342", type="market"),
    dict(slug="rumah", name="RUMAH BIRU", sub="TENUN LOMBOK  /  KERAJINAN", width=9.45,
         plaster="b6c8bc", trim="305865", accent="385963", panel="345765", ink="eee1b3", roof="9b5f46", type="house"),
]

def color(hex_code, brightness=1.0):
    srgb = [int(hex_code[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    channels = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return tuple(min(1, c * brightness) for c in channels) + (1.0,)


class MeshBatch:
    """Accumulate hand-built components under a shared glTF material."""
    def __init__(self):
        self.points = []
        self.faces = []
        self.colors = []

    def add(self, vertices, faces, shade, colors=None):
        start = len(self.points)
        self.points.extend(vertices)
        self.faces.extend(tuple(start + index for index in face) for face in faces)
        self.colors.extend(colors or [shade] * len(faces))

    def build(self, name, material, collection):
        if not self.faces:
            return
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        mesh.update()
        corners = mesh.color_attributes.new(name="Finish", type="FLOAT_COLOR", domain="CORNER")
        face_colors = np.array(self.colors, dtype=np.float32)
        loop_indices = np.array([len(face) for face in self.faces])
        corners.data.foreach_set("color", np.repeat(face_colors, loop_indices, axis=0).reshape(-1))
        if name in TEXTURED:
            uv = mesh.uv_layers.new(name="Real-world scale")
            xy = np.array(self.points, dtype=np.float32)
            for face in mesh.polygons:
                nx, ny, nz = map(abs, face.normal)
                if nz >= nx and nz >= ny:
                    axes = (0, 1)
                elif ny >= nx:
                    axes = (0, 2)
                else:
                    axes = (1, 2)
                for i in face.loop_indices:
                    a,b = xy[mesh.loops[i].vertex_index, list(axes)]
                    if name == "wood":
                        a,b = (b * 1.06, a * 2.4) if axes[-1] == 2 else (a * .92,b * 1.6)
                    uv.data[i].uv = (a,b)
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)


def finish(name, roughness, metallic=0.0, emissive=False):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    shade = material.node_tree.nodes.new("ShaderNodeVertexColor")
    shade.layer_name = "Finish"
    material.node_tree.links.new(shade.outputs["Color"], shader.inputs["Base Color"])
    if emissive:
        shader.inputs["Emission Strength"].default_value = 0.45
        material.node_tree.links.new(shade.outputs["Color"], shader.inputs["Emission Color"])
    return material


def box_vertices(center, size, angle=0):
    x, y, z = center
    a, b, c = (q / 2 for q in size)
    cosine, sine = math.cos(angle), math.sin(angle)
    return [(x + u * cosine - v * sine, y + u * sine + v * cosine, z + w)
            for u, v, w in [(-a,-b,-c),(a,-b,-c),(a,b,-c),(-a,b,-c),(-a,-b,c),(a,-b,c),(a,b,c),(-a,b,c)]]


class Workshop:
    BOX_FACES = [(3,2,1,0), (0,1,5,4), (1,2,6,5), (2,3,7,6), (3,0,4,7), (4,5,6,7)]

    def __init__(self, store, seed):
        self.s = store
        self.random = random.Random(seed)
        self.mesh = {key: MeshBatch() for key in ("matte", "paint", "gloss", "light", *TEXTURED)}
        self.width = store["width"]
        self.left = -self.width / 2
        self.right = self.width / 2
        self.high = store["type"] in ("cafe", "house")
        self.eave = 6.25 if self.high else 3.75

    def box(self, center, size, hex_code, angle=0, batch="matte", variation=0.0, bevel=0.0):
        if batch == "matte":
            if hex_code == self.s["plaster"]:
                batch = "stucco"
            elif hex_code == self.s["trim"] or hex_code in ("a37b53","98714d","8e6d46","b08b5b","a48056","74583d"):
                batch = "wood"
            elif hex_code in ("998674","ad9b83","c2af91","ab947c","998269","ac9675"):
                batch = "stone"
        shade = self.random.uniform(1 - variation, 1 + variation)
        colors = [color(hex_code, shade * scale) for scale in (0.62, 0.90, 0.84, 0.81, 0.92, 1.0)]
        if bevel <= 0:
            self.mesh[batch].add(box_vertices(center, size, angle), self.BOX_FACES, colors[0], colors)
            return
        # Chamfer the four vertical corners for light-catching timber and masonry edges.
        a, b, c = (q / 2 for q in size)
        d = min(bevel, a * 0.48, b * 0.48)
        rim = [(-a+d,-b),(a-d,-b),(a,-b+d),(a,b-d),(a-d,b),(-a+d,b),(-a,b-d),(-a,-b+d)]
        x,y,z = center
        cosine, sine = math.cos(angle), math.sin(angle)
        pts = [(x+u*cosine-v*sine,y+u*sine+v*cosine,z+w) for w in (-c,c) for u,v in rim]
        faces = [tuple(reversed(range(8))), tuple(range(8,16))]
        for i in range(8):
            j = (i + 1) % 8
            faces.append((i,j,j+8,i+8))
        bevel_shades = [colors[0], colors[5], colors[1], colors[5], colors[2], colors[5],
                        colors[3], colors[5], colors[4], colors[5]]
        self.mesh[batch].add(pts, faces, colors[0], bevel_shades)

    def beam(self, start, end, radius, hex_code, sides=8, tip=None, batch="matte"):
        a,b = Vector(start),Vector(end)
        axis = (b-a).normalized()
        u = axis.cross(Vector((0,0,1))) if abs(axis.z) < 0.9 else axis.cross(Vector((0,1,0)))
        u.normalize()
        v = axis.cross(u)
        top = radius if tip is None else tip
        pts = [tuple(p + r * (u * math.cos(TAU * i / sides) + v * math.sin(TAU * i / sides)))
               for p, r in ((a,radius),(b,top)) for i in range(sides)]
        faces = [tuple(reversed(range(sides))), tuple(range(sides, sides * 2))]
        for i in range(sides):
            j = (i + 1) % sides
            faces.append((i,j,j+sides,i+sides))
        shade = color(hex_code)
        self.mesh[batch].add(pts, faces, shade)

    def ellipsoid(self, x, y, z, radius, height, shade, turn=0):
        points=[]
        rings=6
        stride=10
        for j in range(rings + 1):
            f=math.pi*j/rings
            for i in range(stride):
                a=i*TAU/stride+turn
                points.append((x+radius*math.sin(f)*math.cos(a),
                               y+radius*math.sin(f)*math.sin(a),z-height*math.cos(f)))
        faces=[]
        for j in range(rings):
            for i in range(stride):
                a=j*stride+i
                b=j*stride+(i+1)%stride
                faces.append((a,b,b+stride,a+stride))
        rgba=color(shade,self.random.uniform(.74,1.15))
        self.mesh["paint"].add(points,faces,rgba)

    def panel(self, points, hex_code, batch="matte", shade=1):
        rgba = color(hex_code, shade)
        self.mesh[batch].add(points, [tuple(range(len(points)))], rgba)

    def text(self, words, x, depth, z, size, ink, width, font=SANS, batch="matte"):
        curve = bpy.data.curves.new(words, "FONT")
        curve.body = words
        curve.align_x = "CENTER"
        curve.size = size
        curve.extrude = 0.0012
        curve.resolution_u = 6
        if font in FONTS:
            curve.font = FONTS[font]
        obj = bpy.data.objects.new(words, curve)
        bpy.context.scene.collection.objects.link(obj)
        bpy.context.view_layer.update()
        fac = min(1.0, width / max(0.0001, obj.dimensions.x))
        mesh = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        pts = [(x + pt.co.x * fac, depth - pt.co.z, z + pt.co.y * fac) for pt in mesh.vertices]
        self.mesh[batch].add(pts, [tuple(face.vertices) for face in mesh.polygons], color(ink))
        obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh_clear()
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.curves.remove(curve)

    def face_wall(self, start, end, low, high, y=0.64, depth=0.25):
        if end <= start or high <= low:
            return
        width = end - start
        self.box(((start+end)/2,y,(low+high)/2),(width,depth,high-low),self.s["plaster"],bevel=0.04)
        # Isolated surface marks under the fascia.
        for _ in range(round(width * (high-low) * 4)):
            x = self.random.uniform(start+0.012,end-0.012) if width > 0.024 else (start+end)/2
            z = self.random.uniform(low,high)
            w = self.random.uniform(0.014,0.075)
            self.panel([(x-w,y-depth/2-0.001,z),(x+w,y-depth/2-0.001,z),
                        (x+w*0.6,y-depth/2-0.001,z+w/9),(x-w*0.6,y-depth/2-0.001,z+w/8)],
                       self.s["plaster"], shade=self.random.uniform(0.85,1.06))

    def frame(self, x, z, width, height, y, hex_code, glass=False, shutter=True):
        for side in (-1,1):
            self.box((x + side * width / 2,y,z),(.087,.14,height+.1),hex_code,bevel=.012)
            self.box((x,y,z + side * height / 2),(width,.14,.088),hex_code,bevel=.012)
        if glass:
            reflections = ["75958e","506765","536f70","a5bfbb","6c888e"]
            for side in (-1,1):
                cx=x+side*width*.24
                pane=reflections[(int((x+20)*12)+side)%len(reflections)]
                self.box((cx,y+.024,z),(width*.47,.018,height-.055),pane,batch="gloss")
                self.panel([(cx-width*.16,y+.013,z+height*.13),(cx-width*.08,y+.013,z+height*.13),
                            (cx+width*.17,y+.013,z+height*.42),(cx+width*.10,y+.013,z+height*.42)],
                           "b4c8ca",batch="gloss",shade=.42)
            self.box((x,y-.08,z),(.042,.04,height),hex_code)
            self.box((x,y-.08,z+height*.13),(width,.045,.033),hex_code)
        if shutter:
            for side in (-1,1):
                sx=x+side*(width*.71)
                self.box((sx,y+.011,z),(width*.33,.07,height*.94),hex_code,bevel=.02)
                for i in range(13):
                    self.box((sx,y-.04,z+(i/12-.5)*height*.82),
                             (width*.28,.033,.022),"a08b65",variation=.20)
        self.box((x,y-.023,z-height/2-.056),(width+.13,.27,.055),"d1ba94",bevel=.025)

    def build_shell(self):
        w=self.width
        tint=self.s["plaster"]
        self.box((0,3.26,0.027),(w,8.3,.09),"998674",bevel=.075)
        self.box((0,-.25,.079),(w-.32,1.52,.14),"ad9b83",bevel=.035)
        self.box((0,-1.10,.046),(w-.39,.36,.09),"c2af91",bevel=.03)
        # Individual threshold tiles and a low step along the public frontage.
        for i in range(round(w/.37)):
            x=(i+.5)*.37-w/2+.15
            for j in range(4):
                self.box((x,.33-j*.36,.149),(.352,.341,.013),"ab947c",variation=.18)
        self.box((0,7.07,self.eave/2),(w,.24,self.eave),tint,variation=.09)
        for x in (self.left+.11,self.right-.11):
            self.box((x,3.89,self.eave/2),(.24,6.27,self.eave),tint,variation=.06)
            self.box((x,3.7,.253),(.29,6.7,.49),"7a6957")
        self.box((0,3.99,.12),(w-.36,6.67,.14),"7a6554")
        self.box((0,3.84,2.92),(w-.27,6.6,.12),"6f604a")
        self.box((0,4.28,1.48),(w-.66,.14,2.9),tint)
        for i in range(round(w/.19)):
            x=-w/2+.39+i*.19
            self.box((x,4.185,.51),(.181,.075,.75),"9a7954",variation=.08)
        self.box((0,4.18,.21),(w-.72,.19,.38),"7f6351")
        door = w * .39
        self.face_wall(self.left, -door, .10, 2.84)
        self.face_wall(door, self.right, .10, 2.84)
        if self.high:
            self.face_wall(self.left,self.right,2.79,3.94)
            edge = self.left
            for x in (-w*.28,0,w*.28):
                half=w*.095
                self.face_wall(edge,x-half,3.94,5.85)
                edge=x+half
            self.face_wall(edge,self.right,3.94,5.85)
            self.face_wall(self.left,self.right,5.85,self.eave)
        else:
            self.face_wall(self.left,self.right,2.79,self.eave)
        for x in (-door,0,door):
            if x == 0 and self.s["type"] in ("warung","cafe"):
                continue
            self.box((x,.50,1.48),(.18,.27,2.71),self.s["trim"],bevel=.026)
        self.box((0,.46,2.81),(w,.22,.20),self.s["trim"],bevel=.032)
        for x in (self.left+.19, self.right-.19):
            self.box((x,.40,1.55),(.26,.30,2.90),self.s["trim"],bevel=.025)
            self.box((x,.40,.37),(.33,.39,.33),"998269",bevel=.042)
            self.box((x,.39,2.66),(.36,.40,.15),self.s["trim"],bevel=.032)

    def roof(self):
        w = self.width
        y_front, y_back = -.49, 7.70
        y_mid=(y_front+y_back)/2
        eave=self.eave+.08
        rise=1.76 if self.s["type"]!="surf" else 2.45
        ridge=(w-.95)/2
        over=(w+.94)/2
        roof=self.s["roof"]
        straw=self.s["type"]=="surf"
        pts=[(-over,y_front,eave),(over,y_front,eave),(over,y_back,eave),(-over,y_back,eave),
             (-ridge,y_mid,eave+rise),(ridge,y_mid,eave+rise)]
        # Break the sheathing and hip faces at the same four seams as the
        # physical roof bays. No triangle bridges two detached sections.
        pts.extend([(0,y_front,eave),(0,y_back,eave),(0,y_mid,eave+rise),
                    (-over,y_mid,eave),(over,y_mid,eave)])
        for face in ((0,6,8,4),(6,1,5,8),(3,4,8,7),(7,8,5,2),
                     (0,4,9),(9,4,3),(1,10,5),(10,2,5)):
            self.panel([pts[i] for i in face],roof)
            # Exposed undersides and deeper tones when a bay rolls into the rubble.
            self.panel([(pts[i][0],pts[i][1],pts[i][2]-.044) for i in reversed(face)],"70513a")
        for side in (-1,1):
            y_edge=y_mid+side*(y_back-y_front)/2
            state=self.random.getstate()
            for half in (-1,1):
                self.random.setstate(state)
                self.box((half*over*.5,y_edge,eave-.03),(over,.20,.24),self.s["trim"],bevel=.027)
                for i in range(6):
                    x=half*(i+.5)*ridge/6
                    self.beam((x,y_edge,eave-.10),(x,y_mid,eave+rise-.10),
                              .076,"74583d",sides=5,batch="wood")
                for i in range(1,5):
                    f=i/5
                    edge=over+(ridge-over)*f
                    y=y_edge+(y_mid-y_edge)*f
                    z=eave+rise*f-.14
                    self.beam((half*.015,y,z),(half*edge,y,z),.044,"70513a",sides=6)
            for i in range(round(w/.36)):
                x=i*.36-w/2
                self.box((x,y_edge-side*.055,eave-.147),(.067,.48,.22),"70513a",bevel=.013)
            # Rolled clay tiles. Every course overlaps the one below.
            rows=17 if straw else 13
            for j in range(rows):
                f=(j+.34)/rows
                edge=over+(ridge-over)*f
                y=y_edge+(y_mid-y_edge)*f
                z=eave+rise*f
                tiles=round(2*edge/(.142 if straw else .237))
                pitch=2*edge/tiles
                for i in range(tiles):
                    x=-edge+(i+.55)*pitch
                    h=self.random.uniform(.80,1.14)
                    verts=[]
                    for along in (-.42,.57):
                        for cross, height in ((-.48,0),(-.24,.032),(0,.061),(.24,.037),(.48,0)):
                            verts.append((x+cross*pitch,y-side*along*(y_back-y_front)/2/rows,
                                          z+along*rise/rows+height*h+.029+.061*((along+.43)/1.18)**4))
                    for k in range(4):
                        order=(k,k+1,6+k,5+k) if side==-1 else (5+k,6+k,k+1,k)
                        self.panel([verts[n] for n in order],roof,shade=h*(.88 if k in (0,3) else 1.06))
            for sx in (-1,1):
                for j in range(10):
                    f0=j/10; f1=(j+1.16)/10
                    a=(sx*(over+(ridge-over)*f0),y_edge+(y_mid-y_edge)*f0,eave+rise*f0+.076)
                    b=(sx*(over+(ridge-over)*f1),y_edge+(y_mid-y_edge)*f1,eave+rise*f1+.077)
                    self.beam(a,b,.115,roof,sides=7)
        for i in range(round(ridge*2/.28)):
            x=-ridge+i*.28
            self.beam((x,y_mid,eave+rise+.045),(x+.30,y_mid,eave+rise+.045),.122,roof,sides=9)

    def sign(self):
        w = self.width
        kind = self.s["type"]
        y = .366
        z = 3.21
        sign_width = w * (.65 if kind in ("cafe","surf") else .72)
        self.box((0,y,z),(sign_width+.09,.15,.66),self.s["trim"],bevel=.031)
        self.box((0,y-.089,z),(sign_width,.041,.59),self.s["panel"],bevel=.021)
        for x in (-sign_width/2+.105,sign_width/2-.105):
            self.beam((x,.266,z),(x,.246,z),.028,"bc9d68",sides=8,batch="gloss")
        font = SERIF if kind in ("house","warung") else SANS
        self.text(self.s["name"],0,.241,z-.025,.48,self.s["ink"],sign_width*.85,font)
        self.text(self.s["sub"],0,.239,z-.198,.135,self.s["ink"],sign_width*.85,CONDENSED)
        if kind in ("market","surf"):
            for sx in (-1,1):
                x=sx*sign_width*.377
                for i in range(3):
                    self.beam((x-.14,.233,z-.074+i*.085),(x+.14,.233,z+.06+i*.075),.012,self.s["ink"],sides=6)
        for x in (-sign_width*.455,sign_width*.455):
            self.box((x,.238,z+.080),(.21,.012,.018),self.s["ink"])

    def canopy(self):
        s = self.s
        w = self.width
        y0,y1 = .42,-1.75
        z0,z1 = 2.97,2.40
        left = -w*.44
        right = w*.44
        for x in (left+.13,0,right-.13):
            self.beam((x,y0,z0-.06),(x,y1,z1-.05),.056,s["trim"],sides=8)
        self.beam((left,y1,z1-.06),(right,y1,z1-.06),.07,s["trim"],sides=8)
        kind = s["type"]
        fabric = kind in ("market","cafe","house")
        if fabric:
            stripes=19 if kind=="market" else 21
            for i in range(stripes):
                a=left+i*(right-left)/stripes
                b=left+(i+1)*(right-left)/stripes
                shade=s["accent"] if i%2==0 else "ebdaae"
                for j in range(4):
                    t=j/4
                    d=(j+1)/4
                    zz=lambda f:z0+(z1-z0)*f-.085*math.sin(math.pi*f)
                    yy=lambda f:y0+(y1-y0)*f
                    self.panel([(a,yy(d),zz(d)),(b,yy(d),zz(d)),(b,yy(t),zz(t)),(a,yy(t),zz(t))],shade,
                               shade=1+.035*math.cos(i*4.3+j))
                # Scalloped hem has separate sewn edging so the geometry reads in silhouette.
                points = [(a+(b-a)*j/6,y1-.01,z1-.17-.070*math.sin(math.pi*j/6)) for j in range(7)]
                self.panel([*points,(b,y1-.01,z1),(a,y1-.01,z1)],shade,shade=.88)
                for k in range(6):
                    self.beam(points[k],points[k+1],.013,"b6a181",sides=5)
        else:
            # Timber rafters and curved coverings, with open bays beneath.
            count=round((right-left)/.20)
            for i in range(count):
                x=left+(right-left)*i/count
                self.beam((x,y0,z0-.08),(x,y1,z1-.09),.029,"ac9366",sides=6)
            for j in range(8):
                f=j/8
                ya=y1+(y0-y1)*f
                yb=y1+(y0-y1)*(f+.14)
                za=z1+(z0-z1)*f
                zb=z1+(z0-z1)*(f+.14)
                for i in range(count):
                    x=left+(right-left)*i/count
                    x2=x+(right-left)/count+.01
                    base=s["roof"]
                    self.panel([(x,ya,za),(x2,ya,za),(x2,yb,zb),(x,yb,zb)],base,
                               shade=self.random.uniform(.72,1.28))
                    self.beam((x+.04,ya,za+.035),(x+.04,yb,zb+.035),.022,base,sides=5)
            if kind=="surf":
                for i in range(128):
                    x=left+i*(right-left)/127
                    z=z1-self.random.uniform(.11,.26)
                    self.beam((x,y1-.015,z1+.03),(x+.03,y1-.055,z),.016,"b79860",sides=5)
        for x in (left+.21,right-.21):
            if not fabric:
                self.box((x,y1+.11,1.28),(.139,.138,2.40),"775d40",bevel=.032)
                self.box((x,y1+.11,.22),(.22,.24,.22),"ac9675",bevel=.018)
            else:
                self.beam((x,y0,2.53),(x,y1,z1-.08),.021,s["trim"],sides=8)
        # Warm strings of shaded bulbs under the eaves.
        points = [(left + i*(right-left)/10, -1.05, 2.45+.17*abs(i/5-1)**2) for i in range(11)]
        for i in range(10):
            self.beam(points[i],points[i+1],.012,"483b2d",sides=5)
        for x,y,z in points:
            self.beam((x,y,z),(x,y,z-.064),.023,"554434",sides=7)
            self.beam((x,y,z-.055),(x,y,z-.105),.032,"ffe5a7",sides=8,tip=.018,batch="light")

    def balcony(self):
        depth=-.50
        w=self.width
        s=self.s
        house=s["type"]=="house"
        self.box((0,-.05,3.71),(w-.38,1.70,.19),s["trim"],bevel=.026)
        for i in range(round(w/.18)):
            x=-w/2+.26+i*.18
            self.box((x,-.06,3.82),(.162,1.64,.035),"b68862",variation=.15)
        for x in (-w*.28,0,w*.28):
            self.frame(x,4.90,w*.19,1.82,.49,s["trim"],glass=True,shutter=True)
            self.box((x,.32,5.89),(w*.22,.43,.12),"dfcea7",bevel=.04)
        self.box((0,-.88,4.75),(w-.45,.13,.13),s["trim"],bevel=.025)
        self.box((0,-.88,4.00),(w-.44,.08,.069),s["trim"],bevel=.012)
        for i in range(round(w/.21)-2):
            x=-w/2+.24+i*.21
            self.box((x,-.88,4.37),(.045,.05,.74),s["trim"],angle=(i%2-.5)*.2,bevel=.008)
            if house:
                self.beam((x,-.925,4.24),(x+.085,-.925,4.44),.018,"69908a",sides=6)
                self.beam((x+.085,-.925,4.44),(x+.17,-.925,4.24),.018,"69908a",sides=6)
        for x in (-w*.44,-w*.18,w*.18,w*.44):
            self.box((x,-.88,4.30),(.13,.13,1.09),s["trim"],bevel=.026)
            self.box((x,-.88,4.87),(.18,.18,.085),s["trim"],bevel=.029)
            self.beam((x,.45,3.14),(x,-.71,3.59),.061,"78513d",sides=7)
        for x in (-w*.34,w*.34):
            self.box((x,depth,4.04),(1.36,.36,.24),"a8694a",bevel=.048)
            for j in range(5):
                self.leaves(x+(j-2)*.21,depth,4.16,.34+(.05*j))
        self.box((0,.46,6.05),(w-.19,.35,.11),s["trim"],bevel=.024)

    def leaves(self,x,y,z,size):
        shades=("456543","647e3b","3d633e","7f9646","526e42","788941")
        for i in range(11):
            a=self.random.uniform(0,TAU)
            reach=self.random.uniform(.24,.68)*size
            h=self.random.uniform(.36,1.03)*size
            dx,dy=math.cos(a),math.sin(a)
            root=(x,y,z)
            tip=(x+dx*reach,y+dy*reach,z+h*.65)
            bend=(x+dx*reach*.53,y+dy*reach*.53,z+h)
            left=(bend[0]-dy*size*.09,bend[1]+dx*size*.09,bend[2]-.037)
            right=(bend[0]+dy*size*.09,bend[1]-dx*size*.09,bend[2]-.039)
            shade=shades[i%len(shades)]
            for edge,f in ((left,1.0),(right,.76)):
                self.panel([root,edge,bend],shade,shade=f)
                self.panel([bend,edge,tip],shade,shade=f)
                self.panel([bend,edge,root],shade,shade=f*.80)
                self.panel([tip,edge,bend],shade,shade=f*.80)

    def planter(self,x,y,z,size):
        self.beam((x,y,z),(x,y,z+.51*size),.32*size,"a37b58",sides=12,tip=.45*size)
        self.beam((x,y,z+.43*size),(x,y,z+.54*size),.464*size,"bb9874",sides=12)
        self.beam((x,y,z+.544*size),(x,y,z+.55*size),.385*size,"514536",sides=12)
        self.leaves(x,y,z+.53*size,size)

    def table(self, x, y, chairs, angle=0):
        timber="a37b53"
        self.box((x,y,.89),(1.14,.69,.068),timber,angle=angle,bevel=.038)
        for sx in (-.46,.46):
            for sy in (-.25,.25):
                self.box((x+sx,y+sy,.53),(.062,.062,.67),"74583d",bevel=.01)
        for j in range(7):
            self.box((x,y+(j-3)*.094,.925),(1.07,.009,.005),"896644",angle=angle)
        self.beam((x+.15,y-.13,.928),(x+.15,y-.13,1.042),.061,"e3d4b9",sides=10,tip=.073)
        self.beam((x+.15,y-.13,1.042),(x+.15,y-.13,1.05),.060,"584e36",sides=10)
        for side in chairs:
            cy=y+side*.54
            self.box((x,cy,.61),(.43,.40,.055),timber,bevel=.036)
            for sx in (-.16,.16):
                for sy in (-.15,.15):
                    h=.49 if sy*side<0 else .96
                    self.box((x+sx,cy+sy,.127+h/2),(.047,.047,h),"74583d",bevel=.012)
            for j in range(4):
                self.box((x,cy+side*.151,.82+j*.068),(.38,.042,.042),timber,bevel=.009)

    def bottle(self,x,y,z,hex_code,height=.24):
        self.beam((x,y,z),(x,y,z+height*.68),height*.21,hex_code,sides=9,batch="gloss")
        self.beam((x,y,z+height*.68),(x,y,z+height*.86),height*.21,hex_code,sides=9,tip=height*.102,batch="gloss")
        self.beam((x,y,z+height*.86),(x,y,z+height),height*.103,hex_code,sides=8,batch="gloss")
        self.beam((x,y,z+height),(x,y,z+height+.025),height*.12,"dccf9c",sides=8,batch="gloss")

    def boards(self, x, y, z, i):
        h=(1.53,1.78,2.02,1.74,1.98)[i%5]
        paints=("daa04f","4e8585","e0c594","ba6756","a39567")
        centers=[]
        rings=16
        for j in range(rings+1):
            t=j/rings
            half=.256*max(.09,math.sin(math.pi*t)**.69)*(1-.17*t)
            centers.append((x+(t-.4)*.34,y+.22*t,z+h*t,half))
        for j in range(rings):
            a,b=centers[j],centers[j+1]
            strip=[(-1,paints[i%5]),(-.49,"e5cb9c"),(-.37,paints[i%5]),(.48,paints[i%5]),(.59,"e5cb9c"),(1,paints[i%5])]
            for (u,shade),(v,_) in zip(strip,strip[1:]):
                corners=[(a[0]+a[3]*u,a[1]-.055*(1-u*u),a[2]),
                         (a[0]+a[3]*v,a[1]-.055*(1-v*v),a[2]),
                         (b[0]+b[3]*v,b[1]-.055*(1-v*v),b[2]),
                         (b[0]+b[3]*u,b[1]-.055*(1-u*u),b[2])]
                self.panel(corners,shade,batch="paint")
            self.panel([(a[0]+a[3],a[1],a[2]),(a[0]-a[3],a[1],a[2]),
                        (b[0]-b[3],b[1],b[2]),(b[0]+b[3],b[1],b[2])],paints[i%5],batch="paint")
            for s in (-1,1):
                self.beam((a[0]+a[3]*s,a[1],a[2]),(b[0]+b[3]*s,b[1],b[2]),.026,paints[i%5],sides=6,batch="paint")

    def interior(self):
        s=self.s
        w=self.width
        kind=s["type"]
        for x in (-w*.25,w*.25):
            for z in (1.11,1.66,2.14):
                self.box((x,3.93,z),(w*.37,.39,.075),"98714d",bevel=.017)
                for k in range(12):
                    bx=x+(k-5.5)*w*.027
                    if kind=="house":
                        for j in range(4):
                            self.box((bx,3.82,z+.07+j*.04),(.19,.23,.045),("ab745c","8c975e","c19d68","678483")[(j+k)%4],bevel=.012)
                    else:
                        self.bottle(bx,3.82,z+.049,("65816a","ad7957","d2ac63","8d8f59")[(k+int(z*25))%4],
                                    self.random.uniform(.16,.27))
        for x,y in ((-w*.27,1.62),(w*.25,1.42),(0,3.11)):
            self.beam((x,y,2.90),(x,y,2.42),.013,"433a2b",sides=6)
            self.beam((x,y,2.37),(x,y,2.48),.21,"9d6949",sides=12,tip=.093)
            self.beam((x,y,2.342),(x,y,2.385),.157,"ffdfa1",sides=12,tip=.171,batch="light")
        if kind in ("warung","cafe"):
            for x,y in ((-w*.27,-.63),(w*.27,-.63),(-w*.25,1.33),(w*.25,1.65)):
                self.table(x,y,(-1,1))
            for x in (-w*.38,w*.38):
                self.planter(x,-.69,.152,.83)
            self.box((0,2.86,.61),(w*.77,.63,1.04),"816649",bevel=.033)
            self.box((0,2.82,1.18),(w*.79,.83,.104),"ba9670",bevel=.032)
            for i in range(round(w*.77/.13)):
                self.box((-w*.375+i*.13,2.514,.63),(.092,.045,.95),"916b43",variation=.1)
            x=-w*.27
            self.box((x,2.74,1.44),(.74,.52,.43),"59666a",batch="gloss",bevel=.065)
            self.box((x,2.47,1.46),(.66,.045,.30),"262e2b",bevel=.025)
            self.beam((x-.17,2.51,1.55),(x-.17,2.38,1.55),.041,"93836d",sides=8,batch="gloss")
            self.bottle(x+.65,2.57,1.24,"a16d46",.29)
            self.bottle(x+.85,2.57,1.24,"52734c",.32)
            self.menu(w*.38,-.315,.14)
        elif kind=="surf":
            for i in range(6):
                self.boards(-w*.34+i*.59, -.72+.28*(i%2), .17, i)
            for i in range(4):
                self.boards(w*.09+i*.48, 1.61+.33*(i%2),.22,i+2)
            self.planter(-w*.43,-.97,.152,.82)
            self.planter(w*.4,-.84,.152,.92)
            self.menu(w*.34,-.741,.14)
        elif kind=="market":
            self.produce(-w*.26,-.44)
            self.produce(w*.23,-.36)
            self.menu(-w*.41,-1.24,.15)
            self.frame(w*.32,1.7,1.19,1.57,1.50,s["trim"],glass=True,shutter=False)
        else:
            for x,y in ((-w*.29,-.12),(w*.24,.42)):
                self.box((x,y,1.21),(1.71,.46,.055),"a48056",bevel=.035)
                for i in range(7):
                    shade=("b88473","b19a6a","737f69","628181")[i%4]
                    self.box((x+(i-3)*.228,y,.91),(.204,.047,1.31),shade,bevel=.009)
                    for j in range(8):
                        self.box((x+(i-3)*.228,y-.025,.4+j*.139),(.203,.008,.021),"ddbd8a")
            self.planter(-w*.42,-.80,.152,.97)
            self.planter(w*.42,-.72,.152,.91)
            self.menu(w*.39,-1.05,.15)

    def produce(self,x,y):
        for i in range(3):
            cx=x+(i-1)*.71
            self.box((cx,y,.60),(.67,.82,.091),"b08b5b",bevel=.025)
            for sx in (-.29,.29):
                for sy in (-.34,.34):
                    self.box((cx+sx,y+sy,.365),(.081,.081,.46),"8e6d46",bevel=.012)
                self.box((cx+sx,y,.735),(.059,.83,.23),"aa8555",bevel=.013)
            for sy in (-.39,.39):
                self.box((cx,y+sy,.735),(.63,.045,.23),"ad8855",bevel=.01)
            shade=("9c9946","cca750","9e533e")[i]
            for j in range(23):
                px=cx+self.random.uniform(-.23,.23)
                py=y+self.random.uniform(-.32,.31)
                pz=.80+self.random.uniform(0,.14)
                radius=self.random.uniform(.043,.074)
                self.ellipsoid(px,py,pz,radius,radius*self.random.uniform(.80,1.30),shade,turn=j*.13)

    def menu(self,x,y,z):
        self.box((x,y,z+.64),(.56,.075,.76),"383e35",bevel=.027)
        for v in (-1,1):
            self.box((x+v*.282,y,z+.52),(.061,.092,1.04),"a27a53",bevel=.013)
            self.beam((x+v*.259,y+.10,z+1.01),(x+v*.256,y+.4,z+.06),.023,"a27a53",sides=6)
        for k,item in enumerate(("SELAMAT DATANG","•   •   •","LOMBOK","BUKA HARI INI")):
            self.text(item,x,y-.042,z+.87-k*.119,.075,"d8c69d",.46,CONDENSED)

    def build(self, collection, materials):
        self.build_shell()
        self.roof()
        self.sign()
        self.canopy()
        if self.high:
            self.balcony()
        self.interior()
        for name,batch in self.mesh.items():
            batch.build(name,materials[name],collection)


def normalize_diffuse(surface):
    # Neutralize the reference's baked color so each vertex-painted finish stays distinct.
    source = bpy.data.images.load(str(MATERIALS / f"{surface}-diff.jpg"), check_existing=True)
    w,h = source.size
    pixels = np.empty(w*h*4,dtype=np.float32)
    source.pixels.foreach_get(pixels)
    pixels = pixels.reshape(-1,4)
    luminance = pixels[:,:3] @ np.array([.2126,.7152,.0722],dtype=np.float32)
    lo,hi = np.percentile(luminance,[2,98])
    t = np.clip((luminance-lo) / max(hi-lo,0.001),0,1)
    minimum, span = {"stucco": (.79,.18), "wood": (.59,.37), "stone": (.69,.27)}[surface]
    pixels[:,:3] = minimum + span*t[:,None]
    pixels[:,3] = 1
    texture = bpy.data.images.new(f"{surface.capitalize()} neutral grain", width=w, height=h)
    texture.pixels.foreach_set(pixels.reshape(-1))
    scene = bpy.context.scene
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 90
    scene.view_settings.view_transform = "Standard"
    texture.save_render(str(PUBLIC / f"{surface}-grain.jpg"), scene=scene)
    bpy.data.images.remove(texture)
    return bpy.data.images.load(str(PUBLIC / f"{surface}-grain.jpg"),check_existing=True)


def add_blender_maps(material, surface):
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = nodes.get("Principled BSDF")
    source = links.new
    uv = nodes.new("ShaderNodeTexCoord")
    rgba = nodes.new("ShaderNodeMixRGB")
    rgba.blend_type = "MULTIPLY"
    rgba.inputs[0].default_value = 1
    source(next(node for node in nodes if node.type == "VERTEX_COLOR").outputs["Color"],rgba.inputs[1])
    source(rgba.outputs["Color"],shader.inputs["Base Color"])
    for channel, filename in (("diff", PUBLIC / f"{surface}-grain.jpg"),
                              ("normal", MATERIALS / f"{surface}-normal.jpg"),
                              ("rough", MATERIALS / f"{surface}-rough.jpg")):
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(filename),check_existing=True)
        tex.image.pack()
        source(uv.outputs["UV"],tex.inputs["Vector"])
        if channel == "diff":
            source(tex.outputs["Color"],rgba.inputs[2])
        elif channel == "normal":
            tex.image.colorspace_settings.name = "Non-Color"
            normal = nodes.new("ShaderNodeNormalMap")
            normal.inputs["Strength"].default_value = {"stucco":.24,"wood":.34,"stone":.59}[surface]
            source(tex.outputs["Color"],normal.inputs["Color"])
            source(normal.outputs["Normal"],shader.inputs["Normal"])
        else:
            tex.image.colorspace_settings.name = "Non-Color"
            source(tex.outputs["Color"],shader.inputs["Roughness"])


def main():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    materials = {
        "matte": finish("Mineral plaster, clay and timber", 0.83),
        "paint": finish("Pigmented lacquer and fruit skins", 0.44),
        "gloss": finish("Glass and enamel", 0.29, 0.20),
        "light": finish("Amber café lamps", 0.42, emissive=True),
    }
    materials.update({
        "stucco": finish("stucco plaster",0.91),
        "wood": finish("wood stained timber",0.80),
        "stone": finish("stone threshold",0.92),
    })
    for i,store in enumerate(STORES):
        collection=bpy.data.collections.new(store["slug"])
        bpy.context.scene.collection.children.link(collection)
        Workshop(store,281+i*31).build(collection,materials)
        for obj in collection.objects:
            obj.select_set(True)
        bpy.ops.export_scene.gltf(filepath=str(PUBLIC/f"{store['slug']}.glb"),export_format="GLB",
                                  use_selection=True, export_yup=True, export_cameras=False, export_lights=False)
        bpy.ops.object.select_all(action="DESELECT")
        # Keep the source modules adjacent and easy to inspect in a single Blender project.
        for obj in collection.objects:
            obj.location.x = (i - 2) * 13
    # The browser shares texture maps among GLBs; the Blender source carries its own packed copy.
    for name in TEXTURED:
        normalize_diffuse(name)
        add_blender_maps(materials[name],name)
    bpy.context.scene.view_settings.view_transform = "AgX"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"storefronts.blend"), compress=True)


if __name__ == "__main__":
    main()
