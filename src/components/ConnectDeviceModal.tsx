import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Plus,
  QrCode,
  Radar,
  RefreshCw,
  Terminal,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { isValidLocalIpOrHostname } from '../lib/networkLogic.ts';
import type { DeviceOS, NetworkDevice } from '../lib/types.ts';

interface ConnectDeviceModalProps {
  open: boolean;
  onClose: () => void;
  onRefreshState: () => Promise<void>;
  onSelectDevice?: (deviceId: string) => void;
}

type ConnectTab = 'qr' | 'agent' | 'scan' | 'manual';

interface ScanResult {
  durationMs: number;
  hostInterfaces: Array<{ name: string; address: string; netmask: string }>;
  ssdpPacketsSent: boolean;
  mdnsPacketsSent: boolean;
  discovered: Array<{ name: string; ipAddress: string; protocol: string; detail: string }>;
  environmentNote: string;
}

interface QrEnrollmentData {
  token: string;
  shortCode: string;
  expiresAt: number;
  pairUrl: string;
  qrDataUrl: string;
}

export function ConnectDeviceModal({
  open,
  onClose,
  onRefreshState,
  onSelectDevice,
}: ConnectDeviceModalProps) {
  const [tab, setTab] = useState<ConnectTab>('qr');
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrData, setQrData] = useState<QrEnrollmentData | null>(null);
  const [pairedDevice, setPairedDevice] = useState<NetworkDevice | null>(null);
  const [customOrigin, setCustomOrigin] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.origin : '',
  );
  const [showOriginEditor, setShowOriginEditor] = useState(false);
  const [copiedField, setCopiedField] = useState<'url' | 'code' | null>(null);

  const [scanLoading, setScanLoading] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);

  const [manualName, setManualName] = useState('');
  const [manualIp, setManualIp] = useState('');
  const [manualHostname, setManualHostname] = useState('');
  const [manualOs, setManualOs] = useState<DeviceOS>('Windows 11');
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualSubmitting, setManualSubmitting] = useState(false);

  const isPrivateDevPreview =
    typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-');

  const generateQrToken = useCallback(async (originOverride?: string) => {
    setQrLoading(true);
    setQrError(null);
    setPairedDevice(null);
    try {
      const targetOrigin =
        (originOverride ?? (typeof window !== 'undefined' ? window.location.origin : '')).trim();
      const res = await fetch('/api/enrollment/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceNameHint: 'Personal Device',
          originOverride: targetOrigin,
        }),
      });
      if (!res.ok) {
        throw new Error('Failed to generate pairing code.');
      }
      const data = (await res.json()) as QrEnrollmentData;
      setQrData(data);
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'Unable to generate pairing QR code.');
    } finally {
      setQrLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setQrData(null);
      setPairedDevice(null);
      setQrError(null);
    }
  }, [open]);

  // Auto-generate QR code + 6-digit pairing code when modal opens on QR tab
  useEffect(() => {
    if (open && tab === 'qr' && !qrData && !qrLoading && !pairedDevice) {
      generateQrToken(customOrigin);
    }
  }, [open, tab, qrData, qrLoading, pairedDevice, customOrigin, generateQrToken]);

  // Poll enrollment status while waiting for a device to scan/pair
  useEffect(() => {
    if (!open || tab !== 'qr' || !qrData || pairedDevice) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/enrollment/tokens/${encodeURIComponent(qrData.token)}/status`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          status: 'pending' | 'paired' | 'expired' | 'invalid';
          pairedDevice?: NetworkDevice | null;
        };
        if (data.status === 'paired' && data.pairedDevice) {
          setPairedDevice(data.pairedDevice);
          await onRefreshState();
        } else if (data.status === 'expired' || data.status === 'invalid') {
          setQrError('Pairing code expired. Generate a fresh QR code.');
        }
      } catch {
        // Ignore transient network poll failures
      }
    };

    const timer = window.setInterval(poll, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open, tab, qrData, pairedDevice, onRefreshState]);

  if (!open) return null;

  const handleCopy = async (text: string, field: 'url' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const handleRunScan = async () => {
    setScanLoading(true);
    try {
      const res = await fetch('/api/discovery/scan', { method: 'POST' });
      const data = (await res.json()) as ScanResult;
      setScanResult(data);
      await onRefreshState();
    } finally {
      setScanLoading(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    if (!manualName.trim()) {
      setManualError('Device name is required.');
      return;
    }
    if (!isValidLocalIpOrHostname(manualIp)) {
      setManualError('Enter a valid local IPv4 address (e.g. 192.168.1.48) or hostname.');
      return;
    }
    setManualSubmitting(true);
    try {
      const res = await fetch('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: manualName.trim(),
          ipAddress: manualIp.trim(),
          hostname: manualHostname.trim() || manualIp.trim(),
          os: manualOs,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setManualError(data.error || 'Failed to register device.');
        return;
      }
      setManualName('');
      setManualIp('');
      setManualHostname('');
      await onRefreshState();
      onClose();
    } finally {
      setManualSubmitting(false);
    }
  };

  const formattedCode = qrData?.shortCode
    ? `${qrData.shortCode.slice(0, 3)} ${qrData.shortCode.slice(3)}`
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
      role="dialog"
      aria-modal="true"
      aria-label="Connect a new personal device"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Connect Personal Device
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enroll computers, phones, NAS drives, or smart devices onto your Connexis network.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close connect device modal"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented tabs */}
        <div className="px-6 pt-4 shrink-0">
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
            {[
              { id: 'qr', label: 'QR Pairing', icon: QrCode },
              { id: 'agent', label: 'PC Agent', icon: Terminal },
              { id: 'scan', label: 'LAN Scan', icon: Radar },
              { id: 'manual', label: 'Manual IP', icon: Plus },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id as ConnectTab)}
                  className={`py-2 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#1D2638] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-6 overflow-y-auto">
          {tab === 'qr' && (
            <div className="space-y-4">
              {pairedDevice ? (
                <div className="p-5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-4">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Device Connected to Connexis
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                        <span className="font-medium text-slate-900 dark:text-white">{pairedDevice.name}</span>{' '}
                        ({pairedDevice.os}) joined at{' '}
                        <span className="font-mono text-xs">{pairedDevice.ipAddress}</span> and is live over encrypted WebSocket.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onSelectDevice && (
                      <button
                        type="button"
                        onClick={() => onSelectDevice(pairedDevice.id)}
                        className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-xs font-medium cursor-pointer"
                      >
                        Inspect Device
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => generateQrToken(customOrigin)}
                      className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Pair Another Device
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      Scan the QR code or enter the 6-digit pairing code on your phone, tablet, or another browser tab.
                    </p>
                  </div>

                  {qrError && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
                      <span>{qrError}</span>
                      <button
                        type="button"
                        onClick={() => generateQrToken(customOrigin)}
                        className="px-2.5 py-1 rounded bg-red-600 text-white font-medium cursor-pointer shrink-0"
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {qrLoading && !qrData ? (
                    <div className="p-8 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500">
                      Generating encrypted pairing QR code...
                    </div>
                  ) : qrData ? (
                    <div className="flex flex-col sm:flex-row items-center gap-6 p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="shrink-0 flex flex-col items-center gap-2">
                        <img
                          src={qrData.qrDataUrl}
                          alt="Device pairing QR code"
                          className="w-44 h-44 rounded-xl border border-slate-200 bg-white p-2"
                        />
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Waiting for device scan · 15m TTL
                        </span>
                      </div>

                      <div className="flex-1 min-w-0 w-full space-y-3.5">
                        <div>
                          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            6-Digit Pairing Code
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <div className="px-3.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-lg font-semibold tracking-[0.2em] text-slate-900 dark:text-white select-all">
                              {formattedCode}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopy(qrData.shortCode, 'code')}
                              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                            >
                              {copiedField === 'code' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedField === 'code' ? 'Copied' : 'Copy Code'}
                            </button>
                          </div>
                        </div>

                        <div>
                          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            Pairing URL
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <input
                              type="text"
                              readOnly
                              aria-label="Device pairing URL"
                              value={qrData.pairUrl}
                              className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
                            />
                            <button
                              type="button"
                              onClick={() => handleCopy(qrData.pairUrl, 'url')}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                            >
                              {copiedField === 'url' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedField === 'url' ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 pt-1">
                          <a
                            href={qrData.pairUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-medium text-[#0067C0] dark:text-[#60CDFF] hover:underline inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open pairing screen in new tab
                          </a>
                          <button
                            type="button"
                            onClick={() => generateQrToken(customOrigin)}
                            disabled={qrLoading}
                            className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Rotate code
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowOriginEditor((v) => !v)}
                            className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {showOriginEditor ? 'Hide Hub URL' : 'Change Hub URL'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {showOriginEditor && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                      <label htmlFor="qr-origin-override" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Hub Base URL for QR Code (e.g. your LAN IP http://192.168.1.10:3000 or published URL)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="qr-origin-override"
                          type="url"
                          value={customOrigin}
                          onChange={(e) => setCustomOrigin(e.target.value)}
                          placeholder="https://..."
                          className="flex-1 px-3 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                        />
                        <button
                          type="button"
                          onClick={() => generateQrToken(customOrigin)}
                          disabled={qrLoading}
                          className="px-3 py-1.5 rounded-lg bg-[#0067C0] text-white text-xs font-medium cursor-pointer shrink-0"
                        >
                          Update QR
                        </button>
                      </div>
                    </div>
                  )}

                  {isPrivateDevPreview && (
                    <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                      <div className="font-semibold">Note on scanning from an external phone</div>
                      <p className="text-amber-800 dark:text-amber-300/90 leading-relaxed">
                        This AI Studio dev preview URL (<span className="font-mono">ais-dev-*</span>) requires your Google account session to open. To pair a physical phone without signing in, publish/share the app or run locally on Wi-Fi and set your LAN URL via <span className="font-medium">Change Hub URL</span>. To test live QR pairing right now, click <span className="font-medium">Open pairing screen in new tab</span> above.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'agent' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Web browsers cannot directly inspect OS hardware or browse local disks across your LAN. Run the lightweight Connexis Companion Agent on Windows, macOS, or Linux to connect via encrypted WebSocket.
              </p>
              <div className="p-4 rounded-xl bg-slate-950 text-slate-100 font-mono text-xs space-y-2">
                <div className="text-slate-400"># 1. Download pre-tokenized agent</div>
                <div># 2. Run on Windows, macOS, or Linux (Node.js 22+)</div>
                <div className="text-[#60CDFF]">node connexis-agent.mjs --shared-dir=./Shared</div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href="/api/companion/script"
                  download="connexis-agent.mjs"
                  className="px-4 py-2.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  Download connexis-agent.mjs
                </a>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Includes a single-use enrollment token · Never exposes entire filesystem by default
                </span>
              </div>
            </div>
          )}

          {tab === 'scan' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Send UDP multicast SSDP/UPnP (`239.255.255.250:1900`) and mDNS (`224.0.0.251:5353`) probes from the Connexis Hub server to detect responding devices on the local subnet.
              </p>
              <button
                type="button"
                onClick={handleRunScan}
                disabled={scanLoading}
                className="px-4 py-2.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Radar className="w-4 h-4" />
                {scanLoading ? 'Scanning Local Subnet...' : 'Run mDNS & SSDP Discovery'}
              </button>

              {scanResult && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    Scan finished in {scanResult.durationMs} ms · Found {scanResult.discovered.length} endpoint(s)
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">{scanResult.environmentNote}</p>
                  <div className="text-slate-500 dark:text-slate-400 font-mono">
                    Host interfaces: {scanResult.hostInterfaces.map((i) => `${i.name}:${i.address}`).join(', ') || 'loopback only'}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'manual' && (
            <form onSubmit={handleManualSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="manual-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Device Name
                  </label>
                  <input
                    id="manual-name"
                    type="text"
                    placeholder="e.g. Studio Workstation"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="manual-os" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Operating System
                  </label>
                  <select
                    id="manual-os"
                    value={manualOs}
                    onChange={(e) => setManualOs(e.target.value as DeviceOS)}
                    className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  >
                    <option value="Windows 11">Windows 11</option>
                    <option value="Windows 10">Windows 10</option>
                    <option value="macOS">macOS</option>
                    <option value="Linux">Linux</option>
                    <option value="Android">Android</option>
                    <option value="iOS">iOS / iPadOS</option>
                    <option value="NAS">NAS Storage</option>
                    <option value="Smart Home">Smart Home</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="manual-ip" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Local IP or Hostname
                  </label>
                  <input
                    id="manual-ip"
                    type="text"
                    placeholder="192.168.1.48"
                    value={manualIp}
                    onChange={(e) => setManualIp(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg text-sm font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="manual-host" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    mDNS Hostname (Optional)
                  </label>
                  <input
                    id="manual-host"
                    type="text"
                    placeholder="studio-workstation.local"
                    value={manualHostname}
                    onChange={(e) => setManualHostname(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg text-sm font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {manualError && (
                <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                  {manualError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={manualSubmitting}
                  className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium cursor-pointer disabled:opacity-60"
                >
                  {manualSubmitting ? 'Registering...' : 'Register Device'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
