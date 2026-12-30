"""Optional browser regression check. Run with Python Playwright and its Chromium browser."""
import http.server
import json
import socket
import socketserver
import subprocess
import os
import threading
from pathlib import Path
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
SERVER = """
import {startEmulatorApp} from './src/app.ts';
const app = await startEmulatorApp({
  host: '127.0.0.1', client: '10.0.2.16', model: 'TM-L100', serial: 'TESTL10001',
  tcpPort: 0, udpPort: 0, httpPort: 0,
});
console.log(JSON.stringify({ready:app.httpPort, tcp:app.emulator.tcpPort}));
process.stdin.resume().once('end', () => app.stop());
"""


def check_tutorial(page):
    expect(page.locator('#manage-printers')).to_be_visible()
    expect(page.locator('#tests')).to_be_visible()
    page.emulate_media(reduced_motion='reduce')
    popover = page.locator('.driver-popover')
    tour = page.get_by_role('button', name='Tour', exact=True)
    hints = page.locator('#hints')
    expect(popover).to_have_count(0)
    tour.click()
    expect(popover).to_contain_text('Try order 027')
    page.keyboard.press('ArrowRight', delay=80)
    expect(popover).to_contain_text('Review a job')
    page.keyboard.press('ArrowLeft', delay=80)
    expect(popover).to_contain_text('Try order 027')
    page.keyboard.press('Escape', delay=80)
    expect(popover).to_have_count(0)
    expect(tour).to_be_focused()

    hints.click()
    beacon = page.get_by_role('button', name='Print your own design')
    beacon.click()
    expect(popover).to_contain_text('Combine text and images')
    popover.get_by_text('Got it').click()
    expect(beacon).to_have_count(0)
    hints.click()
    expect(page.locator('.driver-hint')).to_have_count(0)
    tour.click()
    for _ in range(6):
        popover.get_by_text('Next', exact=True).click()
    expect(popover).to_contain_text('Add another station')
    popover.get_by_text('Finish').click()
    expect(popover).to_have_count(0)
    expect(page.locator('.item')).to_have_count(0)
    expect(page.locator('#printer')).to_have_attribute('aria-expanded', 'false')
    page.emulate_media(reduced_motion='no-preference')


def check(page, url, port):
    def send(data):
        with socket.create_connection(('127.0.0.1', port), timeout=3) as client:
            client.sendall(data)
            client.shutdown(socket.SHUT_WR)
            while client.recv(512):
                pass

    def phase(name):
        page.wait_for_function("s => document.querySelector('#machine').dataset.phase === s",
                               arg=name, timeout=6000)

    page.goto(url, wait_until='domcontentloaded')
    check_tutorial(page)
    page.locator('#speed').select_option('0.5')
    page.get_by_role('button', name='Print receipt').click()
    phase('feed')
    # The real sheet must pass through the mouth, with the bottom still hidden.
    page.wait_for_function("""() => {
      const sheet = document.querySelector('.paper').getBoundingClientRect();
      const slot = document.querySelector('#outlet').getBoundingClientRect().bottom;
      return sheet.top < slot - 40 && sheet.bottom > slot + 40;
    }""", timeout=3500)
    expect(page.locator('.paper')).to_contain_text('RM 20.00')
    send((HERE / 'samples/label.bin').read_bytes())
    expect(page.locator('#phase')).to_contain_text('1 queued')
    page.locator('#speed').select_option('1')
    phase('cut')
    phase('release')
    phase('feed')
    expect(page.locator('#phase')).to_contain_text('Printing label')
    expect(page.locator('#outlet canvas')).to_have_attribute('width', '416')
    phase('cut')
    phase('idle')
    expect(page.locator('.paper.separated')).to_have_count(1)

    page.get_by_role('button', name='Replay').click()
    phase('feed')
    page.get_by_role('button', name='Skip').click()
    phase('idle')
    with urlopen(url + '/api/receipts', timeout=3) as response:
        assert len(json.load(response)) == 2, 'Replay must never send a print job'

    send(b'\x1b@UNCUT\n')
    phase('feed')
    phase('idle')
    expect(page.locator('.cut, .separated')).to_have_count(0)
    page.get_by_role('button', name='Replay').click()
    send((HERE / 'samples/label.bin').read_bytes())
    page.get_by_role('button', name='Clear jobs').click()
    expect(page.locator('.item, .paper')).to_have_count(0)
    phase('idle')
    page.emulate_media(reduced_motion='reduce')
    expect(page.locator('#speed')).to_have_value('0')
    page.get_by_role('button', name='Print label').click()
    expect(page.locator('#outlet canvas')).to_have_count(1)
    phase('idle')


