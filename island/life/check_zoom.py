"""Run a continuous round trip to eye level in the current Chrome app."""
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument('--url',default='http://127.0.0.1:5193')
args=parser.parse_args()
out=Path('.cache/b-life')
out.mkdir(exist_ok=True,parents=True)

with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    page.add_init_script("performance.setResourceTimingBufferSize(3000)")
    issues=[]
    page.on('pageerror',lambda e:issues.append(str(e)))
    page.on('console',lambda msg:issues.append(msg.text[:350]) if msg.type=='error' else None)
    page.goto(f'{args.url}/?view=urban&city=ampenan&streetview=1&zoom=58&t=108',wait_until='domcontentloaded')
    page.wait_for_function("performance.getEntriesByType('resource').filter(r=>r.name.includes('/street/people/')&&r.name.includes('.glb')).length>=7",timeout=50000)
    page.wait_for_timeout(2000)
    page.mouse.move(740,432)
    get_range="""()=>parseFloat(document.querySelector('#distance').getAttribute('aria-valuetext'))"""
    def snap(label):
        distance=page.evaluate(get_range)
        print(label,distance,flush=True)
        page.screenshot(path=out/f'ampenan-{label}.jpg',quality=97)
        assert page.evaluate("!document.querySelector('canvas#world').getContext('webgl2').isContextLost()")
        return distance
    start=snap('obliqua')
    assert abs(start-58)<.5
    for sign in [-1,1]:
        samples=[]
        for step in range(10):
            page.mouse.wheel(0,sign*98)
            page.wait_for_timeout(140)
            samples.append(page.evaluate(get_range))
        page.wait_for_timeout(2400)
        print('wheel',samples,flush=True)
        assert len(set(samples))>=5
        assert all((b-a)*sign>=-.1 for a,b in zip(samples,samples[1:]))
        end=snap('strada' if sign<0 else 'ritorno')
        assert end<=1.9 if sign<0 else abs(end-start)<2
    print(issues)
    assert not issues
    page.close()
    browser.close()
