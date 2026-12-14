import { useEffect, useMemo, useState } from 'react';
import type { Database } from 'sql.js';
import {
  CheckCircle2,
  CloudUpload,
  Download,
  FileDown,
  Send,
  X,
} from 'lucide-react';
import {
  buildCarBusinessExtractPackage,
  inspectCarBusinessChanges,
  type CarBusinessChangeSummary,
} from '../db/carBusinessSync';
import { submitCarBusinessExtractToServer } from '../services/appLockAuth';
import {
  formatDateAlpha,
  formatPKRWhole,
  formatUSDWhole,
  getTodayISO,
} from '../utils/formatters';

interface CarBusinessExtractModalProps {
  isOpen: boolean;
  onClose: () => void;
  db: Database | null;
  fileName: string;
  onMarkExtracted: (recNos?: number[]) => Promise<void>;
  onExportCarDb: () => void;
  onNotice: (type: 'error' | 'success', text: string) => void;
}

export function CarBusinessExtractModal({
  isOpen,
  onClose,
  db,
  fileName,
  onMarkExtracted,
  onExportCarDb,
  onNotice,
}: CarBusinessExtractModalProps) {
  const [mode, setMode] = useState<'new_and_modified' | 'all'>('new_and_modified');
  const [label, setLabel] = useState(() => `Car Update ${getTodayISO()}`);
  const [markAsExtracted, setMarkAsExtracted] = useState(true);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sentResult, setSentResult] = useState<string | null>(null);

  const summary: CarBusinessChangeSummary | null = useMemo(() => {
    if (!isOpen || !db) return null;
    try {
      return inspectCarBusinessChanges(db);
    } catch {
      return null;
    }
  }, [isOpen, db]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setSentResult(null);
    setLabel(`Car Update ${getTodayISO()}`);
    if (summary && summary.newCount + summary.modifiedCount === 0 && summary.totalCount > 0) {
      setMode('all');
    } else {
      setMode('new_and_modified');
    }
    setMarkAsExtracted(true);
  }, [isOpen, summary?.newCount, summary?.modifiedCount, summary?.totalCount]);

  if (!isOpen) return null;

  const displayedItems = summary
    ? mode === 'new_and_modified'
      ? summary.items.filter((i) => i.status === 'new' || i.status === 'modified')
      : summary.items
    : [];

  const handleSendOnline = async () => {
    if (!db) return;
    setErrorMsg(null);
    setSentResult(null);
    const pkg = buildCarBusinessExtractPackage(db, mode, fileName);
    if (pkg.transactions.length === 0) {
      setErrorMsg('No transactions match the selected extract mode.');
      return;
    }

    setSending(true);
    try {
      const cleanLabel = label.trim() || `Car Update ${getTodayISO()}`;
      await submitCarBusinessExtractToServer(
        cleanLabel,
        pkg as unknown as Record<string, unknown>
      );
      if (markAsExtracted) {
        await onMarkExtracted(pkg.transactions.map((t) => t.sourceRecNo));
      }
      setSentResult(
        `Sent ${pkg.transactions.length} Car Business transaction${pkg.transactions.length === 1 ? '' : 's'} directly to the main Meridian Ledger inbox.`
      );
      onNotice(
        'success',
        `Sent ${pkg.transactions.length} Car Business transaction${pkg.transactions.length === 1 ? '' : 's'} to Main Ledger.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to send extract to main ledger.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleDownloadJson = async () => {
    if (!db) return;
    setErrorMsg(null);
    setSentResult(null);
    const pkg = buildCarBusinessExtractPackage(db, mode, fileName);
    if (pkg.transactions.length === 0) {
      setErrorMsg('No transactions match the selected extract mode.');
      return;
    }

    const jsonText = JSON.stringify(pkg, null, 2);
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const outName = `car_business_extract_${getTodayISO()}.json`;
    const link = document.createElement('a');
    link.href = url;
    link.download = outName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    if (markAsExtracted) {
      await onMarkExtracted(pkg.transactions.map((t) => t.sourceRecNo));
    }

    setSentResult(
      `Downloaded "${outName}" (${pkg.transactions.length} transactions). Share this file so it can be imported into the main Meridian Ledger.`
    );
    onNotice('success', `Extracted ${pkg.transactions.length} transactions to "${outName}".`);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="car-extract-modal-title"
    >
      <div className="my-6 w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <FileDown className="h-5 w-5" />
            </div>
            <div>
              <h2 id="car-extract-modal-title" className="text-base font-bold text-slate-900">
                Extract Data for Main Meridian Ledger
              </h2>
              <p className="text-xs text-slate-500">
                Send newly added or edited Car Business entries online or download an extract file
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

        <div className="space-y-4 p-6">
          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
              {errorMsg}
            </div>
          )}
          {sentResult && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{sentResult}</span>
            </div>
          )}

          {/* Change Summary */}
          {summary && (
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5">
                <div className="text-[11px] font-medium text-emerald-800">New Entries</div>
                <div className="text-lg font-bold tabular-nums text-emerald-900">
                  {summary.newCount}
                </div>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5">
                <div className="text-[11px] font-medium text-amber-800">Edited Entries</div>
                <div className="text-lg font-bold tabular-nums text-amber-900">
                  {summary.modifiedCount}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                <div className="text-[11px] font-medium text-slate-600">Already Synced</div>
                <div className="text-lg font-bold tabular-nums text-slate-900">
                  {summary.unchangedCount}
                </div>
              </div>
            </div>
          )}

          {/* Mode & Label */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Records to Extract
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setMode('new_and_modified')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'new_and_modified'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  New &amp; Edited ({(summary?.newCount ?? 0) + (summary?.modifiedCount ?? 0)})
                </button>
                <button
                  type="button"
                  onClick={() => setMode('all')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Car Data ({summary?.totalCount ?? 0})
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="car-extract-label"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Extract Label
              </label>
              <input
                id="car-extract-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Week 2 Car Updates"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Preview list */}
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700">
              <span>Included Transactions ({displayedItems.length})</span>
              {summary?.meta.lastExtractedAt && (
                <span className="font-normal text-[11px] text-slate-500">
                  Last extracted: {new Date(summary.meta.lastExtractedAt).toLocaleString()}
                </span>
              )}
            </div>
            {displayedItems.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                No new or modified Car Business transactions since the last baseline. Add or edit transactions first, or switch to &ldquo;All Car Data&rdquo;.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                {displayedItems.slice(0, 100).map((item) => (
                  <div
                    key={item.tx.RecNo}
                    className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            item.status === 'new'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.status === 'modified'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {item.status === 'modified' ? 'Edited' : item.status}
                        </span>
                        <span className="font-medium text-slate-900 truncate">
                          {item.payeeName}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600 truncate">{item.categoryName}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                        {formatDateAlpha(item.tx.TransDate)}
                        {item.tx.Note1 ? ` · ${item.tx.Note1}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs font-semibold tabular-nums text-slate-900 shrink-0">
                      {item.tx.RsDollar === '$'
                        ? formatUSDWhole(item.tx.AmountInDollar)
                        : formatPKRWhole(item.tx.Amount)}
                    </div>
                  </div>
                ))}
                {displayedItems.length > 100 && (
                  <div className="bg-slate-50 px-3.5 py-2 text-center text-[11px] text-slate-500">
                    Showing first 100 of {displayedItems.length} transactions
                  </div>
                )}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={markAsExtracted}
              onChange={(e) => setMarkAsExtracted(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              Mark included records as extracted so the next &ldquo;Extract New Data&rdquo; only pulls newer updates
            </span>
          </label>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSendOnline}
                disabled={sending || displayedItems.length === 0}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                <span>
                  {sending ? 'Sending...' : 'Send Extract to Main Ledger'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void handleDownloadJson()}
                disabled={displayedItems.length === 0}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5 text-teal-700" />
                <span>Download Extract (.json)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onExportCarDb}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
              title="Download full Car Business SQLite (.db) backup"
            >
              <CloudUpload className="h-3.5 w-3.5 text-slate-500" />
              <span>Export Car .db</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
