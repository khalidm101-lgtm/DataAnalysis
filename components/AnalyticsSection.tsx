import { type DragEvent, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AssignedFlowType,
  CategoryFlowType,
  DisplayCurrency,
  EnrichedTransaction,
} from '../types/ledger';
import { downloadCsv, sanitizeCsvSlug } from '../utils/csvExport';
import {
  formatCompactCurrency,
  formatMonthAlpha,
  formatPKRWhole,
  formatUSDWhole,
  getFlowTypeLabel,
  getTodayISO,
} from '../utils/formatters';
import {
  CategoryMonthEntriesModal,
  type CategoryMonthSelection,
} from './CategoryMonthEntriesModal';
import { SectionLabel, type SectionLayoutControls } from './SectionLabel';
import { ResizableSectionShell } from './ResizableBox';
import { useSectionCollapse } from '../hooks/useSectionCollapse';
import { useItemSize, useOrderedIds } from '../hooks/useLayoutPreferences';

interface AnalyticsSectionProps {
  transactions: EnrichedTransaction[];
  displayCurrency: DisplayCurrency;
  periodLabel?: string;
  activePayeeType?: string;
  activeSubPayee1?: string;
  onSelectCategoryFilter?: (categoryId: number) => void;
  onSelectPayeeTypeFilter?: (payeeType: string) => void;
  onSelectSubPayee1Filter?: (subPayee1: string) => void;
  onEditTransaction?: (tx: EnrichedTransaction) => void;
  onDuplicateTransaction?: (tx: EnrichedTransaction) => void;
  onRepeatTransaction?: (tx: EnrichedTransaction) => void;
  onDeleteTransaction?: (tx: EnrichedTransaction) => void | Promise<void>;
  sectionLayout?: SectionLayoutControls;
}

const CHART_PALETTE = [
  '#0F766E', // Deep teal
  '#0284C7', // Sky blue
  '#D97706', // Amber
  '#4F46E5', // Indigo
  '#DC2626', // Crimson
  '#059669', // Emerald
  '#64748B', // Slate
  '#94A3B8', // Muted slate
];

