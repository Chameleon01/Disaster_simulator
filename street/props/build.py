"""Generate editable Blender models and optimized GLB props for Kuta's waterfront."""

from collections import defaultdict
from math import cos, sin, pi
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "public/street/props"
TAU = 2 * pi
assets = {}
materials = {}


def material(name, rgb, roughness=.58, metallic=0, emission=0):
    if name not in materials:
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = (*rgb, 1)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*rgb, 1)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Emission Color"].default_value = (*rgb, 1)
        bsdf.inputs["Emission Strength"].default_value = emission
        materials[name] = mat
    return materials[name]


RUBBER = material("Tyre rubber", (.027, .029, .027), .9)
TREAD = material("Tyre grooves", (.012, .013, .012), .91)
VINYL = material("Seat vinyl", (.038, .034, .029), .78)
BLACK = material("Moulded black plastic", (.023, .027, .03), .73)
CABLE = material("Dark steel", (.055, .061, .065), .43, .42)
CHROME = material("Brushed aluminium", (.52, .55, .54), .29, .75)
MIRROR = material("Mirror glass", (.56, .69, .75), .12, .93)
LEATHER = material("Seat piping", (.19, .136, .087), .86)
LAMP = material("Clear lamp lens", (.82, .90, .87), .16, .27, .3)
RED = material("Tail lamp lens", (.63, .014, .02), .2, .04, .23)
AMBER = material("Indicator amber", (.92, .31, .028), .2, .04, .18)
IVORY = material("Off-white painted trim", (.87, .817, .66), .55)
STEEL = material("Galvanized zinc", (.34, .4, .42), .38, .64)
WOOD = material("Honey teak", (.51, .27, .106), .77)
DARKWOOD = material("Teak end grain", (.27, .105, .037), .83)
BAMBOO = material("Sun-worn bamboo", (.65, .50, .28), .73)
ROPE = material("Natural twine", (.54, .43, .26), .92)
SURF_FOAM = material("Polished surf resin", (.89, .84, .73), .23)
NET = material("Green fishing net", (.09, .24, .157), .89)
CUP = material("Pale pressed paper", (.87, .86, .79), .75)


