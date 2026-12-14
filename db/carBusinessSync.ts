import type { Database, SqlJsStatic } from 'sql.js';
import type {
  CategoryFlowType,
  CategoryRow,
  CurrencyCode,
  ExchangeRateRow,
  LedgerSnapshot,
  PayeeRow,
  TransactionRow,
} from '../types/ledger';
import {
  normalizeCategoryFlowType,
  normalizeDateToISO,
  resolveExplicitOrCanonicalFlowType,
  round2,
  safeNumeric,
} from '../utils/formatters';
import { hydrateNote2FromMediaMap, parseNote2Raw } from '../utils/note2Media';
import {
  isCarBusinessCategoryName,
  isCarPayeeRecord,
  isPersonalUseVehiclePayee,
  isPersonalUseVehicleText,
  isVehicleCategoryName,
  isVehiclePayee,
} from '../utils/vehicleUtils';
import {
  captureTxSnapshots,
  createHistoryBatchId,
  recordTxUpdate,
} from './recordHistory';
import {
  CAR_SYNC_BASELINE_TABLE,
  CAR_SYNC_META_TABLE,
  bulkUpsertExchangeRates,
  createEmptySchemaTables,
  ensureCarCategoriesAndAutoAssign,
  ensureCarMaintenanceSubcategoriesAndClassify,
  ensureCoreTablesAutoIncrement,
  ensureMediaAssetsTable,
  ensurePayeeCategoryTagsColumn,
  normalizeNote2ForStorage,
  openDatabaseFromBytes,
  parsePayeeCategoryTags,
  queryRows,
  readLedgerSnapshot,
  serializePayeeCategoryTags,
} from './sqliteEngine';

export const CAR_EXTRACT_FORMAT = 'meridian-car-business-extract-v1' as const;

export interface CarSyncMetaSummary {
  edition: string;
  seedCreatedAt: string | null;
  sourceFileName: string | null;
  lastExtractedAt: string | null;
  seededCount: number;
}

export interface CarBusinessChangeItem {
  tx: TransactionRow;
  status: 'new' | 'modified' | 'unchanged';
  payeeName: string;
  categoryName: string;
}

export interface CarBusinessChangeSummary {
  hasBaseline: boolean;
  meta: CarSyncMetaSummary;
  newCount: number;
  modifiedCount: number;
  unchangedCount: number;
  totalCount: number;
  items: CarBusinessChangeItem[];
}

export interface CarExtractTransactionItem {
  sourceRecNo: number;
  changeType: 'new' | 'modified' | 'seeded';
  TransDate: string;
  PayeeName: string;
  PayeeType: string;
  SubPayee1: string;
  SubPayee2: string;
  CategoryName: string;
  SubCategory1: string;
  SubCategory2: string;
  ParentCategoryName: string;
  FlowType: CategoryFlowType;
  RsDollar: CurrencyCode;
  Amount: number;
  AmountInDollar: number;
  Note1: string;
  Note2: string;
}

export interface CarExtractPayeeItem {
  PayeeName: string;
  Type: string;
  SubPayee1: string;
  SubPayee2: string;
  DefaultCategoryName: string;
  TagCategoryNames: string[];
}

export interface CarExtractCategoryItem {
  CategoryName: string;
  SubCategory1: string;
  SubCategory2: string;
  ParentCategoryName: string;
  FlowType: CategoryFlowType;
}

export interface MeridianCarExtractPackage {
  format: typeof CAR_EXTRACT_FORMAT;
  version: 1;
  extractId: string;
  createdAt: string;
  sourceFileName: string;
  mode: 'new_and_modified' | 'all';
  seedCreatedAt: string | null;
  summary: {
    totalCount: number;
    newCount: number;
    modifiedCount: number;
  };
  transactions: CarExtractTransactionItem[];
  payees: CarExtractPayeeItem[];
  categories: CarExtractCategoryItem[];
  exchangeRates: Array<{ ExhDate: string; Dollar: number; Rupees: number }>;
}

export interface CarExtractPreviewRow {
  index: number;
  item: CarExtractTransactionItem;
  action: 'insert' | 'update' | 'skip_duplicate';
  selected: boolean;
  matchedMainRecNo: number | null;
  matchedPayeeId: number | null;
  matchedCategoryId: number | null;
  willCreatePayee: boolean;
  willCreateCategory: boolean;
  reason: string;
}

export interface CarExtractPreviewResult {
  packageMeta: {
    extractId: string;
    createdAt: string;
    sourceFileName: string;
    mode: 'new_and_modified' | 'all';
  };
  rows: CarExtractPreviewRow[];
  counts: {
    total: number;
    insertCount: number;
    updateCount: number;
    duplicateCount: number;
    newPayeesCount: number;
    newCategoriesCount: number;
  };
}

function normKey(value: string | null | undefined): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function ensureCarSyncTables(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS ${CAR_SYNC_META_TABLE} (
      MetaKey TEXT PRIMARY KEY,
      MetaValue TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS ${CAR_SYNC_BASELINE_TABLE} (
      RecNo INTEGER PRIMARY KEY,
      Fingerprint TEXT NOT NULL,
      SeededAt TEXT NOT NULL,
      LastExtractedAt TEXT
    );
  `);
}

function hasTable(db: Database, tableName: string): boolean {
  const rows = queryRows<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type='table' AND LOWER(name) = LOWER(?)`,
    [tableName]
  );
  return rows.length > 0;
}

