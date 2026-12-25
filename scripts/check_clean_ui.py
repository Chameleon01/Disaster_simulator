"""Check Strata's compact UI, action discoverability, and responsive layouts."""

import argparse
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


OUT = Path(".cache/a-clean-qa")
HOME_ACTIONS = ("#choose", "#mega", "#urban", "#locations", "#layers", "#create", "#info", "#coast")


def capture(page, name):
    OUT.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(OUT / name), animations="disabled")


def open_home(page, base_url):
    page.goto(base_url, wait_until="domcontentloaded")
    page.locator("#loading.done").wait_for(state="attached")
    expect(page.locator("h1")).to_have_text("Lombok")
    expect(page.locator("#followWave")).to_be_visible()
    expect(page.locator("#explore")).to_be_visible()


def open_explorer(page):
    page.locator("#explore").click()
    expect(page.locator("#explorer")).to_be_visible()


def close_explorer_with_escape(page):
    page.keyboard.press("Escape")
    expect(page.locator("#explorer")).to_be_hidden()


def assert_named_buttons(page, container):
    unnamed = page.locator(container).locator("button").evaluate_all(
        """buttons => buttons.filter(button => {
            const name = [button.innerText, button.getAttribute('aria-label'), button.title]
                .filter(Boolean).join(' ').trim();
            return button.getClientRects().length > 0 && !name;
        }).map(button => button.outerHTML)"""
    )
    assert not unnamed, f"Pulsanti non reperibili in {container}: {unnamed}"


def check_visible_layout(page, viewport_name):
    selectors = [
        "#followWave", "#explore", "#cameraTools", "#restoreUI", "#explorer",
        "#choose", "#mega", "#urban", "#urbanTools", "#urbanSites", "#megaOrigin",
        "#exitUrban", "#urbanActions", "#urbanStreet", "#urbanImpact", "#megaPhases",
        "#readings", "#info", "#coast", "#create", "#locations", "#layers", "#cinema",
        "#transport",
    ]
    rects = page.evaluate(
        """selectors => Object.fromEntries(selectors.map(selector => {
            const element = document.querySelector(selector);
            if (!element) return [selector, null];
            const style = getComputedStyle(element), rect = element.getBoundingClientRect();
            return [selector, {
                visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
                left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
                width: rect.width, height: rect.height,
            }];
        }))""",
        selectors,
    )
    # Open menus intentionally cover the map controls. Test actual overlap
    # within the foreground layer, and test the unobstructed canvas separately.
    if rects["#explorer"]["visible"]:
        rects = {s:r for s,r in rects.items() if s in ("#explorer","#followWave","#explore")
                 or page.locator("#explorer "+s).count()}
    for selector, rect in rects.items():
        if rect and rect["visible"]:
            assert rect["left"] >= -1 and rect["right"] <= page.viewport_size["width"] + 1, (
                f"{selector} esce dal viewport {viewport_name}: {rect}"
            )
            assert rect["top"] >= -1 and rect["bottom"] <= page.viewport_size["height"] + 1, (
                f"{selector} esce dal viewport {viewport_name}: {rect}"
            )

    buttons = [selector for selector, rect in rects.items() if rect and rect["visible"]]
    for index, first in enumerate(buttons):
        a = rects[first]
        for second in buttons[index + 1:]:
            b = rects[second]
            nested = page.evaluate(
                """selectors => {
                    const a=document.querySelector(selectors[0]), b=document.querySelector(selectors[1]);
                    return !!a && !!b && (a.contains(b) || b.contains(a));
                }""",
                [first, second],
            )
            if nested:
                continue
            overlap = max(a["left"], b["left"]) < min(a["right"], b["right"]) and \
                max(a["top"], b["top"]) < min(a["bottom"], b["bottom"])
            assert not overlap, f"Collisione {viewport_name}: {first} / {second}"


def check_explorer_and_keyboard(page, base_url):
    open_home(page, base_url)
    capture(page, "home-desktop.png")

    page.locator("#explore").focus()
    page.keyboard.press("Enter")
    expect(page.locator("#explorer")).to_be_visible()
    for action in HOME_ACTIONS:
        expect(page.locator(f"#explorer {action}")).to_be_visible()
    assert_named_buttons(page, "#explorer")
    capture(page, "explorer-desktop.png")
    close_explorer_with_escape(page)

    open_explorer(page)
    page.locator("#world").click(position={"x": 30, "y": 300})
    expect(page.locator("#explorer")).to_be_hidden()

    open_explorer(page)
    page.locator("#explore").click()
    expect(page.locator("#explorer")).to_be_hidden()


