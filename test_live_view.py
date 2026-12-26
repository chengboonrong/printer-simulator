"""Optional browser regression check. Run with Python Playwright and its Chromium browser."""
import json
import socket
import subprocess
import os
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
                    check_remove_printer(page)
                finally:
                    browser.close()
        finally:
            server.stdin.close()


if __name__ == '__main__':
    test_live_view()
    print('Receipt, label, custom print, multi-printer and Wi-Fi dialog checks passed.')
