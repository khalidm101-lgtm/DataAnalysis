import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  Eraser,
  GitMerge,
  Pencil,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CategoryFlowType,
  CategoryRow,
  DisplayCurrency,
  EnrichedTransaction,
  ExchangeRateRow,
  PayeeRow,
  TableSchemaSummary,
} from '../types/ledger';
import type { PayeeMetadataUpdate, VehicleMergeGroup } from '../db/sqliteEngine';
import { downloadCsv } from '../utils/csvExport';
import {
  formatDateAlpha,
  formatPKRWhole,
  formatRate,
  formatUSDWhole,
  getFlowTypeLabel,
  getTodayISO,
  lookupExchangeRateForDate,
  round2,
} from '../utils/formatters';
import { getNote2PlainTextSummary, parseNote2Value } from '../utils/note2Media';
import { analyzePayeesAdvisor } from '../utils/payeeAdvisor';
import { analyzeCarCategoryAssignments, analyzeFleetAndPayees } from '../utils/vehicleUtils';
import { CarCategoryAdvisorPanel } from './CarCategoryAdvisorPanel';
import { ConfirmDialog } from './ConfirmDialog';
import { PayeeAdvisorPanel } from './PayeeAdvisorPanel';
import { VehicleUnificationPanel } from './VehicleUnificationPanel';
import { SectionLabel } from './SectionLabel';
import { broadcastSectionsOpen, useSectionCollapse } from '../hooks/useSectionCollapse';

const HEALTH_COLLAPSE_ALL_KEYS = [
  'Section H1',
  'Section H3',
  'Section H4',
  'Section H5',
  'Section H6',
  'Section H6B',
  'Section H7',
  'Section H8',
  'Section H9',
];
const HEALTH_ALL_KEYS = ['Section H2', ...HEALTH_COLLAPSE_ALL_KEYS];

export type HealthSectionFilter =
  | 'all'
  | 'referential'
  | 'currency'
  | 'duplicates'
  | 'vehicles'
  | 'car_categories'
  | 'payee_advisor'
  | 'classification';

interface DataHealthViewProps {
  dbFileName: string;
  transactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  exchangeRates: ExchangeRateRow[];
  tableSchemas: TableSchemaSummary[];
  displayCurrency: DisplayCurrency;
  onInlineUpdateFK: (recNo: number, column: 'PayeeName' | 'Category', fkId: number) => void;
  onEditTransaction: (tx: EnrichedTransaction) => void;
  onDeleteTransaction: (recNo: number) => void;
  onBulkDeleteTransactions: (recNos: number[]) => number;
  onBulkReassignFK: (
    column: 'PayeeName' | 'Category',
    recNos: number[],
    targetId: number
  ) => number;
  onBulkRecalculateFx: (
    updates: Array<{ recNo: number; amount: number; amountInDollar: number }>,
    label: string
  ) => void;
  onTrimWhitespace: () => void;
  onMergePayee: (keepId: number, removeId: number) => void;
  onMergeCategory: (keepId: number, removeId: number) => void;
  onPruneUnusedPayees: (ids: number[]) => void;
  onPruneUnusedCategories: (ids: number[]) => void;
  onUpdateCategoryFlowType: (categoryId: number, flowType: CategoryFlowType) => void;
  onMergeVehiclePayees: (groups: VehicleMergeGroup[]) => void;
  onTagVehiclePayees: (
    payeeAssignments: Array<{ payeeId: number; vehicleName: string; plateOrTag: string }>,
    orphanAssignments: Array<{ recNo: number; vehicleName: string; plateOrTag: string }>
  ) => void;
  onBulkUpdatePayeesMetadata: (updates: PayeeMetadataUpdate[], label?: string) => void;
  onMergePayeeCluster: (
    keepId: number,
    removeIds: number[],
    targetMeta: {
      PayeeName: string;
      PayeeCategory: number;
      Type: string;
      SubPayee1: string;
      SubPayee2: string;
    }
  ) => void;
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
  activeSection?: HealthSectionFilter;
  onSectionChange?: (section: HealthSectionFilter) => void;
  onNavigateToRates: () => void;
  onFilterLedgerByCategory: (categoryId: number) => void;
  onFilterLedgerByPayee: (payeeId: number) => void;
}

interface FxIssueRow {
  tx: EnrichedTransaction;
  expectedRate: number;
  rateDate: string | null;
  impliedRate: number | null;
  variancePct: number | null;
  suggestedAmount: number;
  suggestedAmountInDollar: number;
  kind: 'missing_or_zero' | 'negative' | 'fx_drift';
}