class Model:
    def __init__(self, name):
        self.name = name
        self.geometry = defaultdict(lambda: ([], [], []))
        self.labels = []
        assets[name] = self

    def polygon_mesh(self, mat, vertices, faces, smooth=False):
        points, polys, shading = self.geometry[mat]
        offset = len(points)
        points.extend(vertices)
        polys.extend(tuple(offset + i for i in face) for face in faces)
        shading.extend([smooth] * len(faces))

    def box(self, mat, c, s):
        x, y, z = c
        dx, dy, dz = (v / 2 for v in s)
        vertices = [(x+i*dx, y+j*dy, z+k*dz) for k in (-1, 1) for j in (-1, 1) for i in (-1, 1)]
        self.polygon_mesh(mat, vertices, [(0,2,3,1), (4,5,7,6), (0,1,5,4), (2,6,7,3), (0,4,6,2), (1,3,7,5)])

    def loft(self, mat, sections, sides=16, axis="z", exponent=1):
        vertices = []
        for c, a, b in sections:
            for i in range(sides):
                theta = TAU * i / sides
                u = a * cos(theta) if exponent == 1 else a * abs(cos(theta))**exponent * (1 if cos(theta) >= 0 else -1)
                v = b * sin(theta) if exponent == 1 else b * abs(sin(theta))**exponent * (1 if sin(theta) >= 0 else -1)
                if axis == "y":
                    vertices.append((c[0]+u, c[1], c[2]-v))
                else:
                    vertices.append((c[0]+u, c[1]+v, c[2]))
        faces = [tuple(reversed(range(sides)))]
        for row in range(len(sections) - 1):
            a = row * sides
            b = a + sides
            faces.extend((a+i, a+(i+1)%sides, b+(i+1)%sides, b+i) for i in range(sides))
        faces.append(tuple(range(len(vertices)-sides, len(vertices))))
        self.polygon_mesh(mat, vertices, faces, True)

    def oval(self, mat, center, scale, sides=16, bands=10):
        x, y, z = center
        sx, sy, sz = scale
        sections = []
        for i in range(bands + 1):
            theta = -pi/2 + pi*i/bands
            sections.append(((x,y,z+sz*sin(theta)), sx*max(cos(theta), .002), sy*max(cos(theta), .002)))
        self.loft(mat, sections, sides)

    def rod(self, mat, start, end, radius, end_radius=None, sides=10):
        start, end = Vector(start), Vector(end)
        a = (end-start).normalized()
        u = a.cross(Vector((1,0,0)) if abs(a.x) < .9 else Vector((0,1,0))).normalized()
        v = a.cross(u)
        vertices = [c + r*(cos(TAU*i/sides)*u + sin(TAU*i/sides)*v)
                    for c, r in ((start,radius),(end,radius if end_radius is None else end_radius))
                    for i in range(sides)]
        faces = [tuple(reversed(range(sides))), tuple(range(sides,sides*2))]
        faces.extend((i, (i+1)%sides, (i+1)%sides+sides, i+sides) for i in range(sides))
        self.polygon_mesh(mat, vertices, faces, True)

    def chain(self, mat, points, radius):
        for start, end in zip(points, points[1:]):
            self.rod(mat, start, end, radius)

    def ring(self, mat, center, major, minor, axis="z", steps=36, sides=12):
        x, y, z = center
        vertices = []
        for i in range(steps):
            t = TAU*i/steps
            for j in range(sides):
                p = TAU*j/sides
                r = major + minor*cos(p)
                if axis == "x":
                    vertices.append((x+minor*sin(p), y+r*cos(t), z+r*sin(t)))
                else:
                    vertices.append((x+r*cos(t), y+r*sin(t), z+minor*sin(p)))
        faces = []
        for i in range(steps):
            for j in range(sides):
                a = i*sides
                b = (i+1)%steps*sides
                faces.append((a+j,b+j,b+(j+1)%sides,a+(j+1)%sides))
        self.polygon_mesh(mat, vertices, faces, True)

    def label(self, text, c, size, mat, back=False):
        self.labels.append((text, c, size, mat, back))

    def build(self):
        collection = bpy.data.collections.new(self.name)
        bpy.context.scene.collection.children.link(collection)
        for mat, (vertices, faces, smooth) in self.geometry.items():
            mesh = bpy.data.meshes.new(f"{self.name} · {mat.name}")
            mesh.from_pydata(vertices, [], faces)
            mesh.update()
            mesh.materials.append(mat)
            mesh.polygons.foreach_set("use_smooth", smooth)
            obj = bpy.data.objects.new(mat.name, mesh)
            collection.objects.link(obj)
        for text, position, size, mat, back in self.labels:
            curve = bpy.data.curves.new(text, "FONT")
            curve.body = text
            curve.align_x = "CENTER"
            curve.size = size
            curve.space_character = 1.03
            curve.extrude = .0006
            curve.materials.append(mat)
            obj = bpy.data.objects.new(text, curve)
            obj.location = position
            obj.rotation_euler = (pi/2, 0, pi if back else 0)
            collection.objects.link(obj)
        return collection


