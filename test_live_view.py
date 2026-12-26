"""Optional browser regression check. Run with Python Playwright and its Chromium browser."""
import json
import socket
import subprocess
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
SERVER = """
import {startEmulatorApp} from './src/app.ts';
const app = await startEmulatorApp({
  host: '127.0.0.1', client: '10.0.2.16', model: 'TM-L100', serial: 'TESTL10001',
  tcpPort: 0, udpPort: 0, httpPort: 0,
});
console.log(app.httpPort, app.emulator.tcpPort);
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


def test_live_view():
    with subprocess.Popen(['node', '--input-type=module', '-e', SERVER], cwd=HERE, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as server:
        try:
            http, port = map(int, server.stdout.readline().split())
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                try:
                    page = browser.new_page(reduced_motion='no-preference')
                    url = f'http://127.0.0.1:{http}'
                    check(page, url, port)
                    page.emulate_media(reduced_motion='no-preference')
                    check_composer(page, url)
                finally:
                    browser.close()
        finally:
            server.stdin.close()


if __name__ == '__main__':
    test_live_view()
    print('Live receipt, label and custom print checks passed.')