def check_composer(page, url):
    def compare_output():
        # Compare the editor's dots with the parsed job after the TCP round trip.
        assert page.evaluate("""() => {
          const [a, b] = ['#sheet canvas', '#outlet canvas'].map(s => document.querySelector(s));
          if (a.width !== b.width || a.height !== b.height) return false;
          const [x, y] = [a, b].map(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
          return x.every((v, i) => v === y[i]);
        }""")

    page.select_option('#speed', '0.5')
    page.click('#clear')
    expect(page.locator('.item')).to_have_count(0)
    page.click('#compose')
    expect(page.locator('#print-custom')).to_be_disabled()
    text = page.locator('#custom textarea')
    text.fill('Café 027\nTea 茶    RM 5.00')
    text.evaluate('el => el.setSelectionRange(0, 8)')
    page.select_option('[data-style=family]', 'serif')
    page.select_option('[data-style=size]', '48')
    page.click('[data-style=bold]')
    text.evaluate('el => el.setSelectionRange(9, 12)')
    expect(page.locator('[data-style=bold]')).to_have_attribute('aria-pressed', 'false')
    expect(page.locator('[data-style=size]')).to_have_value('24')
    page.click('[data-style=underline]')
    page.click('#print-custom')
    expect(page.locator('#phase')).to_contain_text('Printing receipt')
    expect(page.locator('#outlet canvas')).to_have_attribute('width', '576')
    compare_output()
    page.select_option('#speed', '0')
    page.click('#compose')
    expect(text).to_have_value('Café 027\nTea 茶    RM 5.00')
    page.click('[data-kind=label]')
    page.set_input_files('#images', str(HERE / 'samples/label.png'))
    page.select_option('[data-mode]', 'logo')
    page.click('[aria-label="Image block"] [data-action=up]')
    expect(page.locator('#blocks > section').first).to_have_attribute('aria-label', 'Image block')
    page.click('#print-custom')
    expect(page.locator('#outlet canvas')).to_have_attribute('width', '416')
    compare_output()
    page.click('#compose')
    page.click('[aria-label="Text block"] [data-action=remove]')
    page.select_option('#print-width', '280')
    page.click('#print-custom')
    expect(page.locator('#outlet canvas')).to_have_attribute('width', '280')
    compare_output()
    with urlopen(url + '/api/receipts', timeout=3) as response:
        jobs = json.load(response)
        assert [job['lfc'] for job in jobs] == [True, True, False]
        for job in jobs:
            assert not job['warnings']
            assert [b['type'] for b in job['blocks']] == ['image', 'cut']


