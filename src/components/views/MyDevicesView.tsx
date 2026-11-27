import { Plus, Radar, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DeviceCategory, NetworkDevice } from '../../lib/types.ts';
import { DeviceOsIcon } from '../DeviceIcons.tsx';

interface MyDevicesViewProps {
  devices: NetworkDevice[];
  onSelectDevice: (device: NetworkDevice) => void;
  onOpenConnect: () => void;
  onRunScan: () => Promise<void>;
}

export function MyDevicesView({
  devices,
  onSelectDevice,
  onOpenConnect,
  onRunScan,
}: MyDevicesViewProps) {
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | DeviceCategory>('all');
  const [scanning, setScanning] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devices.filter((d) => {
      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.ipAddress.toLowerCase().includes(q) ||
        d.os.toLowerCase().includes(q) ||
        d.hostname.toLowerCase().includes(q)
      );
    });
  }, [devices, query, categoryFilter]);

  const handleScan = async () => {
    setScanning(true);
    try {
      await onRunScan();
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            My Devices
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Manage enrolled computers, phones, storage drives, and smart home endpoints.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleScan}
            disabled={scanning}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161E2E] text-sm font-medium text-slate-700 dark:text-slate-200 hover:border-[#0067C0] inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Radar className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
            {scanning ? 'Scanning...' : 'Scan LAN'}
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

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search devices"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, IP, hostname, or OS..."
            className="w-full pl-9 pr-3 py-2 rounded-lg text-sm bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-x-auto">
          {[
            { id: 'all', label: 'All' },
            { id: 'computer', label: 'Computers' },
            { id: 'mobile', label: 'Phones & Tablets' },
            { id: 'storage', label: 'Storage' },
            { id: 'smart', label: 'Smart Home' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id as typeof categoryFilter)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                categoryFilter === tab.id
                  ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Device Cards Grid */}
      {filtered.length === 0 ? (
        <div className="p-10 rounded-xl fluent-surface text-center space-y-3">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No matching devices found
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Clear your search filter or connect a new computer or phone via QR pairing or manual IP.
          </p>
          <button
            type="button"
            onClick={onOpenConnect}
            className="px-4 py-2 rounded-lg bg-[#0067C0] text-white text-xs font-medium cursor-pointer"
          >
            Connect Device
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((device) => (
            <button
              key={device.id}
              type="button"
              onClick={() => onSelectDevice(device)}
              className="p-5 rounded-xl fluent-surface text-left hover:border-[#0067C0] dark:hover:border-[#3B9EFF] transition-colors space-y-4 cursor-pointer"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#0067C0] dark:text-[#60CDFF] flex items-center justify-center shrink-0">
                    <DeviceOsIcon os={device.os} category={device.category} className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {device.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {device.os} · {device.hostname}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300 capitalize shrink-0">
                  {device.status}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-y-2 text-xs border-t border-slate-200/70 dark:border-slate-800 pt-3">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">IP: </span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {device.ipAddress}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500 dark:text-slate-400">Trust: </span>
                  <span className="capitalize text-slate-900 dark:text-slate-100">
                    {device.trustState}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Traffic: </span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {device.downloadMbps.toFixed(1)}↓ / {device.uploadMbps.toFixed(1)}↑
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500 dark:text-slate-400">Mode: </span>
                  <span className="text-slate-900 dark:text-slate-100">
                    {device.isDemo ? 'Demo' : 'Live'}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
