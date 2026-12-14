import type { DragEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  GripVertical,
  RotateCcw,
} from 'lucide-react';

export interface SectionLayoutControls {
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onSectionDragStart?: (e: DragEvent<HTMLDivElement>) => void;
  onSectionDragEnd?: () => void;
  onSectionDragOver?: (e: DragEvent<HTMLDivElement>) => void;
  onSectionDrop?: (e: DragEvent<HTMLDivElement>) => void;
  isDragged?: boolean;
  isDropTarget?: boolean;
}

interface SectionLabelProps {
  code: string;
  title: string;
  rightText?: string;
  onExportCsv?: () => void;
  exportLabel?: string;
  exportDisabled?: boolean;
  exportTitle?: string;
  isOpen?: boolean;
  onToggleOpen?: () => void;
  collapsedSummary?: string;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onSectionDragStart?: (e: DragEvent<HTMLDivElement>) => void;
  onSectionDragEnd?: () => void;
  isResized?: boolean;
  onResetSize?: () => void;
  onResetLayout?: () => void;
  resetLayoutLabel?: string;
}

export function SectionLabel({
  code,
  title,
  rightText,
  onExportCsv,
  exportLabel = 'Export CSV',
  exportDisabled = false,
  exportTitle,
  isOpen = true,
  onToggleOpen,
  collapsedSummary,
  onExpandAll,
  onCollapseAll,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onSectionDragStart,
  onSectionDragEnd,
  isResized = false,
  onResetSize,
  onResetLayout,
  resetLayoutLabel = 'Reset Layout',
}: SectionLabelProps) {
  const showBulkActions = Boolean(onExpandAll || onCollapseAll);
  const showMoveControls = Boolean(onMoveUp || onMoveDown);
  const showRightGroup = Boolean(
    rightText ||
      onExportCsv ||
      onToggleOpen ||
      showBulkActions ||
      showMoveControls ||
      (isResized && onResetSize) ||
      onResetLayout ||
      (!isOpen && collapsedSummary)
  );

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 bg-slate-100/90 px-4 py-1.5 ${
        isOpen ? 'rounded-t-[10px] border-b border-slate-300' : 'rounded-[10px]'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {onSectionDragStart && (
          <div
            draggable
            onDragStart={onSectionDragStart}
            onDragEnd={onSectionDragEnd}
            title={`Drag to move ${code}: ${title}`}
            aria-label={`Drag to move ${code}: ${title}`}
            className="inline-flex h-5 w-5 shrink-0 cursor-grab items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-200/80 hover:text-slate-700 active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </div>
        )}
        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wide text-white uppercase">
          {code}
        </span>
        {onToggleOpen ? (
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={isOpen}
            title={isOpen ? `Close ${code}: ${title}` : `Open ${code}: ${title}`}
            className="truncate text-left text-xs font-semibold text-slate-800 hover:text-teal-800 transition-colors"
          >
            {title}
          </button>
        ) : (
          <span className="truncate text-xs font-semibold text-slate-800">{title}</span>
        )}
        {!isOpen && collapsedSummary && (
          <span className="hidden sm:inline truncate text-[11px] text-slate-500 tabular-nums">
            · {collapsedSummary}
          </span>
        )}
      </div>
      {showRightGroup && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {rightText && (
            <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap tabular-nums">
              {rightText}
            </span>
          )}
          {isResized && onResetSize && (
            <button
              type="button"
              onClick={onResetSize}
              title={`Reset ${code} back to auto width & height`}
              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Auto Size</span>
            </button>
          )}
          {onResetLayout && (
            <button
              type="button"
              onClick={onResetLayout}
              title="Reset section order and custom sizes to default"
              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{resetLayoutLabel}</span>
            </button>
          )}
          {showBulkActions && (
            <div className="inline-flex items-center gap-1">
              {onExpandAll && (
                <button
                  type="button"
                  onClick={onExpandAll}
                  title="Open all sections on this view"
                  className="inline-flex items-center rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-teal-700 hover:bg-teal-50 hover:text-teal-800 whitespace-nowrap shrink-0"
                >
                  Open All
                </button>
              )}
              {onCollapseAll && (
                <button
                  type="button"
                  onClick={onCollapseAll}
                  title="Close all sections on this view"
                  className="inline-flex items-center rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-slate-500 hover:bg-slate-200/70 whitespace-nowrap shrink-0"
                >
                  Close All
                </button>
              )}
            </div>
          )}
          {showMoveControls && (
            <div className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-white p-0.5 shrink-0">
              <button
                type="button"
                disabled={!canMoveUp}
                onClick={onMoveUp}
                title={`Move ${code} up`}
                aria-label={`Move ${code} up`}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ArrowUp className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={!canMoveDown}
                onClick={onMoveDown}
                title={`Move ${code} down`}
                aria-label={`Move ${code} down`}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ArrowDown className="h-3 w-3" />
              </button>
            </div>
          )}
          {onExportCsv && (
            <button
              type="button"
              onClick={onExportCsv}
              disabled={exportDisabled}
              title={exportTitle ?? `Export ${title} as CSV`}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 transition-colors hover:border-teal-700 hover:bg-teal-50 hover:text-teal-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3 w-3 text-teal-700" />
              <span>{exportLabel}</span>
            </button>
          )}
          {onToggleOpen && (
            <button
              type="button"
              onClick={onToggleOpen}
              aria-expanded={isOpen}
              title={isOpen ? `Close ${code}` : `Open ${code}`}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isOpen
                  ? 'border-slate-300 bg-white text-slate-700 hover:border-slate-500 hover:bg-slate-200/70'
                  : 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'
              }`}
            >
              <span>{isOpen ? 'Close' : 'Open'}</span>
              {isOpen ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
