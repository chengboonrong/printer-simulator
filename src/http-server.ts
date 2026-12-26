import http from 'node:http';
import { MAX_ROWS, PRINT_WIDTHS, type CustomPrint, type PrintJob, type SampleSender } from './samples.ts';
import type { PrinterEmulator, Receipt } from './emulator.ts';
import { formatMac, parseStateUpdate } from './printer.ts';
import { UI_HTML } from './ui.ts';

export interface HttpServerOptions {
  samples?: SampleSender;
  /** Recent log lines, served by /api/logs. */
  logs: string[];
  /** Registers a callback for new log lines, pushed to viewers as `log` events. */
  onLog: (listener: (line: string) => void) => void;
}

export function createHttpServer(emulator: PrinterEmulator, port: number, opts: HttpServerOptions): Promise<http.Server> {
  const streams = new Set<http.ServerResponse>();
  const broadcast = (event: string, data: unknown) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of streams) res.write(msg);
  };
  emulator.on('receipt', (r: Receipt) => broadcast('receipt', r));
  emulator.on('connection', (c) => broadcast('connection', { ...c, connections: emulator.owners.connectionCount }));
  emulator.on('state', (state) => broadcast('state', state));
  opts.onLog((line) => broadcast('log', line));

  const json = (res: http.ServerResponse, data: unknown, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };

  const server = http.createServer((req, res) => {
    // The viewer and its in-memory jobs are local to this Mac.
    const host = req.headers.host ?? '';
    if (!/^(localhost|127\.0\.0\.1):[0-9]+$/.test(host) ||
        (req.headers.origin && req.headers.origin !== 'http://' + host)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const url = URL.parse(req.url ?? '/', 'http://localhost');
    if (!url) { res.writeHead(400); res.end(); return; }
    const method = req.method ?? 'GET';
    if (method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(UI_HTML);
    } else if (method === 'POST' && opts.samples &&
               ['/api/test/receipt', '/api/test/label', '/api/test/custom'].includes(url.pathname)) {
      const sender = opts.samples;
      const print = (job: PrintJob) => sender.print(job)
        .then(() => json(res, { ok: true }))
        .catch((e) => json(res, { error: e.message }, 409));
      if (url.pathname === '/api/test/custom') {
        readCustom(req, url).then(print, e => json(res, { error: e.message }, 400));
      } else {
        print(url.pathname === '/api/test/label' ? 'label' : 'receipt');
      }
    } else if (url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
    } else if (method === 'GET' && url.pathname === '/api/printer') {
      const id = emulator.identity;
      json(res, {
        model: id.model,
        target: emulator.target,
        sampleSource: opts.samples?.source ?? null,
        tcpPort: emulator.tcpPort,
        udpPort: emulator.udpPort,
        serialNumber: id.serialNumber,
        macAddress: formatMac(id.macAddress),
        connections: emulator.owners.connectionCount,
        state: emulator.state,
      });
    } else if (method === 'GET' && url.pathname === '/api/printer/state') {
      json(res, emulator.state);
    } else if ((method === 'PATCH' || method === 'PUT') && url.pathname === '/api/printer/state') {
      readBody(req, 64 * 1024).then(bytes => JSON.parse(bytes.toString('utf8')))
        .then((body) => {
          const update = parseStateUpdate(body);
          if (typeof update === 'string') json(res, { error: update }, 400);
          else json(res, emulator.setState(update));
        })
        .catch(() => json(res, { error: 'Invalid JSON body' }, 400));
    } else if (method === 'GET' && url.pathname === '/api/logs') {
      json(res, opts.logs);
    } else if (method === 'GET' && url.pathname === '/api/receipts') {
      json(res, emulator.receipts);
    } else if (method === 'GET' && url.pathname === '/api/receipts/last') {
      const last = emulator.receipts[0];
      if (last) json(res, last);
      else json(res, null, 404);
    } else if (method === 'DELETE' && url.pathname === '/api/receipts') {
      emulator.clear();
      broadcast('cleared', {});
      json(res, { ok: true });
    } else if (method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      streams.add(res);
      req.on('close', () => streams.delete(res));
    } else {
      json(res, { error: 'Not found' }, 404);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

async function readCustom(req: http.IncomingMessage, url: URL): Promise<CustomPrint> {
  const kind = url.searchParams.get('kind');
  const width = Number(url.searchParams.get('width'));
  const height = Number(url.searchParams.get('height'));
  if (req.headers['content-type'] !== 'application/octet-stream' ||
      (kind !== 'receipt' && kind !== 'label') || !Object.values(PRINT_WIDTHS).includes(width) ||
      !Number.isInteger(height) || height < 1 || height > MAX_ROWS) {
    throw new Error('Invalid custom print settings.');
  }
  const size = (width / 8) * height;
  const dots = await readBody(req, size);
  if (dots.length !== size || !dots.some(byte => byte)) throw new Error('Incomplete or blank print.');
  return { kind, width, dots };
}

async function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  if (Number(req.headers['content-length']) > limit) throw new Error('Body too large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error('Body too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}
