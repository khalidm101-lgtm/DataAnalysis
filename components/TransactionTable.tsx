import { type DragEvent, type PointerEvent as ReactPointerEvent, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  GripVertical,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { CategoryRow, EnrichedTransaction, PayeeRow } from '../types/ledger';
import { downloadCsv } from '../utils/csvExport';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole, getFlowTypeLabel, getTodayISO } from '../utils/formatters';
import { parseNote2Value, type Note2ImageItem } from '../utils/note2Media';
import { Note2ImageLightbox } from './Note2ImageLightbox';
import { ResizableSectionShell } from './ResizableBox';
import { SectionLabel, type SectionLayoutControls } from './SectionLabel';
import { useSectionCollapse } from '../hooks/useSectionCollapse';
import { normalizeOrderedIds } from '../hooks/useLayoutPreferences';

interface TransactionTableProps {
  transactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  hasActiveFilters: boolean;
  filterKey?: string;
  filterSummaryLabel?: string;
  onInlineUpdateFK: (recNo: number, column: 'PayeeName' | 'Category', fkId: number) => void;
  onEdit: (tx: EnrichedTransaction) => void;
  onDuplicate?: (tx: EnrichedTransaction) => void;
  onRepeat?: (tx: EnrichedTransaction) => void;
  onDeleteRequest: (tx: EnrichedTransaction) => void;
  onOpenNewForm: () => void;
  onResetFilters: () => void;
  sectionLayout?: SectionLayoutControls;
}

type SortField = 'TransDate' | 'PayeeName' | 'CategoryName' | 'Amount' | 'AmountInDollar' | 'Notes' | 'RecNo';
type SortDir = 'asc' | 'desc';

export type LedgerColumnId =
  | 'date'
  | 'payee'
  | 'category'
  | 'currency'
  | 'amountPkr'
  | 'amountUsd'
  | 'notes'
  | 'actions';

interface LedgerColumnMeta {
  id: LedgerColumnId;
  label: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  align: 'left' | 'center' | 'right';
  sortField?: SortField;
  sortTitle?: string;
}

const DEFAULT_COLUMN_ORDER: readonly LedgerColumnId[] = [
  'date',
  'payee',
  'category',
  'currency',
  'amountPkr',
  'amountUsd',
  'notes',
  'actions',
];

const COLUMN_META: Record<LedgerColumnId, LedgerColumnMeta> = {
  date: {
    id: 'date',
    label: 'Date',
    defaultWidth: 112,
    minWidth: 82,
    maxWidth: 260,
    align: 'left',
    sortField: 'TransDate',
  },
  payee: {
    id: 'payee',
    label: 'Payee (Inline)',
    defaultWidth: 280,
    minWidth: 120,
    maxWidth: 680,
    align: 'left',
    sortField: 'PayeeName',
  },
  category: {
    id: 'category',
    label: 'Category',
    defaultWidth: 260,
    minWidth: 120,
    maxWidth: 680,
    align: 'left',
    sortField: 'CategoryName',
  },
  currency: {
    id: 'currency',
    label: 'Cur',
    defaultWidth: 58,
    minWidth: 46,
    maxWidth: 140,
    align: 'center',
  },
  amountPkr: {
    id: 'amountPkr',
    label: 'Amount (Rs)',
    defaultWidth: 124,
    minWidth: 84,
    maxWidth: 320,
    align: 'right',
    sortField: 'Amount',
  },
  amountUsd: {
    id: 'amountUsd',
    label: 'Amt ($)',
    defaultWidth: 96,
    minWidth: 70,
    maxWidth: 260,
    align: 'right',
    sortField: 'AmountInDollar',
    sortTitle: 'Sort by Amount ($)',
  },
  notes: {
    id: 'notes',
    label: 'Notes',
    defaultWidth: 190,
    minWidth: 90,
    maxWidth: 680,
    align: 'left',
    sortField: 'Notes',
  },
  actions: {
    id: 'actions',
    label: 'Actions',
    defaultWidth: 126,
    minWidth: 98,
    maxWidth: 260,
    align: 'right',
  },
};

const DEFAULT_COLUMN_WIDTHS: Record<LedgerColumnId, number> = {
  date: COLUMN_META.date.defaultWidth,
  payee: COLUMN_META.payee.defaultWidth,
  category: COLUMN_META.category.defaultWidth,
  currency: COLUMN_META.currency.defaultWidth,
  amountPkr: COLUMN_META.amountPkr.defaultWidth,
  amountUsd: COLUMN_META.amountUsd.defaultWidth,
  notes: COLUMN_META.notes.defaultWidth,
  actions: COLUMN_META.actions.defaultWidth,
};

const SECTION5_COLUMNS_STORAGE_KEY = 'meridian_section5_columns_v1';

interface StoredColumnPrefs {
  order: LedgerColumnId[];
  widths: Record<LedgerColumnId, number>;
}