def scooter(name, paint, accent):
    m = Model(name)
    for yy in (-.64,.58):
        hub = (0, yy, .238)
        m.ring(RUBBER, hub, .181, .055, "x", steps=40)
        for side in (-1,1):
            x = side*.031
            m.ring(CHROME, (x,yy,.238), .135,.014,"x",steps=32,sides=8)
            m.rod(STEEL, (x,yy,.238), (side*.081,yy,.238), .039)
            for n in range(7):
                a = TAU*n/7
                m.rod(CHROME, (x,yy,.238), (x,yy+.128*cos(a),.238+.128*sin(a)), .008)
            for n in range(30):
                a = TAU*n/30
                m.rod(TREAD, (side*.015, yy+.231*cos(a), .238+.231*sin(a)),
                      (side*.037, yy+.218*cos(a+.048), .238+.218*sin(a+.048)), .003, sides=5)
        m.rod(CHROME, (-.066,yy,.238), (.066,yy,.238), .056)
    for side in (-1,1):
        x = side*.091
        m.rod(CHROME, (x,-.64,.238), (x,-.49,.755), .022)
        m.rod(CABLE, (x,-.64,.238), (x,-.55,.54), .026)
        m.rod(STEEL, (x,.58,.238), (x,.33,.52), .027)
    # Running board, molded side panels and forward steering shield.
    m.loft(BLACK, [((0,.04,.24),.125,.47),((0,.04,.29),.177,.49),((0,.02,.34),.152,.47)], 22, exponent=.50)
    body = [((0,.35,.30),.10,.30),((0,.32,.38),.199,.44),
            ((0,.26,.49),.226,.53),((0,.24,.61),.217,.55),
            ((0,.24,.72),.18,.51),((0,.23,.76),.125,.40)]
    m.loft(paint, body, 40, exponent=.72)
    m.loft(paint, [((0,-.441,.35),.081,.074),((0,-.49,.43),.126,.145),
                    ((0,-.465,.59),.188,.142),((0,-.46,.78),.175,.109),
                    ((0,-.443,.96),.118,.067),((0,-.431,1.02),.08,.05)], 24, exponent=.72)
    m.oval(paint,(0,-.638,.419),(.111,.237,.056),24,10)
    m.oval(accent,(0,-.654,.459),(.024,.172,.018),20,8)
    m.loft(VINYL,[((0,.23,.742),.15,.47),((0,.224,.764),.190,.495),
                    ((0,.241,.798),.195,.474),((0,.287,.825),.171,.413),
                    ((0,.33,.844),.093,.319)],28,exponent=.68)
    for side in (-1,1):
        m.chain(LEATHER, [(0,-.253,.778), (side*.153,-.124,.775), (side*.193,.202,.774),
                           (side*.176,.534,.784), (side*.089,.689,.792), (0,.714,.793)], .005)
        stripe = []
        for i in range(33):
            t = i/32
            y, z = -.19+.837*t, .535+.09*t
            half_width = .012*max(.06, sin(pi*t)**.45)
            for height in (z-half_width, z+half_width):
                for (center, width, length), (upper, w2, l2) in zip(body, body[1:]):
                    if center[2] <= height <= upper[2]:
                        u = (height-center[2])/(upper[2]-center[2])
                        a = abs((y-(center[1]+(upper[1]-center[1])*u))/(length+(l2-length)*u))
                        x = (width+(w2-width)*u)*(1-a**(2/.72))**(.72/2)
                        stripe.append((side*(x+.004),y,height))
                        break
        facets = [(i,i+2,i+3,i+1) for i in range(0,len(stripe)-2,2)]
        m.polygon_mesh(accent,stripe,facets if side == 1 else [tuple(reversed(f)) for f in facets],True)
        m.rod(STEEL,(side*.199,.32,.448),(side*.18,.64,.398),.023,.039)
        m.rod(BLACK,(side*.07,-.418,1.02),(side*.31,-.333,1.014),.019)
        m.rod(RUBBER,(side*.225,-.364,1.022),(side*.339,-.323,1.02),.026)
        m.rod(CHROME,(side*.318,-.337,1.010),(side*.361,-.391,1.007),.008)
        m.chain(CHROME, [(side*.199,-.366,1.023),(side*.25,-.327,1.14),(side*.36,-.306,1.241)], .009)
        m.oval(BLACK, (side*.358,-.306,1.249), (.077,.026,.043))
        m.oval(MIRROR, (side*.358,-.285,1.249), (.07,.009,.036))
        m.oval(AMBER,(side*.112,-.552,.754),(.041,.026,.025))
        m.oval(RED,(side*.089,.759,.606),(.05,.024,.019))
        m.box(BLACK,(side*.131,-.287,.352),(.083,.19,.027))
    m.oval(paint,(0,-.421,.999),(.148,.092,.094),24)
    m.oval(CHROME,(0,-.501,1.008),(.108,.031,.059),24)
    m.oval(LAMP,(0,-.526,1.008),(.093,.018,.046),24)
    m.oval(MIRROR,(0,-.386,1.069),(.057,.035,.009))
    m.oval(RED,(0,.751,.651),(.132,.035,.048),22)
    m.rod(CHROME,(-.165,.505,.796),(-.107,.715,.844),.014)
    m.chain(CHROME,[(-.107,.715,.844),(0,.747,.851),(.107,.715,.844),(.165,.505,.796)],.014)
    m.box(BLACK,(0,.761,.529),(.204,.024,.101))
    m.label({"scooter-coral":"DR 4271 KJ","scooter-mint":"DR 5836 TU","scooter-gold":"DR 3085 RE"}[name],
            (0,.775,.530),.029,LAMP,True)
    m.rod(CABLE,(-.08,.11,.316),(-.281,.175,.014),.015)
    m.box(CABLE,(-.281,.175,.011),(.07,.042,.021))


