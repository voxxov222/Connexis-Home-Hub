import { Play, Plus, Trash2, Workflow } from 'lucide-react';
import { useState } from 'react';
import type { ActionType, NetworkSnapshot, TriggerType } from '../../lib/types.ts';

interface AutomationsViewProps {
  snapshot: NetworkSnapshot;
  onRefreshState: () => Promise<void>;
}

export function AutomationsView({ snapshot, onRefreshState }: AutomationsViewProps) {
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState<TriggerType>('device_online');
  const [triggerDeviceId, setTriggerDeviceId] = useState('');
  const [conditionLabel, setConditionLabel] = useState('When device connects to home router');
  const [actionType, setActionType] = useState<ActionType>('sync_folder');
  const [targetDeviceId, setTargetDeviceId] = useState(snapshot.devices[0]?.id || '');
  const [targetFolderId, setTargetFolderId] = useState(snapshot.folders[0]?.id || '');
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          triggerType,
          triggerDeviceId: triggerDeviceId || undefined,
          conditionLabel,
          actionType,
          targetDeviceId: targetDeviceId || undefined,
          targetFolderId: targetFolderId || undefined,
        }),
      });
      setName('');
      await onRefreshState();
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (id: string) => {
    await fetch(`/api/automations/${id}/toggle`, { method: 'PATCH' });
    await onRefreshState();
  };

  const handleRunNow = async (id: string) => {
    await fetch(`/api/automations/${id}/run`, { method: 'POST' });
    await onRefreshState();
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/automations/${id}`, { method: 'DELETE' });
    await onRefreshState();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Device Automations
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Build trigger-condition-action workflows across your devices, folders, and network events.
        </p>
      </div>

      {/* Visual Rule Builder */}
      <form onSubmit={handleCreate} className="p-5 rounded-xl fluent-surface space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <Workflow className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
          Create Automation Workflow
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="auto-name" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Workflow Name
            </label>
            <input
              id="auto-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sync Phone Photos to NAS"
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
          </div>

          <div>
            <label htmlFor="auto-trigger" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Trigger
            </label>
            <select
              id="auto-trigger"
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as TriggerType)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              <option value="device_online">Device Comes Online</option>
              <option value="file_uploaded">New File Uploaded</option>
              <option value="unknown_device">Unknown Device Detected</option>
              <option value="bandwidth_spike">Bandwidth Spike</option>
              <option value="scheduled">Scheduled Backup</option>
            </select>
          </div>

          <div>
            <label htmlFor="auto-source" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Condition / Source Device
            </label>
            <select
              id="auto-source"
              value={triggerDeviceId}
              onChange={(e) => {
                setTriggerDeviceId(e.target.value);
                const dev = snapshot.devices.find((d) => d.id === e.target.value);
                setConditionLabel(dev ? `When ${dev.name} matches trigger` : 'Any device on local network');
              }}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              <option value="">Any Device</option>
              {snapshot.devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="auto-action" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Action
            </label>
            <select
              id="auto-action"
              value={actionType}
              onChange={(e) => setActionType(e.target.value as ActionType)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              <option value="sync_folder">Sync Selected Folder</option>
              <option value="backup_nas">Back Up to Network Storage</option>
              <option value="notify_user">Send Hub Notification</option>
              <option value="quarantine_device">Quarantine Unverified Device</option>
              <option value="log_audit">Record Security Audit</option>
            </select>
          </div>

          <div>
            <label htmlFor="auto-target-dev" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Target Device
            </label>
            <select
              id="auto-target-dev"
              value={targetDeviceId}
              onChange={(e) => setTargetDeviceId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              {snapshot.devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="auto-folder" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Target Folder
            </label>
            <select
              id="auto-folder"
              value={targetFolderId}
              onChange={(e) => setTargetFolderId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              {snapshot.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {submitting ? 'Saving...' : 'Add Automation Rule'}
            </button>
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl fluent-surface space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Active Workflows ({snapshot.automations.length})
          </h2>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
            {snapshot.automations.map((rule) => (
              <div key={rule.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {rule.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {rule.triggerType.replace('_', ' ')} → {rule.actionType.replace('_', ' ')} · Runs:{' '}
                    <span className="font-mono tabular-nums">{rule.runCount}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRunNow(rule.id)}
                    aria-label={`Run ${rule.name} now`}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    Run
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggle(rule.id)}
                    className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                      rule.enabled
                        ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {rule.enabled ? 'Enabled' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(rule.id)}
                    aria-label={`Delete ${rule.name}`}
                    className="p-1.5 rounded text-red-500 hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-xl fluent-surface space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Execution History
          </h2>
          {snapshot.automationRuns.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">No workflow executions yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {snapshot.automationRuns.map((run) => (
                <div key={run.id} className="text-xs pb-2 border-b border-slate-200/60 dark:border-slate-800/70">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {run.ruleName}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {new Date(run.executedAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">{run.summary}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
