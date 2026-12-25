"""Record a matched before/after wave replay and a follow-camera shot.

`python3 island/urban/film_wave.py` serves the frozen comparison build read-only
and makes a temporary Vite build for the new footage. To capture the previous
version separately, pass --before-only --before-frames /path/to/frames, then
pass the same --before-frames directory when producing the full film.
"""

import argparse
import base64
from contextlib import contextmanager
from functools import partial
import json
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright

from film_mega import (
    ENTER_SHOT, HEIGHT, INIT_CAPTURE, READY, ROOT, SEEK, TIMEOUT, WIDTH,
    FilmHandler, FilmServer, Shot, encode, ffmpeg_path, film_server,
)


BEFORE_BUILD = ROOT / '.cache/d-next/dist'
OUTPUT = ROOT / 'artifacts/strata-d/Fronte-Lombok.mp4'
FIXED_CAMERA = {'lon': 116.32603, 'lat': -8.90845, 'zoom': 136, 'yaw': 56, 'tilt': 67}
BEFORE = Shot('Prima · Kuta est', 6.5, 650, 720, FIXED_CAMERA)
AFTER = Shot('Dopo · Kuta est', BEFORE.duration, BEFORE.start, BEFORE.end, FIXED_CAMERA)
REPLAY_MANIFEST = Path('coast/mega/manifest.json')
CAMERA_HUD = """() => {
  const rotation = document.querySelector('#needle').style.transform.match(/rotate\\(([-.\\d]+)deg\\)/);
  const distance = document.querySelector('#distance').getAttribute('aria-valuetext');
  const time = document.querySelector('#transport time');
  const notice = document.querySelector('#notice');
  const obstruction = ['#popover', '#preparing'].find(selector => {
    const element = document.querySelector(selector);
    return element && !element.hidden && element.getClientRects().length;
  });
  return {
    yaw: rotation ? (Number(rotation[1]) + 360) % 360 : null,
    range: distance?.endsWith(' m') ? Number.parseFloat(distance) : null,
    hud: Boolean(time?.getClientRects().length && time.textContent) &&
      !obstruction && (notice.hidden || !notice.textContent.trim())
  };
}"""


@contextmanager
def frozen_server(directory: Path):
    if not (directory / 'index.html').is_file() or not (directory / REPLAY_MANIFEST).is_file():
        raise FileNotFoundError(f'Build di confronto incompleta: {directory}')
    with FilmServer(('127.0.0.1', 0), partial(FilmHandler, directory=str(directory))) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()


def simulation_data(directory: Path):
    manifest = json.loads((directory / REPLAY_MANIFEST).read_text())
    fields = ('width', 'height', 'bounds', 'stepS', 'frames', 'files', 'outer')
    return {field: manifest.get(field) for field in fields}


def verify_camera(shot: Shot, start: dict, end: dict):
    for sample in (start, end):
        if not sample['hud'] or sample['yaw'] is None or sample['range'] is None:
            raise ValueError(f'Comandi o inquadratura non pronti · {shot.title}: {sample}')
    if shot.view.get('wave') == '1':
        yaw_change = abs(start['yaw'] - end['yaw'])
        range_change = abs(start['range'] - end['range'])
        if yaw_change < 5 or range_change < 10:
            raise ValueError(f'La camera dell’onda non ha completato il movimento: {start} → {end}')
    elif any(abs(sample['range'] - shot.view['zoom']) > .1 or abs(sample['yaw'] - shot.view['yaw']) > .1
             for sample in (start, end)):
        raise ValueError(f'Posa di confronto diversa da quella richiesta: {start} → {end}')


