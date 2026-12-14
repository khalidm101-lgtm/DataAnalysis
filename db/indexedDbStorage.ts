import type { DbMetadata } from '../types/ledger';

export type LedgerWorkspaceKey = 'main' | 'car_business';

const DB_NAMES: Record<LedgerWorkspaceKey, string> = {
  main: 'meridian_sqlite_ledger_v1',
  car_business: 'meridian_car_business_sqlite_v1',
};
const DB_VERSION = 1;
const STORE_NAME = 'sqlite_store';
const DATA_KEY = 'active_db_bytes';
const META_KEY = 'active_db_meta';

function openIDB(workspace: LedgerWorkspaceKey = 'main'): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAMES[workspace], DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveDatabaseToStorage(
  bytes: Uint8Array,
  meta: DbMetadata,
  workspace: LedgerWorkspaceKey = 'main'
): Promise<void> {
  try {
    const db = await openIDB(workspace);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(bytes, DATA_KEY);
      store.put(meta, META_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
    });
    db.close();
  } catch {
    try {
      localStorage.setItem(`meridian_ledger_meta_fallback_${workspace}`, JSON.stringify(meta));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export async function loadDatabaseFromStorage(
  workspace: LedgerWorkspaceKey = 'main'
): Promise<{
  bytes: Uint8Array;
  meta: DbMetadata;
} | null> {
  try {
    const db = await openIDB(workspace);
    const result = await new Promise<{ bytes: Uint8Array | null; meta: DbMetadata | null }>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const bytesReq = store.get(DATA_KEY);
        const metaReq = store.get(META_KEY);

        let bytesVal: Uint8Array | null = null;
        let metaVal: DbMetadata | null = null;

        bytesReq.onsuccess = () => {
          const res = bytesReq.result;
          if (res instanceof Uint8Array) {
            bytesVal = res;
          } else if (res instanceof ArrayBuffer) {
            bytesVal = new Uint8Array(res);
          } else if (Array.isArray(res)) {
            bytesVal = new Uint8Array(res);
          }
        };
        metaReq.onsuccess = () => {
          metaVal = (metaReq.result as DbMetadata) ?? null;
        };

        tx.oncomplete = () => resolve({ bytes: bytesVal, meta: metaVal });
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB read failed'));
      }
    );
    db.close();

    if (result.bytes && result.bytes.byteLength > 0 && result.meta) {
      return { bytes: result.bytes, meta: result.meta };
    }
    return null;
  } catch {
    return null;
  }
}

export async function clearDatabaseStorage(
  workspace: LedgerWorkspaceKey = 'main'
): Promise<void> {
  try {
    const db = await openIDB(workspace);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(DATA_KEY);
      store.delete(META_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clear failed'));
    });
    db.close();
  } catch {
    // Ignore
  }
}
