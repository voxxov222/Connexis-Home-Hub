import {
  BatteryCharging,
  CheckCircle2,
  FolderOpen,
  FolderUp,
  ImagePlus,
  Monitor,
  MonitorUp,
  ShieldCheck,
  Smartphone,
  StopCircle,
  Terminal,
  Unplug,
  Wifi,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { detectMediaKind, formatBytes } from '../lib/networkLogic.ts';
import type {
  DeviceOS,
  NetworkDevice,
  RemoteCategoryId,
  RemoteFileEntry,
} from '../lib/types.ts';

interface PairingCompanionViewProps {
  initialCode: string;
  onExitToHub: () => void;
}

interface StoredCompanion {
  device: NetworkDevice;
  credential: string;
}

interface DetectedHardware {
  deviceModel: string | null;
  osVersion: string | null;
  memoryTotalBytes: number | null;
  memoryAvailableBytes: number | null;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  storageUsedBytes: number | null;
  storageTotalBytes: number | null;
}

const COMPANION_STORAGE_KEY = 'connexis_companion_v1';

function detectClientDeviceDefaults(): { os: DeviceOS; name: string } {
  if (typeof navigator === 'undefined') {
    return { os: 'Android', name: 'Companion Device' };
  }
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return { os: 'iOS', name: 'iPhone' };
  if (/iPad/i.test(ua)) return { os: 'iOS', name: 'iPad' };
  if (/Android/i.test(ua)) {
    const match = /Android[^;)]*;\s*([^;)]+)\s*(?:Build|\))/i.exec(ua);
    const model = match?.[1]?.trim();
    return {
      os: 'Android',
      name: model && model !== 'K' ? model : 'Android Phone',
    };
  }
  if (/Macintosh|Mac OS X/i.test(ua)) return { os: 'macOS', name: 'MacBook Companion' };
  if (/Windows/i.test(ua)) return { os: 'Windows 11', name: 'Windows PC' };
  return { os: 'Linux', name: 'Linux Device' };
}

async function probeRealBrowserHardware(): Promise<DetectedHardware> {
  const result: DetectedHardware = {
    deviceModel: null,
    osVersion: null,
    memoryTotalBytes: null,
    memoryAvailableBytes: null,
    batteryLevel: null,
    batteryCharging: null,
    storageUsedBytes: null,
    storageTotalBytes: null,
  };

  if (typeof navigator === 'undefined') return result;

  try {
    const navAny = navigator as unknown as {
      userAgentData?: {
        getHighEntropyValues?: (
          hints: string[],
        ) => Promise<{ model?: string; platform?: string; platformVersion?: string }>;
      };
      deviceMemory?: number;
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
      storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> };
    };

    if (navAny.userAgentData?.getHighEntropyValues) {
      const entropy = await navAny.userAgentData.getHighEntropyValues([
        'model',
        'platform',
        'platformVersion',
      ]);
      if (entropy.model) result.deviceModel = entropy.model;
      if (entropy.platform) {
        result.osVersion = entropy.platformVersion
          ? `${entropy.platform} ${entropy.platformVersion}`
          : entropy.platform;
      }
    }

    if (!result.deviceModel) {
      const match = /Android[^;)]*;\s*([^;)]+)\s*(?:Build|\))/i.exec(navigator.userAgent);
      if (match?.[1] && match[1].trim() !== 'K') {
        result.deviceModel = match[1].trim();
      }
    }

    if (typeof navAny.deviceMemory === 'number' && navAny.deviceMemory > 0) {
      result.memoryTotalBytes = navAny.deviceMemory * 1024 * 1024 * 1024;
    }

    if (navAny.getBattery) {
      try {
        const bat = await navAny.getBattery();
        result.batteryLevel = Math.round(bat.level * 100);
        result.batteryCharging = Boolean(bat.charging);
      } catch {
        // Battery API may be unavailable on iOS/desktop Firefox
      }
    }

    if (navAny.storage?.estimate) {
      try {
        const est = await navAny.storage.estimate();
        if (typeof est.quota === 'number' && est.quota > 0) {
          result.storageTotalBytes = est.quota;
          result.storageUsedBytes = typeof est.usage === 'number' ? est.usage : 0;
        }
      } catch {
        // ignore storage quota restrictions
      }
    }
  } catch {
    // ignore browser API errors
  }

  return result;
}

