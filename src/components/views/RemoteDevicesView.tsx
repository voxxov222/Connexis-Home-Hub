import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Battery,
  BatteryCharging,
  Check,
  CheckSquare,
  Database,
  Download,
  FileAudio,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  ImagePlus,
  Laptop,
  LayoutGrid,
  List,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldAlert,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatBytes,
  formatTransferSpeed,
  getParentRemotePath,
  normalizeRemotePath,
  summarizeRemoteSelection,
} from '../../lib/networkLogic.ts';
import type {
  FileTransfer,
  NetworkDevice,
  NetworkSnapshot,
  RemoteCategoryId,
  RemoteFileEntry,
} from '../../lib/types.ts';
import { DeviceOsIcon } from '../DeviceIcons.tsx';

interface RemoteDevicesViewProps {
  snapshot: NetworkSnapshot;
  initialDeviceId?: string | null;
  authHeaders: () => Record<string, string>;
  onRefreshState: () => Promise<void>;
  onRequireAuth: () => void;
  onOpenConnect: () => void;
}

interface RemoteFsResponse {
  device: NetworkDevice;
  path: string;
  volumeId: string;
  category: string;
  source: 'live_companion' | 'hub_host' | 'demo' | 'permission_required';
  entries: RemoteFileEntry[];
  allEntriesCount: number;
  missingPermissions: string[];
}

const CATEGORIES: Array<{
  id: RemoteCategoryId;
  label: string;
  icon: typeof HardDrive;
  defaultPath: string;
}> = [
  { id: 'internal', label: 'Internal Storage', icon: HardDrive, defaultPath: '/' },
  { id: 'sd', label: 'SD Card', icon: Database, defaultPath: '/' },
  { id: 'music', label: 'Music', icon: Music, defaultPath: '/' },
  { id: 'pictures', label: 'Pictures', icon: ImageIcon, defaultPath: '/' },
  { id: 'videos', label: 'Videos', icon: Film, defaultPath: '/' },
  { id: 'downloads', label: 'Downloads', icon: Download, defaultPath: '/' },
  { id: 'documents', label: 'Documents', icon: FileText, defaultPath: '/' },
];

function entryIcon(entry: RemoteFileEntry) {
  if (entry.kind === 'folder') {
    return <Folder className="w-9 h-9 text-amber-400 fill-amber-400/90" />;
  }
  const mime = entry.mimeType.toLowerCase();
  if (mime.startsWith('image/')) return <ImageIcon className="w-7 h-7 text-sky-400" />;
  if (mime.startsWith('video/')) return <Film className="w-7 h-7 text-violet-400" />;
  if (mime.startsWith('audio/')) return <FileAudio className="w-7 h-7 text-emerald-400" />;
  return <FileText className="w-7 h-7 text-slate-300" />;
}

