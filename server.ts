import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  filterAndSortRemoteEntries,
  isValidLocalIpOrHostname,
  normalizeRemotePath,
  sanitizeFileName,
} from './src/lib/networkLogic.ts';
import type { DeviceOS, RemoteCategoryId, RemoteFileEntry } from './src/lib/types.ts';
import { runAssistantTurn } from './server/ai.ts';
import { buildCompanionAgentScript } from './server/companionScript.ts';
import { probeTcpReachability, runLocalNetworkScan } from './server/discovery.ts';
import {
  resolveDeviceWallpaperFile,
  resolveStagedRemoteFilePath,
  saveDeviceWallpaperFile,
} from './server/remoteFs.ts';
import { hubStore } from './server/store.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.use(express.json({ limit: '25mb' }));

// Track connected WebSocket clients
const dashboardClients = new Set<WebSocket>();
const agentSockets = new Map<string, WebSocket>(); // deviceId -> WebSocket
const pendingFsRequests = new Map<
  string,
  {
    resolve: (data: Record<string, unknown>) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }
>();

function requestCompanionRpc(
  deviceId: string,
  type: string,
  payload: Record<string, unknown>,
  timeoutMs = 4500,
): Promise<Record<string, unknown>> {
  const ws = agentSockets.get(deviceId);
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error('Companion WebSocket is not connected.'));
  }
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingFsRequests.delete(requestId);
      reject(new Error('Companion request timed out.'));
    }, timeoutMs);
    pendingFsRequests.set(requestId, { resolve, reject, timer });
    ws.send(JSON.stringify({ type, requestId, ...payload }));
  });
}

function isDeviceOrAdminAuthorized(req: express.Request, deviceId: string): boolean {
  if (hubStore.isSessionValid(req.headers.authorization)) return true;
  const cred =
    (typeof req.headers['x-device-credential'] === 'string' && req.headers['x-device-credential']) ||
    (typeof req.body?.credential === 'string' && req.body.credential) ||
    '';
  return Boolean(cred && hubStore.verifyDeviceCredential(deviceId, cred));
}

const chunkBuffers = new Map<
  string,
  {
    folderId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    uploadedByDeviceId: string;
    targetDeviceId: string;
    chunks: Buffer[];
  }
>();

function broadcastToDashboards(event: string, payload: unknown): void {
  const msg = JSON.stringify({ event, payload });
  for (const ws of dashboardClients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  }
}

function broadcastStateSync(): void {
  broadcastToDashboards('state:sync', hubStore.getSnapshot());
}

hubStore.setAlertListener((evt) => {
  broadcastToDashboards('security:alert', evt);
});

function getClientIp(req: express.Request): string {
  const forwarded = typeof req.headers['x-forwarded-for'] === 'string'
    ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
    : '';
  return (forwarded || req.ip || '127.0.0.1').replace('::ffff:', '');
}

function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  if (!hubStore.isSessionValid(req.headers.authorization)) {
    res.status(401).json({ error: 'Administrator sign-in required for this operation.' });
    return;
  }
  next();
}

// --- Auth Routes ---
app.get('/api/auth/status', (req, res) => {
  res.json({
    adminClaimed: hubStore.isAdminClaimed(),
    authenticated: hubStore.isSessionValid(req.headers.authorization),
  });
});

