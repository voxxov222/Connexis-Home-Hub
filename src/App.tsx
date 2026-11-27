import { KeyRound, Moon, Plus, Sun } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthModal } from './components/AuthModal.tsx';
import { ConnectDeviceModal } from './components/ConnectDeviceModal.tsx';
import { DeviceInspectorDrawer } from './components/DeviceInspectorDrawer.tsx';
import { LiveSecurityPopups } from './components/LiveSecurityPopups.tsx';
import { PairingCompanionView } from './components/PairingCompanionView.tsx';
import { type NavSection, NAV_ITEMS, SidebarNav } from './components/SidebarNav.tsx';
import { AiAssistantView } from './components/views/AiAssistantView.tsx';
import { AutomationsView } from './components/views/AutomationsView.tsx';
import { FileSharingView } from './components/views/FileSharingView.tsx';
import { HomeDashboardView } from './components/views/HomeDashboardView.tsx';
import { MediaSharingView } from './components/views/MediaSharingView.tsx';
import { MyDevicesView } from './components/views/MyDevicesView.tsx';
import { NetworkMapView } from './components/views/NetworkMapView.tsx';
import { RemoteControlView } from './components/views/RemoteControlView.tsx';
import { RemoteDevicesView } from './components/views/RemoteDevicesView.tsx';
import { SecurityCenterView, type SecuritySubTab } from './components/views/SecurityCenterView.tsx';
import { SettingsView } from './components/views/SettingsView.tsx';
import { shouldShowNotificationToast } from './lib/networkLogic.ts';
import type {
  BlockedIpRule,
  NetworkDevice,
  NetworkSnapshot,
  NotificationPreferences,
  PortConnection,
  SecurityAgent,
  SecurityEvent,
  WatchedThreat,
  WirelessLink,
} from './lib/types.ts';

const NOTIF_PREFS_STORAGE_KEY = 'connexis_notif_prefs_v1';

const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  enableLivePopups: true,
  minimumSeverity: 'all',
  autoDismissSeconds: 12,
  soundChime: false,
  categories: {
    ports: true,
    wireless: true,
    intrusion: true,
    enrollment: true,
  },
};

