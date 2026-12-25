"""Capture the real Strata pedestrian scene on the isolated Vite server."""

import argparse
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlencode


ROOT = Path(__file__).resolve().parents[2]
URL = "http://127.0.0.1:5193/"
OUTPUT_DIRECTORY = ROOT / ".cache" / "b-life"
FFMPEG_VENDOR = ROOT / ".cache" / "b-film" / "vendor"
FRAME_NAME = "frame-%05d.jpg"
PEOPLE_LOADED = """
() => new Set(performance.getEntriesByType('resource')
    .map(entry => new URL(entry.name).pathname)
    .filter(path => path.startsWith('/street/people/') && path.endsWith('.glb'))).size >= 7
"""
SCENE_READY = "() => document.querySelector('#urbanData').hidden === false"
SCRUB = """
async time => {
    const seek = document.querySelector('#seek');
    if (time < Number(seek.min) || time > Number(seek.max))
        throw new Error('Tempo fuori intervallo: ' + time);
    // Keep the native scrub handler while allowing sub-second simulation time.
    seek.step = 'any';
    seek.valueAsNumber = time;
    seek.dispatchEvent(new Event('input', {bubbles: true}));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (Math.abs(seek.valueAsNumber - time) > 1e-6)
        throw new Error('L’orologio è avanzato durante la cattura: ' + seek.value);
}
"""


def parse_args(spots):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", choices=[*spots, "lombok", "mega"], default="ampenan")
    parser.add_argument("--zoom", type=float, default=1.7)
    parser.add_argument("--start", type=float, default=102)
    parser.add_argument("--duration", type=float, default=6)
    parser.add_argument("--fps", type=int, default=20)
    parser.add_argument("--out", type=Path, help="Percorso del file MP4.")
    parser.add_argument("--width", type=int, default=1280)
    args = parser.parse_args()

    if not all(math.isfinite(value) for value in (args.zoom, args.start, args.duration, args.start + args.duration)):
        parser.error("Zoom e tempi devono essere finiti.")
    if args.zoom <= 0 or args.start < 0 or args.duration <= 0 or args.fps <= 0:
        parser.error("Richiesti zoom, durata e fps positivi, con inizio ≥ 0.")
    if round(args.duration * args.fps) < 2:
        parser.error("Il filmato deve contenere almeno due fotogrammi.")
    if args.width < 4 or args.width % 2:
        parser.error("La larghezza deve essere pari e almeno 4 pixel.")
    args.out = (args.out or OUTPUT_DIRECTORY / f"{args.site}-people.mp4").expanduser().resolve()
    if args.out.suffix.lower() != ".mp4":
        parser.error("--out deve indicare un file .mp4.")
    return args


def scene_url(args, spots):
    query = {
        "view": "urban",
        "city": args.site,
        "streetview": 1,
        "zoom": args.zoom,
        "t": args.start,
    }
    if args.site == "mega":
        query.update(view="mega", city="kuta")
    elif args.site == "lombok":
        spot = spots["ampenan"][0]
        query.pop("streetview")
        query.update(lon=spot["lon"], lat=spot["lat"])
    return URL + "?" + urlencode(query)


def ffmpeg():
    sys.path.insert(0, str(FFMPEG_VENDOR))
    try:
        from imageio_ffmpeg import get_ffmpeg_exe
    except ImportError:
        raise SystemExit(f"Installa imageio-ffmpeg in {FFMPEG_VENDOR}.") from None
    return get_ffmpeg_exe()


def acquire(args, spots, frames, frame_count):
    from playwright.sync_api import sync_playwright

    # Keep the checked 8:5 aspect ratio and even dimensions for H.264.
    size = {"width": args.width, "height": 2 * round(args.width * 5 / 16)}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome", headless=True,
            args=["--enable-webgl", "--ignore-gpu-blocklist", "--enable-gpu"],
        )
        try:
            page = browser.new_page(viewport=size, device_scale_factor=1)
            page.set_default_timeout(60_000)
            page.add_init_script("performance.setResourceTimingBufferSize(3000)")
            page.on("pageerror", lambda error: print(f"Chrome: {error}", file=sys.stderr, flush=True))
            url = scene_url(args, spots)
            print(f"Apertura {url}", flush=True)
            page.goto(url, wait_until="domcontentloaded")
            page.wait_for_function("""
                () => document.querySelector('#loading').classList.contains('done')
                   && Number(getComputedStyle(document.querySelector('#loading')).opacity) === 0
            """)
            if page.locator("#play").get_attribute("aria-label") == "Pausa":
                page.locator("#play").evaluate("button => button.click()")
            maximum = float(page.locator("#seek").get_attribute("max"))
            if args.start + args.duration > maximum:
                raise ValueError(f"L’intervallo supera la fine della simulazione ({maximum:g} s).")
            page.wait_for_function(PEOPLE_LOADED)
            page.wait_for_function(SCENE_READY)
            page.evaluate("async () => { await document.fonts.ready; }")
            page.wait_for_timeout(1800)

            for index in range(frame_count):
                timestamp = args.start + args.duration * index / (frame_count - 1)
                page.evaluate(SCRUB, timestamp)
                # A seek can require a new packet of hydraulic frames.
                page.wait_for_function(SCENE_READY)
                page.screenshot(path=frames / (FRAME_NAME % index), type="jpeg", quality=97)
                if index == 0 or (index + 1) % args.fps == 0 or index + 1 == frame_count:
                    print(f"{index + 1}/{frame_count} · t={timestamp:.2f} s", flush=True)
            page.close()
        finally:
            browser.close()


def encode(binary, args, frames, frame_count):
    temporary = args.out.with_suffix(".part.mp4")
    subprocess.run([
        binary, "-hide_banner", "-loglevel", "error", "-y",
        "-framerate", str(args.fps), "-start_number", "0",
        "-i", str(frames / FRAME_NAME), "-frames:v", str(frame_count),
        "-c:v", "libx264", "-preset", "medium", "-crf", "17",
        "-vf", "scale=in_range=full:out_range=limited:out_color_matrix=bt709,format=yuv420p",
        "-colorspace", "bt709", "-an", "-movflags", "+faststart", str(temporary),
    ], check=True)
    temporary.replace(args.out)


def main():
    spots = json.loads((ROOT / "src" / "streetSpots.json").read_text())
    args = parse_args(spots)
    binary = ffmpeg()
    frame_count = round(args.duration * args.fps)
    OUTPUT_DIRECTORY.mkdir(parents=True, exist_ok=True)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="record-", dir=OUTPUT_DIRECTORY) as directory:
        frames = Path(directory)
        acquire(args, spots, frames, frame_count)
        encode(binary, args, frames, frame_count)
    print(args.out, flush=True)


if __name__ == "__main__":
    main()
