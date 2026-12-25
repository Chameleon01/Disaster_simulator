"""Record the Megatsunami replay from the app with Playwright and FFmpeg.

Run from the repository with `python3 island/urban/film_mega.py`. The script
needs Playwright with Chrome, project Node dependencies and FFmpeg. It builds
and serves a private copy by default. Use --base-url to record an existing build.
"""

import argparse
import base64
from contextlib import contextmanager
from dataclasses import dataclass
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlencode

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[2]
WIDTH, HEIGHT = 1280, 800
OUTPUT = ROOT / 'artifacts/strata-d/Megatsunami-Lombok.mp4'
TIMEOUT = 60_000


@dataclass(frozen=True)
class Shot:
    title: str
    duration: float
    start: int
    end: int
    view: dict[str, str | float]
    hold: float = 0

    def url(self, base_url: str) -> str:
        query = urlencode({'view': 'mega', 't': self.start, **self.view})
        return f'{base_url.rstrip("/")}/?{query}'


SHOTS = (
    Shot('Sorgente sismica ipotetica', 3, 0, 50, {'source': '1'}),
    Shot('Propagazione attorno a Lombok', 3.3, 50, 150, {}),
    Shot('Ampenan · Ritiro del mare', 3.2, 150, 320,
         {'lon': 116.074, 'lat': -8.572, 'zoom': 9200, 'tilt': 45, 'yaw': 0}),
    Shot('Costa sud · L’onda raggiunge la spiaggia', 2.8, 675, 716,
         {'lon': 116.3260286, 'lat': -8.9077696, 'zoom': 39, 'yaw': 181.4, 'tilt': 49}),
    Shot('Kuta · L’onda fra i negozi', 3.8, 815, 870, {'impact': '1'}),
    Shot('Costa sud · Cedimenti simulati', 4.5, 890, 928,
         {'lon': 116.5062519, 'lat': -8.8904456, 'zoom': 44, 'yaw': 110.8, 'tilt': 49}),
    Shot('Ampenan · A livello strada', 2.6, 1560, 1665,
         {'city': 'ampenan', 'streetview': '3', 'zoom': 1.7}),
    Shot('Ampenan · L’acqua avanza nell’abitato', 4.4, 1665, 1920,
         {'lon': 116.0731305, 'lat': -8.5633428, 'zoom': 37, 'tilt': 43, 'yaw': 0}),
    Shot('Costa sud · Detriti trascinati in mare', 4.0, 2145, 2280, {'phase': 'debris'}),
    Shot('Fine del replay · Due ore dal sisma', 3.0, 6650, 7200, {}, hold=1),
)


INIT_CAPTURE = """() => {
  const nativeFrame = window.requestAnimationFrame.bind(window);
  const film = window.__filmCapture = {manual: false};
  let queued = [];
  window.requestAnimationFrame = (callback) => {
    if (!film.manual) return nativeFrame(callback);
    queued.push(callback);
    return queued.length;
  };
  film.frame = () => new Promise(resolve => nativeFrame(now => {
    const callbacks = queued;
    queued = [];
    callbacks.forEach(callback => callback(now));
    resolve();
  }));
}"""

READY = """() => document.querySelector('#loading.done') &&
  !document.querySelector('#urbanData').hidden &&
  !document.querySelector('#urbanMessage').textContent"""

ENTER_SHOT = """async (title) => {
  await document.fonts.ready;
  document.querySelector('#seek').step = 'any';
  const caption = document.createElement('div');
  caption.textContent = title;
  caption.setAttribute('aria-hidden', 'true');
  Object.assign(caption.style, {
    position: 'fixed', zIndex: '100', top: '24px', left: '50%',
    transform: 'translateX(-50%)', pointerEvents: 'none',
    color: '#f3f4ed', background: 'rgba(9, 19, 26, .88)',
    border: '1px solid rgba(230, 241, 240, .25)', borderRadius: '8px',
    padding: '8px 13px', font: '600 13px Inter, system-ui, sans-serif',
    boxShadow: '0 2px 12px rgba(3, 11, 16, .24)', letterSpacing: '.01em'
  });
  document.body.appendChild(caption);
  window.__filmCapture.manual = true;
}"""

SEEK = """async (time) => {
  const seek = document.querySelector('#seek');
  seek.valueAsNumber = time;
  seek.dispatchEvent(new Event('input', {bubbles: true}));
  const film = window.__filmCapture;
  await film.frame();
  for (let wait = 0; document.querySelector('#urbanData').hidden; wait++) {
    const status = document.querySelector('#urbanMessage').textContent;
    if (wait >= 100 || status.includes('non disponibili')) {
      throw new Error(status || 'Campo del replay non pronto');
    }
    await new Promise(resolve => setTimeout(resolve, 30));
    await film.frame();
  }
  if (Math.abs(seek.valueAsNumber - time) > .01) throw new Error('Tempo del replay fuori scala');
}"""


class FilmHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        if len(args) > 1 and str(args[1]).startswith(('4', '5')):
            super().log_message(format, *args)