def check_printers(page, url):
    page.goto(url, wait_until='domcontentloaded')
    page.select_option('#speed', '0')
    expect(page.locator('#meta .badge')).to_have_text('ready')
    page.click('#clear')
    expect(page.locator('.item')).to_have_count(0)
    page.click('[data-test=receipt]')
    expect(page.locator('.paper')).to_contain_text('RM 20.00')
    page.locator('#manage-printers').click(timeout=2500)
    page.click('#loopback-help summary')
    page.fill('#local-ip', '127.0.0.2')
    expect(page.locator('#local-command')).to_contain_text('lo0 alias 127.0.0.2')
    page.fill('#local-ip', '')
    page.click('#loopback-help summary')
    page.fill('#printer-name', 'Kitchen')
    page.click('#save-printer')
    expect(page.locator('#active-printer')).to_have_text('Kitchen')
    expect(page.locator('.item')).to_have_count(0)
    page.click('[data-test=label]')
    expect(page.locator('#outlet canvas')).to_have_attribute('width', '416')
    page.click('#printer')
    page.click('[data-v=empty]')
    expect(page.locator('#meta .badge')).to_contain_text('empty')
    page.click('[data-printer="1"]')
    expect(page.locator('#active-printer')).to_have_text('Counter')
    expect(page.locator('#meta .badge')).to_have_text('ready')
    expect(page.locator('#outlet')).to_contain_text('RM 20.00')
    page.click('#clear')
    expect(page.locator('.item')).to_have_count(0)
    page.click('[data-printer="2"]')
    expect(page.locator('#outlet canvas')).to_have_attribute('width', '416')
    expect(page.locator('#meta .badge')).to_contain_text('empty')
    page.click('#all-printers', timeout=2400)
    expect(page.locator('[data-station]')).to_have_count(2)
    expect(page.locator('[data-station="2"] canvas')).to_have_attribute('width', '416')
    expect(page.locator('[data-station="1"] canvas')).to_have_count(0)
    with urlopen(Request(url + '/api/test/receipt', method='POST'), timeout=3) as response:
        assert json.load(response)['ok']
    expect(page.locator('[data-station="1"]')).to_contain_text('RM 20.00')
    expect(page.locator('[data-station="2"] canvas')).to_have_count(1)
    page.click('[data-station="1"]')
    expect(page.locator('#outlet')).to_contain_text('RM 20.00')


def check_wifi(browser, url):
    # Substitute the native message channel, without publishing network listeners.
    page = browser.new_page(viewport={'width': 1150, 'height': 780})
    page.add_init_script("""window.sent = [];
        window.ipc = {postMessage: msg => window.sent.push(msg)};""")
    page.add_init_script(path=HERE / 'desktop/window.js')
    page.goto(url, wait_until='domcontentloaded')
    expect(page.locator('#printer-tabs')).to_be_visible()
    page.click('#wifi-open')
    networks = [{'name': 'en0', 'address': '192.168.3.7', 'mask': 4294967040}]
    page.evaluate('networks => window.wifiStatus({networks})', networks)
    expect(page.locator('#wifi-submit')).to_be_disabled()
    expect(page.locator('#wifi-message')).to_contain_text('1 more')
    page.click('#alias-help summary')
    page.fill('#alias-ip', '192.168.3.8')
    expect(page.locator('#alias-command')).to_contain_text('en0 alias 192.168.3.8')
    page.fill('#alias-ip', '192.168.3.255')
    expect(page.locator('#alias-command')).not_to_contain_text('sudo')
    page.click('#alias-help summary')
    networks.append({'name': 'en0', 'address': '192.168.3.8', 'mask': 4294967295})
    page.evaluate('networks => window.wifiStatus({networks})', networks)
    page.fill('#wifi-peer', '192.168.3.5')
    expect(page.locator('#wifi-routes select')).to_have_count(2)
    page.select_option('[data-route="2"]', '192.168.3.7')
    expect(page.locator('#wifi-submit')).to_be_disabled()
    page.select_option('[data-route="2"]', '192.168.3.8')
    page.click('#wifi-submit')
    command = json.loads(page.evaluate('window.sent.at(-1)'))
    assert command == {'client': '192.168.3.5', 'addresses': {'1': '192.168.3.7', '2': '192.168.3.8'}}
    page.evaluate('s => window.wifiStatus(s)', {**command, 'host': '192.168.3.7', 'networks': networks})
    expect(page.locator('[data-route="1"]')).to_be_disabled()
    page.click('#wifi-submit')
    assert page.evaluate('window.sent.at(-1)') == 'disable'
    page.close()


