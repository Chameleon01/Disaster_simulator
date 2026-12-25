"""Convert Blender's oversized embedded PNGs to browser-ready glTF textures."""
import io
import json
import struct
import sys
from pathlib import Path

from PIL import Image, ImageEnhance

ALPHA_SURFACES = {"Hair", "Eyebrows", "Eyelashes"}


def compact_glb(filename):
    original = filename.read_bytes()
    json_length, chunk_type = struct.unpack_from("<II", original, 12)
    assert chunk_type == 0x4E4F534A, filename
    document = json.loads(original[20 : 20 + json_length])
    old_binary = memoryview(original)[28 + json_length :]
    output = bytearray()
    images_by_view = {image["bufferView"]: image for image in document.get("images", [])}
    roles = {}
    for material in document["materials"]:
        name = material["name"].split(".")[0]
        color = material.get("pbrMetallicRoughness", {}).get("baseColorTexture")
        if color:
            roles[document["textures"][color["index"]]["source"]] = name
        if name in ALPHA_SURFACES:
            material["alphaMode"] = "MASK"
            material["alphaCutoff"] = .30 if name == "Hair" else .24
            material["doubleSided"] = True
        else:
            material.pop("alphaMode", None)
            material.pop("alphaCutoff", None)
    role_by_view = {
        image["bufferView"]: roles.get(index, "detail")
        for index, image in enumerate(document.get("images", []))
    }

    for index, view in enumerate(document["bufferViews"]):
        offset = view.get("byteOffset", 0)
        data = old_binary[offset : offset + view["byteLength"]]
        if index in images_by_view:
            image = Image.open(io.BytesIO(data)).convert("RGBA")
            role = role_by_view[index]
            max_size = {"Skin": 1536, "Hair": 1024, "Shirt": 1024, "Trousers": 768}.get(role, 512)
            image.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
            buffer = io.BytesIO()
            alpha = role in ALPHA_SURFACES and image.getchannel("A").getextrema()[0] < 254
            if alpha:
                image.save(buffer, format="PNG", optimize=True)
                images_by_view[index]["mimeType"] = "image/png"
            else:
                image = image.convert("RGB")
                if role in {"Shirt", "Trousers"}:
                    image = ImageEnhance.Color(image).enhance(.45)
                    image = ImageEnhance.Brightness(image).enhance(1.13)
                image.save(buffer, format="JPEG", quality=87 if role == "Skin" else 84, optimize=True)
                images_by_view[index]["mimeType"] = "image/jpeg"
            data = buffer.getvalue()
        view["byteOffset"] = len(output)
        view["byteLength"] = len(data)
        output.extend(data)
        output.extend(b"\0" * (-len(output) % 4))

    document["buffers"][0]["byteLength"] = len(output)
    json_bytes = json.dumps(document, separators=(",", ":")).encode()
    json_bytes += b" " * (-len(json_bytes) % 4)
    total = 28 + len(json_bytes) + len(output)
    packed = (
        struct.pack("<4sIIII", b"glTF", 2, total, len(json_bytes), 0x4E4F534A)
        + json_bytes + struct.pack("<II", len(output), 0x004E4942) + output
    )
    filename.write_bytes(packed)
    print(f"{filename.name}: {len(original) / 1e6:.1f} MB → {len(packed) / 1e6:.1f} MB")


for asset_path in map(Path, sys.argv[1:]):
    compact_glb(asset_path)
