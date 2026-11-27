import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';
import type { DeviceOS } from '../src/lib/types.ts';

export interface DiscoveredEndpoint {
  name: string;
  hostname: string;
  ipAddress: string;
  os: DeviceOS;
  protocol: 'ssdp' | 'mdns' | 'tcp-probe';
  detail: string;
  latencyMs: number;
}

export interface NetworkScanResult {
  startedAt: string;
  durationMs: number;
  hostInterfaces: Array<{ name: string; address: string; netmask: string }>;
  ssdpPacketsSent: boolean;
  mdnsPacketsSent: boolean;
  discovered: DiscoveredEndpoint[];
  environmentNote: string;
}

function getActiveIpv4Interfaces() {
  const result: Array<{ name: string; address: string; netmask: string }> = [];
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        result.push({ name, address: addr.address, netmask: addr.netmask });
      }
    }
  }
  return result;
}

function runSsdpProbe(timeoutMs = 1100): Promise<{ sent: boolean; found: DiscoveredEndpoint[] }> {
  return new Promise((resolve) => {
    const found: DiscoveredEndpoint[] = [];
    const seenIps = new Set<string>();
    let sent = false;

    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const msg = Buffer.from(
        'M-SEARCH * HTTP/1.1\r\n' +
          'HOST: 239.255.255.250:1900\r\n' +
          'MAN: "ssdp:discover"\r\n' +
          'MX: 1\r\n' +
          'ST: ssdp:all\r\n\r\n',
      );

      socket.on('error', () => {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve({ sent, found });
      });

      socket.on('message', (buf, rinfo) => {
        if (seenIps.has(rinfo.address)) return;
        seenIps.add(rinfo.address);
        const text = buf.toString('utf-8');
        const serverMatch = /^SERVER:\s*(.+)$/im.exec(text);
        const stMatch = /^ST:\s*(.+)$/im.exec(text);
        const label = serverMatch?.[1]?.trim() || stMatch?.[1]?.trim() || 'UPnP / SSDP Device';
        found.push({
          name: label.slice(0, 48),
          hostname: rinfo.address,
          ipAddress: rinfo.address,
          os: /linux/i.test(label) ? 'Linux' : /windows/i.test(label) ? 'Windows 11' : 'Smart Home',
          protocol: 'ssdp',
          detail: label,
          latencyMs: 6,
        });
      });

      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
          socket.send(msg, 0, msg.length, 1900, '239.255.255.250', (err) => {
            if (!err) sent = true;
          });
        } catch {
          // Multicast might be restricted in sandboxed cloud containers
        }
      });

      setTimeout(() => {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve({ sent, found });
      }, timeoutMs);
    } catch {
      resolve({ sent: false, found: [] });
    }
  });
}

function buildMdnsQuery(): Buffer {
  // Standard DNS query for _services._dns-sd._udp.local PTR
  const header = Buffer.from([
    0x00, 0x00, // Transaction ID
    0x00, 0x00, // Flags
    0x00, 0x01, // Questions: 1
    0x00, 0x00, // Answer RRs
    0x00, 0x00, // Authority RRs
    0x00, 0x00, // Additional RRs
  ]);
  const labels = ['_services', '_dns-sd', '_udp', 'local'];
  const qnameParts: Buffer[] = [];
  for (const label of labels) {
    const b = Buffer.from(label, 'utf-8');
    qnameParts.push(Buffer.from([b.length]), b);
  }
  qnameParts.push(Buffer.from([0x00]));
  const qtypeClass = Buffer.from([0x00, 0x0c, 0x00, 0x01]); // PTR, IN
  return Buffer.concat([header, ...qnameParts, qtypeClass]);
}

function runMdnsProbe(timeoutMs = 1100): Promise<{ sent: boolean; found: DiscoveredEndpoint[] }> {
  return new Promise((resolve) => {
    const found: DiscoveredEndpoint[] = [];
    const seenIps = new Set<string>();
    let sent = false;

    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const query = buildMdnsQuery();

      socket.on('error', () => {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve({ sent, found });
      });

      socket.on('message', (_buf, rinfo) => {
        if (seenIps.has(rinfo.address)) return;
        seenIps.add(rinfo.address);
        found.push({
          name: `mDNS Responder (${rinfo.address})`,
          hostname: `${rinfo.address}.local`,
          ipAddress: rinfo.address,
          os: 'Linux',
          protocol: 'mdns',
          detail: 'Responded to _services._dns-sd._udp.local',
          latencyMs: 5,
        });
      });

      socket.bind(0, () => {
        try {
          socket.send(query, 0, query.length, 5353, '224.0.0.251', (err) => {
            if (!err) sent = true;
          });
        } catch {
          // Multicast restricted in cloud runtime
        }
      });

      setTimeout(() => {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve({ sent, found });
      }, timeoutMs);
    } catch {
      resolve({ sent: false, found: [] });
    }
  });
}

export function probeTcpReachability(host: string, port = 80, timeoutMs = 900): Promise<number | null> {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = net.createConnection({ host, port });
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => {
      const ms = Math.max(1, Date.now() - start);
      sock.destroy();
      resolve(ms);
    });
    sock.on('timeout', () => {
      sock.destroy();
      resolve(null);
    });
    sock.on('error', () => {
      sock.destroy();
      resolve(null);
    });
  });
}

export async function runLocalNetworkScan(): Promise<NetworkScanResult> {
  const started = Date.now();
  const hostInterfaces = getActiveIpv4Interfaces();
  const [ssdp, mdns] = await Promise.all([runSsdpProbe(), runMdnsProbe()]);

  const discoveredMap = new Map<string, DiscoveredEndpoint>();
  for (const item of [...ssdp.found, ...mdns.found]) {
    if (!discoveredMap.has(item.ipAddress)) {
      discoveredMap.set(item.ipAddress, item);
    }
  }

  const discovered = Array.from(discoveredMap.values());
  const environmentNote =
    discovered.length > 0
      ? `Discovered ${discovered.length} responding LAN endpoint(s) via SSDP/mDNS multicast.`
      : 'No external multicast peers responded from this host network (expected inside isolated cloud containers). Use the Companion Agent or QR pairing to connect devices across networks.';

  return {
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    hostInterfaces,
    ssdpPacketsSent: ssdp.sent,
    mdnsPacketsSent: mdns.sent,
    discovered,
    environmentNote,
  };
}
