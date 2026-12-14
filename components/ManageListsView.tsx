import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Car,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CategoryFlowType,
  CategoryRow,
  ExchangeRateRow,
  ListsSubTab,
  PayeeRow,
  TransactionRow,
} from '../types/ledger';
import type {
  CategoryInput,
  DuplicateRateStrategy,
  ExchangeRateInput,
  PayeeInput,
} from '../db/sqliteEngine';
import { downloadCsv } from '../utils/csvExport';
import { formatDateAlpha, formatRate, getFlowTypeLabel, getTodayISO } from '../utils/formatters';
import { AlphaDateInput } from './AlphaDateInput';
import { authFetch } from '../services/appLockAuth';
import { ConfirmDialog } from './ConfirmDialog';
import { EntityQuickModal } from './EntityQuickModal';
import { SectionLabel } from './SectionLabel';
import { broadcastSectionsOpen, useSectionCollapse } from '../hooks/useSectionCollapse';

type SortDir = 'asc' | 'desc';
type CategorySortKey = 'id' | 'name' | 'flowType' | 'sub1' | 'sub2' | 'parent' | 'linked';
type PayeeSortKey = 'id' | 'name' | 'type' | 'categories' | 'subPayees' | 'linked';

function compareStrings(a: string, b: string, dir: SortDir): number {
  const cmp = a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  return dir === 'asc' ? cmp : -cmp;
}

function compareOptionalStrings(a: string, b: string, dir: SortDir): number {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta && !tb) return 0;
  if (!ta) return 1;
  if (!tb) return -1;
  return compareStrings(ta, tb, dir);
}

function compareNumbers(a: number, b: number, dir: SortDir): number {
  const cmp = a - b;
  return dir === 'asc' ? cmp : -cmp;
}

