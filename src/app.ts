import type http from 'node:http';
import type { PrinterEmulator } from './emulator.ts';
import { createHttpServer } from './http-server.ts';
import { Printers } from './printers.ts';

export interface AppOptions {
  model: string;
  serial: string;
  tcpPort: number;
  udpPort?: number;
  androidSerial?: string;
  /** 0 picks a free port. */
  httpPort: number;
  /** Use any free port when `httpPort` is taken (the print ports stay fixed). */
  httpPortFallback?: boolean;
  host: string;
  client: string;
  verbose?: boolean;
  /** Also print log lines to stdout. */
  echo?: boolean;
}

export interface RunningApp {
  printers: Printers;
  emulator: PrinterEmulator;
  /** Port the viewer actually listens on. */
  httpPort: number;
  logs: string[];
  stop(): Promise<void>;
}

/** Starts the emulator and its HTTP viewer; shared by the CLI and the desktop app. */
export async function startEmulatorApp(options: AppOptions): Promise<RunningApp> {
  const printers = new Printers(options);
  const {emulator, logs} = await printers.start();
  let server: http.Server;
  try {
    server = await createHttpServer(printers, options.httpPort).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EADDRINUSE' || !options.httpPortFallback) throw e;
      if (options.echo) console.log(`[http] port ${options.httpPort} is in use, picking a free one`);
      return createHttpServer(printers, 0);
    });
  } catch (e) {
    await printers.stop();
    throw e;
  }
  const address = server.address();
  const httpPort = typeof address === 'object' && address ? address.port : options.httpPort;
  return {
    printers, emulator,
    httpPort,
    logs,
    stop: async () => {
      server.closeAllConnections();
      await Promise.all([printers.stop(), new Promise<void>((r) => server.close(() => r()))]);
    },
  };
}
