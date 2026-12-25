"""Smoke-test following the mega-wave playback and urban action layout."""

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


def set_range(page, selector, value):
    page.locator(selector).evaluate(
        """(input, next) => {
            input.value = String(next);
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }""",
        value,
    )


def wait_for_data(page):
    page.locator("#loading.done").wait_for(state="attached")
    open_explorer(page)
    expect(page.locator("#urbanTools")).to_be_visible()
    open_readings(page)
    page.wait_for_function(
        "document.querySelector('#metricLoad')?.textContent?.trim().length > 0",
        timeout=60_000,
    )


def check_direct_playback(browser, base_url):
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(60_000)
    page.goto(
        f"{base_url.rstrip('/')}/?view=mega&wave=1&play=1",
        wait_until="domcontentloaded",
    )
    wait_for_data(page)
    expect(page).to_have_url(re.compile(r"[?&]wave=1(?:&|$)"))
    expect(page.locator("#followWave")).to_be_visible()
    expect(page.locator("#seek")).to_have_attribute("max", "7200")
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pausa")
    open_camera_tools(page)

    # Pause must freeze both the clock and the accumulated load count.
    page.locator("#play").click()
    expect(page.locator("#play")).to_have_attribute("aria-label", "Riproduci")
    page.wait_for_timeout(150)
    stopped_time = page.locator("#seek").input_value()
    stopped_load = page.locator("#metricLoad").inner_text()
    page.wait_for_timeout(550)
    expect(page.locator("#seek")).to_have_value(stopped_time)
    expect(page.locator("#metricLoad")).to_have_text(stopped_load)

    # The cinematic action is context-sensitive across the wave segment.
    set_range(page, "#seek", 674)
    expect(page.locator("#followWave")).to_have_text("Segui onda")
    page.locator("#play").click()
    page.wait_for_function("Number(document.querySelector('#seek').value) > 674", timeout=5_000)
    expect(page.locator("#followWave")).to_have_text("Volo libero")
    page.locator("#play").click()
    expect(page.locator("#followWave")).to_have_text("Riprendi volo")
    set_range(page, "#seek", 720)
    expect(page.locator("#followWave")).to_have_text("Rivedi onda")

    page.locator("#play").click()
    page.wait_for_function(
        "previous => Number(document.querySelector('#seek').value) > previous",
        arg=int(stopped_time),
        timeout=5_000,
    )
    page.locator("#play").click()
    expect(page.locator("#play")).to_have_attribute("aria-label", "Riproduci")

    # The cinematic camera and the two cell probes must rewind together.
    poses = []
    for time in (674, 690, 704, 720, 690):
        set_range(page, "#seek", time)
        page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))")
        pose = page.locator("#distance").get_attribute("aria-valuetext")
        label = page.locator("#subtitle").inner_text()
        assert "Cella a terra" in label, label
        poses.append((pose, label))
    assert poses[1] == poses[-1] and len(set(poses)) == 4, poses
    assert poses[0][0].startswith("148") and poses[3][0].startswith("88"), poses

    # Replaying the same frame after rewind must give the same building load.
    page.locator("#restart").click()
    expect(page.locator("#seek")).to_have_value("0")
    sample_time = 2160
    set_range(page, "#seek", sample_time)
    expect(page.locator("#seek")).to_have_value(str(sample_time))
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))")
    first_load = page.locator("#metricLoad").inner_text()
    page.locator("#restart").click()
    expect(page.locator("#seek")).to_have_value("0")
    set_range(page, "#seek", sample_time)
    expect(page.locator("#seek")).to_have_value(str(sample_time))
    expect(page.locator("#metricLoad")).to_have_text(first_load)
    open_camera_tools(page)
    page.locator("#zoomOut").click()
    expect(page.locator("#followWave")).to_have_text("Segui onda")
    expect(page).not_to_have_url(re.compile(r"[?&]wave=1(?:&|$)"))
    page.close()


def check_home_entry(browser, base_url):
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(60_000)
    page.goto(base_url, wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    expect(page.locator("#followWave")).to_be_visible()
    page.locator("#followWave").click()
    wait_for_data(page)
    follow = page.locator("#followWave")
    expect(follow).to_be_visible()
    expect(page).to_have_url(re.compile(r"[?&]wave=1(?:&|$)"))
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pausa")
    initial_time = int(page.locator("#seek").input_value())
    page.wait_for_function(
        "previous => Number(document.querySelector('#seek').value) > previous",
        arg=initial_time,
        timeout=40_000,
    )
    page.wait_for_function("Number(document.querySelector('#seek').value) > 674", timeout=40_000)
    expect(follow).to_have_text("Volo libero")
    page.close()


def check_button_collisions(browser, base_url, width, height, label):
    page = browser.new_page(viewport={"width": width, "height": height})
    page.set_default_timeout(60_000)
    page.goto(
        f"{base_url.rstrip('/')}/?view=mega&wave=1&t=7200",
        wait_until="domcontentloaded",
    )
    wait_for_data(page)
    open_explorer(page)
    selectors = ("#followWave", "#urbanStreet", "#urbanImpact")
    for selector in selectors:
        expect(page.locator(selector)).to_be_visible()
    rects = page.evaluate(
        """selectors => Object.fromEntries(selectors.map(selector => {
            const r = document.querySelector(selector).getBoundingClientRect();
            return [selector, {left:r.left, right:r.right, top:r.top, bottom:r.bottom}];
        }))""",
        selectors,
    )
    for index, first in enumerate(selectors):
        for second in selectors[index + 1:]:
            a, b = rects[first], rects[second]
            overlap_x = max(a["left"], b["left"]) < min(a["right"], b["right"])
            overlap_y = max(a["top"], b["top"]) < min(a["bottom"], b["bottom"])
            assert not (overlap_x and overlap_y), (
                f"Pulsanti sovrapposti a {label}: {first} e {second}"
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
            check_direct_playback(browser, args.base_url)
            check_home_entry(browser, args.base_url)
            check_button_collisions(browser, args.base_url, 1280, 800, "desktop")
            check_button_collisions(browser, args.base_url, 390, 844, "mobile")
        finally:
            browser.close()
    print("Passed mega-wave follow, playback, rewind, load stability, and button layout.")


if __name__ == "__main__":
    main()
