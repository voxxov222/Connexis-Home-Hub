import { Bot, CheckCircle2, Send, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import type { NetworkSnapshot } from '../../lib/types.ts';

interface PendingConfirmation {
  id: string;
  action: 'create_automation' | 'transfer_file' | 'start_remote' | 'update_trust' | 'create_folder';
  title: string;
  summary: string;
  payload: Record<string, unknown>;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  executedTools?: string[];
  pendingConfirmation?: PendingConfirmation;
  confirmedStatus?: 'approved' | 'declined';
}

interface AiAssistantViewProps {
  snapshot: NetworkSnapshot;
  authHeaders: () => Record<string, string>;
  onRefreshState: () => Promise<void>;
  onRequireAuth: () => void;
}

const SUGGESTED_COMMANDS = [
  'Show me all devices connected to my network.',
  'Which devices are using the most bandwidth?',
  'Check the security of my network.',
  'Create a shared family folder.',
  'Set up an automation to back up uploaded files to NAS.',
];

export function AiAssistantView({
  snapshot,
  authHeaders,
  onRefreshState,
  onRequireAuth,
}: AiAssistantViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Hello. I am the Connexis Network Administrator. Ask me to inspect connected devices, diagnose latency or bandwidth bottlenecks, create shared folders, or propose automations.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || loading) return;

    setError(null);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Unable to reach AI Network Assistant.');
        return;
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: data.text,
        executedTools: data.executedTools,
        pendingConfirmation: data.pendingConfirmation,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error calling AI assistant.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmAction = async (msgId: string, conf: PendingConfirmation, approve: boolean) => {
    if (!approve) {
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, confirmedStatus: 'declined' } : m)),
      );
      return;
    }

    const p = conf.payload;
    let execNote = 'Action completed.';
    if (conf.action === 'create_automation') {
      await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: String(p.automationName || conf.title || 'Assistant Automation'),
          triggerType: p.triggerType || 'file_uploaded',
          conditionLabel: conf.summary,
          actionType: p.actionType || 'backup_nas',
          targetDeviceId: p.targetDeviceId || undefined,
          targetFolderId: p.folderId || undefined,
        }),
      });
      execNote = 'Automation rule created and enabled.';
    } else if (conf.action === 'update_trust' && p.targetDeviceId) {
      const res = await fetch(`/api/devices/${p.targetDeviceId}/trust`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ trustState: p.trustState === 'quarantined' ? 'quarantined' : 'trusted' }),
      });
      if (res.status === 401) {
        onRequireAuth();
        return;
      }
      execNote = 'Device trust policy updated.';
    } else if (conf.action === 'start_remote' && p.targetDeviceId) {
      const res = await fetch('/api/remote/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          targetDeviceId: p.targetDeviceId,
          requesterName: 'AI Assistant (User Approved)',
          permissions: {
            viewScreen: true,
            controlInput: true,
            clipboardSync: true,
            fileAccess: false,
            powerActions: false,
          },
        }),
      });
      if (res.status === 401) {
        onRequireAuth();
        return;
      }
      execNote = 'Remote session requested and logged.';
    } else if (conf.action === 'transfer_file') {
      const firstFile = snapshot.files[0];
      const targetId = String(p.targetDeviceId || snapshot.devices[0]?.id || 'dev-hub-host');
      if (firstFile) {
        await fetch('/api/transfers/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId: firstFile.id, targetDeviceId: targetId }),
        });
        execNote = `Queued transfer of ${firstFile.name} to target device.`;
      } else {
        execNote = 'No shared files exist yet to transfer.';
      }
    }

    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, confirmedStatus: 'approved' } : m)),
    );
    setMessages((prev) => [
      ...prev,
      { id: `sys-${Date.now()}`, role: 'assistant', text: execNote },
    ]);
    await onRefreshState();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          AI Network Assistant
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Natural-language network inspection, troubleshooting, and confirmation-gated operations.
        </p>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTED_COMMANDS.map((cmd) => (
          <button
            key={cmd}
            type="button"
            onClick={() => sendMessage(cmd)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A26] text-xs text-slate-700 dark:text-slate-300 hover:border-[#0067C0] transition-colors cursor-pointer"
          >
            {cmd}
          </button>
        ))}
      </div>

      {/* Chat Panel */}
      <div className="rounded-xl fluent-surface flex flex-col h-[500px] overflow-hidden">
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-2xl rounded-2xl px-4 py-3 text-sm space-y-2 ${
                  msg.role === 'user'
                    ? 'bg-[#0067C0] text-white'
                    : 'bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-800'
                }`}
              >
                {msg.role === 'assistant' && (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0067C0] dark:text-[#60CDFF]">
                    <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                    Connexis Administrator
                    {msg.executedTools && msg.executedTools.length > 0 && (
                      <span className="font-mono font-normal text-[11px] text-slate-500 dark:text-slate-400">
                        · tools: {msg.executedTools.join(', ')}
                      </span>
                    )}
                  </div>
                )}

                <div className="whitespace-pre-wrap leading-relaxed">{msg.text}</div>

                {msg.pendingConfirmation && (
                  <div className="mt-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-2 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                      <ShieldAlert className="w-4 h-4" />
                      {msg.pendingConfirmation.title}
                    </div>
                    <p className="text-amber-900 dark:text-amber-200/90">
                      {msg.pendingConfirmation.summary}
                    </p>
                    {!msg.confirmedStatus ? (
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleConfirmAction(msg.id, msg.pendingConfirmation!, true)}
                          className="px-3 py-1.5 rounded-lg bg-[#0067C0] text-white font-medium cursor-pointer"
                        >
                          Confirm & Execute
                        </button>
                        <button
                          type="button"
                          onClick={() => handleConfirmAction(msg.id, msg.pendingConfirmation!, false)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
                        >
                          Decline
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {msg.confirmedStatus === 'approved' ? 'Approved and executed' : 'Declined by user'}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Inspecting network state...
            </div>
          )}
        </div>

        {error && (
          <div className="px-5 py-2 bg-red-50 dark:bg-red-950/40 border-t border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-white/70 dark:bg-slate-900/70"
        >
          <input
            type="text"
            aria-label="Ask AI Network Assistant"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about devices, bandwidth, shared folders, security, or automations..."
            className="flex-1 px-3.5 py-2 rounded-lg text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
