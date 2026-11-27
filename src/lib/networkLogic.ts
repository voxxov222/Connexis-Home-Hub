import type {
  AutomationRule,
  ConnectionQuality,
  DeviceCategory,
  DeviceOS,
  MediaKind,
  NetworkDevice,
  NotificationPreferences,
  PortConnection,
  RemoteCategoryId,
  RemoteFileEntry,
  RemoteSession,
  SecurityEvent,
  SharedFile,
  SharedFolder,
} from './types.ts';

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function isValidLocalIpOrHostname(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 253) return false;

  // IPv4 check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    return octets.every((n) => n >= 0 && n <= 255);
  }

  // Hostname / .local mDNS check (RFC 1123 style)
  if (/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(trimmed)) {
    return true;
  }

  return false;
}

export function classifyConnectionQuality(
  status: NetworkDevice['status'],
  latencyMs: number | null,
): ConnectionQuality {
  if (status === 'offline') return 'offline';
  if (latencyMs === null) return 'good';
  if (latencyMs <= 12) return 'excellent';
  if (latencyMs <= 35) return 'good';
  return 'fair';
}

export function inferDeviceCategory(os: DeviceOS): DeviceCategory {
  if (os === 'Android' || os === 'iOS') return 'mobile';
  if (os === 'NAS') return 'storage';
  if (os === 'Smart Home') return 'smart';
  return 'computer';
}

export function detectMediaKind(mimeType: string, fileName: string): MediaKind {
  const mime = mimeType.toLowerCase();
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(ext)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'm4a'].includes(ext)) {
    return 'audio';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/pdf' ||
    mime === 'application/json' ||
    ['txt', 'md', 'json', 'csv', 'pdf', 'ts', 'tsx', 'js', 'log'].includes(ext)
  ) {
    return 'document';
  }
  return 'other';
}

export function canDeviceAccessFolder(folder: SharedFolder, deviceId: string): boolean {
  if (folder.ownerDeviceId === deviceId) return true;
  return folder.allowedDeviceIds.includes(deviceId);
}

export function calculateStorageSummary(
  devices: NetworkDevice[],
  files: SharedFile[],
): {
  totalCapacityBytes: number;
  totalUsedBytes: number;
  sharedFilesBytes: number;
  sharedFilesCount: number;
} {
  let totalCapacityBytes = 0;
  let totalUsedBytes = 0;
  for (const d of devices) {
    if (d.storageTotalBytes && d.storageTotalBytes > 0) {
      totalCapacityBytes += d.storageTotalBytes;
      totalUsedBytes += d.storageUsedBytes ?? 0;
    }
  }
  const sharedFilesBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
  return {
    totalCapacityBytes,
    totalUsedBytes,
    sharedFilesBytes,
    sharedFilesCount: files.length,
  };
}

export interface SecurityAuditSummary {
  score: number;
  label: 'Protected' | 'Attention Needed' | 'Action Required';
  trustedCount: number;
  pendingCount: number;
  quarantinedCount: number;
  activeRemoteSessions: number;
  unencryptedOnlineCount: number;
  findings: Array<{ severity: 'info' | 'warning' | 'critical'; message: string }>;
}

