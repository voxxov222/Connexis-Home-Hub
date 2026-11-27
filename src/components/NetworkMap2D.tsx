import { useMemo } from 'react';
import type { NetworkDevice } from '../lib/types.ts';
import { DeviceOsIcon, RouterHubIcon } from './DeviceIcons.tsx';

interface NetworkMap2DProps {
  devices: NetworkDevice[];
  gatewayIp: string;
  hubName: string;
  selectedDeviceId: string | null;
  onSelectDevice: (device: NetworkDevice) => void;
  compact?: boolean;
}

export function NetworkMap2D({
  devices,
  gatewayIp,
  hubName,
  selectedDeviceId,
  onSelectDevice,
  compact = false,
}: NetworkMap2DProps) {
  const width = 820;
  const height = compact ? 370 : 440;
  const cx = width / 2;
  const cy = height / 2;

  const positioned = useMemo(() => {
    const count = Math.max(1, devices.length);
    const rx = compact ? 255 : 275;
    const ry = compact ? 130 : 158;
    return devices.map((device, index) => {
      const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(angle) * rx;
      const y = cy + Math.sin(angle) * ry;
      return { device, x, y };
    });
  }, [devices, cx, cy, compact]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#0D131F]">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={`Live network topology centered at ${hubName}`}
      >
        <defs>
          <radialGradient id="hubGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0067C0" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0067C0" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Subtle concentric grid rings */}
        <circle
          cx={cx}
          cy={cy}
          r={compact ? 95 : 115}
          fill="none"
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeDasharray="4 6"
        />
        <circle
          cx={cx}
          cy={cy}
          r={compact ? 185 : 215}
          fill="none"
          stroke="currentColor"
          className="text-slate-200/80 dark:text-slate-800/70"
          strokeDasharray="4 6"
        />
        <circle cx={cx} cy={cy} r={110} fill="url(#hubGlow)" />

        {/* Connection paths & animated traffic packets */}
        {positioned.map(({ device, x, y }) => {
          const isOnline = device.status === 'online';
          const isQuarantined = device.trustState === 'quarantined';
          const isPending = device.trustState === 'pending';
          const strokeColor = isQuarantined
            ? '#DC2626'
            : isPending
              ? '#D97706'
              : isOnline
                ? '#0067C0'
                : '#64748B';
          const pathId = `link-${device.id}`;
          const activeTraffic = isOnline && !isQuarantined && device.downloadMbps + device.uploadMbps > 0.5;
          const dur = Math.max(1.4, 4.5 - Math.min(3, (device.downloadMbps + device.uploadMbps) / 25));

          return (
            <g key={device.id}>
              <path
                id={pathId}
                d={`M ${cx} ${cy} L ${x} ${y}`}
                stroke={strokeColor}
                strokeWidth={selectedDeviceId === device.id ? 2.5 : 1.5}
                strokeOpacity={isOnline ? 0.55 : 0.25}
                strokeDasharray={isOnline ? undefined : '5 5'}
                fill="none"
              />
              {activeTraffic && (
                <circle r="3.2" fill="#3B9EFF">
                  <animateMotion dur={`${dur.toFixed(2)}s`} repeatCount="indefinite">
                    <mpath href={`#${pathId}`} />
                  </animateMotion>
                </circle>
              )}
            </g>
          );
        })}

        {/* Central Router / Hub */}
        <g transform={`translate(${cx}, ${cy})`}>
          <circle
            r="34"
            className="fill-white dark:fill-[#151D2C] stroke-[#0067C0] dark:stroke-[#3B9EFF]"
            strokeWidth="2"
          />
          <foreignObject x="-14" y="-20" width="28" height="28">
            <div className="flex items-center justify-center w-7 h-7 text-[#0067C0] dark:text-[#60CDFF]">
              <RouterHubIcon className="w-6 h-6" />
            </div>
          </foreignObject>
          <text
            y="18"
            textAnchor="middle"
            className="fill-slate-900 dark:fill-slate-100 text-[10px] font-semibold"
          >
            Router
          </text>
          <text
            y="49"
            textAnchor="middle"
            className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
          >
            {gatewayIp}
          </text>
        </g>

        {/* Device Nodes (rendered via accessible foreignObject buttons) */}
        {positioned.map(({ device, x, y }) => {
          const isSelected = selectedDeviceId === device.id;
          const ringClass =
            device.trustState === 'quarantined'
              ? 'border-red-500'
              : device.trustState === 'pending'
                ? 'border-amber-500'
                : device.status === 'online'
                  ? isSelected
                    ? 'border-[#0067C0] dark:border-[#60CDFF] ring-2 ring-[#0067C0]/30'
                    : 'border-slate-300 dark:border-slate-700 hover:border-[#0067C0]'
                  : 'border-slate-300/70 dark:border-slate-800 opacity-70';

          return (
            <g key={device.id} transform={`translate(${x - 82}, ${y - 28})`}>
              <foreignObject width="164" height="58">
                <button
                  type="button"
                  onClick={() => onSelectDevice(device)}
                  aria-label={`Inspect ${device.name}, ${device.os}, ${device.status}`}
                  className={`w-full h-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#161E2E] border transition-colors text-left flex items-center gap-2 shadow-sm cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0067C0] ${ringClass}`}
                >
                  <div className="shrink-0 w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200">
                    <DeviceOsIcon os={device.os} category={device.category} className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {device.name.replace(' (Demo)', '')}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                      {device.ipAddress}
                    </div>
                  </div>
                </button>
              </foreignObject>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
