"""Smoke-test Strata's urban navigation and local tile streaming in Chrome."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

OUT = Path(__file__).resolve().parents[1] / '.cache/d-work'
OUT.mkdir(parents=True, exist_ok=True)


def exercise(browser, url):
    page = browser.new_page(viewport={'width': 1320, 'height': 820})
    errors, warnings, paths = [], [], []
    page.on('console', lambda m: (errors if m.type == 'error' else warnings).append(m.text)
            if m.type in ('warning', 'error') else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('response', lambda r: paths.append(urlsplit(r.url).path) if r.ok else None)
    page.set_default_timeout(30_000)
    heading = page.locator('h1')
    slider = page.locator('#distance')

    def open_page(query=''):
        paths.clear()
        page.goto(url+query, wait_until='domcontentloaded')
        page.locator('#loading.done').wait_for(state='attached')

    def check_site(site, name, suffix=""):
        expect(heading).to_have_text(name, timeout=30_000)
        expect(page.locator('body.urban')).to_have_count(1)
        expect(page.locator('#subtitle')).to_contain_text('Altezze stimate')
        expect(page.locator('#attribution')).to_contain_text('OpenStreetMap')
        page.wait_for_function("""id => performance.getEntriesByType('resource')
            .filter(e => e.name.includes('/island/'+id+'/') && e.name.endsWith('.json.gz')).length >= 4""", arg=site)
        page.wait_for_timeout(1100)
        prefix = '/island/'+site+'/'
        assert prefix+'ground.webp' in paths
        assert '/island/details.glb' in paths
        assert not any(p.startswith(('/street/', '/bay/')) for p in paths)
        count = len(set(p for p in paths if p.startswith(prefix) and p.endswith('.json.gz')))
        print(site, slider.get_attribute('aria-valuetext'), count, 'local tiles', flush=True)
        page.screenshot(path=OUT / ('strata-'+site+suffix+'.jpg'), quality=91)

    try:
        open_page()
        expect(heading).to_have_text('Lombok')
        assert not any(p.startswith('/island/') for p in paths)
        page.locator('#locations').click()
        page.locator('[data-location=ampenan]').click()
        check_site('ampenan', 'Ampenan')
        page.mouse.move(620, 430)
        for _ in range(5):
            page.mouse.wheel(0, -400)
            page.wait_for_timeout(110)
        page.wait_for_function("document.querySelector('#distance').getAttribute('aria-valuetext')?.startsWith('250.')")
        expect(heading).to_have_text('Ampenan')
        page.keyboard.down('w')
        page.wait_for_timeout(750)
        page.keyboard.up('w')
        page.screenshot(path=OUT / 'strata-ampenan-close.jpg', quality=91)
        page.locator('#locations').click()
        page.locator('[data-location=labuhan]').click()
        check_site('labuhan', 'Labuhan Lombok')
        page.locator('#epicenter').click()
        expect(heading).to_have_text('Lombok', timeout=30_000)
        expect(page.locator('body.urban')).to_have_count(0)
        for site in ('lembar', 'tanjung', 'praya', 'selong'):
            open_page('?city='+site+'&zoom=1250')
            check_site(site, site.title())
        assert not any('Dettaglio urbano' in warning for warning in warnings), warnings
        # A corrupt tile must not block the rest of the site or regional map.
        page.set_viewport_size({'width': 390, 'height': 844})
        page.route('**/island/labuhan/3-2.json.gz', lambda route: route.fulfill(status=200, body='broken'))
        open_page('?city=labuhan&zoom=250')
        check_site('labuhan', 'Labuhan Lombok', '-corrupt')
        assert any('Dati urbani alterati' in warning for warning in warnings), warnings
        page.locator('#epicenter').click()
        expect(heading).to_have_text('Lombok', timeout=30_000)
        assert not errors, errors
    except Exception:
        print('Chrome errors', errors, 'warnings', warnings, 'last requests', paths[-12:])
        page.screenshot(path=OUT / 'failed.jpg')
        raise
    finally:
        page.close()


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('url', nargs='?', default='http://127.0.0.1:5173/')
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True,
                                    args=['--enable-webgl', '--ignore-gpu-blocklist', '--enable-gpu'])
        try:
            exercise(browser, args.parse_args().url.rstrip('/')+'/')
        finally:
            browser.close()