def umbrella(name, colors):
    m = Model(name)
    m.rod(BAMBOO, (0,0,0),(0,0,2.36),.028)
    for z in (.17,.72,1.23,1.56,1.97):
        m.ring(DARKWOOD,(0,0,z),.029,.004,steps=14,sides=6)
    m.oval(WOOD,(0,0,2.296),(.059,.059,.055))
    # Individual cloth panels carry subtle curvature and visible contrasting hems.
    panel_count = 8
    slopes = [(0,2.29),(.32,2.195),(.67,2.042),(1.0,1.865),(1.31,1.704)]
    for panel in range(panel_count):
        start = panel*TAU/panel_count
        end = (panel+1)*TAU/panel_count
        vertices = []
        for radius, z in slopes:
            for j in range(5):
                f = j/4
                angle = start+(end-start)*f
                r = radius*(1-.045*sin(pi*f)*radius)
                vertices.append((r*cos(angle),r*sin(angle),z-.050*sin(pi*f)*radius))
        faces = [(i*5+j,(i+1)*5+j,(i+1)*5+j+1,i*5+j+1) for i in range(4) for j in range(4)]
        m.polygon_mesh(colors[panel % 2], vertices, faces, True)
        rim = vertices[-5:]
        m.chain(colors[panel % 2],rim,.012)
        lower = [(x*.995,y*.995,z-.126-.018*sin(pi*j/4)) for j,(x,y,z) in enumerate(rim)]
        m.polygon_mesh(colors[(panel+1)%2], rim+lower, [(j,j+1,j+6,j+5) for j in range(4)])
        m.chain(IVORY,lower,.009)
        m.chain(BAMBOO, [(r*cos(start),r*sin(start),z-.027) for r,z in slopes],.013)
        m.rod(WOOD,(0,0,1.833),(.78*cos(start),.78*sin(start),1.958),.016)
        m.rod(ROPE,lower[2],(lower[2][0],lower[2][1],lower[2][2]-.09),.009,.003)
    m.ring(BAMBOO,(0,0,1.832),.035,.014,steps=16)


def lounger(name, fabric):
    m = Model(name)
    for x in (-.34,.34):
        m.chain(WOOD, [(x,-.92,.305),(x,.35,.327),(x,.94,.718)], .034)
        for y, top in [(-.65,.315),(.33,.332),(.78,.617)]:
            m.rod(WOOD,(x,y-.045,.032),(x,y,top),.031)
        m.rod(DARKWOOD,(x,-.88,.06),(x,.85,.06),.027)
    for y,z in [(-.83,.306),(.32,.33),(.92,.709)]:
        m.rod(WOOD,(-.376,y,z),(.376,y,z),.026)
    for i in range(13):
        y = -.88+.139*i
        z = .324+max(0,y-.35)*.665
        m.box(DARKWOOD, (0,y,z),(.647,.099,.023))
    points = [(-.313,-.867,.374),(.313,-.867,.374),(-.313,.345,.405),(.313,.345,.405),
              (-.313,.924,.779),(.313,.924,.779)]
    m.polygon_mesh(fabric,points,[(0,1,3,2),(2,3,5,4)])
    for x in (-.308,.308):
        m.chain(IVORY,[(x,-.854,.383),(x,.337,.414),(x,.919,.786)],.006)
    m.oval(fabric,(0,.769,.722),(.222,.082,.046),22)
    m.oval(IVORY,(0,.767,.737),(.207,.064,.046),22)


