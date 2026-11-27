import * as d3 from 'd3';
import {
  Activity,
  Crosshair,
  Eye,
  Flame,
  ShieldAlert,
  ShieldBan,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type HeatmapConnectionLink,
  buildPortHeatmapModel,
} from '../lib/networkLogic.ts';
import type { PortConnection } from '../lib/types.ts';

interface PortTrafficHeatmapProps {
  connections: PortConnection[];
  blockedIpSet: Set<string>;
  watchedIpSet: Set<string>;
  onTraceConnection: (connectionId: string) => void;
  onWatchIp: (ip: string, label: string) => void;
  onBlockIp: (ip: string, reason: string) => void;
  onSimulateExfiltration: () => void;
}

interface HeatTickSample {
  label: string;
  byKey: Record<string, { totalKbps: number; intensity: number; riskTier: HeatmapConnectionLink['riskTier'] }>;
}

const MAX_HISTORY_TICKS = 8;

function isBlockablePeer(ip?: string): boolean {
  return Boolean(ip && ip !== '0.0.0.0' && ip !== '127.0.0.1' && ip !== '::' && ip !== '::1');
}

function getRiskPalette(tier: HeatmapConnectionLink['riskTier']) {
  if (tier === 'critical') {
    return {
      low: '#f87171',
      high: '#dc2626',
      stroke: '#ef4444',
      label: 'Critical / Spike',
      textClass: 'text-red-600 dark:text-red-400',
    };
  }
  if (tier === 'warning') {
    return {
      low: '#fcd34d',
      high: '#d97706',
      stroke: '#f59e0b',
      label: 'Elevated / Burst',
      textClass: 'text-amber-600 dark:text-amber-400',
    };
  }
  return {
    low: '#7dd3fc',
    high: '#0067c0',
    stroke: '#0ea5e9',
    label: 'Normal',
    textClass: 'text-[#0067C0] dark:text-[#60CDFF]',
  };
}

