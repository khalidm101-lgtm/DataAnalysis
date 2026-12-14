import { type DragEvent, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileSpreadsheet,
  GripVertical,
  LayoutGrid,
  Move,
  RotateCcw,
  Table2,
} from 'lucide-react';
import type {
  CategoryFlowType,
  CategoryRow,
  DisplayCurrency,
  EnrichedTransaction,
  FilterState,
} from '../types/ledger';
import { downloadCsv, sanitizeCsvSlug } from '../utils/csvExport';
import { formatPKRWhole, formatUSDWhole, getFlowTypeLabel, getTodayISO } from '../utils/formatters';
import {
  CAR_MAINTENANCE_SUBCATEGORY_SPECS,
  computeCarIncomeWeeklySummary,
  getCarMaintenanceSubcategoryKey,
  isCarMaintenanceSubcategoryName,
  isPersonalUseVehicleTx,
  type CarMaintenanceSubcategoryKey,
} from '../utils/vehicleUtils';

import {
  CategoryMonthEntriesModal,
  type CategoryMonthSelection,
} from './CategoryMonthEntriesModal';
import { SectionLabel, type SectionLayoutControls } from './SectionLabel';
import { ResizableItemFrame, ResizableSectionShell } from './ResizableBox';
import { useSectionCollapse } from '../hooks/useSectionCollapse';
import { normalizeOrderedIds } from '../hooks/useLayoutPreferences';

interface KpiSummaryGridProps {
  transactions: EnrichedTransaction[];
  categories?: CategoryRow[];
  displayCurrency: DisplayCurrency;
  onDisplayCurrencyChange: (currency: DisplayCurrency) => void;
  filters?: FilterState;
  syncedRangeLabel?: string;
  activeCategoryId?: number | 'all';
  onSelectCategoryFilter?: (categoryId: number, month?: string) => void;
  onInlineUpdateFK?: (recNo: number, column: 'PayeeName' | 'Category', fkId: number) => void;
  onEditTransaction?: (tx: EnrichedTransaction) => void;
  onDuplicateTransaction?: (tx: EnrichedTransaction) => void;
  onRepeatTransaction?: (tx: EnrichedTransaction) => void;
  onDeleteTransaction?: (tx: EnrichedTransaction) => void | Promise<void>;
  onOpenDataHealth?: () => void;
  onOpenCarCategoryAdvisor?: () => void;
  sectionLayout?: SectionLayoutControls;
}

const MONTH_NAMES_SHORT = [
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

const MONTH_NAMES_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatMonthLabel(ym: string, style: 'short' | 'long' = 'short'): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  const year = match[1];
  const idx = Math.max(0, Math.min(11, Number(match[2]) - 1));
  const name = style === 'long' ? MONTH_NAMES_FULL[idx] : MONTH_NAMES_SHORT[idx];
  return `${name} ${year}`;
}

function formatMonthCompact(ym: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  const year2 = match[1].slice(2);
  const idx = Math.max(0, Math.min(11, Number(match[2]) - 1));
  return `${MONTH_NAMES_SHORT[idx]} '${year2}`;
}

function getSyncedMonthFromFilters(filters?: FilterState): string {
  if (!filters) return 'all';
  if (filters.datePreset === 'this_month') {
    return getTodayISO().slice(0, 7);
  }
  if (filters.datePreset === 'last_month') {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  }
  if (
    filters.datePreset === 'month_year' &&
    filters.selectedYear !== 'all' &&
    filters.selectedMonth !== 'all'
  ) {
    return `${filters.selectedYear}-${filters.selectedMonth}`;
  }
  return 'all';
}

type SummaryGroupId =
  | 'car_business'
  | 'house_investment'
  | 'loans'
  | 'mateen'
  | 'charity_zakat'
  | 'living_care'
  | 'other';

const SUMMARY_GROUP_ORDER: readonly SummaryGroupId[] = [
  'car_business',
  'house_investment',
  'loans',
  'mateen',
  'charity_zakat',
  'living_care',
  'other',
];

const SUMMARY_GROUP_META: Record<SummaryGroupId, { label: string; rank: number }> = {
  car_business: { label: 'Car Business', rank: 1 },
  house_investment: { label: 'House Construction & Investment', rank: 2 },
  loans: { label: 'Loans', rank: 3 },
  mateen: { label: 'Mateen', rank: 4 },
  charity_zakat: { label: 'Charity & Zakat', rank: 5 },
  living_care: { label: 'Expense, Gifts & Medicine', rank: 6 },
  other: { label: 'Other Categories', rank: 99 },
};

const SECTION3_LAYOUT_STORAGE_KEY = 'meridian_section3_card_layout_v1';

interface Section3CardLayout {
  groupOverrides: Record<string, SummaryGroupId>;
  groupCardOrders: Partial<Record<SummaryGroupId, string[]>>;
  groupOrder?: SummaryGroupId[];
}

function isDefaultGroupOrder(order: SummaryGroupId[] | undefined): boolean {
  if (!order || order.length !== SUMMARY_GROUP_ORDER.length) return true;
  return order.every((g, idx) => g === SUMMARY_GROUP_ORDER[idx]);
}

function loadSection3CardLayout(): Section3CardLayout {
  if (typeof window === 'undefined') {
    return { groupOverrides: {}, groupCardOrders: {} };
  }
  try {
    const raw = window.localStorage.getItem(SECTION3_LAYOUT_STORAGE_KEY);
    if (!raw) return { groupOverrides: {}, groupCardOrders: {} };
    const parsed = JSON.parse(raw) as Partial<Section3CardLayout>;
    const validGroups = new Set<SummaryGroupId>(SUMMARY_GROUP_ORDER);
    const groupOverrides: Record<string, SummaryGroupId> = {};
    if (parsed.groupOverrides && typeof parsed.groupOverrides === 'object') {
      for (const [k, v] of Object.entries(parsed.groupOverrides)) {
        if (validGroups.has(v as SummaryGroupId)) {
          groupOverrides[k] = v as SummaryGroupId;
        }
      }
    }
    const groupCardOrders: Partial<Record<SummaryGroupId, string[]>> = {};
    if (parsed.groupCardOrders && typeof parsed.groupCardOrders === 'object') {
      for (const [g, list] of Object.entries(parsed.groupCardOrders)) {
        if (validGroups.has(g as SummaryGroupId) && Array.isArray(list)) {
          groupCardOrders[g as SummaryGroupId] = list.filter((x) => typeof x === 'string');
        }
      }
    }
    const normalizedGroupOrder = Array.isArray(parsed.groupOrder)
      ? normalizeOrderedIds(parsed.groupOrder, SUMMARY_GROUP_ORDER)
      : undefined;
    return {
      groupOverrides,
      groupCardOrders,
      groupOrder: isDefaultGroupOrder(normalizedGroupOrder) ? undefined : normalizedGroupOrder,
    };
  } catch {
    return { groupOverrides: {}, groupCardOrders: {} };
  }
}

