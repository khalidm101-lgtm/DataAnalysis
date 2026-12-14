import { useState, useRef, useEffect, useMemo } from 'react';
import { Check, ChevronDown, Pencil, Plus, Search } from 'lucide-react';

export interface SelectOption {
  id: number;
  label: string;
  secondary?: string;
}

interface SearchableEntitySelectProps {
  label: string;
  placeholder: string;
  options: SelectOption[];
  selectedId: number;
  onChange: (id: number) => void;
  onAddNew: (prefillQuery: string) => void;
  onEditSelected: (id: number) => void;
  addNewLabel: string;
  searchLabelOnly?: boolean;
}

export function SearchableEntitySelect({
  label,
  placeholder,
  options,
  selectedId,
  onChange,
  onAddNew,
  onEditSelected,
  addNewLabel,
  searchLabelOnly = false,
}: SearchableEntitySelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.id === selectedId) ?? null,
    [options, selectedId]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (!searchLabelOnly && Boolean(opt.secondary && opt.secondary.toLowerCase().includes(q)))
    );
  }, [options, query, searchLabelOnly]);

  useEffect(() => {
    if (open) {
      setTimeout(() => searchInputRef.current?.focus(), 10);
    } else {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-bold tracking-wide text-teal-800">{label}</label>
        {selectedOption && (
          <button
            type="button"
            onClick={() => onEditSelected(selectedOption.id)}
            title={`Rename or edit "${selectedOption.label}"`}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <Pencil className="h-3 w-3" />
            <span>Edit</span>
          </button>
        )}
      </div>

      <div className="mt-1.5 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-[15px] text-slate-950 transition-colors hover:border-slate-300 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
        >
          <span
            className={`truncate ${
              selectedOption ? 'font-medium text-slate-950' : 'text-sm font-normal text-slate-400'
            }`}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>

        {selectedOption && (
          <button
            type="button"
            onClick={() => onEditSelected(selectedOption.id)}
            aria-label={`Edit selected ${label}`}
            title={`Edit "${selectedOption.label}"`}
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-teal-700 hover:bg-teal-50 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <Pencil className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 z-40 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
          <div className="border-b border-slate-100 p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${label.toLowerCase()}...`}
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const q = query.trim();
              setOpen(false);
              onAddNew(q);
            }}
            className="flex w-full items-center gap-2 border-b border-slate-100 bg-teal-50/60 px-3 py-2.5 text-left text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100/70"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {query.trim() ? `${addNewLabel}: "${query.trim()}"` : addNewLabel}
            </span>
          </button>

          <ul className="max-h-56 overflow-y-auto py-1" role="listbox">
            {filteredOptions.length === 0 ? (
              <li className="px-3 py-3 text-center text-xs text-slate-500">
                No matching {label.toLowerCase()} found.
              </li>
            ) : (
              filteredOptions.map((opt) => {
                const isSelected = opt.id === selectedId;
                return (
                  <li key={opt.id}>
                    <div
                      className={`flex items-center justify-between px-3 py-2 text-sm transition-colors ${
                        isSelected ? 'bg-teal-50/80 text-teal-900 font-medium' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onChange(opt.id);
                          setOpen(false);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <Check
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isSelected ? 'text-teal-700 opacity-100' : 'opacity-0'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{opt.label}</div>
                          {opt.secondary && (
                            <div className="truncate text-[11px] text-slate-400">{opt.secondary}</div>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(false);
                          onEditSelected(opt.id);
                        }}
                        title={`Edit "${opt.label}"`}
                        className="ml-2 rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
