import { useMemo, useState } from 'react';
import {
  ArchiveRestore,
  CheckCircle2,
  Clock,
  Eraser,
  History,
  Layers,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  CategoryRow,
  PayeeRow,
  RecordHistoryActionType,
  RecordHistoryEntityType,
  RecordHistoryEntry,
} from '../types/ledger';
import { downloadCsv } from '../utils/csvExport';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole, getTodayISO, safeNumeric } from '../utils/formatters';
import { getNote2PlainTextSummary } from '../utils/note2Media';
import { ConfirmDialog } from './ConfirmDialog';
import { SectionLabel } from './SectionLabel';
import { broadcastSectionsOpen, useSectionCollapse } from '../hooks/useSectionCollapse';

interface RecordHistoryViewProps {
  entries: RecordHistoryEntry[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  onRestoreEntry: (historyId: number) => void;
  onRestoreBatch: (historyIds: number[]) => void;
  onPurgeEntries: (historyIds: number[]) => void;
  onClearRestored: () => void;
  onClearAllHistory: (actionType?: RecordHistoryActionType) => void;
}

type ActionFilter = 'all' | RecordHistoryActionType;
type EntityFilter = 'all' | RecordHistoryEntityType;
type StatusFilter = 'active' | 'all' | 'restored';

const FIELD_LABELS: Record<string, string> = {
  TransDate: 'Date',
  PayeeName: 'Payee',
  Category: 'Category',
  RsDollar: 'Primary Currency',
  Amount: 'PKR Amount',
  AmountInDollar: 'USD Amount',
  Note1: 'Note 1',
  Note2: 'Note 2 / Attachments',
  PayeeCategory: 'Default Category',
  PayeeCategoryTags: 'Tagged Categories',
  Type: 'Payee Type',
  SubPayee1: 'SubPayee 1',
  SubPayee2: 'SubPayee 2',
  CategoryName: 'Category Name',
  SubCategory1: 'SubCategory 1',
  SubCategory2: 'SubCategory 2',
  ParentID: 'Parent Category',
  FlowType: 'Flow Type',
  ExhDate: 'Rate Date',
  Dollar: 'Dollar',
  Rupees: 'Rupees',
};

const ENTITY_LABELS: Record<RecordHistoryEntityType, string> = {
  transaction: 'Transaction',
  payee: 'Payee',
  category: 'Category',
  exchange_rate: 'Exchange Rate',
};

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function safeParseJson(jsonStr: string | null): Record<string, unknown> | null {
  if (!jsonStr) return null;
  try {
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function RecordHistoryView({
  entries,
  payees,
  categories,
  onRestoreEntry,
  onRestoreBatch,
  onPurgeEntries,
  onClearRestored,
  onClearAllHistory,
}: RecordHistoryViewProps) {
  const [sectionT1Open, toggleSectionT1Open] = useSectionCollapse('Section T1', true);
  const [sectionT2Open, toggleSectionT2Open] = useSectionCollapse('Section T2', true);
  const [sectionT3Open, toggleSectionT3Open] = useSectionCollapse('Section T3', true);
  const [actionFilter, setActionFilter] = useState<ActionFilter>('all');
  const [entityFilter, setEntityFilter] = useState<EntityFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [batchFilter, setBatchFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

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
    variant: 'danger',
    onConfirm: () => {},
  });

  const payeeNameMap = useMemo(
    () => new Map(payees.map((p) => [p.PayeeID, p.PayeeName])),
    [payees]
  );
  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.CategoryID, c.CategoryName])),
    [categories]
  );

  const stats = useMemo(() => {
    let deletedTotal = 0;
    let deletedActive = 0;
    let updatedTotal = 0;
    let updatedActive = 0;
    let restoredCount = 0;
    let txCount = 0;
    let payeeCount = 0;
    let catCount = 0;
    let rateCount = 0;

    const batchCounts = new Map<string, number>();

    for (const e of entries) {
      if (e.RestoredAt) restoredCount += 1;
      if (e.ActionType === 'delete') {
        deletedTotal += 1;
        if (!e.RestoredAt) deletedActive += 1;
      } else {
        updatedTotal += 1;
        if (!e.RestoredAt) updatedActive += 1;
      }
      if (e.EntityType === 'transaction') txCount += 1;
      else if (e.EntityType === 'payee') payeeCount += 1;
      else if (e.EntityType === 'category') catCount += 1;
      else rateCount += 1;

      if (e.BatchID) {
        batchCounts.set(e.BatchID, (batchCounts.get(e.BatchID) ?? 0) + 1);
      }
    }

    return {
      deletedTotal,
      deletedActive,
      updatedTotal,
      updatedActive,
      restoredCount,
      txCount,
      payeeCount,
      catCount,
      rateCount,
      batchCounts,
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (actionFilter !== 'all' && e.ActionType !== actionFilter) return false;
      if (entityFilter !== 'all' && e.EntityType !== entityFilter) return false;
      if (statusFilter === 'active' && e.RestoredAt !== null) return false;
      if (statusFilter === 'restored' && e.RestoredAt === null) return false;
      if (batchFilter && e.BatchID !== batchFilter) return false;
      if (q) {
        const haystack = [
          String(e.RecordID),
          `#${e.RecordID}`,
          e.SummaryLabel,
          e.ActionSource,
          e.EntityType,
          e.ChangedFields.join(' '),
          e.PreviousRowJson,
          e.NewRowJson ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [entries, actionFilter, entityFilter, statusFilter, batchFilter, search]);

  const visibleIds = useMemo(
    () => filteredEntries.map((e) => e.HistoryID),
    [filteredEntries]
  );

  const selectedVisibleIds = useMemo(
    () => visibleIds.filter((id) => selectedIds.has(id)),
    [visibleIds, selectedIds]
  );

  const allVisibleSelected =
    visibleIds.length > 0 && selectedVisibleIds.length === visibleIds.length;

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  };

  const toggleSelectOne = (historyId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(historyId)) next.delete(historyId);
      else next.add(historyId);
      return next;
    });
  };

  const formatFieldValue = (
    entityType: RecordHistoryEntityType,
    field: string,
    rowObj: Record<string, unknown> | null
  ): string => {
    if (!rowObj) return '—';
    const raw = rowObj[field];
    const meta = (rowObj._meta as Record<string, unknown> | undefined) ?? undefined;

    if (field === 'PayeeName' && entityType === 'transaction') {
      const id = Math.trunc(safeNumeric(raw));
      const resolved = payeeNameMap.get(id) ?? (meta?.payeeName ? String(meta.payeeName) : '');
      return resolved ? `${resolved} (#${id})` : `#${id}`;
    }
    if (field === 'Category' && entityType === 'transaction') {
      const id = Math.trunc(safeNumeric(raw));
      const resolved =
        categoryNameMap.get(id) ?? (meta?.categoryName ? String(meta.categoryName) : '');
      return resolved ? `${resolved} (#${id})` : `#${id}`;
    }
    if (field === 'PayeeCategory' && entityType === 'payee') {
      const id = Math.trunc(safeNumeric(raw));
      if (id <= 0) return 'None (0)';
      const resolved =
        categoryNameMap.get(id) ?? (meta?.payeeCategoryName ? String(meta.payeeCategoryName) : '');
      return resolved ? `${resolved} (#${id})` : `#${id}`;
    }
    if (field === 'ParentID' && entityType === 'category') {
      const id = Math.trunc(safeNumeric(raw));
      if (id <= 0) return 'Top-level (0)';
      const resolved = categoryNameMap.get(id) ?? (meta?.parentName ? String(meta.parentName) : '');
      return resolved ? `${resolved} (#${id})` : `#${id}`;
    }
    if (field === 'PayeeCategoryTags') {
      const str = String(raw ?? '').trim();
      if (!str) return '(none)';
      return str
        .split(',')
        .map((part) => {
          const cid = Math.trunc(safeNumeric(part));
          return categoryNameMap.get(cid) ?? `#${cid}`;
        })
        .join(', ');
    }
    if (field === 'Amount') {
      return formatPKRWhole(safeNumeric(raw));
    }
    if (field === 'AmountInDollar') {
      return formatUSDWhole(safeNumeric(raw));
    }
    if (field === 'TransDate' || field === 'ExhDate') {
      return formatDateAlpha(String(raw ?? '')) || String(raw ?? '');
    }
    if (field === 'Note2') {
      const summary = getNote2PlainTextSummary(String(raw ?? ''));
      return summary || '(empty)';
    }
    const str = String(raw ?? '').trim();
    return str || '(empty)';
  };

  const handleExportHistoryEntriesCsv = (rowsToExport: RecordHistoryEntry[], filePrefix: string) => {
    downloadCsv(
      `${filePrefix}-${getTodayISO()}.csv`,
      [
        'HistoryID',
        'ActionType',
        'EntityType',
        'RecordID',
        'SummaryLabel',
        'ChangedFields',
        'ActionSource',
        'BatchID',
        'CreatedAt',
        'RestoredAt',
        'PreviousRowJson',
        'NewRowJson',
      ],
      rowsToExport.map((e) => [
        e.HistoryID,
        e.ActionType,
        e.EntityType,
        e.RecordID,
        e.SummaryLabel,
        e.ChangedFields.join(', '),
        e.ActionSource,
        e.BatchID,
        e.CreatedAt,
        e.RestoredAt ?? '',
        e.PreviousRowJson,
        e.NewRowJson ?? '',
      ])
    );
  };

  const handleExportHistorySummaryCsv = () => {
    downloadCsv(
      `section-t1-trash-history-summary-${getTodayISO()}.csv`,
      ['Metric', 'Count', 'Details'],
      [
        ['Deleted Records (Active in Trash)', stats.deletedActive, `${stats.deletedTotal} total delete events`],
        ['Updated Records (Revertible)', stats.updatedActive, `${stats.updatedTotal} total update events`],
        ['Restored Entries', stats.restoredCount, 'Previously restored or reverted'],
        [
          'Total Tracked History Entries',
          entries.length,
          `${stats.txCount} tx · ${stats.payeeCount} payees · ${stats.catCount} cats · ${stats.rateCount} rates`,
        ],
      ]
    );
  };

  return (
    <div className="space-y-5">
      {/* Section T1: Summary KPIs */}
      <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
        <SectionLabel
          code="Section T1"
          title="Deleted Records (Trash) & Update History"
          onExportCsv={handleExportHistorySummaryCsv}
          isOpen={sectionT1Open}
          onToggleOpen={toggleSectionT1Open}
          collapsedSummary={`${entries.length} history entries`}
          onExpandAll={() => broadcastSectionsOpen(true, ['Section T1', 'Section T2', 'Section T3'])}
          onCollapseAll={() => broadcastSectionsOpen(false, ['Section T2', 'Section T3'])}
        />
        {sectionT1Open && (
        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Deleted Records (Trash)</span>
              <Trash2 className="h-4 w-4 text-rose-600" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {stats.deletedActive}
            </div>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              In trash · {stats.deletedTotal} total delete events
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Updated Records Log</span>
              <History className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {stats.updatedActive}
            </div>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              Revertible edits · {stats.updatedTotal} total update events
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Restored Entries</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-emerald-700 tabular-nums">
              {stats.restoredCount}
            </div>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              Previously restored or reverted
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Tracked Tables</span>
              <Layers className="h-4 w-4 text-teal-700" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {entries.length}
            </div>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {stats.txCount} tx · {stats.payeeCount} payees · {stats.catCount} cats ·{' '}
              {stats.rateCount} rates
            </p>
          </div>
        </div>
        )}
      </section>

      {/* Section T2: Filters & Log Actions */}
      <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
        <SectionLabel
          code="Section T2"
          title="Filter, Batch Restore & Log Cleanup"
          onExportCsv={() =>
            handleExportHistoryEntriesCsv(filteredEntries, 'section-t2-filtered-history')
          }
          exportDisabled={filteredEntries.length === 0}
          isOpen={sectionT2Open}
          onToggleOpen={toggleSectionT2Open}
        />
        {sectionT2Open && (
        <div className="space-y-3 px-4 py-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Action Type Tabs */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: `All Activity (${entries.length})` },
                  { id: 'delete', label: `Trash / Deleted (${stats.deletedTotal})` },
                  { id: 'update', label: `Updated Records (${stats.updatedTotal})` },
                ] as Array<{ id: ActionFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActionFilter(tab.id)}
                  className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    actionFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Search & Cleanup Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[230px] flex-1 sm:flex-initial">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search #, payee, category, note..."
                  className="min-h-[36px] w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
              </div>

              {stats.restoredCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmDialog({
                      open: true,
                      title: 'Clear Restored Log Entries?',
                      message: `Permanently remove ${stats.restoredCount} already-restored log entry(s) from tblRecordHistory? Active ledger records are unaffected.`,
                      confirmLabel: `Clear ${stats.restoredCount} Restored`,
                      variant: 'warning',
                      onConfirm: () => {
                        onClearRestored();
                        setSelectedIds(new Set());
                        setConfirmDialog((prev) => ({ ...prev, open: false }));
                      },
                    })
                  }
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Eraser className="h-3.5 w-3.5 text-slate-500" />
                  <span>Clear Restored ({stats.restoredCount})</span>
                </button>
              )}

              {entries.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const targetType = actionFilter === 'all' ? undefined : actionFilter;
                    const count =
                      targetType === 'delete'
                        ? stats.deletedTotal
                        : targetType === 'update'
                          ? stats.updatedTotal
                          : entries.length;
                    const label =
                      targetType === 'delete'
                        ? 'Empty Deleted Trash'
                        : targetType === 'update'
                          ? 'Clear Updated Records Log'
                          : 'Clear All Trash & Update History';
                    setConfirmDialog({
                      open: true,
                      title: `${label}?`,
                      message: `This permanently deletes ${count} history snapshot(s) from tblRecordHistory and prunes any orphaned attachments. These snapshots cannot be recovered afterward.`,
                      confirmLabel: `${label} (${count})`,
                      variant: 'danger',
                      onConfirm: () => {
                        onClearAllHistory(targetType);
                        setSelectedIds(new Set());
                        setConfirmDialog((prev) => ({ ...prev, open: false }));
                      },
                    });
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>
                    {actionFilter === 'delete'
                      ? 'Empty Trash'
                      : actionFilter === 'update'
                        ? 'Clear Update Log'
                        : 'Clear All History'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Secondary Filter Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    { id: 'all', label: 'All Types' },
                    { id: 'transaction', label: 'Transactions' },
                    { id: 'payee', label: 'Payees' },
                    { id: 'category', label: 'Categories' },
                    { id: 'exchange_rate', label: 'FX Rates' },
                  ] as Array<{ id: EntityFilter; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setEntityFilter(item.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      entityFilter === item.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    { id: 'active', label: 'Not Yet Restored' },
                    { id: 'all', label: 'Show All' },
                    { id: 'restored', label: 'Restored Only' },
                  ] as Array<{ id: StatusFilter; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStatusFilter(item.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      statusFilter === item.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {batchFilter && (
                <button
                  type="button"
                  onClick={() => setBatchFilter('')}
                  className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                >
                  <span>Batch: {batchFilter}</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </div>

            {selectedVisibleIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-600 tabular-nums">
                  {selectedVisibleIds.length} selected
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onRestoreBatch(selectedVisibleIds);
                    setSelectedIds(new Set());
                  }}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
                >
                  <ArchiveRestore className="h-3.5 w-3.5" />
                  <span>Restore Selected ({selectedVisibleIds.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmDialog({
                      open: true,
                      title: 'Purge Selected Log Entries?',
                      message: `Permanently delete ${selectedVisibleIds.length} selected history snapshot(s) from Trash/History?`,
                      confirmLabel: `Purge ${selectedVisibleIds.length}`,
                      variant: 'danger',
                      onConfirm: () => {
                        onPurgeEntries(selectedVisibleIds);
                        setSelectedIds(new Set());
                        setConfirmDialog((prev) => ({ ...prev, open: false }));
                      },
                    })
                  }
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Purge Selected</span>
                </button>
              </div>
            )}
          </div>
        </div>
        )}
      </section>

      {/* Section T3: History Entries */}
      <section className="rounded-xl border-2 border-slate-800 bg-white shadow-xs">
        <SectionLabel
          code="Section T3"
          title={`Record Snapshots (${filteredEntries.length} shown)`}
          onExportCsv={() =>
            handleExportHistoryEntriesCsv(filteredEntries, 'section-t3-record-snapshots')
          }
          exportDisabled={filteredEntries.length === 0}
          isOpen={sectionT3Open}
          onToggleOpen={toggleSectionT3Open}
          collapsedSummary={`${filteredEntries.length} snapshots`}
        />
        {sectionT3Open && (
        <>

        {filteredEntries.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <History className="mx-auto h-9 w-9 text-slate-300" />
            <h3 className="mt-3 text-sm font-semibold text-slate-800">
              {entries.length === 0
                ? 'No deleted or updated records logged yet'
                : 'No history entries match your current filters'}
            </h3>
            <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
              {entries.length === 0
                ? 'Going forward, every deletion or edit to transactions, payees, categories, and exchange rates is automatically saved here with full restore support.'
                : 'Try switching to "Show All" or clearing your search/type filters.'}
            </p>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Select all {filteredEntries.length} shown</span>
              </label>
              <span className="tabular-nums text-slate-500">
                Newest changes first · Saved inside SQLite (.db)
              </span>
            </div>

            <div className="divide-y divide-slate-200">
              {filteredEntries.map((entry) => {
                const prevObj = safeParseJson(entry.PreviousRowJson);
                const newObj = safeParseJson(entry.NewRowJson);
                const batchSize = entry.BatchID ? (stats.batchCounts.get(entry.BatchID) ?? 1) : 1;
                const isSelected = selectedIds.has(entry.HistoryID);

                return (
                  <div
                    key={entry.HistoryID}
                    className={`flex flex-col gap-3 px-4 py-3.5 transition-colors lg:flex-row lg:items-start lg:justify-between ${
                      isSelected ? 'bg-teal-50/40' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(entry.HistoryID)}
                        aria-label={`Select history entry #${entry.HistoryID}`}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />

                      <div className="min-w-0 flex-1 space-y-2">
                        {/* Top Metadata Row */}
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 font-semibold ${
                              entry.ActionType === 'delete'
                                ? 'border border-rose-200 bg-rose-50 text-rose-700'
                                : 'border border-amber-200 bg-amber-50 text-amber-800'
                            }`}
                          >
                            {entry.ActionType === 'delete' ? 'Deleted' : 'Updated'}
                          </span>

                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono font-medium text-slate-800">
                            {ENTITY_LABELS[entry.EntityType]} #{entry.RecordID}
                          </span>

                          {entry.ActionSource && (
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-600">
                              {entry.ActionSource}
                            </span>
                          )}

                          {entry.BatchID && batchSize > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setBatchFilter((prev) =>
                                  prev === entry.BatchID ? '' : entry.BatchID
                                )
                              }
                              title="Filter to all records modified in this batch"
                              className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 hover:bg-indigo-100"
                            >
                              Batch ({batchSize})
                            </button>
                          )}

                          {entry.RestoredAt && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Restored {formatDateTime(entry.RestoredAt)}</span>
                            </span>
                          )}

                          <span className="inline-flex items-center gap-1 text-slate-400 ml-auto">
                            <Clock className="h-3 w-3" />
                            <span>{formatDateTime(entry.CreatedAt)}</span>
                          </span>
                        </div>

                        {/* Summary Line */}
                        <div className="text-sm font-medium text-slate-900 break-words">
                          {entry.SummaryLabel}
                        </div>

                        {/* Snapshot Details */}
                        {entry.ActionType === 'delete' && prevObj && (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                            {entry.EntityType === 'transaction' && (
                              <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                                <div>
                                  <span className="text-slate-500">Date:</span>{' '}
                                  <span className="font-medium">
                                    {formatFieldValue('transaction', 'TransDate', prevObj)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Payee:</span>{' '}
                                  <span className="font-medium">
                                    {formatFieldValue('transaction', 'PayeeName', prevObj)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Category:</span>{' '}
                                  <span className="font-medium">
                                    {formatFieldValue('transaction', 'Category', prevObj)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">PKR:</span>{' '}
                                  <span className="font-mono font-medium">
                                    {formatFieldValue('transaction', 'Amount', prevObj)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">USD:</span>{' '}
                                  <span className="font-mono font-medium">
                                    {formatFieldValue('transaction', 'AmountInDollar', prevObj)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Note 1:</span>{' '}
                                  <span>{formatFieldValue('transaction', 'Note1', prevObj)}</span>
                                </div>
                                {String(prevObj.Note2 ?? '').trim() !== '' && (
                                  <div className="sm:col-span-2 lg:col-span-3">
                                    <span className="text-slate-500">Note 2:</span>{' '}
                                    <span>{formatFieldValue('transaction', 'Note2', prevObj)}</span>
                                  </div>
                                )}
                              </div>
                            )}

                            {entry.EntityType === 'payee' && (
                              <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                                <div>
                                  <span className="text-slate-500">Name:</span>{' '}
                                  <span className="font-medium">{String(prevObj.PayeeName ?? '')}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Type:</span>{' '}
                                  <span>{String(prevObj.Type ?? '') || '(empty)'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Default Category:</span>{' '}
                                  <span>{formatFieldValue('payee', 'PayeeCategory', prevObj)}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">SubPayee 1:</span>{' '}
                                  <span>{String(prevObj.SubPayee1 ?? '') || '(empty)'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">SubPayee 2:</span>{' '}
                                  <span>{String(prevObj.SubPayee2 ?? '') || '(empty)'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Tags:</span>{' '}
                                  <span>{formatFieldValue('payee', 'PayeeCategoryTags', prevObj)}</span>
                                </div>
                              </div>
                            )}

                            {entry.EntityType === 'category' && (
                              <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                                <div>
                                  <span className="text-slate-500">Name:</span>{' '}
                                  <span className="font-medium">
                                    {String(prevObj.CategoryName ?? '')}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Parent:</span>{' '}
                                  <span>{formatFieldValue('category', 'ParentID', prevObj)}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Flow Type:</span>{' '}
                                  <span>{String(prevObj.FlowType ?? 'unassigned')}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">SubCategory 1:</span>{' '}
                                  <span>{String(prevObj.SubCategory1 ?? '') || '(empty)'}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">SubCategory 2:</span>{' '}
                                  <span>{String(prevObj.SubCategory2 ?? '') || '(empty)'}</span>
                                </div>
                              </div>
                            )}

                            {entry.EntityType === 'exchange_rate' && (
                              <div className="flex flex-wrap gap-4">
                                <div>
                                  <span className="text-slate-500">Date:</span>{' '}
                                  <span className="font-medium">
                                    {formatFieldValue('exchange_rate', 'ExhDate', prevObj)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Rate:</span>{' '}
                                  <span className="font-mono font-medium">
                                    ${safeNumeric(prevObj.Dollar) || 1} = Rs{' '}
                                    {safeNumeric(prevObj.Rupees).toFixed(2)}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {entry.ActionType === 'update' && entry.ChangedFields.length > 0 && (
                          <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                            {entry.ChangedFields.map((field) => (
                              <div
                                key={field}
                                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                              >
                                <span className="font-semibold text-slate-600 min-w-[110px]">
                                  {FIELD_LABELS[field] ?? field}:
                                </span>
                                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-rose-800 line-through decoration-rose-400">
                                  {formatFieldValue(entry.EntityType, field, prevObj)}
                                </span>
                                <span className="text-slate-400" aria-hidden="true">
                                  →
                                </span>
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">
                                  {formatFieldValue(entry.EntityType, field, newObj)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Row Actions */}
                    <div className="flex shrink-0 items-center gap-1.5 self-end lg:self-start">
                      {entry.BatchID && batchSize > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const batchIds = entries
                              .filter((item) => item.BatchID === entry.BatchID)
                              .map((item) => item.HistoryID);
                            onRestoreBatch(batchIds);
                          }}
                          title={`Restore all ${batchSize} records in this batch`}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 whitespace-nowrap"
                        >
                          <ArchiveRestore className="h-3.5 w-3.5" />
                          <span>Batch ({batchSize})</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onRestoreEntry(entry.HistoryID)}
                        className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                          entry.RestoredAt
                            ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            : 'bg-teal-700 text-white hover:bg-teal-800'
                        }`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>
                          {entry.RestoredAt
                            ? 'Re-apply'
                            : entry.ActionType === 'delete'
                              ? 'Restore'
                              : 'Revert'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDialog({
                            open: true,
                            title: 'Permanently Delete History Snapshot?',
                            message: `Remove this snapshot (${ENTITY_LABELS[entry.EntityType]} #${entry.RecordID}) from tblRecordHistory?`,
                            confirmLabel: 'Delete Snapshot',
                            variant: 'danger',
                            onConfirm: () => {
                              onPurgeEntries([entry.HistoryID]);
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                next.delete(entry.HistoryID);
                                return next;
                              });
                              setConfirmDialog((prev) => ({ ...prev, open: false }));
                            },
                          })
                        }
                        title="Permanently remove this history entry"
                        className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        </>
        )}
      </section>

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
