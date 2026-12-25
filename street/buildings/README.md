# Kuta storefronts

Five original Blender modules form the eye-level streetscape. The invented shops draw on coastal Lombok materials and storefronts. The library includes an open warung, a two-storey café, a surf shop, a produce stall, and a textile shop.

The models use metres. Their display fronts face Blender −Y and glTF +Z, with local grade at zero. Each export contains one building. The viewer places repeated meshes around Z = −8 m in one row and shares materials among instances. Model details include overlapping clay tiles, shop lettering, framed windows, fabric awnings, exposed rafters, furniture, retail displays, potted foliage, and pendant lamps.

Plaster, wood, and stone use CC0 Poly Haven maps. The Blender file contains packed texture copies, including the neutralized surface color maps used to preserve painted storefront colors. The source map URLs and hashes are in [the street material manifest](../../public/street/mats/assets.json).

## Rebuild

Run Blender 4.4 or later from the repository root. To match the lettering in the supplied assets, make the Baskerville, DIN Alternate Bold, and DIN Condensed Bold fonts available at the paths defined in the generator. Blender's bundled font is used when any of those fonts are unavailable.

```sh
blender --background --python street/buildings/generate.py
```

The source project is written to `street/buildings/storefronts.blend`. The uncompressed GLBs produced by Blender work in the web viewer. The distributed GLBs use Meshopt compression with the following options.

```sh
for file in public/street/buildings/*.glb; do
  npx --yes @gltf-transform/cli@4.5.1 meshopt "$file" "${file}.optimized.glb" --quantization-volume scene --quantize-position 16 --quantize-texcoord 16 --quantize-color 10 &&
    mv "${file}.optimized.glb" "$file" || break
done
```

The roof deck, fascia and hip panels are divided along the centre and ridge. Each of the four bays carries a timber frame and a darker underside so the roof keeps its thickness during collapse. The viewer assigns each triangle to a rigid section after the Blender export. Damage timing is described in [the structural model](../collapse/README.md).
