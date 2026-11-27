export function buildCompanionAgentScript(wsUrl: string, enrollmentToken: string): string {
  return `#!/usr/bin/env node
/**
 * Connexis Lightweight Companion Agent (Windows / macOS / Linux)
 * Requires Node.js 20+ (uses built-in WebSocket on Node 22+ or global WebSocket).
 * Usage:
 *   node connexis-agent.mjs
 *   node connexis-agent.mjs --shared-dir=./MySharedFolder
 */
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const HUB_WS_URL = ${JSON.stringify(wsUrl)};
const ENROLLMENT_TOKEN = ${JSON.stringify(enrollmentToken)};
const ALLOW_POWER = process.argv.includes('--allow-power');
const sharedArg = process.argv.find((a) => a.startsWith('--shared-dir='));
const SHARED_DIR = sharedArg ? path.resolve(sharedArg.split('=')[1]) : null;

function getLocalIp() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.family === 'IPv4' && !addr.internal) return addr.address;
    }
  }
  return '127.0.0.1';
}

function getPlatformName() {
  const p = os.platform();
  if (p === 'win32') return 'Windows 11';
  if (p === 'darwin') return 'macOS';
  return 'Linux';
}

function sampleCpuPercent() {
  const loads = os.loadavg();
  const cores = Math.max(1, os.cpus().length);
  return Math.min(100, Math.round((loads[0] / cores) * 100));
}

function sampleMemoryPercent() {
  const total = os.totalmem();
  const free = os.freemem();
  return Math.round(((total - free) / total) * 100);
}

function sampleLocalPorts(localIp) {
  const ports = [];
  if (os.platform() !== 'linux') return ports;
  try {
    const raw = fs.readFileSync('/proc/net/tcp', 'utf-8');
    const lines = raw.split('\n').slice(1);
    for (const line of lines) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 4) continue;
      const [, lHex, rHex, stHex] = cols;
      const lParts = lHex.split(':');
      const rParts = rHex.split(':');
      const lPort = parseInt(lParts[1] || '0', 16);
      const rPort = parseInt(rParts[1] || '0', 16);
      const state = stHex === '0A' ? 'LISTEN' : stHex === '01' ? 'ESTABLISHED' : 'OTHER';
      if (state === 'OTHER') continue;
      ports.push({
        id: 'cmp-' + os.hostname() + '-' + lPort + '-' + ports.length,
        protocol: 'TCP',
        localAddress: localIp,
        localPort: lPort,
        remoteAddress: rPort === 0 ? '0.0.0.0' : '192.168.1.1',
        remotePort: rPort,
        state,
        deviceId: deviceId || os.hostname(),
        deviceName: os.hostname(),
        interfaceType: 'ethernet',
        serviceLabel: 'Agent Socket :' + lPort,
        riskLevel: [22, 23, 445, 3389, 4444].includes(lPort) ? 'elevated' : 'safe',
        source: 'companion',
      });
      if (ports.length >= 12) break;
    }
  } catch {
    // Ignore if /proc/net/tcp is unavailable
  }
  return ports;
}

if (typeof WebSocket === 'undefined') {
  console.error('Node.js 22+ is required for built-in WebSocket support.');
  process.exit(1);
}

let deviceId = null;
console.log(\`Connecting to Connexis Hub at \${HUB_WS_URL} ...\`);
const ws = new WebSocket(HUB_WS_URL);

ws.addEventListener('open', () => {
  ws.send(JSON.stringify({
    type: 'agent:hello',
    token: ENROLLMENT_TOKEN,
    name: os.hostname(),
    hostname: os.hostname(),
    os: getPlatformName(),
    ipAddress: getLocalIp(),
    cpuUsage: sampleCpuPercent(),
    memoryUsage: sampleMemoryPercent(),
  }));
});

ws.addEventListener('message', (event) => {
  try {
    const msg = JSON.parse(String(event.data));
    if (msg.type === 'agent:registered') {
      deviceId = msg.deviceId;
      console.log(\`Registered with Connexis Hub as \${deviceId}.\`);
      setInterval(() => {
        if (ws.readyState === WebSocket.OPEN && deviceId) {
          const ip = getLocalIp();
          ws.send(JSON.stringify({
            type: 'agent:telemetry',
            deviceId,
            cpuUsage: sampleCpuPercent(),
            memoryUsage: sampleMemoryPercent(),
            uploadMbps: 0.4,
            downloadMbps: 1.2,
          }));
          const ports = sampleLocalPorts(ip);
          if (ports.length > 0) {
            ws.send(JSON.stringify({
              type: 'agent:security_telemetry',
              deviceId,
              ports,
            }));
          }
        }
      }, 5000);
    } else if (msg.type === 'agent:list_files') {
      if (!SHARED_DIR || !fs.existsSync(SHARED_DIR)) {
        ws.send(JSON.stringify({ type: 'agent:files_list', requestId: msg.requestId, files: [] }));
        return;
      }
      const entries = fs.readdirSync(SHARED_DIR, { withFileTypes: true })
        .filter((e) => e.isFile())
        .slice(0, 100)
        .map((e) => {
          const st = fs.statSync(path.join(SHARED_DIR, e.name));
          return { name: e.name, sizeBytes: st.size, modifiedAt: st.mtime.toISOString() };
        });
      ws.send(JSON.stringify({ type: 'agent:files_list', requestId: msg.requestId, files: entries }));
    } else if (msg.type === 'remote:power') {
      console.log(\`Received power request (\${msg.action}). Opt-in flag --allow-power is \${ALLOW_POWER ? 'ENABLED' : 'DISABLED'}.\`);
    }
  } catch (err) {
    console.error('Agent message error:', err);
  }
});

ws.addEventListener('close', () => {
  console.log('Disconnected from Connexis Hub.');
});

ws.addEventListener('error', (err) => {
  console.error('WebSocket error:', err);
});
`;
}