export function DataHealthView({
  dbFileName,
  transactions,
  payees,
  categories,
  exchangeRates,
  tableSchemas,
  displayCurrency,
  onInlineUpdateFK,
  onEditTransaction,
  onDeleteTransaction,
  onBulkDeleteTransactions,
  onBulkReassignFK,
  onBulkRecalculateFx,
  onTrimWhitespace,
  onMergePayee,
  onMergeCategory,
  onPruneUnusedPayees,
  onPruneUnusedCategories,
  onUpdateCategoryFlowType,
  onMergeVehiclePayees,
  onTagVehiclePayees,
  onBulkUpdatePayeesMetadata,
  onMergePayeeCluster,
  onEnsureCarCategories,
  onEnsureMaintenanceSubcategories,
  onBulkAssignCarCategories,
  onBulkTagPayeesCategories,
  onTagAllPlatePayees,
  activeSection,
  onSectionChange,
  onNavigateToRates,
  onFilterLedgerByCategory,
  onFilterLedgerByPayee,
}: DataHealthViewProps) {
  const [sectionH1Open, toggleSectionH1Open] = useSectionCollapse('Section H1', true);
  const [sectionH2Open, toggleSectionH2Open] = useSectionCollapse('Section H2', true);
  const [sectionH3Open, toggleSectionH3Open] = useSectionCollapse('Section H3', true);
  const [sectionH4Open, toggleSectionH4Open] = useSectionCollapse('Section H4', true);
  const [sectionH5Open, toggleSectionH5Open] = useSectionCollapse('Section H5', true);
  const [sectionH8Open, toggleSectionH8Open] = useSectionCollapse('Section H8', true);
  const [sectionH9Open, toggleSectionH9Open] = useSectionCollapse('Section H9', true);

  const [internalSectionFilter, setInternalSectionFilter] = useState<HealthSectionFilter>('all');
  const sectionFilter = activeSection ?? internalSectionFilter;
  const setSectionFilter = (next: HealthSectionFilter) => {
    setInternalSectionFilter(next);
    onSectionChange?.(next);
  };
  const [bulkPayeeTarget, setBulkPayeeTarget] = useState<number>(() => payees[0]?.PayeeID ?? 0);
  const [bulkCategoryTarget, setBulkCategoryTarget] = useState<number>(
    () => categories[0]?.CategoryID ?? 0
  );

  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    variant: 'danger' | 'warning';
    onConfirm: () => void;
  }>({
    open: false,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    variant: 'warning',
    onConfirm: () => {},
  });

  const payeeMap = useMemo(() => new Map(payees.map((p) => [p.PayeeID, p])), [payees]);
  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.CategoryID, c])),
    [categories]
  );

  // 1. Referential Integrity (Orphaned Foreign Keys & Invalid Dates)
  const orphanedPayeeTxs = useMemo(
    () => transactions.filter((tx) => tx.PayeeName <= 0 || !payeeMap.has(tx.PayeeName)),
    [transactions, payeeMap]
  );

  const orphanedCategoryTxs = useMemo(
    () => transactions.filter((tx) => tx.Category <= 0 || !categoryMap.has(tx.Category)),
    [transactions, categoryMap]
  );

  const invalidDateTxs = useMemo(
    () => transactions.filter((tx) => !/^\d{4}-\d{2}-\d{2}$/.test(tx.TransDate)),
    [transactions]
  );

  // 2. Currency, Zero/Negative Amounts & FX Conversion Drift
  const fxAudit = useMemo(() => {
    const zeroOrNegative: FxIssueRow[] = [];
    const driftRows: FxIssueRow[] = [];
    let pkrPrimaryCount = 0;
    let usdPrimaryCount = 0;

    for (const tx of transactions) {
      if (tx.RsDollar === '$') usdPrimaryCount += 1;
      else pkrPrimaryCount += 1;

      const lookup = lookupExchangeRateForDate(exchangeRates, tx.TransDate);
      const rate = lookup.rupeesPerDollar > 0 ? lookup.rupeesPerDollar : 0;

      let suggestedAmount = tx.Amount;
      let suggestedAmountInDollar = tx.AmountInDollar;

      if (rate > 0) {
        if (tx.RsDollar === '$') {
          if (tx.AmountInDollar > 0) {
            suggestedAmount = round2(tx.AmountInDollar * rate);
          } else if (tx.Amount > 0) {
            suggestedAmountInDollar = round2(tx.Amount / rate);
          }
        } else {
          if (tx.Amount > 0) {
            suggestedAmountInDollar = round2(tx.Amount / rate);
          } else if (tx.AmountInDollar > 0) {
            suggestedAmount = round2(tx.AmountInDollar * rate);
          }
        }
      }

      if (tx.Amount < 0 || tx.AmountInDollar < 0) {
        zeroOrNegative.push({
          tx,
          expectedRate: rate,
          rateDate: lookup.matchedRate?.ExhDate ?? null,
          impliedRate: null,
          variancePct: null,
          suggestedAmount: Math.abs(suggestedAmount),
          suggestedAmountInDollar: Math.abs(suggestedAmountInDollar),
          kind: 'negative',
        });
        continue;
      }

      if (tx.Amount === 0 || tx.AmountInDollar === 0) {
        zeroOrNegative.push({
          tx,
          expectedRate: rate,
          rateDate: lookup.matchedRate?.ExhDate ?? null,
          impliedRate: null,
          variancePct: null,
          suggestedAmount,
          suggestedAmountInDollar,
          kind: 'missing_or_zero',
        });
        continue;
      }

      if (rate > 0) {
        const impliedRate = tx.Amount / tx.AmountInDollar;
        const variancePct = ((impliedRate - rate) / rate) * 100;
        if (Math.abs(variancePct) > 3) {
          driftRows.push({
            tx,
            expectedRate: rate,
            rateDate: lookup.matchedRate?.ExhDate ?? null,
            impliedRate,
            variancePct,
            suggestedAmount,
            suggestedAmountInDollar,
            kind: 'fx_drift',
          });
        }
      }
    }

    // Exchange rate date coverage check
    let earliestTxDate: string | null = null;
    let latestTxDate: string | null = null;
    for (const tx of transactions) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tx.TransDate)) continue;
      if (!earliestTxDate || tx.TransDate < earliestTxDate) earliestTxDate = tx.TransDate;
      if (!latestTxDate || tx.TransDate > latestTxDate) latestTxDate = tx.TransDate;
    }

    let earliestRateDate: string | null = null;
    let latestRateDate: string | null = null;
    for (const r of exchangeRates) {
      if (!earliestRateDate || r.ExhDate < earliestRateDate) earliestRateDate = r.ExhDate;
      if (!latestRateDate || r.ExhDate > latestRateDate) latestRateDate = r.ExhDate;
    }

    const uncoveredBeforeCount =
      earliestRateDate === null
        ? transactions.length
        : transactions.filter((tx) => tx.TransDate < earliestRateDate).length;

    return {
      zeroOrNegative,
      driftRows,
      pkrPrimaryCount,
      usdPrimaryCount,
      earliestTxDate,
      latestTxDate,
      earliestRateDate,
      latestRateDate,
      uncoveredBeforeCount,
    };
  }, [transactions, exchangeRates]);

  const recoverableZeroSideUpdates = useMemo(() => {
    return fxAudit.zeroOrNegative
      .filter(
        (item) =>
          item.kind === 'missing_or_zero' &&
          (item.tx.Amount > 0 || item.tx.AmountInDollar > 0) &&
          item.suggestedAmount > 0 &&
          item.suggestedAmountInDollar > 0
      )
      .map((item) => ({
        recNo: item.tx.RecNo,
        amount: item.suggestedAmount,
        amountInDollar: item.suggestedAmountInDollar,
      }));
  }, [fxAudit.zeroOrNegative]);

  // 3. Duplicate Transactions & Duplicate / Unused Lists & Whitespace
  const duplicateTxGroups = useMemo(() => {
    const groups = new Map<string, EnrichedTransaction[]>();
    for (const tx of transactions) {
      const key = `${tx.TransDate}|${tx.PayeeName}|${tx.Category}|${tx.RsDollar}|${round2(tx.Amount)}|${round2(tx.AmountInDollar)}`;
      const existing = groups.get(key);
      if (existing) existing.push(tx);
      else groups.set(key, [tx]);
    }
    return Array.from(groups.values())
      .filter((g) => g.length > 1)
      .map((g) => [...g].sort((a, b) => a.RecNo - b.RecNo));
  }, [transactions]);

  const duplicateExtraRecNos = useMemo(() => {
    const extras: number[] = [];
    for (const group of duplicateTxGroups) {
      for (let i = 1; i < group.length; i++) {
        extras.push(group[i].RecNo);
      }
    }
    return extras;
  }, [duplicateTxGroups]);

  const payeeUsageMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const tx of transactions) {
      map.set(tx.PayeeName, (map.get(tx.PayeeName) ?? 0) + 1);
    }
    return map;
  }, [transactions]);

  const categoryUsageMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const tx of transactions) {
      map.set(tx.Category, (map.get(tx.Category) ?? 0) + 1);
    }
    return map;
  }, [transactions]);

  const duplicatePayeeGroups = useMemo(() => {
    const map = new Map<string, PayeeRow[]>();
    for (const p of payees) {
      const norm = p.PayeeName.replace(/\s+/g, ' ').trim().toLowerCase();
      if (!norm) continue;
      const list = map.get(norm);
      if (list) list.push(p);
      else map.set(norm, [p]);
    }
    return Array.from(map.values())
      .filter((g) => g.length > 1)
      .map((g) =>
        [...g].sort((a, b) => {
          const ua = payeeUsageMap.get(a.PayeeID) ?? 0;
          const ub = payeeUsageMap.get(b.PayeeID) ?? 0;
          if (ub !== ua) return ub - ua;
          return a.PayeeID - b.PayeeID;
        })
      );
  }, [payees, payeeUsageMap]);

  const duplicateCategoryGroups = useMemo(() => {
    const map = new Map<string, CategoryRow[]>();
    for (const c of categories) {
      const norm = c.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase();
      if (!norm) continue;
      const list = map.get(norm);
      if (list) list.push(c);
      else map.set(norm, [c]);
    }
    return Array.from(map.values())
      .filter((g) => g.length > 1)
      .map((g) =>
        [...g].sort((a, b) => {
          const ua = categoryUsageMap.get(a.CategoryID) ?? 0;
          const ub = categoryUsageMap.get(b.CategoryID) ?? 0;
          if (ub !== ua) return ub - ua;
          return a.CategoryID - b.CategoryID;
        })
      );
  }, [categories, categoryUsageMap]);

  const unusedPayees = useMemo(
    () => payees.filter((p) => (payeeUsageMap.get(p.PayeeID) ?? 0) === 0),
    [payees, payeeUsageMap]
  );

  const unusedCategories = useMemo(
    () => categories.filter((c) => (categoryUsageMap.get(c.CategoryID) ?? 0) === 0),
    [categories, categoryUsageMap]
  );

  const whitespaceDirtyCounts = useMemo(() => {
    const needsCollapse = (s: string) => s.replace(/\s+/g, ' ').trim() !== s;
    let txNotes = 0;
    for (const tx of transactions) {
      const note2Text = parseNote2Value(tx.Note2).text;
      if (needsCollapse(tx.Note1) || needsCollapse(note2Text)) txNotes += 1;
    }
    let payeeFields = 0;
    for (const p of payees) {
      if (
        needsCollapse(p.PayeeName) ||
        needsCollapse(p.Type) ||
        needsCollapse(p.SubPayee1) ||
        needsCollapse(p.SubPayee2)
      ) {
        payeeFields += 1;
      }
    }
    let catFields = 0;
    for (const c of categories) {
      if (
        needsCollapse(c.CategoryName) ||
        needsCollapse(c.SubCategory1) ||
        needsCollapse(c.SubCategory2)
      ) {
        catFields += 1;
      }
    }
    return {
      txNotes,
      payeeFields,
      catFields,
      total: txNotes + payeeFields + catFields,
    };
  }, [transactions, payees, categories]);

  // 4. Classification Audit
  const categoryClassificationAudit = useMemo(() => {
    const usdByCategory = new Map<number, number>();
    const pkrByCategory = new Map<number, number>();
    for (const tx of transactions) {
      usdByCategory.set(
        tx.Category,
        (usdByCategory.get(tx.Category) ?? 0) + Math.abs(tx.AmountInDollar)
      );
      pkrByCategory.set(
        tx.Category,
        (pkrByCategory.get(tx.Category) ?? 0) + Math.abs(tx.Amount)
      );
    }

    return categories.map((cat) => {
      const count = categoryUsageMap.get(cat.CategoryID) ?? 0;
      const usdVolume = usdByCategory.get(cat.CategoryID) ?? 0;
      const pkrVolume = pkrByCategory.get(cat.CategoryID) ?? 0;
      return {
        category: cat,
        flowType: cat.FlowType,
        count,
        usdVolume,
        pkrVolume,
      };
    });
  }, [categories, transactions, categoryUsageMap]);

  const unassignedFlowCategoryCount = useMemo(
    () => categories.filter((c) => c.FlowType === 'unassigned').length,
    [categories]
  );

  const fleetAnalysis = useMemo(
    () => analyzeFleetAndPayees(transactions, payees, categories),
    [transactions, payees, categories]
  );

  const carCategoryAnalysis = useMemo(
    () => analyzeCarCategoryAssignments(transactions, payees, categories),
    [transactions, payees, categories]
  );

  const payeeAdvisorSummary = useMemo(
    () => analyzePayeesAdvisor(transactions, payees, categories),
    [transactions, payees, categories]
  );

  // Aggregate counts for summary KPIs
  const criticalCount =
    orphanedPayeeTxs.length +
    orphanedCategoryTxs.length +
    invalidDateTxs.length +
    fxAudit.zeroOrNegative.length;

  const warningCount =
    fxAudit.driftRows.length +
    duplicateTxGroups.length +
    duplicatePayeeGroups.length +
    duplicateCategoryGroups.length +
    (fxAudit.uncoveredBeforeCount > 0 ? 1 : 0);

  const cleanupOpportunityCount =
    unusedPayees.length + unusedCategories.length + whitespaceDirtyCounts.total;

  const showSection = (section: Exclude<HealthSectionFilter, 'all'>) =>
    sectionFilter === 'all' || sectionFilter === section;

  const effectiveBulkPayee = payeeMap.has(bulkPayeeTarget)
    ? bulkPayeeTarget
    : (payees[0]?.PayeeID ?? 0);
  const effectiveBulkCategory = categoryMap.has(bulkCategoryTarget)
    ? bulkCategoryTarget
    : (categories[0]?.CategoryID ?? 0);

  const handleExportHealthSummaryCsv = () => {
    downloadCsv(
      `section-h1-data-health-summary-${getTodayISO()}.csv`,
      ['Metric', 'Count', 'Status', 'Details'],
      [
        [
          'SQLite Records Audited',
          transactions.length,
          `${tableSchemas.length} tables`,
          `${payees.length} payees · ${categories.length} categories · ${exchangeRates.length} FX rates`,
        ],
        [
          'Critical Integrity Issues',
          criticalCount,
          criticalCount > 0 ? 'Action needed' : 'Clean',
          `${orphanedPayeeTxs.length} orphaned payee FKs · ${orphanedCategoryTxs.length} orphaned category FKs · ${invalidDateTxs.length} invalid dates · ${fxAudit.zeroOrNegative.length} zero/negative amounts`,
        ],
        [
          'FX Drift & Duplicates',
          warningCount,
          warningCount > 0 ? 'Review' : 'Nominal',
          `${fxAudit.driftRows.length} FX variance >3% · ${duplicateTxGroups.length} dup tx groups · ${duplicatePayeeGroups.length} dup payee groups · ${duplicateCategoryGroups.length} dup cat groups`,
        ],
        [
          'Hygiene & Unused Items',
          cleanupOpportunityCount,
          'Optional cleanup',
          `${unusedPayees.length} unused payees · ${unusedCategories.length} unused categories · ${whitespaceDirtyCounts.total} whitespace rows`,
        ],
        [
          'Unassigned Category Flow Types',
          unassignedFlowCategoryCount,
          unassignedFlowCategoryCount > 0 ? 'Needs classification' : 'Clean',
          `${categories.length - unassignedFlowCategoryCount} explicitly classified`,
        ],
        [
          'Payee Advisor Attention Needed',
          payeeAdvisorSummary.counts.mergeGroupCount + payeeAdvisorSummary.counts.needsAttentionCount,
          'Advisory',
          `${payeeAdvisorSummary.counts.mergeGroupCount} merge clusters · ${payeeAdvisorSummary.counts.needsAttentionCount} metadata suggestions`,
        ],
      ]
    );
  };

  const handleExportReferentialCsv = () => {
    const rows: Array<Array<string | number>> = [];
    for (const tx of orphanedPayeeTxs) {
      rows.push([
        'Orphaned Payee FK',
        tx.RecNo,
        tx.TransDate,
        tx.PayeeName,
        tx.resolvedPayeeName,
        tx.Category,
        tx.resolvedCategoryName,
        tx.Amount.toFixed(2),
        tx.AmountInDollar.toFixed(2),
        tx.Note1,
      ]);
    }
    for (const tx of orphanedCategoryTxs) {
      rows.push([
        'Orphaned Category FK',
        tx.RecNo,
        tx.TransDate,
        tx.PayeeName,
        tx.resolvedPayeeName,
        tx.Category,
        tx.resolvedCategoryName,
        tx.Amount.toFixed(2),
        tx.AmountInDollar.toFixed(2),
        tx.Note1,
      ]);
    }
    for (const tx of invalidDateTxs) {
      rows.push([
        'Invalid Date',
        tx.RecNo,
        tx.TransDate,
        tx.PayeeName,
        tx.resolvedPayeeName,
        tx.Category,
        tx.resolvedCategoryName,
        tx.Amount.toFixed(2),
        tx.AmountInDollar.toFixed(2),
        tx.Note1,
      ]);
    }
    downloadCsv(
      `section-h3-referential-integrity-${getTodayISO()}.csv`,
      [
        'IssueType',
        'RecNo',
        'TransDate',
        'PayeeID',
        'PayeeName',
        'CategoryID',
        'CategoryName',
        'AmountPKR',
        'AmountUSD',
        'Note1',
      ],
      rows
    );
  };

  const handleExportFxAuditCsv = () => {
    const allFxRows = [...fxAudit.zeroOrNegative, ...fxAudit.driftRows];
    downloadCsv(
      `section-h4-currency-fx-audit-${getTodayISO()}.csv`,
      [
        'IssueType',
        'RecNo',
        'TransDate',
        'PayeeName',
        'CategoryName',
        'PrimaryCurrency',
        'AmountPKR',
        'AmountUSD',
        'ExpectedRate',
        'RateDate',
        'ImpliedRate',
        'VariancePct',
        'SuggestedPKR',
        'SuggestedUSD',
      ],
      allFxRows.map((item) => [
        item.kind === 'negative'
          ? 'Negative Amount'
          : item.kind === 'missing_or_zero'
            ? 'Missing or Zero Amount'
            : 'FX Drift (>3%)',
        item.tx.RecNo,
        item.tx.TransDate,
        item.tx.resolvedPayeeName,
        item.tx.resolvedCategoryName,
        item.tx.RsDollar,
        item.tx.Amount.toFixed(2),
        item.tx.AmountInDollar.toFixed(2),
        item.expectedRate > 0 ? item.expectedRate.toFixed(2) : '',
        item.rateDate ?? '',
        item.impliedRate !== null ? item.impliedRate.toFixed(2) : '',
        item.variancePct !== null ? `${item.variancePct.toFixed(2)}%` : '',
        item.suggestedAmount.toFixed(2),
        item.suggestedAmountInDollar.toFixed(2),
      ])
    );
  };

  const handleExportHygieneCsv = () => {
    const rows: Array<Array<string | number>> = [];
    duplicateTxGroups.forEach((group, idx) => {
      for (const tx of group) {
        rows.push([
          'Duplicate Transaction',
          `Group #${idx + 1}`,
          tx.RecNo,
          tx.TransDate,
          `${tx.resolvedPayeeName} / ${tx.resolvedCategoryName}`,
          group.length,
          tx.Amount.toFixed(2),
          tx.AmountInDollar.toFixed(2),
        ]);
      }
    });
    duplicatePayeeGroups.forEach((group, idx) => {
      for (const p of group) {
        rows.push([
          'Duplicate Payee Name',
          `Group #${idx + 1}`,
          p.PayeeID,
          p.PayeeName,
          [p.Type, p.SubPayee1, p.SubPayee2].filter(Boolean).join(' · '),
          payeeUsageMap.get(p.PayeeID) ?? 0,
          '',
          '',
        ]);
      }
    });
    duplicateCategoryGroups.forEach((group, idx) => {
      for (const c of group) {
        rows.push([
          'Duplicate Category Name',
          `Group #${idx + 1}`,
          c.CategoryID,
          c.CategoryName,
          [c.SubCategory1, c.SubCategory2].filter(Boolean).join(' · '),
          categoryUsageMap.get(c.CategoryID) ?? 0,
          '',
          '',
        ]);
      }
    });
    for (const p of unusedPayees) {
      rows.push([
        'Unused Payee',
        '0 tx',
        p.PayeeID,
        p.PayeeName,
        [p.Type, p.SubPayee1, p.SubPayee2].filter(Boolean).join(' · '),
        0,
        '',
        '',
      ]);
    }
    for (const c of unusedCategories) {
      rows.push([
        'Unused Category',
        '0 tx',
        c.CategoryID,
        c.CategoryName,
        [c.SubCategory1, c.SubCategory2].filter(Boolean).join(' · '),
        0,
        '',
        '',
      ]);
    }
    downloadCsv(
      `section-h5-duplicates-hygiene-${getTodayISO()}.csv`,
      ['Category', 'Group', 'ID_or_RecNo', 'NameOrDate', 'Details', 'UsageOrGroupSize', 'AmountPKR', 'AmountUSD'],
      rows
    );
  };

  const handleExportClassificationCsv = () => {
    downloadCsv(
      `section-h8-category-flow-types-${getTodayISO()}.csv`,
      [
        'CategoryID',
        'CategoryName',
        'ParentID',
        'SubCategory1',
        'SubCategory2',
        'FlowType',
        'Entries',
        'PKRVolume',
        'USDVolume',
      ],
      categoryClassificationAudit.map((row) => [
        row.category.CategoryID,
        row.category.CategoryName,
        row.category.ParentID,
        row.category.SubCategory1,
        row.category.SubCategory2,
        getFlowTypeLabel(row.flowType),
        row.count,
        row.pkrVolume.toFixed(2),
        row.usdVolume.toFixed(2),
      ])
    );
  };

  const handleExportSchemaCsv = () => {
    downloadCsv(
      `section-h9-sqlite-schema-${getTodayISO()}.csv`,
      ['TableName', 'Role', 'RowCount', 'Columns'],
      tableSchemas.map((tbl) => [
        tbl.name,
        tbl.isCore ? 'Core Ledger Table' : 'Extra (Preserved Untouched)',
        tbl.rowCount,
        tbl.columns.map((c) => `${c.name}${c.pk ? ' (PK)' : ''}`).join(', '),
      ])
    );
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Grid */}
      <section
        aria-label="Data Health Summary"
        className="rounded-xl border-2 border-slate-800 bg-white shadow-xs"
      >
        <SectionLabel
          code="Section H1"
          title="Data Health Summary"
          onExportCsv={handleExportHealthSummaryCsv}
          isOpen={sectionH1Open}
          onToggleOpen={toggleSectionH1Open}
          collapsedSummary={`${transactions.length} tx · ${criticalCount} critical · ${warningCount} drift/dups · ${carCategoryAnalysis.counts.unassignedMaintCount} unassigned subcat`}
        />
        {sectionH1Open && (
        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>SQLite Records Audited</span>
            <span className="tabular-nums">{tableSchemas.length} tables</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {transactions.length.toLocaleString()}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {payees.length} payees · {categories.length} categories · {exchangeRates.length} FX rates
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Critical Integrity Issues</span>
            <span
              className={`font-medium ${
                criticalCount > 0 ? 'text-red-600' : 'text-emerald-700'
              }`}
            >
              {criticalCount > 0 ? 'Action needed' : 'Clean'}
            </span>
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums ${
              criticalCount > 0 ? 'text-red-600' : 'text-emerald-700'
            }`}
          >
            {criticalCount}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {orphanedPayeeTxs.length + orphanedCategoryTxs.length} broken FKs ·{' '}
            {fxAudit.zeroOrNegative.length} zero/negative amounts
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>FX Drift & Duplicates</span>
            <span
              className={`font-medium ${
                warningCount > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {warningCount > 0 ? 'Review' : 'Nominal'}
            </span>
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums ${
              warningCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {warningCount}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {fxAudit.driftRows.length} FX variance &gt;3% · {duplicateTxGroups.length} dup tx groups
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Hygiene & Unused Items</span>
            <span className="tabular-nums">Optional cleanup</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {cleanupOpportunityCount}
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {unusedPayees.length + unusedCategories.length} unused lists ·{' '}
            {whitespaceDirtyCounts.total} whitespace ·{' '}
            <button
              type="button"
              onClick={() => {
                setSectionFilter('car_categories');
                broadcastSectionsOpen(true, ['Section H6B']);
              }}
              className={`font-medium hover:underline ${
                carCategoryAnalysis.counts.unassignedMaintCount > 0
                  ? 'text-amber-700'
                  : 'text-slate-600'
              }`}
              title="Open Car Categories & Unassigned Subcat (Section H6B)"
            >
              {carCategoryAnalysis.counts.unassignedMaintCount} unassigned subcat
            </button>
          </p>
        </div>
        </div>
        )}
      </section>

      {/* Diagnostic Scope Toolbar */}
      <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
        <SectionLabel
          code="Section H2"
          title="Diagnostic Scope & Quick Actions"
          onExportCsv={handleExportHealthSummaryCsv}
          exportTitle="Export Data Health Summary as CSV"
          isOpen={sectionH2Open}
          onToggleOpen={toggleSectionH2Open}
          onExpandAll={() => broadcastSectionsOpen(true, HEALTH_ALL_KEYS)}
          onCollapseAll={() => broadcastSectionsOpen(false, HEALTH_COLLAPSE_ALL_KEYS)}
        />
        {sectionH2Open && (
        <div className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'all', label: 'All Checks' },
              {
                id: 'referential',
                label: `Links & FKs (${orphanedPayeeTxs.length + orphanedCategoryTxs.length})`,
              },
              {
                id: 'currency',
                label: `Amounts & FX (${fxAudit.zeroOrNegative.length + fxAudit.driftRows.length})`,
              },
              {
                id: 'duplicates',
                label: `Duplicates & Hygiene (${duplicateTxGroups.length + duplicatePayeeGroups.length + duplicateCategoryGroups.length + unusedPayees.length + unusedCategories.length})`,
              },
              {
                id: 'vehicles',
                label: `Fleet Payees (${fleetAnalysis.fragmentationSummary.totalVehiclePayees})`,
              },
              {
                id: 'car_categories',
                label:
                  carCategoryAnalysis.counts.pendingHighCount +
                    carCategoryAnalysis.counts.needsReviewCount +
                    carCategoryAnalysis.counts.maintenanceSplitCount +
                    carCategoryAnalysis.counts.unassignedMaintCount >
                  0
                    ? `Car Categories (${
                        carCategoryAnalysis.counts.pendingHighCount +
                        carCategoryAnalysis.counts.needsReviewCount +
                        carCategoryAnalysis.counts.maintenanceSplitCount +
                        carCategoryAnalysis.counts.unassignedMaintCount
                      } to review)`
                    : `Car Categories (${carCategoryAnalysis.counts.assignedCount})`,
              },
              {
                id: 'payee_advisor',
                label:
                  payeeAdvisorSummary.counts.mergeGroupCount +
                    payeeAdvisorSummary.counts.needsAttentionCount >
                  0
                    ? `Payee Advisor (${payeeAdvisorSummary.counts.mergeGroupCount + payeeAdvisorSummary.counts.needsAttentionCount})`
                    : 'Payee Advisor',
              },
              {
                id: 'classification',
                label:
                  unassignedFlowCategoryCount > 0
                    ? `Flow Types (${unassignedFlowCategoryCount} unassigned)`
                    : 'Flow Types & Schema',
              },
            ] as Array<{ id: HealthSectionFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSectionFilter(tab.id)}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                sectionFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {whitespaceDirtyCounts.total > 0 && (
            <button
              type="button"
              onClick={onTrimWhitespace}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5 text-teal-700" />
              <span>Trim Whitespace ({whitespaceDirtyCounts.total})</span>
            </button>
          )}
          {recoverableZeroSideUpdates.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setConfirmDialog({
                  open: true,
                  title: 'Recalculate Missing Currency Sides?',
                  message: `Fill missing Rs or $ amounts on ${recoverableZeroSideUpdates.length} transaction(s) using the closest historical rate in tblRsDollarExchange.`,
                  confirmLabel: `Fix ${recoverableZeroSideUpdates.length} Row(s)`,
                  variant: 'warning',
                  onConfirm: () => {
                    onBulkRecalculateFx(
                      recoverableZeroSideUpdates,
                      'Recalculated missing PKR/USD side using historical rates.'
                    );
                    setConfirmDialog((prev) => ({ ...prev, open: false }));
                  },
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Fill Missing FX ({recoverableZeroSideUpdates.length})</span>
            </button>
          )}
          {carCategoryAnalysis.counts.unassignedMaintCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSectionFilter('car_categories');
                broadcastSectionsOpen(true, ['Section H6B']);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Unassigned Subcat ({carCategoryAnalysis.counts.unassignedMaintCount})</span>
            </button>
          )}
        </div>
        </div>
        )}
      </section>

      {/* SECTION 1: Referential Integrity & Broken Foreign Keys */}
      {showSection('referential') && (
        <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
          <SectionLabel
            code="Section H3"
            title="Referential Integrity & Broken Links"
            onExportCsv={handleExportReferentialCsv}
            exportDisabled={
              orphanedPayeeTxs.length + orphanedCategoryTxs.length + invalidDateTxs.length === 0
            }
            isOpen={sectionH3Open}
            onToggleOpen={toggleSectionH3Open}
            collapsedSummary={`${orphanedPayeeTxs.length + orphanedCategoryTxs.length} broken FKs · ${invalidDateTxs.length} invalid dates`}
          />
          {sectionH3Open && (
          <>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Referential Integrity & Orphaned Foreign Keys
              </h2>
              <p className="text-xs text-slate-500">
                Checks tblData20252026 rows whose PayeeName or Category IDs do not exist in
                tblPayees or tblCategory
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs font-medium">
              {orphanedPayeeTxs.length + orphanedCategoryTxs.length + invalidDateTxs.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>All foreign keys and dates valid</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-red-600">
                  <ShieldAlert className="h-4 w-4" />
                  <span className="tabular-nums">
                    {orphanedPayeeTxs.length} broken payee · {orphanedCategoryTxs.length} broken
                    category · {invalidDateTxs.length} invalid date
                  </span>
                </span>
              )}
            </div>
          </div>

          {orphanedPayeeTxs.length > 0 && (
            <div className="border-t border-slate-100 px-5 py-4">
              <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs font-semibold text-slate-800">
                  Unresolved Payee IDs ({orphanedPayeeTxs.length} transactions)
                </div>
                {payees.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Bulk target payee"
                      value={effectiveBulkPayee}
                      onChange={(e) => setBulkPayeeTarget(Number(e.target.value))}
                      className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                    >
                      {payees.map((p) => (
                        <option key={p.PayeeID} value={p.PayeeID}>
                          {p.PayeeName} (#{p.PayeeID})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDialog({
                          open: true,
                          title: 'Bulk Reassign Orphaned Payees?',
                          message: `Assign all ${orphanedPayeeTxs.length} transaction(s) with missing Payee IDs to "${payeeMap.get(effectiveBulkPayee)?.PayeeName ?? `#${effectiveBulkPayee}`}".`,
                          confirmLabel: 'Reassign All',
                          variant: 'warning',
                          onConfirm: () => {
                            onBulkReassignFK(
                              'PayeeName',
                              orphanedPayeeTxs.map((t) => t.RecNo),
                              effectiveBulkPayee
                            );
                            setConfirmDialog((prev) => ({ ...prev, open: false }));
                          },
                        })
                      }
                      className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                    >
                      Reassign All Orphaned Payees
                    </button>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                      <th className="py-2 pr-3 font-medium">RecNo</th>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Broken Payee ID</th>
                      <th className="px-3 py-2 font-medium">Notes</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      <th className="py-2 pl-3 font-medium">Assign Valid Payee</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300">
                    {orphanedPayeeTxs.slice(0, 50).map((tx) => (
                      <tr key={`op-${tx.RecNo}`} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono text-slate-600 tabular-nums">
                          #{tx.RecNo}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {formatDateAlpha(tx.TransDate)}
                        </td>
                        <td className="px-3 py-2 font-mono text-red-600 tabular-nums">
                          PayeeID {tx.PayeeName} (missing)
                        </td>
                        <td className="max-w-[240px] truncate px-3 py-2 text-slate-600">
                          {tx.Note1 || getNote2PlainTextSummary(tx.Note2) || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-800 tabular-nums whitespace-nowrap">
                          <div>{formatPKRWhole(tx.Amount)}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatUSDWhole(tx.AmountInDollar)}
                          </div>
                        </td>
                        <td className="py-2 pl-3">
                          <select
                            aria-label={`Assign payee for transaction #${tx.RecNo}`}
                            value=""
                            onChange={(e) => {
                              const id = Number(e.target.value);
                              if (id > 0) onInlineUpdateFK(tx.RecNo, 'PayeeName', id);
                            }}
                            className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800"
                          >
                            <option value="">Select payee...</option>
                            {payees.map((p) => (
                              <option key={p.PayeeID} value={p.PayeeID}>
                                {p.PayeeName}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {orphanedPayeeTxs.length > 50 && (
                  <p className="mt-2 text-xs text-slate-500">
                    Showing first 50 of {orphanedPayeeTxs.length} rows. Use bulk reassign above to
                    fix all at once.
                  </p>
                )}
              </div>
            </div>
          )}

          {orphanedCategoryTxs.length > 0 && (
            <div className="border-t border-slate-100 px-5 py-4">
              <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs font-semibold text-slate-800">
                  Unresolved Category IDs ({orphanedCategoryTxs.length} transactions)
                </div>
                {categories.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Bulk target category"
                      value={effectiveBulkCategory}
                      onChange={(e) => setBulkCategoryTarget(Number(e.target.value))}
                      className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                    >
                      {categories.map((c) => (
                        <option key={c.CategoryID} value={c.CategoryID}>
                          {c.CategoryName} (#{c.CategoryID})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDialog({
                          open: true,
                          title: 'Bulk Reassign Orphaned Categories?',
                          message: `Assign all ${orphanedCategoryTxs.length} transaction(s) with missing Category IDs to "${categoryMap.get(effectiveBulkCategory)?.CategoryName ?? `#${effectiveBulkCategory}`}".`,
                          confirmLabel: 'Reassign All',
                          variant: 'warning',
                          onConfirm: () => {
                            onBulkReassignFK(
                              'Category',
                              orphanedCategoryTxs.map((t) => t.RecNo),
                              effectiveBulkCategory
                            );
                            setConfirmDialog((prev) => ({ ...prev, open: false }));
                          },
                        })
                      }
                      className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                    >
                      Reassign All Orphaned Categories
                    </button>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                      <th className="py-2 pr-3 font-medium">RecNo</th>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Broken Category ID</th>
                      <th className="px-3 py-2 font-medium">Payee</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      <th className="py-2 pl-3 font-medium">Assign Valid Category</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300">
                    {orphanedCategoryTxs.slice(0, 50).map((tx) => (
                      <tr key={`oc-${tx.RecNo}`} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono text-slate-600 tabular-nums">
                          #{tx.RecNo}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {formatDateAlpha(tx.TransDate)}
                        </td>
                        <td className="px-3 py-2 font-mono text-red-600 tabular-nums">
                          CategoryID {tx.Category} (missing)
                        </td>
                        <td className="px-3 py-2 text-slate-700">{tx.resolvedPayeeName}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-800 tabular-nums whitespace-nowrap">
                          <div>{formatPKRWhole(tx.Amount)}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatUSDWhole(tx.AmountInDollar)}
                          </div>
                        </td>
                        <td className="py-2 pl-3">
                          <select
                            aria-label={`Assign category for transaction #${tx.RecNo}`}
                            value=""
                            onChange={(e) => {
                              const id = Number(e.target.value);
                              if (id > 0) onInlineUpdateFK(tx.RecNo, 'Category', id);
                            }}
                            className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800"
                          >
                            <option value="">Select category...</option>
                            {categories.map((c) => (
                              <option key={c.CategoryID} value={c.CategoryID}>
                                {c.CategoryName}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          </>
          )}
        </section>
      )}

      {/* SECTION 2: Currency, Zero/Negative Amounts & FX Conversion Drift */}
      {showSection('currency') && (
        <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
          <SectionLabel
            code="Section H4"
            title="Currency Consistency & FX Drift"
            onExportCsv={handleExportFxAuditCsv}
            exportDisabled={fxAudit.zeroOrNegative.length + fxAudit.driftRows.length === 0}
            isOpen={sectionH4Open}
            onToggleOpen={toggleSectionH4Open}
            collapsedSummary={`${fxAudit.zeroOrNegative.length} zero/neg · ${fxAudit.driftRows.length} FX drift`}
          />
          {sectionH4Open && (
          <>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Currency Consistency, Zero Amounts & FX Drift
              </h2>
              <p className="text-xs text-slate-500">
                Audits Rs / $ pairs against tblRsDollarExchange historical rates and flags #REF!
                zeroed or negative values
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="text-slate-600 tabular-nums">
                {fxAudit.pkrPrimaryCount} Rs entries · {fxAudit.usdPrimaryCount} $ entries
              </span>
              {fxAudit.uncoveredBeforeCount > 0 && (
                <button
                  type="button"
                  onClick={onNavigateToRates}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>
                    {fxAudit.uncoveredBeforeCount} tx precede earliest FX rate — Import Rates
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Zero / Negative Amounts */}
          <div className="border-t border-slate-100 px-5 py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800">
                Zero, Missing, or Negative Amounts ({fxAudit.zeroOrNegative.length})
              </div>
              {recoverableZeroSideUpdates.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmDialog({
                      open: true,
                      title: 'Recalculate Missing Currency Values?',
                      message: `Populate the missing 0 PKR or USD value on ${recoverableZeroSideUpdates.length} row(s) using tblRsDollarExchange.`,
                      confirmLabel: 'Recalculate Missing Side',
                      variant: 'warning',
                      onConfirm: () => {
                        onBulkRecalculateFx(
                          recoverableZeroSideUpdates,
                          'Populated missing PKR/USD side from historical exchange rates.'
                        );
                        setConfirmDialog((prev) => ({ ...prev, open: false }));
                      },
                    })
                  }
                  className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Auto-Fill {recoverableZeroSideUpdates.length} Recoverable Row(s)
                </button>
              )}
            </div>

            {fxAudit.zeroOrNegative.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                <span>Every transaction has positive Amount and AmountInDollar values.</span>
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                      <th className="py-2 pr-3 font-medium">RecNo</th>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Payee / Category</th>
                      <th className="px-3 py-2 text-right font-medium">Stored Rs</th>
                      <th className="px-3 py-2 text-right font-medium">Stored $</th>
                      <th className="px-3 py-2 text-right font-medium">Suggested Fix</th>
                      <th className="py-2 pl-3 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300">
                    {fxAudit.zeroOrNegative.slice(0, 50).map((item) => (
                      <tr key={`zn-${item.tx.RecNo}`} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono text-slate-600 tabular-nums">
                          #{item.tx.RecNo}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {formatDateAlpha(item.tx.TransDate)}
                        </td>
                        <td className="px-3 py-2 text-slate-700">
                          {item.tx.resolvedPayeeName} ·{' '}
                          <span className="text-slate-500">{item.tx.resolvedCategoryName}</span>
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono tabular-nums ${
                            item.tx.Amount <= 0 ? 'font-semibold text-red-600' : 'text-slate-800'
                          }`}
                        >
                          {formatPKRWhole(item.tx.Amount)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono tabular-nums ${
                            item.tx.AmountInDollar <= 0
                              ? 'font-semibold text-red-600'
                              : 'text-slate-800'
                          }`}
                        >
                          {formatUSDWhole(item.tx.AmountInDollar)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-teal-800 tabular-nums">
                          {item.suggestedAmount > 0 && item.suggestedAmountInDollar > 0
                            ? `${formatPKRWhole(item.suggestedAmount)} / ${formatUSDWhole(item.suggestedAmountInDollar)}`
                            : 'Manual edit needed'}
                        </td>
                        <td className="py-2 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {item.suggestedAmount > 0 && item.suggestedAmountInDollar > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  onBulkRecalculateFx(
                                    [
                                      {
                                        recNo: item.tx.RecNo,
                                        amount: item.suggestedAmount,
                                        amountInDollar: item.suggestedAmountInDollar,
                                      },
                                    ],
                                    `Fixed amounts on transaction #${item.tx.RecNo}.`
                                  )
                                }
                                className="rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                              >
                                Apply Fix
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onEditTransaction(item.tx)}
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                              title="Edit transaction"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* FX Conversion Drift */}
          <div className="border-t border-slate-100 px-5 py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  FX Rate Variance &gt; 3% ({fxAudit.driftRows.length})
                </div>
                <p className="text-xs text-slate-500">
                  Rows where implied Rs/$ differs by more than 3% from the historical exchange rate
                  (may reflect custom bank rates or stale conversions)
                </p>
              </div>
              {fxAudit.driftRows.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmDialog({
                      open: true,
                      title: 'Recalculate Secondary Currency on All Drifted Rows?',
                      message: `Recompute the converted currency column on ${fxAudit.driftRows.length} row(s) while keeping each row's primary currency (${fxAudit.pkrPrimaryCount} Rs / ${fxAudit.usdPrimaryCount} $) intact.`,
                      confirmLabel: `Recalculate ${fxAudit.driftRows.length} Row(s)`,
                      variant: 'warning',
                      onConfirm: () => {
                        onBulkRecalculateFx(
                          fxAudit.driftRows.map((d) => ({
                            recNo: d.tx.RecNo,
                            amount: d.suggestedAmount,
                            amountInDollar: d.suggestedAmountInDollar,
                          })),
                          `Recalculated ${fxAudit.driftRows.length} drifted transaction(s) from tblRsDollarExchange.`
                        );
                        setConfirmDialog((prev) => ({ ...prev, open: false }));
                      },
                    })
                  }
                  className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Align All to Historical Rate
                </button>
              )}
            </div>

            {fxAudit.driftRows.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                <span>All non-zero transactions are within 3% of historical exchange rates.</span>
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                      <th className="py-2 pr-3 font-medium">RecNo</th>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Primary</th>
                      <th className="px-3 py-2 text-right font-medium">Stored Rs</th>
                      <th className="px-3 py-2 text-right font-medium">Stored $</th>
                      <th className="px-3 py-2 text-right font-medium">Implied vs Table Rate</th>
                      <th className="py-2 pl-3 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300">
                    {fxAudit.driftRows.slice(0, 50).map((item) => (
                      <tr key={`dr-${item.tx.RecNo}`} className="hover:bg-slate-50/70">
                        <td className="py-2 pr-3 font-mono text-slate-600 tabular-nums">
                          #{item.tx.RecNo}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {formatDateAlpha(item.tx.TransDate)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700">{item.tx.RsDollar}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-800 tabular-nums">
                          {formatPKRWhole(item.tx.Amount)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-800 tabular-nums">
                          {formatUSDWhole(item.tx.AmountInDollar)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          <span className="text-amber-700">
                            {formatRate(item.impliedRate ?? 0)}
                          </span>{' '}
                          <span className="text-slate-400">vs</span>{' '}
                          <span className="text-slate-700">{formatRate(item.expectedRate)}</span>{' '}
                          <span className="text-red-600">
                            ({(item.variancePct ?? 0) > 0 ? '+' : ''}
                            {(item.variancePct ?? 0).toFixed(1)}%)
                          </span>
                        </td>
                        <td className="py-2 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              onBulkRecalculateFx(
                                [
                                  {
                                    recNo: item.tx.RecNo,
                                    amount: item.suggestedAmount,
                                    amountInDollar: item.suggestedAmountInDollar,
                                  },
                                ],
                                `Aligned #${item.tx.RecNo} to historical rate ${formatRate(item.expectedRate)}.`
                              )
                            }
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Sync Rate
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </>
          )}
        </section>
      )}

      {/* SECTION 3: Duplicates, Merges & List Hygiene */}
      {showSection('duplicates') && (
        <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
          <SectionLabel
            code="Section H5"
            title="Duplicate Detection & List Hygiene"
            onExportCsv={handleExportHygieneCsv}
            exportDisabled={
              duplicateTxGroups.length +
                duplicatePayeeGroups.length +
                duplicateCategoryGroups.length +
                unusedPayees.length +
                unusedCategories.length ===
              0
            }
            isOpen={sectionH5Open}
            onToggleOpen={toggleSectionH5Open}
            collapsedSummary={`${duplicateTxGroups.length} dup tx · ${unusedPayees.length + unusedCategories.length} unused`}
          />
          {sectionH5Open && (
          <>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Duplicate Detection & List Hygiene
              </h2>
              <p className="text-xs text-slate-500">
                Identifies exact-match transaction duplicates, colliding payee/category names, and
                unreferenced list items
              </p>
            </div>
            {duplicateExtraRecNos.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setConfirmDialog({
                    open: true,
                    title: 'Remove Extra Duplicate Transactions?',
                    message: `Keep the lowest RecNo in each of the ${duplicateTxGroups.length} duplicate group(s) and delete ${duplicateExtraRecNos.length} extra duplicate row(s). Export your .db first if unsure.`,
                    confirmLabel: `Delete ${duplicateExtraRecNos.length} Duplicate(s)`,
                    variant: 'danger',
                    onConfirm: () => {
                      onBulkDeleteTransactions(duplicateExtraRecNos);
                      setConfirmDialog((prev) => ({ ...prev, open: false }));
                    },
                  })
                }
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Keep Earliest & Delete {duplicateExtraRecNos.length} Extra</span>
              </button>
            )}
          </div>

          {/* Duplicate Transactions */}
          <div className="border-t border-slate-100 px-5 py-4">
            <div className="mb-3 text-xs font-semibold text-slate-800">
              Potential Duplicate Transactions ({duplicateTxGroups.length} group
              {duplicateTxGroups.length === 1 ? '' : 's'})
            </div>
            {duplicateTxGroups.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                <span>No identical (Date + Payee + Category + Amount) duplicates found.</span>
              </p>
            ) : (
              <div className="space-y-3">
                {duplicateTxGroups.slice(0, 25).map((group, gIdx) => (
                  <div key={`dup-g-${gIdx}`} className="rounded-lg border border-slate-200 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span className="font-medium text-slate-800">
                        {formatDateAlpha(group[0].TransDate)} · {group[0].resolvedPayeeName} ·{' '}
                        {group[0].resolvedCategoryName}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatPKRWhole(group[0].Amount)} / {formatUSDWhole(group[0].AmountInDollar)}{' '}
                        ({group.length} copies)
                      </span>
                    </div>
                    <div className="divide-y divide-slate-300">
                      {group.map((tx, idx) => (
                        <div
                          key={tx.RecNo}
                          className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs"
                        >
                          <div className="flex items-center gap-3 text-slate-600">
                            <span className="font-mono text-slate-800 tabular-nums">
                              RecNo #{tx.RecNo}
                            </span>
                            <span>{tx.Note1 || getNote2PlainTextSummary(tx.Note2) || 'No notes'}</span>
                            {idx === 0 && (
                              <span className="font-medium text-teal-700">Original (earliest)</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDialog({
                                open: true,
                                title: `Delete Duplicate Transaction #${tx.RecNo}?`,
                                message: `Remove duplicate entry #${tx.RecNo} (${formatDateAlpha(tx.TransDate)}, ${tx.resolvedPayeeName}) from tblData20252026?`,
                                confirmLabel: 'Delete Row',
                                variant: 'danger',
                                onConfirm: () => {
                                  onDeleteTransaction(tx.RecNo);
                                  setConfirmDialog((prev) => ({ ...prev, open: false }));
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Delete</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Duplicate Payees & Categories */}
          <div className="grid grid-cols-1 divide-y divide-slate-100 border-t border-slate-100 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            <div className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-800">
                  Duplicate Payee Names ({duplicatePayeeGroups.length})
                </div>
                {unusedPayees.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDialog({
                        open: true,
                        title: `Prune ${unusedPayees.length} Unused Payee(s)?`,
                        message: `Remove all payees with 0 transactions in tblData20252026.`,
                        confirmLabel: `Prune ${unusedPayees.length} Payee(s)`,
                        variant: 'warning',
                        onConfirm: () => {
                          onPruneUnusedPayees(unusedPayees.map((p) => p.PayeeID));
                          setConfirmDialog((prev) => ({ ...prev, open: false }));
                        },
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Eraser className="h-3 w-3" />
                    <span>Prune {unusedPayees.length} Unused</span>
                  </button>
                )}
              </div>

              {duplicatePayeeGroups.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No case/whitespace-colliding payees detected.{' '}
                  {unusedPayees.length > 0
                    ? `${unusedPayees.length} unused payee(s) can be pruned.`
                    : 'All payees are actively referenced.'}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {duplicatePayeeGroups.map((group, idx) => {
                    const primary = group[0];
                    return (
                      <div
                        key={`dp-${idx}`}
                        className="rounded-lg border border-slate-200 p-3 text-xs"
                      >
                        <div className="font-medium text-slate-900">
                          Primary: {primary.PayeeName}{' '}
                          <span className="font-mono text-slate-500">
                            (#{primary.PayeeID} · {payeeUsageMap.get(primary.PayeeID) ?? 0} tx)
                          </span>
                        </div>
                        <div className="mt-2 space-y-1.5">
                          {group.slice(1).map((dup) => (
                            <div
                              key={dup.PayeeID}
                              className="flex items-center justify-between gap-2 text-slate-600"
                            >
                              <span>
                                {dup.PayeeName}{' '}
                                <span className="font-mono text-slate-400">
                                  (#{dup.PayeeID} · {payeeUsageMap.get(dup.PayeeID) ?? 0} tx)
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => onMergePayee(primary.PayeeID, dup.PayeeID)}
                                className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                              >
                                <GitMerge className="h-3 w-3" />
                                <span>Merge into #{primary.PayeeID}</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-800">
                  Duplicate Category Names ({duplicateCategoryGroups.length})
                </div>
                {unusedCategories.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDialog({
                        open: true,
                        title: `Prune ${unusedCategories.length} Unused Categor${unusedCategories.length === 1 ? 'y' : 'ies'}?`,
                        message: `Remove all categories with 0 transactions in tblData20252026.`,
                        confirmLabel: `Prune ${unusedCategories.length} Categor${unusedCategories.length === 1 ? 'y' : 'ies'}`,
                        variant: 'warning',
                        onConfirm: () => {
                          onPruneUnusedCategories(unusedCategories.map((c) => c.CategoryID));
                          setConfirmDialog((prev) => ({ ...prev, open: false }));
                        },
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Eraser className="h-3 w-3" />
                    <span>Prune {unusedCategories.length} Unused</span>
                  </button>
                )}
              </div>

              {duplicateCategoryGroups.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No case/whitespace-colliding categories detected.{' '}
                  {unusedCategories.length > 0
                    ? `${unusedCategories.length} unused categor${unusedCategories.length === 1 ? 'y' : 'ies'} can be pruned.`
                    : 'All categories are actively referenced.'}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {duplicateCategoryGroups.map((group, idx) => {
                    const primary = group[0];
                    return (
                      <div
                        key={`dc-${idx}`}
                        className="rounded-lg border border-slate-200 p-3 text-xs"
                      >
                        <div className="font-medium text-slate-900">
                          Primary: {primary.CategoryName}{' '}
                          <span className="font-mono text-slate-500">
                            (#{primary.CategoryID} · {categoryUsageMap.get(primary.CategoryID) ?? 0}{' '}
                            tx)
                          </span>
                        </div>
                        <div className="mt-2 space-y-1.5">
                          {group.slice(1).map((dup) => (
                            <div
                              key={dup.CategoryID}
                              className="flex items-center justify-between gap-2 text-slate-600"
                            >
                              <span>
                                {dup.CategoryName}{' '}
                                <span className="font-mono text-slate-400">
                                  (#{dup.CategoryID} · {categoryUsageMap.get(dup.CategoryID) ?? 0}{' '}
                                  tx)
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => onMergeCategory(primary.CategoryID, dup.CategoryID)}
                                className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                              >
                                <GitMerge className="h-3 w-3" />
                                <span>Merge into #{primary.CategoryID}</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          </>
          )}
        </section>
      )}

      {/* SECTION 4: Vehicle Payee Unification (Fleet P&L Prep) */}
      {showSection('vehicles') && (
        <VehicleUnificationPanel
          transactions={transactions}
          payees={payees}
          categories={categories}
          displayCurrency={displayCurrency}
          onMergeVehiclePayees={onMergeVehiclePayees}
          onTagVehiclePayees={onTagVehiclePayees}
          onFilterLedgerByPayee={onFilterLedgerByPayee}
        />
      )}

      {/* SECTION 4A: Car Business Categories & Post-Assignment Overrides */}
      {(sectionFilter === 'all' ||
        sectionFilter === 'vehicles' ||
        sectionFilter === 'car_categories') && (
        <CarCategoryAdvisorPanel
          transactions={transactions}
          payees={payees}
          categories={categories}
          onInlineUpdateFK={onInlineUpdateFK}
          onEditTransaction={onEditTransaction}
          onEnsureCarCategories={onEnsureCarCategories}
          onEnsureMaintenanceSubcategories={onEnsureMaintenanceSubcategories}
          onBulkAssignCarCategories={onBulkAssignCarCategories}
          onBulkTagPayeesCategories={onBulkTagPayeesCategories}
          onTagAllPlatePayees={onTagAllPlatePayees}
          onFilterLedgerByCategory={onFilterLedgerByCategory}
        />
      )}

      {/* SECTION 4B: Payee Consolidation & Attribute Advisor */}
      {showSection('payee_advisor') && (
        <PayeeAdvisorPanel
          transactions={transactions}
          payees={payees}
          categories={categories}
          onBulkUpdatePayeesMetadata={onBulkUpdatePayeesMetadata}
          onMergePayeeCluster={onMergePayeeCluster}
          onFilterLedgerByPayee={onFilterLedgerByPayee}
        />
      )}

      {/* SECTION 5: Explicit Category Flow Types & SQLite Schema Inspector */}
      {showSection('classification') && (
        <div className="space-y-5">
          <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
            <SectionLabel
              code="Section H8"
              title="Explicit Category Flow Types"
              onExportCsv={handleExportClassificationCsv}
              exportDisabled={categoryClassificationAudit.length === 0}
              isOpen={sectionH8Open}
              onToggleOpen={toggleSectionH8Open}
              collapsedSummary={`${categories.length} categories · ${unassignedFlowCategoryCount} unassigned`}
            />
            {sectionH8Open && (
            <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Explicit Category Flow Types
                </h2>
                <p className="text-xs text-slate-500">
                  Keyword guessing is disabled. Every category maps explicitly in{' '}
                  <span className="font-mono text-slate-700">tblCategory.FlowType</span> to Income,
                  Expense, Investment / Asset, or Loan / Transfer.
                </p>
              </div>
              {unassignedFlowCategoryCount > 0 ? (
                <span className="text-xs font-medium text-amber-700 tabular-nums">
                  {unassignedFlowCategoryCount} categor
                  {unassignedFlowCategoryCount === 1 ? 'y' : 'ies'} unassigned
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>All categories explicitly classified</span>
                </span>
              )}
            </div>

            <div className="overflow-x-auto border-t border-slate-100">
              <table className="min-w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                    <th className="py-2.5 pl-5 pr-3 font-semibold">Category</th>
                    <th className="px-3 py-2.5 font-semibold">SubCategory1 / 2</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Entries</th>
                    <th className="px-3 py-2.5 text-right font-semibold">PKR Volume</th>
                    <th className="px-3 py-2.5 text-right font-semibold">USD Volume</th>
                    <th className="py-2.5 pl-3 pr-5 font-semibold">Explicit Flow Type</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {categoryClassificationAudit.map((row) => (
                    <tr
                      key={row.category.CategoryID}
                      className={
                        row.flowType === 'unassigned'
                          ? 'bg-amber-50/40 hover:bg-amber-50/70'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-2.5 pl-5 pr-3 font-medium text-slate-900">
                        <button
                          type="button"
                          onClick={() => onFilterLedgerByCategory(row.category.CategoryID)}
                          className="inline-flex items-center gap-1 hover:text-teal-700"
                        >
                          <span>{row.category.CategoryName}</span>
                          <ArrowRight className="h-3 w-3 text-slate-400" />
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {[row.category.SubCategory1, row.category.SubCategory2]
                          .filter(Boolean)
                          .join(' / ') || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                        {row.count}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                        {formatPKRWhole(row.pkrVolume)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                        {formatUSDWhole(row.usdVolume)}
                      </td>
                      <td className="py-2 pl-3 pr-5">
                        <div
                          className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-0.5"
                          role="group"
                          aria-label={`Explicit flow type for ${row.category.CategoryName}`}
                        >
                          {(
                            [
                              { id: 'income', label: 'Income', activeCls: 'bg-emerald-700 text-white' },
                              { id: 'expense', label: 'Expense', activeCls: 'bg-slate-900 text-white' },
                              {
                                id: 'investment',
                                label: 'Investment / Asset',
                                activeCls: 'bg-sky-700 text-white',
                              },
                              {
                                id: 'loan',
                                label: 'Loan / Transfer',
                                activeCls: 'bg-indigo-700 text-white',
                              },
                            ] as const
                          ).map((opt) => {
                            const active = row.category.FlowType === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  onUpdateCategoryFlowType(row.category.CategoryID, opt.id)
                                }
                                className={`min-h-[28px] rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                  active
                                    ? opt.activeCls
                                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
            )}
          </section>

          {/* SQLite Tables & Schema Inspector */}
          <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
            <SectionLabel
              code="Section H9"
              title="SQLite Schema & Preserved Tables"
              onExportCsv={handleExportSchemaCsv}
              exportDisabled={tableSchemas.length === 0}
              isOpen={sectionH9Open}
              onToggleOpen={toggleSectionH9Open}
              collapsedSummary={`${tableSchemas.length} tables`}
            />
            {sectionH9Open && (
            <>
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Uploaded SQLite Schema & Preserved Tables
                </h2>
                <p className="text-xs text-slate-500">
                  Active file <span className="font-mono text-slate-700">{dbFileName}</span> · Date
                  span {fxAudit.earliestTxDate ? formatDateAlpha(fxAudit.earliestTxDate) : '—'} to{' '}
                  {fxAudit.latestTxDate ? formatDateAlpha(fxAudit.latestTxDate) : '—'}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 tabular-nums">
                <Database className="h-3.5 w-3.5 text-slate-400" />
                <span>{tableSchemas.length} tables inspected</span>
              </span>
            </div>

            <div className="overflow-x-auto border-t border-slate-100">
              <table className="min-w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                    <th className="py-2.5 pl-5 pr-3 font-semibold">Table Name</th>
                    <th className="px-3 py-2.5 font-semibold">Role</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Rows</th>
                    <th className="py-2.5 pl-3 pr-5 font-semibold">Columns</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {tableSchemas.map((tbl) => (
                    <tr key={tbl.name} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pl-5 pr-3 font-mono font-medium text-slate-900">
                        {tbl.name}
                      </td>
                      <td className="px-3 py-2.5">
                        {tbl.isCore ? (
                          <span className="font-medium text-teal-700">Core Ledger Table</span>
                        ) : (
                          <span className="text-slate-600">Extra (Preserved Untouched)</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                        {tbl.rowCount.toLocaleString()}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 font-mono text-slate-600">
                        {tbl.columns.map((c) => `${c.name}${c.pk ? ' (PK)' : ''}`).join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog
        open={confirmDialog.open}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmLabel={confirmDialog.confirmLabel}
        variant={confirmDialog.variant}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