export function RemoteDevicesView({
  snapshot,
  initialDeviceId,
  authHeaders,
  onRefreshState,
  onRequireAuth,
  onOpenConnect,
}: RemoteDevicesViewProps) {
  // Default selection: prefer a real mobile/paired device or Demo phone if present, else Hub Host
  const defaultDeviceId = useMemo(() => {
    if (initialDeviceId && snapshot.devices.some((d) => d.id === initialDeviceId)) {
      return initialDeviceId;
    }
    const mobile = snapshot.devices.find((d) => d.category === 'mobile' && !d.isDemo);
    if (mobile) return mobile.id;
    const demoMobile = snapshot.devices.find((d) => d.id === 'dev-demo-android');
    if (demoMobile) return demoMobile.id;
    return snapshot.devices[0]?.id ?? 'dev-hub-host';
  }, [initialDeviceId, snapshot.devices]);

  const [activeDeviceId, setActiveDeviceId] = useState<string>(defaultDeviceId);
  const [activeCategory, setActiveCategory] = useState<RemoteCategoryId>('internal');
  const [currentPath, setCurrentPath] = useState<string>('/');
  const [history, setHistory] = useState<string[]>(['/']);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [entries, setEntries] = useState<RemoteFileEntry[]>([]);
  const [fsSource, setFsSource] = useState<RemoteFsResponse['source']>('demo');
  const [missingPerms, setMissingPerms] = useState<string[]>([]);
  const [loadingFs, setLoadingFs] = useState<boolean>(false);
  const [fsError, setFsError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetDeviceId, setTargetDeviceId] = useState<string>(() => {
    const firstOther = snapshot.devices.find((d) => d.id !== defaultDeviceId);
    return firstOther?.id ?? 'dev-hub-host';
  });
  const [targetFolderId, setTargetFolderId] = useState<string>(
    snapshot.folders[0]?.id ?? 'fld-home',
  );
  const [pickerPopover, setPickerPopover] = useState<'device' | 'network' | 'more' | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [dragOverCanvas, setDragOverCanvas] = useState(false);
  const [draggingEntries, setDraggingEntries] = useState<RemoteFileEntry[]>([]);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const uploadToDeviceInputRef = useRef<HTMLInputElement | null>(null);
  const wallpaperUploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialDeviceId && snapshot.devices.some((d) => d.id === initialDeviceId)) {
      setActiveDeviceId(initialDeviceId);
      setActiveCategory('internal');
      setCurrentPath('/');
      setHistory(['/']);
      setHistoryIndex(0);
      setSelectedIds([]);
    }
  }, [initialDeviceId, snapshot.devices]);

  const activeDevice = useMemo(
    () =>
      snapshot.devices.find((d) => d.id === activeDeviceId) ??
      snapshot.devices[0] ??
      null,
    [snapshot.devices, activeDeviceId],
  );

  // Keep destination device valid when switching active device
  useEffect(() => {
    if (!activeDevice) return;
    if (targetDeviceId === activeDevice.id) {
      const other = snapshot.devices.find((d) => d.id !== activeDevice.id);
      if (other) setTargetDeviceId(other.id);
    }
  }, [activeDevice, targetDeviceId, snapshot.devices]);

  const loadDirectory = useCallback(
    async (deviceId: string, dirPath: string, category: RemoteCategoryId, query: string) => {
      setLoadingFs(true);
      setFsError(null);
      try {
        const params = new URLSearchParams({
          path: dirPath,
          category,
          volume: category === 'sd' ? 'sd' : 'internal',
        });
        if (query.trim()) params.set('query', query.trim());
        const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/fs?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to browse device filesystem.');
        }
        const typed = data as RemoteFsResponse;
        setEntries(typed.entries);
        setFsSource(typed.source);
        setMissingPerms(typed.missingPermissions || []);
      } catch (err) {
        setFsError(err instanceof Error ? err.message : 'Unable to read device storage.');
        setEntries([]);
      } finally {
        setLoadingFs(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!activeDevice) return;
    const timer = window.setTimeout(() => {
      void loadDirectory(activeDevice.id, currentPath, activeCategory, searchQuery);
    }, searchQuery ? 120 : 0);
    return () => clearTimeout(timer);
  }, [activeDevice, currentPath, activeCategory, searchQuery, loadDirectory]);

  const navigateToPath = (nextPath: string, categoryOverride?: RemoteCategoryId) => {
    const norm = normalizeRemotePath(nextPath).path;
    const nextCat = categoryOverride ?? activeCategory;
    if (categoryOverride) setActiveCategory(categoryOverride);
    setCurrentPath(norm);
    setSelectedIds([]);
    const trimmed = history.slice(0, historyIndex + 1);
    if (trimmed[trimmed.length - 1] !== norm) {
      trimmed.push(norm);
      setHistory(trimmed);
      setHistoryIndex(trimmed.length - 1);
    }
  };

  const handleBack = () => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    setCurrentPath(history[nextIdx]);
    setSelectedIds([]);
  };

  const handleForward = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    setCurrentPath(history[nextIdx]);
    setSelectedIds([]);
  };

  const handleUp = () => {
    if (currentPath === '/') return;
    navigateToPath(getParentRemotePath(currentPath));
  };

  const handleSwitchDevice = (deviceId: string) => {
    setActiveDeviceId(deviceId);
    setActiveCategory('internal');
    setCurrentPath('/');
    setHistory(['/']);
    setHistoryIndex(0);
    setSearchQuery('');
    setSelectedIds([]);
    setPickerPopover(null);
  };

  const toggleSelectEntry = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleSelectFilesAction = () => {
    const fileIds = entries.filter((e) => e.kind === 'file').map((e) => e.id);
    if (fileIds.length === 0) return;
    const allAlready = fileIds.every((id) => selectedIds.includes(id));
    setSelectedIds(allAlready ? selectedIds.filter((id) => !fileIds.includes(id)) : Array.from(new Set([...selectedIds, ...fileIds])));
  };

  const handleSelectFoldersAction = () => {
    const folderIds = entries.filter((e) => e.kind === 'folder').map((e) => e.id);
    if (folderIds.length === 0) return;
    const allAlready = folderIds.every((id) => selectedIds.includes(id));
    setSelectedIds(allAlready ? selectedIds.filter((id) => !folderIds.includes(id)) : Array.from(new Set([...selectedIds, ...folderIds])));
  };

  const selectionSummary = useMemo(
    () => summarizeRemoteSelection(entries, selectedIds),
    [entries, selectedIds],
  );

  const folderTotals = useMemo(
    () => ({
      count: entries.length,
      totalBytes: entries.reduce((sum, e) => sum + (e.sizeBytes || 0), 0),
    }),
    [entries],
  );

  const selectedEntries = useMemo(() => {
    const idSet = new Set(selectedIds);
    return entries.filter((e) => idSet.has(e.id));
  }, [entries, selectedIds]);

  const dispatchTransfer = async (
    items: RemoteFileEntry[],
    destinationType: 'current_pc' | 'device' | 'network_folder',
    destDeviceId?: string,
    destFolderId?: string,
  ) => {
    if (!activeDevice || items.length === 0) return;
    setPickerPopover(null);
    setStatusBanner(`Starting transfer of ${items.length} item(s)...`);

    try {
      const res = await fetch(`/api/devices/${encodeURIComponent(activeDevice.id)}/fs/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          entries: items,
          destinationType,
          targetDeviceId: destDeviceId ?? targetDeviceId,
          targetFolderId: destFolderId ?? targetFolderId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Transfer failed.');
      }

      if (destinationType === 'current_pc' && Array.isArray(data.downloadUrls)) {
        for (const dl of data.downloadUrls as Array<{ name: string; url: string }>) {
          const a = document.createElement('a');
          a.href = dl.url;
          a.download = dl.name;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        }
      }

      const destLabel =
        destinationType === 'current_pc'
          ? 'Current PC'
          : destinationType === 'network_folder'
            ? snapshot.folders.find((f) => f.id === (destFolderId ?? targetFolderId))?.name ?? 'Network Folder'
            : snapshot.devices.find((d) => d.id === (destDeviceId ?? targetDeviceId))?.name ?? 'Connected Device';
      setStatusBanner(`Queued ${items.length} item(s) -> ${destLabel}`);
      await onRefreshState();
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : 'Unable to start transfer.');
    }
  };

  const handleUploadFilesToActiveDevice = async (files: FileList | File[]) => {
    if (!activeDevice || files.length === 0) return;
    const list = Array.from(files).slice(0, 10);
    setStatusBanner(`Sending ${list.length} file(s) to ${activeDevice.name}...`);
    for (const file of list) {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          const idx = res.indexOf(',');
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(new Error('Failed to read local file.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch(`/api/devices/${encodeURIComponent(activeDevice.id)}/fs/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          path: currentPath,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        setStatusBanner(err.error || `Failed sending ${file.name}`);
        return;
      }
    }
    setStatusBanner(`Uploaded ${list.length} file(s) to ${activeDevice.name} (${currentPath}).`);
    await loadDirectory(activeDevice.id, currentPath, activeCategory, searchQuery);
    await onRefreshState();
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDevice || !newFolderName.trim()) return;
    const res = await fetch(`/api/devices/${encodeURIComponent(activeDevice.id)}/fs/folder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        parentPath: currentPath,
        folderName: newFolderName.trim(),
      }),
    });
    if (res.ok) {
      setNewFolderName('');
      setCreatingFolder(false);
      await loadDirectory(activeDevice.id, currentPath, activeCategory, searchQuery);
    }
  };

  const handleUploadDeviceWallpaper = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeDevice) return;
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          const idx = res.indexOf(',');
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(new Error('Failed to read image.'));
        reader.readAsDataURL(file);
      });
      const res = await fetch(`/api/devices/${encodeURIComponent(activeDevice.id)}/wallpaper`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          mimeType: file.type || 'image/jpeg',
          base64,
        }),
      });
      if (res.status === 401) {
        onRequireAuth();
        return;
      }
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Wallpaper update failed.');
      }
      setStatusBanner(`Updated real wallpaper for ${activeDevice.name}.`);
      await onRefreshState();
    } catch (err) {
      setStatusBanner(err instanceof Error ? err.message : 'Unable to upload wallpaper.');
    } finally {
      e.target.value = '';
    }
  };

  const handleTogglePreference = async (
    key: 'autoSync' | 'notifyOnTransfer',
    nextVal: boolean,
  ) => {
    if (!activeDevice) return;
    await fetch(`/api/devices/${encodeURIComponent(activeDevice.id)}/preferences`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ [key]: nextVal }),
    });
    await onRefreshState();
  };

  const handleTransferControl = async (
    transferId: string,
    nextStatus: 'paused' | 'transferring' | 'cancelled',
  ) => {
    await fetch(`/api/transfers/${encodeURIComponent(transferId)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ status: nextStatus }),
    });
    await onRefreshState();
  };

  if (!activeDevice) {
    return (
      <div className="p-8 rounded-2xl fluent-surface text-center space-y-3">
        <h2 className="text-lg font-semibold">No Devices Connected Yet</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Pair a phone, computer, or NAS to inspect its storage and transfer files.
        </p>
        <button
          type="button"
          onClick={onOpenConnect}
          className="px-4 py-2 rounded-lg bg-[#0067C0] text-white text-sm font-medium cursor-pointer"
        >
          Connect Device
        </button>
      </div>
    );
  }

  const otherDevices = snapshot.devices.filter((d) => d.id !== activeDevice.id);
  const storagePct =
    activeDevice.storageTotalBytes && activeDevice.storageTotalBytes > 0
      ? Math.min(
          100,
          Math.round(((activeDevice.storageUsedBytes ?? 0) / activeDevice.storageTotalBytes) * 100),
        )
      : null;

  const memoryUsedBytes =
    activeDevice.memoryTotalBytes !== null &&
    activeDevice.memoryTotalBytes !== undefined &&
    activeDevice.memoryAvailableBytes !== null &&
    activeDevice.memoryAvailableBytes !== undefined
      ? Math.max(0, activeDevice.memoryTotalBytes - activeDevice.memoryAvailableBytes)
      : null;
  const memoryPct =
    activeDevice.memoryTotalBytes && memoryUsedBytes !== null
      ? Math.min(100, Math.round((memoryUsedBytes / activeDevice.memoryTotalBytes) * 100))
      : activeDevice.memoryUsage;

  const activeCategoryLabel =
    CATEGORIES.find((c) => c.id === activeCategory)?.label ?? 'Internal Storage';
  const pathSegments = normalizeRemotePath(currentPath).segments;

  const recentTransfers: FileTransfer[] = snapshot.transfers.slice(0, 6);
  const hasWallpaper = Boolean(activeDevice.wallpaperUrl);

  return (
    <div className="space-y-4">
      {/* Top Device Summary & Switcher Banner */}
      <section
        aria-label="Active remote device summary"
        className="rounded-2xl fluent-surface p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-900 flex items-center justify-center shrink-0">
            {activeDevice.wallpaperUrl ? (
              <img
                src={activeDevice.wallpaperUrl}
                alt={`${activeDevice.name} wallpaper preview`}
                className="w-full h-full object-cover"
              />
            ) : (
              <DeviceOsIcon
                os={activeDevice.os}
                category={activeDevice.category}
                className="w-6 h-6 text-[#60CDFF]"
              />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="remote-device-select" className="sr-only">
                Select connected device
              </label>
              <select
                id="remote-device-select"
                value={activeDevice.id}
                onChange={(e) => handleSwitchDevice(e.target.value)}
                className="font-display font-semibold text-base bg-transparent text-slate-900 dark:text-white pr-2 focus:outline-none cursor-pointer"
              >
                {snapshot.devices.map((dev) => (
                  <option key={dev.id} value={dev.id} className="bg-white dark:bg-slate-900">
                    {dev.name} ({dev.ipAddress})
                  </option>
                ))}
              </select>
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                {activeDevice.status === 'online' ? 'Online' : activeDevice.status} · {activeDevice.ipAddress}
              </span>
              {activeDevice.isDemo ? (
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Demo Filesystem
                </span>
              ) : (
                <span className="text-[11px] font-medium text-[#0067C0] dark:text-[#60CDFF]">
                  Live Paired Device
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {activeDevice.deviceModel ?? activeDevice.name} · {activeDevice.osVersion ?? activeDevice.os} · {activeDevice.encryptionProtocol}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0 border-t xl:border-t-0 pt-3 xl:pt-0 border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Storage</div>
            <div className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {activeDevice.storageTotalBytes ? formatBytes(activeDevice.storageTotalBytes) : 'Not reported'}
            </div>
            <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {activeDevice.storageUsedBytes !== null ? `Used: ${formatBytes(activeDevice.storageUsedBytes)}` : 'Permission needed'}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Memory</div>
            <div className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {activeDevice.memoryTotalBytes
                ? formatBytes(activeDevice.memoryTotalBytes)
                : activeDevice.memoryUsage !== null
                  ? `${activeDevice.memoryUsage}% used`
                  : 'Not reported'}
            </div>
            <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {activeDevice.memoryAvailableBytes !== null && activeDevice.memoryAvailableBytes !== undefined
                ? `Avail: ${formatBytes(activeDevice.memoryAvailableBytes)}`
                : 'Browser hidden'}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Battery</div>
            <div className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-flex items-center gap-1">
              {activeDevice.batteryLevel !== null && activeDevice.batteryLevel !== undefined ? (
                <>
                  {activeDevice.batteryCharging ? (
                    <BatteryCharging className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Battery className="w-4 h-4 text-slate-400" />
                  )}
                  {activeDevice.batteryLevel}%
                </>
              ) : (
                'N/A'
              )}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {activeDevice.batteryCharging === true
                ? 'Charging'
                : activeDevice.batteryCharging === false
                  ? 'Discharging'
                  : 'AC / Host'}
            </div>
          </div>
        </div>
      </section>

      {/* Main Split Workspace: Explorer Stage + Persistent Right-Side Device Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left/Center Explorer Workspace */}
        <div className="lg:col-span-8 xl:col-span-9 flex flex-col gap-3.5 min-w-0">
          {/* Explorer Navigation & Search Toolbar */}
          <div className="rounded-xl fluent-surface px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={handleBack}
                disabled={historyIndex <= 0}
                aria-label="Navigate back"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleForward}
                disabled={historyIndex >= history.length - 1}
                aria-label="Navigate forward"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleUp}
                disabled={currentPath === '/'}
                aria-label="Go up one folder"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
              >
                <ArrowUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void loadDirectory(activeDevice.id, currentPath, activeCategory, searchQuery)}
                aria-label="Refresh remote folder"
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${loadingFs ? 'animate-spin' : ''}`} />
              </button>

              {/* Breadcrumbs */}
              <nav
                aria-label="Remote filesystem breadcrumb"
                className="flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 overflow-x-auto whitespace-nowrap px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-slate-900/70 min-w-0 flex-1"
              >
                <button
                  type="button"
                  onClick={() => navigateToPath('/')}
                  className="hover:text-[#0067C0] dark:hover:text-[#60CDFF] cursor-pointer"
                >
                  / {activeCategoryLabel}
                </button>
                {pathSegments.map((seg, idx) => {
                  const target = '/' + pathSegments.slice(0, idx + 1).join('/');
                  return (
                    <span key={target} className="inline-flex items-center gap-1">
                      <span className="text-slate-400">/</span>
                      <button
                        type="button"
                        onClick={() => navigateToPath(target)}
                        className="hover:text-[#0067C0] dark:hover:text-[#60CDFF] cursor-pointer"
                      >
                        {seg}
                      </button>
                    </span>
                  );
                })}
              </nav>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  className={`p-1.5 cursor-pointer ${
                    viewMode === 'grid'
                      ? 'bg-[#0067C0] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  className={`p-1.5 cursor-pointer ${
                    viewMode === 'list'
                      ? 'bg-[#0067C0] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search files..."
                  aria-label="Search remote files"
                  className="pl-8 pr-3 py-1.5 w-40 sm:w-48 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0067C0]"
                />
              </div>
            </div>
          </div>

          {/* Main Explorer Stage with Real Wallpaper Backdrop */}
          <div
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setDragOverCanvas(true);
              }
            }}
            onDragLeave={() => setDragOverCanvas(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverCanvas(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                void handleUploadFilesToActiveDevice(e.dataTransfer.files);
              }
            }}
            className={`relative rounded-2xl overflow-hidden border transition-colors min-h-[450px] flex flex-col md:flex-row ${
              dragOverCanvas
                ? 'border-[#0067C0] ring-2 ring-[#0067C0]/30'
                : 'border-slate-200/90 dark:border-slate-800'
            }`}
          >
            {/* Wallpaper or Honest Unshared Backdrop */}
            {hasWallpaper ? (
              <>
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-cover bg-center scale-105"
                  style={{ backgroundImage: `url(${activeDevice.wallpaperUrl})` }}
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/65 to-slate-950/85"
                />
              </>
            ) : (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-slate-50 dark:bg-[#101623]"
              />
            )}

            {/* Left Storage & Category Rail */}
            <aside
              aria-label="Storage volumes and categories"
              className={`relative z-10 w-full md:w-48 shrink-0 border-b md:border-b-0 md:border-r p-2.5 flex md:flex-col gap-1 overflow-x-auto ${
                hasWallpaper
                  ? 'border-white/15 bg-slate-950/55 text-white'
                  : 'border-slate-200 dark:border-slate-800 bg-white/75 dark:bg-[#0D131F]/80 text-slate-800 dark:text-slate-200'
              }`}
            >
              {CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const isActive = activeCategory === cat.id;
                const sdVol = activeDevice.storageVolumes?.find((v) => v.kind === 'sd');
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => navigateToPath(cat.defaultPath, cat.id)}
                    className={`px-3 py-2 rounded-lg text-xs flex items-center gap-2.5 text-left transition-colors whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'bg-[#0067C0] text-white font-semibold shadow-sm'
                        : hasWallpaper
                          ? 'text-slate-200 hover:bg-white/10'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <div className="min-w-0">
                      <div className="truncate">{cat.label}</div>
                      {cat.id === 'sd' && sdVol?.totalBytes && (
                        <div className="text-[10px] opacity-80 tabular-nums">
                          ({formatBytes(sdVol.totalBytes)})
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </aside>

            {/* Directory Entries Area */}
            <div className="relative z-10 flex-1 min-w-0 flex flex-col justify-between p-4">
              <div className="space-y-3">
                {/* Inline Permissions / Source Info Bar for Real Paired Devices */}
                {!activeDevice.isDemo && activeDevice.id !== 'dev-hub-host' && (missingPerms.length > 0 || fsSource === 'permission_required') && (
                  <div className="p-3 rounded-xl bg-amber-950/75 border border-amber-500/40 text-amber-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          Android / Companion Permissions Required ({missingPerms.join(', ')})
                        </div>
                        <div className="text-amber-200/85 mt-0.5">
                          On {activeDevice.deviceModel ?? activeDevice.name}, open the paired Companion tab to grant folder access or share the phone&apos;s real wallpaper.
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => wallpaperUploadInputRef.current?.click()}
                        className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        Upload Wallpaper
                      </button>
                      <a
                        href="/?companion=1"
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white font-medium whitespace-nowrap"
                      >
                        Open Companion
                      </a>
                    </div>
                  </div>
                )}

                {creatingFolder && (
                  <form
                    onSubmit={handleCreateFolder}
                    className="p-2.5 rounded-xl bg-slate-900/85 border border-white/15 flex items-center gap-2 text-xs"
                  >
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="New folder name..."
                      autoFocus
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-lg bg-[#0067C0] text-white font-medium cursor-pointer"
                    >
                      Create
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatingFolder(false)}
                      className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </form>
                )}

                {fsError && (
                  <div className="p-3 rounded-xl bg-red-950/75 border border-red-500/40 text-red-100 text-xs">
                    {fsError}
                  </div>
                )}

                {entries.length === 0 && !loadingFs ? (
                  <div
                    className={`py-14 text-center space-y-2 ${
                      hasWallpaper ? 'text-slate-200' : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Folder className="w-10 h-10 mx-auto opacity-50" />
                    <div className="text-sm font-medium">
                      {fsSource === 'permission_required'
                        ? 'Waiting for Companion Storage Permission'
                        : 'This folder is empty'}
                    </div>
                    <p className="text-xs opacity-80 max-w-md mx-auto">
                      {fsSource === 'permission_required'
                        ? 'Grant folder access in the paired device Companion view, or drag and drop files here to transfer them onto this device.'
                        : 'Drag and drop files here from your computer, or switch storage categories on the left.'}
                    </p>
                  </div>
                ) : viewMode === 'grid' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                    {entries.map((entry) => {
                      const isSelected = selectedIds.includes(entry.id);
                      const isFolder = entry.kind === 'folder';
                      return (
                        <div
                          key={entry.id}
                          draggable
                          onDragStart={(e) => {
                            const batch = selectedIds.includes(entry.id)
                              ? selectedEntries
                              : [entry];
                            setDraggingEntries(batch);
                            e.dataTransfer.setData('text/plain', entry.name);
                          }}
                          onDragEnd={() => {
                            setDraggingEntries([]);
                            setDropTargetKey(null);
                          }}
                          onDoubleClick={() => {
                            if (isFolder) navigateToPath(entry.path);
                          }}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest('button[data-nav-folder]')) return;
                            toggleSelectEntry(entry.id);
                          }}
                          className={`group relative rounded-xl p-2.5 transition-all cursor-pointer border select-none ${
                            isSelected
                              ? 'border-[#3B9EFF] bg-[#0067C0]/30 ring-2 ring-[#3B9EFF]/60'
                              : hasWallpaper
                                ? 'border-white/15 bg-slate-950/50 hover:bg-slate-900/70 text-white'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 hover:border-[#0067C0]/50 text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {/* Multi-select checkbox */}
                          <div
                            className={`absolute top-2 right-2 z-10 w-5 h-5 rounded-full flex items-center justify-center text-xs shadow-sm border border-white/40 transition-opacity ${
                              isSelected
                                ? 'bg-[#0067C0] text-white opacity-100'
                                : 'bg-black/55 text-white/90 opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            {isSelected ? <Check className="w-3 h-3" /> : <span className="w-2.5 h-2.5 rounded-full border border-white/80" />}
                          </div>

                          <div className="h-24 rounded-lg overflow-hidden flex items-center justify-center bg-black/15 mb-2 relative">
                            {entry.thumbnailUrl ? (
                              <>
                                <img
                                  src={entry.thumbnailUrl}
                                  alt={entry.name}
                                  className="w-full h-full object-cover"
                                />
                                {entry.mimeType.startsWith('video/') && (
                                  <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                                    <div className="w-8 h-8 rounded-full bg-white/90 text-slate-900 flex items-center justify-center">
                                      <Play className="w-4 h-4 fill-current ml-0.5" />
                                    </div>
                                  </div>
                                )}
                              </>
                            ) : (
                              entryIcon(entry)
                            )}
                          </div>

                          <div className="space-y-0.5">
                            {isFolder ? (
                              <button
                                type="button"
                                data-nav-folder="true"
                                onClick={() => navigateToPath(entry.path)}
                                className={`text-xs font-medium truncate block w-full text-left hover:underline cursor-pointer ${
                                  hasWallpaper || isSelected ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {entry.name}
                              </button>
                            ) : (
                              <div
                                className={`text-xs font-medium truncate ${
                                  hasWallpaper || isSelected ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                                }`}
                                title={entry.name}
                              >
                                {entry.name}
                              </div>
                            )}
                            <div
                              className={`text-[11px] tabular-nums flex items-center justify-between ${
                                hasWallpaper || isSelected ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <span>
                                {isFolder
                                  ? entry.itemCount !== undefined
                                    ? `${entry.itemCount} item${entry.itemCount === 1 ? '' : 's'}`
                                    : 'Folder'
                                  : formatBytes(entry.sizeBytes)}
                              </span>
                              {isFolder && (
                                <button
                                  type="button"
                                  data-nav-folder="true"
                                  onClick={() => navigateToPath(entry.path)}
                                  className="text-[10px] underline opacity-85 hover:opacity-100 cursor-pointer"
                                >
                                  Open
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl overflow-hidden border border-white/15 bg-slate-950/65 text-white divide-y divide-white/10">
                    {entries.map((entry) => {
                      const isSelected = selectedIds.includes(entry.id);
                      const isFolder = entry.kind === 'folder';
                      return (
                        <div
                          key={entry.id}
                          draggable
                          onDragStart={() => {
                            const batch = selectedIds.includes(entry.id) ? selectedEntries : [entry];
                            setDraggingEntries(batch);
                          }}
                          onDragEnd={() => {
                            setDraggingEntries([]);
                            setDropTargetKey(null);
                          }}
                          onClick={() => toggleSelectEntry(entry.id)}
                          className={`px-3 py-2 flex items-center justify-between gap-3 text-xs cursor-pointer ${
                            isSelected ? 'bg-[#0067C0]/35' : 'hover:bg-white/10'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {}}
                              aria-label={`Select ${entry.name}`}
                              className="rounded"
                            />
                            {isFolder ? (
                              <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                            ) : (
                              <FileText className="w-4 h-4 text-sky-300 shrink-0" />
                            )}
                            {isFolder ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigateToPath(entry.path);
                                }}
                                className="font-medium truncate hover:underline cursor-pointer"
                              >
                                {entry.name}
                              </button>
                            ) : (
                              <span className="font-medium truncate">{entry.name}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-4 shrink-0 text-slate-300 tabular-nums">
                            <span>{isFolder ? 'Folder' : formatBytes(entry.sizeBytes)}</span>
                            {!isFolder && (
                              <a
                                href={`/api/devices/${encodeURIComponent(activeDevice.id)}/fs/download?path=${encodeURIComponent(entry.path)}`}
                                onClick={(e) => e.stopPropagation()}
                                className="text-[#60CDFF] hover:underline"
                              >
                                Download
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Quick Drag-and-Drop Destination Strip when dragging files */}
                {draggingEntries.length > 0 && (
                  <div className="p-3 rounded-xl bg-slate-950/90 border border-[#3B9EFF] text-white space-y-2">
                    <div className="text-xs font-semibold text-[#60CDFF]">
                      Drop {draggingEntries.length} item(s) onto a transfer destination:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropTargetKey('pc');
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          void dispatchTransfer(draggingEntries, 'current_pc');
                          setDraggingEntries([]);
                          setDropTargetKey(null);
                        }}
                        className={`px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                          dropTargetKey === 'pc'
                            ? 'border-emerald-400 bg-emerald-500/25'
                            : 'border-white/25 bg-white/10'
                        }`}
                      >
                        <Laptop className="w-3.5 h-3.5" />
                        Current PC
                      </div>
                      {otherDevices.slice(0, 4).map((dev) => (
                        <div
                          key={dev.id}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDropTargetKey(dev.id);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void dispatchTransfer(draggingEntries, 'device', dev.id);
                            setDraggingEntries([]);
                            setDropTargetKey(null);
                          }}
                          className={`px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                            dropTargetKey === dev.id
                              ? 'border-emerald-400 bg-emerald-500/25'
                              : 'border-white/25 bg-white/10'
                          }`}
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          {dev.name}
                        </div>
                      ))}
                      {snapshot.folders.slice(0, 2).map((fld) => (
                        <div
                          key={fld.id}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDropTargetKey(fld.id);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void dispatchTransfer(draggingEntries, 'network_folder', undefined, fld.id);
                            setDraggingEntries([]);
                            setDropTargetKey(null);
                          }}
                          className={`px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                            dropTargetKey === fld.id
                              ? 'border-emerald-400 bg-emerald-500/25'
                              : 'border-white/25 bg-white/10'
                          }`}
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          Network: {fld.name}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Directory Footer Summary */}
              <div
                className={`mt-4 pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums ${
                  hasWallpaper
                    ? 'border-white/15 text-slate-200'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                <span>
                  {selectionSummary.count > 0
                    ? `${selectionSummary.count} item${selectionSummary.count === 1 ? '' : 's'} selected · ${formatBytes(selectionSummary.totalBytes)}`
                    : 'Click items to select · Double-click folders to open · Drag & drop files'}
                </span>
                <span>
                  Total: {folderTotals.count} item{folderTotals.count === 1 ? '' : 's'} · {formatBytes(folderTotals.totalBytes)}
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Action Dock */}
          <div className="relative rounded-xl fluent-surface p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSelectFilesAction}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0067C0] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <CheckSquare className="w-3.5 h-3.5 text-[#0067C0]" />
                Select File
              </button>

              <button
                type="button"
                onClick={handleSelectFoldersAction}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0067C0] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FolderInput className="w-3.5 h-3.5 text-amber-500" />
                Select Folder
              </button>

              <button
                type="button"
                disabled={selectedEntries.length === 0}
                onClick={() => setPickerPopover((p) => (p === 'device' ? null : 'device'))}
                className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Send to Device
              </button>

              <button
                type="button"
                disabled={selectedEntries.length === 0}
                onClick={() => setPickerPopover((p) => (p === 'network' ? null : 'network'))}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0067C0] disabled:opacity-45 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#0067C0]" />
                Send to Network
              </button>

              <button
                type="button"
                onClick={() => setPickerPopover((p) => (p === 'more' ? null : 'more'))}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-[#0067C0] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
                More Options
              </button>
            </div>

            {statusBanner && (
              <span className="text-xs text-[#0067C0] dark:text-[#60CDFF] font-medium truncate max-w-xs">
                {statusBanner}
              </span>
            )}

            {/* Popover Pickers for Destination Device / Network Folder / More Options */}
            {pickerPopover === 'device' && (
              <div className="w-full mt-1 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium">Send {selectedEntries.length} selected item(s) to:</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void dispatchTransfer(selectedEntries, 'current_pc')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium cursor-pointer"
                  >
                    Current PC (Download)
                  </button>
                  {otherDevices.map((dev) => (
                    <button
                      key={dev.id}
                      type="button"
                      onClick={() => void dispatchTransfer(selectedEntries, 'device', dev.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white font-medium cursor-pointer"
                    >
                      {dev.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {pickerPopover === 'network' && (
              <div className="w-full mt-1 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium">Send {selectedEntries.length} selected item(s) to network folder:</span>
                <div className="flex flex-wrap items-center gap-2">
                  {snapshot.folders.map((fld) => (
                    <button
                      key={fld.id}
                      type="button"
                      onClick={() => void dispatchTransfer(selectedEntries, 'network_folder', undefined, fld.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white font-medium cursor-pointer"
                    >
                      {fld.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {pickerPopover === 'more' && (
              <div className="w-full mt-1 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingFolder(true);
                    setPickerPopover(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  New Folder
                </button>
                <button
                  type="button"
                  onClick={() => {
                    uploadToDeviceInputRef.current?.click();
                    setPickerPopover(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload File Here
                </button>
                <button
                  type="button"
                  onClick={() => {
                    wallpaperUploadInputRef.current?.click();
                    setPickerPopover(null);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Set Device Wallpaper
                </button>
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds([]);
                      setPickerPopover(null);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Clear Selection
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Live Transfer Monitor */}
          {recentTransfers.length > 0 && (
            <section
              aria-label="Live transfer monitor"
              className="rounded-2xl fluent-surface p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Live Transfer Monitor
                </h2>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {recentTransfers.filter((t) => t.status === 'transferring').length} active · {recentTransfers.length} recent
                </span>
              </div>

              <div className="space-y-2">
                {recentTransfers.map((xfer) => {
                  const pct =
                    xfer.sizeBytes > 0
                      ? Math.min(100, Math.round((xfer.bytesTransferred / xfer.sizeBytes) * 100))
                      : 100;
                  const srcName =
                    snapshot.devices.find((d) => d.id === xfer.sourceDeviceId)?.name ??
                    xfer.sourceDeviceId;
                  const dstName =
                    xfer.folderId && xfer.folderId !== 'remote-device'
                      ? snapshot.folders.find((f) => f.id === xfer.folderId)?.name ?? 'Network Folder'
                      : snapshot.devices.find((d) => d.id === xfer.targetDeviceId)?.name ??
                        xfer.targetDeviceId;

                  return (
                    <div
                      key={xfer.id}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {xfer.fileName}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 ml-2">
                            {srcName} → {dstName}
                          </span>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                          {xfer.status === 'transferring' && (
                            <span className="font-mono text-[#0067C0] dark:text-[#60CDFF]">
                              {formatTransferSpeed(xfer.speedBytesPerSec ?? 8_500_000)}
                            </span>
                          )}
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {formatBytes(xfer.bytesTransferred)} / {formatBytes(xfer.sizeBytes)} ({pct}%)
                          </span>
                          {xfer.status === 'transferring' && (
                            <button
                              type="button"
                              onClick={() => void handleTransferControl(xfer.id, 'paused')}
                              aria-label={`Pause ${xfer.fileName}`}
                              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Pause className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {xfer.status === 'paused' && (
                            <button
                              type="button"
                              onClick={() => void handleTransferControl(xfer.id, 'transferring')}
                              aria-label={`Resume ${xfer.fileName}`}
                              className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {(xfer.status === 'transferring' || xfer.status === 'paused') && (
                            <button
                              type="button"
                              onClick={() => void handleTransferControl(xfer.id, 'cancelled')}
                              aria-label={`Cancel ${xfer.fileName}`}
                              className="p-1 rounded text-red-500 hover:bg-red-500/10 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {xfer.status === 'completed' && (
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                              Completed
                            </span>
                          )}
                          {xfer.status === 'cancelled' && (
                            <span className="text-slate-400">Cancelled</span>
                          )}
                        </div>
                      </div>

                      <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            xfer.status === 'completed'
                              ? 'bg-emerald-500'
                              : xfer.status === 'cancelled'
                                ? 'bg-slate-400'
                                : 'bg-[#0067C0]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Persistent Right-Side Device Information & Transfer Panel */}
        <aside
          aria-label="Persistent device inspector and transfer panel"
          className="lg:col-span-4 xl:col-span-3 rounded-2xl fluent-surface p-4 space-y-5 lg:sticky lg:top-4"
        >
          {/* Device Frame + Real Wallpaper Thumbnail */}
          <div className="flex items-center gap-3.5 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="w-16 h-24 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-900 overflow-hidden flex items-center justify-center shrink-0 relative">
              {activeDevice.wallpaperUrl ? (
                <img
                  src={activeDevice.wallpaperUrl}
                  alt={`${activeDevice.name} wallpaper`}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="text-center p-1">
                  <DeviceOsIcon
                    os={activeDevice.os}
                    category={activeDevice.category}
                    className="w-6 h-6 text-slate-400 mx-auto"
                  />
                  <span className="block text-[9px] text-slate-400 mt-1 leading-tight">
                    No Wallpaper
                  </span>
                </div>
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <div className="text-sm font-semibold text-slate-900 dark:text-white leading-snug break-words">
                {activeDevice.deviceModel ?? activeDevice.name}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {activeDevice.osVersion ?? activeDevice.os}
              </div>
              <div className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                {activeDevice.status === 'online' ? 'Connected' : activeDevice.status} · {activeDevice.connectionQuality}
              </div>
            </div>
          </div>

          {/* Device Information Metrics */}
          <div className="space-y-3">
            <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Device Information
            </h2>

            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Model</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 text-right truncate">
                  {activeDevice.deviceModel ?? activeDevice.name}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">OS</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                  {activeDevice.osVersion ?? activeDevice.os}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">IP Address</dt>
                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {activeDevice.ipAddress}
                </dd>
              </div>
            </dl>

            {/* Storage Bar */}
            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">Storage</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {activeDevice.storageTotalBytes
                    ? `${formatBytes(activeDevice.storageUsedBytes)} / ${formatBytes(activeDevice.storageTotalBytes)}`
                    : 'Permission required'}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-[#0067C0]"
                  style={{ width: `${storagePct ?? 0}%` }}
                />
              </div>
            </div>

            {/* Memory Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">Memory</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {activeDevice.memoryTotalBytes
                    ? activeDevice.memoryAvailableBytes !== null && activeDevice.memoryAvailableBytes !== undefined
                      ? `${formatBytes(activeDevice.memoryTotalBytes)} (${formatBytes(activeDevice.memoryAvailableBytes)} avail)`
                      : formatBytes(activeDevice.memoryTotalBytes)
                    : activeDevice.memoryUsage !== null
                      ? `${activeDevice.memoryUsage}%`
                      : 'Not reported'}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500"
                  style={{ width: `${memoryPct ?? 0}%` }}
                />
              </div>
            </div>

            {/* Battery Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">Battery</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {activeDevice.batteryLevel !== null && activeDevice.batteryLevel !== undefined
                    ? `${activeDevice.batteryLevel}% ${activeDevice.batteryCharging ? '(Charging)' : ''}`
                    : 'Not reported'}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-sky-500"
                  style={{ width: `${activeDevice.batteryLevel ?? 0}%` }}
                />
              </div>
            </div>
          </div>

          {/* Transfer Options */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Transfer Options
            </h2>

            <button
              type="button"
              onClick={() => uploadToDeviceInputRef.current?.click()}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0067C0] text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#0067C0]" />
              Send to This Device
            </button>

            <button
              type="button"
              disabled={selectedEntries.length === 0}
              onClick={() => void dispatchTransfer(selectedEntries, 'current_pc')}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#0067C0] disabled:opacity-45 text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0067C0]" />
              Send to Current PC
            </button>

            {/* Send to Selected Device */}
            <div
              onDragOver={(e) => {
                if (draggingEntries.length > 0) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (draggingEntries.length > 0) {
                  void dispatchTransfer(draggingEntries, 'device', targetDeviceId);
                  setDraggingEntries([]);
                }
              }}
              className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <label htmlFor="panel-target-device" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Send to Selected Device
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  id="panel-target-device"
                  value={targetDeviceId}
                  onChange={(e) => setTargetDeviceId(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                >
                  {otherDevices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={selectedEntries.length === 0}
                  onClick={() => void dispatchTransfer(selectedEntries, 'device', targetDeviceId)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#0067C0] disabled:opacity-45 text-white text-xs font-medium cursor-pointer shrink-0"
                >
                  Send
                </button>
              </div>
            </div>

            {/* Share via Network Folder */}
            <div
              onDragOver={(e) => {
                if (draggingEntries.length > 0) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (draggingEntries.length > 0) {
                  void dispatchTransfer(draggingEntries, 'network_folder', undefined, targetFolderId);
                  setDraggingEntries([]);
                }
              }}
              className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <label htmlFor="panel-network-folder" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Share via Network Folder
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  id="panel-network-folder"
                  value={targetFolderId}
                  onChange={(e) => setTargetFolderId(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                >
                  {snapshot.folders.map((fld) => (
                    <option key={fld.id} value={fld.id}>
                      {fld.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={selectedEntries.length === 0}
                  onClick={() => void dispatchTransfer(selectedEntries, 'network_folder', undefined, targetFolderId)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#0067C0] disabled:opacity-45 text-white text-xs font-medium cursor-pointer shrink-0"
                >
                  Share
                </button>
              </div>
            </div>
          </div>

          {/* Preferences Toggles */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-700 dark:text-slate-300 font-medium">Auto Sync</span>
              <input
                type="checkbox"
                checked={Boolean(activeDevice.autoSync)}
                onChange={(e) => void handleTogglePreference('autoSync', e.target.checked)}
                className="w-4 h-4 accent-[#0067C0] cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-700 dark:text-slate-300 font-medium">Notify Me</span>
              <input
                type="checkbox"
                checked={activeDevice.notifyOnTransfer !== false}
                onChange={(e) => void handleTogglePreference('notifyOnTransfer', e.target.checked)}
                className="w-4 h-4 accent-[#0067C0] cursor-pointer"
              />
            </label>
          </div>

          {/* Hidden File Inputs */}
          <input
            ref={uploadToDeviceInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleUploadFilesToActiveDevice(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={wallpaperUploadInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={handleUploadDeviceWallpaper}
          />
        </aside>
      </div>
    </div>
  );
}
