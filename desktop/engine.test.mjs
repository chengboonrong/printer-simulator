import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { startEmulatorApp } from '../src/app.ts';

// Exercise the second interface without publishing a printer on a real LAN.
const local = '127.0.0.1';
const label = await readFile(new URL('../samples/label.bin', import.meta.url));
const options = {host: local, client: '10.0.2.16', model: 'TM-L100', serial: 'TESTL10001',
  tcpPort: 0, udpPort: 0, httpPort: 0};

function query(port, timeout = 2000) {
  const socket = dgram.createSocket('udp4');
  let timer;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => resolve(null), timeout);
    socket.on('error', reject);
    socket.on('message', resolve);
    socket.send(Buffer.from('4550534f4e510000000100000000', 'hex'), port, local);
  }).finally(() => {
    clearTimeout(timer);
    socket.close();
  });
}

async function print(port, bytes = label) {
  const socket = net.connect(port, local);
  const chunks = [];
  socket.once('connect', () => socket.end(bytes));
  for await (const chunk of socket) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('both interfaces share printer state and history, and can close independently', {timeout: 6000}, async t => {
  const app = await startEmulatorApp(options);
  t.after(() => app.stop());
  const printer = app.emulator;
  const second = await printer.listen(local, local, 0, 0);
  assert.match((await query(second.udpPort)).toString(), /TM-L100/);
  printer.setState({paper: 'empty'});
  await print(second.tcpPort);
  assert.equal(printer.receipts.length, 0);
  printer.setState({paper: 'ok'});
  const reply = await print(second.tcpPort);
  assert.deepEqual(reply.subarray(-7), Buffer.concat([Buffer.from([0x37, 0x22]), label.subarray(-4), Buffer.of(0)]));
  assert.equal(printer.receipts[0].lfc, true);
  const first = net.connect(printer.tcpPort, local);
  const peer = net.connect(second.tcpPort, local);
  t.after(() => { first.destroy(); peer.destroy(); });
  // A completed TCP handshake may still be waiting in the accept queue.
  await Promise.all([first, peer].map(async socket => {
    socket.write(Buffer.of(0x10, 0x04, 1));
    await once(socket, 'data');
  }));
  const closed = once(peer, 'close');
  await second.close();
  await closed;
  await second.close();
  await assert.rejects(print(second.tcpPort), {code: 'ECONNREFUSED'});
  assert.equal(printer.receipts.length, 1);
  assert.equal(first.destroyed, false);
  assert.match((await query(printer.udpPort)).toString(), /TM-L100/);
  const printed = once(printer, 'receipt');
  first.end(label);
  await printed;
  assert.equal(printer.receipts.length, 2);
});

test('other addresses get neither print acknowledgements nor Epson query replies', {timeout: 5000}, async t => {
  const app = await startEmulatorApp(options);
  t.after(() => app.stop());
  const restricted = await app.emulator.listen(local, '127.0.0.2', 0, 0);
  const response = await print(restricted.tcpPort).catch(e => {
    assert.ok(['ECONNRESET', 'EPIPE'].includes(e.code));
    return Buffer.alloc(0);
  });
  assert.equal(response.length, 0);
  assert.equal(await query(restricted.udpPort, 200), null);
  assert.equal(app.emulator.receipts.length, 0);
});

test('busy TCP or UDP ports leave the local printer available and a retry succeeds', async t => {
  const app = await startEmulatorApp(options);
  t.after(() => app.stop());
  const printer = app.emulator;
  const ports = await printer.listen(local, local, 0, 0);
  await ports.close();
  await assert.rejects(printer.listen(local, local, printer.tcpPort, ports.udpPort), {code: 'EADDRINUSE'});
  await assert.rejects(printer.listen(local, local, ports.tcpPort, printer.udpPort), {code: 'EADDRINUSE'});
  const second = await printer.listen(local, local, ports.tcpPort, ports.udpPort);
  await print(second.tcpPort);
  await print(printer.tcpPort);
  assert.equal(printer.receipts.length, 2);
  await assert.rejects(printer.listen('0.0.0.0', local, 0, 0), /Specify/);
});

async function startDesktop(t) {
  const child = spawn('cargo', ['run', '--quiet', '--locked', '--manifest-path', 'desktop/Cargo.toml', '--example', 'engine'], {
    cwd: new URL('../', import.meta.url), stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  const { ready, tcp, udp } = await next();
  assert.ok(ready && tcp && udp);
  return {child, next, tcp, udp, api: 'http://127.0.0.1:' + ready + '/api/'};
}

test('Rust desktop starts private, rejects an invalid peer and stops on exit', {timeout: 180000}, async t => {
  const {child, next, tcp, api} = await startDesktop(t);
  child.stdin.write('status\n');
  assert.deepEqual(await next(), {host: null, client: null});
  child.stdin.write('{"client":"127.0.0.1","addresses":{"1":"127.0.0.1"}}\n');
  assert.match((await next()).error, /private IPv4 address/);
  assert.equal((await fetch(api + 'printer', {headers: {origin: 'http://example.com'}})).status, 403);
  await print(tcp);
  assert.equal((await (await fetch(api + 'receipts')).json()).length, 1);
  const exited = once(child, 'exit');
  child.stdin.end();
  assert.deepEqual(await exited, [0, null]);
  await assert.rejects(print(tcp), {code: 'ECONNREFUSED'});
});

test('Rust desktop and browser return the same Epson replies and print content', {timeout: 180000}, async t => {
  const {tcp, udp, api, child} = await startDesktop(t);
  const app = await startEmulatorApp(options);
  t.after(() => app.stop());
  assert.deepEqual(await query(udp), await query(app.emulator.udpPort));
  const receipt = await readFile(new URL('../samples/receipt.bin', import.meta.url));
  const formatted = Buffer.from('\x1b@\x1bE\x01Bold\x1bE\x00\x1d!\x11 Big\n\x1dV\x00', 'latin1');
  for (const packet of [receipt, label, formatted]) {
    const arrival = once(app.emulator, 'receipt');
    assert.deepEqual(await print(tcp, packet), await print(app.emulator.tcpPort, packet));
    const [expected] = await arrival;
    const actual = await (await fetch(api + 'receipts/last')).json();
    for (const key of ['lfc', 'bytes', 'blocks', 'warnings']) {
      assert.deepEqual(actual[key], expected[key], key);
    }
  }
  const exited = once(child, 'exit');
  child.stdin.end();
  assert.deepEqual(await exited, [0, null]);
});
