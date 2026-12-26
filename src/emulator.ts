import dgram from 'node:dgram';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { ENPC_PORT, describe, parseHeader, reply as enpcReply } from './enpc.ts';
import { EscPosParser, type Block } from './escpos-parser.ts';
import { gatewayGuess, interfaceFor } from './network.ts';
import {
  DEFAULT_STATE,
  PortOwners,
  ipv4ToInt,
  printBlocker,
  type PrinterIdentity,
  type PrinterState,
} from './printer.ts';
import { asbStatus, respond } from './query-responder.ts';

export interface EmulatorOptions {
  identity: PrinterIdentity;
  tcpPort: number;
  udpPort?: number;
  /** Bind only to the selected Mac address, normally loopback. */
  host: string;
  /** Android's address, used for port ownership or to limit LAN clients. */
  client: string;
  /** Emit a job when the client goes quiet for this long without ending it. */
  idleFlushMs?: number;
  verbose?: boolean;
  log?: (message: string) => void;
}

export interface Receipt {
  id: string;
  receivedAt: string;
  peer: string;
  bytes: number;
  blocks: Block[];
  warnings: string[];
  lfc: boolean;
}

export interface EmulatorEvents {
  receipt: [Receipt];
  connection: [{ peer: string; connected: boolean }];
  state: [PrinterState];
}

interface Connection {
  socket: net.Socket;
  peer: string;
  asb: boolean;
}

const MAX_RECEIPTS = 100;

export class PrinterEmulator extends EventEmitter<EmulatorEvents> {
  readonly receipts: Receipt[] = [];
  readonly owners = new PortOwners();
  private currentState: PrinterState = { ...DEFAULT_STATE };
  private readonly connections = new Set<Connection>();
  private readonly bindings = new Set<() => Promise<void>>();
  private main?: { tcpPort: number; udpPort: number };
  private readonly opts: Required<EmulatorOptions>;

  constructor(options: EmulatorOptions) {
    super();
    this.opts = {
      udpPort: ENPC_PORT,
      idleFlushMs: 2000,
      verbose: false,
      log: (m) => console.log(m),
      ...options,
    };
  }

  get identity(): PrinterIdentity {
    return this.opts.identity;
  }

  get target(): string {
    return this.opts.host === '127.0.0.1' ? '10.0.2.2' : this.opts.host;
  }

  get tcpPort(): number {
    return this.main?.tcpPort ?? this.opts.tcpPort;
  }

  get udpPort(): number {
    return this.main?.udpPort ?? this.opts.udpPort;
  }

  async start(): Promise<void> {
    const { host, client, tcpPort, udpPort } = this.opts;
    this.main = await this.listen(host, host === '127.0.0.1' ? host : client, tcpPort, udpPort);
  }

  // The desktop app can add a second, IP-restricted interface. Both interfaces
  // use the same printer, so changing Wi-Fi never resets state or job history.
  async listen(host: string, client: string, tcpPort = 9100, udpPort = ENPC_PORT) {
    if (!net.isIPv4(host) || !net.isIPv4(client) || host === '0.0.0.0') throw new Error('Specify a local address and a client IPv4 address.');
    const udp = await this.startUdp(host, client, udpPort);
    try {
      const tcp = await this.startTcp(host, client, tcpPort);
      const bound = tcp.address();
      const port = bound && typeof bound !== 'string' ? bound.port : tcpPort;
      const close = async () => {
        if (!this.bindings.delete(close)) return;
        const stopped = new Promise<void>(resolve => tcp.close(() => resolve()));
        udp.close();
        for (const c of this.connections) {
          if (c.socket.localAddress === host && c.socket.localPort === port) c.socket.destroy();
        }
        await stopped;
      };
      this.bindings.add(close);
      this.log(`[tcp] printer listening on ${host}:${port}`);
      return { tcpPort: port, udpPort: udp.address().port, close };
    } catch (error) {
      udp.close();
      throw error;
    }
  }

  async stop(): Promise<void> {
    await Promise.all([...this.bindings].map(close => close()));
    this.main = undefined;
  }

