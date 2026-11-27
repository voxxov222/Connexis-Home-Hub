import { Crosshair, ShieldAlert, ShieldBan, Wifi, X } from 'lucide-react';
import { useEffect } from 'react';
import type { NotificationPreferences, SecurityEvent } from '../lib/types.ts';

interface LiveSecurityPopupsProps {
  toasts: SecurityEvent[];
  prefs: NotificationPreferences;
  onDismiss: (id: string) => void;
  onTraceAlert: (event: SecurityEvent) => void;
  onBlockIp: (ip: string, reason: string, traceId?: string) => void;
}

function formatCategoryLabel(category: SecurityEvent['category']): string {
  switch (category) {
    case 'port_alert':
      return 'Port & Socket Watcher';
    case 'wireless_alert':
      return 'Wireless Guard';
    case 'intrusion':
      return 'Intrusion Sentinel';
    case 'auth':
      return 'Access Control';
    case 'network_scan':
      return 'Network Discovery';
    case 'remote_access':
      return 'Remote Control';
    case 'enrollment':
      return 'Device Enrollment';
    default:
      return 'Security Policy';
  }
}

export function LiveSecurityPopups({
  toasts,
  prefs,
  onDismiss,
  onTraceAlert,
  onBlockIp,
}: LiveSecurityPopupsProps) {
  useEffect(() => {
    if (prefs.autoDismissSeconds === 0 || toasts.length === 0) return;
    const ms = prefs.autoDismissSeconds * 1000;
    const timers = toasts.map((t) =>
      window.setTimeout(() => {
        onDismiss(t.id);
      }, ms),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [toasts, prefs.autoDismissSeconds, onDismiss]);

  if (!prefs.enableLivePopups || toasts.length === 0) return null;

  return (
    <aside
      aria-label="Live security notifications"
      className="fixed top-16 right-4 z-50 w-[min(390px,calc(100vw-2rem))] space-y-2.5 pointer-events-none"
    >
      {toasts.slice(0, 4).map((evt) => {
        const accent =
          evt.severity === 'critical'
            ? 'border-l-red-500'
            : evt.severity === 'warning'
              ? 'border-l-amber-500'
              : 'border-l-[#0067C0]';
        const iconColor =
          evt.severity === 'critical'
            ? 'text-red-500'
            : evt.severity === 'warning'
              ? 'text-amber-500'
              : 'text-[#0067C0] dark:text-[#60CDFF]';

        const canBlockIp =
          Boolean(evt.sourceIp) &&
          evt.sourceIp !== '127.0.0.1' &&
          evt.sourceIp !== '0.0.0.0' &&
          evt.sourceIp !== '::1';

        return (
          <div
            key={evt.id}
            role="status"
            className={`pointer-events-auto rounded-xl bg-white/95 dark:bg-[#131A26]/95 border border-slate-200 dark:border-slate-700/90 border-l-4 ${accent} shadow-xl p-3.5 space-y-2 transition-all`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                {evt.category === 'wireless_alert' ? (
                  <Wifi className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                ) : (
                  <ShieldAlert className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {formatCategoryLabel(evt.category)} · {new Date(evt.timestamp).toLocaleTimeString()}
                  </div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug mt-0.5">
                    {evt.title}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(evt.id)}
                aria-label="Dismiss alert"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
              {evt.description}
            </p>

            {(evt.sourceIp || evt.targetPort) && (
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {evt.sourceIp ? `Source ${evt.sourceIp}` : ''}
                {evt.sourceIp && evt.targetPort ? ' · ' : ''}
                {evt.targetPort ? `Port ${evt.targetPort}` : ''}
              </div>
            )}

            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => onTraceAlert(evt)}
                className="px-2.5 py-1 rounded-md bg-[#0067C0] hover:bg-[#005A9E] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Crosshair className="w-3 h-3" />
                Trace Attack
              </button>
              {canBlockIp && evt.sourceIp && (
                <button
                  type="button"
                  onClick={() => {
                    onBlockIp(evt.sourceIp!, evt.title, evt.traceId);
                    onDismiss(evt.id);
                  }}
                  className="px-2.5 py-1 rounded-md border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <ShieldBan className="w-3 h-3" />
                  Block IP
                </button>
              )}
            </div>
          </div>
        );
      })}
    </aside>
  );
}
