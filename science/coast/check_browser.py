"""Read back four offshore comparisons and exercise both peak buttons in Chrome."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:5173/")
    args = parser.parse_args()
    data = Path(__file__).resolve().parents[2] / "public/coast/comparison.json"
    stations = {s["id"]: s for s in json.loads(data.read_text())["stations"]}
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True,
                                    args=["--enable-webgl", "--ignore-gpu-blocklist", "--enable-gpu"])
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.goto(args.url.rstrip("/") + "/?coast=1", wait_until="domcontentloaded")
            page.locator("#loading.done").wait_for(state="attached", timeout=45000)
            picker = page.locator(".coastal-select select")
            expect(picker.locator("option")).to_have_count(len(stations), timeout=15000)
            page.locator(".coastal-pin:visible").first.click(timeout=10000)
            for name in ("bayan", "labuhan", "ekas", "ampenan"):
                picker.select_option(value=name)
                station = stations[name]
                expect(page.locator("#coastal-title")).to_have_text(station["name"])
                for key in ("base", "fine"):
                    peak = page.locator(f"[data-{key}-peak]")
                    expect(peak).to_be_visible()
                    peak.click()
                    record = station[key]
                    expect(page.locator("#seek")).to_have_value(str(record["peakS"]))
                    # The slider changes synchronously, the chart on the next render.
                    readout = page.locator(f"[data-{key}-value]")
                    expected = format(record["peakM"], ".3f").replace(".", ",")
                    expect(readout).to_contain_text(expected)
                    text = readout.inner_text()
                    value = float(text.split()[0].replace(",", ".").replace("−", "-"))
                    assert abs(record["peakM"] - value) <= 0.000501, (name, key, text)
                    print(name, key, record["peakS"], text)
            assert not errors, errors
        finally:
            browser.close()


if __name__ == "__main__":
    main()