def check_update(browser, url):
    page = browser.new_page(viewport={'width': 1150, 'height': 780})
    reply = {'json': {'tag_name': 'v1.10.0'}}
    held = []
    page.route('https://api.github.com/**', lambda route:
               held.append(route) if reply.get('hold') else route.fulfill(**reply))
    page.add_init_script("""window.sent = []; window.appVersion = '1.9.2';
        window.ipc = {postMessage: msg => window.sent.push(msg)};""")
    page.add_init_script(path=HERE / 'desktop/window.js')
    page.goto(url, wait_until='domcontentloaded')
    notice, message = page.locator('#update-open'), page.locator('#update-message')
    expect(notice).to_have_text('Version 1.10.0 is available')
    expect(page.locator('#update')).to_be_hidden()
    notice.click()
    expect(message).to_contain_text('You have 1.9.2')
    page.click('#update-download')
    assert page.evaluate('window.sent.at(-1)') == 'download'

    def check_from_menu(**answer):
        reply.clear()
        reply.update(answer)
        page.evaluate("window.printerMenu('update')")

    check_from_menu(status=500)
    expect(message).to_contain_text('Could not check')
    page.click('#update-close')
    notice.click()
    expect(message).to_contain_text('You have 1.9.2')
    page.click('#update-close')
    for tag in 'v1.9.2', 'v1.8.9', 'v0.10.3':
        check_from_menu(json={'tag_name': tag})
        expect(message).to_contain_text('is up to date')
        expect(page.locator('#update-download')).to_be_hidden()
        page.click('#update-close')
        expect(notice).to_be_hidden()
    for tag in '<b>v9</b>', ['v9.0.0'], None:
        check_from_menu(json={'tag_name': tag})
        expect(message).to_contain_text('Could not check')
        page.click('#update-close')
        expect(notice).to_be_hidden()

    # A slow earlier check must not replace a later result.
    check_from_menu(hold=True)
    expect(message).to_contain_text('Checking')
    page.click('#update-close')
    check_from_menu(json={'tag_name': 'v2.0.0'})
    expect(message).to_contain_text('Version 2.0.0 is available')
    held[0].fulfill(json={'tag_name': 'v1.0.0'})
    page.wait_for_timeout(200)
    expect(message).to_contain_text('Version 2.0.0 is available')
    expect(notice).to_be_visible()
    page.click('#update-close')

    # Opening the notice also outranks a check that is still waiting.
    check_from_menu(hold=True)
    page.click('#update-close')
    notice.click()
    held[1].abort()
    page.wait_for_timeout(200)
    expect(message).to_contain_text('Version 2.0.0 is available')
    page.click('#update-close')

    # A menu command ends the tour, which would block the dialog.
    page.click('#tour')
    expect(page.locator('.driver-popover')).to_be_visible()
    check_from_menu(json={'tag_name': 'v2.0.0'})
    expect(page.locator('.driver-popover')).to_have_count(0)
    expect(page.locator('#update-close')).to_be_focused()
    page.click('#update-download')
    expect(page.locator('#update')).to_be_hidden()
    page.close()


def check_remove_printer(page):
    page.click('#manage-printers')
    kitchen = page.locator('.managed-printer').filter(has_text='Kitchen')
    kitchen.get_by_text('Rename').click()
    page.fill('#printer-name', 'Packing')
    page.click('#save-printer')
    expect(page.locator('#active-printer')).to_have_text('Packing')
    expect(page.locator('#outlet canvas')).to_have_attribute('width', '416')
    page.click('#manage-printers')
    packing = page.locator('.managed-printer').filter(has_text='Packing')
    packing.get_by_text('Remove').click()
    page.click('#cancel-remove')
    expect(packing).to_be_visible()
    packing.get_by_text('Remove').click()
    page.click('#confirm-remove')
    expect(packing).to_have_count(0)
    page.click('#close-printers')
    expect(page.locator('#printer-tabs')).to_be_hidden()
    expect(page.locator('#outlet')).to_contain_text('RM 20.00')
    expect(page.locator('.item')).to_have_count(1)


