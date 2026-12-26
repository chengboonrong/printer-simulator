import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reply } from './src/enpc.ts';
import { EscPosParser } from './src/escpos-parser.ts';
import { createIdentity } from './src/printer.ts';
import { respond } from './src/query-responder.ts';

const identity = createIdentity('TM-L100', 'TESTL10001');

test('the LFC connection check returns status without generating a print', () => {
  const status = Buffer.from('10141400000108', 'hex');
  for (let i = 1; i < status.length; i++) {
    const first = respond(status.subarray(0, i), identity);
    assert.equal(first.content.length, 0);
    assert.equal(first.replies.length, 0);
    const next = respond(Buffer.concat([first.pending, status.subarray(i)]), identity);
    assert.equal(next.lfc, true);
    assert.deepEqual(next.replies, [Buffer.from('1400000f39414000', 'hex')]);
    assert.equal(next.pending.length + next.content.length, 0);
  }
});

test('both LFC delivery status commands receive their matching one-byte response', () => {
  for (const value of [1, 0, 2]) {
    const query = Buffer.from('4550534f4e43030000150000000100', 'hex');
    query[14] = value;
    const response = reply(query, { identity, portOwner: 0, network: { address: 0, mask: 0, gateway: 0 } });
    if (value === 2) assert.equal(response.readUInt16BE(10), 0xffff);
    else {
      query[5] = 'c'.charCodeAt(0);
      assert.deepEqual(response, query);
    }
  }
});

test('an Epson SDK raster prints once and preserves status-like dots', () => {
  const bytes = Buffer.from('1d384c0d000000307030010131080003001004011d284c020030321d5642001d28480600300032344432','hex');
  const {content, replies, jobEnded} = respond(bytes, identity);
  assert.equal(jobEnded, true);
  assert.deepEqual(replies, [Buffer.from('37223234443200','hex')]);
  const parser = new EscPosParser();
  parser.feed(content);
  const blocks = parser.finish();
  assert.deepEqual(blocks.map(b => b.type), ['image','cut']);
  assert.equal(Buffer.from(blocks[0].data,'base64').toString('hex'), '100401');
});

test('a receipt stripe retains vertical dots and consumes a split line feed', () => {
  const parser = new EscPosParser();
  const columns = Buffer.alloc(8 * 3);
  columns[0] = 128;
  columns[4] = 1;
  columns[23] = 1;
  parser.feed(Buffer.from('1b2a210800','hex'));
  parser.feed(columns);
  parser.feed(Buffer.from('0a0a1d5630','hex'));
  const blocks = parser.finish();
  assert.deepEqual(blocks.map(b => b.type), ['image','line','cut']);
  const rows = Buffer.alloc(24);
  rows[0] = 128;
  rows[15] = 64;
  rows[23] = 1;
  assert.deepEqual(Buffer.from(blocks[0].data,'base64'), rows);
});

