import { useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, CheckCircle2, Copy, Filter, Pencil, Repeat, Trash2, X } from 'lucide-react';
import type { EnrichedTransaction } from '../types/ledger';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole } from '../utils/formatters';
import { getNote2PlainTextSummary } from '../utils/note2Media';

interface RepeatPayeeRecordsModalProps {
  summary: {
    payeeId: number;
    payeeName: string;
    categoryId: number;
    categoryName: string;
    createdRecNos: number[];
  } | null;
  allTransactions: EnrichedTransaction[];
  onFilterLedgerToMatch: (payeeId: number, categoryId: number) => void;
  onEditRecord?: (tx: EnrichedTransaction) => void;
  onDuplicateRecord?: (tx: EnrichedTransaction) => void;
  onRepeatRecord?: (tx: EnrichedTransaction) => void;
  onDeleteRecord: (tx: EnrichedTransaction) => void | Promise<void>;
  onClose: () => void;
}

type ViewScope = 'all' | 'created' | 'existing';
type SortOrder = 'desc' | 'asc';

export function RepeatPayeeRecordsModal({
  summary,
  allTransactions,
  onFilterLedgerToMatch,
  onEditRecord,
  onDuplicateRecord,
  onRepeatRecord,
  onDeleteRecord,
  onClose,
}: RepeatPayeeRecordsModalProps) {
  const [scope, setScope] = useState<ViewScope>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [confirmDeleteRecNo, setConfirmDeleteRecNo] = useState<number | null>(null);
  const [deletingRecNo, setDeletingRecNo] = useState<number | null>(null);

  useEffect(() => {
    if (!summary) return;
    setScope('all');
    setSortOrder('desc');
    setConfirmDeleteRecNo(null);
    setDeletingRecNo(null);
  }, [summary]);

  useEffect(() => {
    if (!summary) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [summary, onClose]);

  const createdSet = useMemo(
    () => new Set<number>(summary?.createdRecNos ?? []),
    [summary]
  );

  const matchingTransactions = useMemo(() => {
    if (!summary) return [];
    return allTransactions.filter(
      (tx) => tx.PayeeName === summary.payeeId && tx.Category === summary.categoryId
    );
  }, [allTransactions, summary]);

  const stats = useMemo(() => {
    let createdCount = 0;
    let createdPkr = 0;
    let createdUsd = 0;
    let existingCount = 0;
    let existingPkr = 0;
    let existingUsd = 0;

    for (const tx of matchingTransactions) {
      if (createdSet.has(tx.RecNo)) {
        createdCount += 1;
        createdPkr += tx.Amount;
        createdUsd += tx.AmountInDollar;
      } else {
        existingCount += 1;
        existingPkr += tx.Amount;
        existingUsd += tx.AmountInDollar;
      }
    }

    return {
      createdCount,
      createdPkr,
      createdUsd,
      existingCount,
      existingPkr,
      existingUsd,
      totalCount: matchingTransactions.length,
      totalPkr: createdPkr + existingPkr,
      totalUsd: createdUsd + existingUsd,
    };
  }, [matchingTransactions, createdSet]);

  const visibleRows = useMemo(() => {
    const filtered = matchingTransactions.filter((tx) => {
      const isCreated = createdSet.has(tx.RecNo);
      if (scope === 'created') return isCreated;
      if (scope === 'existing') return !isCreated;
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (a.TransDate !== b.TransDate) {
        return sortOrder === 'desc'
          ? b.TransDate.localeCompare(a.TransDate)
          : a.TransDate.localeCompare(b.TransDate);
      }
      return sortOrder === 'desc' ? b.RecNo - a.RecNo : a.RecNo - b.RecNo;
    });
  }, [matchingTransactions, createdSet, scope, sortOrder]);

  const displayPayeeName = matchingTransactions[0]?.resolvedPayeeName ?? summary?.payeeName ?? '';
  const displayCategoryName =
    matchingTransactions[0]?.resolvedCategoryName ?? summary?.categoryName ?? '';

  if (!summary) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/45 p-3 sm:p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="repeat-payee-records-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-4 flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <h3
              id="repeat-payee-records-title"
              className="flex items-center gap-2 text-base font-semibold text-slate-900"
            >
              <Repeat className="h-4 w-4 shrink-0 text-teal-700" />
              <span className="truncate">
                Saved &amp; Existing Records — {displayPayeeName}
                {displayCategoryName ? ` · ${displayCategoryName}` : ''}
              </span>
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-emerald-700 tabular-nums">
                {stats.createdCount} newly created &amp; saved
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {stats.existingCount} existing record{stats.existingCount === 1 ? '' : 's'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700 tabular-nums">
                {stats.totalCount} total matching payee &amp; category
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close payee records list"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Totals Strip */}
        <div className="grid grid-cols-1 divide-y divide-slate-200 border-b border-slate-200 bg-slate-50/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-4 py-2">
            <div className="text-[11px] font-semibold text-emerald-800">
              Newly Created ({stats.createdCount})
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              <span>{formatPKRWhole(stats.createdPkr)}</span>
              <span className="text-xs font-medium text-slate-500">
                {formatUSDWhole(stats.createdUsd)}
              </span>
            </div>
          </div>

          <div className="px-4 py-2">
            <div className="text-[11px] font-semibold text-slate-600">
              Existing Records ({stats.existingCount})
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              <span>{formatPKRWhole(stats.existingPkr)}</span>
              <span className="text-xs font-medium text-slate-500">
                {formatUSDWhole(stats.existingUsd)}
              </span>
            </div>
          </div>

          <div className="px-4 py-2">
            <div className="text-[11px] font-semibold text-teal-800">
              Combined Matching Total ({stats.totalCount})
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              <span>{formatPKRWhole(stats.totalPkr)}</span>
              <span className="text-xs font-medium text-slate-500">
                {formatUSDWhole(stats.totalUsd)}
              </span>
            </div>
          </div>
        </div>

        {/* Filter & Sort Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-2.5">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'all', label: `All Records (${stats.totalCount})` },
                { id: 'created', label: `Newly Created (${stats.createdCount})` },
                { id: 'existing', label: `Existing (${stats.existingCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScope(tab.id)}
                className={`min-h-[30px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  scope === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <ArrowDownUp className="h-3.5 w-3.5 text-slate-500" />
            <span>{sortOrder === 'desc' ? 'Date: Newest First' : 'Date: Oldest First'}</span>
          </button>
        </div>

        {/* Consolidated Single-Page Table of Records */}
        <div className="flex-1 overflow-y-auto overflow-x-auto sm:overflow-x-hidden">
          {visibleRows.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              No matching records for {displayPayeeName}
              {displayCategoryName ? ` (${displayCategoryName})` : ''}.
            </div>
          ) : (
            <table className="w-full min-w-[580px] table-fixed border-collapse text-left text-[11px] sm:min-w-0">
              <thead className="sticky top-0 z-10 border-b border-slate-300 bg-slate-50 text-[11px] font-semibold text-slate-700">
                <tr>
                  <th className="w-[46px] px-2 py-2 whitespace-nowrap">Rec</th>
                  <th className="w-[60px] px-1.5 py-2 whitespace-nowrap">Status</th>
                  <th className="w-[90px] px-1.5 py-2 whitespace-nowrap">Date</th>
                  <th className="w-[13%] px-1.5 py-2">Category</th>
                  <th className="w-[78px] px-1.5 py-2 text-right whitespace-nowrap">PKR</th>
                  <th className="w-[56px] px-1.5 py-2 text-right whitespace-nowrap">USD</th>
                  <th className="px-1.5 py-2">Notes</th>
                  <th className="w-[156px] px-2 py-2 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {visibleRows.map((tx) => {
                  const isCreated = createdSet.has(tx.RecNo);
                  const note2Text = getNote2PlainTextSummary(tx.Note2);
                  const combinedNotes = [tx.Note1, note2Text].filter(Boolean).join(' · ');

                  return (
                    <tr
                      key={tx.RecNo}
                      className={
                        isCreated
                          ? 'bg-emerald-50/55 transition-colors hover:bg-emerald-50'
                          : 'bg-white transition-colors hover:bg-slate-50'
                      }
                    >
                      <td className="px-2 py-2 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        #{tx.RecNo}
                      </td>
                      <td className="px-1.5 py-2 whitespace-nowrap">
                        {isCreated ? (
                          <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>New</span>
                          </span>
                        ) : (
                          <span className="font-medium text-slate-500">Exist.</span>
                        )}
                      </td>
                      <td className="px-1.5 py-2 font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatDateAlpha(tx.TransDate)}
                      </td>
                      <td
                        className="truncate px-1.5 py-2 text-slate-700"
                        title={tx.resolvedCategoryName}
                      >
                        {tx.resolvedCategoryName}
                      </td>
                      <td className="px-1.5 py-2 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatPKRWhole(tx.Amount)}
                      </td>
                      <td className="px-1.5 py-2 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {formatUSDWhole(tx.AmountInDollar)}
                      </td>
                      <td className="truncate px-1.5 py-2 text-slate-500" title={combinedNotes || undefined}>
                        {combinedNotes || '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap">
                        {confirmDeleteRecNo === tx.RecNo ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              disabled={deletingRecNo === tx.RecNo}
                              onClick={async () => {
                                setDeletingRecNo(tx.RecNo);
                                try {
                                  await onDeleteRecord(tx);
                                  setConfirmDeleteRecNo(null);
                                } finally {
                                  setDeletingRecNo(null);
                                }
                              }}
                              className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                            >
                              {deletingRecNo === tx.RecNo ? '...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingRecNo === tx.RecNo}
                              onClick={() => setConfirmDeleteRecNo(null)}
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-50"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1">
                            {onDuplicateRecord && (
                              <button
                                type="button"
                                onClick={() => onDuplicateRecord(tx)}
                                title={`Copy / Duplicate record #${tx.RecNo}`}
                                aria-label={`Copy / Duplicate record #${tx.RecNo}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100"
                              >
                                <Copy className="h-3.5 w-3.5 text-teal-700" />
                              </button>
                            )}
                            {onRepeatRecord && (
                              <button
                                type="button"
                                onClick={() => onRepeatRecord(tx)}
                                title={`Repeat Weekly / Monthly from record #${tx.RecNo}`}
                                aria-label={`Repeat Weekly / Monthly from record #${tx.RecNo}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100"
                              >
                                <Repeat className="h-3.5 w-3.5 text-teal-700" />
                              </button>
                            )}
                            {onEditRecord && (
                              <button
                                type="button"
                                onClick={() => onEditRecord(tx)}
                                title={`Edit record #${tx.RecNo}`}
                                aria-label={`Edit record #${tx.RecNo}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRecNo(tx.RecNo)}
                              aria-label={`Delete record #${tx.RecNo}`}
                              title={`Delete record #${tx.RecNo}`}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 bg-white px-2 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-red-600"
                            >
                              <Trash2 className="h-3 w-3 shrink-0" />
                              <span>Delete</span>
                            </button>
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

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <span className="text-xs text-slate-500">
            Showing matching Payee &amp; Category records saved in tblData20252026.
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onFilterLedgerToMatch(summary.payeeId, summary.categoryId);
                onClose();
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Filter className="h-3.5 w-3.5 text-teal-700" />
              <span>Filter Ledger to Payee &amp; Category</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-lg bg-teal-700 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
