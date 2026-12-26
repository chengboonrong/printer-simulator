import { execFileSync, spawnSync } from 'node:child_process';
import { isIPv4 } from 'node:net';
import { parseArgs } from 'node:util';
import { startEmulatorApp } from './app.ts';
import { listIPv4Interfaces } from './network.ts';
import { ipv4ToInt } from './printer.ts';

function adb(...args) {
  return execFileSync('adb', args, {
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function androidDevice(usb) {
  let serial;
  try {
    serial = adb(usb ? '-d' : '-e', 'get-serialno');
    if (!serial || serial === 'unknown' || adb('-s', serial, 'get-state') !== 'device') throw Error();
  } catch {
    throw Error(usb
      ? 'Connect one unlocked USB tablet, enable USB debugging and approve this Mac. For a Mac-only test open Start TM-L100.command.'
      : 'Start one Android emulator and wait for it to finish booting.');
  }
  let ip;
  try {
    const network = usb
      ? adb('-s', serial, 'shell', 'ip', '-o', '-4', 'addr', 'show', 'scope', 'global')
      : adb('-s', serial, 'shell', 'ip', 'route', 'get', '10.0.2.2');
    ip = network.match(usb ? /\bwlan\d+\s+inet\s+([\d.]+)\// : /\bsrc ([\d.]+)/)?.[1];
  } catch { /* Android may still be joining Wi-Fi. */ }
  if (!ip) throw Error('No Android Wi-Fi address found. Connect to Wi-Fi and restart the test.');
  console.log(usb ? 'Tablet IP' : 'Emulator IP', ip);
  return { serial, ip };
}

function tabletHost(client) {
  const sameSubnet = listIPv4Interfaces().filter(({address, netmask}) =>
    !address.startsWith('127.') && address !== client && netmask !== '0.0.0.0' &&
    ((ipv4ToInt(client) ^ ipv4ToInt(address)) & ipv4ToInt(netmask)) === 0);
  if (sameSubnet.length !== 1) throw Error('Use a tablet on the same private Wi-Fi network as this Mac.');
  return sameSubnet[0].address;
}

try {
  const { values } = parseArgs({options: {
    guest: { type: 'string' }, tablet: { type: 'string' },
    usb: { type: 'boolean' }, emulator: { type: 'boolean' },
    'no-open': { type: 'boolean' }, help: { type: 'boolean' },
  }});
  if (values.help) {
    console.log('Start TM-L100.command [--usb | --emulator | --guest ANDROID_EMULATOR_IP | --tablet TABLET_IP] [--no-open]');
    process.exit(0);
  }
  if ([values.tablet, values.guest, values.usb, values.emulator].filter(v => v !== undefined).length > 1) {
    throw Error('Choose one print source.');
  }
  const android = values.usb || values.emulator ? androidDevice(values.usb) : null;
  const client = android?.ip ?? values.tablet ?? values.guest ?? '10.0.2.16';
  if (!isIPv4(client) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(client)) {
    throw Error('Specify the private IPv4 address of the Android test device.');
  }
  const host = values.tablet || values.usb ? tabletHost(client) : '127.0.0.1';
  const app = await startEmulatorApp({
    host, client, androidSerial: android?.serial, model: 'TM-L100', serial: 'TESTL10001', tcpPort: 9100,
    httpPort: 18100, httpPortFallback: true, echo: true,
  });
  const url = 'http://127.0.0.1:' + app.httpPort + '/';
  console.log(host === '127.0.0.1' ? 'Listening on this Mac only.' : 'Accepting print jobs only from ' + client);
  console.log('Printer IP', host, 'on TCP 9100 and UDP 3289.');
  if (host === '127.0.0.1') console.log('Android emulator printer IP 10.0.2.2');
  if (!values.tablet) console.log('Use the test buttons in the viewer to send from ' + (android ? 'Android.' : 'this Mac.'));
  console.log('Leave this window open while printing. Press Control-C to stop.');
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => app.stop().finally(() => process.exit(0)));
  }
  if (!values['no-open']) spawnSync('/usr/bin/open', [url]);
} catch (error) {
  console.error(error.code === 'EADDRINUSE'
    ? 'A printer port is in use. Quit the other simulator using TCP 9100 or UDP 3289 and try again.'
    : error.message);
  process.exit(1);
}