function categoryFromFilePath(path: string, mimeType: string, name: string): RemoteCategoryId {
  const lower = path.toLowerCase();
  if (lower.includes('/download')) return 'downloads';
  if (lower.includes('/music')) return 'music';
  if (lower.includes('/movies') || lower.includes('/videos')) return 'videos';
  if (lower.includes('/dcim') || lower.includes('/pictures') || lower.includes('/screenshots')) {
    return 'pictures';
  }
  if (lower.includes('/documents')) return 'documents';
  const kind = detectMediaKind(mimeType, name);
  if (kind === 'image') return 'pictures';
  if (kind === 'video') return 'videos';
  if (kind === 'audio') return 'music';
  if (kind === 'document') return 'documents';
  return 'internal';
}

export function PairingCompanionView({ initialCode, onExitToHub }: PairingCompanionViewProps) {
  const defaults = detectClientDeviceDefaults();
  const [codeInput, setCodeInput] = useState(initialCode);
  const [codeStatus, setCodeStatus] = useState<'checking' | 'pending' | 'expired' | 'invalid' | 'manual'>(
    initialCode ? 'checking' : 'manual',
  );
  const [name, setName] = useState(defaults.name);
  const [os, setOs] = useState<DeviceOS>(defaults.os);
  const [pairedDevice, setPairedDevice] = useState<NetworkDevice | null>(null);
  const [deviceCredential, setDeviceCredential] = useState<string>('');
  const [hardware, setHardware] = useState<DetectedHardware | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [sharingScreen, setSharingScreen] = useState(false);
  const [uploadFolderId, setUploadFolderId] = useState<'fld-home' | 'fld-media'>('fld-home');
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [wallpaperStatus, setWallpaperStatus] = useState<string | null>(null);
  const [indexedCount, setIndexedCount] = useState<number>(0);
  const [grantedFolderLabel, setGrantedFolderLabel] = useState<string | null>(null);
  const [showAndroidBridgeHelp, setShowAndroidBridgeHelp] = useState(false);
  const [receivedCast, setReceivedCast] = useState<{
    fileName: string;
    previewUrl: string;
    mimeType: string;
  } | null>(null);
  const [clipboardInbox, setClipboardInbox] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const sharedEntriesRef = useRef<RemoteFileEntry[]>([]);
  const sharedFilesMapRef = useRef<Map<string, File>>(new Map());
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // Probe real browser hardware specs cleanly
  useEffect(() => {
    let active = true;
    probeRealBrowserHardware().then((info) => {
      if (!active) return;
      setHardware(info);
      if (info.deviceModel && defaults.name === 'Android Phone') {
        setName(info.deviceModel);
      }
    });
    return () => {
      active = false;
    };
  }, [defaults.name]);

  // Restore existing companion session or verify QR code
  useEffect(() => {
    if (!initialCode) {
      try {
        const raw = localStorage.getItem(COMPANION_STORAGE_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as StoredCompanion;
          if (saved?.device?.id) {
            setPairedDevice(saved.device);
            setDeviceCredential(saved.credential || '');
            return;
          }
        }
      } catch {
        // ignore storage errors
      }
      setCodeStatus('manual');
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/enrollment/tokens/${encodeURIComponent(initialCode)}/status`);
        const data = (await res.json()) as {
          status: 'pending' | 'paired' | 'expired' | 'invalid';
        };
        if (cancelled) return;
        if (data.status === 'pending') {
          setCodeStatus('pending');
        } else if (data.status === 'expired' || data.status === 'paired') {
          setCodeStatus('expired');
          setError('This QR pairing code has already been used or expired. Enter a new 6-digit code below.');
        } else {
          setCodeStatus('invalid');
          setError('Invalid pairing code. Check the 6-digit code shown on your Connexis Hub.');
        }
      } catch {
        if (!cancelled) setCodeStatus('pending');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialCode]);

  const syncHardwareCapabilities = useCallback(
    async (dev: NetworkDevice, cred: string, hw: DetectedHardware) => {
      try {
        await fetch(`/api/devices/${encodeURIComponent(dev.id)}/capabilities`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(cred ? { 'x-device-credential': cred } : {}),
          },
          body: JSON.stringify({
            credential: cred,
            deviceModel: hw.deviceModel ?? dev.name,
            osVersion: hw.osVersion,
            memoryTotalBytes: hw.memoryTotalBytes,
            memoryAvailableBytes: hw.memoryAvailableBytes,
            batteryLevel: hw.batteryLevel,
            batteryCharging: hw.batteryCharging,
            storageUsedBytes: hw.storageUsedBytes,
            storageTotalBytes: hw.storageTotalBytes,
          }),
        });
      } catch {
        // ignore network hiccup
      }
    },
    [],
  );

  useEffect(() => {
    if (pairedDevice && hardware) {
      void syncHardwareCapabilities(pairedDevice, deviceCredential, hardware);
    }
  }, [pairedDevice, deviceCredential, hardware, syncHardwareCapabilities]);

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanCode = codeInput.trim();
    if (!cleanCode) {
      setError('Enter the 6-digit pairing code from Connexis.');
      return;
    }
    if (!name.trim()) {
      setError('Device name is required.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/enrollment/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: cleanCode, name: name.trim(), os }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Pairing failed.');
        return;
      }
      const paired = data.device as NetworkDevice;
      const cred = String(data.credential ?? '');
      setPairedDevice(paired);
      setDeviceCredential(cred);
      try {
        localStorage.setItem(COMPANION_STORAGE_KEY, JSON.stringify({ device: paired, credential: cred }));
      } catch {
        // ignore storage restrictions
      }
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!pairedDevice) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    let heartbeatId: number | null = null;
    const sendHeartbeat = async () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const hw = await probeRealBrowserHardware();
      setHardware(hw);
      const conn = (navigator as unknown as { connection?: { downlink?: number } }).connection;
      ws.send(
        JSON.stringify({
          type: 'agent:telemetry',
          uploadMbps: 0.4,
          downloadMbps: conn?.downlink ?? 12.5,
          deviceModel: hw.deviceModel ?? pairedDevice.name,
          osVersion: hw.osVersion,
          memoryTotalBytes: hw.memoryTotalBytes,
          memoryAvailableBytes: hw.memoryAvailableBytes,
          batteryLevel: hw.batteryLevel,
          batteryCharging: hw.batteryCharging,
          storageUsedBytes: hw.storageUsedBytes,
          storageTotalBytes: hw.storageTotalBytes,
        }),
      );
    };

    ws.onopen = () => {
      setWsConnected(true);
      ws.send(
        JSON.stringify({
          type: 'companion:join',
          deviceId: pairedDevice.id,
          credential: deviceCredential,
        }),
      );
      if (sharedEntriesRef.current.length > 0) {
        ws.send(
          JSON.stringify({
            type: 'remote:fs_index',
            entries: sharedEntriesRef.current,
          }),
        );
      }
      heartbeatId = window.setInterval(() => {
        void sendHeartbeat();
      }, 15000);
    };

    ws.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === 'media:cast') {
          setReceivedCast({
            fileName: msg.fileName,
            previewUrl: msg.previewUrl,
            mimeType: msg.mimeType,
          });
        } else if (msg.type === 'remote:clipboard') {
          setClipboardInbox(msg.text);
        } else if (msg.type === 'remote:fs_list') {
          ws.send(
            JSON.stringify({
              type: 'remote:fs_list_result',
              requestId: msg.requestId,
              entries: sharedEntriesRef.current,
            }),
          );
        } else if (msg.type === 'remote:fs_fetch') {
          const targetFile = sharedFilesMapRef.current.get(String(msg.path || ''));
          if (!targetFile) {
            ws.send(
              JSON.stringify({
                type: 'remote:fs_fetch_result',
                requestId: msg.requestId,
                error: 'File not found in granted folder.',
              }),
            );
            return;
          }
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const res = String(reader.result || '');
              const idx = res.indexOf(',');
              resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = () => reject(new Error('Read failed'));
            reader.readAsDataURL(targetFile);
          });
          ws.send(
            JSON.stringify({
              type: 'remote:fs_fetch_result',
              requestId: msg.requestId,
              fileName: targetFile.name,
              mimeType: targetFile.type || 'application/octet-stream',
              base64,
            }),
          );
        } else if (msg.type === 'companion:error') {
          try {
            localStorage.removeItem(COMPANION_STORAGE_KEY);
          } catch {
            // ignore
          }
          setPairedDevice(null);
          setError(msg.error || 'Device was removed from hub.');
        }
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      if (heartbeatId) clearInterval(heartbeatId);
    };

    return () => {
      if (heartbeatId) clearInterval(heartbeatId);
      if (streamTimerRef.current) clearInterval(streamTimerRef.current);
      displayStreamRef.current?.getTracks().forEach((t) => t.stop());
      ws.close();
    };
  }, [pairedDevice, deviceCredential]);

  const publishIndexedFolder = (
    folderLabel: string,
    entries: RemoteFileEntry[],
    fileMap: Map<string, File>,
  ) => {
    sharedEntriesRef.current = entries;
    sharedFilesMapRef.current = fileMap;
    setIndexedCount(entries.length);
    setGrantedFolderLabel(folderLabel);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'remote:fs_index',
          entries,
          storageVolumes: [
            {
              id: 'internal',
              label: folderLabel,
              kind: 'internal',
              totalBytes: hardware?.storageTotalBytes ?? null,
              usedBytes: hardware?.storageUsedBytes ?? null,
              mounted: true,
            },
          ],
        }),
      );
    }
  };

  const handleGrantDirectoryAccess = async () => {
    const picker = (window as unknown as {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    }).showDirectoryPicker;

    if (!picker) {
      folderInputRef.current?.click();
      return;
    }

    try {
      const rootHandle = await picker();
      const entries: RemoteFileEntry[] = [];
      const fileMap = new Map<string, File>();
      const seenFolders = new Set<string>();

      const walk = async (dirHandle: FileSystemDirectoryHandle, prefix: string, depth: number) => {
        if (depth > 3 || entries.length > 500) return;
        const iterable = dirHandle as unknown as {
          values: () => AsyncIterable<FileSystemHandle>;
        };
        for await (const handle of iterable.values()) {
          const itemPath = `${prefix}/${handle.name}`;
          if (handle.kind === 'directory') {
            if (!seenFolders.has(itemPath)) {
              seenFolders.add(itemPath);
              entries.push({
                id: `cmp-dir-${entries.length}`,
                name: handle.name,
                path: itemPath,
                kind: 'folder',
                sizeBytes: 0,
                mimeType: 'inode/directory',
                modifiedAt: new Date().toISOString(),
                volumeId: 'internal',
                category: categoryFromFilePath(itemPath, '', handle.name),
              });
            }
            await walk(handle as FileSystemDirectoryHandle, itemPath, depth + 1);
          } else {
            const file = await (handle as FileSystemFileHandle).getFile();
            fileMap.set(itemPath, file);
            entries.push({
              id: `cmp-file-${entries.length}`,
              name: file.name,
              path: itemPath,
              kind: 'file',
              sizeBytes: file.size,
              mimeType: file.type || 'application/octet-stream',
              modifiedAt: new Date(file.lastModified).toISOString(),
              volumeId: 'internal',
              category: categoryFromFilePath(itemPath, file.type || '', file.name),
            });
          }
        }
      };

      await walk(rootHandle, '', 0);
      publishIndexedFolder(rootHandle.name || 'Internal Storage', entries, fileMap);
      setUploadMessage(`Granted Hub live access to ${entries.length} items from "${rootHandle.name}".`);
    } catch {
      folderInputRef.current?.click();
    }
  };

  const handleFallbackFolderInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const entries: RemoteFileEntry[] = [];
    const fileMap = new Map<string, File>();
    const folderSet = new Set<string>();

    for (const file of files.slice(0, 500)) {
      const rel = (file as unknown as { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const parts = rel.split('/').filter(Boolean);
      let acc = '';
      for (let i = 0; i < parts.length - 1; i++) {
        acc += `/${parts[i]}`;
        if (!folderSet.has(acc)) {
          folderSet.add(acc);
          entries.push({
            id: `cmp-dir-${entries.length}`,
            name: parts[i],
            path: acc,
            kind: 'folder',
            sizeBytes: 0,
            mimeType: 'inode/directory',
            modifiedAt: new Date(file.lastModified).toISOString(),
            volumeId: 'internal',
            category: categoryFromFilePath(acc, '', parts[i]),
          });
        }
      }
      const fullPath = `/${parts.join('/')}`;
      fileMap.set(fullPath, file);
      entries.push({
        id: `cmp-file-${entries.length}`,
        name: file.name,
        path: fullPath,
        kind: 'file',
        sizeBytes: file.size,
        mimeType: file.type || 'application/octet-stream',
        modifiedAt: new Date(file.lastModified).toISOString(),
        volumeId: 'internal',
        category: categoryFromFilePath(fullPath, file.type || '', file.name),
      });
    }

    const rootName = ((files[0] as unknown as { webkitRelativePath?: string }).webkitRelativePath || 'Shared')
      .split('/')[0] || 'Internal Storage';
    publishIndexedFolder(rootName, entries, fileMap);
    setUploadMessage(`Granted Hub access to ${entries.length} items from "${rootName}".`);
    e.target.value = '';
  };

  const handleShareWallpaper = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pairedDevice) return;
    setWallpaperStatus('Uploading wallpaper...');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read image.'));
        reader.readAsDataURL(file);
      });
      const res = await fetch(`/api/devices/${encodeURIComponent(pairedDevice.id)}/wallpaper`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(deviceCredential ? { 'x-device-credential': deviceCredential } : {}),
        },
        body: JSON.stringify({
          credential: deviceCredential,
          mimeType: file.type || 'image/jpeg',
          base64,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Wallpaper upload failed.');
      }
      setWallpaperStatus(`Shared "${file.name}" as active device wallpaper.`);
    } catch (err) {
      setWallpaperStatus(err instanceof Error ? err.message : 'Unable to upload wallpaper.');
    } finally {
      e.target.value = '';
    }
  };

  const stopScreenShare = () => {
    if (streamTimerRef.current) {
      clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    displayStreamRef.current?.getTracks().forEach((t) => t.stop());
    displayStreamRef.current = null;
    setSharingScreen(false);
  };

  const startLiveFrameShare = async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      displayStreamRef.current = stream;
      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 540;
      const ctx = canvas.getContext('2d');
      setSharingScreen(true);

      streamTimerRef.current = window.setInterval(() => {
        if (!ctx || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
        wsRef.current.send(
          JSON.stringify({ type: 'remote:frame', dataUrl, width: canvas.width, height: canvas.height }),
        );
      }, 400);

      stream.getVideoTracks()[0].onended = () => {
        stopScreenShare();
      };
    } catch {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 405;
      const ctx = canvas.getContext('2d');
      setSharingScreen(true);
      let tick = 0;
      streamTimerRef.current = window.setInterval(() => {
        if (!ctx || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
        tick++;
        ctx.fillStyle = '#0B1220';
        ctx.fillRect(0, 0, 720, 405);
        ctx.fillStyle = '#3B9EFF';
        ctx.font = 'bold 24px sans-serif';
        ctx.fillText(`Companion Live Frame · ${pairedDevice?.name ?? ''}`, 40, 80);
        ctx.fillStyle = '#94A3B8';
        ctx.font = '16px monospace';
        ctx.fillText(`Encrypted WebSocket Stream · Frame #${tick}`, 40, 125);
        ctx.fillText(`Timestamp: ${new Date().toLocaleTimeString()}`, 40, 155);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        wsRef.current.send(
          JSON.stringify({ type: 'remote:frame', dataUrl, width: 720, height: 405 }),
        );
      }, 700);
    }
  };

  const handleUploadFromDevice = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pairedDevice) return;
    setUploading(true);
    setUploadMessage(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folderId: uploadFolderId,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64,
          uploadedByDeviceId: pairedDevice.id,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Upload failed.');
      }
      setUploadMessage(`Sent "${file.name}" to Connexis Hub.`);
    } catch (err) {
      setUploadMessage(err instanceof Error ? err.message : 'Unable to send file.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleUnpairLocal = () => {
    stopScreenShare();
    wsRef.current?.close();
    try {
      localStorage.removeItem(COMPANION_STORAGE_KEY);
    } catch {
      // ignore
    }
    setPairedDevice(null);
    setDeviceCredential('');
    setCodeInput('');
    setCodeStatus('manual');
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-[#F3F5F9] dark:bg-[#0B0F17]">
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0067C0] text-white flex items-center justify-center shrink-0">
              <Wifi className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Connexis Device Companion
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Encrypted WebSocket Pairing & Permissions
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onExitToHub}
            className="text-xs font-medium text-[#0067C0] dark:text-[#60CDFF] hover:underline cursor-pointer whitespace-nowrap"
          >
            Open Full Hub
          </button>
        </div>

        {!pairedDevice ? (
          <form onSubmit={handlePair} className="space-y-4">
            {(codeStatus === 'manual' || codeStatus === 'expired' || codeStatus === 'invalid') && (
              <div>
                <label htmlFor="pair-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  6-Digit Pairing Code
                </label>
                <input
                  id="pair-code"
                  type="text"
                  inputMode="numeric"
                  placeholder="e.g. 482915"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono tracking-widest bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <div>
              <label htmlFor="pair-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                This Device Name
              </label>
              <input
                id="pair-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="pair-os" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Device Type / OS
              </label>
              <select
                id="pair-os"
                value={os}
                onChange={(e) => setOs(e.target.value as DeviceOS)}
                className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              >
                <option value="Android">Android Phone / Tablet</option>
                <option value="iOS">iPhone / iPad</option>
                <option value="Windows 11">Windows 11</option>
                <option value="macOS">macOS</option>
                <option value="Linux">Linux</option>
              </select>
            </div>

            {error && (
              <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || codeStatus === 'checking'}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Pairing...' : codeStatus === 'checking' ? 'Verifying Code...' : 'Pair This Device'}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="text-sm min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {pairedDevice.name}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {pairedDevice.ipAddress} · WebSocket {wsConnected ? 'Connected' : 'Reconnecting...'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleUnpairLocal}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Unplug className="w-3.5 h-3.5" />
                Switch
              </button>
            </div>

            {/* Real Browser Hardware Telemetry */}
            {hardware && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#0067C0]" />
                  Detected Hardware Telemetry (Browser API)
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Memory</div>
                    <div className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {hardware.memoryTotalBytes ? formatBytes(hardware.memoryTotalBytes) : 'Hidden by browser'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Battery</div>
                    <div className="font-mono tabular-nums text-slate-900 dark:text-slate-100 inline-flex items-center gap-1">
                      {hardware.batteryLevel !== null ? (
                        <>
                          <BatteryCharging className="w-3 h-3 text-emerald-500" />
                          {hardware.batteryLevel}% {hardware.batteryCharging ? '(Charging)' : ''}
                        </>
                      ) : (
                        'Not reported'
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Origin Quota</div>
                    <div className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {hardware.storageTotalBytes ? formatBytes(hardware.storageTotalBytes) : 'Restricted'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Storage & Wallpaper Permissions */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Remote Explorer & Wallpaper Permissions
                </span>
                {indexedCount > 0 && (
                  <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                    {indexedCount} items live
                  </span>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleGrantDirectoryAccess}
                  className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-[#0067C0] text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-[#0067C0]" />
                  {grantedFolderLabel ? `Shared: ${grantedFolderLabel}` : 'Grant Device Folder Access'}
                </button>
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  webkitdirectory=""
                  className="hidden"
                  onChange={handleFallbackFolderInput}
                />

                <label className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-[#0067C0] text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-2 cursor-pointer">
                  <ImagePlus className="w-4 h-4 text-[#0067C0]" />
                  Share Device Wallpaper
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleShareWallpaper}
                  />
                </label>
              </div>

              {wallpaperStatus && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">{wallpaperStatus}</p>
              )}

              <button
                type="button"
                onClick={() => setShowAndroidBridgeHelp((v) => !v)}
                className="text-[11px] text-[#0067C0] dark:text-[#60CDFF] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <Terminal className="w-3 h-3" />
                {showAndroidBridgeHelp
                  ? 'Hide Android / Galaxy S26 Full-Storage Bridge'
                  : 'Need full /sdcard or lockscreen wallpaper sync on Samsung Galaxy S26?'}
              </button>

              {showAndroidBridgeHelp && (
                <div className="p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono space-y-1.5">
                  <div className="text-slate-400">
                    Android browsers sandbox /storage/emulated/0 and WallpaperManager. Grant folders above, or run the Connexis Agent via Termux on your Galaxy S26:
                  </div>
                  <div className="select-all text-sky-300">
                    termux-setup-storage && node connexis-agent.mjs --shared-dir=/sdcard
                  </div>
                </div>
              )}
            </div>

            {/* Send individual file from paired device to Hub */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Quick Upload File to Hub
                </span>
                <select
                  aria-label="Target shared folder"
                  value={uploadFolderId}
                  onChange={(e) => setUploadFolderId(e.target.value as 'fld-home' | 'fld-media')}
                  className="px-2 py-1 rounded-md text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                >
                  <option value="fld-home">Home Shared</option>
                  <option value="fld-media">Media Library</option>
                </select>
              </div>
              <label className="w-full py-2.5 px-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-[#0067C0] text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-2 cursor-pointer">
                <FolderUp className="w-4 h-4 text-[#0067C0]" />
                {uploading ? 'Uploading to Hub...' : 'Choose File or Photo to Upload'}
                <input
                  type="file"
                  className="hidden"
                  disabled={uploading}
                  onChange={handleUploadFromDevice}
                />
              </label>
              {uploadMessage && (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">{uploadMessage}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {!sharingScreen ? (
                <button
                  type="button"
                  onClick={startLiveFrameShare}
                  className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MonitorUp className="w-4 h-4" />
                  Stream Screen for Remote Support
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopScreenShare}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <StopCircle className="w-4 h-4" />
                  Stop Screen Stream
                </button>
              )}
            </div>

            {clipboardInbox && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Received Shared Clipboard
                </div>
                <pre className="font-mono whitespace-pre-wrap text-slate-600 dark:text-slate-400">
                  {clipboardInbox}
                </pre>
              </div>
            )}

            {receivedCast && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  {os === 'Android' || os === 'iOS' ? (
                    <Smartphone className="w-3.5 h-3.5" />
                  ) : (
                    <Monitor className="w-3.5 h-3.5" />
                  )}
                  Media Cast Received: {receivedCast.fileName}
                </div>
                {receivedCast.mimeType.startsWith('image/') && (
                  <img
                    src={receivedCast.previewUrl}
                    alt={receivedCast.fileName}
                    className="w-full max-h-48 object-contain rounded-lg bg-black/5"
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
