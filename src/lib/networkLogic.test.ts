import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessNetworkSecurity,
  calculateStorageSummary,
  canDeviceAccessFolder,
  classifyConnectionQuality,
  classifyPortRisk,
  classifyPortTrafficIntensity,
  detectMediaKind,
  evaluateAutomationRules,
  formatBytes,
  isValidLocalIpOrHostname,
  mapProcNetTcpState,
  parseProcNetHexAddress,
  resolveIpGeoLocation,
  sanitizeFileName,
  shouldShowNotificationToast,
} from './networkLogic.ts';
import type {
  AutomationRule,
  NetworkDevice,
  NotificationPreferences,
  RemoteSession,
  SecurityEvent,
  SharedFile,
  SharedFolder,
} from './types.ts';

test('isValidLocalIpOrHostname validates IPv4 and local hostnames accurately', () => {
  assert.equal(isValidLocalIpOrHostname('192.168.1.42'), true);
  assert.equal(isValidLocalIpOrHostname('workstation.local'), true);
  assert.equal(isValidLocalIpOrHostname('nas-01'), true);
  assert.equal(isValidLocalIpOrHostname('999.168.1.1'), false);
  assert.equal(isValidLocalIpOrHostname(''), false);
  assert.equal(isValidLocalIpOrHostname('bad host name!'), false);
});

test('classifyConnectionQuality maps status and latency thresholds', () => {
  assert.equal(classifyConnectionQuality('offline', 5), 'offline');
  assert.equal(classifyConnectionQuality('online', 4), 'excellent');
  assert.equal(classifyConnectionQuality('online', 24), 'good');
  assert.equal(classifyConnectionQuality('idle', 85), 'fair');
});

test('formatBytes formats storage values with predictable units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1024 * 1024 * 25), '25 MB');
  assert.equal(formatBytes(1024 * 1024 * 1024 * 2.5), '2.5 GB');
});

test('detectMediaKind categorizes images, videos, audio, and documents', () => {
  assert.equal(detectMediaKind('image/png', 'photo.png'), 'image');
  assert.equal(detectMediaKind('video/mp4', 'clip.mp4'), 'video');
  assert.equal(detectMediaKind('audio/mpeg', 'track.mp3'), 'audio');
  assert.equal(detectMediaKind('application/json', 'config.json'), 'document');
  assert.equal(detectMediaKind('application/octet-stream', 'archive.bin'), 'other');
});

test('canDeviceAccessFolder enforces owner and allowlist permissions', () => {
  const folder: SharedFolder = {
    id: 'f1',
    name: 'Family Media',
    description: 'Shared photos',
    ownerDeviceId: 'dev-1',
    allowedDeviceIds: ['dev-2'],
    accessLevel: 'read-write',
    createdAt: new Date().toISOString(),
  };
  assert.equal(canDeviceAccessFolder(folder, 'dev-1'), true);
  assert.equal(canDeviceAccessFolder(folder, 'dev-2'), true);
  assert.equal(canDeviceAccessFolder(folder, 'dev-3'), false);
});

test('assessNetworkSecurity flags pending devices and unclaimed admin', () => {
  const devices: NetworkDevice[] = [
    {
      id: 'd1',
      name: 'Desktop',
      hostname: 'desktop.local',
      os: 'Windows 11',
      category: 'computer',
      ipAddress: '192.168.1.10',
      discoveryMethod: 'agent',
      status: 'online',
      trustState: 'trusted',
      connectionQuality: 'excellent',
      latencyMs: 3,
      uploadMbps: 12,
      downloadMbps: 85,
      cpuUsage: 22,
      memoryUsage: 48,
      storageUsedBytes: 1000,
      storageTotalBytes: 2000,
      agentConnected: true,
      remoteControlAuthorized: true,
      encryptionProtocol: 'TLS 1.3 / WSS',
      isDemo: false,
      lastSeenAt: new Date().toISOString(),
      sharedFolderIds: [],
    },
    {
      id: 'd2',
      name: 'Guest Phone',
      hostname: 'guest-phone.local',
      os: 'Android',
      category: 'mobile',
      ipAddress: '192.168.1.88',
      discoveryMethod: 'mdns',
      status: 'online',
      trustState: 'pending',
      connectionQuality: 'good',
      latencyMs: 18,
      uploadMbps: 1,
      downloadMbps: 5,
      cpuUsage: null,
      memoryUsage: null,
      storageUsedBytes: null,
      storageTotalBytes: null,
      agentConnected: false,
      remoteControlAuthorized: false,
      encryptionProtocol: 'Pending',
      isDemo: false,
      lastSeenAt: new Date().toISOString(),
      sharedFolderIds: [],
    },
  ];
  const sessions: RemoteSession[] = [];
  const audit = assessNetworkSecurity(devices, sessions, false);
  assert.equal(audit.pendingCount, 1);
  assert.ok(audit.score < 85);
  assert.equal(audit.findings.length >= 2, true);
});

test('evaluateAutomationRules matches enabled triggers and device filters', () => {
  const rules: AutomationRule[] = [
    {
      id: 'r1',
      name: 'Backup Phone Photos',
      enabled: true,
      triggerType: 'device_online',
      triggerDeviceId: 'dev-phone',
      conditionLabel: 'On LAN reconnect',
      actionType: 'sync_folder',
      runCount: 0,
    },
    {
      id: 'r2',
      name: 'Disabled Rule',
      enabled: false,
      triggerType: 'device_online',
      conditionLabel: 'Any',
      actionType: 'notify_user',
      runCount: 0,
    },
  ];
  assert.equal(evaluateAutomationRules(rules, 'device_online', { deviceId: 'dev-phone' }).length, 1);
  assert.equal(evaluateAutomationRules(rules, 'device_online', { deviceId: 'dev-other' }).length, 0);
});