export function AnalyticsSection({
  transactions,
  displayCurrency,
  periodLabel = 'Filtered Transactions',
  activePayeeType = 'all',
  activeSubPayee1 = 'all',
  onSelectCategoryFilter,
  onSelectPayeeTypeFilter,
  onSelectSubPayee1Filter,
  onEditTransaction,
  onDuplicateTransaction,
  onRepeatTransaction,
  onDeleteTransaction,
  sectionLayout,
}: AnalyticsSectionProps) {
  const [section6Open, toggleSection6Open] = useSectionCollapse('Section 6', true);
  const [section6AOpen, toggleSection6AOpen] = useSectionCollapse('Section 6A', true);
  const [section6BOpen, toggleSection6BOpen] = useSectionCollapse('Section 6B', true);
  const [section6COpen, toggleSection6COpen] = useSectionCollapse('Section 6C', true);
  const {
    order: subOrder,
    moveByDelta: moveSubByDelta,
    moveBefore: moveSubBefore,
    resetOrder: resetSubOrder,
    isCustomOrder: isSubOrderCustom,
  } = useOrderedIds<'6A' | '6B' | '6C'>('meridian_section6_suborder_v1', ['6A', '6B', '6C']);
  const [draggedSubId, setDraggedSubId] = useState<'6A' | '6B' | '6C' | null>(null);
  const [dropTargetSubId, setDropTargetSubId] = useState<'6A' | '6B' | '6C' | null>(null);
  const size6A = useItemSize('section-6a-donut');
  const size6B = useItemSize('section-6b-monthly');
  const [donutScope, setDonutScope] = useState<
    'expenses' | 'investments' | 'loans' | 'income' | 'all'
  >('expenses');
  const [donutGrouping, setDonutGrouping] = useState<'detailed' | 'parent'>('detailed');
  const [payeeRollupBy, setPayeeRollupBy] = useState<'type' | 'sub1' | 'sub2'>('type');
  const [modalSelection, setModalSelection] = useState<CategoryMonthSelection | null>(null);

  const scopeFlowTypes = useMemo<CategoryFlowType[] | undefined>(() => {
    if (donutScope === 'expenses') return ['expense'];
    if (donutScope === 'income') return ['income'];
    if (donutScope === 'investments') return ['investment'];
    if (donutScope === 'loans') return ['loan'];
    return undefined;
  }, [donutScope]);

  const hasChildCategories = useMemo(
    () => transactions.some((tx) => tx.resolvedCategoryParentId > 0),
    [transactions]
  );

  const categoryData = useMemo(() => {
    const grouped = new Map<
      number,
      {
        categoryId: number;
        categoryIds: Set<number>;
        name: string;
        value: number;
        pkr: number;
        usd: number;
        count: number;
      }
    >();

    for (const tx of transactions) {
      if (donutScope === 'expenses' && tx.flowType !== 'expense') continue;
      if (donutScope === 'investments' && tx.flowType !== 'investment') continue;
      if (donutScope === 'loans' && tx.flowType !== 'loan') continue;
      if (donutScope === 'income' && tx.flowType !== 'income') continue;
      const pkrVal = Math.abs(tx.Amount);
      const usdVal = Math.abs(tx.AmountInDollar);
      const val = displayCurrency === 'PKR' ? pkrVal : usdVal;
      if (pkrVal <= 0 && usdVal <= 0) continue;

      const useParent =
        donutGrouping === 'parent' && tx.resolvedCategoryParentId > 0;
      const groupId = useParent ? tx.resolvedCategoryParentId : tx.Category;
      const groupName = useParent
        ? tx.resolvedCategoryParentName || tx.resolvedCategoryName
        : tx.resolvedCategoryName;

      const existing = grouped.get(groupId);
      if (existing) {
        existing.value += val;
        existing.pkr += pkrVal;
        existing.usd += usdVal;
        existing.count += 1;
        existing.categoryIds.add(tx.Category);
      } else {
        grouped.set(groupId, {
          categoryId: groupId,
          categoryIds: new Set([tx.Category]),
          name: groupName,
          value: val,
          pkr: pkrVal,
          usd: usdVal,
          count: 1,
        });
      }
    }

    const sorted = Array.from(grouped.values())
      .map((item) => ({
        categoryId: item.categoryId,
        categoryIds: Array.from(item.categoryIds),
        name: item.name,
        value: item.value,
        pkr: item.pkr,
        usd: item.usd,
        count: item.count,
      }))
      .sort((a, b) => b.value - a.value);
    if (sorted.length <= 7) return sorted;

    const top = sorted.slice(0, 6);
    const rest = sorted.slice(6);
    const otherTotal = rest.reduce((sum, item) => sum + item.value, 0);
    const otherPkr = rest.reduce((sum, item) => sum + item.pkr, 0);
    const otherUsd = rest.reduce((sum, item) => sum + item.usd, 0);
    const otherCount = rest.reduce((sum, item) => sum + item.count, 0);
    const otherIds = Array.from(new Set(rest.flatMap((item) => item.categoryIds)));
    return [
      ...top,
      {
        categoryId: -1,
        categoryIds: otherIds,
        name: 'Other Categories',
        value: otherTotal,
        pkr: otherPkr,
        usd: otherUsd,
        count: otherCount,
      },
    ];
  }, [transactions, donutScope, donutGrouping, displayCurrency]);

  const totalDonutVal = useMemo(
    () => categoryData.reduce((sum, item) => sum + item.value, 0),
    [categoryData]
  );
  const totalDonutPkr = useMemo(
    () => categoryData.reduce((sum, item) => sum + item.pkr, 0),
    [categoryData]
  );
  const totalDonutUsd = useMemo(
    () => categoryData.reduce((sum, item) => sum + item.usd, 0),
    [categoryData]
  );

  const monthlyData = useMemo(() => {
    const byMonth = new Map<
      string,
      {
        month: string;
        label: string;
        income: number;
        expense: number;
        investment: number;
        loan: number;
        incomePkr: number;
        incomeUsd: number;
        expensePkr: number;
        expenseUsd: number;
        investmentPkr: number;
        investmentUsd: number;
        loanPkr: number;
        loanUsd: number;
      }
    >();

    for (const tx of transactions) {
      const monthKey = tx.TransDate.slice(0, 7); // YYYY-MM
      if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;
      const pkrVal = Math.abs(tx.Amount);
      const usdVal = Math.abs(tx.AmountInDollar);
      const val = displayCurrency === 'PKR' ? pkrVal : usdVal;

      let entry = byMonth.get(monthKey);
      if (!entry) {
        const [y, m] = monthKey.split('-');
        const monthNames = [
          'Jan',
          'Feb',
          'Mar',
          'Apr',
          'May',
          'Jun',
          'Jul',
          'Aug',
          'Sep',
          'Oct',
          'Nov',
          'Dec',
        ];
        const mIdx = Math.max(0, Math.min(11, Number(m) - 1));
        entry = {
          month: monthKey,
          label: `${monthNames[mIdx]} ${y.slice(2)}`,
          income: 0,
          expense: 0,
          investment: 0,
          loan: 0,
          incomePkr: 0,
          incomeUsd: 0,
          expensePkr: 0,
          expenseUsd: 0,
          investmentPkr: 0,
          investmentUsd: 0,
          loanPkr: 0,
          loanUsd: 0,
        };
        byMonth.set(monthKey, entry);
      }

      if (tx.flowType === 'income') {
        entry.income += val;
        entry.incomePkr += pkrVal;
        entry.incomeUsd += usdVal;
      } else if (tx.flowType === 'investment') {
        entry.investment += val;
        entry.investmentPkr += pkrVal;
        entry.investmentUsd += usdVal;
      } else if (tx.flowType === 'loan') {
        entry.loan += val;
        entry.loanPkr += pkrVal;
        entry.loanUsd += usdVal;
      } else if (tx.flowType === 'expense') {
        entry.expense += val;
        entry.expensePkr += pkrVal;
        entry.expenseUsd += usdVal;
      }
    }

    return Array.from(byMonth.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((item) => ({
        ...item,
        income: Math.round(item.income),
        expense: Math.round(item.expense),
        investment: Math.round(item.investment),
        loan: Math.round(item.loan),
        incomePkr: Math.round(item.incomePkr),
        incomeUsd: Math.round(item.incomeUsd),
        expensePkr: Math.round(item.expensePkr),
        expenseUsd: Math.round(item.expenseUsd),
        investmentPkr: Math.round(item.investmentPkr),
        investmentUsd: Math.round(item.investmentUsd),
        loanPkr: Math.round(item.loanPkr),
        loanUsd: Math.round(item.loanUsd),
      }));
  }, [transactions, displayCurrency]);

  const monthlyFlowTotals = useMemo(() => {
    return monthlyData.reduce(
      (acc, m) => ({
        incomePkr: acc.incomePkr + m.incomePkr,
        incomeUsd: acc.incomeUsd + m.incomeUsd,
        expensePkr: acc.expensePkr + m.expensePkr,
        expenseUsd: acc.expenseUsd + m.expenseUsd,
        investmentPkr: acc.investmentPkr + m.investmentPkr,
        investmentUsd: acc.investmentUsd + m.investmentUsd,
        loanPkr: acc.loanPkr + m.loanPkr,
        loanUsd: acc.loanUsd + m.loanUsd,
      }),
      {
        incomePkr: 0,
        incomeUsd: 0,
        expensePkr: 0,
        expenseUsd: 0,
        investmentPkr: 0,
        investmentUsd: 0,
        loanPkr: 0,
        loanUsd: 0,
      }
    );
  }, [monthlyData]);

  const payeeRollup = useMemo(() => {
    interface Accumulator {
      key: string;
      label: string;
      isUnassigned: boolean;
      payeeIds: Set<number>;
      txCount: number;
      incomePkr: number;
      incomeUsd: number;
      expensePkr: number;
      expenseUsd: number;
      investmentPkr: number;
      investmentUsd: number;
      loanPkr: number;
      loanUsd: number;
      totalVolume: number;
    }

    const grouped = new Map<string, Accumulator>();
    const totals = {
      payeeIds: new Set<number>(),
      txCount: 0,
      incomePkr: 0,
      incomeUsd: 0,
      expensePkr: 0,
      expenseUsd: 0,
      investmentPkr: 0,
      investmentUsd: 0,
      loanPkr: 0,
      loanUsd: 0,
    };

    for (const tx of transactions) {
      const raw =
        payeeRollupBy === 'type'
          ? tx.resolvedPayeeType.trim()
          : payeeRollupBy === 'sub1'
            ? tx.resolvedPayeeSub1.trim()
            : tx.resolvedPayeeSub2.trim();

      const key = raw || '__unassigned__';
      const label =
        raw ||
        (payeeRollupBy === 'type'
          ? 'Unassigned Type'
          : payeeRollupBy === 'sub1'
            ? 'Unassigned SubPayee 1'
            : 'Unassigned SubPayee 2');

      const pkrVal = Math.abs(tx.Amount);
      const usdVal = Math.abs(tx.AmountInDollar);
      const val = displayCurrency === 'PKR' ? pkrVal : usdVal;

      let entry = grouped.get(key);
      if (!entry) {
        entry = {
          key,
          label,
          isUnassigned: !raw,
          payeeIds: new Set<number>(),
          txCount: 0,
          incomePkr: 0,
          incomeUsd: 0,
          expensePkr: 0,
          expenseUsd: 0,
          investmentPkr: 0,
          investmentUsd: 0,
          loanPkr: 0,
          loanUsd: 0,
          totalVolume: 0,
        };
        grouped.set(key, entry);
      }

      if (tx.PayeeName > 0) {
        entry.payeeIds.add(tx.PayeeName);
        totals.payeeIds.add(tx.PayeeName);
      }
      entry.txCount += 1;
      entry.totalVolume += val;
      totals.txCount += 1;

      if (tx.flowType === 'income') {
        entry.incomePkr += pkrVal;
        entry.incomeUsd += usdVal;
        totals.incomePkr += pkrVal;
        totals.incomeUsd += usdVal;
      } else if (tx.flowType === 'investment') {
        entry.investmentPkr += pkrVal;
        entry.investmentUsd += usdVal;
        totals.investmentPkr += pkrVal;
        totals.investmentUsd += usdVal;
      } else if (tx.flowType === 'loan') {
        entry.loanPkr += pkrVal;
        entry.loanUsd += usdVal;
        totals.loanPkr += pkrVal;
        totals.loanUsd += usdVal;
      } else if (tx.flowType === 'expense') {
        entry.expensePkr += pkrVal;
        entry.expenseUsd += usdVal;
        totals.expensePkr += pkrVal;
        totals.expenseUsd += usdVal;
      }
    }

    const rows = Array.from(grouped.values())
      .map((item) => ({
        key: item.key,
        label: item.label,
        isUnassigned: item.isUnassigned,
        payeeCount: item.payeeIds.size,
        txCount: item.txCount,
        incomePkr: item.incomePkr,
        incomeUsd: item.incomeUsd,
        expensePkr: item.expensePkr,
        expenseUsd: item.expenseUsd,
        investmentPkr: item.investmentPkr,
        investmentUsd: item.investmentUsd,
        loanPkr: item.loanPkr,
        loanUsd: item.loanUsd,
        netCashPkr: item.incomePkr - item.expensePkr,
        netCashUsd: item.incomeUsd - item.expenseUsd,
        totalVolume: item.totalVolume,
      }))
      .sort((a, b) => {
        if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1;
        return b.totalVolume - a.totalVolume;
      });

    return {
      rows,
      totals: {
        payeeCount: totals.payeeIds.size,
        txCount: totals.txCount,
        incomePkr: totals.incomePkr,
        incomeUsd: totals.incomeUsd,
        expensePkr: totals.expensePkr,
        expenseUsd: totals.expenseUsd,
        investmentPkr: totals.investmentPkr,
        investmentUsd: totals.investmentUsd,
        loanPkr: totals.loanPkr,
        loanUsd: totals.loanUsd,
        netCashPkr: totals.incomePkr - totals.expensePkr,
        netCashUsd: totals.incomeUsd - totals.expenseUsd,
      },
    };
  }, [transactions, payeeRollupBy, displayCurrency]);

  const openCategoryBucketModal = (item: (typeof categoryData)[number]) => {
    setModalSelection({
      categoryId: item.categoryId > 0 && item.categoryIds.length === 1 ? item.categoryId : 0,
      categoryIds: item.categoryIds,
      categoryName: item.name,
      subCategory1: `Section 6A · ${donutScope === 'all' ? 'All Flows' : getFlowTypeLabel(scopeFlowTypes?.[0] ?? 'expense')}`,
      flowType: scopeFlowTypes?.[0] ?? 'expense',
      flowTypes: scopeFlowTypes,
      month: 'all',
      periodLabelOverride: periodLabel,
    });
  };

  const openMonthlyFlowModal = (month: string, flowType: AssignedFlowType, customLabel?: string) => {
    setModalSelection({
      categoryId: 0,
      categoryName: `${getFlowTypeLabel(flowType)} Transactions`,
      subCategory1: 'Section 6B · Monthly Cash Flow',
      flowType,
      flowTypes: [flowType],
      month,
      periodLabelOverride:
        customLabel ?? (month === 'all' ? periodLabel : formatMonthAlpha(month, 'long')),
    });
  };

  const extractBarMonth = (barData: unknown): string | null => {
    const rec = barData as { payload?: { month?: string }; month?: string } | null | undefined;
    return rec?.payload?.month ?? rec?.month ?? null;
  };

  const handleExportSection6ACsv = () => {
    const scopeLabel =
      donutScope === 'all' ? 'All Flows' : getFlowTypeLabel(scopeFlowTypes?.[0] ?? 'expense');
    const groupingLabel = donutGrouping === 'parent' ? 'By Parent' : 'Detailed';
    const rows = categoryData.map((item) => {
      const pct = totalDonutVal > 0 ? (item.value / totalDonutVal) * 100 : 0;
      return [
        periodLabel,
        scopeLabel,
        groupingLabel,
        item.name,
        item.count,
        item.pkr.toFixed(2),
        item.usd.toFixed(2),
        `${pct.toFixed(1)}%`,
      ];
    });
    rows.push([
      periodLabel,
      scopeLabel,
      groupingLabel,
      'TOTAL',
      categoryData.reduce((s, item) => s + item.count, 0),
      totalDonutPkr.toFixed(2),
      totalDonutUsd.toFixed(2),
      '100.0%',
    ]);
    downloadCsv(
      `section-6a-category-breakdown-${sanitizeCsvSlug(scopeLabel)}-${getTodayISO()}.csv`,
      ['Period', 'Scope', 'Grouping', 'Category', 'Entries', 'AmountPKR', 'AmountUSD', 'SharePct'],
      rows
    );
  };

  const handleExportSection6BCsv = () => {
    const rows: Array<Array<string | number>> = monthlyData.map((m) => [
      m.month,
      m.label,
      m.incomePkr,
      m.incomeUsd,
      m.expensePkr,
      m.expenseUsd,
      m.investmentPkr,
      m.investmentUsd,
      m.loanPkr,
      m.loanUsd,
      m.incomePkr - m.expensePkr,
      m.incomeUsd - m.expenseUsd,
    ]);
    rows.push([
      'TOTAL',
      periodLabel,
      monthlyFlowTotals.incomePkr,
      monthlyFlowTotals.incomeUsd,
      monthlyFlowTotals.expensePkr,
      monthlyFlowTotals.expenseUsd,
      monthlyFlowTotals.investmentPkr,
      monthlyFlowTotals.investmentUsd,
      monthlyFlowTotals.loanPkr,
      monthlyFlowTotals.loanUsd,
      monthlyFlowTotals.incomePkr - monthlyFlowTotals.expensePkr,
      monthlyFlowTotals.incomeUsd - monthlyFlowTotals.expenseUsd,
    ]);
    downloadCsv(
      `section-6b-monthly-cash-flow-${getTodayISO()}.csv`,
      [
        'Month',
        'Label',
        'IncomePKR',
        'IncomeUSD',
        'ExpensePKR',
        'ExpenseUSD',
        'InvestmentPKR',
        'InvestmentUSD',
        'LoanPKR',
        'LoanUSD',
        'NetCashPKR',
        'NetCashUSD',
      ],
      rows
    );
  };

  const handleExportSection6CCsv = () => {
    const groupByLabel =
      payeeRollupBy === 'type'
        ? 'Payee Type'
        : payeeRollupBy === 'sub1'
          ? 'SubPayee 1'
          : 'SubPayee 2';
    const rows = payeeRollup.rows.map((r) => [
      groupByLabel,
      r.label,
      r.payeeCount,
      r.txCount,
      r.incomePkr.toFixed(2),
      r.incomeUsd.toFixed(2),
      r.expensePkr.toFixed(2),
      r.expenseUsd.toFixed(2),
      r.investmentPkr.toFixed(2),
      r.investmentUsd.toFixed(2),
      r.loanPkr.toFixed(2),
      r.loanUsd.toFixed(2),
      r.netCashPkr.toFixed(2),
      r.netCashUsd.toFixed(2),
    ]);
    rows.push([
      groupByLabel,
      `TOTAL (${payeeRollup.rows.length} groups)`,
      payeeRollup.totals.payeeCount,
      payeeRollup.totals.txCount,
      payeeRollup.totals.incomePkr.toFixed(2),
      payeeRollup.totals.incomeUsd.toFixed(2),
      payeeRollup.totals.expensePkr.toFixed(2),
      payeeRollup.totals.expenseUsd.toFixed(2),
      payeeRollup.totals.investmentPkr.toFixed(2),
      payeeRollup.totals.investmentUsd.toFixed(2),
      payeeRollup.totals.loanPkr.toFixed(2),
      payeeRollup.totals.loanUsd.toFixed(2),
      payeeRollup.totals.netCashPkr.toFixed(2),
      payeeRollup.totals.netCashUsd.toFixed(2),
    ]);
    downloadCsv(
      `section-6c-payee-rollup-${sanitizeCsvSlug(groupByLabel)}-${getTodayISO()}.csv`,
      [
        'GroupBy',
        'GroupName',
        'Payees',
        'Entries',
        'IncomePKR',
        'IncomeUSD',
        'ExpensePKR',
        'ExpenseUSD',
        'InvestmentPKR',
        'InvestmentUSD',
        'LoanPKR',
        'LoanUSD',
        'NetCashPKR',
        'NetCashUSD',
      ],
      rows
    );
  };

  const getSubPanelDragProps = (subId: '6A' | '6B' | '6C', idx: number) => ({
    canMoveUp: idx > 0,
    canMoveDown: idx < subOrder.length - 1,
    onMoveUp: () => moveSubByDelta(subId, -1),
    onMoveDown: () => moveSubByDelta(subId, 1),
    onSectionDragStart: (e: DragEvent<HTMLDivElement>) => {
      e.stopPropagation();
      setDraggedSubId(subId);
      e.dataTransfer.setData('application/x-sec6-sub', subId);
      e.dataTransfer.effectAllowed = 'move';
    },
    onSectionDragEnd: () => {
      setDraggedSubId(null);
      setDropTargetSubId(null);
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes('application/x-sec6-sub')) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (dropTargetSubId !== subId) setDropTargetSubId(subId);
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      const src = e.dataTransfer.getData('application/x-sec6-sub') as '6A' | '6B' | '6C' | '';
      if (!src) return;
      e.preventDefault();
      e.stopPropagation();
      if (src !== subId) moveSubBefore(src, subId);
      setDraggedSubId(null);
      setDropTargetSubId(null);
    },
    isDragged: draggedSubId === subId,
    isDropTarget: dropTargetSubId === subId && draggedSubId !== subId,
  });

  return (
    <>
    <ResizableSectionShell
      itemKey="section-6-analytics"
      label="Section 6 Analytics"
      isOpen={section6Open}
      minHeight={180}
      isDragged={sectionLayout?.isDragged}
      isDropTarget={sectionLayout?.isDropTarget}
      onDragOver={sectionLayout?.onSectionDragOver}
      onDrop={sectionLayout?.onSectionDrop}
    >
      {({ isResized: sec6Resized, hasCustomHeight: sec6CustomHeight, resetSize: resetSec6Size }) => (
    <section
      aria-label="Cash Flow Analytics"
      className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
        sec6CustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
      }`}
    >
      <SectionLabel
        code="Section 6"
        title="Analytics & Roll-Ups"
        rightText={periodLabel}
        isOpen={section6Open}
        onToggleOpen={toggleSection6Open}
        collapsedSummary={`6A Breakdown · 6B Monthly Flow · 6C Payee Roll-Up`}
        canMoveUp={sectionLayout?.canMoveUp}
        canMoveDown={sectionLayout?.canMoveDown}
        onMoveUp={sectionLayout?.onMoveUp}
        onMoveDown={sectionLayout?.onMoveDown}
        onSectionDragStart={sectionLayout?.onSectionDragStart}
        onSectionDragEnd={sectionLayout?.onSectionDragEnd}
        isResized={sec6Resized}
        onResetSize={resetSec6Size}
        onResetLayout={isSubOrderCustom ? resetSubOrder : undefined}
        resetLayoutLabel="Reset 6A/6B/6C Order"
      />
      {section6Open && (
      <div className={`grid grid-cols-1 gap-4 p-4 lg:grid-cols-12 ${sec6CustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}`}>
      {subOrder.map((subId, subIdx) => {
        const subCtrl = getSubPanelDragProps(subId, subIdx);

        if (subId === '6A') {
          const span6AClass =
            size6A.size.width && size6A.size.width > 560 ? 'lg:col-span-12' : 'lg:col-span-5';
          return (
      <ResizableSectionShell
        key="6A"
        itemKey="section-6a-donut"
        label="Section 6A Chart"
        isOpen={section6AOpen}
        minWidth={280}
        minHeight={180}
        className={`${span6AClass} self-start`}
        isDragged={subCtrl.isDragged}
        isDropTarget={subCtrl.isDropTarget}
        onDragOver={subCtrl.onDragOver}
        onDrop={subCtrl.onDrop}
      >
        {({ isResized, hasCustomHeight, resetSize }) => (
      <div
        className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
          hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
        }`}
      >
        <SectionLabel
          code="Section 6A"
          title="Category Breakdown Chart"
          onExportCsv={handleExportSection6ACsv}
          exportDisabled={categoryData.length === 0}
          isOpen={section6AOpen}
          onToggleOpen={toggleSection6AOpen}
          collapsedSummary={`${categoryData.length} categories`}
          canMoveUp={subCtrl.canMoveUp}
          canMoveDown={subCtrl.canMoveDown}
          onMoveUp={subCtrl.onMoveUp}
          onMoveDown={subCtrl.onMoveDown}
          onSectionDragStart={subCtrl.onSectionDragStart}
          onSectionDragEnd={subCtrl.onSectionDragEnd}
          isResized={isResized}
          onResetSize={resetSize}
        />
        {section6AOpen && (
        <div className={`p-5 ${hasCustomHeight ? 'flex min-h-0 flex-1 flex-col overflow-y-auto' : ''}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Category Breakdown (PKR / USD)
            </h2>
            <button
              type="button"
              disabled={categoryData.length === 0}
              onClick={() =>
                setModalSelection({
                  categoryId: 0,
                  categoryName: `All ${
                    donutScope === 'all'
                      ? 'Categories'
                      : getFlowTypeLabel(scopeFlowTypes?.[0] ?? 'expense')
                  }`,
                  subCategory1: 'Section 6A · Click any amount to inspect records',
                  flowType: scopeFlowTypes?.[0] ?? 'expense',
                  flowTypes: scopeFlowTypes,
                  month: 'all',
                  periodLabelOverride: periodLabel,
                })
              }
              title="View all records in this Category Breakdown"
              className="text-left text-xs text-slate-500 tabular-nums hover:text-teal-700 hover:underline disabled:cursor-default disabled:hover:text-slate-500 disabled:hover:no-underline"
            >
              Total {formatPKRWhole(totalDonutPkr)} / {formatUSDWhole(totalDonutUsd)}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {hasChildCategories && (
              <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setDonutGrouping('detailed')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    donutGrouping === 'detailed'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Subcategories
                </button>
                <button
                  type="button"
                  onClick={() => setDonutGrouping('parent')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    donutGrouping === 'parent'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Parent
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'expenses', label: 'Expense' },
                  { id: 'income', label: 'Income' },
                  { id: 'investments', label: 'Invest / Asset' },
                  { id: 'loans', label: 'Loan / Transfer' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((scope) => (
                <button
                  key={scope.id}
                  type="button"
                  onClick={() => setDonutScope(scope.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    donutScope === scope.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {scope.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {categoryData.length === 0 ? (
          <div className="flex h-64 items-center justify-center text-xs text-slate-400">
            No matching transactions to plot in {displayCurrency}.
          </div>
        ) : (
          <div
            className={`mt-4 grid grid-cols-1 items-center gap-4 sm:grid-cols-12 ${
              hasCustomHeight ? 'flex-1 min-h-[224px]' : ''
            }`}
          >
            <div className={`${hasCustomHeight ? 'h-full min-h-[224px]' : 'h-56'} sm:col-span-6`}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={categoryData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={2}
                    onClick={(_data, idx) => {
                      const item = categoryData[idx];
                      if (item) {
                        openCategoryBucketModal(item);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    {categoryData.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                        stroke="#FFFFFF"
                        strokeWidth={2}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value, _name, item) => {
                      const payload = item?.payload as { pkr?: number; usd?: number } | undefined;
                      if (payload && typeof payload.pkr === 'number' && typeof payload.usd === 'number') {
                        return `${formatPKRWhole(payload.pkr)} / ${formatUSDWhole(payload.usd)}`;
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
                </PieChart>
              </ResponsiveContainer>
            </div>

            <ul className="space-y-1.5 sm:col-span-6">
              {categoryData.map((item, idx) => {
                const pct = totalDonutVal > 0 ? Math.round((item.value / totalDonutVal) * 100) : 0;
                return (
                  <li key={item.name}>
                    <button
                      type="button"
                      onClick={() => openCategoryBucketModal(item)}
                      title={`View ${item.count} record${item.count === 1 ? '' : 's'} for ${item.name}`}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-teal-50/70"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-xs"
                          style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                        />
                        <span className="truncate font-medium text-slate-700">{item.name}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 tabular-nums hover:text-teal-800">
                        {formatPKRWhole(item.pkr)} · {formatUSDWhole(item.usd)} ({pct}%)
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        </div>
        )}
      </div>
        )}
      </ResizableSectionShell>
          );
        }

        if (subId === '6B') {
          const span6BClass =
            size6B.size.width && size6B.size.width > 780 ? 'lg:col-span-12' : 'lg:col-span-7';
          return (
      <ResizableSectionShell
        key="6B"
        itemKey="section-6b-monthly"
        label="Section 6B Chart"
        isOpen={section6BOpen}
        minWidth={320}
        minHeight={180}
        className={`${span6BClass} self-start`}
        isDragged={subCtrl.isDragged}
        isDropTarget={subCtrl.isDropTarget}
        onDragOver={subCtrl.onDragOver}
        onDrop={subCtrl.onDrop}
      >
        {({ isResized, hasCustomHeight, resetSize }) => (
      <div
        className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
          hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
        }`}
      >
        <SectionLabel
          code="Section 6B"
          title="Monthly Cash Flow Chart"
          onExportCsv={handleExportSection6BCsv}
          exportDisabled={monthlyData.length === 0}
          isOpen={section6BOpen}
          onToggleOpen={toggleSection6BOpen}
          collapsedSummary={`${monthlyData.length} months`}
          canMoveUp={subCtrl.canMoveUp}
          canMoveDown={subCtrl.canMoveDown}
          onMoveUp={subCtrl.onMoveUp}
          onMoveDown={subCtrl.onMoveDown}
          onSectionDragStart={subCtrl.onSectionDragStart}
          onSectionDragEnd={subCtrl.onSectionDragEnd}
          isResized={isResized}
          onResetSize={resetSize}
        />
        {section6BOpen && (
        <div className={`p-5 ${hasCustomHeight ? 'flex min-h-0 flex-1 flex-col overflow-y-auto' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Monthly Cash Flow by Flow Type (PKR / USD)
            </h2>
            <p className="text-xs text-slate-500">
              Click any bar or flow total below to inspect linked records · Scale in {displayCurrency}
            </p>
          </div>
        </div>

        {monthlyData.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  flow: 'income' as const,
                  label: 'Income',
                  pkr: monthlyFlowTotals.incomePkr,
                  usd: monthlyFlowTotals.incomeUsd,
                  tone: 'border-emerald-200 bg-emerald-50/50 text-emerald-800 hover:border-emerald-400',
                },
                {
                  flow: 'expense' as const,
                  label: 'Expense',
                  pkr: monthlyFlowTotals.expensePkr,
                  usd: monthlyFlowTotals.expenseUsd,
                  tone: 'border-red-200 bg-red-50/40 text-red-800 hover:border-red-400',
                },
                {
                  flow: 'investment' as const,
                  label: 'Invest / Asset',
                  pkr: monthlyFlowTotals.investmentPkr,
                  usd: monthlyFlowTotals.investmentUsd,
                  tone: 'border-sky-200 bg-sky-50/50 text-sky-800 hover:border-sky-400',
                },
                {
                  flow: 'loan' as const,
                  label: 'Loan / Transfer',
                  pkr: monthlyFlowTotals.loanPkr,
                  usd: monthlyFlowTotals.loanUsd,
                  tone: 'border-indigo-200 bg-indigo-50/40 text-indigo-800 hover:border-indigo-400',
                },
              ] as const
            )
              .filter((f) => f.pkr > 0 || f.usd > 0)
              .map((f) => (
                <button
                  key={f.flow}
                  type="button"
                  onClick={() => openMonthlyFlowModal('all', f.flow)}
                  title={`View all ${f.label} records in ${periodLabel}`}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${f.tone}`}
                >
                  <span>{f.label}:</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatPKRWhole(f.pkr)} / {formatUSDWhole(f.usd)}
                  </span>
                </button>
              ))}
          </div>
        )}

        {monthlyData.length === 0 ? (
          <div className="flex h-64 items-center justify-center text-xs text-slate-400">
            No monthly data available for the active filter.
          </div>
        ) : (
          <div className={`mt-3 w-full ${hasCustomHeight ? 'min-h-[240px] flex-1' : 'h-60'}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData} margin={{ top: 8, right: 12, left: 8, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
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
                  className="cursor-pointer"
                  onClick={(barData) => {
                    const m = extractBarMonth(barData);
                    if (m) openMonthlyFlowModal(m, 'income');
                  }}
                />
                <Bar
                  dataKey="expense"
                  name={`Expense (${displayCurrency})`}
                  fill="#DC2626"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={28}
                  className="cursor-pointer"
                  onClick={(barData) => {
                    const m = extractBarMonth(barData);
                    if (m) openMonthlyFlowModal(m, 'expense');
                  }}
                />
                <Bar
                  dataKey="investment"
                  name={`Investment / Asset (${displayCurrency})`}
                  fill="#0284C7"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={28}
                  className="cursor-pointer"
                  onClick={(barData) => {
                    const m = extractBarMonth(barData);
                    if (m) openMonthlyFlowModal(m, 'investment');
                  }}
                />
                <Bar
                  dataKey="loan"
                  name={`Loan / Transfer (${displayCurrency})`}
                  fill="#4F46E5"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={28}
                  className="cursor-pointer"
                  onClick={(barData) => {
                    const m = extractBarMonth(barData);
                    if (m) openMonthlyFlowModal(m, 'loan');
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        </div>
        )}
      </div>
        )}
      </ResizableSectionShell>
          );
        }

        if (subId === '6C') {
          return (
      <ResizableSectionShell
        key="6C"
        itemKey="section-6c-rollup"
        label="Section 6C Payee Roll-Up"
        isOpen={section6COpen}
        minWidth={340}
        minHeight={180}
        className="lg:col-span-12"
        isDragged={subCtrl.isDragged}
        isDropTarget={subCtrl.isDropTarget}
        onDragOver={subCtrl.onDragOver}
        onDrop={subCtrl.onDrop}
      >
        {({ isResized, hasCustomHeight, resetSize }) => (
      <div
        className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
          hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
        }`}
      >
        <SectionLabel
          code="Section 6C"
          title="Payee Roll-Up Table"
          onExportCsv={handleExportSection6CCsv}
          exportDisabled={payeeRollup.rows.length === 0}
          isOpen={section6COpen}
          onToggleOpen={toggleSection6COpen}
          collapsedSummary={`${payeeRollup.rows.length} groups`}
          canMoveUp={subCtrl.canMoveUp}
          canMoveDown={subCtrl.canMoveDown}
          onMoveUp={subCtrl.onMoveUp}
          onMoveDown={subCtrl.onMoveDown}
          onSectionDragStart={subCtrl.onSectionDragStart}
          onSectionDragEnd={subCtrl.onSectionDragEnd}
          isResized={isResized}
          onResetSize={resetSize}
        />
        {section6COpen && (
        <div className={hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}>
        <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Payee Type &amp; SubPayee Roll-Up (PKR / USD)
            </h2>
              <p className="text-xs text-slate-500">
              Aggregated by payee attributes in{' '}
              <span className="font-mono text-slate-700">tblPayees</span>
              {(payeeRollupBy === 'type' && onSelectPayeeTypeFilter) ||
              (payeeRollupBy === 'sub1' && onSelectSubPayee1Filter)
                ? ' · Click a group name to filter, or click any Amount to pop up its records'
                : ' · Click any Amount to pop up its linked records'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'type', label: 'By Payee Type' },
                { id: 'sub1', label: 'By SubPayee 1' },
                { id: 'sub2', label: 'By SubPayee 2' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPayeeRollupBy(opt.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  payeeRollupBy === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {payeeRollup.rows.length === 0 ? (
          <div className="border-t border-slate-100 px-5 py-8 text-center text-xs text-slate-400">
            No transactions available for the active filter.
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-200">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-slate-700">
                  <th className="py-2.5 pl-5 pr-3 font-semibold">
                    {payeeRollupBy === 'type'
                      ? 'Payee Type'
                      : payeeRollupBy === 'sub1'
                        ? 'SubPayee 1'
                        : 'SubPayee 2'}
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold">Payees</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Entries</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Income</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Expenses</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Invest / Asset</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Loan / Transfer</th>
                  <th className="py-2.5 pl-3 pr-5 text-right font-semibold">Net Cash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {payeeRollup.rows.map((row) => {
                  const canFilter =
                    (payeeRollupBy === 'type' && Boolean(onSelectPayeeTypeFilter)) ||
                    (payeeRollupBy === 'sub1' && Boolean(onSelectSubPayee1Filter));
                  const isActiveFilter =
                    (payeeRollupBy === 'type' && activePayeeType === row.key) ||
                    (payeeRollupBy === 'sub1' && activeSubPayee1 === row.key);

                  const handleRowClick = () => {
                    if (payeeRollupBy === 'type' && onSelectPayeeTypeFilter) {
                      onSelectPayeeTypeFilter(row.key);
                    } else if (payeeRollupBy === 'sub1' && onSelectSubPayee1Filter) {
                      onSelectSubPayee1Filter(row.key);
                    }
                  };

                  const openRollupAmountModal = (
                    labelSuffix: string,
                    flowType: CategoryFlowType,
                    flowTypes?: CategoryFlowType[],
                    netCashSignedTotals?: boolean
                  ) => {
                    setModalSelection({
                      categoryId: 0,
                      categoryName: `${row.label} · ${labelSuffix}`,
                      subCategory1: 'Section 6C · Payee Roll-Up',
                      flowType,
                      flowTypes,
                      month: 'all',
                      periodLabelOverride: periodLabel,
                      payeeGroupFilter: { by: payeeRollupBy, key: row.key },
                      netCashSignedTotals,
                    });
                  };

                  const hasNetCashRecords =
                    row.incomePkr > 0 ||
                    row.incomeUsd > 0 ||
                    row.expensePkr > 0 ||
                    row.expenseUsd > 0;

                  return (
                    <tr
                      key={row.key}
                      onClick={canFilter ? handleRowClick : undefined}
                      className={`transition-colors ${
                        isActiveFilter
                          ? 'bg-teal-50/70'
                          : canFilter
                            ? 'cursor-pointer hover:bg-slate-50/80'
                            : 'hover:bg-slate-50/50'
                      }`}
                    >
                      <td className="py-2.5 pl-5 pr-3 font-medium text-slate-900">
                        <div className="flex items-center gap-2">
                          <span className={row.isUnassigned ? 'italic text-amber-700' : ''}>
                            {row.label}
                          </span>
                          {isActiveFilter && (
                            <span className="rounded bg-teal-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              Filtered
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                        {row.payeeCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRollupAmountModal('All Entries', 'expense');
                          }}
                          title={`View all ${row.txCount} records for ${row.label}`}
                          className="rounded px-1.5 py-0.5 hover:bg-slate-200/70 hover:text-slate-900 hover:underline"
                        >
                          {row.txCount}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-emerald-700 tabular-nums">
                        {row.incomePkr > 0 || row.incomeUsd > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openRollupAmountModal('Income', 'income', ['income']);
                            }}
                            title={`View ${row.label} Income records`}
                            className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-emerald-50 hover:underline"
                          >
                            <span>{formatPKRWhole(row.incomePkr)}</span>
                            <span className="text-[10px] font-normal text-slate-500">
                              {formatUSDWhole(row.incomeUsd)}
                            </span>
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-900 tabular-nums">
                        {row.expensePkr > 0 || row.expenseUsd > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openRollupAmountModal('Expenses', 'expense', ['expense']);
                            }}
                            title={`View ${row.label} Expense records`}
                            className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-slate-200/70 hover:underline"
                          >
                            <span>{formatPKRWhole(row.expensePkr)}</span>
                            <span className="text-[10px] font-normal text-slate-500">
                              {formatUSDWhole(row.expenseUsd)}
                            </span>
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-sky-700 tabular-nums">
                        {row.investmentPkr > 0 || row.investmentUsd > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openRollupAmountModal('Invest / Asset', 'investment', ['investment']);
                            }}
                            title={`View ${row.label} Investment / Asset records`}
                            className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-sky-50 hover:underline"
                          >
                            <span>{formatPKRWhole(row.investmentPkr)}</span>
                            <span className="text-[10px] font-normal text-slate-500">
                              {formatUSDWhole(row.investmentUsd)}
                            </span>
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-indigo-700 tabular-nums">
                        {row.loanPkr > 0 || row.loanUsd > 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openRollupAmountModal('Loan / Transfer', 'loan', ['loan']);
                            }}
                            title={`View ${row.label} Loan / Transfer records`}
                            className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-indigo-50 hover:underline"
                          >
                            <span>{formatPKRWhole(row.loanPkr)}</span>
                            <span className="text-[10px] font-normal text-slate-500">
                              {formatUSDWhole(row.loanUsd)}
                            </span>
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td
                        className={`py-2.5 pl-3 pr-5 text-right font-mono font-semibold tabular-nums ${
                          (displayCurrency === 'PKR' ? row.netCashPkr : row.netCashUsd) >= 0
                            ? 'text-emerald-700'
                            : 'text-red-600'
                        }`}
                      >
                        {hasNetCashRecords ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openRollupAmountModal(
                                'Net Cash (Income & Expenses)',
                                row.netCashPkr >= 0 ? 'income' : 'expense',
                                ['income', 'expense'],
                                true
                              );
                            }}
                            title={`View Income & Expense records behind ${row.label} Net Cash`}
                            className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-slate-200/70 hover:underline"
                          >
                            <span>{formatPKRWhole(row.netCashPkr)}</span>
                            <span className="text-[10px] font-medium text-slate-500">
                              {formatUSDWhole(row.netCashUsd)}
                            </span>
                          </button>
                        ) : (
                          <div className="leading-tight">
                            <div>{formatPKRWhole(row.netCashPkr)}</div>
                            <div className="text-[10px] font-medium text-slate-500">
                              {formatUSDWhole(row.netCashUsd)}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-900">
                  <td className="py-2.5 pl-5 pr-3">Total ({payeeRollup.rows.length} groups)</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    {payeeRollup.totals.payeeCount}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: 0,
                          categoryName: 'All Payee Roll-Up Entries',
                          subCategory1: 'Section 6C · Payee Roll-Up Total',
                          flowType: 'expense',
                          month: 'all',
                          periodLabelOverride: periodLabel,
                        })
                      }
                      className="rounded px-1.5 py-0.5 hover:bg-slate-200/70 hover:underline"
                    >
                      {payeeRollup.totals.txCount}
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-emerald-700 tabular-nums">
                    <button
                      type="button"
                      disabled={payeeRollup.totals.incomePkr <= 0 && payeeRollup.totals.incomeUsd <= 0}
                      onClick={() =>
                        setModalSelection({
                          categoryId: 0,
                          categoryName: 'Total Income · Payee Roll-Up',
                          subCategory1: 'Section 6C · Payee Roll-Up Total',
                          flowType: 'income',
                          flowTypes: ['income'],
                          month: 'all',
                          periodLabelOverride: periodLabel,
                        })
                      }
                      className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-emerald-100/70 hover:underline disabled:cursor-default disabled:hover:bg-transparent disabled:hover:no-underline"
                    >
                      <span>{formatPKRWhole(payeeRollup.totals.incomePkr)}</span>
                      <span className="text-[10px] font-medium text-slate-500">
                        {formatUSDWhole(payeeRollup.totals.incomeUsd)}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    <button
                      type="button"
                      disabled={payeeRollup.totals.expensePkr <= 0 && payeeRollup.totals.expenseUsd <= 0}
                      onClick={() =>
                        setModalSelection({
                          categoryId: 0,
                          categoryName: 'Total Expenses · Payee Roll-Up',
                          subCategory1: 'Section 6C · Payee Roll-Up Total',
                          flowType: 'expense',
                          flowTypes: ['expense'],
                          month: 'all',
                          periodLabelOverride: periodLabel,
                        })
                      }
                      className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-slate-200/70 hover:underline disabled:cursor-default disabled:hover:bg-transparent disabled:hover:no-underline"
                    >
                      <span>{formatPKRWhole(payeeRollup.totals.expensePkr)}</span>
                      <span className="text-[10px] font-medium text-slate-500">
                        {formatUSDWhole(payeeRollup.totals.expenseUsd)}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-sky-700 tabular-nums">
                    <button
                      type="button"
                      disabled={
                        payeeRollup.totals.investmentPkr <= 0 &&
                        payeeRollup.totals.investmentUsd <= 0
                      }
                      onClick={() =>
                        setModalSelection({
                          categoryId: 0,
                          categoryName: 'Total Invest / Asset · Payee Roll-Up',
                          subCategory1: 'Section 6C · Payee Roll-Up Total',
                          flowType: 'investment',
                          flowTypes: ['investment'],
                          month: 'all',
                          periodLabelOverride: periodLabel,
                        })
                      }
                      className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-sky-100/70 hover:underline disabled:cursor-default disabled:hover:bg-transparent disabled:hover:no-underline"
                    >
                      <span>{formatPKRWhole(payeeRollup.totals.investmentPkr)}</span>
                      <span className="text-[10px] font-medium text-slate-500">
                        {formatUSDWhole(payeeRollup.totals.investmentUsd)}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-indigo-700 tabular-nums">
                    <button
                      type="button"
                      disabled={payeeRollup.totals.loanPkr <= 0 && payeeRollup.totals.loanUsd <= 0}
                      onClick={() =>
                        setModalSelection({
                          categoryId: 0,
                          categoryName: 'Total Loan / Transfer · Payee Roll-Up',
                          subCategory1: 'Section 6C · Payee Roll-Up Total',
                          flowType: 'loan',
                          flowTypes: ['loan'],
                          month: 'all',
                          periodLabelOverride: periodLabel,
                        })
                      }
                      className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-indigo-100/70 hover:underline disabled:cursor-default disabled:hover:bg-transparent disabled:hover:no-underline"
                    >
                      <span>{formatPKRWhole(payeeRollup.totals.loanPkr)}</span>
                      <span className="text-[10px] font-medium text-slate-500">
                        {formatUSDWhole(payeeRollup.totals.loanUsd)}
                      </span>
                    </button>
                  </td>
                  <td
                    className={`py-2.5 pl-3 pr-5 text-right font-mono tabular-nums ${
                      (displayCurrency === 'PKR'
                        ? payeeRollup.totals.netCashPkr
                        : payeeRollup.totals.netCashUsd) >= 0
                        ? 'text-emerald-700'
                        : 'text-red-600'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: 0,
                          categoryName: 'Total Net Cash (Income & Expenses)',
                          subCategory1: 'Section 6C · Payee Roll-Up Total',
                          flowType:
                            payeeRollup.totals.netCashPkr >= 0 ? 'income' : 'expense',
                          flowTypes: ['income', 'expense'],
                          month: 'all',
                          periodLabelOverride: periodLabel,
                          netCashSignedTotals: true,
                        })
                      }
                      className="inline-flex flex-col items-end rounded px-1.5 py-0.5 leading-tight hover:bg-slate-200/70 hover:underline"
                    >
                      <span>{formatPKRWhole(payeeRollup.totals.netCashPkr)}</span>
                      <span className="text-[10px] font-medium text-slate-500">
                        {formatUSDWhole(payeeRollup.totals.netCashUsd)}
                      </span>
                    </button>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        </div>
        )}
      </div>
        )}
      </ResizableSectionShell>
          );
        }

        return null;
      })}
      </div>
      )}
    </section>
      )}
    </ResizableSectionShell>

    <CategoryMonthEntriesModal
      selection={modalSelection}
      transactions={transactions}
      displayCurrency={displayCurrency}
      monthLabel={periodLabel}
      onEditRecord={onEditTransaction}
      onDuplicateRecord={onDuplicateTransaction}
      onRepeatRecord={onRepeatTransaction}
      onDeleteRecord={onDeleteTransaction}
      onFilterLedger={
        onSelectCategoryFilter ? (categoryId) => onSelectCategoryFilter(categoryId) : undefined
      }
      onClose={() => setModalSelection(null)}
    />
    </>
  );
}