function loadSection5ColumnPrefs(): StoredColumnPrefs {
  if (typeof window === 'undefined') {
    return { order: [...DEFAULT_COLUMN_ORDER], widths: { ...DEFAULT_COLUMN_WIDTHS } };
  }
  try {
    const raw = window.localStorage.getItem(SECTION5_COLUMNS_STORAGE_KEY);
    if (!raw) {
      return { order: [...DEFAULT_COLUMN_ORDER], widths: { ...DEFAULT_COLUMN_WIDTHS } };
    }
    const parsed = JSON.parse(raw) as Partial<StoredColumnPrefs>;
    const order = normalizeOrderedIds(parsed.order, DEFAULT_COLUMN_ORDER);
    const widths: Record<LedgerColumnId, number> = { ...DEFAULT_COLUMN_WIDTHS };
    if (parsed.widths && typeof parsed.widths === 'object') {
      for (const colId of DEFAULT_COLUMN_ORDER) {
        const w = (parsed.widths as Record<string, unknown>)[colId];
        if (typeof w === 'number' && Number.isFinite(w)) {
          const meta = COLUMN_META[colId];
          widths[colId] = Math.max(meta.minWidth, Math.min(meta.maxWidth, Math.round(w)));
        }
      }
    }
    return { order, widths };
  } catch {
    return { order: [...DEFAULT_COLUMN_ORDER], widths: { ...DEFAULT_COLUMN_WIDTHS } };
  }
}

