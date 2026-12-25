"""Build the coastal palm and understory meshes with three detail levels.

Run from the repository root with Blender 4.4+:
    blender --background --python street/palms.py

The GLB may be used as exported or compressed with Meshopt. Keep UV coordinates
and vertex colors when compressing. Distances and bark scale are measured in metres.
"""
import bpy, math, random
from mathutils import Vector as V
from math import sin,cos,pi
from pathlib import Path
root=Path(__file__).resolve().parent
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(425)
rand=random.uniform
up=V((0,0,1))
def unit(a):return V((cos(a),sin(a),0))
def material(name,base):
 m=bpy.data.materials.new(name);m.diffuse_color=(*base,1);m.roughness=.79
 return m
bark=material('Palm trunk',(.48,.35,.21))
foliage=material('Leaflets',(.98,.98,.98))
foliage.use_nodes=True
leaf_nodes=foliage.node_tree.nodes
leaf_shader=leaf_nodes.get('Principled BSDF')
leaf_shader.inputs['Roughness'].default_value=.78
leaf_color=leaf_nodes.new('ShaderNodeVertexColor')
leaf_color.layer_name='COLOR_0'
foliage.node_tree.links.new(leaf_color.outputs['Color'],leaf_shader.inputs['Base Color'])
def init():
 global verts,faces,colors,tex
 verts=[];faces=[];colors=[];tex=[]
def pt(v,c,uv=(0,0)):
 verts.append(v[:]);colors.append((*c,1));tex.append(uv);return len(verts)-1
def finish(name,m):
 mesh=bpy.data.meshes.new(name)
 mesh.from_pydata(verts,[],faces);mesh.update()
 color=mesh.color_attributes.new(name='COLOR_0',domain='POINT',type='FLOAT_COLOR')
 color.data.foreach_set('color',[v for c in colors for v in c])
 uvs=mesh.uv_layers.new(name='UV')
 for loop in mesh.loops:uvs.data[loop.index].uv=tex[loop.vertex_index]
 for p in mesh.polygons:p.use_smooth=True
 obj=bpy.data.objects.new(name,mesh); bpy.context.collection.objects.link(obj);mesh.materials.append(m)
def stem(curve,steps,sides,radius,tint,shape=None):
 for i in range(steps+1):
  f=i/steps;center=curve(f);dz=(curve(f+.0001)-curve(f-.0001)).normalized()
  ex=dz.cross(V((0,1,0))).normalized();ey=dz.cross(ex)
  for j in range(sides+1):
   a=2*pi*j/sides
   r=radius(f)*(shape(f,a) if shape else 1)
   v=center+(ex*cos(a)+ey*sin(a))*r
   k=pt(v,tint(f),(j/sides,f*3))
   if i and j:faces.append((k-sides-2,k-sides-1,k,k-1))
def position(f):
 return V((1.28*f*f+.26*f,.32*sin(f*3.3),8.8*f-.27))

def fruit_clusters(crown,level):
 rng=random.Random(2020)
 sizes=((8,8),(5,6),(3,4))[level]
 for a,count in ((.19,3),(2.18,3),(4.31,2)):
  forward=unit(a)
  side=unit(a+pi/2)
  root=crown-forward*.08-up*.14
  elbow=crown+forward*.29-up*.24
  stem(lambda f:root.lerp(elbow,f)+up*.09*sin(pi*f),4-level,5-level,
       lambda f:.045-.026*f,lambda f:(.19,.17,.047))
  for i in range(count):
   angle=a+i*2.12
   top=elbow+unit(angle)*rng.uniform(.084,.124)-up*rng.uniform(.14,.27)
   axis=(-up+unit(angle)*rng.uniform(.18,.35)).normalized()
   length=rng.uniform(.28,.36)
   width=rng.uniform(.108,.137)
   color=V((.21,.24,.051)).lerp(V((.27,.186,.064)),rng.uniform(.12,.78))
   stem(lambda f:elbow.lerp(top,f),3-level,4-level,
        lambda f:.019-.008*f,lambda f:(.18,.17,.048))
   # The fibrous husk is wider toward the stem and has three shallow ridges.
   stem(lambda f:top+axis*length*f,*sizes,
        lambda f:.001+width*max(0,sin(pi*f))**.62*(1.17-.38*f),
        lambda f:color*(.72+.28*sin(pi*f)),
        lambda f,a:1+.075*cos(a*3)*sin(pi*f))

