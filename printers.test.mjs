import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { once } from 'node:events';
import net from 'node:net';
import { readFile } from 'node:fs/promises';
import { startEmulatorApp } from './src/app.ts';

const local = '127.0.0.1';
async function openViewer(t) {
  const app = await startEmulatorApp({
    host: local, client: '10.0.2.16', model: 'TM-L100', serial: 'TESTL10001',
    tcpPort: 0, udpPort: 0, httpPort: 0,
  });
  t.after(() => app.stop());
  const api = 'http://127.0.0.1:' + app.httpPort + '/api/';
  async function request(route, method = 'GET', body, status = 200) {
    const res = await fetch(api + route, {method,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)});
    assert.equal(res.status, status, method + ' ' + route);
    return res.json();
  }
  return {app, request};
}

test('two printers accept simultaneous samples with independent histories, state and clearing', async t => {
  const {request} = await openViewer(t);
  const extra = await request('printers', 'POST', {name: 'Packing'}, 201);
  const id = '?printer=' + extra.id;
  const [one, two] = await Promise.all([request('printer'), request('printer' + id)]);
  assert.notEqual(one.serialNumber, two.serialNumber);
  assert.notEqual(one.macAddress, two.macAddress);
  await Promise.all([request('test/receipt', 'POST'), request('test/label' + id, 'POST')]);
  assert.deepEqual((await request('receipts')).map(r => r.lfc), [false]);
  assert.deepEqual((await request('receipts' + id)).map(r => r.lfc), [true]);
  await request('printer/state' + id, 'PATCH', {paper: 'empty'});
  await request('test/label' + id, 'POST', undefined, 409);
  await request('test/receipt', 'POST');
  await request('receipts' + id, 'DELETE');
  assert.equal((await request('receipts')).length, 2);
  assert.deepEqual(await request('receipts' + id), []);
  assert.equal((await request('printer/state')).paper, 'ok');
  assert.equal((await request('printer/state' + id)).paper, 'empty');
});

