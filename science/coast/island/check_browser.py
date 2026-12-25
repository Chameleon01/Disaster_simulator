"""Read back regional HUD values at exact samples and exercise switching in Chrome."""
from collections import Counter
from pathlib import Path
import argparse
import json

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[3]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:5173/")
    parser.add_argument("--screenshots", action="store_true")
    args = parser.parse_args()
    data = json.loads((ROOT / "public/coast/island/manifest.json").read_text())
    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="chrome",
            headless=True,
            args=["--enable-webgl", "--ignore-gpu-blocklist", "--enable-gpu"],
        )
        try:
            page = browser.new_page(viewport={"width": 1344, "height": 864})
            errors = []
            hits = Counter()
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.on(
                "console",
                lambda msg: errors.append(msg.text)
                if msg.type == "error" and "WebGL" in msg.text
                else None,
            )
            page.on(
                "request",
                lambda req: hits.update([req.url.split("/")[-1]])
                if "/coast/island/" in req.url
                else None,
            )
            page.goto(
                args.url.rstrip("/") + "/?view=urban&city=lombok&t=480",
                wait_until="domcontentloaded",
            )
            page.locator("#loading.done").wait_for(state="attached", timeout=60000)
            page.locator("#urbanData:not([hidden])").wait_for(state="attached", timeout=60000)
            page.locator("#readings").click()
            expect(page.locator("#urbanData")).to_be_visible(timeout=15000)
            for seconds in (480, 1000, 1600, 2400, 0, 800):
                page.locator("#seek").evaluate(
                    "(el,t)=>{el.value=String(t);el.dispatchEvent(new Event('input',{bubbles:true}))}",
                    seconds,
                )
                stats = data["stats"][seconds // data["stepS"]]
                for field, selector in [
                    ("wetAreaKm2", "#metricWater"),
                    ("maxDepthM", "#metricDepth"),
                ]:
                    expected = page.evaluate(
                        "v=>new Intl.NumberFormat('it-IT',{maximumFractionDigits:1}).format(v || 0)",
                        stats[field],
                    )
                    expect(page.locator(selector)).to_have_text(
                        expected + (" km²" if field == "wetAreaKm2" else " m"), timeout=10000
                    )
                print(seconds, stats, flush=True)
                if args.screenshots:
                    out = ROOT / ".cache/c-swe-tools"
                    out.mkdir(exist_ok=True, parents=True)
                    page.wait_for_timeout(400)
                    page.screenshot(path=out / f"island-{seconds}.png")
            page.locator("#explore").click()
            page.locator("#exitUrban").click()
            expect(page.locator("#urbanMetrics")).to_be_hidden()
            if not page.locator("#explorer").is_visible():
                page.locator("#explore").click()
            page.locator("#urban").click()
            page.locator("#urbanData:not([hidden])").wait_for(state="attached", timeout=30000)
            print("Requests", hits, flush=True)
            for file in [
                "manifest.json",
                *(data["files"][k]["file"] for k in ["sea", "mask", "indices", "depth", "landFlow", "seaFlow"]),
            ]:
                assert hits[file] == 1, hits
            assert not errors, errors
        finally:
            browser.close()


if __name__ == "__main__":
    main()