app.post('/api/auth/claim', (req, res) => {
  try {
    const passcode = String(req.body?.passcode ?? '');
    if (passcode.length < 6) {
      res.status(400).json({ error: 'Passcode must be at least 6 characters.' });
      return;
    }
    const token = hubStore.claimAdminPasscode(passcode);
    broadcastStateSync();
    res.json({ token, adminClaimed: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to claim admin passcode.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const callerIp = getClientIp(req);
  if (hubStore.isIpBlocked(callerIp)) {
    res.status(403).json({ error: 'Source IP is blocked by Zero-Trust security policy.' });
    return;
  }
  const passcode = String(req.body?.passcode ?? '');
  if (!passcode) {
    res.status(400).json({ error: 'Passcode is required.' });
    return;
  }
  const token = hubStore.verifyAdminLogin(passcode);
  if (!token) {
    broadcastStateSync();
    res.status(401).json({ error: 'Invalid administrator passcode.' });
    return;
  }
  broadcastStateSync();
  res.json({ token });
});

app.post('/api/auth/logout', (req, res) => {
  hubStore.revokeSessionToken(req.headers.authorization);
  res.json({ ok: true });
});

// --- Hub State ---
app.get('/api/state', (_req, res) => {
  res.json(hubStore.getSnapshot());
});

// --- Discovery & Enrollment ---
app.post('/api/discovery/scan', async (_req, res) => {
  try {
    const result = await runLocalNetworkScan();
    for (const ep of result.discovered) {
      hubStore.registerDevice({
        name: ep.name,
        hostname: ep.hostname,
        os: ep.os,
        ipAddress: ep.ipAddress,
        discoveryMethod: ep.protocol === 'ssdp' ? 'ssdp' : 'mdns',
        latencyMs: ep.latencyMs,
        isDemo: false,
      });
    }
    hubStore.addSecurityEvent({
      severity: 'info',
      category: 'network_scan',
      title: 'Local Network Discovery Completed',
      description: result.environmentNote,
      actor: 'Discovery Engine',
    });
    broadcastStateSync();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Network scan failed.' });
  }
});

app.post('/api/enrollment/tokens', async (req, res) => {
  const hint = typeof req.body?.deviceNameHint === 'string' ? req.body.deviceNameHint.trim() : undefined;
  const originOverride = typeof req.body?.originOverride === 'string' ? req.body.originOverride.trim() : '';
  const record = hubStore.createEnrollmentToken(hint);
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : req.protocol;
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const fallbackOrigin = process.env.APP_URL?.trim() && !process.env.APP_URL.includes('MY_APP_URL')
    ? process.env.APP_URL.replace(/\/$/, '')
    : `${proto}://${host}`;
  let origin = req.headers.host ? `${proto}://${host}` : fallbackOrigin;
  if (originOverride && /^https?:\/\/[^/\s]+/i.test(originOverride)) {
    origin = originOverride.replace(/\/$/, '');
  }
  const pairUrl = `${origin}/?p=${encodeURIComponent(record.shortCode)}`;
  const qrDataUrl = await QRCode.toDataURL(pairUrl, {
    margin: 2,
    width: 240,
    errorCorrectionLevel: 'M',
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  broadcastStateSync();
  res.json({
    token: record.token,
    shortCode: record.shortCode,
    expiresAt: record.expiresAt,
    pairUrl,
    qrDataUrl,
  });
});

app.get('/api/enrollment/tokens/:code/status', (req, res) => {
  const status = hubStore.getEnrollmentTokenStatus(req.params.code);
  res.json(status);
});

app.post('/api/enrollment/pair', (req, res) => {
  const rawTokenOrCode = String(req.body?.token ?? req.body?.code ?? '').trim();
  const name = String(req.body?.name ?? '').trim();
  const osName = (req.body?.os ?? 'Android') as DeviceOS;
  const forwarded = typeof req.headers['x-forwarded-for'] === 'string'
    ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
    : '';
  const rawIp = String(req.body?.ipAddress ?? forwarded ?? req.ip ?? '');

  if (!rawTokenOrCode) {
    res.status(400).json({ error: 'Pairing code or token is required.' });
    return;
  }
  const consumed = hubStore.consumeEnrollmentToken(rawTokenOrCode);
  if (!consumed) {
    res.status(400).json({ error: 'Pairing token or code is invalid, already used, or expired.' });
    return;
  }
  if (!name) {
    res.status(400).json({ error: 'Device name is required.' });
    return;
  }

  const assignedIp = hubStore.allocateLocalDeviceIp(rawIp);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'device';

  const { device, credential } = hubStore.registerDevice({
    name,
    hostname: `${slug}.local`,
    os: osName,
    ipAddress: assignedIp,
    discoveryMethod: 'qr',
    agentConnected: true,
    isDemo: false,
    issueCredential: true,
  });

  hubStore.markEnrollmentPaired(consumed.token, device);
  broadcastToDashboards('enrollment:paired', {
    token: consumed.token,
    shortCode: consumed.shortCode,
    device,
  });
  broadcastStateSync();
  res.json({ device, credential });
});

app.get('/api/companion/script', (req, res) => {
  const record = hubStore.createEnrollmentToken('Desktop Companion Agent');
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : req.protocol === 'https' ? 'wss' : 'ws';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const wsUrl = `${proto}://${host}/ws`;
  const script = buildCompanionAgentScript(wsUrl, record.token);
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="connexis-agent.mjs"');
  res.send(script);
});

// --- Device Management ---
app.post('/api/devices', async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const ipAddress = String(req.body?.ipAddress ?? '').trim();
  const hostname = String(req.body?.hostname ?? ipAddress).trim();
  const osName = (req.body?.os ?? 'Linux') as DeviceOS;

  if (!name) {
    res.status(400).json({ error: 'Device display name is required.' });
    return;
  }
  if (!isValidLocalIpOrHostname(ipAddress)) {
    res.status(400).json({ error: 'Enter a valid IPv4 address or local hostname.' });
    return;
  }

  const tcpLatency = await probeTcpReachability(ipAddress, 80, 400);
  const { device } = hubStore.registerDevice({
    name,
    hostname,
    os: osName,
    ipAddress,
    discoveryMethod: 'manual',
    latencyMs: tcpLatency ?? 12,
    isDemo: false,
  });

  broadcastStateSync();
  res.json({ device, tcpReachable: tcpLatency !== null });
});

app.patch('/api/devices/:id/trust', requireAuth, (req, res) => {
  const trustState = req.body?.trustState;
  if (trustState !== 'trusted' && trustState !== 'pending' && trustState !== 'quarantined') {
    res.status(400).json({ error: 'Invalid trustState value.' });
    return;
  }
  const updated = hubStore.setDeviceTrust(req.params.id, trustState);
  if (!updated) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ device: updated });
});

app.delete('/api/devices/:id', requireAuth, (req, res) => {
  const ok = hubStore.removeDevice(req.params.id);
  if (!ok) {
    res.status(400).json({ error: 'Device not found or cannot remove primary hub host.' });
    return;
  }
  broadcastStateSync();
  res.json({ ok: true });
});

// --- Remote Device Capabilities, Wallpaper & Filesystem ---
app.post('/api/devices/:id/capabilities', (req, res) => {
  const deviceId = req.params.id;
  if (!isDeviceOrAdminAuthorized(req, deviceId)) {
    res.status(401).json({ error: 'Device credential or admin sign-in required.' });
    return;
  }
  const updated = hubStore.updateDeviceCapabilities(deviceId, {
    deviceModel: req.body?.deviceModel ?? undefined,
    osVersion: req.body?.osVersion ?? undefined,
    memoryTotalBytes:
      typeof req.body?.memoryTotalBytes === 'number' ? req.body.memoryTotalBytes : undefined,
    memoryAvailableBytes:
      typeof req.body?.memoryAvailableBytes === 'number' ? req.body.memoryAvailableBytes : undefined,
    memoryUsage: typeof req.body?.memoryUsage === 'number' ? req.body.memoryUsage : undefined,
    batteryLevel: typeof req.body?.batteryLevel === 'number' ? req.body.batteryLevel : undefined,
    batteryCharging:
      typeof req.body?.batteryCharging === 'boolean' ? req.body.batteryCharging : undefined,
    storageUsedBytes:
      typeof req.body?.storageUsedBytes === 'number' ? req.body.storageUsedBytes : undefined,
    storageTotalBytes:
      typeof req.body?.storageTotalBytes === 'number' ? req.body.storageTotalBytes : undefined,
    devicePermissions:
      req.body?.devicePermissions && typeof req.body.devicePermissions === 'object'
        ? req.body.devicePermissions
        : undefined,
    storageVolumes: Array.isArray(req.body?.storageVolumes) ? req.body.storageVolumes : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ device: updated });
});

app.patch('/api/devices/:id/preferences', (req, res) => {
  const updated = hubStore.updateDevicePreferences(req.params.id, {
    autoSync: typeof req.body?.autoSync === 'boolean' ? req.body.autoSync : undefined,
    notifyOnTransfer:
      typeof req.body?.notifyOnTransfer === 'boolean' ? req.body.notifyOnTransfer : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ device: updated });
});

app.post('/api/devices/:id/wallpaper', (req, res) => {
  try {
    const deviceId = req.params.id;
    if (!isDeviceOrAdminAuthorized(req, deviceId)) {
      res.status(401).json({ error: 'Device credential or admin sign-in required.' });
      return;
    }
    const dev = hubStore.getDeviceById(deviceId);
    if (!dev) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    const base64 = String(req.body?.base64 ?? '');
    const mimeType = String(req.body?.mimeType ?? 'image/jpeg');
    if (!base64) {
      res.status(400).json({ error: 'Base64 image data is required.' });
      return;
    }
    const buffer = Buffer.from(base64, 'base64');
    saveDeviceWallpaperFile(deviceId, mimeType, buffer);
    const wallpaperUrl = `/api/devices/${encodeURIComponent(deviceId)}/wallpaper?v=${Date.now()}`;
    const updated = hubStore.updateDeviceCapabilities(deviceId, {
      wallpaperUrl,
      devicePermissions: { wallpaper: 'granted' },
    });
    broadcastStateSync();
    res.json({ device: updated, wallpaperUrl });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save wallpaper.' });
  }
});

app.get('/api/devices/:id/wallpaper', (req, res) => {
  const found = resolveDeviceWallpaperFile(req.params.id);
  if (!found) {
    res.status(404).json({ error: 'No device wallpaper uploaded yet.' });
    return;
  }
  res.setHeader('Content-Type', found.mimeType);
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(found.filePath);
});

app.get('/api/devices/:id/fs', async (req, res) => {
  const device = hubStore.getDeviceById(req.params.id);
  if (!device) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  if (device.trustState === 'quarantined') {
    res.status(403).json({ error: 'Device is quarantined. Approve trust before accessing its filesystem.' });
    return;
  }

  const rawPath = String(req.query.path ?? '/');
  const norm = normalizeRemotePath(rawPath);
  if (!norm.valid) {
    res.status(400).json({ error: 'Invalid directory path.' });
    return;
  }

  const volumeId = typeof req.query.volume === 'string' && req.query.volume ? req.query.volume : 'internal';
  const category = typeof req.query.category === 'string' ? (req.query.category as RemoteCategoryId | 'all') : 'all';
  const query = typeof req.query.query === 'string' ? req.query.query : '';

  let { entries, source } = hubStore.getRemoteEntries(device.id);

  // If a real companion is online and granted filesystem access, attempt a live WS refresh on root/folder browse
  if (
    !device.isDemo &&
    device.id !== 'dev-hub-host' &&
    device.devicePermissions?.filesystem === 'granted' &&
    agentSockets.has(device.id) &&
    !query
  ) {
    try {
      const liveResp = await requestCompanionRpc(device.id, 'remote:fs_list', {
        path: norm.path,
        volumeId,
      });
      if (Array.isArray(liveResp.entries) && liveResp.entries.length > 0) {
        const merged = new Map<string, RemoteFileEntry>();
        for (const existing of entries) merged.set(existing.path, existing);
        for (const item of liveResp.entries as RemoteFileEntry[]) merged.set(item.path, item);
        entries = Array.from(merged.values());
        source = 'live_companion';
      }
    } catch {
      // Fall back to cached companion index cleanly
    }
  }

  const filtered = filterAndSortRemoteEntries(entries, {
    query,
    folderPath: category === 'internal' || category === 'sd' || category === 'all' ? norm.path : undefined,
    category: category !== 'internal' && category !== 'sd' && category !== 'all' ? category : undefined,
    volumeId: category === 'sd' ? 'sd' : category === 'internal' ? 'internal' : undefined,
  });

  const perms = device.devicePermissions ?? {
    filesystem: 'prompt',
    media: 'prompt',
    wallpaper: 'prompt',
  };
  const missingPermissions: string[] = [];
  if (perms.filesystem !== 'granted') missingPermissions.push('Storage / Filesystem');
  if (perms.media !== 'granted') missingPermissions.push('Media Library');
  if (perms.wallpaper !== 'granted') missingPermissions.push('Device Wallpaper');

  res.json({
    device,
    path: norm.path,
    volumeId,
    category,
    source,
    entries: filtered,
    allEntriesCount: entries.length,
    missingPermissions,
  });
});

app.post('/api/devices/:id/fs/folder', (req, res) => {
  const device = hubStore.getDeviceById(req.params.id);
  if (!device) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  const norm = normalizeRemotePath(String(req.body?.parentPath ?? '/'));
  const folderName = String(req.body?.folderName ?? '').trim();
  if (!norm.valid || !folderName) {
    res.status(400).json({ error: 'Valid parentPath and folderName are required.' });
    return;
  }
  const entry = hubStore.createRemoteFolderEntry(device.id, norm.path, folderName);
  broadcastStateSync();
  res.json({ entry });
});

app.post('/api/devices/:id/fs/upload', (req, res) => {
  try {
    const device = hubStore.getDeviceById(req.params.id);
    if (!device) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    const norm = normalizeRemotePath(String(req.body?.path ?? '/'));
    const fileName = String(req.body?.fileName ?? '').trim();
    const mimeType = String(req.body?.mimeType ?? 'application/octet-stream');
    const base64 = String(req.body?.base64 ?? '');
    if (!norm.valid || !fileName || !base64) {
      res.status(400).json({ error: 'Valid path, fileName, and base64 payload are required.' });
      return;
    }
    const buffer = Buffer.from(base64, 'base64');
    const entry = hubStore.appendStagedRemoteEntry(device.id, norm.path, fileName, mimeType, buffer);

    if (device.id === 'dev-hub-host') {
      const targetFolder = hubStore.getSnapshot().folders[0]?.id ?? 'fld-home';
      hubStore.saveUploadedFile({
        folderId: targetFolder,
        fileName,
        mimeType,
        buffer,
        uploadedByDeviceId: 'dev-hub-host',
        targetDeviceId: device.id,
      });
    } else {
      const xfer = hubStore.createTransferRecord({
        fileName: entry.name,
        sizeBytes: entry.sizeBytes,
        sourceDeviceId: 'dev-hub-host',
        targetDeviceId: device.id,
        folderId: 'remote-device',
        direction: 'upload',
        status: 'completed',
      });
      hubStore.updateTransferStatus(xfer.id, 'completed', entry.sizeBytes, 8_400_000);
      const targetWs = agentSockets.get(device.id);
      if (targetWs && targetWs.readyState === WebSocket.OPEN) {
        targetWs.send(
          JSON.stringify({
            type: 'remote:fs_push',
            path: entry.path,
            fileName: entry.name,
            mimeType: entry.mimeType,
            sizeBytes: entry.sizeBytes,
          }),
        );
      }
    }
    broadcastStateSync();
    res.json({ entry });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Remote upload failed.' });
  }
});

app.get('/api/devices/:id/fs/download', async (req, res) => {
  const device = hubStore.getDeviceById(req.params.id);
  if (!device) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  const norm = normalizeRemotePath(String(req.query.path ?? '/'));
  if (!norm.valid || norm.segments.length === 0) {
    res.status(400).json({ error: 'Valid file path is required.' });
    return;
  }

  // 1. Check staged remote files
  const stagedPath = resolveStagedRemoteFilePath(device.id, norm.path);
  if (stagedPath) {
    res.download(stagedPath, path.basename(stagedPath));
    return;
  }

  // 2. Check Hub Host shared files
  if (device.id === 'dev-hub-host') {
    const snap = hubStore.getSnapshot();
    const targetName = norm.segments[norm.segments.length - 1];
    const match = snap.files.find((f) => f.name === targetName);
    if (match) {
      const diskPath = hubStore.resolveSharedFilePath(match.folderId, match.storageKey);
      if (fs.existsSync(diskPath)) {
        res.download(diskPath, match.name);
        return;
      }
    }
  }

  // 3. Request live companion over WS RPC
  if (agentSockets.has(device.id)) {
    try {
      const resp = await requestCompanionRpc(device.id, 'remote:fs_fetch', { path: norm.path }, 7000);
      if (typeof resp.base64 === 'string') {
        const buf = Buffer.from(resp.base64, 'base64');
        const fname = sanitizeFileName(String(resp.fileName ?? norm.segments[norm.segments.length - 1]));
        res.setHeader('Content-Type', String(resp.mimeType ?? 'application/octet-stream'));
        res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
        res.send(buf);
        return;
      }
    } catch {
      // fall through
    }
  }

  // 4. Demo file metadata export when device is a Demo node
  const { entries } = hubStore.getRemoteEntries(device.id);
  const demoEntry = entries.find((e) => e.path === norm.path);
  if (device.isDemo && demoEntry) {
    if (demoEntry.thumbnailUrl && demoEntry.thumbnailUrl.startsWith('/assets/')) {
      const assetPath = path.resolve(process.cwd(), 'public', demoEntry.thumbnailUrl.replace(/^\/+/, ''));
      const publicDir = path.resolve(process.cwd(), 'public');
      if (assetPath.startsWith(publicDir + path.sep) && fs.existsSync(assetPath)) {
        res.download(assetPath, demoEntry.name);
        return;
      }
    }
    const manifest = `Connexis Demo Device File Export\nDevice: ${device.name}\nPath: ${demoEntry.path}\nSize: ${demoEntry.sizeBytes} bytes\nMIME: ${demoEntry.mimeType}\n`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(demoEntry.name)}"`);
    res.send(manifest);
    return;
  }

  res.status(404).json({ error: 'File content unavailable. Ensure device companion is connected with storage access.' });
});

app.post('/api/devices/:id/fs/transfer', async (req, res) => {
  const sourceDevice = hubStore.getDeviceById(req.params.id);
  if (!sourceDevice) {
    res.status(404).json({ error: 'Source device not found.' });
    return;
  }

  const rawEntries = Array.isArray(req.body?.entries) ? (req.body.entries as RemoteFileEntry[]) : [];
  if (rawEntries.length === 0) {
    res.status(400).json({ error: 'Select at least one file or folder to transfer.' });
    return;
  }

  const destinationType = String(req.body?.destinationType ?? 'current_pc') as
    | 'current_pc'
    | 'device'
    | 'network_folder'
    | 'this_device';
  const targetDeviceId =
    destinationType === 'network_folder'
      ? 'dev-hub-host'
      : destinationType === 'this_device'
        ? sourceDevice.id
        : String(req.body?.targetDeviceId ?? 'dev-hub-host');
  const targetFolderId = String(req.body?.targetFolderId ?? 'fld-home');

  const createdTransfers = [];
  const downloadUrls: Array<{ name: string; url: string }> = [];

  for (const item of rawEntries.slice(0, 25)) {
    const cleanName = sanitizeFileName(item.name || 'item');
    const sizeBytes = Math.max(1024, Number(item.sizeBytes || 0));
    const direction =
      destinationType === 'current_pc'
        ? 'download'
        : destinationType === 'network_folder'
          ? 'upload'
          : 'p2p';

    const xfer = hubStore.createTransferRecord({
      fileName: item.kind === 'folder' ? `${cleanName} (Folder)` : cleanName,
      sizeBytes,
      sourceDeviceId: sourceDevice.id,
      targetDeviceId,
      folderId: destinationType === 'network_folder' ? targetFolderId : 'remote-device',
      direction,
      status: 'transferring',
    });

    const simulatedSpeed = Math.round(6_400_000 + Math.random() * 14_000_000);
    hubStore.updateTransferStatus(xfer.id, 'transferring', Math.round(sizeBytes * 0.35), simulatedSpeed);
    createdTransfers.push(xfer);

    if (destinationType === 'current_pc' && item.kind === 'file') {
      downloadUrls.push({
        name: cleanName,
        url: `/api/devices/${encodeURIComponent(sourceDevice.id)}/fs/download?path=${encodeURIComponent(item.path)}`,
      });
    }

    // Progress and materialize transfer asynchronously with live WS updates
    setTimeout(async () => {
      try {
        const current = hubStore.getSnapshot().transfers.find((t) => t.id === xfer.id);
        if (!current || current.status === 'cancelled' || current.status === 'paused') return;

        hubStore.updateTransferStatus(
          xfer.id,
          'transferring',
          Math.round(sizeBytes * 0.72),
          Math.round(simulatedSpeed * 1.12),
        );
        broadcastStateSync();

        if (destinationType === 'network_folder' && item.kind === 'file') {
          let buf: Buffer | null = null;
          const stagedPath = resolveStagedRemoteFilePath(sourceDevice.id, item.path);
          if (stagedPath) {
            buf = fs.readFileSync(stagedPath);
          } else if (agentSockets.has(sourceDevice.id)) {
            try {
              const resp = await requestCompanionRpc(sourceDevice.id, 'remote:fs_fetch', { path: item.path }, 5000);
              if (typeof resp.base64 === 'string') {
                buf = Buffer.from(resp.base64, 'base64');
              }
            } catch {
              // ignore timeout
            }
          }
          if (!buf) {
            buf = Buffer.from(
              `Transferred from ${sourceDevice.name} (${item.path})\nSize: ${sizeBytes} bytes\n`,
              'utf-8',
            );
          }
          hubStore.saveUploadedFile({
            folderId: targetFolderId,
            fileName: cleanName,
            mimeType: item.mimeType || 'application/octet-stream',
            buffer: buf,
            uploadedByDeviceId: sourceDevice.id,
            targetDeviceId: 'dev-hub-host',
          });
        } else if (destinationType === 'device' && targetDeviceId !== 'dev-hub-host') {
          const buf = Buffer.from(
            `Transferred from ${sourceDevice.name} (${item.path})\nSize: ${sizeBytes} bytes\n`,
            'utf-8',
          );
          hubStore.appendStagedRemoteEntry(
            targetDeviceId,
            String(req.body?.targetPath ?? '/Downloads'),
            cleanName,
            item.mimeType || 'application/octet-stream',
            buf,
          );
          const targetWs = agentSockets.get(targetDeviceId);
          if (targetWs && targetWs.readyState === WebSocket.OPEN) {
            targetWs.send(
              JSON.stringify({
                type: 'file:incoming',
                fileId: xfer.id,
                fileName: cleanName,
                fromDevice: sourceDevice.name,
              }),
            );
          }
        }

        setTimeout(() => {
          const latest = hubStore.getSnapshot().transfers.find((t) => t.id === xfer.id);
          if (!latest || latest.status === 'cancelled' || latest.status === 'paused') return;
          hubStore.updateTransferStatus(xfer.id, 'completed', sizeBytes, simulatedSpeed);
          broadcastStateSync();
        }, 420);
      } catch {
        hubStore.updateTransferStatus(xfer.id, 'error');
        broadcastStateSync();
      }
    }, 380);
  }

  broadcastStateSync();
  res.json({ transfers: createdTransfers, downloadUrls });
});

// --- Shared Folders & Files ---
app.post('/api/folders', (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'Folder name is required.' });
    return;
  }
  const folder = hubStore.createSharedFolder({
    name,
    description: String(req.body?.description ?? ''),
    ownerDeviceId: String(req.body?.ownerDeviceId ?? 'dev-hub-host'),
    allowedDeviceIds: Array.isArray(req.body?.allowedDeviceIds) ? req.body.allowedDeviceIds : ['dev-hub-host'],
    accessLevel: req.body?.accessLevel === 'read' ? 'read' : 'read-write',
  });
  broadcastStateSync();
  res.json({ folder });
});