function saveSection5ColumnPrefs(prefs: StoredColumnPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    const isDefaultOrder = prefs.order.every((id, idx) => id === DEFAULT_COLUMN_ORDER[idx]);
    const isDefaultWidths = DEFAULT_COLUMN_ORDER.every(
      (id) => prefs.widths[id] === DEFAULT_COLUMN_WIDTHS[id]
    );
    if (isDefaultOrder && isDefaultWidths) {
      window.localStorage.removeItem(SECTION5_COLUMNS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SECTION5_COLUMNS_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Ignore storage errors
  }
}

const PAGE_SIZE = 50;

export function TransactionTable({
  transactions,
  payees,
  categories,
  hasActiveFilters,
  filterKey = '',
  filterSummaryLabel,
  onInlineUpdateFK,
  onEdit,
  onDuplicate,
  onRepeat,
  onDeleteRequest,
  onOpenNewForm,
  onResetFilters,
  sectionLayout,
}: TransactionTableProps) {
  const [sectionOpen, toggleSectionOpen] = useSectionCollapse('Section 5', true);
  const [sortField, setSortField] = useState<SortField>('TransDate');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [pageState, setPageState] = useState<{ key: string; page: number }>({
    key: filterKey,
    page: 1,
  });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (updater: number | ((prev: number) => number)) => {
    setPageState((prev) => {
      const base = prev.key === filterKey ? prev.page : 1;
      const next = typeof updater === 'function' ? updater(base) : updater;
      return { key: filterKey, page: next };
    });
  };
  const [lightboxState, setLightboxState] = useState<{
    images: Note2ImageItem[];
    index: number;
  } | null>(null);

  const [colPrefs, setColPrefs] = useState<StoredColumnPrefs>(() => loadSection5ColumnPrefs());
  const [rearrangeMode, setRearrangeMode] = useState<boolean>(false);
  const [draggedCol, setDraggedCol] = useState<LedgerColumnId | null>(null);
  const [dragOverCol, setDragOverCol] = useState<LedgerColumnId | null>(null);
  const [resizingCol, setResizingCol] = useState<LedgerColumnId | null>(null);
  const resizeDragRef = useRef<{
    colId: LedgerColumnId;
    startX: number;
    startWidth: number;
  } | null>(null);

  const updateColPrefs = (updater: (prev: StoredColumnPrefs) => StoredColumnPrefs) => {
    setColPrefs((prev) => {
      const next = updater(prev);
      saveSection5ColumnPrefs(next);
      return next;
    });
  };

  const isCustomColumnOrder = colPrefs.order.some((id, idx) => id !== DEFAULT_COLUMN_ORDER[idx]);
  const isCustomColumnWidths = DEFAULT_COLUMN_ORDER.some(
    (id) => colPrefs.widths[id] !== DEFAULT_COLUMN_WIDTHS[id]
  );
  const hasCustomColumns = isCustomColumnOrder || isCustomColumnWidths;

  const moveColumnByDelta = (colId: LedgerColumnId, delta: -1 | 1) => {
    updateColPrefs((prev) => {
      const idx = prev.order.indexOf(colId);
      const targetIdx = idx + delta;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.order.length) return prev;
      const nextOrder = [...prev.order];
      const neighbor = nextOrder[targetIdx];
      nextOrder[targetIdx] = colId;
      nextOrder[idx] = neighbor;
      return { ...prev, order: nextOrder };
    });
  };

  const reorderColumnToTarget = (sourceId: LedgerColumnId, targetId: LedgerColumnId) => {
    if (sourceId === targetId) return;
    updateColPrefs((prev) => {
      const srcIdx = prev.order.indexOf(sourceId);
      const tgtIdx = prev.order.indexOf(targetId);
      if (srcIdx < 0 || tgtIdx < 0) return prev;
      const nextOrder = [...prev.order];
      nextOrder.splice(srcIdx, 1);
      const nextTgtIdx = nextOrder.indexOf(targetId);
      const insertAt = srcIdx < tgtIdx ? nextTgtIdx + 1 : nextTgtIdx;
      nextOrder.splice(insertAt, 0, sourceId);
      return { ...prev, order: nextOrder };
    });
  };

  const nudgeColumnWidth = (colId: LedgerColumnId, delta: number) => {
    const meta = COLUMN_META[colId];
    updateColPrefs((prev) => ({
      ...prev,
      widths: {
        ...prev.widths,
        [colId]: Math.max(meta.minWidth, Math.min(meta.maxWidth, prev.widths[colId] + delta)),
      },
    }));
  };

  const resetColumnWidth = (colId: LedgerColumnId) => {
    updateColPrefs((prev) => ({
      ...prev,
      widths: {
        ...prev.widths,
        [colId]: COLUMN_META[colId].defaultWidth,
      },
    }));
  };

  const resetAllColumns = () => {
    const next: StoredColumnPrefs = {
      order: [...DEFAULT_COLUMN_ORDER],
      widths: { ...DEFAULT_COLUMN_WIDTHS },
    };
    saveSection5ColumnPrefs(next);
    setColPrefs(next);
  };

  const startColumnResize = (colId: LedgerColumnId, e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const meta = COLUMN_META[colId];
    resizeDragRef.current = {
      colId,
      startX: e.clientX,
      startWidth: colPrefs.widths[colId],
    };
    setResizingCol(colId);

    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    const onPointerMove = (moveEvt: PointerEvent) => {
      const st = resizeDragRef.current;
      if (!st) return;
      const dx = moveEvt.clientX - st.startX;
      const nextWidth = Math.max(
        meta.minWidth,
        Math.min(meta.maxWidth, Math.round(st.startWidth + dx))
      );
      setColPrefs((prev) => ({
        ...prev,
        widths: {
          ...prev.widths,
          [st.colId]: nextWidth,
        },
      }));
    };

    const onPointerUp = () => {
      resizeDragRef.current = null;
      setResizingCol(null);
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
      setColPrefs((latest) => {
        saveSection5ColumnPrefs(latest);
        return latest;
      });
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const totalTableWidth = useMemo(
    () => colPrefs.order.reduce((sum, colId) => sum + colPrefs.widths[colId], 0),
    [colPrefs]
  );

  const sortedTransactions = useMemo(() => {
    const copy = [...transactions];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'TransDate') {
        cmp = a.TransDate.localeCompare(b.TransDate);
        if (cmp === 0) cmp = a.RecNo - b.RecNo;
      } else if (sortField === 'PayeeName') {
        cmp = a.resolvedPayeeName.localeCompare(b.resolvedPayeeName, undefined, {
          sensitivity: 'base',
        });
        if (cmp === 0) cmp = a.TransDate.localeCompare(b.TransDate);
        if (cmp === 0) cmp = a.RecNo - b.RecNo;
      } else if (sortField === 'CategoryName') {
        cmp = a.resolvedCategoryName.localeCompare(b.resolvedCategoryName, undefined, {
          sensitivity: 'base',
        });
        if (cmp === 0) cmp = a.TransDate.localeCompare(b.TransDate);
        if (cmp === 0) cmp = a.RecNo - b.RecNo;
      } else if (sortField === 'Notes') {
        const aNote = `${a.Note1} ${parseNote2Value(a.Note2).text}`.trim();
        const bNote = `${b.Note1} ${parseNote2Value(b.Note2).text}`.trim();
        cmp = aNote.localeCompare(bNote, undefined, { sensitivity: 'base' });
        if (cmp === 0) cmp = a.TransDate.localeCompare(b.TransDate);
        if (cmp === 0) cmp = a.RecNo - b.RecNo;
      } else if (sortField === 'Amount') {
        cmp = a.Amount - b.Amount;
        if (cmp === 0) cmp = a.RecNo - b.RecNo;
      } else if (sortField === 'AmountInDollar') {
        cmp = a.AmountInDollar - b.AmountInDollar;
        if (cmp === 0) cmp = a.RecNo - b.RecNo;
      } else {
        cmp = a.RecNo - b.RecNo;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [transactions, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedTransactions.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return sortedTransactions.slice(start, start + PAGE_SIZE);
  }, [sortedTransactions, safePage]);

  const toggleSort = (field: SortField) => {
    setPage(1);
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      const isTextField =
        field === 'PayeeName' || field === 'CategoryName' || field === 'Notes';
      setSortDir(isTextField ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowDownUp className="h-3 w-3 shrink-0 text-slate-400" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 shrink-0 text-teal-700" />
    ) : (
      <ArrowDown className="h-3 w-3 shrink-0 text-teal-700" />
    );
  };

  const handleExportSection5Csv = () => {
    downloadCsv(
      `section-5-transaction-ledger-${getTodayISO()}.csv`,
      [
        'RecNo',
        'TransDate',
        'PayeeID',
        'PayeeName',
        'PayeeType',
        'SubPayee1',
        'SubPayee2',
        'CategoryID',
        'CategoryName',
        'FlowType',
        'Currency',
        'AmountPKR',
        'AmountUSD',
        'Note1',
        'Note2',
      ],
      sortedTransactions.map((tx) => [
        tx.RecNo,
        tx.TransDate,
        tx.PayeeName,
        tx.resolvedPayeeName,
        tx.resolvedPayeeType,
        tx.resolvedPayeeSub1,
        tx.resolvedPayeeSub2,
        tx.Category,
        tx.resolvedCategoryName,
        getFlowTypeLabel(tx.flowType),
        tx.RsDollar,
        tx.Amount.toFixed(2),
        tx.AmountInDollar.toFixed(2),
        tx.Note1,
        parseNote2Value(tx.Note2).text,
      ])
    );
  };

  const renderCell = (colId: LedgerColumnId, tx: EnrichedTransaction) => {
    const payeeMissing = !payees.some((p) => p.PayeeID === tx.PayeeName);
    const catMissing = !categories.some((c) => c.CategoryID === tx.Category);
    const isIncome = tx.flowType === 'income';

    switch (colId) {
      case 'date':
        return (
          <td
            key={colId}
            className="overflow-hidden py-1.5 pl-3 pr-1.5 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap"
          >
            {formatDateAlpha(tx.TransDate)}
          </td>
        );

      case 'payee':
        return (
          <td key={colId} className="overflow-hidden px-1.5 py-1 whitespace-nowrap">
            <div className="relative">
              <select
                aria-label={`Payee for transaction ${tx.RecNo}`}
                value={tx.PayeeName}
                title={tx.resolvedPayeeName}
                onChange={(e) => onInlineUpdateFK(tx.RecNo, 'PayeeName', Number(e.target.value))}
                className="w-full appearance-none truncate rounded-md border border-transparent bg-transparent py-1 pl-1.5 pr-5 text-xs font-medium text-slate-900 transition-colors hover:border-slate-200 hover:bg-white focus:border-teal-700 focus:bg-white focus:outline-none"
              >
                {payeeMissing && (
                  <option value={tx.PayeeName}>Unassigned (#{tx.PayeeName})</option>
                )}
                {payees.map((p) => (
                  <option key={p.PayeeID} value={p.PayeeID}>
                    {p.PayeeName}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400 opacity-60 group-hover:opacity-100" />
            </div>
          </td>
        );

      case 'category':
        return (
          <td key={colId} className="overflow-hidden px-1.5 py-1 whitespace-nowrap">
            <div className="relative">
              <select
                aria-label={`Category for transaction ${tx.RecNo}`}
                value={tx.Category}
                title={tx.resolvedCategoryName}
                onChange={(e) => onInlineUpdateFK(tx.RecNo, 'Category', Number(e.target.value))}
                className="w-full appearance-none truncate rounded-md border border-transparent bg-transparent py-1 pl-1.5 pr-5 text-xs text-slate-700 transition-colors hover:border-slate-200 hover:bg-white focus:border-teal-700 focus:bg-white focus:outline-none"
              >
                {catMissing && (
                  <option value={tx.Category}>Uncategorized (#{tx.Category})</option>
                )}
                {categories.map((c) => (
                  <option key={c.CategoryID} value={c.CategoryID}>
                    {c.CategoryName}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400 opacity-60 group-hover:opacity-100" />
            </div>
          </td>
        );

      case 'currency':
        return (
          <td
            key={colId}
            className="overflow-hidden px-1 py-1.5 text-center font-mono text-xs font-medium text-slate-500 whitespace-nowrap"
          >
            {tx.RsDollar}
          </td>
        );

      case 'amountPkr':
        return (
          <td
            key={colId}
            className="overflow-hidden px-1.5 py-1.5 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap"
          >
            {formatPKRWhole(tx.Amount)}
          </td>
        );

      case 'amountUsd':
        return (
          <td
            key={colId}
            className={`overflow-hidden px-1.5 py-1.5 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
              isIncome
                ? 'text-emerald-700'
                : tx.flowType === 'investment'
                  ? 'text-sky-700'
                  : tx.flowType === 'loan'
                    ? 'text-indigo-700'
                    : tx.flowType === 'unassigned'
                      ? 'text-amber-700'
                      : 'text-slate-900'
            }`}
          >
            {isIncome ? `+${formatUSDWhole(tx.AmountInDollar)}` : formatUSDWhole(tx.AmountInDollar)}
          </td>
        );

      case 'notes':
        return (
          <td key={colId} className="overflow-hidden px-1.5 py-1.5">
            {(() => {
              const note2Data = parseNote2Value(tx.Note2);
              const hasNote1 = Boolean(tx.Note1);
              const hasNote2Text = Boolean(note2Data.text);
              const hasImages = note2Data.images.length > 0;
              return (
                <div className="space-y-0.5">
                  <div className="truncate text-xs text-slate-700" title={tx.Note1}>
                    {hasNote1 ? (
                      tx.Note1
                    ) : !hasNote2Text && !hasImages ? (
                      <span className="text-slate-300">—</span>
                    ) : null}
                  </div>
                  {hasNote2Text && (
                    <div className="truncate text-[11px] text-slate-400" title={note2Data.text}>
                      {note2Data.text}
                    </div>
                  )}
                  {hasImages && (
                    <div className="flex items-center gap-1 pt-0.5">
                      {note2Data.images.slice(0, 3).map((img, imgIdx) => (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() =>
                            setLightboxState({ images: note2Data.images, index: imgIdx })
                          }
                          title={`View ${img.name}`}
                          className="h-7 w-7 shrink-0 overflow-hidden rounded border border-slate-200 bg-slate-100 transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-teal-700"
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.name}
                            className="h-full w-full object-cover"
                          />
                        </button>
                      ))}
                      {note2Data.images.length > 3 && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxState({ images: note2Data.images, index: 3 })
                          }
                          className="inline-flex h-7 items-center rounded border border-slate-200 bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-200"
                        >
                          +{note2Data.images.length - 3}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </td>
        );

      case 'actions':
        return (
          <td key={colId} className="overflow-hidden py-1.5 pl-1.5 pr-3 text-right whitespace-nowrap">
            <div className="inline-flex items-center gap-0.5">
              {onDuplicate && (
                <button
                  type="button"
                  onClick={() => onDuplicate(tx)}
                  title="Copy / duplicate into pop-up to edit"
                  aria-label={`Copy transaction ${tx.RecNo}`}
                  className="rounded-md p-1 text-slate-400 transition-colors hover:bg-teal-50 hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-teal-700"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              )}
              {onRepeat && (
                <button
                  type="button"
                  onClick={() => onRepeat(tx)}
                  title="Repeat weekly or monthly"
                  aria-label={`Repeat transaction ${tx.RecNo}`}
                  className="rounded-md p-1 text-slate-400 transition-colors hover:bg-teal-50 hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-teal-700"
                >
                  <Repeat className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onEdit(tx)}
                title="Edit transaction"
                aria-label={`Edit transaction ${tx.RecNo}`}
                className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-teal-700"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDeleteRequest(tx)}
                title="Delete transaction"
                aria-label={`Delete transaction ${tx.RecNo}`}
                className="rounded-md p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-2 focus-visible:outline-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </td>
        );
    }
  };

  if (transactions.length === 0) {
    return (
      <ResizableSectionShell
        itemKey="section-5-ledger"
        label="Section 5"
        isOpen={sectionOpen}
        minHeight={160}
        isDragged={sectionLayout?.isDragged}
        isDropTarget={sectionLayout?.isDropTarget}
        onDragOver={sectionLayout?.onSectionDragOver}
        onDrop={sectionLayout?.onSectionDrop}
      >
        {({ isResized, hasCustomHeight, resetSize }) => (
          <section
            aria-label="Transaction Ledger"
            className={`flex flex-col rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
              hasCustomHeight ? 'h-full overflow-hidden' : ''
            }`}
          >
            <SectionLabel
              code="Section 5"
              title="Transaction Ledger"
              onExportCsv={handleExportSection5Csv}
              exportDisabled={sortedTransactions.length === 0}
              isOpen={sectionOpen}
              onToggleOpen={toggleSectionOpen}
              collapsedSummary="0 matching transactions"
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
              <div className={`px-6 py-12 text-center ${hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}`}>
                <p className="text-sm font-semibold text-slate-900">
                  {hasActiveFilters ? 'No transactions match your current filters' : 'No transactions recorded yet'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {hasActiveFilters
                    ? 'Try widening your date range or clearing your search criteria.'
                    : 'Add your first transaction above or open an existing SQLite (.db) ledger file.'}
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={onResetFilters}
                      className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Reset Filters
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onOpenNewForm}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Log First Entry</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </ResizableSectionShell>
    );
  }

  return (
    <ResizableSectionShell
      itemKey="section-5-ledger"
      label="Section 5"
      isOpen={sectionOpen}
      minHeight={220}
      isDragged={sectionLayout?.isDragged}
      isDropTarget={sectionLayout?.isDropTarget}
      onDragOver={sectionLayout?.onSectionDragOver}
      onDrop={sectionLayout?.onSectionDrop}
    >
      {({ isResized, hasCustomHeight, resetSize }) => (
        <section
          aria-label="Transaction Ledger"
          className={`flex flex-col overflow-hidden rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
            hasCustomHeight ? 'h-full' : ''
          }`}
        >
          <SectionLabel
            code="Section 5"
            title="Transaction Ledger"
            rightText={`${filterSummaryLabel ? `${filterSummaryLabel} · ` : ''}${transactions.length} row${transactions.length === 1 ? '' : 's'}`}
            onExportCsv={handleExportSection5Csv}
            exportDisabled={sortedTransactions.length === 0}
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
            <div className={hasCustomHeight ? 'flex min-h-0 flex-1 flex-col' : ''}>
              {/* Desktop High-Density Ledger Grid */}
              <div
                className={`hidden p-3 md:flex md:flex-col md:gap-2 ${
                  hasCustomHeight ? 'min-h-0 flex-1' : ''
                }`}
              >
                {/* Column Layout Controls Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    Drag column header grip to rearrange columns · Drag column border to resize (double-click border to auto-fit)
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRearrangeMode((prev) => !prev)}
                      aria-expanded={rearrangeMode}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        rearrangeMode
                          ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-teal-700 hover:bg-teal-50 hover:text-teal-800'
                      }`}
                    >
                      <Columns3 className="h-3 w-3" />
                      <span>{rearrangeMode ? 'Done Columns' : 'Rearrange / Resize Columns'}</span>
                    </button>
                    {hasCustomColumns && (
                      <button
                        type="button"
                        onClick={resetAllColumns}
                        title="Reset Section 5 column order and widths back to defaults"
                        className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Reset Columns</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Expandable Column Order & Width Strip */}
                {rearrangeMode && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/45 p-2">
                    {colPrefs.order.map((colId, idx) => {
                      const meta = COLUMN_META[colId];
                      const width = colPrefs.widths[colId];
                      const isDraggingItem = draggedCol === colId;
                      const isDropCol = dragOverCol === colId && draggedCol !== colId;
                      return (
                        <div
                          key={colId}
                          draggable
                          onDragStart={(e: DragEvent<HTMLDivElement>) => {
                            setDraggedCol(colId);
                            e.dataTransfer.setData('text/plain', colId);
                            e.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragEnd={() => {
                            setDraggedCol(null);
                            setDragOverCol(null);
                          }}
                          onDragOver={(e: DragEvent<HTMLDivElement>) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverCol !== colId) setDragOverCol(colId);
                          }}
                          onDrop={(e: DragEvent<HTMLDivElement>) => {
                            e.preventDefault();
                            const src = (e.dataTransfer.getData('text/plain') ||
                              draggedCol) as LedgerColumnId | null;
                            if (src && DEFAULT_COLUMN_ORDER.includes(src)) {
                              reorderColumnToTarget(src, colId);
                            }
                            setDraggedCol(null);
                            setDragOverCol(null);
                          }}
                          className={`inline-flex items-center gap-1 rounded-md border bg-white px-2 py-1 text-[11px] transition-colors ${
                            isDraggingItem
                              ? 'opacity-45 border-teal-600'
                              : isDropCol
                                ? 'border-teal-600 ring-1 ring-teal-600 bg-teal-50'
                                : 'border-slate-300'
                          }`}
                        >
                          <GripVertical className="h-3 w-3 cursor-grab text-slate-400" />
                          <span className="font-semibold text-slate-800">{meta.label}</span>
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                            {width}px
                          </span>
                          <div className="ml-0.5 inline-flex items-center gap-0.5 border-l border-slate-200 pl-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveColumnByDelta(colId, -1)}
                              title={`Move ${meta.label} left`}
                              aria-label={`Move ${meta.label} left`}
                              className="inline-flex h-4 w-4 items-center justify-center rounded text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            >
                              <ArrowLeft className="h-2.5 w-2.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx >= colPrefs.order.length - 1}
                              onClick={() => moveColumnByDelta(colId, 1)}
                              title={`Move ${meta.label} right`}
                              aria-label={`Move ${meta.label} right`}
                              className="inline-flex h-4 w-4 items-center justify-center rounded text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            >
                              <ArrowRight className="h-2.5 w-2.5" />
                            </button>
                            <button
                              type="button"
                              disabled={width <= meta.minWidth}
                              onClick={() => nudgeColumnWidth(colId, -20)}
                              title={`Narrow ${meta.label} by 20px`}
                              className="inline-flex h-4 w-4 items-center justify-center rounded font-mono text-[10px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            >
                              −
                            </button>
                            <button
                              type="button"
                              disabled={width >= meta.maxWidth}
                              onClick={() => nudgeColumnWidth(colId, 20)}
                              title={`Widen ${meta.label} by 20px`}
                              className="inline-flex h-4 w-4 items-center justify-center rounded font-mono text-[10px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div
                  className={`w-full overflow-auto rounded-lg border border-slate-300 bg-white ${
                    hasCustomHeight ? 'min-h-0 flex-1' : ''
                  }`}
                >
                  <table
                    className="table-fixed border-collapse text-left text-xs"
                    style={{ width: `${totalTableWidth}px` }}
                  >
                    <colgroup>
                      {colPrefs.order.map((colId) => (
                        <col key={colId} style={{ width: `${colPrefs.widths[colId]}px` }} />
                      ))}
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="border-b border-slate-300 bg-slate-50 text-[11px] font-semibold text-slate-700">
                        {colPrefs.order.map((colId, idx) => {
                          const meta = COLUMN_META[colId];
                          const isBeingDragged = draggedCol === colId;
                          const isDropCol = dragOverCol === colId && draggedCol !== colId;
                          const isResizingThis = resizingCol === colId;
                          const ariaSort = meta.sortField
                            ? sortField === meta.sortField
                              ? sortDir === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : 'none'
                            : undefined;

                          return (
                            <th
                              key={colId}
                              aria-sort={ariaSort}
                              draggable={resizingCol === null}
                              onDragStart={(e: DragEvent<HTMLTableCellElement>) => {
                                if (resizingCol !== null) {
                                  e.preventDefault();
                                  return;
                                }
                                setDraggedCol(colId);
                                e.dataTransfer.setData('text/plain', colId);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={() => {
                                setDraggedCol(null);
                                setDragOverCol(null);
                              }}
                              onDragOver={(e: DragEvent<HTMLTableCellElement>) => {
                                if (!draggedCol) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                if (dragOverCol !== colId) setDragOverCol(colId);
                              }}
                              onDrop={(e: DragEvent<HTMLTableCellElement>) => {
                                e.preventDefault();
                                const src = (e.dataTransfer.getData('text/plain') ||
                                  draggedCol) as LedgerColumnId | null;
                                if (src && DEFAULT_COLUMN_ORDER.includes(src)) {
                                  reorderColumnToTarget(src, colId);
                                }
                                setDraggedCol(null);
                                setDragOverCol(null);
                              }}
                              className={`group/th relative select-none overflow-hidden py-2 px-1.5 whitespace-nowrap transition-colors ${
                                colId === 'date' ? 'pl-3' : ''
                              } ${colId === 'actions' ? 'pr-3' : ''} ${
                                meta.align === 'right'
                                  ? 'text-right'
                                  : meta.align === 'center'
                                    ? 'text-center'
                                    : 'text-left'
                              } ${
                                isBeingDragged
                                  ? 'opacity-45 bg-teal-50'
                                  : isDropCol
                                    ? 'bg-teal-50/90 ring-2 ring-inset ring-teal-600'
                                    : ''
                              }`}
                            >
                              <div
                                className={`flex items-center gap-1 pr-1.5 ${
                                  meta.align === 'right'
                                    ? 'justify-end'
                                    : meta.align === 'center'
                                      ? 'justify-center'
                                      : 'justify-start'
                                }`}
                              >
                                <span
                                  title={`Drag to move ${meta.label} column`}
                                  className={`inline-flex shrink-0 cursor-grab items-center text-slate-400 transition-opacity active:cursor-grabbing ${
                                    rearrangeMode
                                      ? 'opacity-100 text-teal-700'
                                      : 'opacity-0 group-hover/th:opacity-100'
                                  }`}
                                >
                                  <GripVertical className="h-3 w-3" />
                                </span>

                                {meta.sortField ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleSort(meta.sortField!)}
                                    title={meta.sortTitle}
                                    className={`inline-flex min-w-0 items-center gap-1 truncate hover:text-slate-900 ${
                                      sortField === meta.sortField ? 'text-teal-800' : ''
                                    }`}
                                  >
                                    <span className="truncate">{meta.label}</span>
                                    {renderSortIcon(meta.sortField)}
                                  </button>
                                ) : (
                                  <span className="truncate">{meta.label}</span>
                                )}

                                {rearrangeMode && (
                                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-slate-200 bg-white px-0.5 py-0.5">
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        moveColumnByDelta(colId, -1);
                                      }}
                                      title={`Move ${meta.label} left`}
                                      aria-label={`Move ${meta.label} left`}
                                      className="inline-flex h-4 w-4 items-center justify-center rounded text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                                    >
                                      <ArrowLeft className="h-2.5 w-2.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx >= colPrefs.order.length - 1}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        moveColumnByDelta(colId, 1);
                                      }}
                                      title={`Move ${meta.label} right`}
                                      aria-label={`Move ${meta.label} right`}
                                      className="inline-flex h-4 w-4 items-center justify-center rounded text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                                    >
                                      <ArrowRight className="h-2.5 w-2.5" />
                                    </button>
                                  </span>
                                )}
                              </div>

                              {/* Column Resize Handle */}
                              <div
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={`Resize ${meta.label} column`}
                                title={`Drag to resize ${meta.label} (${colPrefs.widths[colId]}px · double-click to reset)`}
                                draggable={false}
                                onDragStart={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }}
                                onPointerDown={(e) => startColumnResize(colId, e)}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  resetColumnWidth(colId);
                                }}
                                className="absolute right-0 top-0 bottom-0 z-20 flex w-2.5 cursor-col-resize items-center justify-center"
                              >
                                <span
                                  className={`h-4 w-0.5 rounded-full transition-colors ${
                                    isResizingThis
                                      ? 'h-full bg-teal-600'
                                      : 'bg-slate-300/80 group-hover/th:bg-teal-600'
                                  }`}
                                />
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-300">
                      {pageRows.map((tx) => (
                        <tr key={tx.RecNo} className="group transition-colors hover:bg-slate-50/90">
                          {colPrefs.order.map((colId) => renderCell(colId, tx))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Responsive Card View (< md) */}
              <div
                className={`divide-y divide-slate-300 md:hidden ${
                  hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''
                }`}
              >
                {pageRows.map((tx) => {
                  const payeeMissing = !payees.some((p) => p.PayeeID === tx.PayeeName);
                  const catMissing = !categories.some((c) => c.CategoryID === tx.Category);
                  const isIncome = tx.flowType === 'income';

                  return (
                    <div key={tx.RecNo} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs text-slate-500">
                          <span className="font-mono font-medium text-slate-700 tabular-nums">
                            {formatDateAlpha(tx.TransDate)}
                          </span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-mono">{tx.RsDollar}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>{getFlowTypeLabel(tx.flowType)}</span>
                        </div>
                        <div className="text-right">
                          <div
                            className={`font-mono text-sm font-semibold tabular-nums ${
                              isIncome
                                ? 'text-emerald-700'
                                : tx.flowType === 'investment'
                                  ? 'text-sky-700'
                                  : tx.flowType === 'loan'
                                    ? 'text-indigo-700'
                                    : tx.flowType === 'unassigned'
                                      ? 'text-amber-700'
                                      : 'text-slate-900'
                            }`}
                          >
                            {isIncome
                              ? `+${formatUSDWhole(tx.AmountInDollar)}`
                              : formatUSDWhole(tx.AmountInDollar)}
                          </div>
                          <div className="font-mono text-xs text-slate-500 tabular-nums">
                            {formatPKRWhole(tx.Amount)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500">Payee</label>
                          <select
                            value={tx.PayeeName}
                            onChange={(e) =>
                              onInlineUpdateFK(tx.RecNo, 'PayeeName', Number(e.target.value))
                            }
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm font-medium text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-none"
                          >
                            {payeeMissing && (
                              <option value={tx.PayeeName}>Unassigned (#{tx.PayeeName})</option>
                            )}
                            {payees.map((p) => (
                              <option key={p.PayeeID} value={p.PayeeID}>
                                {p.PayeeName}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-500">
                            Category
                          </label>
                          <select
                            value={tx.Category}
                            onChange={(e) =>
                              onInlineUpdateFK(tx.RecNo, 'Category', Number(e.target.value))
                            }
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm text-slate-800 focus:border-teal-700 focus:bg-white focus:outline-none"
                          >
                            {catMissing && (
                              <option value={tx.Category}>Uncategorized (#{tx.Category})</option>
                            )}
                            {categories.map((c) => (
                              <option key={c.CategoryID} value={c.CategoryID}>
                                {c.CategoryName}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {(() => {
                        const note2Data = parseNote2Value(tx.Note2);
                        if (!tx.Note1 && !note2Data.text && note2Data.images.length === 0) return null;
                        return (
                          <div className="space-y-1.5 text-xs text-slate-600">
                            {tx.Note1 && <div>{tx.Note1}</div>}
                            {note2Data.text && <div className="text-slate-400">{note2Data.text}</div>}
                            {note2Data.images.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {note2Data.images.map((img, imgIdx) => (
                                  <button
                                    key={img.id}
                                    type="button"
                                    onClick={() =>
                                      setLightboxState({ images: note2Data.images, index: imgIdx })
                                    }
                                    title={`View ${img.name}`}
                                    className="h-10 w-10 overflow-hidden rounded-md border border-slate-200 bg-slate-100"
                                  >
                                    <img
                                      src={img.dataUrl}
                                      alt={img.name}
                                      className="h-full w-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        {onDuplicate && (
                          <button
                            type="button"
                            onClick={() => onDuplicate(tx)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Copy className="h-3.5 w-3.5 text-teal-700" />
                            <span>Copy</span>
                          </button>
                        )}
                        {onRepeat && (
                          <button
                            type="button"
                            onClick={() => onRepeat(tx)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/50 px-3.5 py-2 text-xs font-medium text-teal-800 hover:bg-teal-50"
                          >
                            <Repeat className="h-3.5 w-3.5" />
                            <span>Repeat</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onEdit(tx)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRequest(tx)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50/40 px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination Footer */}
              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-600 shrink-0">
                  <span className="tabular-nums">
                    Page {safePage} of {totalPages} ({sortedTransactions.length} transactions)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-50"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-50"
                    >
                      <span>Next</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
              <Note2ImageLightbox
                images={lightboxState?.images ?? []}
                activeIndex={lightboxState?.index ?? 0}
                onChangeIndex={(index) =>
                  setLightboxState((prev) => (prev ? { ...prev, index } : null))
                }
                onClose={() => setLightboxState(null)}
              />
            </div>
          )}
        </section>
      )}
    </ResizableSectionShell>
  );
}
