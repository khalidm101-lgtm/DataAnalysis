import { useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, Calendar, Copy, FileSpreadsheet, Filter, Pencil, Repeat, Trash2, X } from 'lucide-react';
import type { CategoryFlowType, CategoryRow, DisplayCurrency, EnrichedTransaction } from '../types/ledger';
import { downloadCsv, sanitizeCsvSlug } from '../utils/csvExport';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole, getFlowTypeLabel, getTodayISO } from '../utils/formatters';
import { getNote2PlainTextSummary } from '../utils/note2Media';
import {
  CAR_CATEGORY_NAMES,
  CAR_MAINTENANCE_SUBCATEGORY_SPECS,
  getCarMaintenanceSubcategoryKey,
  isCarMaintenanceCategory,
} from '../utils/vehicleUtils';

export interface CategoryMonthSelection {
  categoryId: number;
  categoryIds?: number[];
  categoryName: string;
  subCategory1?: string;
  flowType: CategoryFlowType;
  flowTypes?: CategoryFlowType[];
  month: string; // 'YYYY-MM' or 'all'
  startDate?: string;
  endDate?: string;
  periodLabelOverride?: string;
  payeeId?: number;
  payeeName?: string;
  payeeGroupFilter?: {
    by: 'type' | 'sub1' | 'sub2';
    key: string;
  };
  netCashSignedTotals?: boolean;
  recNos?: number[];
  showMaintenanceSubcategoryAssign?: boolean;
}

interface CategoryMonthEntriesModalProps {
  selection: CategoryMonthSelection | null;
  transactions: EnrichedTransaction[];
  categories?: CategoryRow[];
  displayCurrency: DisplayCurrency;
  monthLabel: string;
  onInlineUpdateFK?: (recNo: number, column: 'PayeeName' | 'Category', fkId: number) => void;
  onEditRecord?: (tx: EnrichedTransaction) => void;
  onDuplicateRecord?: (tx: EnrichedTransaction) => void;
  onRepeatRecord?: (tx: EnrichedTransaction) => void;
  onDeleteRecord?: (tx: EnrichedTransaction) => void | Promise<void>;
  onFilterLedger?: (categoryId: number, month: string) => void;
  onClose: () => void;
}

type SortField = 'date' | 'amount';
type SortOrder = 'desc' | 'asc';

function getTxMaintSubInfo(tx: EnrichedTransaction) {
  const catName = tx.resolvedCategoryName || `Category #${tx.Category}`;
  const normCat = catName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const matchedSubKey = getCarMaintenanceSubcategoryKey({
    CategoryName: catName,
    SubCategory1: tx.resolvedSubCategory1,
    SubCategory2: '',
  });
  if (matchedSubKey) {
    const spec = CAR_MAINTENANCE_SUBCATEGORY_SPECS.find((s) => s.key === matchedSubKey);
    const orderIdx = [
      'repairs',
      'tires',
      'tracker',
      'battery',
      'oil_change',
      'general_service',
    ].indexOf(matchedSubKey);
    return {
      key: matchedSubKey,
      label: spec ? spec.shortLabel : matchedSubKey,
      order: orderIdx >= 0 ? orderIdx : 6,
    };
  }
  if (
    normCat === 'car maintenance' ||
    normCat === 'card maintenance' ||
    normCat === 'car - maintenance'
  ) {
    return { key: 'general', label: 'Unassigned Subcat', order: 90 };
  }
  const stripped = catName.replace(/^(car|card)\s*[-–:]?\s*maintenance\s*[-–:]\s*/i, '').trim();
  return { key: `custom_${tx.Category}`, label: stripped || catName, order: 50 };
}

