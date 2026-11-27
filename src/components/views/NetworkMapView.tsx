import { Box, Network } from 'lucide-react';
import { useState } from 'react';
import type { NetworkDevice, NetworkSnapshot } from '../../lib/types.ts';
import { NetworkMap2D } from '../NetworkMap2D.tsx';
import { NetworkMap3D } from '../NetworkMap3D.tsx';

interface NetworkMapViewProps {
  snapshot: NetworkSnapshot;
  selectedDeviceId: string | null;
  onSelectDevice: (device: NetworkDevice) => void;
}

export function NetworkMapView({
  snapshot,
  selectedDeviceId,
  onSelectDevice,
}: NetworkMapViewProps) {
  const [mode, setMode] = useState<'2d' | '3d'>('3d');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Network Map
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Explore your router-centered device topology in interactive 3D or schematic 2D view.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 self-start">
          <button
            type="button"
            onClick={() => setMode('3d')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              mode === '3d'
                ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            3D Network Universe
          </button>
          <button
            type="button"
            onClick={() => setMode('2d')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              mode === '2d'
                ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            2D Schematic
          </button>
        </div>
      </div>

      {mode === '3d' ? (
        <NetworkMap3D
          devices={snapshot.devices}
          selectedDeviceId={selectedDeviceId}
          onSelectDevice={onSelectDevice}
        />
      ) : (
        <NetworkMap2D
          devices={snapshot.devices}
          gatewayIp={snapshot.settings.routerGatewayIp}
          hubName={snapshot.settings.hubName}
          selectedDeviceId={selectedDeviceId}
          onSelectDevice={onSelectDevice}
        />
      )}
    </div>
  );
}
