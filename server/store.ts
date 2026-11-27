import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyConnectionQuality,
  detectMediaKind,
  evaluateAutomationRules,
  inferDeviceCategory,
  sanitizeFileName,
} from '../src/lib/networkLogic.ts';
import type {
  AutomationRule,
  AutomationRun,
  DeviceOS,
  FileTransfer,
  HubSettings,
  NetworkDevice,
  NetworkSnapshot,
  RemotePermissions,
  RemoteSession,
  SecurityEvent,
  SharedFile,
  SharedFolder,
} from '../src/lib/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SHARED_ROOT = path.resolve(DATA_DIR, 'shared');
const STATE_FILE = path.resolve(DATA_DIR, 'hub-state.json');

export interface EnrollmentToken {
  token: string;
  shortCode: string;
  createdAt: number;
  expiresAt: number;
  deviceNameHint?: string;
  consumed?: boolean;
  pairedDeviceId?: string;
  pairedDeviceName?: string;
  pairedAt?: number;
}

interface PersistedState {
  settings: HubSettings;
  adminPasswordHash: string | null;
  adminPasswordSalt: string | null;
  devices: NetworkDevice[];
  folders: SharedFolder[];
  files: SharedFile[];
  transfers: FileTransfer[];
  remoteSessions: RemoteSession[];
  securityEvents: SecurityEvent[];
  automations: AutomationRule[];
  automationRuns: AutomationRun[];
  deviceCredentials: Record<string, string>;
  enrollmentTokens?: EnrollmentToken[];
}

function getLocalIpList(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const iface of Object.values(nets)) {
    if (!iface) continue;
    for (const addr of iface) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push(addr.address);
      }
    }
  }
  return ips.length > 0 ? ips : ['127.0.0.1'];
}

function detectHostOs(): DeviceOS {
  const p = os.platform();
  if (p === 'win32') return 'Windows 11';
  if (p === 'darwin') return 'macOS';
  return 'Linux';
}

