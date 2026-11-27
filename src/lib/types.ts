export type DeviceOS =
  | 'Windows 11'
  | 'Windows 10'
  | 'macOS'
  | 'Linux'
  | 'Android'
  | 'iOS'
  | 'NAS'
  | 'Smart Home';

export type DeviceCategory = 'computer' | 'mobile' | 'storage' | 'smart';

export type DiscoveryMethod = 'agent' | 'mdns' | 'ssdp' | 'qr' | 'manual' | 'demo';

export type DeviceStatus = 'online' | 'offline' | 'idle';

export type TrustState = 'trusted' | 'pending' | 'quarantined';

export type ConnectionQuality = 'excellent' | 'good' | 'fair' | 'offline';

export interface NetworkDevice {
  id: string;
  name: string;
  hostname: string;
  os: DeviceOS;
  category: DeviceCategory;
  ipAddress: string;
  macAddress?: string;
  discoveryMethod: DiscoveryMethod;
  status: DeviceStatus;
  trustState: TrustState;
  connectionQuality: ConnectionQuality;
  latencyMs: number | null;
  uploadMbps: number;
  downloadMbps: number;
  cpuUsage: number | null;
  memoryUsage: number | null;
  storageUsedBytes: number | null;
  storageTotalBytes: number | null;
  agentConnected: boolean;
  remoteControlAuthorized: boolean;
  encryptionProtocol: string;
  isDemo: boolean;
  lastSeenAt: string;
  sharedFolderIds: string[];
}

export interface SharedFolder {
  id: string;
  name: string;
  description: string;
  ownerDeviceId: string;
  allowedDeviceIds: string[];
  accessLevel: 'read' | 'read-write';
  createdAt: string;
}

export type MediaKind = 'image' | 'video' | 'audio' | 'document' | 'other';

export interface SharedFile {
  id: string;
  folderId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByDeviceId: string;
  storageKey: string;
  createdAt: string;
  mediaType: MediaKind;
}

export type TransferStatus =
  | 'queued'
  | 'transferring'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface FileTransfer {
  id: string;
  fileName: string;
  sizeBytes: number;
  bytesTransferred: number;
  sourceDeviceId: string;
  targetDeviceId: string;
  folderId: string;
  status: TransferStatus;
  direction: 'upload' | 'download' | 'p2p';
  startedAt: string;
  completedAt?: string;
}

export interface RemotePermissions {
  viewScreen: boolean;
  controlInput: boolean;
  clipboardSync: boolean;
  fileAccess: boolean;
  powerActions: boolean;
}

export interface RemoteSession {
  id: string;
  targetDeviceId: string;
  requesterName: string;
  status: 'awaiting_authorization' | 'active' | 'revoked' | 'ended';
  permissions: RemotePermissions;
  startedAt: string;
  lastActivityAt: string;
  authorizedAt?: string;
  endedAt?: string;
  clipboardText?: string;
}

export interface SecurityEvent {
  id: string;
  timestamp: string;
  severity: 'info' | 'warning' | 'critical';
  category: 'enrollment' | 'auth' | 'remote_access' | 'file_share' | 'network_scan' | 'policy';
  title: string;
  description: string;
  deviceId?: string;
  actor: string;
}

export type TriggerType =
  | 'device_online'
  | 'file_uploaded'
  | 'unknown_device'
  | 'bandwidth_spike'
  | 'scheduled';

export type ActionType =
  | 'sync_folder'
  | 'backup_nas'
  | 'notify_user'
  | 'quarantine_device'
  | 'log_audit';

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  triggerType: TriggerType;
  triggerDeviceId?: string;
  conditionLabel: string;
  actionType: ActionType;
  targetDeviceId?: string;
  targetFolderId?: string;
  lastRunAt?: string;
  runCount: number;
}

export interface AutomationRun {
  id: string;
  ruleId: string;
  ruleName: string;
  status: 'success' | 'skipped' | 'failed';
  summary: string;
  executedAt: string;
}

export interface HubSettings {
  hubName: string;
  localDomain: string;
  routerGatewayIp: string;
  subnetCidr: string;
  remoteAccessEnabled: boolean;
  autoApproveKnownSubnets: boolean;
  requireExplicitRemoteAuth: boolean;
  encryptionMode: 'TLS 1.3 + AES-256-GCM';
  showDemoDevices: boolean;
  adminClaimed: boolean;
}

export interface NetworkSnapshot {
  settings: HubSettings;
  devices: NetworkDevice[];
  folders: SharedFolder[];
  files: SharedFile[];
  transfers: FileTransfer[];
  remoteSessions: RemoteSession[];
  securityEvents: SecurityEvent[];
  automations: AutomationRule[];
  automationRuns: AutomationRun[];
  localHostInfo: {
    hostname: string;
    platform: string;
    localIps: string[];
    uptimeSeconds: number;
  };
}
