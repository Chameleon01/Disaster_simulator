"""Browser checks for close urban street view and its walking controls."""

import argparse
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


CITY_NAMES = {
    "kuta": "Kuta",
    "ampenan": "Ampenan",
    "labuhan": "Labuhan",
    "tanjung": "Tanjung",
    "lembar": "Lembar",
}
OUT = Path(".cache/a-close/qa")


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


def capture(page, name):
    OUT.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(OUT / name), animations="disabled")


def load(page, base_url, query):
    page.goto(f"{base_url.rstrip('/')}/?{query}", wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_camera_tools(page)


def set_slider_to_floor(page):
    page.locator("#distance").evaluate(
        "input => { input.value = input.max; input.dispatchEvent(new Event('input', {bubbles:true})); }"
    )
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^1\.70? m$"), timeout=30_000
    )


def check_site_floors(browser, base_url):
    for city, name in CITY_NAMES.items():
        page = browser.new_page(viewport={"width": 1360, "height": 850})
        page.set_default_timeout(45_000)
        load(page, base_url, f"view=urban&city={city}")
        expect(page.locator("h1")).to_contain_text(name)
        if city == "kuta":
            page.wait_for_function(
                """() => {
                    const value = document.querySelector('#distance')?.getAttribute('aria-valuetext') ?? '';
                    const match = value.match(/^([\\d.]+) (m|km)$/);
                    return match && Number(match[1]) * (match[2] === 'km' ? 1000 : 1) < 10000;
                }""",
                timeout=45_000,
            )
        set_slider_to_floor(page)
        if city == "kuta":
            capture(page, "kuta-1_7m.png")
        page.close()

    page = browser.new_page(viewport={"width": 1360, "height": 850})
    page.set_default_timeout(45_000)
    load(page, base_url, "view=urban&city=lombok")
    page.locator("#distance").evaluate(
        "input => { input.value = input.max; input.dispatchEvent(new Event('input', {bubbles:true})); }"
    )
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^150(?:\.0)? m$")
    )
    page.close()


def check_city_entry_and_cycle(browser, base_url):
    page = browser.new_page(viewport={"width": 1360, "height": 850})
    page.set_default_timeout(45_000)
    load(page, base_url, "view=urban&city=kuta")
    open_explorer(page)
    street = page.locator("#urbanStreet")
    expect(street).to_be_visible()
    expect(street).to_contain_text("In strada")

    street.click()
    open_camera_tools(page)
    expect(page).to_have_url(re.compile(r"[?&]streetview=1(?:&|$)"))
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^48(?:\.0)? m$")
    )
    expect(street).to_contain_text("A piedi")
    capture(page, "kuta-streetview-48m.png")

    click_action(page, "#urbanStreet")
    open_camera_tools(page)
    expect(street).to_contain_text(re.compile(r"Dall['’]alto"))
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^1\.70? m$"), timeout=30_000
    )
    capture(page, "kuta-pedestrian-1_7m.png")

    click_action(page, "#urbanImpact")
    open_camera_tools(page)
    expect(page).to_have_url(re.compile(r"[?&]impact=1(?:&|$)"))
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^146(?:\.0)? m$")
    )
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pausa")

    page.locator("#home").click()
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_camera_tools(page)
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^(?:[1-9][\d.]* ?(?:m|km))$")
    )
    click_action(page, "#exitUrban")
    expect(page.locator("#urbanTools")).to_be_hidden()
    expect(page.locator("#seek")).to_have_attribute("max", "4500")
    page.close()


def check_island_entry(browser, base_url):
    page = browser.new_page(viewport={"width": 1360, "height": 850})
    page.set_default_timeout(45_000)
    load(page, base_url, "view=urban&city=lombok")
    open_explorer(page)
    street = page.locator("#urbanStreet")
    expect(street).to_be_visible()
    street.click()
    open_camera_tools(page)
    page.wait_for_function(
        "new URL(location.href).searchParams.get('streetview') === '1'",
        timeout=30_000,
    )
    params = parse_qs(urlsplit(page.url).query)
    city = params.get("city", [""])[0]
    assert city in CITY_NAMES, f"In strada dall'isola non ha scelto una delle 5 aree: {page.url}"
    expect(page.locator("h1")).to_contain_text(CITY_NAMES[city])
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^48(?:\.0)? m$")
    )
    page.locator("#home").click()
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_camera_tools(page)
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^(?:150(?:\.0)? m|[\d.]+ km)$"), timeout=30_000
    )
    page.close()


def check_rotation_and_wasd(browser, base_url):
    page = browser.new_page(viewport={"width": 1360, "height": 850})
    page.set_default_timeout(45_000)
    load(page, base_url, "view=urban&city=kuta&streetview=1&zoom=1.7")
    open_camera_tools(page)
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^1\.70? m$")
    )
    if page.locator("#play").get_attribute("aria-label") == "Pausa":
        page.locator("#play").click()
    canvas = page.locator("#world")
    expect(canvas).to_be_visible()
    capture(page, "kuta-controls-before.png")
    before = canvas.screenshot(animations="disabled")
    box = canvas.bounding_box()
    assert box is not None, "Canvas mancante per i controlli di vista"
    page.mouse.move(box["x"] + box["width"] * .55, box["y"] + box["height"] * .52)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * .67, box["y"] + box["height"] * .48, steps=8)
    page.mouse.up()
    page.wait_for_timeout(250)
    rotated = canvas.screenshot(animations="disabled")
    assert rotated != before, "Il trascinamento non ha ruotato la vista"
    capture(page, "kuta-controls-rotated.png")

    for key in ("W", "A", "S", "D"):
        before_key = canvas.screenshot(animations="disabled")
        page.keyboard.down(key)
        page.wait_for_timeout(350)
        page.keyboard.up(key)
        page.wait_for_timeout(120)
        after_key = canvas.screenshot(animations="disabled")
        assert after_key != before_key, f"Il tasto {key} non ha spostato la vista"
    capture(page, "kuta-controls-wasd.png")
    page.close()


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
            check_site_floors(browser, args.base_url)
            check_city_entry_and_cycle(browser, args.base_url)
            check_island_entry(browser, args.base_url)
            check_rotation_and_wasd(browser, args.base_url)
        finally:
            browser.close()
    print("Passed close view on five areas, Lombok floor, access, impact, rotation, and WASD.")


if __name__ == "__main__":
    main()
