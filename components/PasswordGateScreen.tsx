import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Car, Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  getAuthStatus,
  setupInitialPassword,
  unlockWithPassword,
  type AppAuthScope,
  type AppAuthStatus,
} from '../services/appLockAuth';
import { PWAInstallButton } from './PWAInstallButton';

interface PasswordGateScreenProps {
  scope?: AppAuthScope;
  onUnlocked: () => void;
}

export const PasswordGateScreen: React.FC<PasswordGateScreenProps> = ({
  scope = 'owner',
  onUnlocked,
}) => {
  const isCarBiz = scope === 'car_business';
  const ledgerTitle = isCarBiz ? 'Meridian Car Business Ledger' : 'Meridian Ledger';

  const [status, setStatus] = useState<AppAuthStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const next = await getAuthStatus(scope);
      setStatus(next);
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message
          : `Connect to the internet to verify your ${ledgerTitle} password.`
      );
    } finally {
      setLoadingStatus(false);
    }
  }, [ledgerTitle, scope]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !status) return;
    setFormError(null);

    if (!status.configured) {
      if (password.length < 6) {
        setFormError('Choose a password with at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('Passwords do not match.');
        return;
      }
      setSubmitting(true);
      try {
        await setupInitialPassword(password, scope);
        setPassword('');
        setConfirmPassword('');
        onUnlocked();
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to save password.');
        void loadStatus();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setFormError(`Enter your password to unlock ${ledgerTitle}.`);
      return;
    }
    setSubmitting(true);
    try {
      await unlockWithPassword(password, scope);
      setPassword('');
      onUnlocked();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Incorrect password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-teal-300">
              {isCarBiz ? <Car className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight text-slate-900">
                {ledgerTitle}
              </span>
              {isCarBiz && (
                <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 border border-teal-200">
                  Fleet Edition
                </span>
              )}
            </div>
          </div>
          <PWAInstallButton />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border-2 border-slate-800 bg-white p-6 shadow-xl sm:p-7">
          {loadingStatus ? (
            <div className="py-10 text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
              <p className="mt-3 text-xs font-medium text-slate-500">
                Checking {ledgerTitle} lock status...
              </p>
            </div>
          ) : statusError ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900">Unable to Verify Lock Status</h1>
                <p className="mt-1 text-xs text-slate-600">{statusError}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void loadStatus();
                }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry Connection</span>
              </button>
            </div>
          ) : status ? (
            <>
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  {status.configured ? (
                    isCarBiz ? (
                      <Car className="h-5 w-5" />
                    ) : (
                      <Lock className="h-5 w-5" />
                    )
                  ) : (
                    <ShieldCheck className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h1 className="text-lg font-bold tracking-tight text-slate-900">
                    {status.configured
                      ? `Unlock ${ledgerTitle}`
                      : `Set ${ledgerTitle} Password`}
                  </h1>
                  <p className="mt-1 text-xs text-slate-600">
                    {status.configured
                      ? isCarBiz
                        ? 'Enter your ledger access password once to unlock on PC, Android, or iPhone.'
                        : 'Enter your password once to open Meridian Ledger and Car Business Ledger on this device.'
                      : isCarBiz
                        ? 'Create one password to protect the ledger. Any new PC or mobile phone will require this password once.'
                        : 'Create one password to protect Meridian Ledger and Car Business Ledger. Any new PC or mobile phone will require this password once.'}
                  </p>
                </div>
              </div>

              {isCarBiz && status.hasSeed && status.seedMeta && (
                <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-[11px] text-teal-900">
                  <span className="font-semibold">Shared Car Business Data Ready:</span>{' '}
                  {status.seedMeta.txCount} transaction(s) · {status.seedMeta.payeeCount} vehicle payee(s)
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} autoComplete="off" className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="ledger-password-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {status.configured ? 'Password' : 'Choose Password (min. 6 characters)'}
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="ledger-password-input"
                      name="ledger-access-code"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="one-time-code"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-bwignore="true"
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-10 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {!status.configured && (
                  <div>
                    <label
                      htmlFor="ledger-confirm-password-input"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Confirm Password
                    </label>
                    <input
                      id="ledger-confirm-password-input"
                      name="ledger-access-code-confirm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="one-time-code"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-bwignore="true"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <KeyRound className="h-4 w-4 text-teal-300" />
                  <span>
                    {submitting
                      ? status.configured
                        ? 'Unlocking...'
                        : 'Saving Password...'
                      : status.configured
                        ? isCarBiz
                          ? 'Unlock Car Business Ledger'
                          : 'Unlock Ledger'
                        : 'Save Password & Open Ledger'}
                  </span>
                </button>
              </form>

              <p className="mt-4 text-center text-[11px] text-slate-500">
                One sign-in unlocks both Meridian Ledger and Car Business Ledger across refreshes in this browser session until you close the tab or click Lock.
              </p>
            </>
          ) : null}
        </div>
      </main>
    </div>
  );
};
