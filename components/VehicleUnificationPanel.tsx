import { useEffect, useMemo, useState } from 'react';
import { Car, CheckCircle2, GitMerge, Link2, RotateCcw, Tags } from 'lucide-react';
import type {
  CategoryRow,
  DisplayCurrency,
  EnrichedTransaction,
  PayeeRow,
} from '../types/ledger';
import type { VehicleMergeGroup } from '../db/sqliteEngine';
import { downloadCsv } from '../utils/csvExport';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole, getTodayISO } from '../utils/formatters';
import { getNote2PlainTextSummary } from '../utils/note2Media';
import {
  analyzeFleetAndPayees,
  extractPlateFromName,
} from '../utils/vehicleUtils';
import { ConfirmDialog } from './ConfirmDialog';
import { SectionLabel } from './SectionLabel';
import { useSectionCollapse } from '../hooks/useSectionCollapse';

interface VehicleUnificationPanelProps {
  transactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  displayCurrency: DisplayCurrency;
  onMergeVehiclePayees: (groups: VehicleMergeGroup[]) => void;
  onTagVehiclePayees: (
    payeeAssignments: Array<{ payeeId: number; vehicleName: string; plateOrTag: string }>,
    orphanAssignments: Array<{ recNo: number; vehicleName: string; plateOrTag: string }>
  ) => void;
  onFilterLedgerByPayee?: (payeeId: number) => void;
  onAfterApply?: () => void;
}

const EXCLUDE_VALUE = '__exclude__';
const CUSTOM_VALUE = '__custom__';

