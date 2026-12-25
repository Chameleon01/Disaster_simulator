"""Smoke-test the hypothetical island-wide urban wave UI in Chrome."""

import argparse
import re

from playwright.sync_api import expect, sync_playwright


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


def open_readings(page):
    data = page.locator("#urbanData")
    if page.locator("#explorer").is_visible():
        page.locator("#explore").click()
    if not data.is_visible():
        page.locator("#readings").click()
    expect(data).to_be_visible(timeout=60_000)


def click_site(page, site):
    open_explorer(page)
    page.locator("#urbanSites").click()
    expect(page.locator("#popover")).to_be_visible()
    page.locator(f"#popover button[data-urban-site='{site}']").click()


def assert_h77_restored(page):
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_hidden()
    expect(page.locator("#transport")).to_be_visible()
    expect(page.locator("#seek")).to_have_attribute("max", "4500")


def smoke_home(page, base_url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.set_default_timeout(45_000)
    page.goto(base_url, wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")

    open_explorer(page)
    expect(page.locator("#urban")).to_be_visible()
    page.locator("#urban").click()
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    expect(page.locator("#transport")).to_be_visible()
    expect(page.locator("#seek")).to_have_attribute("max", "2400")
    for selector in ("#legend", "#coast", "#walk", "#bayNote", "#epicenter"):
        expect(page.locator(selector)).to_be_hidden()

    click_site(page, "kuta")
    expect(page.locator("#seek")).to_have_attribute("max", "480")
    expect(page.locator("h1")).to_contain_text("Kuta")
    open_camera_tools(page)
    # Let the city fly-in finish before applying the close zoom request.
    page.wait_for_function(
        """() => {
            const value = document.querySelector('#distance')?.getAttribute('aria-valuetext') ?? '';
            const match = value.match(/^([\\d.]+) km$/);
            return match && Number(match[1]) <= 10;
        }""",
        timeout=45_000,
    )
    page.locator("#distance").evaluate(
        "input => { input.value = input.max; input.dispatchEvent(new Event('input', {bubbles:true})); }"
    )
    expect(page.locator("#distance")).to_have_value("1000")
    open_explorer(page)
    expect(page.locator("#walk")).to_be_hidden()
    # City focus animates across Lombok before the close zoom settles.
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^1\.70? m$"), timeout=30_000
    )

    click_site(page, "ampenan")
    expect(page.locator("#seek")).to_have_attribute("max", "480")
    expect(page.locator("h1")).to_contain_text("Ampenan")
    click_site(page, "lombok")
    expect(page.locator("h1")).to_contain_text("Lombok")
    expect(page.locator("#seek")).to_have_attribute("max", "2400")

    open_explorer(page)
    page.locator("#exitUrban").click()
    assert_h77_restored(page)
    if errors:
        raise AssertionError("Browser errors:\n" + "\n".join(errors))


def smoke_deep_link(browser, base_url, query, city, time_value=None):
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.set_default_timeout(45_000)
    page.goto(f"{base_url.rstrip('/')}/?{query}", wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_camera_tools(page)
    expect(page.locator("h1")).to_contain_text(city)
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^100(?:\.0)? m$"), timeout=30_000
    )
    expect(page.locator("#seek")).to_have_attribute("max", "480")
    if time_value is not None:
        expect(page.locator("#seek")).to_have_value(time_value)
    if errors:
        raise AssertionError("Browser errors:\n" + "\n".join(errors))
    page.close()


def smoke_impact(browser, base_url):
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.set_default_timeout(45_000)
    page.goto(f"{base_url.rstrip('/')}/?view=urban&city=kuta&impact=1", wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_camera_tools(page)
    expect(page.locator("h1")).to_contain_text("Kuta")
    expect(page.locator("#distance")).to_have_attribute("aria-valuetext", re.compile(r"^146(?:\.0)? m$"))
    expect(page.locator("#seek")).to_have_value("251")

    open_readings(page)
    data = page.locator("#urbanData")
    impact = page.locator("#urbanImpact")
    open_explorer(page)
    expect(impact).to_be_visible()
    # Reopen the readings panel after exposing the action rail.
    open_readings(page)
    initial = data.inner_text()
    initial_match = re.search(r"Cedimenti ipotetici\s+(\d+)\s*/\s*(\d+)", initial)
    assert initial_match, f"Conteggio iniziale dei cedimenti assente: {initial!r}"
    initial_count, total = map(int, initial_match.groups())
    assert 0 < initial_count < total, f"Conteggio iniziale fuori dai limiti: {initial_count}/{total}"

    open_explorer(page)
    impact.click()
    open_readings(page)
    expect(page).to_have_url(re.compile(r"[?&]impact=2(?:&|$)"))
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pausa")
    expect(page.locator("#speed span")).to_have_text("1×")
    page.wait_for_function(
        """() => {
            const text = document.querySelector('#urbanData')?.innerText ?? '';
            const match = text.match(/Cedimenti ipotetici\\s+(\\d+)\\s*\\/\\s*(\\d+)/);
            return match && Number(match[1]) > 0;
        }"""
    )
    second = data.inner_text()
    second_match = re.search(r"Cedimenti ipotetici\s+(\d+)\s*/\s*(\d+)", second)
    assert second_match, f"Conteggio dei cedimenti dopo il cambio assente: {second!r}"
    second_count, second_total = map(int, second_match.groups())
    assert second_total == total and 0 < second_count < second_total, (
        f"Conteggio dopo il cambio fuori dai limiti: {second_count}/{second_total}"
    )
    assert second_count > initial_count, f"Il secondo impatto non ha aggiornato i cedimenti: {initial_count} → {second_count}"
    if errors:
        raise AssertionError("Browser errors:\n" + "\n".join(errors))
    page.close()


def smoke_lombok_has_no_impact(browser, base_url):
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(45_000)
    page.goto(f"{base_url.rstrip('/')}/?view=urban&city=lombok", wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    expect(page.locator("h1")).to_contain_text("Lombok")
    expect(page.locator("#urbanImpact")).to_be_hidden()
    page.close()


def smoke_streetview_minimum(browser, base_url):
    """The 1.7 m floor applies only after opting into street view."""
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(45_000)
    page.goto(
        f"{base_url.rstrip('/')}/?view=urban&city=kuta&streetview=1",
        wait_until="domcontentloaded",
    )
    page.locator("#loading.done").wait_for(state="attached")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_camera_tools(page)
    expect(page.locator("h1")).to_contain_text("Kuta")
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^48(?:\.0)? m$")
    )
    page.locator("#distance").evaluate(
        "input => { input.value = input.max; input.dispatchEvent(new Event('input', {bubbles:true})); }"
    )
    expect(page.locator("#distance")).to_have_attribute(
        "aria-valuetext", re.compile(r"^1\.70? m$"), timeout=30_000
    )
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
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            smoke_home(page, args.base_url)
            smoke_deep_link(
                browser,
                args.base_url,
                "view=urban&city=kuta&zoom=100&t=15",
                "Kuta",
                "15",
            )
            smoke_deep_link(
                browser,
                args.base_url,
                "view=urban&city=labuhan&zoom=100",
                "Labuhan",
            )
            smoke_impact(browser, args.base_url)
            smoke_lombok_has_no_impact(browser, args.base_url)
            smoke_streetview_minimum(browser, args.base_url)
        finally:
            browser.close()
    print("Passed urban navigation, impact switch, Lombok visibility, and deep links.")


if __name__ == "__main__":
    main()
