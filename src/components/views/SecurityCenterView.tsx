import { AlertTriangle, CheckCircle2, Lock, Shield, ShieldAlert, XCircle } from 'lucide-react';
import { assessNetworkSecurity } from '../../lib/networkLogic.ts';
import type { NetworkSnapshot } from '../../lib/types.ts';

interface SecurityCenterViewProps {
  snapshot: NetworkSnapshot;
  authHeaders: () => Record<string, string>;
  onRefreshState: () => Promise<void>;
  onRequireAuth: () => void;
}

export function SecurityCenterView({
  snapshot,
  authHeaders,
  onRefreshState,
  onRequireAuth,
}: SecurityCenterViewProps) {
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

  const activeOrPendingRemote = snapshot.remoteSessions.filter(
    (s) => s.status === 'active' || s.status === 'awaiting_authorization',
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Network Security Center
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Device trust verification, encryption status, remote session revocation, and auditable event logs.
          </p>
        </div>
        {!snapshot.settings.adminClaimed && (
          <button
            type="button"
            onClick={onRequireAuth}
            className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            Claim Admin Passcode
          </button>
        )}
      </div>

      {/* Audit Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl fluent-surface space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Security Status</span>
            <Shield className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {audit.label}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Audit index: {audit.score}/100 · {snapshot.settings.encryptionMode}
          </div>
        </div>

        <div className="p-5 rounded-xl fluent-surface space-y-2">
          <div className="text-xs text-slate-500 dark:text-slate-400">Device Trust Inventory</div>
          <div className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {audit.trustedCount} Trusted
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {audit.pendingCount} pending approval · {audit.quarantinedCount} quarantined
          </div>
        </div>

        <div className="p-5 rounded-xl fluent-surface space-y-2">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Remote Access</div>
          <div className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {audit.activeRemoteSessions} Active
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Explicit user authorization: {snapshot.settings.requireExplicitRemoteAuth ? 'Enforced' : 'Optional'}
          </div>
        </div>
      </div>

      {/* Security Findings */}
      <div className="p-5 rounded-xl fluent-surface space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Security Findings & Recommendations
        </h2>
        <div className="space-y-2">
          {audit.findings.map((f, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300"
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

      {/* Device Trust & Remote Session Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl fluent-surface space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Device Access Control
          </h2>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
            {snapshot.devices.map((dev) => (
              <div key={dev.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {dev.name}
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {dev.ipAddress} · {dev.encryptionProtocol} · {dev.trustState}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {dev.trustState !== 'trusted' && (
                    <button
                      type="button"
                      onClick={() => handleTrustChange(dev.id, 'trusted')}
                      className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-medium cursor-pointer"
                    >
                      Approve
                    </button>
                  )}
                  {dev.id !== 'dev-hub-host' && dev.trustState !== 'quarantined' && (
                    <button
                      type="button"
                      onClick={() => handleTrustChange(dev.id, 'quarantined')}
                      className="px-2.5 py-1 rounded border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium cursor-pointer"
                    >
                      Quarantine
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-xl fluent-surface space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Remote Sessions & Event Log
          </h2>
          {activeOrPendingRemote.length > 0 && (
            <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              {activeOrPendingRemote.map((s) => {
                const target = snapshot.devices.find((d) => d.id === s.targetDeviceId);
                return (
                  <div key={s.id} className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">
                    <span>
                      {target?.name ?? s.targetDeviceId} · {s.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRevokeRemote(s.id)}
                      className="px-2.5 py-1 rounded bg-red-600 text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3 h-3" />
                      Revoke
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-2.5 max-h-72 overflow-y-auto">
            {snapshot.securityEvents.slice(0, 14).map((evt) => (
              <div key={evt.id} className="text-xs space-y-0.5 pb-2 border-b border-slate-200/60 dark:border-slate-800/70">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{evt.title}</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {new Date(evt.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">{evt.description}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
