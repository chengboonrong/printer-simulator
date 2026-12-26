import http from 'node:http';
import { MAX_ROWS, PRINT_WIDTHS, type CustomPrint, type PrintJob } from './samples.ts';
import { PrinterConflict, type Printers } from './printers.ts';
import { formatMac, parseStateUpdate } from './printer.ts';
import { UI_HTML } from './ui.ts';

export function createHttpServer(printers: Printers, port: number): Promise<http.Server> {
  const streams = new Map<http.ServerResponse, string>();
  const broadcast = (id: string | null, event: string, data: unknown) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const [res, selected] of streams) if (!id || selected === id) res.write(msg);
  };
  printers.on('event', broadcast);
  printers.on('changed', () => broadcast(null, 'printers', printers.list()));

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
    const current = printers.get(url.searchParams.get('printer') ?? '1');
    if (!current) return json(res, {error: 'Printer not found.'}, 404);
    if (url.pathname === '/api/printers') {
      const fail = (error: Error) => json(res, {error: error.message}, error instanceof PrinterConflict ? 409 : 400);
      if (method === 'GET') return json(res, printers.list());
      if (method === 'DELETE') {
        return printers.remove(current).then(() => json(res, {ok: true})).catch(fail);
      }
      if (method !== 'POST' && method !== 'PATCH') return json(res, {error: 'Unknown operation.'}, 405);
      return readBody(req, 1024).then(bytes => JSON.parse(bytes.toString('utf8')))
        .then(body => printers.save(body, method === 'PATCH' ? current : undefined))
        .then(entry => json(res, printers.summary(entry), method === 'POST' ? 201 : 200))
        .catch(fail);
    }
    const {emulator, samples} = current;
    if (method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(UI_HTML);
    } else if (method === 'POST' && samples &&
               ['/api/test/receipt', '/api/test/label', '/api/test/custom'].includes(url.pathname)) {
      const sender = samples;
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
        ...printers.summary(current),
        target: emulator.target,
        sampleSource: samples?.source ?? null,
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
      json(res, current.logs);
    } else if (method === 'GET' && url.pathname === '/api/receipts') {
      json(res, emulator.receipts);
    } else if (method === 'GET' && url.pathname === '/api/receipts/last') {
      const last = emulator.receipts[0];
      if (last) json(res, last);
      else json(res, null, 404);
    } else if (method === 'DELETE' && url.pathname === '/api/receipts') {
      printers.clear(current);
      json(res, { ok: true });
    } else if (method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      streams.set(res, current.id);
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