function saveSection3CardLayout(layout: Section3CardLayout): void {
  if (typeof window === 'undefined') return;
  try {
    const hasCustomGroupOrder = !isDefaultGroupOrder(layout.groupOrder);
    const isEmpty =
      Object.keys(layout.groupOverrides).length === 0 &&
      Object.keys(layout.groupCardOrders).length === 0 &&
      !hasCustomGroupOrder;
    if (isEmpty) {
      window.localStorage.removeItem(SECTION3_LAYOUT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SECTION3_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function getSummaryCardKey(cat: Pick<CategorySummaryItem, 'categoryId' | 'isCombinedCarMaint'>): string {
  return cat.isCombinedCarMaint ? 'combined-car-maint' : `cat:${cat.categoryId}`;
}

type CarBizSummaryItemId =
  | 'car_maint_combined'
  | 'car_income_weekly'
  | 'car_income_monthly'
  | 'car_investment_by_payee'
  | 'car_income_by_payee'
  | 'car_maint_by_payee'
  | 'car_net_by_payee';

const DEFAULT_CAR_BIZ_SUMMARY_ORDER: readonly CarBizSummaryItemId[] = [
  'car_maint_combined',
  'car_income_weekly',
  'car_income_monthly',
  'car_investment_by_payee',
  'car_income_by_payee',
  'car_maint_by_payee',
  'car_net_by_payee',
];

const CAR_BIZ_ORDER_STORAGE_KEY = 'meridian_section3_car_biz_order_v1';

function normalizeOrder<T extends string>(
  candidate: unknown,
  defaults: readonly T[]
): T[] {
  const validSet = new Set<T>(defaults);
  const result: T[] = [];
  if (Array.isArray(candidate)) {
    for (const item of candidate) {
      if (typeof item === 'string' && validSet.has(item as T) && !result.includes(item as T)) {
        result.push(item as T);
      }
    }
  }
  for (const def of defaults) {
    if (!result.includes(def)) result.push(def);
  }
  return result;
}

function loadCarBizOrder(): CarBizSummaryItemId[] {
  if (typeof window === 'undefined') return [...DEFAULT_CAR_BIZ_SUMMARY_ORDER];
  try {
    const raw = window.localStorage.getItem(CAR_BIZ_ORDER_STORAGE_KEY);
    if (!raw) return [...DEFAULT_CAR_BIZ_SUMMARY_ORDER];
    return normalizeOrder(JSON.parse(raw), DEFAULT_CAR_BIZ_SUMMARY_ORDER);
  } catch {
    return [...DEFAULT_CAR_BIZ_SUMMARY_ORDER];
  }
}

function saveCarBizOrder(order: CarBizSummaryItemId[]): void {
  if (typeof window === 'undefined') return;
  try {
    const isDefault = order.every((id, i) => id === DEFAULT_CAR_BIZ_SUMMARY_ORDER[i]);
    if (isDefault) {
      window.localStorage.removeItem(CAR_BIZ_ORDER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CAR_BIZ_ORDER_STORAGE_KEY, JSON.stringify(order));
    }
  } catch {
    // Ignore storage quota errors
  }
}

type Section3BlockId =
  | 'car_business_bucket'
  | 'rent_monthly'
  | 'income_by_payee'
  | 'rent_by_payee';

const DEFAULT_SECTION3_BLOCKS_ORDER: readonly Section3BlockId[] = [
  'car_business_bucket',
  'rent_monthly',
  'income_by_payee',
  'rent_by_payee',
];

const SECTION3_BLOCKS_ORDER_STORAGE_KEY = 'meridian_section3_blocks_order_v1';

function loadSection3BlocksOrder(): Section3BlockId[] {
  if (typeof window === 'undefined') return [...DEFAULT_SECTION3_BLOCKS_ORDER];
  try {
    const raw = window.localStorage.getItem(SECTION3_BLOCKS_ORDER_STORAGE_KEY);
    if (!raw) return [...DEFAULT_SECTION3_BLOCKS_ORDER];
    return normalizeOrder(JSON.parse(raw), DEFAULT_SECTION3_BLOCKS_ORDER);
  } catch {
    return [...DEFAULT_SECTION3_BLOCKS_ORDER];
  }
}

function saveSection3BlocksOrder(order: Section3BlockId[]): void {
  if (typeof window === 'undefined') return;
  try {
    const isDefault = order.every((id, i) => id === DEFAULT_SECTION3_BLOCKS_ORDER[i]);
    if (isDefault) {
      window.localStorage.removeItem(SECTION3_BLOCKS_ORDER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SECTION3_BLOCKS_ORDER_STORAGE_KEY, JSON.stringify(order));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function classifySection3Group(
  categoryName: string,
  isCombinedCarMaint = false
): { groupId: SummaryGroupId; groupRank: number; itemOrder: number } {
  const n = categoryName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

  if (n === 'car investment' || n.startsWith('car investment ')) {
    return { groupId: 'car_business', groupRank: 1, itemOrder: 10 };
  }
  if (n === 'car income' || n.startsWith('car income ')) {
    return { groupId: 'car_business', groupRank: 1, itemOrder: 11 };
  }
  if (
    isCombinedCarMaint ||
    n === 'car maintenance' ||
    n.startsWith('car maintenance ') ||
    n === 'card maintenance' ||
    n.startsWith('card maintenance ')
  ) {
    return { groupId: 'car_business', groupRank: 1, itemOrder: 12 };
  }
  if (n === 'income' || n === 'other income' || n === 'general income') {
    return { groupId: 'car_business', groupRank: 1, itemOrder: 13 };
  }
  if (
    n === 'rent' ||
    n.startsWith('rent ') ||
    n.endsWith(' rent') ||
    n.includes('rental')
  ) {
    return { groupId: 'car_business', groupRank: 1, itemOrder: 14 };
  }

  if (
    n === 'house construction' ||
    n.startsWith('house construction ') ||
    (n.includes('house') && n.includes('construction')) ||
    n === 'construction'
  ) {
    return { groupId: 'house_investment', groupRank: 2, itemOrder: 20 };
  }
  if (
    n === 'investment' ||
    n === 'investments' ||
    n === 'house investment' ||
    n === 'property investment' ||
    n === 'real estate investment' ||
    n.includes('investment')
  ) {
    return { groupId: 'house_investment', groupRank: 2, itemOrder: 21 };
  }

  if (n.includes('loan given') || n === 'loans given' || n === 'given loan') {
    return { groupId: 'loans', groupRank: 3, itemOrder: 30 };
  }
  if (
    n.includes('loan return') ||
    n.includes('loan repaid') ||
    n.includes('loan repayment') ||
    n.includes('loan recovery')
  ) {
    return { groupId: 'loans', groupRank: 3, itemOrder: 31 };
  }
  if (n.includes('loan')) {
    return { groupId: 'loans', groupRank: 3, itemOrder: 32 };
  }

  if (n.includes('mateen') && n.includes('child')) {
    return { groupId: 'mateen', groupRank: 4, itemOrder: 40 };
  }
  if (n.includes('mateen') && n.includes('case')) {
    return { groupId: 'mateen', groupRank: 4, itemOrder: 41 };
  }
  if (n.includes('mateen')) {
    return { groupId: 'mateen', groupRank: 4, itemOrder: 42 };
  }

  if (
    n.includes('charity') ||
    n.includes('sadqa') ||
    n.includes('sadaqah') ||
    n.includes('welfare') ||
    n.includes('donation')
  ) {
    return { groupId: 'charity_zakat', groupRank: 5, itemOrder: 50 };
  }
  if (n.includes('zakat')) {
    return { groupId: 'charity_zakat', groupRank: 5, itemOrder: 51 };
  }

  if (n === 'expense' || n === 'expenses') {
    return { groupId: 'living_care', groupRank: 6, itemOrder: 60 };
  }
  if (
    n === 'general expense' ||
    n === 'household expense' ||
    n === 'personal expense' ||
    n === 'misc expense' ||
    n === 'miscellaneous expense'
  ) {
    return { groupId: 'living_care', groupRank: 6, itemOrder: 61 };
  }
  if (n === 'gift' || n === 'gifts' || n.includes('gift')) {
    return { groupId: 'living_care', groupRank: 6, itemOrder: 62 };
  }
  if (n === 'medicine' || n === 'medicines' || n === 'medical' || n.includes('medicine')) {
    return { groupId: 'living_care', groupRank: 6, itemOrder: 63 };
  }

  return { groupId: 'other', groupRank: 99, itemOrder: 999 };
}

function isCarMaintTransaction(tx: EnrichedTransaction): {
  isMaint: boolean;
  matchedSubKey: CarMaintenanceSubcategoryKey | null;
  normCat: string;
} {
  const catName = tx.resolvedCategoryName || `Category #${tx.Category}`;
  const parentName = tx.resolvedCategoryParentName || '';
  const normCat = catName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (isPersonalUseVehicleTx(tx)) {
    return { isMaint: false, matchedSubKey: null, normCat };
  }
  const normParent = parentName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const normSub1 = (tx.resolvedSubCategory1 || '')
    .replace(/[-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const matchedSubKey = getCarMaintenanceSubcategoryKey({
    CategoryName: catName,
    SubCategory1: tx.resolvedSubCategory1,
    SubCategory2: '',
  });
  const isMaint =
    normCat === 'car maintenance' ||
    normCat.startsWith('car maintenance ') ||
    normCat === 'card maintenance' ||
    normCat.startsWith('card maintenance ') ||
    normParent === 'car maintenance' ||
    normSub1 === 'car maintenance' ||
    isCarMaintenanceSubcategoryName(normCat) ||
    matchedSubKey !== null;
  return { isMaint, matchedSubKey, normCat };
}

function isCarIncomeTransaction(tx: EnrichedTransaction): boolean {
  if (isPersonalUseVehicleTx(tx)) return false;
  const catName = tx.resolvedCategoryName || `Category #${tx.Category}`;
  const parentName = tx.resolvedCategoryParentName || '';
  const n = catName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const p = parentName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return n === 'car income' || n.startsWith('car income ') || p === 'car income';
}

function isIncomeCategoryTransaction(tx: EnrichedTransaction): boolean {
  const catName = tx.resolvedCategoryName || `Category #${tx.Category}`;
  const parentName = tx.resolvedCategoryParentName || '';
  const n = catName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const p = parentName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return n === 'income' || n === 'other income' || n === 'general income' || p === 'income';
}

function isRentTransaction(tx: EnrichedTransaction): boolean {
  const catName = tx.resolvedCategoryName || `Category #${tx.Category}`;
  const parentName = tx.resolvedCategoryParentName || '';
  const n = catName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const p = parentName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return (
    n === 'rent' ||
    n.startsWith('rent ') ||
    n.endsWith(' rent') ||
    n.includes('rental') ||
    p === 'rent'
  );
}

function isRentExpenseTransaction(tx: EnrichedTransaction): boolean {
  const catName = tx.resolvedCategoryName || `Category #${tx.Category}`;
  const parentName = tx.resolvedCategoryParentName || '';
  const n = catName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const p = parentName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (tx.flowType === 'expense') return true;
  if (
    /\b(expense|expenses|maint|maintenance|repair|repairs|cost|costs|fee|fees|tax|taxes|utility|utilities|bill|bills|outflow|outgoing)\b/.test(
      `${n} ${p}`
    )
  ) {
    return true;
  }
  if (tx.flowType !== 'income' && (tx.Amount < 0 || tx.AmountInDollar < 0)) {
    return true;
  }
  return false;
}

function isRentalPayeeExpenseTx(
  tx: EnrichedTransaction,
  rentPayeeIds: ReadonlySet<number>
): boolean {
  if (tx.PayeeName <= 0 || !rentPayeeIds.has(tx.PayeeName)) return false;
  if (isCarMaintTransaction(tx) || isCarIncomeTransaction(tx) || isIncomeCategoryTransaction(tx)) {
    return false;
  }
  if (isRentTransaction(tx)) {
    return isRentExpenseTransaction(tx);
  }
  const catName = (tx.resolvedCategoryName || '').toLowerCase();
  const parentName = (tx.resolvedCategoryParentName || '').toLowerCase();
  return (
    tx.flowType === 'expense' ||
    /\b(expense|expenses|maint|maintenance|repair|repairs|utility|utilities|bill|bills|tax|taxes|fee|fees)\b/.test(
      `${catName} ${parentName}`
    )
  );
}

interface CategorySummaryItem {
  categoryId: number;
  categoryIds?: number[];
  isCombinedCarMaint?: boolean;
  categoryName: string;
  parentId: number;
  parentName: string;
  subCategory1: string;
  flowType: CategoryFlowType;
  count: number;
  totalAmount: number;
  totalPkr: number;
  totalUsd: number;
  sharePct: number;
  groupId: SummaryGroupId;
  groupRank: number;
  itemOrder: number;
}

function getAmountTextTone(flowType: CategoryFlowType): string {
  switch (flowType) {
    case 'income':
      return 'text-emerald-700';
    case 'investment':
      return 'text-sky-700';
    case 'loan':
      return 'text-indigo-700';
    default:
      return 'text-slate-900';
  }
}

export function KpiSummaryGrid({
  transactions,
  categories = [],
  displayCurrency,
  onDisplayCurrencyChange,
  filters,
  syncedRangeLabel,
  activeCategoryId = 'all',
  onSelectCategoryFilter,
  onInlineUpdateFK,
  onEditTransaction,
  onDuplicateTransaction,
  onRepeatTransaction,
  onDeleteTransaction,
  onOpenDataHealth,
  onOpenCarCategoryAdvisor,
  sectionLayout,
}: KpiSummaryGridProps) {
  const [sectionOpen, toggleSectionOpen] = useSectionCollapse('Section 3', true);
  const [carBizBucketOpen, toggleCarBizBucketOpen] = useSectionCollapse(
    'Section 3 · Car Business Bucket',
    true
  );
  const [carBizOrder, setCarBizOrder] = useState<CarBizSummaryItemId[]>(() => loadCarBizOrder());
  const [section3BlocksOrder, setSection3BlocksOrder] = useState<Section3BlockId[]>(() =>
    loadSection3BlocksOrder()
  );
  const filterSignature = filters
    ? JSON.stringify({
        datePreset: filters.datePreset,
        selectedMonth: filters.selectedMonth,
        selectedYear: filters.selectedYear,
        customStart: filters.customStart,
        customEnd: filters.customEnd,
        categoryId: filters.categoryId,
        payeeId: filters.payeeId,
        payeeIds: filters.payeeIds,
        payeeType: filters.payeeType,
        subPayee1: filters.subPayee1,
        currency: filters.currency,
        search: filters.search,
      })
    : '';

  const [manualMonthState, setManualMonthState] = useState<{
    signature: string;
    month: string | null;
  }>({ signature: filterSignature, month: null });

  const selectedMonth =
    manualMonthState.signature === filterSignature ? manualMonthState.month : null;

  const setSelectedMonth = (month: string | null) => {
    setManualMonthState({ signature: filterSignature, month });
  };

  const [summaryViewMode, setSummaryViewMode] = useState<'cards' | 'table'>('cards');
  const [showMonthlyTable, setShowMonthlyTable] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<'grouped' | 'amount' | 'name'>('grouped');
  const [showAllCarIncomeWeeks, setShowAllCarIncomeWeeks] = useState<boolean>(false);
  const [showAllCarIncomeMonths, setShowAllCarIncomeMonths] = useState<boolean>(false);
  const [showAllRentMonths, setShowAllRentMonths] = useState<boolean>(false);
  const [cardLayout, setCardLayout] = useState<Section3CardLayout>(() => loadSection3CardLayout());
  const [isArrangingLayout, setIsArrangingLayout] = useState<boolean>(false);
  const [draggedCardKey, setDraggedCardKey] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{
    groupId: SummaryGroupId;
    cardKey?: string;
  } | null>(null);
  const [draggedGroupId, setDraggedGroupId] = useState<SummaryGroupId | null>(null);
  const [dropTargetGroupId, setDropTargetGroupId] = useState<SummaryGroupId | null>(null);
  const [draggedBlockId, setDraggedBlockId] = useState<Section3BlockId | null>(null);
  const [dropTargetBlockId, setDropTargetBlockId] = useState<Section3BlockId | null>(null);
  const [draggedCarBizId, setDraggedCarBizId] = useState<CarBizSummaryItemId | null>(null);
  const [dropTargetCarBizId, setDropTargetCarBizId] = useState<CarBizSummaryItemId | null>(null);
  const [modalSelection, setModalSelection] = useState<CategoryMonthSelection | null>(null);

  const monthBuckets = useMemo(() => {
    const map = new Map<string, EnrichedTransaction[]>();
    for (const tx of transactions) {
      const ym = tx.TransDate.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      const list = map.get(ym);
      if (list) list.push(tx);
      else map.set(ym, [tx]);
    }
    const sortedMonths = Array.from(map.keys()).sort((a, b) => b.localeCompare(a));
    return { map, sortedMonths };
  }, [transactions]);

  const syncedMonth = useMemo(() => getSyncedMonthFromFilters(filters), [filters]);

  const defaultMonth = useMemo(() => {
    if (filters) {
      if (syncedMonth !== 'all') {
        if (monthBuckets.sortedMonths.includes(syncedMonth)) return syncedMonth;
        return syncedMonth;
      }
      return 'all';
    }
    if (monthBuckets.sortedMonths.length === 0) return 'all';
    const currentYm = getTodayISO().slice(0, 7);
    if (monthBuckets.sortedMonths.includes(currentYm)) return currentYm;
    return monthBuckets.sortedMonths[0];
  }, [filters, syncedMonth, monthBuckets.sortedMonths]);

  const effectiveMonth = useMemo(() => {
    if (selectedMonth === 'all') return 'all';
    if (selectedMonth && monthBuckets.sortedMonths.includes(selectedMonth)) {
      return selectedMonth;
    }
    return defaultMonth;
  }, [selectedMonth, monthBuckets.sortedMonths, defaultMonth]);

  const scopedTransactions = useMemo(() => {
    if (effectiveMonth === 'all') return transactions;
    return monthBuckets.map.get(effectiveMonth) ?? [];
  }, [effectiveMonth, transactions, monthBuckets.map]);

  const {
    categorySummaries,
    periodPkrTotal,
    periodUsdTotal,
    missingUsdCount,
    carMaintSummary,
    carInvestmentSummary,
    carIncomeByPayeeSummary,
    carMaintByPayeeSummary,
    carNetByPayeeSummary,
    carNetReturn,
    incomeByPayeeSummary,
    rentByPayeeSummary,
  } = useMemo(() => {
    const map = new Map<
      number,
      {
        categoryId: number;
        categoryName: string;
        parentId: number;
        parentName: string;
        subCategory1: string;
        flowType: CategoryFlowType;
        count: number;
        totalAmount: number;
        totalPkr: number;
        totalUsd: number;
      }
    >();
    let totalVol = 0;
    let totalPkr = 0;
    let totalUsd = 0;
    let missingUsd = 0;

    const maintCatIds = new Set<number>();
    let maintPrimaryCatId = 0;
    let maintCombinedAmount = 0;
    let maintCombinedPkr = 0;
    let maintCombinedUsd = 0;
    let maintCombinedCount = 0;
    const maintSubGroups = new Map<
      string,
      {
        key: string;
        label: string;
        order: number;
        categoryIds: Set<number>;
        count: number;
        pkr: number;
        usd: number;
      }
    >();
    const carMaintByPayee = new Map<
      number,
      {
        payeeId: number;
        payeeName: string;
        categoryIds: Set<number>;
        count: number;
        pkr: number;
        usd: number;
      }
    >();

    const carInvCatIds = new Set<number>();
    let carInvTotalPkr = 0;
    let carInvTotalUsd = 0;
    let carInvTotalCount = 0;
    const carInvByPayee = new Map<
      number,
      {
        payeeId: number;
        payeeName: string;
        categoryIds: Set<number>;
        count: number;
        pkr: number;
        usd: number;
      }
    >();

    const carIncCatIds = new Set<number>();
    let carIncTotalPkr = 0;
    let carIncTotalUsd = 0;
    let carIncCount = 0;
    const carIncByPayee = new Map<
      number,
      {
        payeeId: number;
        payeeName: string;
        categoryIds: Set<number>;
        count: number;
        pkr: number;
        usd: number;
      }
    >();

    const incomeCatIds = new Set<number>();
    let incomeTotalPkr = 0;
    let incomeTotalUsd = 0;
    let incomeTotalCount = 0;
    const incomeByPayee = new Map<
      number,
      {
        payeeId: number;
        payeeName: string;
        categoryIds: Set<number>;
        count: number;
        pkr: number;
        usd: number;
      }
    >();

    const rentPayeeIds = new Set<number>();
    for (const tx of transactions) {
      if (tx.PayeeName <= 0) continue;
      if (isCarMaintTransaction(tx) || isCarIncomeTransaction(tx)) continue;
      if (isRentTransaction(tx) && !isRentExpenseTransaction(tx)) {
        rentPayeeIds.add(tx.PayeeName);
      } else if (/\brent(?:al)?\b/i.test(tx.resolvedPayeeName || '')) {
        rentPayeeIds.add(tx.PayeeName);
      }
    }

    const rentCatIds = new Set<number>();
    const rentRecNos: number[] = [];
    let rentIncomePkr = 0;
    let rentIncomeUsd = 0;
    let rentExpensePkr = 0;
    let rentExpenseUsd = 0;
    let rentTotalCount = 0;
    const rentByPayee = new Map<
      number,
      {
        payeeId: number;
        payeeName: string;
        categoryIds: Set<number>;
        recNos: number[];
        count: number;
        incomeCount: number;
        expenseCount: number;
        incomePkr: number;
        incomeUsd: number;
        expensePkr: number;
        expenseUsd: number;
      }
    >();

    for (const tx of scopedTransactions) {
      if (tx.Amount > 0 && tx.AmountInDollar === 0) {
        missingUsd += 1;
      }
      const pkrVal = Math.abs(tx.Amount);
      const usdVal = Math.abs(tx.AmountInDollar);
      const amount = displayCurrency === 'PKR' ? pkrVal : usdVal;
      totalVol += amount;
      totalPkr += pkrVal;
      totalUsd += usdVal;

      const catId = tx.Category;
      const catName = tx.resolvedCategoryName || `Category #${catId}`;
      const parentName = tx.resolvedCategoryParentName || '';
      const { isMaint, matchedSubKey, normCat } = isCarMaintTransaction(tx);

      if (isMaint) {
        maintCatIds.add(catId);
        if (normCat === 'car maintenance' || !maintPrimaryCatId) {
          if (normCat === 'car maintenance' || maintPrimaryCatId === 0) {
            maintPrimaryCatId = catId;
          }
        }
        maintCombinedAmount += amount;
        maintCombinedPkr += pkrVal;
        maintCombinedUsd += usdVal;
        maintCombinedCount += 1;

        let subKey: string;
        let label: string;
        let order: number;
        if (matchedSubKey) {
          subKey = matchedSubKey;
          const spec = CAR_MAINTENANCE_SUBCATEGORY_SPECS.find((s) => s.key === matchedSubKey);
          label = spec ? spec.shortLabel : matchedSubKey;
          const orderIdx = ['repairs', 'tires', 'tracker', 'battery', 'oil_change', 'general_service'].indexOf(
            matchedSubKey
          );
          order = orderIdx >= 0 ? orderIdx : 6;
        } else if (normCat === 'car maintenance' || normCat === 'card maintenance') {
          subKey = 'general';
          label = 'Unassigned Subcat';
          order = 90;
        } else {
          subKey = `custom_${catId}`;
          const stripped = catName.replace(/^(car|card)\s*[-–:]?\s*maintenance\s*[-–:]\s*/i, '').trim();
          label = stripped || catName;
          order = 50;
        }

        let bucket = maintSubGroups.get(subKey);
        if (!bucket) {
          bucket = {
            key: subKey,
            label,
            order,
            categoryIds: new Set<number>(),
            count: 0,
            pkr: 0,
            usd: 0,
          };
          maintSubGroups.set(subKey, bucket);
        }
        bucket.categoryIds.add(catId);
        bucket.count += 1;
        bucket.pkr += pkrVal;
        bucket.usd += usdVal;

        const payeeId = tx.PayeeName;
        const payeeName =
          tx.resolvedPayeeName || (payeeId > 0 ? `Payee #${payeeId}` : 'Unassigned Payee');
        let mpBucket = carMaintByPayee.get(payeeId);
        if (!mpBucket) {
          mpBucket = {
            payeeId,
            payeeName,
            categoryIds: new Set<number>(),
            count: 0,
            pkr: 0,
            usd: 0,
          };
          carMaintByPayee.set(payeeId, mpBucket);
        }
        mpBucket.categoryIds.add(catId);
        mpBucket.count += 1;
        mpBucket.pkr += pkrVal;
        mpBucket.usd += usdVal;
      } else {
        const existing = map.get(catId);
        if (existing) {
          existing.count += 1;
          existing.totalAmount += amount;
          existing.totalPkr += pkrVal;
          existing.totalUsd += usdVal;
        } else {
          map.set(catId, {
            categoryId: catId,
            categoryName: catName,
            parentId: tx.resolvedCategoryParentId || 0,
            parentName,
            subCategory1: tx.resolvedSubCategory1,
            flowType: tx.flowType,
            count: 1,
            totalAmount: amount,
            totalPkr: pkrVal,
            totalUsd: usdVal,
          });
        }
      }

      const isCarInvTx =
        !isPersonalUseVehicleTx(tx) &&
        (normCat === 'car investment' ||
          parentName.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase() ===
            'car investment');
      if (isCarInvTx) {
        carInvCatIds.add(catId);
        carInvTotalCount += 1;
        carInvTotalPkr += pkrVal;
        carInvTotalUsd += usdVal;

        const payeeId = tx.PayeeName;
        const payeeName =
          tx.resolvedPayeeName || (payeeId > 0 ? `Payee #${payeeId}` : 'Unassigned Payee');
        let pBucket = carInvByPayee.get(payeeId);
        if (!pBucket) {
          pBucket = {
            payeeId,
            payeeName,
            categoryIds: new Set<number>(),
            count: 0,
            pkr: 0,
            usd: 0,
          };
          carInvByPayee.set(payeeId, pBucket);
        }
        pBucket.categoryIds.add(catId);
        pBucket.count += 1;
        pBucket.pkr += pkrVal;
        pBucket.usd += usdVal;
      }

      if (isCarIncomeTransaction(tx)) {
        carIncCatIds.add(catId);
        carIncCount += 1;
        carIncTotalPkr += pkrVal;
        carIncTotalUsd += usdVal;

        const payeeId = tx.PayeeName;
        const payeeName =
          tx.resolvedPayeeName || (payeeId > 0 ? `Payee #${payeeId}` : 'Unassigned Payee');
        let ciBucket = carIncByPayee.get(payeeId);
        if (!ciBucket) {
          ciBucket = {
            payeeId,
            payeeName,
            categoryIds: new Set<number>(),
            count: 0,
            pkr: 0,
            usd: 0,
          };
          carIncByPayee.set(payeeId, ciBucket);
        }
        ciBucket.categoryIds.add(catId);
        ciBucket.count += 1;
        ciBucket.pkr += pkrVal;
        ciBucket.usd += usdVal;
      }

      if (isIncomeCategoryTransaction(tx)) {
        incomeCatIds.add(catId);
        incomeTotalCount += 1;
        incomeTotalPkr += pkrVal;
        incomeTotalUsd += usdVal;

        const payeeId = tx.PayeeName;
        const payeeName =
          tx.resolvedPayeeName || (payeeId > 0 ? `Payee #${payeeId}` : 'Unassigned Payee');
        let iBucket = incomeByPayee.get(payeeId);
        if (!iBucket) {
          iBucket = {
            payeeId,
            payeeName,
            categoryIds: new Set<number>(),
            count: 0,
            pkr: 0,
            usd: 0,
          };
          incomeByPayee.set(payeeId, iBucket);
        }
        iBucket.categoryIds.add(catId);
        iBucket.count += 1;
        iBucket.pkr += pkrVal;
        iBucket.usd += usdVal;
      }

      const isRentCatTx = isRentTransaction(tx);
      const isRentPayeeExp = !isRentCatTx && isRentalPayeeExpenseTx(tx, rentPayeeIds);
      if (isRentCatTx || isRentPayeeExp) {
        const isExpense = isRentPayeeExp || isRentExpenseTransaction(tx);
        rentCatIds.add(catId);
        rentRecNos.push(tx.RecNo);
        rentTotalCount += 1;
        if (isExpense) {
          rentExpensePkr += pkrVal;
          rentExpenseUsd += usdVal;
        } else {
          rentIncomePkr += pkrVal;
          rentIncomeUsd += usdVal;
        }

        const payeeId = tx.PayeeName;
        const payeeName =
          tx.resolvedPayeeName || (payeeId > 0 ? `Payee #${payeeId}` : 'Unassigned Payee');
        let rBucket = rentByPayee.get(payeeId);
        if (!rBucket) {
          rBucket = {
            payeeId,
            payeeName,
            categoryIds: new Set<number>(),
            recNos: [],
            count: 0,
            incomeCount: 0,
            expenseCount: 0,
            incomePkr: 0,
            incomeUsd: 0,
            expensePkr: 0,
            expenseUsd: 0,
          };
          rentByPayee.set(payeeId, rBucket);
        }
        rBucket.categoryIds.add(catId);
        rBucket.recNos.push(tx.RecNo);
        rBucket.count += 1;
        if (isExpense) {
          rBucket.expenseCount += 1;
          rBucket.expensePkr += pkrVal;
          rBucket.expenseUsd += usdVal;
        } else {
          rBucket.incomeCount += 1;
          rBucket.incomePkr += pkrVal;
          rBucket.incomeUsd += usdVal;
        }
      }
    }

    const items: CategorySummaryItem[] = Array.from(map.values()).map((item) => {
      const grp = classifySection3Group(item.categoryName, false);
      return {
        ...item,
        sharePct: totalVol > 0 ? (item.totalAmount / totalVol) * 100 : 0,
        ...grp,
      };
    });

    if (maintCombinedCount > 0) {
      const allMaintIds = Array.from(maintCatIds);
      const grp = classifySection3Group('Car Maintenance', true);
      items.push({
        categoryId: maintPrimaryCatId || allMaintIds[0] || -9001,
        categoryIds: allMaintIds,
        isCombinedCarMaint: true,
        categoryName: 'Car Maintenance',
        parentId: 0,
        parentName: '',
        subCategory1: 'Repairs · Tires · Tracker · Battery · Other',
        flowType: 'expense',
        count: maintCombinedCount,
        totalAmount: maintCombinedAmount,
        totalPkr: maintCombinedPkr,
        totalUsd: maintCombinedUsd,
        sharePct: totalVol > 0 ? (maintCombinedAmount / totalVol) * 100 : 0,
        ...grp,
      });
    }

    items.sort((a, b) => {
      if (sortBy === 'grouped') {
        if (a.groupRank !== b.groupRank) return a.groupRank - b.groupRank;
        if (a.itemOrder !== b.itemOrder) return a.itemOrder - b.itemOrder;
        if (b.totalAmount !== a.totalAmount) return b.totalAmount - a.totalAmount;
        return a.categoryName.localeCompare(b.categoryName);
      }
      if (sortBy === 'name') {
        return a.categoryName.localeCompare(b.categoryName);
      }
      if (b.totalAmount !== a.totalAmount) return b.totalAmount - a.totalAmount;
      return a.categoryName.localeCompare(b.categoryName);
    });

    const maintItemsList = Array.from(maintSubGroups.values())
      .sort((a, b) => a.order - b.order || b.pkr - a.pkr || a.label.localeCompare(b.label))
      .map((x) => ({
        key: x.key,
        label: x.label,
        categoryIds: Array.from(x.categoryIds),
        count: x.count,
        pkr: x.pkr,
        usd: x.usd,
      }));
    if (!maintSubGroups.has('general')) {
      maintItemsList.push({
        key: 'general',
        label: 'Unassigned Subcat',
        categoryIds: [],
        count: 0,
        pkr: 0,
        usd: 0,
      });
    }
    const maintItems = maintItemsList;

    const hasSubcategories = maintItems.some((m) => m.key !== 'general');

    const carInvBaseTotal = displayCurrency === 'PKR' ? carInvTotalPkr : carInvTotalUsd;
    const carInvPayees = Array.from(carInvByPayee.values())
      .map((p) => {
        const val = displayCurrency === 'PKR' ? p.pkr : p.usd;
        return {
          payeeId: p.payeeId,
          payeeName: p.payeeName,
          categoryIds: Array.from(p.categoryIds),
          count: p.count,
          pkr: p.pkr,
          usd: p.usd,
          sharePct: carInvBaseTotal > 0 ? (val / carInvBaseTotal) * 100 : 0,
        };
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.payeeName.localeCompare(b.payeeName);
        }
        const av = displayCurrency === 'PKR' ? a.pkr : a.usd;
        const bv = displayCurrency === 'PKR' ? b.pkr : b.usd;
        if (bv !== av) return bv - av;
        return a.payeeName.localeCompare(b.payeeName);
      });

    const incomeBaseTotal = displayCurrency === 'PKR' ? incomeTotalPkr : incomeTotalUsd;
    const incomePayees = Array.from(incomeByPayee.values())
      .map((p) => {
        const val = displayCurrency === 'PKR' ? p.pkr : p.usd;
        return {
          payeeId: p.payeeId,
          payeeName: p.payeeName,
          categoryIds: Array.from(p.categoryIds),
          count: p.count,
          pkr: p.pkr,
          usd: p.usd,
          sharePct: incomeBaseTotal > 0 ? (val / incomeBaseTotal) * 100 : 0,
        };
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.payeeName.localeCompare(b.payeeName);
        }
        const av = displayCurrency === 'PKR' ? a.pkr : a.usd;
        const bv = displayCurrency === 'PKR' ? b.pkr : b.usd;
        if (bv !== av) return bv - av;
        return a.payeeName.localeCompare(b.payeeName);
      });

    const rentNetTotalPkr = rentIncomePkr - rentExpensePkr;
    const rentNetTotalUsd = rentIncomeUsd - rentExpenseUsd;
    const rentBaseTotal = displayCurrency === 'PKR' ? rentNetTotalPkr : rentNetTotalUsd;
    const rentPayees = Array.from(rentByPayee.values())
      .map((p) => {
        const netPkr = p.incomePkr - p.expensePkr;
        const netUsd = p.incomeUsd - p.expenseUsd;
        const val = displayCurrency === 'PKR' ? netPkr : netUsd;
        return {
          payeeId: p.payeeId,
          payeeName: p.payeeName,
          categoryIds: Array.from(p.categoryIds),
          recNos: p.recNos,
          count: p.count,
          incomeCount: p.incomeCount,
          expenseCount: p.expenseCount,
          incomePkr: p.incomePkr,
          incomeUsd: p.incomeUsd,
          expensePkr: p.expensePkr,
          expenseUsd: p.expenseUsd,
          pkr: netPkr,
          usd: netUsd,
          sharePct: rentBaseTotal > 0 ? (val / rentBaseTotal) * 100 : 0,
        };
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.payeeName.localeCompare(b.payeeName);
        }
        const av = displayCurrency === 'PKR' ? a.pkr : a.usd;
        const bv = displayCurrency === 'PKR' ? b.pkr : b.usd;
        if (bv !== av) return bv - av;
        return a.payeeName.localeCompare(b.payeeName);
      });

    const carIncBaseTotal = displayCurrency === 'PKR' ? carIncTotalPkr : carIncTotalUsd;
    const carIncPayees = Array.from(carIncByPayee.values())
      .map((p) => {
        const val = displayCurrency === 'PKR' ? p.pkr : p.usd;
        return {
          payeeId: p.payeeId,
          payeeName: p.payeeName,
          categoryIds: Array.from(p.categoryIds),
          count: p.count,
          pkr: p.pkr,
          usd: p.usd,
          sharePct: carIncBaseTotal > 0 ? (val / carIncBaseTotal) * 100 : 0,
        };
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.payeeName.localeCompare(b.payeeName);
        }
        const av = displayCurrency === 'PKR' ? a.pkr : a.usd;
        const bv = displayCurrency === 'PKR' ? b.pkr : b.usd;
        if (bv !== av) return bv - av;
        return a.payeeName.localeCompare(b.payeeName);
      });

    const carMaintBaseTotal = displayCurrency === 'PKR' ? maintCombinedPkr : maintCombinedUsd;
    const carMaintPayees = Array.from(carMaintByPayee.values())
      .map((p) => {
        const val = displayCurrency === 'PKR' ? p.pkr : p.usd;
        return {
          payeeId: p.payeeId,
          payeeName: p.payeeName,
          categoryIds: Array.from(p.categoryIds),
          count: p.count,
          pkr: p.pkr,
          usd: p.usd,
          sharePct: carMaintBaseTotal > 0 ? (val / carMaintBaseTotal) * 100 : 0,
        };
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.payeeName.localeCompare(b.payeeName);
        }
        const av = displayCurrency === 'PKR' ? a.pkr : a.usd;
        const bv = displayCurrency === 'PKR' ? b.pkr : b.usd;
        if (bv !== av) return bv - av;
        return a.payeeName.localeCompare(b.payeeName);
      });

    const carNetPayeeIds = new Set<number>([
      ...carIncByPayee.keys(),
      ...carMaintByPayee.keys(),
    ]);
    const carNetPayees = Array.from(carNetPayeeIds)
      .map((payeeId) => {
        const inc = carIncByPayee.get(payeeId);
        const maint = carMaintByPayee.get(payeeId);
        const payeeName =
          inc?.payeeName ??
          maint?.payeeName ??
          (payeeId > 0 ? `Payee #${payeeId}` : 'Unassigned Payee');
        const categoryIds = Array.from(
          new Set<number>([
            ...(inc ? Array.from(inc.categoryIds) : []),
            ...(maint ? Array.from(maint.categoryIds) : []),
          ])
        );
        const incomePkr = inc?.pkr ?? 0;
        const incomeUsd = inc?.usd ?? 0;
        const incomeCount = inc?.count ?? 0;
        const maintPkr = maint?.pkr ?? 0;
        const maintUsd = maint?.usd ?? 0;
        const maintCount = maint?.count ?? 0;
        const netPkr = incomePkr - maintPkr;
        const netUsd = incomeUsd - maintUsd;
        return {
          payeeId,
          payeeName,
          categoryIds,
          incomeCount,
          maintCount,
          count: incomeCount + maintCount,
          incomePkr,
          incomeUsd,
          maintPkr,
          maintUsd,
          netPkr,
          netUsd,
          marginPct: incomePkr > 0 ? (netPkr / incomePkr) * 100 : null,
        };
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.payeeName.localeCompare(b.payeeName);
        }
        const av = displayCurrency === 'PKR' ? a.netPkr : a.netUsd;
        const bv = displayCurrency === 'PKR' ? b.netPkr : b.netUsd;
        if (bv !== av) return bv - av;
        return a.payeeName.localeCompare(b.payeeName);
      });

    const carNetPkr = carIncTotalPkr - maintCombinedPkr;
    const carNetUsd = carIncTotalUsd - maintCombinedUsd;

    return {
      categorySummaries: items,
      periodPkrTotal: totalPkr,
      periodUsdTotal: totalUsd,
      missingUsdCount: missingUsd,
      carMaintSummary:
        maintCombinedCount > 0 && (hasSubcategories || maintItems.length > 0)
          ? {
              hasSubcategories,
              allCategoryIds: Array.from(maintCatIds),
              count: maintCombinedCount,
              pkr: maintCombinedPkr,
              usd: maintCombinedUsd,
              items: maintItems,
            }
          : null,
      carInvestmentSummary:
        carInvTotalCount > 0
          ? {
              allCategoryIds: Array.from(carInvCatIds),
              count: carInvTotalCount,
              pkr: carInvTotalPkr,
              usd: carInvTotalUsd,
              payees: carInvPayees,
            }
          : null,
      carIncomeByPayeeSummary:
        carIncCount > 0
          ? {
              allCategoryIds: Array.from(carIncCatIds),
              count: carIncCount,
              pkr: carIncTotalPkr,
              usd: carIncTotalUsd,
              payees: carIncPayees,
            }
          : null,
      carMaintByPayeeSummary:
        maintCombinedCount > 0
          ? {
              allCategoryIds: Array.from(maintCatIds),
              count: maintCombinedCount,
              pkr: maintCombinedPkr,
              usd: maintCombinedUsd,
              payees: carMaintPayees,
            }
          : null,
      carNetByPayeeSummary:
        carIncCount > 0 || maintCombinedCount > 0
          ? {
              allCategoryIds: Array.from(new Set([...carIncCatIds, ...maintCatIds])),
              incomeCount: carIncCount,
              maintCount: maintCombinedCount,
              count: carIncCount + maintCombinedCount,
              incomePkr: carIncTotalPkr,
              incomeUsd: carIncTotalUsd,
              maintPkr: maintCombinedPkr,
              maintUsd: maintCombinedUsd,
              netPkr: carNetPkr,
              netUsd: carNetUsd,
              marginPct: carIncTotalPkr > 0 ? (carNetPkr / carIncTotalPkr) * 100 : null,
              payees: carNetPayees,
            }
          : null,
      carNetReturn:
        carIncCount > 0 || maintCombinedCount > 0
          ? {
              allCategoryIds: Array.from(new Set([...carIncCatIds, ...maintCatIds])),
              incomePkr: carIncTotalPkr,
              incomeUsd: carIncTotalUsd,
              incomeCount: carIncCount,
              maintPkr: maintCombinedPkr,
              maintUsd: maintCombinedUsd,
              maintCount: maintCombinedCount,
              netPkr: carNetPkr,
              netUsd: carNetUsd,
              count: carIncCount + maintCombinedCount,
              marginPct: carIncTotalPkr > 0 ? (carNetPkr / carIncTotalPkr) * 100 : null,
            }
          : null,
      incomeByPayeeSummary:
        incomeTotalCount > 0
          ? {
              allCategoryIds: Array.from(incomeCatIds),
              count: incomeTotalCount,
              pkr: incomeTotalPkr,
              usd: incomeTotalUsd,
              payees: incomePayees,
            }
          : null,
      rentByPayeeSummary:
        rentTotalCount > 0
          ? {
              allCategoryIds: Array.from(rentCatIds),
              recNos: rentRecNos,
              count: rentTotalCount,
              incomePkr: rentIncomePkr,
              incomeUsd: rentIncomeUsd,
              expensePkr: rentExpensePkr,
              expenseUsd: rentExpenseUsd,
              pkr: rentNetTotalPkr,
              usd: rentNetTotalUsd,
              payees: rentPayees,
            }
          : null,
    };
  }, [scopedTransactions, transactions, displayCurrency, sortBy]);

  const rentMonthlySummary = useMemo(() => {
    const rentCatIds = new Set<number>();
    let totalPkr = 0;
    let totalUsd = 0;
    let totalCount = 0;
    const byMonth = new Map<
      string,
      { ym: string; count: number; pkr: number; usd: number; categoryIds: Set<number> }
    >();

    const rentPayeeIds = new Set<number>();
    for (const tx of transactions) {
      if (tx.PayeeName <= 0) continue;
      if (isCarMaintTransaction(tx) || isCarIncomeTransaction(tx)) continue;
      if (isRentTransaction(tx) && !isRentExpenseTransaction(tx)) {
        rentPayeeIds.add(tx.PayeeName);
      } else if (/\brent(?:al)?\b/i.test(tx.resolvedPayeeName || '')) {
        rentPayeeIds.add(tx.PayeeName);
      }
    }

    for (const tx of transactions) {
      const isRentCatTx = isRentTransaction(tx);
      const isRentPayeeExp = !isRentCatTx && isRentalPayeeExpenseTx(tx, rentPayeeIds);
      if (!isRentCatTx && !isRentPayeeExp) continue;
      const isExpense = isRentPayeeExp || isRentExpenseTransaction(tx);
      const sign = isExpense ? -1 : 1;
      const ym = tx.TransDate.slice(0, 7);
      const pkr = sign * Math.abs(tx.Amount);
      const usd = sign * Math.abs(tx.AmountInDollar);
      rentCatIds.add(tx.Category);
      totalPkr += pkr;
      totalUsd += usd;
      totalCount += 1;

      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      let m = byMonth.get(ym);
      if (!m) {
        m = { ym, count: 0, pkr: 0, usd: 0, categoryIds: new Set<number>() };
        byMonth.set(ym, m);
      }
      m.categoryIds.add(tx.Category);
      m.count += 1;
      m.pkr += pkr;
      m.usd += usd;
    }

    if (totalCount === 0) return null;

    const months = Array.from(byMonth.values())
      .sort((a, b) => b.ym.localeCompare(a.ym))
      .map((m) => ({
        ym: m.ym,
        label: formatMonthCompact(m.ym),
        fullLabel: formatMonthLabel(m.ym, 'long'),
        count: m.count,
        pkr: m.pkr,
        usd: m.usd,
        categoryIds: Array.from(m.categoryIds),
      }));

    const monthCount = months.length;
    return {
      allCategoryIds: Array.from(rentCatIds),
      count: totalCount,
      pkr: totalPkr,
      usd: totalUsd,
      avgPerMonthPkr: monthCount > 0 ? totalPkr / monthCount : 0,
      avgPerMonthUsd: monthCount > 0 ? totalUsd / monthCount : 0,
      months,
    };
  }, [transactions]);

  type GroupCardEntry =
    | { key: string; kind: 'category'; item: CategorySummaryItem }
    | { key: 'car-net-return'; kind: 'car_net_return' };

  const allGroupSections = useMemo(() => {
    const bucketMap = new Map<SummaryGroupId, GroupCardEntry[]>();
    for (const gid of SUMMARY_GROUP_ORDER) {
      bucketMap.set(gid, []);
    }

    for (const item of categorySummaries) {
      const key = getSummaryCardKey(item);
      const targetGroup = cardLayout.groupOverrides[key] ?? item.groupId;
      bucketMap.get(targetGroup)?.push({ key, kind: 'category', item });
    }

    if (carNetReturn) {
      const netKey = 'car-net-return';
      const targetGroup = cardLayout.groupOverrides[netKey] ?? 'car_business';
      bucketMap.get(targetGroup)?.push({ key: netKey, kind: 'car_net_return' });
    }

    const activeGroupOrder = cardLayout.groupOrder ?? SUMMARY_GROUP_ORDER;

    return activeGroupOrder.map((id) => {
      const rawEntries = bucketMap.get(id) ?? [];
      const savedOrder = cardLayout.groupCardOrders[id];
      let entries = rawEntries;
      if (savedOrder && savedOrder.length > 0 && rawEntries.length > 1) {
        const orderIndex = new Map<string, number>();
        savedOrder.forEach((k, idx) => orderIndex.set(k, idx));
        entries = [...rawEntries].sort((a, b) => {
          const ia = orderIndex.get(a.key);
          const ib = orderIndex.get(b.key);
          if (ia !== undefined && ib !== undefined) return ia - ib;
          if (ia !== undefined) return -1;
          if (ib !== undefined) return 1;
          return 0;
        });
      }
      const pkrTotal = entries.reduce(
        (s, e) => (e.kind === 'category' ? s + e.item.totalPkr : s),
        0
      );
      const usdTotal = entries.reduce(
        (s, e) => (e.kind === 'category' ? s + e.item.totalUsd : s),
        0
      );
      const count = entries.reduce(
        (s, e) => (e.kind === 'category' ? s + e.item.count : s),
        0
      );
      return {
        id,
        label: SUMMARY_GROUP_META[id].label,
        entries,
        pkrTotal,
        usdTotal,
        count,
      };
    });
  }, [categorySummaries, carNetReturn, cardLayout]);

  const hasCustomLayout =
    Object.keys(cardLayout.groupOverrides).length > 0 ||
    Object.keys(cardLayout.groupCardOrders).length > 0 ||
    !isDefaultGroupOrder(cardLayout.groupOrder);

  const updateCardLayout = (updater: (prev: Section3CardLayout) => Section3CardLayout) => {
    setCardLayout((prev) => {
      const next = updater(prev);
      saveSection3CardLayout(next);
      return next;
    });
  };

  const moveNamedGroupStep = (
    groupId: SummaryGroupId,
    visibleIds: SummaryGroupId[],
    delta: -1 | 1
  ) => {
    const visIdx = visibleIds.indexOf(groupId);
    const targetVisIdx = visIdx + delta;
    if (visIdx < 0 || targetVisIdx < 0 || targetVisIdx >= visibleIds.length) return;
    const neighborId = visibleIds[targetVisIdx];
    updateCardLayout((prev) => {
      const base = [...(prev.groupOrder ?? SUMMARY_GROUP_ORDER)];
      const idxA = base.indexOf(groupId);
      const idxB = base.indexOf(neighborId);
      if (idxA < 0 || idxB < 0) return prev;
      base[idxA] = neighborId;
      base[idxB] = groupId;
      return {
        ...prev,
        groupOrder: isDefaultGroupOrder(base) ? undefined : base,
      };
    });
  };

  const moveNamedGroupBefore = (sourceGroupId: SummaryGroupId, targetGroupId: SummaryGroupId) => {
    if (!sourceGroupId || !targetGroupId || sourceGroupId === targetGroupId) return;
    updateCardLayout((prev) => {
      const base = [...(prev.groupOrder ?? SUMMARY_GROUP_ORDER)];
      const fromIdx = base.indexOf(sourceGroupId);
      const toIdx = base.indexOf(targetGroupId);
      if (fromIdx < 0 || toIdx < 0) return prev;
      base.splice(fromIdx, 1);
      const nextTargetIdx = base.indexOf(targetGroupId);
      const insertAt = fromIdx < toIdx ? nextTargetIdx + 1 : nextTargetIdx;
      base.splice(Math.max(0, insertAt), 0, sourceGroupId);
      return {
        ...prev,
        groupOrder: isDefaultGroupOrder(base) ? undefined : base,
      };
    });
  };

  const moveCardToGroupAndPosition = (
    sourceKey: string,
    targetGroupId: SummaryGroupId,
    targetCardKey?: string
  ) => {
    if (!sourceKey) return;
    if (targetCardKey && targetCardKey === sourceKey) return;

    updateCardLayout((prev) => {
      const nextOverrides: Record<string, SummaryGroupId> = {
        ...prev.groupOverrides,
        [sourceKey]: targetGroupId,
      };
      const nextOrders: Partial<Record<SummaryGroupId, string[]>> = {
        ...prev.groupCardOrders,
      };

      for (const sec of allGroupSections) {
        const currentKeys = sec.entries.map((e) => e.key);
        if (sec.id !== targetGroupId) {
          const existing = nextOrders[sec.id] ?? currentKeys;
          if (existing.includes(sourceKey)) {
            const filtered = existing.filter((k) => k !== sourceKey);
            if (filtered.length > 0) nextOrders[sec.id] = filtered;
            else delete nextOrders[sec.id];
          }
        }
      }

      const targetSection = allGroupSections.find((s) => s.id === targetGroupId);
      const visibleTargetKeys = targetSection ? targetSection.entries.map((e) => e.key) : [];
      const mergedBase = [...(nextOrders[targetGroupId] ?? [])];
      for (const k of visibleTargetKeys) {
        if (!mergedBase.includes(k)) mergedBase.push(k);
      }

      const oldIdxInTarget = mergedBase.indexOf(sourceKey);
      const withoutSource = mergedBase.filter((k) => k !== sourceKey);

      if (targetCardKey) {
        const targetIdx = withoutSource.indexOf(targetCardKey);
        if (targetIdx >= 0) {
          const insertAt =
            oldIdxInTarget >= 0 && oldIdxInTarget < targetIdx ? targetIdx + 1 : targetIdx;
          withoutSource.splice(insertAt, 0, sourceKey);
        } else {
          withoutSource.push(sourceKey);
        }
      } else {
        withoutSource.push(sourceKey);
      }

      nextOrders[targetGroupId] = withoutSource;
      return {
        ...prev,
        groupOverrides: nextOverrides,
        groupCardOrders: nextOrders,
      };
    });
  };

  const moveCardStep = (cardKey: string, groupId: SummaryGroupId, delta: -1 | 1) => {
    const targetSection = allGroupSections.find((s) => s.id === groupId);
    if (!targetSection) return;
    const visibleKeys = targetSection.entries.map((e) => e.key);
    const idx = visibleKeys.indexOf(cardKey);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= visibleKeys.length) return;

    const swapped = [...visibleKeys];
    const [moved] = swapped.splice(idx, 1);
    swapped.splice(nextIdx, 0, moved);

    updateCardLayout((prev) => {
      const prevSaved = prev.groupCardOrders[groupId] ?? [];
      const extras = prevSaved.filter((k) => !swapped.includes(k));
      return {
        ...prev,
        groupCardOrders: {
          ...prev.groupCardOrders,
          [groupId]: [...swapped, ...extras],
        },
      };
    });
  };

  const resetCardLayout = () => {
    const empty: Section3CardLayout = { groupOverrides: {}, groupCardOrders: {}, groupOrder: undefined };
    saveSection3CardLayout(empty);
    setCardLayout(empty);
    setIsArrangingLayout(false);
  };

  const carIncomeWeekly = useMemo(
    () => computeCarIncomeWeeklySummary(scopedTransactions, effectiveMonth),
    [scopedTransactions, effectiveMonth]
  );

  const carIncomeMonthlySummary = useMemo(() => {
    const catIds = new Set<number>();
    let totalPkr = 0;
    let totalUsd = 0;
    let totalCount = 0;
    const byMonth = new Map<
      string,
      { ym: string; count: number; pkr: number; usd: number; categoryIds: Set<number> }
    >();

    for (const tx of transactions) {
      if (!isCarIncomeTransaction(tx)) continue;
      const sign = tx.flowType === 'expense' ? -1 : 1;
      const pkr = sign * Math.abs(tx.Amount);
      const usd = sign * Math.abs(tx.AmountInDollar);
      const ym = tx.TransDate.slice(0, 7);

      catIds.add(tx.Category);
      totalPkr += pkr;
      totalUsd += usd;
      totalCount += 1;

      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      let m = byMonth.get(ym);
      if (!m) {
        m = { ym, count: 0, pkr: 0, usd: 0, categoryIds: new Set<number>() };
        byMonth.set(ym, m);
      }
      m.categoryIds.add(tx.Category);
      m.count += 1;
      m.pkr += pkr;
      m.usd += usd;
    }

    if (totalCount === 0) return null;

    const months = Array.from(byMonth.values())
      .sort((a, b) => b.ym.localeCompare(a.ym))
      .map((m) => ({
        ym: m.ym,
        label: formatMonthCompact(m.ym),
        fullLabel: formatMonthLabel(m.ym, 'long'),
        count: m.count,
        pkr: m.pkr,
        usd: m.usd,
        categoryIds: Array.from(m.categoryIds),
      }));

    const monthCount = months.length;
    return {
      allCategoryIds: Array.from(catIds),
      count: totalCount,
      pkr: totalPkr,
      usd: totalUsd,
      avgPerMonthPkr: monthCount > 0 ? totalPkr / monthCount : 0,
      avgPerMonthUsd: monthCount > 0 ? totalUsd / monthCount : 0,
      months,
    };
  }, [transactions]);

  const categoryMonthlyMatrix = useMemo(() => {
    if (!showMonthlyTable || monthBuckets.sortedMonths.length === 0) {
      return [];
    }
    const rowMap = new Map<
      number,
      {
        categoryId: number;
        categoryIds?: number[];
        isCombinedCarMaint?: boolean;
        categoryName: string;
        parentId: number;
        parentName: string;
        subCategory1: string;
        flowType: CategoryFlowType;
        count: number;
        total: number;
        totalPkr: number;
        totalUsd: number;
        byMonth: Map<string, { pkr: number; usd: number }>;
        groupRank: number;
        itemOrder: number;
      }
    >();

    const maintIds = new Set<number>();
    let maintPrimaryCatId = 0;
    let maintCount = 0;
    let maintTotal = 0;
    let maintTotalPkr = 0;
    let maintTotalUsd = 0;
    const maintByMonth = new Map<string, { pkr: number; usd: number }>();

    for (const tx of transactions) {
      const ym = tx.TransDate.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      const pkrVal = Math.abs(tx.Amount);
      const usdVal = Math.abs(tx.AmountInDollar);
      const val = displayCurrency === 'PKR' ? pkrVal : usdVal;
      const catId = tx.Category;
      const catName = tx.resolvedCategoryName || `Category #${catId}`;
      const parentName = tx.resolvedCategoryParentName || '';
      const { isMaint, normCat } = isCarMaintTransaction(tx);

      if (isMaint) {
        maintIds.add(catId);
        if (normCat === 'car maintenance' || !maintPrimaryCatId) {
          if (normCat === 'car maintenance' || maintPrimaryCatId === 0) {
            maintPrimaryCatId = catId;
          }
        }
        maintCount += 1;
        maintTotal += val;
        maintTotalPkr += pkrVal;
        maintTotalUsd += usdVal;
        const mPrev = maintByMonth.get(ym) ?? { pkr: 0, usd: 0 };
        maintByMonth.set(ym, { pkr: mPrev.pkr + pkrVal, usd: mPrev.usd + usdVal });
      } else {
        let entry = rowMap.get(catId);
        if (!entry) {
          const grp = classifySection3Group(catName, false);
          entry = {
            categoryId: catId,
            categoryName: catName,
            parentId: tx.resolvedCategoryParentId || 0,
            parentName,
            subCategory1: tx.resolvedSubCategory1,
            flowType: tx.flowType,
            count: 0,
            total: 0,
            totalPkr: 0,
            totalUsd: 0,
            byMonth: new Map(),
            groupRank: grp.groupRank,
            itemOrder: grp.itemOrder,
          };
          rowMap.set(catId, entry);
        }
        entry.count += 1;
        entry.total += val;
        entry.totalPkr += pkrVal;
        entry.totalUsd += usdVal;
        const prevMonth = entry.byMonth.get(ym) ?? { pkr: 0, usd: 0 };
        entry.byMonth.set(ym, { pkr: prevMonth.pkr + pkrVal, usd: prevMonth.usd + usdVal });
      }
    }

    const rows = Array.from(rowMap.values());
    if (maintCount > 0) {
      const grp = classifySection3Group('Car Maintenance', true);
      const allIds = Array.from(maintIds);
      rows.push({
        categoryId: maintPrimaryCatId || allIds[0] || -9001,
        categoryIds: allIds,
        isCombinedCarMaint: true,
        categoryName: 'Car Maintenance',
        parentId: 0,
        parentName: '',
        subCategory1: 'Repairs · Tires · Tracker · Battery · Other',
        flowType: 'expense',
        count: maintCount,
        total: maintTotal,
        totalPkr: maintTotalPkr,
        totalUsd: maintTotalUsd,
        byMonth: maintByMonth,
        groupRank: grp.groupRank,
        itemOrder: grp.itemOrder,
      });
    }

    rows.sort((a, b) => {
      if (sortBy === 'grouped') {
        if (a.groupRank !== b.groupRank) return a.groupRank - b.groupRank;
        if (a.itemOrder !== b.itemOrder) return a.itemOrder - b.itemOrder;
        return b.total - a.total || a.categoryName.localeCompare(b.categoryName);
      }
      if (sortBy === 'name') {
        return a.categoryName.localeCompare(b.categoryName);
      }
      return b.total - a.total || a.categoryName.localeCompare(b.categoryName);
    });
    return rows;
  }, [showMonthlyTable, transactions, monthBuckets.sortedMonths, displayCurrency, sortBy]);

  const activeMonthIndex =
    effectiveMonth === 'all' ? -1 : monthBuckets.sortedMonths.indexOf(effectiveMonth);
  const hasOlderMonth =
    activeMonthIndex >= 0 && activeMonthIndex < monthBuckets.sortedMonths.length - 1;
  const hasNewerMonth = activeMonthIndex > 0;

  const activePeriodLabel =
    effectiveMonth === 'all'
      ? syncedRangeLabel || 'All filtered months'
      : formatMonthLabel(effectiveMonth, 'long');

  const handleExportSummaryCsv = () => {
    const rows = categorySummaries.map((cat) => [
      activePeriodLabel,
      cat.isCombinedCarMaint && cat.categoryIds ? cat.categoryIds.join(',') : cat.categoryId,
      cat.categoryName,
      cat.parentName,
      cat.subCategory1,
      getFlowTypeLabel(cat.flowType),
      cat.count,
      cat.totalPkr.toFixed(2),
      cat.totalUsd.toFixed(2),
      `${cat.sharePct.toFixed(1)}%`,
    ]);
    rows.push([
      activePeriodLabel,
      '',
      `TOTAL (${categorySummaries.length} categories)`,
      '',
      '',
      '',
      scopedTransactions.length,
      periodPkrTotal.toFixed(2),
      periodUsdTotal.toFixed(2),
      '100.0%',
    ]);
    downloadCsv(
      `section-3-summary-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      [
        'Period',
        'CategoryID',
        'CategoryName',
        'ParentCategory',
        'SubCategory1',
        'FlowType',
        'Entries',
        'TotalPKR',
        'TotalUSD',
        'SharePct',
      ],
      rows
    );
  };

  const handleExportCarIncomeWeeklyCsv = () => {
    if (!carIncomeWeekly) return;
    const rows: Array<Array<string | number>> = carIncomeWeekly.weeks.map((wk) => [
      wk.label,
      wk.fullLabel,
      wk.startDate,
      wk.endDate,
      wk.count,
      wk.pkr.toFixed(2),
      wk.usd.toFixed(2),
    ]);
    rows.push([
      'Calendar Week Avg',
      `${carIncomeWeekly.calendarWeeks.toFixed(1)} calendar weeks`,
      '',
      '',
      carIncomeWeekly.count,
      carIncomeWeekly.perCalendarWeekPkr.toFixed(2),
      carIncomeWeekly.perCalendarWeekUsd.toFixed(2),
    ]);
    rows.push([
      'Active Week Avg',
      `${carIncomeWeekly.activeWeeksCount} active weeks`,
      '',
      '',
      carIncomeWeekly.count,
      carIncomeWeekly.perActiveWeekPkr.toFixed(2),
      carIncomeWeekly.perActiveWeekUsd.toFixed(2),
    ]);
    downloadCsv(
      `section-3-car-income-weekly-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      ['Week', 'RangeLabel', 'StartDate', 'EndDate', 'Entries', 'AmountPKR', 'AmountUSD'],
      rows
    );
  };

  const handleExportCarIncomeMonthlyCsv = () => {
    if (!carIncomeMonthlySummary) return;
    const rows: Array<Array<string | number>> = carIncomeMonthlySummary.months.map((m) => [
      m.ym,
      m.fullLabel,
      m.count,
      m.pkr.toFixed(2),
      m.usd.toFixed(2),
    ]);
    rows.push([
      'Avg / Month',
      `${carIncomeMonthlySummary.months.length} active months`,
      carIncomeMonthlySummary.count,
      carIncomeMonthlySummary.avgPerMonthPkr.toFixed(2),
      carIncomeMonthlySummary.avgPerMonthUsd.toFixed(2),
    ]);
    rows.push([
      'TOTAL',
      `${carIncomeMonthlySummary.months.length} months`,
      carIncomeMonthlySummary.count,
      carIncomeMonthlySummary.pkr.toFixed(2),
      carIncomeMonthlySummary.usd.toFixed(2),
    ]);
    downloadCsv(
      `section-3-car-income-monthly-${getTodayISO()}.csv`,
      ['Month', 'PeriodLabel', 'Entries', 'AmountPKR', 'AmountUSD'],
      rows
    );
  };

  const handleExportCarInvestmentByPayeeCsv = () => {
    if (!carInvestmentSummary) return;
    const rows: Array<Array<string | number>> = carInvestmentSummary.payees.map((p) => [
      activePeriodLabel,
      p.payeeId,
      p.payeeName,
      p.count,
      p.pkr.toFixed(2),
      p.usd.toFixed(2),
      `${p.sharePct.toFixed(1)}%`,
    ]);
    rows.push([
      activePeriodLabel,
      '',
      `TOTAL (${carInvestmentSummary.payees.length} payees)`,
      carInvestmentSummary.count,
      carInvestmentSummary.pkr.toFixed(2),
      carInvestmentSummary.usd.toFixed(2),
      '100.0%',
    ]);
    downloadCsv(
      `section-3-car-investment-by-payee-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      ['Period', 'PayeeID', 'PayeeName', 'Entries', 'AmountPKR', 'AmountUSD', 'SharePct'],
      rows
    );
  };

  const handleExportCarIncomeByPayeeCsv = () => {
    if (!carIncomeByPayeeSummary) return;
    const rows: Array<Array<string | number>> = carIncomeByPayeeSummary.payees.map((p) => [
      activePeriodLabel,
      p.payeeId,
      p.payeeName,
      p.count,
      p.pkr.toFixed(2),
      p.usd.toFixed(2),
      `${p.sharePct.toFixed(1)}%`,
    ]);
    rows.push([
      activePeriodLabel,
      '',
      `TOTAL (${carIncomeByPayeeSummary.payees.length} payees)`,
      carIncomeByPayeeSummary.count,
      carIncomeByPayeeSummary.pkr.toFixed(2),
      carIncomeByPayeeSummary.usd.toFixed(2),
      '100.0%',
    ]);
    downloadCsv(
      `section-3-car-income-by-payee-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      ['Period', 'PayeeID', 'PayeeName', 'Entries', 'AmountPKR', 'AmountUSD', 'SharePct'],
      rows
    );
  };

  const handleExportCarMaintByPayeeCsv = () => {
    if (!carMaintByPayeeSummary) return;
    const rows: Array<Array<string | number>> = carMaintByPayeeSummary.payees.map((p) => [
      activePeriodLabel,
      p.payeeId,
      p.payeeName,
      p.count,
      p.pkr.toFixed(2),
      p.usd.toFixed(2),
      `${p.sharePct.toFixed(1)}%`,
    ]);
    rows.push([
      activePeriodLabel,
      '',
      `TOTAL (${carMaintByPayeeSummary.payees.length} payees)`,
      carMaintByPayeeSummary.count,
      carMaintByPayeeSummary.pkr.toFixed(2),
      carMaintByPayeeSummary.usd.toFixed(2),
      '100.0%',
    ]);
    downloadCsv(
      `section-3-car-maintenance-by-payee-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      ['Period', 'PayeeID', 'PayeeName', 'Entries', 'AmountPKR', 'AmountUSD', 'SharePct'],
      rows
    );
  };

  const handleExportCarNetByPayeeCsv = () => {
    if (!carNetByPayeeSummary) return;
    const rows: Array<Array<string | number>> = carNetByPayeeSummary.payees.map((p) => [
      activePeriodLabel,
      p.payeeId,
      p.payeeName,
      p.incomeCount,
      p.maintCount,
      p.incomePkr.toFixed(2),
      p.incomeUsd.toFixed(2),
      p.maintPkr.toFixed(2),
      p.maintUsd.toFixed(2),
      p.netPkr.toFixed(2),
      p.netUsd.toFixed(2),
      p.marginPct !== null ? `${p.marginPct.toFixed(1)}%` : '',
    ]);
    rows.push([
      activePeriodLabel,
      '',
      `TOTAL (${carNetByPayeeSummary.payees.length} payees)`,
      carNetByPayeeSummary.incomeCount,
      carNetByPayeeSummary.maintCount,
      carNetByPayeeSummary.incomePkr.toFixed(2),
      carNetByPayeeSummary.incomeUsd.toFixed(2),
      carNetByPayeeSummary.maintPkr.toFixed(2),
      carNetByPayeeSummary.maintUsd.toFixed(2),
      carNetByPayeeSummary.netPkr.toFixed(2),
      carNetByPayeeSummary.netUsd.toFixed(2),
      carNetByPayeeSummary.marginPct !== null ? `${carNetByPayeeSummary.marginPct.toFixed(1)}%` : '',
    ]);
    downloadCsv(
      `section-3-car-net-income-by-payee-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      [
        'Period',
        'PayeeID',
        'PayeeName',
        'IncomeEntries',
        'MaintEntries',
        'CarIncomePKR',
        'CarIncomeUSD',
        'CarMaintPKR',
        'CarMaintUSD',
        'NetIncomePKR',
        'NetIncomeUSD',
        'MarginPct',
      ],
      rows
    );
  };

  const handleExportRentMonthlyCsv = () => {
    if (!rentMonthlySummary) return;
    const rows: Array<Array<string | number>> = rentMonthlySummary.months.map((m) => [
      m.ym,
      m.fullLabel,
      m.count,
      m.pkr.toFixed(2),
      m.usd.toFixed(2),
    ]);
    rows.push([
      'Avg / Month',
      `${rentMonthlySummary.months.length} active months`,
      rentMonthlySummary.count,
      rentMonthlySummary.avgPerMonthPkr.toFixed(2),
      rentMonthlySummary.avgPerMonthUsd.toFixed(2),
    ]);
    rows.push([
      'TOTAL',
      `${rentMonthlySummary.months.length} months`,
      rentMonthlySummary.count,
      rentMonthlySummary.pkr.toFixed(2),
      rentMonthlySummary.usd.toFixed(2),
    ]);
    downloadCsv(
      `section-3-rent-monthly-summary-${getTodayISO()}.csv`,
      ['Month', 'PeriodLabel', 'Entries', 'AmountPKR', 'AmountUSD'],
      rows
    );
  };

  const handleExportIncomeByPayeeCsv = () => {
    if (!incomeByPayeeSummary) return;
    const rows: Array<Array<string | number>> = incomeByPayeeSummary.payees.map((p) => [
      activePeriodLabel,
      p.payeeId,
      p.payeeName,
      p.count,
      p.pkr.toFixed(2),
      p.usd.toFixed(2),
      `${p.sharePct.toFixed(1)}%`,
    ]);
    rows.push([
      activePeriodLabel,
      '',
      `TOTAL (${incomeByPayeeSummary.payees.length} payees)`,
      incomeByPayeeSummary.count,
      incomeByPayeeSummary.pkr.toFixed(2),
      incomeByPayeeSummary.usd.toFixed(2),
      '100.0%',
    ]);
    downloadCsv(
      `section-3-income-by-payee-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      ['Period', 'PayeeID', 'PayeeName', 'Entries', 'AmountPKR', 'AmountUSD', 'SharePct'],
      rows
    );
  };

  const handleExportRentByPayeeCsv = () => {
    if (!rentByPayeeSummary) return;
    const rows: Array<Array<string | number>> = rentByPayeeSummary.payees.map((p) => [
      activePeriodLabel,
      p.payeeId,
      p.payeeName,
      p.count,
      p.incomePkr.toFixed(2),
      p.incomeUsd.toFixed(2),
      p.expensePkr.toFixed(2),
      p.expenseUsd.toFixed(2),
      p.pkr.toFixed(2),
      p.usd.toFixed(2),
      `${p.sharePct.toFixed(1)}%`,
    ]);
    rows.push([
      activePeriodLabel,
      '',
      `TOTAL NET (${rentByPayeeSummary.payees.length} payees)`,
      rentByPayeeSummary.count,
      rentByPayeeSummary.incomePkr.toFixed(2),
      rentByPayeeSummary.incomeUsd.toFixed(2),
      rentByPayeeSummary.expensePkr.toFixed(2),
      rentByPayeeSummary.expenseUsd.toFixed(2),
      rentByPayeeSummary.pkr.toFixed(2),
      rentByPayeeSummary.usd.toFixed(2),
      '100.0%',
    ]);
    downloadCsv(
      `section-3-rent-by-payee-${sanitizeCsvSlug(activePeriodLabel)}-${getTodayISO()}.csv`,
      [
        'Period',
        'PayeeID',
        'PayeeName',
        'Entries',
        'RentalIncomePKR',
        'RentalIncomeUSD',
        'RentalExpensePKR',
        'RentalExpenseUSD',
        'NetRentPKR',
        'NetRentUSD',
        'SharePct',
      ],
      rows
    );
  };

  const handleExportMonthlyMatrixCsv = () => {
    const monthsAsc = [...monthBuckets.sortedMonths];
    const headers = [
      'CategoryID',
      'CategoryName',
      'ParentCategory',
      'SubCategory1',
      'FlowType',
      'Entries',
      ...monthsAsc.map((ym) => `${formatMonthLabel(ym, 'short')} (${displayCurrency})`),
      'TotalPKR',
      'TotalUSD',
    ];
    const rows = categoryMonthlyMatrix.map((row) => [
      row.isCombinedCarMaint && row.categoryIds ? row.categoryIds.join(',') : row.categoryId,
      row.categoryName,
      row.parentName,
      row.subCategory1,
      getFlowTypeLabel(row.flowType),
      row.count,
      ...monthsAsc.map((ym) => {
        const cell = row.byMonth.get(ym);
        if (!cell) return '0.00';
        return (displayCurrency === 'PKR' ? cell.pkr : cell.usd).toFixed(2);
      }),
      row.totalPkr.toFixed(2),
      row.totalUsd.toFixed(2),
    ]);
    downloadCsv(
      `section-3-category-monthly-matrix-${displayCurrency.toLowerCase()}-${getTodayISO()}.csv`,
      headers,
      rows
    );
  };

  return (
    <ResizableSectionShell
      itemKey="section-3-summary"
      label="Section 3 Summary"
      isOpen={sectionOpen}
      minHeight={180}
      isDragged={sectionLayout?.isDragged}
      isDropTarget={sectionLayout?.isDropTarget}
      onDragOver={sectionLayout?.onSectionDragOver}
      onDrop={sectionLayout?.onSectionDrop}
    >
      {({ isResized, hasCustomHeight, resetSize }) => (
    <section
      aria-label="Category Summary Metrics"
      className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
        hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
      }`}
    >
      <SectionLabel
        code="Section 3"
        title="Summary Metrics & Category Matrix"
        onExportCsv={handleExportSummaryCsv}
        exportDisabled={categorySummaries.length === 0}
        exportTitle="Export Section 3 category summary metrics as CSV"
        isOpen={sectionOpen}
        onToggleOpen={toggleSectionOpen}
        collapsedSummary={`${activePeriodLabel} · ${categorySummaries.length} categories · ${formatPKRWhole(periodPkrTotal)} / ${formatUSDWhole(periodUsdTotal)}`}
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
      <div className={`space-y-2.5 p-3 ${hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="font-semibold text-slate-900">
            Summary Metrics (PKR / USD)
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-teal-800">{activePeriodLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {categorySummaries.length} categor{categorySummaries.length === 1 ? 'y' : 'ies'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {scopedTransactions.length} entr{scopedTransactions.length === 1 ? 'y' : 'ies'}
          </span>
          {categorySummaries.length > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                Total {formatPKRWhole(periodPkrTotal)} / {formatUSDWhole(periodUsdTotal)}
              </span>
            </>
          )}
          {missingUsdCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700">
                {missingUsdCount} PKR entr{missingUsdCount === 1 ? 'y has' : 'ies have'} $0 USD
              </span>
              {onOpenDataHealth && (
                <button
                  type="button"
                  onClick={onOpenDataHealth}
                  className="font-medium text-teal-700 hover:underline whitespace-nowrap shrink-0"
                >
                  Fix in Data Health
                </button>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Cards / Table View Toggle */}
          <div
            className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5"
            role="group"
            aria-label="Category Summary View Mode"
          >
            <button
              type="button"
              onClick={() => setSummaryViewMode('cards')}
              aria-pressed={summaryViewMode === 'cards'}
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                summaryViewMode === 'cards'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setSummaryViewMode('table')}
              aria-pressed={summaryViewMode === 'table'}
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                summaryViewMode === 'table'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>Table</span>
            </button>
          </div>

          {/* Sort Order */}
          {categorySummaries.length > 1 && (
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5"
              role="group"
              aria-label="Sort Category Cards"
            >
              <button
                type="button"
                onClick={() => setSortBy('grouped')}
                className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sortBy === 'grouped'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Grouped
              </button>
              <button
                type="button"
                onClick={() => {
                  setSortBy('amount');
                  setIsArrangingLayout(false);
                }}
                className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sortBy === 'amount'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By Amount
              </button>
              <button
                type="button"
                onClick={() => {
                  setSortBy('name');
                  setIsArrangingLayout(false);
                }}
                className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sortBy === 'name'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                A–Z
              </button>
            </div>
          )}

          {summaryViewMode === 'cards' && categorySummaries.length > 1 && (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (sortBy !== 'grouped') setSortBy('grouped');
                  setIsArrangingLayout((prev) => (sortBy !== 'grouped' ? true : !prev));
                }}
                aria-pressed={isArrangingLayout && sortBy === 'grouped'}
                title="Move summary blocks within a group or into another block"
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isArrangingLayout && sortBy === 'grouped'
                    ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Move className="h-3.5 w-3.5" />
                <span>{isArrangingLayout && sortBy === 'grouped' ? 'Done Moving' : 'Move Blocks'}</span>
              </button>
              {hasCustomLayout && (
                <button
                  type="button"
                  onClick={resetCardLayout}
                  title="Reset summary blocks back to default groups and order"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Layout</span>
                </button>
              )}
            </div>
          )}

          {/* Per-Month Selector */}
          {monthBuckets.sortedMonths.length > 0 && (
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5"
              role="group"
              aria-label="Summary Month Selector"
            >
              <button
                type="button"
                disabled={!hasOlderMonth}
                onClick={() => {
                  if (hasOlderMonth) {
                    setSelectedMonth(monthBuckets.sortedMonths[activeMonthIndex + 1]);
                  }
                }}
                title="Previous (older) month"
                aria-label="Previous month"
                className="inline-flex h-[30px] w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              <div className="relative flex items-center">
                <Calendar className="pointer-events-none ml-1.5 h-3.5 w-3.5 text-teal-700" />
                <select
                  aria-label="Select month for Summary Metrics"
                  value={effectiveMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-[30px] bg-transparent pl-1.5 pr-6 text-xs font-semibold text-slate-800 focus:outline-none"
                >
                  {monthBuckets.sortedMonths.map((ym) => {
                    const cnt = monthBuckets.map.get(ym)?.length ?? 0;
                    return (
                      <option key={ym} value={ym}>
                        {formatMonthLabel(ym, 'short')} ({cnt})
                      </option>
                    );
                  })}
                  <option value="all">
                    {syncedRangeLabel ? `${syncedRangeLabel} (${transactions.length})` : `All Filtered (${transactions.length})`}
                  </option>
                </select>
              </div>

              <button
                type="button"
                disabled={!hasNewerMonth}
                onClick={() => {
                  if (hasNewerMonth) {
                    setSelectedMonth(monthBuckets.sortedMonths[activeMonthIndex - 1]);
                  }
                }}
                title="Next (newer) month"
                aria-label="Next month"
                className="inline-flex h-[30px] w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {monthBuckets.sortedMonths.length > 0 && (
            <button
              type="button"
              onClick={() => setShowMonthlyTable((prev) => !prev)}
              aria-expanded={showMonthlyTable}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showMonthlyTable
                  ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>Monthly Table</span>
            </button>
          )}

          <div
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
            role="group"
            aria-label="Category Summary Display Currency"
          >
            <button
              type="button"
              onClick={() => onDisplayCurrencyChange('PKR')}
              className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                displayCurrency === 'PKR'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PKR (Rs)
            </button>
            <button
              type="button"
              onClick={() => onDisplayCurrencyChange('USD')}
              className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                displayCurrency === 'USD'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              USD ($)
            </button>
          </div>
        </div>
      </div>

      {/* Ordered Section 3 Summary Blocks (Collapsible Car Business Bucket + Monthly/Payee Strips) */}
      {(() => {
        const visibleCarBizIds = carBizOrder.filter((id) => {
          switch (id) {
            case 'car_maint_combined':
              return Boolean(carMaintSummary);
            case 'car_income_weekly':
              return Boolean(carIncomeWeekly);
            case 'car_income_monthly':
              return Boolean(carIncomeMonthlySummary);
            case 'car_investment_by_payee':
              return Boolean(carInvestmentSummary);
            case 'car_income_by_payee':
              return Boolean(carIncomeByPayeeSummary);
            case 'car_maint_by_payee':
              return Boolean(carMaintByPayeeSummary);
            case 'car_net_by_payee':
              return Boolean(carNetByPayeeSummary);
            default:
              return false;
          }
        });

        const moveCarBizItem = (itemId: CarBizSummaryItemId, delta: -1 | 1) => {
          const visIdx = visibleCarBizIds.indexOf(itemId);
          const targetVisIdx = visIdx + delta;
          if (visIdx < 0 || targetVisIdx < 0 || targetVisIdx >= visibleCarBizIds.length) return;
          const neighborId = visibleCarBizIds[targetVisIdx];
          setCarBizOrder((prev) => {
            const idxA = prev.indexOf(itemId);
            const idxB = prev.indexOf(neighborId);
            if (idxA < 0 || idxB < 0) return prev;
            const next = [...prev];
            next[idxA] = neighborId;
            next[idxB] = itemId;
            saveCarBizOrder(next);
            return next;
          });
        };

        const moveCarBizBefore = (
          sourceId: CarBizSummaryItemId,
          targetId: CarBizSummaryItemId
        ) => {
          if (!sourceId || !targetId || sourceId === targetId) return;
          setCarBizOrder((prev) => {
            const fromIdx = prev.indexOf(sourceId);
            const toIdx = prev.indexOf(targetId);
            if (fromIdx < 0 || toIdx < 0) return prev;
            const next = [...prev];
            next.splice(fromIdx, 1);
            const nextToIdx = next.indexOf(targetId);
            next.splice(fromIdx < toIdx ? nextToIdx + 1 : nextToIdx, 0, sourceId);
            saveCarBizOrder(next);
            return next;
          });
        };

        const isCarBizOrderCustom = carBizOrder.some(
          (id, idx) => id !== DEFAULT_CAR_BIZ_SUMMARY_ORDER[idx]
        );

        const resetCarBizOrder = () => {
          const next = [...DEFAULT_CAR_BIZ_SUMMARY_ORDER];
          saveCarBizOrder(next);
          setCarBizOrder(next);
        };

        const visibleSection3Blocks = section3BlocksOrder.filter((id) => {
          switch (id) {
            case 'car_business_bucket':
              return visibleCarBizIds.length > 0;
            case 'rent_monthly':
              return Boolean(rentMonthlySummary);
            case 'income_by_payee':
              return Boolean(incomeByPayeeSummary);
            case 'rent_by_payee':
              return Boolean(rentByPayeeSummary);
            default:
              return false;
          }
        });

        const moveSection3Block = (blockId: Section3BlockId, delta: -1 | 1) => {
          const visIdx = visibleSection3Blocks.indexOf(blockId);
          const targetVisIdx = visIdx + delta;
          if (visIdx < 0 || targetVisIdx < 0 || targetVisIdx >= visibleSection3Blocks.length) return;
          const neighborId = visibleSection3Blocks[targetVisIdx];
          setSection3BlocksOrder((prev) => {
            const idxA = prev.indexOf(blockId);
            const idxB = prev.indexOf(neighborId);
            if (idxA < 0 || idxB < 0) return prev;
            const next = [...prev];
            next[idxA] = neighborId;
            next[idxB] = blockId;
            saveSection3BlocksOrder(next);
            return next;
          });
        };

        const moveSection3BlockBefore = (
          sourceId: Section3BlockId,
          targetId: Section3BlockId
        ) => {
          if (!sourceId || !targetId || sourceId === targetId) return;
          setSection3BlocksOrder((prev) => {
            const fromIdx = prev.indexOf(sourceId);
            const toIdx = prev.indexOf(targetId);
            if (fromIdx < 0 || toIdx < 0) return prev;
            const next = [...prev];
            next.splice(fromIdx, 1);
            const nextToIdx = next.indexOf(targetId);
            next.splice(fromIdx < toIdx ? nextToIdx + 1 : nextToIdx, 0, sourceId);
            saveSection3BlocksOrder(next);
            return next;
          });
        };

        const getBlockDragProps = (blockId: Section3BlockId, label: string) => ({
          onDragOver: (e: DragEvent<HTMLDivElement>) => {
            if (!e.dataTransfer.types.includes('application/x-sec3-block')) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetBlockId !== blockId) setDropTargetBlockId(blockId);
          },
          onDrop: (e: DragEvent<HTMLDivElement>) => {
            const src = e.dataTransfer.getData('application/x-sec3-block') as Section3BlockId | '';
            if (!src) return;
            e.preventDefault();
            e.stopPropagation();
            if (src !== blockId) moveSection3BlockBefore(src, blockId);
            setDraggedBlockId(null);
            setDropTargetBlockId(null);
          },
          dragHandle: (
            <div
              draggable
              onDragStart={(e: DragEvent<HTMLDivElement>) => {
                e.stopPropagation();
                setDraggedBlockId(blockId);
                e.dataTransfer.setData('application/x-sec3-block', blockId);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => {
                setDraggedBlockId(null);
                setDropTargetBlockId(null);
              }}
              title={`Drag to move ${label}`}
              aria-label={`Drag to move ${label}`}
              className="inline-flex h-5 w-5 shrink-0 cursor-grab items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 active:cursor-grabbing"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </div>
          ),
          isDragged: draggedBlockId === blockId,
          isDropTarget: dropTargetBlockId === blockId && draggedBlockId !== blockId,
        });

        const getCarBizDragProps = (itemId: CarBizSummaryItemId, label: string) => ({
          onDragOver: (e: DragEvent<HTMLDivElement>) => {
            if (!e.dataTransfer.types.includes('application/x-sec3-carbiz')) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetCarBizId !== itemId) setDropTargetCarBizId(itemId);
          },
          onDrop: (e: DragEvent<HTMLDivElement>) => {
            const src = e.dataTransfer.getData('application/x-sec3-carbiz') as CarBizSummaryItemId | '';
            if (!src) return;
            e.preventDefault();
            e.stopPropagation();
            if (src !== itemId) moveCarBizBefore(src, itemId);
            setDraggedCarBizId(null);
            setDropTargetCarBizId(null);
          },
          dragHandle: (
            <div
              draggable
              onDragStart={(e: DragEvent<HTMLDivElement>) => {
                e.stopPropagation();
                setDraggedCarBizId(itemId);
                e.dataTransfer.setData('application/x-sec3-carbiz', itemId);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => {
                setDraggedCarBizId(null);
                setDropTargetCarBizId(null);
              }}
              title={`Drag to move ${label}`}
              aria-label={`Drag to move ${label}`}
              className="inline-flex h-5 w-5 shrink-0 cursor-grab items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 active:cursor-grabbing"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </div>
          ),
          isDragged: draggedCarBizId === itemId,
          isDropTarget: dropTargetCarBizId === itemId && draggedCarBizId !== itemId,
        });

        const renderMoveControls = (
          canMoveUp: boolean,
          canMoveDown: boolean,
          onUp: () => void,
          onDown: () => void,
          label: string
        ) => (
          <div className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={onUp}
              title={`Move ${label} up`}
              aria-label={`Move ${label} up`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={onDown}
              title={`Move ${label} down`}
              aria-label={`Move ${label} down`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
          </div>
        );

        const renderCarBizItem = (itemId: CarBizSummaryItemId, visIdx: number) => {
          const canUp = visIdx > 0;
          const canDown = visIdx < visibleCarBizIds.length - 1;

          if (itemId === 'car_maint_combined' && carMaintSummary) {
            const cbDrag = getCarBizDragProps(itemId, 'Car Maintenance Combined');
            return (
              <ResizableItemFrame
                key={itemId}
                itemKey={`sec3-carbiz:${itemId}`}
                label="Car Maintenance Combined"
                minWidth={240}
                minHeight={44}
                onDragOver={cbDrag.onDragOver}
                onDrop={cbDrag.onDrop}
                className={`group flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/40 px-3 py-2 text-xs ${
                  cbDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${cbDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {cbDrag.dragHandle}
                  <button
                    type="button"
                    onClick={() =>
                      setModalSelection({
                        categoryId: carMaintSummary.allCategoryIds[0] ?? 0,
                        categoryIds: carMaintSummary.allCategoryIds,
                        categoryName: 'Car Maintenance (All Subcategories)',
                        subCategory1: 'Combined OpEx Rollup',
                        flowType: 'expense',
                        month: effectiveMonth,
                        showMaintenanceSubcategoryAssign: true,
                      })
                    }
                    className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                    title="View all Car Maintenance + subcategory entries"
                  >
                    Car Maintenance Combined ({carMaintSummary.count}):
                  </button>
                  <span className="font-mono font-bold text-red-700 tabular-nums">
                    {formatPKRWhole(carMaintSummary.pkr)} / {formatUSDWhole(carMaintSummary.usd)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {carMaintSummary.items.map((sub) => {
                    const isUnassigned = sub.key === 'general';
                    const isClickable =
                      sub.count > 0 || (isUnassigned && Boolean(onOpenCarCategoryAdvisor));
                    return (
                      <button
                        key={sub.key}
                        type="button"
                        disabled={!isClickable}
                        title={
                          isUnassigned && sub.count === 0
                            ? '0 unassigned Car Maintenance rows in this period — click to open Car Categories in Data Health'
                            : `View ${sub.label} entries (${sub.count})`
                        }
                        onClick={() => {
                          if (sub.count === 0 && isUnassigned && onOpenCarCategoryAdvisor) {
                            onOpenCarCategoryAdvisor();
                            return;
                          }
                          if (sub.categoryIds.length === 0) return;
                          setModalSelection({
                            categoryId: sub.categoryIds[0] ?? 0,
                            categoryIds: sub.categoryIds,
                            categoryName: `Car Maintenance · ${sub.label}`,
                            subCategory1: 'Car Maintenance',
                            flowType: 'expense',
                            month: effectiveMonth,
                            showMaintenanceSubcategoryAssign: true,
                          });
                        }}
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:cursor-default disabled:opacity-70 ${
                          isUnassigned && sub.count > 0
                            ? 'border-amber-400 bg-amber-100/80 font-semibold text-amber-950 hover:border-teal-600 hover:text-teal-900'
                            : isUnassigned && sub.count === 0
                              ? 'border-slate-200 bg-white/80 text-slate-500 hover:border-teal-600 hover:text-teal-800'
                              : 'border-amber-200 bg-white text-slate-800 hover:border-teal-600 hover:text-teal-800'
                        }`}
                      >
                        <span>{sub.label}</span>
                        <span className="text-[10px] opacity-75 tabular-nums">({sub.count})</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            isUnassigned && sub.count === 0 ? 'text-slate-500' : 'text-red-700'
                          }`}
                        >
                          {displayCurrency === 'PKR'
                            ? formatPKRWhole(sub.pkr)
                            : formatUSDWhole(sub.usd)}
                        </span>
                      </button>
                    );
                  })}
                  {onOpenCarCategoryAdvisor && (
                    <button
                      type="button"
                      onClick={onOpenCarCategoryAdvisor}
                      title="Open Car Business Categories & Unassigned Subcat Advisor in Data Health"
                      className="inline-flex items-center rounded border border-teal-700/30 bg-teal-50/70 px-2 py-0.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap"
                    >
                      Data Health
                    </button>
                  )}
                  {renderMoveControls(
                    canUp,
                    canDown,
                    () => moveCarBizItem(itemId, -1),
                    () => moveCarBizItem(itemId, 1),
                    'Car Maintenance Combined'
                  )}
                </div>
              </ResizableItemFrame>
            );
          }

          if (itemId === 'car_income_weekly' && carIncomeWeekly) {
            const cbDrag = getCarBizDragProps(itemId, 'Car Income / Week');
            return (
              <ResizableItemFrame
                key={itemId}
                itemKey={`sec3-carbiz:${itemId}`}
                label="Car Income / Week"
                minWidth={240}
                minHeight={44}
                onDragOver={cbDrag.onDragOver}
                onDrop={cbDrag.onDrop}
                className={`group flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-2 text-xs ${
                  cbDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${cbDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {cbDrag.dragHandle}
                  <button
                    type="button"
                    onClick={() =>
                      setModalSelection({
                        categoryId: carIncomeWeekly.categoryIds[0] ?? 0,
                        categoryIds: carIncomeWeekly.categoryIds,
                        categoryName: 'Car Income',
                        subCategory1: 'Weekly Run-Rate',
                        flowType: 'income',
                        month: effectiveMonth,
                      })
                    }
                    className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                    title="View all Car Income entries for this period"
                  >
                    Car Income / Week ({carIncomeWeekly.count}):
                  </button>
                  <span className="inline-flex items-baseline gap-1">
                    <span className="text-[11px] font-medium text-slate-600">Calendar Wk:</span>
                    <span className="font-mono font-bold text-emerald-700 tabular-nums">
                      {formatPKRWhole(carIncomeWeekly.perCalendarWeekPkr)} /{' '}
                      {formatUSDWhole(carIncomeWeekly.perCalendarWeekUsd)}
                    </span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      ({carIncomeWeekly.calendarWeeks.toFixed(1)} wks)
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    |
                  </span>
                  <span className="inline-flex items-baseline gap-1">
                    <span className="text-[11px] font-medium text-slate-600">Active Wk Avg:</span>
                    <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                      {formatPKRWhole(carIncomeWeekly.perActiveWeekPkr)} /{' '}
                      {formatUSDWhole(carIncomeWeekly.perActiveWeekUsd)}
                    </span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      ({carIncomeWeekly.activeWeeksCount} active wk
                      {carIncomeWeekly.activeWeeksCount === 1 ? '' : 's'})
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {carIncomeWeekly.weeks.length > 0 && (
                    <>
                      {(showAllCarIncomeWeeks
                        ? carIncomeWeekly.weeks
                        : carIncomeWeekly.weeks.slice(0, 8)
                      ).map((wk) => (
                        <button
                          key={wk.startDate}
                          type="button"
                          onClick={() =>
                            setModalSelection({
                              categoryId: carIncomeWeekly.categoryIds[0] ?? 0,
                              categoryIds: carIncomeWeekly.categoryIds,
                              categoryName: 'Car Income',
                              subCategory1: `${wk.count} entr${wk.count === 1 ? 'y' : 'ies'}`,
                              flowType: 'income',
                              month: effectiveMonth,
                              startDate: wk.startDate,
                              endDate: wk.endDate,
                              periodLabelOverride: wk.fullLabel,
                            })
                          }
                          title={`View ${wk.count} Car Income entr${wk.count === 1 ? 'y' : 'ies'} for ${wk.fullLabel}`}
                          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-600 hover:text-teal-800"
                        >
                          <span>{wk.label}</span>
                          <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                            {displayCurrency === 'PKR'
                              ? formatPKRWhole(wk.pkr)
                              : formatUSDWhole(wk.usd)}
                          </span>
                        </button>
                      ))}
                      {carIncomeWeekly.weeks.length > 8 && (
                        <button
                          type="button"
                          onClick={() => setShowAllCarIncomeWeeks((prev) => !prev)}
                          aria-expanded={showAllCarIncomeWeeks}
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-100/70 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 transition-colors hover:bg-emerald-200/70 whitespace-nowrap"
                        >
                          {showAllCarIncomeWeeks
                            ? 'Show recent 8 wks'
                            : `Show all ${carIncomeWeekly.weeks.length} wks (+${carIncomeWeekly.weeks.length - 8} more)`}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleExportCarIncomeWeeklyCsv}
                        title="Export Car Income weekly breakdown as CSV"
                        className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="h-3 w-3" />
                        <span>Weekly CSV</span>
                      </button>
                    </>
                  )}
                  {renderMoveControls(
                    canUp,
                    canDown,
                    () => moveCarBizItem(itemId, -1),
                    () => moveCarBizItem(itemId, 1),
                    'Car Income / Week'
                  )}
                </div>
              </ResizableItemFrame>
            );
          }

          if (itemId === 'car_income_monthly' && carIncomeMonthlySummary) {
            const cbDrag = getCarBizDragProps(itemId, 'Car Income by Month');
            return (
              <ResizableItemFrame
                key={itemId}
                itemKey={`sec3-carbiz:${itemId}`}
                label="Car Income by Month"
                minWidth={240}
                minHeight={44}
                onDragOver={cbDrag.onDragOver}
                onDrop={cbDrag.onDrop}
                className={`group flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-2 text-xs ${
                  cbDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${cbDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {cbDrag.dragHandle}
                  <button
                    type="button"
                    onClick={() =>
                      setModalSelection({
                        categoryId: carIncomeMonthlySummary.allCategoryIds[0] ?? 0,
                        categoryIds: carIncomeMonthlySummary.allCategoryIds,
                        categoryName: 'Car Income (All Filtered Months)',
                        subCategory1: `${carIncomeMonthlySummary.months.length} month${carIncomeMonthlySummary.months.length === 1 ? '' : 's'}`,
                        flowType: 'income',
                        month: 'all',
                      })
                    }
                    className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                    title="View all Car Income entries across filtered months"
                  >
                    Car Income by Month ({carIncomeMonthlySummary.count} ·{' '}
                    {carIncomeMonthlySummary.months.length} mo
                    {carIncomeMonthlySummary.months.length === 1 ? '' : 's'}):
                  </button>
                  <span className="font-mono font-bold text-emerald-700 tabular-nums">
                    {formatPKRWhole(carIncomeMonthlySummary.pkr)} /{' '}
                    {formatUSDWhole(carIncomeMonthlySummary.usd)}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    |
                  </span>
                  <span className="inline-flex items-baseline gap-1">
                    <span className="text-[11px] font-medium text-slate-600">Avg / Mo:</span>
                    <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                      {formatPKRWhole(carIncomeMonthlySummary.avgPerMonthPkr)} /{' '}
                      {formatUSDWhole(carIncomeMonthlySummary.avgPerMonthUsd)}
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {carIncomeMonthlySummary.months.length > 0 && (
                    <>
                      {(showAllCarIncomeMonths
                        ? carIncomeMonthlySummary.months
                        : carIncomeMonthlySummary.months.slice(0, 8)
                      ).map((m) => {
                        const isFocused = effectiveMonth === m.ym;
                        return (
                          <button
                            key={m.ym}
                            type="button"
                            onClick={() =>
                              setModalSelection({
                                categoryId:
                                  m.categoryIds[0] ??
                                  carIncomeMonthlySummary.allCategoryIds[0] ??
                                  0,
                                categoryIds: m.categoryIds,
                                categoryName: 'Car Income',
                                subCategory1: `${m.count} entr${m.count === 1 ? 'y' : 'ies'}`,
                                flowType: 'income',
                                month: m.ym,
                                periodLabelOverride: m.fullLabel,
                              })
                            }
                            title={`View ${m.count} Car Income entr${m.count === 1 ? 'y' : 'ies'} for ${m.fullLabel}`}
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              isFocused
                                ? 'border-teal-700 bg-teal-50 text-teal-900 ring-1 ring-teal-700'
                                : 'border-emerald-200 bg-white text-slate-800 hover:border-teal-600 hover:text-teal-800'
                            }`}
                          >
                            <span>{m.label}</span>
                            <span className="text-[10px] text-slate-500 tabular-nums">
                              ({m.count})
                            </span>
                            <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                              {displayCurrency === 'PKR'
                                ? formatPKRWhole(m.pkr)
                                : formatUSDWhole(m.usd)}
                            </span>
                          </button>
                        );
                      })}
                      {carIncomeMonthlySummary.months.length > 8 && (
                        <button
                          type="button"
                          onClick={() => setShowAllCarIncomeMonths((prev) => !prev)}
                          aria-expanded={showAllCarIncomeMonths}
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-100/70 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 transition-colors hover:bg-emerald-200/70 whitespace-nowrap"
                        >
                          {showAllCarIncomeMonths
                            ? 'Show recent 8 mos'
                            : `Show all ${carIncomeMonthlySummary.months.length} mos (+${carIncomeMonthlySummary.months.length - 8} more)`}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleExportCarIncomeMonthlyCsv}
                        title="Export Car Income by Month summary as CSV"
                        className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="h-3 w-3" />
                        <span>Monthly CSV</span>
                      </button>
                    </>
                  )}
                  {renderMoveControls(
                    canUp,
                    canDown,
                    () => moveCarBizItem(itemId, -1),
                    () => moveCarBizItem(itemId, 1),
                    'Car Income by Month'
                  )}
                </div>
              </ResizableItemFrame>
            );
          }

          if (itemId === 'car_investment_by_payee' && carInvestmentSummary) {
            const cbDrag = getCarBizDragProps(itemId, 'Car Investment by Payee');
            return (
              <ResizableItemFrame
                key={itemId}
                itemKey={`sec3-carbiz:${itemId}`}
                label="Car Investment by Payee"
                minWidth={240}
                minHeight={48}
                onDragOver={cbDrag.onDragOver}
                onDrop={cbDrag.onDrop}
                className={`group rounded-lg border border-sky-200 bg-sky-50/40 px-3 py-2 text-xs ${
                  cbDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${cbDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {cbDrag.dragHandle}
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: carInvestmentSummary.allCategoryIds[0] ?? 0,
                          categoryIds: carInvestmentSummary.allCategoryIds,
                          categoryName: 'Car Investment (All Payees)',
                          subCategory1: `${carInvestmentSummary.payees.length} payee${carInvestmentSummary.payees.length === 1 ? '' : 's'}`,
                          flowType: 'investment',
                          month: effectiveMonth,
                        })
                      }
                      className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                      title="View all Car Investment entries for this period"
                    >
                      Car Investment by Payee ({carInvestmentSummary.count} ·{' '}
                      {carInvestmentSummary.payees.length} payee
                      {carInvestmentSummary.payees.length === 1 ? '' : 's'}):
                    </button>
                    <span className="font-mono font-bold text-sky-700 tabular-nums">
                      {formatPKRWhole(carInvestmentSummary.pkr)} /{' '}
                      {formatUSDWhole(carInvestmentSummary.usd)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportCarInvestmentByPayeeCsv}
                      title="Export Car Investment by Payee summary as CSV"
                      className="inline-flex items-center gap-1 rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3 w-3" />
                      <span>By Payee CSV</span>
                    </button>
                    {renderMoveControls(
                      canUp,
                      canDown,
                      () => moveCarBizItem(itemId, -1),
                      () => moveCarBizItem(itemId, 1),
                      'Car Investment by Payee'
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {carInvestmentSummary.payees.map((p) => (
                    <button
                      key={p.payeeId}
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId:
                            p.categoryIds[0] ?? carInvestmentSummary.allCategoryIds[0] ?? 0,
                          categoryIds: p.categoryIds,
                          categoryName: `Car Investment · ${p.payeeName}`,
                          subCategory1: `${p.count} entr${p.count === 1 ? 'y' : 'ies'}`,
                          flowType: 'investment',
                          month: effectiveMonth,
                          payeeId: p.payeeId,
                          payeeName: p.payeeName,
                        })
                      }
                      title={`${p.payeeName}: ${formatPKRWhole(p.pkr)} / ${formatUSDWhole(p.usd)} (${p.sharePct.toFixed(1)}% of Car Investment, ${p.count} entr${p.count === 1 ? 'y' : 'ies'})`}
                      className="inline-flex items-center gap-1.5 rounded border border-sky-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-600 hover:text-teal-800"
                    >
                      <span>{p.payeeName}</span>
                      <span className="text-[10px] text-slate-500 tabular-nums">({p.count})</span>
                      <span className="font-mono font-semibold text-sky-700 tabular-nums">
                        {displayCurrency === 'PKR' ? formatPKRWhole(p.pkr) : formatUSDWhole(p.usd)}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {p.sharePct.toFixed(0)}%
                      </span>
                    </button>
                  ))}
                </div>
              </ResizableItemFrame>
            );
          }

          if (itemId === 'car_income_by_payee' && carIncomeByPayeeSummary) {
            const cbDrag = getCarBizDragProps(itemId, 'Car Income by Payee');
            return (
              <ResizableItemFrame
                key={itemId}
                itemKey={`sec3-carbiz:${itemId}`}
                label="Car Income by Payee"
                minWidth={240}
                minHeight={48}
                onDragOver={cbDrag.onDragOver}
                onDrop={cbDrag.onDrop}
                className={`group rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-2 text-xs ${
                  cbDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${cbDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {cbDrag.dragHandle}
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: carIncomeByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: carIncomeByPayeeSummary.allCategoryIds,
                          categoryName: 'Car Income (All Payees)',
                          subCategory1: `${carIncomeByPayeeSummary.payees.length} payee${carIncomeByPayeeSummary.payees.length === 1 ? '' : 's'}`,
                          flowType: 'income',
                          month: effectiveMonth,
                        })
                      }
                      className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                      title="View all Car Income entries for this period"
                    >
                      Car Income by Payee ({carIncomeByPayeeSummary.count} ·{' '}
                      {carIncomeByPayeeSummary.payees.length} payee
                      {carIncomeByPayeeSummary.payees.length === 1 ? '' : 's'}):
                    </button>
                    <span className="font-mono font-bold text-emerald-700 tabular-nums">
                      {formatPKRWhole(carIncomeByPayeeSummary.pkr)} /{' '}
                      {formatUSDWhole(carIncomeByPayeeSummary.usd)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportCarIncomeByPayeeCsv}
                      title="Export Car Income by Payee summary as CSV"
                      className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3 w-3" />
                      <span>By Payee CSV</span>
                    </button>
                    {renderMoveControls(
                      canUp,
                      canDown,
                      () => moveCarBizItem(itemId, -1),
                      () => moveCarBizItem(itemId, 1),
                      'Car Income by Payee'
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {carIncomeByPayeeSummary.payees.map((p) => (
                    <button
                      key={p.payeeId}
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId:
                            p.categoryIds[0] ?? carIncomeByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: p.categoryIds,
                          categoryName: `Car Income · ${p.payeeName}`,
                          subCategory1: `${p.count} entr${p.count === 1 ? 'y' : 'ies'}`,
                          flowType: 'income',
                          month: effectiveMonth,
                          payeeId: p.payeeId,
                          payeeName: p.payeeName,
                        })
                      }
                      title={`${p.payeeName}: ${formatPKRWhole(p.pkr)} / ${formatUSDWhole(p.usd)} (${p.sharePct.toFixed(1)}% of Car Income, ${p.count} entr${p.count === 1 ? 'y' : 'ies'})`}
                      className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-600 hover:text-teal-900"
                    >
                      <span>{p.payeeName}</span>
                      <span className="text-[10px] text-slate-500 tabular-nums">({p.count})</span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                        {displayCurrency === 'PKR' ? formatPKRWhole(p.pkr) : formatUSDWhole(p.usd)}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {p.sharePct.toFixed(0)}%
                      </span>
                    </button>
                  ))}
                </div>
              </ResizableItemFrame>
            );
          }

          if (itemId === 'car_maint_by_payee' && carMaintByPayeeSummary) {
            const cbDrag = getCarBizDragProps(itemId, 'Car Maintenance by Payee');
            return (
              <ResizableItemFrame
                key={itemId}
                itemKey={`sec3-carbiz:${itemId}`}
                label="Car Maintenance by Payee"
                minWidth={240}
                minHeight={48}
                onDragOver={cbDrag.onDragOver}
                onDrop={cbDrag.onDrop}
                className={`group rounded-lg border border-amber-200 bg-amber-50/40 px-3 py-2 text-xs ${
                  cbDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${cbDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {cbDrag.dragHandle}
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: carMaintByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: carMaintByPayeeSummary.allCategoryIds,
                          categoryName: 'Car Maintenance (All Payees)',
                          subCategory1: `${carMaintByPayeeSummary.payees.length} payee${carMaintByPayeeSummary.payees.length === 1 ? '' : 's'}`,
                          flowType: 'expense',
                          month: effectiveMonth,
                          showMaintenanceSubcategoryAssign: true,
                        })
                      }
                      className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                      title="View all Car Maintenance entries for this period"
                    >
                      Car Maintenance by Payee ({carMaintByPayeeSummary.count} ·{' '}
                      {carMaintByPayeeSummary.payees.length} payee
                      {carMaintByPayeeSummary.payees.length === 1 ? '' : 's'}):
                    </button>
                    <span className="font-mono font-bold text-red-700 tabular-nums">
                      {formatPKRWhole(carMaintByPayeeSummary.pkr)} /{' '}
                      {formatUSDWhole(carMaintByPayeeSummary.usd)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportCarMaintByPayeeCsv}
                      title="Export Car Maintenance by Payee summary as CSV"
                      className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3 w-3" />
                      <span>By Payee CSV</span>
                    </button>
                    {renderMoveControls(
                      canUp,
                      canDown,
                      () => moveCarBizItem(itemId, -1),
                      () => moveCarBizItem(itemId, 1),
                      'Car Maintenance by Payee'
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {carMaintByPayeeSummary.payees.map((p) => (
                    <button
                      key={p.payeeId}
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId:
                            p.categoryIds[0] ?? carMaintByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: p.categoryIds,
                          categoryName: `Car Maintenance · ${p.payeeName}`,
                          subCategory1: `${p.count} entr${p.count === 1 ? 'y' : 'ies'}`,
                          flowType: 'expense',
                          month: effectiveMonth,
                          payeeId: p.payeeId,
                          payeeName: p.payeeName,
                          showMaintenanceSubcategoryAssign: true,
                        })
                      }
                      title={`${p.payeeName}: ${formatPKRWhole(p.pkr)} / ${formatUSDWhole(p.usd)} (${p.sharePct.toFixed(1)}% of Car Maintenance, ${p.count} entr${p.count === 1 ? 'y' : 'ies'})`}
                      className="inline-flex items-center gap-1.5 rounded border border-amber-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-600 hover:text-teal-900"
                    >
                      <span>{p.payeeName}</span>
                      <span className="text-[10px] text-slate-500 tabular-nums">({p.count})</span>
                      <span className="font-mono font-semibold text-red-700 tabular-nums">
                        {displayCurrency === 'PKR' ? formatPKRWhole(p.pkr) : formatUSDWhole(p.usd)}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {p.sharePct.toFixed(0)}%
                      </span>
                    </button>
                  ))}
                </div>
              </ResizableItemFrame>
            );
          }

          if (itemId === 'car_net_by_payee' && carNetByPayeeSummary) {
            const totalPositive = carNetByPayeeSummary.netPkr >= 0;
            const cbDrag = getCarBizDragProps(itemId, 'Car Net Income by Payee');
            return (
              <ResizableItemFrame
                key={itemId}
                itemKey={`sec3-carbiz:${itemId}`}
                label="Car Net Income by Payee"
                minWidth={240}
                minHeight={48}
                onDragOver={cbDrag.onDragOver}
                onDrop={cbDrag.onDrop}
                className={`group rounded-lg border border-teal-200 bg-teal-50/40 px-3 py-2 text-xs ${
                  cbDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${cbDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {cbDrag.dragHandle}
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: carNetByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: carNetByPayeeSummary.allCategoryIds,
                          categoryName: 'Car Net Income (Income − Maintenance)',
                          subCategory1: `${carNetByPayeeSummary.payees.length} payee${carNetByPayeeSummary.payees.length === 1 ? '' : 's'}`,
                          flowType: totalPositive ? 'income' : 'expense',
                          month: effectiveMonth,
                          netCashSignedTotals: true,
                        })
                      }
                      className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                      title="View all Car Income & Car Maintenance entries (Income − Maintenance)"
                    >
                      Car Net Income by Payee ({carNetByPayeeSummary.count} ·{' '}
                      {carNetByPayeeSummary.payees.length} payee
                      {carNetByPayeeSummary.payees.length === 1 ? '' : 's'}):
                    </button>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        totalPositive ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatPKRWhole(carNetByPayeeSummary.netPkr)} /{' '}
                      {formatUSDWhole(carNetByPayeeSummary.netUsd)}
                    </span>
                    <span className="text-[11px] text-slate-600 tabular-nums">
                      (Inc{' '}
                      {displayCurrency === 'PKR'
                        ? formatPKRWhole(carNetByPayeeSummary.incomePkr)
                        : formatUSDWhole(carNetByPayeeSummary.incomeUsd)}{' '}
                      − Maint{' '}
                      {displayCurrency === 'PKR'
                        ? formatPKRWhole(carNetByPayeeSummary.maintPkr)
                        : formatUSDWhole(carNetByPayeeSummary.maintUsd)}
                      {carNetByPayeeSummary.marginPct !== null
                        ? ` · ${carNetByPayeeSummary.marginPct.toFixed(1)}% margin`
                        : ''}
                      )
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportCarNetByPayeeCsv}
                      title="Export Car Net Income by Payee summary as CSV"
                      className="inline-flex items-center gap-1 rounded border border-teal-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3 w-3" />
                      <span>Net By Payee CSV</span>
                    </button>
                    {renderMoveControls(
                      canUp,
                      canDown,
                      () => moveCarBizItem(itemId, -1),
                      () => moveCarBizItem(itemId, 1),
                      'Car Net Income by Payee'
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {carNetByPayeeSummary.payees.map((p) => {
                    const isPositive =
                      (displayCurrency === 'PKR' ? p.netPkr : p.netUsd) >= 0;
                    return (
                      <button
                        key={p.payeeId}
                        type="button"
                        onClick={() =>
                          setModalSelection({
                            categoryId:
                              p.categoryIds[0] ?? carNetByPayeeSummary.allCategoryIds[0] ?? 0,
                            categoryIds: p.categoryIds,
                            categoryName: `Car Net Income · ${p.payeeName}`,
                            subCategory1: `Inc ${p.incomeCount} − Maint ${p.maintCount}`,
                            flowType: isPositive ? 'income' : 'expense',
                            month: effectiveMonth,
                            payeeId: p.payeeId,
                            payeeName: p.payeeName,
                            netCashSignedTotals: true,
                          })
                        }
                        title={`${p.payeeName}: Net ${formatPKRWhole(p.netPkr)} / ${formatUSDWhole(p.netUsd)} (Income ${formatPKRWhole(p.incomePkr)} − Maint ${formatPKRWhole(p.maintPkr)}${p.marginPct !== null ? `, ${p.marginPct.toFixed(1)}% margin` : ''})`}
                        className="inline-flex items-center gap-1.5 rounded border border-teal-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-600 hover:text-teal-900"
                      >
                        <span>{p.payeeName}</span>
                        <span className="text-[10px] text-slate-500 tabular-nums">({p.count})</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            isPositive ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {displayCurrency === 'PKR'
                            ? formatPKRWhole(p.netPkr)
                            : formatUSDWhole(p.netUsd)}
                        </span>
                        {p.marginPct !== null && (
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                            {p.marginPct.toFixed(0)}%
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </ResizableItemFrame>
            );
          }

          return null;
        };

        return visibleSection3Blocks.map((blockId, blockVisIdx) => {
          const blockCanUp = blockVisIdx > 0;
          const blockCanDown = blockVisIdx < visibleSection3Blocks.length - 1;

          if (blockId === 'car_business_bucket' && visibleCarBizIds.length > 0) {
            const bDrag = getBlockDragProps(blockId, 'Car Business Summary Bucket');
            return (
              <ResizableItemFrame
                key={blockId}
                itemKey={`sec3-block:${blockId}`}
                label="Car Business Summary Bucket"
                minWidth={280}
                minHeight={carBizBucketOpen ? 90 : 40}
                allowHeight={carBizBucketOpen}
                onDragOver={bDrag.onDragOver}
                onDrop={bDrag.onDrop}
                className={`group rounded-xl border border-slate-300 bg-slate-50/60 ${
                  bDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${bDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {bDrag.dragHandle}
                  <button
                    type="button"
                    onClick={toggleCarBizBucketOpen}
                    aria-expanded={carBizBucketOpen}
                    className="flex flex-wrap items-center gap-2 text-left text-xs font-bold text-slate-900 hover:text-teal-800"
                  >
                    {carBizBucketOpen ? (
                      <ChevronUp className="h-4 w-4 text-slate-600" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-600" />
                    )}
                    <span>Car Business Summary Bucket</span>
                    <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 tabular-nums">
                      {visibleCarBizIds.length} item{visibleCarBizIds.length === 1 ? '' : 's'}
                    </span>
                    {!carBizBucketOpen && (
                      <span className="font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                        {carInvestmentSummary
                          ? `Inv ${displayCurrency === 'PKR' ? formatPKRWhole(carInvestmentSummary.pkr) : formatUSDWhole(carInvestmentSummary.usd)}`
                          : ''}
                        {carNetReturn
                          ? `${carInvestmentSummary ? ' · ' : ''}Inc ${displayCurrency === 'PKR' ? formatPKRWhole(carNetReturn.incomePkr) : formatUSDWhole(carNetReturn.incomeUsd)} · Maint ${displayCurrency === 'PKR' ? formatPKRWhole(carNetReturn.maintPkr) : formatUSDWhole(carNetReturn.maintUsd)} · Net ${displayCurrency === 'PKR' ? formatPKRWhole(carNetReturn.netPkr) : formatUSDWhole(carNetReturn.netUsd)}`
                          : ''}
                      </span>
                    )}
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isCarBizOrderCustom && (
                      <button
                        type="button"
                        onClick={resetCarBizOrder}
                        title="Reset Car Business summary items to default order"
                        className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Reset Order</span>
                      </button>
                    )}
                    {renderMoveControls(
                      blockCanUp,
                      blockCanDown,
                      () => moveSection3Block(blockId, -1),
                      () => moveSection3Block(blockId, 1),
                      'Car Business Summary Bucket'
                    )}
                    <button
                      type="button"
                      onClick={toggleCarBizBucketOpen}
                      aria-expanded={carBizBucketOpen}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap"
                    >
                      {carBizBucketOpen ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          <span>Close</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          <span>Open</span>
                        </>
                      )}
                    </button>
                  </div>
                  </div>
                </div>
                {carBizBucketOpen && (
                  <div className="space-y-2 border-t border-slate-200/80 p-2.5">
                    {visibleCarBizIds.map((itemId, visIdx) => renderCarBizItem(itemId, visIdx))}
                  </div>
                )}
              </ResizableItemFrame>
            );
          }

          if (blockId === 'rent_monthly' && rentMonthlySummary) {
            const bDrag = getBlockDragProps(blockId, 'Rent Monthly Summary');
            return (
              <ResizableItemFrame
                key={blockId}
                itemKey={`sec3-block:${blockId}`}
                label="Rent Monthly Summary"
                minWidth={260}
                minHeight={44}
                onDragOver={bDrag.onDragOver}
                onDrop={bDrag.onDrop}
                className={`group flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/35 px-3 py-2 text-xs ${
                  bDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${bDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {bDrag.dragHandle}
                  <button
                    type="button"
                    onClick={() =>
                      setModalSelection({
                        categoryId: rentMonthlySummary.allCategoryIds[0] ?? 0,
                        categoryIds: rentMonthlySummary.allCategoryIds,
                        categoryName: 'Rent (All Filtered Months)',
                        subCategory1: `${rentMonthlySummary.months.length} month${rentMonthlySummary.months.length === 1 ? '' : 's'}`,
                        flowType: 'income',
                        month: 'all',
                      })
                    }
                    className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                    title="View all Rent entries across filtered months"
                  >
                    Rent Monthly Summary ({rentMonthlySummary.count} ·{' '}
                    {rentMonthlySummary.months.length} mo
                    {rentMonthlySummary.months.length === 1 ? '' : 's'}):
                  </button>
                  <span className="font-mono font-bold text-indigo-700 tabular-nums">
                    {formatPKRWhole(rentMonthlySummary.pkr)} /{' '}
                    {formatUSDWhole(rentMonthlySummary.usd)}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    |
                  </span>
                  <span className="inline-flex items-baseline gap-1">
                    <span className="text-[11px] font-medium text-slate-600">Avg / Mo:</span>
                    <span className="font-mono font-semibold text-indigo-700 tabular-nums">
                      {formatPKRWhole(rentMonthlySummary.avgPerMonthPkr)} /{' '}
                      {formatUSDWhole(rentMonthlySummary.avgPerMonthUsd)}
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {rentMonthlySummary.months.length > 0 && (
                    <>
                      {(showAllRentMonths
                        ? rentMonthlySummary.months
                        : rentMonthlySummary.months.slice(0, 8)
                      ).map((m) => {
                        const isFocused = effectiveMonth === m.ym;
                        return (
                          <button
                            key={m.ym}
                            type="button"
                            onClick={() =>
                              setModalSelection({
                                categoryId:
                                  m.categoryIds[0] ?? rentMonthlySummary.allCategoryIds[0] ?? 0,
                                categoryIds: m.categoryIds,
                                categoryName: 'Rent',
                                subCategory1: `${m.count} entr${m.count === 1 ? 'y' : 'ies'}`,
                                flowType: 'income',
                                month: m.ym,
                                periodLabelOverride: m.fullLabel,
                              })
                            }
                            title={`View ${m.count} Rent entr${m.count === 1 ? 'y' : 'ies'} for ${m.fullLabel}`}
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              isFocused
                                ? 'border-teal-700 bg-teal-50 text-teal-900 ring-1 ring-teal-700'
                                : 'border-indigo-200 bg-white text-slate-800 hover:border-teal-600 hover:text-teal-800'
                            }`}
                          >
                            <span>{m.label}</span>
                            <span className="text-[10px] text-slate-500 tabular-nums">
                              ({m.count})
                            </span>
                            <span className="font-mono font-semibold text-indigo-700 tabular-nums">
                              {displayCurrency === 'PKR'
                                ? formatPKRWhole(m.pkr)
                                : formatUSDWhole(m.usd)}
                            </span>
                          </button>
                        );
                      })}
                      {rentMonthlySummary.months.length > 8 && (
                        <button
                          type="button"
                          onClick={() => setShowAllRentMonths((prev) => !prev)}
                          aria-expanded={showAllRentMonths}
                          className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-100/70 px-2 py-0.5 text-[11px] font-semibold text-indigo-900 transition-colors hover:bg-indigo-200/70 whitespace-nowrap"
                        >
                          {showAllRentMonths
                            ? 'Show recent 8 mos'
                            : `Show all ${rentMonthlySummary.months.length} mos (+${rentMonthlySummary.months.length - 8} more)`}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleExportRentMonthlyCsv}
                        title="Export Rent Monthly Summary as CSV"
                        className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-50 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="h-3 w-3" />
                        <span>Monthly CSV</span>
                      </button>
                    </>
                  )}
                  {renderMoveControls(
                    blockCanUp,
                    blockCanDown,
                    () => moveSection3Block(blockId, -1),
                    () => moveSection3Block(blockId, 1),
                    'Rent Monthly Summary'
                  )}
                </div>
              </ResizableItemFrame>
            );
          }

          if (blockId === 'income_by_payee' && incomeByPayeeSummary) {
            const bDrag = getBlockDragProps(blockId, 'Income by Payee');
            return (
              <ResizableItemFrame
                key={blockId}
                itemKey={`sec3-block:${blockId}`}
                label="Income by Payee"
                minWidth={260}
                minHeight={48}
                onDragOver={bDrag.onDragOver}
                onDrop={bDrag.onDrop}
                className={`group rounded-lg border border-emerald-200 bg-emerald-50/35 px-3 py-2 text-xs ${
                  bDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${bDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {bDrag.dragHandle}
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: incomeByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: incomeByPayeeSummary.allCategoryIds,
                          categoryName: 'Income (All Payees)',
                          subCategory1: `${incomeByPayeeSummary.payees.length} payee${incomeByPayeeSummary.payees.length === 1 ? '' : 's'}`,
                          flowType: 'income',
                          month: effectiveMonth,
                        })
                      }
                      className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                      title="View all Income entries for this period"
                    >
                      Income by Payee ({incomeByPayeeSummary.count} ·{' '}
                      {incomeByPayeeSummary.payees.length} payee
                      {incomeByPayeeSummary.payees.length === 1 ? '' : 's'}):
                    </button>
                    <span className="font-mono font-bold text-emerald-700 tabular-nums">
                      {formatPKRWhole(incomeByPayeeSummary.pkr)} /{' '}
                      {formatUSDWhole(incomeByPayeeSummary.usd)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportIncomeByPayeeCsv}
                      title="Export Income by Payee summary as CSV"
                      className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3 w-3" />
                      <span>By Payee CSV</span>
                    </button>
                    {renderMoveControls(
                      blockCanUp,
                      blockCanDown,
                      () => moveSection3Block(blockId, -1),
                      () => moveSection3Block(blockId, 1),
                      'Income by Payee'
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {incomeByPayeeSummary.payees.map((p) => (
                    <button
                      key={p.payeeId}
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId:
                            p.categoryIds[0] ?? incomeByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: p.categoryIds,
                          categoryName: `Income · ${p.payeeName}`,
                          subCategory1: `${p.count} entr${p.count === 1 ? 'y' : 'ies'}`,
                          flowType: 'income',
                          month: effectiveMonth,
                          payeeId: p.payeeId,
                          payeeName: p.payeeName,
                        })
                      }
                      title={`${p.payeeName}: ${formatPKRWhole(p.pkr)} / ${formatUSDWhole(p.usd)} (${p.sharePct.toFixed(1)}% of Income, ${p.count} entr${p.count === 1 ? 'y' : 'ies'})`}
                      className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-600 hover:text-teal-900"
                    >
                      <span>{p.payeeName}</span>
                      <span className="text-[10px] text-slate-500 tabular-nums">({p.count})</span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                        {displayCurrency === 'PKR' ? formatPKRWhole(p.pkr) : formatUSDWhole(p.usd)}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {p.sharePct.toFixed(0)}%
                      </span>
                    </button>
                  ))}
                </div>
              </ResizableItemFrame>
            );
          }

          if (blockId === 'rent_by_payee' && rentByPayeeSummary) {
            const bDrag = getBlockDragProps(blockId, 'Rent by Payee');
            const rentTotalPositive =
              (displayCurrency === 'PKR' ? rentByPayeeSummary.pkr : rentByPayeeSummary.usd) >= 0;
            const hasRentExpenses =
              rentByPayeeSummary.expensePkr > 0 || rentByPayeeSummary.expenseUsd > 0;
            return (
              <ResizableItemFrame
                key={blockId}
                itemKey={`sec3-block:${blockId}`}
                label="Rent by Payee"
                minWidth={260}
                minHeight={48}
                onDragOver={bDrag.onDragOver}
                onDrop={bDrag.onDrop}
                className={`group rounded-lg border border-teal-200 bg-teal-50/35 px-3 py-2 text-xs ${
                  bDrag.isDragged ? 'opacity-50 ring-2 ring-teal-600' : ''
                } ${bDrag.isDropTarget ? 'ring-2 ring-teal-600' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {bDrag.dragHandle}
                    <button
                      type="button"
                      onClick={() =>
                        setModalSelection({
                          categoryId: rentByPayeeSummary.allCategoryIds[0] ?? 0,
                          categoryIds: rentByPayeeSummary.allCategoryIds,
                          recNos: rentByPayeeSummary.recNos,
                          categoryName: hasRentExpenses
                            ? 'Rent by Payee (Income − Expense)'
                            : 'Rent (All Payees)',
                          subCategory1: `${rentByPayeeSummary.payees.length} payee${rentByPayeeSummary.payees.length === 1 ? '' : 's'}`,
                          flowType: rentTotalPositive ? 'income' : 'expense',
                          month: effectiveMonth,
                          netCashSignedTotals: true,
                        })
                      }
                      className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                      title="View all Rent income & rental expense entries for this period"
                    >
                      Rent by Payee ({rentByPayeeSummary.count} ·{' '}
                      {rentByPayeeSummary.payees.length} payee
                      {rentByPayeeSummary.payees.length === 1 ? '' : 's'}):
                    </button>
                    <span
                      className={`font-mono font-bold tabular-nums ${
                        rentTotalPositive ? 'text-teal-800' : 'text-red-700'
                      }`}
                    >
                      {formatPKRWhole(rentByPayeeSummary.pkr)} /{' '}
                      {formatUSDWhole(rentByPayeeSummary.usd)}
                    </span>
                    {hasRentExpenses && (
                      <span className="text-[11px] text-slate-600 tabular-nums">
                        (Inc{' '}
                        {displayCurrency === 'PKR'
                          ? formatPKRWhole(rentByPayeeSummary.incomePkr)
                          : formatUSDWhole(rentByPayeeSummary.incomeUsd)}{' '}
                        − Exp{' '}
                        {displayCurrency === 'PKR'
                          ? formatPKRWhole(rentByPayeeSummary.expensePkr)
                          : formatUSDWhole(rentByPayeeSummary.expenseUsd)}
                        )
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportRentByPayeeCsv}
                      title="Export Rent by Payee summary as CSV"
                      className="inline-flex items-center gap-1 rounded border border-teal-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3 w-3" />
                      <span>By Payee CSV</span>
                    </button>
                    {renderMoveControls(
                      blockCanUp,
                      blockCanDown,
                      () => moveSection3Block(blockId, -1),
                      () => moveSection3Block(blockId, 1),
                      'Rent by Payee'
                    )}
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {rentByPayeeSummary.payees.map((p) => {
                    const isPayeePositive =
                      (displayCurrency === 'PKR' ? p.pkr : p.usd) >= 0;
                    const payeeHasExpense = p.expensePkr > 0 || p.expenseUsd > 0;
                    return (
                      <button
                        key={p.payeeId}
                        type="button"
                        onClick={() =>
                          setModalSelection({
                            categoryId:
                              p.categoryIds[0] ?? rentByPayeeSummary.allCategoryIds[0] ?? 0,
                            categoryIds: p.categoryIds,
                            recNos: p.recNos,
                            categoryName: `Rent · ${p.payeeName}`,
                            subCategory1: payeeHasExpense
                              ? `Inc ${p.incomeCount} − Exp ${p.expenseCount}`
                              : `${p.count} entr${p.count === 1 ? 'y' : 'ies'}`,
                            flowType: isPayeePositive ? 'income' : 'expense',
                            month: effectiveMonth,
                            payeeId: p.payeeId,
                            payeeName: p.payeeName,
                            netCashSignedTotals: true,
                          })
                        }
                        title={
                          payeeHasExpense
                            ? `${p.payeeName}: Net ${formatPKRWhole(p.pkr)} / ${formatUSDWhole(p.usd)} (Income ${formatPKRWhole(p.incomePkr)} − Expense ${formatPKRWhole(p.expensePkr)}, ${p.sharePct.toFixed(1)}% of Net Rent, ${p.count} entr${p.count === 1 ? 'y' : 'ies'})`
                            : `${p.payeeName}: ${formatPKRWhole(p.pkr)} / ${formatUSDWhole(p.usd)} (${p.sharePct.toFixed(1)}% of Rent, ${p.count} entr${p.count === 1 ? 'y' : 'ies'})`
                        }
                        className="inline-flex items-center gap-1.5 rounded border border-teal-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:border-teal-600 hover:text-teal-900"
                      >
                        <span>{p.payeeName}</span>
                        <span className="text-[10px] text-slate-500 tabular-nums">({p.count})</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            isPayeePositive ? 'text-teal-800' : 'text-red-700'
                          }`}
                        >
                          {displayCurrency === 'PKR' ? formatPKRWhole(p.pkr) : formatUSDWhole(p.usd)}
                        </span>
                        {payeeHasExpense && (
                          <span className="font-mono text-[10px] text-red-600 tabular-nums">
                            (−
                            {displayCurrency === 'PKR'
                              ? formatPKRWhole(p.expensePkr)
                              : formatUSDWhole(p.expenseUsd)}
                            )
                          </span>
                        )}
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                          {p.sharePct.toFixed(0)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </ResizableItemFrame>
            );
          }

          return null;
        });
      })()}

      {/* Category Summary Cards or Table */}
      {categorySummaries.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-6 text-center text-xs text-slate-500">
          No categories found for the active filter selection.
        </div>
      ) : summaryViewMode === 'cards' ? (() => {
        const renderCategoryCard = (
          cat: CategorySummaryItem,
          groupContext?: { groupId: SummaryGroupId; index: number; total: number }
        ) => {
          const cardKey = getSummaryCardKey(cat);
          const isSelected =
            modalSelection?.categoryId === cat.categoryId ||
            activeCategoryId === cat.categoryId ||
            (typeof activeCategoryId === 'number' && (cat.categoryIds?.includes(activeCategoryId) ?? false));
          const amountTone = getAmountTextTone(cat.flowType);
          const isMaintCat = Boolean(cat.isCombinedCarMaint);
          const canDrag = sortBy === 'grouped';
          const isBeingDragged = draggedCardKey === cardKey;
          const isDropTarget =
            dragOverTarget?.cardKey === cardKey && draggedCardKey !== cardKey;
          const openCardModal = () =>
            setModalSelection({
              categoryId: cat.categoryId,
              categoryIds: cat.categoryIds,
              categoryName: isMaintCat ? 'Car Maintenance (All Subcategories)' : cat.categoryName,
              subCategory1: cat.subCategory1,
              flowType: cat.flowType,
              month: effectiveMonth,
              showMaintenanceSubcategoryAssign: isMaintCat,
            });
          return (
            <ResizableItemFrame
              key={cardKey}
              itemKey={`sec3-card:${cardKey}`}
              label={cat.categoryName}
              minWidth={140}
              minHeight={72}
              draggable={canDrag}
              onDragStart={
                canDrag
                  ? (e: DragEvent<HTMLDivElement>) => {
                      e.stopPropagation();
                      setDraggedCardKey(cardKey);
                      e.dataTransfer.setData('text/plain', cardKey);
                      e.dataTransfer.effectAllowed = 'move';
                    }
                  : undefined
              }
              onDragEnd={
                canDrag
                  ? () => {
                      setDraggedCardKey(null);
                      setDragOverTarget(null);
                    }
                  : undefined
              }
              onDragOver={
                canDrag && groupContext
                  ? (e: DragEvent<HTMLDivElement>) => {
                      if (e.dataTransfer.types.includes('application/x-sec3-group')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'move';
                      if (
                        dragOverTarget?.groupId !== groupContext.groupId ||
                        dragOverTarget?.cardKey !== cardKey
                      ) {
                        setDragOverTarget({ groupId: groupContext.groupId, cardKey });
                      }
                    }
                  : undefined
              }
              onDrop={
                canDrag && groupContext
                  ? (e: DragEvent<HTMLDivElement>) => {
                      if (e.dataTransfer.types.includes('application/x-sec3-group')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const src = e.dataTransfer.getData('text/plain') || draggedCardKey;
                      if (src) {
                        moveCardToGroupAndPosition(src, groupContext.groupId, cardKey);
                      }
                      setDraggedCardKey(null);
                      setDragOverTarget(null);
                    }
                  : undefined
              }
              onClick={openCardModal}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openCardModal();
                }
              }}
              title={
                canDrag
                  ? `Drag to move ${cat.categoryName}, or click to view entries`
                  : `View ${cat.categoryName} entries for ${activePeriodLabel}`
              }
              className={`group/card w-full ${
                groupContext && groupContext.groupId !== 'other' ? 'sm:w-[186px]' : 'sm:w-[196px]'
              } shrink-0 cursor-pointer rounded-lg border bg-white p-2.5 transition-[border-color,box-shadow] hover:border-teal-600 ${
                isBeingDragged
                  ? 'opacity-45 ring-2 ring-teal-600 border-teal-600'
                  : isDropTarget
                    ? 'ring-2 ring-teal-600 border-teal-600 bg-teal-50/40'
                    : isSelected
                      ? 'border-teal-700 bg-teal-50/30 ring-1 ring-teal-700'
                      : isMaintCat
                        ? 'border-amber-300/90'
                        : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-1 text-[11px]">
                <div className="flex min-w-0 items-center gap-1">
                  {canDrag && (
                    <GripVertical
                      className={`h-3 w-3 shrink-0 cursor-grab text-slate-400 transition-opacity ${
                        isArrangingLayout
                          ? 'opacity-100 text-teal-700'
                          : 'opacity-0 group-hover/card:opacity-100'
                      }`}
                    />
                  )}
                  <span
                    className="truncate font-semibold text-slate-800 leading-tight"
                    title={cat.categoryName}
                  >
                    {cat.categoryName}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[10px] font-medium text-slate-500 tabular-nums">
                  {cat.count}
                </span>
              </div>

              <div className="mt-1">
                <div
                  className={`font-mono text-base font-semibold tracking-tight leading-tight tabular-nums ${amountTone}`}
                >
                  {displayCurrency === 'PKR'
                    ? formatPKRWhole(cat.totalPkr)
                    : formatUSDWhole(cat.totalUsd)}
                </div>
                <div className="font-mono text-[11px] font-medium text-slate-500 leading-tight tabular-nums">
                  {displayCurrency === 'PKR'
                    ? formatUSDWhole(cat.totalUsd)
                    : formatPKRWhole(cat.totalPkr)}
                </div>
              </div>

              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-teal-700/80 transition-all"
                  style={{ width: `${Math.min(100, Math.max(2, cat.sharePct))}%` }}
                />
              </div>

              <p className="mt-1 truncate text-[10px] text-slate-500 tabular-nums">
                {cat.sharePct.toFixed(1)}%
                {cat.categoryName.trim().toLowerCase() === 'car income' && carIncomeWeekly
                  ? ` · ~${
                      displayCurrency === 'PKR'
                        ? formatPKRWhole(carIncomeWeekly.perCalendarWeekPkr)
                        : formatUSDWhole(carIncomeWeekly.perCalendarWeekUsd)
                    }/wk`
                  : cat.categoryName.trim().toLowerCase() === 'car investment' &&
                      carInvestmentSummary
                    ? ` · ${carInvestmentSummary.payees.length} payee${carInvestmentSummary.payees.length === 1 ? '' : 's'}`
                    : cat.categoryName.trim().toLowerCase() === 'income' &&
                        incomeByPayeeSummary
                      ? ` · ${incomeByPayeeSummary.payees.length} payee${incomeByPayeeSummary.payees.length === 1 ? '' : 's'}`
                      : cat.categoryName.trim().toLowerCase() === 'rent' && rentByPayeeSummary
                        ? ` · ${rentByPayeeSummary.payees.length} payee${rentByPayeeSummary.payees.length === 1 ? '' : 's'}`
                        : isMaintCat
                          ? ' · Click for Repairs, Tires, Tracker & Battery'
                          : cat.subCategory1
                            ? ` · ${cat.subCategory1}`
                            : ''}
              </p>

              {isArrangingLayout && groupContext && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mt-2 flex items-center justify-between gap-1 border-t border-slate-200 pt-1.5"
                >
                  <div className="inline-flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={groupContext.index === 0}
                      onClick={() => moveCardStep(cardKey, groupContext.groupId, -1)}
                      title="Move earlier in this block"
                      aria-label={`Move ${cat.categoryName} left`}
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={groupContext.index >= groupContext.total - 1}
                      onClick={() => moveCardStep(cardKey, groupContext.groupId, 1)}
                      title="Move later in this block"
                      aria-label={`Move ${cat.categoryName} right`}
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                  <select
                    aria-label={`Move ${cat.categoryName} to group`}
                    value={groupContext.groupId}
                    onChange={(e) =>
                      moveCardToGroupAndPosition(cardKey, e.target.value as SummaryGroupId)
                    }
                    className="h-6 max-w-[116px] rounded border border-slate-300 bg-white px-1 text-[10px] font-medium text-slate-700 focus:border-teal-600 focus:outline-none"
                  >
                    {SUMMARY_GROUP_ORDER.map((gid) => (
                      <option key={gid} value={gid}>
                        {SUMMARY_GROUP_META[gid].label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </ResizableItemFrame>
          );
        };

        const renderCarNetReturnCard = (
          groupContext?: { groupId: SummaryGroupId; index: number; total: number }
        ) => {
          if (!carNetReturn) return null;
          const cardKey = 'car-net-return';
          const canDrag = sortBy === 'grouped';
          const isBeingDragged = draggedCardKey === cardKey;
          const isDropTarget =
            dragOverTarget?.cardKey === cardKey && draggedCardKey !== cardKey;
          const isPositive =
            displayCurrency === 'PKR' ? carNetReturn.netPkr >= 0 : carNetReturn.netUsd >= 0;
          const openNetModal = () =>
            setModalSelection({
              categoryId: carNetReturn.allCategoryIds[0] ?? 0,
              categoryIds: carNetReturn.allCategoryIds,
              categoryName: 'Car Net Return (Car Income − Car Maintenance)',
              subCategory1: `${carNetReturn.incomeCount} income · ${carNetReturn.maintCount} maintenance`,
              flowType: isPositive ? 'income' : 'expense',
              month: effectiveMonth,
              netCashSignedTotals: true,
            });
          return (
            <ResizableItemFrame
              key={cardKey}
              itemKey={`sec3-card:${cardKey}`}
              label="Car Net Return"
              minWidth={140}
              minHeight={72}
              draggable={canDrag}
              onDragStart={
                canDrag
                  ? (e: DragEvent<HTMLDivElement>) => {
                      e.stopPropagation();
                      setDraggedCardKey(cardKey);
                      e.dataTransfer.setData('text/plain', cardKey);
                      e.dataTransfer.effectAllowed = 'move';
                    }
                  : undefined
              }
              onDragEnd={
                canDrag
                  ? () => {
                      setDraggedCardKey(null);
                      setDragOverTarget(null);
                    }
                  : undefined
              }
              onDragOver={
                canDrag && groupContext
                  ? (e: DragEvent<HTMLDivElement>) => {
                      if (e.dataTransfer.types.includes('application/x-sec3-group')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'move';
                      if (
                        dragOverTarget?.groupId !== groupContext.groupId ||
                        dragOverTarget?.cardKey !== cardKey
                      ) {
                        setDragOverTarget({ groupId: groupContext.groupId, cardKey });
                      }
                    }
                  : undefined
              }
              onDrop={
                canDrag && groupContext
                  ? (e: DragEvent<HTMLDivElement>) => {
                      if (e.dataTransfer.types.includes('application/x-sec3-group')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const src = e.dataTransfer.getData('text/plain') || draggedCardKey;
                      if (src) {
                        moveCardToGroupAndPosition(src, groupContext.groupId, cardKey);
                      }
                      setDraggedCardKey(null);
                      setDragOverTarget(null);
                    }
                  : undefined
              }
              onClick={openNetModal}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openNetModal();
                }
              }}
              title={`Car Income (${formatPKRWhole(carNetReturn.incomePkr)}) − Car Maintenance (${formatPKRWhole(carNetReturn.maintPkr)})`}
              className={`group/card w-full ${
                groupContext && groupContext.groupId !== 'other' ? 'sm:w-[186px]' : 'sm:w-[196px]'
              } shrink-0 cursor-pointer rounded-lg border bg-white p-2.5 transition-[border-color,box-shadow] hover:border-teal-600 ${
                isBeingDragged
                  ? 'opacity-45 ring-2 ring-teal-600 border-teal-600'
                  : isDropTarget
                    ? 'ring-2 ring-teal-600 border-teal-600 bg-teal-50/40'
                    : isPositive
                      ? 'border-emerald-300/90 bg-emerald-50/20'
                      : 'border-red-300/90 bg-red-50/20'
              }`}
            >
              <div className="flex items-start justify-between gap-1 text-[11px]">
                <div className="flex min-w-0 items-center gap-1">
                  {canDrag && (
                    <GripVertical
                      className={`h-3 w-3 shrink-0 cursor-grab text-slate-400 transition-opacity ${
                        isArrangingLayout
                          ? 'opacity-100 text-teal-700'
                          : 'opacity-0 group-hover/card:opacity-100'
                      }`}
                    />
                  )}
                  <span className="truncate font-semibold text-slate-800 leading-tight">
                    Car Net Return
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[10px] font-medium text-slate-500 tabular-nums">
                  {carNetReturn.count}
                </span>
              </div>

              <div className="mt-1">
                <div
                  className={`font-mono text-base font-semibold tracking-tight leading-tight tabular-nums ${
                    isPositive ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {displayCurrency === 'PKR'
                    ? formatPKRWhole(carNetReturn.netPkr)
                    : formatUSDWhole(carNetReturn.netUsd)}
                </div>
                <div className="font-mono text-[11px] font-medium text-slate-500 leading-tight tabular-nums">
                  {displayCurrency === 'PKR'
                    ? formatUSDWhole(carNetReturn.netUsd)
                    : formatPKRWhole(carNetReturn.netPkr)}
                </div>
              </div>

              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    isPositive ? 'bg-emerald-600/80' : 'bg-red-600/80'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(4, Math.abs(carNetReturn.marginPct ?? 0))
                    )}%`,
                  }}
                />
              </div>

              <p className="mt-1 truncate text-[10px] text-slate-500 tabular-nums">
                Income − Maint
                {carNetReturn.marginPct !== null
                  ? ` · ${carNetReturn.marginPct.toFixed(1)}% margin`
                  : ''}
              </p>

              {isArrangingLayout && groupContext && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mt-2 flex items-center justify-between gap-1 border-t border-slate-200 pt-1.5"
                >
                  <div className="inline-flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={groupContext.index === 0}
                      onClick={() => moveCardStep(cardKey, groupContext.groupId, -1)}
                      title="Move earlier in this block"
                      aria-label="Move Car Net Return left"
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={groupContext.index >= groupContext.total - 1}
                      onClick={() => moveCardStep(cardKey, groupContext.groupId, 1)}
                      title="Move later in this block"
                      aria-label="Move Car Net Return right"
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                  <select
                    aria-label="Move Car Net Return to group"
                    value={groupContext.groupId}
                    onChange={(e) =>
                      moveCardToGroupAndPosition(cardKey, e.target.value as SummaryGroupId)
                    }
                    className="h-6 max-w-[116px] rounded border border-slate-300 bg-white px-1 text-[10px] font-medium text-slate-700 focus:border-teal-600 focus:outline-none"
                  >
                    {SUMMARY_GROUP_ORDER.map((gid) => (
                      <option key={gid} value={gid}>
                        {SUMMARY_GROUP_META[gid].label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </ResizableItemFrame>
          );
        };

        if (sortBy === 'grouped') {
          const isDraggingOrArranging = isArrangingLayout || draggedCardKey !== null;
          const visibleNamedGroups = allGroupSections.filter(
            (g) => g.id !== 'other' && (g.entries.length > 0 || isDraggingOrArranging)
          );
          const visibleNamedGroupIds = visibleNamedGroups.map((g) => g.id);
          const otherGroup = allGroupSections.find((g) => g.id === 'other');

          return (
            <div className="space-y-2.5">
              {isArrangingLayout && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/60 px-3 py-1.5 text-[11px] text-teal-900">
                  <span>
                    Drag any summary card or group block onto another, use <strong>← / →</strong> to reorder, or drag edges to resize.
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsArrangingLayout(false)}
                    className="font-semibold text-teal-800 hover:underline whitespace-nowrap"
                  >
                    Done
                  </button>
                </div>
              )}

              {visibleNamedGroups.length > 0 && (
                <div className="flex flex-wrap items-stretch gap-2.5">
                  {visibleNamedGroups.map((grp, grpIdx) => {
                    const isGroupDropOver =
                      (dragOverTarget?.groupId === grp.id && !dragOverTarget.cardKey) ||
                      (dropTargetGroupId === grp.id && draggedGroupId !== grp.id);
                    const isGroupDragged = draggedGroupId === grp.id;
                    return (
                      <ResizableItemFrame
                        key={grp.id}
                        itemKey={`sec3-group:${grp.id}`}
                        label={grp.label}
                        minWidth={210}
                        minHeight={96}
                        onDragOver={(e: DragEvent<HTMLDivElement>) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (e.dataTransfer.types.includes('application/x-sec3-group')) {
                            if (dropTargetGroupId !== grp.id) setDropTargetGroupId(grp.id);
                            return;
                          }
                          if (
                            dragOverTarget?.groupId !== grp.id ||
                            dragOverTarget?.cardKey !== undefined
                          ) {
                            setDragOverTarget({ groupId: grp.id });
                          }
                        }}
                        onDrop={(e: DragEvent<HTMLDivElement>) => {
                          e.preventDefault();
                          const groupSrc = e.dataTransfer.getData('application/x-sec3-group') as
                            | SummaryGroupId
                            | '';
                          if (groupSrc) {
                            moveNamedGroupBefore(groupSrc, grp.id);
                            setDraggedGroupId(null);
                            setDropTargetGroupId(null);
                            return;
                          }
                          const src = e.dataTransfer.getData('text/plain') || draggedCardKey;
                          if (src) {
                            moveCardToGroupAndPosition(src, grp.id);
                          }
                          setDraggedCardKey(null);
                          setDragOverTarget(null);
                        }}
                        className={`group flex flex-col rounded-xl border p-2 w-full sm:w-auto transition-colors ${
                          isGroupDragged
                            ? 'opacity-50 border-teal-600 ring-2 ring-teal-600 bg-teal-50/40'
                            : isGroupDropOver
                              ? 'border-teal-600 bg-teal-50/50 ring-1 ring-teal-600'
                              : 'border-slate-300 bg-slate-50/70'
                        }`}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                          <div className="flex min-w-0 items-center gap-1">
                            <div
                              draggable
                              onDragStart={(e: DragEvent<HTMLDivElement>) => {
                                e.stopPropagation();
                                setDraggedGroupId(grp.id);
                                e.dataTransfer.setData('application/x-sec3-group', grp.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={() => {
                                setDraggedGroupId(null);
                                setDropTargetGroupId(null);
                              }}
                              title={`Drag to move ${grp.label} group`}
                              aria-label={`Drag to move ${grp.label} group`}
                              className={`inline-flex h-4 w-4 shrink-0 cursor-grab items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700 active:cursor-grabbing ${
                                isArrangingLayout ? 'opacity-100 text-teal-700' : 'opacity-60 group-hover:opacity-100'
                              }`}
                            >
                              <GripVertical className="h-3 w-3" />
                            </div>
                            <span className="truncate text-[11px] font-bold tracking-wide text-slate-700 uppercase">
                              {grp.label}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isArrangingLayout && (
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={grpIdx === 0}
                                  onClick={() => moveNamedGroupStep(grp.id, visibleNamedGroupIds, -1)}
                                  title={`Move ${grp.label} left`}
                                  aria-label={`Move ${grp.label} left`}
                                  className="inline-flex h-4 w-4 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                                >
                                  <ArrowLeft className="h-2.5 w-2.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={grpIdx >= visibleNamedGroupIds.length - 1}
                                  onClick={() => moveNamedGroupStep(grp.id, visibleNamedGroupIds, 1)}
                                  title={`Move ${grp.label} right`}
                                  aria-label={`Move ${grp.label} right`}
                                  className="inline-flex h-4 w-4 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                                >
                                  <ArrowRight className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            )}
                            <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                              {displayCurrency === 'PKR'
                                ? formatPKRWhole(grp.pkrTotal)
                                : formatUSDWhole(grp.usdTotal)}{' '}
                              <span className="text-[10px] font-normal text-slate-400">
                                ({grp.count})
                              </span>
                            </span>
                          </div>
                        </div>
                        {grp.entries.length === 0 ? (
                          <div className="flex min-h-[76px] min-w-[186px] items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white/70 px-3 text-[11px] text-slate-400">
                            Drop block here
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-stretch gap-1.5">
                            {grp.entries.map((entry, idx) =>
                              entry.kind === 'category'
                                ? renderCategoryCard(entry.item, {
                                    groupId: grp.id,
                                    index: idx,
                                    total: grp.entries.length,
                                  })
                                : renderCarNetReturnCard({
                                    groupId: grp.id,
                                    index: idx,
                                    total: grp.entries.length,
                                  })
                            )}
                          </div>
                        )}
                      </ResizableItemFrame>
                    );
                  })}
                </div>
              )}

              {otherGroup && (otherGroup.entries.length > 0 || isDraggingOrArranging) && (
                <ResizableItemFrame
                  itemKey="sec3-group:other"
                  label="Other Categories"
                  minWidth={240}
                  minHeight={88}
                  onDragOver={(e: DragEvent<HTMLDivElement>) => {
                    if (e.dataTransfer.types.includes('application/x-sec3-group')) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (
                      dragOverTarget?.groupId !== 'other' ||
                      dragOverTarget?.cardKey !== undefined
                    ) {
                      setDragOverTarget({ groupId: 'other' });
                    }
                  }}
                  onDrop={(e: DragEvent<HTMLDivElement>) => {
                    if (e.dataTransfer.types.includes('application/x-sec3-group')) return;
                    e.preventDefault();
                    const src = e.dataTransfer.getData('text/plain') || draggedCardKey;
                    if (src) {
                      moveCardToGroupAndPosition(src, 'other');
                    }
                    setDraggedCardKey(null);
                    setDragOverTarget(null);
                  }}
                  className={`group rounded-xl border transition-colors ${
                    dragOverTarget?.groupId === 'other' && !dragOverTarget.cardKey
                      ? 'border-teal-600 bg-teal-50/40 p-2 ring-1 ring-teal-600'
                      : 'border-transparent'
                  }`}
                >
                  {visibleNamedGroups.length > 0 && (
                    <div className="mb-1.5 flex items-baseline justify-between gap-2 px-0.5">
                      <span className="text-[11px] font-bold tracking-wide text-slate-500 uppercase">
                        Other Categories ({otherGroup.entries.length})
                      </span>
                      <span className="font-mono text-[11px] font-medium text-slate-500 tabular-nums">
                        {displayCurrency === 'PKR'
                          ? formatPKRWhole(otherGroup.pkrTotal)
                          : formatUSDWhole(otherGroup.usdTotal)}
                      </span>
                    </div>
                  )}
                  {otherGroup.entries.length === 0 ? (
                    <div className="flex min-h-[68px] items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-3 text-[11px] text-slate-400">
                      Drop block here to move into Other Categories
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-stretch gap-1.5">
                      {otherGroup.entries.map((entry, idx) =>
                        entry.kind === 'category'
                          ? renderCategoryCard(entry.item, {
                              groupId: 'other',
                              index: idx,
                              total: otherGroup.entries.length,
                            })
                          : renderCarNetReturnCard({
                              groupId: 'other',
                              index: idx,
                              total: otherGroup.entries.length,
                            })
                      )}
                    </div>
                  )}
                </ResizableItemFrame>
              )}
            </div>
          );
        }

        return (
          <div className="flex flex-wrap items-stretch gap-1.5">
            {categorySummaries.map((cat) => renderCategoryCard(cat))}
            {renderCarNetReturnCard()}
          </div>
        );
      })() : (
        <ResizableItemFrame
          itemKey="sec3-summary-table"
          label="Category Summary Table"
          minWidth={320}
          minHeight={120}
          className="w-fit max-w-full overflow-hidden rounded-xl border border-slate-300 bg-white"
        >
          <div className="overflow-x-auto">
            <table className="w-auto border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-[11px] font-semibold text-slate-700">
                  <th className="py-1.5 pl-3 pr-2 whitespace-nowrap">Category / Type</th>
                  <th className="px-2 py-1.5 whitespace-nowrap">Flow Type</th>
                  <th className="px-2 py-1.5 text-right whitespace-nowrap">Entries</th>
                  <th className="px-2 py-1.5 text-right whitespace-nowrap">Amount (PKR)</th>
                  <th className="px-2 py-1.5 text-right whitespace-nowrap">Amount (USD)</th>
                  <th className="py-1.5 pl-2 pr-3 text-right whitespace-nowrap">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {categorySummaries.map((cat) => {
                  const isSelected =
                    modalSelection?.categoryId === cat.categoryId ||
                    activeCategoryId === cat.categoryId ||
                    (typeof activeCategoryId === 'number' &&
                      (cat.categoryIds?.includes(activeCategoryId) ?? false));
                  const amountTone = getAmountTextTone(cat.flowType);
                  const isMaintCat = Boolean(cat.isCombinedCarMaint);
                  const openRowModal = () =>
                    setModalSelection({
                      categoryId: cat.categoryId,
                      categoryIds: cat.categoryIds,
                      categoryName: isMaintCat
                        ? 'Car Maintenance (All Subcategories)'
                        : cat.categoryName,
                      subCategory1: cat.subCategory1,
                      flowType: cat.flowType,
                      month: effectiveMonth,
                      showMaintenanceSubcategoryAssign: isMaintCat,
                    });
                  return (
                    <tr
                      key={isMaintCat ? 'tbl-combined-cm' : cat.categoryId}
                      onClick={openRowModal}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-teal-50/70'
                          : isMaintCat
                            ? 'bg-amber-50/35 hover:bg-amber-50/70'
                            : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-1.5 pl-3 pr-2 font-semibold text-slate-900 whitespace-nowrap">
                        <div className="flex items-baseline gap-x-1.5">
                          <span className="hover:text-teal-700 hover:underline">
                            {cat.parentId > 0 ? `↳ ${cat.categoryName}` : cat.categoryName}
                          </span>
                          {(cat.parentName || cat.subCategory1) && (
                            <span className="text-[11px] font-normal text-slate-500">
                              {isMaintCat
                                ? carMaintSummary?.items
                                    .filter((m) => m.count > 0)
                                    .map((m) => `${m.label} (${m.count})`)
                                    .join(' · ') || cat.subCategory1
                                : cat.parentName || cat.subCategory1}
                            </span>
                          )}
                          {cat.categoryName.trim().toLowerCase() === 'car income' &&
                            carIncomeWeekly && (
                              <span className="font-mono text-[11px] font-medium text-emerald-700 tabular-nums">
                                (~
                                {displayCurrency === 'PKR'
                                  ? formatPKRWhole(carIncomeWeekly.perCalendarWeekPkr)
                                  : formatUSDWhole(carIncomeWeekly.perCalendarWeekUsd)}
                                /wk)
                              </span>
                            )}
                          {cat.categoryName.trim().toLowerCase() === 'car investment' &&
                            carInvestmentSummary && (
                              <span className="text-[11px] font-medium text-sky-700 tabular-nums">
                                ({carInvestmentSummary.payees.length} payee
                                {carInvestmentSummary.payees.length === 1 ? '' : 's'})
                              </span>
                            )}
                          {cat.categoryName.trim().toLowerCase() === 'income' &&
                            incomeByPayeeSummary && (
                              <span className="text-[11px] font-medium text-emerald-700 tabular-nums">
                                ({incomeByPayeeSummary.payees.length} payee
                                {incomeByPayeeSummary.payees.length === 1 ? '' : 's'})
                              </span>
                            )}
                          {cat.categoryName.trim().toLowerCase() === 'rent' &&
                            rentByPayeeSummary && (
                              <span className="text-[11px] font-medium text-teal-700 tabular-nums">
                                ({rentByPayeeSummary.payees.length} payee
                                {rentByPayeeSummary.payees.length === 1 ? '' : 's'})
                              </span>
                            )}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">
                        {getFlowTypeLabel(cat.flowType)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {cat.count}
                      </td>
                      <td
                        className={`px-2 py-1.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${amountTone}`}
                      >
                        {formatPKRWhole(cat.totalPkr)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-medium text-slate-700 tabular-nums whitespace-nowrap">
                        {formatUSDWhole(cat.totalUsd)}
                      </td>
                      <td className="py-1.5 pl-2 pr-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {cat.sharePct.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {carNetReturn && (
                  <tr
                    onClick={() =>
                      setModalSelection({
                        categoryId: carNetReturn.allCategoryIds[0] ?? 0,
                        categoryIds: carNetReturn.allCategoryIds,
                        categoryName: 'Car Net Return (Car Income − Car Maintenance)',
                        subCategory1: `${carNetReturn.incomeCount} income · ${carNetReturn.maintCount} maintenance`,
                        flowType: carNetReturn.netPkr >= 0 ? 'income' : 'expense',
                        month: effectiveMonth,
                        netCashSignedTotals: true,
                      })
                    }
                    className="cursor-pointer border-t border-slate-300 bg-emerald-50/40 font-semibold transition-colors hover:bg-emerald-50/75"
                  >
                    <td className="py-1.5 pl-3 pr-2 text-slate-900 whitespace-nowrap">
                      Car Net Return{' '}
                      <span className="text-[11px] font-normal text-slate-500">
                        (Car Income − Car Maintenance)
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">Net Return</td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {carNetReturn.count}
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${
                        carNetReturn.netPkr >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatPKRWhole(carNetReturn.netPkr)}
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${
                        carNetReturn.netUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatUSDWhole(carNetReturn.netUsd)}
                    </td>
                    <td className="py-1.5 pl-2 pr-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {carNetReturn.marginPct !== null
                        ? `${carNetReturn.marginPct.toFixed(1)}%`
                        : '—'}
                    </td>
                  </tr>
                )}
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-900">
                  <td className="py-1.5 pl-3 pr-2 whitespace-nowrap">
                    Total ({categorySummaries.length})
                  </td>
                  <td className="px-2 py-1.5 text-slate-500">—</td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {scopedTransactions.length}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatPKRWhole(periodPkrTotal)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatUSDWhole(periodUsdTotal)}
                  </td>
                  <td className="py-1.5 pl-2 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                    100.0%
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </ResizableItemFrame>
      )}

      {/* Expandable Category × Month Breakdown Matrix */}
      {showMonthlyTable && categoryMonthlyMatrix.length > 0 && (
        <ResizableItemFrame
          itemKey="sec3-monthly-matrix"
          label="Category Monthly Summary"
          minWidth={320}
          minHeight={140}
          className="w-fit max-w-full overflow-hidden rounded-xl border border-slate-300 bg-white"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-300 bg-slate-50/70 px-3 py-2">
            <span className="text-xs font-semibold text-slate-800">
              Category Monthly Summary (PKR / USD)
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[11px] text-slate-500">
                Click a month header to focus · Click any cell or category to view entries
              </span>
              <button
                type="button"
                onClick={handleExportMonthlyMatrixCsv}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 transition-colors hover:border-teal-700 hover:bg-teal-50 hover:text-teal-800 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3 w-3 text-teal-700" />
                <span>Export Monthly Matrix CSV</span>
              </button>
            </div>
          </div>
          <div className="relative overflow-x-auto">
            <table className="w-max min-w-full border-collapse text-left text-[11px]">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-[10px] font-semibold text-slate-700">
                  <th className="sticky left-0 z-20 min-w-[140px] max-w-[185px] border-r border-slate-300 bg-slate-50 py-1.5 pl-2.5 pr-2 whitespace-nowrap shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]">
                    Category
                  </th>
                  <th
                    className="px-1.5 py-1.5 text-right whitespace-nowrap"
                    title="Entries"
                  >
                    #
                  </th>
                  {monthBuckets.sortedMonths.map((ym) => {
                    const isFocused = effectiveMonth === ym;
                    return (
                      <th key={ym} className="px-1 py-1 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedMonth(ym)}
                          title={formatMonthLabel(ym, 'long')}
                          className={`rounded px-1 py-0.5 transition-colors ${
                            isFocused
                              ? 'bg-teal-700 text-white'
                              : 'text-slate-700 hover:bg-slate-200/70'
                          }`}
                        >
                          {formatMonthCompact(ym)}
                        </button>
                      </th>
                    );
                  })}
                  <th className="py-1.5 pl-1.5 pr-2.5 text-right whitespace-nowrap">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {categoryMonthlyMatrix.map((row) => {
                  const isMaintCat = Boolean(row.isCombinedCarMaint);
                  const isActiveCat =
                    modalSelection?.categoryId === row.categoryId ||
                    activeCategoryId === row.categoryId ||
                    (typeof activeCategoryId === 'number' &&
                      (row.categoryIds?.includes(activeCategoryId) ?? false));
                  const displayCatName =
                    row.parentId > 0 ? `↳ ${row.categoryName}` : row.categoryName;
                  return (
                    <tr
                      key={isMaintCat ? 'm-combined-cm' : row.categoryId}
                      className={`group transition-colors ${
                        isActiveCat ? 'bg-teal-50/70 font-medium' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td
                        className={`sticky left-0 z-10 min-w-[140px] max-w-[185px] border-r border-slate-300 py-1 pl-2.5 pr-2 font-semibold text-slate-900 whitespace-nowrap shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)] ${
                          isActiveCat ? 'bg-teal-50' : 'bg-white group-hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setModalSelection({
                              categoryId: row.categoryId,
                              categoryIds: row.categoryIds,
                              categoryName: isMaintCat
                                ? 'Car Maintenance (All Subcategories)'
                                : row.categoryName,
                              subCategory1: row.subCategory1,
                              flowType: row.flowType,
                              month: effectiveMonth,
                              showMaintenanceSubcategoryAssign: isMaintCat,
                            })
                          }
                          title={`${displayCatName} — View entries for ${activePeriodLabel}`}
                          className="block w-full truncate text-left hover:text-teal-700 hover:underline"
                        >
                          {displayCatName}
                        </button>
                      </td>
                      <td className="px-1.5 py-1 text-right font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                        {row.count}
                      </td>
                      {monthBuckets.sortedMonths.map((ym) => {
                        const cell = row.byMonth.get(ym);
                        const pkrVal = cell?.pkr ?? 0;
                        const usdVal = cell?.usd ?? 0;
                        const hasVal = pkrVal > 0 || usdVal > 0;
                        const isFocused = effectiveMonth === ym;
                        return (
                          <td
                            key={ym}
                            className={`px-1 py-1 text-right font-mono tabular-nums whitespace-nowrap ${
                              isFocused
                                ? 'bg-teal-50/40 font-semibold text-slate-900'
                                : 'text-slate-700'
                            }`}
                          >
                            {hasVal ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setModalSelection({
                                    categoryId: row.categoryId,
                                    categoryIds: row.categoryIds,
                                    categoryName: isMaintCat
                                      ? 'Car Maintenance (All Subcategories)'
                                      : row.categoryName,
                                    subCategory1: row.subCategory1,
                                    flowType: row.flowType,
                                    month: ym,
                                    showMaintenanceSubcategoryAssign: isMaintCat,
                                  })
                                }
                                title={`View ${row.categoryName} entries in ${formatMonthLabel(ym, 'long')}`}
                                className="inline-flex flex-col items-end rounded px-1 py-0.5 leading-tight hover:bg-teal-100/70 hover:text-teal-900 hover:underline"
                              >
                                <span className="text-[11px]">{formatPKRWhole(pkrVal)}</span>
                                <span className="text-[9.5px] font-normal text-slate-500">
                                  {formatUSDWhole(usdVal)}
                                </span>
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="py-1 pl-1.5 pr-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setModalSelection({
                              categoryId: row.categoryId,
                              categoryIds: row.categoryIds,
                              categoryName: isMaintCat
                                ? 'Car Maintenance (All Subcategories)'
                                : row.categoryName,
                              subCategory1: row.subCategory1,
                              flowType: row.flowType,
                              month: 'all',
                              showMaintenanceSubcategoryAssign: isMaintCat,
                            })
                          }
                          title={`View all ${row.categoryName} entries`}
                          className="inline-flex flex-col items-end rounded px-1 py-0.5 leading-tight hover:bg-teal-100/70 hover:text-teal-900 hover:underline"
                        >
                          <span className="text-[11px]">{formatPKRWhole(row.totalPkr)}</span>
                          <span className="text-[9.5px] font-medium text-slate-500">
                            {formatUSDWhole(row.totalUsd)}
                          </span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </ResizableItemFrame>
      )}

      {/* Pop-up Window for Selected Category & Month Entries */}
      <CategoryMonthEntriesModal
        selection={modalSelection}
        transactions={transactions}
        categories={categories}
        displayCurrency={displayCurrency}
        monthLabel={
          modalSelection
            ? modalSelection.month === 'all'
              ? syncedRangeLabel || 'All filtered months'
              : formatMonthLabel(modalSelection.month, 'long')
            : activePeriodLabel
        }
        onInlineUpdateFK={onInlineUpdateFK}
        onEditRecord={onEditTransaction}
        onDuplicateRecord={onDuplicateTransaction}
        onRepeatRecord={onRepeatTransaction}
        onDeleteRecord={onDeleteTransaction}
        onFilterLedger={
          onSelectCategoryFilter
            ? (categoryId, month) => onSelectCategoryFilter(categoryId, month)
            : undefined
        }
        onClose={() => setModalSelection(null)}
      />
      </div>
      )}
    </section>
      )}
    </ResizableSectionShell>
  );
}