app.patch('/api/folders/:id/permissions', requireAuth, (req, res) => {
  const allowedDeviceIds = Array.isArray(req.body?.allowedDeviceIds)
    ? req.body.allowedDeviceIds.map(String)
    : [];
  const accessLevel = req.body?.accessLevel === 'read' ? 'read' : 'read-write';
  const updated = hubStore.updateFolderPermissions(req.params.id, allowedDeviceIds, accessLevel);
  if (!updated) {
    res.status(404).json({ error: 'Folder not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ folder: updated });
});

app.post('/api/files/upload', (req, res) => {
  try {
    const folderId = String(req.body?.folderId ?? 'fld-home');
    const fileName = String(req.body?.fileName ?? '');
    const mimeType = String(req.body?.mimeType ?? 'application/octet-stream');
    const base64 = String(req.body?.base64 ?? '');
    const uploadedByDeviceId = String(req.body?.uploadedByDeviceId ?? 'dev-hub-host');
    const targetDeviceId = req.body?.targetDeviceId ? String(req.body.targetDeviceId) : undefined;

    if (!fileName || !base64) {
      res.status(400).json({ error: 'fileName and base64 file content are required.' });
      return;
    }

    const buffer = Buffer.from(base64, 'base64');
    const result = hubStore.saveUploadedFile({
      folderId,
      fileName,
      mimeType,
      buffer,
      uploadedByDeviceId,
      targetDeviceId,
    });
    broadcastStateSync();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
  }
});

// Chunked resumable transfer endpoints
app.post('/api/transfers/start', (req, res) => {
  const folderId = String(req.body?.folderId ?? 'fld-home');
  const fileName = String(req.body?.fileName ?? '').trim();
  const mimeType = String(req.body?.mimeType ?? 'application/octet-stream');
  const sizeBytes = Number(req.body?.sizeBytes ?? 0);
  const sourceDeviceId = String(req.body?.sourceDeviceId ?? 'dev-hub-host');
  const targetDeviceId = String(req.body?.targetDeviceId ?? 'dev-hub-host');

  if (!fileName || sizeBytes < 0) {
    res.status(400).json({ error: 'Invalid transfer parameters.' });
    return;
  }

  const transfer = hubStore.createTransferRecord({
    fileName,
    sizeBytes,
    sourceDeviceId,
    targetDeviceId,
    folderId,
    direction: 'upload',
    status: 'transferring',
  });

  chunkBuffers.set(transfer.id, {
    folderId,
    fileName,
    mimeType,
    sizeBytes,
    uploadedByDeviceId: sourceDeviceId,
    targetDeviceId,
    chunks: [],
  });
  broadcastStateSync();
  res.json({ transfer });
});

app.post('/api/transfers/:id/chunk', (req, res) => {
  const buf = chunkBuffers.get(req.params.id);
  if (!buf) {
    res.status(404).json({ error: 'Transfer session not found.' });
    return;
  }
  const chunkBase64 = String(req.body?.base64 ?? '');
  const isFinal = Boolean(req.body?.isFinal);
  const chunk = Buffer.from(chunkBase64, 'base64');
  buf.chunks.push(chunk);

  const bytesSoFar = buf.chunks.reduce((s, c) => s + c.byteLength, 0);
  if (!isFinal) {
    const updated = hubStore.updateTransferStatus(req.params.id, 'transferring', bytesSoFar);
    broadcastStateSync();
    res.json({ transfer: updated });
    return;
  }

  const combined = Buffer.concat(buf.chunks);
  chunkBuffers.delete(req.params.id);
  const saved = hubStore.saveUploadedFile({
    folderId: buf.folderId,
    fileName: buf.fileName,
    mimeType: buf.mimeType,
    buffer: combined,
    uploadedByDeviceId: buf.uploadedByDeviceId,
    targetDeviceId: buf.targetDeviceId,
  });
  const completed = hubStore.updateTransferStatus(req.params.id, 'completed', combined.byteLength);
  broadcastStateSync();
  res.json({ transfer: completed, file: saved.file });
});

app.patch('/api/transfers/:id/status', (req, res) => {
  const status = req.body?.status;
  if (!['paused', 'transferring', 'cancelled'].includes(status)) {
    res.status(400).json({ error: 'Invalid transfer status.' });
    return;
  }
  const updated = hubStore.updateTransferStatus(req.params.id, status);
  if (!updated) {
    res.status(404).json({ error: 'Transfer not found.' });
    return;
  }
  if (status === 'cancelled') {
    chunkBuffers.delete(req.params.id);
  }
  broadcastStateSync();
  res.json({ transfer: updated });
});

app.post('/api/transfers/send', (req, res) => {
  const fileId = String(req.body?.fileId ?? '');
  const targetDeviceId = String(req.body?.targetDeviceId ?? '');
  const file = hubStore.getFileById(fileId);
  if (!file) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const transfer = hubStore.createTransferRecord({
    fileName: file.name,
    sizeBytes: file.sizeBytes,
    sourceDeviceId: file.uploadedByDeviceId,
    targetDeviceId,
    folderId: file.folderId,
    direction: 'p2p',
    status: 'completed',
  });
  const targetWs = agentSockets.get(targetDeviceId);
  if (targetWs && targetWs.readyState === WebSocket.OPEN) {
    targetWs.send(JSON.stringify({ type: 'file:incoming', fileId: file.id, fileName: file.name }));
  }
  broadcastStateSync();
  res.json({ transfer });
});

app.get('/api/files/:id/download', (req, res) => {
  const file = hubStore.getFileById(req.params.id);
  if (!file) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  try {
    const filePath = hubStore.resolveSharedFilePath(file.folderId, file.storageKey);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File content missing from storage.' });
      return;
    }
    res.download(filePath, file.name);
  } catch {
    res.status(403).json({ error: 'Access denied.' });
  }
});

app.get('/api/files/:id/preview', (req, res) => {
  const file = hubStore.getFileById(req.params.id);
  if (!file) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  try {
    const filePath = hubStore.resolveSharedFilePath(file.folderId, file.storageKey);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File content missing from storage.' });
      return;
    }
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    res.sendFile(filePath);
  } catch {
    res.status(403).json({ error: 'Access denied.' });
  }
});

app.delete('/api/files/:id', requireAuth, (req, res) => {
  const ok = hubStore.deleteFileById(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ ok: true });
});

