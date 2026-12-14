import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Car,
  Check,
  CloudUpload,
  Copy,
  Download,
  KeyRound,
  Link2,
  Package,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  authFetch,
  getAuthStatus,
  publishCarBusinessSeedToServer,
  type CarSeedMetadata,
} from '../services/appLockAuth';
import { getTodayISO } from '../utils/formatters';

interface ShareCarBusinessModalProps {
  isOpen: boolean;
  onClose: () => void;
  buildCarSeed: () => {
    bytes: Uint8Array;
    txCount: number;
    payeeCount: number;
    categoryCount: number;
    exchangeRateCount: number;
  };
  onOpenCarBusiness: () => void;
  onOpenPasswordSettings: () => void;
  onNotice: (type: 'error' | 'success', text: string) => void;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function ShareCarBusinessModal({
  isOpen,
  onClose,
  buildCarSeed,
  onOpenCarBusiness,
  onOpenPasswordSettings,
  onNotice,
}: ShareCarBusinessModalProps) {
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [envManaged, setEnvManaged] = useState(false);
  const [seedMeta, setSeedMeta] = useState<CarSeedMetadata | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [publishingSeed, setPublishingSeed] = useState(false);
  const [exportingStandaloneZip, setExportingStandaloneZip] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const [previewCounts, setPreviewCounts] = useState<{
    txCount: number;
    payeeCount: number;
    categoryCount: number;
    exchangeRateCount: number;
  } | null>(null);

  const shareUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/car-business` : '/car-business';

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLocalError(null);
    setLocalSuccess(null);
    setCopiedUrl(false);
    setLoadingStatus(true);

    try {
      const built = buildCarSeed();
      if (!cancelled) {
        setPreviewCounts({
          txCount: built.txCount,
          payeeCount: built.payeeCount,
          categoryCount: built.categoryCount,
          exchangeRateCount: built.exchangeRateCount,
        });
      }
    } catch (err) {
      if (!cancelled) {
        setLocalError(err instanceof Error ? err.message : 'Unable to prepare Car Business data.');
      }
    }

    void (async () => {
      try {
        const status = await getAuthStatus('owner');
        if (!cancelled) {
          setPasswordConfigured(status.configured);
          setEnvManaged(status.envManaged);
          setSeedMeta(status.seedMeta ?? null);
        }
      } catch (err) {
        if (!cancelled) {
          setLocalError(
            err instanceof Error ? err.message : 'Unable to load Car Business status.'
          );
        }
      } finally {
        if (!cancelled) setLoadingStatus(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, buildCarSeed]);

  if (!isOpen) return null;

  const handlePublishSeed = async () => {
    setLocalError(null);
    setLocalSuccess(null);
    setPublishingSeed(true);
    try {
      const built = buildCarSeed();
      setPreviewCounts({
        txCount: built.txCount,
        payeeCount: built.payeeCount,
        categoryCount: built.categoryCount,
        exchangeRateCount: built.exchangeRateCount,
      });
      const fileName = `Car_Business_Ledger_${getTodayISO()}.db`;
      const meta = await publishCarBusinessSeedToServer({
        dbBase64: uint8ToBase64(built.bytes),
        fileName,
        txCount: built.txCount,
        payeeCount: built.payeeCount,
        categoryCount: built.categoryCount,
      });
      setSeedMeta(meta);
      setLocalSuccess(
        `Published Car Business copy (${built.txCount} car transactions, ${built.payeeCount} payees). It uses the same unified ledger password.`
      );
      onNotice(
        'success',
        `Published Car Business Ledger copy (${built.txCount} transactions).`
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to publish Car Business copy.');
    } finally {
      setPublishingSeed(false);
    }
  };

  const handleDownloadCarDb = () => {
    setLocalError(null);
    try {
      const built = buildCarSeed();
      const copy = new Uint8Array(built.bytes.byteLength);
      copy.set(built.bytes);
      const blob = new Blob([copy], { type: 'application/x-sqlite3' });
      const url = URL.createObjectURL(blob);
      const outName = `Car_Business_Ledger_${getTodayISO()}.db`;
      const link = document.createElement('a');
      link.href = url;
      link.download = outName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      onNotice('success', `Downloaded Car-only database "${outName}".`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to export Car-only .db.');
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      setLocalError('Unable to copy automatically — please copy the link shown above.');
    }
  };

  const handleDownloadStandaloneZip = async () => {
    if (exportingStandaloneZip) return;
    setLocalError(null);
    setLocalSuccess(null);
    setExportingStandaloneZip(true);
    try {
      const response = await authFetch('/api/car-business/export-standalone-zip', undefined, 'owner');
      if (!response.ok) {
        let message = `Failed to export standalone Car Business app (HTTP ${response.status}).`;
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson.error) message = errJson.error;
        } catch {
          // ignore non-JSON error body
        }
        setLocalError(message);
        return;
      }

      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const nameMatch = /filename="([^"]+)"/i.exec(disposition);
      const outName = nameMatch?.[1] ?? `car-business-ledger-standalone-${getTodayISO()}.zip`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = outName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setLocalSuccess(
        `Downloaded standalone Car Business app "${outName}". Also click "Download Car-Only .db" above so you can load it into the separate app via "Open .db".`
      );
      onNotice('success', `Downloaded standalone Car Business app "${outName}".`);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to download standalone Car Business app.'
      );
    } finally {
      setExportingStandaloneZip(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-car-business-title"
    >
      <div className="my-6 w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Car className="h-5 w-5" />
            </div>
            <div>
              <h2 id="share-car-business-title" className="text-base font-bold text-slate-900">
                Share Car Business Ledger
              </h2>
              <p className="text-xs text-slate-500">
                Isolated Car Business view &amp; standalone copy protected by your unified ledger password
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          {localError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
              {localError}
            </div>
          )}
          {localSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
              {localSuccess}
            </div>
          )}

          {/* Step 1: Data Scope & Publish */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  1. Publish Car Business Data Only
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Includes only Car Investment, Car Income, Car Maintenance &amp; Fleet payees. Personal vehicles (Camry 2020), rent, house, plots, and personal accounts are excluded.
                </p>
              </div>
              {seedMeta ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Published Online
                </span>
              ) : (
                <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  Not Yet Published
                </span>
              )}
            </div>

            {previewCounts && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">Car Transactions</div>
                  <div className="text-sm font-bold tabular-nums text-slate-900">
                    {previewCounts.txCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">Vehicle Payees</div>
                  <div className="text-sm font-bold tabular-nums text-slate-900">
                    {previewCounts.payeeCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">Car Categories</div>
                  <div className="text-sm font-bold tabular-nums text-slate-900">
                    {previewCounts.categoryCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">FX Rates</div>
                  <div className="text-sm font-bold tabular-nums text-slate-900">
                    {previewCounts.exchangeRateCount}
                  </div>
                </div>
              </div>
            )}

            {seedMeta && (
              <p className="mt-2.5 text-[11px] text-slate-500">
                Currently published online: <span className="font-medium text-slate-700">{seedMeta.fileName}</span> ·{' '}
                {seedMeta.txCount} transactions · {new Date(seedMeta.publishedAt).toLocaleString()}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePublishSeed}
                disabled={publishingSeed || loadingStatus}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                <span>
                  {publishingSeed
                    ? 'Publishing Copy...'
                    : seedMeta
                      ? 'Update Published Car Copy'
                      : 'Publish Car Copy Online'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadCarDb}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5 text-slate-600" />
                <span>Download Car-Only .db</span>
              </button>
            </div>
          </div>

          {/* Step 2: Single Unified Password */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-slate-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  2. Single Unified Password
                </h3>
              </div>
              <span
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  passwordConfigured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {passwordConfigured ? 'Unified Password Active' : 'Not Set Yet'}
              </span>
            </div>

            <p className="mt-2 text-xs text-slate-600">
              Meridian Ledger and Car Business Ledger use the same single access password. Signing in once unlocks both editions without prompting again.
            </p>

            {envManaged ? (
              <p className="mt-2 text-xs text-slate-500">
                Managed via <code className="rounded bg-slate-100 px-1 py-0.5">LEDGER_ACCESS_PASSWORD</code> in Settings → Secrets.
              </p>
            ) : (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={onOpenPasswordSettings}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
                >
                  <KeyRound className="h-3.5 w-3.5 text-slate-600" />
                  <span>Manage Unified Password</span>
                </button>
              </div>
            )}
          </div>

          {/* Step 3: Share Link & Direct Switch */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-teal-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  3. Open or Share Link (Online, Android &amp; iPhone)
                </h3>
              </div>
              <button
                type="button"
                onClick={onOpenCarBusiness}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-teal-800"
              >
                <span>Open Car View</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 shrink-0"
              >
                {copiedUrl ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
            <div className="mt-3 flex items-start gap-2 text-[11px] text-slate-600">
              <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
              <p>
                <strong>Android (Chrome):</strong> Open the link, unlock, and tap <em>Install App</em> or browser menu → <em>Add to Home screen</em>.{' '}
                <strong>iPhone (Safari):</strong> Open the link, tap <em>Share</em> → <em>Add to Home Screen</em>. It installs as a standalone <strong>Car Ledger</strong> app.
              </p>
            </div>
          </div>

          {/* Step 4: Independent Standalone App Package */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <Package className="mt-0.5 h-4 w-4 shrink-0 text-slate-700" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    4. Edit Independently as a Separate App
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Want a completely separate Car Business Ledger workspace you can edit without affecting Meridian Ledger? Export a pre-configured standalone source copy (starts directly in Car Business mode at <code className="rounded bg-slate-100 px-1 py-0.5">/</code>) and import it to GitHub / AI Studio or run it locally.
                  </p>
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadStandaloneZip}
                disabled={exportingStandaloneZip}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {exportingStandaloneZip
                    ? 'Packaging Standalone App...'
                    : 'Download Standalone Car App (.zip)'}
                </span>
              </button>
              <span className="text-[11px] text-slate-500">
                Secrets &amp; passwords excluded · Sync back via <strong>Extract New Data (.json)</strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-100 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
