export function buildCompanionAgentScript(wsUrl: string, enrollmentToken: string): string {
  return `#!/usr/bin/env node
/**
 * Connexis Lightweight Companion Agent (Windows / macOS / Linux / Termux Android)
 * Requires Node.js 22+ (built-in global WebSocket).
 * Usage:
 *   node connexis-agent.mjs
 *   node connexis-agent.mjs --shared-dir=/path/to/AuthorizedFolder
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
  if (p === 'android') return 'Android';
  return 'Linux';
}

function sampleCpuPercent() {
  const loads = os.loadavg();
  const cores = Math.max(1, os.cpus().length);
  return Math.min(100, Math.round((loads[0] / cores) * 100));
}

function sampleMemoryStats() {
  const total = os.totalmem();
  const free = os.freemem();
  return {
    totalBytes: total,
    availableBytes: free,
    usagePercent: Math.round(((total - free) / total) * 100),
  };
}

function resolveAuthorizedPath(remotePath) {
  if (!SHARED_DIR || !fs.existsSync(SHARED_DIR)) return null;
  const cleaned = String(remotePath || '/').replace(/\\\\/g, '/');
  if (cleaned.includes('..') || cleaned.includes('\\0')) return null;
  const segments = cleaned.split('/').filter(Boolean);
  const resolved = path.resolve(SHARED_DIR, ...segments);
  if (resolved !== SHARED_DIR && !resolved.startsWith(SHARED_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function buildDirectoryEntries(relPath = '/', depth = 0) {
  const dir = resolveAuthorizedPath(relPath);
  if (!dir || !fs.existsSync(dir) || depth > 2) return [];
  const results = [];
  const list = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 150);
  for (const item of list) {
    const abs = path.join(dir, item.name);
    const posixRel = (relPath === '/' ? '' : relPath) + '/' + item.name;
    try {
      const st = fs.statSync(abs);
      if (item.isDirectory()) {
        results.push({
          id: 'cmp-dir-' + Buffer.from(posixRel).toString('hex').slice(0, 12),
          name: item.name,
          path: posixRel,
          kind: 'folder',
          sizeBytes: 0,
          mimeType: 'inode/directory',
          modifiedAt: st.mtime.toISOString(),
          volumeId: 'internal',
          category: 'internal',
        });
        if (depth < 2) {
          results.push(...buildDirectoryEntries(posixRel, depth + 1));
        }
      } else if (item.isFile()) {
        results.push({
          id: 'cmp-file-' + Buffer.from(posixRel).toString('hex').slice(0, 12),
          name: item.name,
          path: posixRel,
          kind: 'file',
          sizeBytes: st.size,
          mimeType: 'application/octet-stream',
          modifiedAt: st.mtime.toISOString(),
          volumeId: 'internal',
          category: 'internal',
        });
      }
    } catch {
      // Skip unreadable entries
    }
  }
  return results;
}

function sampleLocalPorts(localIp) {
  const ports = [];
  if (os.platform() !== 'linux') return ports;
  try {
    const raw = fs.readFileSync('/proc/net/tcp', 'utf-8');
    const lines = raw.split('\\n').slice(1);
    for (const line of lines) {
      const cols = line.trim().split(/\\s+/);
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
  const mem = sampleMemoryStats();
  ws.send(JSON.stringify({
    type: 'agent:hello',
    token: ENROLLMENT_TOKEN,
    name: os.hostname(),
    hostname: os.hostname(),
    os: getPlatformName(),
    ipAddress: getLocalIp(),
    cpuUsage: sampleCpuPercent(),
    memoryUsage: mem.usagePercent,
    deviceModel: os.hostname(),
    osVersion: os.type() + ' ' + os.release(),
    memoryTotalBytes: mem.totalBytes,
    memoryAvailableBytes: mem.availableBytes,
  }));
});

ws.addEventListener('message', (event) => {
  try {
    const msg = JSON.parse(String(event.data));
    if (msg.type === 'agent:registered') {
      deviceId = msg.deviceId;
      console.log(\`Registered with Connexis Hub as \${deviceId}.\`);
      if (SHARED_DIR && fs.existsSync(SHARED_DIR)) {
        const entries = buildDirectoryEntries('/');
        ws.send(JSON.stringify({
          type: 'remote:fs_index',
          entries,
          storageVolumes: [{
            id: 'internal',
            label: path.basename(SHARED_DIR) || 'Shared Storage',
            kind: 'internal',
            totalBytes: null,
            usedBytes: null,
            mounted: true,
          }],
        }));
      }
      setInterval(() => {
        if (ws.readyState === WebSocket.OPEN && deviceId) {
          const ip = getLocalIp();
          const mem = sampleMemoryStats();
          ws.send(JSON.stringify({
            type: 'agent:telemetry',
            deviceId,
            cpuUsage: sampleCpuPercent(),
            memoryUsage: mem.usagePercent,
            memoryTotalBytes: mem.totalBytes,
            memoryAvailableBytes: mem.availableBytes,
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
    } else if (msg.type === 'remote:fs_list') {
      const entries = buildDirectoryEntries(msg.path || '/');
      ws.send(JSON.stringify({
        type: 'remote:fs_list_result',
        requestId: msg.requestId,
        entries,
      }));
    } else if (msg.type === 'remote:fs_fetch') {
      const target = resolveAuthorizedPath(msg.path);
      if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
        ws.send(JSON.stringify({
          type: 'remote:fs_fetch_result',
          requestId: msg.requestId,
          error: 'File not found or outside authorized --shared-dir.',
        }));
        return;
      }
      const buf = fs.readFileSync(target);
      ws.send(JSON.stringify({
        type: 'remote:fs_fetch_result',
        requestId: msg.requestId,
        fileName: path.basename(target),
        mimeType: 'application/octet-stream',
        base64: buf.toString('base64'),
      }));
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
