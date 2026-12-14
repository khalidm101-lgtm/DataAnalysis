import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react';
import { useItemSize } from '../hooks/useLayoutPreferences';

interface ResizeHandlesOverlayProps {
  itemKey: string;
  targetRef: { current: HTMLElement | null };
  allowWidth?: boolean;
  allowHeight?: boolean;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  disabled?: boolean;
  subtle?: boolean;
  label?: string;
}

export function ResizeHandlesOverlay({
  itemKey,
  targetRef,
  allowWidth = true,
  allowHeight = true,
  minWidth = 140,
  maxWidth = 1400,
  minHeight = 72,
  maxHeight = 1400,
  disabled = false,
  subtle = false,
  label = 'item',
}: ResizeHandlesOverlayProps) {
  const { setSize, resetSize } = useItemSize(itemKey);
  const [activeEdge, setActiveEdge] = useState<'right' | 'bottom' | 'corner' | null>(null);
  const dragRef = useRef<{
    edge: 'right' | 'bottom' | 'corner';
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);

  if (disabled || (!allowWidth && !allowHeight)) return null;

  const startResize = (edge: 'right' | 'bottom' | 'corner') => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = targetRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      edge,
      startX: e.clientX,
      startY: e.clientY,
      startW: rect.width,
      startH: rect.height,
    };
    setActiveEdge(edge);

    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor =
      edge === 'right' ? 'ew-resize' : edge === 'bottom' ? 'ns-resize' : 'nwse-resize';

    const onPointerMove = (moveEvent: PointerEvent) => {
      const st = dragRef.current;
      if (!st) return;
      const dx = moveEvent.clientX - st.startX;
      const dy = moveEvent.clientY - st.startY;
      setSize((prev) => {
        const next = { ...prev };
        if (allowWidth && (st.edge === 'right' || st.edge === 'corner')) {
          next.width = Math.max(minWidth, Math.min(maxWidth, Math.round(st.startW + dx)));
        }
        if (allowHeight && (st.edge === 'bottom' || st.edge === 'corner')) {
          next.height = Math.max(minHeight, Math.min(maxHeight, Math.round(st.startH + dy)));
        }
        return next;
      });
    };

    const onPointerUp = () => {
      dragRef.current = null;
      setActiveEdge(null);
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  return (
    <>
      {allowWidth && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${label} width`}
          title={`Drag to resize ${label} width (double-click to reset)`}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            resetSize('width');
          }}
          onPointerDown={startResize('right')}
          className={`group/rh absolute right-0 top-2 bottom-2 z-20 w-2 cursor-ew-resize select-none transition-opacity ${
            subtle ? 'opacity-0 group-hover:opacity-100 group-hover/card:opacity-100' : 'opacity-70 hover:opacity-100'
          }`}
        >
          <span
            className={`absolute right-0.5 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full transition-colors ${
              activeEdge === 'right'
                ? 'bg-teal-600'
                : 'bg-slate-300/80 group-hover/rh:bg-teal-600'
            }`}
          />
        </div>
      )}

      {allowHeight && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={`Resize ${label} height`}
          title={`Drag to resize ${label} height (double-click to reset)`}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            resetSize('height');
          }}
          onPointerDown={startResize('bottom')}
          className={`group/bh absolute bottom-0 left-3 right-3 z-20 h-2 cursor-ns-resize select-none transition-opacity ${
            subtle ? 'opacity-0 group-hover:opacity-100 group-hover/card:opacity-100' : 'opacity-70 hover:opacity-100'
          }`}
        >
          <span
            className={`absolute bottom-0.5 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full transition-colors ${
              activeEdge === 'bottom'
                ? 'bg-teal-600'
                : 'bg-slate-300/80 group-hover/bh:bg-teal-600'
            }`}
          />
        </div>
      )}

      {(allowWidth || allowHeight) && (
        <div
          role="separator"
          aria-label={`Resize ${label}`}
          title={`Drag corner to resize ${label} (double-click to reset)`}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            resetSize();
          }}
          onPointerDown={startResize(allowWidth && allowHeight ? 'corner' : allowWidth ? 'right' : 'bottom')}
          className={`group/ch absolute bottom-0 right-0 z-20 h-3.5 w-3.5 select-none ${
            allowWidth && allowHeight
              ? 'cursor-nwse-resize'
              : allowWidth
                ? 'cursor-ew-resize'
                : 'cursor-ns-resize'
          } ${
            subtle ? 'opacity-0 group-hover:opacity-100 group-hover/card:opacity-100' : 'opacity-75 hover:opacity-100'
          }`}
        >
          <svg
            viewBox="0 0 12 12"
            className={`h-3 w-3 ${
              activeEdge === 'corner'
                ? 'text-teal-700'
                : 'text-slate-400 group-hover/ch:text-teal-700'
            }`}
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M10 3L3 10M10 7L7 10"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}
    </>
  );
}

interface ResizableSectionShellProps {
  itemKey: string;
  label: string;
  isOpen?: boolean;
  className?: string;
  bodyClassName?: string;
  minWidth?: number;
  minHeight?: number;
  isDragged?: boolean;
  isDropTarget?: boolean;
  onDragOver?: (e: DragEvent<HTMLDivElement>) => void;
  onDrop?: (e: DragEvent<HTMLDivElement>) => void;
  children: (ctx: {
    isResized: boolean;
    hasCustomHeight: boolean;
    hasCustomWidth: boolean;
    resetSize: () => void;
    size: { width?: number; height?: number };
  }) => ReactNode;
}

export function ResizableSectionShell({
  itemKey,
  label,
  isOpen = true,
  className = '',
  minWidth = 340,
  minHeight = 140,
  isDragged = false,
  isDropTarget = false,
  onDragOver,
  onDrop,
  children,
}: ResizableSectionShellProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { size, resetSize, isResized } = useItemSize(itemKey);

  const hasCustomWidth = size.width !== undefined;
  const hasCustomHeight = isOpen && size.height !== undefined;

  return (
    <div
      ref={containerRef}
      onDragOver={onDragOver}
      onDrop={onDrop}
      style={{
        width: hasCustomWidth ? `${size.width}px` : undefined,
        maxWidth: '100%',
        height: hasCustomHeight ? `${size.height}px` : undefined,
      }}
      className={`group relative flex flex-col transition-[box-shadow,border-color] ${
        isDragged ? 'opacity-50 ring-2 ring-teal-600 rounded-xl' : ''
      } ${isDropTarget ? 'ring-2 ring-teal-600 rounded-xl' : ''} ${className}`}
    >
      {children({
        isResized,
        hasCustomHeight,
        hasCustomWidth,
        resetSize: () => resetSize(),
        size,
      })}
      <ResizeHandlesOverlay
        itemKey={itemKey}
        targetRef={containerRef}
        allowWidth
        allowHeight={isOpen}
        minWidth={minWidth}
        minHeight={minHeight}
        maxWidth={1600}
        maxHeight={1600}
        label={label}
      />
    </div>
  );
}

export interface ResizableItemRenderCtx {
  isResized: boolean;
  hasCustomWidth: boolean;
  hasCustomHeight: boolean;
  resetSize: () => void;
  size: { width?: number; height?: number };
}

interface ResizableItemFrameProps {
  itemKey: string;
  label: string;
  className?: string;
  style?: CSSProperties;
  allowWidth?: boolean;
  allowHeight?: boolean;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  subtleHandles?: boolean;
  disabled?: boolean;
  draggable?: boolean;
  onDragStart?: (e: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: (e: DragEvent<HTMLDivElement>) => void;
  onDragOver?: (e: DragEvent<HTMLDivElement>) => void;
  onDrop?: (e: DragEvent<HTMLDivElement>) => void;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  role?: string;
  tabIndex?: number;
  title?: string;
  children: ReactNode | ((ctx: ResizableItemRenderCtx) => ReactNode);
}

export function ResizableItemFrame({
  itemKey,
  label,
  className = '',
  style,
  allowWidth = true,
  allowHeight = true,
  minWidth = 140,
  maxWidth = 1400,
  minHeight = 64,
  maxHeight = 1400,
  subtleHandles = true,
  disabled = false,
  draggable,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onClick,
  onKeyDown,
  role,
  tabIndex,
  title,
  children,
}: ResizableItemFrameProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const { size, resetSize, isResized } = useItemSize(itemKey);

  const hasCustomWidth = allowWidth && !disabled && size.width !== undefined;
  const hasCustomHeight = allowHeight && !disabled && size.height !== undefined;

  const ctx: ResizableItemRenderCtx = {
    isResized,
    hasCustomWidth,
    hasCustomHeight,
    resetSize: () => resetSize(),
    size,
  };

  return (
    <div
      ref={frameRef}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onClick={onClick}
      onKeyDown={onKeyDown}
      role={role}
      tabIndex={tabIndex}
      title={title}
      style={{
        ...style,
        width: hasCustomWidth ? `${size.width}px` : style?.width,
        maxWidth: '100%',
        height: hasCustomHeight ? `${size.height}px` : style?.height,
      }}
      className={`relative ${hasCustomHeight ? 'overflow-auto' : ''} ${className}`}
    >
      {typeof children === 'function' ? children(ctx) : children}
      <ResizeHandlesOverlay
        itemKey={itemKey}
        targetRef={frameRef}
        allowWidth={allowWidth}
        allowHeight={allowHeight}
        minWidth={minWidth}
        maxWidth={maxWidth}
        minHeight={minHeight}
        maxHeight={maxHeight}
        disabled={disabled}
        subtle={subtleHandles}
        label={label}
      />
    </div>
  );
}
