// The desktop window owns this process. Only the native parent can change
// network access, over its private stdin pipe. The viewer stays on loopback.
import { createInterface } from 'node:readline';
import { startEmulatorApp } from '../src/app.ts';
import { canShare } from '../src/network.ts';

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
  return sharing ?? {host: null, client: null};
}

async function stopSharing() {
  sharing = undefined;
  await app.printers.unshare();
}

async function update({ action, host, client, addresses = {'1':host} }) {
  if (action === 'disable') {
    await stopSharing();
  } else if (action === 'enable') {
    if (sharing) throw new Error('Stop sharing before changing devices.');
    if (!canShare(host, client, addresses)) throw new Error('Check the Wi-Fi addresses and try again.');
    await app.printers.share(addresses, client);
    sharing = {host, client, addresses};
  } else if (action !== 'status') {
    throw new Error('Unknown printer command.');
  }
  if (sharing && !canShare(sharing.host, sharing.client, sharing.addresses)) {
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