def check_a11y_and_responsive(browser, url):
    page = browser.new_page(viewport={'width': 1280, 'height': 800})
    try:
        page.goto(url, wait_until='domcontentloaded')
        page.wait_for_selector('#signal.live')
        page.click('#printer')
        expect(page.locator('#s-paper')).to_have_attribute('role', 'group')
        expect(page.locator('#s-paper [data-v=ok]')).to_have_attribute('aria-pressed', 'true')
        page.click('#s-paper [data-v=empty]')
        expect(page.locator('#s-paper [data-v=empty]')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('#s-paper [data-v=ok]')).to_have_attribute('aria-pressed', 'false')
        page.click('#s-paper [data-v=ok]')
        assert page.evaluate("""() => [...document.querySelectorAll('#settings input[role=switch]')]
            .every(el => el.labels.length === 1)""")

        expect(page.locator('#toggle-logs')).to_have_attribute('aria-expanded', 'false')
        page.click('#toggle-logs')
        expect(page.locator('#toggle-logs')).to_have_attribute('aria-expanded', 'true')
        page.click('#toggle-logs')
        expect(page.locator('#toggle-logs')).to_have_attribute('aria-expanded', 'false')

        # Composer: labelled preview region and no focus left on a newly disabled move button.
        page.click('#compose')
        expect(page.locator('#proof-scroll')).to_have_attribute('role', 'region')
        expect(page.locator('#proof-scroll')).to_have_attribute('aria-labelledby', 'proof-title')
        page.click('#add-text')
        page.locator('#blocks > section').nth(1).locator('[data-action=up]').focus()
        page.keyboard.press('Enter')
        assert page.evaluate('() => !document.activeElement.disabled')
        page.keyboard.press('Escape')
        assert page.evaluate("() => document.activeElement?.id === 'compose'")

        # Printers dialog: unambiguous row actions and Escape return focus.
        page.click('#manage-printers')
        page.fill('#printer-name', 'Bar')
        page.click('#save-printer')
        page.click('#manage-printers')
        expect(page.get_by_role('button', name='Rename Bar')).to_be_visible()
        expect(page.get_by_role('button', name='Remove Bar')).to_be_visible()
        page.get_by_role('button', name='Remove Bar').click()
        page.click('#confirm-remove')
        page.keyboard.press('Escape')
        assert page.evaluate("() => document.activeElement?.id === 'manage-printers'")
    finally:
        page.close()

    # Narrow mobile portrait: zero overflow and empty-tray text clears the printer chassis.
    mobile = browser.new_page(viewport={'width': 320, 'height': 568})
    try:
        mobile.goto(url, wait_until='domcontentloaded')
        mobile.wait_for_selector('#signal.live')
        mobile.click('#clear')
        mobile.click('#toggle-logs')
        mobile.wait_for_function("() => document.querySelector('#logs').scrollHeight > document.querySelector('#logs').clientHeight")
        assert mobile.evaluate("""() => {
            if (document.documentElement.scrollWidth > window.innerWidth) return false;
            const range = document.createRange();
            range.selectNodeContents(document.querySelector('.empty'));
            const text = range.getBoundingClientRect();
            const chassis = document.querySelector('.chassis').getBoundingClientRect();
            return text.bottom <= chassis.top;
        }""")
        # Overflowing #logs is a keyboard focus stop in Chromium and must keep an inset focus ring.
        if os.environ.get('TEST_BROWSER', 'chromium') == 'chromium':
            mobile.locator('#main').focus()
            mobile.keyboard.press('Tab')
            assert mobile.evaluate("""() => {
                const el = document.activeElement;
                if (!el || el.id !== 'logs' || !el.matches(':focus-visible')) return false;
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                const parent = el.parentElement.getBoundingClientRect();
                return cs.outlineStyle !== 'none' && cs.outlineOffset === '-2px' &&
                    r.left >= parent.left && r.right <= parent.right &&
                    r.top >= parent.top && r.bottom <= parent.bottom;
            }""")
    finally:
        mobile.close()

    # Narrow portrait with Mac Wi-Fi UI: #wifi-panel spans full width above #tests and dialog routes don't crush labels.
    wifi = browser.new_page(viewport={'width': 360, 'height': 780})
    try:
        wifi.add_init_script("window.sent=[]; window.ipc={postMessage:m=>window.sent.push(m)};")
        wifi.add_init_script(path=HERE / 'desktop/window.js')
        wifi.goto(url, wait_until='domcontentloaded')
        wifi.wait_for_selector('#signal.live')
        wifi.click('#printer')
        assert wifi.evaluate("""() => {
            const p = document.getElementById('wifi-panel').getBoundingClientRect();
            const s = document.getElementById('settings').getBoundingClientRect();
            const t = document.getElementById('tests').getBoundingClientRect();
            return p.width >= window.innerWidth - 1 && p.top >= s.bottom - 1 && p.bottom <= t.top + 1;
        }""")
        wifi.click('#wifi-open')
        wifi.evaluate("""() => window.wifiStatus({networks: [{name:'en0', address:'192.168.1.10', mask:4294967040}]})""")
        assert wifi.evaluate("""() => {
            const ports = document.querySelector('#wifi .route-heading span').getBoundingClientRect();
            const routes = document.querySelector('#wifi-routes').getBoundingClientRect();
            const label = document.querySelector('#wifi-routes label').getBoundingClientRect();
            return ports.bottom <= routes.top + 1 && label.height < 100;
        }""")
        wifi.keyboard.press('Escape')
        assert wifi.evaluate("() => document.activeElement?.id === 'wifi-open'")
    finally:
        wifi.close()


