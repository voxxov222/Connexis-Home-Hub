import { Download, KeyRound, Lock, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import type { NetworkSnapshot } from '../../lib/types.ts';

interface SettingsViewProps {
  snapshot: NetworkSnapshot;
  theme: 'light' | 'dark';
  onToggleTheme: (theme: 'light' | 'dark') => void;
  authHeaders: () => Record<string, string>;
  isAuthenticated: boolean;
  onRequireAuth: () => void;
  onLogout: () => Promise<void>;
  onRefreshState: () => Promise<void>;
}

export function SettingsView({
  snapshot,
  theme,
  onToggleTheme,
  authHeaders,
  isAuthenticated,
  onRequireAuth,
  onLogout,
  onRefreshState,
}: SettingsViewProps) {
  const [hubName, setHubName] = useState(snapshot.settings.hubName);
  const [localDomain, setLocalDomain] = useState(snapshot.settings.localDomain);
  const [gatewayIp, setGatewayIp] = useState(snapshot.settings.routerGatewayIp);
  const [remoteAccess, setRemoteAccess] = useState(snapshot.settings.remoteAccessEnabled);
  const [requireRemoteAuth, setRequireRemoteAuth] = useState(snapshot.settings.requireExplicitRemoteAuth);
  const [showDemo, setShowDemo] = useState(snapshot.settings.showDemoDevices);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        hubName,
        localDomain,
        routerGatewayIp: gatewayIp,
        remoteAccessEnabled: remoteAccess,
        requireExplicitRemoteAuth: requireRemoteAuth,
        showDemoDevices: showDemo,
      }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    setSavedNotice('Settings saved and applied across the hub.');
    await onRefreshState();
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Settings & Architecture
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Configure appearance, router gateway profile, administrator security, and companion setup.
        </p>
      </div>

      {/* Theme & Security Session */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 rounded-xl fluent-surface space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Appearance (Fluent Theme)
          </h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onToggleTheme('light')}
              className={`flex-1 py-2.5 px-3 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer ${
                theme === 'light'
                  ? 'border-[#0067C0] bg-[#0067C0]/10 text-[#0067C0]'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Sun className="w-4 h-4" />
              Light Mode
            </button>
            <button
              type="button"
              onClick={() => onToggleTheme('dark')}
              className={`flex-1 py-2.5 px-3 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer ${
                theme === 'dark'
                  ? 'border-[#3B9EFF] bg-[#3B9EFF]/15 text-[#60CDFF]'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Moon className="w-4 h-4" />
              Dark Mode
            </button>
          </div>
        </div>

        <div className="p-5 rounded-xl fluent-surface space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Administrator Access
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {snapshot.settings.adminClaimed
              ? isAuthenticated
                ? 'Administrator passcode is active and your session is unlocked.'
                : 'Hub is protected by an administrator passcode. Sign in to unlock mutations.'
              : 'No administrator passcode claimed yet. Claim one to lock remote control and trust policies.'}
          </p>
          <div className="flex gap-2">
            {!isAuthenticated || !snapshot.settings.adminClaimed ? (
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-4 py-2 rounded-lg bg-[#0067C0] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {snapshot.settings.adminClaimed ? 'Unlock Session' : 'Claim Admin Passcode'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onLogout}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Lock Session
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Network Configuration Form */}
      <form onSubmit={handleSave} className="p-5 rounded-xl fluent-surface space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Hub & Router Network Profile
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="set-hub-name" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Hub Display Name
            </label>
            <input
              id="set-hub-name"
              type="text"
              value={hubName}
              onChange={(e) => setHubName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div>
            <label htmlFor="set-domain" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Local mDNS Domain
            </label>
            <input
              id="set-domain"
              type="text"
              value={localDomain}
              onChange={(e) => setLocalDomain(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div>
            <label htmlFor="set-gateway" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Router Gateway IP
            </label>
            <input
              id="set-gateway"
              type="text"
              value={gatewayIp}
              onChange={(e) => setGatewayIp(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-2">
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={remoteAccess}
              onChange={(e) => setRemoteAccess(e.target.checked)}
            />
            <span>Enable authenticated remote relay outside home LAN</span>
          </label>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={requireRemoteAuth}
              onChange={(e) => setRequireRemoteAuth(e.target.checked)}
            />
            <span>Require explicit user authorization before remote control sessions</span>
          </label>
          <label className="flex items-center gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={showDemo}
              onChange={(e) => setShowDemo(e.target.checked)}
            />
            <span>Show clearly labeled demonstration reference devices alongside live devices</span>
          </label>
        </div>

        {savedNotice && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400">{savedNotice}</p>
        )}

        <button
          type="submit"
          className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium cursor-pointer"
        >
          Save Configuration
        </button>
      </form>

      {/* Architecture & Protocol Documentation */}
      <div className="p-5 rounded-xl fluent-surface space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Protocols, Permissions & Companion Installation
          </h2>
          <a
            href="/api/companion/script"
            download="connexis-agent.mjs"
            className="text-xs font-medium text-[#0067C0] dark:text-[#60CDFF] inline-flex items-center gap-1 hover:underline"
          >
            <Download className="w-3.5 h-3.5" />
            Download Agent
          </a>
        </div>
        <div className="text-xs text-slate-600 dark:text-slate-400 space-y-2 leading-relaxed">
          <p>
            <strong>Discovery Protocols:</strong> Server executes UDP multicast SSDP/UPnP M-SEARCH (`239.255.255.250:1900`) and mDNS/Bonjour (`224.0.0.251:5353`) alongside QR single-use token enrollment and manual IPv4/hostname TCP probing.
          </p>
          <p>
            <strong>Companion Agent Permissions:</strong> `connexis-agent.mjs` reads hostname, platform, CPU load, and memory usage. Shared folders require explicit `--shared-dir` path opt-in; remote power commands require `--allow-power`. Entire filesystems are never exposed.
          </p>
          <p>
            <strong>Remote Access & Security:</strong> All companion links and remote screen/input relays authenticate over WebSocket (`WSS/TLS`) using server-verified pairing tokens, scrypt-derived admin passcodes, and least-privilege session permissions.
          </p>
        </div>
      </div>
    </div>
  );
}