def capture_shots(base: str, folder: Path, fps: int, shots: tuple[Shot, ...], *,
                  viewport=(WIDTH, HEIGHT), capture_style=''):
    frame = 0
    errors = []
    folder.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', headless=True, args=[
            '--enable-webgl', '--ignore-gpu-blocklist', '--enable-gpu',
        ])
        page = browser.new_page(viewport={'width': viewport[0], 'height': viewport[1]}, device_scale_factor=1)
        page.set_default_timeout(TIMEOUT)
        page.route('**/favicon.ico', lambda route: route.fulfill(status=204))
        page.add_init_script(f'({INIT_CAPTURE})()')
        page.on('pageerror', lambda error: errors.append(str(error)))

        def check_shader(message):
            if message.type == 'error' and 'THREE.WebGLProgram' in message.text:
                errors.append(message.text)

        page.on('console', check_shader)
        cdp = page.context.new_cdp_session(page)
        for shot in shots:
            page.goto(shot.url(base), wait_until='domcontentloaded')
            page.wait_for_function(READY)
            if shot.view.get('wave') == '1':
                page.locator('#followWave').wait_for(state='visible')
            # Keep the app's actual views, timeline and caution label in each capture.
            page.wait_for_timeout(1100)
            page.evaluate(ENTER_SHOT, shot.title)
            if capture_style:
                page.add_style_tag(content=capture_style)
            count = round(shot.duration * fps)
            camera = []
            for index in range(count):
                time = shot.start + (shot.end - shot.start) * index / (count - 1)
                page.evaluate(SEEK, time)
                if index in (0, count - 1):
                    camera.append(page.evaluate(CAMERA_HUD))
                picture = cdp.send('Page.captureScreenshot', {
                    'format': 'jpeg', 'quality': 95, 'fromSurface': True, 'captureBeyondViewport': False,
                })
                (folder / f'{frame:05d}.jpg').write_bytes(base64.b64decode(picture['data']))
                frame += 1
            if errors:
                raise RuntimeError(f'{shot.title}: ' + '\n'.join(errors))
            verify_camera(shot, *camera)
            print(f'{shot.title} · {count} fotogrammi · {shot.start}–{shot.end} s · '
                  f'{camera[0]["range"]:g}→{camera[-1]["range"]:g} m · '
                  f'{camera[0]["yaw"]:g}→{camera[-1]["yaw"]:g}°', flush=True)
        cdp.detach()
    return frame


def reference_frames(build: Path, folder: Path, fps: int):
    stamp = folder / 'reference.json'
    expected = {'fps': fps, 'width': WIDTH, 'height': HEIGHT, 'view': FIXED_CAMERA,
                'start': BEFORE.start, 'end': BEFORE.end, 'simulation': simulation_data(build)}
    count = round(BEFORE.duration * fps)
    if stamp.exists():
        if json.loads(stamp.read_text()) != expected:
            raise ValueError('I fotogrammi di confronto usano altri tempi, dati o impostazioni')
        if not all((folder / f'{i:05d}.jpg').is_file() for i in range(count)):
            raise ValueError('I fotogrammi di confronto sono incompleti')
    else:
        with frozen_server(build) as base:
            capture_shots(base, folder, fps, (BEFORE,))
        stamp.write_text(json.dumps(expected, indent=2) + '\n')
    return count


def copy_frames(source: Path, destination: Path, count: int):
    for index in range(count):
        name = f'{index:05d}.jpg'
        try:
            os.link(source / name, destination / name)
        except OSError:
            shutil.copy2(source / name, destination / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--before-build', type=Path, default=BEFORE_BUILD)
    parser.add_argument('--before-frames', type=Path)
    parser.add_argument('--before-only', action='store_true')
    parser.add_argument('--follow-start', type=int, default=674)
    parser.add_argument('--follow-end', type=int, default=720)
    parser.add_argument('--fps', type=int, default=15)
    parser.add_argument('--ffmpeg')
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    if not 15 <= args.fps <= 60:
        parser.error('--fps deve essere fra 15 e 60')
    if args.before_only and args.before_frames is None:
        parser.error('--before-only richiede --before-frames')
    if not 0 <= args.follow_start < args.follow_end <= 7200:
        parser.error('Intervallo di ripresa dell’onda non valido')

    with TemporaryDirectory(prefix='strata-wave-film-') as temp:
        directory = Path(temp)
        before = args.before_frames or directory / 'before'
        old_count = reference_frames(args.before_build.resolve(), before, args.fps)
        if args.before_only:
            return
        if simulation_data(args.before_build) != simulation_data(ROOT / 'public'):
            raise ValueError('Le due versioni non leggono lo stesso scenario numerico')
        follow = Shot('Dopo · Dall’acqua all’abitato', 8.5, args.follow_start, args.follow_end, {'wave': '1'})
        new = directory / 'new'
        with film_server(directory / 'build') as base:
            new_count = capture_shots(base, new, args.fps, (AFTER, follow))

        all_frames = directory / 'sequence'
        all_frames.mkdir()
        copy_frames(before, all_frames, old_count)
        for index in range(new_count):
            (new / f'{index:05d}.jpg').replace(all_frames / f'{index + old_count:05d}.jpg')
        total = old_count + new_count
        encode(ffmpeg_path(args.ffmpeg), all_frames, args.fps, total, args.output.resolve())
    print(f'{args.output} · {total} fotogrammi · {total / args.fps:.1f} s')


if __name__ == '__main__':
    main()
