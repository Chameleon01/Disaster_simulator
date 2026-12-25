"""Smoke-test Strata against a running server with Playwright and Chrome."""

import argparse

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


def set_range(page, selector, value):
    if selector == "#distance":
        open_camera_tools(page)
    page.locator(selector).evaluate(
        """(input, value) => {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }""",
        value,
    )


def choose_scenario(page, scenario):
    open_explorer(page)
    page.locator("#choose").click()
    page.locator(f'#popover [data-case="{scenario}"]').click()


def smoke_test(page, base_url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.set_default_timeout(45_000)
    page.goto(base_url, wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    open_camera_tools(page)

    heading = page.locator("h1")
    seek = page.locator("#seek")
    distance = page.locator("#distance")
    expect(heading).to_have_text("Lombok")
    expect(page.locator("#attribution")).to_contain_text("Copernicus")
    island_zoom = distance.input_value()

    page.locator("#labels .tag").get_by_text("Kuta", exact=True).click()
    expect(page.locator("#station h2")).to_have_text("Kuta")
    expect(page.locator("#chart")).to_be_visible()
    peak_label = page.locator("#peak span").inner_text().split(" · ")[-1]
    page.locator("#peak").click()
    expect(page.locator("#transport time")).to_have_text(peak_label)
    expect(page.locator("#station strong")).to_have_text(
        page.locator("#peak").inner_text().splitlines()[-1].removesuffix(" ↗")
    )
    island_time = seek.input_value()
    page.locator("#station .x").click()

    set_range(page, "#distance", 0)
    expect(page.locator("#attribution")).to_contain_text("NASA Blue Marble", timeout=45_000)
    set_range(page, "#distance", 600)
    expect(page.locator("#bayNote")).to_be_visible(timeout=45_000)
    set_range(page, "#distance", 1000)
    page.locator("body.walking").wait_for(state="attached")
    expect(heading).to_have_text("Kuta")

    street_clock = page.locator("#transport time")
    previous_clock = street_clock.inner_text()
    street_time = int(float(seek.get_attribute("max")) / 2)
    set_range(page, "#seek", street_time)
    expect(street_clock).not_to_have_text(previous_clock)
    expect(seek).to_have_value(str(street_time))

    set_range(page, "#distance", island_zoom)
    expect(heading).to_have_text("Lombok", timeout=45_000)
    expect(page.locator("#walk")).to_have_attribute("hidden", "")
    expect(seek).to_have_value(island_time)

    choose_scenario(page, "monai")
    expect(heading).to_have_text("Monai", timeout=45_000)
    expect(page.locator("#transport")).to_be_visible()
    expect(distance).to_be_hidden()
    choose_scenario(page, "h77")
    expect(heading).to_have_text("Lombok", timeout=45_000)
    open_camera_tools(page)
    expect(distance).to_be_visible()
    expect(seek).to_have_value(island_time)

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
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            smoke_test(page, args.base_url)
        finally:
            browser.close()
    print("Passed island, Kuta chart peak, globe-to-street zoom, street scrub, and Monai.")


if __name__ == "__main__":
    main()
