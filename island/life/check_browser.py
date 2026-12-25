"""Verify skeletons, placement, wet response, deterministic seek and release in Chrome."""
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--url',default='http://127.0.0.1:5193')
args = parser.parse_args()
output = Path('.cache/b-life')
output.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True,args=['--enable-webgl','--ignore-gpu-blocklist','--enable-gpu'])
    page=browser.new_page(viewport={'width':1260,'height':710})
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
    page.route('**/island/life/test.*',lambda r:r.fulfill(body='{}',content_type='application/json'))
    page.route('**/life-preview',lambda r:r.fulfill(body='<!DOCTYPE html><body></body>',content_type='text/html'))
    page.goto(args.url+'/life-preview')
    for scale in [1,.001]:
        page.evaluate("async s=>{window.pedestrians=await (await import('/island/life/preview.ts')).preview(s)}",scale)
        poses=[]
        for n,(t,top) in enumerate([(4,False),(11,True),(35,False),(61,False),(4,False)]):
            state=page.evaluate("args=>window.pedestrians.render(...args)",[t,top])
            print(scale,t,{k:v for k,v in state.items() if k!='transforms'},flush=True)
            assert state["error"]==0,errors
            assert (state['actors']>0)==(t<60),errors
            poses.append(state['transforms'])
            page.screenshot(path=str(output/f'rig-{scale}-{n}.jpg'),quality=94)
        assert poses[0]==poses[-1] and poses[0]!=poses[2]
        assert (output/f'rig-{scale}-0.jpg').read_bytes()==(output/f'rig-{scale}-4.jpg').read_bytes()
        assert page.evaluate("window.pedestrians.close()")
    print(errors)
    assert not errors
    page.close()
    browser.close()