test('the viewer sends a real text receipt and LFC label over TCP and handles paper out', async (t) => {
  const { startEmulatorApp } = await import('./src/app.ts');
  const app = await startEmulatorApp({
    host: '127.0.0.1', client: '10.0.2.16', model: 'TM-L100', serial: 'TESTL10001',
    tcpPort: 0, udpPort: 0, httpPort: 0,
  });
  t.after(() => app.stop());
  const url = 'http://127.0.0.1:' + app.httpPort + '/api/';
  const print = (kind) => fetch(url + 'test/' + kind, { method: 'POST' });
  const jobs = async () => (await fetch(url + 'receipts')).json();
  const { sampleSource, tcpPort } = await (await fetch(url + 'printer')).json();
  assert.equal(sampleSource, 'Mac');
  assert.ok(tcpPort > 0);
  assert.deepEqual(await jobs(), []);
  assert.equal((await print('other')).status, 404);
  assert.deepEqual(await (await print('receipt')).json(), { ok: true });

  app.emulator.setState({ paper: 'empty' });
  const blocked = await print('label');
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json()).error, /paper empty/i);
  assert.equal((await jobs()).length, 1);
  app.emulator.setState({ paper: 'ok' });
  assert.deepEqual(await (await print('label')).json(), { ok: true });
  const results = await jobs();
  assert.equal(results.length, 2);
  const [label, receipt] = results;
  for (const job of results) {
    assert.deepEqual(job.warnings, []);
    assert.match(job.peer, /^127\.0\.0\.1:/);
    assert.equal(job.blocks.filter(b => b.type === 'cut').length, 1);
  }
  assert.equal(receipt.lfc, false);
  assert.ok(receipt.blocks.some(b => b.runs?.some(r => r.text.includes('RM 20.00') && r.bold)));
  assert.equal(label.lfc, true);
  assert.deepEqual(label.blocks.map(b => b.type), ['image', 'cut']);
  const image = label.blocks[0];
  assert.deepEqual([image.width, image.height], [416, 232]);
  const pixels = Buffer.from(image.data, 'base64');
  assert.equal(pixels.length, image.width * image.height / 8);
  assert.ok(pixels.includes(0) && pixels.includes(255));
  await fetch(url + 'receipts', { method: 'DELETE' });
  assert.deepEqual(await jobs(), []);
});

test('custom bitmaps traverse TCP exactly once with correct label status and all rows intact', async (t) => {
  const { startEmulatorApp } = await import('./src/app.ts');
  const app = await startEmulatorApp({
    host: '127.0.0.1', client: '10.0.2.16', model: 'TM-L100', serial: 'TESTL10001',
    tcpPort: 0, udpPort: 0, httpPort: 0,
  });
  t.after(() => app.stop());
  const url = 'http://127.0.0.1:' + app.httpPort + '/api/test/custom';
  const send = (kind, width, height, body, contentType = 'application/octet-stream') =>
    fetch(url + '?' + new URLSearchParams({ kind, width, height }), {
      method: 'POST', headers: { 'Content-Type': contentType }, body,
    });
  const jobs = app.emulator.receipts;
  for (const [kind, width, height] of [['receipt', 576, 4096], ['label', 416, 286], ['label', 280, 1]]) {
    const dots = Buffer.alloc(width / 8 * height);
    // Include status, cut and end-of-job bytes to exercise opaque binary content.
    dots.fill(Buffer.from('1004011d5642001d2848060030003130303300ff', 'hex'));
    const count = jobs.length;
    assert.deepEqual(await (await send(kind, width, height, dots)).json(), { ok: true });
    assert.equal(jobs.length, count + 1);
    const job = jobs[0];
    assert.equal(job.lfc, kind === 'label');
    assert.deepEqual(job.warnings, []);
    assert.deepEqual(job.blocks.map(b => b.type), ['image', 'cut']);
    assert.equal(job.blocks[0].width, width);
    assert.equal(job.blocks[0].height, height);
    assert.deepEqual(Buffer.from(job.blocks[0].data, 'base64'), dots);
  }

  const row = Buffer.alloc(35, 255);
  for (const args of [
    ['other', 280, 1, row], ['label', 320, 1, row], ['label', 280, 0, row],
    ['receipt', 280, 4097, row], ['receipt', 280, 1, row, 'text/plain'],
    ['receipt', 280, 1, Buffer.alloc(35)], ['label', 280, 2, row], ['label', 280, 1, Buffer.alloc(36)],
  ]) assert.equal((await send(...args)).status, 400);
  app.emulator.setState({ paper: 'empty' });
  assert.equal((await send('receipt', 280, 1, row)).status, 409);
  assert.equal(jobs.length, 3);
  app.emulator.setState({ paper: 'ok' });
  assert.equal((await send('receipt', 280, 1, row)).status, 200);
  assert.equal(jobs.length, 4);
});
