import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pencil,
  Search,
  Sparkles,
} from 'lucide-react';
import type {
  CategoryRow,
  EnrichedTransaction,
  PayeeRow,
} from '../types/ledger';
import { downloadCsv } from '../utils/csvExport';
import {
  formatDateAlpha,
  formatPKRWhole,
  formatUSDWhole,
  getFlowTypeLabel,
  getTodayISO,
} from '../utils/formatters';
import { getNote2PlainTextSummary } from '../utils/note2Media';
import {
  analyzeCarCategoryAssignments,
  analyzeVehiclePlatePayeeTags,
  CAR_CATEGORY_NAMES,
  CAR_MAINTENANCE_SUBCATEGORY_NAMES,
  isCarBusinessCategoryName,
  type CarCategoryTargetName,
  type CarMaintenanceSubcategoryKey,
} from '../utils/vehicleUtils';
import { SectionLabel } from './SectionLabel';
import { useSectionCollapse } from '../hooks/useSectionCollapse';

interface CarCategoryAdvisorPanelProps {
  transactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  onInlineUpdateFK: (recNo: number, column: 'PayeeName' | 'Category', fkId: number) => void;
  onEditTransaction: (tx: EnrichedTransaction) => void;
  onEnsureCarCategories: (autoAssignPending?: boolean) => void;
  onEnsureMaintenanceSubcategories: (autoClassifyExisting?: boolean) => void;
  onBulkAssignCarCategories: (
    updates: Array<{ recNo: number; categoryId: number }>,
    label?: string
  ) => void;
  onBulkTagPayeesCategories: (
    updates: Array<{ payeeId: number; tags: number[]; defaultCategoryId?: number }>,
    label?: string
  ) => void;
  onTagAllPlatePayees: () => void;
  onFilterLedgerByCategory: (categoryId: number) => void;
}

type TableFilterTab =
  | 'all'
  | 'assigned'
  | 'pending'
  | 'maint_split'
  | 'unassigned_maint'
  | 'review';
type TargetCatFilter = 'all' | CarCategoryTargetName | 'other';

