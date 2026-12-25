"""Build an illustrative, aerial ground-color atlas from local map features.

The output is an sRGB RGB WebP at exactly ``cover.shape``. All feature
coordinates and dimensions are in output pixels, with the origin at NW.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter, zoom


# ESA WorldCover classes. These colors are deliberately subdued so a regional
# satellite overlay can retain detail when blended over the atlas.
_PALETTE = {
    10: (75, 111, 66),   # tree cover
    20: (120, 143, 82),  # shrubland
    30: (151, 160, 91),  # grassland
    40: (142, 150, 96),  # cropland
    50: (142, 139, 127), # built-up
    60: (184, 165, 128), # bare / sparse
    70: (182, 185, 171), # snow, unlikely here
    80: (64, 116, 125),  # mapped inland water, with no H77 field on land
    90: (103, 135, 102), # herbaceous wetland
    95: (78, 111, 66),   # mangroves
    100: (129, 145, 91), # moss / lichen
}


def _fractal(shape: tuple[int, int], seed: int = 8421) -> np.ndarray:
    """Deterministic smooth multiscale variation, bounded memory per octave."""
    h, w = shape
    rng = np.random.default_rng(seed)
    out = np.zeros(shape, dtype=np.float32)
    # Grid spacing shrinks with each octave; order=1 avoids blocky noise.
    for spacing, amp in ((256, .45), (96, .29), (32, .18), (10, .09), (3, .035)):
        gh, gw = max(2, int(np.ceil(h / spacing)) + 1), max(2, int(np.ceil(w / spacing)) + 1)
        low = rng.normal(0, 1, (gh, gw)).astype(np.float32)
        layer = zoom(low, (h / gh, w / gw), order=1, mode="reflect", prefilter=False)
        layer = layer[:h, :w]
        # Normalize each octave so amplitude does not depend on random draw.
        layer -= np.mean(layer, dtype=np.float64)
        sd = float(np.std(layer))
        if sd > 1e-6:
            layer *= amp / sd
        out += layer
        del low, layer
    return out


def _feature_mask(size: tuple[int, int], features, kind: str) -> Image.Image:
    """Rasterize simple input geometry using PIL's clipped drawing primitives."""
    w, h = size
    img = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(img)
    if kind == "roads":
        for width_px, points in features:
            if len(points) >= 2:
                d.line([(float(x), float(y)) for x, y in points],
                       fill=255, width=max(1, int(round(float(width_px)))), joint="curve")
    elif kind == "buildings":
        for _height, points in features:
            if len(points) >= 3:
                d.polygon([(float(x), float(y)) for x, y in points], fill=255)
    return img