export function computeCarTxFingerprint(tx: {
  TransDate: string;
  PayeeName: number;
  Category: number;
  RsDollar: string;
  Amount: number;
  AmountInDollar: number;
  Note1: string;
  Note2: string;
}): string {
  return [
    normalizeDateToISO(tx.TransDate),
    Math.trunc(safeNumeric(tx.PayeeName)),
    Math.trunc(safeNumeric(tx.Category)),
    String(tx.RsDollar ?? '').trim() === '$' ? '$' : 'Rs',
    round2(safeNumeric(tx.Amount)).toFixed(2),
    round2(safeNumeric(tx.AmountInDollar)).toFixed(2),
    String(tx.Note1 ?? '').trim(),
    String(tx.Note2 ?? '').trim(),
  ].join('|');
}

function setCarSyncMeta(db: Database, key: string, value: string): void {
  ensureCarSyncTables(db);
  db.run(
    `INSERT INTO ${CAR_SYNC_META_TABLE} (MetaKey, MetaValue)
     VALUES (?, ?)
     ON CONFLICT(MetaKey) DO UPDATE SET MetaValue = excluded.MetaValue`,
    [key, value]
  );
}

export function readCarSyncMeta(db: Database): CarSyncMetaSummary {
  if (!hasTable(db, CAR_SYNC_META_TABLE)) {
    return {
      edition: 'car_business',
      seedCreatedAt: null,
      sourceFileName: null,
      lastExtractedAt: null,
      seededCount: 0,
    };
  }
  const rows = queryRows<{ MetaKey: string; MetaValue: string }>(
    db,
    `SELECT MetaKey, MetaValue FROM ${CAR_SYNC_META_TABLE}`
  );
  const map = new Map<string, string>();
  for (const r of rows) {
    map.set(String(r.MetaKey ?? ''), String(r.MetaValue ?? ''));
  }
  let seededCount = 0;
  if (hasTable(db, CAR_SYNC_BASELINE_TABLE)) {
    const cnt = queryRows<{ cnt: number }>(
      db,
      `SELECT COUNT(*) AS cnt FROM ${CAR_SYNC_BASELINE_TABLE}`
    );
    seededCount = Math.trunc(safeNumeric(cnt[0]?.cnt));
  }
  return {
    edition: map.get('edition') || 'car_business',
    seedCreatedAt: map.get('seedCreatedAt') || null,
    sourceFileName: map.get('sourceFileName') || null,
    lastExtractedAt: map.get('lastExtractedAt') || null,
    seededCount,
  };
}

function isCarBusinessCategory(cat: CategoryRow | undefined): boolean {
  if (!cat) return false;
  return isCarBusinessCategoryName(cat.CategoryName) || isVehicleCategoryName(cat.CategoryName);
}

function isCarBusinessTransactionRow(
  tx: TransactionRow,
  payeeMap: Map<number, PayeeRow>,
  categoryMap: Map<number, CategoryRow>,
  categories: CategoryRow[]
): boolean {
  const payee = payeeMap.get(tx.PayeeName);
  const cat = categoryMap.get(tx.Category);

  if (isPersonalUseVehiclePayee(payee)) return false;
  if (
    !payee &&
    (isPersonalUseVehicleText(tx.Note1) ||
      isPersonalUseVehicleText(parseNote2Raw(tx.Note2).text))
  ) {
    return false;
  }

  if (isCarBusinessCategory(cat)) {
    return true;
  }

  if (payee && (isVehiclePayee(payee) || isCarPayeeRecord(payee, categories))) {
    return true;
  }

  return false;
}

/**
 * Builds a clean, standalone SQLite (.db) byte image containing ONLY:
 * - Car Business categories (plus all canonical car categories & maintenance subcategories)
 * - Car Business transactions (excluding personal-use Camry 2020 and all non-car categories)
 * - Car Business payees (referenced + vehicle payees excluding personal Camry)
 * - Referenced Note 2 media assets
 * - Exchange rates (tblRsDollarExchange)
 * - Baseline sync metadata (tblCarSyncMeta + tblCarSyncBaseline) so new/edited entries can be extracted
 */