export function VehicleUnificationPanel({
  transactions,
  payees,
  categories,
  displayCurrency,
  onMergeVehiclePayees,
  onTagVehiclePayees,
  onFilterLedgerByPayee,
  onAfterApply,
}: VehicleUnificationPanelProps) {
  const [sectionOpen, toggleSectionOpen] = useSectionCollapse('Section H6', true);
  const analysis = useMemo(
    () => analyzeFleetAndPayees(transactions, payees, categories),
    [transactions, payees, categories]
  );

  const [payeeTargets, setPayeeTargets] = useState<Record<number, string>>({});
  const [payeeCustomMode, setPayeeCustomMode] = useState<Record<number, boolean>>({});
  const [orphanTargets, setOrphanTargets] = useState<Record<number, string>>({});
  const [orphanCustomMode, setOrphanCustomMode] = useState<Record<number, boolean>>({});
  const [confirmMergeOpen, setConfirmMergeOpen] = useState(false);

  // Sync defaults whenever detected payees or orphans change
  useEffect(() => {
    setPayeeTargets((prev) => {
      const next: Record<number, string> = {};
      for (const dp of analysis.detectedPayees) {
        next[dp.payee.PayeeID] = prev[dp.payee.PayeeID] ?? dp.suggestedVehicle;
      }
      return next;
    });
    setOrphanTargets((prev) => {
      const next: Record<number, string> = {};
      for (const u of analysis.unassignedCarTxs) {
        next[u.tx.RecNo] = prev[u.tx.RecNo] ?? u.suggestedVehicle;
      }
      return next;
    });
  }, [analysis.detectedPayees, analysis.unassignedCarTxs]);

  const handleResetSuggestions = () => {
    const nextPayees: Record<number, string> = {};
    for (const dp of analysis.detectedPayees) {
      nextPayees[dp.payee.PayeeID] = dp.suggestedVehicleByRule;
    }
    const nextOrphans: Record<number, string> = {};
    for (const u of analysis.unassignedCarTxs) {
      nextOrphans[u.tx.RecNo] = u.suggestedVehicle;
    }
    setPayeeTargets(nextPayees);
    setPayeeCustomMode({});
    setOrphanTargets(nextOrphans);
    setOrphanCustomMode({});
  };

  const allVehicleChoices = useMemo(() => {
    const set = new Set<string>(analysis.canonicalVehicleOptions);
    Object.values(payeeTargets).forEach((v) => {
      if (v && v !== EXCLUDE_VALUE) set.add(v);
    });
    Object.values(orphanTargets).forEach((v) => {
      if (v && v !== EXCLUDE_VALUE) set.add(v);
    });
    return Array.from(set);
  }, [analysis.canonicalVehicleOptions, payeeTargets, orphanTargets]);

  // Build grouped merge plan & preview
  const planSummary = useMemo(() => {
    interface PreviewBucket {
      targetVehicleName: string;
      plateOrTag: string;
      sourcePayees: typeof analysis.detectedPayees;
      orphanTxs: typeof analysis.unassignedCarTxs;
      txCount: number;
      incomePkr: number;
      incomeUsd: number;
      expensePkr: number;
      expenseUsd: number;
      investmentPkr: number;
      investmentUsd: number;
    }

    const buckets = new Map<string, PreviewBucket>();

    const getBucket = (rawName: string): PreviewBucket | null => {
      const clean = rawName.replace(/\s+/g, ' ').trim();
      if (!clean || clean === EXCLUDE_VALUE) return null;
      let b = buckets.get(clean);
      if (!b) {
        b = {
          targetVehicleName: clean,
          plateOrTag: extractPlateFromName(clean),
          sourcePayees: [],
          orphanTxs: [],
          txCount: 0,
          incomePkr: 0,
          incomeUsd: 0,
          expensePkr: 0,
          expenseUsd: 0,
          investmentPkr: 0,
          investmentUsd: 0,
        };
        buckets.set(clean, b);
      }
      return b;
    };

    for (const dp of analysis.detectedPayees) {
      const target = payeeTargets[dp.payee.PayeeID] ?? dp.suggestedVehicle;
      const bucket = getBucket(target);
      if (!bucket) continue;
      bucket.sourcePayees.push(dp);
      bucket.txCount += dp.txCount;
      bucket.incomePkr += dp.incomePkr;
      bucket.incomeUsd += dp.incomeUsd;
      bucket.expensePkr += dp.expensePkr;
      bucket.expenseUsd += dp.expenseUsd;
      bucket.investmentPkr += dp.investmentPkr;
      bucket.investmentUsd += dp.investmentUsd;
    }

    for (const u of analysis.unassignedCarTxs) {
      const target = orphanTargets[u.tx.RecNo] ?? u.suggestedVehicle;
      const bucket = getBucket(target);
      if (!bucket) continue;
      bucket.orphanTxs.push(u);
      bucket.txCount += 1;
      const pkrVal = Math.abs(u.tx.Amount);
      const usdVal = Math.abs(u.tx.AmountInDollar);
      if (u.tx.flowType === 'income') {
        bucket.incomePkr += pkrVal;
        bucket.incomeUsd += usdVal;
      } else if (u.tx.flowType === 'investment') {
        bucket.investmentPkr += pkrVal;
        bucket.investmentUsd += usdVal;
      } else {
        bucket.expensePkr += pkrVal;
        bucket.expenseUsd += usdVal;
      }
    }

    const groups = Array.from(buckets.values());
    const mergeGroups: VehicleMergeGroup[] = groups.map((g) => ({
      targetVehicleName: g.targetVehicleName,
      plateOrTag: g.plateOrTag,
      sourcePayeeIds: g.sourcePayees.map((sp) => sp.payee.PayeeID),
      orphanTxRecNos: g.orphanTxs.map((o) => o.tx.RecNo),
    }));

    const totalIncludedPayees = groups.reduce((s, g) => s + g.sourcePayees.length, 0);
    const totalOrphansIncluded = groups.reduce((s, g) => s + g.orphanTxs.length, 0);
    const payeesToMergeAway = groups.reduce(
      (s, g) => s + Math.max(0, g.sourcePayees.length - 1),
      0
    );

    return {
      groups,
      mergeGroups,
      totalIncludedPayees,
      totalOrphansIncluded,
      payeesToMergeAway,
    };
  }, [analysis.detectedPayees, analysis.unassignedCarTxs, payeeTargets, orphanTargets]);

  const handleTagOnly = () => {
    const payeeAssignments: Array<{ payeeId: number; vehicleName: string; plateOrTag: string }> =
      [];
    for (const dp of analysis.detectedPayees) {
      const target = (payeeTargets[dp.payee.PayeeID] ?? dp.suggestedVehicle)
        .replace(/\s+/g, ' ')
        .trim();
      if (!target || target === EXCLUDE_VALUE) continue;
      payeeAssignments.push({
        payeeId: dp.payee.PayeeID,
        vehicleName: target,
        plateOrTag: extractPlateFromName(target),
      });
    }

    const orphanAssignments: Array<{ recNo: number; vehicleName: string; plateOrTag: string }> =
      [];
    for (const u of analysis.unassignedCarTxs) {
      const target = (orphanTargets[u.tx.RecNo] ?? u.suggestedVehicle)
        .replace(/\s+/g, ' ')
        .trim();
      if (!target || target === EXCLUDE_VALUE) continue;
      orphanAssignments.push({
        recNo: u.tx.RecNo,
        vehicleName: target,
        plateOrTag: extractPlateFromName(target),
      });
    }

    onTagVehiclePayees(payeeAssignments, orphanAssignments);
    onAfterApply?.();
  };

  const handleConfirmMerge = () => {
    onMergeVehiclePayees(planSummary.mergeGroups);
    setConfirmMergeOpen(false);
    onAfterApply?.();
  };

  const handleExportVehicleUnificationCsv = () => {
    const rows: Array<Array<string | number>> = [];
    for (const dp of analysis.detectedPayees) {
      rows.push([
        'Detected Payee',
        dp.payee.PayeeID,
        dp.payee.PayeeName,
        dp.payee.Type,
        dp.payee.SubPayee1,
        dp.suggestedVehicle,
        payeeTargets[dp.payee.PayeeID] ?? dp.suggestedVehicle,
        dp.txCount,
        dp.incomePkr.toFixed(2),
        dp.expensePkr.toFixed(2),
        dp.investmentPkr.toFixed(2),
      ]);
    }
    for (const u of analysis.unassignedCarTxs) {
      rows.push([
        'Unassigned Car Tx',
        u.tx.RecNo,
        `${u.tx.TransDate} · ${u.tx.resolvedPayeeName}`,
        u.tx.resolvedCategoryName,
        u.tx.Note1,
        u.suggestedVehicle,
        orphanTargets[u.tx.RecNo] ?? u.suggestedVehicle,
        1,
        u.tx.flowType === 'income' ? Math.abs(u.tx.Amount).toFixed(2) : '0.00',
        u.tx.flowType === 'expense' ? Math.abs(u.tx.Amount).toFixed(2) : '0.00',
        u.tx.flowType === 'investment' ? Math.abs(u.tx.Amount).toFixed(2) : '0.00',
      ]);
    }
    downloadCsv(
      `section-h6-vehicle-unification-${getTodayISO()}.csv`,
      [
        'Kind',
        'ID_or_RecNo',
        'NameOrTx',
        'TypeOrCategory',
        'SubPayee1OrNote',
        'SuggestedVehicle',
        'SelectedTargetVehicle',
        'Entries',
        'IncomePKR',
        'ExpensePKR',
        'InvestmentPKR',
      ],
      rows
    );
  };

  if (analysis.detectedPayees.length === 0 && analysis.unassignedCarTxs.length === 0) {
    return (
      <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
        <SectionLabel
          code="Section H6"
          title="Vehicle Payee Unification"
          onExportCsv={handleExportVehicleUnificationCsv}
          exportDisabled
          isOpen={sectionOpen}
          onToggleOpen={toggleSectionOpen}
          collapsedSummary="0 vehicle payees detected"
        />
        {sectionOpen && (
        <div className="p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Car className="h-4 w-4 text-teal-700" />
          <span>Vehicle Payee Unification</span>
        </div>
        <p className="mt-1.5 text-xs text-slate-500">
          No vehicle-related payees or car maintenance/income transactions were detected in this
          ledger. Add payees with Type set to Vehicle or car names (e.g. Alto, Yaris, BRV) to track
          Per-Car P&amp;L.
        </p>
        </div>
        )}
      </section>
    );
  }

  return (
    <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
      <SectionLabel
        code="Section H6"
        title="Vehicle Payee Unification"
        onExportCsv={handleExportVehicleUnificationCsv}
        isOpen={sectionOpen}
        onToggleOpen={toggleSectionOpen}
        collapsedSummary={`${analysis.detectedPayees.length} payees → ${planSummary.groups.length} vehicles`}
      />
      {sectionOpen && (
      <>
      {/* Header & Action Bar */}
      <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Car className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Unify Vehicle Payees for Per-Car P&amp;L
            </h2>
            {!analysis.fragmentationSummary.needsUnification && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Fleet unified</span>
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Detected{' '}
            <span className="font-mono font-medium text-slate-700">
              {analysis.detectedPayees.length}
            </span>{' '}
            vehicle payee{analysis.detectedPayees.length === 1 ? '' : 's'}
            {analysis.unassignedCarTxs.length > 0 && (
              <>
                {' '}
                and{' '}
                <span className="font-mono font-medium text-amber-700">
                  {analysis.unassignedCarTxs.length}
                </span>{' '}
                unassigned car transaction{analysis.unassignedCarTxs.length === 1 ? '' : 's'}
              </>
            )}{' '}
            mapping into{' '}
            <span className="font-mono font-medium text-slate-700">
              {planSummary.groups.length}
            </span>{' '}
            canonical vehicle{planSummary.groups.length === 1 ? '' : 's'}. Categories (Income,
            Maintenance, Tyres, Investment) are preserved.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetSuggestions}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
            <span>Reset Suggestions</span>
          </button>

          <button
            type="button"
            disabled={planSummary.mergeGroups.length === 0}
            onClick={handleTagOnly}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Tags className="h-3.5 w-3.5 text-teal-700" />
            <span>Tag Groups Only</span>
          </button>

          <button
            type="button"
            disabled={planSummary.mergeGroups.length === 0}
            onClick={() => setConfirmMergeOpen(true)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <GitMerge className="h-3.5 w-3.5" />
            <span>
              Unify &amp; Merge Payees ({planSummary.totalIncludedPayees} &rarr;{' '}
              {planSummary.groups.length})
            </span>
          </button>
        </div>
      </div>

      {/* Fragmented Payee Mapping Table */}
      <div className="overflow-x-auto px-5 py-4">
        <div className="mb-2.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800">
            1. Assign Each Vehicle Payee to a Canonical Car
          </span>
          <span className="text-slate-500">
            Amounts shown in PKR &amp; USD
          </span>
        </div>

        <table className="min-w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
              <th className="py-2 pl-3 pr-2 font-medium">Current Payee (tblPayees)</th>
              <th className="px-2 py-2 font-medium">Categories Used</th>
              <th className="px-2 py-2 text-right font-medium">Tx</th>
              <th className="px-2 py-2 text-right font-medium">Income</th>
              <th className="px-2 py-2 text-right font-medium">OpEx / Inv</th>
              <th className="py-2 pl-2 pr-3 font-medium">Canonical Vehicle Target</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-300">
            {analysis.detectedPayees.map((dp) => {
              const p = dp.payee;
              const currentTarget = payeeTargets[p.PayeeID] ?? dp.suggestedVehicle;
              const isCustom = Boolean(payeeCustomMode[p.PayeeID]);
              const costPkr = dp.expensePkr + dp.investmentPkr;
              const costUsd = dp.expenseUsd + dp.investmentUsd;

              return (
                <tr key={p.PayeeID} className="hover:bg-slate-50/70">
                  <td className="py-2 pl-3 pr-2">
                    <div className="flex items-center gap-2">
                      {onFilterLedgerByPayee ? (
                        <button
                          type="button"
                          onClick={() => onFilterLedgerByPayee(p.PayeeID)}
                          className="font-medium text-slate-900 hover:text-teal-700 hover:underline text-left"
                        >
                          {p.PayeeName}
                        </button>
                      ) : (
                        <span className="font-medium text-slate-900">{p.PayeeName}</span>
                      )}
                      <span className="font-mono text-[11px] text-slate-400">#{p.PayeeID}</span>
                      {dp.isExplicitlyUnified && (
                        <span className="text-[11px] font-medium text-emerald-700">Tagged</span>
                      )}
                      {dp.isExplicitlyUnified &&
                        dp.suggestedVehicleByRule !== dp.suggestedVehicle && (
                          <button
                            type="button"
                            onClick={() =>
                              setPayeeTargets((prev) => ({
                                ...prev,
                                [p.PayeeID]: dp.suggestedVehicleByRule,
                              }))
                            }
                            className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 hover:bg-amber-100"
                            title={`Switch target to ${dp.suggestedVehicleByRule}`}
                          >
                            Suggest: {dp.suggestedVehicleByRule}
                          </button>
                        )}
                    </div>
                  </td>
                  <td className="px-2 py-2 text-slate-600">
                    {dp.categoriesUsed.length > 0 ? dp.categoriesUsed.join(', ') : 'Unused'}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                    {dp.txCount}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-emerald-700 tabular-nums">
                    {dp.incomePkr > 0 || dp.incomeUsd > 0 ? (
                      <div className="leading-tight">
                        <div>{formatPKRWhole(dp.incomePkr)}</div>
                        <div className="text-[10px] font-normal text-slate-500">
                          {formatUSDWhole(dp.incomeUsd)}
                        </div>
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                    {costPkr > 0 || costUsd > 0 ? (
                      <div className="leading-tight">
                        <div>{formatPKRWhole(costPkr)}</div>
                        <div className="text-[10px] font-normal text-slate-500">
                          {formatUSDWhole(costUsd)}
                        </div>
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-1.5 pl-2 pr-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        aria-label={`Canonical vehicle for ${p.PayeeName}`}
                        value={isCustom ? CUSTOM_VALUE : currentTarget}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === CUSTOM_VALUE) {
                            setPayeeCustomMode((prev) => ({ ...prev, [p.PayeeID]: true }));
                          } else {
                            setPayeeCustomMode((prev) => ({ ...prev, [p.PayeeID]: false }));
                            setPayeeTargets((prev) => ({ ...prev, [p.PayeeID]: val }));
                          }
                        }}
                        className="min-h-[32px] rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
                      >
                        {allVehicleChoices.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                        <option value={CUSTOM_VALUE}>Custom vehicle name...</option>
                        <option value={EXCLUDE_VALUE}>Exclude (do not unify)</option>
                      </select>

                      {isCustom && (
                        <input
                          type="text"
                          value={currentTarget === EXCLUDE_VALUE ? '' : currentTarget}
                          onChange={(e) =>
                            setPayeeTargets((prev) => ({
                              ...prev,
                              [p.PayeeID]: e.target.value,
                            }))
                          }
                          placeholder="Enter vehicle name..."
                          className="min-h-[32px] w-44 rounded-md border border-teal-600 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                        />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Unassigned Car Transactions */}
      {analysis.unassignedCarTxs.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-4">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-slate-800">
            <Link2 className="h-3.5 w-3.5 text-amber-700" />
            <span>
              2. Link Unassigned Car Transactions ({analysis.unassignedCarTxs.length} missing PayeeID)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                  <th className="py-2 pl-3 pr-2 font-medium">RecNo</th>
                  <th className="px-2 py-2 font-medium">Date</th>
                  <th className="px-2 py-2 font-medium">Category &amp; Notes</th>
                  <th className="px-2 py-2 text-right font-medium">Amount</th>
                  <th className="py-2 pl-2 pr-3 font-medium">Assign to Vehicle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {analysis.unassignedCarTxs.map(({ tx, suggestedVehicle }) => {
                  const currentTarget = orphanTargets[tx.RecNo] ?? suggestedVehicle;
                  const isCustom = Boolean(orphanCustomMode[tx.RecNo]);
                  return (
                    <tr key={tx.RecNo} className="hover:bg-slate-50/70">
                      <td className="py-2 pl-3 pr-2 font-mono text-slate-600 tabular-nums">
                        #{tx.RecNo}
                      </td>
                      <td className="px-2 py-2 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {formatDateAlpha(tx.TransDate)}
                      </td>
                      <td className="px-2 py-2 text-slate-700">
                        <span className="font-medium text-slate-900">
                          {tx.resolvedCategoryName}
                        </span>
                        {(() => {
                          const n2Summary = getNote2PlainTextSummary(tx.Note2);
                          if (!tx.Note1 && !n2Summary) return null;
                          return (
                            <span className="text-slate-500">
                              {' '}
                              · {[tx.Note1, n2Summary].filter(Boolean).join(' / ')}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-slate-800 tabular-nums">
                        <div className="leading-tight">
                          <div>{formatPKRWhole(tx.Amount)}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {formatUSDWhole(tx.AmountInDollar)}
                          </div>
                        </div>
                      </td>
                      <td className="py-1.5 pl-2 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            aria-label={`Assign vehicle for transaction #${tx.RecNo}`}
                            value={isCustom ? CUSTOM_VALUE : currentTarget}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === CUSTOM_VALUE) {
                                setOrphanCustomMode((prev) => ({ ...prev, [tx.RecNo]: true }));
                              } else {
                                setOrphanCustomMode((prev) => ({ ...prev, [tx.RecNo]: false }));
                                setOrphanTargets((prev) => ({ ...prev, [tx.RecNo]: val }));
                              }
                            }}
                            className="min-h-[32px] rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
                          >
                            {allVehicleChoices.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                            <option value={CUSTOM_VALUE}>Custom vehicle name...</option>
                            <option value={EXCLUDE_VALUE}>Leave unassigned</option>
                          </select>

                          {isCustom && (
                            <input
                              type="text"
                              value={currentTarget === EXCLUDE_VALUE ? '' : currentTarget}
                              onChange={(e) =>
                                setOrphanTargets((prev) => ({
                                  ...prev,
                                  [tx.RecNo]: e.target.value,
                                }))
                              }
                              placeholder="Enter vehicle name..."
                              className="min-h-[32px] w-44 rounded-md border border-teal-600 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Preview of Unified Per-Car Groups */}
      {planSummary.groups.length > 0 && (
        <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-4">
          <div className="mb-2.5 text-xs font-semibold text-slate-800">
            Preview After Unification ({planSummary.groups.length} Canonical Vehicles)
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                  <th className="py-2 pl-3 pr-2 font-medium">Canonical Vehicle</th>
                  <th className="px-2 py-2 font-medium">Merged Sources</th>
                  <th className="px-2 py-2 text-right font-medium">Entries</th>
                  <th className="px-2 py-2 text-right font-medium">Income</th>
                  <th className="px-2 py-2 text-right font-medium">OpEx</th>
                  <th className="py-2 pl-2 pr-3 text-right font-medium">Net Op P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {planSummary.groups.map((g) => {
                  const netPkr = g.incomePkr - g.expensePkr;
                  const netUsd = g.incomeUsd - g.expenseUsd;
                  const netPrimary = displayCurrency === 'PKR' ? netPkr : netUsd;
                  return (
                    <tr key={g.targetVehicleName} className="hover:bg-slate-50/60">
                      <td className="py-2 pl-3 pr-2 font-semibold text-slate-900">
                        {g.targetVehicleName}
                      </td>
                      <td className="px-2 py-2 text-slate-600">
                        {g.sourcePayees.map((s) => s.payee.PayeeName).join(' + ')}
                        {g.orphanTxs.length > 0 && (
                          <span className="text-amber-700">
                            {g.sourcePayees.length > 0 ? ' + ' : ''}
                            {g.orphanTxs.length} unassigned tx
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-slate-700 tabular-nums">
                        {g.txCount}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-emerald-700 tabular-nums">
                        <div className="leading-tight">
                          <div>{formatPKRWhole(g.incomePkr)}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {formatUSDWhole(g.incomeUsd)}
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-red-600 tabular-nums">
                        <div className="leading-tight">
                          <div>{formatPKRWhole(g.expensePkr)}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {formatUSDWhole(g.expenseUsd)}
                          </div>
                        </div>
                      </td>
                      <td
                        className={`py-2 pl-2 pr-3 text-right font-mono font-semibold tabular-nums ${
                          netPrimary >= 0 ? 'text-slate-900' : 'text-red-600'
                        }`}
                      >
                        <div className="leading-tight">
                          <div>
                            {netPkr >= 0 ? '+' : ''}
                            {formatPKRWhole(netPkr)}
                          </div>
                          <div className="text-[10px] font-medium text-slate-500">
                            {netUsd >= 0 ? '+' : ''}
                            {formatUSDWhole(netUsd)}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmMergeOpen}
        title="Unify & Merge Vehicle Payees in SQLite?"
        message={`This will consolidate ${planSummary.totalIncludedPayees} vehicle payee(s)${
          planSummary.totalOrphansIncluded > 0
            ? ` and ${planSummary.totalOrphansIncluded} unassigned car transaction(s)`
            : ''
        } into ${planSummary.groups.length} canonical vehicle payee(s) (removing ${planSummary.payeesToMergeAway} redundant payee row(s)). All transaction Categories, Dates, Amounts, and Notes remain completely intact.`}
        confirmLabel="Merge & Unify Payees"
        variant="warning"
        onConfirm={handleConfirmMerge}
        onCancel={() => setConfirmMergeOpen(false)}
      />
      </>
      )}
    </section>
  );
}