function buildSeedState(): PersistedState {
  const now = new Date().toISOString();
  const hostIps = getLocalIpList();
  const primaryIp = hostIps[0] ?? '192.168.1.2';
  const subnetParts = primaryIp.split('.');
  const gatewayIp = subnetParts.length === 4 ? `${subnetParts[0]}.${subnetParts[1]}.${subnetParts[2]}.1` : '192.168.1.1';
  const subnetCidr = subnetParts.length === 4 ? `${subnetParts[0]}.${subnetParts[1]}.${subnetParts[2]}.0/24` : '192.168.1.0/24';

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

  const hubHostDevice: NetworkDevice = {
    id: 'dev-hub-host',
    name: `Connexis Hub (${os.hostname()})`,
    hostname: os.hostname(),
    os: detectHostOs(),
    category: 'computer',
    ipAddress: primaryIp,
    discoveryMethod: 'agent',
    status: 'online',
    trustState: 'trusted',
    connectionQuality: 'excellent',
    latencyMs: 1,
    uploadMbps: 0.4,
    downloadMbps: 0.8,
    cpuUsage: 14,
    memoryUsage: memPct,
    storageUsedBytes: 18 * 1024 * 1024 * 1024,
    storageTotalBytes: 256 * 1024 * 1024 * 1024,
    agentConnected: true,
    remoteControlAuthorized: false,
    encryptionProtocol: 'TLS 1.3 / WSS',
    isDemo: false,
    lastSeenAt: now,
    sharedFolderIds: ['fld-home', 'fld-media', 'fld-backups'],
  };

  // Clearly labeled demonstration devices so user can immediately explore topology, sharing, and automations
  const demoDevices: NetworkDevice[] = [
    {
      id: 'dev-demo-win11',
      name: 'Studio Desktop (Demo)',
      hostname: 'studio-pc.local',
      os: 'Windows 11',
      category: 'computer',
      ipAddress: '192.168.1.14',
      macAddress: 'A4:83:E7:21:90:1B',
      discoveryMethod: 'demo',
      status: 'online',
      trustState: 'trusted',
      connectionQuality: 'excellent',
      latencyMs: 4,
      uploadMbps: 18.4,
      downloadMbps: 64.2,
      cpuUsage: 27,
      memoryUsage: 54,
      storageUsedBytes: 412 * 1024 * 1024 * 1024,
      storageTotalBytes: 1024 * 1024 * 1024 * 1024,
      agentConnected: true,
      remoteControlAuthorized: true,
      encryptionProtocol: 'TLS 1.3 / WSS',
      isDemo: true,
      lastSeenAt: now,
      sharedFolderIds: ['fld-home', 'fld-backups'],
    },
    {
      id: 'dev-demo-mac',
      name: 'MacBook Pro 14 (Demo)',
      hostname: 'alex-mbp.local',
      os: 'macOS',
      category: 'computer',
      ipAddress: '192.168.1.22',
      macAddress: '3C:22:FB:44:10:8C',
      discoveryMethod: 'demo',
      status: 'online',
      trustState: 'trusted',
      connectionQuality: 'good',
      latencyMs: 14,
      uploadMbps: 6.1,
      downloadMbps: 22.8,
      cpuUsage: 19,
      memoryUsage: 61,
      storageUsedBytes: 280 * 1024 * 1024 * 1024,
      storageTotalBytes: 512 * 1024 * 1024 * 1024,
      agentConnected: true,
      remoteControlAuthorized: true,
      encryptionProtocol: 'TLS 1.3 / WSS',
      isDemo: true,
      lastSeenAt: now,
      sharedFolderIds: ['fld-home', 'fld-media'],
    },
    {
      id: 'dev-demo-android',
      name: 'Pixel 9 Pro (Demo)',
      hostname: 'pixel-9-pro.local',
      os: 'Android',
      category: 'mobile',
      ipAddress: '192.168.1.35',
      macAddress: 'DC:A6:32:7A:09:4E',
      discoveryMethod: 'demo',
      status: 'online',
      trustState: 'trusted',
      connectionQuality: 'good',
      latencyMs: 19,
      uploadMbps: 3.2,
      downloadMbps: 11.5,
      cpuUsage: 16,
      memoryUsage: 49,
      storageUsedBytes: 94 * 1024 * 1024 * 1024,
      storageTotalBytes: 256 * 1024 * 1024 * 1024,
      agentConnected: true,
      remoteControlAuthorized: false,
      encryptionProtocol: 'TLS 1.3 / WSS',
      isDemo: true,
      lastSeenAt: now,
      sharedFolderIds: ['fld-media'],
    },
    {
      id: 'dev-demo-nas',
      name: 'Vault NAS 4-Bay (Demo)',
      hostname: 'vault-nas.local',
      os: 'NAS',
      category: 'storage',
      ipAddress: '192.168.1.50',
      macAddress: '00:11:32:9C:55:2A',
      discoveryMethod: 'demo',
      status: 'online',
      trustState: 'trusted',
      connectionQuality: 'excellent',
      latencyMs: 2,
      uploadMbps: 42.0,
      downloadMbps: 14.2,
      cpuUsage: 12,
      memoryUsage: 38,
      storageUsedBytes: 3.4 * 1024 * 1024 * 1024 * 1024,
      storageTotalBytes: 8 * 1024 * 1024 * 1024 * 1024,
      agentConnected: true,
      remoteControlAuthorized: false,
      encryptionProtocol: 'TLS 1.3 / WSS',
      isDemo: true,
      lastSeenAt: now,
      sharedFolderIds: ['fld-home', 'fld-media', 'fld-backups'],
    },
    {
      id: 'dev-demo-guest',
      name: 'Living Room Tablet (Demo)',
      hostname: 'tablet-livingroom.local',
      os: 'iOS',
      category: 'mobile',
      ipAddress: '192.168.1.64',
      discoveryMethod: 'demo',
      status: 'idle',
      trustState: 'pending',
      connectionQuality: 'fair',
      latencyMs: 41,
      uploadMbps: 0.4,
      downloadMbps: 1.8,
      cpuUsage: null,
      memoryUsage: null,
      storageUsedBytes: 42 * 1024 * 1024 * 1024,
      storageTotalBytes: 128 * 1024 * 1024 * 1024,
      agentConnected: false,
      remoteControlAuthorized: false,
      encryptionProtocol: 'Pending',
      isDemo: true,
      lastSeenAt: now,
      sharedFolderIds: [],
    },
  ];

  const folders: SharedFolder[] = [
    {
      id: 'fld-home',
      name: 'Home Shared',
      description: 'Cross-device dropbox for documents, installers, and notes.',
      ownerDeviceId: 'dev-hub-host',
      allowedDeviceIds: ['dev-hub-host', 'dev-demo-win11', 'dev-demo-mac', 'dev-demo-nas'],
      accessLevel: 'read-write',
      createdAt: now,
    },
    {
      id: 'fld-media',
      name: 'Family Media Library',
      description: 'Authorized photos, video clips, and ambient audio across devices.',
      ownerDeviceId: 'dev-demo-nas',
      allowedDeviceIds: ['dev-hub-host', 'dev-demo-mac', 'dev-demo-android', 'dev-demo-nas'],
      accessLevel: 'read-write',
      createdAt: now,
    },
    {
      id: 'fld-backups',
      name: 'Workstation Backups',
      description: 'Automated snapshots and configuration archives.',
      ownerDeviceId: 'dev-demo-nas',
      allowedDeviceIds: ['dev-hub-host', 'dev-demo-win11', 'dev-demo-nas'],
      accessLevel: 'read',
      createdAt: now,
    },
  ];

  // Create real seed files on disk
  fs.mkdirSync(path.join(SHARED_ROOT, 'fld-home'), { recursive: true });
  fs.mkdirSync(path.join(SHARED_ROOT, 'fld-media'), { recursive: true });
  fs.mkdirSync(path.join(SHARED_ROOT, 'fld-backups'), { recursive: true });

  const guideText = `# Connexis Personal Network OS\n\nWelcome to your centralized device ecosystem.\n\n## Connecting Real Devices\n1. Open **My Devices -> Connect Device**.\n2. Scan the QR enrollment code from your phone or another browser tab.\n3. Or download and run \`connexis-agent.mjs\` on Windows, macOS, or Linux to stream real hardware telemetry, shared folders, and authorized remote sessions.\n`;
  const guidePath = path.join(SHARED_ROOT, 'fld-home', 'Welcome-to-Connexis.md');
  fs.writeFileSync(guidePath, guideText, 'utf-8');

  const topologyNote = `Connexis Hub Host: ${os.hostname()}\nDetected Interfaces: ${hostIps.join(', ')}\nRecommended Gateway: ${gatewayIp}\nSubnet: ${subnetCidr}\nTransport: Encrypted WebSocket Relay (WSS/TLS)\n`;
  const topoPath = path.join(SHARED_ROOT, 'fld-backups', 'Network-Host-Profile.txt');
  fs.writeFileSync(topoPath, topologyNote, 'utf-8');

  const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0B1324"/><stop offset="100%" stop-color="#172A4A"/></linearGradient></defs><rect width="960" height="540" fill="url(#bg)"/><circle cx="480" cy="270" r="170" fill="none" stroke="#3B9EFF" stroke-opacity="0.35" stroke-width="2"/><circle cx="480" cy="270" r="105" fill="none" stroke="#60CDFF" stroke-opacity="0.55" stroke-width="2"/><circle cx="480" cy="270" r="24" fill="#3B9EFF"/><text x="480" y="480" text-anchor="middle" fill="#E2E8F0" font-family="sans-serif" font-size="22" font-weight="600">Connexis Home Network Mesh</text></svg>`;
  const svgPath = path.join(SHARED_ROOT, 'fld-media', 'Network-Mesh-Card.svg');
  fs.writeFileSync(svgPath, sampleSvg, 'utf-8');

  const files: SharedFile[] = [
    {
      id: 'file-welcome',
      folderId: 'fld-home',
      name: 'Welcome-to-Connexis.md',
      mimeType: 'text/markdown',
      sizeBytes: Buffer.byteLength(guideText, 'utf-8'),
      uploadedByDeviceId: 'dev-hub-host',
      storageKey: 'Welcome-to-Connexis.md',
      createdAt: now,
      mediaType: 'document',
    },
    {
      id: 'file-host-profile',
      folderId: 'fld-backups',
      name: 'Network-Host-Profile.txt',
      mimeType: 'text/plain',
      sizeBytes: Buffer.byteLength(topologyNote, 'utf-8'),
      uploadedByDeviceId: 'dev-hub-host',
      storageKey: 'Network-Host-Profile.txt',
      createdAt: now,
      mediaType: 'document',
    },
    {
      id: 'file-mesh-svg',
      folderId: 'fld-media',
      name: 'Network-Mesh-Card.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: Buffer.byteLength(sampleSvg, 'utf-8'),
      uploadedByDeviceId: 'dev-demo-mac',
      storageKey: 'Network-Mesh-Card.svg',
      createdAt: now,
      mediaType: 'image',
    },
  ];

  const automations: AutomationRule[] = [
    {
      id: 'auto-1',
      name: 'Auto-backup incoming Home Shared files',
      enabled: true,
      triggerType: 'file_uploaded',
      conditionLabel: 'When file lands in Home Shared',
      actionType: 'backup_nas',
      targetDeviceId: 'dev-demo-nas',
      targetFolderId: 'fld-backups',
      runCount: 1,
      lastRunAt: now,
    },
    {
      id: 'auto-2',
      name: 'Audit unknown devices joining LAN',
      enabled: true,
      triggerType: 'unknown_device',
      conditionLabel: 'Trust state is Pending',
      actionType: 'notify_user',
      runCount: 1,
      lastRunAt: now,
    },
  ];

  const securityEvents: SecurityEvent[] = [
    {
      id: 'sec-1',
      timestamp: now,
      severity: 'info',
      category: 'enrollment',
      title: 'Hub Host Initialized',
      description: `Connexis Hub host ${os.hostname()} (${primaryIp}) active on ${subnetCidr}.`,
      deviceId: 'dev-hub-host',
      actor: 'System',
    },
    {
      id: 'sec-2',
      timestamp: now,
      severity: 'warning',
      category: 'network_scan',
      title: 'Device awaiting trust approval',
      description: 'Living Room Tablet (Demo) is marked Pending until approved by the hub administrator.',
      deviceId: 'dev-demo-guest',
      actor: 'Discovery Engine',
    },
  ];

  return {
    settings: {
      hubName: 'Connexis Home Hub',
      localDomain: 'connexis.local',
      routerGatewayIp: gatewayIp,
      subnetCidr,
      remoteAccessEnabled: true,
      autoApproveKnownSubnets: false,
      requireExplicitRemoteAuth: true,
      encryptionMode: 'TLS 1.3 + AES-256-GCM',
      showDemoDevices: true,
      adminClaimed: Boolean(process.env.HUB_ADMIN_PASSCODE?.trim()),
    },
    adminPasswordHash: null,
    adminPasswordSalt: null,
    devices: [hubHostDevice, ...demoDevices],
    folders,
    files,
    transfers: [],
    remoteSessions: [],
    securityEvents,
    automations,
    automationRuns: [
      {
        id: 'run-init-1',
        ruleId: 'auto-1',
        ruleName: 'Auto-backup incoming Home Shared files',
        status: 'success',
        summary: 'Verified backup target Vault NAS 4-Bay (Demo).',
        executedAt: now,
      },
    ],
    deviceCredentials: {},
  };
}

