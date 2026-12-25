"""Smoke-test the integrated Strata experiments without submitting a simulation."""

import argparse
import re
from urllib.parse import urlencode, urljoin, urlsplit, urlunsplit

from playwright.sync_api import expect, sync_playwright


def open_explorer(page):
    explorer = page.locator("#explorer")
    if not explorer.is_visible():
        page.locator("#explore").click()
    expect(explorer).to_be_visible()


def load_scene(page, base_url, **query):
    url = urlsplit(base_url)
    target = urlunsplit((url.scheme, url.netloc, url.path or "/", urlencode(query), ""))
    response = page.goto(target, wait_until="domcontentloaded")
    assert response is not None and response.ok, f"Impossibile aprire {target}"
    page.locator("#loading.done").wait_for(state="attached")
    expect(page.locator("#world")).to_be_visible()


def set_range(control, value):
    control.evaluate(
        """(input, value) => {
            input.value = String(value);
            for (const type of ['input', 'change']) {
                input.dispatchEvent(new Event(type, { bubbles: true }));
            }
        }""",
        value,
    )


def damage_count(page, count):
    expect(page.locator("#damage strong")).to_have_text(re.compile(rf"^\s*{count}\s*/\s*25\s*$"))


def street_damage_at_54(page, base_url):
    response = page.request.get(urljoin(base_url.rstrip("/") + "/", "street/coupled/summary.json"))
    if response.status == 404:
        return 14
    assert response.ok, f"Impossibile leggere il riepilogo street accoppiato: HTTP {response.status}"
    summary = response.json()
    onsets = summary["coupling"]["onsets"]
    # Published summaries can store one onset per lot or one 25-lot row per resistance.
    if isinstance(onsets, dict):
        onsets = onsets.get("1", onsets.get("base", onsets))
    if isinstance(onsets, list) and len(onsets) == 3 and all(isinstance(row, list) for row in onsets):
        onsets = onsets[1]
    assert isinstance(onsets, list) and len(onsets) == 25, "Formato coupling.onsets inatteso"
    return sum(value is not None and float(value) <= 54 for value in onsets)


def check_street(page, base_url, resistance_requests):
    expected_at_54 = street_damage_at_54(page, base_url)
    load_scene(page, base_url, view="street", impact=1)
    panel = page.locator("#structure-panel")
    expect(panel).to_be_visible()
    expect(panel.locator("[data-capacity]")).to_be_visible()
    open_explorer(page)
    expect(page.locator("#damage")).to_be_visible()
    page.locator("#explore").click()

    if page.locator("#play").get_attribute("aria-label") == "Pausa":
        page.locator("#play").click()
    seek = page.locator("#seek")
    set_range(seek, 0)
    damage_count(page, 0)
    set_range(seek, 54)
    expect(seek).to_have_value(re.compile(r"^54(?:\.0+)?$"))
    damage_count(page, expected_at_54)
    set_range(seek, 0)
    damage_count(page, 0)

    capacity = panel.locator("[data-capacity]")
    original_capacity = capacity.inner_text()
    readings = {
        selector: panel.locator(selector).inner_text()
        for selector in ("[data-material]", "[data-state]", "[data-current-load]", "[data-peak]", "[data-capacity]")
    }
    initial_damage = page.locator("#damage strong").inner_text()
    slider = panel.locator('input[type="range"]')
    if slider.count():
        minimum = slider.get_attribute("min") or "0"
        previous = slider.input_value()
        set_range(slider, minimum if minimum != previous else slider.get_attribute("max"))
        expect(capacity).not_to_have_text(original_capacity)
        set_range(slider, previous)
    else:
        # Resistance changes are submitted for a fresh coupled water and structure replay.
        weakened = panel.locator('[data-factor="0"]')
        weakened.click()
        expect(panel.locator("[data-feedback]")).to_contain_text("Il motore di simulazione non è disponibile al momento.")
        assert resistance_requests == [0.75], f"Resistenza inviata inattesa: {resistance_requests}"
        expect(panel.locator('[data-factor="1"]')).to_have_attribute("aria-pressed", "true")
        expect(weakened).to_have_attribute("aria-pressed", "false")
        for selector, value in readings.items():
            expect(panel.locator(selector)).to_have_text(value)
        expect(page.locator("#damage strong")).to_have_text(initial_damage)

    panel.locator(".structure-close").click()
    expect(panel).to_be_hidden()
    set_range(seek, 54)
    damage_count(page, expected_at_54)
    extent = page.locator("#extent")
    expect(extent).to_be_visible()
    expect(extent).to_have_attribute("aria-pressed", "false")
    extent.click()
    expect(extent).to_have_attribute("aria-pressed", "true")
    extent.click()
    expect(extent).to_have_attribute("aria-pressed", "false")


def check_city(page, base_url, city, label, **query):
    load_scene(page, base_url, city=city, **query)
    heading = page.locator("h1, #subtitle").filter(has_text=re.compile(label, re.IGNORECASE))
    expect(heading.first).to_be_visible()


