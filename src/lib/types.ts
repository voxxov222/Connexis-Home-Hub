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

export type RemoteCategoryId =
  | 'internal'
  | 'sd'
  | 'music'
  | 'pictures'
  | 'videos'
  | 'downloads'
  | 'documents';

export interface RemoteStorageVolume {
  id: string;
  label: string;
  kind: 'internal' | 'sd' | 'system';
  totalBytes: number | null;
  usedBytes: number | null;
  mounted: boolean;
}

export interface RemoteFileEntry {
  id: string;
  name: string;
  path: string;
  kind: 'file' | 'folder';
  sizeBytes: number;
  mimeType: string;
  modifiedAt: string;
  volumeId: string;
  category: RemoteCategoryId;
  itemCount?: number;
  thumbnailUrl?: string;
}

export interface DevicePermissionsStatus {
  filesystem: 'granted' | 'prompt' | 'denied';
  media: 'granted' | 'prompt' | 'denied';
  wallpaper: 'granted' | 'prompt' | 'denied';
}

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
  deviceModel?: string | null;
  osVersion?: string | null;
  memoryTotalBytes?: number | null;
  memoryAvailableBytes?: number | null;
  batteryLevel?: number | null;
  batteryCharging?: boolean | null;
  wallpaperUrl?: string | null;
  devicePermissions?: DevicePermissionsStatus;
  storageVolumes?: RemoteStorageVolume[];
  autoSync?: boolean;
  notifyOnTransfer?: boolean;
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
  speedBytesPerSec?: number;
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

export type SecurityEventCategory =
  | 'enrollment'
  | 'auth'
  | 'remote_access'
  | 'file_share'
  | 'network_scan'
  | 'policy'
  | 'port_alert'
  | 'wireless_alert'
  | 'intrusion';

export interface SecurityEvent {
  id: string;
  timestamp: string;
  severity: 'info' | 'warning' | 'critical';
  category: SecurityEventCategory;
  title: string;
  description: string;
  deviceId?: string;
  actor: string;
  traceId?: string;
  sourceIp?: string;
  targetPort?: number;
}

export interface SecurityAgent {
  id: string;
  name: string;
  role: 'port_watcher' | 'wireless_guard' | 'intrusion_sentinel' | 'zero_trust';
  description: string;
  enabled: boolean;
  mode: 'enforce' | 'monitor';
  status: 'active' | 'alerting' | 'paused';
  inspectedCount: number;
  blockedCount: number;
  lastScanAt: string;
}

export interface PortConnection {
  id: string;
  protocol: 'TCP' | 'TCP6' | 'UDP' | 'UDP6';
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  remotePort: number;
  state: 'LISTEN' | 'ESTABLISHED' | 'TIME_WAIT' | 'SYN_RECV' | 'CLOSE_WAIT' | 'OPEN' | 'OTHER';
  deviceId: string;
  deviceName: string;
  interfaceType: 'wireless' | 'ethernet' | 'loopback';
  serviceLabel: string;
  riskLevel: 'safe' | 'elevated' | 'suspicious';
  riskReason?: string;
  txKbps: number;
  rxKbps: number;
  bandwidthIntensity: number;
  trafficAnomaly: 'normal' | 'spike' | 'exfiltration_suspected';
  anomalyReason?: string;
  source: 'host' | 'companion' | 'demo';
}

export interface GeoOrigin {
  lat: number;
  lon: number;
  city: string;
  country: string;
  asn: string;
  isLocal: boolean;
}

export interface WirelessLink {
  id: string;
  deviceId: string;
  deviceName: string;
  interfaceName: string;
  ssid: string;
  bssid: string;
  band: '2.4 GHz' | '5 GHz' | '6 GHz' | 'Ethernet';
  channel: number | null;
  signalDbm: number | null;
  noiseDbm: number | null;
  txRateMbps: number;
  encryption: 'WPA3-Personal' | 'WPA2-AES' | 'Open/Unencrypted' | 'TLS 1.3 Wired';
  trustFlag: 'verified' | 'anomalous' | 'rogue_suspected';
  source: 'host' | 'companion' | 'demo';
}

export interface TraceHop {
  hop: number;
  nodeName: string;
  ipAddress: string;
  role: 'source' | 'gateway' | 'wireless_ap' | 'target_host' | 'security_agent';
  latencyMs: number;
  verdict: 'flagged' | 'inspected' | 'forwarded' | 'blocked';
  detail: string;
}

export interface AttackTrace {
  id: string;
  timestamp: string;
  severity: 'critical' | 'warning' | 'info';
  attackType: string;
  sourceIp: string;
  sourceMac?: string;
  targetDeviceId: string;
  targetDeviceName: string;
  targetPort: number;
  protocol: 'TCP' | 'UDP' | '802.11' | 'WSS' | 'HTTP';
  interfaceType: 'wireless' | 'ethernet';
  agentId: string;
  agentName: string;
  status: 'active' | 'blocked' | 'mitigated';
  summary: string;
  evidence: string[];
  hops: TraceHop[];
  originGeo?: GeoOrigin;
}

export interface BlockedIpRule {
  ip: string;
  reason: string;
  blockedAt: string;
  blockedBy: string;
  traceId?: string;
}

export interface WatchedThreat {
  id: string;
  ipAddress: string;
  label: string;
  city: string;
  country: string;
  asn: string;
  lat: number;
  lon: number;
  status: 'watching' | 'escalated' | 'blocked';
  autoAlertOnActivity: boolean;
  hitCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  linkedTraceIds: string[];
  notes: string;
}

export interface NotificationPreferences {
  enableLivePopups: boolean;
  minimumSeverity: 'all' | 'warning_critical' | 'critical_only';
  autoDismissSeconds: 6 | 12 | 0;
  soundChime: boolean;
  categories: {
    ports: boolean;
    wireless: boolean;
    intrusion: boolean;
    enrollment: boolean;
  };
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
  securityAgents: SecurityAgent[];
  portConnections: PortConnection[];
  wirelessLinks: WirelessLink[];
  attackTraces: AttackTrace[];
  blockedIps: BlockedIpRule[];
  watchedThreats: WatchedThreat[];
  automations: AutomationRule[];
  automationRuns: AutomationRun[];
  localHostInfo: {
    hostname: string;
    platform: string;
    localIps: string[];
    uptimeSeconds: number;
  };
}
