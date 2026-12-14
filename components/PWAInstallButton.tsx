import React, { useState } from 'react';
import { Check, Copy, Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isCarBusinessAppMode } from '../services/appLockAuth';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showMobileGuide, setShowMobileGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const isCarBiz = isCarBusinessAppMode();

  if (isInstalled) {
    return null;
  }

  const appUrl =
    typeof window !== 'undefined'
      ? isCarBiz
        ? `${window.location.origin}/car-business`
        : window.location.origin
      : '';

  const handleCopyUrl = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Fallback ignored if clipboard permission denied
    }
  };

  return (
    <>
      {isInstallable ? (
        <button
          type="button"
          onClick={() => {
            void install();
          }}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Install App</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setShowMobileGuide(true)}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          title="Install Meridian Ledger on iPhone & Android"
        >
          <Smartphone className="h-3.5 w-3.5 text-teal-700" />
          <span>{isIOS ? 'Install on iOS' : isAndroid ? 'Install on Android' : 'Phone App'}</span>
        </button>
      )}

      {showMobileGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-install-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="mobile-install-title" className="text-base font-bold text-slate-900">
                  {isCarBiz
                    ? 'Use Car Business Ledger on iPhone & Android'
                    : 'Use Meridian Ledger on iPhone & Android'}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {isCarBiz
                    ? 'Install the Car Business Ledger on your phone home screen and extract updates back to the main ledger.'
                    : 'Install the app on your phone home screen and share one SQLite ledger via Google Drive.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileGuide(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close mobile guide"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {appUrl && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  App Link to Open on Phone
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={appUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void handleCopyUrl();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-slate-500" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-3 text-xs text-slate-700">
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="font-semibold text-slate-900">On iPhone / iPad (Safari)</div>
                <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-slate-600">
                  <li>Open the app link above in <strong>Safari</strong>.</li>
                  <li>Tap the <strong>Share</strong> icon in Safari&apos;s bottom toolbar.</li>
                  <li>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
                </ol>
              </div>

              <div className="rounded-xl border border-slate-200 p-3">
                <div className="font-semibold text-slate-900">On Android (Chrome)</div>
                <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-slate-600">
                  <li>Open the app link above in <strong>Chrome</strong>.</li>
                  <li>Tap <strong>Install App</strong> or open the <strong>⋮ Menu</strong> and tap <strong>Install app</strong> / <strong>Add to Home screen</strong>.</li>
                </ol>
              </div>

              <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3 text-teal-900">
                <div className="font-semibold">
                  {isCarBiz ? 'Send Car Updates Back Anytime' : 'Keep Data Shared Across All Devices'}
                </div>
                <p className="mt-1 text-teal-800">
                  {isCarBiz
                    ? 'After entering new or edited car transactions on your phone, tap Extract New Data to send updates directly to the main Meridian Ledger or download a .json extract file.'
                    : 'Sign in with Google on this computer and save your ledger file to Google Drive. Then sign in with the same Google account on your iPhone and Android phone and load that file from Drive.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowMobileGuide(false)}
              className="mt-5 w-full rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
};