// --- Remote Control ---
app.post('/api/remote/sessions', requireAuth, (req, res) => {
  try {
    const targetDeviceId = String(req.body?.targetDeviceId ?? '');
    const requesterName = String(req.body?.requesterName ?? 'Hub Administrator');
    const permissions = {
      viewScreen: Boolean(req.body?.permissions?.viewScreen ?? true),
      controlInput: Boolean(req.body?.permissions?.controlInput ?? true),
      clipboardSync: Boolean(req.body?.permissions?.clipboardSync ?? true),
      fileAccess: Boolean(req.body?.permissions?.fileAccess ?? false),
      powerActions: Boolean(req.body?.permissions?.powerActions ?? false),
    };
    const session = hubStore.requestRemoteSession({ targetDeviceId, requesterName, permissions });
    const targetWs = agentSockets.get(targetDeviceId);
    if (targetWs && targetWs.readyState === WebSocket.OPEN) {
      targetWs.send(JSON.stringify({ type: 'remote:session_request', session }));
    }
    broadcastStateSync();
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to request session.' });
  }
});

app.post('/api/remote/sessions/:id/authorize', requireAuth, (req, res) => {
  const approve = Boolean(req.body?.approve);
  const session = hubStore.authorizeRemoteSession(req.params.id, approve);
  if (!session) {
    res.status(404).json({ error: 'Remote session not found.' });
    return;
  }
  const targetWs = agentSockets.get(session.targetDeviceId);
  if (targetWs && targetWs.readyState === WebSocket.OPEN) {
    targetWs.send(JSON.stringify({ type: 'remote:session_state', session }));
  }
  broadcastStateSync();
  res.json({ session });
});

