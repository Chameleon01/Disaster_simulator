"""Exercise real street views on an isolated Vite dev server with Chrome."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout

parser=argparse.ArgumentParser()
parser.add_argument('--url',default='http://127.0.0.1:5193')
parser.add_argument('--sites',default='kuta,ampenan,tanjung,labuhan,lembar,lombok,mega')
parser.add_argument('--time',type=float)
parser.add_argument('--zoom',type=float,default=1.7)
parser.add_argument('--width',type=int,default=1440)
args=parser.parse_args()
out=Path('.cache/b-life')
out.mkdir(exist_ok=True)
points=json.loads(Path('src/streetSpots.json').read_text())
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu'])
    issues=[]
    for site in args.sites.split(','):
        page=browser.new_page(viewport={'width':args.width,'height':round(args.width*.625)})
        page.add_init_script("performance.setResourceTimingBufferSize(3000)")
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('console',lambda msg:print(msg.type,msg.text[:410],flush=True) if msg.type in ['error','warning'] else None)
        page.on('console',lambda msg:errors.append(msg.text[:250]) if msg.type=='error' else None)
        page.on('response',lambda res:print('HTTP',res.status,res.url,flush=True) if res.status>=400 else None)
        spot=points.get(site,points['ampenan'])[0]
        t=spot.get('tDry',spot['t']-5) if site in points else 0
        if args.time is not None:t=args.time
        suffix='' if args.time is None else f'-t{args.time:g}'
        path=f'view=urban&city={site}&streetview=1'
        if site=='mega':
            path='view=mega&city=kuta&streetview=1'
        if site=='lombok':
            path=f"view=urban&city=lombok&lon={spot['lon']}&lat={spot['lat']}"
        page.goto(f'{args.url}/?{path}&zoom={args.zoom}&t={t}',wait_until='domcontentloaded')
        try:
            page.wait_for_function("performance.getEntriesByType('resource').filter(r=>r.name.includes('/street/people/')&&r.name.includes('.glb')).length>=7",timeout=50000)
        except PlaywrightTimeout:
            errors.append('Missing people assets')
        page.wait_for_timeout(2400)
        print(site,page.url,page.locator('body').inner_text()[:190].replace('\n',' '),flush=True)
        page.screenshot(path=str(out/f'{site}-{args.zoom}{suffix}.jpg'),quality=97)
        if page.locator('canvas#world').count():
            if page.locator('canvas#world').evaluate("e=>e.getContext('webgl2').getError()")!=0:errors.append('WebGL error')
        print('ISSUES',site,errors,flush=True)
        if errors:issues.append((site,errors))
        page.close()
    browser.close()
    assert not issues,issues