export function buildCarBusinessDatabaseBytes(
  SQL: SqlJsStatic,
  sourceDb: Database,
  sourceFileName = 'Meridian_Ledger.db'
): {
  bytes: Uint8Array;
  txCount: number;
  payeeCount: number;
  categoryCount: number;
  exchangeRateCount: number;
} {
  const snap = readLedgerSnapshot(sourceDb);
  const categoryMap = new Map(snap.categories.map((c) => [c.CategoryID, c]));
  const payeeMap = new Map(snap.payees.map((p) => [p.PayeeID, p]));

  // 1. Collect car categories (preserving original CategoryIDs)
  const carCatIds = new Set<number>();
  for (const c of snap.categories) {
    if (isCarBusinessCategory(c)) {
      carCatIds.add(c.CategoryID);
    }
  }
  // Include any parent categories referenced by selected car categories
  let addedParent = true;
  while (addedParent) {
    addedParent = false;
    for (const cid of Array.from(carCatIds)) {
      const cat = categoryMap.get(cid);
      if (cat && cat.ParentID > 0 && categoryMap.has(cat.ParentID) && !carCatIds.has(cat.ParentID)) {
        carCatIds.add(cat.ParentID);
        addedParent = true;
      }
    }
  }

  // 2. Filter Car Business transactions
  const carTransactions = snap.transactions.filter((tx) =>
    isCarBusinessTransactionRow(tx, payeeMap, categoryMap, snap.categories)
  );
  // Ensure categories used by filtered car transactions are also included
  for (const tx of carTransactions) {
    if (tx.Category > 0 && categoryMap.has(tx.Category)) {
      carCatIds.add(tx.Category);
    }
  }

  const referencedPayeeIds = new Set<number>();
  for (const tx of carTransactions) {
    if (tx.PayeeName > 0 && payeeMap.has(tx.PayeeName)) {
      referencedPayeeIds.add(tx.PayeeName);
    }
  }

  // 3. Filter Car Business payees (referenced or car/vehicle payees, never personal Camry)
  const carPayees = snap.payees.filter((p) => {
    if (isPersonalUseVehiclePayee(p)) return false;
    return (
      referencedPayeeIds.has(p.PayeeID) ||
      isVehiclePayee(p) ||
      isCarPayeeRecord(p, snap.categories)
    );
  });

  const carCategories = snap.categories.filter((c) => carCatIds.has(c.CategoryID));

  // Build isolated SQLite database
  const targetDb = new SQL.Database();
  try {
    createEmptySchemaTables(targetDb);
    ensureCoreTablesAutoIncrement(targetDb);
    ensurePayeeCategoryTagsColumn(targetDb);
    ensureMediaAssetsTable(targetDb);
    ensureCarSyncTables(targetDb);

    targetDb.run('BEGIN TRANSACTION');
    try {
      const catStmt = targetDb.prepare(
        `INSERT INTO tblCategory (CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const c of carCategories) {
        const parentId = c.ParentID > 0 && carCatIds.has(c.ParentID) ? c.ParentID : 0;
        const flow = resolveExplicitOrCanonicalFlowType(c.FlowType, {
          CategoryName: c.CategoryName,
          SubCategory1: c.SubCategory1,
        });
        catStmt.run([
          c.CategoryID,
          c.CategoryName,
          c.SubCategory1,
          c.SubCategory2,
          parentId,
          flow,
        ]);
      }
      catStmt.free();

      const payeeStmt = targetDb.prepare(
        `INSERT INTO tblPayees (PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const p of carPayees) {
        const defCat = p.PayeeCategory > 0 && carCatIds.has(p.PayeeCategory) ? p.PayeeCategory : 0;
        const filteredTags = (p.PayeeCategoryTags ?? []).filter((tid) => carCatIds.has(tid));
        payeeStmt.run([
          p.PayeeID,
          p.PayeeName,
          defCat,
          serializePayeeCategoryTags(filteredTags),
          p.Type,
          p.SubPayee1,
          p.SubPayee2,
        ]);
      }
      payeeStmt.free();

      const rateStmt = targetDb.prepare(
        `INSERT INTO tblRsDollarExchange (RecNo, ExhDate, Dollar, Rupees)
         VALUES (?, ?, ?, ?)`
      );
      for (const r of snap.exchangeRates) {
        rateStmt.run([r.RecNo, normalizeDateToISO(r.ExhDate), r.Dollar || 1, r.Rupees]);
      }
      rateStmt.free();

      const txStmt = targetDb.prepare(
        `INSERT INTO tblData20252026 (RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const tx of carTransactions) {
        const normNote2 = normalizeNote2ForStorage(targetDb, tx.Note2 ?? '');
        txStmt.run([
          tx.RecNo,
          normalizeDateToISO(tx.TransDate),
          tx.PayeeName,
          tx.Category,
          tx.RsDollar,
          safeNumeric(tx.Amount),
          safeNumeric(tx.AmountInDollar),
          tx.Note1 ?? '',
          normNote2,
        ]);
      }
      txStmt.free();

      targetDb.run('COMMIT');
    } catch (err) {
      targetDb.run('ROLLBACK');
      throw err;
    }

    // Ensure all canonical car categories & maintenance subcategories exist without mutating existing assignments
    ensureCarCategoriesAndAutoAssign(targetDb, {
      autoAssignIfCreated: false,
      forceAutoAssign: false,
    });
    ensureCarMaintenanceSubcategoriesAndClassify(targetDb, {
      autoClassifyExisting: false,
      onlyIfCreated: false,
    });

    // Write baseline fingerprints from stored rows
    const nowIso = new Date().toISOString();
    const storedTxs = queryRows<Record<string, unknown>>(
      targetDb,
      `SELECT RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2 FROM tblData20252026`
    );

    targetDb.run('BEGIN TRANSACTION');
    try {
      const baseStmt = targetDb.prepare(
        `INSERT INTO ${CAR_SYNC_BASELINE_TABLE} (RecNo, Fingerprint, SeededAt, LastExtractedAt)
         VALUES (?, ?, ?, NULL)`
      );
      for (const r of storedTxs) {
        const recNo = Math.trunc(safeNumeric(r.RecNo));
        const fp = computeCarTxFingerprint({
          TransDate: String(r.TransDate ?? ''),
          PayeeName: Math.trunc(safeNumeric(r.PayeeName)),
          Category: Math.trunc(safeNumeric(r.Category)),
          RsDollar: String(r.RsDollar ?? 'Rs'),
          Amount: safeNumeric(r.Amount),
          AmountInDollar: safeNumeric(r.AmountInDollar),
          Note1: String(r.Note1 ?? ''),
          Note2: String(r.Note2 ?? ''),
        });
        baseStmt.run([recNo, fp, nowIso]);
      }
      baseStmt.free();
      targetDb.run('COMMIT');
    } catch (err) {
      targetDb.run('ROLLBACK');
      throw err;
    }

    setCarSyncMeta(targetDb, 'edition', 'car_business');
    setCarSyncMeta(targetDb, 'seedCreatedAt', nowIso);
    setCarSyncMeta(targetDb, 'sourceFileName', sourceFileName);
    setCarSyncMeta(targetDb, 'lastExtractedAt', '');

    // Validate exported database can be cleanly opened
    const exportedBytes = targetDb.export();
    const finalSnap = readLedgerSnapshot(targetDb);

    // Quick verification round-trip check
    const checkDb = openDatabaseFromBytes(SQL, exportedBytes);
    checkDb.close();

    return {
      bytes: exportedBytes,
      txCount: finalSnap.transactions.length,
      payeeCount: finalSnap.payees.length,
      categoryCount: finalSnap.categories.length,
      exchangeRateCount: finalSnap.exchangeRates.length,
    };
  } finally {
    targetDb.close();
  }
}

export function inspectCarBusinessChanges(db: Database): CarBusinessChangeSummary {
  const snap = readLedgerSnapshot(db);
  const meta = readCarSyncMeta(db);
  const hasBaseline = hasTable(db, CAR_SYNC_BASELINE_TABLE);

  const baselineMap = new Map<number, string>();
  if (hasBaseline) {
    const rows = queryRows<{ RecNo: number; Fingerprint: string }>(
      db,
      `SELECT RecNo, Fingerprint FROM ${CAR_SYNC_BASELINE_TABLE}`
    );
    for (const r of rows) {
      baselineMap.set(Math.trunc(safeNumeric(r.RecNo)), String(r.Fingerprint ?? ''));
    }
  }

  // Compute fingerprints directly from stored raw rows so Note2 refs match baseline consistently
  const rawStoredRows = queryRows<Record<string, unknown>>(
    db,
    `SELECT RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2 FROM tblData20252026`
  );
  const storedFpMap = new Map<number, string>();
  for (const r of rawStoredRows) {
    const recNo = Math.trunc(safeNumeric(r.RecNo));
    storedFpMap.set(
      recNo,
      computeCarTxFingerprint({
        TransDate: String(r.TransDate ?? ''),
        PayeeName: Math.trunc(safeNumeric(r.PayeeName)),
        Category: Math.trunc(safeNumeric(r.Category)),
        RsDollar: String(r.RsDollar ?? 'Rs'),
        Amount: safeNumeric(r.Amount),
        AmountInDollar: safeNumeric(r.AmountInDollar),
        Note1: String(r.Note1 ?? ''),
        Note2: String(r.Note2 ?? ''),
      })
    );
  }

  const payeeMap = new Map(snap.payees.map((p) => [p.PayeeID, p]));
  const catMap = new Map(snap.categories.map((c) => [c.CategoryID, c]));

  let newCount = 0;
  let modifiedCount = 0;
  let unchangedCount = 0;
  const items: CarBusinessChangeItem[] = [];

  for (const tx of snap.transactions) {
    const fp = storedFpMap.get(tx.RecNo) ?? '';
    const baseFp = baselineMap.get(tx.RecNo);
    let status: 'new' | 'modified' | 'unchanged';
    if (!hasBaseline || baseFp === undefined) {
      status = 'new';
      newCount += 1;
    } else if (baseFp !== fp) {
      status = 'modified';
      modifiedCount += 1;
    } else {
      status = 'unchanged';
      unchangedCount += 1;
    }

    items.push({
      tx,
      status,
      payeeName: payeeMap.get(tx.PayeeName)?.PayeeName ?? `Payee #${tx.PayeeName}`,
      categoryName: catMap.get(tx.Category)?.CategoryName ?? `Category #${tx.Category}`,
    });
  }

  return {
    hasBaseline,
    meta,
    newCount,
    modifiedCount,
    unchangedCount,
    totalCount: snap.transactions.length,
    items,
  };
}

export function buildCarBusinessExtractPackage(
  db: Database,
  mode: 'new_and_modified' | 'all',
  sourceFileName: string
): MeridianCarExtractPackage {
  const snap = readLedgerSnapshot(db);
  const changes = inspectCarBusinessChanges(db);
  const payeeMap = new Map(snap.payees.map((p) => [p.PayeeID, p]));
  const catMap = new Map(snap.categories.map((c) => [c.CategoryID, c]));

  const selectedItems =
    mode === 'new_and_modified'
      ? changes.items.filter((item) => item.status === 'new' || item.status === 'modified')
      : changes.items;

  const usedPayeeIds = new Set<number>();
  const usedCatIds = new Set<number>();
  const usedDates = new Set<string>();

  const transactions: CarExtractTransactionItem[] = selectedItems.map((item) => {
    const tx = item.tx;
    const payee = payeeMap.get(tx.PayeeName);
    const cat = catMap.get(tx.Category);
    const parentCat = cat && cat.ParentID > 0 ? catMap.get(cat.ParentID) : undefined;
    if (payee) usedPayeeIds.add(payee.PayeeID);
    if (cat) {
      usedCatIds.add(cat.CategoryID);
      if (parentCat) usedCatIds.add(parentCat.CategoryID);
    }
    usedDates.add(tx.TransDate);

    return {
      sourceRecNo: tx.RecNo,
      changeType: item.status === 'unchanged' ? 'seeded' : item.status,
      TransDate: normalizeDateToISO(tx.TransDate),
      PayeeName: payee?.PayeeName ?? '',
      PayeeType: payee?.Type ?? '',
      SubPayee1: payee?.SubPayee1 ?? '',
      SubPayee2: payee?.SubPayee2 ?? '',
      CategoryName: cat?.CategoryName ?? '',
      SubCategory1: cat?.SubCategory1 ?? '',
      SubCategory2: cat?.SubCategory2 ?? '',
      ParentCategoryName: parentCat?.CategoryName ?? '',
      FlowType: cat?.FlowType ?? 'unassigned',
      RsDollar: tx.RsDollar,
      Amount: safeNumeric(tx.Amount),
      AmountInDollar: safeNumeric(tx.AmountInDollar),
      Note1: tx.Note1 ?? '',
      // Note2 is already hydrated in readLedgerSnapshot so embedded images carry across
      Note2: tx.Note2 ?? '',
    };
  });

  // Include referenced payees (plus any new car payees added without transactions if mode === 'all')
  const payees: CarExtractPayeeItem[] = snap.payees
    .filter((p) => (mode === 'all' ? !isPersonalUseVehiclePayee(p) : usedPayeeIds.has(p.PayeeID)))
    .map((p) => {
      const defCat = catMap.get(p.PayeeCategory);
      const tagNames = (p.PayeeCategoryTags ?? [])
        .map((id) => catMap.get(id)?.CategoryName ?? '')
        .filter(Boolean);
      return {
        PayeeName: p.PayeeName,
        Type: p.Type,
        SubPayee1: p.SubPayee1,
        SubPayee2: p.SubPayee2,
        DefaultCategoryName: defCat?.CategoryName ?? '',
        TagCategoryNames: tagNames,
      };
    });

  const categories: CarExtractCategoryItem[] = snap.categories
    .filter((c) => (mode === 'all' ? isCarBusinessCategory(c) : usedCatIds.has(c.CategoryID)))
    .map((c) => ({
      CategoryName: c.CategoryName,
      SubCategory1: c.SubCategory1,
      SubCategory2: c.SubCategory2,
      ParentCategoryName: c.ParentID > 0 ? (catMap.get(c.ParentID)?.CategoryName ?? '') : '',
      FlowType: c.FlowType,
    }));

  // Include matching exchange rates (up to 60 recent/matching rates)
  const exchangeRates = snap.exchangeRates
    .filter((r) => usedDates.has(r.ExhDate) || snap.exchangeRates.indexOf(r) < 30)
    .slice(0, 120)
    .map((r) => ({
      ExhDate: normalizeDateToISO(r.ExhDate),
      Dollar: r.Dollar || 1,
      Rupees: r.Rupees,
    }));

  const newCount = selectedItems.filter((i) => i.status === 'new').length;
  const modifiedCount = selectedItems.filter((i) => i.status === 'modified').length;

  return {
    format: CAR_EXTRACT_FORMAT,
    version: 1,
    extractId: `car_ext_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    sourceFileName,
    mode,
    seedCreatedAt: changes.meta.seedCreatedAt,
    summary: {
      totalCount: transactions.length,
      newCount,
      modifiedCount,
    },
    transactions,
    payees,
    categories,
    exchangeRates,
  };
}

export function markCarBusinessRecordsExtracted(db: Database, recNos?: number[]): number {
  ensureCarSyncTables(db);
  const nowIso = new Date().toISOString();
  const targetSet = recNos ? new Set(recNos.map((n) => Math.trunc(n)).filter((n) => n > 0)) : null;

  const rawRows = queryRows<Record<string, unknown>>(
    db,
    `SELECT RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2 FROM tblData20252026`
  );

  let updated = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(
      `INSERT INTO ${CAR_SYNC_BASELINE_TABLE} (RecNo, Fingerprint, SeededAt, LastExtractedAt)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(RecNo) DO UPDATE SET
         Fingerprint = excluded.Fingerprint,
         LastExtractedAt = excluded.LastExtractedAt`
    );
    for (const r of rawRows) {
      const recNo = Math.trunc(safeNumeric(r.RecNo));
      if (targetSet && !targetSet.has(recNo)) continue;
      const fp = computeCarTxFingerprint({
        TransDate: String(r.TransDate ?? ''),
        PayeeName: Math.trunc(safeNumeric(r.PayeeName)),
        Category: Math.trunc(safeNumeric(r.Category)),
        RsDollar: String(r.RsDollar ?? 'Rs'),
        Amount: safeNumeric(r.Amount),
        AmountInDollar: safeNumeric(r.AmountInDollar),
        Note1: String(r.Note1 ?? ''),
        Note2: String(r.Note2 ?? ''),
      });
      stmt.run([recNo, fp, nowIso, nowIso]);
      updated += 1;
    }
    stmt.free();
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  setCarSyncMeta(db, 'lastExtractedAt', nowIso);
  return updated;
}

export function isValidCarExtractPackage(candidate: unknown): candidate is MeridianCarExtractPackage {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const obj = candidate as Record<string, unknown>;
  return (
    obj.format === CAR_EXTRACT_FORMAT &&
    obj.version === 1 &&
    Array.isArray(obj.transactions)
  );
}

export async function parseCarExtractFile(
  SQL: SqlJsStatic,
  file: File
): Promise<MeridianCarExtractPackage> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as unknown;
    if (!isValidCarExtractPackage(parsed)) {
      throw new Error(
        'Invalid extract JSON file. Please select a file downloaded using "Extract New Data" from the Car Business Ledger.'
      );
    }
    return parsed;
  }

  // Otherwise try opening as a SQLite (.db / .sqlite) Car Business database
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const tempDb = openDatabaseFromBytes(SQL, bytes);
  try {
    const changes = inspectCarBusinessChanges(tempDb);
    const mode =
      changes.hasBaseline && changes.newCount + changes.modifiedCount > 0
        ? 'new_and_modified'
        : 'all';
    return buildCarBusinessExtractPackage(tempDb, mode, file.name);
  } finally {
    tempDb.close();
  }
}

function txDuplicateSignature(params: {
  transDate: string;
  payeeName: string;
  categoryName: string;
  amountRs: number;
  amountUsd: number;
  note1: string;
}): string {
  return [
    normalizeDateToISO(params.transDate),
    normKey(params.payeeName),
    normKey(params.categoryName),
    Math.round(safeNumeric(params.amountRs)),
    Math.round(safeNumeric(params.amountUsd) * 100),
    normKey(params.note1),
  ].join('|');
}

export function previewCarExtractImport(
  mainSnapshot: LedgerSnapshot,
  pkg: MeridianCarExtractPackage
): CarExtractPreviewResult {
  const payeeByLower = new Map<string, PayeeRow>();
  const payeeById = new Map<number, PayeeRow>();
  for (const p of mainSnapshot.payees) {
    payeeById.set(p.PayeeID, p);
    const key = normKey(p.PayeeName);
    if (key && !payeeByLower.has(key)) payeeByLower.set(key, p);
  }

  const catByLower = new Map<string, CategoryRow>();
  const catById = new Map<number, CategoryRow>();
  for (const c of mainSnapshot.categories) {
    catById.set(c.CategoryID, c);
    const key = normKey(c.CategoryName);
    if (key && !catByLower.has(key)) catByLower.set(key, c);
  }

  const mainTxByRecNo = new Map<number, TransactionRow>();
  const mainSigSet = new Set<string>();
  for (const tx of mainSnapshot.transactions) {
    mainTxByRecNo.set(tx.RecNo, tx);
    const pName = payeeById.get(tx.PayeeName)?.PayeeName ?? '';
    const cName = catById.get(tx.Category)?.CategoryName ?? '';
    mainSigSet.add(
      txDuplicateSignature({
        transDate: tx.TransDate,
        payeeName: pName,
        categoryName: cName,
        amountRs: tx.Amount,
        amountUsd: tx.AmountInDollar,
        note1: tx.Note1,
      })
    );
  }

  const newPayeeKeys = new Set<string>();
  const newCategoryKeys = new Set<string>();

  const rows: CarExtractPreviewRow[] = pkg.transactions.map((item, index) => {
    const pKey = normKey(item.PayeeName);
    const cKey = normKey(item.CategoryName);
    const matchedPayee = pKey ? payeeByLower.get(pKey) : undefined;
    const matchedCat = cKey ? catByLower.get(cKey) : undefined;

    const willCreatePayee = Boolean(pKey) && !matchedPayee;
    const willCreateCategory = Boolean(cKey) && !matchedCat;
    if (willCreatePayee) newPayeeKeys.add(pKey);
    if (willCreateCategory) newCategoryKeys.add(cKey);

    const itemSig = txDuplicateSignature({
      transDate: item.TransDate,
      payeeName: item.PayeeName,
      categoryName: item.CategoryName,
      amountRs: item.Amount,
      amountUsd: item.AmountInDollar,
      note1: item.Note1,
    });

    // For modified entries, check if sourceRecNo exists in Main Ledger as a Car Business row
    if (item.changeType === 'modified' && item.sourceRecNo > 0) {
      const mainTx = mainTxByRecNo.get(item.sourceRecNo);
      if (mainTx) {
        const mainCat = catById.get(mainTx.Category);
        const mainPayee = payeeById.get(mainTx.PayeeName);
        const isMainRowCarRelated =
          isCarBusinessCategory(mainCat) ||
          (mainPayee ? isVehiclePayee(mainPayee) || isCarPayeeRecord(mainPayee, mainSnapshot.categories) : false);

        if (isMainRowCarRelated) {
          const mainSig = txDuplicateSignature({
            transDate: mainTx.TransDate,
            payeeName: mainPayee?.PayeeName ?? '',
            categoryName: mainCat?.CategoryName ?? '',
            amountRs: mainTx.Amount,
            amountUsd: mainTx.AmountInDollar,
            note1: mainTx.Note1,
          });
          const sameNote2 = String(mainTx.Note2 ?? '').trim() === String(item.Note2 ?? '').trim();
          if (mainSig === itemSig && sameNote2) {
            return {
              index,
              item,
              action: 'skip_duplicate',
              selected: false,
              matchedMainRecNo: mainTx.RecNo,
              matchedPayeeId: matchedPayee?.PayeeID ?? null,
              matchedCategoryId: matchedCat?.CategoryID ?? null,
              willCreatePayee,
              willCreateCategory,
              reason: `Already matches RecNo #${mainTx.RecNo} in Main Ledger`,
            };
          }
          return {
            index,
            item,
            action: 'update',
            selected: true,
            matchedMainRecNo: mainTx.RecNo,
            matchedPayeeId: matchedPayee?.PayeeID ?? null,
            matchedCategoryId: matchedCat?.CategoryID ?? null,
            willCreatePayee,
            willCreateCategory,
            reason: `Updates existing Car Ledger entry #${mainTx.RecNo}`,
          };
        }
      }
    }

    if (mainSigSet.has(itemSig)) {
      return {
        index,
        item,
        action: 'skip_duplicate',
        selected: false,
        matchedMainRecNo: null,
        matchedPayeeId: matchedPayee?.PayeeID ?? null,
        matchedCategoryId: matchedCat?.CategoryID ?? null,
        willCreatePayee,
        willCreateCategory,
        reason: 'Duplicate match already exists in Main Ledger',
      };
    }

    return {
      index,
      item,
      action: 'insert',
      selected: true,
      matchedMainRecNo: null,
      matchedPayeeId: matchedPayee?.PayeeID ?? null,
      matchedCategoryId: matchedCat?.CategoryID ?? null,
      willCreatePayee,
      willCreateCategory,
      reason:
        item.changeType === 'modified'
          ? 'Modified entry (original ID not in Main Ledger) — will insert as new'
          : 'New Car Business transaction',
    };
  });

  const insertCount = rows.filter((r) => r.action === 'insert').length;
  const updateCount = rows.filter((r) => r.action === 'update').length;
  const duplicateCount = rows.filter((r) => r.action === 'skip_duplicate').length;

  return {
    packageMeta: {
      extractId: pkg.extractId,
      createdAt: pkg.createdAt,
      sourceFileName: pkg.sourceFileName,
      mode: pkg.mode,
    },
    rows,
    counts: {
      total: rows.length,
      insertCount,
      updateCount,
      duplicateCount,
      newPayeesCount: newPayeeKeys.size,
      newCategoriesCount: newCategoryKeys.size,
    },
  };
}

