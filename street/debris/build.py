"""Model coastal debris in meters and export three centered glTF meshes."""

from math import cos, floor, pi, sin
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector
from mathutils.noise import noise_vector, seed_set


OUTPUT = Path(__file__).resolve().parents[2] / "public/street/debris.glb"
TAU = 2 * pi


def clamp(value, low=0.0, high=1.0):
    return max(low, min(high, value))


def blend(a, b, strength):
    return tuple(x + (y - x) * strength for x, y in zip(a, b))


def noise(x, y, z):
    return noise_vector(Vector((x, y, z)), noise_basis='PERLIN_ORIGINAL').x


def linear(channel):
    value = clamp(channel)
    return value / 12.92 if value < .04045 else ((value + .055) / 1.055) ** 2.4


class Mesh:
    def __init__(self, name):
        self.name = name
        self.vertices = []
        self.faces = []
        self.colors = []
        self.smooth = []

    def patch(self, vertices, faces, color, smooth=False):
        offset = len(self.vertices)
        self.vertices.extend(vertices)
        palette = [color(*vertex) for vertex in vertices] if callable(color) else color
        self.colors.extend(tuple(linear(channel) for channel in rgb) + (1.,) for rgb in palette)
        self.faces.extend(tuple(i + offset for i in face) for face in faces)
        self.smooth.extend([smooth] * len(faces))

    def object(self, material_name, roughness, metallic=0):
        data = bpy.data.meshes.new(self.name)
        center = tuple((min(axis) + max(axis)) / 2 for axis in zip(*self.vertices))
        vertices = [tuple(coord - origin for coord, origin in zip(vertex, center)) for vertex in self.vertices]
        data.from_pydata(vertices, [], self.faces)
        data.update()
        data.polygons.foreach_set("use_smooth", self.smooth)
        if data.validate():
            raise ValueError(f"Invalid faces in {self.name}")
        colors = data.color_attributes.new(name="Patina", type='BYTE_COLOR', domain='POINT')
        colors.data.foreach_set("color", [channel for rgba in self.colors for channel in rgba])
        data.color_attributes.active_color = colors

        mat = bpy.data.materials.new(material_name)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        patina = nodes.new('ShaderNodeVertexColor')
        patina.layer_name = colors.name
        shader = nodes.get("Principled BSDF")
        mat.node_tree.links.new(patina.outputs["Color"], shader.inputs["Base Color"])
        shader.inputs["Roughness"].default_value = roughness
        shader.inputs["Metallic"].default_value = metallic
        data.materials.append(mat)

        obj = bpy.data.objects.new(self.name, data)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def loft_faces(rows, sides):
    return [
        (row * sides + i, row * sides + (i + 1) % sides,
         (row + 1) * sides + (i + 1) % sides, (row + 1) * sides + i)
        for row in range(rows - 1) for i in range(sides)
    ]