async function send(host, file, localAddress = local) {
  const bytes = await readFile(new URL('./samples/' + file + '.bin', import.meta.url));
  const socket = net.createConnection({host, port: 9100, localAddress});
  socket.setTimeout(2000, () => socket.destroy(Error('No printer reply')));
  socket.end(bytes);
  const chunks = [];
  for await (const chunk of socket) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function queryAddress(host) {
  const socket = dgram.createSocket('udp4');
  try {
    socket.bind(0, local);
    await once(socket, 'listening');
    const reply = once(socket, 'message', {signal: AbortSignal.timeout(2000)});
    socket.send(Buffer.from('4550534f4e510000001000000000', 'hex'), 3289, host);
    const [body, peer] = await reply;
    assert.equal(peer.address, host);
    assert.equal(peer.port, 3289);
    assert.equal([...body.subarray(23, 27)].join('.'), host);
    return body.subarray(15, 21).toString('hex');
  } finally {
    socket.close();
  }
}

// Linux makes all of 127/8 available inside an isolated network namespace.
// On macOS these extra loopback aliases must be assigned explicitly.
test('three separate IPs all use 9100 and route each job to the right printer',
  {skip: process.platform !== 'linux' && !process.env.TEST_PRINTER_ALIASES}, async t => {
    const {app, request} = await openViewer(t);
    const kitchen = await request('printers', 'POST', {name: 'Kitchen'}, 201);
    const packing = await request('printers', 'POST', {name: 'Packing'}, 201);
    const addresses = {'1':'127.0.0.2', [kitchen.id]:'127.0.0.3', [packing.id]:'127.0.0.4'};
    await assert.rejects(app.printers.share({'1': addresses['1']}, local), /separate IP/);
    await assert.rejects(app.printers.share({...addresses, [packing.id]: addresses['1']}, local), /separate IP/);
    await app.printers.share(addresses, local);
    const macs = await Promise.all(Object.values(addresses).map(queryAddress));
    assert.equal(new Set(macs).size, 3);
    const replies = await Promise.all([send(addresses['1'], 'receipt'), send(addresses[packing.id], 'label')]);
    assert.deepEqual(replies.map(b => b.subarray(-5,-1).toString()), ['1001','1002']);
    assert.deepEqual((await request('printers')).printers.map(p => [p.wifiIp, p.jobs]), [
      ['127.0.0.2', 1], ['127.0.0.3', 0], ['127.0.0.4', 1],
    ]);
    assert.equal((await request('receipts?printer=' + packing.id))[0].lfc, true);
    await send(addresses[kitchen.id], 'receipt');
    assert.equal((await request('receipts?printer=' + kitchen.id)).length, 1);
    await app.printers.unshare();
    for (const host of Object.values(addresses)) await assert.rejects(send(host, 'receipt'), {code:'ECONNREFUSED'});
    assert.equal((await request('receipts')).length, 1);
  });

test('a busy printer IP rolls back the whole group, freeing the first address for a retry',
  {skip: process.platform !== 'linux' && !process.env.TEST_PRINTER_ALIASES}, async t => {
    const {app, request} = await openViewer(t);
    const extra = await request('printers', 'POST', {name: 'Kitchen'}, 201);
    const addresses = {'1': '127.0.0.2', [extra.id]: '127.0.0.3'};
    const conflict = net.createServer();
    await new Promise((ok, fail) => conflict.once('error', fail).listen(9100, '127.0.0.3', ok));
    try {
      await assert.rejects(app.printers.share(addresses, local), {code:'EADDRINUSE'});
      await assert.rejects(send('127.0.0.2', 'receipt'), {code:'ECONNREFUSED'});
      assert.ok((await request('printers')).printers.every(p => !p.wifiIp));
    } finally {
      await new Promise(ok => conflict.close(ok));
    }
    await app.printers.share(addresses, local);
    await send('127.0.0.3', 'label');
    await request('printers', 'POST', {name: 'Bar'}, 409);
    await app.printers.unshare();
    assert.equal((await request('receipts?printer=' + extra.id)).length, 1);
  });

test('printer management validates names, preserves renamed jobs and retires deleted IDs', async t => {
  const {request} = await openViewer(t);
  for (const name of ['', '  ', 'Counter', 'counter ', 'new\nline', 2, 'A'.repeat(41)]) {
    await request('printers', 'POST', {name}, 400);
  }
  await request('printers', 'POST', {name:'Bar', host:'0.0.0.0'}, 400);
  const {id} = await request('printers', 'POST', {name:' Bar '}, 201);
  const route = 'printers?printer=' + id;
  await request('test/label?printer=' + id, 'POST');
  const updated = await request(route, 'PATCH', {name:'Packing & pickup'});
  assert.equal(updated.jobs, 1);
  assert.equal(updated.name, 'Packing & pickup');
  await request('printers?printer=1', 'DELETE', undefined, 409);
  await request(route, 'DELETE');
  await request('test/label?printer=' + id, 'POST', undefined, 404);
  assert.equal((await request('printers')).printers.length, 1);
  assert.equal((await request('receipts')).length, 0);
});

test('local POS printers use real loopback IPs on 9100 and reject LAN addresses in the viewer',
  {skip: process.platform !== 'linux' && !process.env.TEST_PRINTER_ALIASES}, async t => {
    const {request} = await openViewer(t);
    for (const localIp of ['192.168.3.20','0.0.0.0','127.0.0.1','127.0.0.0','127.0.0.2:9100','::1']) {
      await request('printers', 'POST', {name:'Invalid', localIp}, 400);
    }
    const a = await request('printers', 'POST', {name:'Kitchen', localIp:'127.0.0.2'}, 201);
    const b = await request('printers', 'POST', {name:'Delivery', localIp:'127.0.0.3'}, 201);
    await request('printers', 'POST', {name:'Duplicate', localIp:'127.0.0.2'}, 409);
    await Promise.all([send('127.0.0.2','receipt'), send('127.0.0.3','label','127.0.0.3')]);
    const api = '?printer=' + a.id;
    const printer = await request('printer' + api);
    assert.equal(printer.localIp,'127.0.0.2');
    assert.equal(printer.tcpPort,9100);
    assert.equal(printer.udpPort,3289);
    await request('test/label' + api,'POST');
    assert.deepEqual((await request('receipts' + api)).map(r => r.lfc),[true,false]);
    assert.deepEqual((await request('receipts?printer=' + b.id)).map(r => r.lfc),[true]);
    await request('printers' + api,'DELETE');
    await assert.rejects(send('127.0.0.2','receipt'), {code:'ECONNREFUSED'});
    await send('127.0.0.3','receipt');
  });
