import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Repeat, X } from 'lucide-react';
import type {
  CategoryRow,
  EnrichedTransaction,
  ExchangeRateRow,
  PayeeRow,
  TransactionRow,
} from '../types/ledger';
import type { TransactionInput } from '../db/sqliteEngine';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole } from '../utils/formatters';
import { AlphaDateInput } from './AlphaDateInput';
import {
  addDaysISO,
  addMonthsISO,
  buildRecurringTransactionInputs,
  findExistingRepeatMatches,
  generateRecurringDates,
  MAX_RECURRING_OCCURRENCES,
  type RepeatFrequency,
} from '../utils/recurringSchedule';
import {
  RepeatExistingAlertBanner,
  RepeatExistingAlertModal,
} from './RepeatExistingAlertModal';

interface RepeatTransactionModalProps {
  transaction: EnrichedTransaction | null;
  transactions: TransactionRow[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  exchangeRates: ExchangeRateRow[];
  onConfirm: (inputs: TransactionInput[], sourceTx: EnrichedTransaction) => void | Promise<unknown>;
  onClose: () => void;
}

export function RepeatTransactionModal({
  transaction,
  transactions,
  payees,
  categories,
  exchangeRates,
  onConfirm,
  onClose,
}: RepeatTransactionModalProps) {
  const [frequency, setFrequency] = useState<RepeatFrequency>('monthly');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [alertModalOpen, setAlertModalOpen] = useState(false);

  useEffect(() => {
    if (!transaction) return;
    const nextStart = addMonthsISO(transaction.TransDate, 1);
    const nextEnd = addMonthsISO(nextStart, 2);
    setFrequency('monthly');
    setStartDate(nextStart);
    setEndDate(nextEnd);
    setSubmitting(false);
    setAlertModalOpen(false);
  }, [transaction]);

  const handleFrequencyChange = (nextFreq: RepeatFrequency) => {
    setFrequency(nextFreq);
    if (!transaction) return;
    const nextStart =
      nextFreq === 'weekly'
        ? addDaysISO(transaction.TransDate, 7)
        : addMonthsISO(transaction.TransDate, 1);
    const nextEnd =
      nextFreq === 'weekly' ? addDaysISO(nextStart, 21) : addMonthsISO(nextStart, 2);
    setStartDate(nextStart);
    setEndDate(nextEnd);
  };

  const generatedDates = useMemo(
    () => generateRecurringDates(startDate, endDate, frequency, MAX_RECURRING_OCCURRENCES),
    [startDate, endDate, frequency]
  );

  const existingCheck = useMemo(() => {
    if (!transaction) {
      return {
        toleranceDays: frequency === 'weekly' ? 3 : 10,
        allMatches: [],
        dateRangeMatches: [],
        otherDateMatches: [],
        nonOverlappingDates: [],
      };
    }
    return findExistingRepeatMatches({
      transactions,
      payees,
      categories,
      targetPayeeId: transaction.PayeeName,
      currencyMode: transaction.RsDollar,
      amountRs: transaction.Amount,
      amountUsd: transaction.AmountInDollar,
      scheduledDates: generatedDates,
      frequency,
      excludeRecNo: transaction.RecNo,
    });
  }, [transaction, transactions, payees, categories, generatedDates, frequency]);

  if (!transaction) return null;

  const baseInput: TransactionInput = {
    TransDate: transaction.TransDate,
    PayeeName: transaction.PayeeName,
    Category: transaction.Category,
    RsDollar: transaction.RsDollar,
    Amount: transaction.Amount,
    AmountInDollar: transaction.AmountInDollar,
    Note1: transaction.Note1,
    Note2: transaction.Note2,
  };

  const executeCreateForDates = async (datesToCreate: string[]) => {
    if (datesToCreate.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const inputs = buildRecurringTransactionInputs(
        baseInput,
        datesToCreate,
        exchangeRates,
        [],
        null
      );
      setAlertModalOpen(false);
      await onConfirm(inputs, transaction);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generatedDates.length === 0 || submitting) return;
    if (existingCheck.allMatches.length > 0) {
      setAlertModalOpen(true);
      return;
    }
    await executeCreateForDates(generatedDates);
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[55] flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="repeat-tx-modal-title"
      >
        <div className="my-8 w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3
                id="repeat-tx-modal-title"
                className="flex items-center gap-2 text-base font-semibold text-slate-900"
              >
                <Repeat className="h-4 w-4 text-teal-700" />
                <span>Repeat Selected Record #{transaction.RecNo}</span>
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Create this record every week or every month across your selected time period.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close repeat modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Selected Record Summary */}
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-900">{transaction.resolvedPayeeName}</span>
                <span className="mx-1.5 text-slate-400">·</span>
                <span className="text-slate-600">{transaction.resolvedCategoryName}</span>
              </div>
              <div className="font-mono font-semibold text-slate-900 tabular-nums">
                {transaction.RsDollar === '$'
                  ? `${formatUSDWhole(transaction.AmountInDollar)} (${formatPKRWhole(transaction.Amount)})`
                  : `${formatPKRWhole(transaction.Amount)} (${formatUSDWhole(transaction.AmountInDollar)})`}
              </div>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
              <span>Original Date: {formatDateAlpha(transaction.TransDate)}</span>
              {transaction.Note1 && <span>Note: {transaction.Note1}</span>}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {/* Frequency Toggle */}
            <div>
              <label className="block text-xs font-bold tracking-wide text-teal-800">
                Repeat Frequency
              </label>
              <div className="mt-1.5 inline-flex rounded-lg bg-slate-100 p-1">
                {(
                  [
                    { id: 'weekly', label: 'Every Week' },
                    { id: 'monthly', label: 'Every Month' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleFrequencyChange(opt.id)}
                    className={`min-h-[34px] rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      frequency === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Time Period */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="repeat-modal-from"
                  className="block text-xs font-bold tracking-wide text-teal-800"
                >
                  From Date
                </label>
                <AlphaDateInput
                  id="repeat-modal-from"
                  value={startDate}
                  onChange={setStartDate}
                  required
                  ariaLabel="From Date"
                />
              </div>

              <div>
                <label
                  htmlFor="repeat-modal-to"
                  className="block text-xs font-bold tracking-wide text-teal-800"
                >
                  To Date (End of Period)
                </label>
                <AlphaDateInput
                  id="repeat-modal-to"
                  value={endDate}
                  min={startDate}
                  onChange={setEndDate}
                  required
                  ariaLabel="To Date"
                />
              </div>
            </div>

            {/* Existing Payee + Amount Alert Banner */}
            {existingCheck.allMatches.length > 0 && (
              <RepeatExistingAlertBanner
                payeeName={transaction.resolvedPayeeName}
                amountRs={transaction.Amount}
                amountUsd={transaction.AmountInDollar}
                checkResult={existingCheck}
              />
            )}

            {/* Schedule Preview */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                  <CalendarClock className="h-3.5 w-3.5 text-teal-700" />
                  <span>
                    {generatedDates.length > 0
                      ? `${generatedDates.length} new record${generatedDates.length === 1 ? '' : 's'} will be created`
                      : 'Choose a valid date range (To Date on or after From Date)'}
                  </span>
                </span>
                {generatedDates.length >= MAX_RECURRING_OCCURRENCES && (
                  <span className="text-[11px] font-medium text-amber-700">
                    Max {MAX_RECURRING_OCCURRENCES} per batch
                  </span>
                )}
              </div>

              {generatedDates.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {generatedDates.slice(0, 10).map((d) => (
                    <span
                      key={d}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700 tabular-nums"
                    >
                      {formatDateAlpha(d)}
                    </span>
                  ))}
                  {generatedDates.length > 10 && (
                    <span className="px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
                      +{generatedDates.length - 10} more (through{' '}
                      {formatDateAlpha(generatedDates[generatedDates.length - 1])})
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={generatedDates.length === 0 || submitting}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Repeat className="h-4 w-4" />
                <span>
                  Create {generatedDates.length} Record{generatedDates.length === 1 ? '' : 's'}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>

      <RepeatExistingAlertModal
        open={alertModalOpen}
        payeeName={transaction.resolvedPayeeName}
        amountRs={transaction.Amount}
        amountUsd={transaction.AmountInDollar}
        plannedCount={generatedDates.length}
        checkResult={existingCheck}
        submitting={submitting}
        onCreateAllAnyway={() => void executeCreateForDates(generatedDates)}
        onSkipOverlapsAndCreate={() =>
          void executeCreateForDates(existingCheck.nonOverlappingDates)
        }
        onCancel={() => setAlertModalOpen(false)}
      />
    </>
  );
}

