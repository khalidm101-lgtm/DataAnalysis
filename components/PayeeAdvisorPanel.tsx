import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  GitMerge,
  Layers,
  Search,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { CategoryRow, EnrichedTransaction, PayeeRow } from '../types/ledger';
import type { PayeeMetadataUpdate } from '../db/sqliteEngine';
import { downloadCsv } from '../utils/csvExport';
import { getTodayISO } from '../utils/formatters';
import {
  analyzePayeesAdvisor,
  type NearDuplicatePayeeGroup,
  type PayeeMetadataSuggestion,
} from '../utils/payeeAdvisor';
import { SectionLabel } from './SectionLabel';
import { useSectionCollapse } from '../hooks/useSectionCollapse';

interface PayeeAdvisorPanelProps {
  transactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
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
  onFilterLedgerByPayee: (payeeId: number) => void;
}

const PAYEE_TYPE_OPTIONS = ['Expense', 'Income', 'Investment', 'Vehicle', 'Charity', 'Other'];

type AdvisorFilterMode = 'needs_attention' | 'missing_type' | 'missing_cat' | 'missing_sub1' | 'all';

interface MergeDraft {
  keepId: number;
  selectedMemberIds: number[];
  payeeName: string;
  type: string;
  categoryId: number;
  subPayee1: string;
  subPayee2: string;
}

interface RowDraft {
  Type: string;
  PayeeCategory: number;
  SubPayee1: string;
  SubPayee2: string;
}

