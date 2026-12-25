"""Show the same beach and shopfront before, during and after the simulated flood.

Run after npm run verify. The last two shots jump straight to the final sample.
Every frame, including its clock, is captured in the web app.
"""
from film_mega import ROOT, Shot, encode, ffmpeg_path
from film_shore import STYLE
from film_wave import capture_shots, frozen_server

BEACH = {'lon': 116.32603, 'lat': -8.90815, 'zoom': 24, 'yaw': 116, 'tilt': 74}
SHOPS = {'lon': 116.3260286, 'lat': -8.9077696, 'zoom': 39, 'yaw': 181.4, 'tilt': 49}
SHOTS = (
    Shot('Kuta est · L’arrivo sulla spiaggia', 9, 689, 698, BEACH),
    Shot('Kuta est · Dalla spiaggia alle botteghe', 10, 698, 718, SHOPS),
    Shot('Dopo due ore · Le botteghe', 3, 7200, 7200, SHOPS),
    Shot('Dopo due ore · La spiaggia', 3, 7200, 7200, BEACH),
)

if __name__ == '__main__':
    fps = 24
    directory = ROOT / '.cache/d-persist/film'
    with frozen_server(ROOT / 'dist') as base:
        frames = capture_shots(base, directory, fps, SHOTS, viewport=(1440, 810), capture_style=STYLE)
    encode(ffmpeg_path(None), directory, fps, frames, ROOT / 'artifacts/strata-d/Dopo-onda-Kuta.mp4')
    print(f'{frames} fotogrammi verificati')
