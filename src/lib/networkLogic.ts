import type {
  AutomationRule,
  ConnectionQuality,
  DeviceCategory,
  DeviceOS,
  MediaKind,
  NetworkDevice,
  RemoteSession,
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
