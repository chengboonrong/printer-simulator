"""Make the print layers and UI plates from a fresh simulator on loopback."""
import json
import shutil
import subprocess
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "film/work"
MEDIA = ROOT / "docs/media"

SERVER = """
import {startEmulatorApp} from './src/app.ts';
const app = await startEmulatorApp({
  host: '127.0.0.1', client: '10.0.2.16', model: 'TM-L100', serial: 'TESTL10001',
  tcpPort: 0, udpPort: 0, httpPort: 0,
});
console.log(app.httpPort);
process.stdin.resume().once('end', () => app.stop());
"""


def capture(page, url):
    # Keep the synthetic order's clock fixed across shots.
    page.clock.set_fixed_time("2026-01-14T10:27:00Z")
    page.goto(url, wait_until="domcontentloaded")
    expect(page.locator("#meta .badge")).to_have_text("ready")
    page.select_option("#speed", "0")
    targets = {}

    def snap(name):
        page.mouse.move(1200, 760)
        page.evaluate("document.activeElement.blur()")
        page.screenshot(path=WORK / (name + ".png"), animations="disabled")
        targets[name] = page.evaluate("""() => {
          const selectors = ['#printer', '#tests', '#settings', '#guide', '#roll',
            '#compose', '[data-test=receipt]', '[data-test=label]', '#s-paper',
            '[data-v=empty]', '[data-v=ok]', '.chassis', '.paper', '#outlet canvas',
            '#custom', '#proof', '#editor', '#print-custom', '#sheet canvas',
            '[data-style=bold]', '[data-style=size]', '[data-style=family]'];
          return Object.fromEntries(selectors.map(s => {
            const r = document.querySelector(s)?.getBoundingClientRect();
            return [s, r && [r.x,r.y,r.width,r.height]];
          }));
        }""")

    def send(kind):
        page.click(f"[data-test={kind}]")
        expect(page.locator("#feedback")).to_contain_text("acknowledged")
        expect(page.locator(".paper.separated")).to_have_count(1)

    snap("ready")
    send("receipt")
    expect(page.locator(".paper")).to_contain_text("RM 20.00")
    snap("receipt")
    page.locator(".paper").screenshot(path=MEDIA / "receipt.png")
    send("label")
    expect(page.locator("#outlet canvas")).to_have_attribute("width", "416")
    snap("label")
    page.locator(".paper").screenshot(path=MEDIA / "label.png")
    page.select_option("#roll", "280")
    expect(page.locator(".outside")).to_have_count(1)
    snap("narrow")
    page.select_option("#roll", "420")
    expect(page.locator(".outside")).to_have_count(0)
    snap("fits")
    page.click("#printer")
    snap("settings")
    page.click("[data-v=empty]")
    expect(page.locator("#meta .badge")).to_contain_text("paper empty")
    snap("empty")
    page.click("[data-test=label]")
    expect(page.locator("#feedback.error")).to_be_visible()
    snap("blocked")
    page.click("[data-v=ok]")
    expect(page.locator("#meta .badge")).to_have_text("ready")
    snap("reset")
    send("label")
    expect(page.locator(".item")).to_have_count(3)
    snap("restored")
    page.click("#printer")
    page.click("#compose")
    page.click("[data-kind=label]")
    field = page.locator("#custom textarea")
    field.fill("Olive roll  × 2\nTakeaway    #027")
    page.select_option("[data-style=family]", "sans")
    page.select_option("[data-style=size]", "32")
    page.click("[data-align=center]")
    snap("plain")
    field.evaluate("el => el.setSelectionRange(0, 15)")
    page.select_option("[data-style=size]", "56")
    page.click("[data-style=bold]")
    snap("styled")
    page.set_input_files("#images", str(ROOT / "samples/label.png"))
    page.select_option("[data-mode]", "logo")
    page.click('[aria-label="Image block"] [data-action=up]')
    field.fill("Packed by Sam")
    page.select_option("[data-style=size]", "28")
    page.click("[data-align=center]")
    expect(page.locator("#sheet canvas")).to_be_visible()
    snap("composer")
    page.click("#print-custom")
    expect(page.locator(".item")).to_have_count(4)
    snap("custom")
    (WORK / "targets.json").write_text(json.dumps(targets, indent=2))

    # Isolate the viewer's actual housing, suppressing only its external shadow.
    page.add_style_tag(content="""
      body, #main { background: transparent !important }
      body * { visibility: hidden }
      .chassis, .chassis * { visibility: visible }
      .chassis { box-shadow: none; margin: 0 }
      #machine { position: fixed; top: 0; left: 0; width: 704px; padding: 0 }
      #outlet { display: none }
    """)
    page.locator(".chassis").screenshot(path=MEDIA / "printer.png", omit_background=True)
    page.locator("#machine").evaluate("el => el.dataset.phase = 'feed'")
    page.locator(".chassis").screenshot(path=WORK / "feeding.png", omit_background=True)


if __name__ == "__main__":
    WORK.mkdir(exist_ok=True)
    MEDIA.mkdir(exist_ok=True, parents=True)
    icon = ROOT / "desktop/target/Printer.iconset/icon_256x256@2x.png"
    if icon.is_file():
        shutil.copyfile(icon, MEDIA / "icon.png")
    with subprocess.Popen(["node", "--input-type=module", "-e", SERVER], cwd=ROOT, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as server:
        try:
            port = int(server.stdout.readline())
            with sync_playwright() as p:
                browser = p.chromium.launch()
                try:
                    page = browser.new_page(viewport={"width": 1280, "height": 820},
                                            device_scale_factor=2, locale="en-US", timezone_id="UTC")
                    capture(page, f"http://127.0.0.1:{port}/")
                finally:
                    browser.close()
        finally:
            server.stdin.close()
