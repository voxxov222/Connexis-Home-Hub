import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessNetworkSecurity,
  buildPortHeatmapModel,
  calculateStorageSummary,
  canDeviceAccessFolder,
  classifyConnectionQuality,
  classifyPortRisk,
  classifyPortTrafficIntensity,
  detectMediaKind,
  evaluateAutomationRules,
  filterAndSortRemoteEntries,
  formatBytes,
  formatTransferSpeed,
  getParentRemotePath,
  isValidLocalIpOrHostname,
  mapProcNetTcpState,
  normalizeRemotePath,
  parseProcNetHexAddress,
  resolveIpGeoLocation,
  sanitizeFileName,
  shouldShowNotificationToast,
  summarizeRemoteSelection,
} from './networkLogic.ts';
import type {
  AutomationRule,
  NetworkDevice,
  NotificationPreferences,
  PortConnection,
  RemoteFileEntry,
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

test('buildPortHeatmapModel groups duplicate sockets and prioritizes suspicious spikes', () => {
  const sampleConns: PortConnection[] = [
    {
      id: 'c1',
      protocol: 'TCP',
      localAddress: '127.0.0.1',
      localPort: 3000,
      remoteAddress: '127.0.0.1',
      remotePort: 51001,
      state: 'ESTABLISHED',
      deviceId: 'dev-hub',
      deviceName: 'Connexis Hub',
      interfaceType: 'loopback',
      serviceLabel: 'Connexis Hub',
      riskLevel: 'safe',
      txKbps: 120,
      rxKbps: 200,
      bandwidthIntensity: 24,
      trafficAnomaly: 'normal',
      source: 'host',
    },
    {
      id: 'c2',
      protocol: 'TCP',
      localAddress: '127.0.0.1',
      localPort: 3000,
      remoteAddress: '127.0.0.1',
      remotePort: 51002,
      state: 'ESTABLISHED',
      deviceId: 'dev-hub',
      deviceName: 'Connexis Hub',
      interfaceType: 'loopback',
      serviceLabel: 'Connexis Hub',
      riskLevel: 'safe',
      txKbps: 80,
      rxKbps: 100,
      bandwidthIntensity: 20,
      trafficAnomaly: 'normal',
      source: 'host',
    },
    {
      id: 'c3',
      protocol: 'TCP',
      localAddress: '192.168.1.50',
      localPort: 8443,
      remoteAddress: '203.0.113.91',
      remotePort: 51920,
      state: 'ESTABLISHED',
      deviceId: 'dev-nas',
      deviceName: 'Vault NAS',
      interfaceType: 'ethernet',
      serviceLabel: 'Exfil Channel',
      riskLevel: 'suspicious',
      txKbps: 7850,
      rxKbps: 140,
      bandwidthIntensity: 96,
      trafficAnomaly: 'exfiltration_suspected',
      source: 'demo',
    },
    {
      id: 'c4',
      protocol: 'TCP',
      localAddress: '192.168.1.14',
      localPort: 3389,
      remoteAddress: '169.254.8.1',
      remotePort: 60120,
      state: 'ESTABLISHED',
      deviceId: 'dev-win',
      deviceName: 'Studio Desktop',
      interfaceType: 'ethernet',
      serviceLabel: 'RDP Stream',
      riskLevel: 'safe',
      txKbps: 2100,
      rxKbps: 5200,
      bandwidthIntensity: 88,
      trafficAnomaly: 'spike',
      source: 'demo',
    },
  ];

  const all = buildPortHeatmapModel(sampleConns);
  assert.equal(all.length, 3);
  assert.equal(all[0].riskTier, 'critical');
  assert.equal(all[0].localPort, 8443);
  assert.equal(all[1].riskTier, 'warning');
  assert.equal(all[2].socketCount, 2);
  assert.equal(all[2].totalKbps, 500);

  const criticalOnly = buildPortHeatmapModel(sampleConns, { riskFilter: 'critical_only' });
  assert.equal(criticalOnly.length, 1);
  assert.equal(criticalOnly[0].sourceIp, '203.0.113.91');
});

test('normalizeRemotePath and getParentRemotePath enforce safe POSIX traversal rules', () => {
  assert.deepEqual(normalizeRemotePath('/DCIM//Camera/'), {
    valid: true,
    path: '/DCIM/Camera',
    segments: ['DCIM', 'Camera'],
  });
  assert.equal(normalizeRemotePath('/DCIM/../../etc/passwd').valid, false);
  assert.equal(normalizeRemotePath('/foo/\0bar').valid, false);
  assert.equal(getParentRemotePath('/DCIM/Camera'), '/DCIM');
  assert.equal(getParentRemotePath('/DCIM'), '/');
});

test('filterAndSortRemoteEntries sorts folders before files and filters by path and query', () => {
  const entries: RemoteFileEntry[] = [
    {
      id: 'f1',
      name: 'IMG_20261127_0930.jpg',
      path: '/DCIM/Camera/IMG_20261127_0930.jpg',
      kind: 'file',
      sizeBytes: 12_400_000,
      mimeType: 'image/jpeg',
      modifiedAt: '2026-11-27T09:30:00Z',
      volumeId: 'internal',
      category: 'pictures',
    },
    {
      id: 'd1',
      name: 'RAW',
      path: '/DCIM/Camera/RAW',
      kind: 'folder',
      sizeBytes: 42_000_000,
      mimeType: 'inode/directory',
      modifiedAt: '2026-11-27T09:00:00Z',
      volumeId: 'internal',
      category: 'pictures',
    },
    {
      id: 'f2',
      name: 'song.mp3',
      path: '/Music/song.mp3',
      kind: 'file',
      sizeBytes: 5_200_000,
      mimeType: 'audio/mpeg',
      modifiedAt: '2026-11-27T08:00:00Z',
      volumeId: 'internal',
      category: 'music',
    },
  ];

  const cam = filterAndSortRemoteEntries(entries, { folderPath: '/DCIM/Camera', volumeId: 'internal' });
  assert.equal(cam.length, 2);
  assert.equal(cam[0].kind, 'folder');
  assert.equal(cam[1].name, 'IMG_20261127_0930.jpg');

  const searched = filterAndSortRemoteEntries(entries, { query: 'song' });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].id, 'f2');
});

test('summarizeRemoteSelection and formatTransferSpeed summarize selected items accurately', () => {
  const entries: RemoteFileEntry[] = [
    {
      id: 'a',
      name: 'Camera',
      path: '/DCIM/Camera',
      kind: 'folder',
      sizeBytes: 124_000_000,
      mimeType: 'inode/directory',
      modifiedAt: '2026-11-27T09:00:00Z',
      volumeId: 'internal',
      category: 'pictures',
    },
    {
      id: 'b',
      name: 'photo.jpg',
      path: '/DCIM/Camera/photo.jpg',
      kind: 'file',
      sizeBytes: 12_500_000,
      mimeType: 'image/jpeg',
      modifiedAt: '2026-11-27T09:10:00Z',
      volumeId: 'internal',
      category: 'pictures',
    },
  ];
  const sum = summarizeRemoteSelection(entries, ['a', 'b']);
  assert.equal(sum.count, 2);
  assert.equal(sum.folderCount, 1);
  assert.equal(sum.fileCount, 1);
  assert.equal(sum.totalBytes, 136_500_000);
  assert.equal(formatTransferSpeed(0), '0 B/s');
  assert.equal(formatTransferSpeed(2_097_152), '2.0 MB/s');
});



