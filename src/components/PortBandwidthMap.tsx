import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Crosshair,
  Eye,
  Flame,
  ShieldAlert,
  ShieldBan,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { PortConnection } from '../lib/types.ts';

interface PortBandwidthMapProps {
  connections: PortConnection[];
  blockedIpSet: Set<string>;
  watchedIpSet: Set<string>;
  onTraceConnection: (connectionId: string) => void;
  onWatchIp: (ip: string, label: string) => void;
  onBlockIp: (ip: string, reason: string) => void;
  onSimulateExfiltration: () => void;
}

function isBlockablePeer(ip?: string): boolean {
  return Boolean(ip && ip !== '0.0.0.0' && ip !== '127.0.0.1' && ip !== '::' && ip !== '::1');
}

export function PortBandwidthMap({
  connections,
  blockedIpSet,
  watchedIpSet,
  onTraceConnection,
  onWatchIp,
  onBlockIp,
  onSimulateExfiltration,
}: PortBandwidthMapProps) {
  const [viewMode, setViewMode] = useState<'matrix' | 'flow'>('matrix');
  const [onlyAnomalies, setOnlyAnomalies] = useState(false);
  const [selectedConnId, setSelectedConnId] = useState<string | null>(null);

  const activeRanked = useMemo(() => {
    const sorted = [...connections].sort((a, b) => {
      const anomWeight = (x: PortConnection) =>
        x.trafficAnomaly === 'exfiltration_suspected' ? 2 : x.trafficAnomaly === 'spike' ? 1 : 0;
      const diff = anomWeight(b) - anomWeight(a);
      if (diff !== 0) return diff;
      return b.txKbps + b.rxKbps - (a.txKbps + a.rxKbps);
    });
    const filtered = onlyAnomalies
      ? sorted.filter((c) => c.trafficAnomaly !== 'normal' || c.riskLevel !== 'safe')
      : sorted;
    return filtered.slice(0, 12);
  }, [connections, onlyAnomalies]);

  const summary = useMemo(() => {
    let totalTxKbps = 0;
    let totalRxKbps = 0;
    let exfilCount = 0;
    let spikeCount = 0;
    let peak: PortConnection | null = null;

    for (const c of connections) {
      totalTxKbps += c.txKbps;
      totalRxKbps += c.rxKbps;
      if (c.trafficAnomaly === 'exfiltration_suspected') exfilCount += 1;
      else if (c.trafficAnomaly === 'spike') spikeCount += 1;
      if (!peak || c.txKbps + c.rxKbps > peak.txKbps + peak.rxKbps) {
        peak = c;
      }
    }
    return { totalTxKbps, totalRxKbps, exfilCount, spikeCount, peak };
  }, [connections]);

  const selectedConn = useMemo(
    () =>
      activeRanked.find((c) => c.id === selectedConnId) ??
      activeRanked.find((c) => c.trafficAnomaly !== 'normal') ??
      activeRanked[0] ??
      null,
    [activeRanked, selectedConnId],
  );

  const maxFlowKbps = useMemo(() => {
    let max = 500;
    for (const c of activeRanked) {
      max = Math.max(max, c.txKbps + c.rxKbps);
    }
    return max;
  }, [activeRanked]);

  return (
    <section
      aria-label="Real-time port bandwidth intensity and exfiltration monitor"
      className="p-5 rounded-xl fluent-surface space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Real-Time Port Bandwidth Intensity & Exfiltration Map
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Maps live socket throughput against egress/ingress asymmetry to flag potential data exfiltration and unexpected traffic bursts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center p-0.5 rounded-lg bg-slate-200/75 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'matrix'
                  ? 'bg-white dark:bg-[#172030] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Intensity Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode('flow')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'flow'
                  ? 'bg-white dark:bg-[#172030] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              TX vs RX Split
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOnlyAnomalies((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer ${
              onlyAnomalies
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {onlyAnomalies ? 'Showing Anomalies Only' : 'Filter Anomalies'}
          </button>

          <button
            type="button"
            onClick={onSimulateExfiltration}
            className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Flame className="w-3.5 h-3.5" />
            Simulate Exfiltration Spike
          </button>
        </div>
      </div>

      {/* Live Aggregate Bandwidth Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs border-y border-slate-200/70 dark:border-slate-800/80 py-3">
        <div>
          <div className="text-slate-400 flex items-center gap-1">
            <ArrowUpRight className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
            Outbound Egress (TX)
          </div>
          <div className="font-mono font-semibold tabular-nums text-sm text-slate-900 dark:text-slate-100 mt-0.5">
            {(summary.totalTxKbps / 1000).toFixed(2)} Mbps
          </div>
        </div>
        <div>
          <div className="text-slate-400 flex items-center gap-1">
            <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-500" />
            Inbound Ingress (RX)
          </div>
          <div className="font-mono font-semibold tabular-nums text-sm text-slate-900 dark:text-slate-100 mt-0.5">
            {(summary.totalRxKbps / 1000).toFixed(2)} Mbps
          </div>
        </div>
        <div>
          <div className="text-slate-400">Exfiltration & Spike Flags</div>
          <div className="font-mono font-semibold tabular-nums text-sm mt-0.5 text-slate-900 dark:text-slate-100">
            <span className={summary.exfilCount > 0 ? 'text-red-600 dark:text-red-400' : ''}>
              {summary.exfilCount} exfiltration
            </span>
            <span className="text-slate-400"> · </span>
            <span className={summary.spikeCount > 0 ? 'text-amber-600 dark:text-amber-400' : ''}>
              {summary.spikeCount} {summary.spikeCount === 1 ? 'spike' : 'spikes'}
            </span>
          </div>
        </div>
        <div>
          <div className="text-slate-400">Peak Active Port</div>
          <div className="font-mono font-semibold tabular-nums text-sm text-slate-900 dark:text-slate-100 mt-0.5 truncate">
            {summary.peak
              ? `:${summary.peak.localPort} (${summary.peak.serviceLabel})`
              : 'No active sockets'}
          </div>
        </div>
      </div>

      {/* Visualization Body */}
      {activeRanked.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
          No anomalous or matching active port connections detected. Turn off the anomaly filter or run a traffic spike drill.
        </div>
      ) : viewMode === 'matrix' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {activeRanked.map((conn) => {
            const isSelected = selectedConn?.id === conn.id;
            const isExfil = conn.trafficAnomaly === 'exfiltration_suspected';
            const isSpike = conn.trafficAnomaly === 'spike';

            const cardBorder = isExfil
              ? 'border-red-500/60 bg-red-500/8 dark:bg-red-950/25'
              : isSpike
                ? 'border-amber-500/50 bg-amber-500/8 dark:bg-amber-950/20'
                : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50';

            const barFill = isExfil
              ? 'bg-red-500'
              : isSpike
                ? 'bg-amber-500'
                : 'bg-[#0067C0] dark:bg-[#3B9EFF]';

            return (
              <button
                key={conn.id}
                type="button"
                onClick={() => setSelectedConnId(conn.id)}
                className={`text-left p-3 rounded-xl border transition-all cursor-pointer space-y-2 ${cardBorder} ${
                  isSelected ? 'ring-2 ring-[#0067C0] dark:ring-[#60CDFF]' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {conn.protocol} :{conn.localPort}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {conn.serviceLabel} · {conn.deviceName}
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-medium shrink-0 inline-flex items-center gap-1 ${
                      isExfil
                        ? 'text-red-600 dark:text-red-400'
                        : isSpike
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {isExfil ? (
                      <>
                        <ShieldAlert className="w-3 h-3" />
                        Exfiltration
                      </>
                    ) : isSpike ? (
                      <>
                        <AlertTriangle className="w-3 h-3" />
                        Spike
                      </>
                    ) : (
                      'Normal'
                    )}
                  </span>
                </div>

                {/* Bandwidth Intensity Bar */}
                <div className="space-y-1">
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${barFill}`}
                      style={{ width: `${conn.bandwidthIntensity}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <span>TX {conn.txKbps.toLocaleString()} Kbps</span>
                    <span>RX {conn.rxKbps.toLocaleString()} Kbps</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5">
          {activeRanked.map((conn) => {
            const txPct = Math.max(2, Math.round((conn.txKbps / maxFlowKbps) * 100));
            const rxPct = Math.max(2, Math.round((conn.rxKbps / maxFlowKbps) * 100));
            const isExfil = conn.trafficAnomaly === 'exfiltration_suspected';
            const isSpike = conn.trafficAnomaly === 'spike';

            return (
              <button
                key={conn.id}
                type="button"
                onClick={() => setSelectedConnId(conn.id)}
                className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  selectedConn?.id === conn.id
                    ? 'border-[#0067C0] bg-[#0067C0]/6'
                    : 'border-slate-200/70 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {conn.protocol} :{conn.localPort} · {conn.serviceLabel}
                    <span className="font-sans font-normal text-slate-500 dark:text-slate-400 ml-2">
                      ({conn.deviceName} → {conn.remoteAddress})
                    </span>
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                    TX {conn.txKbps.toLocaleString()} Kbps / RX {conn.rxKbps.toLocaleString()} Kbps
                    {isExfil && (
                      <span className="ml-2 text-red-600 dark:text-red-400 font-semibold">
                        · Exfiltration Risk
                      </span>
                    )}
                    {isSpike && (
                      <span className="ml-2 text-amber-600 dark:text-amber-400 font-semibold">
                        · Traffic Spike
                      </span>
                    )}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="w-6 text-[10px] font-mono text-slate-400">TX</span>
                    <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isExfil ? 'bg-red-500' : isSpike ? 'bg-amber-500' : 'bg-[#0067C0] dark:bg-[#3B9EFF]'
                        }`}
                        style={{ width: `${txPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-6 text-[10px] font-mono text-slate-400">RX</span>
                    <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${rxPct}%` }} />
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Connection Detail & Response Strip */}
      {selectedConn && (
        <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5 min-w-0">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Selected Socket: {selectedConn.protocol} {selectedConn.localAddress}:{selectedConn.localPort} →{' '}
              {selectedConn.remoteAddress}:{selectedConn.remotePort} ({selectedConn.state})
            </div>
            <div className="text-slate-500 dark:text-slate-400">
              {selectedConn.anomalyReason ||
                selectedConn.riskReason ||
                `Bandwidth intensity ${selectedConn.bandwidthIntensity}/100 (${selectedConn.txKbps} Kbps TX, ${selectedConn.rxKbps} Kbps RX)`}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onTraceConnection(selectedConn.id)}
              className="px-2.5 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Trace Path
            </button>
            {isBlockablePeer(selectedConn.remoteAddress) && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onWatchIp(
                      selectedConn.remoteAddress,
                      `${selectedConn.serviceLabel} (Port ${selectedConn.localPort})`,
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                  {watchedIpSet.has(selectedConn.remoteAddress) ? 'On Watchlist' : 'Keep Tabs'}
                </button>
                {blockedIpSet.has(selectedConn.remoteAddress) ? (
                  <span className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 text-xs font-medium whitespace-nowrap">
                    Peer Blocked
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      onBlockIp(
                        selectedConn.remoteAddress,
                        selectedConn.anomalyReason ||
                          `High-intensity peer on port ${selectedConn.localPort}`,
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ShieldBan className="w-3.5 h-3.5" />
                    Block Peer IP
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