def driftwood():
    mesh = Mesh("debris_driftwood")
    rng = Random(14)
    rings, sides = 41, 28
    bark = [(rng.uniform(-.006, .006), rng.uniform(-.005, .005)) for _ in range(sides)]
    fracture_left = [rng.uniform(-.052, .041) for _ in range(sides)]
    fracture_right = [rng.uniform(-.038, .046) for _ in range(sides)]

    def profile(value, exponent):
        return abs(value) ** exponent * (1 if value >= 0 else -1)

    def shape(t, i):
        theta = TAU * i / sides
        x = (t - .5) * 1.06
        x += (1 - t) ** 21 * fracture_left[i] + t ** 24 * fracture_right[i]
        taper = 1.0 - .16 * sin(t * 3.8) ** 2 + .045 * sin(18 * t)
        y = .088 * taper * profile(cos(theta), .69) + .010 * sin(t * 6.5)
        z = .041 * taper * profile(sin(theta), .66) + .009 * sin(t * 5.6 + .8)
        y += bark[i][0] + .003 * noise(5 * t, cos(theta) * 3, sin(theta) * 3)
        z += bark[i][1] + .004 * noise(5 * t, sin(theta) * 3, cos(theta) * 3)
        return x, y, z

    def wood_color(t, i):
        theta = TAU * i / sides
        moisture = clamp(.68 + .45 * noise(8 * t, cos(theta), sin(theta)) - .41 * sin(theta))
        grain = .065 * noise(3.8 * t, 8 * cos(theta), 8 * sin(theta)) + .027 * sin(2.4 * i + 3 * t)
        rgb = blend((.61, .55, .44), (.34, .28, .21), moisture)
        return tuple(channel + grain for channel in rgb)

    rows = [[shape(row / (rings - 1), i) for i in range(sides)] for row in range(rings)]
    skin = [vertex for row in rows for vertex in row]
    colors = [wood_color(row / (rings - 1), i) for row in range(rings) for i in range(sides)]
    mesh.patch(skin, loft_faces(rings, sides), colors, smooth=True)

    # Follow the surface mesh so the thin, tapering checks hold up under close lighting.
    for _ in range(43):
        first = rng.randrange(rings - 4)
        count = min(rings - first, rng.randrange(4, 29))
        index = rng.uniform(0, sides)
        width = rng.uniform(.040, .32)
        rgb = rng.choice(((.25, .20, .15), (.34, .27, .20), (.66, .58, .48), (.72, .63, .49)))
        points = []
        for step in range(count):
            theta = index + .19 * sin((first + step) * .13 + index)
            envelope = max(0., sin(pi * step / (count - 1)))
            half = width * (.015 + .985 * envelope ** .60)
            for location in (theta - half, theta + half):
                i = floor(location)
                angle = TAU * location / sides
                row = rows[first + step]
                x, y, z = blend(row[i % sides], row[(i + 1) % sides], location - i)
                points.append((x, y + .00085 * cos(angle), z + .00085 * sin(angle)))
        faces = [(i, i + 1, i + 3, i + 2) for i in range(0, len(points) - 2, 2)]
        mesh.patch(points, faces, [rgb] * len(points))

    # Torn end grain has fibers pulled to different lengths and several darker growth rings.
    for end, direction in ((rows[0], -1), (rows[-1], 1)):
        x0, y0, z0 = (sum(axis) / sides for axis in zip(*end))
        cap = []
        colors = []
        radii = (.04, .25, .31, .49, .55, .72, .78, 1.)
        for row, radius in enumerate(radii):
            for i, vertex in enumerate(end):
                x, y, z = blend((x0, y0 + .012, z0 - .006), vertex, radius)
                relief = (1 - radius) * (.012 + .018 * noise(i * .42, row * .18, direction))
                cap.append((x + direction * relief, y, z))
                hue = blend((.78, .67, .50), (.40, .31, .22), .18 + .56 * (row in (2, 4, 6)))
                colors.append(tuple(channel + .065 * sin(i * 2.3 + row * .14) for channel in hue))
        faces = loft_faces(len(radii), sides) + [tuple(range(sides - 1, -1, -1))]
        if direction > 0:
            faces = [face[::-1] for face in faces]
        mesh.patch(cap, faces, colors)

    return mesh.object("Salt-worn wood", roughness=.88)


def rectangular_ring(half_x, half_y, radius, z):
    """An anticlockwise rectangle with four-segment corners."""
    vertices = []
    for corner, (x, y) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for step in range(5):
            angle = (corner + step / 4) * pi / 2
            vertices.append((x * (half_x - radius) + radius * cos(angle),
                             y * (half_y - radius) + radius * sin(angle), z))
    return vertices


def crate_color(x, y, z):
    stains = clamp(.23 + .63 * noise(x * 11 + 3, y * 17, z * 14) + .23 * (1 - z / .25))
    sun = clamp(.35 + 1.8 * z + .40 * noise(x * 32, y * 31, z * 54))
    blue = blend((.069, .39, .45), (.28, .65, .67), sun)
    return blend(blue, (.37, .35, .27), stains * .60)


