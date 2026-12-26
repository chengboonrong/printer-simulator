import { EventEmitter } from 'node:events';
import { isIPv4 } from 'node:net';
import { PrinterEmulator } from './emulator.ts';
import { createIdentity, formatMac } from './printer.ts';
import { sampleSender, type SampleSender } from './samples.ts';
import type { AppOptions } from './app.ts';

export interface Printer {
  id: string;
  name: string;
  emulator: PrinterEmulator;
  samples?: SampleSender;
  logs: string[];
  localIp?: string;
  wifiIp?: string;
}

export class PrinterConflict extends Error {}

interface PrinterEvents {
  event: [id: string, event: string, data: unknown];
  changed: [];
}

// One viewer owns the printer sessions. Each parser, status, job queue and
// sample sender belongs exclusively to the printer that accepted the bytes.
export class Printers extends EventEmitter<PrinterEvents> {
  private readonly items = new Map<string, Printer>();
  private readonly shared: Array<() => Promise<void>> = [];
  private pending: Promise<void> = Promise.resolve();
  private next = 1;
  private readonly options: AppOptions;
  readonly editable: boolean;

  constructor(options: AppOptions) {
    super();
    this.options = options;
    this.editable = options.host === '127.0.0.1' && !options.androidSerial;
  }

  get(id: string) { return this.items.get(id); }

  summary(p: Printer) {
    const {id, name, localIp, wifiIp, emulator} = p;
    return {id, name, localIp, wifiIp, tcpPort: emulator.tcpPort, state: emulator.state, jobs: emulator.receipts.length,
      lastJob: emulator.receipts[0]?.id, model: emulator.identity.model};
  }

  list() {
    return {editable: this.editable, sharing: !!this.shared.length,
      printers: Array.from(this.items.values(), p => this.summary(p))};
  }

  // The native pipe and local viewer can change the group concurrently.
  private change<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  async start() {
    return this.open('Counter', this.options);
  }

  private checkEdit() {
    if (!this.editable) throw new PrinterConflict('This launcher uses one Android printer.');
    if (this.shared.length) throw new PrinterConflict('Stop Wi-Fi sharing before changing printers.');
  }

  save(input: unknown, current?: Printer) {
    return this.change(async () => {
      this.checkEdit();
      if (!input || typeof input !== 'object' || !('name' in input) ||
          typeof input.name !== 'string' || Object.keys(input).some(k => k !== 'name' && (current || k !== 'localIp'))) {
        throw Error('Invalid printer settings.');
      }
      const name = input.name.trim();
      if (!name || name.length > 40 || /[\u0000-\u001f\u007f]/.test(name)) {
        throw Error('Use a printer name of 1 to 40 characters.');
      }
      for (const p of this.items.values()) {
        if (p !== current && p.name.toLowerCase() === name.toLowerCase()) {
          throw Error('Choose a different name for each printer.');
        }
      }
      if (current) {
        if (!this.items.has(current.id)) throw Error('Printer no longer exists.');
        current.name = name;
        this.emit('changed');
        return current;
      }
      if (this.items.size >= 12) throw new PrinterConflict('Remove a printer to add another. The limit is 12.');
      if ('localIp' in input) {
        const ip = input.localIp;
        if (typeof ip !== 'string' || !isIPv4(ip) || !ip.startsWith('127.0.0.') ||
            ['127.0.0.0','127.0.0.1','127.0.0.255'].includes(ip)) {
          throw Error('Choose a loopback IP from 127.0.0.2 to 127.0.0.254.');
        }
        try {
          return await this.open(name, {...this.options, host: ip, client: '127.0.0.1', tcpPort: 9100, udpPort: 3289});
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'EADDRNOTAVAIL') throw new PrinterConflict('Add this local IP to lo0 first, then retry.');
          if (code === 'EADDRINUSE') throw new PrinterConflict('This IP already has a printer. Choose another.');
          throw error;
        }
      }
      // A sample-only printer has a private transport, never a public alternate port.
      return this.open(name, {...this.options, tcpPort: 0, udpPort: 0});
    });
  }

  remove(printer: Printer) {
    return this.change(async () => {
      this.checkEdit();
      if (printer.id === '1') throw new PrinterConflict('Keep the primary printer or rename it.');
      this.items.delete(printer.id);
      await printer.emulator.stop();
      this.emit('changed');
    });
  }

  private async open(name: string, options: AppOptions) {
    const id = String(this.next++);
    const logs: string[] = [];
    const log = (message: string) => {
      const line = new Date().toISOString().slice(11, 23) + ' ' + message;
      logs.push(line);
      if (logs.length > 500) logs.shift();
      if (options.echo) console.log('[' + id + '] ' + line);
      this.emit('event', id, 'log', line);
    };
    const identity = createIdentity(options.model, id === '1' ? options.serial : 'SIM' + id.padStart(7, '0'));
    const emulator = new PrinterEmulator({...options, identity, log});
    await emulator.start();
    const samples = sampleSender(emulator, options.host, options.androidSerial);
    const entry: Printer = {id, name, emulator, samples, logs,
      localIp: options.host.startsWith('127.') && (id === '1' || options.tcpPort === 9100) ? options.host : undefined};
    this.items.set(id, entry);
    const send = (type: string, data: unknown) => {
      this.emit('event', id, type, data);
      this.emit('changed');
    };
    emulator.on('receipt', receipt => send('receipt', receipt));
    emulator.on('state', state => send('state', state));
    emulator.on('connection', c => this.emit('event', id, 'connection',
      {...c, connections: emulator.owners.connectionCount}));
    log('Emulating Epson ' + identity.model + ' (MAC ' + formatMac(identity.macAddress) + ')');
    this.emit('changed');
    return entry;
  }

  clear(printer: Printer) {
    printer.emulator.clear();
    this.emit('event', printer.id, 'cleared', {});
    this.emit('changed');
  }

  // Called by the native owner, never by the viewer's HTTP API.
  share(addresses: Record<string, string>, client: string) {
    return this.change(async () => {
      if (this.shared.length) throw Error('Stop sharing before changing devices.');
      const entries = [...this.items.values()];
      const hosts = entries.map(p => addresses[p.id]);
      if (hosts.some(ip => !ip) || new Set(hosts).size !== entries.length ||
          Object.keys(addresses).length !== entries.length) {
        throw Error('Choose a separate IP address for each printer.');
      }
      try {
        for (const p of entries) {
          const binding = await p.emulator.listen(addresses[p.id], client, 9100, 3289);
          this.shared.push(binding.close);
        }
      } catch (error) {
        await this.closeShared();
        throw error;
      }
      for (const p of entries) p.wifiIp = addresses[p.id];
      this.emit('changed');
    });
  }

  private async closeShared() {
    await Promise.all(this.shared.splice(0).map(close => close()));
    for (const p of this.items.values()) delete p.wifiIp;
    this.emit('changed');
  }

  unshare() { return this.change(() => this.closeShared()); }

  async stop() {
    await this.unshare();
    await Promise.all(Array.from(this.items.values(), p => p.emulator.stop()));
    this.items.clear();
  }
}
