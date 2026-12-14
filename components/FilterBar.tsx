import { useMemo } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import type { CategoryRow, CurrencyCode, DatePreset, FilterState, PayeeRow } from '../types/ledger';
import { AlphaDateInput } from './AlphaDateInput';
import { SectionLabel, type SectionLayoutControls } from './SectionLabel';
import { ResizableSectionShell } from './ResizableBox';
import { useSectionCollapse } from '../hooks/useSectionCollapse';

interface FilterBarProps {
  filters: FilterState;
  categories: CategoryRow[];
  payees: PayeeRow[];
  availableYears: string[];
  totalCount: number;
  filteredCount: number;
  onChange: (next: FilterState) => void;
  onReset: () => void;
  onExportCsv?: () => void;
  sectionLayout?: SectionLayoutControls;
}

const DATE_PRESETS: Array<{ id: DatePreset; label: string }> = [
  { id: 'all_time', label: 'All Time' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'year_2025', label: '2025' },
  { id: 'year_2026', label: '2026' },
  { id: 'custom', label: 'Custom Range' },
];

const MONTH_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All Months' },
  { value: '01', label: 'Jan' },
  { value: '02', label: 'Feb' },
  { value: '03', label: 'Mar' },
  { value: '04', label: 'Apr' },
  { value: '05', label: 'May' },
  { value: '06', label: 'Jun' },
  { value: '07', label: 'Jul' },
  { value: '08', label: 'Aug' },
  { value: '09', label: 'Sep' },
  { value: '10', label: 'Oct' },
  { value: '11', label: 'Nov' },
  { value: '12', label: 'Dec' },
];