export function CategoryMonthEntriesModal({
  selection,
  transactions,
  categories = [],
  displayCurrency,
  monthLabel,
  onInlineUpdateFK,
  onEditRecord,
  onDuplicateRecord,
  onRepeatRecord,
  onDeleteRecord,
  onFilterLedger,
  onClose,
}: CategoryMonthEntriesModalProps) {
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [activeMaintSubKey, setActiveMaintSubKey] = useState<string>('all');
  const [confirmDeleteRecNo, setConfirmDeleteRecNo] = useState<number | null>(null);
  const [deletingRecNo, setDeletingRecNo] = useState<number | null>(null);

  useEffect(() => {
    if (!selection) return;
    setSortField('date');
    setSortOrder('desc');
    setActiveMaintSubKey('all');
    setConfirmDeleteRecNo(null);
    setDeletingRecNo(null);
  }, [selection]);

  useEffect(() => {
    if (!selection) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selection, onClose]);

  const matchingEntries = useMemo(() => {
    if (!selection) return [];
    const allowedRecNos =
      selection.recNos && selection.recNos.length > 0 ? new Set(selection.recNos) : null;
    const allowedIds =
      selection.categoryIds && selection.categoryIds.length > 0
        ? new Set(selection.categoryIds)
        : null;
    const allowedFlows =
      selection.flowTypes && selection.flowTypes.length > 0
        ? new Set(selection.flowTypes)
        : null;
    return transactions.filter((tx) => {
      if (allowedRecNos) {
        if (!allowedRecNos.has(tx.RecNo)) return false;
      } else if (allowedIds) {
        if (!allowedIds.has(tx.Category)) return false;
      } else if (selection.categoryId > 0 && tx.Category !== selection.categoryId) {
        return false;
      }
      if (allowedFlows && !allowedFlows.has(tx.flowType)) {
        return false;
      }
      if (selection.payeeId !== undefined && tx.PayeeName !== selection.payeeId) {
        return false;
      }
      if (selection.payeeGroupFilter) {
        const raw =
          selection.payeeGroupFilter.by === 'type'
            ? tx.resolvedPayeeType.trim()
            : selection.payeeGroupFilter.by === 'sub1'
              ? tx.resolvedPayeeSub1.trim()
              : tx.resolvedPayeeSub2.trim();
        const key = raw || '__unassigned__';
        if (key !== selection.payeeGroupFilter.key) return false;
      }
      if (selection.month !== 'all' && tx.TransDate.slice(0, 7) !== selection.month) {
        return false;
      }
      if (selection.startDate && tx.TransDate < selection.startDate) {
        return false;
      }
      if (selection.endDate && tx.TransDate > selection.endDate) {
        return false;
      }
      return true;
    });
  }, [transactions, selection]);

  const sortedEntries = useMemo(() => {
    return [...matchingEntries].sort((a, b) => {
      if (sortField === 'amount') {
        const av = Math.abs(displayCurrency === 'PKR' ? a.Amount : a.AmountInDollar);
        const bv = Math.abs(displayCurrency === 'PKR' ? b.Amount : b.AmountInDollar);
        if (av !== bv) {
          return sortOrder === 'desc' ? bv - av : av - bv;
        }
      }
      if (a.TransDate !== b.TransDate) {
        return sortOrder === 'desc'
          ? b.TransDate.localeCompare(a.TransDate)
          : a.TransDate.localeCompare(b.TransDate);
      }
      return sortOrder === 'desc' ? b.RecNo - a.RecNo : a.RecNo - b.RecNo;
    });
  }, [matchingEntries, sortField, sortOrder, displayCurrency]);

  const maintBreakdown = useMemo(() => {
    if (!selection?.showMaintenanceSubcategoryAssign) return [];
    const bucketMap = new Map<
      string,
      { key: string; label: string; order: number; count: number; pkr: number; usd: number }
    >();
    const coreKeys: Array<{ key: string; label: string; order: number }> = [
      { key: 'repairs', label: 'Repairs', order: 0 },
      { key: 'tires', label: 'Tires', order: 1 },
      { key: 'tracker', label: 'Tracker', order: 2 },
      { key: 'battery', label: 'Battery', order: 3 },
    ];
    for (const c of coreKeys) {
      bucketMap.set(c.key, { ...c, count: 0, pkr: 0, usd: 0 });
    }
    for (const tx of matchingEntries) {
      const info = getTxMaintSubInfo(tx);
      let b = bucketMap.get(info.key);
      if (!b) {
        b = { ...info, count: 0, pkr: 0, usd: 0 };
        bucketMap.set(info.key, b);
      }
      b.count += 1;
      b.pkr += Math.abs(tx.Amount);
      b.usd += Math.abs(tx.AmountInDollar);
    }
    return Array.from(bucketMap.values()).sort(
      (a, b) => a.order - b.order || b.pkr - a.pkr || a.label.localeCompare(b.label)
    );
  }, [selection?.showMaintenanceSubcategoryAssign, matchingEntries]);

  const displayedEntries = useMemo(() => {
    if (!selection?.showMaintenanceSubcategoryAssign || activeMaintSubKey === 'all') {
      return sortedEntries;
    }
    return sortedEntries.filter((tx) => getTxMaintSubInfo(tx).key === activeMaintSubKey);
  }, [selection?.showMaintenanceSubcategoryAssign, activeMaintSubKey, sortedEntries]);

  const totals = useMemo(() => {
    let totalPkr = 0;
    let totalUsd = 0;
    const isSignedNet = Boolean(selection?.netCashSignedTotals);
    for (const tx of displayedEntries) {
      const pkr = Math.abs(tx.Amount);
      const usd = Math.abs(tx.AmountInDollar);
      if (isSignedNet) {
        const catNorm = (tx.resolvedCategoryName || '').toLowerCase();
        const isOutflow =
          tx.flowType === 'expense' ||
          catNorm.includes('maintenance') ||
          catNorm.includes('expense') ||
          getCarMaintenanceSubcategoryKey({
            CategoryName: tx.resolvedCategoryName,
            SubCategory1: tx.resolvedSubCategory1,
            SubCategory2: '',
          }) !== null ||
          (tx.flowType !== 'income' && (tx.Amount < 0 || tx.AmountInDollar < 0));
        const sign = isOutflow ? -1 : 1;
        totalPkr += sign * pkr;
        totalUsd += sign * usd;
      } else {
        totalPkr += pkr;
        totalUsd += usd;
      }
    }
    return { totalPkr, totalUsd };
  }, [displayedEntries, selection?.netCashSignedTotals]);

  const maintAssignOptions = useMemo(() => {
    if (!selection?.showMaintenanceSubcategoryAssign || !onInlineUpdateFK || categories.length === 0) {
      return [];
    }
    const maintParent = categories.find(
      (c) =>
        c.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase() ===
        CAR_CATEGORY_NAMES.maintenance.toLowerCase()
    );
    const parentId = maintParent?.CategoryID ?? 0;
    const opts: Array<{ categoryId: number; label: string; isSub: boolean }> = [];
    const usedIds = new Set<number>();
    for (const spec of CAR_MAINTENANCE_SUBCATEGORY_SPECS) {
      const found = categories.find(
        (c) => c.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase() === spec.name.toLowerCase()
      );
      if (found && !usedIds.has(found.CategoryID)) {
        usedIds.add(found.CategoryID);
        opts.push({ categoryId: found.CategoryID, label: spec.shortLabel, isSub: true });
      }
    }
    for (const c of categories) {
      if (!usedIds.has(c.CategoryID) && isCarMaintenanceCategory(c, parentId)) {
        const subKey = getCarMaintenanceSubcategoryKey(c);
        if (subKey || (parentId > 0 && c.ParentID === parentId)) {
          usedIds.add(c.CategoryID);
          opts.push({ categoryId: c.CategoryID, label: c.CategoryName, isSub: true });
        }
      }
    }
    if (maintParent && !usedIds.has(maintParent.CategoryID)) {
      usedIds.add(maintParent.CategoryID);
      opts.push({
        categoryId: maintParent.CategoryID,
        label: 'Car Maintenance (Unassigned)',
        isSub: false,
      });
    }
    return opts;
  }, [selection?.showMaintenanceSubcategoryAssign, onInlineUpdateFK, categories]);

  const unassignedMaintCount = useMemo(() => {
    if (maintAssignOptions.length === 0) return 0;
    return matchingEntries.filter((tx) => {
      const cNorm = tx.resolvedCategoryName.replace(/\s+/g, ' ').trim().toLowerCase();
      return (
        (cNorm === CAR_CATEGORY_NAMES.maintenance.toLowerCase() ||
          cNorm === 'car - maintenance') &&
        getCarMaintenanceSubcategoryKey({
          CategoryName: tx.resolvedCategoryName,
          SubCategory1: tx.resolvedSubCategory1,
          SubCategory2: '',
        }) === null
      );
    }).length;
  }, [matchingEntries, maintAssignOptions.length]);

  if (!selection) return null;

  const effectivePeriodLabel = selection.periodLabelOverride || monthLabel;
  const hasActions = Boolean(
    onEditRecord || onDuplicateRecord || onRepeatRecord || onDeleteRecord
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/45 p-3 sm:p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="category-month-entries-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-4 flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <h3
              id="category-month-entries-title"
              className="flex items-center gap-2 text-base font-semibold text-slate-900"
            >
              <Calendar className="h-4 w-4 shrink-0 text-teal-700" />
              <span className="truncate">
                {selection.categoryName} · {effectivePeriodLabel}
              </span>
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-slate-700 tabular-nums">
                {displayedEntries.length} entr{displayedEntries.length === 1 ? 'y' : 'ies'} in{' '}
                {effectivePeriodLabel}
              </span>
              {selection.subCategory1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{selection.subCategory1}</span>
                </>
              )}
              {unassignedMaintCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-amber-800 tabular-nums">
                    {unassignedMaintCount} without subcategory
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close category month entries"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Totals Strip */}
        <div className="grid grid-cols-1 divide-y divide-slate-200 border-b border-slate-200 bg-slate-50/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-4 py-2">
            <div className="text-[11px] font-semibold text-slate-600">Period</div>
            <div className="mt-0.5 text-sm font-semibold text-teal-800">{effectivePeriodLabel}</div>
          </div>
          <div className="px-4 py-2">
            <div className="text-[11px] font-semibold text-slate-600">
              {selection.netCashSignedTotals ? 'Net Cash (PKR)' : 'Total (PKR)'}
            </div>
            <div
              className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                selection.netCashSignedTotals && totals.totalPkr < 0
                  ? 'text-red-600'
                  : 'text-slate-900'
              }`}
            >
              {formatPKRWhole(totals.totalPkr)}
            </div>
          </div>
          <div className="px-4 py-2">
            <div className="text-[11px] font-semibold text-slate-600">
              {selection.netCashSignedTotals ? 'Net Cash (USD)' : 'Total (USD)'}
            </div>
            <div
              className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                selection.netCashSignedTotals && totals.totalUsd < 0
                  ? 'text-red-600'
                  : 'text-slate-900'
              }`}
            >
              {formatUSDWhole(totals.totalUsd)}
            </div>
          </div>
        </div>

        {/* Car Maintenance Subcategory Breakdown (shown when clicking Car Maintenance box) */}
        {selection.showMaintenanceSubcategoryAssign && maintBreakdown.length > 0 && (
          <div className="border-b border-slate-200 bg-amber-50/40 px-5 py-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
              <span>Car Maintenance Breakdown (Click to filter)</span>
              {activeMaintSubKey !== 'all' && (
                <button
                  type="button"
                  onClick={() => setActiveMaintSubKey('all')}
                  className="text-teal-700 hover:underline"
                >
                  Show all ({matchingEntries.length})
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6">
              <button
                type="button"
                onClick={() => setActiveMaintSubKey('all')}
                className={`rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                  activeMaintSubKey === 'all'
                    ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700'
                    : 'border-slate-200 bg-white hover:border-teal-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-800">
                  <span className="truncate">All Maintenance</span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {matchingEntries.length}
                  </span>
                </div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {displayCurrency === 'PKR'
                    ? formatPKRWhole(matchingEntries.reduce((s, t) => s + Math.abs(t.Amount), 0))
                    : formatUSDWhole(
                        matchingEntries.reduce((s, t) => s + Math.abs(t.AmountInDollar), 0)
                      )}
                </div>
              </button>

              {maintBreakdown.map((sub) => {
                const isSelected = activeMaintSubKey === sub.key;
                const isUnassigned = sub.key === 'general';
                return (
                  <button
                    key={sub.key}
                    type="button"
                    onClick={() =>
                      setActiveMaintSubKey((prev) => (prev === sub.key ? 'all' : sub.key))
                    }
                    className={`rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                      isSelected
                        ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700'
                        : isUnassigned && sub.count > 0
                          ? 'border-amber-300 bg-amber-50/80 hover:border-teal-600'
                          : 'border-slate-200 bg-white hover:border-teal-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-800">
                      <span className="truncate">{sub.label}</span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {sub.count}
                      </span>
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                        sub.count === 0 ? 'text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {displayCurrency === 'PKR' ? formatPKRWhole(sub.pkr) : formatUSDWhole(sub.usd)}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                      {displayCurrency === 'PKR' ? formatUSDWhole(sub.usd) : formatPKRWhole(sub.pkr)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Sort Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-2.5">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'date', label: 'Sort by Date' },
                { id: 'amount', label: `Sort by Amount (${displayCurrency})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortField(opt.id)}
                className={`min-h-[28px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  sortField === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={displayedEntries.length === 0}
              onClick={() => {
                downloadCsv(
                  `${sanitizeCsvSlug(selection.categoryName)}-${sanitizeCsvSlug(effectivePeriodLabel)}-${getTodayISO()}.csv`,
                  [
                    'RecNo',
                    'TransDate',
                    'PayeeName',
                    'PayeeType',
                    'CategoryName',
                    'FlowType',
                    'Currency',
                    'AmountPKR',
                    'AmountUSD',
                    'Note1',
                    'Note2',
                  ],
                  displayedEntries.map((tx) => [
                    tx.RecNo,
                    tx.TransDate,
                    tx.resolvedPayeeName,
                    tx.resolvedPayeeType,
                    tx.resolvedCategoryName,
                    getFlowTypeLabel(tx.flowType),
                    tx.RsDollar,
                    tx.Amount.toFixed(2),
                    tx.AmountInDollar.toFixed(2),
                    tx.Note1,
                    getNote2PlainTextSummary(tx.Note2),
                  ])
                );
              }}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-teal-700 hover:bg-teal-50 hover:text-teal-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <ArrowDownUp className="h-3.5 w-3.5 text-slate-500" />
              <span>
                {sortField === 'date'
                  ? sortOrder === 'desc'
                    ? 'Newest First'
                    : 'Oldest First'
                  : sortOrder === 'desc'
                    ? 'Highest First'
                    : 'Lowest First'}
              </span>
            </button>
          </div>
        </div>

        {/* Consolidated Entries Table */}
        <div className="flex-1 overflow-y-auto overflow-x-auto sm:overflow-x-hidden">
          {displayedEntries.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              No entries found for {selection.categoryName} in {effectivePeriodLabel}.
            </div>
          ) : (
            <table className="w-full min-w-[540px] table-fixed border-collapse text-left text-[11px] sm:min-w-0">
              <thead className="sticky top-0 z-10 border-b border-slate-300 bg-slate-50 text-[11px] font-semibold text-slate-700">
                <tr>
                  <th className="w-[46px] px-2 py-2 whitespace-nowrap">Rec</th>
                  <th className="w-[90px] px-1.5 py-2 whitespace-nowrap">Date</th>
                  <th className="w-[18%] px-1.5 py-2">Payee</th>
                  <th className="w-[80px] px-1.5 py-2 text-right whitespace-nowrap">PKR</th>
                  <th className="w-[58px] px-1.5 py-2 text-right whitespace-nowrap">USD</th>
                  <th className="px-1.5 py-2">Notes</th>
                  {hasActions && (
                    <th className="w-[156px] px-2 py-2 text-right whitespace-nowrap">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {displayedEntries.map((tx) => {
                  const note2Text = getNote2PlainTextSummary(tx.Note2);
                  const combinedNotes = [tx.Note1, note2Text].filter(Boolean).join(' · ');

                  return (
                    <tr key={tx.RecNo} className="bg-white transition-colors hover:bg-slate-50">
                      <td className="px-2 py-2 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        #{tx.RecNo}
                      </td>
                      <td className="px-1.5 py-2 font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatDateAlpha(tx.TransDate)}
                      </td>
                      <td
                        className="px-1.5 py-2 font-medium text-slate-800"
                        title={tx.resolvedPayeeName}
                      >
                        <div className="truncate">{tx.resolvedPayeeName}</div>
                        {maintAssignOptions.length > 0 && onInlineUpdateFK ? (
                          <div className="mt-0.5">
                            <select
                              aria-label={`Subcategory for record #${tx.RecNo}`}
                              value={tx.Category}
                              onChange={(e) => {
                                const nextId = Number(e.target.value);
                                if (nextId > 0) onInlineUpdateFK(tx.RecNo, 'Category', nextId);
                              }}
                              className={`h-6 w-full max-w-[175px] rounded border px-1.5 text-[10px] font-medium ${
                                tx.resolvedCategoryName.trim().toLowerCase() === 'car maintenance' ||
                                tx.resolvedCategoryName.trim().toLowerCase() === 'car - maintenance'
                                  ? 'border-amber-300 bg-amber-50 text-amber-950'
                                  : 'border-slate-200 bg-slate-50 text-teal-800'
                              }`}
                            >
                              {!maintAssignOptions.some((o) => o.categoryId === tx.Category) && (
                                <option value={tx.Category}>{tx.resolvedCategoryName}</option>
                              )}
                              {maintAssignOptions.map((opt) => (
                                <option key={opt.categoryId} value={opt.categoryId}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          (selection.categoryId <= 0 ||
                            (selection.categoryIds && selection.categoryIds.length > 1)) && (
                            <div className="truncate text-[10px] font-normal text-teal-700">
                              {tx.resolvedCategoryName}
                            </div>
                          )
                        )}
                      </td>
                      <td className="px-1.5 py-2 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatPKRWhole(tx.Amount)}
                      </td>
                      <td className="px-1.5 py-2 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {formatUSDWhole(tx.AmountInDollar)}
                      </td>
                      <td
                        className="truncate px-1.5 py-2 text-slate-500"
                        title={combinedNotes || undefined}
                      >
                        {combinedNotes || '—'}
                      </td>
                      {hasActions && (
                        <td className="px-2 py-1.5 text-right whitespace-nowrap">
                          {confirmDeleteRecNo === tx.RecNo && onDeleteRecord ? (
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
                              {onDeleteRecord && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteRecNo(tx.RecNo)}
                                  title={`Delete record #${tx.RecNo}`}
                                  aria-label={`Delete record #${tx.RecNo}`}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 bg-white px-2 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-50"
                                >
                                  <Trash2 className="h-3 w-3 shrink-0" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      )}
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
            Showing only {selection.categoryName} entries for {effectivePeriodLabel}.
          </span>

          <div className="flex items-center gap-2">
            {onFilterLedger &&
              selection.categoryId > 0 &&
              selection.payeeId === undefined &&
              (!selection.categoryIds || selection.categoryIds.length <= 1) && (
                <button
                  type="button"
                  onClick={() => {
                    onFilterLedger(selection.categoryId, selection.month);
                    onClose();
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Filter className="h-3.5 w-3.5 text-teal-700" />
                  <span>Filter Ledger to Month &amp; Category</span>
                </button>
              )}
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