export function CarCategoryAdvisorPanel({
  transactions,
  payees,
  categories,
  onInlineUpdateFK,
  onEditTransaction,
  onEnsureCarCategories,
  onEnsureMaintenanceSubcategories,
  onBulkAssignCarCategories,
  onBulkTagPayeesCategories,
  onTagAllPlatePayees,
  onFilterLedgerByCategory,
}: CarCategoryAdvisorPanelProps) {
  const [sectionOpen, toggleSectionOpen] = useSectionCollapse('Section H6B', true);
  const [statusFilter, setStatusFilter] = useState<TableFilterTab>('all');
  const [categoryFilter, setCategoryFilter] = useState<TargetCatFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [advisorOpen, setAdvisorOpen] = useState(true);

  const analysis = useMemo(
    () => analyzeCarCategoryAssignments(transactions, payees, categories),
    [transactions, payees, categories]
  );

  const plateSummary = useMemo(
    () => analyzeVehiclePlatePayeeTags(transactions, payees, categories),
    [transactions, payees, categories]
  );

  const carCategoryIds = useMemo(() => {
    const map: Partial<Record<CarCategoryTargetName, number>> = {};
    if (analysis.carCategories.investment) {
      map[CAR_CATEGORY_NAMES.investment] = analysis.carCategories.investment.CategoryID;
    }
    if (analysis.carCategories.income) {
      map[CAR_CATEGORY_NAMES.income] = analysis.carCategories.income.CategoryID;
    }
    if (analysis.carCategories.maintenance) {
      map[CAR_CATEGORY_NAMES.maintenance] = analysis.carCategories.maintenance.CategoryID;
    }
    for (const sub of analysis.maintenanceSubcategories) {
      if (sub.category) {
        map[sub.spec.name] = sub.category.CategoryID;
      }
    }
    return map;
  }, [analysis.carCategories, analysis.maintenanceSubcategories]);

  const subCategoryIdByKey = useMemo(() => {
    const rec: Record<CarMaintenanceSubcategoryKey, number> = {
      oil_change: 0,
      tires: 0,
      battery: 0,
      tracker: 0,
      repairs: 0,
      general_service: 0,
    };
    for (const sub of analysis.maintenanceSubcategories) {
      if (sub.category) rec[sub.spec.key] = sub.category.CategoryID;
    }
    return rec;
  }, [analysis.maintenanceSubcategories]);

  const otherCategories = useMemo(() => {
    const maintId = analysis.carCategories.maintenance?.CategoryID ?? 0;
    return categories.filter(
      (c) =>
        !isCarBusinessCategoryName(c.CategoryName) &&
        !(maintId > 0 && c.ParentID === maintId)
    );
  }, [categories, analysis.carCategories.maintenance]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return analysis.rows.filter((row) => {
      if (statusFilter === 'assigned' && !row.isInCarCategory) return false;
      if (statusFilter === 'pending' && row.status !== 'pending_reassignment') return false;
      if (statusFilter === 'maint_split' && !row.isMaintenanceSplitCandidate) return false;
      if (statusFilter === 'unassigned_maint') {
        const cNorm = (row.currentCategory?.CategoryName ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
        const isUnassignedMaint =
          (cNorm === CAR_CATEGORY_NAMES.maintenance.toLowerCase() ||
            cNorm === 'car - maintenance') &&
          row.currentMaintenanceSubKey === null;
        if (!isUnassignedMaint) return false;
      }
      if (statusFilter === 'review' && row.status !== 'needs_review') return false;

      if (categoryFilter !== 'all') {
        const curName = (row.currentCategory?.CategoryName ?? '').trim().toLowerCase();
        if (categoryFilter === 'other') {
          if (row.isInCarCategory) return false;
        } else if (curName !== categoryFilter.toLowerCase()) {
          return false;
        }
      }

      if (q) {
        const hay = `${row.tx.RecNo} ${row.tx.resolvedPayeeName} ${row.tx.resolvedPayeeSub1} ${row.tx.resolvedPayeeSub2} ${row.tx.resolvedCategoryName} ${row.tx.Note1} ${getNote2PlainTextSummary(row.tx.Note2)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [analysis.rows, statusFilter, categoryFilter, searchTerm]);

  const pendingUpdates = useMemo(() => {
    const maintFallbackId = carCategoryIds[CAR_CATEGORY_NAMES.maintenance] ?? 0;
    return analysis.rows
      .filter((r) => !r.isInCarCategory && r.confidence === 'high')
      .map((r) => ({
        recNo: r.tx.RecNo,
        categoryId:
          r.recommendedCategoryId && r.recommendedCategoryId > 0
            ? r.recommendedCategoryId
            : r.recommendedMaintenanceSubKey
              ? maintFallbackId
              : 0,
      }))
      .filter((u) => u.categoryId > 0);
  }, [analysis.rows, carCategoryIds]);

  const maintSplitUpdates = useMemo(() => {
    return analysis.rows
      .filter(
        (r) =>
          r.isMaintenanceSplitCandidate &&
          r.confidence === 'high' &&
          r.recommendedCategoryId !== null &&
          r.recommendedCategoryId > 0
      )
      .map((r) => ({
        recNo: r.tx.RecNo,
        categoryId: r.recommendedCategoryId!,
      }));
  }, [analysis.rows]);

  const unassignedMaintToGeneralUpdates = useMemo(() => {
    const genServiceId = subCategoryIdByKey.general_service;
    if (genServiceId <= 0) return [];
    return analysis.rows
      .filter((r) => {
        const cNorm = (r.currentCategory?.CategoryName ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
        return (
          (cNorm === CAR_CATEGORY_NAMES.maintenance.toLowerCase() ||
            cNorm === 'car - maintenance') &&
          r.currentMaintenanceSubKey === null &&
          !r.isMaintenanceSplitCandidate
        );
      })
      .map((r) => ({
        recNo: r.tx.RecNo,
        categoryId: genServiceId,
      }));
  }, [analysis.rows, subCategoryIdByKey.general_service]);

  const reviewSuggestedUpdates = useMemo(() => {
    const maintFallbackId = carCategoryIds[CAR_CATEGORY_NAMES.maintenance] ?? 0;
    return analysis.rows
      .filter((r) => !r.isInCarCategory)
      .map((r) => ({
        recNo: r.tx.RecNo,
        categoryId:
          r.recommendedCategoryId && r.recommendedCategoryId > 0
            ? r.recommendedCategoryId
            : r.recommendedMaintenanceSubKey
              ? maintFallbackId
              : 0,
      }))
      .filter((u) => u.categoryId > 0);
  }, [analysis.rows, carCategoryIds]);

  const bucketTone = (key: 'investment' | 'income' | 'maintenance') => {
    if (key === 'investment') {
      return {
        border: 'border-sky-200 bg-sky-50/40',
        badge: 'bg-sky-100 text-sky-900',
        amount: 'text-sky-800',
      };
    }
    if (key === 'income') {
      return {
        border: 'border-emerald-200 bg-emerald-50/40',
        badge: 'bg-emerald-100 text-emerald-900',
        amount: 'text-emerald-800',
      };
    }
    return {
      border: 'border-amber-200 bg-amber-50/40',
      badge: 'bg-amber-100 text-amber-900',
      amount: 'text-red-700',
    };
  };

  const maintCombined = analysis.carMaintenanceCombined;

  const handleExportCarCategoriesCsv = () => {
    downloadCsv(
      `section-h6b-car-categories-${getTodayISO()}.csv`,
      [
        'RecNo',
        'TransDate',
        'PayeeName',
        'PayeeSub1',
        'CurrentCategory',
        'Status',
        'Confidence',
        'RecommendedCategory',
        'AmountPKR',
        'AmountUSD',
        'Note1',
      ],
      filteredRows.map((row) => [
        row.tx.RecNo,
        row.tx.TransDate,
        row.tx.resolvedPayeeName,
        row.tx.resolvedPayeeSub1,
        row.tx.resolvedCategoryName,
        row.status,
        row.confidence,
        row.recommendedCategoryName ?? '',
        row.tx.Amount.toFixed(2),
        row.tx.AmountInDollar.toFixed(2),
        row.tx.Note1,
      ])
    );
  };

  return (
    <section
      aria-label="Car Business Categories & Assignment"
      className="rounded-xl border-2 border-slate-800 bg-white shadow-xs"
    >
      <SectionLabel
        code="Section H6B"
        title="Car Business Categories & Assignment"
        onExportCsv={handleExportCarCategoriesCsv}
        exportDisabled={filteredRows.length === 0}
        isOpen={sectionOpen}
        onToggleOpen={toggleSectionOpen}
        collapsedSummary={`${analysis.counts.totalCarTxs} car rows · ${analysis.counts.unassignedMaintCount} unassigned subcat`}
      />
      {sectionOpen && (
      <>
      {/* Header + Action Strip */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Car className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Vehicle &amp; Car Business Category Assignment (Core + Maintenance Subcategories)
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {analysis.counts.totalCarTxs} car row{analysis.counts.totalCarTxs === 1 ? '' : 's'} detected ·{' '}
              {analysis.counts.assignedCount} assigned
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Maps Investment + car → <strong className="text-slate-700">Car Investment</strong>,
            Income + car → <strong className="text-slate-700">Car Income</strong>, and Expense + car →{' '}
            <strong className="text-slate-700">Car Maintenance</strong> (split into{' '}
            <strong className="text-slate-700">Oil Change</strong>,{' '}
            <strong className="text-slate-700">Tires</strong>,{' '}
            <strong className="text-slate-700">Battery</strong>,{' '}
            <strong className="text-slate-700">Tracker</strong>,{' '}
            <strong className="text-slate-700">Repairs</strong>, and{' '}
            <strong className="text-slate-700">General Service</strong>). Alter any row below anytime.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {analysis.missingCategorySpecs.length > 0 && (
            <button
              type="button"
              onClick={() => onEnsureCarCategories(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Create 3 Car Categories &amp; Auto-Assign</span>
            </button>
          )}

          {analysis.missingCategorySpecs.length === 0 && pendingUpdates.length > 0 && (
            <button
              type="button"
              onClick={() =>
                onBulkAssignCarCategories(
                  pendingUpdates,
                  `Assigned ${pendingUpdates.length} matching car record(s) to Car Investment / Car Income / Car Maintenance.`
                )
              }
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Assign {pendingUpdates.length} Recommended Row(s)</span>
            </button>
          )}

          {analysis.missingCategorySpecs.length === 0 &&
            pendingUpdates.length === 0 &&
            reviewSuggestedUpdates.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onBulkAssignCarCategories(
                    reviewSuggestedUpdates,
                    `Assigned ${reviewSuggestedUpdates.length} remaining car record(s) using best-fit rules. Review or alter any row below.`
                  )
                }
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Assign {reviewSuggestedUpdates.length} Unassigned / Review Row(s)</span>
              </button>
            )}
        </div>
      </div>

      {/* 3 Core Target Categories Summary Cards */}
      <div className="grid grid-cols-1 gap-3 border-b border-slate-200 p-4 md:grid-cols-3">
        {analysis.buckets.map((bucket) => {
          const tone = bucketTone(bucket.spec.key);
          const cat = bucket.category;
          const isMaint = bucket.spec.key === 'maintenance';
          const showCombined = isMaint && maintCombined.subTxCount > 0;
          return (
            <div
              key={bucket.spec.name}
              className={`rounded-lg border p-3.5 ${tone.border}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900">
                      {bucket.spec.name}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${tone.badge}`}
                    >
                      {getFlowTypeLabel(bucket.spec.flowType)}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                    {cat ? `CategoryID #${cat.CategoryID} · Active in SQLite` : 'Not created yet'}
                  </div>
                </div>
                {cat && (
                  <button
                    type="button"
                    onClick={() => onFilterLedgerByCategory(cat.CategoryID)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    title={`View ${cat.CategoryName} in Ledger`}
                  >
                    <span>Ledger</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="mt-2.5 flex items-baseline justify-between gap-2 border-t border-slate-200/70 pt-2">
                <div>
                  <div className={`font-mono text-sm font-bold tabular-nums ${tone.amount}`}>
                    {formatPKRWhole(showCombined ? maintCombined.pkrTotal : bucket.pkrTotal)}
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                    {formatUSDWhole(showCombined ? maintCombined.usdTotal : bucket.usdTotal)}
                  </div>
                </div>
                <div className="text-right font-mono text-xs font-semibold text-slate-700 tabular-nums">
                  {showCombined ? maintCombined.txCount : bucket.txCount} row
                  {(showCombined ? maintCombined.txCount : bucket.txCount) === 1 ? '' : 's'}
                </div>
              </div>
              {showCombined && (
                <div className="mt-1 font-mono text-[10px] text-slate-600 tabular-nums">
                  Direct: {formatPKRWhole(maintCombined.directPkrTotal)} ({maintCombined.directTxCount}) ·
                  Subcategories: {formatPKRWhole(maintCombined.subPkrTotal)} ({maintCombined.subTxCount})
                </div>
              )}
              <p className="mt-1.5 text-[11px] leading-snug text-slate-600">
                {bucket.spec.description}
              </p>
            </div>
          );
        })}
      </div>

      {/* Car Maintenance Subcategories (Oil Change, Tires, Battery, Tracker, Repairs, General Service) */}
      <div className="border-b border-slate-200 bg-slate-50/40 px-4 py-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-bold text-slate-900">
                Car Maintenance Subcategories (ParentID → Car Maintenance)
              </h3>
              <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                {6 - analysis.missingMaintenanceSubcategorySpecs.length} / 6 active
                {analysis.counts.maintenanceSplitCount > 0
                  ? ` · ${analysis.counts.maintenanceSplitCount} row(s) auto-match subcategory`
                  : ''}
                {analysis.counts.unassignedMaintCount > 0
                  ? ` · ${analysis.counts.unassignedMaintCount} unassigned subcat`
                  : ' · 0 unassigned subcat'}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Separates <strong className="text-slate-700">Oil Change</strong>,{' '}
              <strong className="text-slate-700">Tires</strong>,{' '}
              <strong className="text-slate-700">Battery</strong>,{' '}
              <strong className="text-slate-700">Tracker</strong>,{' '}
              <strong className="text-slate-700">Repairs</strong>, and{' '}
              <strong className="text-slate-700">General Service</strong> as child categories under{' '}
              <strong className="text-slate-700">Car Maintenance</strong> (
              <span className="font-mono">ParentID</span> link) for clear P&amp;L reporting.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {analysis.missingMaintenanceSubcategorySpecs.length > 0 ? (
              <button
                type="button"
                onClick={() => onEnsureMaintenanceSubcategories(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  Create {analysis.missingMaintenanceSubcategorySpecs.length} Maintenance Subcategor
                  {analysis.missingMaintenanceSubcategorySpecs.length === 1 ? 'y' : 'ies'} &amp;
                  Auto-Classify
                </span>
              </button>
            ) : maintSplitUpdates.length > 0 ? (
              <button
                type="button"
                onClick={() =>
                  onBulkAssignCarCategories(
                    maintSplitUpdates,
                    `Auto-classified ${maintSplitUpdates.length} existing car maintenance record(s) into Car Maintenance subcategories.`
                  )
                }
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Auto-Classify {maintSplitUpdates.length} Maintenance Row(s)</span>
              </button>
            ) : unassignedMaintToGeneralUpdates.length > 0 ? (
              <button
                type="button"
                onClick={() =>
                  onBulkAssignCarCategories(
                    unassignedMaintToGeneralUpdates,
                    `Assigned ${unassignedMaintToGeneralUpdates.length} unspecified Car Maintenance record(s) to Car Maintenance - General Service.`
                  )
                }
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  Assign {unassignedMaintToGeneralUpdates.length} Unspecified to General Service
                </span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>All Car Maintenance Rows Categorized</span>
              </span>
            )}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          {analysis.maintenanceSubcategories.map((sub) => {
            const cat = sub.category;
            return (
              <div
                key={sub.spec.key}
                className="rounded-lg border border-slate-200 bg-white p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900">
                      {sub.spec.shortLabel}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {cat
                        ? `#${cat.CategoryID} · Parent #${cat.ParentID}`
                        : 'Not created yet'}
                    </div>
                  </div>
                  {cat && (
                    <button
                      type="button"
                      onClick={() => onFilterLedgerByCategory(cat.CategoryID)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                      title={`View ${cat.CategoryName} in Ledger`}
                    >
                      <span>Ledger</span>
                      <ArrowRight className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>

                <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-slate-100 pt-1.5">
                  <div>
                    <div className="font-mono text-xs font-bold text-red-700 tabular-nums">
                      {formatPKRWhole(sub.pkrTotal)}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                      {formatUSDWhole(sub.usdTotal)}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                    {sub.txCount} row{sub.txCount === 1 ? '' : 's'}
                  </div>
                </div>
                <p className="mt-1 text-[10px] leading-snug text-slate-500">
                  {sub.spec.description}
                </p>
              </div>
            );
          })}

          {/* Unassigned Subcat Card */}
          <div
            className={`rounded-lg border p-3 ${
              analysis.counts.unassignedMaintCount > 0
                ? 'border-amber-300 bg-amber-50/70'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900">Unassigned Subcat</div>
                <div className="font-mono text-[10px] text-slate-500">
                  {analysis.carCategories.maintenance
                    ? `#${analysis.carCategories.maintenance.CategoryID} · Parent only`
                    : 'Parent missing'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('unassigned_maint');
                  setCategoryFilter('all');
                }}
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                  statusFilter === 'unassigned_maint'
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-800'
                }`}
                title="Filter car rows table below to Unassigned Subcat"
              >
                <span>Filter</span>
              </button>
            </div>

            <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-slate-200/70 pt-1.5">
              <div>
                <div className="font-mono text-xs font-bold text-red-700 tabular-nums">
                  {formatPKRWhole(maintCombined.directPkrTotal)}
                </div>
                <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                  {formatUSDWhole(maintCombined.directUsdTotal)}
                </div>
              </div>
              <div className="text-right font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                {analysis.counts.unassignedMaintCount} row
                {analysis.counts.unassignedMaintCount === 1 ? '' : 's'}
              </div>
            </div>
            <p className="mt-1 text-[10px] leading-snug text-slate-500">
              Rows directly on Car Maintenance awaiting a specific maintenance subcategory.
            </p>
          </div>
        </div>
      </div>

      {/* Vehicle Payees with Number Plates — Multi-Category Tags */}
      <div className="border-b border-slate-200 px-4 py-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-bold text-slate-900">
                Vehicle Category Payees with Number Plates — 3-Category Tags
              </h3>
              <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                {plateSummary.counts.fullyTaggedPlateCount} / {plateSummary.counts.platePayeesCount}{' '}
                payees tagged with all 3
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Every vehicle payee containing a number plate in its payee name is tagged with{' '}
              <strong className="text-slate-700">Car Investment</strong>,{' '}
              <strong className="text-slate-700">Car Income</strong>, and{' '}
              <strong className="text-slate-700">Car Maintenance</strong> for 1-click entry and
              clean filtering.
            </p>
          </div>

          {plateSummary.counts.missingTagsPlateCount > 0 && (
            <button
              type="button"
              onClick={onTagAllPlatePayees}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                Tag All Number-Plate Payees ({plateSummary.counts.missingTagsPlateCount})
              </span>
            </button>
          )}
        </div>

        {plateSummary.platePayees.length === 0 ? (
          <p className="mt-2.5 text-xs text-slate-500">
            No vehicle payees with a number plate in their payee name were detected yet. Creating a
            payee with a plate number (e.g. <span className="font-mono">Alto (BND-263)</span>)
            automatically tags it with all 3 categories.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                  <th className="py-2 pl-3 pr-2 font-semibold">Payee Name</th>
                  <th className="px-2 py-2 font-semibold whitespace-nowrap">Number Plate</th>
                  <th className="px-2 py-2 text-right font-semibold whitespace-nowrap">Rows</th>
                  <th className="px-2 py-2 font-semibold whitespace-nowrap">Car Investment</th>
                  <th className="px-2 py-2 font-semibold whitespace-nowrap">Car Income</th>
                  <th className="px-2 py-2 font-semibold whitespace-nowrap">Car Maintenance</th>
                  <th className="py-2 pl-2 pr-3 text-right font-semibold whitespace-nowrap">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {plateSummary.platePayees.map((item) => {
                  const invId = plateSummary.carCategoryIds.investment;
                  const incId = plateSummary.carCategoryIds.income;
                  const maintId = plateSummary.carCategoryIds.maintenance;

                  const toggleTag = (catId: number, label: string) => {
                    if (catId <= 0) return;
                    const exists = item.currentTags.includes(catId);
                    const nextTags = exists
                      ? item.currentTags.filter((id) => id !== catId)
                      : [...item.currentTags, catId];
                    onBulkTagPayeesCategories(
                      [{ payeeId: item.payee.PayeeID, tags: nextTags }],
                      `${exists ? 'Removed' : 'Added'} "${label}" tag on "${item.payee.PayeeName}".`
                    );
                  };

                  return (
                    <tr key={`plate-tag-${item.payee.PayeeID}`} className="hover:bg-slate-50/70">
                      <td className="py-2 pl-3 pr-2">
                        <div className="font-medium text-slate-900">{item.payee.PayeeName}</div>
                        <div className="font-mono text-[10px] text-slate-500">
                          #{item.payee.PayeeID}
                          {item.payee.Type ? ` · ${item.payee.Type}` : ''}
                        </div>
                      </td>
                      <td className="px-2 py-2 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {item.plate || '—'}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                        {item.txCount}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={invId <= 0}
                          onClick={() => toggleTag(invId, CAR_CATEGORY_NAMES.investment)}
                          className={`rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                            item.hasInvTag
                              ? 'border-sky-700 bg-sky-700 text-white'
                              : 'border-slate-200 bg-white text-slate-500 hover:border-sky-400 hover:text-sky-800'
                          }`}
                        >
                          {item.hasInvTag ? 'Tagged' : '+ Tag'}
                        </button>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={incId <= 0}
                          onClick={() => toggleTag(incId, CAR_CATEGORY_NAMES.income)}
                          className={`rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                            item.hasIncTag
                              ? 'border-emerald-700 bg-emerald-700 text-white'
                              : 'border-slate-200 bg-white text-slate-500 hover:border-emerald-400 hover:text-emerald-800'
                          }`}
                        >
                          {item.hasIncTag ? 'Tagged' : '+ Tag'}
                        </button>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={maintId <= 0}
                          onClick={() => toggleTag(maintId, CAR_CATEGORY_NAMES.maintenance)}
                          className={`rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                            item.hasMaintTag
                              ? 'border-amber-700 bg-amber-700 text-white'
                              : 'border-slate-200 bg-white text-slate-500 hover:border-amber-400 hover:text-amber-800'
                          }`}
                        >
                          {item.hasMaintTag ? 'Tagged' : '+ Tag'}
                        </button>
                      </td>
                      <td className="py-2 pl-2 pr-3 text-right whitespace-nowrap">
                        {item.hasAllThreeTags ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>All 3 Tagged</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (invId <= 0 || incId <= 0 || maintId <= 0) {
                                onEnsureCarCategories(false);
                                return;
                              }
                              const nextTags = Array.from(
                                new Set([...item.currentTags, invId, incId, maintId])
                              );
                              onBulkTagPayeesCategories(
                                [
                                  {
                                    payeeId: item.payee.PayeeID,
                                    tags: nextTags,
                                    defaultCategoryId:
                                      item.payee.PayeeCategory > 0 ? item.payee.PayeeCategory : maintId,
                                  },
                                ],
                                `Tagged "${item.payee.PayeeName}" with Car Investment, Car Income, and Car Maintenance.`
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded border border-teal-700 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            Tag All 3
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Filter Toolbar for Post-Assignment Review & Alterations */}
      <div className="flex flex-col gap-2.5 border-b border-slate-200 bg-slate-50/70 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {(
            [
              { id: 'all', label: `All Car Rows (${analysis.counts.totalCarTxs})` },
              { id: 'assigned', label: `Assigned (${analysis.counts.assignedCount})` },
              { id: 'pending', label: `Pending Match (${analysis.counts.pendingHighCount})` },
              { id: 'maint_split', label: `Maint. Split (${analysis.counts.maintenanceSplitCount})` },
              {
                id: 'unassigned_maint',
                label: `Unassigned Subcat (${analysis.counts.unassignedMaintCount})`,
              },
              { id: 'review', label: `Needs Review (${analysis.counts.needsReviewCount})` },
            ] as Array<{ id: TableFilterTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter car rows by assigned category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as TargetCatFilter)}
            className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
          >
            <option value="all">All Categories</option>
            <optgroup label="Core Car Categories">
              <option value={CAR_CATEGORY_NAMES.investment}>Car Investment</option>
              <option value={CAR_CATEGORY_NAMES.income}>Car Income</option>
              <option value={CAR_CATEGORY_NAMES.maintenance}>
                Car Maintenance (Unassigned Subcat)
              </option>
            </optgroup>
            <optgroup label="Car Maintenance Subcategories">
              <option value={CAR_MAINTENANCE_SUBCATEGORY_NAMES.oil_change}>Oil Change</option>
              <option value={CAR_MAINTENANCE_SUBCATEGORY_NAMES.tires}>Tires</option>
              <option value={CAR_MAINTENANCE_SUBCATEGORY_NAMES.battery}>Battery</option>
              <option value={CAR_MAINTENANCE_SUBCATEGORY_NAMES.tracker}>Tracker</option>
              <option value={CAR_MAINTENANCE_SUBCATEGORY_NAMES.repairs}>Repairs</option>
              <option value={CAR_MAINTENANCE_SUBCATEGORY_NAMES.general_service}>
                General Service
              </option>
            </optgroup>
            <option value="other">Other / Non-Car Category</option>
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search payee, note, #RecNo..."
              className="min-h-[34px] w-52 rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 text-xs text-slate-800 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Interactive Transaction Assignment & Alter Table */}
      {analysis.rows.length === 0 ? (
        <div className="px-5 py-6 text-xs text-slate-500">
          No car or vehicle transactions were detected in the current database yet. Any new rows
          using <strong className="text-slate-700">Car Investment</strong>,{' '}
          <strong className="text-slate-700">Car Income</strong>,{' '}
          <strong className="text-slate-700">Car Maintenance</strong> (or its subcategories), or
          payees with <span className="font-mono">car</span> /{' '}
          <span className="font-mono">Vehicle</span> will appear here automatically.
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="px-5 py-6 text-xs text-slate-500">
          No car records match the active filter.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                <th className="py-2 pl-3 pr-2 font-semibold whitespace-nowrap">RecNo / Date</th>
                <th className="px-2 py-2 font-semibold">Payee</th>
                <th className="px-2 py-2 font-semibold">Assigned Category (Alter Anytime)</th>
                <th className="px-2 py-2 font-semibold">Analysis &amp; Rule</th>
                <th className="px-2 py-2 text-right font-semibold whitespace-nowrap">PKR / USD</th>
                <th className="py-2 pl-2 pr-3 font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {filteredRows.slice(0, 150).map((row) => {
                const { tx } = row;
                const noteSummary =
                  tx.Note1 || getNote2PlainTextSummary(tx.Note2) || '—';
                const invId = carCategoryIds[CAR_CATEGORY_NAMES.investment] ?? 0;
                const incId = carCategoryIds[CAR_CATEGORY_NAMES.income] ?? 0;
                const maintId = carCategoryIds[CAR_CATEGORY_NAMES.maintenance] ?? 0;
                const oilId = subCategoryIdByKey.oil_change;
                const tiresId = subCategoryIdByKey.tires;
                const batteryId = subCategoryIdByKey.battery;
                const trackerId = subCategoryIdByKey.tracker;
                const repairsId = subCategoryIdByKey.repairs;
                const generalServiceId = subCategoryIdByKey.general_service;

                return (
                  <tr
                    key={`car-row-${tx.RecNo}`}
                    className={
                      row.status === 'needs_review'
                        ? 'bg-amber-50/40 hover:bg-amber-50/70'
                        : row.status === 'pending_reassignment' || row.status === 'pending_subcategory'
                          ? 'bg-sky-50/30 hover:bg-sky-50/60'
                          : 'hover:bg-slate-50/80'
                    }
                  >
                    <td className="py-2 pl-3 pr-2 align-top whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-700 tabular-nums">
                        #{tx.RecNo}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {formatDateAlpha(tx.TransDate)}
                      </div>
                    </td>

                    <td className="px-2 py-2 align-top">
                      <div className="font-medium text-slate-900">{tx.resolvedPayeeName}</div>
                      {(tx.resolvedPayeeType || tx.resolvedPayeeSub1 || tx.resolvedPayeeSub2) && (
                        <div className="text-[11px] text-slate-500">
                          {[tx.resolvedPayeeType, tx.resolvedPayeeSub1, tx.resolvedPayeeSub2]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>

                    <td className="px-2 py-2 align-top">
                      <div className="flex flex-col gap-1">
                        <select
                          aria-label={`Assigned category for transaction #${tx.RecNo}`}
                          value={tx.Category}
                          onChange={(e) => {
                            const nextId = Number(e.target.value);
                            if (nextId > 0) onInlineUpdateFK(tx.RecNo, 'Category', nextId);
                          }}
                          className={`min-h-[30px] max-w-[240px] rounded border px-2 text-xs font-medium ${
                            row.isInCarCategory
                              ? 'border-teal-300 bg-white text-slate-900'
                              : 'border-amber-300 bg-amber-50 text-amber-950'
                          }`}
                        >
                          <optgroup label="Core Car Categories">
                            {invId > 0 && (
                              <option value={invId}>Car Investment (Investment)</option>
                            )}
                            {incId > 0 && <option value={incId}>Car Income (Income)</option>}
                            {maintId > 0 && (
                              <option value={maintId}>Car Maintenance (General Expense)</option>
                            )}
                          </optgroup>
                          {(oilId > 0 ||
                            tiresId > 0 ||
                            batteryId > 0 ||
                            trackerId > 0 ||
                            repairsId > 0 ||
                            generalServiceId > 0 ||
                            analysis.customMaintenanceChildren.length > 0) && (
                            <optgroup label="Car Maintenance Subcategories">
                              {oilId > 0 && (
                                <option value={oilId}>↳ Car Maintenance - Oil Change</option>
                              )}
                              {tiresId > 0 && (
                                <option value={tiresId}>↳ Car Maintenance - Tires</option>
                              )}
                              {batteryId > 0 && (
                                <option value={batteryId}>↳ Car Maintenance - Battery</option>
                              )}
                              {trackerId > 0 && (
                                <option value={trackerId}>↳ Car Maintenance - Tracker</option>
                              )}
                              {repairsId > 0 && (
                                <option value={repairsId}>↳ Car Maintenance - Repairs</option>
                              )}
                              {generalServiceId > 0 && (
                                <option value={generalServiceId}>
                                  ↳ Car Maintenance - General Service
                                </option>
                              )}
                              {analysis.customMaintenanceChildren.map((child) => (
                                <option key={child.CategoryID} value={child.CategoryID}>
                                  ↳ {child.CategoryName}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Other Categories">
                            {otherCategories.map((c) => (
                              <option key={c.CategoryID} value={c.CategoryID}>
                                {c.CategoryName} ({getFlowTypeLabel(c.FlowType)})
                              </option>
                            ))}
                          </optgroup>
                        </select>

                        {(invId > 0 ||
                          incId > 0 ||
                          maintId > 0 ||
                          oilId > 0 ||
                          tiresId > 0 ||
                          batteryId > 0 ||
                          trackerId > 0 ||
                          repairsId > 0 ||
                          generalServiceId > 0) && (
                          <div className="flex flex-wrap items-center gap-1">
                            {invId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', invId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === invId
                                    ? 'border-sky-700 bg-sky-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-sky-400 hover:text-sky-800'
                                }`}
                                title="Assign to Car Investment"
                              >
                                Car Inv
                              </button>
                            )}
                            {incId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', incId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === incId
                                    ? 'border-emerald-700 bg-emerald-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-400 hover:text-emerald-800'
                                }`}
                                title="Assign to Car Income"
                              >
                                Car Inc
                              </button>
                            )}
                            {maintId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', maintId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === maintId
                                    ? 'border-amber-700 bg-amber-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-amber-400 hover:text-amber-800'
                                }`}
                                title="Assign to Car Maintenance (General)"
                              >
                                Maint
                              </button>
                            )}
                            {oilId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', oilId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === oilId
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-teal-500 hover:text-teal-800'
                                }`}
                                title="Assign to Car Maintenance - Oil Change"
                              >
                                Oil
                              </button>
                            )}
                            {tiresId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', tiresId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === tiresId
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-teal-500 hover:text-teal-800'
                                }`}
                                title="Assign to Car Maintenance - Tires"
                              >
                                Tires
                              </button>
                            )}
                            {batteryId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', batteryId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === batteryId
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-teal-500 hover:text-teal-800'
                                }`}
                                title="Assign to Car Maintenance - Battery"
                              >
                                Battery
                              </button>
                            )}
                            {trackerId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', trackerId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === trackerId
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-teal-500 hover:text-teal-800'
                                }`}
                                title="Assign to Car Maintenance - Tracker"
                              >
                                Tracker
                              </button>
                            )}
                            {repairsId > 0 && (
                              <button
                                type="button"
                                onClick={() => onInlineUpdateFK(tx.RecNo, 'Category', repairsId)}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === repairsId
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-teal-500 hover:text-teal-800'
                                }`}
                                title="Assign to Car Maintenance - Repairs"
                              >
                                Repairs
                              </button>
                            )}
                            {generalServiceId > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  onInlineUpdateFK(tx.RecNo, 'Category', generalServiceId)
                                }
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                  tx.Category === generalServiceId
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-slate-200 bg-white text-slate-600 hover:border-teal-500 hover:text-teal-800'
                                }`}
                                title="Assign to Car Maintenance - General Service"
                              >
                                Service
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="px-2 py-2 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {row.status === 'assigned_matching' && (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Assigned</span>
                          </span>
                        )}
                        {row.status === 'assigned_custom' && (
                          <span className="inline-flex items-center gap-1 font-semibold text-indigo-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Assigned (Altered)</span>
                          </span>
                        )}
                        {row.status === 'pending_subcategory' && (
                          <span className="font-semibold text-teal-800">
                            Subcategory → {row.recommendedCategoryName}
                          </span>
                        )}
                        {row.status === 'pending_reassignment' && (
                          <span className="font-semibold text-sky-800">
                            Suggested → {row.recommendedCategoryName}
                          </span>
                        )}
                        {row.status === 'needs_review' && (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            <span>Review → {row.recommendedCategoryName}</span>
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">{row.reason}</div>
                    </td>

                    <td className="px-2 py-2 text-right align-top font-mono tabular-nums whitespace-nowrap">
                      <div className="font-medium text-slate-900">
                        {formatPKRWhole(tx.Amount)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatUSDWhole(tx.AmountInDollar)}
                      </div>
                    </td>

                    <td className="py-2 pl-2 pr-3 align-top">
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className="max-w-[200px] truncate text-slate-600"
                          title={noteSummary}
                        >
                          {noteSummary}
                        </span>
                        <button
                          type="button"
                          onClick={() => onEditTransaction(tx)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 shrink-0"
                          title={`Edit transaction #${tx.RecNo}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filteredRows.length > 150 && (
            <div className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500">
              Showing first 150 of {filteredRows.length} car rows. Use the search box or category
              filter above to narrow results.
            </div>
          )}
        </div>
      )}

      {/* Advisory Guide: Existing & Future Car Business Data */}
      <div className="border-t border-slate-200 bg-slate-50/50">
        <button
          type="button"
          onClick={() => setAdvisorOpen((p) => !p)}
          className="flex w-full items-center justify-between px-5 py-3 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100/70"
        >
          <span className="inline-flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-teal-700" />
            <span>
              Advisory Guide: How to Organize Existing &amp; Future Car Business Data
            </span>
          </span>
          {advisorOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>

        {advisorOpen && (
          <div className="grid grid-cols-1 gap-4 border-t border-slate-200 px-5 py-4 text-xs text-slate-700 lg:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3.5">
              <div className="font-semibold text-slate-900">
                1. Existing Data Assignment Rules &amp; Subcategory Split
              </div>
              <ul className="list-disc space-y-1.5 pl-4 text-slate-600">
                <li>
                  <strong className="text-slate-900">Investment + Car Payee → Car Investment:</strong>{' '}
                  Captures asset purchase price, down payments, initial registration/transfer, and
                  pre-service setup without inflating monthly operating expenses.
                </li>
                <li>
                  <strong className="text-slate-900">Income + Car Payee → Car Income:</strong>{' '}
                  Captures daily/weekly/monthly rent, platform fleet payouts, and lease receipts.
                </li>
                <li>
                  <strong className="text-slate-900">Expense + Car → Car Maintenance &amp; Subcategories:</strong>{' '}
                  Routine wash/tuning/tax go under{' '}
                  <strong className="text-slate-900">Car Maintenance - General Service</strong>,
                  mechanical/brake/suspension fixes go under{' '}
                  <strong className="text-slate-900">Car Maintenance - Repairs</strong>, and
                  oil/filters, tyres, batteries, and GPS tracker fees split into child categories (
                  <span className="font-mono">ParentID = Car Maintenance</span>) so P&amp;L reports
                  separate every item while preserving combined maintenance OpEx.
                </li>
                <li>
                  <strong className="text-slate-900">Review &amp; Alter:</strong> Use{' '}
                  <em>Maint. Split</em>, <em>Unassigned Maint.</em>, or <em>Needs Review</em> above
                  to adjust any row using the category dropdown or quick buttons (
                  <span className="font-mono">
                    Oil / Tires / Battery / Tracker / Repairs / Service
                  </span>
                  ).
                </li>
              </ul>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3.5">
              <div className="font-semibold text-slate-900">
                2. Future Car Business Data Workflow (Best Practice)
              </div>
              <ul className="list-disc space-y-1.5 pl-4 text-slate-600">
                <li>
                  <strong className="text-slate-900">Use 1 Unified Payee per Physical Car:</strong>{' '}
                  Keep e.g. <span className="font-mono">Alto 1 (BND-263)</span> with{' '}
                  <span className="font-mono">Type = Vehicle</span>,{' '}
                  <span className="font-mono">SubPayee1 = Car Name</span>, and{' '}
                  <span className="font-mono">SubPayee2 = Plate No.</span> — never split one car into
                  separate “Oil/Tracker/Income” payees, otherwise Per-Car P&amp;L splits.
                </li>
                <li>
                  <strong className="text-slate-900">
                    How to Log Oil, Tires, Battery, Tracker, Repairs &amp; Service:
                  </strong>{' '}
                  Always pick the car as <strong>Payee</strong> and choose the matching{' '}
                  <strong>
                    Car Maintenance - Oil Change / Tires / Battery / Tracker / Repairs / General Service
                  </strong>{' '}
                  category. Both the per-vehicle P&amp;L and Section 3/Section 6 expense breakdowns
                  update automatically.
                </li>
                <li>
                  <strong className="text-slate-900">Rule of Thumb:</strong>{' '}
                  <em>Does it buy/upgrade the asset long-term?</em> → <strong>Car Investment</strong>.{' '}
                  <em>Does the car earn this cash?</em> → <strong>Car Income</strong>.{' '}
                  <em>Recurring upkeep?</em> → <strong>Car Maintenance</strong> (or its specific subcategory).
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>
      </>
      )}
    </section>
  );
}
