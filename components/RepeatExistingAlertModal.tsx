import { AlertTriangle, X } from 'lucide-react';
import type {
  RepeatExistingCheckResult,
  RepeatExistingMatch,
} from '../utils/recurringSchedule';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole } from '../utils/formatters';

function formatMatchBadgeLabel(match: RepeatExistingMatch): string {
  if (!match.isDateRangeOverlap) return 'Payee + Amount';
  if (match.dayOffset === 0) return 'Same Date';
  if (match.dayOffset !== null) {
    const abs = Math.abs(match.dayOffset);
    const dir = match.dayOffset < 0 ? 'earlier' : 'later';
    return match.matchedScheduledDate
      ? `${abs}d ${dir} (vs ${formatDateAlpha(match.matchedScheduledDate)})`
      : `${abs}d ${dir}`;
  }
  return 'Within Range';
}

interface RepeatExistingAlertBannerProps {
  payeeName: string;
  amountRs: number;
  amountUsd: number;
  checkResult: RepeatExistingCheckResult;
}

export function RepeatExistingAlertBanner({
  payeeName,
  amountRs,
  amountUsd,
  checkResult,
}: RepeatExistingAlertBannerProps) {
  const { toleranceDays, allMatches, dateRangeMatches, otherDateMatches } = checkResult;
  if (allMatches.length === 0) return null;

  const amountLabel = `${formatPKRWhole(amountRs)} / ${formatUSDWhole(amountUsd)}`;
  const hasRangeOverlap = dateRangeMatches.length > 0;

  return (
    <div
      role="status"
      className={`mt-3 rounded-lg border px-3 py-2.5 text-xs ${
        hasRangeOverlap
          ? 'border-red-300 bg-red-50/90 text-red-900'
          : 'border-amber-300 bg-amber-50/90 text-amber-950'
      }`}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle
          className={`mt-0.5 h-4 w-4 shrink-0 ${
            hasRangeOverlap ? 'text-red-600' : 'text-amber-600'
          }`}
        />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">
            {hasRangeOverlap
              ? `Existing Record Alert: ${dateRangeMatches.length} record${
                  dateRangeMatches.length === 1 ? '' : 's'
                } match "${payeeName}" (${amountLabel}) within ±${toleranceDays} days${
                  otherDateMatches.length > 0
                    ? ` + ${otherDateMatches.length} outside range`
                    : ''
                }`
              : `Existing Record Alert: ${otherDateMatches.length} existing record${
                  otherDateMatches.length === 1 ? '' : 's'
                } found for "${payeeName}" (${amountLabel}) outside ±${toleranceDays}-day window`}
          </div>

          <div className="mt-1.5 space-y-1">
            {allMatches.slice(0, 5).map((match) => {
              const { tx, categoryName, isDateRangeOverlap } = match;
              return (
                <div
                  key={tx.RecNo}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded border border-black/10 bg-white/80 px-2.5 py-1 text-[11px] text-slate-800"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono font-semibold text-slate-600 tabular-nums">
                      #{tx.RecNo}
                    </span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatDateAlpha(tx.TransDate)}
                    </span>
                    <span className="text-slate-600">{categoryName}</span>
                    {tx.Note1 && (
                      <span className="max-w-[200px] truncate text-slate-500">· {tx.Note1}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {isDateRangeOverlap && (
                      <span className="font-semibold text-red-700">
                        {formatMatchBadgeLabel(match)}
                      </span>
                    )}
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatPKRWhole(tx.Amount)} · {formatUSDWhole(tx.AmountInDollar)}
                    </span>
                  </div>
                </div>
              );
            })}
            {allMatches.length > 5 && (
              <div className="pt-0.5 text-[11px] font-medium opacity-80">
                +{allMatches.length - 5} more matching record{allMatches.length - 5 === 1 ? '' : 's'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface RepeatExistingAlertModalProps {
  open: boolean;
  payeeName: string;
  amountRs: number;
  amountUsd: number;
  plannedCount: number;
  checkResult: RepeatExistingCheckResult | null;
  submitting?: boolean;
  onCreateAllAnyway: () => void;
  onSkipOverlapsAndCreate?: () => void;
  onCancel: () => void;
}

export function RepeatExistingAlertModal({
  open,
  payeeName,
  amountRs,
  amountUsd,
  plannedCount,
  checkResult,
  submitting = false,
  onCreateAllAnyway,
  onSkipOverlapsAndCreate,
  onCancel,
}: RepeatExistingAlertModalProps) {
  if (!open || !checkResult || checkResult.allMatches.length === 0) return null;

  const { toleranceDays, allMatches, dateRangeMatches, nonOverlappingDates } = checkResult;
  const amountLabel = `${formatPKRWhole(amountRs)} / ${formatUSDWhole(amountUsd)}`;
  const hasRangeOverlap = dateRangeMatches.length > 0;
  const skippedDateCount = plannedCount - nonOverlappingDates.length;
  const canSkipOverlaps =
    hasRangeOverlap && nonOverlappingDates.length > 0 && Boolean(onSkipOverlapsAndCreate);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="repeat-existing-alert-title"
    >
      <div className="my-8 w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                hasRangeOverlap ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'
              }`}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h3
                id="repeat-existing-alert-title"
                className="text-base font-semibold text-slate-900"
              >
                {hasRangeOverlap
                  ? `Existing Records Within ±${toleranceDays} Days (${dateRangeMatches.length} Match${
                      dateRangeMatches.length === 1 ? '' : 'es'
                    })`
                  : `Existing Records Found for Payee & Amount (${allMatches.length})`}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Found {allMatches.length} existing record{allMatches.length === 1 ? '' : 's'} for{' '}
                <span className="font-semibold text-slate-900">{payeeName}</span> with amount{' '}
                <span className="font-mono font-semibold text-slate-900">{amountLabel}</span>.
                {hasRangeOverlap
                  ? ` ${skippedDateCount} of your ${plannedCount} scheduled date(s) fall within ±${toleranceDays} days of an existing record.`
                  : ` Review existing records below before creating ${plannedCount} new repeat record${plannedCount === 1 ? '' : 's'}.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
            aria-label="Close alert"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 max-h-64 overflow-y-auto rounded-lg border border-slate-200">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 border-b border-slate-300 bg-slate-50 text-slate-700">
              <tr>
                <th className="py-2 pl-3 pr-2 font-semibold">Rec</th>
                <th className="px-2 py-2 font-semibold">Date</th>
                <th className="px-2 py-2 font-semibold">Category</th>
                <th className="px-2 py-2 font-semibold">Note</th>
                <th className="px-2 py-2 text-right font-semibold">PKR</th>
                <th className="px-2 py-2 text-right font-semibold">USD</th>
                <th className="py-2 pl-2 pr-3 text-right font-semibold">Match</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {allMatches.map((match) => {
                const { tx, categoryName, isDateRangeOverlap } = match;
                return (
                  <tr
                    key={tx.RecNo}
                    className={isDateRangeOverlap ? 'bg-red-50/50' : 'hover:bg-slate-50/70'}
                  >
                    <td className="py-2 pl-3 pr-2 font-mono text-slate-600 tabular-nums">
                      #{tx.RecNo}
                    </td>
                    <td className="px-2 py-2 font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatDateAlpha(tx.TransDate)}
                    </td>
                    <td className="px-2 py-2 text-slate-700">{categoryName}</td>
                    <td className="max-w-[140px] truncate px-2 py-2 text-slate-500">
                      {tx.Note1 || '—'}
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatPKRWhole(tx.Amount)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-medium text-slate-700 tabular-nums whitespace-nowrap">
                      {formatUSDWhole(tx.AmountInDollar)}
                    </td>
                    <td className="py-2 pl-2 pr-3 text-right whitespace-nowrap">
                      <span
                        className={`text-[11px] font-semibold ${
                          isDateRangeOverlap ? 'text-red-700' : 'text-amber-700'
                        }`}
                      >
                        {formatMatchBadgeLabel(match)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>

          {canSkipOverlaps && onSkipOverlapsAndCreate && (
            <button
              type="button"
              onClick={onSkipOverlapsAndCreate}
              disabled={submitting}
              className="min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-50"
            >
              Skip {skippedDateCount} Overlapping &amp; Create {nonOverlappingDates.length}
            </button>
          )}

          <button
            type="button"
            onClick={onCreateAllAnyway}
            disabled={submitting}
            className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50 ${
              hasRangeOverlap
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            Create All {plannedCount} Anyway
          </button>
        </div>
      </div>
    </div>
  );
}