class FilmServer(ThreadingHTTPServer):
    request_queue_size = 64


@contextmanager
def film_server(build_dir: Path):
    # Vite 6 exposes copyPublicDir through the JS API. Symlinks keep the
    # large simulation data in one place and leave the app's production dist alone.
    subprocess.run([
        'node', '--input-type=module', '-e',
        'import {build} from "vite"; await build({build:{outDir:process.argv[1],'
        'copyPublicDir:false,emptyOutDir:true}});', str(build_dir),
    ], cwd=ROOT, check=True)
    for asset in (ROOT / 'public').iterdir():
        if not asset.name.startswith('.'):
            (build_dir / asset.name).symlink_to(asset, target_is_directory=asset.is_dir())
    handler = partial(FilmHandler, directory=str(build_dir))
    with FilmServer(('127.0.0.1', 0), handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            worker.join()


def capture(base_url: str, directory: Path, fps: int):
    frame = 0
    # The Playwright context owns Chrome. Its driver can shut down even when
    # the last CDP screenshot session leaves Browser.close waiting for an ACK.
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', headless=True, args=[
            '--enable-webgl', '--ignore-gpu-blocklist', '--enable-gpu',
        ])
        page = browser.new_page(viewport={'width': WIDTH, 'height': HEIGHT}, device_scale_factor=1)
        page.set_default_timeout(TIMEOUT)
        page.route('**/favicon.ico', lambda route: route.fulfill(status=204))
        page.add_init_script(f'({INIT_CAPTURE})()')
        cdp = page.context.new_cdp_session(page)
        errors = []

        def on_console(message):
            if message.type == 'error' and 'THREE.WebGLProgram' in message.text:
                errors.append(message.text)

        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', on_console)

        for shot in SHOTS:
            page.goto(shot.url(base_url), wait_until='domcontentloaded')
            page.wait_for_function(READY)
            # Keep the clock paused while asynchronous town geometry settles.
            page.wait_for_timeout(900)
            page.evaluate(ENTER_SHOT, shot.title)
            count = round(shot.duration * fps)
            advancing = max(2, count - round(shot.hold * fps))
            for index in range(count):
                progress = min(1, index / (advancing - 1))
                page.evaluate(SEEK, shot.start + (shot.end - shot.start) * progress)
                image = cdp.send('Page.captureScreenshot', {
                    'format': 'jpeg', 'quality': 95, 'fromSurface': True, 'captureBeyondViewport': False,
                })
                (directory / f'{frame:05d}.jpg').write_bytes(base64.b64decode(image['data']))
                frame += 1
            if errors:
                raise RuntimeError(f'{shot.title}: ' + '\n'.join(errors))
            print(f'{shot.title} — {shot.start}–{shot.end} s', flush=True)
        cdp.detach()
    return frame


def ffmpeg_path(value: str | None):
    if value:
        return str(Path(value).expanduser().resolve()) if Path(value).expanduser().is_file() else value
    if installed := shutil.which('ffmpeg'):
        return installed
    binaries = ROOT / '.cache/b-film/vendor/imageio_ffmpeg/binaries'
    candidates = sorted(path for path in binaries.glob('ffmpeg-*') if path.is_file())
    if candidates:
        return str(candidates[0])
    raise SystemExit('FFmpeg mancante. Passa il percorso con --ffmpeg.')


def encode(ffmpeg: str, directory: Path, fps: int, frame_count: int, output: Path):
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='strata-encode-', dir=output.parent) as temp:
        encoded = Path(temp) / output.name
        subprocess.run([
            ffmpeg, '-hide_banner', '-v', 'error', '-framerate', str(fps),
            '-i', str(directory / '%05d.jpg'), '-frames:v', str(frame_count),
            '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p,'
            'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
            '-c:v', 'libx264', '-threads', '4', '-preset', 'fast', '-crf', '17',
            '-movflags', '+faststart', '-metadata', 'title=Megatsunami a Lombok · Strata',
            '-an', str(encoded),
        ], check=True)
        subprocess.run([ffmpeg, '-hide_banner', '-v', 'error', '-xerror', '-i', str(encoded),
                        '-f', 'null', '-'], check=True)
        encoded.replace(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', help='registra una build già avviata')
    parser.add_argument('--ffmpeg', help='percorso a FFmpeg')
    parser.add_argument('--fps', type=int, default=15)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    if not 15 <= args.fps <= 60:
        parser.error('--fps deve essere fra 15 e 60')
    ffmpeg = ffmpeg_path(args.ffmpeg)
    with TemporaryDirectory(prefix='strata-mega-film-') as temp:
        folder = Path(temp)
        if args.base_url:
            count = capture(args.base_url, folder, args.fps)
        else:
            with film_server(folder / 'build') as base_url:
                count = capture(base_url, folder, args.fps)
        encode(ffmpeg, folder, args.fps, count, args.output.resolve())
    print(f'{args.output} · {count} fotogrammi · {count / args.fps:.1f} s')


if __name__ == '__main__':
    main()
