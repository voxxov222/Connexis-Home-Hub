import {
  Clipboard,
  Lock,
  MonitorPlay,
  Power,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import type { NetworkSnapshot, RemotePermissions } from '../../lib/types.ts';

interface RemoteControlViewProps {
  snapshot: NetworkSnapshot;
  initialDeviceId?: string | null;
  liveFrame: { deviceId: string; dataUrl: string } | null;
  onSendRemoteInput: (sessionId: string, targetDeviceId: string, payload: unknown) => void;
  authHeaders: () => Record<string, string>;
  onRefreshState: () => Promise<void>;
  onRequireAuth: () => void;
}

export function RemoteControlView({
  snapshot,
  initialDeviceId,
  liveFrame,
  onSendRemoteInput,
  authHeaders,
  onRefreshState,
  onRequireAuth,
}: RemoteControlViewProps) {
  const controllableDevices = snapshot.devices.filter((d) => d.trustState !== 'quarantined');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    initialDeviceId || controllableDevices[0]?.id || '',
  );
  const [permissions, setPermissions] = useState<RemotePermissions>({
    viewScreen: true,
    controlInput: true,
    clipboardSync: true,
    fileAccess: false,
    powerActions: true,
  });
  const [clipboardText, setClipboardText] = useState('');
  const [commandFeedback, setCommandFeedback] = useState<string | null>(null);
  const [confirmPower, setConfirmPower] = useState<string | null>(null);

  const activeSession = snapshot.remoteSessions.find(
    (s) => s.targetDeviceId === selectedDeviceId && (s.status === 'active' || s.status === 'awaiting_authorization'),
  );
  const targetDevice = snapshot.devices.find((d) => d.id === selectedDeviceId);

  const handleRequestSession = async () => {
    if (!selectedDeviceId) return;
    const res = await fetch('/api/remote/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        targetDeviceId: selectedDeviceId,
        requesterName: 'Hub Administrator',
        permissions,
      }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleAuthorize = async (sessionId: string, approve: boolean) => {
    const res = await fetch(`/api/remote/sessions/${sessionId}/authorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ approve }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleEndSession = async (sessionId: string, revoke: boolean) => {
    const res = await fetch(`/api/remote/sessions/${sessionId}/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ revoke }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    await onRefreshState();
  };

  const handleSyncClipboard = async () => {
    if (!activeSession || activeSession.status !== 'active') return;
    const res = await fetch(`/api/remote/sessions/${activeSession.id}/clipboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ text: clipboardText }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    setCommandFeedback('Clipboard payload synced over encrypted channel.');
    await onRefreshState();
  };

  const handlePowerAction = async (action: string) => {
    if (!activeSession || activeSession.status !== 'active') return;
    const res = await fetch(`/api/remote/sessions/${activeSession.id}/power`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ action }),
    });
    if (res.status === 401) {
      onRequireAuth();
      return;
    }
    const data = await res.json();
    setConfirmPower(null);
    setCommandFeedback(
      data.dispatched
        ? `Power command "${action}" dispatched to live companion agent.`
        : `Power command "${action}" logged; companion agent is not actively streaming OS power control.`,
    );
    await onRefreshState();
  };

  const frameForTarget =
    liveFrame && liveFrame.deviceId === selectedDeviceId ? liveFrame.dataUrl : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Remote Control Center
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Encrypted remote screen viewing, input relay, clipboard sync, and power management with explicit authorization.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Session Configuration Column */}
        <div className="p-5 rounded-xl fluent-surface space-y-5 h-fit">
          <div>
            <label htmlFor="remote-device" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Target Device
            </label>
            <select
              id="remote-device"
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              {controllableDevices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.ipAddress})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Session Permissions
            </div>
            {(
              [
                ['viewScreen', 'View remote display stream'],
                ['controlInput', 'Mouse & keyboard control'],
                ['clipboardSync', 'Clipboard synchronization'],
                ['fileAccess', 'Remote shared folder access'],
                ['powerActions', 'Restart, sleep & lock commands'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2.5 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={permissions[key]}
                  onChange={(e) => setPermissions((p) => ({ ...p, [key]: e.target.checked }))}
                />
                <span className="text-slate-700 dark:text-slate-300">{label}</span>
              </label>
            ))}
          </div>

          {!activeSession && (
            <button
              type="button"
              onClick={handleRequestSession}
              disabled={!selectedDeviceId}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <MonitorPlay className="w-4 h-4" />
              Request Remote Session
            </button>
          )}

          {activeSession && activeSession.status === 'awaiting_authorization' && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <ShieldAlert className="w-4 h-4" />
                Explicit User Authorization Required
              </div>
              <p className="text-xs text-amber-700 dark:text-amber-200/80">
                Approve remote control for {targetDevice?.name} to open the encrypted WebSocket relay.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleAuthorize(activeSession.id, true)}
                  className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                >
                  Authorize Session
                </button>
                <button
                  type="button"
                  onClick={() => handleAuthorize(activeSession.id, false)}
                  className="py-2 px-3 rounded-lg border border-red-400 text-red-600 dark:text-red-400 text-xs font-medium cursor-pointer"
                >
                  Deny
                </button>
              </div>
            </div>
          )}

          {activeSession && activeSession.status === 'active' && (
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                Authorized Encrypted Session Active
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleEndSession(activeSession.id, false)}
                  className="flex-1 py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Disconnect
                </button>
                <button
                  type="button"
                  onClick={() => handleEndSession(activeSession.id, true)}
                  className="flex-1 py-2 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Revoke Access
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Interactive Remote Surface & Controls */}
        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-xl fluent-surface overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {targetDevice ? `${targetDevice.name} · ${targetDevice.ipAddress}` : 'Select a device'}
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400">
                {activeSession?.status === 'active'
                  ? targetDevice?.agentConnected
                    ? 'WSS Live Relay'
                    : 'Agent Standby'
                  : 'Session Inactive'}
              </span>
            </div>

            <div
              className="h-80 bg-[#0B111E] flex flex-col items-center justify-center p-6 text-center relative"
              onClick={(e) => {
                if (activeSession?.status !== 'active') return;
                const rect = e.currentTarget.getBoundingClientRect();
                onSendRemoteInput(activeSession.id, selectedDeviceId, {
                  kind: 'click',
                  xRatio: Number(((e.clientX - rect.left) / rect.width).toFixed(3)),
                  yRatio: Number(((e.clientY - rect.top) / rect.height).toFixed(3)),
                });
              }}
            >
              {activeSession?.status === 'active' ? (
                frameForTarget ? (
                  <img
                    src={frameForTarget}
                    alt={`Live remote display from ${targetDevice?.name}`}
                    className="max-h-full max-w-full object-contain rounded"
                  />
                ) : (
                  <div className="max-w-md space-y-2 text-slate-300">
                    <p className="text-sm font-semibold text-white">
                      Authorized Channel Ready for {targetDevice?.name}
                    </p>
                    <p className="text-xs text-slate-400">
                      {targetDevice?.isDemo
                        ? 'This is a demonstration device node. Pair a live browser companion via QR code or run connexis-agent.mjs to stream real screen frames and input.'
                        : 'Waiting for the remote device companion to start screen capture streaming.'}
                    </p>
                  </div>
                )
              ) : (
                <div className="max-w-sm space-y-2 text-slate-400">
                  <MonitorPlay className="w-8 h-8 mx-auto text-slate-500" />
                  <p className="text-sm text-slate-300 font-medium">No Active Remote Display</p>
                  <p className="text-xs">
                    Request and explicitly authorize a session on the left to view the screen or send input.
                  </p>
                </div>
              )}
            </div>
          </div>

          {activeSession?.status === 'active' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl fluent-surface space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Clipboard className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
                  Clipboard Sharing
                </div>
                <textarea
                  rows={2}
                  value={clipboardText}
                  onChange={(e) => setClipboardText(e.target.value)}
                  placeholder="Paste text to push to remote clipboard..."
                  className="w-full px-3 py-2 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
                <button
                  type="button"
                  onClick={handleSyncClipboard}
                  className="px-3 py-1.5 rounded-lg bg-[#0067C0] text-white text-xs font-medium cursor-pointer"
                >
                  Push to Remote Clipboard
                </button>
              </div>

              <div className="p-4 rounded-xl fluent-surface space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Power className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
                  Remote Power Actions
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmPower('lock')}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Lock Screen
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPower('restart')}
                    className="px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Restart
                  </button>
                </div>
                {confirmPower && (
                  <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs space-y-2">
                    <div>Confirm sending "{confirmPower}" to {targetDevice?.name}?</div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handlePowerAction(confirmPower)}
                        className="px-2.5 py-1 rounded bg-amber-600 text-white font-medium cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPower(null)}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {commandFeedback && (
            <div className="px-4 py-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300">
              {commandFeedback}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