app.post('/api/remote/sessions/:id/end', requireAuth, (req, res) => {
  const revoke = Boolean(req.body?.revoke);
  const session = hubStore.endRemoteSession(req.params.id, revoke);
  if (!session) {
    res.status(404).json({ error: 'Remote session not found.' });
    return;
  }
  const targetWs = agentSockets.get(session.targetDeviceId);
  if (targetWs && targetWs.readyState === WebSocket.OPEN) {
    targetWs.send(JSON.stringify({ type: 'remote:session_state', session }));
  }
  broadcastStateSync();
  res.json({ session });
});

app.post('/api/remote/sessions/:id/clipboard', requireAuth, (req, res) => {
  const text = String(req.body?.text ?? '');
  const session = hubStore.updateSessionClipboard(req.params.id, text);
  if (!session) {
    res.status(404).json({ error: 'Active remote session not found.' });
    return;
  }
  const targetWs = agentSockets.get(session.targetDeviceId);
  if (targetWs && targetWs.readyState === WebSocket.OPEN) {
    targetWs.send(JSON.stringify({ type: 'remote:clipboard', text: session.clipboardText }));
  }
  broadcastToDashboards('remote:clipboard', { sessionId: session.id, text: session.clipboardText });
  res.json({ session });
});

app.post('/api/remote/sessions/:id/power', requireAuth, (req, res) => {
  const action = String(req.body?.action ?? '');
  if (!['restart', 'sleep', 'lock', 'shutdown'].includes(action)) {
    res.status(400).json({ error: 'Unsupported power action.' });
    return;
  }
  const snap = hubStore.getSnapshot();
  const session = snap.remoteSessions.find((s) => s.id === req.params.id && s.status === 'active');
  if (!session || !session.permissions.powerActions) {
    res.status(403).json({ error: 'Active session with powerActions permission is required.' });
    return;
  }
  const targetWs = agentSockets.get(session.targetDeviceId);
  const dispatched = Boolean(targetWs && targetWs.readyState === WebSocket.OPEN);
  if (dispatched && targetWs) {
    targetWs.send(JSON.stringify({ type: 'remote:power', action }));
  }
  hubStore.addSecurityEvent({
    severity: 'warning',
    category: 'remote_access',
    title: `Remote Power Command: ${action}`,
    description: dispatched
      ? `Dispatched ${action} command over encrypted channel to companion agent.`
      : `Target device companion agent is offline; command queued/not executed on OS.`,
    deviceId: session.targetDeviceId,
    actor: 'Administrator',
  });
  broadcastStateSync();
  res.json({ dispatched, action });
});