  clear(): void {
    this.receipts.length = 0;
  }

  get state(): PrinterState {
    return { ...this.currentState };
  }

  /**
   * Changes the simulated hardware state. Clients with Automatic Status Back enabled
   * get the new status pushed, as a real printer does when its cover or paper changes.
   */
  setState(update: Partial<PrinterState>): PrinterState {
    const previous = this.currentState;
    const next = { ...previous, ...update };
    this.currentState = next;
    const changed = (Object.keys(next) as (keyof PrinterState)[]).filter((k) => next[k] !== previous[k]);
    if (changed.length === 0) return this.state;
    this.log(`[state] ${changed.map((k) => `${k}=${next[k]}`).join(', ')}`);
    if (!next.connected) {
      for (const c of this.connections) c.socket.destroy();
    } else {
      const asb = Buffer.from(asbStatus(next));
      for (const c of this.connections) {
        if (!c.asb) continue;
        this.debug(`[tcp] ${c.peer} ← ${hex(asb)} (ASB)`);
        c.socket.write(asb);
      }
    }
    this.emit('state', this.state);
    return this.state;
  }

  private log(message: string): void {
    this.opts.log(message);
  }

  private debug(message: string): void {
    if (this.opts.verbose) this.opts.log(message);
  }

  private accepts(host: string, client: string, source?: string): boolean {
    // A local POS may use the destination alias as its own source address.
    // Only the dedicated loopback listener allows this, never a Wi-Fi binding.
    return source === client || (host === this.opts.host && host.startsWith('127.') &&
      client === '127.0.0.1' && source === host);
  }

  private async startUdp(host: string, client: string, port: number): Promise<dgram.Socket> {
    const socket = await this.bindUdp(host, port);
    const local = host.startsWith('127.');
    const iface = interfaceFor(client, host);
    socket.on('message', (msg, rinfo) => {
      if (!this.accepts(host, client, rinfo.address)) return;
      const header = parseHeader(msg);
      if (!header) return;
      if (!this.currentState.connected) {
        this.debug(`[enpc] ${rinfo.address}:${rinfo.port} → ${describe(header)} ignored (printer disconnected)`);
        return;
      }
      const reply = enpcReply(msg, {
        identity: this.opts.identity,
        portOwner: this.reportedOwner(),
        network: {
          address: ipv4ToInt(iface.address),
          mask: ipv4ToInt(iface.netmask),
          gateway: ipv4ToInt(local ? '0.0.0.0' : gatewayGuess(iface)),
        },
      });
      this.debug(`[enpc] ${rinfo.address}:${rinfo.port} → ${describe(header)} (${msg.length}B)`
        + (reply ? ` ← ${reply.length}B result=0x${reply.readUInt16BE(10).toString(16)} via ${local ? 'loopback' : 'lan'}` : '')
        + (header.func === 0x17 ? ` owner=${[...reply!.subarray(14, 18)].join('.')}` : ''));
      if (reply) socket.send(reply, rinfo.port, rinfo.address);
    });
    this.log(`[enpc] discovery listening on UDP ${socket.address().port}`);
    return socket;
  }

  /**
   * The SDK accepts the connection only if the owner equals one of its own
   * (non-loopback) interface addresses. The Android emulator reaches the Mac
   * through NAT, so report the guest address while it holds the print port.
   */
  private reportedOwner(): number {
    const owner = this.owners.owner;
    if (owner >>> 24 !== 127) return owner;
    return ipv4ToInt(this.opts.client);
  }

  private bindUdp(address: string, port: number): Promise<dgram.Socket> {
    const socket = dgram.createSocket('udp4');
    return new Promise((resolve, reject) => {
      const failed = (error: Error) => {
        socket.close();
        reject(error);
      };
      socket.once('error', failed);
      socket.bind(port, address, () => {
        socket.off('error', failed);
        socket.on('error', (e) => this.log(`[enpc] error: ${e.message}`));
        resolve(socket);
      });
    });
  }

