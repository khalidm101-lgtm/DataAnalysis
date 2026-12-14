import { useEffect, useMemo, useRef, useState } from 'react';
import type { SqlJsStatic } from 'sql.js';
import {
  CheckCircle2,
  Inbox,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { LedgerSnapshot } from '../types/ledger';
import {
  isValidCarExtractPackage,
  parseCarExtractFile,
  previewCarExtractImport,
  type CarExtractPreviewResult,
  type CarExtractPreviewRow,
  type MeridianCarExtractPackage,
} from '../db/carBusinessSync';
import {
  deleteCarBusinessExtract,
  fetchCarBusinessExtractsFromServer,
  type StoredCarExtractSummary,
} from '../services/appLockAuth';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole } from '../utils/formatters';

interface ImportCarExtractModalProps {
  isOpen: boolean;
  onClose: () => void;
  sql: SqlJsStatic | null;
  mainSnapshot: LedgerSnapshot;
  onApplyImport: (
    selectedRows: CarExtractPreviewRow[],
    pkg: MeridianCarExtractPackage,
    serverExtractId?: string
  ) => Promise<void>;
  onNotice: (type: 'error' | 'success', text: string) => void;
}

export function ImportCarExtractModal({
  isOpen,
  onClose,
  sql,
  mainSnapshot,
  onApplyImport,
  onNotice,
}: ImportCarExtractModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceTab, setSourceTab] = useState<'inbox' | 'file'>('inbox');
  const [serverExtracts, setServerExtracts] = useState<StoredCarExtractSummary[]>([]);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [activeExtractId, setActiveExtractId] = useState<string | undefined>(undefined);
  const [loadedPkg, setLoadedPkg] = useState<MeridianCarExtractPackage | null>(null);
  const [rowsState, setRowsState] = useState<CarExtractPreviewRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadInbox = async () => {
    setLoadingInbox(true);
    setErrorMsg(null);
    try {
      const list = await fetchCarBusinessExtractsFromServer();
      setServerExtracts(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch server inbox.');
    } finally {
      setLoadingInbox(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setLoadedPkg(null);
    setRowsState([]);
    setActiveExtractId(undefined);
    setSourceTab('inbox');
    void loadInbox();
  }, [isOpen]);

  const preview: CarExtractPreviewResult | null = useMemo(() => {
    if (!loadedPkg) return null;
    return previewCarExtractImport(mainSnapshot, loadedPkg);
  }, [loadedPkg, mainSnapshot]);

  useEffect(() => {
    if (preview) {
      setRowsState(preview.rows);
    }
  }, [preview]);

  if (!isOpen) return null;

  const handleOpenInboxExtract = (entry: StoredCarExtractSummary) => {
    setErrorMsg(null);
    if (!isValidCarExtractPackage(entry.payload)) {
      setErrorMsg('This extract payload is malformed and cannot be previewed.');
      return;
    }
    setActiveExtractId(entry.id);
    setLoadedPkg(entry.payload);
  };

  const handleDeleteInboxExtract = async (extractId: string) => {
    setErrorMsg(null);
    try {
      await deleteCarBusinessExtract(extractId);
      setServerExtracts((prev) => prev.filter((e) => e.id !== extractId));
      if (activeExtractId === extractId) {
        setActiveExtractId(undefined);
        setLoadedPkg(null);
        setRowsState([]);
      }
      onNotice('success', 'Removed Car Business extract from inbox.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete extract.');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !sql) return;
    setErrorMsg(null);
    try {
      const pkg = await parseCarExtractFile(sql, file);
      setActiveExtractId(undefined);
      setLoadedPkg(pkg);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to parse the selected extract file.'
      );
    }
  };

  const toggleRow = (index: number) => {
    setRowsState((prev) =>
      prev.map((row) =>
        row.index === index && row.action !== 'skip_duplicate'
          ? { ...row, selected: !row.selected }
          : row
      )
    );
  };

  const selectAllActionable = (selected: boolean) => {
    setRowsState((prev) =>
      prev.map((row) =>
        row.action === 'skip_duplicate' ? row : { ...row, selected }
      )
    );
  };

  const selectedCount = rowsState.filter(
    (r) => r.selected && (r.action === 'insert' || r.action === 'update')
  ).length;

  const handleConfirmImport = async () => {
    if (!loadedPkg || selectedCount === 0) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      await onApplyImport(rowsState, loadedPkg, activeExtractId);
      if (activeExtractId) {
        await loadInbox();
      }
      setLoadedPkg(null);
      setRowsState([]);
      setActiveExtractId(undefined);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import Car Business data.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-car-extract-title"
    >
      <div className="my-6 w-full max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Upload className="h-5 w-5" />
            </div>
            <div>
              <h2 id="import-car-extract-title" className="text-base font-bold text-slate-900">
                Import Car Business Data
              </h2>
              <p className="text-xs text-slate-500">
                Review and merge extracted transactions from the Car Business Ledger into your Main Ledger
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

          {/* Source switcher when not previewing a package */}
          {!loadedPkg && (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                  <button
                    type="button"
                    onClick={() => setSourceTab('inbox')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      sourceTab === 'inbox'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Inbox className="h-3.5 w-3.5" />
                    <span>Online Inbox ({serverExtracts.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSourceTab('file')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      sourceTab === 'file'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Extract (.json / .db)</span>
                  </button>
                </div>

                {sourceTab === 'inbox' && (
                  <button
                    type="button"
                    onClick={() => void loadInbox()}
                    disabled={loadingInbox}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingInbox ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                )}
              </div>

              {sourceTab === 'inbox' ? (
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  {loadingInbox ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500">
                      Checking for submitted Car Business extracts...
                    </div>
                  ) : serverExtracts.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500">
                      No Car Business extracts submitted online yet. Ask your friend to click{' '}
                      <strong>Extract New Data → Send Extract to Main Ledger</strong>, or switch to{' '}
                      <strong>Upload Extract (.json / .db)</strong>.
                    </div>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {serverExtracts.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900 truncate">
                                {entry.label}
                              </span>
                              {entry.importedAt ? (
                                <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                  Imported
                                </span>
                              ) : (
                                <span className="inline-flex rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                                  Pending Import
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {new Date(entry.createdAt).toLocaleString()} ·{' '}
                              {entry.summary.totalCount} total ({entry.summary.newCount} new,{' '}
                              {entry.summary.modifiedCount} edited)
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenInboxExtract(entry)}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800"
                            >
                              <span>Preview &amp; Import</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteInboxExtract(entry.id)}
                              className="inline-flex min-h-[32px] items-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                              title="Delete extract from inbox"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-6 text-center">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,.db,.sqlite,.sqlite3"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <Upload className="mx-auto h-7 w-7 text-teal-700" />
                  <p className="mt-2 text-xs font-semibold text-slate-800">
                    Select a Car Business extract file (.json) or Car Business SQLite (.db)
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    All rows are checked for duplicates before anything is written to your Main Ledger.
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Choose File</span>
                  </button>
                </div>
              )}
            </>
          )}

          {/* Preview & Selection Table */}
          {loadedPkg && preview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">
                    {preview.packageMeta.sourceFileName}
                  </span>
                  <span className="ml-2 text-slate-500">
                    Created {new Date(preview.packageMeta.createdAt).toLocaleString()}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLoadedPkg(null);
                    setRowsState([]);
                    setActiveExtractId(undefined);
                  }}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  Choose another extract
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                  <div className="text-[11px] text-emerald-800">New to Insert</div>
                  <div className="text-base font-bold tabular-nums text-emerald-900">
                    {preview.counts.insertCount}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
                  <div className="text-[11px] text-amber-800">Edits to Update</div>
                  <div className="text-base font-bold tabular-nums text-amber-900">
                    {preview.counts.updateCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[11px] text-slate-600">Already in Ledger</div>
                  <div className="text-base font-bold tabular-nums text-slate-800">
                    {preview.counts.duplicateCount}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">New Payees / Cats</div>
                  <div className="text-base font-bold tabular-nums text-slate-900">
                    {preview.counts.newPayeesCount} / {preview.counts.newCategoriesCount}
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3.5 py-2 text-xs">
                  <span className="font-semibold text-slate-700">
                    Transactions Preview ({selectedCount} selected to import)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => selectAllActionable(true)}
                      className="font-semibold text-teal-700 hover:underline"
                    >
                      Select All Actionable
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => selectAllActionable(false)}
                      className="font-medium text-slate-600 hover:underline"
                    >
                      Deselect All
                    </button>
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {rowsState.map((row) => (
                    <label
                      key={row.index}
                      className={`flex items-start gap-3 px-3.5 py-2.5 text-xs ${
                        row.action === 'skip_duplicate'
                          ? 'bg-slate-50/60 opacity-65'
                          : 'cursor-pointer hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={row.selected}
                        disabled={row.action === 'skip_duplicate'}
                        onChange={() => toggleRow(row.index)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              row.action === 'insert'
                                ? 'bg-emerald-100 text-emerald-800'
                                : row.action === 'update'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {row.action === 'insert'
                              ? 'New'
                              : row.action === 'update'
                                ? `Update #${row.matchedMainRecNo}`
                                : 'Duplicate'}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {row.item.PayeeName || 'Unassigned'}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-700">
                            {row.item.CategoryName || 'Uncategorized'}
                          </span>
                          {row.willCreatePayee && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                              + New Payee
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {formatDateAlpha(row.item.TransDate)}
                          {row.item.Note1 ? ` · ${row.item.Note1}` : ''}
                          {' · '}
                          <span className="italic">{row.reason}</span>
                        </div>
                      </div>
                      <div className="text-right font-mono text-xs font-semibold tabular-nums text-slate-900 shrink-0">
                        {row.item.RsDollar === '$'
                          ? formatUSDWhole(row.item.AmountInDollar)
                          : formatPKRWhole(row.item.Amount)}
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmImport()}
                  disabled={importing || selectedCount === 0}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {importing
                      ? 'Importing...'
                      : `Import ${selectedCount} Selected Record${selectedCount === 1 ? '' : 's'}`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