def cart(name, paint, fabric):
    m = Model(name)
    for x in (-.62,.62):
        m.ring(RUBBER,(x,.21,.281),.238,.04,"x",steps=40,sides=10)
        m.ring(STEEL,(x,.21,.281),.204,.013,"x",steps=32,sides=8)
        m.rod(CHROME,(x-.045,.21,.281),(x+.045,.21,.281),.038)
        for n in range(14):
            a = TAU*n/14
            m.rod(CHROME,(x,.21,.281),(x,.21+.203*cos(a),.281+.203*sin(a)),.005,sides=6)
        for y in (-.43,.4):
            m.rod(WOOD,(x*.79,y,.01),(x*.79,y,.94),.028)
            m.rod(WOOD,(x*.88,y,.801),(x*.88,y,1.91 if y < 0 else 1.955),.021)
    m.rod(STEEL,(-.668,.21,.281),(.668,.21,.281),.021)
    m.box(paint,(0,-.012,.6),(1.13,.91,.515))
    m.box(IVORY,(0,-.013,.421),(1.155,.93,.056))
    m.box(WOOD,(0,-.009,.894),(1.26,1.01,.081))
    for i in range(7):
        m.box(DARKWOOD,(-.508+i*.168,-.009,.936),(.005,.997,.004))
    m.box(DARKWOOD,(0,-.477,.62),(.93,.017,.276))
    m.box(paint,(0,-.489,.618),(.895,.013,.237))
    m.label("ES KELAPA" if "coconut" in name else "JUS BUAH", (0,-.502,.591), .115, IVORY)
    m.label("KUTA • LOMBOK", (0,-.502,.515), .038, IVORY)
    for x in (-.563,.563):
        m.chain(STEEL,[(x,.385,.676),(x,.69,.696),(x,.749,.657)],.022)
    m.rod(WOOD,(-.575,.749,.657),(.575,.749,.657),.028)
    for i in range(9):
        x = -.708 + i*.156
        m.polygon_mesh(fabric if i%2==0 else IVORY,
                       [(x,-.648,1.851),(x+.156,-.648,1.851),(x+.156,.02,2.068),
                        (x,.02,2.068),(x+.156,.592,1.913),(x,.592,1.913)],
                       [(0,1,2,3),(3,2,4,5)])
        m.polygon_mesh(fabric if i%2==0 else IVORY,
                       [(x,-.647,1.851),(x+.156,-.647,1.851),(x+.156,-.651,1.75),
                        (x+.078,-.66,1.718),(x,-.65,1.75)],[(0,1,2,3,4)])
    m.rod(WOOD,(-.71,.02,2.062),(.71,.02,2.062),.026)
    m.rod(WOOD,(-.71,-.632,1.85),(.71,-.632,1.85),.019)
    m.rod(WOOD,(-.71,.582,1.912),(.71,.582,1.912),.019)
    fruit_colors = [material("Young coconut",(.31,.46,.105)), material("Yellow coconut",(.66,.51,.112)),
                    material("Mango skin",(.86,.33,.035)), material("Mango leaf",(.095,.39,.106))]
    for index,(x,y) in enumerate([(-.41,-.18),(-.26,-.21),(-.36,.02),(-.18,-.035),(-.42,.189),(-.23,.155)]):
        m.oval(fruit_colors[index%2 if "coconut" in name else 2+index%2],(x,y,.995),(.079,.072,.071),12,7)
        m.rod(DARKWOOD,(x,y,1.058),(x+.025,y,1.083),.013,.006,sides=6)
    m.box(BLACK,(.36,.22,1.004),(.21,.21,.138))
    m.rod(STEEL,(.36,.22,1.065),(.36,.22,1.30),.075,.085)
    m.rod(BLACK,(.36,.22,1.29),(.36,.22,1.313),.090)
    m.chain(CABLE,[(.437,.214,1.25),(.493,.214,1.23),(.491,.214,1.117),(.442,.214,1.103)],.012)
    for x in (.056,.158):
        m.rod(CUP,(x,-.234,.937),(x,-.234,1.093),.042,.057)
        m.ring(IVORY,(x,-.234,1.092),.054,.004,steps=16,sides=6)


