import os from 'node:os';
import { isIPv4 } from 'node:net';
import { ipv4ToInt } from './printer.ts';

export interface LocalInterface {
  name: string;
  address: string;
  netmask: string;
}

export function listIPv4Interfaces(): LocalInterface[] {
  const result: LocalInterface[] = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4') result.push({ name, address: a.address, netmask: a.netmask });
    }
  }
  return result;
}

// A /32 alias inherits the main interface's LAN for peer validation.
export function canShare(host: string, client: string, addresses: Record<string, string>,
                         networks = listIPv4Interfaces()): boolean {
  const privateIP = (ip: string) => isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const route = networks.find(i => i.address === host && /^en\d+$/.test(i.name));
  if (!route || !privateIP(host) || networks.some(i => i.address === client)) return false;
  const mask = ipv4ToInt(route.netmask);
  function onLink(ip: string) {
    if (!privateIP(ip)) return false;
    const addr = ipv4ToInt(ip);
    const id = addr & ~mask;
    return mask !== 0 && ((ipv4ToInt(host) ^ addr) & mask) === 0 && id !== 0 && id !== ~mask;
  }
  return onLink(client) && Object.values(addresses).every(ip =>
    onLink(ip) && networks.some(i => i.name === route.name && i.address === ip));
}

/**
 * Picks the local interface the printer should claim to live on when answering
 * `remote`: the interface whose subnet contains it, else the first non-internal one.
 * A client on this machine (e.g. the iOS Simulator) sends from one of our own
 * addresses, which then matches exactly.
 */
export function interfaceFor(remote: string, preferred?: string): LocalInterface {
  const all = listIPv4Interfaces();
  if (preferred) {
    const match = all.find((i) => i.address === preferred);
    return match ?? { name: 'configured', address: preferred, netmask: '255.255.255.0' };
  }
  const r = ipv4ToInt(remote);
  if (remote.replace('::ffff:', '').startsWith('127.')) {
    return { name: 'lo0', address: '127.0.0.1', netmask: '255.0.0.0' };
  }
  const sameSubnet = all.find((i) => {
    const mask = ipv4ToInt(i.netmask);
    return (ipv4ToInt(i.address) & mask) === (r & mask) && !i.address.startsWith('127.');
  });
  return sameSubnet
    ?? all.find((i) => !i.address.startsWith('127.'))
    ?? { name: 'lo0', address: '127.0.0.1', netmask: '255.0.0.0' };
}

export function gatewayGuess(iface: LocalInterface): string {
  const mask = ipv4ToInt(iface.netmask);
  const net = (ipv4ToInt(iface.address) & mask) >>> 0;
  const gw = (net + 1) >>> 0;
  return [gw >>> 24, (gw >>> 16) & 0xff, (gw >>> 8) & 0xff, gw & 0xff].join('.');
}

/** True for loopback and for any address assigned to this machine. */
export function isLocalAddress(address: string): boolean {
  const a = address.replace('::ffff:', '');
  return a.startsWith('127.') || listIPv4Interfaces().some((i) => i.address === a);
}
