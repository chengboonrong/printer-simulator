import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { printBlocker } from './printer.ts';
import type { PrinterEmulator } from './emulator.ts';

type Sample = 'receipt' | 'label';
export const PRINT_WIDTHS = { 40: 280, 58: 416, 80: 576 };
export const MAX_ROWS = 4096;
export interface CustomPrint {
  kind: Sample;
  width: number;
  dots: Buffer;
}

export type PrintJob = Sample | CustomPrint;

export interface SampleSender {
  source: 'Mac' | 'Android';
  print: (sample: PrintJob) => Promise<void>;
}

// Use the same status, stored graphics and cut sequence as the sample jobs.
// Only packed pixels come from the browser. The sender owns all commands.
function customStream({ kind, width, dots }: CustomPrint): Buffer {
  const graphic = Buffer.from('1d384c0000000030703001013100000000', 'hex'); // GS 8 L, function 112
  graphic.writeUInt32LE(10 + dots.length, 3);
  graphic.writeUInt16LE(width, 13);
  graphic.writeUInt16LE(dots.length / (width / 8), 15);
  return Buffer.concat([
    Buffer.from('1b40', 'hex'),
    Buffer.from(kind === 'label' ? '10141400000108' : '100401', 'hex'),
    graphic, dots,
    Buffer.from('1d284c02003032', 'hex'), // Print stored raster
    Buffer.from('1d564200', 'hex'), // Cut
    Buffer.from('1d28480600300031303033', 'hex'), // Request acknowledgement 1003
  ]);
}

// The test stream goes through the print socket, exactly like an external print client.
function fromMac(host: string, port: number, data: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port, localAddress: '127.0.0.1' });
    const chunks: Buffer[] = [];
    socket.setTimeout(4000, () => socket.destroy(new Error('Printer timeout')));
    socket.on('error', reject);
    socket.on('data', b => chunks.push(b));
    socket.on('end', () => resolve(Buffer.concat(chunks)));
    socket.on('connect', () => socket.end(data));
  });
}

function fromAndroid(serial: string, address: string, port: number, data: Buffer): Promise<Buffer> {
  // ADB carries stdin over USB. Android's own network stack opens the Wi-Fi socket.
  const args = ['-s', serial, 'shell', '-T', 'toybox', 'nc', '-w', '4', '-W', '5', '-q', '1', address, String(port)];
  return new Promise((resolve, reject) => {
    const child = execFile('adb', args, { encoding: 'buffer', timeout: 11000 }, (error, stdout) => {
      if (error) reject(new Error('Check USB authorization, Wi-Fi and the tablet’s built-in nc command.'));
      else resolve(stdout);
    });
    child.stdin!.on('error', reject);
    child.stdin!.end(data);
  });
}

export function sampleSender(emulator: PrinterEmulator, host: string, serial?: string): SampleSender | undefined {
  // An IP-only session is for a separate client. Never substitute a local print.
  if (!serial && !host.startsWith('127.')) return;
  let busy = false;
  return {
    source: serial ? 'Android' : 'Mac',
    async print(sample) {
      const state = emulator.state;
      const reason = state.connected ? printBlocker(state) : 'disconnected';
      if (reason) throw new Error('Printer is ' + reason + '. Check printer settings.');
      if (busy) throw new Error('Wait for the current test to finish.');
      busy = true;
      try {
        const data = typeof sample === 'string'
          ? await readFile(new URL('../samples/' + sample + '.bin', import.meta.url))
          : customStream(sample);
        const reply = serial
          ? await fromAndroid(serial, emulator.target, emulator.tcpPort, data)
          : await fromMac(host, emulator.tcpPort, data);
        const echo = Buffer.from([0x37, 0x22, ...data.subarray(-4), 0]);
        if (!reply.subarray(-echo.length).equals(echo)) {
          throw new Error('No matching acknowledgement. Check the job list before sending again.');
        }
      } finally {
        busy = false;
      }
    },
  };
}
