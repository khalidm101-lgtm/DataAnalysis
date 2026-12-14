import React, { useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { changeLedgerPassword, type AppAuthScope } from '../services/appLockAuth';

interface ChangePasswordModalProps {
  isOpen: boolean;
  envManaged: boolean;
  scope?: AppAuthScope;
  onClose: () => void;
  onLockNow: () => void;
  onNotice: (type: 'error' | 'success', text: string) => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  isOpen,
  envManaged,
  scope = 'owner',
  onClose,
  onLockNow,
  onNotice,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || envManaged) return;
    setError(null);

    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSaving(true);
    try {
      await changeLedgerPassword(currentPassword, newPassword, scope);
      onNotice(
        'success',
        'Ledger password updated for both Meridian Ledger and Car Business Ledger. New devices will require the new password.'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="password-security-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-teal-300" />
            <h2 id="password-security-title" className="text-base font-bold">
              Ledger Password Protection
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Close password settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {envManaged ? (
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-xs text-teal-900">
              <p className="font-semibold">Managed via Server Secret</p>
              <p className="mt-1 text-teal-800">
                Your unified password (for both Meridian Ledger and Car Business Ledger) is set by the{' '}
                <code className="font-mono font-semibold">LEDGER_ACCESS_PASSWORD</code>{' '}
                secret in Settings → Secrets. Update it there to change the password across all devices.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} autoComplete="off" className="space-y-3.5">
              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Current Password
                </label>
                <input
                  type="password"
                  name="ledger-current-code"
                  autoComplete="one-time-code"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  New Password (min. 6 characters)
                </label>
                <input
                  type="password"
                  name="ledger-new-code"
                  autoComplete="one-time-code"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  name="ledger-confirm-code"
                  autoComplete="one-time-code"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <KeyRound className="h-3.5 w-3.5 text-teal-300" />
                <span>{saving ? 'Updating...' : 'Update Password'}</span>
              </button>
            </form>
          )}

          <div className="border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onLockNow();
              }}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Lock className="h-3.5 w-3.5 text-slate-600" />
              <span>Lock Ledger Now</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