def render_ground(path, cover, roads, buildings, trees) -> None:
    """Render a natural tropical ground atlas to RGB sRGB WebP.

    Args are local and already sampled to final resolution. ``cover`` is a
    2-D uint8 WorldCover class array; roads are ``(width_px, points)``;
    buildings are ``(height_px, polygon_points)``; trees are
    ``(radius_px, x, y)``. The function writes ``path`` and returns ``None``.
    """
    cover = np.asarray(cover)
    if cover.ndim != 2 or cover.dtype != np.uint8:
        raise ValueError("cover must be a 2-D np.uint8 WorldCover array")
    h, w = cover.shape
    if h < 1 or w < 1:
        raise ValueError("cover must have non-empty dimensions")

    # Start as a compact byte image. Per-channel float workspaces keep peak
    # memory lower than a stack of three float32 full-resolution planes.
    rgb = np.empty((h, w, 3), dtype=np.uint8)
    rgb[:] = (135, 143, 91)
    for cls, color in _PALETTE.items():
        rgb[cover == cls] = color

    # Continuous low-frequency terrain color plus fine vegetation texture.
    noise = _fractal((h, w))
    for ch, scale in enumerate((1.0, 1.0, .72)):
        plane = rgb[:, :, ch].astype(np.float32)
        plane = gaussian_filter(plane, sigma=1.15, mode="reflect")
        plane *= 1.0 + noise * (0.115 * scale)
        rgb[:, :, ch] = np.clip(plane, 0, 255).astype(np.uint8)
        del plane

    # Urban blocks get a gently warm substrate; roads have a darker travel
    # surface and soft shoulders, with widths interpreted in output pixels.
    road_img = _feature_mask((w, h), roads, "roads")
    road = np.asarray(road_img, dtype=np.float32) / 255.0
    shoulders = np.asarray(road_img.filter(ImageFilter.MaxFilter(7)), dtype=np.float32) / 255.0
    shoulder_only = np.maximum(0, shoulders - road)
    for ch, asphalt, shoulder in ((0, 100, 149), (1, 105, 137), (2, 99, 113)):
        plane = rgb[:, :, ch].astype(np.float32)
        plane = plane * (1 - .79 * road) + asphalt * .79 * road
        plane = plane * (1 - .18 * shoulder_only) + shoulder * .18 * shoulder_only
        rgb[:, :, ch] = np.clip(plane, 0, 255).astype(np.uint8)
        del plane
    del road, shoulders, shoulder_only, road_img

    # Drop shadows use the specified NW light: cast toward screen-right/down.
    # Their offset scales with the supplied height; contact shade remains close
    # to the footprint, helping distant roofs read as structures beneath 3D.
    building_mask = _feature_mask((w, h), buildings, "buildings")
    shadow_img = Image.new("L", (w, h), 0)
    sd = ImageDraw.Draw(shadow_img)
    for height_px, points in buildings:
        if len(points) < 3:
            continue
        shift = max(1.0, min(float(height_px) * .72, 36.0))
        moved = [(float(x) + shift * 1.22, float(y) + shift * .82) for x, y in points]
        sd.polygon(moved, fill=220)
    shadow_img = shadow_img.filter(ImageFilter.GaussianBlur(radius=.72))
    shadow = np.asarray(shadow_img, dtype=np.float32) / 255.0
    contact = np.asarray(building_mask.filter(ImageFilter.GaussianBlur(radius=1.1)), dtype=np.float32) / 255.0

    # Low-rise roof tones vary by stable feature index; footprints remain
    # contained in the input polygons, with muted terracotta and weathered gray.
    roofs = Image.new("RGB", (w, h), (0, 0, 0))
    rd = ImageDraw.Draw(roofs)
    for idx, (_height, points) in enumerate(buildings):
        if len(points) < 3:
            continue
        tone = ((161, 111, 87), (151, 146, 128), (176, 128, 94), (133, 137, 127))[idx % 4]
        rd.polygon([(float(x), float(y)) for x, y in points], fill=tone)
    roof = np.asarray(roofs, dtype=np.uint8)
    built = np.asarray(building_mask, dtype=np.float32) / 255.0
    for ch in range(3):
        plane = rgb[:, :, ch].astype(np.float32)
        plane *= 1 - .58 * shadow
        plane *= 1 - .16 * contact
        plane = plane * (1 - built) + roof[:, :, ch].astype(np.float32) * built
        rgb[:, :, ch] = np.clip(plane, 0, 255).astype(np.uint8)
        del plane
    del roof, roofs, built, shadow, contact, shadow_img, building_mask

    # Small canopy shadows add a coherent ground contact without drawing
    # artificial individual crowns over the actual 3D tree geometry.
    tree_img = Image.new("L", (w, h), 0)
    td = ImageDraw.Draw(tree_img)
    for radius, x, y in trees:
        r = max(.5, float(radius))
        sx = min(22.0, 1.55 * r + 1.0)
        sy = min(22.0, 1.1 * r + .6)
        td.ellipse((float(x) + sx - r, float(y) + sy - r,
                    float(x) + sx + r, float(y) + sy + r), fill=155)
    tree_img = tree_img.filter(ImageFilter.GaussianBlur(radius=1.25))
    ts = np.asarray(tree_img, dtype=np.float32) / 255.0
    for ch in range(3):
        plane = rgb[:, :, ch].astype(np.float32)
        plane *= 1 - .64 * ts
        rgb[:, :, ch] = np.clip(plane, 0, 255).astype(np.uint8)
        del plane
    del ts, tree_img, noise

    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb, mode="RGB").save(out, format="WEBP", quality=88,
                                             method=5, exact=True)

