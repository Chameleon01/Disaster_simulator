# Kuta pedestrians

The crowd uses seven Blender-built, skinned glTF characters. A rigged character contains idle, conversational, walking, and running clips. The web scene places 34 instances with different outfits, heights, paces, and placements. The evacuation is an illustrative movement past the shopfronts into the alleys.

The basemeshes, rigs, hair, skin maps, and fitted garment assets come from MakeHuman and MPFB under [CC0](https://static.makehumancommunity.org/about/license.html). The accessory meshes and locomotion are authored for this scene. [MakeHuman CC0 packs](https://static.makehumancommunity.org/assets/assetpacks/index.html) used here are MakeHuman System Assets, Hair 01, Pants 01, Shirts 01, and Dress 01.

To regenerate the assets, put the mpfb2-master source checkout and those extracted packs in one directory. Run with Blender 4.4 or newer and then optimize the embedded textures with Python and Pillow.

    blender -b --factory-startup -P street/people/build_characters.py -- /path/to/assets
    python3 street/people/optimize_glb.py public/street/people/*.glb
