import {
  Bot,
  Film,
  FolderKanban,
  Home,
  Laptop,
  Menu,
  MonitorPlay,
  Network,
  Settings,
  Shield,
  Smartphone,
  Workflow,
  X,
} from 'lucide-react';
import { useState } from 'react';

export type NavSection =
  | 'home'
  | 'devices'
  | 'remote-files'
  | 'map'
  | 'files'
  | 'remote'
  | 'media'
  | 'ai'
  | 'security'
  | 'automations'
  | 'settings';

export const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof Home;
}> = [
  { id: 'home', label: 'Home Dashboard', icon: Home },
  { id: 'devices', label: 'My Devices', icon: Laptop },
  { id: 'remote-files', label: 'Remote Devices', icon: Smartphone },
  { id: 'map', label: 'Network Map', icon: Network },
  { id: 'files', label: 'File Sharing', icon: FolderKanban },
  { id: 'remote', label: 'Remote Control', icon: MonitorPlay },
  { id: 'media', label: 'Media Sharing', icon: Film },
  { id: 'ai', label: 'AI Network Assistant', icon: Bot },
  { id: 'security', label: 'Network Security', icon: Shield },
  { id: 'automations', label: 'Automations', icon: Workflow },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface SidebarNavProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  hubName: string;
  pendingCount: number;
}

export function SidebarNav({ active, onSelect, hubName, pendingCount }: SidebarNavProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const renderLinks = (closeOnPick: boolean) => (
    <nav aria-label="Primary network navigation" className="space-y-1">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const isActive = active === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              onSelect(item.id);
              if (closeOnPick) setMobileOpen(false);
            }}
            aria-current={isActive ? 'page' : undefined}
            className={`w-full px-3 py-2.5 rounded-lg text-sm flex items-center justify-between gap-2.5 transition-colors whitespace-nowrap cursor-pointer ${
              isActive
                ? 'bg-[#0067C0]/12 dark:bg-[#3B9EFF]/18 text-[#0067C0] dark:text-[#60CDFF] font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </span>
            {item.id === 'security' && pendingCount > 0 && (
              <span className="text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400">
                {pendingCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Mobile Header Bar */}
      <div className="lg:hidden flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#101622]/95 sticky top-0 z-30">
        <span className="font-display font-semibold text-base text-slate-900 dark:text-white truncate">
          {hubName}
        </span>
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-label="Toggle navigation menu"
          className="p-2 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 top-[53px] z-30 bg-[#F3F5F9] dark:bg-[#0B0F17] p-4 overflow-y-auto">
          {renderLinks(true)}
        </div>
      )}

      {/* Desktop Left Navigation Rail */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 border-r fluent-mica-rail min-h-screen p-4">
        <div className="px-3 py-2 mb-4">
          <div className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            Connexis
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
            Personal Network OS
          </div>
        </div>

        <div className="flex-1">{renderLinks(false)}</div>
      </aside>
    </>
  );
}