function SortHeaderButton({
  label,
  active,
  dir,
  align = 'left',
  onClick,
}: {
  label: string;
  active: boolean;
  dir?: SortDir;
  align?: 'left' | 'right';
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group inline-flex w-full items-center gap-1 font-semibold transition-colors ${
        align === 'right' ? 'justify-end' : 'justify-start'
      } ${active ? 'text-teal-800' : 'text-slate-700 hover:text-slate-950'}`}
    >
      <span>{label}</span>
      {active ? (
        dir === 'asc' ? (
          <ArrowUp className="h-3.5 w-3.5 shrink-0 text-teal-700" />
        ) : (
          <ArrowDown className="h-3.5 w-3.5 shrink-0 text-teal-700" />
        )
      ) : (
        <ArrowUpDown className="h-3 w-3 shrink-0 text-slate-400 opacity-70 transition-opacity group-hover:opacity-100" />
      )}
    </button>
  );
}

interface ManageListsViewProps {
  subTab: ListsSubTab;
  onSubTabChange: (tab: ListsSubTab) => void;
  categories: CategoryRow[];
  payees: PayeeRow[];
  exchangeRates: ExchangeRateRow[];
  transactions: TransactionRow[];
  autoSyncEnabled: boolean;
  syncingForexPk: boolean;
  lastForexSyncAt: string | null;
  onToggleAutoSync: (enabled: boolean) => void;
  onSyncForexPkNow: () => void;
  onConvertMissingDollars: () => void;
  onCreateCategory: (input: CategoryInput) => number;
  onUpdateCategory: (categoryId: number, input: CategoryInput) => void;
  onUpdateCategoryFlowType: (categoryId: number, flowType: CategoryFlowType) => void;
  onDeleteCategory: (categoryId: number) => { deleted: boolean; usageCount: number };
  onCreatePayee: (input: PayeeInput) => number;
  onUpdatePayee: (payeeId: number, input: PayeeInput) => void;
  onDeletePayee: (payeeId: number) => { deleted: boolean; usageCount: number };
  onCreateRate: (input: ExchangeRateInput) => number;
  onUpdateRate: (recNo: number, input: ExchangeRateInput) => void;
  onDeleteRate: (recNo: number) => void;
  onBulkImportRates: (
    rates: ExchangeRateInput[],
    strategy: DuplicateRateStrategy,
    sourceLabel?: string
  ) => { inserted: number; updated: number; skipped: number };
  onFilterLedgerByCategory: (categoryId: number) => void;
  onFilterLedgerByPayee: (payeeId: number) => void;
  onOpenCarCategoryAdvisor?: () => void;
}

export function ManageListsView({
  subTab,
  onSubTabChange,
  categories,
  payees,
  exchangeRates,
  transactions,
  autoSyncEnabled,
  syncingForexPk,
  lastForexSyncAt,
  onToggleAutoSync,
  onSyncForexPkNow,
  onConvertMissingDollars,
  onCreateCategory,
  onUpdateCategory,
  onUpdateCategoryFlowType,
  onDeleteCategory,
  onCreatePayee,
  onUpdatePayee,
  onDeletePayee,
  onCreateRate,
  onUpdateRate,
  onDeleteRate,
  onBulkImportRates,
  onFilterLedgerByCategory,
  onFilterLedgerByPayee,
  onOpenCarCategoryAdvisor,
}: ManageListsViewProps) {
  const [sectionL1Open, toggleSectionL1Open] = useSectionCollapse('Section L1', true);
  const [sectionL2CatOpen, toggleSectionL2CatOpen] = useSectionCollapse('Section L2:categories', true);
  const [sectionL2PayeeOpen, toggleSectionL2PayeeOpen] = useSectionCollapse('Section L2:payees', true);
  const [sectionL2RateOpen, toggleSectionL2RateOpen] = useSectionCollapse('Section L2:rates', true);
  const [payeeSearch, setPayeeSearch] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [categorySort, setCategorySort] = useState<{ key: CategorySortKey; dir: SortDir } | null>(
    null
  );
  const [payeeSort, setPayeeSort] = useState<{ key: PayeeSortKey; dir: SortDir } | null>(null);
  const [ratesPage, setRatesPage] = useState(1);

  // Online Exchange Rate Import Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importSource, setImportSource] = useState<
    | 'forex_pk_interbank_buying'
    | 'forex_pk_interbank_selling'
    | 'forex_pk_open_buying'
    | 'forex_pk_open_selling'
    | 'yahoo'
  >('forex_pk_interbank_buying');
  const [importRange, setImportRange] = useState<'all' | '5y' | '2y' | '1y'>('all');
  const [importInterval, setImportInterval] = useState<'1d' | '1wk' | '1mo'>('1d');
  const [importStrategy, setImportStrategy] =
    useState<DuplicateRateStrategy>('skip_existing');
  const [importingOnline, setImportingOnline] = useState(false);
  const [importError, setImportError] = useState('');

  // Category/Payee Modal
  const [entityModal, setEntityModal] = useState<{
    open: boolean;
    entityType: 'payee' | 'category';
    mode: 'create' | 'edit';
    editingPayee?: PayeeRow | null;
    editingCategory?: CategoryRow | null;
  }>({ open: false, entityType: 'category', mode: 'create' });

  // Exchange Rate Modal
  const [rateModal, setRateModal] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    editingRate?: ExchangeRateRow | null;
  }>({ open: false, mode: 'create' });
  const [rateDate, setRateDate] = useState(getTodayISO());
  const [rateDollar, setRateDollar] = useState('1');
  const [rateRupees, setRateRupees] = useState('278.50');
  const [rateError, setRateError] = useState('');

  // Delete / FK Safety Dialog
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    blocked: boolean;
    blockedActionLabel?: string;
    onBlockedAction?: () => void;
    onConfirm?: () => void;
  }>({ open: false, title: '', message: '', blocked: false });

  const categoryUsageMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const tx of transactions) {
      map.set(tx.Category, (map.get(tx.Category) ?? 0) + 1);
    }
    return map;
  }, [transactions]);

  const payeeUsageMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const tx of transactions) {
      map.set(tx.PayeeName, (map.get(tx.PayeeName) ?? 0) + 1);
    }
    return map;
  }, [transactions]);

  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.CategoryID, c.CategoryName])),
    [categories]
  );

  const toggleCategorySort = (key: CategorySortKey) => {
    setCategorySort((prev) => {
      if (prev?.key === key) {
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
      }
      return { key, dir: key === 'linked' ? 'desc' : 'asc' };
    });
  };

  const togglePayeeSort = (key: PayeeSortKey) => {
    setPayeeSort((prev) => {
      if (prev?.key === key) {
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
      }
      return { key, dir: key === 'linked' ? 'desc' : 'asc' };
    });
  };

  const filteredCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    const matched = !q
      ? categories
      : categories.filter(
          (c) =>
            c.CategoryName.toLowerCase().includes(q) ||
            c.SubCategory1.toLowerCase().includes(q) ||
            c.SubCategory2.toLowerCase().includes(q) ||
            (c.ParentID > 0 &&
              (categoryNameMap.get(c.ParentID) ?? '').toLowerCase().includes(q))
        );

    if (categorySort) {
      const { key, dir } = categorySort;
      return [...matched].sort((a, b) => {
        let cmp = 0;
        if (key === 'id') {
          cmp = compareNumbers(a.CategoryID, b.CategoryID, dir);
        } else if (key === 'name') {
          cmp = compareStrings(a.CategoryName, b.CategoryName, dir);
        } else if (key === 'flowType') {
          cmp = compareStrings(getFlowTypeLabel(a.FlowType), getFlowTypeLabel(b.FlowType), dir);
        } else if (key === 'sub1') {
          cmp = compareOptionalStrings(a.SubCategory1, b.SubCategory1, dir);
        } else if (key === 'sub2') {
          cmp = compareOptionalStrings(a.SubCategory2, b.SubCategory2, dir);
        } else if (key === 'parent') {
          cmp = compareNumbers(a.ParentID, b.ParentID, dir);
        } else if (key === 'linked') {
          cmp = compareNumbers(
            categoryUsageMap.get(a.CategoryID) ?? 0,
            categoryUsageMap.get(b.CategoryID) ?? 0,
            dir
          );
        }
        if (cmp !== 0) return cmp;
        const nameTie = compareStrings(a.CategoryName, b.CategoryName, 'asc');
        return nameTie !== 0 ? nameTie : a.CategoryID - b.CategoryID;
      });
    }

    const matchedIds = new Set(matched.map((c) => c.CategoryID));
    const childrenByParent = new Map<number, CategoryRow[]>();
    const roots: CategoryRow[] = [];

    for (const c of matched) {
      if (c.ParentID > 0 && matchedIds.has(c.ParentID)) {
        const list = childrenByParent.get(c.ParentID);
        if (list) list.push(c);
        else childrenByParent.set(c.ParentID, [c]);
      } else {
        roots.push(c);
      }
    }

    const ordered: CategoryRow[] = [];
    const appendWithChildren = (cat: CategoryRow) => {
      ordered.push(cat);
      const children = childrenByParent.get(cat.CategoryID);
      if (children) {
        for (const child of children) appendWithChildren(child);
      }
    };
    for (const r of roots) appendWithChildren(r);
    return ordered;
  }, [categories, categorySearch, categoryNameMap, categorySort, categoryUsageMap]);

  const filteredPayees = useMemo(() => {
    const q = payeeSearch.trim().toLowerCase();
    const matched = !q
      ? payees
      : payees.filter(
          (p) =>
            p.PayeeName.toLowerCase().includes(q) ||
            p.Type.toLowerCase().includes(q) ||
            p.SubPayee1.toLowerCase().includes(q) ||
            p.SubPayee2.toLowerCase().includes(q)
        );

    if (!payeeSort) return matched;

    const { key, dir } = payeeSort;
    return [...matched].sort((a, b) => {
      let cmp = 0;
      if (key === 'id') {
        cmp = compareNumbers(a.PayeeID, b.PayeeID, dir);
      } else if (key === 'name') {
        cmp = compareStrings(a.PayeeName, b.PayeeName, dir);
      } else if (key === 'type') {
        cmp = compareOptionalStrings(a.Type, b.Type, dir);
      } else if (key === 'categories') {
        const aDefault =
          categoryNameMap.get(a.PayeeCategory) ?? (a.PayeeCategory ? `#${a.PayeeCategory}` : '');
        const bDefault =
          categoryNameMap.get(b.PayeeCategory) ?? (b.PayeeCategory ? `#${b.PayeeCategory}` : '');
        const aTags = (a.PayeeCategoryTags ?? [])
          .map((id) => categoryNameMap.get(id) ?? `#${id}`)
          .join(', ');
        const bTags = (b.PayeeCategoryTags ?? [])
          .map((id) => categoryNameMap.get(id) ?? `#${id}`)
          .join(', ');
        cmp = compareOptionalStrings(
          [aDefault, aTags].filter(Boolean).join(' · '),
          [bDefault, bTags].filter(Boolean).join(' · '),
          dir
        );
      } else if (key === 'subPayees') {
        cmp = compareOptionalStrings(
          [a.SubPayee1, a.SubPayee2].filter(Boolean).join(' · '),
          [b.SubPayee1, b.SubPayee2].filter(Boolean).join(' · '),
          dir
        );
      } else if (key === 'linked') {
        cmp = compareNumbers(
          payeeUsageMap.get(a.PayeeID) ?? 0,
          payeeUsageMap.get(b.PayeeID) ?? 0,
          dir
        );
      }
      if (cmp !== 0) return cmp;
      const nameTie = compareStrings(a.PayeeName, b.PayeeName, 'asc');
      return nameTie !== 0 ? nameTie : a.PayeeID - b.PayeeID;
    });
  }, [payees, payeeSearch, payeeSort, categoryNameMap, payeeUsageMap]);

  const sortedRates = useMemo(() => {
    return [...exchangeRates].sort((a, b) => {
      if (a.ExhDate !== b.ExhDate) return b.ExhDate.localeCompare(a.ExhDate);
      return b.RecNo - a.RecNo;
    });
  }, [exchangeRates]);

  const handleRequestDeleteCategory = (cat: CategoryRow) => {
    const count = categoryUsageMap.get(cat.CategoryID) ?? 0;
    if (count > 0) {
      setConfirmState({
        open: true,
        blocked: true,
        title: `Cannot Delete "${cat.CategoryName}"`,
        message: `${count} transaction${count === 1 ? '' : 's'} in tblData20252026 currently reference this category (CategoryID ${cat.CategoryID}). Reassign those transactions before deleting.`,
        blockedActionLabel: `View ${count} Transaction${count === 1 ? '' : 's'}`,
        onBlockedAction: () => {
          setConfirmState((prev) => ({ ...prev, open: false }));
          onFilterLedgerByCategory(cat.CategoryID);
        },
      });
      return;
    }

    setConfirmState({
      open: true,
      blocked: false,
      title: `Delete Category "${cat.CategoryName}"?`,
      message: `No transactions reference CategoryID ${cat.CategoryID}. This will permanently remove it from tblCategory.`,
      onConfirm: () => {
        onDeleteCategory(cat.CategoryID);
        setConfirmState((prev) => ({ ...prev, open: false }));
      },
    });
  };

  const handleRequestDeletePayee = (payee: PayeeRow) => {
    const count = payeeUsageMap.get(payee.PayeeID) ?? 0;
    if (count > 0) {
      setConfirmState({
        open: true,
        blocked: true,
        title: `Cannot Delete "${payee.PayeeName}"`,
        message: `${count} transaction${count === 1 ? '' : 's'} in tblData20252026 currently reference this payee (PayeeID ${payee.PayeeID}). Reassign those transactions before deleting.`,
        blockedActionLabel: `View ${count} Transaction${count === 1 ? '' : 's'}`,
        onBlockedAction: () => {
          setConfirmState((prev) => ({ ...prev, open: false }));
          onFilterLedgerByPayee(payee.PayeeID);
        },
      });
      return;
    }

    setConfirmState({
      open: true,
      blocked: false,
      title: `Delete Payee "${payee.PayeeName}"?`,
      message: `No transactions reference PayeeID ${payee.PayeeID}. This will permanently remove it from tblPayees.`,
      onConfirm: () => {
        onDeletePayee(payee.PayeeID);
        setConfirmState((prev) => ({ ...prev, open: false }));
      },
    });
  };

  const openRateCreate = () => {
    setRateError('');
    setRateDate(getTodayISO());
    setRateDollar('1');
    setRateRupees(sortedRates[0] ? String(sortedRates[0].Rupees) : '278.50');
    setRateModal({ open: true, mode: 'create', editingRate: null });
  };

  const openRateEdit = (rate: ExchangeRateRow) => {
    setRateError('');
    setRateDate(rate.ExhDate);
    setRateDollar(String(rate.Dollar));
    setRateRupees(String(rate.Rupees));
    setRateModal({ open: true, mode: 'edit', editingRate: rate });
  };

  const handleRateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const d = Number(rateDollar);
    const r = Number(rateRupees);
    if (!rateDate) {
      setRateError('Exchange date is required.');
      return;
    }
    if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(r) || r <= 0) {
      setRateError('Dollar and Rupees values must be positive numbers.');
      return;
    }
    if (rateModal.mode === 'edit' && rateModal.editingRate) {
      onUpdateRate(rateModal.editingRate.RecNo, { ExhDate: rateDate, Dollar: d, Rupees: r });
    } else {
      onCreateRate({ ExhDate: rateDate, Dollar: d, Rupees: r });
    }
    setRateModal((prev) => ({ ...prev, open: false }));
  };

  const handleExportCategoriesCsv = () => {
    downloadCsv(
      `section-l2-categories-${getTodayISO()}.csv`,
      [
        'CategoryID',
        'CategoryName',
        'FlowType',
        'SubCategory1',
        'SubCategory2',
        'ParentID',
        'ParentName',
        'LinkedRows',
      ],
      filteredCategories.map((cat) => [
        cat.CategoryID,
        cat.CategoryName,
        getFlowTypeLabel(cat.FlowType),
        cat.SubCategory1,
        cat.SubCategory2,
        cat.ParentID,
        cat.ParentID > 0 ? (categoryNameMap.get(cat.ParentID) ?? '') : '',
        categoryUsageMap.get(cat.CategoryID) ?? 0,
      ])
    );
  };

  const handleExportPayeesCsv = () => {
    downloadCsv(
      `section-l2-payees-${getTodayISO()}.csv`,
      [
        'PayeeID',
        'PayeeName',
        'Type',
        'DefaultCategoryID',
        'DefaultCategoryName',
        'TaggedCategories',
        'SubPayee1',
        'SubPayee2',
        'LinkedRows',
      ],
      filteredPayees.map((p) => {
        const defaultCat = categoryNameMap.get(p.PayeeCategory) ?? '';
        const tagsText = (p.PayeeCategoryTags ?? [])
          .map((id) => categoryNameMap.get(id) ?? `#${id}`)
          .join(', ');
        return [
          p.PayeeID,
          p.PayeeName,
          p.Type,
          p.PayeeCategory,
          defaultCat,
          tagsText,
          p.SubPayee1,
          p.SubPayee2,
          payeeUsageMap.get(p.PayeeID) ?? 0,
        ];
      })
    );
  };

  const handleExportRatesCsv = () => {
    downloadCsv(
      `section-l2-exchange-rates-${getTodayISO()}.csv`,
      ['RecNo', 'ExhDate', 'Dollar', 'Rupees', 'EffectiveRate1USD'],
      sortedRates.map((rate) => [
        rate.RecNo,
        rate.ExhDate,
        rate.Dollar,
        rate.Rupees.toFixed(2),
        (rate.Rupees / (rate.Dollar || 1)).toFixed(2),
      ])
    );
  };

  const handleExportActiveListCsv = () => {
    if (subTab === 'categories') handleExportCategoriesCsv();
    else if (subTab === 'payees') handleExportPayeesCsv();
    else handleExportRatesCsv();
  };

  return (
    <div className="space-y-4">
      {/* Sub-Tabs Navigation */}
      <div className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
        <SectionLabel
          code="Section L1"
          title="Manage Lists Navigation"
          onExportCsv={handleExportActiveListCsv}
          exportTitle="Export the active list below as CSV"
          isOpen={sectionL1Open}
          onToggleOpen={toggleSectionL1Open}
          onExpandAll={() =>
            broadcastSectionsOpen(true, [
              'Section L1',
              'Section L2:categories',
              'Section L2:payees',
              'Section L2:rates',
            ])
          }
          onCollapseAll={() =>
            broadcastSectionsOpen(false, [
              'Section L2:categories',
              'Section L2:payees',
              'Section L2:rates',
            ])
          }
        />
        {sectionL1Open && (
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => onSubTabChange('categories')}
            className={`min-h-[36px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'categories'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Categories ({categories.length})
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('payees')}
            className={`min-h-[36px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'payees'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Payees ({payees.length})
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('exchange_rates')}
            className={`min-h-[36px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'exchange_rates'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Exchange Rates ({exchangeRates.length})
          </button>
        </div>

        <div className="text-xs text-slate-500">
          Renames update all linked ledger transactions immediately via foreign key IDs.
        </div>
        </div>
        )}
      </div>

      {/* Sub-Tab 1: Categories */}
      {subTab === 'categories' && (
        <div className="overflow-hidden rounded-xl border-2 border-slate-800 bg-white shadow-xs">
          <SectionLabel
            code="Section L2"
            title="Categories List"
            onExportCsv={handleExportCategoriesCsv}
            exportDisabled={filteredCategories.length === 0}
            isOpen={sectionL2CatOpen}
            onToggleOpen={toggleSectionL2CatOpen}
            collapsedSummary={`${filteredCategories.length} categories`}
          />
          {sectionL2CatOpen && (
          <>
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={categorySearch}
                  onChange={(e) => setCategorySearch(e.target.value)}
                  placeholder="Search categories..."
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              {categorySort && (
                <button
                  type="button"
                  onClick={() => setCategorySort(null)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
                  <span>Reset tree order</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenCarCategoryAdvisor && (
                <button
                  type="button"
                  onClick={onOpenCarCategoryAdvisor}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Car className="h-4 w-4 text-teal-700" />
                  <span>Car Categories Setup &amp; Assignment</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setEntityModal({
                    open: true,
                    entityType: 'category',
                    mode: 'create',
                    editingCategory: null,
                  })
                }
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Add Category</span>
              </button>
            </div>
          </div>

          {categories.some((c) => c.FlowType === 'unassigned') && (
            <div className="border-b border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900">
              <span className="font-semibold">
                {categories.filter((c) => c.FlowType === 'unassigned').length} categor
                {categories.filter((c) => c.FlowType === 'unassigned').length === 1 ? 'y needs' : 'ies need'} an explicit Flow Type.
              </span>{' '}
              Select Income, Expense, Investment / Asset, or Loan / Transfer below so all
              transactions are accurately included in KPIs and charts.
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700">
                  <th
                    className="py-2.5 pl-4 pr-3 whitespace-nowrap"
                    aria-sort={
                      categorySort?.key === 'id'
                        ? categorySort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="ID"
                      active={categorySort?.key === 'id'}
                      dir={categorySort?.dir}
                      onClick={() => toggleCategorySort('id')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      categorySort?.key === 'name'
                        ? categorySort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Category Name"
                      active={categorySort?.key === 'name'}
                      dir={categorySort?.dir}
                      onClick={() => toggleCategorySort('name')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      categorySort?.key === 'flowType'
                        ? categorySort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Flow Type"
                      active={categorySort?.key === 'flowType'}
                      dir={categorySort?.dir}
                      onClick={() => toggleCategorySort('flowType')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      categorySort?.key === 'sub1'
                        ? categorySort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="SubCategory 1"
                      active={categorySort?.key === 'sub1'}
                      dir={categorySort?.dir}
                      onClick={() => toggleCategorySort('sub1')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      categorySort?.key === 'sub2'
                        ? categorySort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="SubCategory 2"
                      active={categorySort?.key === 'sub2'}
                      dir={categorySort?.dir}
                      onClick={() => toggleCategorySort('sub2')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      categorySort?.key === 'parent'
                        ? categorySort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Parent ID"
                      active={categorySort?.key === 'parent'}
                      dir={categorySort?.dir}
                      onClick={() => toggleCategorySort('parent')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 text-right whitespace-nowrap"
                    aria-sort={
                      categorySort?.key === 'linked'
                        ? categorySort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Linked Rows"
                      active={categorySort?.key === 'linked'}
                      dir={categorySort?.dir}
                      align="right"
                      onClick={() => toggleCategorySort('linked')}
                    />
                  </th>
                  <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {filteredCategories.map((cat) => {
                  const usage = categoryUsageMap.get(cat.CategoryID) ?? 0;
                  const parentName =
                    cat.ParentID > 0 ? categoryNameMap.get(cat.ParentID) : undefined;
                  return (
                    <tr
                      key={cat.CategoryID}
                      className={
                        cat.ParentID > 0
                          ? 'bg-slate-50/40 hover:bg-slate-100/60'
                          : 'hover:bg-slate-50/80'
                      }
                    >
                      <td className="py-2.5 pl-4 pr-3 font-mono text-xs text-slate-500 tabular-nums">
                        #{cat.CategoryID}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        <div
                          className={
                            cat.ParentID > 0
                              ? `flex items-center gap-1.5 ${categorySort ? '' : 'pl-4'}`
                              : ''
                          }
                        >
                          {cat.ParentID > 0 && (
                            <span className="font-mono text-slate-400" aria-hidden="true">
                              ↳
                            </span>
                          )}
                          <span>{cat.CategoryName}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`Flow type for ${cat.CategoryName}`}
                          value={cat.FlowType}
                          onChange={(e) =>
                            onUpdateCategoryFlowType(
                              cat.CategoryID,
                              e.target.value as CategoryFlowType
                            )
                          }
                          className={`min-h-[32px] rounded-md border bg-white px-2 py-1 text-xs font-medium focus:border-teal-700 focus:outline-none ${
                            cat.FlowType === 'unassigned'
                              ? 'border-amber-400 text-amber-800'
                              : cat.FlowType === 'income'
                                ? 'border-slate-200 text-emerald-700'
                                : cat.FlowType === 'investment'
                                  ? 'border-slate-200 text-sky-700'
                                  : cat.FlowType === 'loan'
                                    ? 'border-slate-200 text-indigo-700'
                                    : 'border-slate-200 text-slate-700'
                          }`}
                        >
                          {cat.FlowType === 'unassigned' && (
                            <option value="unassigned" disabled>
                              Select Flow Type...
                            </option>
                          )}
                          <option value="income">Income</option>
                          <option value="expense">Expense</option>
                          <option value="investment">Investment / Asset</option>
                          <option value="loan">Loan / Transfer</option>
                        </select>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{cat.SubCategory1 || '—'}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{cat.SubCategory2 || '—'}</td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {cat.ParentID > 0
                          ? `#${cat.ParentID} · ${parentName ?? 'Parent'}`
                          : '0 (Top)'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">
                        {usage > 0 ? (
                          <button
                            type="button"
                            onClick={() => onFilterLedgerByCategory(cat.CategoryID)}
                            className="font-medium text-teal-700 hover:underline"
                          >
                            {usage}
                          </button>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setEntityModal({
                                open: true,
                                entityType: 'category',
                                mode: 'edit',
                                editingCategory: cat,
                              })
                            }
                            aria-label={`Edit category ${cat.CategoryName}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRequestDeleteCategory(cat)}
                            aria-label={`Delete category ${cat.CategoryName}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredCategories.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                      No categories match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>
          )}
        </div>
      )}

      {/* Sub-Tab 2: Payees */}
      {subTab === 'payees' && (
        <div className="overflow-hidden rounded-xl border-2 border-slate-800 bg-white shadow-xs">
          <SectionLabel
            code="Section L2"
            title="Payees List"
            onExportCsv={handleExportPayeesCsv}
            exportDisabled={filteredPayees.length === 0}
            isOpen={sectionL2PayeeOpen}
            onToggleOpen={toggleSectionL2PayeeOpen}
            collapsedSummary={`${filteredPayees.length} payees`}
          />
          {sectionL2PayeeOpen && (
          <>
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={payeeSearch}
                  onChange={(e) => setPayeeSearch(e.target.value)}
                  placeholder="Search payees by name, type..."
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              {payeeSort && (
                <button
                  type="button"
                  onClick={() => setPayeeSort(null)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
                  <span>Reset order</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                setEntityModal({
                  open: true,
                  entityType: 'payee',
                  mode: 'create',
                  editingPayee: null,
                })
              }
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Add Payee</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700">
                  <th
                    className="py-2.5 pl-4 pr-3 whitespace-nowrap"
                    aria-sort={
                      payeeSort?.key === 'id'
                        ? payeeSort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="ID"
                      active={payeeSort?.key === 'id'}
                      dir={payeeSort?.dir}
                      onClick={() => togglePayeeSort('id')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      payeeSort?.key === 'name'
                        ? payeeSort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Payee Name"
                      active={payeeSort?.key === 'name'}
                      dir={payeeSort?.dir}
                      onClick={() => togglePayeeSort('name')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      payeeSort?.key === 'type'
                        ? payeeSort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Type"
                      active={payeeSort?.key === 'type'}
                      dir={payeeSort?.dir}
                      onClick={() => togglePayeeSort('type')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      payeeSort?.key === 'categories'
                        ? payeeSort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Default & Tagged Categories"
                      active={payeeSort?.key === 'categories'}
                      dir={payeeSort?.dir}
                      onClick={() => togglePayeeSort('categories')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 whitespace-nowrap"
                    aria-sort={
                      payeeSort?.key === 'subPayees'
                        ? payeeSort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="SubPayee 1 / 2"
                      active={payeeSort?.key === 'subPayees'}
                      dir={payeeSort?.dir}
                      onClick={() => togglePayeeSort('subPayees')}
                    />
                  </th>
                  <th
                    className="px-3 py-2.5 text-right whitespace-nowrap"
                    aria-sort={
                      payeeSort?.key === 'linked'
                        ? payeeSort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <SortHeaderButton
                      label="Linked Rows"
                      active={payeeSort?.key === 'linked'}
                      dir={payeeSort?.dir}
                      align="right"
                      onClick={() => togglePayeeSort('linked')}
                    />
                  </th>
                  <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {filteredPayees.map((p) => {
                  const usage = payeeUsageMap.get(p.PayeeID) ?? 0;
                  const defaultCat = categoryNameMap.get(p.PayeeCategory);
                  const taggedIds = p.PayeeCategoryTags ?? [];
                  return (
                    <tr key={p.PayeeID} className="hover:bg-slate-50/80">
                      <td className="py-2.5 pl-4 pr-3 font-mono text-xs text-slate-500 tabular-nums">
                        #{p.PayeeID}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{p.PayeeName}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{p.Type || '—'}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">
                        <div>{defaultCat ?? (p.PayeeCategory ? `#${p.PayeeCategory}` : '—')}</div>
                        {taggedIds.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {taggedIds.map((catId) => {
                              const tagName = categoryNameMap.get(catId) ?? `#${catId}`;
                              const norm = tagName.trim().toLowerCase();
                              const badgeCls =
                                norm === 'car investment'
                                  ? 'border-sky-200 bg-sky-50 text-sky-800'
                                  : norm === 'car income'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : norm === 'car maintenance'
                                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                                      : 'border-teal-200 bg-teal-50 text-teal-800';
                              return (
                                <span
                                  key={`${p.PayeeID}-tag-${catId}`}
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badgeCls}`}
                                >
                                  {tagName}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">
                        {[p.SubPayee1, p.SubPayee2].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">
                        {usage > 0 ? (
                          <button
                            type="button"
                            onClick={() => onFilterLedgerByPayee(p.PayeeID)}
                            className="font-medium text-teal-700 hover:underline"
                          >
                            {usage}
                          </button>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setEntityModal({
                                open: true,
                                entityType: 'payee',
                                mode: 'edit',
                                editingPayee: p,
                              })
                            }
                            aria-label={`Edit payee ${p.PayeeName}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRequestDeletePayee(p)}
                            aria-label={`Delete payee ${p.PayeeName}`}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredPayees.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                      No payees match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>
          )}
        </div>
      )}

  {/* Sub-Tab 3: Exchange Rates */}
      {subTab === 'exchange_rates' && (() => {
        const RATES_PAGE_SIZE = 50;
        const totalRatePages = Math.max(1, Math.ceil(sortedRates.length / RATES_PAGE_SIZE));
        const safeRatePage = Math.min(ratesPage, totalRatePages);
        const pagedRates = sortedRates.slice(
          (safeRatePage - 1) * RATES_PAGE_SIZE,
          safeRatePage * RATES_PAGE_SIZE
        );

        const earliestRate = sortedRates[sortedRates.length - 1];
        const latestRate = sortedRates[0];
        const latestUnitRate = latestRate
          ? latestRate.Rupees / (latestRate.Dollar || 1)
          : null;

        const formattedSyncDate = lastForexSyncAt
          ? formatDateAlpha(lastForexSyncAt.slice(0, 10))
          : null;
        const missingDollarCount = transactions.filter(
          (t) => t.Amount > 0 && t.AmountInDollar === 0
        ).length;

        return (
          <div className="overflow-hidden rounded-xl border-2 border-slate-800 bg-white shadow-xs">
            <SectionLabel
              code="Section L2"
              title="USD / PKR Exchange Rates"
              onExportCsv={handleExportRatesCsv}
              exportDisabled={sortedRates.length === 0}
              isOpen={sectionL2RateOpen}
              onToggleOpen={toggleSectionL2RateOpen}
              collapsedSummary={`${sortedRates.length} rates`}
            />
            {sectionL2RateOpen && (
            <>
            <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  USD to PKR Exchange Rates (tblRsDollarExchange)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {sortedRates.length > 0 && earliestRate && latestRate && latestUnitRate !== null ? (
                    <>
                      <span>{sortedRates.length.toLocaleString()} rates</span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {formatDateAlpha(earliestRate.ExhDate)} to {formatDateAlpha(latestRate.ExhDate)}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        Latest: 1 USD = Rs {formatRate(latestUnitRate)}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        Auto-Sync: {autoSyncEnabled ? 'On' : 'Paused'}
                        {formattedSyncDate ? ` (${formattedSyncDate})` : ''}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className={missingDollarCount > 0 ? 'font-medium text-amber-700' : 'text-emerald-700'}>
                        {missingDollarCount > 0
                          ? `${missingDollarCount} missing $ in ledger`
                          : 'All $ amounts filled'}
                      </span>
                    </>
                  ) : (
                    'Sorted newest-first by ExhDate. Automatic lookups match the exact day or same week.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {missingDollarCount > 0 && (
                  <button
                    type="button"
                    onClick={onConvertMissingDollars}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100/80 whitespace-nowrap shrink-0"
                  >
                    <span>Convert Missing $ ({missingDollarCount})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onToggleAutoSync(!autoSyncEnabled)}
                  aria-pressed={autoSyncEnabled}
                  className={`inline-flex min-h-[40px] items-center justify-center rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    autoSyncEnabled
                      ? 'border-teal-700 bg-teal-50 text-teal-800 hover:bg-teal-100/80'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span>Auto-Sync: {autoSyncEnabled ? 'On' : 'Off'}</span>
                </button>
                <button
                  type="button"
                  disabled={syncingForexPk}
                  onClick={onSyncForexPkNow}
                  title="Import only new Forex.pk Interbank Buying records after your latest exchange rate date"
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingForexPk ? 'animate-spin' : ''}`} />
                  <span>{syncingForexPk ? 'Syncing...' : 'Sync Forex.pk'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportError('');
                    setImportModalOpen(true);
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-teal-700 bg-teal-50/70 px-3.5 py-2 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100/80 whitespace-nowrap shrink-0"
                >
                  <CloudDownload className="h-4 w-4" />
                  <span>Import Options</span>
                </button>
                <button
                  type="button"
                  onClick={openRateCreate}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Rate</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700">
                    <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">RecNo</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Exchange Date (ExhDate)</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Dollar ($)</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Rupees (Rs)</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Effective Rate (1 USD)</th>
                    <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {pagedRates.map((rate) => {
                    const unitRate = rate.Rupees / (rate.Dollar || 1);
                    return (
                      <tr key={rate.RecNo} className="hover:bg-slate-50/80">
                        <td className="py-2.5 pl-4 pr-3 font-mono text-xs text-slate-500 tabular-nums">
                          #{rate.RecNo}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                          {formatDateAlpha(rate.ExhDate)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs text-slate-700 tabular-nums">
                          {rate.Dollar}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs text-slate-700 tabular-nums">
                          {formatRate(rate.Rupees)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold text-teal-800 tabular-nums">
                          Rs {formatRate(unitRate)}
                        </td>
                        <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openRateEdit(rate)}
                              aria-label={`Edit exchange rate ${formatDateAlpha(rate.ExhDate)}`}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  blocked: false,
                                  title: `Delete Exchange Rate (${formatDateAlpha(rate.ExhDate)})?`,
                                  message: `Remove the ${formatDateAlpha(rate.ExhDate)} rate (1 USD = ${formatRate(unitRate)} Rs) from tblRsDollarExchange? Existing transactions keep their stored amounts.`,
                                  onConfirm: () => {
                                    onDeleteRate(rate.RecNo);
                                    setConfirmState((prev) => ({ ...prev, open: false }));
                                  },
                                })
                              }
                              aria-label={`Delete exchange rate ${formatDateAlpha(rate.ExhDate)}`}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {sortedRates.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                        No exchange rates recorded. Import 5-year online rates or add a manual rate.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {totalRatePages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-600">
                <span className="tabular-nums">
                  Page {safeRatePage} of {totalRatePages} ({sortedRates.length} rates)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeRatePage <= 1}
                    onClick={() => setRatesPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-50"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={safeRatePage >= totalRatePages}
                    onClick={() => setRatesPage((p) => Math.min(totalRatePages, p + 1))}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-50"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
            </>
            )}
          </div>
        );
      })()}

      {/* Entity Modal for Categories & Payees */}
      <EntityQuickModal
        open={entityModal.open}
        entityType={entityModal.entityType}
        mode={entityModal.mode}
        editingPayee={entityModal.editingPayee}
        editingCategory={entityModal.editingCategory}
        categories={categories}
        onClose={() => setEntityModal((prev) => ({ ...prev, open: false }))}
        onSavePayee={(input, existingId) => {
          if (existingId) onUpdatePayee(existingId, input);
          else onCreatePayee(input);
        }}
        onSaveCategory={(input, existingId) => {
          if (existingId) onUpdateCategory(existingId, input);
          else onCreateCategory(input);
        }}
      />

      {/* Exchange Rate Add/Edit Modal */}
      {rateModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rate-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="rate-modal-title" className="text-base font-semibold text-slate-900">
                {rateModal.mode === 'edit' ? 'Edit Exchange Rate' : 'Add Exchange Rate'}
              </h3>
              <button
                type="button"
                onClick={() => setRateModal((prev) => ({ ...prev, open: false }))}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleRateSubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="rate-effective-date"
                  className="block text-xs font-medium text-slate-700"
                >
                  Effective Date (ExhDate) *
                </label>
                <AlphaDateInput
                  id="rate-effective-date"
                  value={rateDate}
                  ariaLabel="Effective Date"
                  onChange={setRateDate}
                  className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                  textClassName="font-mono text-sm text-slate-900 tabular-nums"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Dollar ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={rateDollar}
                    onChange={(e) => setRateDollar(e.target.value)}
                    className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Rupees (Rs)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={rateRupees}
                    onChange={(e) => setRateRupees(e.target.value)}
                    className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
                    required
                  />
                </div>
              </div>

              {rateError && <p className="text-xs font-medium text-red-600">{rateError}</p>}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setRateModal((prev) => ({ ...prev, open: false }))}
                  className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
                >
                  {rateModal.mode === 'edit' ? 'Save Rate' : 'Add Rate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Online 5-Year Exchange Rate Import Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-rates-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="import-rates-title" className="text-base font-semibold text-slate-900">
                Import Online USD / PKR Rates
              </h3>
              <button
                type="button"
                disabled={importingOnline}
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Rate Source</label>
                <select
                  value={importSource}
                  onChange={(e) =>
                    setImportSource(
                      e.target.value as
                        | 'forex_pk_interbank_buying'
                        | 'forex_pk_interbank_selling'
                        | 'forex_pk_open_buying'
                        | 'forex_pk_open_selling'
                        | 'yahoo'
                    )
                  }
                  className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                >
                  <option value="forex_pk_interbank_buying">
                    Forex.pk Interbank — Buying (Default)
                  </option>
                  <option value="forex_pk_interbank_selling">
                    Forex.pk Interbank — Selling
                  </option>
                  <option value="forex_pk_open_buying">
                    Forex.pk Open Market — Buying
                  </option>
                  <option value="forex_pk_open_selling">
                    Forex.pk Open Market — Selling
                  </option>
                  <option value="yahoo">Yahoo Finance (PKR=X)</option>
                </select>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                  {importSource.startsWith('forex_pk')
                    ? 'Fetches today’s live Buying/Selling quote and all archived history back to 2006 from forex.pk. Historical Buying values are derived from the archived Selling series using the live Buying/Selling spread.'
                    : 'Fetches Yahoo Finance PKR=X market close series (may differ from local Interbank/Open Market spreads).'}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Lookback Window</label>
                  <select
                    value={importRange}
                    onChange={(e) =>
                      setImportRange(e.target.value as 'all' | '5y' | '2y' | '1y')
                    }
                    className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                  >
                    <option value="all">All Available (Since 2006)</option>
                    <option value="5y">Last 5 Years</option>
                    <option value="2y">Last 2 Years</option>
                    <option value="1y">Last 1 Year</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Frequency</label>
                  <select
                    value={importInterval}
                    onChange={(e) => setImportInterval(e.target.value as '1d' | '1wk' | '1mo')}
                    className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                  >
                    <option value="1d">Daily (All Trading Days)</option>
                    <option value="1wk">Weekly</option>
                    <option value="1mo">Monthly</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Existing Date Handling
                </label>
                <div className="mt-1.5 space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                    <input
                      type="radio"
                      name="import-strategy"
                      checked={importStrategy === 'overwrite_existing'}
                      onChange={() => setImportStrategy('overwrite_existing')}
                      className="h-4 w-4 accent-teal-700"
                    />
                    <span>Overwrite matching dates with fetched rates</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
                    <input
                      type="radio"
                      name="import-strategy"
                      checked={importStrategy === 'skip_existing'}
                      onChange={() => setImportStrategy('skip_existing')}
                      className="h-4 w-4 accent-teal-700"
                    />
                    <span>Keep my existing dates (insert missing dates only)</span>
                  </label>
                </div>
              </div>

              {importError && <p className="text-xs font-medium text-red-600">{importError}</p>}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={importingOnline}
                  onClick={() => setImportModalOpen(false)}
                  className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={importingOnline}
                  onClick={async () => {
                    setImportingOnline(true);
                    setImportError('');
                    try {
                      const sourceParam =
                        importSource === 'yahoo'
                          ? 'yahoo'
                          : importSource.startsWith('forex_pk_open')
                            ? 'forex_pk_open'
                            : 'forex_pk_interbank';
                      const rateSideParam = importSource.endsWith('_selling')
                        ? 'selling'
                        : 'buying';
                      const res = await authFetch(
                        `/api/exchange-rates/history?source=${sourceParam}&rateSide=${rateSideParam}&range=${importRange}&interval=${importInterval}`
                      );
                      const data = (await res.json()) as {
                        source?: string;
                        rates?: ExchangeRateInput[];
                        error?: string;
                      };
                      if (!res.ok || !data.rates) {
                        throw new Error(data.error ?? `Request failed (${res.status})`);
                      }
                      onBulkImportRates(data.rates, importStrategy, data.source);
                      setRatesPage(1);
                      setImportModalOpen(false);
                    } catch (err) {
                      setImportError(
                        err instanceof Error ? err.message : 'Failed to fetch online rates.'
                      );
                    } finally {
                      setImportingOnline(false);
                    }
                  }}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {importingOnline ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Fetching & Importing...</span>
                    </>
                  ) : (
                    <>
                      <CloudDownload className="h-4 w-4" />
                      <span>Import into SQLite</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation & FK Safety Dialog */}
      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        variant={confirmState.blocked ? 'warning' : 'danger'}
        blockedActionLabel={confirmState.blockedActionLabel}
        onBlockedAction={confirmState.onBlockedAction}
        onConfirm={confirmState.blocked ? undefined : confirmState.onConfirm}
        onCancel={() => setConfirmState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
