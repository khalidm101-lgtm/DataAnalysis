import { useCallback, useEffect, useState } from 'react';
import { isCarBusinessAppMode } from '../services/appLockAuth';

const SECTION_EVENT = 'meridian:sections-set-all';

function getSectionStorageKey(): string {
  return isCarBusinessAppMode() ? 'meridian_car_section_open_v1' : 'meridian_section_open_v1';
}

interface SectionsBatchDetail {
  open: boolean;
  keys?: string[];
}

function readStoredMap(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getSectionStorageKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredMap(map: Record<string, boolean>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getSectionStorageKey(), JSON.stringify(map));
  } catch {
    // Ignore quota / privacy mode errors
  }
}

export function broadcastSectionsOpen(open: boolean, keys?: string[]): void {
  if (typeof window === 'undefined') return;
  const current = readStoredMap();
  if (keys && keys.length > 0) {
    for (const k of keys) {
      current[k] = open;
    }
  } else {
    for (const k of Object.keys(current)) {
      current[k] = open;
    }
  }
  writeStoredMap(current);
  window.dispatchEvent(
    new CustomEvent<SectionsBatchDetail>(SECTION_EVENT, {
      detail: { open, keys },
    })
  );
}

export function useSectionCollapse(
  sectionKey: string,
  defaultOpen = true
): readonly [boolean, () => void, (next: boolean) => void] {
  const [isOpen, setIsOpenState] = useState<boolean>(() => {
    const stored = readStoredMap();
    return typeof stored[sectionKey] === 'boolean' ? stored[sectionKey] : defaultOpen;
  });

  const setIsOpen = useCallback(
    (next: boolean) => {
      setIsOpenState(next);
      const current = readStoredMap();
      current[sectionKey] = next;
      writeStoredMap(current);
    },
    [sectionKey]
  );

  const toggleOpen = useCallback(() => {
    setIsOpenState((prev) => {
      const next = !prev;
      const current = readStoredMap();
      current[sectionKey] = next;
      writeStoredMap(current);
      return next;
    });
  }, [sectionKey]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<SectionsBatchDetail>).detail;
      if (!detail) return;
      if (!detail.keys || detail.keys.includes(sectionKey)) {
        setIsOpenState(detail.open);
      }
    };
    window.addEventListener(SECTION_EVENT, handler);
    return () => window.removeEventListener(SECTION_EVENT, handler);
  }, [sectionKey]);

  return [isOpen, toggleOpen, setIsOpen] as const;
}
