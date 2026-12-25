"""Smoke-test the Mw 9.3 mega-wave site phases and backwash controls."""

import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
PHASE_DATA = json.loads((ROOT / "src/coast/megaPhases.json").read_text())


def open_explorer(page):
    explorer = page.locator("#explorer")
    if not explorer.is_visible():
        page.locator("#explore").click()
    expect(explorer).to_be_visible()


def open_camera_tools(page):
    distance = page.locator("#distance")
    if page.locator("#explorer").is_visible():
        page.locator("#explore").click()
    if not distance.is_visible():
        page.locator("#cameraTools").click()
    expect(distance).to_be_visible()


def click_action(page, selector):
    open_explorer(page)
    page.locator(selector).click()


def choose_area(page, site):
    open_explorer(page)
    page.locator("#urbanSites").click()
    expect(page.locator("#popover")).to_be_visible()
    page.locator(f"#popover [data-urban-site='{site}']").click()


def click_phase(page, name, expected_time):
    open_explorer(page)
    button = page.locator(f"#megaPhases [data-phase='{name}']")
    expect(button).to_be_visible()
    button.click()
    expect(page.locator("#seek")).to_have_value(str(expected_time))
    expect(page.locator("#play")).to_have_attribute("aria-label", "Riproduci")


def smoke_mega(page, base_url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.set_default_timeout(45_000)
    page.goto(base_url, wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")

    open_explorer(page)
    expect(page.locator("#mega")).to_be_visible()
    page.locator("#mega").click()
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    expect(page.locator("#megaOrigin")).to_be_visible()
    expect(page.locator("#megaOrigin span")).to_have_text("Isola")

    click_action(page, "#megaOrigin")
    expect(page.locator("#megaOrigin span")).to_have_text("Faglia")
    expect(page.locator("h1")).to_have_text("Lombok")
    choose_area(page, "ampenan")
    expect(page.locator("h1")).to_contain_text("Ampenan")
    open_explorer(page)
    expect(page.locator("#megaPhases")).to_be_visible()
    expect(page.locator("#megaPhases span")).to_have_text("Ampenan")

    phases = PHASE_DATA["sites"]["ampenan"]
    click_phase(page, "arrival", phases["arrival"])
    expect(page).to_have_url(re.compile(r"[?&]phase=arrival(?:&|$)"))
    click_phase(page, "retreat", phases["retreat"])
    click_phase(page, "drawdown", phases["drawdown"])

    open_explorer(page)
    seek_time = page.evaluate(
        """() => {
            document.querySelector('#backwash').click();
            return Number(document.querySelector('#seek').value);
        }"""
    )
    assert seek_time == 2160, f"Segui detriti non è partito da 2160 s: {seek_time}"
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pausa")
    expect(page.locator("h1")).to_have_text("Costa sud")
    open_camera_tools(page)
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^136(?:\.0)? m$"), timeout=30_000
    )
    expect(page.locator("#megaOrigin span")).to_have_text("Faglia")
    expect(page).to_have_url(re.compile(r"[?&]phase=debris(?:&|$)"))

    choose_area(page, "beach")
    expect(page.locator("h1")).to_have_text("Kuta")
    open_camera_tools(page)
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^52(?:\.0)? m$"), timeout=30_000
    )
    expect(page).to_have_url(re.compile(r"[?&]beach=1(?:&|$)"))

    page.goto(f"{base_url.rstrip('/')}/?view=mega&city=kuta&impact=1", wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_camera_tools(page)
    expect(page.locator("h1")).to_have_text("Kuta")
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^39(?:\.0)? m$"), timeout=30_000
    )
    expect(page).to_have_url(re.compile(r"[?&]impact=1(?:&|$)"))
    expect(page.locator("#speed span")).to_have_text("2×")
    expect(page.locator("#seek")).to_have_value("815")
    expect(page.locator("#urbanImpact")).to_contain_text("Altro impatto")
    click_action(page, "#urbanImpact")
    open_camera_tools(page)
    expect(page.locator("h1")).to_have_text("Costa sud")
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^44(?:\.0)? m$"), timeout=30_000
    )
    expect(page).to_have_url(re.compile(r"[?&]impact=2(?:&|$)"))

    expect(page.locator("#speed span")).to_have_text("1×")
    click_action(page, "#urbanImpact")
    open_camera_tools(page)
    expect(page.locator("h1")).to_have_text("Ampenan")
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^37(?:\.0)? m$"), timeout=30_000
    )
    expect(page).to_have_url(re.compile(r"[?&]impact=3(?:&|$)"))
    click_action(page, "#exitUrban")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_hidden()
    expect(page.locator("h1")).to_have_text("Lombok")
    expect(page.locator("#mega")).to_be_visible()
    if errors:
        raise AssertionError("Browser errors:\n" + "\n".join(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", nargs="?", default="http://127.0.0.1:5173")
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome",
            headless=True,
            args=["--enable-webgl", "--ignore-gpu-blocklist", "--enable-gpu"],
        )
        try:
            page = browser.new_page(viewport={"width": 1360, "height": 850})
            smoke_mega(page, args.base_url)
        finally:
            browser.close()
    print("Passed mega origin, Ampenan phases, south coast backwash, beach view, three impacts and exit.")


if __name__ == "__main__":
    main()
