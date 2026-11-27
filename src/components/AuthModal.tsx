import { KeyRound, Lock, X } from 'lucide-react';
import { useState } from 'react';

interface AuthModalProps {
  open: boolean;
  adminClaimed: boolean;
  onClose: () => void;
  onAuthenticated: (token: string) => void;
}

export function AuthModal({ open, adminClaimed, onClose, onAuthenticated }: AuthModalProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (passcode.length < 6) {
      setError('Passcode must be at least 6 characters.');
      return;
    }
    if (!adminClaimed && passcode !== confirmPasscode) {
      setError('Passcodes do not match.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = adminClaimed ? '/api/auth/login' : '/api/auth/claim';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
        return;
      }
      setPasscode('');
      setConfirmPasscode('');
      onAuthenticated(data.token);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55"
      role="dialog"
      aria-modal="true"
      aria-label={adminClaimed ? 'Administrator Sign In' : 'Claim Hub Administrator Passcode'}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#131A26] border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0067C0]/10 dark:bg-[#3B9EFF]/15 text-[#0067C0] dark:text-[#60CDFF] flex items-center justify-center">
              {adminClaimed ? <Lock className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {adminClaimed ? 'Unlock Administrator Session' : 'Claim Hub Administrator Passcode'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {adminClaimed
                  ? 'Enter your passcode to authorize remote access and security policy changes.'
                  : 'Set an initial administrator passcode (hashed with scrypt) to protect remote operations.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-passcode" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Administrator Passcode
            </label>
            <input
              id="admin-passcode"
              type="password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            />
          </div>

          {!adminClaimed && (
            <div>
              <label htmlFor="admin-passcode-confirm" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm Passcode
              </label>
              <input
                id="admin-passcode-confirm"
                type="password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="Re-enter passcode"
                className="w-full px-3 py-2 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
              />
            </div>
          )}

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-[#0067C0] hover:bg-[#005A9E] text-white text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Verifying...' : adminClaimed ? 'Unlock' : 'Claim & Lock Hub'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
