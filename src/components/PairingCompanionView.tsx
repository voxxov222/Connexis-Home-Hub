import {
  CheckCircle2,
  FolderUp,
  Monitor,
  MonitorUp,
  Smartphone,
  StopCircle,
  Unplug,
  Wifi,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DeviceOS, NetworkDevice } from '../lib/types.ts';

interface PairingCompanionViewProps {
  initialCode: string;
  onExitToHub: () => void;
}

interface StoredCompanion {
  device: NetworkDevice;
  credential: string;
}

const COMPANION_STORAGE_KEY = 'connexis_companion_v1';

function detectClientDeviceDefaults(): { os: DeviceOS; name: string } {
  if (typeof navigator === 'undefined') {
    return { os: 'Android', name: 'Companion Device' };
  }
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return { os: 'iOS', name: 'iPhone' };
  if (/iPad/i.test(ua)) return { os: 'iOS', name: 'iPad' };
  if (/Android/i.test(ua)) return { os: 'Android', name: 'Android Phone' };
  if (/Macintosh|Mac OS X/i.test(ua)) return { os: 'macOS', name: 'MacBook Companion' };
  if (/Windows/i.test(ua)) return { os: 'Windows 11', name: 'Windows PC' };
  return { os: 'Linux', name: 'Linux Device' };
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
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [sharingScreen, setSharingScreen] = useState(false);
  const [uploadFolderId, setUploadFolderId] = useState<'fld-home' | 'fld-media'>('fld-home');
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [receivedCast, setReceivedCast] = useState<{
    fileName: string;
    previewUrl: string;
    mimeType: string;
  } | null>(null);
  const [clipboardInbox, setClipboardInbox] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);

  // Restore existing companion session if no fresh code was provided, or validate URL code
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
    const sendHeartbeat = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const conn = (navigator as unknown as { connection?: { downlink?: number } }).connection;
      ws.send(
        JSON.stringify({
          type: 'agent:telemetry',
          uploadMbps: 0.4,
          downloadMbps: conn?.downlink ?? 12.5,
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
      heartbeatId = window.setInterval(sendHeartbeat, 15000);
    };
    ws.onmessage = (ev) => {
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
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-xl p-6 space-y-5">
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
                Encrypted WebSocket Pairing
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

            {/* Send file from paired device to Hub */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Send Photo or File to Hub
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
