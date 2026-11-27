import {
  Activity,
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Crosshair,
  Eye,
  Globe,
  Lock,
  Network,
  Pause,
  Play,
  Radar,
  Radio,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { assessNetworkSecurity } from '../../lib/networkLogic.ts';
import type {
  AttackTrace,
  NetworkSnapshot,
  NotificationPreferences,
  PortConnection,
  SecurityAgent,
  WatchedThreat,
  WirelessLink,
} from '../../lib/types.ts';
import { PortBandwidthMap } from '../PortBandwidthMap.tsx';
import { PortTrafficHeatmap } from '../PortTrafficHeatmap.tsx';
import { type GlobeThreatMarker, ThreatGlobe3D, buildGlobeThreatMarkers } from '../ThreatGlobe3D.tsx';

export type SecuritySubTab = 'agents' | 'ports' | 'wireless' | 'trace' | 'globe';

interface SecurityCenterViewProps {
  snapshot: NetworkSnapshot;
  authHeaders: () => Record<string, string>;
  onRefreshState: () => Promise<void>;
  onRequireAuth: () => void;
  notificationPrefs: NotificationPreferences;
  onUpdateNotificationPrefs: (next: NotificationPreferences) => void;
  feedPaused: boolean;
  onToggleFeedPaused: () => void;
  selectedTraceId: string | null;
  onSelectTraceId: (id: string | null) => void;
  activeSubTab: SecuritySubTab;
  onChangeSubTab: (tab: SecuritySubTab) => void;
  onBlockIp: (ip: string, reason: string, traceId?: string) => Promise<void>;
  onUnblockIp: (ip: string) => Promise<void>;
}

function AgentIcon({ role }: { role: SecurityAgent['role'] }) {
  switch (role) {
    case 'port_watcher':
      return <Network className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />;
    case 'wireless_guard':
      return <Wifi className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />;
    case 'intrusion_sentinel':
      return <Radar className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />;
    default:
      return <ShieldCheck className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />;
  }
}

export function SecurityCenterView({
  snapshot,
  authHeaders,
  onRefreshState,
  onRequireAuth,
  notificationPrefs,
  onUpdateNotificationPrefs,
  feedPaused,
  onToggleFeedPaused,
  selectedTraceId,
  onSelectTraceId,
  activeSubTab,
  onChangeSubTab,
  onBlockIp,
  onUnblockIp,
}: SecurityCenterViewProps) {
  const [portQuery, setPortQuery] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<'ALL' | PortConnection['protocol']>('ALL');
  const [stateFilter, setStateFilter] = useState<'ALL' | 'LISTEN' | 'ESTABLISHED' | 'SUSPICIOUS'>('ALL');
  const [scanBusy, setScanBusy] = useState(false);
  const [probeBusy, setProbeBusy] = useState<string | null>(null);
  const [manualBlockIp, setManualBlockIp] = useState('');
  const [manualBlockReason, setManualBlockReason] = useState('');
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [selectedGlobeMarkerId, setSelectedGlobeMarkerId] = useState<string | null>(null);
  const [watchFormIp, setWatchFormIp] = useState('');
  const [watchFormLabel, setWatchFormLabel] = useState('');
  const [watchFormNotes, setWatchFormNotes] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState('');
  const [watchBusyId, setWatchBusyId] = useState<string | null>(null);

  const audit = assessNetworkSecurity(
    snapshot.devices,
    snapshot.remoteSessions,
    snapshot.settings.adminClaimed,
  );

  const handleTrustChange = async (deviceId: string, trustState: 'trusted' | 'quarantined') => {
    const res = await fetch(`/api/devices/${deviceId}/trust`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ trustState }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleRevokeRemote = async (sessionId: string) => {
    const res = await fetch(`/api/remote/sessions/${sessionId}/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ revoke: true }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleToggleAgent = async (agent: SecurityAgent, nextEnabled: boolean) => {
    const res = await fetch(`/api/security/agents/${agent.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ enabled: nextEnabled }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleChangeAgentMode = async (agent: SecurityAgent, mode: 'enforce' | 'monitor') => {
    const res = await fetch(`/api/security/agents/${agent.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ mode }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleDeepScan = async () => {
    setScanBusy(true);
    setActionMessage(null);
    try {
      const res = await fetch('/api/security/scan', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setActionMessage(
          `Deep scan complete: ${data.inspectedSockets} sockets and ${data.inspectedWireless} wireless/wired links checked.`,
        );
      }
      await onRefreshState();
    } finally {
      setScanBusy(false);
    }
  };

  const handleSimulateProbe = async (
    scenario: 'port_scan' | 'brute_force' | 'rogue_wifi' | 'exfiltration',
  ) => {
    setProbeBusy(scenario);
    setActionMessage(null);
    try {
      const res = await fetch('/api/security/simulate-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario }),
      });
      const data = await res.json();
      if (res.ok && data.trace?.id) {
        onSelectTraceId(data.trace.id);
        setActionMessage(`Security drill triggered: ${data.trace.attackType}`);
      }
      await onRefreshState();
    } finally {
      setProbeBusy(null);
    }
  };

  const handleTraceTarget = async (opts: { connectionId?: string; wirelessLinkId?: string }) => {
    const res = await fetch('/api/security/trace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts),
    });
    const data = await res.json();
    if (res.ok && data.trace?.id) {
      onSelectTraceId(data.trace.id);
      onChangeSubTab('trace');
      await onRefreshState();
    }
  };

  const handleResolveTrace = async (traceId: string, status: 'mitigated' | 'blocked') => {
    const res = await fetch(`/api/security/traces/${traceId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ status }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleManualBlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ip = manualBlockIp.trim();
    if (!ip) return;
    await onBlockIp(ip, manualBlockReason.trim() || 'Manual firewall block rule');
    setManualBlockIp('');
    setManualBlockReason('');
  };

  const handleWatchIp = async (
    ipAddress: string,
    label?: string,
    traceId?: string,
    notes?: string,
  ) => {
    setActionMessage(null);
    const res = await fetch('/api/security/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ipAddress, label, traceId, notes }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      setActionMessage(data.error || 'Unable to add IP to Threat Watchlist.');
      return;
    }
    if (data.threat) {
      setActionMessage(
        `Keeping tabs on ${data.threat.ipAddress} (${data.threat.city}, ${data.threat.country} · ${data.threat.asn}).`,
      );
    }
    await onRefreshState();
  };

  const handleManualWatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ip = watchFormIp.trim();
    if (!ip) return;
    await handleWatchIp(
      ip,
      watchFormLabel.trim() || undefined,
      undefined,
      watchFormNotes.trim() || undefined,
    );
    setWatchFormIp('');
    setWatchFormLabel('');
    setWatchFormNotes('');
  };

  const handleUpdateWatch = async (
    id: string,
    patch: Partial<Pick<WatchedThreat, 'notes' | 'status' | 'autoAlertOnActivity' | 'label'>>,
  ) => {
    setWatchBusyId(id);
    try {
      const res = await fetch(`/api/security/watchlist/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(patch),
      });
      if (res.status === 401) {
        onRequireAuth();
        return;
      }
      await onRefreshState();
    } finally {
      setWatchBusyId(null);
    }
  };

  const handleCheckWatch = async (id: string) => {
    setWatchBusyId(id);
    setActionMessage(null);
    try {
      const res = await fetch(`/api/security/watchlist/${id}/check`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.threat) {
        setActionMessage(
          data.activeMatches > 0
            ? `Watchlist check: ${data.threat.ipAddress} has ${data.activeMatches} active socket match(es) (${data.threat.hitCount} total hits).`
            : `Watchlist check: No active sockets for ${data.threat.ipAddress} right now (${data.threat.city}, ${data.threat.country}).`,
        );
      }
      await onRefreshState();
    } finally {
      setWatchBusyId(null);
    }
  };

  const handleRemoveWatch = async (id: string) => {
    setWatchBusyId(id);
    try {
      const res = await fetch(`/api/security/watchlist/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (res.status === 401) {
        onRequireAuth();
        return;
      }
      await onRefreshState();
    } finally {
      setWatchBusyId(null);
    }
  };

  const filteredPorts = useMemo(() => {
    const q = portQuery.trim().toLowerCase();
    return snapshot.portConnections.filter((p) => {
      if (protocolFilter !== 'ALL' && p.protocol !== protocolFilter) return false;
      if (stateFilter === 'LISTEN' && p.state !== 'LISTEN') return false;
      if (stateFilter === 'ESTABLISHED' && p.state !== 'ESTABLISHED') return false;
      if (stateFilter === 'SUSPICIOUS' && p.riskLevel === 'safe') return false;
      if (!q) return true;
      return (
        String(p.localPort).includes(q) ||
        String(p.remotePort).includes(q) ||
        p.localAddress.toLowerCase().includes(q) ||
        p.remoteAddress.toLowerCase().includes(q) ||
        p.serviceLabel.toLowerCase().includes(q) ||
        p.deviceName.toLowerCase().includes(q)
      );
    });
  }, [snapshot.portConnections, portQuery, protocolFilter, stateFilter]);

  const activeTrace: AttackTrace | null = useMemo(() => {
    if (selectedTraceId) {
      const found = snapshot.attackTraces.find((t) => t.id === selectedTraceId);
      if (found) return found;
    }
    return snapshot.attackTraces[0] ?? null;
  }, [snapshot.attackTraces, selectedTraceId]);

  const blockedIpSet = useMemo(
    () => new Set(snapshot.blockedIps.map((b) => b.ip)),
    [snapshot.blockedIps],
  );

  const watchedIpSet = useMemo(
    () => new Set(snapshot.watchedThreats.map((w) => w.ipAddress)),
    [snapshot.watchedThreats],
  );

  const globeMarkers = useMemo(
    () =>
      buildGlobeThreatMarkers(
        snapshot.attackTraces,
        snapshot.portConnections,
        snapshot.watchedThreats,
      ),
    [snapshot.attackTraces, snapshot.portConnections, snapshot.watchedThreats],
  );

  const activeGlobeMarker: GlobeThreatMarker | null = useMemo(() => {
    if (selectedGlobeMarkerId) {
      const found = globeMarkers.find((m) => m.id === selectedGlobeMarkerId);
      if (found) return found;
    }
    return globeMarkers[0] ?? null;
  }, [globeMarkers, selectedGlobeMarkerId]);

  const activeOrPendingRemote = snapshot.remoteSessions.filter(
    (s) => s.status === 'active' || s.status === 'awaiting_authorization',
  );
  const suspiciousPortCount = snapshot.portConnections.filter((p) => p.riskLevel === 'suspicious').length;
  const elevatedPortCount = snapshot.portConnections.filter((p) => p.riskLevel === 'elevated').length;
  const wirelessAnomalies = snapshot.wirelessLinks.filter((w) => w.trustFlag !== 'verified').length;
  const activeTraceCount = snapshot.attackTraces.filter((t) => t.status === 'active').length;

  const canBlockSourceIp = (ip?: string) =>
    Boolean(ip && ip !== '0.0.0.0' && ip !== '127.0.0.1' && ip !== '::' && ip !== '::1');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Network Security Center
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Autonomous defense agents, real-time port & wireless telemetry, live alert pop-ups, and multi-hop attack tracing.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleDeepScan}
            disabled={scanBusy}
            className="px-3.5 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${scanBusy ? 'animate-spin' : ''}`} />
            {scanBusy ? 'Inspecting...' : 'Run Deep Inspection'}
          </button>
          {!snapshot.settings.adminClaimed && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              Claim Admin Passcode
            </button>
          )}
        </div>
      </div>

      {/* Audit & Telemetry Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl fluent-surface space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Protection Posture</span>
            <Shield className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
          </div>
          <div className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            {audit.label}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Score {audit.score}/100 · {snapshot.securityAgents.filter((a) => a.enabled).length}/{snapshot.securityAgents.length} agents active
          </div>
        </div>

        <div className="p-4 rounded-xl fluent-surface space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Monitored Ports & Sockets</span>
            <Network className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
          </div>
          <div className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {snapshot.portConnections.length} Live
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {suspiciousPortCount} suspicious · {elevatedPortCount} elevated
          </div>
        </div>

        <div className="p-4 rounded-xl fluent-surface space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Wireless & Radio Links</span>
            <Wifi className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
          </div>
          <div className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {snapshot.wirelessLinks.length} {snapshot.wirelessLinks.length === 1 ? 'Link' : 'Links'}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {wirelessAnomalies === 0
              ? 'All SSIDs/BSSIDs verified'
              : `${wirelessAnomalies} radio ${wirelessAnomalies === 1 ? 'warning' : 'warnings'}`}
          </div>
        </div>

        <div className="p-4 rounded-xl fluent-surface space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Attack Traces & Firewall</span>
            <ShieldBan className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
          </div>
          <div className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {snapshot.blockedIps.length} Blocked {snapshot.blockedIps.length === 1 ? 'IP' : 'IPs'}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {activeTraceCount} active {activeTraceCount === 1 ? 'trace' : 'traces'} · {snapshot.attackTraces.length} total recorded
          </div>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Security operations sections"
        className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 w-fit"
      >
        {(
          [
            { id: 'agents', label: 'Agents & Live Feed', count: snapshot.securityAgents.filter((a) => a.enabled).length },
            { id: 'ports', label: 'Ports & Connections', count: snapshot.portConnections.length },
            { id: 'wireless', label: 'Wireless Monitor', count: snapshot.wirelessLinks.length },
            { id: 'trace', label: 'Attack Trace & Firewall', count: snapshot.attackTraces.length },
            { id: 'globe', label: 'Threat Globe & Watchlist', count: snapshot.watchedThreats.length },
          ] as const
        ).map((tab) => {
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChangeSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-white dark:bg-[#172030] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              <span className="font-mono tabular-nums text-[11px] opacity-70">{tab.count}</span>
            </button>
          );
        })}
      </div>

      {actionMessage && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-xl bg-[#0067C0]/10 dark:bg-[#3B9EFF]/15 border border-[#0067C0]/25 text-xs text-[#005A9E] dark:text-[#60CDFF] flex items-center justify-between gap-3"
        >
          <span>{actionMessage}</span>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            className="underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: AGENTS & LIVE FEED */}
      {activeSubTab === 'agents' && (
        <div className="space-y-6">
          {/* Autonomous Security Agents Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {snapshot.securityAgents.map((agent) => {
              const statusColor =
                agent.status === 'alerting'
                  ? 'text-red-600 dark:text-red-400'
                  : agent.status === 'paused'
                    ? 'text-slate-400'
                    : 'text-emerald-600 dark:text-emerald-400';
              return (
                <div key={agent.id} className="p-5 rounded-xl fluent-surface space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="p-2 rounded-lg bg-[#0067C0]/10 dark:bg-[#3B9EFF]/15 shrink-0">
                        <AgentIcon role={agent.role} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {agent.name}
                          </h2>
                          <span className={`text-[11px] font-medium capitalize ${statusColor}`}>
                            · {agent.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                          {agent.description}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleAgent(agent, !agent.enabled)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer ${
                        agent.enabled
                          ? 'bg-emerald-600/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/20'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {agent.enabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      {agent.enabled ? 'Pause' : 'Enable'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 text-xs">
                    <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {agent.inspectedCount} inspected · {agent.blockedCount} blocked
                    </div>
                    <div className="flex items-center gap-2">
                      <label htmlFor={`mode-${agent.id}`} className="text-slate-500 dark:text-slate-400">
                        Policy:
                      </label>
                      <select
                        id={`mode-${agent.id}`}
                        value={agent.mode}
                        onChange={(e) =>
                          handleChangeAgentMode(agent, e.target.value as 'enforce' | 'monitor')
                        }
                        className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200"
                      >
                        <option value="enforce">Auto-Enforce</option>
                        <option value="monitor">Monitor Only</option>
                      </select>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Notification & Information Options + Defense Drills */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 p-5 rounded-xl fluent-surface space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Live Pop-Up Feed & Information Options
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Choose which real-time security alerts pop up globally across the OS and how long they stay visible.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleFeedPaused}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {feedPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {feedPaused ? 'Resume Pop-Up Feed' : 'Pause Pop-Up Feed'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notificationPrefs.enableLivePopups}
                    onChange={(e) =>
                      onUpdateNotificationPrefs({
                        ...notificationPrefs,
                        enableLivePopups: e.target.checked,
                      })
                    }
                    className="rounded border-slate-300 dark:border-slate-600 accent-[#0067C0]"
                  />
                  {notificationPrefs.enableLivePopups ? (
                    <Bell className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                  ) : (
                    <BellOff className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  Enable Desktop Pop-Ups
                </label>

                <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notificationPrefs.soundChime}
                    onChange={(e) =>
                      onUpdateNotificationPrefs({
                        ...notificationPrefs,
                        soundChime: e.target.checked,
                      })
                    }
                    className="rounded border-slate-300 dark:border-slate-600 accent-[#0067C0]"
                  />
                  <span>Subtle Audio Chime</span>
                </label>

                <div className="flex items-center gap-2 text-xs">
                  <label htmlFor="notif-severity" className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    Threshold:
                  </label>
                  <select
                    id="notif-severity"
                    value={notificationPrefs.minimumSeverity}
                    onChange={(e) =>
                      onUpdateNotificationPrefs({
                        ...notificationPrefs,
                        minimumSeverity: e.target.value as NotificationPreferences['minimumSeverity'],
                      })
                    }
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="all">All Severities</option>
                    <option value="warning_critical">Warnings & Critical</option>
                    <option value="critical_only">Critical Only</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Alert Categories Included in Pop-Ups
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-300">
                    {(
                      [
                        { key: 'ports', label: 'Ports & Sockets' },
                        { key: 'wireless', label: 'Wireless & Wi-Fi' },
                        { key: 'intrusion', label: 'Intrusion & Firewall' },
                        { key: 'enrollment', label: 'Enrollment & Auth' },
                      ] as const
                    ).map((cat) => (
                      <label key={cat.key} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={notificationPrefs.categories[cat.key]}
                          onChange={(e) =>
                            onUpdateNotificationPrefs({
                              ...notificationPrefs,
                              categories: {
                                ...notificationPrefs.categories,
                                [cat.key]: e.target.checked,
                              },
                            })
                          }
                          className="rounded border-slate-300 dark:border-slate-600 accent-[#0067C0]"
                        />
                        <span>{cat.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label htmlFor="notif-dismiss" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Auto-Dismiss Timer
                  </label>
                  <select
                    id="notif-dismiss"
                    value={String(notificationPrefs.autoDismissSeconds)}
                    onChange={(e) =>
                      onUpdateNotificationPrefs({
                        ...notificationPrefs,
                        autoDismissSeconds: Number(e.target.value) as 6 | 12 | 0,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="6">Auto-dismiss after 6 seconds</option>
                    <option value="12">Auto-dismiss after 12 seconds</option>
                    <option value="0">Stay visible until dismissed</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Defense Drills */}
            <div className="p-5 rounded-xl fluent-surface space-y-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Security Agent Defense Drills
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Test live pop-up notifications, automated blocking policies, and multi-hop attack path tracing safely.
              </p>
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={probeBusy !== null}
                  onClick={() => handleSimulateProbe('port_scan')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-left flex items-center justify-between cursor-pointer disabled:opacity-50"
                >
                  <span>Simulate SYN Port Scan (Port 4444)</span>
                  <Crosshair className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                </button>
                <button
                  type="button"
                  disabled={probeBusy !== null}
                  onClick={() => handleSimulateProbe('brute_force')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-left flex items-center justify-between cursor-pointer disabled:opacity-50"
                >
                  <span>Simulate Passcode Brute-Force</span>
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                </button>
                <button
                  type="button"
                  disabled={probeBusy !== null}
                  onClick={() => handleSimulateProbe('rogue_wifi')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-left flex items-center justify-between cursor-pointer disabled:opacity-50"
                >
                  <span>Simulate Rogue Wi-Fi Evil-Twin</span>
                  <WifiOff className="w-3.5 h-3.5 text-red-500" />
                </button>
                <button
                  type="button"
                  disabled={probeBusy !== null}
                  onClick={() => handleSimulateProbe('exfiltration')}
                  className="w-full px-3 py-2 rounded-lg border border-red-500/30 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium text-left flex items-center justify-between cursor-pointer disabled:opacity-50"
                >
                  <span className="text-red-700 dark:text-red-300">Simulate Exfiltration Spike</span>
                  <ShieldAlert className="w-3.5 h-3.5 text-red-500" />
                </button>
              </div>
            </div>
          </div>

          {/* Live Security Feed + Device Trust & Audit */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl fluent-surface space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Real-Time Security Event Feed
                </h2>
                <span className="text-[11px] font-mono text-slate-400">
                  {snapshot.securityEvents.length} events
                </span>
              </div>
              <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                {snapshot.securityEvents.slice(0, 20).map((evt) => (
                  <div
                    key={evt.id}
                    className="p-3 rounded-lg bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800/80 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        {evt.severity === 'critical' ? (
                          <ShieldAlert className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        ) : evt.severity === 'warning' ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        )}
                        {evt.title}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                        {new Date(evt.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">{evt.description}</p>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] font-mono text-slate-400">
                        {evt.actor}
                        {evt.sourceIp ? ` · ${evt.sourceIp}` : ''}
                        {evt.targetPort ? `:${evt.targetPort}` : ''}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {evt.traceId && (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectTraceId(evt.traceId!);
                              onChangeSubTab('trace');
                            }}
                            className="text-[11px] font-medium text-[#0067C0] dark:text-[#60CDFF] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Crosshair className="w-3 h-3" />
                            Trace
                          </button>
                        )}
                        {canBlockSourceIp(evt.sourceIp) && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleWatchIp(evt.sourceIp!, evt.title, evt.traceId)}
                              className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3 h-3" />
                              {watchedIpSet.has(evt.sourceIp!) ? 'Watching' : 'Keep Tabs'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onBlockIp(evt.sourceIp!, evt.title, evt.traceId)}
                              className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <ShieldBan className="w-3 h-3" />
                              Block IP
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              <div className="p-5 rounded-xl fluent-surface space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Device Access Control & Remote Sessions
                </h2>
                {activeOrPendingRemote.length > 0 && (
                  <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                    {activeOrPendingRemote.map((s) => {
                      const target = snapshot.devices.find((d) => d.id === s.targetDeviceId);
                      return (
                        <div
                          key={s.id}
                          className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900"
                        >
                          <span>
                            {target?.name ?? s.targetDeviceId} · {s.status}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRevokeRemote(s.id)}
                            className="px-2.5 py-1 rounded bg-red-600 text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <XCircle className="w-3 h-3" />
                            Revoke
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 max-h-52 overflow-y-auto">
                  {snapshot.devices.map((dev) => (
                    <div key={dev.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {dev.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {dev.ipAddress} · {dev.encryptionProtocol} · {dev.trustState}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {dev.trustState !== 'trusted' && (
                          <button
                            type="button"
                            onClick={() => handleTrustChange(dev.id, 'trusted')}
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium cursor-pointer whitespace-nowrap"
                          >
                            Approve
                          </button>
                        )}
                        {dev.id !== 'dev-hub-host' && dev.trustState !== 'quarantined' && (
                          <button
                            type="button"
                            onClick={() => handleTrustChange(dev.id, 'quarantined')}
                            className="px-2.5 py-1 rounded border border-red-500/30 text-red-600 dark:text-red-400 text-[11px] font-medium cursor-pointer whitespace-nowrap"
                          >
                            Quarantine
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-5 rounded-xl fluent-surface space-y-2.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Security Audit Findings
                </h2>
                {audit.findings.map((f, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300"
                  >
                    {f.severity === 'critical' ? (
                      <ShieldAlert className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />
                    ) : f.severity === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
                    )}
                    <span>{f.message}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PORTS & CONNECTIONS */}
      {activeSubTab === 'ports' && (
        <div className="space-y-6">
          <PortTrafficHeatmap
            connections={snapshot.portConnections}
            blockedIpSet={blockedIpSet}
            watchedIpSet={watchedIpSet}
            onTraceConnection={(connectionId) => handleTraceTarget({ connectionId })}
            onWatchIp={(ip, label) => void handleWatchIp(ip, label)}
            onBlockIp={(ip, reason) => void onBlockIp(ip, reason)}
            onSimulateExfiltration={() => void handleSimulateProbe('exfiltration')}
          />

          <PortBandwidthMap
            connections={snapshot.portConnections}
            blockedIpSet={blockedIpSet}
            watchedIpSet={watchedIpSet}
            onTraceConnection={(connectionId) => handleTraceTarget({ connectionId })}
            onWatchIp={(ip, label) => void handleWatchIp(ip, label)}
            onBlockIp={(ip, reason) => void onBlockIp(ip, reason)}
            onSimulateExfiltration={() => void handleSimulateProbe('exfiltration')}
          />

          <div className="p-5 rounded-xl fluent-surface space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Real-Time Ports & Network Connections
                </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live host kernel sockets (/proc/net/tcp, tcp6, udp, udp6) combined with connected device links.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={portQuery}
                onChange={(e) => setPortQuery(e.target.value)}
                placeholder="Filter port, IP, service, host..."
                aria-label="Filter ports and connections"
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-52"
              />
              <select
                aria-label="Filter by protocol"
                value={protocolFilter}
                onChange={(e) => setProtocolFilter(e.target.value as 'ALL' | PortConnection['protocol'])}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                <option value="ALL">All Protocols</option>
                <option value="TCP">TCP</option>
                <option value="TCP6">TCP6</option>
                <option value="UDP">UDP</option>
                <option value="UDP6">UDP6</option>
              </select>
              <select
                aria-label="Filter by socket state"
                value={stateFilter}
                onChange={(e) =>
                  setStateFilter(
                    e.target.value as 'ALL' | 'LISTEN' | 'ESTABLISHED' | 'SUSPICIOUS',
                  )
                }
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                <option value="ALL">All States</option>
                <option value="LISTEN">LISTEN</option>
                <option value="ESTABLISHED">ESTABLISHED</option>
                <option value="SUSPICIOUS">Suspicious / Elevated</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-3 font-medium">Proto</th>
                  <th className="py-2.5 pr-3 font-medium">Local Endpoint</th>
                  <th className="py-2.5 pr-3 font-medium">Remote Peer</th>
                  <th className="py-2.5 pr-3 font-medium">State</th>
                  <th className="py-2.5 pr-3 font-medium">Host / Medium</th>
                  <th className="py-2.5 pr-3 font-medium">Service & Risk</th>
                  <th className="py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {filteredPorts.map((conn) => {
                  const riskColor =
                    conn.riskLevel === 'suspicious'
                      ? 'text-red-600 dark:text-red-400 font-semibold'
                      : conn.riskLevel === 'elevated'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-emerald-600 dark:text-emerald-400';
                  return (
                    <tr key={conn.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                      <td className="py-2.5 pr-3 font-mono font-medium text-slate-700 dark:text-slate-300">
                        {conn.protocol}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {conn.localAddress}:{conn.localPort}
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {conn.remoteAddress}:{conn.remotePort}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-700 dark:text-slate-300">
                        {conn.state}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700 dark:text-slate-300">
                        <div>{conn.deviceName}</div>
                        <div className="text-[11px] text-slate-400">
                          {conn.interfaceType} · {conn.source}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {conn.serviceLabel}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          TX {conn.txKbps} / RX {conn.rxKbps} Kbps
                          {conn.trafficAnomaly === 'exfiltration_suspected' && (
                            <span className="ml-1.5 text-red-600 dark:text-red-400 font-semibold">
                              · Exfiltration
                            </span>
                          )}
                          {conn.trafficAnomaly === 'spike' && (
                            <span className="ml-1.5 text-amber-600 dark:text-amber-400 font-semibold">
                              · Spike
                            </span>
                          )}
                        </div>
                        <div className={`text-[11px] ${riskColor}`}>
                          {conn.riskLevel}
                          {conn.riskReason ? ` · ${conn.riskReason}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleTraceTarget({ connectionId: conn.id })}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Crosshair className="w-3 h-3" />
                            Trace
                          </button>
                          {canBlockSourceIp(conn.remoteAddress) && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleWatchIp(
                                    conn.remoteAddress,
                                    `${conn.serviceLabel} (Port ${conn.localPort})`,
                                  )
                                }
                                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Eye className="w-3 h-3 text-[#0067C0] dark:text-[#60CDFF]" />
                                {watchedIpSet.has(conn.remoteAddress) ? 'Watching' : 'Keep Tabs'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onBlockIp(
                                    conn.remoteAddress,
                                    `Blocked peer on port ${conn.localPort} (${conn.serviceLabel})`,
                                  )
                                }
                                className="px-2 py-1 rounded border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <ShieldBan className="w-3 h-3" />
                                Block
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredPorts.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      No matching sockets or ports found for the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      )}

      {/* TAB 3: WIRELESS MONITOR */}
      {activeSubTab === 'wireless' && (
        <div className="p-5 rounded-xl fluent-surface space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Wireless & Radio Interface Guard
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Inspects local kernel wireless telemetry (/proc/net/wireless, /sys/class/net) plus enrolled Wi-Fi endpoints for weak encryption or rogue BSSID spoofing.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleSimulateProbe('rogue_wifi')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer self-start"
            >
              <Radio className="w-3.5 h-3.5 text-amber-500" />
              Test Rogue AP Detection
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {snapshot.wirelessLinks.map((link: WirelessLink) => {
              const trustTone =
                link.trustFlag === 'rogue_suspected'
                  ? 'text-red-600 dark:text-red-400'
                  : link.trustFlag === 'anomalous'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400';

              return (
                <div
                  key={link.id}
                  className="p-4 rounded-xl bg-slate-50/90 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Wifi className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {link.deviceName}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {link.interfaceName} · {link.ssid} ({link.bssid})
                      </div>
                    </div>
                    <span className={`text-xs font-medium capitalize shrink-0 ${trustTone}`}>
                      {link.trustFlag.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-200/70 dark:border-slate-800">
                    <div>
                      <div className="text-slate-400">Band / Channel</div>
                      <div className="font-mono font-medium text-slate-800 dark:text-slate-200">
                        {link.band}
                        {link.channel ? ` · Ch ${link.channel}` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Signal / Link</div>
                      <div className="font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
                        {link.signalDbm !== null ? `${link.signalDbm} dBm` : 'Wired'} · {link.txRateMbps} Mbps
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Encryption</div>
                      <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {link.encryption}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] font-mono text-slate-400">Source: {link.source}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleTraceTarget({ wirelessLinkId: link.id })}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="w-3 h-3" />
                        Inspect & Trace
                      </button>
                      {link.deviceId !== 'dev-hub-host' && (
                        <button
                          type="button"
                          onClick={() => handleTrustChange(link.deviceId, 'quarantined')}
                          className="px-2.5 py-1 rounded border border-red-500/30 text-red-600 dark:text-red-400 text-[11px] font-medium cursor-pointer whitespace-nowrap"
                        >
                          Quarantine
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 4: ATTACK TRACE & FIREWALL */}
      {activeSubTab === 'trace' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Trace List */}
            <div className="p-5 rounded-xl fluent-surface space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Attack & Socket Traces
                </h2>
                <span className="text-xs font-mono text-slate-400">
                  {snapshot.attackTraces.length}
                </span>
              </div>
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {snapshot.attackTraces.map((trc) => {
                  const selected = activeTrace?.id === trc.id;
                  return (
                    <button
                      key={trc.id}
                      type="button"
                      onClick={() => onSelectTraceId(trc.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                        selected
                          ? 'border-[#0067C0] bg-[#0067C0]/8 dark:bg-[#3B9EFF]/12'
                          : 'border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {trc.attackType}
                        </span>
                        <span
                          className={`text-[11px] font-medium capitalize shrink-0 ${
                            trc.status === 'active'
                              ? 'text-red-600 dark:text-red-400'
                              : trc.status === 'blocked'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {trc.status}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {trc.sourceIp} → {trc.targetDeviceName}:{trc.targetPort} ({trc.protocol})
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Trace Path Inspector */}
            <div className="lg:col-span-2 p-5 rounded-xl fluent-surface space-y-4">
              {activeTrace ? (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        Trace {activeTrace.id} · {activeTrace.agentName} ·{' '}
                        {new Date(activeTrace.timestamp).toLocaleString()}
                      </div>
                      <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {activeTrace.attackType}
                      </h2>
                      {activeTrace.originGeo && (
                        <div className="text-xs font-mono text-[#0067C0] dark:text-[#60CDFF] mt-0.5">
                          Origin: {activeTrace.originGeo.city}, {activeTrace.originGeo.country} · {activeTrace.originGeo.asn}
                        </div>
                      )}
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                        {activeTrace.summary}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedGlobeMarkerId(`m-trc-${activeTrace.id}`);
                          onChangeSubTab('globe');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Globe className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                        Locate on 3D Globe
                      </button>
                      {canBlockSourceIp(activeTrace.sourceIp) && (
                        <button
                          type="button"
                          onClick={() =>
                            handleWatchIp(
                              activeTrace.sourceIp,
                              activeTrace.attackType,
                              activeTrace.id,
                            )
                          }
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                          {watchedIpSet.has(activeTrace.sourceIp) ? 'On Watchlist' : 'Keep Tabs'}
                        </button>
                      )}
                      {canBlockSourceIp(activeTrace.sourceIp) &&
                        (blockedIpSet.has(activeTrace.sourceIp) ? (
                          <span className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap">
                            <ShieldBan className="w-3.5 h-3.5 text-amber-500" />
                            IP Blocked
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              onBlockIp(
                                activeTrace.sourceIp,
                                activeTrace.attackType,
                                activeTrace.id,
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <ShieldBan className="w-3.5 h-3.5" />
                            Block Source IP
                          </button>
                        ))}
                      {activeTrace.targetDeviceId !== 'dev-hub-host' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleTrustChange(activeTrace.targetDeviceId, 'quarantined')
                          }
                          className="px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-medium cursor-pointer whitespace-nowrap"
                        >
                          Quarantine Target
                        </button>
                      )}
                      {activeTrace.status !== 'mitigated' && (
                        <button
                          type="button"
                          onClick={() => handleResolveTrace(activeTrace.id, 'mitigated')}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer whitespace-nowrap"
                        >
                          Mark Mitigated
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Multi-Hop Attack Path */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Multi-Hop Attack Path ({activeTrace.hops.length} Hops)
                    </h3>
                    <div className="space-y-2">
                      {activeTrace.hops.map((hop) => (
                        <div
                          key={hop.hop}
                          className="p-3 rounded-lg bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-start gap-3">
                            <span className="w-6 h-6 rounded-full bg-[#0067C0]/12 dark:bg-[#3B9EFF]/18 text-[#0067C0] dark:text-[#60CDFF] font-mono font-semibold flex items-center justify-center shrink-0">
                              {hop.hop}
                            </span>
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {hop.nodeName}{' '}
                                <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                  ({hop.ipAddress})
                                </span>
                              </div>
                              <div className="text-slate-600 dark:text-slate-400">{hop.detail}</div>
                            </div>
                          </div>
                          <div className="text-right font-mono shrink-0">
                            <div
                              className={`text-[11px] font-semibold capitalize ${
                                hop.verdict === 'blocked'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : hop.verdict === 'flagged'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {hop.verdict}
                            </div>
                            <div className="text-[11px] text-slate-400">{hop.latencyMs} ms</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Forensic Evidence */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Captured Forensic Evidence
                    </h3>
                    <ul className="space-y-1 text-xs font-mono text-slate-600 dark:text-slate-300">
                      {activeTrace.evidence.map((line, i) => (
                        <li key={i}>• {line}</li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : (
                <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                  Select a trace or run a socket/wireless trace to inspect its multi-hop network path.
                </div>
              )}
            </div>
          </div>

          {/* Active IP Firewall Blocklist */}
          <div className="p-5 rounded-xl fluent-surface space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Active IP Firewall Blocklist
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Blocked IP addresses are rejected across hub authentication and threat response rules.
                </p>
              </div>
              <form onSubmit={handleManualBlockSubmit} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={manualBlockIp}
                  onChange={(e) => setManualBlockIp(e.target.value)}
                  placeholder="IPv4 address (e.g. 198.51.100.12)"
                  aria-label="IP address to block"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-56"
                />
                <input
                  type="text"
                  value={manualBlockReason}
                  onChange={(e) => setManualBlockReason(e.target.value)}
                  placeholder="Reason (optional)"
                  aria-label="Block reason"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-44"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <ShieldBan className="w-3.5 h-3.5" />
                  Block IP
                </button>
              </form>
            </div>

            {snapshot.blockedIps.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 py-3">
                No IP addresses are currently blocked.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {snapshot.blockedIps.map((rule) => (
                  <div
                    key={rule.ip}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rule.ip}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 ml-2">
                        · {rule.reason} · by {rule.blockedBy} (
                        {new Date(rule.blockedAt).toLocaleTimeString()})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onUnblockIp(rule.ip)}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer whitespace-nowrap self-start sm:self-auto"
                    >
                      Unblock
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: 3D THREAT GLOBE & WATCHLIST */}
      {activeSubTab === 'globe' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <ThreatGlobe3D
                traces={snapshot.attackTraces}
                portConnections={snapshot.portConnections}
                watchedThreats={snapshot.watchedThreats}
                selectedMarkerId={activeGlobeMarker?.id ?? null}
                onSelectMarker={(marker) => setSelectedGlobeMarkerId(marker.id)}
              />
            </div>

            {/* Selected Origin Dossier */}
            <div className="p-5 rounded-xl fluent-surface flex flex-col justify-between gap-4">
              {activeGlobeMarker ? (
                <>
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                          Selected Threat Origin
                        </div>
                        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {activeGlobeMarker.title}
                        </h2>
                      </div>
                      <span
                        className={`text-xs font-medium capitalize shrink-0 ${
                          activeGlobeMarker.status === 'blocked' || activeGlobeMarker.status === 'mitigated'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : activeGlobeMarker.severity === 'critical'
                              ? 'text-red-600 dark:text-red-400'
                              : activeGlobeMarker.severity === 'warning'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-[#0067C0] dark:text-[#60CDFF]'
                        }`}
                      >
                        {activeGlobeMarker.status}
                      </span>
                    </div>

                    <dl className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                      <div>
                        <dt className="text-slate-400">Source IP</dt>
                        <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {activeGlobeMarker.ipAddress}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Geo Origin</dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                          {activeGlobeMarker.city}, {activeGlobeMarker.country}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Network / ASN</dt>
                        <dd className="font-mono text-slate-700 dark:text-slate-300 mt-0.5">
                          {activeGlobeMarker.asn}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Coordinates</dt>
                        <dd className="font-mono tabular-nums text-slate-700 dark:text-slate-300 mt-0.5">
                          {activeGlobeMarker.lat.toFixed(2)}, {activeGlobeMarker.lon.toFixed(2)}
                        </dd>
                      </div>
                      {activeGlobeMarker.port !== undefined && (
                        <div>
                          <dt className="text-slate-400">Target Port</dt>
                          <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                            {activeGlobeMarker.protocol ?? 'TCP'} :{activeGlobeMarker.port}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt className="text-slate-400">Watchlist Status</dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                          {watchedIpSet.has(activeGlobeMarker.ipAddress) ? 'Tracked' : 'Not Tracked'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200/70 dark:border-slate-800/80">
                    {canBlockSourceIp(activeGlobeMarker.ipAddress) && (
                      <button
                        type="button"
                        onClick={() =>
                          handleWatchIp(
                            activeGlobeMarker.ipAddress,
                            activeGlobeMarker.title,
                            activeGlobeMarker.traceId,
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {watchedIpSet.has(activeGlobeMarker.ipAddress) ? 'On Watchlist' : 'Keep Tabs'}
                      </button>
                    )}
                    {activeGlobeMarker.traceId && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTraceId(activeGlobeMarker.traceId!);
                          onChangeSubTab('trace');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                        Trace Full Path
                      </button>
                    )}
                    {canBlockSourceIp(activeGlobeMarker.ipAddress) &&
                      !blockedIpSet.has(activeGlobeMarker.ipAddress) && (
                        <button
                          type="button"
                          onClick={() =>
                            onBlockIp(
                              activeGlobeMarker.ipAddress,
                              activeGlobeMarker.title,
                              activeGlobeMarker.traceId,
                            )
                          }
                          className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <ShieldBan className="w-3.5 h-3.5" />
                          Block IP
                        </button>
                      )}
                  </div>
                </>
              ) : (
                <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                  No active threat origins detected. Run a defense drill or add an IP to the Threat Watchlist below.
                </div>
              )}
            </div>
          </div>

          {/* Threat Watchlist ("Keep Tabs") */}
          <div className="p-5 rounded-xl fluent-surface space-y-4">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Threat Watchlist — Keep Tabs on Origins
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Monitor suspicious external peers across scans, correlate repeat socket activity, store analyst notes, and trigger automatic pop-up alerts.
                </p>
              </div>
              <form onSubmit={handleManualWatchSubmit} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={watchFormIp}
                  onChange={(e) => setWatchFormIp(e.target.value)}
                  placeholder="IP / Host (e.g. 203.0.113.91)"
                  aria-label="IP address or hostname to keep tabs on"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-48"
                />
                <input
                  type="text"
                  value={watchFormLabel}
                  onChange={(e) => setWatchFormLabel(e.target.value)}
                  placeholder="Label (optional)"
                  aria-label="Watchlist label"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-36"
                />
                <input
                  type="text"
                  value={watchFormNotes}
                  onChange={(e) => setWatchFormNotes(e.target.value)}
                  placeholder="Analyst notes (optional)"
                  aria-label="Watchlist notes"
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-44"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Keep Tabs
                </button>
              </form>
            </div>

            {snapshot.watchedThreats.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Your Threat Watchlist is empty. Click &ldquo;Keep Tabs&rdquo; on any socket, alert, or globe marker, or enter an IP above.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {snapshot.watchedThreats.map((item) => {
                  const isEditing = editingNoteId === item.id;
                  const isBusy = watchBusyId === item.id;
                  const statusTone =
                    item.status === 'blocked'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : item.status === 'escalated'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-[#0067C0] dark:text-[#60CDFF]';

                  return (
                    <div key={item.id} className="py-3.5 space-y-2 text-xs">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {item.ipAddress}
                            </span>
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              · {item.label}
                            </span>
                            <span className={`font-semibold capitalize ${statusTone}`}>
                              · {item.status}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {item.city}, {item.country} · {item.asn} · {item.hitCount}{' '}
                            {item.hitCount === 1 ? 'hit' : 'hits'} · Last seen{' '}
                            {new Date(item.lastSeenAt).toLocaleTimeString()}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleCheckWatch(item.id)}
                            className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${isBusy ? 'animate-spin' : ''}`} />
                            Check Now
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const match = globeMarkers.find((m) => m.ipAddress === item.ipAddress);
                              if (match) setSelectedGlobeMarkerId(match.id);
                            }}
                            className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Globe className="w-3 h-3 text-[#0067C0] dark:text-[#60CDFF]" />
                            Locate on Globe
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleUpdateWatch(item.id, {
                                autoAlertOnActivity: !item.autoAlertOnActivity,
                              })
                            }
                            className={`px-2.5 py-1 rounded border font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                              item.autoAlertOnActivity
                                ? 'border-[#0067C0]/35 bg-[#0067C0]/10 text-[#005A9E] dark:text-[#60CDFF]'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500'
                            }`}
                          >
                            <Bell className="w-3 h-3" />
                            Auto-Alert: {item.autoAlertOnActivity ? 'On' : 'Off'}
                          </button>
                          {!blockedIpSet.has(item.ipAddress) && canBlockSourceIp(item.ipAddress) && (
                            <button
                              type="button"
                              onClick={() =>
                                onBlockIp(
                                  item.ipAddress,
                                  `Blocked from Threat Watchlist: ${item.label}`,
                                  item.linkedTraceIds[0],
                                )
                              }
                              className="px-2.5 py-1 rounded border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <ShieldBan className="w-3 h-3" />
                              Block IP
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRemoveWatch(item.id)}
                            aria-label={`Remove ${item.ipAddress} from watchlist`}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Analyst Notes Row */}
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        {isEditing ? (
                          <>
                            <input
                              type="text"
                              value={editingNoteText}
                              onChange={(e) => setEditingNoteText(e.target.value)}
                              placeholder="Enter analyst notes..."
                              className="flex-1 min-w-[200px] px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                await handleUpdateWatch(item.id, { notes: editingNoteText });
                                setEditingNoteId(null);
                              }}
                              className="px-2.5 py-1 rounded bg-[#0067C0] text-white font-medium cursor-pointer"
                            >
                              Save Note
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingNoteId(null)}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="text-slate-500 dark:text-slate-400">
                              Notes: {item.notes || 'None'}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteId(item.id);
                                setEditingNoteText(item.notes);
                              }}
                              className="text-[#0067C0] dark:text-[#60CDFF] hover:underline cursor-pointer"
                            >
                              Edit Note
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