def perforated_panel(mesh, cells, position):
    """Cut chamfered vents through a pair of wall surfaces, including solid jambs."""
    for (x0, x1, z0, z1), (side, height), hole in cells:
        outer = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
        if not hole:
            face = [position(x, z, side) for x, z in outer for side in (-1, 1)]
            mesh.patch(face, [(0, 2, 4, 6), (7, 5, 3, 1)], crate_color)
            continue
        left, right, bottom, top = x0 + side, x1 - side, z0 + height, z1 - height
        chamfer = min(.006, (right - left) / 4, (top - bottom) / 4)
        vent = [(left + chamfer, bottom), (right - chamfer, bottom),
                (right, bottom + chamfer), (right, top - chamfer),
                (right - chamfer, top), (left + chamfer, top),
                (left, top - chamfer), (left, bottom + chamfer)]
        frame = [(0, 1, 5, 4), (1, 2, 7, 6), (2, 3, 9, 8), (3, 0, 11, 10),
                 (1, 6, 5), (2, 8, 7), (3, 10, 9), (0, 4, 11)]
        coordinates = outer + vent
        depth = len(coordinates)
        inside = [position(x, z, -1) for x, z in coordinates]
        outside = [position(x, z, 1) for x, z in coordinates]
        faces = frame + [tuple(depth + i for i in face[::-1]) for face in frame]
        for i in range(4, depth):
            after = 4 + (i - 3) % 8
            faces.append((after, i, i + depth, after + depth))
        mesh.patch(inside + outside, faces, crate_color)


def crate():
    mesh = Mesh("debris_fish_crate")

    def body_ring(profile):
        points = [point for row in profile for point in rectangular_ring(*row)]
        mesh.patch(points, loft_faces(len(profile), 20), crate_color, smooth=True)

    # The reinforced rims tie the perforated panels together and conceal their seams.
    body_ring([(.258, .167, .021, .216), (.273, .182, .025, .220), (.275, .185, .025, .230),
               (.275, .185, .025, .245), (.270, .180, .025, .250), (.256, .166, .022, .250),
               (.252, .162, .021, .245), (.252, .162, .021, .224), (.258, .167, .021, .216)])
    body_ring([(.241, .151, .019, .009), (.249, .159, .020, .014), (.251, .161, .020, .034),
               (.247, .157, .019, .044), (.237, .147, .018, .044), (.237, .147, .018, .017),
               (.241, .151, .019, .009)])

    z_rows = (.037, .097, .158, .218)
    for along_x, columns, span in ((True, 7, .247), (False, 5, .157)):
        for sign in (-1, 1):
            def wall(u, z, side):
                taper = .922 + .338 * z
                half = .172 if along_x else .262
                horizontal = sign * u * taper
                perpendicular = sign * (half * taper + side * .004)
                return (horizontal, perpendicular, z) if along_x else (perpendicular, -horizontal, z)

            cells = []
            for row, (bottom, top) in enumerate(zip(z_rows, z_rows[1:])):
                pitch = 2 * span / columns
                cuts = [-span + column * pitch for column in range(columns + 1)]
                if row == 2:
                    # Molded handle in the upper wall. Its ends have wider plastic jambs.
                    cells.append(((-span, -.085, bottom, top), (.011, .011), False))
                    cells.append(((-.085, .085, bottom, top), (.012, .011), True))
                    cells.append(((.085, span, bottom, top), (.011, .011), False))
                else:
                    for left, right in zip(cuts, cuts[1:]):
                        cells.append(((left, right, bottom, top), (.006, .007), True))
            perforated_panel(mesh, cells, wall)

    # Corner posts carry the sidewalls. Their taper follows the molded box.
    for x_sign in (-1, 1):
        for y_sign in (-1, 1):
            vertices = []
            for z, x, y in ((.028, .234, .147), (.233, .253, .163)):
                vertices.extend((a + x * x_sign, b + y * y_sign, c)
                                for a, b, c in rectangular_ring(.019, .019, .009, z))
            mesh.patch(vertices, loft_faces(2, 20), crate_color, smooth=True)

    # A slotted floor and two skid rails are apparent when the crate overturns.
    for along_x, numbers, pitch, half_length in ((True, 8, .035, .237), (False, 10, .047, .149)):
        elevation = .026 if along_x else .017
        for i in range(numbers):
            offset = (i - (numbers - 1) * .5) * pitch
            planar = rectangular_ring(half_length, .007, .005, elevation)
            if along_x:
                floor = [(x, y + offset, z) for x, y, z in planar]
            else:
                floor = [(y + offset, -x, z) for x, y, z in planar]
            points = floor + [(x, y, z + .012) for x, y, z in floor]
            faces = loft_faces(2, 20) + [tuple(range(19, -1, -1)), tuple(range(20, 40))]
            mesh.patch(points, faces, crate_color)
    for offset in (-.184, .184):
        rail = [(y + offset, -x, z) for x, y, z in rectangular_ring(.137, .012, .009, 0)]
        points = rail + [(x, y, z + .024) for x, y, z in rail]
        faces = loft_faces(2, 20) + [tuple(range(19, -1, -1)), tuple(range(20, 40))]
        mesh.patch(points, faces, crate_color)

    return mesh.object("Weathered blue polyethylene", roughness=.73)