  private startTcp(host: string, client: string, port: number): Promise<net.Server> {
    const server = net.createServer((socket) => {
      if (!this.accepts(host, client, socket.remoteAddress)) socket.destroy();
      else this.handleConnection(socket);
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve(server);
      });
    });
  }

  private handleConnection(socket: net.Socket): void {
    let lfc = false;
    const peer = `${socket.remoteAddress?.replace('::ffff:', '')}:${socket.remotePort}`;
    if (!this.currentState.connected) {
      this.log(`[tcp] refused ${peer} (printer disconnected)`);
      socket.destroy();
      return;
    }
    const connection: Connection = { socket, peer, asb: false };
    this.connections.add(connection);
    const ownerId = this.owners.connected(ipv4ToInt(socket.remoteAddress ?? ''));
    this.log(`[tcp] connected ${peer}`);
    this.emit('connection', { peer, connected: true });

    let pending: Buffer = Buffer.alloc(0);
    let parser = new EscPosParser();
    let jobBytes = 0;
    let idleTimer: NodeJS.Timeout | undefined;

    const discardJob = () => {
      clearTimeout(idleTimer);
      if (parser.hasContent) parser = new EscPosParser();
      jobBytes = 0;
    };

    const finishJob = (reason: string) => {
      if (printBlocker(this.currentState)) return discardJob();
      clearTimeout(idleTimer);
      const blocks = parser.finish();
      if (blocks.length === 0) return;
      const receipt: Receipt = {
        id: randomUUID(),
        receivedAt: new Date().toISOString(),
        peer,
        bytes: jobBytes,
        lfc,
        blocks,
        warnings: parser.warnings,
      };
      parser = new EscPosParser();
      jobBytes = 0;
      this.receipts.unshift(receipt);
      if (this.receipts.length > MAX_RECEIPTS) this.receipts.pop();
      this.log(`[tcp] ${lfc ? "label" : "job"} ${receipt.id.slice(0, 8)} from ${peer}: ${blocks.length} blocks, ${receipt.bytes}B (${reason})`
        + (receipt.warnings.length ? `, warnings: ${receipt.warnings.join('; ')}` : ''));
      this.emit('receipt', receipt);
    };

    socket.on('data', (chunk) => {
      this.debug(`[tcp] ${peer} → ${chunk.length}B ${hex(chunk)}`);
      const state = this.currentState;
      const result = respond(pending.length ? Buffer.concat([pending, chunk]) : chunk, this.opts.identity, state);
      pending = result.pending;
      if (result.lfc) lfc = true;
      if (result.asbEnabled !== undefined) connection.asb = result.asbEnabled;
      for (const r of result.replies) {
        this.debug(`[tcp] ${peer} ← ${hex(r)}`);
        socket.write(r);
      }
      // A printer that can't print drops the job and never echoes its GS ( H process ID;
      // the SDK reports the error from the status it was sent.
      const blocker = printBlocker(state);
      if (blocker) {
        discardJob();
        if (result.jobEnded) this.log(`[tcp] job from ${peer} not printed: ${blocker}`);
        return;
      }
      if (result.content.length) {
        jobBytes += result.content.length;
        parser.feed(result.content);
      }
      // The SDK ends every sendData() with GS ( H and waits for its echo (37 22 …).
      if (result.jobEnded) {
        finishJob('job end');
      } else if (parser.hasContent) {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => finishJob('idle'), this.opts.idleFlushMs);
      }
    });
    socket.on('close', () => {
      this.connections.delete(connection);
      finishJob('disconnect');
      this.owners.disconnected(ownerId);
      this.log(`[tcp] disconnected ${peer}`);
      this.emit('connection', { peer, connected: false });
    });
    socket.on('error', (e) => this.debug(`[tcp] ${peer} error: ${e.message}`));
  }
}

function hex(buf: Buffer, max = 96): string {
  const shown = buf.subarray(0, max).toString('hex').replace(/(..)/g, '$1 ').trim();
  return buf.length > max ? `${shown} …(+${buf.length - max}B)` : shown;
}
