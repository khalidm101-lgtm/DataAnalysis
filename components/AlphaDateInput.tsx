import { useRef } from 'react';
import { Calendar } from 'lucide-react';
import { formatDateAlpha } from '../utils/formatters';

interface AlphaDateInputProps {
  id?: string;
  value: string;
  onChange: (nextIso: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  textClassName?: string;
}

/**
 * Renders a native <input type="date"> visually formatted with an alphabetical month
 * (e.g. "Nov 29, 2026") while retaining full browser date-picker & keyboard support.
 */
export function AlphaDateInput({
  id,
  value,
  onChange,
  min,
  max,
  required,
  ariaLabel,
  placeholder = 'Select date',
  className = 'mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2',
  textClassName = 'font-mono text-[15px] font-medium text-slate-950 tabular-nums',
}: AlphaDateInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const formatted = value ? formatDateAlpha(value, 'short') : '';

  return (
    <div
      className={`relative flex items-center justify-between gap-2 transition-colors focus-within:border-teal-700 focus-within:ring-1 focus-within:ring-teal-700 ${className}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none truncate ${
          formatted ? textClassName : 'text-sm font-normal text-slate-400'
        }`}
      >
        {formatted || placeholder}
      </span>
      <Calendar className="pointer-events-none h-4 w-4 shrink-0 text-slate-400" />
      <input
        ref={inputRef}
        id={id}
        type="date"
        value={value}
        min={min}
        max={max}
        required={required}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
        onClick={() => {
          try {
            inputRef.current?.showPicker?.();
          } catch {
            // Native picker indicator below handles click when showPicker is blocked in iframes
          }
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0"
      />
    </div>
  );
}