export function PayeeAdvisorPanel({
  transactions,
  payees,
  categories,
  onBulkUpdatePayeesMetadata,
  onMergePayeeCluster,
  onFilterLedgerByPayee,
}: PayeeAdvisorPanelProps) {
  const [sectionOpen, toggleSectionOpen] = useSectionCollapse('Section H7', true);
  const advisor = useMemo(
    () => analyzePayeesAdvisor(transactions, payees, categories),
    [transactions, payees, categories]
  );

  const [subView, setSubView] = useState<'metadata' | 'merges'>(() =>
    advisor.mergeGroups.length > 0 ? 'merges' : 'metadata'
  );
  const [filterMode, setFilterMode] = useState<AdvisorFilterMode>('needs_attention');
  const [search, setSearch] = useState('');
  const [dismissedGroupIds, setDismissedGroupIds] = useState<Record<string, boolean>>({});
  const [mergeDrafts, setMergeDrafts] = useState<Record<string, MergeDraft>>({});
  const [rowDrafts, setRowDrafts] = useState<Record<number, RowDraft>>({});

  const visibleMergeGroups = useMemo(
    () => advisor.mergeGroups.filter((g) => !dismissedGroupIds[g.id]),
    [advisor.mergeGroups, dismissedGroupIds]
  );

  const getMergeDraft = (group: NearDuplicatePayeeGroup): MergeDraft => {
    const existing = mergeDrafts[group.id];
    if (existing) return existing;
    return {
      keepId: group.suggestedKeepId,
      selectedMemberIds: group.members.map((m) => m.payee.PayeeID),
      payeeName: group.suggestedPayeeName,
      type: group.suggestedType,
      categoryId: group.suggestedCategoryId,
      subPayee1: group.suggestedSubPayee1,
      subPayee2: group.suggestedSubPayee2,
    };
  };

  const updateMergeDraft = (group: NearDuplicatePayeeGroup, patch: Partial<MergeDraft>) => {
    setMergeDrafts((prev) => ({
      ...prev,
      [group.id]: { ...getMergeDraft(group), ...patch },
    }));
  };

  const getRowDraft = (row: PayeeMetadataSuggestion): RowDraft => {
    return (
      rowDrafts[row.payee.PayeeID] ?? {
        Type: row.payee.Type || '',
        PayeeCategory: row.payee.PayeeCategory || 0,
        SubPayee1: row.payee.SubPayee1 || '',
        SubPayee2: row.payee.SubPayee2 || '',
      }
    );
  };

  const updateRowDraft = (row: PayeeMetadataSuggestion, patch: Partial<RowDraft>) => {
    setRowDrafts((prev) => ({
      ...prev,
      [row.payee.PayeeID]: { ...getRowDraft(row), ...patch },
    }));
  };

  const filteredMetadataRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return advisor.metadataRows.filter((r) => {
      if (filterMode === 'needs_attention' && !r.needsAttention) return false;
      if (filterMode === 'missing_type' && !r.missingType) return false;
      if (filterMode === 'missing_cat' && !r.missingDefaultCategory) return false;
      if (filterMode === 'missing_sub1' && !r.missingSubPayee1) return false;

      if (q) {
        const hay = `${r.payee.PayeeName} ${r.payee.Type} ${r.payee.SubPayee1} ${r.payee.SubPayee2} ${r.dominantCategoryName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [advisor.metadataRows, filterMode, search]);

  const suggestedBulkUpdates = useMemo(() => {
    const updates: PayeeMetadataUpdate[] = [];
    for (const r of advisor.metadataRows) {
      if (!r.needsAttention) continue;
      const nextType = r.payee.Type.trim() ? r.payee.Type.trim() : r.suggestedType;
      const nextCat =
        r.payee.PayeeCategory > 0 ? r.payee.PayeeCategory : r.suggestedCategoryId;
      const nextSub1 = r.payee.SubPayee1.trim()
        ? r.payee.SubPayee1.trim()
        : r.suggestedSubPayee1;
      const nextSub2 = r.payee.SubPayee2.trim()
        ? r.payee.SubPayee2.trim()
        : r.suggestedSubPayee2;

      const changed =
        nextType !== r.payee.Type.trim() ||
        nextCat !== r.payee.PayeeCategory ||
        nextSub1 !== r.payee.SubPayee1.trim() ||
        nextSub2 !== r.payee.SubPayee2.trim();

      if (changed) {
        updates.push({
          payeeId: r.payee.PayeeID,
          Type: nextType,
          PayeeCategory: nextCat,
          SubPayee1: nextSub1,
          SubPayee2: nextSub2,
        });
      }
    }
    return updates;
  }, [advisor.metadataRows]);

  const modifiedDraftUpdates = useMemo(() => {
    const updates: PayeeMetadataUpdate[] = [];
    for (const r of advisor.metadataRows) {
      const draft = rowDrafts[r.payee.PayeeID];
      if (!draft) continue;
      const changed =
        draft.Type.trim() !== r.payee.Type.trim() ||
        draft.PayeeCategory !== r.payee.PayeeCategory ||
        draft.SubPayee1.trim() !== r.payee.SubPayee1.trim() ||
        draft.SubPayee2.trim() !== r.payee.SubPayee2.trim();
      if (changed) {
        updates.push({
          payeeId: r.payee.PayeeID,
          Type: draft.Type,
          PayeeCategory: draft.PayeeCategory,
          SubPayee1: draft.SubPayee1,
          SubPayee2: draft.SubPayee2,
        });
      }
    }
    return updates;
  }, [advisor.metadataRows, rowDrafts]);

  const handleApplyAllSuggested = () => {
    if (suggestedBulkUpdates.length === 0) return;
    onBulkUpdatePayeesMetadata(
      suggestedBulkUpdates,
      `Applied suggested Type, Default Category, and SubPayee 1/2 to ${suggestedBulkUpdates.length} payee(s).`
    );
    setRowDrafts({});
  };

  const handleSaveModifiedDrafts = () => {
    if (modifiedDraftUpdates.length === 0) return;
    onBulkUpdatePayeesMetadata(
      modifiedDraftUpdates,
      `Updated metadata on ${modifiedDraftUpdates.length} payee(s).`
    );
    setRowDrafts({});
  };

  const handleApplySingleSuggested = (r: PayeeMetadataSuggestion) => {
    const nextType = r.payee.Type.trim() ? r.payee.Type.trim() : r.suggestedType;
    const nextCat = r.payee.PayeeCategory > 0 ? r.payee.PayeeCategory : r.suggestedCategoryId;
    const nextSub1 = r.payee.SubPayee1.trim()
      ? r.payee.SubPayee1.trim()
      : r.suggestedSubPayee1;
    const nextSub2 = r.payee.SubPayee2.trim()
      ? r.payee.SubPayee2.trim()
      : r.suggestedSubPayee2;

    onBulkUpdatePayeesMetadata(
      [
        {
          payeeId: r.payee.PayeeID,
          Type: nextType,
          PayeeCategory: nextCat,
          SubPayee1: nextSub1,
          SubPayee2: nextSub2,
        },
      ],
      `Updated "${r.payee.PayeeName}" metadata.`
    );
    setRowDrafts((prev) => {
      const next = { ...prev };
      delete next[r.payee.PayeeID];
      return next;
    });
  };

  const handleExportPayeeAdvisorCsv = () => {
    const categoryNameMap = new Map(categories.map((c) => [c.CategoryID, c.CategoryName]));
    if (subView === 'merges') {
      const rows: Array<Array<string | number>> = [];
      for (const g of visibleMergeGroups) {
        const draft = getMergeDraft(g);
        rows.push([
          g.id,
          g.reasonLabel,
          g.totalTxCount,
          draft.payeeName,
          draft.type,
          categoryNameMap.get(draft.categoryId) ?? '',
          draft.subPayee1,
          draft.subPayee2,
          g.members.map((m) => `${m.payee.PayeeName} (#${m.payee.PayeeID}, ${m.txCount} tx)`).join(' | '),
        ]);
      }
      downloadCsv(
        `section-h7-payee-merge-clusters-${getTodayISO()}.csv`,
        [
          'ClusterID',
          'MatchReason',
          'TotalEntries',
          'TargetPayeeName',
          'TargetType',
          'TargetCategory',
          'TargetSubPayee1',
          'TargetSubPayee2',
          'MemberPayees',
        ],
        rows
      );
      return;
    }

    downloadCsv(
      `section-h7-payee-advisor-${getTodayISO()}.csv`,
      [
        'PayeeID',
        'PayeeName',
        'Entries',
        'CurrentType',
        'SuggestedType',
        'CurrentDefaultCategory',
        'SuggestedDefaultCategory',
        'DominantTxCategory',
        'CurrentSubPayee1',
        'SuggestedSubPayee1',
        'CurrentSubPayee2',
        'SuggestedSubPayee2',
        'NeedsAttention',
      ],
      filteredMetadataRows.map((r) => [
        r.payee.PayeeID,
        r.payee.PayeeName,
        r.txCount,
        r.payee.Type,
        r.suggestedType,
        categoryNameMap.get(r.payee.PayeeCategory) ?? '',
        categoryNameMap.get(r.suggestedCategoryId) ?? '',
        r.dominantCategoryName,
        r.payee.SubPayee1,
        r.suggestedSubPayee1,
        r.payee.SubPayee2,
        r.suggestedSubPayee2,
        r.needsAttention ? 'Yes' : 'No',
      ])
    );
  };

  return (
    <section
      aria-label="Payee Organization and Consolidation Advisor"
      className="rounded-xl border-2 border-slate-800 bg-white shadow-xs"
    >
      <SectionLabel
        code="Section H7"
        title="Payee Organization Advisor"
        onExportCsv={handleExportPayeeAdvisorCsv}
        exportDisabled={
          subView === 'merges'
            ? visibleMergeGroups.length === 0
            : filteredMetadataRows.length === 0
        }
        isOpen={sectionOpen}
        onToggleOpen={toggleSectionOpen}
        collapsedSummary={`${advisor.counts.totalPayees} payees · ${visibleMergeGroups.length} merge groups`}
      />
      {sectionOpen && (
      <>
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Payee Advisor — Consolidate Names, Type, Default Category &amp; SubPayee 1/2
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            {advisor.counts.totalPayees} payees scanned ·{' '}
            {visibleMergeGroups.length} mergeable cluster{visibleMergeGroups.length === 1 ? '' : 's'} ·{' '}
            {advisor.counts.missingTypeCount} missing Type ·{' '}
            {advisor.counts.missingDefaultCategoryCount} missing Default Category ·{' '}
            {advisor.counts.missingSubPayee1Count} missing SubPayee 1
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSubView('merges')}
              className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                subView === 'merges'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Combine Payees ({visibleMergeGroups.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('metadata')}
              className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                subView === 'metadata'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Type · Category · SubPayee ({advisor.counts.needsAttentionCount})
            </button>
          </div>
        </div>
      </div>

      {/* Sub-view 1: Near-Duplicate & Fragmented Payee Merger */}
      {subView === 'merges' && (
        <div className="p-5 space-y-4">
          {visibleMergeGroups.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                No near-duplicate or shared-prefix payees need combining. Switch to{' '}
                <button
                  type="button"
                  onClick={() => setSubView('metadata')}
                  className="font-semibold underline hover:text-emerald-950"
                >
                  Type · Category · SubPayee
                </button>{' '}
                to organize Payee grouping fields.
              </span>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleMergeGroups.map((group) => {
                const draft = getMergeDraft(group);
                const selectedSet = new Set(draft.selectedMemberIds);
                const removeIds = draft.selectedMemberIds.filter((id) => id !== draft.keepId);
                const canMerge =
                  selectedSet.has(draft.keepId) &&
                  removeIds.length > 0 &&
                  draft.payeeName.trim().length > 0;

                return (
                  <div
                    key={group.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          {group.reasonLabel}
                        </span>
                        <span className="text-xs font-semibold text-slate-900">
                          {group.members.length} payees · {group.totalTxCount} linked transactions
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedGroupIds((prev) => ({ ...prev, [group.id]: true }))
                        }
                        className="text-xs font-medium text-slate-500 hover:text-slate-800"
                      >
                        Keep Separate
                      </button>
                    </div>

                    {/* Member checkboxes & Primary radio */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {group.members.map((m) => {
                        const checked = selectedSet.has(m.payee.PayeeID);
                        const isKeep = draft.keepId === m.payee.PayeeID;
                        return (
                          <div
                            key={m.payee.PayeeID}
                            className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                              isKeep
                                ? 'border-teal-600 bg-teal-50/60'
                                : checked
                                  ? 'border-slate-300 bg-white'
                                  : 'border-slate-200 bg-slate-100/70 opacity-60'
                            }`}
                          >
                            <label className="flex min-w-0 cursor-pointer items-start gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const nextSelected = e.target.checked
                                    ? [...draft.selectedMemberIds, m.payee.PayeeID]
                                    : draft.selectedMemberIds.filter(
                                        (id) => id !== m.payee.PayeeID
                                      );
                                  const nextKeep = nextSelected.includes(draft.keepId)
                                    ? draft.keepId
                                    : (nextSelected[0] ?? draft.keepId);
                                  updateMergeDraft(group, {
                                    selectedMemberIds: nextSelected,
                                    keepId: nextKeep,
                                  });
                                }}
                                className="mt-0.5 h-3.5 w-3.5 accent-teal-700"
                              />
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-slate-900">
                                  {m.payee.PayeeName}
                                </div>
                                <div className="text-[11px] text-slate-500 tabular-nums">
                                  #{m.payee.PayeeID} · {m.txCount} tx
                                  {m.payee.Type ? ` · ${m.payee.Type}` : ''}
                                </div>
                              </div>
                            </label>
                            {checked && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateMergeDraft(group, { keepId: m.payee.PayeeID })
                                }
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  isKeep
                                    ? 'bg-teal-700 text-white'
                                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                }`}
                              >
                                {isKeep ? 'Primary' : 'Set Primary'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Unified Target Fields */}
                    <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2 lg:grid-cols-6">
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600">
                          Unified Payee Name
                        </label>
                        <input
                          type="text"
                          value={draft.payeeName}
                          onChange={(e) => updateMergeDraft(group, { payeeName: e.target.value })}
                          className="mt-1 min-h-[34px] w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Type</label>
                        <select
                          value={draft.type}
                          onChange={(e) => updateMergeDraft(group, { type: e.target.value })}
                          className="mt-1 min-h-[34px] w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                        >
                          {PAYEE_TYPE_OPTIONS.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">
                          Default Category
                        </label>
                        <select
                          value={draft.categoryId}
                          onChange={(e) =>
                            updateMergeDraft(group, { categoryId: Number(e.target.value) })
                          }
                          className="mt-1 min-h-[34px] w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                        >
                          <option value={0}>None</option>
                          {categories.map((c) => (
                            <option key={c.CategoryID} value={c.CategoryID}>
                              {c.CategoryName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">
                          SubPayee 1 (Group)
                        </label>
                        <input
                          type="text"
                          value={draft.subPayee1}
                          onChange={(e) => updateMergeDraft(group, { subPayee1: e.target.value })}
                          placeholder="e.g. Residence, Utility"
                          className="mt-1 min-h-[34px] w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col justify-end">
                        <button
                          type="button"
                          disabled={!canMerge}
                          onClick={() =>
                            onMergePayeeCluster(draft.keepId, removeIds, {
                              PayeeName: draft.payeeName,
                              PayeeCategory: draft.categoryId,
                              Type: draft.type,
                              SubPayee1: draft.subPayee1,
                              SubPayee2: draft.subPayee2,
                            })
                          }
                          className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                        >
                          <GitMerge className="h-3.5 w-3.5" />
                          <span>Merge {removeIds.length} into #{draft.keepId}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sub-view 2: Type, Default Category & SubPayee 1/2 Organizer */}
      {subView === 'metadata' && (
        <div>
          {/* Toolbar */}
          <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  {
                    id: 'needs_attention',
                    label: `Needs Attention (${advisor.counts.needsAttentionCount})`,
                  },
                  {
                    id: 'missing_type',
                    label: `Missing Type (${advisor.counts.missingTypeCount})`,
                  },
                  {
                    id: 'missing_cat',
                    label: `Missing Default Cat (${advisor.counts.missingDefaultCategoryCount})`,
                  },
                  {
                    id: 'missing_sub1',
                    label: `Missing SubPayee 1 (${advisor.counts.missingSubPayee1Count})`,
                  },
                  { id: 'all', label: `All Payees (${advisor.counts.totalPayees})` },
                ] as Array<{ id: AdvisorFilterMode; label: string }>
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFilterMode(chip.id)}
                  className={`min-h-[30px] rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    filterMode === chip.id
                      ? 'border-teal-700 bg-teal-50 text-teal-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter payees..."
                  className="min-h-[34px] w-48 rounded-lg border border-slate-200 bg-white py-1 pl-8 pr-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>

              {modifiedDraftUpdates.length > 0 && (
                <button
                  type="button"
                  onClick={handleSaveModifiedDrafts}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Save Edits ({modifiedDraftUpdates.length})</span>
                </button>
              )}

              {suggestedBulkUpdates.length > 0 && (
                <button
                  type="button"
                  onClick={handleApplyAllSuggested}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Apply All Suggested ({suggestedBulkUpdates.length})</span>
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-50 text-[11px] font-semibold text-slate-700">
                  <th className="py-2.5 pl-5 pr-2">Payee &amp; History</th>
                  <th className="px-2 py-2.5">Type</th>
                  <th className="px-2 py-2.5">Default Category</th>
                  <th className="px-2 py-2.5">SubPayee 1 (Group)</th>
                  <th className="px-2 py-2.5">SubPayee 2 (Tag / ID)</th>
                  <th className="py-2.5 pl-2 pr-5 text-right whitespace-nowrap">Quick Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {filteredMetadataRows.slice(0, 120).map((row) => {
                  const draft = getRowDraft(row);
                  const hasLocalEdits =
                    draft.Type.trim() !== row.payee.Type.trim() ||
                    draft.PayeeCategory !== row.payee.PayeeCategory ||
                    draft.SubPayee1.trim() !== row.payee.SubPayee1.trim() ||
                    draft.SubPayee2.trim() !== row.payee.SubPayee2.trim();

                  return (
                    <tr
                      key={row.payee.PayeeID}
                      className={row.needsAttention ? 'bg-amber-50/25 hover:bg-amber-50/50' : 'hover:bg-slate-50/70'}
                    >
                      <td className="py-2 pl-5 pr-2 max-w-[230px]">
                        <button
                          type="button"
                          onClick={() => onFilterLedgerByPayee(row.payee.PayeeID)}
                          className="inline-flex items-center gap-1 font-semibold text-slate-900 hover:text-teal-700 text-left"
                        >
                          <span className="truncate">{row.payee.PayeeName}</span>
                          <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                        </button>
                        <div className="text-[11px] text-slate-500 truncate tabular-nums">
                          {row.txCount} tx
                          {row.dominantCategoryName
                            ? ` · Top: ${row.dominantCategoryName} (${row.dominantCategoryPct}%)`
                            : ' · No transactions yet'}
                        </div>
                      </td>

                      <td className="px-2 py-2">
                        <select
                          aria-label={`Type for ${row.payee.PayeeName}`}
                          value={draft.Type}
                          onChange={(e) => updateRowDraft(row, { Type: e.target.value })}
                          className={`min-h-[32px] w-28 rounded-md border px-2 py-1 text-xs focus:border-teal-700 focus:outline-none ${
                            !draft.Type.trim()
                              ? 'border-amber-300 bg-amber-50/60 text-amber-900'
                              : 'border-slate-200 bg-white text-slate-800'
                          }`}
                        >
                          <option value="">(None)</option>
                          {PAYEE_TYPE_OPTIONS.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                          {draft.Type && !PAYEE_TYPE_OPTIONS.includes(draft.Type) && (
                            <option value={draft.Type}>{draft.Type}</option>
                          )}
                        </select>
                      </td>

                      <td className="px-2 py-2">
                        <select
                          aria-label={`Default Category for ${row.payee.PayeeName}`}
                          value={draft.PayeeCategory}
                          onChange={(e) =>
                            updateRowDraft(row, { PayeeCategory: Number(e.target.value) })
                          }
                          className={`min-h-[32px] w-44 rounded-md border px-2 py-1 text-xs focus:border-teal-700 focus:outline-none ${
                            draft.PayeeCategory === 0 && row.dominantCategoryId > 0
                              ? 'border-amber-300 bg-amber-50/60 text-amber-900'
                              : 'border-slate-200 bg-white text-slate-800'
                          }`}
                        >
                          <option value={0}>None (0)</option>
                          {categories.map((c) => (
                            <option key={c.CategoryID} value={c.CategoryID}>
                              {c.CategoryName}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="text"
                          aria-label={`SubPayee 1 for ${row.payee.PayeeName}`}
                          value={draft.SubPayee1}
                          onChange={(e) => updateRowDraft(row, { SubPayee1: e.target.value })}
                          placeholder={row.suggestedSubPayee1 || 'Group / Unit'}
                          className="min-h-[32px] w-36 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                        />
                      </td>

                      <td className="px-2 py-2">
                        <input
                          type="text"
                          aria-label={`SubPayee 2 for ${row.payee.PayeeName}`}
                          value={draft.SubPayee2}
                          onChange={(e) => updateRowDraft(row, { SubPayee2: e.target.value })}
                          placeholder={row.suggestedSubPayee2 || 'Tag / ID'}
                          className="min-h-[32px] w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                        />
                      </td>

                      <td className="py-2 pl-2 pr-5 text-right whitespace-nowrap">
                        {hasLocalEdits ? (
                          <button
                            type="button"
                            onClick={() => {
                              onBulkUpdatePayeesMetadata(
                                [
                                  {
                                    payeeId: row.payee.PayeeID,
                                    Type: draft.Type,
                                    PayeeCategory: draft.PayeeCategory,
                                    SubPayee1: draft.SubPayee1,
                                    SubPayee2: draft.SubPayee2,
                                  },
                                ],
                                `Saved metadata for "${row.payee.PayeeName}".`
                              );
                              setRowDrafts((prev) => {
                                const next = { ...prev };
                                delete next[row.payee.PayeeID];
                                return next;
                              });
                            }}
                            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                          >
                            Save
                          </button>
                        ) : row.needsAttention ? (
                          <button
                            type="button"
                            onClick={() => handleApplySingleSuggested(row)}
                            className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            <Wand2 className="h-3 w-3" />
                            <span>Use Suggested</span>
                          </button>
                        ) : (
                          <span className="text-[11px] font-medium text-emerald-700">Organized</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredMetadataRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">
                      No payees match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredMetadataRows.length > 120 && (
            <p className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-500">
              Showing first 120 of {filteredMetadataRows.length} payees. Use the search box or filter chips to narrow down.
            </p>
          )}
        </div>
      )}
      </>
      )}
    </section>
  );
}