def check_docs(browser):
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(HERE / 'docs'), **kwargs)
        def log_message(self, *args):
            pass

    srv = socketserver.TCPServer(('127.0.0.1', 0), QuietHandler)
    port = srv.server_address[1]
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    try:
        docs_url = f'http://127.0.0.1:{port}/'
        for width, height in [(1280, 800), (360, 780), (320, 568)]:
            page = browser.new_page(viewport={'width': width, 'height': height}, reduced_motion='reduce')
            try:
                page.add_init_script("Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } });")
                page.goto(docs_url, wait_until='networkidle')
                assert page.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth')
                assert page.evaluate("() => document.querySelector('.machine').getAnimations({subtree:true}).length === 0")
                if width <= 360:
                    assert page.evaluate("""() => [...document.querySelectorAll('.brand, .external, .under, footer a, #copy-code')]
                        .every(el => el.getBoundingClientRect().height >= 44)""")
                else:
                    page.click('#copy-code')
                    expect(page.locator('#copy-status')).to_contain_text('copied')
            finally:
                page.close()
    finally:
        srv.shutdown()
        srv.server_close()


def test_live_view():
    command = (['cargo', 'run', '--quiet', '--locked', '--manifest-path', 'desktop/Cargo.toml',
                '--example', 'engine'] if os.environ.get('TEST_RUST_ENGINE') else
               ['node', '--input-type=module', '-e', SERVER])
    with subprocess.Popen(command, cwd=HERE, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as server:
        try:
            ports = json.loads(server.stdout.readline())
            http, port = ports['ready'], ports['tcp']
            with sync_playwright() as playwright:
                browser = getattr(playwright, os.environ.get('TEST_BROWSER', 'chromium')).launch()
                try:
                    page = browser.new_page(reduced_motion='no-preference')
                    url = f'http://127.0.0.1:{http}'
                    check(page, url, port)
                    page.emulate_media(reduced_motion='no-preference')
                    check_composer(page, url)
                    check_printers(page, url)
                    check_wifi(browser, url)
                    check_update(browser, url)
                    check_remove_printer(page)
                    check_a11y_and_responsive(browser, url)
                    check_docs(browser)
                finally:
                    browser.close()
        finally:
            server.stdin.close()


if __name__ == '__main__':
    test_live_view()
    print('Receipt, label, custom print, multi-printer and Wi-Fi dialog checks passed.')
