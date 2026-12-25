"""Chrome/WebGL checks for the island overview and coastal simulations."""
import argparse
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit
import json

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '.cache/d-urban'


def wait_for_replay(page, second=None):
    page.locator('#urbanData:not([hidden])').wait_for(state='attached')
    page.wait_for_function('''t =>
        (t === null || document.querySelector('#seek').valueAsNumber === t) &&
        !document.querySelector('#urbanMessage')?.textContent &&
        document.querySelector('#metricLoad').textContent.includes('/')''', arg=second)


@contextmanager
def readings(page):
    toggle = page.locator('#readings')
    load = page.locator('#metricLoad')
    opened = toggle.is_visible() and not load.is_visible()
    if opened:
        toggle.click()
    try:
        load.wait_for(state='visible')
        yield
    finally:
        if opened:
            toggle.click()
            load.wait_for(state='hidden')


def exercise(browser, url, cases, out=OUT):
    out.mkdir(parents=True, exist_ok=True)
    page = browser.new_page(viewport={'width': 1360, 'height': 850})
    errors, warnings, paths = [], [], []
    page.on('console', lambda m: (errors if m.type == 'error' else warnings).append(m.text)
            if m.type in ('warning', 'error') else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('response', lambda r: paths.append(urlsplit(r.url).path) if r.ok else None)
    page.set_default_timeout(40_000)

    def check(site, zoom, time):
        paths.clear()
        target='&lon=116.0743&lat=-8.57085' if site=='lombok' and zoom<8000 else ''
        page.goto(url+'?view=urban&city='+site+'&zoom='+str(zoom)+'&t='+str(time)+target, wait_until='domcontentloaded')
        page.locator('#loading.done').wait_for(state='attached')
        wait_for_replay(page, time)
        page.wait_for_timeout(1650)
        with readings(page):
            metrics = page.locator('#urbanMetrics').inner_text()
            marks = page.locator('#metricLoad').inner_text()
        print(site, zoom, time, metrics.replace('\n',' '), flush=True)
        page.mouse.move(0, 0)
        page.screenshot(path=out / f'{site}-{zoom}-{time}.jpg', quality=92)
        counts = tuple(int(''.join(ch for ch in group if ch.isdigit())) for group in marks.split('/'))
        if site == 'lombok':
            assert '/island/blocks/centres.i32.gz' in paths
            assert '/coast/island/load-threshold.u16.gz' in paths
            if zoom<1000:
                assert any(p.startswith('/island/blocks/') and p.endswith('.json.gz') for p in paths)
            assert counts[1] == 1265583, counts
            expected = {0:0,480:0,800:9155,1200:49194,2400:58900}
            if time in expected:
                assert counts[0] == expected[time], counts
        else:
            path = 'island/urban/'+site+'/'
            meta = json.loads((ROOT/'public'/path/'manifest.json').read_text())
            assert counts == (sum(t<=time for _,t in meta['events']),meta['total']), counts
            assert '/'+path+'debris.bin.gz' in paths
            assert not any(p.startswith('/coast/island/') for p in paths)
            if site != 'kuta':
                assert any(p.startswith('/island/'+site+'/') and p.endswith('.json.gz') for p in paths)
        assert not errors, errors
        assert not any(any(k in m for k in ('urbano non disponibile','Shader Error','Detriti illustrativi','tassello','INVALID_OPERATION'))
                       for m in warnings), warnings

    try:
        for case in cases:
            site,zoom,time=case.split(',')
            check(site,int(zoom),int(time))
    except Exception:
        print('Chrome errors', errors[-5:], 'warnings', warnings[-5:], 'last requests', paths[-10:])
        page.screenshot(path=out / 'failed.jpg')
        raise
    finally:
        page.close()


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--url', default='http://127.0.0.1:5173/')
    args.add_argument('--out', type=Path, default=OUT, help='Directory for Chrome screenshots')
    args.add_argument('cases',nargs='*',default=['lombok,135000,1200','ampenan,1250,160','kuta,1950,260',
        'ampenan,200,135','labuhan,1200,190','tanjung,1150,180','lembar,1150,180','kuta,230,240'])
    options=args.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True,
                                    args=['--enable-webgl', '--ignore-gpu-blocklist', '--enable-gpu'])
        try:
            exercise(browser, options.url.rstrip('/')+'/', options.cases, options.out)
        finally:
            browser.close()
