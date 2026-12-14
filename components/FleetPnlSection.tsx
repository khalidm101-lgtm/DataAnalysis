import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Car, GitMerge, X } from 'lucide-react';
import type {
  CategoryRow,
  DisplayCurrency,
  EnrichedTransaction,
  PayeeRow,
} from '../types/ledger';
import type { VehicleMergeGroup } from '../db/sqliteEngine';
import { downloadCsv } from '../utils/csvExport';
import {
  formatCompactCurrency,
  formatDateAlpha,
  formatPKRWhole,
  formatUSDWhole,
  getTodayISO,
} from '../utils/formatters';
import {
  analyzeFleetAndPayees,
  computeCarIncomeWeeklySummary,
  computePerCarPnl,
} from '../utils/vehicleUtils';
import { VehicleUnificationPanel } from './VehicleUnificationPanel';
import { SectionLabel, type SectionLayoutControls } from './SectionLabel';
import { ResizableSectionShell } from './ResizableBox';
import { useSectionCollapse } from '../hooks/useSectionCollapse';

interface FleetPnlSectionProps {
  transactions: EnrichedTransaction[];
  allTransactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  displayCurrency: DisplayCurrency;
  onFilterLedgerByVehicle: (payeeIds: number[], label: string) => void;
  onMergeVehiclePayees: (groups: VehicleMergeGroup[]) => void;
  onTagVehiclePayees: (
    payeeAssignments: Array<{ payeeId: number; vehicleName: string; plateOrTag: string }>,
    orphanAssignments: Array<{ recNo: number; vehicleName: string; plateOrTag: string }>
  ) => void;
  onFilterLedgerByPayee?: (payeeId: number) => void;
  onOpenCarCategoryAdvisor?: () => void;
  sectionLayout?: SectionLayoutControls;
}