class HubStore {
  private state: PersistedState;
  private enrollmentTokens = new Map<string, EnrollmentToken>();
  private activeSessions = new Map<string, { token: string; createdAt: number; role: 'admin' }>();
  private sessionSigningSecret: string;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(SHARED_ROOT, { recursive: true });
    this.sessionSigningSecret =
      process.env.HUB_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

    if (fs.existsSync(STATE_FILE)) {
      try {
        const raw = fs.readFileSync(STATE_FILE, 'utf-8');
        this.state = JSON.parse(raw) as PersistedState;
        // Sync env passcode override status
        if (process.env.HUB_ADMIN_PASSCODE?.trim()) {
          this.state.settings.adminClaimed = true;
        }
        const now = Date.now();
        for (const rec of this.state.enrollmentTokens ?? []) {
          if (now <= rec.expiresAt + 5 * 60 * 1000) {
            this.enrollmentTokens.set(rec.token, rec);
          }
        }
      } catch {
        this.state = buildSeedState();
        this.persist();
      }
    } else {
      this.state = buildSeedState();
      this.persist();
    }
  }

  private persist(): void {
    const now = Date.now();
    const validTokens: EnrollmentToken[] = [];
    for (const [k, rec] of this.enrollmentTokens.entries()) {
      if (now > rec.expiresAt + 5 * 60 * 1000) {
        this.enrollmentTokens.delete(k);
      } else {
        validTokens.push(rec);
      }
    }
    this.state.enrollmentTokens = validTokens;
    fs.writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2), 'utf-8');
  }

  getSnapshot(): NetworkSnapshot {
    const visibleDevices = this.state.settings.showDemoDevices
      ? this.state.devices
      : this.state.devices.filter((d) => !d.isDemo);

    return {
      settings: {
        ...this.state.settings,
        adminClaimed: this.isAdminClaimed(),
      },
      devices: visibleDevices,
      folders: this.state.folders,
      files: this.state.files,
      transfers: this.state.transfers.slice(0, 40),
      remoteSessions: this.state.remoteSessions.slice(0, 20),
      securityEvents: this.state.securityEvents.slice(0, 60),
      automations: this.state.automations,
      automationRuns: this.state.automationRuns.slice(0, 40),
      localHostInfo: {
        hostname: os.hostname(),
        platform: os.platform(),
        localIps: getLocalIpList(),
        uptimeSeconds: Math.round(os.uptime()),
      },
    };
  }

  isAdminClaimed(): boolean {
    return Boolean(process.env.HUB_ADMIN_PASSCODE?.trim() || this.state.adminPasswordHash);
  }

  claimAdminPasscode(passcode: string): string {
    if (this.isAdminClaimed()) {
      throw new Error('Administrator passcode is already configured.');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
    this.state.adminPasswordSalt = salt;
    this.state.adminPasswordHash = hash;
    this.state.settings.adminClaimed = true;
    this.addSecurityEvent({
      severity: 'info',
      category: 'auth',
      title: 'Hub Administrator Claimed',
      description: 'Primary administrator passcode was configured with scrypt key derivation.',
      actor: 'Administrator',
    });
    this.persist();
    return this.createSessionToken();
  }

  verifyAdminLogin(passcode: string): string | null {
    const envPasscode = process.env.HUB_ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPasscode);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        this.addSecurityEvent({
          severity: 'info',
          category: 'auth',
          title: 'Administrator Sign-In',
          description: 'Verified session issued via environment passcode.',
          actor: 'Administrator',
        });
        return this.createSessionToken();
      }
      return null;
    }

    if (!this.state.adminPasswordHash || !this.state.adminPasswordSalt) {
      return null;
    }
    const derived = crypto.scryptSync(passcode, this.state.adminPasswordSalt, 64);
    const stored = Buffer.from(this.state.adminPasswordHash, 'hex');
    if (derived.length === stored.length && crypto.timingSafeEqual(derived, stored)) {
      this.addSecurityEvent({
        severity: 'info',
        category: 'auth',
        title: 'Administrator Sign-In',
        description: 'Administrator authenticated successfully.',
        actor: 'Administrator',
      });
      return this.createSessionToken();
    }
    this.addSecurityEvent({
      severity: 'warning',
      category: 'auth',
      title: 'Failed Sign-In Attempt',
      description: 'Invalid administrator passcode rejected.',
      actor: 'Unknown Caller',
    });
    return null;
  }

  private createSessionToken(): string {
    const raw = crypto.randomBytes(24).toString('hex');
    const sig = crypto
      .createHmac('sha256', this.sessionSigningSecret)
      .update(raw)
      .digest('hex');
    const token = `${raw}.${sig}`;
    this.activeSessions.set(token, { token, createdAt: Date.now(), role: 'admin' });
    return token;
  }

  isSessionValid(authHeader: string | undefined): boolean {
    // If admin passcode is not claimed yet, local hub preview is open until claimed
    if (!this.isAdminClaimed()) return true;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
    const token = authHeader.slice(7).trim();
    return this.activeSessions.has(token);
  }

  revokeSessionToken(authHeader: string | undefined): void {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return;
    const token = authHeader.slice(7).trim();
    this.activeSessions.delete(token);
  }

  private findEnrollmentRecord(tokenOrCode: string): EnrollmentToken | undefined {
    const normalized = tokenOrCode.trim().replace(/[\s-]+/g, '').toUpperCase();
    if (!normalized) return undefined;
    const direct = this.enrollmentTokens.get(tokenOrCode.trim());
    if (direct) return direct;
    for (const rec of this.enrollmentTokens.values()) {
      if (rec.shortCode.toUpperCase() === normalized || rec.token.toUpperCase() === normalized) {
        return rec;
      }
    }
    return undefined;
  }

  createEnrollmentToken(deviceNameHint?: string): EnrollmentToken {
    const token = crypto.randomBytes(16).toString('hex');
    let shortCode = '';
    for (let i = 0; i < 8; i++) {
      const candidate = String(crypto.randomInt(100000, 999999));
      if (!this.findEnrollmentRecord(candidate)) {
        shortCode = candidate;
        break;
      }
    }
    if (!shortCode) shortCode = String(crypto.randomInt(100000, 999999));

    const now = Date.now();
    const record: EnrollmentToken = {
      token,
      shortCode,
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000,
      deviceNameHint,
      consumed: false,
    };
    this.enrollmentTokens.set(token, record);
    this.addSecurityEvent({
      severity: 'info',
      category: 'enrollment',
      title: 'Pairing Token Generated',
      description: `Single-use enrollment token issued${deviceNameHint ? ` for ${deviceNameHint}` : ''} (15 min TTL).`,
      actor: 'Administrator',
    });
    this.persist();
    return record;
  }

  getEnrollmentTokenStatus(tokenOrCode: string): {
    status: 'pending' | 'paired' | 'expired' | 'invalid';
    token?: string;
    shortCode?: string;
    expiresAt?: number;
    pairedDevice?: NetworkDevice | null;
  } {
    const rec = this.findEnrollmentRecord(tokenOrCode);
    if (!rec) return { status: 'invalid' };
    if (rec.consumed && rec.pairedDeviceId) {
      const pairedDevice = this.state.devices.find((d) => d.id === rec.pairedDeviceId) ?? null;
      return {
        status: 'paired',
        token: rec.token,
        shortCode: rec.shortCode,
        expiresAt: rec.expiresAt,
        pairedDevice,
      };
    }
    if (rec.consumed || Date.now() > rec.expiresAt) {
      return { status: 'expired', token: rec.token, shortCode: rec.shortCode, expiresAt: rec.expiresAt };
    }
    return {
      status: 'pending',
      token: rec.token,
      shortCode: rec.shortCode,
      expiresAt: rec.expiresAt,
    };
  }

  consumeEnrollmentToken(tokenOrCode: string): EnrollmentToken | null {
    const rec = this.findEnrollmentRecord(tokenOrCode);
    if (!rec || rec.consumed) return null;
    if (Date.now() > rec.expiresAt) {
      this.enrollmentTokens.delete(rec.token);
      this.persist();
      return null;
    }
    rec.consumed = true;
    this.persist();
    return rec;
  }

  markEnrollmentPaired(token: string, device: NetworkDevice): void {
    const rec = this.enrollmentTokens.get(token);
    if (!rec) return;
    rec.consumed = true;
    rec.pairedDeviceId = device.id;
    rec.pairedDeviceName = device.name;
    rec.pairedAt = Date.now();
    this.persist();
  }

  allocateLocalDeviceIp(preferredIp?: string): string {
    const cleaned = (preferredIp || '').replace('::ffff:', '').trim();
    const isPrivateIpv4 =
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(cleaned) &&
      !this.state.devices.some((d) => d.ipAddress === cleaned);
    if (isPrivateIpv4) return cleaned;

    const used = new Set(this.state.devices.map((d) => d.ipAddress));
    for (let octet = 90; octet <= 240; octet++) {
      const candidate = `192.168.1.${octet}`;
      if (!used.has(candidate)) return candidate;
    }
    return `192.168.1.${crypto.randomInt(90, 240)}`;
  }

  verifyDeviceCredential(deviceId: string, credential: string): boolean {
    const stored = this.state.deviceCredentials[deviceId];
    if (!stored) return false;
    const a = Buffer.from(credential);
    const b = Buffer.from(stored);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  registerDevice(input: {
    id?: string;
    name: string;
    hostname: string;
    os: DeviceOS;
    ipAddress: string;
    macAddress?: string;
    discoveryMethod: NetworkDevice['discoveryMethod'];
    agentConnected?: boolean;
    cpuUsage?: number | null;
    memoryUsage?: number | null;
    latencyMs?: number | null;
    isDemo?: boolean;
    issueCredential?: boolean;
  }): { device: NetworkDevice; credential?: string } {
    const now = new Date().toISOString();
    const existing = this.state.devices.find(
      (d) =>
        (input.id && d.id === input.id) ||
        (input.discoveryMethod !== 'qr' &&
          d.ipAddress === input.ipAddress &&
          d.hostname.toLowerCase() === input.hostname.toLowerCase()),
    );

    const status = input.agentConnected ? 'online' : 'online';
    const latency = input.latencyMs ?? 8;

    if (existing) {
      existing.name = input.name || existing.name;
      existing.hostname = input.hostname || existing.hostname;
      existing.os = input.os;
      existing.ipAddress = input.ipAddress;
      existing.status = status;
      existing.agentConnected = Boolean(input.agentConnected ?? existing.agentConnected);
      existing.cpuUsage = input.cpuUsage ?? existing.cpuUsage;
      existing.memoryUsage = input.memoryUsage ?? existing.memoryUsage;
      existing.latencyMs = latency;
      existing.connectionQuality = classifyConnectionQuality(status, latency);
      existing.lastSeenAt = now;
      if (input.agentConnected) {
        existing.encryptionProtocol = 'TLS 1.3 / WSS';
      }
      this.runAutomationsForEvent('device_online', { deviceId: existing.id });
      this.persist();
      return { device: existing };
    }

    const id = input.id || `dev-${crypto.randomUUID().slice(0, 8)}`;
    const autoApprove = this.state.settings.autoApproveKnownSubnets && input.discoveryMethod !== 'mdns';
    const trustState: NetworkDevice['trustState'] =
      input.discoveryMethod === 'agent' || input.discoveryMethod === 'qr' || input.discoveryMethod === 'manual' || autoApprove
        ? 'trusted'
        : 'pending';

    const newDevice: NetworkDevice = {
      id,
      name: input.name,
      hostname: input.hostname,
      os: input.os,
      category: inferDeviceCategory(input.os),
      ipAddress: input.ipAddress,
      macAddress: input.macAddress,
      discoveryMethod: input.discoveryMethod,
      status,
      trustState,
      connectionQuality: classifyConnectionQuality(status, latency),
      latencyMs: latency,
      uploadMbps: 0.2,
      downloadMbps: 0.5,
      cpuUsage: input.cpuUsage ?? null,
      memoryUsage: input.memoryUsage ?? null,
      storageUsedBytes: null,
      storageTotalBytes: null,
      agentConnected: Boolean(input.agentConnected),
      remoteControlAuthorized: false,
      encryptionProtocol: input.agentConnected || input.discoveryMethod === 'qr' ? 'TLS 1.3 / WSS' : 'Local LAN',
      isDemo: Boolean(input.isDemo),
      lastSeenAt: now,
      sharedFolderIds: trustState === 'trusted' ? ['fld-home'] : [],
    };

    this.state.devices.push(newDevice);

    let credential: string | undefined;
    if (input.issueCredential) {
      credential = crypto.randomBytes(24).toString('hex');
      this.state.deviceCredentials[id] = credential;
    }

    this.addSecurityEvent({
      severity: trustState === 'pending' ? 'warning' : 'info',
      category: 'enrollment',
      title: `Device Enrolled: ${newDevice.name}`,
      description: `Connected via ${newDevice.discoveryMethod.toUpperCase()} (${newDevice.ipAddress}). Trust state: ${trustState}.`,
      deviceId: newDevice.id,
      actor: 'Enrollment Service',
    });

    if (trustState === 'pending') {
      this.runAutomationsForEvent('unknown_device', { deviceId: newDevice.id });
    } else {
      this.runAutomationsForEvent('device_online', { deviceId: newDevice.id });
    }

    this.persist();
    return { device: newDevice, credential };
  }

  updateDeviceTelemetry(
    deviceId: string,
    patch: Partial<
      Pick<
        NetworkDevice,
        | 'status'
        | 'cpuUsage'
        | 'memoryUsage'
        | 'uploadMbps'
        | 'downloadMbps'
        | 'latencyMs'
        | 'agentConnected'
        | 'storageUsedBytes'
        | 'storageTotalBytes'
      >
    >,
  ): NetworkDevice | null {
    const dev = this.state.devices.find((d) => d.id === deviceId);
    if (!dev) return null;
    Object.assign(dev, patch);
    dev.lastSeenAt = new Date().toISOString();
    dev.connectionQuality = classifyConnectionQuality(dev.status, dev.latencyMs);
    this.persist();
    return dev;
  }

  setDeviceTrust(deviceId: string, trustState: NetworkDevice['trustState']): NetworkDevice | null {
    const dev = this.state.devices.find((d) => d.id === deviceId);
    if (!dev) return null;
    dev.trustState = trustState;
    if (trustState === 'quarantined') {
      dev.remoteControlAuthorized = false;
      // Revoke active remote sessions targeting this device
      for (const s of this.state.remoteSessions) {
        if (s.targetDeviceId === deviceId && (s.status === 'active' || s.status === 'awaiting_authorization')) {
          s.status = 'revoked';
          s.endedAt = new Date().toISOString();
        }
      }
    }
    this.addSecurityEvent({
      severity: trustState === 'quarantined' ? 'critical' : 'info',
      category: 'policy',
      title: `Device Trust Updated: ${dev.name}`,
      description: `Trust status changed to ${trustState}.`,
      deviceId: dev.id,
      actor: 'Administrator',
    });
    this.persist();
    return dev;
  }

  removeDevice(deviceId: string): boolean {
    if (deviceId === 'dev-hub-host') return false;
    const idx = this.state.devices.findIndex((d) => d.id === deviceId);
    if (idx === -1) return false;
    const [removed] = this.state.devices.splice(idx, 1);
    delete this.state.deviceCredentials[deviceId];
    this.addSecurityEvent({
      severity: 'info',
      category: 'policy',
      title: `Device Removed: ${removed.name}`,
      description: `Device (${removed.ipAddress}) removed from network hub.`,
      actor: 'Administrator',
    });
    this.persist();
    return true;
  }

  createSharedFolder(input: {
    name: string;
    description: string;
    ownerDeviceId: string;
    allowedDeviceIds: string[];
    accessLevel: 'read' | 'read-write';
  }): SharedFolder {
    const id = `fld-${crypto.randomUUID().slice(0, 8)}`;
    const folderDir = path.resolve(SHARED_ROOT, id);
    if (!folderDir.startsWith(SHARED_ROOT + path.sep)) {
      throw new Error('Invalid folder path');
    }
    fs.mkdirSync(folderDir, { recursive: true });

    const folder: SharedFolder = {
      id,
      name: input.name.trim(),
      description: input.description.trim() || 'Shared network folder',
      ownerDeviceId: input.ownerDeviceId,
      allowedDeviceIds: Array.from(new Set([input.ownerDeviceId, ...input.allowedDeviceIds])),
      accessLevel: input.accessLevel,
      createdAt: new Date().toISOString(),
    };
    this.state.folders.push(folder);
    this.addSecurityEvent({
      severity: 'info',
      category: 'file_share',
      title: `Shared Folder Created: ${folder.name}`,
      description: `Access level ${folder.accessLevel}, ${folder.allowedDeviceIds.length} authorized devices.`,
      actor: 'Administrator',
    });
    this.persist();
    return folder;
  }

  updateFolderPermissions(
    folderId: string,
    allowedDeviceIds: string[],
    accessLevel: 'read' | 'read-write',
  ): SharedFolder | null {
    const folder = this.state.folders.find((f) => f.id === folderId);
    if (!folder) return null;
    folder.allowedDeviceIds = Array.from(new Set([folder.ownerDeviceId, ...allowedDeviceIds]));
    folder.accessLevel = accessLevel;
    this.addSecurityEvent({
      severity: 'info',
      category: 'file_share',
      title: `Folder Permissions Updated: ${folder.name}`,
      description: `Updated to ${accessLevel} for ${folder.allowedDeviceIds.length} devices.`,
      actor: 'Administrator',
    });
    this.persist();
    return folder;
  }

  resolveSharedFilePath(folderId: string, storageKey: string): string {
    const safeFolder = sanitizeFileName(folderId);
    const safeKey = sanitizeFileName(storageKey);
    const folderDir = path.resolve(SHARED_ROOT, safeFolder);
    const target = path.resolve(folderDir, safeKey);
    if (!target.startsWith(SHARED_ROOT + path.sep)) {
      throw new Error('Blocked path traversal attempt.');
    }
    return target;
  }

  saveUploadedFile(input: {
    folderId: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    uploadedByDeviceId: string;
    targetDeviceId?: string;
  }): { file: SharedFile; transfer: FileTransfer } {
    const folder = this.state.folders.find((f) => f.id === input.folderId);
    if (!folder) throw new Error('Shared folder not found.');

    const cleanName = sanitizeFileName(input.fileName);
    const uniqueKey = `${Date.now()}-${cleanName}`;
    const targetPath = this.resolveSharedFilePath(folder.id, uniqueKey);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, input.buffer);

    const now = new Date().toISOString();
    const file: SharedFile = {
      id: `file-${crypto.randomUUID().slice(0, 8)}`,
      folderId: folder.id,
      name: cleanName,
      mimeType: input.mimeType || 'application/octet-stream',
      sizeBytes: input.buffer.byteLength,
      uploadedByDeviceId: input.uploadedByDeviceId,
      storageKey: uniqueKey,
      createdAt: now,
      mediaType: detectMediaKind(input.mimeType || '', cleanName),
    };
    this.state.files.unshift(file);

    const transfer: FileTransfer = {
      id: `xfer-${crypto.randomUUID().slice(0, 8)}`,
      fileName: cleanName,
      sizeBytes: input.buffer.byteLength,
      bytesTransferred: input.buffer.byteLength,
      sourceDeviceId: input.uploadedByDeviceId,
      targetDeviceId: input.targetDeviceId || folder.ownerDeviceId,
      folderId: folder.id,
      status: 'completed',
      direction: 'upload',
      startedAt: now,
      completedAt: now,
    };
    this.state.transfers.unshift(transfer);

    this.runAutomationsForEvent('file_uploaded', {
      deviceId: input.uploadedByDeviceId,
      folderId: folder.id,
    });
    this.persist();
    return { file, transfer };
  }

  getFileById(fileId: string): SharedFile | undefined {
    return this.state.files.find((f) => f.id === fileId);
  }

  deleteFileById(fileId: string): boolean {
    const idx = this.state.files.findIndex((f) => f.id === fileId);
    if (idx === -1) return false;
    const [file] = this.state.files.splice(idx, 1);
    try {
      const p = this.resolveSharedFilePath(file.folderId, file.storageKey);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // ignore disk cleanup error
    }
    this.persist();
    return true;
  }

  createTransferRecord(input: {
    fileName: string;
    sizeBytes: number;
    sourceDeviceId: string;
    targetDeviceId: string;
    folderId: string;
    direction: FileTransfer['direction'];
    status?: FileTransfer['status'];
  }): FileTransfer {
    const now = new Date().toISOString();
    const status = input.status ?? 'completed';
    const transfer: FileTransfer = {
      id: `xfer-${crypto.randomUUID().slice(0, 8)}`,
      fileName: input.fileName,
      sizeBytes: input.sizeBytes,
      bytesTransferred: status === 'completed' ? input.sizeBytes : 0,
      sourceDeviceId: input.sourceDeviceId,
      targetDeviceId: input.targetDeviceId,
      folderId: input.folderId,
      status,
      direction: input.direction,
      startedAt: now,
      completedAt: status === 'completed' ? now : undefined,
    };
    this.state.transfers.unshift(transfer);
    this.persist();
    return transfer;
  }

  updateTransferStatus(transferId: string, status: FileTransfer['status'], bytesTransferred?: number): FileTransfer | null {
    const xfer = this.state.transfers.find((t) => t.id === transferId);
    if (!xfer) return null;
    xfer.status = status;
    if (typeof bytesTransferred === 'number') {
      xfer.bytesTransferred = Math.min(xfer.sizeBytes, bytesTransferred);
    }
    if (status === 'completed') {
      xfer.bytesTransferred = xfer.sizeBytes;
      xfer.completedAt = new Date().toISOString();
    }
    this.persist();
    return xfer;
  }

  requestRemoteSession(input: {
    targetDeviceId: string;
    requesterName: string;
    permissions: RemotePermissions;
  }): RemoteSession {
    const device = this.state.devices.find((d) => d.id === input.targetDeviceId);
    if (!device) throw new Error('Target device not found.');
    if (device.trustState === 'quarantined') {
      throw new Error('Cannot start remote session on a quarantined device.');
    }

    const now = new Date().toISOString();
    const needsAuth = this.state.settings.requireExplicitRemoteAuth && !device.remoteControlAuthorized;
    const session: RemoteSession = {
      id: `rem-${crypto.randomUUID().slice(0, 8)}`,
      targetDeviceId: input.targetDeviceId,
      requesterName: input.requesterName,
      status: needsAuth ? 'awaiting_authorization' : 'active',
      permissions: input.permissions,
      startedAt: now,
      lastActivityAt: now,
      authorizedAt: needsAuth ? undefined : now,
    };

    this.state.remoteSessions.unshift(session);
    this.addSecurityEvent({
      severity: 'info',
      category: 'remote_access',
      title: `Remote Session ${needsAuth ? 'Requested' : 'Started'}`,
      description: `${input.requesterName} requested remote access to ${device.name}.`,
      deviceId: device.id,
      actor: input.requesterName,
    });
    this.persist();
    return session;
  }

  authorizeRemoteSession(sessionId: string, approve: boolean): RemoteSession | null {
    const session = this.state.remoteSessions.find((s) => s.id === sessionId);
    if (!session) return null;
    const now = new Date().toISOString();
    if (approve) {
      session.status = 'active';
      session.authorizedAt = now;
      session.lastActivityAt = now;
      const dev = this.state.devices.find((d) => d.id === session.targetDeviceId);
      if (dev) dev.remoteControlAuthorized = true;
    } else {
      session.status = 'revoked';
      session.endedAt = now;
    }
    this.addSecurityEvent({
      severity: approve ? 'info' : 'warning',
      category: 'remote_access',
      title: approve ? 'Remote Control Authorized' : 'Remote Control Denied',
      description: `Session ${session.id} ${approve ? 'approved' : 'revoked'} by user.`,
      deviceId: session.targetDeviceId,
      actor: 'Administrator',
    });
    this.persist();
    return session;
  }

  endRemoteSession(sessionId: string, revokeDeviceAuth = false): RemoteSession | null {
    const session = this.state.remoteSessions.find((s) => s.id === sessionId);
    if (!session) return null;
    session.status = revokeDeviceAuth ? 'revoked' : 'ended';
    session.endedAt = new Date().toISOString();
    if (revokeDeviceAuth) {
      const dev = this.state.devices.find((d) => d.id === session.targetDeviceId);
      if (dev) dev.remoteControlAuthorized = false;
    }
    this.addSecurityEvent({
      severity: 'info',
      category: 'remote_access',
      title: revokeDeviceAuth ? 'Remote Access Revoked' : 'Remote Session Ended',
      description: `Session ${session.id} terminated.`,
      deviceId: session.targetDeviceId,
      actor: 'Administrator',
    });
    this.persist();
    return session;
  }

  updateSessionClipboard(sessionId: string, text: string): RemoteSession | null {
    const session = this.state.remoteSessions.find((s) => s.id === sessionId);
    if (!session || session.status !== 'active') return null;
    session.clipboardText = text.slice(0, 8000);
    session.lastActivityAt = new Date().toISOString();
    this.persist();
    return session;
  }

  createAutomation(input: {
    name: string;
    triggerType: AutomationRule['triggerType'];
    triggerDeviceId?: string;
    conditionLabel: string;
    actionType: AutomationRule['actionType'];
    targetDeviceId?: string;
    targetFolderId?: string;
  }): AutomationRule {
    const rule: AutomationRule = {
      id: `auto-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      enabled: true,
      triggerType: input.triggerType,
      triggerDeviceId: input.triggerDeviceId,
      conditionLabel: input.conditionLabel.trim() || 'Default condition',
      actionType: input.actionType,
      targetDeviceId: input.targetDeviceId,
      targetFolderId: input.targetFolderId,
      runCount: 0,
    };
    this.state.automations.unshift(rule);
    this.persist();
    return rule;
  }

  toggleAutomation(ruleId: string): AutomationRule | null {
    const rule = this.state.automations.find((r) => r.id === ruleId);
    if (!rule) return null;
    rule.enabled = !rule.enabled;
    this.persist();
    return rule;
  }

  deleteAutomation(ruleId: string): boolean {
    const idx = this.state.automations.findIndex((r) => r.id === ruleId);
    if (idx === -1) return false;
    this.state.automations.splice(idx, 1);
    this.persist();
    return true;
  }

  executeAutomationNow(ruleId: string): AutomationRun | null {
    const rule = this.state.automations.find((r) => r.id === ruleId);
    if (!rule) return null;
    const now = new Date().toISOString();
    rule.lastRunAt = now;
    rule.runCount += 1;

    const targetDev = this.state.devices.find((d) => d.id === rule.targetDeviceId);
    const targetFld = this.state.folders.find((f) => f.id === rule.targetFolderId);

    const run: AutomationRun = {
      id: `run-${crypto.randomUUID().slice(0, 8)}`,
      ruleId: rule.id,
      ruleName: rule.name,
      status: 'success',
      summary: `Executed ${rule.actionType.replace('_', ' ')}${targetDev ? ` -> ${targetDev.name}` : ''}${targetFld ? ` (${targetFld.name})` : ''}.`,
      executedAt: now,
    };
    this.state.automationRuns.unshift(run);
    this.persist();
    return run;
  }

  private runAutomationsForEvent(
    triggerType: AutomationRule['triggerType'],
    context: { deviceId?: string; folderId?: string },
  ): void {
    const matched = evaluateAutomationRules(this.state.automations, triggerType, context);
    for (const rule of matched) {
      const now = new Date().toISOString();
      rule.lastRunAt = now;
      rule.runCount += 1;
      this.state.automationRuns.unshift({
        id: `run-${crypto.randomUUID().slice(0, 8)}`,
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'success',
        summary: `Triggered automatically on ${triggerType.replace('_', ' ')}.`,
        executedAt: now,
      });
    }
  }

  updateSettings(patch: Partial<HubSettings>): HubSettings {
    const allowed: Partial<HubSettings> = {};
    if (typeof patch.hubName === 'string' && patch.hubName.trim()) {
      allowed.hubName = patch.hubName.trim().slice(0, 80);
    }
    if (typeof patch.localDomain === 'string' && patch.localDomain.trim()) {
      allowed.localDomain = patch.localDomain.trim().slice(0, 80);
    }
    if (typeof patch.routerGatewayIp === 'string' && patch.routerGatewayIp.trim()) {
      allowed.routerGatewayIp = patch.routerGatewayIp.trim().slice(0, 45);
    }
    if (typeof patch.remoteAccessEnabled === 'boolean') {
      allowed.remoteAccessEnabled = patch.remoteAccessEnabled;
    }
    if (typeof patch.autoApproveKnownSubnets === 'boolean') {
      allowed.autoApproveKnownSubnets = patch.autoApproveKnownSubnets;
    }
    if (typeof patch.requireExplicitRemoteAuth === 'boolean') {
      allowed.requireExplicitRemoteAuth = patch.requireExplicitRemoteAuth;
    }
    if (typeof patch.showDemoDevices === 'boolean') {
      allowed.showDemoDevices = patch.showDemoDevices;
    }

    Object.assign(this.state.settings, allowed);
    this.addSecurityEvent({
      severity: 'info',
      category: 'policy',
      title: 'Hub Settings Updated',
      description: 'Network hub configuration updated by administrator.',
      actor: 'Administrator',
    });
    this.persist();
    return {
      ...this.state.settings,
      adminClaimed: this.isAdminClaimed(),
    };
  }

  addSecurityEvent(input: Omit<SecurityEvent, 'id' | 'timestamp'>): SecurityEvent {
    const evt: SecurityEvent = {
      id: `sec-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      ...input,
    };
    this.state.securityEvents.unshift(evt);
    if (this.state.securityEvents.length > 200) {
      this.state.securityEvents.length = 200;
    }
    return evt;
  }
}

export const hubStore = new HubStore();
