import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FolderOpen,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type {
  CategoryRow,
  EnrichedTransaction,
  ExchangeRateRow,
  PayeeRow,
} from '../types/ledger';
import {
  ATTACHED_VEHICLE_CSV_NAME,
  ATTACHED_VEHICLE_CSV_URL,
  analyzeCsvForImport,
  evaluateDuplicateForCsvRow,
  type CsvImportAnalysis,
  type ParsedCsvImportRow,
} from '../utils/csvImport';
import {
  formatDateAlpha,
  formatPKRWhole,
  formatUSDWhole,
  getFlowTypeLabel,
} from '../utils/formatters';
import type { CsvImportBatchInput } from '../db/sqliteEngine';

interface CsvImportModalProps {
  open: boolean;
  existingTransactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  exchangeRates: ExchangeRateRow[];
  onClose: () => void;
  onConfirmImport: (batch: CsvImportBatchInput, fileName: string) => Promise<void>;
}

type RowViewFilter = 'all' | 'new_only' | 'duplicates' | 'selected';

export function CsvImportModal({
  open,
  existingTransactions,
  payees,
  categories,
  exchangeRates,
  onClose,
  onConfirmImport,
}: CsvImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [rawCsvInfo, setRawCsvInfo] = useState<{ fileName: string; text: string } | null>(null);
  const [toleranceDays, setToleranceDays] = useState<number>(3);
  const [analysis, setAnalysis] = useState<CsvImportAnalysis | null>(null);
  const [viewFilter, setViewFilter] = useState<RowViewFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const runAnalysis = useCallback(
    (csvText: string, fileName: string, tolDays: number) => {
      try {
        setErrorMsg(null);
        const result = analyzeCsvForImport({
          csvText,
          fileName,
          existingTransactions,
          payees,
          categories,
          exchangeRates,
          toleranceDays: tolDays,
        });
        setAnalysis(result);
      } catch (err) {
        setAnalysis(null);
        setErrorMsg(err instanceof Error ? err.message : 'Unable to parse CSV file.');
      }
    },
    [categories, exchangeRates, existingTransactions, payees]
  );

  const loadAttachedVehicleCsv = useCallback(async () => {
    setLoadingSource(true);
    setErrorMsg(null);
    try {
      const res = await fetch(ATTACHED_VEHICLE_CSV_URL, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Could not load ${ATTACHED_VEHICLE_CSV_NAME} (HTTP ${res.status}).`);
      }
      const text = await res.text();
      setRawCsvInfo({ fileName: ATTACHED_VEHICLE_CSV_NAME, text });
      runAnalysis(text, ATTACHED_VEHICLE_CSV_NAME, toleranceDays);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load the attached vehicle CSV. Please choose a CSV file from your computer.'
      );
    } finally {
      setLoadingSource(false);
    }
  }, [runAnalysis, toleranceDays]);

  useEffect(() => {
    if (!open) return;
    setViewFilter('all');
    setSearchQuery('');
    if (!rawCsvInfo) {
      void loadAttachedVehicleCsv();
    } else {
      runAnalysis(rawCsvInfo.text, rawCsvInfo.fileName, toleranceDays);
    }
    // Intentionally run when modal opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoadingSource(true);
    try {
      const text = await file.text();
      setRawCsvInfo({ fileName: file.name, text });
      runAnalysis(text, file.name, toleranceDays);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read selected CSV file.');
    } finally {
      setLoadingSource(false);
    }
  };

  const handleToleranceChange = (nextTol: number) => {
    const clamped = Math.max(0, Math.min(30, Math.trunc(nextTol)));
    setToleranceDays(clamped);
    if (!analysis) return;
    setAnalysis((prev) => {
      if (!prev) return prev;
      const updatedRows = prev.rows.map((row) => {
        const dup = evaluateDuplicateForCsvRow({
          transDate: row.transDate,
          rawPayee: row.rawPayee,
          assignedPayeeId: row.assignedPayeeId,
          rawCategory: row.rawCategory,
          assignedCategoryId: row.assignedCategoryId,
          assignedFlowType: row.assignedFlowType,
          amountRs: row.amountRs,
          existingTransactions,
          payees,
          toleranceDays: clamped,
        });
        return {
          ...row,
          duplicateSeverity: dup.severity,
          duplicateMatches: dup.matches,
          pooledIncomeHint: dup.pooledIncomeHint,
          selected: dup.severity === 'none',
        };
      });
      return {
        ...prev,
        toleranceDays: clamped,
        rows: updatedRows,
      };
    });
  };

  const toggleRowSelection = (rowIndex: number) => {
    setAnalysis((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((r) =>
          r.rowIndex === rowIndex ? { ...r, selected: !r.selected } : r
        ),
      };
    });
  };

  const handleBulkSelect = (
    mode: 'only_new' | 'include_diff_amount' | 'skip_all_dups' | 'select_all' | 'clear_all'
  ) => {
    setAnalysis((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((r) => {
          if (mode === 'select_all') return { ...r, selected: true };
          if (mode === 'clear_all') return { ...r, selected: false };
          if (mode === 'only_new' || mode === 'skip_all_dups') {
            return { ...r, selected: r.duplicateSeverity === 'none' };
          }
          if (mode === 'include_diff_amount') {
            return { ...r, selected: r.duplicateSeverity !== 'exact_duplicate' };
          }
          return r;
        }),
      };
    });
  };

  const handlePayeeOverride = (rowIndex: number, value: string) => {
    setAnalysis((prev) => {
      if (!prev) return prev;
      const updatedRows = prev.rows.map((row) => {
        if (row.rowIndex !== rowIndex) return row;

        let nextPayeeId = 0;
        let nextNewKey: string | null = null;
        let nextLabel = row.assignedPayeeLabel;

        if (value.startsWith('ID:')) {
          const id = Number(value.slice(3));
          const found = payees.find((p) => p.PayeeID === id);
          if (found) {
            nextPayeeId = found.PayeeID;
            nextNewKey = null;
            nextLabel = found.PayeeName;
          }
        } else if (value.startsWith('NEW_PAYEE:')) {
          const spec = prev.newPayees.find((np) => np.key === value);
          if (spec) {
            nextPayeeId = 0;
            nextNewKey = spec.key;
            nextLabel = spec.payeeName;
          }
        }

        const dup = evaluateDuplicateForCsvRow({
          transDate: row.transDate,
          rawPayee: row.rawPayee,
          assignedPayeeId: nextPayeeId,
          rawCategory: row.rawCategory,
          assignedCategoryId: row.assignedCategoryId,
          assignedFlowType: row.assignedFlowType,
          amountRs: row.amountRs,
          existingTransactions,
          payees,
          toleranceDays: prev.toleranceDays,
        });

        return {
          ...row,
          assignedPayeeId: nextPayeeId,
          assignedNewPayeeKey: nextNewKey,
          assignedPayeeLabel: nextLabel,
          payeeMatchConfidence: 'manual' as const,
          duplicateSeverity: dup.severity,
          duplicateMatches: dup.matches,
          pooledIncomeHint: dup.pooledIncomeHint,
        };
      });

      return { ...prev, rows: updatedRows };
    });
  };

  const handleCategoryOverride = (rowIndex: number, value: string) => {
    setAnalysis((prev) => {
      if (!prev) return prev;
      const updatedRows = prev.rows.map((row) => {
        if (row.rowIndex !== rowIndex) return row;

        let nextCatId = 0;
        let nextNewKey: string | null = null;
        let nextLabel = row.assignedCategoryLabel;
        let nextFlow = row.assignedFlowType;

        if (value.startsWith('ID:')) {
          const id = Number(value.slice(3));
          const found = categories.find((c) => c.CategoryID === id);
          if (found) {
            nextCatId = found.CategoryID;
            nextNewKey = null;
            nextLabel = found.CategoryName;
            nextFlow = found.FlowType;
          }
        } else if (value.startsWith('NEW_CAT:')) {
          const spec = prev.newCategories.find((nc) => nc.key === value);
          if (spec) {
            nextCatId = 0;
            nextNewKey = spec.key;
            nextLabel = spec.categoryName;
            nextFlow = spec.flowType;
          }
        }

        const dup = evaluateDuplicateForCsvRow({
          transDate: row.transDate,
          rawPayee: row.rawPayee,
          assignedPayeeId: row.assignedPayeeId,
          rawCategory: row.rawCategory,
          assignedCategoryId: nextCatId,
          assignedFlowType: nextFlow,
          amountRs: row.amountRs,
          existingTransactions,
          payees,
          toleranceDays: prev.toleranceDays,
        });

        return {
          ...row,
          assignedCategoryId: nextCatId,
          assignedNewCategoryKey: nextNewKey,
          assignedCategoryLabel: nextLabel,
          assignedFlowType: nextFlow,
          categoryMatchConfidence: 'manual' as const,
          duplicateSeverity: dup.severity,
          duplicateMatches: dup.matches,
          pooledIncomeHint: dup.pooledIncomeHint,
        };
      });

      return { ...prev, rows: updatedRows };
    });
  };

  const stats = useMemo(() => {
    if (!analysis) {
      return {
        total: 0,
        newCount: 0,
        exactDupCount: 0,
        rangeMatchCount: 0,
        selectedCount: 0,
        selectedRs: 0,
        selectedUsd: 0,
        neededNewPayeesCount: 0,
        neededNewCategoriesCount: 0,
      };
    }
    let newCount = 0;
    let exactDupCount = 0;
    let rangeMatchCount = 0;
    let selectedCount = 0;
    let selectedRs = 0;
    let selectedUsd = 0;
    const newPayeeKeys = new Set<string>();
    const newCatKeys = new Set<string>();

    for (const r of analysis.rows) {
      if (r.duplicateSeverity === 'none') newCount += 1;
      else if (r.duplicateSeverity === 'exact_duplicate') exactDupCount += 1;
      else rangeMatchCount += 1;

      if (r.selected) {
        selectedCount += 1;
        selectedRs += r.amountRs;
        selectedUsd += r.amountUsd;
        if (r.assignedPayeeId <= 0 && r.assignedNewPayeeKey) {
          newPayeeKeys.add(r.assignedNewPayeeKey);
        }
        if (r.assignedCategoryId <= 0 && r.assignedNewCategoryKey) {
          newCatKeys.add(r.assignedNewCategoryKey);
        }
      }
    }

    return {
      total: analysis.rows.length,
      newCount,
      exactDupCount,
      rangeMatchCount,
      selectedCount,
      selectedRs,
      selectedUsd,
      neededNewPayeesCount: newPayeeKeys.size,
      neededNewCategoriesCount: newCatKeys.size,
    };
  }, [analysis]);

  const filteredRows = useMemo(() => {
    if (!analysis) return [] as ParsedCsvImportRow[];
    const q = searchQuery.trim().toLowerCase();
    return analysis.rows.filter((r) => {
      if (viewFilter === 'new_only' && r.duplicateSeverity !== 'none') return false;
      if (viewFilter === 'duplicates' && r.duplicateSeverity === 'none') return false;
      if (viewFilter === 'selected' && !r.selected) return false;
      if (!q) return true;
      const hay = `${r.transDate} ${r.rawDate} ${r.rawPayee} ${r.assignedPayeeLabel} ${r.rawCategory} ${r.assignedCategoryLabel} ${r.note1} ${r.note2} ${r.amountRs}`.toLowerCase();
      return hay.includes(q);
    });
  }, [analysis, searchQuery, viewFilter]);

  const handleConfirm = async () => {
    if (!analysis || stats.selectedCount === 0 || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const selectedRows = analysis.rows.filter((r) => r.selected);
      const batch: CsvImportBatchInput = {
        newCategories: analysis.newCategories,
        newPayees: analysis.newPayees,
        rows: selectedRows.map((r) => ({
          transDate: r.transDate,
          payeeId: r.assignedPayeeId,
          newPayeeKey: r.assignedNewPayeeKey,
          categoryId: r.assignedCategoryId,
          newCategoryKey: r.assignedNewCategoryKey,
          currency: r.currency,
          amountRs: r.amountRs,
          amountUsd: r.amountUsd,
          note1: r.note1,
          note2: r.note2,
        })),
      };
      await onConfirmImport(batch, analysis.fileName);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import CSV rows.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/55 p-3 sm:p-5 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-import-modal-title"
    >
      <div className="my-4 flex max-h-[92vh] w-full max-w-7xl flex-col rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <FileSpreadsheet className="h-5 w-5 text-teal-700" />
              <h2 id="csv-import-modal-title" className="text-base font-bold text-slate-950">
                Smart CSV Transaction Importer
              </h2>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span>Auto-assigns best-fit payees and categories</span>
              <span aria-hidden="true">·</span>
              <span>Checks duplicates within ±{toleranceDays} days + payee + category</span>
              {analysis && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-semibold text-slate-700">{analysis.fileName}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => void loadAttachedVehicleCsv()}
              disabled={loadingSource || submitting}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50/70 px-3 py-1.5 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSource ? 'animate-spin' : ''}`} />
              <span>Load Attached Vehicle CSV</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loadingSource || submitting}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
              <span>Choose Other CSV...</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Close CSV import dialog"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Summary Metrics & Duplicate Window Controls */}
        {analysis && (
          <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                <div>
                  <span className="text-slate-500">Parsed Rows </span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {stats.total}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Clear (New) </span>
                  <span className="font-mono font-bold text-emerald-700 tabular-nums">
                    {stats.newCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Exact Dup (±{toleranceDays}d + Amt) </span>
                  <span className="font-mono font-bold text-red-700 tabular-nums">
                    {stats.exactDupCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">±{toleranceDays}d Payee+Cat (Diff Amt) </span>
                  <span className="font-mono font-bold text-amber-700 tabular-nums">
                    {stats.rangeMatchCount}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Auto-Create </span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {stats.neededNewPayeesCount} payees · {stats.neededNewCategoriesCount} cats
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Selected Total </span>
                  <span className="font-mono font-bold text-teal-800 tabular-nums">
                    {formatPKRWhole(stats.selectedRs)} · {formatUSDWhole(stats.selectedUsd)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <label htmlFor="csv-dup-tolerance" className="font-medium text-slate-600">
                  Duplicate date window (± days):
                </label>
                <input
                  id="csv-dup-tolerance"
                  type="number"
                  min={0}
                  max={30}
                  value={toleranceDays}
                  onChange={(e) => handleToleranceChange(Number(e.target.value))}
                  className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
                />
              </div>
            </div>

            {/* Filter & Bulk Selection Toolbar */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
                {(
                  [
                    { id: 'all', label: `All (${stats.total})` },
                    { id: 'new_only', label: `New Only (${stats.newCount})` },
                    {
                      id: 'duplicates',
                      label: `Duplicates ±${toleranceDays}d (${stats.exactDupCount + stats.rangeMatchCount})`,
                    },
                    { id: 'selected', label: `Selected (${stats.selectedCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setViewFilter(tab.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      viewFilter === tab.id
                        ? 'bg-white text-slate-950 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter CSV rows..."
                    className="min-h-[32px] w-48 rounded-lg border border-slate-200 bg-white pr-2.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => handleBulkSelect('only_new')}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Skip All ±{toleranceDays}d Matches
                </button>
                {stats.rangeMatchCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleBulkSelect('include_diff_amount')}
                    title="Include rows that share a ±3d date + payee + category but have a different amount (e.g. Token Tax vs Sale Price on same car purchase day)"
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                  >
                    Include Diff-Amount Rows ({stats.rangeMatchCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleBulkSelect('clear_all')}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Clear All
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Error Message */}
        {errorMsg && (
          <div className="mx-6 mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Body Table */}
        <div className="min-h-0 flex-1 overflow-auto px-6 py-3">
          {loadingSource ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Reading CSV and matching against your SQLite payees, categories, and existing transactions...
            </div>
          ) : !analysis ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Select a CSV file or load the attached vehicle CSV to preview and import rows.
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500">
              No CSV rows match the current filter.
            </div>
          ) : (
            <table className="min-w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-300 bg-slate-50 text-slate-700">
                <tr>
                  <th className="w-9 px-2.5 py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label="Toggle all visible rows"
                      checked={
                        filteredRows.length > 0 && filteredRows.every((r) => r.selected)
                      }
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const visibleSet = new Set(filteredRows.map((r) => r.rowIndex));
                        setAnalysis((prev) =>
                          prev
                            ? {
                                ...prev,
                                rows: prev.rows.map((r) =>
                                  visibleSet.has(r.rowIndex) ? { ...r, selected: checked } : r
                                ),
                              }
                            : prev
                        );
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-300 accent-teal-700"
                    />
                  </th>
                  <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Date</th>
                  <th className="px-2.5 py-2.5 font-semibold">Assigned Payee</th>
                  <th className="px-2.5 py-2.5 font-semibold">Assigned Category</th>
                  <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    Amount (Rs / $)
                  </th>
                  <th className="px-2.5 py-2.5 font-semibold">Notes</th>
                  <th className="px-2.5 py-2.5 font-semibold">
                    ±{toleranceDays}d Duplicate Check
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => {
                  const payeeSelectValue =
                    row.assignedPayeeId > 0
                      ? `ID:${row.assignedPayeeId}`
                      : (row.assignedNewPayeeKey ?? '');
                  const catSelectValue =
                    row.assignedCategoryId > 0
                      ? `ID:${row.assignedCategoryId}`
                      : (row.assignedNewCategoryKey ?? '');

                  const isExactDup = row.duplicateSeverity === 'exact_duplicate';
                  const isRangeMatch = row.duplicateSeverity === 'date_payee_category';

                  return (
                    <tr
                      key={row.rowIndex}
                      className={`align-top transition-colors ${
                        isExactDup
                          ? 'bg-red-50/40'
                          : isRangeMatch
                            ? 'bg-amber-50/35'
                            : row.selected
                              ? 'bg-white hover:bg-slate-50/80'
                              : 'bg-slate-50/50 opacity-75'
                      }`}
                    >
                      <td className="px-2.5 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={() => toggleRowSelection(row.rowIndex)}
                          aria-label={`Select row ${row.rowIndex}`}
                          className="mt-1 h-3.5 w-3.5 rounded border-slate-300 accent-teal-700"
                        />
                      </td>

                      {/* Date */}
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatDateAlpha(row.transDate)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                          Row {row.rowIndex} · {row.rawDate}
                        </div>
                      </td>

                      {/* Payee */}
                      <td className="min-w-[220px] px-2.5 py-2.5">
                        <select
                          value={payeeSelectValue}
                          onChange={(e) => handlePayeeOverride(row.rowIndex, e.target.value)}
                          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
                        >
                          {analysis.newPayees.length > 0 && (
                            <optgroup label="Auto-Create Vehicle Payees">
                              {analysis.newPayees.map((np) => (
                                <option key={np.key} value={np.key}>
                                  + Create: {np.payeeName} ({np.subPayee2 || np.type})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Existing Database Payees">
                            {payees.map((p) => (
                              <option key={p.PayeeID} value={`ID:${p.PayeeID}`}>
                                {p.PayeeName}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          CSV: <span className="font-medium text-slate-700">{row.rawPayee}</span>
                          {row.assignedPayeeId <= 0 && (
                            <span className="text-teal-700"> · Will create Vehicle payee</span>
                          )}
                        </div>
                      </td>

                      {/* Category */}
                      <td className="min-w-[195px] px-2.5 py-2.5">
                        <select
                          value={catSelectValue}
                          onChange={(e) => handleCategoryOverride(row.rowIndex, e.target.value)}
                          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
                        >
                          {analysis.newCategories.length > 0 && (
                            <optgroup label="Auto-Create Categories">
                              {analysis.newCategories.map((nc) => (
                                <option key={nc.key} value={nc.key}>
                                  + Create: {nc.categoryName} ({getFlowTypeLabel(nc.flowType)})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Existing Database Categories">
                            {categories.map((c) => (
                              <option key={c.CategoryID} value={`ID:${c.CategoryID}`}>
                                {c.CategoryName} ({getFlowTypeLabel(c.FlowType)})
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          CSV: <span className="font-medium text-slate-700">{row.rawCategory || '—'}</span>
                          {' · '}
                          <span>{getFlowTypeLabel(row.assignedFlowType)}</span>
                        </div>
                      </td>

                      {/* Amount */}
                      <td className="px-2.5 py-2.5 text-right whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900 tabular-nums">
                          {formatPKRWhole(row.amountRs)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                          {row.amountUsd > 0 ? formatUSDWhole(row.amountUsd) : 'No FX rate'}
                        </div>
                        {row.wasNegativeNormalized && (
                          <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                            Abs of {row.rawAmount.toLocaleString('en-US')}
                          </div>
                        )}
                      </td>

                      {/* Notes */}
                      <td className="max-w-[200px] px-2.5 py-2.5 text-slate-700">
                        <div className="truncate font-medium text-slate-800" title={row.note1}>
                          {row.note1 || '—'}
                        </div>
                        {row.note2 && (
                          <div className="mt-0.5 truncate text-[11px] text-slate-500" title={row.note2}>
                            {row.note2}
                          </div>
                        )}
                      </td>

                      {/* Duplicate Check */}
                      <td className="min-w-[260px] px-2.5 py-2.5">
                        {row.duplicateSeverity === 'none' ? (
                          <div className="flex items-center gap-1.5 text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span className="font-medium">Clear (No match within ±{toleranceDays}d)</span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div
                              className={`flex items-center gap-1.5 font-semibold ${
                                isExactDup ? 'text-red-700' : 'text-amber-800'
                              }`}
                            >
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                {isExactDup
                                  ? `Exact Duplicate (${row.duplicateMatches.length})`
                                  : `±${toleranceDays}d Payee+Category Match (${row.duplicateMatches.length})`}
                              </span>
                            </div>
                            {row.duplicateMatches.slice(0, 2).map((m) => (
                              <div
                                key={m.recNo}
                                className="rounded border border-black/10 bg-white/80 px-2 py-1 text-[11px] text-slate-700"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-slate-900">
                                    #{m.recNo} · {formatDateAlpha(m.transDate)}
                                  </span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    {formatPKRWhole(m.amountRs)}
                                  </span>
                                </div>
                                <div className="truncate text-slate-500">
                                  {m.payeeName} · {m.categoryName} · {m.matchReason}
                                  {m.note1 ? ` · ${m.note1}` : ''}
                                </div>
                              </div>
                            ))}
                            {row.duplicateMatches.length > 2 && (
                              <div className="text-[11px] text-slate-500">
                                +{row.duplicateMatches.length - 2} more matching record(s)
                              </div>
                            )}
                          </div>
                        )}
                        {row.pooledIncomeHint && (
                          <div className="mt-1 text-[11px] text-slate-500">
                            {row.pooledIncomeHint}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-6 py-4">
          <div className="text-xs text-slate-600">
            {analysis ? (
              <span>
                Ready to import{' '}
                <strong className="font-mono text-slate-950">{stats.selectedCount}</strong> of{' '}
                <strong className="font-mono text-slate-950">{stats.total}</strong> CSV rows (
                <span className="font-mono font-semibold text-teal-800">
                  {formatPKRWhole(stats.selectedRs)}
                </span>
                {stats.neededNewPayeesCount > 0 || stats.neededNewCategoriesCount > 0
                  ? ` · auto-creating ${stats.neededNewPayeesCount} payee(s) & ${stats.neededNewCategoriesCount} category(ies)`
                  : ''}
                ).
              </span>
            ) : (
              <span>Select a CSV file to review before importing.</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={submitting || !analysis || stats.selectedCount === 0}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>
                {submitting
                  ? 'Importing to SQLite...'
                  : `Import ${stats.selectedCount} Selected Record${stats.selectedCount === 1 ? '' : 's'}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
