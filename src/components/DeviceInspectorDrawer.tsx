import {
  FolderOpen,
  MonitorPlay,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { formatBytes } from '../lib/networkLogic.ts';
import type { NetworkDevice, SharedFolder } from '../lib/types.ts';
import { DeviceOsIcon } from './DeviceIcons.tsx';

interface DeviceInspectorDrawerProps {
  device: NetworkDevice | null;
  folders: SharedFolder[];
  onClose: () => void;
  onUpdateTrust: (deviceId: string, trustState: 'trusted' | 'quarantined') => Promise<void>;
  onRemoveDevice: (deviceId: string) => Promise<void>;
  onLaunchRemote: (device: NetworkDevice) => void;
  onBrowseFiles: (device: NetworkDevice) => void;
  onOpenFolder: (folderId: string) => void;
}

export function DeviceInspectorDrawer({
  device,
  folders,
  onClose,
  onUpdateTrust,
  onRemoveDevice,
  onLaunchRemote,
  onBrowseFiles,
  onOpenFolder,
}: DeviceInspectorDrawerProps) {
  if (!device) return null;

  const accessibleFolders = folders.filter(
    (f) => f.ownerDeviceId === device.id || f.allowedDeviceIds.includes(device.id),
  );

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/35"
      role="dialog"
      aria-modal="true"
      aria-label={`Device inspector for ${device.name}`}
    >
      <div className="w-full max-w-md h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0067C0]/10 dark:bg-[#3B9EFF]/15 text-[#0067C0] dark:text-[#60CDFF] flex items-center justify-center shrink-0">
              <DeviceOsIcon os={device.os} category={device.category} className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {device.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {device.os} · {device.hostname} · {device.isDemo ? 'Demo node' : 'Live node'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close device inspector"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Status & Trust */}
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Network Status</div>
              <div className="font-medium text-slate-900 dark:text-slate-100 capitalize mt-0.5">
                {device.status} · {device.connectionQuality}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Trust State</div>
              <div className="font-medium text-slate-900 dark:text-slate-100 capitalize mt-0.5">
                {device.trustState}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Local IP Address</div>
              <div className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {device.ipAddress}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Discovery Protocol</div>
              <div className="font-medium text-slate-900 dark:text-slate-100 uppercase mt-0.5">
                {device.discoveryMethod}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Transport Encryption</div>
              <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {device.encryptionProtocol}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Latency</div>
              <div className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {device.latencyMs !== null ? `${device.latencyMs} ms` : 'Unavailable'}
              </div>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-5">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
              Telemetry & Bandwidth
            </h3>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                <div className="text-xs text-slate-500 dark:text-slate-400">Download / Upload</div>
                <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-1">
                  {device.downloadMbps.toFixed(1)} / {device.uploadMbps.toFixed(1)} Mbps
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                <div className="text-xs text-slate-500 dark:text-slate-400">CPU / Memory</div>
                <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-1">
                  {device.cpuUsage !== null ? `${device.cpuUsage}%` : 'N/A'} ·{' '}
                  {device.memoryUsage !== null ? `${device.memoryUsage}%` : 'N/A'}
                </div>
              </div>
              <div className="col-span-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                <div className="text-xs text-slate-500 dark:text-slate-400">Reported Storage</div>
                <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-1">
                  {device.storageTotalBytes
                    ? `${formatBytes(device.storageUsedBytes)} used of ${formatBytes(device.storageTotalBytes)}`
                    : 'Not exposed by device agent'}
                </div>
              </div>
            </div>
          </div>

          {/* Authorized Shared Folders */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-5">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
              Authorized Shared Folders ({accessibleFolders.length})
            </h3>
            {accessibleFolders.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No shared folders authorized for this device yet.
              </p>
            ) : (
              <div className="space-y-2">
                {accessibleFolders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => onOpenFolder(folder.id)}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-[#0067C0] text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FolderOpen className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {folder.name}
                      </span>
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                      {folder.accessLevel}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="p-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/70 dark:bg-slate-900/60">
          {device.trustState !== 'quarantined' && (
            <button
              type="button"
              onClick={() => onBrowseFiles(device)}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              Browse Device Filesystem
            </button>
          )}

          {device.category === 'computer' && device.trustState !== 'quarantined' && (
            <button
              type="button"
              onClick={() => onLaunchRemote(device)}
              className="w-full py-2 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#0067C0] text-slate-800 dark:text-slate-100 text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <MonitorPlay className="w-4 h-4" />
              Open Remote Control Center
            </button>
          )}

          <div className="flex items-center gap-2">
            {device.trustState !== 'trusted' ? (
              <button
                type="button"
                onClick={() => onUpdateTrust(device.id, 'trusted')}
                className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Approve Trust
              </button>
            ) : (
              device.id !== 'dev-hub-host' && (
                <button
                  type="button"
                  onClick={() => onUpdateTrust(device.id, 'quarantined')}
                  className="flex-1 py-2 px-3 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Quarantine
                </button>
              )
            )}

            {device.id !== 'dev-hub-host' && (
              <button
                type="button"
                onClick={() => onRemoveDevice(device.id)}
                className="py-2 px-3 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
