"""Exercise the same two-hour earthquake in overview, at eye level and in the backwash."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from check_browser import readings, wait_for_replay

ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'.cache/d-next/verified'
STAT=json.loads((ROOT/'public/island/backwash/manifest.json').read_text())['stats']


def check_panel(page, trigger, panel, controls=()):
    button = page.locator(trigger)
    content = page.locator(panel)
    button.click()
    content.wait_for(state='visible')
    for selector in controls:
        page.locator(selector).wait_for(state='visible')
    button.click()
    content.wait_for(state='hidden')


def check_home_shortcut(page, url):
    page.goto(url, wait_until='domcontentloaded')
    page.locator('#loading.done').wait_for(state='attached')
    if not page.locator('#explore').count():
        return
    page.locator('#followWave').wait_for(state='visible')
    check_panel(page, '#explore', '#explorer', ('#mega', '#urban'))
    page.locator('#followWave').click()
    page.get_by_role('heading', name='Kuta', exact=True).wait_for(state='visible')
    page.wait_for_function('''() => {
        const route = new URLSearchParams(location.search);
        return route.get('view') === 'mega' && route.get('wave') === '1';
    }''')
    wait_for_replay(page)
    check_panel(page, '#explore', '#explorer', ('#urbanStreet', '#urbanImpact', '#megaPhases', '#urbanSites'))
    check_panel(page, '#cameraTools', '.maptools')


def verify(page,url,out=OUT):
    out.mkdir(parents=True, exist_ok=True)
    requests,errors=[],[]
    def console(entry):
        if entry.type=='error' or (entry.type=='warning' and any(word in entry.text for word in (
            'non disponibile','GL_INVALID','Shader Error','compile','non validi','tassello'))):
            errors.append(entry.text[:1200])
    page.on('console',console)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('response',lambda r:requests.append(urlsplit(r.url).path) if r.ok else None)
    page.set_default_timeout(60_000)
    def check(name,second,close=False):
        wait_for_replay(page, second)
        assert page.locator('#seek').get_attribute('max')=='7200'
        if close:
            # Actors are lazy-loaded only on visible passable streets. Over
            # flooded coast check the active debris chunk instead. On rewind
            # the very same camera must request pedestrians on the dry ground.
            prefix=('/island/backwash/t'+str(min(7080,second//120*120))+'.bin.gz'
                    if name in ('debris','end') else '/street/people/')
            page.wait_for_function("""prefix=>performance.getEntriesByType('resource').some(
              r=>r.name.includes(prefix)&&(r.name.endsWith('.glb')||r.name.endsWith('.bin.gz')))""",arg=prefix)
        page.wait_for_timeout(850)
        assert '/coast/mega/load-threshold.u16.gz' in requests
        assert '/island/blocks/centres.i32.gz' in requests
        assert '/island/backwash/manifest.json' in requests
        assert not any(v.startswith(('/coast/island/','/island/urban/')) for v in requests)
        if close:
            assert '/street/coconut.glb' in requests
            assert '/island/backwash/currents.i8.gz' in requests
            assert any(v.startswith('/island/blocks/') and v.endswith('.json.gz') for v in requests)
        expected=STAT[second//20]['returned']
        with readings(page):
            assert page.locator('#returnedGroup').is_visible()==bool(expected)
            if expected:
                assert int(''.join(filter(str.isdigit,page.locator('#returnedValue').inner_text())))==expected
            count,total=[int(''.join(filter(str.isdigit,s))) for s in page.locator('#metricLoad').inner_text().split('/')]
        assert total==1265583
        if second==0:assert count==0
        if second==7200:assert count==8872
        page.mouse.move(0, 0)
        page.screenshot(path=out/(name+'.jpg'),quality=94)
        assert not errors,errors
        print(name,second,count,expected,flush=True)
    def scene(name,query,second,close=True):
        requests.clear()
        page.goto(url+'?view=mega&'+query,wait_until='domcontentloaded')
        page.locator('#loading.done').wait_for(state='attached')
        check(name,second,close)
    def seek(name,second):
        page.locator('#seek').evaluate("""(el,t)=>{el.value=t; el.dispatchEvent(new Event('input',{bubbles:true}))}""",second)
        check(name,second,True)

    check_home_shortcut(page, url)
    scene('source','source=1&t=0',0,False)
    scene('regional','t=2360',2360,False)
    scene('retreat','city=ampenan&streetview=1&zoom=48&t=240',240)
    seek('wave',1740)
    scene('walk','city=ampenan&streetview=3&zoom=1.7&t=0',0)
    scene('shops','impact=1',815)
    seek('damage',869)
    seek('restored',0)
    scene('south','impact=2',880)
    seek('impact',909)
    scene('ampenan','impact=3',1680)
    scene('beach','beach=1',753)
    scene('debris','phase=debris',2160)
    assert '/island/backwash/t2160.bin.gz' in requests
    seek('end',7200)
    seek('rewind',0)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url',default='http://127.0.0.1:5173/')
    parser.add_argument('--out',type=Path,default=OUT,help='Directory for Chrome screenshots')
    args=parser.parse_args()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True,
                                    args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu'])
        page=browser.new_page(viewport={'width':1360,'height':850})
        try:
            verify(page,args.url.rstrip('/')+'/',args.out)
        except Exception:
            page.screenshot(path=args.out/'fail.jpg')
            raise
        finally:
            browser.close()
