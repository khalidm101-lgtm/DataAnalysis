import { useEffect, useMemo, useState } from 'react';
import { Copy, X } from 'lucide-react';
import type {
  CategoryRow,
  EnrichedTransaction,
  ExchangeRateRow,
  PayeeRow,
  TransactionRow,
} from '../types/ledger';
import type { CategoryInput, PayeeInput, TransactionInput } from '../db/sqliteEngine';
import { formatDateAlpha, formatPKRWhole, formatUSDWhole } from '../utils/formatters';
import { TransactionForm } from './TransactionForm';

interface DuplicateTransactionModalProps {
  sourceRecord: TransactionRow | null;
  transactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  exchangeRates: ExchangeRateRow[];
  onSaveDuplicate: (
    input: TransactionInput
  ) => void | { recNo?: number } | Promise<void | { recNo?: number }>;
  onSaveRepeatBatch?: (
    inputs: TransactionInput[]
  ) => void | { count?: number } | Promise<void | { count?: number }>;
  onClose: () => void;
  onCreatePayee: (input: PayeeInput) => number;
  onUpdatePayee: (payeeId: number, input: PayeeInput) => void;
  onCreateCategory: (input: CategoryInput) => number;
  onUpdateCategory: (categoryId: number, input: CategoryInput) => void;
}

export function DuplicateTransactionModal({
  sourceRecord,
  transactions,
  payees,
  categories,
  exchangeRates,
  onSaveDuplicate,
  onSaveRepeatBatch,
  onClose,
  onCreatePayee,
  onUpdatePayee,
  onCreateCategory,
  onUpdateCategory,
}: DuplicateTransactionModalProps) {
  const [selectedRecord, setSelectedRecord] = useState<TransactionRow | null>(sourceRecord);
  const [selectedSourceKey, setSelectedSourceKey] = useState<string>('initial');

  useEffect(() => {
    setSelectedRecord(sourceRecord);
    if (!sourceRecord) {
      setSelectedSourceKey('initial');
    } else if (sourceRecord.RecNo === 0) {
      setSelectedSourceKey('draft');
    } else {
      setSelectedSourceKey(String(sourceRecord.RecNo));
    }
  }, [sourceRecord]);

  useEffect(() => {
    if (!sourceRecord) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sourceRecord, onClose]);

  const orderedCandidateTransactions = useMemo(() => {
    const sorted = [...transactions].sort((a, b) => {
      if (a.TransDate !== b.TransDate) return b.TransDate.localeCompare(a.TransDate);
      return b.RecNo - a.RecNo;
    });
    if (!sourceRecord || sourceRecord.PayeeName <= 0) {
      return sorted.slice(0, 80);
    }
    const samePayee = sorted.filter((t) => t.PayeeName === sourceRecord.PayeeName);
    const others = sorted.filter((t) => t.PayeeName !== sourceRecord.PayeeName);
    return [...samePayee, ...others].slice(0, 80);
  }, [transactions, sourceRecord]);

  if (!sourceRecord || !selectedRecord) return null;

  const sourcePayeeName =
    payees.find((p) => p.PayeeID === sourceRecord.PayeeName)?.PayeeName ?? 'Selected Payee';

  const handleSourceSelectChange = (key: string) => {
    setSelectedSourceKey(key);
    if (key === 'draft') {
      setSelectedRecord(sourceRecord);
      return;
    }
    const recNo = Number(key);
    const match = transactions.find((t) => t.RecNo === recNo);
    if (match) {
      setSelectedRecord(match);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center overflow-y-auto bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-tx-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-8 w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3
              id="duplicate-tx-modal-title"
              className="flex items-center gap-2 text-base font-semibold text-slate-900"
            >
              <Copy className="h-4 w-4 text-teal-700" />
              <span>Copy / Duplicate Record</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Review or edit any details below and save as a new transaction in tblData20252026.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close duplicate modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Source Record Switcher */}
        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50/80 p-3">
          <label
            htmlFor="duplicate-source-picker"
            className="block text-xs font-bold tracking-wide text-teal-800"
          >
            Record to Copy / Duplicate
          </label>
          <select
            id="duplicate-source-picker"
            value={selectedSourceKey}
            onChange={(e) => handleSourceSelectChange(e.target.value)}
            className="mt-1.5 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
          >
            {sourceRecord.RecNo === 0 && (
              <option value="draft">
                Quick-Add Form Draft · {formatDateAlpha(sourceRecord.TransDate)} · {sourcePayeeName} ·{' '}
                {formatPKRWhole(sourceRecord.Amount)} / {formatUSDWhole(sourceRecord.AmountInDollar)}
              </option>
            )}
            {orderedCandidateTransactions.map((tx) => {
              const amountLabel = `${formatPKRWhole(tx.Amount)} / ${formatUSDWhole(tx.AmountInDollar)}`;
              const noteSnippet = tx.Note1 ? ` · ${tx.Note1.slice(0, 32)}` : '';
              return (
                <option key={tx.RecNo} value={String(tx.RecNo)}>
                  #{tx.RecNo} · {formatDateAlpha(tx.TransDate)} · {tx.resolvedPayeeName} · {amountLabel}
                  {noteSnippet}
                </option>
              );
            })}
          </select>
        </div>

        <TransactionForm
          mode="duplicate"
          editingTransaction={selectedRecord}
          transactions={transactions}
          payees={payees}
          categories={categories}
          exchangeRates={exchangeRates}
          onSubmit={async (input) => {
            const res = await onSaveDuplicate(input);
            onClose();
            return res;
          }}
          onBulkSubmit={
            onSaveRepeatBatch
              ? async (inputs) => {
                  const res = await onSaveRepeatBatch(inputs);
                  onClose();
                  return res;
                }
              : undefined
          }
          onDuplicateRequest={(draft) => {
            setSelectedSourceKey('draft');
            setSelectedRecord({ ...draft, RecNo: 0 });
          }}
          onCancel={onClose}
          onCreatePayee={onCreatePayee}
          onUpdatePayee={onUpdatePayee}
          onCreateCategory={onCreateCategory}
          onUpdateCategory={onUpdateCategory}
        />
      </div>
    </div>
  );
}