def surf_rack(name, colors):
    m = Model(name)
    for x in (-.74,.74):
        m.rod(WOOD,(x,-.374,.03),(x,.263,.03),.036)
        m.rod(WOOD,(x,.24,.036),(x,.12,1.33),.033)
        m.rod(WOOD,(x,-.22,.04),(x,.12,.89),.024)
    m.rod(WOOD,(-.81,.114,1.17),(.81,.114,1.17),.029)
    m.rod(WOOD,(-.81,-.24,.105),(.81,-.24,.105),.03)
    for n, x in enumerate((-.52,-.18,.17,.51)):
        height = (1.87,2.14,1.76,1.97)[n]
        sections = [((x,-.287+z*.19,z),w,.013+0.016*sin(pi*t)) for t,w in
                    [(0,.052),(.08,.107),(.25,.147),(.56,.149),(.77,.111),(.94,.053),(1,.006)]
                    for z in [.08+t*height]]
        m.loft(colors[n],sections,20,exponent=.81)
        m.chain(SURF_FOAM,[(x,-.287+z*.19-d-.004,z) for (sx,sy,z),w,d in sections],.008)
        m.polygon_mesh(IVORY,[(x,-.295,.16),(x,-.37,.235),(x,-.347,.37),(x,-.286,.34)],[(0,1,2,3)])
        m.rod(BAMBOO,(x-.147,.115,1.185),(x-.147,-.336,1.185),.014)


def boat(name, paint, accent):
    m = Model(name)
    # Carvel planking from keel around the bilge and up to the curved gunwale.
    profiles = [(-2.29,.035,.455),(-1.94,.235,.396),(-1.37,.39,.349),(-.63,.47,.322),
                (.25,.492,.314),(1.04,.403,.334),(1.70,.285,.363),(2.14,.074,.441)]
    shell = []
    for y, width, sheer in profiles:
        for i in range(13):
            angle = -pi/2+i*pi/12
            keel = .082+.18*(abs(y)/2.29)**3
            shell.append((sin(angle)*width, y, keel+(sheer-keel)*(abs(sin(angle))**2.15)+.22))
    hull_faces = [(row*13+i,(row+1)*13+i,(row+1)*13+i+1,row*13+i+1) for row in range(7) for i in range(12)]
    m.polygon_mesh(paint,shell,hull_faces,True)
    # Interior liner, stitched seams, exposed timber rails and seats.
    inner = [(x*.936,y*.999,z+.021) for x,y,z in shell]
    m.polygon_mesh(WOOD,inner,[tuple(reversed(f)) for f in hull_faces],True)
    m.polygon_mesh(paint,shell[:13], [tuple(range(13))])
    m.polygon_mesh(paint,shell[-13:], [tuple(reversed(range(13)))])
    for i in (0,12):
        m.chain(DARKWOOD, [inner[row*13+i] for row in range(8)],.027)
        line = [(shell[row*13+i][0]*1.016,shell[row*13+i][1],shell[row*13+i][2]-.055) for row in range(8)]
        m.chain(accent,line,.011)
    m.chain(WOOD,[inner[0],inner[12]],.026)
    m.chain(WOOD,[inner[91],inner[103]],.026)
    for y,w,z in [(-1.45,.68,.54),(-.69,.82,.505),(.08,.924,.49),(.93,.715,.517),(1.48,.59,.54)]:
        m.box(WOOD,(0,y,z),(w,.186,.04))
        m.rod(DARKWOOD,(-w/2,y-.1,z-.004),(w/2,y-.1,z-.004),.008)
    for side in (-1,1):
        for y in (-1.13,1.02):
            m.chain(BAMBOO,[(0,y,.621),(side*.48,y,.617),(side*.9,y,.464),(side*1.27,y,.244)],.037)
            for x,z in ((side*.43,.62),(side*1.26,.237)):
                for d in (-.024,-.011,.003,.016):
                    m.ring(ROPE,(x+d,y,z),.039,.005,axis="x",steps=12,sides=6)
        m.loft(accent,[((side*1.275,yy,z),w,d) for yy,z,w,d in
                       [(-1.82,.21,.008,.014),(-1.49,.16,.052,.05),(-.76,.105,.068,.064),
                        (.5,.101,.069,.061),(1.3,.145,.047,.047),(1.69,.225,.008,.008)]],14,axis="y")
    m.rod(BAMBOO,(-.26,-1.24,.533),(.29,.89,.633),.017)
    m.oval(DARKWOOD,(.313,.994,.644),(.063,.17,.022))
    for i in range(4):
        m.ring(NET,(.094,.42,.501+i*.014),.115-i*.008,.019,steps=18,sides=8)
    m.oval(IVORY,(.146,.477,.554),(.041,.062,.03))