export function applyCarExtractImportToDatabase(
  db: Database,
  selectedRows: CarExtractPreviewRow[],
  pkg: MeridianCarExtractPackage
): {
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
  createdPayeesCount: number;
  createdCategoriesCount: number;
} {
  const actionable = selectedRows.filter(
    (r) => r.selected && (r.action === 'insert' || r.action === 'update')
  );
  if (actionable.length === 0) {
    return {
      insertedCount: 0,
      updatedCount: 0,
      skippedCount: selectedRows.length,
      createdPayeesCount: 0,
      createdCategoriesCount: 0,
    };
  }

  ensureCoreTablesAutoIncrement(db);
  ensurePayeeCategoryTagsColumn(db);
  ensureMediaAssetsTable(db);

  let insertedCount = 0;
  let updatedCount = 0;
  let createdPayeesCount = 0;
  let createdCategoriesCount = 0;

  const pkgPayeeByLower = new Map(pkg.payees.map((p) => [normKey(p.PayeeName), p]));
  const pkgCatByLower = new Map(pkg.categories.map((c) => [normKey(c.CategoryName), c]));

  const updateRecNos = actionable
    .filter((r) => r.action === 'update' && r.matchedMainRecNo && r.matchedMainRecNo > 0)
    .map((r) => r.matchedMainRecNo as number);
  const beforeMap = updateRecNos.length > 0 ? captureTxSnapshots(db, updateRecNos) : new Map();
  const batchId = createHistoryBatchId('carext');
  const updatedRecNos: number[] = [];

  db.run('BEGIN TRANSACTION');
  try {
    // Index existing categories
    const catByLower = new Map<string, number>();
    const existingCats = queryRows<{ CategoryID: number; CategoryName: string }>(
      db,
      `SELECT CategoryID, CategoryName FROM tblCategory`
    );
    for (const c of existingCats) {
      const k = normKey(String(c.CategoryName ?? ''));
      if (k && !catByLower.has(k)) catByLower.set(k, Math.trunc(safeNumeric(c.CategoryID)));
    }

    const insertCatStmt = db.prepare(
      `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
       VALUES (?, ?, ?, ?, ?)`
    );

    const ensureCategoryId = (
      categoryName: string,
      fallback?: {
        sub1?: string;
        sub2?: string;
        parentName?: string;
        flowType?: CategoryFlowType;
      }
    ): number => {
      const cleanName = categoryName.replace(/\s+/g, ' ').trim();
      const k = normKey(cleanName);
      if (!k) return 0;
      const existing = catByLower.get(k);
      if (existing && existing > 0) return existing;

      const meta = pkgCatByLower.get(k);
      const parentName = meta?.ParentCategoryName || fallback?.parentName || '';
      const parentId = parentName ? ensureCategoryId(parentName) : 0;
      const flow =
        normalizeCategoryFlowType(meta?.FlowType ?? fallback?.flowType) ?? 'expense';

      insertCatStmt.run([
        cleanName,
        (meta?.SubCategory1 || fallback?.sub1 || 'Vehicle Business').trim(),
        (meta?.SubCategory2 || fallback?.sub2 || '').trim(),
        parentId,
        flow,
      ]);
      const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      const newId = Math.trunc(safeNumeric(idRes[0]?.id));
      if (newId > 0) {
        catByLower.set(k, newId);
        createdCategoriesCount += 1;
      }
      return newId;
    };

    // Index existing payees
    const payeeByLower = new Map<string, number>();
    const existingPayees = queryRows<{ PayeeID: number; PayeeName: string }>(
      db,
      `SELECT PayeeID, PayeeName FROM tblPayees`
    );
    for (const p of existingPayees) {
      const k = normKey(String(p.PayeeName ?? ''));
      if (k && !payeeByLower.has(k)) payeeByLower.set(k, Math.trunc(safeNumeric(p.PayeeID)));
    }

    const insertPayeeStmt = db.prepare(
      `INSERT INTO tblPayees (PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const ensurePayeeId = (
      payeeName: string,
      fallback?: {
        type?: string;
        sub1?: string;
        sub2?: string;
        catId?: number;
      }
    ): number => {
      const cleanName = payeeName.replace(/\s+/g, ' ').trim();
      const k = normKey(cleanName);
      if (!k) return 0;
      const existing = payeeByLower.get(k);
      if (existing && existing > 0) return existing;

      const meta = pkgPayeeByLower.get(k);
      const defCatId = meta?.DefaultCategoryName
        ? ensureCategoryId(meta.DefaultCategoryName)
        : (fallback?.catId ?? 0);
      const tagIds = (meta?.TagCategoryNames ?? [])
        .map((tn) => ensureCategoryId(tn))
        .filter((id) => id > 0);
      const mergedTags =
        defCatId > 0 ? Array.from(new Set([defCatId, ...tagIds])) : tagIds;

      insertPayeeStmt.run([
        cleanName,
        defCatId,
        serializePayeeCategoryTags(mergedTags),
        (meta?.Type || fallback?.type || 'Vehicle').trim(),
        (meta?.SubPayee1 || fallback?.sub1 || '').trim(),
        (meta?.SubPayee2 || fallback?.sub2 || '').trim(),
      ]);
      const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      const newId = Math.trunc(safeNumeric(idRes[0]?.id));
      if (newId > 0) {
        payeeByLower.set(k, newId);
        createdPayeesCount += 1;
      }
      return newId;
    };

    const insertTxStmt = db.prepare(
      `INSERT INTO tblData20252026 (TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updateTxStmt = db.prepare(
      `UPDATE tblData20252026
       SET TransDate = ?, PayeeName = ?, Category = ?, RsDollar = ?, Amount = ?, AmountInDollar = ?, Note1 = ?, Note2 = ?
       WHERE RecNo = ?`
    );

    for (const row of actionable) {
      const item = row.item;
      const categoryId = ensureCategoryId(item.CategoryName, {
        sub1: item.SubCategory1,
        sub2: item.SubCategory2,
        parentName: item.ParentCategoryName,
        flowType: item.FlowType,
      });
      const payeeId = ensurePayeeId(item.PayeeName, {
        type: item.PayeeType,
        sub1: item.SubPayee1,
        sub2: item.SubPayee2,
        catId: categoryId,
      });

      const normDate = normalizeDateToISO(item.TransDate);
      const currency: CurrencyCode = item.RsDollar === '$' ? '$' : 'Rs';
      const normalizedNote2 = normalizeNote2ForStorage(db, item.Note2 ?? '');

      if (row.action === 'update' && row.matchedMainRecNo && row.matchedMainRecNo > 0) {
        updateTxStmt.run([
          normDate,
          payeeId,
          categoryId,
          currency,
          safeNumeric(item.Amount),
          safeNumeric(item.AmountInDollar),
          item.Note1 ?? '',
          normalizedNote2,
          row.matchedMainRecNo,
        ]);
        updatedCount += 1;
        updatedRecNos.push(row.matchedMainRecNo);
      } else {
        insertTxStmt.run([
          normDate,
          payeeId,
          categoryId,
          currency,
          safeNumeric(item.Amount),
          safeNumeric(item.AmountInDollar),
          item.Note1 ?? '',
          normalizedNote2,
        ]);
        insertedCount += 1;
      }
    }

    insertCatStmt.free();
    insertPayeeStmt.free();
    insertTxStmt.free();
    updateTxStmt.free();

    if (updatedRecNos.length > 0) {
      const afterMap = captureTxSnapshots(db, updatedRecNos);
      for (const recNo of updatedRecNos) {
        recordTxUpdate(
          db,
          beforeMap.get(recNo),
          afterMap.get(recNo),
          'Import Car Business Extract',
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  if (pkg.exchangeRates.length > 0) {
    bulkUpsertExchangeRates(db, pkg.exchangeRates, 'skip_existing');
  }

  return {
    insertedCount,
    updatedCount,
    skippedCount: selectedRows.length - actionable.length,
    createdPayeesCount,
    createdCategoriesCount,
  };
}