export function FleetPnlSection({
  transactions,
  allTransactions,
  payees,
  categories,
  displayCurrency,
  onFilterLedgerByVehicle,
  onMergeVehiclePayees,
  onTagVehiclePayees,
  onFilterLedgerByPayee,
  onOpenCarCategoryAdvisor,
  sectionLayout,
}: FleetPnlSectionProps) {
  const [sectionOpen, toggleSectionOpen] = useSectionCollapse('Section 7', true);
  const [unifyModalOpen, setUnifyModalOpen] = useState(false);
  const [tableView, setTableView] = useState<'pnl' | 'maintenance'>('pnl');

  const fleetPnl = useMemo(
    () => computePerCarPnl(transactions, payees, categories, displayCurrency),
    [transactions, payees, categories, displayCurrency]
  );

  const fleetIncomeWeekly = useMemo(
    () => computeCarIncomeWeeklySummary(transactions, 'all'),
    [transactions]
  );

  const hasSubcategoryMaint = useMemo(() => {
    const b = fleetPnl.totals.maintenanceBreakdown;
    return (
      b.oilChangePkr > 0 ||
      b.tiresPkr > 0 ||
      b.batteryPkr > 0 ||
      b.trackerPkr > 0 ||
      b.repairsPkr > 0 ||
      b.generalServicePkr > 0
    );
  }, [fleetPnl.totals.maintenanceBreakdown]);

  const fleetAnalysis = useMemo(
    () => analyzeFleetAndPayees(allTransactions, payees, categories),
    [allTransactions, payees, categories]
  );

  const chartData = useMemo(
    () =>
      fleetPnl.rows
        .filter((r) => r.income > 0 || r.operatingExpense > 0)
        .map((r) => ({
          name: r.vehicleName.replace(/\s*\([^)]+\)/, ''),
          fullName: r.vehicleName,
          income: Math.round(r.income),
          incomePkr: Math.round(r.incomePkr),
          incomeUsd: Math.round(r.incomeUsd),
          opex: Math.round(r.operatingExpense),
          opexPkr: Math.round(r.operatingExpensePkr),
          opexUsd: Math.round(r.operatingExpenseUsd),
          net: Math.round(r.netOperatingPnl),
          netPkr: Math.round(r.netOperatingPnlPkr),
          netUsd: Math.round(r.netOperatingPnlUsd),
        })),
    [fleetPnl.rows]
  );

  if (fleetPnl.rows.length === 0 && fleetAnalysis.detectedPayees.length === 0) {
    return null;
  }

  const { fragmentationSummary } = fleetAnalysis;
  const { totals } = fleetPnl;

  const handleExportFleetCsv = () => {
    const rows = fleetPnl.rows.map((row) => [
      'Vehicle',
      row.vehicleName,
      row.firstDate ?? '',
      row.lastDate ?? '',
      row.isUnified ? 'Unified payee' : `${row.sourcePayees.length} payees`,
      row.txCount,
      row.incomePkr.toFixed(2),
      row.incomeUsd.toFixed(2),
      row.operatingExpensePkr.toFixed(2),
      row.operatingExpenseUsd.toFixed(2),
      row.netOperatingPnlPkr.toFixed(2),
      row.netOperatingPnlUsd.toFixed(2),
      row.marginPct !== null ? `${row.marginPct.toFixed(1)}%` : '',
      row.investmentCapexPkr.toFixed(2),
      row.investmentCapexUsd.toFixed(2),
      row.paybackPct !== null ? `${row.paybackPct.toFixed(1)}%` : '',
      row.maintenanceBreakdown.oilChangePkr.toFixed(2),
      row.maintenanceBreakdown.tiresPkr.toFixed(2),
      row.maintenanceBreakdown.batteryPkr.toFixed(2),
      row.maintenanceBreakdown.trackerPkr.toFixed(2),
      row.maintenanceBreakdown.repairsPkr.toFixed(2),
      row.maintenanceBreakdown.generalServicePkr.toFixed(2),
      row.maintenanceBreakdown.generalMaintPkr.toFixed(2),
    ]);
    for (const fam of fleetPnl.familySubtotals) {
      rows.push([
        'Family Subtotal',
        fam.label,
        '',
        '',
        `${fam.groupCount} groups`,
        fam.txCount,
        fam.incomePkr.toFixed(2),
        fam.incomeUsd.toFixed(2),
        fam.operatingExpensePkr.toFixed(2),
        fam.operatingExpenseUsd.toFixed(2),
        fam.netOperatingPnlPkr.toFixed(2),
        fam.netOperatingPnlUsd.toFixed(2),
        fam.marginPct !== null ? `${fam.marginPct.toFixed(1)}%` : '',
        fam.investmentCapexPkr.toFixed(2),
        fam.investmentCapexUsd.toFixed(2),
        fam.paybackPct !== null ? `${fam.paybackPct.toFixed(1)}%` : '',
        fam.maintenanceBreakdown.oilChangePkr.toFixed(2),
        fam.maintenanceBreakdown.tiresPkr.toFixed(2),
        fam.maintenanceBreakdown.batteryPkr.toFixed(2),
        fam.maintenanceBreakdown.trackerPkr.toFixed(2),
        fam.maintenanceBreakdown.repairsPkr.toFixed(2),
        fam.maintenanceBreakdown.generalServicePkr.toFixed(2),
        fam.maintenanceBreakdown.generalMaintPkr.toFixed(2),
      ]);
    }
    rows.push([
      'Total',
      `Total Fleet (${totals.vehicleCount} vehicles)`,
      '',
      '',
      '',
      totals.txCount,
      totals.incomePkr.toFixed(2),
      totals.incomeUsd.toFixed(2),
      totals.operatingExpensePkr.toFixed(2),
      totals.operatingExpenseUsd.toFixed(2),
      totals.netOperatingPnlPkr.toFixed(2),
      totals.netOperatingPnlUsd.toFixed(2),
      totals.marginPct !== null ? `${totals.marginPct.toFixed(1)}%` : '',
      totals.investmentCapexPkr.toFixed(2),
      totals.investmentCapexUsd.toFixed(2),
      totals.investmentCapex > 0
        ? `${((totals.netOperatingPnl / totals.investmentCapex) * 100).toFixed(1)}%`
        : '',
      totals.maintenanceBreakdown.oilChangePkr.toFixed(2),
      totals.maintenanceBreakdown.tiresPkr.toFixed(2),
      totals.maintenanceBreakdown.batteryPkr.toFixed(2),
      totals.maintenanceBreakdown.trackerPkr.toFixed(2),
      totals.maintenanceBreakdown.repairsPkr.toFixed(2),
      totals.maintenanceBreakdown.generalServicePkr.toFixed(2),
      totals.maintenanceBreakdown.generalMaintPkr.toFixed(2),
    ]);
    downloadCsv(
      `section-7-fleet-pnl-${getTodayISO()}.csv`,
      [
        'RowType',
        'Vehicle',
        'FirstDate',
        'LastDate',
        'PayeeMapping',
        'Entries',
        'IncomePKR',
        'IncomeUSD',
        'OpExPKR',
        'OpExUSD',
        'NetOpPnlPKR',
        'NetOpPnlUSD',
        'MarginPct',
        'CapExPKR',
        'CapExUSD',
        'OpRoiPct',
        'OilChangePKR',
        'TiresPKR',
        'BatteryPKR',
        'TrackerPKR',
        'RepairsPKR',
        'GeneralServicePKR',
        'UnassignedMaintPKR',
      ],
      rows
    );
  };

  return (
    <>
      <ResizableSectionShell
        itemKey="section-7-fleet"
        label="Section 7 Fleet P&L"
        isOpen={sectionOpen}
        minHeight={180}
        isDragged={sectionLayout?.isDragged}
        isDropTarget={sectionLayout?.isDropTarget}
        onDragOver={sectionLayout?.onSectionDragOver}
        onDrop={sectionLayout?.onSectionDrop}
      >
        {({ isResized, hasCustomHeight, resetSize }) => (
      <section
        aria-label="Fleet Per-Car Profit and Loss"
        className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
          hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
        }`}
      >
        <SectionLabel
          code="Section 7"
          title="Fleet Per-Car P&L"
          onExportCsv={handleExportFleetCsv}
          exportDisabled={fleetPnl.rows.length === 0}
          isOpen={sectionOpen}
          onToggleOpen={toggleSectionOpen}
          collapsedSummary={`${totals.vehicleCount} vehicles · ${totals.txCount} entries`}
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
        <div className={hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}>
        {/* Header */}
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Car className="h-4 w-4 text-teal-700" />
              <h2 className="text-sm font-semibold text-slate-900">
                Fleet Per-Car P&amp;L (PKR / USD)
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {totals.vehicleCount} vehicle{totals.vehicleCount === 1 ? '' : 's'} ·{' '}
                {totals.txCount} entries
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {fragmentationSummary.needsUnification
                ? `Auto-grouped across ${fragmentationSummary.totalVehiclePayees} fragmented vehicle payees${
                    fragmentationSummary.unassignedCarTxCount > 0
                      ? ` and ${fragmentationSummary.unassignedCarTxCount} unassigned car rows`
                      : ''
                  }. Unify payees in SQLite for permanent single-payee reporting.`
                : 'Unified vehicle payees active across income, maintenance, tyres, and capital purchases.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenCarCategoryAdvisor && (
              <button
                type="button"
                onClick={onOpenCarCategoryAdvisor}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Car className="h-3.5 w-3.5 text-teal-700" />
                <span>Car Categories (Inv / Inc / Maint)</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setUnifyModalOpen(true)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                fragmentationSummary.needsUnification
                  ? 'bg-teal-700 text-white hover:bg-teal-800'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <GitMerge className="h-3.5 w-3.5" />
              <span>
                {fragmentationSummary.needsUnification
                  ? `Unify Vehicle Payees (${fragmentationSummary.totalVehiclePayees})`
                  : 'Manage Vehicle Grouping'}
              </span>
            </button>
          </div>
        </div>

        {/* Fleet Summary Strip */}
        <div className="grid grid-cols-2 divide-x divide-y divide-slate-100 border-b border-slate-200 sm:grid-cols-4 sm:divide-y-0">
          <div className="px-5 py-3.5">
            <div className="text-xs font-medium text-slate-500">Fleet Operating Income</div>
            <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
              {formatPKRWhole(totals.incomePkr)}
            </div>
            <div className="font-mono text-xs font-medium text-slate-500 tabular-nums">
              {formatUSDWhole(totals.incomeUsd)}
            </div>
            {fleetIncomeWeekly && (
              <div className="mt-1 font-mono text-[11px] font-medium text-emerald-700 tabular-nums">
                ~{formatPKRWhole(fleetIncomeWeekly.perCalendarWeekPkr)}/wk · ~
                {formatUSDWhole(fleetIncomeWeekly.perCalendarWeekUsd)}/wk
                <span className="ml-1 font-sans text-[10px] font-normal text-slate-500">
                  ({fleetIncomeWeekly.activeWeeksCount} active wk
                  {fleetIncomeWeekly.activeWeeksCount === 1 ? '' : 's'})
                </span>
              </div>
            )}
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs font-medium text-slate-500">Maintenance &amp; OpEx</div>
            <div className="mt-1 font-mono text-lg font-semibold text-red-600 tabular-nums">
              {formatPKRWhole(totals.operatingExpensePkr)}
            </div>
            <div className="font-mono text-xs font-medium text-slate-500 tabular-nums">
              {formatUSDWhole(totals.operatingExpenseUsd)}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs font-medium text-slate-500">Net Fleet Operating P&amp;L</div>
            <div
              className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                totals.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
              }`}
            >
              {totals.netOperatingPnlPkr >= 0 ? '+' : ''}
              {formatPKRWhole(totals.netOperatingPnlPkr)}
              {totals.marginPct !== null && (
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  ({totals.marginPct.toFixed(1)}%)
                </span>
              )}
            </div>
            <div className="font-mono text-xs font-medium text-slate-500 tabular-nums">
              {totals.netOperatingPnlUsd >= 0 ? '+' : ''}
              {formatUSDWhole(totals.netOperatingPnlUsd)}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs font-medium text-slate-500">Capital Purchases (CapEx)</div>
            <div className="mt-1 font-mono text-lg font-semibold text-sky-700 tabular-nums">
              {formatPKRWhole(totals.investmentCapexPkr)}
            </div>
            <div className="font-mono text-xs font-medium text-slate-500 tabular-nums">
              {formatUSDWhole(totals.investmentCapexUsd)}
            </div>
          </div>
        </div>

        {/* Fleet Maintenance Subcategory Breakdown Strip */}
        {totals.operatingExpensePkr > 0 && (
          <div className="border-b border-slate-200 bg-amber-50/30 px-5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800">
                Fleet Maintenance Breakdown (Oil Change · Tires · Battery · Tracker · Repairs · General Service)
              </div>
              <div
                className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5"
                role="group"
                aria-label="Fleet Table View"
              >
                <button
                  type="button"
                  onClick={() => setTableView('pnl')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    tableView === 'pnl'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  P&amp;L Overview
                </button>
                <button
                  type="button"
                  onClick={() => setTableView('maintenance')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    tableView === 'maintenance'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Maintenance Split
                </button>
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {(
                [
                  {
                    label: 'Oil Change',
                    pkr: totals.maintenanceBreakdown.oilChangePkr,
                    usd: totals.maintenanceBreakdown.oilChangeUsd,
                  },
                  {
                    label: 'Tires',
                    pkr: totals.maintenanceBreakdown.tiresPkr,
                    usd: totals.maintenanceBreakdown.tiresUsd,
                  },
                  {
                    label: 'Battery',
                    pkr: totals.maintenanceBreakdown.batteryPkr,
                    usd: totals.maintenanceBreakdown.batteryUsd,
                  },
                  {
                    label: 'Tracker',
                    pkr: totals.maintenanceBreakdown.trackerPkr,
                    usd: totals.maintenanceBreakdown.trackerUsd,
                  },
                  {
                    label: 'Repairs',
                    pkr: totals.maintenanceBreakdown.repairsPkr,
                    usd: totals.maintenanceBreakdown.repairsUsd,
                  },
                  {
                    label: 'General Service',
                    pkr: totals.maintenanceBreakdown.generalServicePkr,
                    usd: totals.maintenanceBreakdown.generalServiceUsd,
                  },
                  {
                    label: hasSubcategoryMaint ? 'Unassigned' : 'Unclassified',
                    pkr: totals.maintenanceBreakdown.generalMaintPkr,
                    usd: totals.maintenanceBreakdown.generalMaintUsd,
                  },
                ] as const
              ).map((item) => {
                const share =
                  totals.operatingExpensePkr > 0
                    ? Math.round((item.pkr / totals.operatingExpensePkr) * 100)
                    : 0;
                return (
                  <div
                    key={item.label}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">{item.label}</span>
                      <span className="font-mono text-slate-500 tabular-nums">{share}%</span>
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-red-700 tabular-nums">
                      {formatPKRWhole(item.pkr)}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                      {formatUSDWhole(item.usd)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Fleet Family Subtotals: All Altos Combined & All Yaris Combined */}
        {fleetPnl.familySubtotals.length > 0 && (
          <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50/60 px-5 py-3.5 md:grid-cols-2">
            {fleetPnl.familySubtotals.map((fam) => {
              const isAlto = fam.id === 'alto';
              return (
                <div
                  key={fam.id}
                  className={`rounded-lg border px-4 py-3 ${
                    isAlto
                      ? 'border-teal-200 bg-teal-50/40'
                      : 'border-sky-200 bg-sky-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {fam.payeeIds.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => onFilterLedgerByVehicle(fam.payeeIds, fam.label)}
                            className="inline-flex items-center gap-1 text-xs font-bold text-slate-900 hover:text-teal-700"
                            title={`Filter ledger to ${fam.label}`}
                          >
                            <span>{fam.label}</span>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                          </button>
                        ) : (
                          <span className="text-xs font-bold text-slate-900">{fam.label}</span>
                        )}
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {fam.groupCount} group{fam.groupCount === 1 ? '' : 's'} · {fam.txCount} tx
                        </span>
                      </div>
                      <p
                        className="mt-0.5 truncate text-[11px] text-slate-500"
                        title={fam.memberVehicles.join(', ')}
                      >
                        Includes: {fam.memberVehicles.join(' + ')}
                      </p>
                    </div>
                  </div>

                  <div className="mt-2.5 grid grid-cols-4 gap-2 border-t border-slate-200/70 pt-2 text-xs">
                    <div>
                      <div className="text-[10px] font-medium text-slate-500">Income</div>
                      <div className="font-mono font-semibold text-emerald-700 tabular-nums">
                        {formatPKRWhole(fam.incomePkr)}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {formatUSDWhole(fam.incomeUsd)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-slate-500">OpEx</div>
                      <div className="font-mono font-semibold text-red-600 tabular-nums">
                        {formatPKRWhole(fam.operatingExpensePkr)}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {formatUSDWhole(fam.operatingExpenseUsd)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-slate-500">Net Op P&amp;L</div>
                      <div
                        className={`font-mono font-bold tabular-nums ${
                          fam.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
                        }`}
                      >
                        {fam.netOperatingPnlPkr >= 0 ? '+' : ''}
                        {formatPKRWhole(fam.netOperatingPnlPkr)}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {fam.netOperatingPnlUsd >= 0 ? '+' : ''}
                        {formatUSDWhole(fam.netOperatingPnlUsd)}
                        {fam.marginPct !== null ? ` (${fam.marginPct.toFixed(0)}%)` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-medium text-slate-500">CapEx</div>
                      <div className="font-mono font-semibold text-sky-700 tabular-nums">
                        {fam.investmentCapexPkr > 0 ? formatPKRWhole(fam.investmentCapexPkr) : '—'}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {fam.investmentCapexUsd > 0 ? formatUSDWhole(fam.investmentCapexUsd) : '—'}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Chart + Per-Car Table */}
        <div className="space-y-5 p-5">
          {chartData.length > 0 && (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                    axisLine={false}
                    tickLine={false}
                    width={68}
                    tickFormatter={(v) => formatCompactCurrency(Number(v), displayCurrency)}
                  />
                  <Tooltip
                    formatter={(value, _name, item) => {
                      const key = String(item?.dataKey ?? '');
                      const payload = item?.payload as Record<string, number> | undefined;
                      if (payload && key) {
                        const pkr = payload[`${key}Pkr`];
                        const usd = payload[`${key}Usd`];
                        if (typeof pkr === 'number' && typeof usd === 'number') {
                          return `${formatPKRWhole(pkr)} / ${formatUSDWhole(usd)}`;
                        }
                      }
                      const num = Number(value ?? 0);
                      return displayCurrency === 'PKR' ? formatPKRWhole(num) : formatUSDWhole(num);
                    }}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="income"
                    name={`Income (${displayCurrency})`}
                    fill="#0F766E"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="opex"
                    name={`Maintenance & OpEx (${displayCurrency})`}
                    fill="#DC2626"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="net"
                    name={`Net Operating P&L (${displayCurrency})`}
                    fill="#0284C7"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="overflow-x-auto">
            {tableView === 'pnl' ? (
              <table className="min-w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                    <th className="py-2.5 pl-3 pr-2 font-semibold">Vehicle</th>
                    <th className="px-2 py-2.5 font-semibold">Payee Mapping</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Entries</th>
                    <th className="px-2 py-2.5 text-right font-semibold">
                      Income (PKR / USD)
                    </th>
                    <th className="px-2 py-2.5 text-right font-semibold">
                      Maint. &amp; OpEx
                    </th>
                    <th className="px-2 py-2.5 text-right font-semibold">
                      Net Op P&amp;L
                    </th>
                    <th className="px-2 py-2.5 text-right font-semibold">Margin</th>
                    <th className="px-2 py-2.5 text-right font-semibold">
                      CapEx
                    </th>
                    <th className="py-2.5 pl-2 pr-3 text-right font-semibold">Op ROI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {fleetPnl.rows.map((row) => (
                    <tr key={row.vehicleName} className="hover:bg-slate-50/80">
                      <td className="py-2.5 pl-3 pr-2">
                        {row.payeeIds.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => onFilterLedgerByVehicle(row.payeeIds, row.vehicleName)}
                            className="inline-flex items-center gap-1 font-semibold text-slate-900 hover:text-teal-700 text-left"
                            title={`Filter ledger to ${row.vehicleName}`}
                          >
                            <span>{row.vehicleName}</span>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                          </button>
                        ) : (
                          <span className="font-semibold text-slate-900">{row.vehicleName}</span>
                        )}
                        {row.firstDate && (
                          <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {formatDateAlpha(row.firstDate)} to {formatDateAlpha(row.lastDate)}
                          </div>
                        )}
                      </td>

                      <td className="px-2 py-2.5 text-slate-600">
                        {row.isUnified ? (
                          <span className="font-medium text-emerald-700">Unified payee</span>
                        ) : (
                          <div>
                            <span className="text-amber-700 font-medium">
                              {row.sourcePayees.length} payee
                              {row.sourcePayees.length === 1 ? '' : 's'}
                              {row.unassignedTxCount > 0
                                ? ` + ${row.unassignedTxCount} unassigned`
                                : ''}
                            </span>
                            {row.sourcePayees.length > 0 && (
                              <div
                                className="max-w-[220px] truncate text-[11px] text-slate-400"
                                title={row.sourcePayees.map((p) => p.PayeeName).join(', ')}
                              >
                                {row.sourcePayees.map((p) => p.PayeeName).join(', ')}
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="px-2 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                        {row.txCount}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono font-medium text-emerald-700 tabular-nums">
                        <div className="leading-tight">
                          <div>{formatPKRWhole(row.incomePkr)}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {formatUSDWhole(row.incomeUsd)}
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-red-600 tabular-nums">
                        <div className="leading-tight">
                          <div>{formatPKRWhole(row.operatingExpensePkr)}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {formatUSDWhole(row.operatingExpenseUsd)}
                          </div>
                        </div>
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right font-mono font-semibold tabular-nums ${
                          row.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
                        }`}
                      >
                        <div className="leading-tight">
                          <div>
                            {row.netOperatingPnlPkr >= 0 ? '+' : ''}
                            {formatPKRWhole(row.netOperatingPnlPkr)}
                          </div>
                          <div className="text-[10px] font-medium text-slate-500">
                            {row.netOperatingPnlUsd >= 0 ? '+' : ''}
                            {formatUSDWhole(row.netOperatingPnlUsd)}
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                        {row.marginPct !== null ? `${row.marginPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-sky-700 tabular-nums">
                        {row.investmentCapexPkr > 0 || row.investmentCapexUsd > 0 ? (
                          <div className="leading-tight">
                            <div>{formatPKRWhole(row.investmentCapexPkr)}</div>
                            <div className="text-[10px] font-normal text-slate-500">
                              {formatUSDWhole(row.investmentCapexUsd)}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 pl-2 pr-3 text-right font-mono text-slate-600 tabular-nums">
                        {row.paybackPct !== null ? `${row.paybackPct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="divide-y divide-slate-300">
                  {fleetPnl.familySubtotals.map((fam) => (
                    <tr
                      key={`fam-foot-${fam.id}`}
                      className={`border-t border-slate-300 font-semibold ${
                        fam.id === 'alto' ? 'bg-teal-50/50' : 'bg-sky-50/50'
                      }`}
                    >
                      <td className="py-2 pl-3 pr-2" colSpan={2}>
                        {fam.payeeIds.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => onFilterLedgerByVehicle(fam.payeeIds, fam.label)}
                            className="inline-flex items-center gap-1 font-semibold text-slate-900 hover:text-teal-700 text-left"
                          >
                            <span>
                              {fam.label} ({fam.groupCount} group{fam.groupCount === 1 ? '' : 's'})
                            </span>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                          </button>
                        ) : (
                          <span>
                            {fam.label} ({fam.groupCount} group{fam.groupCount === 1 ? '' : 's'})
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                        {fam.txCount}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-emerald-700 tabular-nums">
                        <div className="leading-tight">
                          <div>{formatPKRWhole(fam.incomePkr)}</div>
                          <div className="text-[10px] font-medium text-slate-500">
                            {formatUSDWhole(fam.incomeUsd)}
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-red-600 tabular-nums">
                        <div className="leading-tight">
                          <div>{formatPKRWhole(fam.operatingExpensePkr)}</div>
                          <div className="text-[10px] font-medium text-slate-500">
                            {formatUSDWhole(fam.operatingExpenseUsd)}
                          </div>
                        </div>
                      </td>
                      <td
                        className={`px-2 py-2 text-right font-mono tabular-nums ${
                          fam.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
                        }`}
                      >
                        <div className="leading-tight">
                          <div>
                            {fam.netOperatingPnlPkr >= 0 ? '+' : ''}
                            {formatPKRWhole(fam.netOperatingPnlPkr)}
                          </div>
                          <div className="text-[10px] font-medium text-slate-500">
                            {fam.netOperatingPnlUsd >= 0 ? '+' : ''}
                            {formatUSDWhole(fam.netOperatingPnlUsd)}
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                        {fam.marginPct !== null ? `${fam.marginPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-sky-700 tabular-nums">
                        {fam.investmentCapexPkr > 0 || fam.investmentCapexUsd > 0 ? (
                          <div className="leading-tight">
                            <div>{formatPKRWhole(fam.investmentCapexPkr)}</div>
                            <div className="text-[10px] font-medium text-slate-500">
                              {formatUSDWhole(fam.investmentCapexUsd)}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 pl-2 pr-3 text-right font-mono text-slate-700 tabular-nums">
                        {fam.paybackPct !== null ? `${fam.paybackPct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))}

                  <tr className="border-t-2 border-slate-400 bg-slate-100/80 font-semibold text-slate-900">
                    <td className="py-2.5 pl-3 pr-2" colSpan={2}>
                      Total Fleet ({totals.vehicleCount} vehicles)
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      {totals.txCount}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-emerald-700 tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.incomePkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.incomeUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-red-600 tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.operatingExpensePkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.operatingExpenseUsd)}
                        </div>
                      </div>
                    </td>
                    <td
                      className={`px-2 py-2.5 text-right font-mono tabular-nums ${
                        totals.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
                      }`}
                    >
                      <div className="leading-tight">
                        <div>
                          {totals.netOperatingPnlPkr >= 0 ? '+' : ''}
                          {formatPKRWhole(totals.netOperatingPnlPkr)}
                        </div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {totals.netOperatingPnlUsd >= 0 ? '+' : ''}
                          {formatUSDWhole(totals.netOperatingPnlUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      {totals.marginPct !== null ? `${totals.marginPct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-sky-700 tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.investmentCapexPkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.investmentCapexUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pl-2 pr-3 text-right font-mono tabular-nums">
                      {totals.investmentCapex > 0
                        ? `${((totals.netOperatingPnl / totals.investmentCapex) * 100).toFixed(1)}%`
                        : '—'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            ) : (
              <table className="min-w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                    <th className="py-2.5 pl-3 pr-2 font-semibold">Vehicle</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Oil Change</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Tires</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Battery</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Tracker</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Repairs</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Gen. Service</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Unassigned</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Total OpEx</th>
                    <th className="py-2.5 pl-2 pr-3 text-right font-semibold">Net Op P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {fleetPnl.rows.map((row) => {
                    const b = row.maintenanceBreakdown;
                    const renderCell = (pkr: number, usd: number) =>
                      pkr > 0 || usd > 0 ? (
                        <div className="leading-tight">
                          <div>{formatPKRWhole(pkr)}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {formatUSDWhole(usd)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-300">—</span>
                      );
                    return (
                      <tr key={`maint-${row.vehicleName}`} className="hover:bg-slate-50/80">
                        <td className="py-2.5 pl-3 pr-2 font-semibold text-slate-900">
                          {row.payeeIds.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => onFilterLedgerByVehicle(row.payeeIds, row.vehicleName)}
                              className="inline-flex items-center gap-1 hover:text-teal-700 text-left"
                            >
                              <span>{row.vehicleName}</span>
                              <ArrowRight className="h-3 w-3 text-slate-400" />
                            </button>
                          ) : (
                            row.vehicleName
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                          {renderCell(b.oilChangePkr, b.oilChangeUsd)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                          {renderCell(b.tiresPkr, b.tiresUsd)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                          {renderCell(b.batteryPkr, b.batteryUsd)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                          {renderCell(b.trackerPkr, b.trackerUsd)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                          {renderCell(b.repairsPkr, b.repairsUsd)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                          {renderCell(b.generalServicePkr, b.generalServiceUsd)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                          {renderCell(b.generalMaintPkr, b.generalMaintUsd)}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono font-semibold text-red-600 tabular-nums">
                          <div className="leading-tight">
                            <div>{formatPKRWhole(row.operatingExpensePkr)}</div>
                            <div className="text-[10px] font-normal text-slate-500">
                              {formatUSDWhole(row.operatingExpenseUsd)}
                            </div>
                          </div>
                        </td>
                        <td
                          className={`py-2.5 pl-2 pr-3 text-right font-mono font-semibold tabular-nums ${
                            row.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
                          }`}
                        >
                          <div className="leading-tight">
                            <div>
                              {row.netOperatingPnlPkr >= 0 ? '+' : ''}
                              {formatPKRWhole(row.netOperatingPnlPkr)}
                            </div>
                            <div className="text-[10px] font-medium text-slate-500">
                              {row.netOperatingPnlUsd >= 0 ? '+' : ''}
                              {formatUSDWhole(row.netOperatingPnlUsd)}
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="divide-y divide-slate-300">
                  {fleetPnl.familySubtotals.map((fam) => {
                    const b = fam.maintenanceBreakdown;
                    const renderSubCell = (pkr: number, usd: number) =>
                      pkr > 0 || usd > 0 ? (
                        <div className="leading-tight">
                          <div>{formatPKRWhole(pkr)}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {formatUSDWhole(usd)}
                          </div>
                        </div>
                      ) : (
                        '—'
                      );
                    return (
                      <tr
                        key={`fam-maint-${fam.id}`}
                        className={`border-t border-slate-300 font-semibold ${
                          fam.id === 'alto' ? 'bg-teal-50/50' : 'bg-sky-50/50'
                        }`}
                      >
                        <td className="py-2 pl-3 pr-2">{fam.label}</td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums">
                          {renderSubCell(b.oilChangePkr, b.oilChangeUsd)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums">
                          {renderSubCell(b.tiresPkr, b.tiresUsd)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums">
                          {renderSubCell(b.batteryPkr, b.batteryUsd)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums">
                          {renderSubCell(b.trackerPkr, b.trackerUsd)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums">
                          {renderSubCell(b.repairsPkr, b.repairsUsd)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums">
                          {renderSubCell(b.generalServicePkr, b.generalServiceUsd)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-slate-600 tabular-nums">
                          {renderSubCell(b.generalMaintPkr, b.generalMaintUsd)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-red-600 tabular-nums">
                          <div className="leading-tight">
                            <div>{formatPKRWhole(fam.operatingExpensePkr)}</div>
                            <div className="text-[10px] font-medium text-slate-500">
                              {formatUSDWhole(fam.operatingExpenseUsd)}
                            </div>
                          </div>
                        </td>
                        <td
                          className={`py-2 pl-2 pr-3 text-right font-mono tabular-nums ${
                            fam.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
                          }`}
                        >
                          <div className="leading-tight">
                            <div>
                              {fam.netOperatingPnlPkr >= 0 ? '+' : ''}
                              {formatPKRWhole(fam.netOperatingPnlPkr)}
                            </div>
                            <div className="text-[10px] font-medium text-slate-500">
                              {fam.netOperatingPnlUsd >= 0 ? '+' : ''}
                              {formatUSDWhole(fam.netOperatingPnlUsd)}
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="border-t-2 border-slate-400 bg-slate-100/80 font-semibold text-slate-900">
                    <td className="py-2.5 pl-3 pr-2">Total Fleet ({totals.vehicleCount} vehicles)</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.maintenanceBreakdown.oilChangePkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.maintenanceBreakdown.oilChangeUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.maintenanceBreakdown.tiresPkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.maintenanceBreakdown.tiresUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.maintenanceBreakdown.batteryPkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.maintenanceBreakdown.batteryUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.maintenanceBreakdown.trackerPkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.maintenanceBreakdown.trackerUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.maintenanceBreakdown.repairsPkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.maintenanceBreakdown.repairsUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.maintenanceBreakdown.generalServicePkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.maintenanceBreakdown.generalServiceUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.maintenanceBreakdown.generalMaintPkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.maintenanceBreakdown.generalMaintUsd)}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-red-600 tabular-nums">
                      <div className="leading-tight">
                        <div>{formatPKRWhole(totals.operatingExpensePkr)}</div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {formatUSDWhole(totals.operatingExpenseUsd)}
                        </div>
                      </div>
                    </td>
                    <td
                      className={`py-2.5 pl-2 pr-3 text-right font-mono tabular-nums ${
                        totals.netOperatingPnl >= 0 ? 'text-slate-900' : 'text-red-600'
                      }`}
                    >
                      <div className="leading-tight">
                        <div>
                          {totals.netOperatingPnlPkr >= 0 ? '+' : ''}
                          {formatPKRWhole(totals.netOperatingPnlPkr)}
                        </div>
                        <div className="text-[10px] font-medium text-slate-500">
                          {totals.netOperatingPnlUsd >= 0 ? '+' : ''}
                          {formatUSDWhole(totals.netOperatingPnlUsd)}
                        </div>
                      </div>
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </div>
        </div>
        )}
      </section>
        )}
      </ResizableSectionShell>

      {/* Modal for Unifying Vehicle Payees directly from Analytics */}
      {unifyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unify-fleet-modal-title"
        >
          <div className="my-6 w-full max-w-5xl rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3
                  id="unify-fleet-modal-title"
                  className="text-base font-semibold text-slate-900"
                >
                  Fleet Payee Unification Workbench
                </h3>
                <p className="text-xs text-slate-500">
                  Consolidate fragmented vehicle payees into canonical cars for accurate Per-Car
                  P&amp;L
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUnifyModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close vehicle unification modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <VehicleUnificationPanel
                transactions={allTransactions}
                payees={payees}
                categories={categories}
                displayCurrency={displayCurrency}
                onMergeVehiclePayees={onMergeVehiclePayees}
                onTagVehiclePayees={onTagVehiclePayees}
                onFilterLedgerByPayee={
                  onFilterLedgerByPayee
                    ? (id) => {
                        setUnifyModalOpen(false);
                        onFilterLedgerByPayee(id);
                      }
                    : undefined
                }
                onAfterApply={() => setUnifyModalOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
