"""Capture a real-time beach crossing from the built app, with three fixed cameras."""
from film_mega import ROOT, Shot, encode, ffmpeg_path
from film_wave import capture_shots, frozen_server

# Keep the live simulation time, attribution and hypothesis visible. Controls
# such as the interactive player's next playback rate do not apply to the film.
STYLE = """
#app > :not(canvas, .shade, header, footer, #transport) { display: none !important }
header .separator, header button, header .tools, #transport > :not(.clock), #end { display: none !important }
#transport { position: fixed !important; top: 24px !important; right: 34px !important;
              left: auto !important; bottom: auto !important; transform: none !important;
              width: auto !important; height: 38px !important; padding: 0 14px !important;
              background: #09131acc !important; border-radius: 9px !important }
.clock { display: block !important; width: auto !important; margin: 0 !important }
.clock time { font-size: 16px !important; letter-spacing: 1px }
footer button { font-size: 13px !important; color: #fffc !important; text-shadow: 0 1px 4px #050709 }
#credits::after { content: '   ·   Lombok   ·   Griglia di 101 m' }
body > div[aria-hidden] { font-size: 16px !important }
"""

# One continuous regional clock. Time within each interval is interpolated
# from the twenty-second solver frames exactly as in the interactive view.
SHOTS = (
    Shot('Kuta est · Dal mare', 7, 684, 691,
         {'lon': 116.32603, 'lat': -8.90845, 'zoom': 22, 'yaw': 140, 'tilt': 78}),
    Shot('Kuta est · Sulla spiaggia', 7, 691, 698,
         {'lon': 116.32603, 'lat': -8.90815, 'zoom': 24, 'yaw': 116, 'tilt': 74}),
    Shot('Kuta est · Le prime case', 12, 698, 710,
         {'lon': 116.3260286, 'lat': -8.9077696, 'zoom': 39, 'yaw': 181.4, 'tilt': 49}),
)


if __name__ == '__main__':
    fps = 24
    directory = ROOT / '.cache/d-surge/shore'
    with frozen_server(ROOT / 'dist') as base:
        frames = capture_shots(base, directory, fps, SHOTS, viewport=(1440,810), capture_style=STYLE)
    encode(ffmpeg_path(None), directory, fps, frames, ROOT / 'artifacts/strata-d/Spiaggia-Kuta.mp4')
    print(f'{frames} fotogrammi verificati')
