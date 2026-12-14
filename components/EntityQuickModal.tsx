import { useState, useEffect, useMemo } from 'react';
import { X } from 'lucide-react';
import type { CategoryFlowType, CategoryRow, PayeeRow } from '../types/ledger';
import type { CategoryInput, PayeeInput } from '../db/sqliteEngine';
import {
  hasNumberPlateInPayeeName,
  isCoreCarBusinessCategoryName,
} from '../utils/vehicleUtils';

interface EntityQuickModalProps {
  open: boolean;
  entityType: 'payee' | 'category';
  mode: 'create' | 'edit';
  initialName?: string;
  editingPayee?: PayeeRow | null;
  editingCategory?: CategoryRow | null;
  categories?: CategoryRow[];
  onClose: () => void;
  onSavePayee: (input: PayeeInput, existingId?: number) => void;
  onSaveCategory: (input: CategoryInput, existingId?: number) => void;
}

export function EntityQuickModal({
  open,
  entityType,
  mode,
  initialName = '',
  editingPayee,
  editingCategory,
  categories = [],
  onClose,
  onSavePayee,
  onSaveCategory,
}: EntityQuickModalProps) {
  const [name, setName] = useState('');
  const [payeeCategory, setPayeeCategory] = useState<number>(0);
  const [taggedCategoryIds, setTaggedCategoryIds] = useState<number[]>([]);
  const [payeeType, setPayeeType] = useState('Expense');
  const [sub1, setSub1] = useState('');
  const [sub2, setSub2] = useState('');
  const [parentId, setParentId] = useState<number>(0);
  const [flowType, setFlowType] = useState<CategoryFlowType>('expense');
  const [error, setError] = useState('');

  const carCategories = useMemo(
    () => categories.filter((c) => isCoreCarBusinessCategoryName(c.CategoryName)),
    [categories]
  );

  useEffect(() => {
    if (!open) return;
    setError('');
    if (entityType === 'payee') {
      if (mode === 'edit' && editingPayee) {
        setName(editingPayee.PayeeName);
        setPayeeCategory(editingPayee.PayeeCategory);
        setTaggedCategoryIds(editingPayee.PayeeCategoryTags ?? []);
        setPayeeType(editingPayee.Type || 'Expense');
        setSub1(editingPayee.SubPayee1);
        setSub2(editingPayee.SubPayee2);
      } else {
        const hasPlate = hasNumberPlateInPayeeName(initialName);
        setName(initialName);
        if (hasPlate && carCategories.length > 0) {
          const carInc = carCategories.find(
            (c) => c.CategoryName.trim().toLowerCase() === 'car income'
          );
          setPayeeCategory(carInc?.CategoryID ?? carCategories[0].CategoryID);
          setTaggedCategoryIds(carCategories.map((c) => c.CategoryID));
          setPayeeType('Vehicle');
        } else {
          setPayeeCategory(categories[0]?.CategoryID ?? 0);
          setTaggedCategoryIds([]);
          setPayeeType('Expense');
        }
        setSub1('');
        setSub2('');
      }
    } else {
      if (mode === 'edit' && editingCategory) {
        setName(editingCategory.CategoryName);
        setSub1(editingCategory.SubCategory1);
        setSub2(editingCategory.SubCategory2);
        setParentId(editingCategory.ParentID);
        setFlowType(editingCategory.FlowType ?? 'expense');
      } else {
        setName(initialName);
        setSub1('Living');
        setSub2('');
        setParentId(0);
        setFlowType('expense');
      }
    }
  }, [open, entityType, mode, initialName, editingPayee, editingCategory, categories, carCategories]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError(`${entityType === 'payee' ? 'Payee' : 'Category'} name is required.`);
      return;
    }

    if (entityType === 'payee') {
      onSavePayee(
        {
          PayeeName: name.trim(),
          PayeeCategory: payeeCategory,
          PayeeCategoryTags: taggedCategoryIds,
          Type: payeeType,
          SubPayee1: sub1,
          SubPayee2: sub2,
        },
        mode === 'edit' && editingPayee ? editingPayee.PayeeID : undefined
      );
    } else {
      if (flowType === 'unassigned') {
        setError('Please select an explicit Flow Type (Income, Expense, Investment / Asset, or Loan / Transfer).');
        return;
      }
      onSaveCategory(
        {
          CategoryName: name.trim(),
          SubCategory1: sub1,
          SubCategory2: sub2,
          ParentID: parentId,
          FlowType: flowType,
        },
        mode === 'edit' && editingCategory ? editingCategory.CategoryID : undefined
      );
    }
    onClose();
  };

  const title =
    entityType === 'payee'
      ? mode === 'edit'
        ? 'Edit Payee'
        : 'Add New Payee'
      : mode === 'edit'
        ? 'Edit Category'
        : 'Add New Category';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="entity-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 id="entity-modal-title" className="text-base font-semibold text-slate-900">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              {entityType === 'payee' ? 'Payee Name' : 'Category Name'} *
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={entityType === 'payee' ? 'e.g. Al-Fatah Superstore' : 'e.g. Groceries & Dining'}
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
            />
          </div>

          {entityType === 'payee' ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Type</label>
                  <select
                    value={payeeType}
                    onChange={(e) => setPayeeType(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  >
                    <option value="Expense">Expense</option>
                    <option value="Income">Income</option>
                    <option value="Investment">Investment</option>
                    <option value="Vehicle">Vehicle</option>
                    <option value="Charity">Charity</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Default Category</label>
                  <select
                    value={payeeCategory}
                    onChange={(e) => setPayeeCategory(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  >
                    <option value={0}>None</option>
                    {categories.map((c) => (
                      <option key={c.CategoryID} value={c.CategoryID}>
                        {c.CategoryName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Sub-Payee 1</label>
                  <input
                    type="text"
                    value={sub1}
                    onChange={(e) => setSub1(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Sub-Payee 2</label>
                  <input
                    type="text"
                    value={sub2}
                    onChange={(e) => setSub2(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  />
                </div>
              </div>

              {carCategories.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      Tagged Car Business Categories
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setTaggedCategoryIds((prev) =>
                          Array.from(new Set([...prev, ...carCategories.map((c) => c.CategoryID)]))
                        )
                      }
                      className="text-[11px] font-semibold text-teal-700 hover:underline"
                    >
                      Tag All 3
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {carCategories.map((c) => {
                      const checked = taggedCategoryIds.includes(c.CategoryID);
                      return (
                        <label
                          key={c.CategoryID}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                            checked
                              ? 'border-teal-700 bg-teal-50 text-teal-900'
                              : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setTaggedCategoryIds((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, c.CategoryID]))
                                  : prev.filter((id) => id !== c.CategoryID)
                              );
                            }}
                            className="h-3.5 w-3.5 accent-teal-700"
                          />
                          <span>{c.CategoryName}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Sub-Category 1 (Group)</label>
                  <input
                    type="text"
                    value={sub1}
                    onChange={(e) => setSub1(e.target.value)}
                    placeholder="e.g. Income, Living, Philanthropy"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Sub-Category 2</label>
                  <input
                    type="text"
                    value={sub2}
                    onChange={(e) => setSub2(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Flow Type *</label>
                  <select
                    value={flowType}
                    onChange={(e) => setFlowType(e.target.value as CategoryFlowType)}
                    className={`mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700 ${
                      flowType === 'unassigned'
                        ? 'border-amber-400 text-amber-800'
                        : 'border-slate-200 text-slate-900'
                    }`}
                  >
                    {flowType === 'unassigned' && (
                      <option value="unassigned" disabled>
                        Select Flow Type...
                      </option>
                    )}
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                    <option value="investment">Investment / Asset</option>
                    <option value="loan">Loan / Transfer</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Parent Category ID</label>
                  <select
                    value={parentId}
                    onChange={(e) => {
                      const nextPid = Number(e.target.value);
                      setParentId(nextPid);
                      if (nextPid > 0) {
                        const parentCat = categories.find((c) => c.CategoryID === nextPid);
                        if (parentCat) {
                          if (parentCat.FlowType !== 'unassigned') {
                            setFlowType(parentCat.FlowType);
                          }
                          if (mode === 'create' && (!sub1.trim() || sub1 === 'Living')) {
                            setSub1(parentCat.CategoryName);
                          }
                        }
                      }
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  >
                    <option value={0}>0 (Top-level)</option>
                    {categories
                      .filter((c) => !editingCategory || c.CategoryID !== editingCategory.CategoryID)
                      .map((c) => (
                        <option key={c.CategoryID} value={c.CategoryID}>
                          {c.CategoryName} (#{c.CategoryID})
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            </>
          )}

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              {mode === 'edit' ? 'Save Changes' : 'Create & Select'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