def check_coast_and_editor(page, base_url):
    load_scene(page, base_url, view="island")
    coast = page.locator("#coast")
    open_explorer(page)
    coast.click()
    expect(coast).to_have_attribute("aria-pressed", "true")
    wave = page.locator(".coastal-pin:visible").first
    expect(wave).to_be_visible()
    wave.click()
    card = page.locator(".coastal-card")
    expect(card).to_be_visible()
    expect(card.locator("[data-base-line]")).to_have_attribute("points", re.compile(r"[-\d.]+[,\s]+[-\d.]+\s"))
    stations = card.locator("select")
    current = stations.input_value()
    options = stations.locator("option")
    options.nth(1).wait_for(state="attached")
    second = next(value for value in options.evaluate_all("(entries) => entries.map(option => option.value)")
                  if value and value != current)
    stations.select_option(second)
    expect(stations).to_have_value(second)
    expect(card.locator("#coastal-title")).to_have_text(re.compile(r"\S"))
    card.locator(".coastal-close").click()
    expect(card).to_be_hidden()
    open_explorer(page)
    coast.click()
    expect(coast).to_have_attribute("aria-pressed", "false")

    open_explorer(page)
    page.locator("#create").click()
    page.locator('[data-create="ocean"]').click()
    editor = page.locator('#sourceEditor[data-kind="ocean"]')
    expect(editor).to_be_visible()
    expect(editor.locator("#editor-title")).to_have_text("Sorgente del maremoto")
    length = editor.locator('input[name="lengthKm"]')
    length.fill("225")
    expect(length).to_have_value("225")
    expect(editor.locator('select[name="preset"]')).to_have_value("custom")
    editor.get_by_role("button", name="Scegli sulla mappa").click()
    prompt = page.locator("#pointHelp")
    expect(prompt).to_be_visible()
    canvas = page.locator("#world")
    box = canvas.bounding_box()
    assert box is not None, "Mappa assente durante la scelta della sorgente"
    canvas.click(position={"x": box["width"] * .53, "y": box["height"] * .49})
    expect(prompt).to_be_hidden()
    expect(editor).to_be_visible()
    expect(length).to_have_value("225")
    for field, low, high in (("longitude", 114, 121), ("latitude", -13, -7)):
        assert low <= float(editor.locator(f'input[name="{field}"]').input_value()) <= high
    editor.locator(".editor-close").click()
    expect(editor).to_be_hidden()


def smoke_test(page, base_url):
    errors = []
    resistance_requests = []
    rejected_api_requests = set()
    page.on("pageerror", lambda error: errors.append(str(error)))

    def capture_console(message):
        if message.type != "error":
            return
        location = message.location.get("url", "")
        # The test deliberately returns 503 for the fresh-replay POST and checks
        # that the UI restores its previous resistance. Ignore only that expected
        # browser resource error; all other console errors remain failures.
        if location in rejected_api_requests and "503 (Service Unavailable)" in message.text:
            return
        errors.append(f"{location}: {message.text}")

    page.on("console", capture_console)

    def prevent_simulation(route):
        if route.request.method == "POST":
            try:
                payload = route.request.post_data_json
            except Exception:
                payload = {}
            params = payload.get("params", {}) if isinstance(payload, dict) else {}
            resistance = params.get("resistance") if isinstance(params, dict) else None
            if resistance == 0.75:
                resistance_requests.append(resistance)
            rejected_api_requests.add(route.request.url)
            route.fulfill(status=503, content_type="application/json", body='{"error":"fixture"}')
        else:
            route.continue_()

    page.route(re.compile(r"/api/simulations(?:[/?]|$)"), prevent_simulation)

    def browser_errors():
        return "\n".join(dict.fromkeys(errors))

    try:
        check_street(page, base_url, resistance_requests)
        check_city(page, base_url, "ampenan", "Ampenan", zoom=1250)
        check_city(page, base_url, "selong", "Selong")
        check_coast_and_editor(page, base_url)
    except Exception as error:
        if details := browser_errors():
            raise AssertionError("Errori del browser:\n" + details) from error
        raise
    if details := browser_errors():
        raise AssertionError("Errori del browser:\n" + details)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url", nargs="?", default="http://127.0.0.1:5173")
    parser.add_argument("--timeout-ms", type=int, default=60_000, help="Limite per ciascuna attesa")
    args = parser.parse_args()
    expect.set_options(timeout=args.timeout_ms)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome",
            headless=True,
            args=["--enable-webgl", "--ignore-gpu-blocklist", "--enable-gpu"],
        )
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.set_default_timeout(args.timeout_ms)
            smoke_test(page, args.base_url)
        finally:
            browser.close()
    print("Verificati cedimenti, estensione, città, sonde costiere e editor oceanico.")


if __name__ == "__main__":
    main()