def check_home_actions(browser, base_url):
    # Return to the same scene between actions to check menu and focus state.
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(45_000)
    open_home(page, base_url)
    for action in ("#choose", "#locations", "#layers", "#create", "#info", "#coast"):
        open_explorer(page)
        page.locator(f"#explorer {action}").click()
        expect(page.locator("#explorer")).to_be_hidden()
        if action == "#info":
            expect(page.locator("#details")).to_be_visible()
            expect(page.locator("#details h2")).to_have_text(re.compile(r"\S"))
        elif action == "#coast":
            expect(page.locator("#coast")).to_have_attribute("aria-pressed", "true")
        else:
            expect(page.locator("#popover")).to_be_visible()
        if action == "#info":
            page.keyboard.press("Escape")
        elif action != "#coast":
            page.locator("#backMenu").click()
            close_explorer_with_escape(page)
    page.close()

    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(45_000)
    open_home(page, base_url)
    open_explorer(page)
    page.locator("#explorer #mega").click()
    expect(page.locator("#explorer")).to_be_hidden()
    open_explorer(page)
    expect(page.locator("#explorer #urbanTools")).to_be_visible()
    expect(page.locator("#explorer #megaPhases")).to_be_visible()
    expect(page.locator("#urbanActions")).to_be_visible()
    expect(page.locator("#urbanStreet")).to_be_visible()
    expect(page.locator("#urbanImpact")).to_be_visible()
    assert not page.locator("#urbanData").evaluate("element => element.contains(document.querySelector('#urbanActions'))")
    page.keyboard.press("Escape")
    expect(page.locator("#explorer")).to_be_hidden()
    page.locator("#readings").click()
    expect(page.locator("#readout")).to_be_visible(timeout=60_000)
    expect(page.locator("#urbanData")).to_be_visible()
    page.locator("#readings").click()
    expect(page.locator("#readout")).to_be_hidden()
    page.close()

    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(45_000)
    open_home(page, base_url)
    open_explorer(page)
    page.locator("#explorer #urban").click()
    expect(page.locator("#explorer")).to_be_hidden()
    open_explorer(page)
    expect(page.locator("#explorer #urbanTools")).to_be_visible()
    expect(page.locator("#explorer #urbanSites")).to_be_visible()
    page.locator("#explorer #urbanSites").click()
    expect(page.locator("#explorer")).to_be_hidden()
    expect(page.locator("#popover")).to_be_visible()
    page.close()


def wait_for_flight(page):
    page.locator("#urbanData:not([hidden])").wait_for(state="attached", timeout=60_000)
    page.wait_for_function("Number(document.querySelector('#seek').value) > 674", timeout=45_000)
    expect(page.locator("#followWave")).to_have_text("Volo libero")
    page.locator("#play").click()
    expect(page.locator("#followWave")).to_have_text("Riprendi volo")


def check_follow_and_camera(page, base_url):
    open_home(page, base_url)
    page.locator("#followWave").focus()
    page.keyboard.press("Enter")
    page.locator("#urbanTools:not([hidden])").wait_for(state="attached")
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pausa")
    expect(page).to_have_url(re.compile(r"[?&]wave=1(?:&|$)"))
    wait_for_flight(page)
    capture(page, "mega-desktop.png")

    expect(page.locator("#cameraTools")).to_be_visible()
    page.locator("#cameraTools").click()
    expect(page.locator("#cameraPanel")).to_be_visible()
    distance = page.locator("#distance")
    previous = int(distance.input_value())
    page.locator("#zoomOut").click()
    expect(distance).not_to_have_value(str(previous))
    page.locator("#home").click()
    page.locator("#north").click()
    page.locator("#cameraTools").click()
    expect(page.locator("#cameraPanel")).to_be_hidden()


def check_cinema(browser, base_url):
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.set_default_timeout(45_000)
    open_home(page, base_url)
    page.keyboard.press("h")
    expect(page.locator("#restoreUI")).to_be_visible()
    expect(page.locator("#explore")).to_be_hidden()
    page.locator("#restoreUI").click()
    expect(page.locator("#explore")).to_be_visible()
    open_explorer(page)
    page.locator("#explorer #cinema").click()
    expect(page.locator("#restoreUI")).to_be_visible()
    page.locator("#restoreUI").click()
    expect(page.locator("#explorer")).to_be_hidden()
    expect(page.locator("#explore")).to_be_visible()
    page.close()


def check_mobile(browser, base_url):
    page = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True)
    page.set_default_timeout(45_000)
    open_home(page, base_url)
    expect(page.locator("body")).not_to_have_css("overflow-x", "scroll")
    capture(page, "home-mobile-390x844.png")

    button = page.locator("#explore")
    box = button.bounding_box()
    assert box is not None and box["width"] >= 32 and box["height"] >= 32, (
        "Pulsante Esplora troppo piccolo su mobile"
    )
    page.touchscreen.tap(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.locator("#explorer")).to_be_visible()
    expect(page.locator("#explorer")).to_have_css("overflow-y", re.compile(r"auto|scroll"))
    assert_named_buttons(page, "#explorer")
    page.locator("#explorer").evaluate("element => element.scrollTop = element.scrollHeight")
    page.wait_for_timeout(120)
    capture(page, "explorer-mobile-bottom-390x844.png")
    check_visible_layout(page, "mobile explorer")
    page.keyboard.press("Escape")
    expect(page.locator("#explorer")).to_be_hidden()

    page.locator("#followWave").click()
    page.locator("#urbanTools:not([hidden])").wait_for(state="attached")
    expect(page.locator("#play")).to_have_attribute("aria-label", "Pausa")
    wait_for_flight(page)
    capture(page, "mega-mobile-390x844.png")
    check_visible_layout(page, "mobile mega")
    page.close()


def check_sizes(browser, base_url):
    sizes = (("small-320x568", 320, 568), ("tablet-768x1024", 768, 1024), ("landscape-844x390", 844, 390))
    page = browser.new_page()
    page.set_default_timeout(45_000)
    open_home(page,base_url)
    for scene in ("home", "mega"):
        if scene == "mega":
            page.locator("#followWave").click()
            wait_for_flight(page)
        for name, width, height in sizes:
            page.set_viewport_size({"width":width,"height":height})
            page.wait_for_timeout(250)
            capture(page, f"{scene}-{name}.png")
            check_visible_layout(page, name + " " + scene)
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
            page = browser.new_page(viewport={"width": 1360, "height": 850})
            page.set_default_timeout(45_000)
            check_explorer_and_keyboard(page, args.base_url)
            check_follow_and_camera(page, args.base_url)
            page.close()
            check_home_actions(browser, args.base_url)
            check_cinema(browser, args.base_url)
            check_mobile(browser, args.base_url)
            check_sizes(browser, args.base_url)
        finally:
            browser.close()
    print("Passed compact UI discovery, keyboard, action navigation, and responsive layouts.")


if __name__ == "__main__":
    main()