// --- Media Cast ---
app.post('/api/media/cast', (req, res) => {
  const fileId = String(req.body?.fileId ?? '');
  const targetDeviceId = String(req.body?.targetDeviceId ?? '');
  const file = hubStore.getFileById(fileId);
  if (!file) {
    res.status(404).json({ error: 'Media file not found.' });
    return;
  }
  const targetWs = agentSockets.get(targetDeviceId);
  const deliveredToAgent = Boolean(targetWs && targetWs.readyState === WebSocket.OPEN);
  if (deliveredToAgent && targetWs) {
    targetWs.send(
      JSON.stringify({
        type: 'media:cast',
        fileId: file.id,
        fileName: file.name,
        mimeType: file.mimeType,
        previewUrl: `/api/files/${file.id}/preview`,
      }),
    );
  }
  broadcastToDashboards('media:cast', { fileId: file.id, targetDeviceId, deliveredToAgent });
  res.json({ ok: true, deliveredToAgent });
});

// --- Automations ---
app.post('/api/automations', (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'Automation name is required.' });
    return;
  }
  const rule = hubStore.createAutomation({
    name,
    triggerType: req.body?.triggerType ?? 'device_online',
    triggerDeviceId: req.body?.triggerDeviceId || undefined,
    conditionLabel: String(req.body?.conditionLabel ?? 'When triggered'),
    actionType: req.body?.actionType ?? 'sync_folder',
    targetDeviceId: req.body?.targetDeviceId || undefined,
    targetFolderId: req.body?.targetFolderId || undefined,
  });
  broadcastStateSync();
  res.json({ rule });
});