function loadNotificationPrefs(): NotificationPreferences {
  try {
    const raw = localStorage.getItem(NOTIF_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    return {
      enableLivePopups: parsed.enableLivePopups ?? DEFAULT_NOTIFICATION_PREFS.enableLivePopups,
      minimumSeverity: parsed.minimumSeverity ?? DEFAULT_NOTIFICATION_PREFS.minimumSeverity,
      autoDismissSeconds: parsed.autoDismissSeconds ?? DEFAULT_NOTIFICATION_PREFS.autoDismissSeconds,
      soundChime: parsed.soundChime ?? DEFAULT_NOTIFICATION_PREFS.soundChime,
      categories: {
        ports: parsed.categories?.ports ?? true,
        wireless: parsed.categories?.wireless ?? true,
        intrusion: parsed.categories?.intrusion ?? true,
        enrollment: parsed.categories?.enrollment ?? true,
      },
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

function playSecurityChime(severity: SecurityEvent['severity']) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = severity === 'critical' ? 880 : severity === 'warning' ? 660 : 520;
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
    osc.onended = () => {
      ctx.close().catch(() => {});
    };
  } catch {
    // Ignore audio context restrictions
  }
}

export default function App() {
  const [pairCode, setPairCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('p') || params.get('pairToken') || params.get('code');
    if (code) return code;
    if (params.get('pair') === '1' || params.get('companion') === '1') return '';
    return null;
  });

  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [snapshot, setSnapshot] = useState<NetworkSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [activeFolderId, setActiveFolderId] = useState<string>('fld-home');
  const [remoteTargetId, setRemoteTargetId] = useState<string | null>(null);
  const [remoteFilesTargetId, setRemoteFilesTargetId] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [liveFrame, setLiveFrame] = useState<{ deviceId: string; dataUrl: string } | null>(null);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences>(loadNotificationPrefs);
  const [liveToasts, setLiveToasts] = useState<SecurityEvent[]>([]);
  const [feedPaused, setFeedPaused] = useState(false);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [securitySubTab, setSecuritySubTab] = useState<SecuritySubTab>('agents');

  const wsRef = useRef<WebSocket | null>(null);
  const prefsRef = useRef(notificationPrefs);
  const feedPausedRef = useRef(feedPaused);

  useEffect(() => {
    prefsRef.current = notificationPrefs;
    try {
      localStorage.setItem(NOTIF_PREFS_STORAGE_KEY, JSON.stringify(notificationPrefs));
    } catch {
      // ignore storage quota errors
    }
  }, [notificationPrefs]);

  useEffect(() => {
    feedPausedRef.current = feedPaused;
  }, [feedPaused]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [theme]);

  const authHeaders = useCallback((): Record<string, string> => {
    return sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {};
  }, [sessionToken]);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error('Failed to load hub state.');
      const data = (await res.json()) as NetworkSnapshot;
      setSnapshot(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach Connexis server.');
    }
  }, []);

  useEffect(() => {
    if (pairCode !== null) return;
    fetchState();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connectWs = () => {
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'dashboard:subscribe' }));
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.event === 'state:sync') {
            setSnapshot(msg.payload as NetworkSnapshot);
          } else if (msg.event === 'security:alert') {
            const evt = msg.payload as SecurityEvent;
            setSnapshot((prev) => {
              if (!prev) return prev;
              const deduped = [evt, ...prev.securityEvents.filter((e) => e.id !== evt.id)].slice(0, 60);
              return { ...prev, securityEvents: deduped };
            });
            if (!feedPausedRef.current && shouldShowNotificationToast(evt, prefsRef.current)) {
              setLiveToasts((prev) => [evt, ...prev.filter((t) => t.id !== evt.id)].slice(0, 4));
              if (prefsRef.current.soundChime) {
                playSecurityChime(evt.severity);
              }
            }
          } else if (msg.event === 'security:telemetry') {
            const payload = msg.payload as {
              portConnections?: PortConnection[];
              wirelessLinks?: WirelessLink[];
              securityAgents?: SecurityAgent[];
              blockedIps?: BlockedIpRule[];
              watchedThreats?: WatchedThreat[];
            };
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    portConnections: payload.portConnections ?? prev.portConnections,
                    wirelessLinks: payload.wirelessLinks ?? prev.wirelessLinks,
                    securityAgents: payload.securityAgents ?? prev.securityAgents,
                    blockedIps: payload.blockedIps ?? prev.blockedIps,
                    watchedThreats: payload.watchedThreats ?? prev.watchedThreats,
                  }
                : prev,
            );
          } else if (msg.event === 'remote:frame') {
            setLiveFrame({ deviceId: msg.payload.deviceId, dataUrl: msg.payload.dataUrl });
          }
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        if (!disposed) {
          reconnectTimer = window.setTimeout(connectWs, 2500);
        }
      };
    };

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [fetchState, pairCode]);

  const handleUpdateTrust = async (deviceId: string, trustState: 'trusted' | 'quarantined') => {
    const res = await fetch(`/api/devices/${deviceId}/trust`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ trustState }),
    });
    if (res.status === 401) {
      setAuthModalOpen(true);
      return;
    }
    await fetchState();
  };

  const handleRemoveDevice = async (deviceId: string) => {
    const res = await fetch(`/api/devices/${deviceId}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      setAuthModalOpen(true);
      return;
    }
    setSelectedDeviceId(null);
    await fetchState();
  };

  const handleRunScan = async () => {
    await fetch('/api/discovery/scan', { method: 'POST' });
    await fetchState();
  };

  const handleSendRemoteInput = (sessionId: string, targetDeviceId: string, payload: unknown) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'remote:input', sessionId, targetDeviceId, payload }));
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() });
    setSessionToken(null);
  };

  const handleDismissToast = useCallback((id: string) => {
    setLiveToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleBlockIp = async (ip: string, reason: string, traceId?: string) => {
    const res = await fetch('/api/security/block-ip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ip, reason, traceId }),
    });
    if (res.status === 401) {
      setAuthModalOpen(true);
      return;
    }
    await fetchState();
  };

  const handleUnblockIp = async (ip: string) => {
    const res = await fetch(`/api/security/block-ip/${encodeURIComponent(ip)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      setAuthModalOpen(true);
      return;
    }
    await fetchState();
  };

  const handleTraceAlert = (evt: SecurityEvent) => {
    setActiveSection('security');
    setSecuritySubTab('trace');
    if (evt.traceId) {
      setSelectedTraceId(evt.traceId);
    } else if (snapshot?.attackTraces[0]) {
      setSelectedTraceId(snapshot.attackTraces[0].id);
    }
    handleDismissToast(evt.id);
  };

  if (pairCode !== null) {
    return (
      <PairingCompanionView
        initialCode={pairCode}
        onExitToHub={() => {
          window.history.replaceState({}, '', '/');
          setPairCode(null);
        }}
      />
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full p-6 rounded-2xl fluent-surface text-center space-y-3">
          <h1 className="text-lg font-semibold">Connexis Hub Connection Error</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{loadError}</p>
          <button
            type="button"
            onClick={fetchState}
            className="px-4 py-2 rounded-lg bg-[#0067C0] text-white text-sm font-medium cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="text-sm text-slate-500 dark:text-slate-400">
          Initializing Connexis Personal Network OS...
        </div>
      </div>
    );
  }

  const selectedDevice: NetworkDevice | null =
    snapshot.devices.find((d) => d.id === selectedDeviceId) || null;
  const pendingCount = snapshot.devices.filter((d) => d.trustState === 'pending').length;
  const activeAlertCount = snapshot.attackTraces.filter((t) => t.status === 'active').length;
  const activeNavLabel = NAV_ITEMS.find((i) => i.id === activeSection)?.label ?? 'Home Dashboard';

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F3F5F9] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      <SidebarNav
        active={activeSection}
        onSelect={setActiveSection}
        hubName={snapshot.settings.hubName}
        pendingCount={pendingCount + activeAlertCount}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top OS Breadcrumb & Utility Bar */}
        <header className="px-4 sm:px-6 py-3 border-b border-slate-200/80 dark:border-slate-800/90 bg-white/75 dark:bg-[#0F1521]/85 flex items-center justify-between gap-3 sm:gap-8">
          <div className="text-sm font-medium text-slate-600 dark:text-slate-300 truncate min-w-0">
            <span className="hidden sm:inline">{snapshot.settings.hubName}</span>
            <span className="hidden sm:inline mx-2 text-slate-400" aria-hidden="true">/</span>
            <span className="text-slate-900 dark:text-white font-semibold">{activeNavLabel}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            {snapshot.settings.adminClaimed && !sessionToken && (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Unlock
              </button>
            )}

            <button
              type="button"
              onClick={() => setConnectOpen(true)}
              className="px-3.5 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Connect Device
            </button>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {activeSection === 'home' && (
            <HomeDashboardView
              snapshot={snapshot}
              selectedDeviceId={selectedDeviceId}
              onSelectDevice={(d) => setSelectedDeviceId(d.id)}
              onOpenConnect={() => setConnectOpen(true)}
              onNavigate={setActiveSection}
            />
          )}

          {activeSection === 'devices' && (
            <MyDevicesView
              devices={snapshot.devices}
              onSelectDevice={(d) => setSelectedDeviceId(d.id)}
              onOpenConnect={() => setConnectOpen(true)}
              onRunScan={handleRunScan}
            />
          )}

          {activeSection === 'remote-files' && (
            <RemoteDevicesView
              snapshot={snapshot}
              initialDeviceId={remoteFilesTargetId}
              authHeaders={authHeaders}
              onRefreshState={fetchState}
              onRequireAuth={() => setAuthModalOpen(true)}
              onOpenConnect={() => setConnectOpen(true)}
            />
          )}

          {activeSection === 'map' && (
            <NetworkMapView
              snapshot={snapshot}
              selectedDeviceId={selectedDeviceId}
              onSelectDevice={(d) => setSelectedDeviceId(d.id)}
            />
          )}

          {activeSection === 'files' && (
            <FileSharingView
              snapshot={snapshot}
              activeFolderId={activeFolderId}
              onSelectFolder={setActiveFolderId}
              authHeaders={authHeaders}
              onRefreshState={fetchState}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeSection === 'remote' && (
            <RemoteControlView
              snapshot={snapshot}
              initialDeviceId={remoteTargetId}
              liveFrame={liveFrame}
              onSendRemoteInput={handleSendRemoteInput}
              authHeaders={authHeaders}
              onRefreshState={fetchState}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeSection === 'media' && (
            <MediaSharingView
              snapshot={snapshot}
              onJumpToFiles={() => setActiveSection('files')}
            />
          )}

          {activeSection === 'ai' && (
            <AiAssistantView
              snapshot={snapshot}
              authHeaders={authHeaders}
              onRefreshState={fetchState}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeSection === 'security' && (
            <SecurityCenterView
              snapshot={snapshot}
              authHeaders={authHeaders}
              onRefreshState={fetchState}
              onRequireAuth={() => setAuthModalOpen(true)}
              notificationPrefs={notificationPrefs}
              onUpdateNotificationPrefs={setNotificationPrefs}
              feedPaused={feedPaused}
              onToggleFeedPaused={() => setFeedPaused((v) => !v)}
              selectedTraceId={selectedTraceId}
              onSelectTraceId={setSelectedTraceId}
              activeSubTab={securitySubTab}
              onChangeSubTab={setSecuritySubTab}
              onBlockIp={handleBlockIp}
              onUnblockIp={handleUnblockIp}
            />
          )}

          {activeSection === 'automations' && (
            <AutomationsView snapshot={snapshot} onRefreshState={fetchState} />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              snapshot={snapshot}
              theme={theme}
              onToggleTheme={setTheme}
              authHeaders={authHeaders}
              isAuthenticated={Boolean(sessionToken)}
              onRequireAuth={() => setAuthModalOpen(true)}
              onLogout={handleLogout}
              onRefreshState={fetchState}
            />
          )}
        </main>
      </div>

      <DeviceInspectorDrawer
        device={selectedDevice}
        folders={snapshot.folders}
        onClose={() => setSelectedDeviceId(null)}
        onUpdateTrust={handleUpdateTrust}
        onRemoveDevice={handleRemoveDevice}
        onLaunchRemote={(dev) => {
          setRemoteTargetId(dev.id);
          setSelectedDeviceId(null);
          setActiveSection('remote');
        }}
        onBrowseFiles={(dev) => {
          setRemoteFilesTargetId(dev.id);
          setSelectedDeviceId(null);
          setActiveSection('remote-files');
        }}
        onOpenFolder={(folderId) => {
          setActiveFolderId(folderId);
          setSelectedDeviceId(null);
          setActiveSection('files');
        }}
      />

      <ConnectDeviceModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onRefreshState={fetchState}
        onSelectDevice={(devId) => {
          setConnectOpen(false);
          setSelectedDeviceId(devId);
        }}
      />

      <AuthModal
        open={authModalOpen}
        adminClaimed={snapshot.settings.adminClaimed}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(token) => {
          setSessionToken(token);
          fetchState();
        }}
      />

      <LiveSecurityPopups
        toasts={liveToasts}
        prefs={notificationPrefs}
        onDismiss={handleDismissToast}
        onTraceAlert={handleTraceAlert}
        onBlockIp={(ip, reason, traceId) => {
          void handleBlockIp(ip, reason, traceId);
        }}
      />
    </div>
  );
}
