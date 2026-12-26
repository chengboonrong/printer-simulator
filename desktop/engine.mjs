// The desktop window owns this process. Only the native parent can change
// network access, over its private stdin pipe. The viewer stays on loopback.
import { createInterface } from 'node:readline';
import { isIPv4 } from 'node:net';
import { startEmulatorApp } from '../src/app.ts';
import { listIPv4Interfaces } from '../src/network.ts';
import { ipv4ToInt } from '../src/printer.ts';

function send(status) {
  process.stdout.write(JSON.stringify(status) + '\n');
}

const settings = {
  model: 'TM-L100', serial: 'TESTL10001', host: '127.0.0.1', client: '10.0.2.16',
  tcpPort: 9100, udpPort: 3289, httpPort: 0,
};

// A separate browser session may already own the default local printer ports.
const app = await startEmulatorApp(settings).catch(e => {
  if (e.code !== 'EADDRINUSE') throw e;
  return startEmulatorApp({ ...settings, tcpPort: 0, udpPort: 0 });
});

let sharing;
function current() {
  return { host: sharing?.host ?? null, client: sharing?.client ?? null };
}

function isOnLink(host, client) {
  const privateIP = ip => isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  if (!privateIP(host) || !privateIP(client) || host === client) return false;
  const iface = listIPv4Interfaces().find(i => i.address === host && i.name.startsWith('en'));
  if (!iface) return false;
  const mask = ipv4ToInt(iface.netmask);
  const peer = ipv4ToInt(client);
  return mask !== 0 && ((ipv4ToInt(host) ^ peer) & mask) === 0 &&
    (peer & ~mask) !== 0 && (peer & ~mask) !== ~mask;
}

async function stopSharing() {
  const previous = sharing;
  sharing = undefined;
  await previous?.close();
}

async function update({ action, host, client }) {
  if (action === 'disable') {
    await stopSharing();
  } else if (action === 'enable') {
    if (sharing) throw new Error('Stop sharing before changing devices.');
    if (!isOnLink(host, client)) throw new Error('Check the Wi-Fi addresses and try again.');
    const { close } = await app.emulator.listen(host, client);
    sharing = { host, client, close };
  } else if (action !== 'status') {
    throw new Error('Unknown printer command.');
  }
  if (sharing && !isOnLink(sharing.host, sharing.client)) {
    await stopSharing();
    throw new Error('The Mac network changed. Sharing has stopped.');
  }
}

send({ ready: app.httpPort, tcp: app.emulator.tcpPort, udp: app.emulator.udpPort });
const commands = createInterface({ input: process.stdin, terminal: false });
// Do not silently resume a shared session after the Mac loses its LAN address.
const monitor = setInterval(() => {
  if (sharing) update({action: 'status'}).catch(error => send({...current(), error: error.message}));
}, 5000);
try {
  for await (const line of commands) {
    try {
      await update(JSON.parse(line));
      send(current());
    } catch (error) {
      send({ ...current(), error: error.code === 'EADDRINUSE'
        ? 'The network printer ports are busy. Close the other LAN simulator first.' : error.message });
    }
  }
} finally {
  clearInterval(monitor);
  await app.stop();
}