def palm(level):
 radius=lambda f:(.165+.154*math.exp(-f*28)+.033*(1-f)+.071*f**24)
 shape=lambda f,a:1+.019*sin(a*2+f*3.1)+.10*math.exp(-f*32)*cos(3*a-.26)
 trunk_steps,trunk_sides=((120,19),(34,12),(12,7))[level]
 init()
 stem(position,trunk_steps,trunk_sides,radius,lambda f:(1.,1.,1.),shape)
 finish(f'Coconut bark LOD{level}',bark)
 crown=position(1)
 init()
 span_steps,leaflet_stride,stem_steps,stem_sides=((5,1,22,5),(3,2,11,4),(2,3,7,3))[level]
 for j in range(27):
  # Each LOD uses the same centreline, orientation and coloration for every retained frond.
  random.seed(427+j*233)
  a=j*2.39996+rand(-.11,.11);forward=unit(a);lateral=unit(a+pi/2)
  s=j/27;length=rand(3.70,4.62)*(.93-.46*s**3)
  start=rand(-.05,.18)+s*1.36
  bend=rand(1.10,1.67)-s*.42
  wind=rand(-.42,.42)
  if level==2 and j in (4,8,12,16,20,24):
   continue
  young=V((.092,.189,.042))
  mature=V((.064,.143,.026))
  dry=V((.235,.172,.051))
  detail=random.Random(7218+j*233)
  base=mature.lerp(young,s**2)*rand(.78,1.18)
  faded=max(0.,1-s*6.6)*detail.uniform(.62,1.)
  origin=position(.959+.039*s)+forward*.10
  spread=crown+up*(s-.55)*.42
  def rachis(f):
   x=(sin(start)-sin(start-bend*f))/bend
   z=(cos(start-bend*f)-cos(start))/bend
   anchor=spread+(origin-spread)*math.exp(-14*f)
   return anchor+length*(forward*x+up*z)+lateral*wind*f*f
  rib_tone=V((.158,.201,.038)).lerp(dry,faded)
  stem(rachis,stem_steps,stem_sides,lambda t:.074*(1-t)**1.5+.003,
       lambda t:rib_tone*(.84+.18*t))
  for side in (-1,1):
   for i in range(49):
    f=.09+.9*(i+rand(.05,.77))/49
    rib=rachis(f)
    tang=(rachis(f+.005)-rib).normalized()
    lengthLeaf=(.27+.62*sin(f*3.08)**.64)*rand(.79,1.08)*(1.-f**6*.7)
    width=rand(.025,.059)*(1-f*.37)
    c=base*rand(.73,1.33);fall=rand(.28,.68)+.42*(1-s)
    out=(lateral*side*(.86-f*.4)+tang*(.35+f*.55)+up*rand(.04,.42)).normalized()
    twist=detail.uniform(-.44,.44)
    edge_wear=faded*detail.uniform(.32,1.)
    if i%leaflet_stride:
     continue
    profile=(-1,0,1) if level==0 else (-1,1)
    width *= (1,1.65,2.34)[level]
    for n in range(span_steps):
     t=n/(span_steps-1)
     p=rib+(out*t-up*(fall*t*t*.95)+lateral*side*sin(t*.93)*.09)*lengthLeaf
     width_at_rib=1.10 if level==2 else .64
     w=width*(width_at_rib+.70*sin(t*pi*.93))*(1.-t**2*.98)
     tone=c.lerp(dry,edge_wear*(.36+.57*t*t))*(.72+.31*sin(t*2.6))
     pts=[pt(p+tang*(h*w)+up*(h*w*twist*t+w*.32*(1-abs(h))),tone*(1+.08*h)) for h in profile]
     if n:
      cols=len(profile)
      for k in pts[:-1]:
       face=(k-cols,k-cols+1,k+1,k)
       faces.append(face if side>0 else face[::-1])
 fruit_clusters(crown,level)
 finish(f'Palm crown LOD{level}',foliage)

def understory(level):
 random.seed(217)
 init()
 steps=(10,5)[level]
 for j in range((25,14)[level]):
  a=2.4*j;h=rand(.29,.88);d=unit(a);side=unit(a+pi/2)
  color=V((.045,.122,.023))*rand(.49,1.31)
  for i in range(steps+1):
   f=i/steps;p=d*f*f*h+up*(f*1.6-.91*f**3)*h
   w=sin(f*pi)**.83*h*.14
   for k in (-1,0,1):
    v=pt(p+side*k*w+up*(1-abs(k))*.022*f,color*(.36+.8*f))
    if i and k>-1:faces.append((v-4,v-3,v,v-1))
 finish(f'Tropical ground cover LOD{level}',foliage)

for level in range(3):
 palm(level)
for level in range(2):
 understory(level)
bpy.ops.export_scene.gltf(filepath=str(root.parent/'public/street/coconut.glb'),export_format='GLB',export_vertex_color='ACTIVE',export_all_vertex_colors=True)
# Reuse the web scene's bark textures in the editable project without embedding
# these existing assets a second time in the GLB.
bark.use_nodes=True
nodes=bark.node_tree.nodes
links=bark.node_tree.links
shader=nodes.get('Principled BSDF')
normal=nodes.new('ShaderNodeNormalMap')
normal.inputs['Strength'].default_value=1.25
links.new(normal.outputs['Normal'],shader.inputs['Normal'])
for suffix,srgb,target in (('diff',True,shader.inputs['Base Color']),
                           ('normal',False,normal.inputs['Color']),
                           ('rough',False,shader.inputs['Roughness'])):
 texture=nodes.new('ShaderNodeTexImage')
 texture.image=bpy.data.images.load(str(root.parent/'public/street/mats'/f'bark-{suffix}.jpg'))
 texture.image.filepath=f'//../public/street/mats/bark-{suffix}.jpg'
 texture.image.colorspace_settings.name='sRGB' if srgb else 'Non-Color'
 links.new(texture.outputs['Color'],target)
# Display a single botanical specimen in Blender while retaining the lower levels for editing.
for rank in range(3):
 collection=bpy.data.collections.new(f'LOD{rank} — '+('walking distance','middle distance','distant')[rank])
 bpy.context.scene.collection.children.link(collection)
 for obj in tuple(bpy.context.scene.objects):
  if obj.name.endswith(f'LOD{rank}'):
   previous=tuple(obj.users_collection)
   collection.objects.link(obj)
   for layer in previous:
    layer.objects.unlink(obj)
 collection.hide_viewport=rank>0
 collection.hide_render=rank>0
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(root/'Coconut.blend'),compress=True,relative_remap=False)