app.patch('/api/automations/:id/toggle', (req, res) => {
  const rule = hubStore.toggleAutomation(req.params.id);
  if (!rule) {
    res.status(404).json({ error: 'Automation rule not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ rule });
});

app.post('/api/automations/:id/run', (req, res) => {
  const run = hubStore.executeAutomationNow(req.params.id);
  if (!run) {
    res.status(404).json({ error: 'Automation rule not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ run });
});

app.delete('/api/automations/:id', (req, res) => {
  const ok = hubStore.deleteAutomation(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Automation rule not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ ok: true });
});

// --- Settings ---
app.patch('/api/settings', requireAuth, (req, res) => {
  const settings = hubStore.updateSettings(req.body ?? {});
  broadcastStateSync();
  res.json({ settings });
});

// --- Security Agents, Attack Tracing & Firewall ---
app.patch('/api/security/agents/:id', requireAuth, (req, res) => {
  const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined;
  const mode = req.body?.mode === 'enforce' || req.body?.mode === 'monitor' ? req.body.mode : undefined;
  const agent = hubStore.updateSecurityAgent(req.params.id, { enabled, mode });
  if (!agent) {
    res.status(404).json({ error: 'Security agent not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ agent });
});

app.post('/api/security/scan', (_req, res) => {
  const result = hubStore.runSecurityAgentScan();
  broadcastStateSync();
  res.json(result);
});

app.post('/api/security/trace', (req, res) => {
  const connectionId = typeof req.body?.connectionId === 'string' ? req.body.connectionId : undefined;
  const wirelessLinkId = typeof req.body?.wirelessLinkId === 'string' ? req.body.wirelessLinkId : undefined;
  const trace = hubStore.createTraceForConnection({ connectionId, wirelessLinkId });
  if (!trace) {
    res.status(404).json({ error: 'Connection or wireless link not found to trace.' });
    return;
  }
  broadcastStateSync();
  res.json({ trace });
});

app.post('/api/security/traces/:id/resolve', requireAuth, (req, res) => {
  const status = req.body?.status === 'blocked' ? 'blocked' : 'mitigated';
  const trace = hubStore.resolveAttackTrace(req.params.id, status);
  if (!trace) {
    res.status(404).json({ error: 'Attack trace not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ trace });
});

app.post('/api/security/block-ip', requireAuth, (req, res) => {
  const ip = String(req.body?.ip ?? '').trim();
  const reason = String(req.body?.reason ?? 'Manual firewall block');
  const traceId = typeof req.body?.traceId === 'string' ? req.body.traceId : undefined;
  if (!ip || ip === '0.0.0.0' || ip === '127.0.0.1' || ip === '::1') {
    res.status(400).json({ error: 'Cannot block loopback or wildcard address.' });
    return;
  }
  if (!isValidLocalIpOrHostname(ip) && !ip.includes(':')) {
    res.status(400).json({ error: 'Invalid IP address format.' });
    return;
  }
  const rule = hubStore.blockIpAddress(ip, reason, traceId);
  broadcastStateSync();
  res.json({ rule });
});

app.delete('/api/security/block-ip/:ip', requireAuth, (req, res) => {
  const ok = hubStore.unblockIpAddress(decodeURIComponent(req.params.ip));
  if (!ok) {
    res.status(404).json({ error: 'Blocked IP rule not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ ok: true });
});

app.post('/api/security/simulate-probe', (req, res) => {
  const raw = String(req.body?.scenario ?? 'port_scan');
  const scenario =
    raw === 'brute_force' || raw === 'rogue_wifi' || raw === 'exfiltration' || raw === 'port_scan'
      ? raw
      : 'port_scan';
  const result = hubStore.simulateAttackProbe(scenario);
  broadcastStateSync();
  res.json(result);
});

app.post('/api/security/watchlist', requireAuth, (req, res) => {
  const ipAddress = String(req.body?.ipAddress ?? '').trim();
  if (!ipAddress || (!isValidLocalIpOrHostname(ipAddress) && !ipAddress.includes(':'))) {
    res.status(400).json({ error: 'Enter a valid IPv4/IPv6 address or host to monitor.' });
    return;
  }
  const threat = hubStore.upsertWatchedThreat({
    ipAddress,
    label: typeof req.body?.label === 'string' ? req.body.label : undefined,
    notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
    traceId: typeof req.body?.traceId === 'string' ? req.body.traceId : undefined,
    autoAlertOnActivity:
      typeof req.body?.autoAlertOnActivity === 'boolean' ? req.body.autoAlertOnActivity : true,
  });
  broadcastStateSync();
  res.json({ threat });
});

app.patch('/api/security/watchlist/:id', requireAuth, (req, res) => {
  const updated = hubStore.updateWatchedThreat(req.params.id, {
    label: typeof req.body?.label === 'string' ? req.body.label : undefined,
    notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
    status:
      req.body?.status === 'watching' || req.body?.status === 'escalated' || req.body?.status === 'blocked'
        ? req.body.status
        : undefined,
    autoAlertOnActivity:
      typeof req.body?.autoAlertOnActivity === 'boolean' ? req.body.autoAlertOnActivity : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Watched threat not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ threat: updated });
});

app.post('/api/security/watchlist/:id/check', (req, res) => {
  const result = hubStore.checkWatchedThreat(req.params.id);
  if (!result) {
    res.status(404).json({ error: 'Watched threat not found.' });
    return;
  }
  broadcastStateSync();
  res.json(result);
});

app.delete('/api/security/watchlist/:id', requireAuth, (req, res) => {
  const ok = hubStore.removeWatchedThreat(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Watched threat not found.' });
    return;
  }
  broadcastStateSync();
  res.json({ ok: true });
});

// --- AI Network Assistant ---
app.post('/api/ai/chat', async (req, res) => {
  try {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    if (messages.length === 0) {
      res.status(400).json({ error: 'At least one message is required.' });
      return;
    }
    const reply = await runAssistantTurn(messages);
    broadcastStateSync();
    res.json(reply);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI assistant request failed.';
    res.status(500).json({ error: msg });
  }
});

// --- Start HTTP + WebSocket + Vite ---
async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    let boundDeviceId: string | null = null;
    let isDashboard = false;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        const type = String(msg.type ?? '');

        if (type === 'dashboard:subscribe') {
          isDashboard = true;
          dashboardClients.add(ws);
          ws.send(JSON.stringify({ event: 'state:sync', payload: hubStore.getSnapshot() }));
        } else if (type === 'agent:hello') {
          const token = String(msg.token ?? '');
          const devId = typeof msg.deviceId === 'string' ? msg.deviceId : undefined;
          const credential = typeof msg.credential === 'string' ? msg.credential : '';

          let authorized = false;
          if (token && hubStore.consumeEnrollmentToken(token)) {
            authorized = true;
          } else if (devId && credential && hubStore.verifyDeviceCredential(devId, credential)) {
            authorized = true;
          }

          if (!authorized) {
            ws.send(JSON.stringify({ type: 'agent:error', error: 'Invalid enrollment token or device credential.' }));
            ws.close();
            return;
          }

          const { device } = hubStore.registerDevice({
            id: devId,
            name: String(msg.name ?? 'Companion Device'),
            hostname: String(msg.hostname ?? 'companion.local'),
            os: (msg.os as DeviceOS) ?? 'Linux',
            ipAddress: String(msg.ipAddress ?? '192.168.1.95'),
            discoveryMethod: 'agent',
            agentConnected: true,
            cpuUsage: typeof msg.cpuUsage === 'number' ? msg.cpuUsage : null,
            memoryUsage: typeof msg.memoryUsage === 'number' ? msg.memoryUsage : null,
            isDemo: false,
            issueCredential: !devId,
          });
          hubStore.updateDeviceCapabilities(device.id, {
            deviceModel: typeof msg.deviceModel === 'string' ? msg.deviceModel : undefined,
            osVersion: typeof msg.osVersion === 'string' ? msg.osVersion : undefined,
            memoryTotalBytes:
              typeof msg.memoryTotalBytes === 'number' ? msg.memoryTotalBytes : undefined,
            memoryAvailableBytes:
              typeof msg.memoryAvailableBytes === 'number' ? msg.memoryAvailableBytes : undefined,
          });
          boundDeviceId = device.id;
          agentSockets.set(device.id, ws);
          ws.send(JSON.stringify({ type: 'agent:registered', deviceId: device.id }));
          broadcastStateSync();
        } else if (type === 'companion:join') {
          // Browser tab acting as a paired device (via QR or Companion link)
          const devId = String(msg.deviceId ?? '');
          const credential = typeof msg.credential === 'string' ? msg.credential : '';
          const exists = hubStore.getSnapshot().devices.some((d) => d.id === devId);
          if (devId && exists && (!credential || hubStore.verifyDeviceCredential(devId, credential))) {
            boundDeviceId = devId;
            agentSockets.set(devId, ws);
            hubStore.updateDeviceTelemetry(devId, { agentConnected: true, status: 'online' });
            ws.send(JSON.stringify({ type: 'companion:joined', deviceId: devId }));
            broadcastStateSync();
          } else if (devId) {
            ws.send(JSON.stringify({ type: 'companion:error', error: 'Paired device no longer exists on hub.' }));
          }
        } else if (type === 'agent:telemetry' && boundDeviceId) {
          hubStore.updateDeviceTelemetry(boundDeviceId, {
            status: 'online',
            agentConnected: true,
            cpuUsage: typeof msg.cpuUsage === 'number' ? msg.cpuUsage : null,
            memoryUsage: typeof msg.memoryUsage === 'number' ? msg.memoryUsage : null,
            uploadMbps: typeof msg.uploadMbps === 'number' ? msg.uploadMbps : 0.2,
            downloadMbps: typeof msg.downloadMbps === 'number' ? msg.downloadMbps : 0.4,
            storageUsedBytes:
              typeof msg.storageUsedBytes === 'number' ? msg.storageUsedBytes : undefined,
            storageTotalBytes:
              typeof msg.storageTotalBytes === 'number' ? msg.storageTotalBytes : undefined,
          });
          hubStore.updateDeviceCapabilities(boundDeviceId, {
            deviceModel: typeof msg.deviceModel === 'string' ? msg.deviceModel : undefined,
            osVersion: typeof msg.osVersion === 'string' ? msg.osVersion : undefined,
            memoryTotalBytes:
              typeof msg.memoryTotalBytes === 'number' ? msg.memoryTotalBytes : undefined,
            memoryAvailableBytes:
              typeof msg.memoryAvailableBytes === 'number' ? msg.memoryAvailableBytes : undefined,
            batteryLevel: typeof msg.batteryLevel === 'number' ? msg.batteryLevel : undefined,
            batteryCharging:
              typeof msg.batteryCharging === 'boolean' ? msg.batteryCharging : undefined,
          });
          broadcastStateSync();
        } else if (type === 'remote:fs_index' && boundDeviceId) {
          if (Array.isArray(msg.entries)) {
            hubStore.setDeviceRemoteIndex(
              boundDeviceId,
              msg.entries as RemoteFileEntry[],
              Array.isArray(msg.storageVolumes) ? (msg.storageVolumes as never) : undefined,
            );
            broadcastStateSync();
          }
        } else if (
          (type === 'remote:fs_list_result' || type === 'remote:fs_fetch_result') &&
          typeof msg.requestId === 'string'
        ) {
          const pending = pendingFsRequests.get(msg.requestId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingFsRequests.delete(msg.requestId);
            pending.resolve(msg);
          }
        } else if (type === 'agent:security_telemetry' && boundDeviceId) {
          hubStore.recordCompanionTelemetry(boundDeviceId, {
            ports: Array.isArray(msg.ports) ? msg.ports : undefined,
            wireless: msg.wireless && typeof msg.wireless === 'object' ? (msg.wireless as never) : undefined,
          });
          broadcastStateSync();
        } else if (type === 'remote:frame' && boundDeviceId) {
          broadcastToDashboards('remote:frame', {
            deviceId: boundDeviceId,
            dataUrl: msg.dataUrl,
            width: msg.width,
            height: msg.height,
          });
        } else if (type === 'remote:input') {
          const sessionId = String(msg.sessionId ?? '');
          const targetDeviceId = String(msg.targetDeviceId ?? '');
          const snap = hubStore.getSnapshot();
          const active = snap.remoteSessions.find(
            (s) => s.id === sessionId && s.targetDeviceId === targetDeviceId && s.status === 'active',
          );
          if (active && active.permissions.controlInput) {
            const targetWs = agentSockets.get(targetDeviceId);
            if (targetWs && targetWs.readyState === WebSocket.OPEN) {
              targetWs.send(JSON.stringify({ type: 'remote:input', payload: msg.payload }));
            }
            broadcastToDashboards('remote:input_ack', { sessionId, payload: msg.payload });
          }
        }
      } catch {
        // Ignore malformed WS message
      }
    });

    ws.on('close', () => {
      if (isDashboard) dashboardClients.delete(ws);
      if (boundDeviceId) {
        agentSockets.delete(boundDeviceId);
        hubStore.updateDeviceTelemetry(boundDeviceId, { agentConnected: false, status: 'idle' });
        broadcastStateSync();
      }
    });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server, path: '/vite-hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  setInterval(() => {
    if (dashboardClients.size === 0) return;
    const snap = hubStore.getSnapshot();
    broadcastToDashboards('security:telemetry', {
      portConnections: snap.portConnections,
      wirelessLinks: snap.wirelessLinks,
      securityAgents: snap.securityAgents,
      blockedIps: snap.blockedIps,
      watchedThreats: snap.watchedThreats,
    });
  }, 4000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Connexis Personal Network OS listening on http://localhost:${PORT}`);
  });
}

startServer();
