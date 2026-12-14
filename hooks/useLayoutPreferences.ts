import { useCallback, useEffect, useState } from 'react';
import { isCarBusinessAppMode } from '../services/appLockAuth';

export interface ItemDimensions {
  width?: number;
  height?: number;
}

const SIZES_SYNC_EVENT = 'meridian:item-sizes-changed';

function getSizesStorageKey(): string {
  return isCarBusinessAppMode() ? 'meridian_car_item_sizes_v1' : 'meridian_item_sizes_v1';
}

function readSizesMap(): Record<string, ItemDimensions> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getSizesStorageKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ItemDimensions> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const rec = v as Record<string, unknown>;
        const next: ItemDimensions = {};
        if (typeof rec.width === 'number' && Number.isFinite(rec.width) && rec.width > 0) {
          next.width = Math.round(rec.width);
        }
        if (typeof rec.height === 'number' && Number.isFinite(rec.height) && rec.height > 0) {
          next.height = Math.round(rec.height);
        }
        if (next.width !== undefined || next.height !== undefined) {
          out[k] = next;
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeSizesMap(map: Record<string, ItemDimensions>): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getSizesStorageKey();
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  window.dispatchEvent(new CustomEvent<Record<string, ItemDimensions>>(SIZES_SYNC_EVENT, { detail: map }));
}

export function resetAllSavedItemSizes(): void {
  writeSizesMap({});
}

export function hasAnySavedItemSizes(): boolean {
  return Object.keys(readSizesMap()).length > 0;
}

export function useItemSize(itemKey: string) {
  const [size, setSizeState] = useState<ItemDimensions>(() => readSizesMap()[itemKey] ?? {});

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, ItemDimensions>>).detail;
      if (!detail) return;
      setSizeState(detail[itemKey] ?? {});
    };
    window.addEventListener(SIZES_SYNC_EVENT, handler);
    return () => window.removeEventListener(SIZES_SYNC_EVENT, handler);
  }, [itemKey]);

  const setSize = useCallback(
    (next: ItemDimensions | ((prev: ItemDimensions) => ItemDimensions)) => {
      const map = readSizesMap();
      const prev = map[itemKey] ?? {};
      const resolved = typeof next === 'function' ? next(prev) : next;
      const cleaned: ItemDimensions = {};
      if (typeof resolved.width === 'number' && Number.isFinite(resolved.width) && resolved.width > 0) {
        cleaned.width = Math.round(resolved.width);
      }
      if (typeof resolved.height === 'number' && Number.isFinite(resolved.height) && resolved.height > 0) {
        cleaned.height = Math.round(resolved.height);
      }
      if (cleaned.width === undefined && cleaned.height === undefined) {
        delete map[itemKey];
      } else {
        map[itemKey] = cleaned;
      }
      setSizeState(cleaned);
      writeSizesMap(map);
    },
    [itemKey]
  );

  const resetSize = useCallback(
    (dimension?: 'width' | 'height') => {
      setSize((prev) => {
        if (!dimension) return {};
        return dimension === 'width'
          ? { height: prev.height }
          : { width: prev.width };
      });
    },
    [setSize]
  );

  const isResized = size.width !== undefined || size.height !== undefined;

  return { size, setSize, resetSize, isResized };
}

export function useAllItemSizesCount(): number {
  const [count, setCount] = useState<number>(() => Object.keys(readSizesMap()).length);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, ItemDimensions>>).detail;
      if (detail) {
        setCount(Object.keys(detail).length);
      }
    };
    window.addEventListener(SIZES_SYNC_EVENT, handler);
    return () => window.removeEventListener(SIZES_SYNC_EVENT, handler);
  }, []);

  return count;
}

export function normalizeOrderedIds<T extends string>(
  candidate: unknown,
  defaults: readonly T[]
): T[] {
  const valid = new Set<T>(defaults);
  const out: T[] = [];
  if (Array.isArray(candidate)) {
    for (const item of candidate) {
      if (typeof item === 'string' && valid.has(item as T) && !out.includes(item as T)) {
        out.push(item as T);
      }
    }
  }
  for (const d of defaults) {
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

export function useOrderedIds<T extends string>(
  storageKey: string,
  defaultOrder: readonly T[]
) {
  const [order, setOrder] = useState<T[]>(() => {
    if (typeof window === 'undefined') return [...defaultOrder];
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return [...defaultOrder];
      return normalizeOrderedIds(JSON.parse(raw), defaultOrder);
    } catch {
      return [...defaultOrder];
    }
  });

  const persist = useCallback(
    (next: T[]) => {
      if (typeof window === 'undefined') return;
      try {
        const isDefault =
          next.length === defaultOrder.length &&
          next.every((id, i) => id === defaultOrder[i]);
        if (isDefault) {
          window.localStorage.removeItem(storageKey);
        } else {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        }
      } catch {
        // Ignore storage errors
      }
    },
    [storageKey, defaultOrder]
  );

  const moveByDelta = useCallback(
    (id: T, delta: -1 | 1) => {
      setOrder((prev) => {
        const idx = prev.indexOf(id);
        const targetIdx = idx + delta;
        if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
        const next = [...prev];
        const tmp = next[targetIdx];
        next[targetIdx] = id;
        next[idx] = tmp;
        persist(next);
        return next;
      });
    },
    [persist]
  );

  const moveBefore = useCallback(
    (sourceId: T, targetId: T) => {
      if (sourceId === targetId) return;
      setOrder((prev) => {
        const srcIdx = prev.indexOf(sourceId);
        const tgtIdx = prev.indexOf(targetId);
        if (srcIdx < 0 || tgtIdx < 0) return prev;
        const next = [...prev];
        next.splice(srcIdx, 1);
        const newTgtIdx = next.indexOf(targetId);
        const insertIdx = srcIdx < tgtIdx ? newTgtIdx + 1 : newTgtIdx;
        next.splice(insertIdx, 0, sourceId);
        persist(next);
        return next;
      });
    },
    [persist]
  );

  const resetOrder = useCallback(() => {
    const next = [...defaultOrder];
    setOrder(next);
    persist(next);
  }, [defaultOrder, persist]);

  const isCustomOrder = order.some((id, idx) => id !== defaultOrder[idx]);

  return {
    order,
    setOrder: (next: T[]) => {
      const normalized = normalizeOrderedIds(next, defaultOrder);
      setOrder(normalized);
      persist(normalized);
    },
    moveByDelta,
    moveBefore,
    resetOrder,
    isCustomOrder,
  };
}