test('calculateStorageSummary and sanitizeFileName work accurately', () => {
  const files: SharedFile[] = [
    {
      id: 'file-1',
      folderId: 'f1',
      name: 'notes.txt',
      mimeType: 'text/plain',
      sizeBytes: 2048,
      uploadedByDeviceId: 'd1',
      storageKey: 'notes.txt',
      createdAt: new Date().toISOString(),
      mediaType: 'document',
    },
  ];
  const summary = calculateStorageSummary([], files);
  assert.equal(summary.sharedFilesBytes, 2048);
  assert.equal(summary.sharedFilesCount, 1);
  assert.equal(sanitizeFileName('../../etc/passwd'), '.._.._etc_passwd');
});

test('parseProcNetHexAddress and mapProcNetTcpState decode Linux socket tables', () => {
  assert.deepEqual(parseProcNetHexAddress('0100007F:0BB8'), { address: '127.0.0.1', port: 3000 });
  assert.deepEqual(parseProcNetHexAddress('00000000:0016'), { address: '0.0.0.0', port: 22 });
  assert.deepEqual(
    parseProcNetHexAddress('00000000000000000000000001000000:01BB', true),
    { address: '::1', port: 443 },
  );
  assert.equal(mapProcNetTcpState('0A'), 'LISTEN');
  assert.equal(mapProcNetTcpState('01'), 'ESTABLISHED');
  assert.equal(mapProcNetTcpState('03'), 'SYN_RECV');
});

test('classifyPortRisk identifies risky ports, SYN_RECV, and external listeners', () => {
  const suspicious = classifyPortRisk(4444, 'LISTEN', '0.0.0.0', '0.0.0.0');
  assert.equal(suspicious.riskLevel, 'suspicious');

  const synRecv = classifyPortRisk(3000, 'SYN_RECV', '192.168.1.2', '198.51.100.7');
  assert.equal(synRecv.riskLevel, 'suspicious');

  const elevated = classifyPortRisk(22, 'LISTEN', '0.0.0.0', '0.0.0.0');
  assert.equal(elevated.riskLevel, 'elevated');

  const safe = classifyPortRisk(3000, 'LISTEN', '127.0.0.1', '0.0.0.0');
  assert.equal(safe.riskLevel, 'safe');
  assert.equal(safe.serviceLabel, 'Connexis Hub');
});

test('shouldShowNotificationToast honors severity and category filters', () => {
  const prefs: NotificationPreferences = {
    enableLivePopups: true,
    minimumSeverity: 'warning_critical',
    autoDismissSeconds: 6,
    soundChime: false,
    categories: {
      ports: true,
      wireless: false,
      intrusion: true,
      enrollment: true,
    },
  };
  const infoEvt: SecurityEvent = {
    id: 'e1',
    timestamp: new Date().toISOString(),
    severity: 'info',
    category: 'port_alert',
    title: 'Port check',
    description: 'Clean',
    actor: 'Watcher',
  };
  const wirelessEvt: SecurityEvent = {
    ...infoEvt,
    id: 'e2',
    severity: 'critical',
    category: 'wireless_alert',
  };
  const intrusionEvt: SecurityEvent = {
    ...infoEvt,
    id: 'e3',
    severity: 'critical',
    category: 'intrusion',
  };
  assert.equal(shouldShowNotificationToast(infoEvt, prefs), false);
  assert.equal(shouldShowNotificationToast(wirelessEvt, prefs), false);
  assert.equal(shouldShowNotificationToast(intrusionEvt, prefs), true);
});

test('resolveIpGeoLocation distinguishes LAN addresses from global threat origins', () => {
  const lan = resolveIpGeoLocation('192.168.1.44');
  assert.equal(lan.isLocal, true);
  assert.equal(lan.country, 'HOME');

  const frankfurt = resolveIpGeoLocation('198.51.100.84');
  assert.equal(frankfurt.isLocal, false);
  assert.equal(frankfurt.city, 'Frankfurt');
  assert.equal(frankfurt.country, 'DE');

  const tokyo = resolveIpGeoLocation('203.0.113.91');
  assert.equal(tokyo.isLocal, false);
  assert.equal(tokyo.city, 'Tokyo');
});

test('classifyPortTrafficIntensity detects exfiltration and unusual traffic spikes', () => {
  const exfil = classifyPortTrafficIntensity({
    txKbps: 6400,
    rxKbps: 180,
    remoteAddress: '203.0.113.91',
    riskLevel: 'elevated',
    localPort: 8443,
    state: 'ESTABLISHED',
  });
  assert.equal(exfil.trafficAnomaly, 'exfiltration_suspected');
  assert.ok(exfil.bandwidthIntensity >= 78);

  const spike = classifyPortTrafficIntensity({
    txKbps: 1400,
    rxKbps: 2800,
    remoteAddress: '192.168.1.50',
    riskLevel: 'safe',
    localPort: 445,
    state: 'ESTABLISHED',
  });
  assert.equal(spike.trafficAnomaly, 'spike');

  const normal = classifyPortTrafficIntensity({
    txKbps: 42,
    rxKbps: 120,
    remoteAddress: '192.168.1.12',
    riskLevel: 'safe',
    localPort: 3000,
    state: 'ESTABLISHED',
  });
  assert.equal(normal.trafficAnomaly, 'normal');
});