export function FilterBar({
  filters,
  categories,
  payees,
  availableYears,
  totalCount,
  filteredCount,
  onChange,
  onReset,
  onExportCsv,
  sectionLayout,
}: FilterBarProps) {
  const [sectionOpen, toggleSectionOpen] = useSectionCollapse('Section 4', true);
  const { payeeTypes, hasUnassignedType, subPayee1Options, hasUnassignedSub1 } = useMemo(() => {
    const typeSet = new Set<string>();
    const sub1Set = new Set<string>();
    let missingType = false;
    let missingSub1 = false;

    for (const p of payees) {
      const t = (p.Type ?? '').trim();
      if (t) typeSet.add(t);
      else missingType = true;

      const s1 = (p.SubPayee1 ?? '').trim();
      if (s1) sub1Set.add(s1);
      else missingSub1 = true;
    }

    return {
      payeeTypes: Array.from(typeSet).sort((a, b) => a.localeCompare(b)),
      hasUnassignedType: missingType,
      subPayee1Options: Array.from(sub1Set).sort((a, b) => a.localeCompare(b)),
      hasUnassignedSub1: missingSub1,
    };
  }, [payees]);

  const hasActiveFilters =
    filters.datePreset !== 'all_time' ||
    filters.categoryId !== 'all' ||
    filters.payeeId !== 'all' ||
    (filters.payeeIds && filters.payeeIds.length > 0) ||
    filters.payeeType !== 'all' ||
    filters.subPayee1 !== 'all' ||
    filters.currency !== 'all' ||
    filters.search.trim() !== '';

  const handleMonthChange = (nextMonth: string) => {
    if (nextMonth === 'all' && filters.selectedYear === 'all') {
      onChange({
        ...filters,
        datePreset: 'all_time',
        selectedMonth: 'all',
        selectedYear: 'all',
      });
    } else {
      onChange({
        ...filters,
        datePreset: 'month_year',
        selectedMonth: nextMonth,
      });
    }
  };

  const handleYearChange = (nextYear: string) => {
    if (nextYear === 'all' && filters.selectedMonth === 'all') {
      onChange({
        ...filters,
        datePreset: 'all_time',
        selectedMonth: 'all',
        selectedYear: 'all',
      });
    } else {
      onChange({
        ...filters,
        datePreset: 'month_year',
        selectedYear: nextYear,
      });
    }
  };

  return (
    <ResizableSectionShell
      itemKey="section-4-filters"
      label="Section 4 Filters"
      isOpen={sectionOpen}
      minHeight={120}
      isDragged={sectionLayout?.isDragged}
      isDropTarget={sectionLayout?.isDropTarget}
      onDragOver={sectionLayout?.onSectionDragOver}
      onDrop={sectionLayout?.onSectionDrop}
    >
      {({ isResized, hasCustomHeight, resetSize }) => (
    <section
      aria-label="Ledger Filters"
      className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
        hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
      }`}
    >
      <SectionLabel
        code="Section 4"
        title="Filters & Date Range"
        rightText={`${filteredCount.toLocaleString()} / ${totalCount.toLocaleString()} matching`}
        onExportCsv={onExportCsv}
        exportLabel="Export CSV"
        exportDisabled={filteredCount === 0}
        exportTitle="Export currently filtered transactions as CSV"
        isOpen={sectionOpen}
        onToggleOpen={toggleSectionOpen}
        canMoveUp={sectionLayout?.canMoveUp}
        canMoveDown={sectionLayout?.canMoveDown}
        onMoveUp={sectionLayout?.onMoveUp}
        onMoveDown={sectionLayout?.onMoveDown}
        onSectionDragStart={sectionLayout?.onSectionDragStart}
        onSectionDragEnd={sectionLayout?.onSectionDragEnd}
        isResized={isResized}
        onResetSize={resetSize}
      />
      {sectionOpen && (
      <div className={`p-4 space-y-3 ${hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}`}>
      {/* Top row: Date Presets, Month/Year Dropdowns & Currency Toggle */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {DATE_PRESETS.map((preset) => {
            const active = filters.datePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onChange({
                    ...filters,
                    datePreset: preset.id,
                    selectedMonth: 'all',
                    selectedYear: 'all',
                  })
                }
                className={`min-h-[34px] rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {preset.label}
              </button>
            );
          })}

          <span
            className="mx-0.5 hidden h-5 w-px bg-slate-300/80 sm:inline-block"
            aria-hidden="true"
          />

          <select
            aria-label="Filter by Month"
            value={filters.datePreset === 'month_year' ? filters.selectedMonth : 'all'}
            onChange={(e) => handleMonthChange(e.target.value)}
            className={`min-h-[34px] rounded-md px-2 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-1 focus:ring-teal-700 ${
              filters.datePreset === 'month_year' && filters.selectedMonth !== 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'bg-transparent text-slate-700 hover:bg-white/70 hover:text-slate-900'
            }`}
          >
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Year"
            value={filters.datePreset === 'month_year' ? filters.selectedYear : 'all'}
            onChange={(e) => handleYearChange(e.target.value)}
            className={`min-h-[34px] rounded-md px-2 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-1 focus:ring-teal-700 ${
              filters.datePreset === 'month_year' && filters.selectedYear !== 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'bg-transparent text-slate-700 hover:bg-white/70 hover:text-slate-900'
            }`}
          >
            <option value="all">All Years</option>
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['all', 'Rs', '$'] as Array<'all' | CurrencyCode>).map((cur) => {
              const active = filters.currency === cur;
              const label = cur === 'all' ? 'All Currencies' : cur === 'Rs' ? 'Rs Only' : '$ Only';
              return (
                <button
                  key={cur}
                  type="button"
                  onClick={() => onChange({ ...filters, currency: cur })}
                  className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
            Showing {filteredCount} of {totalCount}
          </span>
        </div>
      </div>

      {/* Custom date range row when selected */}
      {filters.datePreset === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
          <span className="text-xs font-medium text-slate-700">Custom Dates:</span>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500" htmlFor="filter-start-date">
              From
            </label>
            <AlphaDateInput
              id="filter-start-date"
              value={filters.customStart}
              onChange={(val) => onChange({ ...filters, customStart: val })}
              ariaLabel="Custom filter start date"
              className="min-h-[34px] w-[154px] rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
              textClassName="font-mono text-xs font-medium text-slate-900 tabular-nums"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500" htmlFor="filter-end-date">
              To
            </label>
            <AlphaDateInput
              id="filter-end-date"
              value={filters.customEnd}
              onChange={(val) => onChange({ ...filters, customEnd: val })}
              ariaLabel="Custom filter end date"
              className="min-h-[34px] w-[154px] rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
              textClassName="font-mono text-xs font-medium text-slate-900 tabular-nums"
            />
          </div>
        </div>
      )}

      {/* Second row: Search + Category + Payee + Payee Type + SubPayee 1 + Reset */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
        <div className="relative sm:col-span-2 lg:col-span-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={filters.search}
            onChange={(e) => onChange({ ...filters, search: e.target.value })}
            placeholder="Search payee, type, sub-payee, note..."
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
          />
        </div>

        <div className="lg:col-span-2">
          <select
            aria-label="Filter by Category"
            value={filters.categoryId}
            onChange={(e) =>
              onChange({
                ...filters,
                categoryId: e.target.value === 'all' ? 'all' : Number(e.target.value),
              })
            }
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.CategoryID} value={c.CategoryID}>
                {c.CategoryName}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-2">
          <select
            aria-label="Filter by Payee"
            value={filters.payeeIds && filters.payeeIds.length > 0 ? 'all' : filters.payeeId}
            onChange={(e) =>
              onChange({
                ...filters,
                payeeId: e.target.value === 'all' ? 'all' : Number(e.target.value),
                payeeIds: undefined,
                payeeGroupLabel: undefined,
              })
            }
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
          >
            <option value="all">
              {filters.payeeIds && filters.payeeIds.length > 0
                ? `Group: ${filters.payeeGroupLabel ?? `${filters.payeeIds.length} payees`}`
                : 'All Payees'}
            </option>
            {payees.map((p) => (
              <option key={p.PayeeID} value={p.PayeeID}>
                {p.PayeeName}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-2">
          <select
            aria-label="Filter by Payee Type"
            value={filters.payeeType}
            onChange={(e) =>
              onChange({
                ...filters,
                payeeType: e.target.value,
              })
            }
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
          >
            <option value="all">All Payee Types</option>
            {payeeTypes.map((typeName) => (
              <option key={typeName} value={typeName}>
                {typeName}
              </option>
            ))}
            {hasUnassignedType && <option value="__unassigned__">Unassigned Type</option>}
          </select>
        </div>

        <div className="lg:col-span-2">
          <select
            aria-label="Filter by SubPayee 1"
            value={filters.subPayee1}
            onChange={(e) =>
              onChange({
                ...filters,
                subPayee1: e.target.value,
              })
            }
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
          >
            <option value="all">All SubPayee 1</option>
            {subPayee1Options.map((sub1) => (
              <option key={sub1} value={sub1}>
                {sub1}
              </option>
            ))}
            {hasUnassignedSub1 && <option value="__unassigned__">Unassigned SubPayee 1</option>}
          </select>
        </div>

        <div className="flex items-center sm:col-span-2 lg:col-span-1 lg:justify-end">
          <button
            type="button"
            disabled={!hasActiveFilters}
            onClick={onReset}
            title="Reset all filters"
            className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              hasActiveFilters
                ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-300'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>
      </div>
      )}
    </section>
      )}
    </ResizableSectionShell>
  );
}
