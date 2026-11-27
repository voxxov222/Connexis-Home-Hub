import {
  Activity,
  ArrowDownUp,
  FolderUp,
  HardDrive,
  MonitorPlay,
  Plus,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { assessNetworkSecurity, calculateStorageSummary, formatBytes } from '../../lib/networkLogic.ts';
import type { NavSection } from '../SidebarNav.tsx';
import type { NetworkDevice, NetworkSnapshot } from '../../lib/types.ts';
import { DeviceOsIcon } from '../DeviceIcons.tsx';
import { NetworkMap2D } from '../NetworkMap2D.tsx';

interface HomeDashboardViewProps {
  snapshot: NetworkSnapshot;
  selectedDeviceId: string | null;
  onSelectDevice: (device: NetworkDevice) => void;
  onOpenConnect: () => void;
  onNavigate: (section: NavSection) => void;
}

export function HomeDashboardView({
  snapshot,
  selectedDeviceId,
  onSelectDevice,
  onOpenConnect,
  onNavigate,
}: HomeDashboardViewProps) {
  const onlineDevices = snapshot.devices.filter((d) => d.status === 'online');
  const totalDownload = snapshot.devices.reduce((s, d) => s + d.downloadMbps, 0);
  const totalUpload = snapshot.devices.reduce((s, d) => s + d.uploadMbps, 0);
  const storage = calculateStorageSummary(snapshot.devices, snapshot.files);
  const security = assessNetworkSecurity(
    snapshot.devices,
    snapshot.remoteSessions,
    snapshot.settings.adminClaimed,
  );
  const activeRemote = snapshot.remoteSessions.filter((s) => s.status === 'active').length;

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {snapshot.settings.hubName}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Gateway {snapshot.settings.routerGatewayIp} · Subnet {snapshot.settings.subnetCidr} · Host {snapshot.localHostInfo.hostname}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('files')}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161E2E] text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-[#0067C0] inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderUp className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
            Share File
          </button>
          <button
            type="button"
            onClick={onOpenConnect}
            className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Connect Device
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl fluent-surface">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Connected Devices</span>
            <Wifi className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-display font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {onlineDevices.length} / {snapshot.devices.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {snapshot.devices.filter((d) => !d.isDemo).length} live · {snapshot.devices.filter((d) => d.isDemo).length} demo
          </div>
        </div>

        <div className="p-4 rounded-xl fluent-surface">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Network Bandwidth</span>
            <ArrowDownUp className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-display font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {(totalDownload + totalUpload).toFixed(1)} Mbps
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Down {totalDownload.toFixed(1)} · Up {totalUpload.toFixed(1)}
          </div>
        </div>

        <div className="p-4 rounded-xl fluent-surface">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Shared Storage</span>
            <HardDrive className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-display font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {formatBytes(storage.totalUsedBytes)}
          </div>
          <div className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {formatBytes(storage.totalCapacityBytes)} capacity · {storage.sharedFilesCount} shared files
          </div>
        </div>

        <div className="p-4 rounded-xl fluent-surface">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Security Posture</span>
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-display font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {security.label}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {security.pendingCount} pending · {activeRemote} active remote
          </div>
        </div>
      </div>

      {/* Main Split: Live Topology + Activity & Devices */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-5 rounded-xl fluent-surface space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Live Network Topology
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any connected device node to inspect status, folders, or launch remote control.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('map')}
              className="text-xs font-medium text-[#0067C0] dark:text-[#60CDFF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open 3D Network Map
            </button>
          </div>

          <NetworkMap2D
            devices={snapshot.devices}
            gatewayIp={snapshot.settings.routerGatewayIp}
            hubName={snapshot.settings.hubName}
            selectedDeviceId={selectedDeviceId}
            onSelectDevice={onSelectDevice}
            compact
          />
        </div>

        <div className="p-5 rounded-xl fluent-surface flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Active Devices
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('devices')}
                className="text-xs font-medium text-[#0067C0] dark:text-[#60CDFF] hover:underline cursor-pointer"
              >
                View all
              </button>
            </div>

            <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {snapshot.devices.slice(0, 6).map((device) => (
                <button
                  key={device.id}
                  type="button"
                  onClick={() => onSelectDevice(device)}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 -mx-2 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                      <DeviceOsIcon os={device.os} category={device.category} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {device.name}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {device.ipAddress} · {device.status}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {device.latencyMs !== null ? `${device.latencyMs}ms` : '—'}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                Recent Transfers & Sessions
              </span>
              <button
                type="button"
                onClick={() => onNavigate('remote')}
                className="text-[#0067C0] dark:text-[#60CDFF] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <MonitorPlay className="w-3.5 h-3.5" />
                Remote
              </button>
            </div>
            {snapshot.transfers.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No active transfers right now. Drop a file in File Sharing to send across devices.
              </p>
            ) : (
              <div className="space-y-1.5">
                {snapshot.transfers.slice(0, 3).map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-xs">
                    <span className="truncate text-slate-700 dark:text-slate-300">{t.fileName}</span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                      {formatBytes(t.sizeBytes)} · {t.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