export function assessNetworkSecurity(
  devices: NetworkDevice[],
  remoteSessions: RemoteSession[],
  adminClaimed: boolean,
): SecurityAuditSummary {
  const trustedCount = devices.filter((d) => d.trustState === 'trusted').length;
  const pendingCount = devices.filter((d) => d.trustState === 'pending').length;
  const quarantinedCount = devices.filter((d) => d.trustState === 'quarantined').length;
  const activeRemoteSessions = remoteSessions.filter((s) => s.status === 'active').length;
  const unencryptedOnlineCount = devices.filter(
    (d) => d.status === 'online' && !d.encryptionProtocol.includes('TLS') && !d.encryptionProtocol.includes('Local'),
  ).length;

  const findings: Array<{ severity: 'info' | 'warning' | 'critical'; message: string }> = [];
  let score = 100;

  if (!adminClaimed) {
    score -= 15;
    findings.push({
      severity: 'warning',
      message: 'Hub administrator passcode has not been claimed yet. Claim an admin passcode in Settings to lock remote operations.',
    });
  }
  if (pendingCount > 0) {
    score -= pendingCount * 12;
    findings.push({
      severity: 'warning',
      message: `${pendingCount} unverified device${pendingCount === 1 ? ' is' : 's are'} waiting for trust approval.`,
    });
  }
  if (quarantinedCount > 0) {
    score -= quarantinedCount * 8;
    findings.push({
      severity: 'critical',
      message: `${quarantinedCount} device${quarantinedCount === 1 ? ' is' : 's are'} currently quarantined from shared folders and remote control.`,
    });
  }
  if (unencryptedOnlineCount > 0) {
    score -= unencryptedOnlineCount * 10;
    findings.push({
      severity: 'warning',
      message: `${unencryptedOnlineCount} online device${unencryptedOnlineCount === 1 ? '' : 's'} lack encrypted companion transport.`,
    });
  }
  if (findings.length === 0) {
    findings.push({
      severity: 'info',
      message: 'All enrolled devices are verified and operating on encrypted transport.',
    });
  }

  const clamped = Math.max(0, Math.min(100, score));
  const label: SecurityAuditSummary['label'] =
    clamped >= 85 ? 'Protected' : clamped >= 65 ? 'Attention Needed' : 'Action Required';

  return {
    score: clamped,
    label,
    trustedCount,
    pendingCount,
    quarantinedCount,
    activeRemoteSessions,
    unencryptedOnlineCount,
    findings,
  };
}

export function evaluateAutomationRules(
  rules: AutomationRule[],
  eventType: AutomationRule['triggerType'],
  context: { deviceId?: string; folderId?: string; bandwidthMbps?: number },
): AutomationRule[] {
  return rules.filter((rule) => {
    if (!rule.enabled) return false;
    if (rule.triggerType !== eventType) return false;
    if (rule.triggerDeviceId && context.deviceId && rule.triggerDeviceId !== context.deviceId) {
      return false;
    }
    return true;
  });
}