export function PortTrafficHeatmap({
  connections,
  blockedIpSet,
  watchedIpSet,
  onTraceConnection,
  onWatchIp,
  onBlockIp,
  onSimulateExfiltration,
}: PortTrafficHeatmapProps) {
  const [viewMode, setViewMode] = useState<'flow' | 'matrix'>('flow');
  const [riskFilter, setRiskFilter] = useState<'all' | 'elevated_plus' | 'critical_only'>('all');
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [history, setHistory] = useState<HeatTickSample[]>([]);

  const links = useMemo(
    () => buildPortHeatmapModel(connections, { riskFilter, maxRows: 10 }),
    [connections, riskFilter],
  );

  // Append rolling telemetry snapshot each time live connection throughput updates
  const sigRef = useRef('');
  useEffect(() => {
    const allLinks = buildPortHeatmapModel(connections, { riskFilter: 'all', maxRows: 24 });
    const sig = allLinks.map((l) => `${l.key}:${l.totalKbps}:${l.riskTier}`).join('|');
    if (sig === sigRef.current) return;
    sigRef.current = sig;

    const now = new Date();
    const label = now.toLocaleTimeString([], {
      hour12: false,
      minute: '2-digit',
      second: '2-digit',
    });
    const byKey: HeatTickSample['byKey'] = {};
    for (const item of allLinks) {
      byKey[item.key] = {
        totalKbps: item.totalKbps,
        intensity: item.bandwidthIntensity,
        riskTier: item.riskTier,
      };
    }

    setHistory((prev) => [...prev, { label, byKey }].slice(-MAX_HISTORY_TICKS));
  }, [connections]);

  const activeSelection = useMemo(() => {
    return (
      links.find((l) => l.key === hoveredKey) ??
      links.find((l) => l.key === selectedKey) ??
      links.find((l) => l.riskTier === 'critical') ??
      links[0] ??
      null
    );
  }, [links, hoveredKey, selectedKey]);

  // D3 Quantitative Scales for Line Thickness, Color Intensity, and Coordinate Layout
  const d3Layout = useMemo(() => {
    const svgWidth = 920;
    const rowHeight = 40;
    const padTop = 34;
    const padBottom = 26;
    const svgHeight = Math.max(240, padTop + padBottom + Math.max(1, links.length) * rowHeight);

    const maxKbps = Math.max(800, d3.max(links, (d) => d.totalKbps) ?? 800);

    // Line thickness maps directly to current bandwidth per port (1.8px .. 13px)
    const thicknessScale = d3
      .scalePow()
      .exponent(0.65)
      .domain([0, maxKbps])
      .range([1.8, 13])
      .clamp(true);
    // Color intensity / opacity maps to normalized bandwidth intensity (0.42 .. 1.0)
    const opacityScale = d3.scaleLinear().domain([0, 100]).range([0.42, 1]).clamp(true);

    // Group distinct left-hand source nodes & right-hand port nodes cleanly
    const uniqueSources = Array.from(new Set(links.map((l) => l.sourceLabel)));
    const sourceY = d3
      .scalePoint<string>()
      .domain(uniqueSources)
      .range([padTop + 14, svgHeight - padBottom - 14])
      .padding(0.25);

    const portKeys = links.map((l) => l.key);
    const portY = d3
      .scalePoint<string>()
      .domain(portKeys)
      .range([padTop + 14, svgHeight - padBottom - 14])
      .padding(0.25);

    const xSource = 212;
    const xPort = 574;
    const xHeatStart = 738;
    const heatWidth = 158;

    const linkGen = d3
      .linkHorizontal<{ source: [number, number]; target: [number, number] }, [number, number]>()
      .x((d) => d[0])
      .y((d) => d[1]);

    const heatCols = Array.from({ length: MAX_HISTORY_TICKS }, (_, idx) => idx);
    const heatBandX = d3
      .scaleBand<number>()
      .domain(heatCols)
      .range([xHeatStart, xHeatStart + heatWidth])
      .paddingInner(0.16);

    const computedLinks = links.map((link) => {
      const sy = sourceY(link.sourceLabel) ?? padTop + 20;
      const ty = portY(link.key) ?? padTop + 20;
      const palette = getRiskPalette(link.riskTier);
      const colorInterp = d3.interpolateRgb(palette.low, palette.high);
      const tNorm = Math.min(1, Math.max(0.15, link.bandwidthIntensity / 100));
      const strokeColor = colorInterp(tNorm);
      const strokeWidth = Number(thicknessScale(link.totalKbps).toFixed(2));
      const strokeOpacity = Number(opacityScale(link.bandwidthIntensity).toFixed(2));
      const pathD =
        linkGen({
          source: [xSource + 6, sy],
          target: [xPort - 6, ty],
        }) ?? '';

      return {
        link,
        sy,
        ty,
        strokeColor,
        strokeWidth,
        strokeOpacity,
        pathD,
        palette,
      };
    });

    const sourceNodes = uniqueSources.map((label) => {
      const matching = links.filter((l) => l.sourceLabel === label);
      const worstTier = matching.some((m) => m.riskTier === 'critical')
        ? 'critical'
        : matching.some((m) => m.riskTier === 'warning')
          ? 'warning'
          : 'normal';
      const total = d3.sum(matching, (m) => m.totalKbps);
      return {
        label,
        y: sourceY(label) ?? padTop + 20,
        worstTier,
        totalKbps: total,
      };
    });

    return {
      svgWidth,
      svgHeight,
      maxKbps,
      xSource,
      xPort,
      xHeatStart,
      heatWidth,
      heatBandX,
      computedLinks,
      sourceNodes,
      thicknessScale,
    };
  }, [links]);

  const criticalCount = links.filter((l) => l.riskTier === 'critical').length;
  const warningCount = links.filter((l) => l.riskTier === 'warning').length;
  const aggregateKbps = d3.sum(links, (l) => l.totalKbps);

  return (
    <section
      aria-label="Live Port Traffic Heatmap"
      data-testid="port-traffic-heatmap"
      className="p-5 rounded-xl fluent-surface space-y-4"
    >
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF]" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Port Traffic Heatmap
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            D3 live flow visualization where connection line thickness and intensity encode current port bandwidth, color-coded by risk tier.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Risk Tier Filter */}
          <div
            role="group"
            aria-label="Filter connections by risk tier"
            className="flex items-center p-0.5 rounded-lg bg-slate-200/75 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {(
              [
                { id: 'all', label: 'All Risks' },
                { id: 'elevated_plus', label: 'Spikes & Elevated' },
                { id: 'critical_only', label: 'Critical Only' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRiskFilter(opt.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  riskFilter === opt.id
                    ? 'bg-white dark:bg-[#172030] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Visualization Mode */}
          <div
            role="group"
            aria-label="Heatmap visualization mode"
            className="flex items-center p-0.5 rounded-lg bg-slate-200/75 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <button
              type="button"
              onClick={() => setViewMode('flow')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'flow'
                  ? 'bg-white dark:bg-[#172030] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Flow Lines
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'matrix'
                  ? 'bg-white dark:bg-[#172030] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Heat Matrix
            </button>
          </div>

          <button
            type="button"
            onClick={onSimulateExfiltration}
            className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Flame className="w-3.5 h-3.5" />
            Simulate Spike
          </button>
        </div>
      </div>

      {/* Legend & Live Throughput Scale */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 border-y border-slate-200/70 dark:border-slate-800/80 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1.5 rounded-full bg-red-500 inline-block" aria-hidden="true" />
            <span>Critical / Exfiltration ({criticalCount})</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-amber-500 inline-block" aria-hidden="true" />
            <span>Spike / Elevated ({warningCount})</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 rounded-full bg-[#0ea5e9] inline-block" aria-hidden="true" />
            <span>Normal Traffic</span>
          </span>
        </div>

        <div className="flex items-center gap-4 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            Line Scale: 1.8px (0 Kbps) – 13px ({(d3Layout.maxKbps / 1000).toFixed(1)} Mbps)
          </span>
          <span>·</span>
          <span>Visible Flow: {(aggregateKbps / 1000).toFixed(2)} Mbps</span>
        </div>
      </div>

      {/* Main Visualization Canvas */}
      {links.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
          <p>No active port connections match the selected risk filter.</p>
          <button
            type="button"
            onClick={() => setRiskFilter('all')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer"
          >
            Show All Active Ports
          </button>
        </div>
      ) : viewMode === 'flow' ? (
        <div className="overflow-x-auto">
          <svg
            viewBox={`0 0 ${d3Layout.svgWidth} ${d3Layout.svgHeight}`}
            className="w-full min-w-[740px] h-auto select-none text-slate-700 dark:text-slate-200"
            role="img"
            aria-label="D3 live port traffic flow and bandwidth intensity heatmap"
          >
            <defs>
              <filter id="heatmap-critical-glow" x="-15%" y="-30%" width="130%" height="160%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Column Headers */}
            <text
              x={12}
              y={18}
              className="fill-slate-500 dark:fill-slate-400 text-[11px] font-semibold"
            >
              Source Peer / Interface
            </text>
            <text
              x={(d3Layout.xSource + d3Layout.xPort) / 2}
              y={18}
              textAnchor="middle"
              className="fill-slate-500 dark:fill-slate-400 text-[11px] font-semibold"
            >
              Live Bandwidth Line (Thickness &amp; Intensity)
            </text>
            <text
              x={d3Layout.xPort}
              y={18}
              className="fill-slate-500 dark:fill-slate-400 text-[11px] font-semibold"
            >
              Active Port &amp; Service
            </text>
            <text
              x={d3Layout.xHeatStart}
              y={18}
              className="fill-slate-500 dark:fill-slate-400 text-[11px] font-semibold"
            >
              Recent Heat ({MAX_HISTORY_TICKS} Ticks)
            </text>

            {/* Subtle horizontal guide lines for ports */}
            {d3Layout.computedLinks.map(({ link, ty }) => (
              <line
                key={`guide-${link.key}`}
                x1={d3Layout.xPort}
                y1={ty}
                x2={d3Layout.xHeatStart - 10}
                y2={ty}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeDasharray="2 3"
              />
            ))}

            {/* D3 Curved Bandwidth Flow Lines */}
            {d3Layout.computedLinks.map(
              ({ link, pathD, strokeColor, strokeWidth, strokeOpacity }) => {
                const isFocused = activeSelection?.key === link.key;
                const isDimmed = hoveredKey !== null && hoveredKey !== link.key;
                const finalOpacity = isDimmed
                  ? link.riskTier === 'critical'
                    ? 0.55
                    : 0.28
                  : isFocused
                    ? 1
                    : strokeOpacity;

                return (
                  <g
                    key={`link-${link.key}`}
                    onMouseEnter={() => setHoveredKey(link.key)}
                    onMouseLeave={() => setHoveredKey(null)}
                    onClick={() => setSelectedKey(link.key)}
                    className="cursor-pointer"
                  >
                    {/* Wide invisible hit target for easy hovering/clicking */}
                    <path
                      d={pathD}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={Math.max(16, strokeWidth + 8)}
                    />
                    {/* Soft thermal halo for spikes & exfiltration */}
                    {link.riskTier !== 'normal' && (
                      <path
                        d={pathD}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={strokeWidth + 5}
                        strokeOpacity={isDimmed ? 0.12 : 0.24}
                        strokeLinecap="round"
                        filter={
                          link.riskTier === 'critical' ? 'url(#heatmap-critical-glow)' : undefined
                        }
                      />
                    )}
                    {/* Primary bandwidth-scaled flow line */}
                    <path
                      d={pathD}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={strokeWidth}
                      strokeOpacity={finalOpacity}
                      strokeLinecap="round"
                      style={{ transition: 'stroke-opacity 160ms ease, stroke-width 200ms ease' }}
                    />
                    {/* Subtle directional stream highlight for active critical sockets */}
                    {link.riskTier === 'critical' && (
                      <path
                        d={pathD}
                        fill="none"
                        stroke="#fee2e2"
                        strokeWidth={Math.max(1.2, strokeWidth * 0.18)}
                        strokeOpacity={isDimmed ? 0.2 : 0.48}
                        strokeDasharray="6 10"
                        strokeLinecap="round"
                        className="animate-[pulse_1.8s_ease-in-out_infinite] motion-reduce:animate-none"
                      />
                    )}
                  </g>
                );
              },
            )}

            {/* Left Column: Source Peers / Devices */}
            {d3Layout.sourceNodes.map((src) => {
              const dotColor =
                src.worstTier === 'critical'
                  ? '#ef4444'
                  : src.worstTier === 'warning'
                    ? '#f59e0b'
                    : '#0ea5e9';
              return (
                <g key={`src-${src.label}`}>
                  <text
                    x={d3Layout.xSource - 14}
                    y={src.y - 2}
                    textAnchor="end"
                    className="fill-slate-800 dark:fill-slate-100 text-[11px] font-mono font-medium"
                  >
                    {src.label.length > 26 ? `${src.label.slice(0, 25)}…` : src.label}
                  </text>
                  <text
                    x={d3Layout.xSource - 14}
                    y={src.y + 11}
                    textAnchor="end"
                    className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
                  >
                    {src.totalKbps.toLocaleString()} Kbps
                  </text>
                  <circle
                    cx={d3Layout.xSource}
                    cy={src.y}
                    r={4.5}
                    fill={dotColor}
                    stroke="#0f172a"
                    strokeOpacity={0.2}
                    strokeWidth={1}
                  />
                </g>
              );
            })}

            {/* Right Column: Active Port Nodes + Rolling 8-Tick D3 Heat Strip */}
            {d3Layout.computedLinks.map(({ link, ty, strokeColor }) => {
              const isSelected = activeSelection?.key === link.key;
              const paddedTicks: Array<HeatTickSample | null> = [
                ...Array(Math.max(0, MAX_HISTORY_TICKS - history.length)).fill(null),
                ...history,
              ];

              return (
                <g
                  key={`port-${link.key}`}
                  onMouseEnter={() => setHoveredKey(link.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => setSelectedKey(link.key)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={d3Layout.xPort}
                    cy={ty}
                    r={isSelected ? 6 : 4.5}
                    fill={strokeColor}
                  />
                  <text
                    x={d3Layout.xPort + 12}
                    y={ty - 2}
                    className={`text-[11px] font-mono font-semibold ${
                      link.riskTier === 'critical'
                        ? 'fill-red-600 dark:fill-red-400'
                        : link.riskTier === 'warning'
                          ? 'fill-amber-600 dark:fill-amber-400'
                          : 'fill-slate-900 dark:fill-slate-100'
                    }`}
                  >
                    {link.portLabel}
                    {link.socketCount > 1 ? ` ×${link.socketCount}` : ''}
                  </text>
                  <text
                    x={d3Layout.xPort + 12}
                    y={ty + 11}
                    className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
                  >
                    {link.serviceLabel.slice(0, 18)} · {link.totalKbps.toLocaleString()} Kbps
                  </text>

                  {/* Rolling D3 Time-Intensity Heatmap Strip */}
                  {paddedTicks.map((tick, idx) => {
                    const x = d3Layout.heatBandX(idx) ?? d3Layout.xHeatStart + idx * 20;
                    const w = d3Layout.heatBandX.bandwidth();
                    const cell = tick?.byKey[link.key];
                    const cellPalette = getRiskPalette(cell?.riskTier ?? link.riskTier);
                    const cellInterp = d3.interpolateRgb(cellPalette.low, cellPalette.high);
                    const intensity = cell ? cell.intensity : 0;
                    const fill = cell ? cellInterp(Math.max(0.15, intensity / 100)) : 'currentColor';
                    const fillOpacity = cell ? Math.max(0.25, intensity / 100) : 0.08;

                    return (
                      <rect
                        key={`cell-${link.key}-${idx}`}
                        x={x}
                        y={ty - 9}
                        width={w}
                        height={18}
                        rx={3}
                        fill={fill}
                        fillOpacity={fillOpacity}
                      >
                        <title>
                          {tick && cell
                            ? `${tick.label} · ${link.portLabel}: ${cell.totalKbps} Kbps (${cell.intensity}% intensity)`
                            : 'Pending sample'}
                        </title>
                      </rect>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>
      ) : (
        /* Heat Matrix Mode: D3 Port × Time Matrix + Risk-Coded Bandwidth Intensity Cells */
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-medium">Port &amp; Service</th>
                <th className="py-2 pr-3 font-medium">Peer / Device</th>
                <th className="py-2 pr-3 font-medium text-right">TX Kbps</th>
                <th className="py-2 pr-3 font-medium text-right">RX Kbps</th>
                <th className="py-2 pr-3 font-medium">Line Intensity</th>
                <th className="py-2 font-medium">Recent Rolling Heat ({MAX_HISTORY_TICKS} Ticks)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {links.map((link) => {
                const palette = getRiskPalette(link.riskTier);
                const linePx = d3Layout.thicknessScale(link.totalKbps);
                const paddedTicks: Array<HeatTickSample | null> = [
                  ...Array(Math.max(0, MAX_HISTORY_TICKS - history.length)).fill(null),
                  ...history,
                ];
                return (
                  <tr
                    key={`mtx-${link.key}`}
                    onClick={() => setSelectedKey(link.key)}
                    className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/40 ${
                      activeSelection?.key === link.key ? 'bg-[#0067C0]/6 dark:bg-[#3B9EFF]/10' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-3">
                      <div className={`font-mono font-semibold ${palette.textClass}`}>
                        {link.portLabel}
                        {link.socketCount > 1 ? ` (×${link.socketCount})` : ''}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {link.serviceLabel} · {palette.label}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700 dark:text-slate-300">
                      {link.sourceLabel}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {link.txKbps.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {link.rxKbps.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2 min-w-[140px]">
                        <div className="flex-1 h-3 flex items-center">
                          <div
                            className="w-full rounded-full transition-all"
                            style={{
                              height: `${Math.max(2, Math.round(linePx))}px`,
                              backgroundColor: palette.stroke,
                              opacity: Math.max(0.38, link.bandwidthIntensity / 100),
                            }}
                          />
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 w-9 text-right">
                          {link.bandwidthIntensity}%
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5">
                      <div className="flex items-center gap-1">
                        {paddedTicks.map((tick, idx) => {
                          const cell = tick?.byKey[link.key];
                          const cellPalette = getRiskPalette(cell?.riskTier ?? link.riskTier);
                          const interp = d3.interpolateRgb(cellPalette.low, cellPalette.high);
                          const bg = cell
                            ? interp(Math.max(0.15, cell.intensity / 100))
                            : undefined;
                          return (
                            <span
                              key={`mcell-${link.key}-${idx}`}
                              title={
                                tick && cell
                                  ? `${tick.label}: ${cell.totalKbps} Kbps (${cell.intensity}%)`
                                  : 'Pending telemetry'
                              }
                              className="w-4 h-4 rounded-sm inline-block bg-slate-200 dark:bg-slate-800"
                              style={
                                bg
                                  ? {
                                      backgroundColor: bg,
                                      opacity: Math.max(0.3, (cell?.intensity ?? 0) / 100),
                                    }
                                  : undefined
                              }
                            />
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Selected Connection Readout & Response Strip */}
      {activeSelection && (
        <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
              {activeSelection.riskTier === 'critical' && (
                <ShieldAlert className="w-4 h-4 text-red-500 shrink-0" />
              )}
              <span className="font-mono">
                {activeSelection.portLabel} · {activeSelection.serviceLabel}
              </span>
              <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                ({activeSelection.sourceLabel} → {activeSelection.deviceName})
              </span>
            </div>
            <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              TX {activeSelection.txKbps.toLocaleString()} Kbps · RX{' '}
              {activeSelection.rxKbps.toLocaleString()} Kbps · Intensity{' '}
              {activeSelection.bandwidthIntensity}/100 · Line width{' '}
              {d3Layout.thicknessScale(activeSelection.totalKbps).toFixed(1)}px
              {activeSelection.reason ? ` · ${activeSelection.reason}` : ''}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onTraceConnection(activeSelection.primaryConnId)}
              className="px-2.5 py-1.5 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Trace Path
            </button>
            {isBlockablePeer(activeSelection.sourceIp) && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onWatchIp(
                      activeSelection.sourceIp,
                      `${activeSelection.serviceLabel} (Port ${activeSelection.localPort})`,
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                  {watchedIpSet.has(activeSelection.sourceIp) ? 'On Watchlist' : 'Keep Tabs'}
                </button>
                {blockedIpSet.has(activeSelection.sourceIp) ? (
                  <span className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 text-xs font-medium whitespace-nowrap">
                    Peer Blocked
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      onBlockIp(
                        activeSelection.sourceIp,
                        activeSelection.reason ||
                          `High-bandwidth ${activeSelection.riskTier} traffic on port ${activeSelection.localPort}`,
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