def beach_table():
    m=Model("beach-table")
    m.rod(DARKWOOD,(0,0,.02),(0,0,.49),.032)
    for i in range(3):
        a=TAU*i/3
        m.rod(WOOD,(0,0,.126),(.244*cos(a),.244*sin(a),.034),.026)
    m.rod(WOOD,(0,0,.471),(0,0,.513),.262,sides=26)
    m.ring(DARKWOOD,(0,0,.499),.251,.012,steps=26,sides=8)
    for i in range(3):
        x=-.12+i*.12
        m.rod(CUP,(x,.016,.515),(x,.016,.601),.027,.034)
        m.ring(IVORY,(x,.016,.601),.034,.003,steps=12,sides=6)
        m.rod(AMBER,(x,.019,.583),(x+.02,.023,.651),.004,sides=6)


def generate():
    coral = material("Coral red lacquer", (.66,.037,.027),.28,.18)
    mint = material("Seafoam enamel", (.105,.57,.425),.31,.15)
    gold = material("Marigold enamel", (.87,.48,.044),.28,.16)
    navy = material("Indigo enamel", (.042,.09,.243),.35,.12)
    blue = material("Cerulean sailcloth", (.025,.39,.71),.86)
    reef = material("Turquoise cotton canvas", (.029,.51,.47),.915)
    ochre = material("Saffron cotton canvas", (.88,.49,.065),.91)
    flame = material("Tangerine cotton canvas", (.79,.154,.057),.88)
    oat = material("Natural canvas", (.86,.77,.57),.92)
    grass = material("Palm green enamel", (.15,.38,.168),.49,.04)
    for name, paint, accent in [("coral",coral,IVORY),("mint",mint,IVORY),("gold",gold,navy)]:
        scooter(f"scooter-{name}",paint,accent)
    for name, fabric in [("blue",blue),("orange",flame),("green",reef),("gold",ochre)]:
        umbrella(f"parasol-{name}", (fabric,oat))
        if name in ("blue","orange"):
            lounger(f"lounger-{name}",fabric)
    cart("cart-coconut",grass,reef)
    cart("cart-juice",flame,flame)
    surf_rack("surf-rack", (ochre,reef,flame,blue))
    boat("outrigger-blue", navy, blue)
    boat("outrigger-green", grass, ochre)
    beach_table()


def main():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.context.scene.name = "Kuta waterfront props"
    bpy.context.scene.unit_settings.system = "METRIC"
    OUTPUT.mkdir(parents=True, exist_ok=True)
    generate()
    collections = {name:model.build() for name,model in assets.items()}
    for n, collection in enumerate(collections.values()):
        x, y = n % 4 * 5.5, n // 4 * 6.5
        for obj in collection.objects:
            obj.location.x += x
            obj.location.y += y
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.shading.color_type = "MATERIAL"
                space.region_3d.view_location = (8.25, 9.5, .3)
                space.region_3d.view_distance = 29
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUTPUT / "kuta-waterfront-props.blend"), compress=True)
    for n,(name, collection) in enumerate(collections.items()):
        bpy.ops.object.select_all(action="DESELECT")
        x, y = n % 4 * 5.5, n // 4 * 6.5
        for obj in collection.objects:
            obj.location.x -= x
            obj.location.y -= y
            obj.select_set(True)
        bpy.ops.export_scene.gltf(filepath=str(OUTPUT / f"{name}.glb"),
                                  export_format="GLB", use_selection=True,
                                  export_yup=True, export_lights=False, export_cameras=False)


if __name__ == "__main__":
    main()