export function sanitizeFileName(name: string): string {
  const base = name.replace(/[/\\?%*:|"<>]/g, '_').trim();
  return base || 'untitled_file';
}

export function parseProcNetHexAddress(
  hexAddrPort: string,
  isIpv6 = false,
): { address: string; port: number } {
  const [rawAddr = '', rawPort = '0'] = hexAddrPort.trim().split(':');
  const port = Number.parseInt(rawPort, 16) || 0;

  if (!isIpv6 && rawAddr.length === 8) {
    // /proc/net/tcp stores IPv4 in little-endian 32-bit hex
    const b3 = Number.parseInt(rawAddr.slice(0, 2), 16);
    const b2 = Number.parseInt(rawAddr.slice(2, 4), 16);
    const b1 = Number.parseInt(rawAddr.slice(4, 6), 16);
    const b0 = Number.parseInt(rawAddr.slice(6, 8), 16);
    if ([b0, b1, b2, b3].every((n) => !Number.isNaN(n))) {
      return { address: `${b0}.${b1}.${b2}.${b3}`, port };
    }
  }

  if (isIpv6 && rawAddr.length === 32) {
    if (rawAddr === '00000000000000000000000000000000') {
      return { address: '::', port };
    }
    if (rawAddr === '00000000000000000000000001000000') {
      return { address: '::1', port };
    }
    if (rawAddr.startsWith('0000000000000000FFFF0000')) {
      const v4 = rawAddr.slice(24);
      const b3 = Number.parseInt(v4.slice(0, 2), 16);
      const b2 = Number.parseInt(v4.slice(2, 4), 16);
      const b1 = Number.parseInt(v4.slice(4, 6), 16);
      const b0 = Number.parseInt(v4.slice(6, 8), 16);
      return { address: `${b0}.${b1}.${b2}.${b3}`, port };
    }
    return { address: '::*', port };
  }

  return { address: '0.0.0.0', port };
}

export function mapProcNetTcpState(hexState: string): PortConnection['state'] {
  switch (hexState.trim().toUpperCase()) {
    case '01':
      return 'ESTABLISHED';
    case '03':
      return 'SYN_RECV';
    case '06':
      return 'TIME_WAIT';
    case '07':
      return 'OPEN';
    case '08':
      return 'CLOSE_WAIT';
    case '0A':
      return 'LISTEN';
    default:
      return 'OTHER';
  }
}

const KNOWN_PORT_LABELS: Record<number, string> = {
  22: 'SSH',
  53: 'DNS',
  80: 'HTTP',
  139: 'NetBIOS',
  443: 'HTTPS / TLS',
  445: 'SMB File Share',
  1900: 'SSDP / UPnP',
  3000: 'Connexis Hub',
  3389: 'RDP Remote Desktop',
  5353: 'mDNS / Bonjour',
  5432: 'PostgreSQL',
  8080: 'HTTP Proxy',
};

const RISKY_PORTS = new Set([23, 2323, 4444, 5555, 5900, 6667, 7547, 31337]);

export function classifyPortRisk(
  port: number,
  state: PortConnection['state'],
  localAddress: string,
  remoteAddress: string,
): { riskLevel: PortConnection['riskLevel']; serviceLabel: string; riskReason?: string } {
  const serviceLabel = KNOWN_PORT_LABELS[port] ?? (port >= 49152 ? 'Ephemeral' : `Port ${port}`);

  if (RISKY_PORTS.has(port)) {
    return {
      riskLevel: 'suspicious',
      serviceLabel,
      riskReason: `Flagged high-risk port ${port} (${state})`,
    };
  }
  if (state === 'SYN_RECV') {
    return {
      riskLevel: 'suspicious',
      serviceLabel,
      riskReason: `Half-open SYN_RECV handshake from ${remoteAddress}`,
    };
  }
  if (
    state === 'LISTEN' &&
    (localAddress === '0.0.0.0' || localAddress === '::') &&
    (port === 22 || port === 445 || port === 3389)
  ) {
    return {
      riskLevel: 'elevated',
      serviceLabel,
      riskReason: `Wildcard external listener on ${serviceLabel}`,
    };
  }
  return { riskLevel: 'safe', serviceLabel };
}

export function shouldShowNotificationToast(
  event: SecurityEvent,
  prefs: NotificationPreferences,
): boolean {
  if (!prefs.enableLivePopups) return false;
  if (prefs.minimumSeverity === 'critical_only' && event.severity !== 'critical') return false;
  if (prefs.minimumSeverity === 'warning_critical' && event.severity === 'info') return false;

  if (event.category === 'port_alert' && !prefs.categories.ports) return false;
  if (event.category === 'wireless_alert' && !prefs.categories.wireless) return false;
  if (
    (event.category === 'intrusion' || event.category === 'auth' || event.category === 'policy') &&
    !prefs.categories.intrusion
  ) {
    return false;
  }
  if (
    (event.category === 'enrollment' ||
      event.category === 'remote_access' ||
      event.category === 'network_scan' ||
      event.category === 'file_share') &&
    !prefs.categories.enrollment
  ) {
    return false;
  }
  return true;
}

const GLOBAL_GEO_ORIGINS: Array<{ lat: number; lon: number; city: string; country: string; asn: string }> = [
  { lat: 50.1109, lon: 8.6821, city: 'Frankfurt', country: 'DE', asn: 'AS24940 · Hetzner Online' },
  { lat: 51.5074, lon: -0.1278, city: 'London', country: 'UK', asn: 'AS16509 · Cloud Edge UK' },
  { lat: 35.6762, lon: 139.6503, city: 'Tokyo', country: 'JP', asn: 'AS45102 · Tokyo Transit' },
  { lat: 1.3521, lon: 103.8198, city: 'Singapore', country: 'SG', asn: 'AS13335 · SG Edge Relay' },
  { lat: 52.3676, lon: 4.9041, city: 'Amsterdam', country: 'NL', asn: 'AS60068 · NL Datacenter' },
  { lat: 39.0438, lon: -77.4874, city: 'Ashburn', country: 'US', asn: 'AS14618 · US-East Backbone' },
  { lat: -23.5505, lon: -46.6333, city: 'São Paulo', country: 'BR', asn: 'AS28573 · BR IXP' },
  { lat: 52.2297, lon: 21.0122, city: 'Warsaw', country: 'PL', asn: 'AS5617 · Central-East IX' },
  { lat: 37.5665, lon: 126.978, city: 'Seoul', country: 'KR', asn: 'AS4766 · KR Telecom' },
  { lat: -33.8688, lon: 151.2093, city: 'Sydney', country: 'AU', asn: 'AS1221 · AU Edge Hub' },
];

export const HUB_DEFAULT_GEO: { lat: number; lon: number; city: string; country: string } = {
  lat: 37.7749,
  lon: -122.4194,
  city: 'San Francisco',
  country: 'US (Home Hub)',
};

export function resolveIpGeoLocation(ip: string): {
  lat: number;
  lon: number;
  city: string;
  country: string;
  asn: string;
  isLocal: boolean;
} {
  const clean = ip.replace('::ffff:', '').trim();
  const isPrivate =
    !clean ||
    clean === '0.0.0.0' ||
    clean === '127.0.0.1' ||
    clean === '::' ||
    clean === '::1' ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(clean);

  if (isPrivate) {
    return {
      lat: HUB_DEFAULT_GEO.lat,
      lon: HUB_DEFAULT_GEO.lon,
      city: 'Local LAN',
      country: 'HOME',
      asn: 'RFC1918 · Connexis Mesh',
      isLocal: true,
    };
  }

  // Deterministic documentation test prefixes + hashed global distribution
  if (clean.startsWith('198.51.100.')) {
    return { ...GLOBAL_GEO_ORIGINS[0], isLocal: false };
  }
  if (clean.startsWith('192.0.2.')) {
    return { ...GLOBAL_GEO_ORIGINS[7], isLocal: false };
  }
  if (clean.startsWith('203.0.113.')) {
    return { ...GLOBAL_GEO_ORIGINS[2], isLocal: false };
  }

  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  const region = GLOBAL_GEO_ORIGINS[hash % GLOBAL_GEO_ORIGINS.length];
  const jitterLat = ((hash % 9) - 4) * 0.45;
  const jitterLon = (((hash >> 4) % 9) - 4) * 0.55;
  return {
    lat: Number((region.lat + jitterLat).toFixed(4)),
    lon: Number((region.lon + jitterLon).toFixed(4)),
    city: region.city,
    country: region.country,
    asn: region.asn,
    isLocal: false,
  };
}

export function classifyPortTrafficIntensity(input: {
  txKbps: number;
  rxKbps: number;
  remoteAddress: string;
  riskLevel: PortConnection['riskLevel'];
  localPort: number;
  state: PortConnection['state'];
}): {
  txKbps: number;
  rxKbps: number;
  bandwidthIntensity: number;
  trafficAnomaly: PortConnection['trafficAnomaly'];
  anomalyReason?: string;
} {
  const tx = Math.max(0, Math.round(input.txKbps));
  const rx = Math.max(0, Math.round(input.rxKbps));
  const total = tx + rx;
  // Scale 0..100 logarithmically/smoothly up to ~12,000 Kbps (12 Mbps socket)
  const bandwidthIntensity = Math.min(
    100,
    Math.max(input.state === 'LISTEN' ? 4 : 8, Math.round((Math.log10(total + 10) / Math.log10(12000)) * 100)),
  );

  const isExternal =
    Boolean(input.remoteAddress) &&
    input.remoteAddress !== '0.0.0.0' &&
    input.remoteAddress !== '::' &&
    input.remoteAddress !== '127.0.0.1' &&
    input.remoteAddress !== '::1' &&
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(input.remoteAddress);

  if (
    (tx >= 1800 && tx > rx * 3 && isExternal) ||
    (tx >= 1200 && input.riskLevel === 'suspicious')
  ) {
    return {
      txKbps: tx,
      rxKbps: rx,
      bandwidthIntensity: Math.max(bandwidthIntensity, 78),
      trafficAnomaly: 'exfiltration_suspected',
      anomalyReason: `Asymmetric outbound egress (${tx.toLocaleString()} Kbps TX vs ${rx.toLocaleString()} Kbps RX) to ${input.remoteAddress} on port ${input.localPort}`,
    };
  }

  if (total >= 3500 || (input.riskLevel === 'suspicious' && total >= 300)) {
    return {
      txKbps: tx,
      rxKbps: rx,
      bandwidthIntensity: Math.max(bandwidthIntensity, 64),
      trafficAnomaly: 'spike',
      anomalyReason: `Unusual socket bandwidth burst (${total.toLocaleString()} Kbps total) on port ${input.localPort}`,
    };
  }

  return {
    txKbps: tx,
    rxKbps: rx,
    bandwidthIntensity,
    trafficAnomaly: 'normal',
  };
}

export interface HeatmapConnectionLink {
  key: string;
  primaryConnId: string;
  protocol: PortConnection['protocol'];
  localPort: number;
  portLabel: string;
  serviceLabel: string;
  deviceName: string;
  sourceIp: string;
  sourceLabel: string;
  riskTier: 'critical' | 'warning' | 'normal';
  trafficAnomaly: PortConnection['trafficAnomaly'];
  txKbps: number;
  rxKbps: number;
  totalKbps: number;
  bandwidthIntensity: number;
  socketCount: number;
  reason?: string;
}

export function buildPortHeatmapModel(
  connections: PortConnection[],
  opts?: { riskFilter?: 'all' | 'elevated_plus' | 'critical_only'; maxRows?: number },
): HeatmapConnectionLink[] {
  const maxRows = opts?.maxRows ?? 10;
  const riskFilter = opts?.riskFilter ?? 'all';
  const buckets = new Map<string, HeatmapConnectionLink>();

  for (const conn of connections) {
    const riskTier: HeatmapConnectionLink['riskTier'] =
      conn.trafficAnomaly === 'exfiltration_suspected' || conn.riskLevel === 'suspicious'
        ? 'critical'
        : conn.trafficAnomaly === 'spike' || conn.riskLevel === 'elevated'
          ? 'warning'
          : 'normal';

    if (riskFilter === 'critical_only' && riskTier !== 'critical') continue;
    if (riskFilter === 'elevated_plus' && riskTier === 'normal') continue;

    const hasRemotePeer =
      Boolean(conn.remoteAddress) &&
      conn.remoteAddress !== '0.0.0.0' &&
      conn.remoteAddress !== '::';
    const sourceIp = hasRemotePeer ? conn.remoteAddress : conn.localAddress;
    const sourceLabel = hasRemotePeer ? conn.remoteAddress : `${conn.deviceName} (${conn.state})`;
    const key = `${conn.protocol}:${conn.localPort}:${conn.deviceId}:${sourceIp}:${riskTier}`;
    const totalKbps = conn.txKbps + conn.rxKbps;

    const existing = buckets.get(key);
    if (existing) {
      existing.txKbps += conn.txKbps;
      existing.rxKbps += conn.rxKbps;
      existing.totalKbps += totalKbps;
      existing.bandwidthIntensity = Math.max(existing.bandwidthIntensity, conn.bandwidthIntensity);
      existing.socketCount += 1;
      if (!existing.reason && (conn.anomalyReason || conn.riskReason)) {
        existing.reason = conn.anomalyReason || conn.riskReason;
      }
    } else {
      buckets.set(key, {
        key,
        primaryConnId: conn.id,
        protocol: conn.protocol,
        localPort: conn.localPort,
        portLabel: `${conn.protocol} :${conn.localPort}`,
        serviceLabel: conn.serviceLabel,
        deviceName: conn.deviceName,
        sourceIp,
        sourceLabel,
        riskTier,
        trafficAnomaly: conn.trafficAnomaly,
        txKbps: conn.txKbps,
        rxKbps: conn.rxKbps,
        totalKbps,
        bandwidthIntensity: conn.bandwidthIntensity,
        socketCount: 1,
        reason: conn.anomalyReason || conn.riskReason,
      });
    }
  }

  const tierWeight = (t: HeatmapConnectionLink['riskTier']) =>
    t === 'critical' ? 3 : t === 'warning' ? 2 : 1;

  return Array.from(buckets.values())
    .sort((a, b) => {
      const tw = tierWeight(b.riskTier) - tierWeight(a.riskTier);
      if (tw !== 0) return tw;
      return b.totalKbps - a.totalKbps;
    })
    .slice(0, maxRows);
}

export function normalizeRemotePath(rawPath: string): {
  valid: boolean;
  path: string;
  segments: string[];
} {
  const input = (rawPath || '/').trim().replace(/\\/g, '/');
  if (input.includes('\0')) {
    return { valid: false, path: '/', segments: [] };
  }
  const rawSegments = input.split('/').filter((s) => s.length > 0);
  for (const seg of rawSegments) {
    if (seg === '..' || seg === '.') {
      return { valid: false, path: '/', segments: [] };
    }
  }
  const normalized = '/' + rawSegments.join('/');
  return {
    valid: true,
    path: normalized,
    segments: rawSegments,
  };
}

export function getParentRemotePath(currentPath: string): string {
  const norm = normalizeRemotePath(currentPath);
  if (!norm.valid || norm.segments.length <= 1) return '/';
  return '/' + norm.segments.slice(0, -1).join('/');
}

export function filterAndSortRemoteEntries(
  entries: RemoteFileEntry[],
  opts?: {
    query?: string;
    folderPath?: string;
    category?: RemoteCategoryId | 'all';
    volumeId?: string;
  },
): RemoteFileEntry[] {
  const query = (opts?.query ?? '').trim().toLowerCase();
  const folderPath = opts?.folderPath ? normalizeRemotePath(opts.folderPath).path : undefined;
  const category = opts?.category;
  const volumeId = opts?.volumeId;

  return entries
    .filter((entry) => {
      if (volumeId && entry.volumeId !== volumeId) return false;
      if (category && category !== 'all' && entry.category !== category) {
        // When browsing an explicit nested folder inside internal/sd, match parent folder path
        if (!folderPath || folderPath === '/') return false;
      }
      if (folderPath !== undefined) {
        if (query) {
          // Search across the current folder subtree when query is entered
          const prefix = folderPath === '/' ? '/' : folderPath + '/';
          if (folderPath !== '/' && entry.path !== folderPath && !entry.path.startsWith(prefix)) {
            return false;
          }
        } else {
          // Direct children of folderPath
          const lastSlash = entry.path.lastIndexOf('/');
          const parent = lastSlash <= 0 ? '/' : entry.path.slice(0, lastSlash);
          if (parent !== folderPath) return false;
        }
      }
      if (query && !entry.name.toLowerCase().includes(query) && !entry.path.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
}

export function summarizeRemoteSelection(
  entries: RemoteFileEntry[],
  selectedIds: string[],
): {
  count: number;
  fileCount: number;
  folderCount: number;
  totalBytes: number;
} {
  const idSet = new Set(selectedIds);
  let count = 0;
  let fileCount = 0;
  let folderCount = 0;
  let totalBytes = 0;
  for (const entry of entries) {
    if (!idSet.has(entry.id)) continue;
    count += 1;
    if (entry.kind === 'folder') folderCount += 1;
    else fileCount += 1;
    totalBytes += Math.max(0, entry.sizeBytes || 0);
  }
  return { count, fileCount, folderCount, totalBytes };
}

export function formatTransferSpeed(bytesPerSec: number | null | undefined): string {
  if (!bytesPerSec || bytesPerSec <= 0 || Number.isNaN(bytesPerSec)) {
    return '0 B/s';
  }
  return `${formatBytes(bytesPerSec)}/s`;
}