def roof_sheet():
    mesh = Mesh("debris_roof_sheet")
    rng = Random(128)
    across, along = 45, 31
    edge_left = [rng.uniform(-.015, .022) for _ in range(across)]
    edge_right = [rng.uniform(-.016, .015) for _ in range(across)]

    def point(u, v, column):
        x = (u - .5) * .846 + edge_left[column] * (1 - u) ** 10 + edge_right[column] * u ** 12
        y = (v - .5) * .514 + .007 * sin(10 * u) + .010 * sin(v * 8 + u * 8)
        x -= .13 * clamp((.30 - v) / .30) ** 1.3 * u ** 8
        x += .053 * clamp((.25 - abs(v - .63)) / .25) ** 2 * (1 - u) ** 10
        ribs = .016 * cos(TAU * (5.5 * v + .075 * sin(4 * u)))
        kink = .031 * u ** 4 * sin(v * 5 - .55) - .024 * (1 - u) ** 5 * sin(v * 5.5)
        crease = .015 * clamp(1 - abs(u - (.66 + .13 * v)) * 6) * sin(v * 6 + .5)
        z = ribs + kink + crease + .004 * sin(8 * u + v * 14) + .004 * noise(u * 14, v * 13, 9)
        return x, y, z

    positions = []
    top_colors = []
    bottom_colors = []
    for row in range(along):
        u = row / (along - 1)
        for column in range(across):
            v = column / (across - 1)
            x, y, z = point(u, v, column)
            positions.append((x, y, z))
            border = min(u, 1 - u, v, 1 - v)
            flecks = noise(x * 59, y * 54, z * 41)
            oxidation = noise(6 * x + 3, 9 * y, 32 * z) + .24 * flecks
            exposed = clamp(.48 * flecks + .75 * oxidation + .64 - 20 * border)
            paint = blend((.48, .30, .23), (.63, .38, .29), clamp(.57 + .72 * oxidation))
            zinc = blend((.46, .49, .46), (.70, .72, .67), clamp(.45 + .65 * flecks))
            rust = blend((.31, .19, .13), (.54, .29, .16), clamp(.40 + .70 * oxidation))
            worn_paint = clamp(.42 + 1.29 * oxidation + .66 * flecks + .68 * (v - .50))
            top_colors.append(blend(blend(paint, zinc, worn_paint), rust, exposed))
            bottom_colors.append(blend(zinc, rust, clamp(.25 + .65 * oxidation + exposed * .5)))

    # Fastener tears are cut through both surfaces and joined by a metal edge.
    holes = {(3, 7), (3, 23), (3, 39), (27, 8), (27, 24), (27, 40), (26, 40)}
    faces = []
    rims = set()
    for row in range(along - 1):
        for column in range(across - 1):
            if (row, column) in holes:
                continue
            index = row * across + column
            face = (index, index + across, index + across + 1, index + 1)
            faces.append(face)
            for start, end in zip(face, face[1:] + face[:1]):
                if (end, start) in rims:
                    rims.remove((end, start))
                else:
                    rims.add((start, end))
    lower = [(x, y, z - .0017) for x, y, z in positions]
    mesh.patch(positions, faces, top_colors, smooth=True)
    mesh.patch(lower, [face[::-1] for face in faces], bottom_colors, smooth=True)
    for start, end in sorted(rims):
        mesh.patch([positions[start], lower[start], lower[end], positions[end]],
                   [(0, 1, 2, 3)], [(.41, .29, .22)] * 4)

    return mesh.object("Distressed painted zinc", roughness=.58, metallic=.56)


def main():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    bpy.context.scene.unit_settings.system = 'METRIC'
    seed_set(101)
    for obj in (driftwood(), crate(), roof_sheet()):
        obj.select_set(True)
    result = bpy.ops.export_scene.gltf(filepath=str(OUTPUT), export_format='GLB', use_selection=True,
                                      export_yup=True, export_texcoords=False, export_vertex_color='ACTIVE')
    if result != {'FINISHED'}:
        raise RuntimeError(f"glTF export failed: {result}")


if __name__ == "__main__":
    main()
