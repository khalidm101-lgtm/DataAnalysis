import type { Database } from 'sql.js';
import type {
  RecordHistoryActionType,
  RecordHistoryEntityType,
  RecordHistoryEntry,
} from '../types/ledger';
import { formatPKRWhole, formatUSDWhole, safeNumeric } from '../utils/formatters';
import { getNote2PlainTextSummary, parseNote2Raw } from '../utils/note2Media';

export const RECORD_HISTORY_TABLE = 'tblRecordHistory' as const;

function queryRows<T extends Record<string, unknown>>(
  db: Database,
  sql: string,
  params: (string | number | null)[] = []
): T[] {
  const stmt = db.prepare(sql);
  if (params.length > 0) {
    stmt.bind(params);
  }
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
}

export function createHistoryBatchId(prefix = 'op'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function hasRecordHistoryTable(db: Database): boolean {
  const rows = queryRows<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type='table' AND LOWER(name) = LOWER(?)`,
    [RECORD_HISTORY_TABLE]
  );
  return rows.length > 0;
}

export function ensureRecordHistoryTable(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS tblRecordHistory (
      HistoryID INTEGER PRIMARY KEY AUTOINCREMENT,
      ActionType TEXT NOT NULL,
      EntityType TEXT NOT NULL,
      RecordID INTEGER NOT NULL,
      ActionSource TEXT NOT NULL DEFAULT '',
      BatchID TEXT NOT NULL DEFAULT '',
      SummaryLabel TEXT NOT NULL DEFAULT '',
      PreviousRowJson TEXT NOT NULL,
      NewRowJson TEXT,
      ChangedFieldsJson TEXT NOT NULL DEFAULT '[]',
      CreatedAt TEXT NOT NULL,
      RestoredAt TEXT
    );
  `);
  db.run(
    `CREATE INDEX IF NOT EXISTS idx_tblRecordHistory_lookup ON tblRecordHistory (ActionType, EntityType, CreatedAt DESC);`
  );
}

export interface TxHistorySnapshot {
  RecNo: number;
  TransDate: string;
  PayeeName: number;
  Category: number;
  RsDollar: string;
  Amount: number;
  AmountInDollar: number;
  Note1: string;
  Note2: string;
  _meta: {
    payeeName: string;
    categoryName: string;
    note2Summary: string;
  };
}

export interface PayeeHistorySnapshot {
  PayeeID: number;
  PayeeName: string;
  PayeeCategory: number;
  PayeeCategoryTags: string;
  Type: string;
  SubPayee1: string;
  SubPayee2: string;
  _meta: {
    payeeCategoryName: string;
  };
}

export interface CategoryHistorySnapshot {
  CategoryID: number;
  CategoryName: string;
  SubCategory1: string;
  SubCategory2: string;
  ParentID: number;
  FlowType: string;
  _meta: {
    parentName: string;
  };
}

export interface RateHistorySnapshot {
  RecNo: number;
  ExhDate: string;
  Dollar: number;
  Rupees: number;
}

function getPayeeNameMap(db: Database): Map<number, string> {
  const rows = queryRows<{ PayeeID: number; PayeeName: string | null }>(
    db,
    `SELECT PayeeID, PayeeName FROM tblPayees`
  );
  const map = new Map<number, string>();
  for (const r of rows) {
    map.set(Math.trunc(safeNumeric(r.PayeeID)), String(r.PayeeName ?? ''));
  }
  return map;
}

function getCategoryNameMap(db: Database): Map<number, string> {
  const rows = queryRows<{ CategoryID: number; CategoryName: string | null }>(
    db,
    `SELECT CategoryID, CategoryName FROM tblCategory`
  );
  const map = new Map<number, string>();
  for (const r of rows) {
    map.set(Math.trunc(safeNumeric(r.CategoryID)), String(r.CategoryName ?? ''));
  }
  return map;
}

function queryByNumericIds<T extends Record<string, unknown>>(
  db: Database,
  baseSelectSql: string,
  pkCol: string,
  ids?: number[]
): T[] {
  if (ids === undefined) {
    return queryRows<T>(db, baseSelectSql);
  }
  const cleanIds = Array.from(new Set(ids.map((id) => Math.trunc(id)).filter((id) => id > 0)));
  if (cleanIds.length === 0) return [];
  if (cleanIds.length > 200) {
    const idSet = new Set(cleanIds);
    const all = queryRows<T>(db, baseSelectSql);
    return all.filter((r) => idSet.has(Math.trunc(safeNumeric(r[pkCol]))));
  }
  const placeholders = cleanIds.map(() => '?').join(', ');
  return queryRows<T>(db, `${baseSelectSql} WHERE ${pkCol} IN (${placeholders})`, cleanIds);
}

export function captureTxSnapshots(
  db: Database,
  recNos?: number[]
): Map<number, TxHistorySnapshot> {
  const payeeNames = getPayeeNameMap(db);
  const categoryNames = getCategoryNameMap(db);
  const rows = queryByNumericIds<Record<string, unknown>>(
    db,
    `SELECT RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2 FROM tblData20252026`,
    'RecNo',
    recNos
  );

  const map = new Map<number, TxHistorySnapshot>();
  for (const r of rows) {
    const recNo = Math.trunc(safeNumeric(r.RecNo));
    const payeeId = Math.trunc(safeNumeric(r.PayeeName));
    const catId = Math.trunc(safeNumeric(r.Category));
    const note2 = r.Note2 ? String(r.Note2) : '';
    map.set(recNo, {
      RecNo: recNo,
      TransDate: String(r.TransDate ?? ''),
      PayeeName: payeeId,
      Category: catId,
      RsDollar: String(r.RsDollar ?? '').trim() === '$' ? '$' : 'Rs',
      Amount: safeNumeric(r.Amount),
      AmountInDollar: safeNumeric(r.AmountInDollar),
      Note1: r.Note1 ? String(r.Note1) : '',
      Note2: note2,
      _meta: {
        payeeName: payeeNames.get(payeeId) ?? (payeeId > 0 ? `Payee #${payeeId}` : 'Unknown Payee'),
        categoryName: categoryNames.get(catId) ?? (catId > 0 ? `Category #${catId}` : 'Uncategorized'),
        note2Summary: getNote2PlainTextSummary(note2),
      },
    });
  }
  return map;
}

export function capturePayeeSnapshots(
  db: Database,
  payeeIds?: number[]
): Map<number, PayeeHistorySnapshot> {
  const categoryNames = getCategoryNameMap(db);
  const cols = queryRows<{ name: string }>(db, `PRAGMA table_info(tblPayees)`);
  const hasTags = cols.some((c) => String(c.name).toLowerCase() === 'payeecategorytags');
  const selectSql = hasTags
    ? `SELECT PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2 FROM tblPayees`
    : `SELECT PayeeID, PayeeName, PayeeCategory, '' AS PayeeCategoryTags, Type, SubPayee1, SubPayee2 FROM tblPayees`;

  const rows = queryByNumericIds<Record<string, unknown>>(db, selectSql, 'PayeeID', payeeIds);
  const map = new Map<number, PayeeHistorySnapshot>();
  for (const r of rows) {
    const id = Math.trunc(safeNumeric(r.PayeeID));
    const pCat = Math.trunc(safeNumeric(r.PayeeCategory));
    map.set(id, {
      PayeeID: id,
      PayeeName: r.PayeeName ? String(r.PayeeName) : '',
      PayeeCategory: pCat,
      PayeeCategoryTags: r.PayeeCategoryTags ? String(r.PayeeCategoryTags) : '',
      Type: r.Type ? String(r.Type) : '',
      SubPayee1: r.SubPayee1 ? String(r.SubPayee1) : '',
      SubPayee2: r.SubPayee2 ? String(r.SubPayee2) : '',
      _meta: {
        payeeCategoryName: categoryNames.get(pCat) ?? (pCat > 0 ? `Category #${pCat}` : ''),
      },
    });
  }
  return map;
}

export function captureCategorySnapshots(
  db: Database,
  categoryIds?: number[]
): Map<number, CategoryHistorySnapshot> {
  const categoryNames = getCategoryNameMap(db);
  const cols = queryRows<{ name: string }>(db, `PRAGMA table_info(tblCategory)`);
  const hasFlow = cols.some((c) => String(c.name).toLowerCase() === 'flowtype');
  const selectSql = hasFlow
    ? `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType FROM tblCategory`
    : `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, '' AS FlowType FROM tblCategory`;

  const rows = queryByNumericIds<Record<string, unknown>>(db, selectSql, 'CategoryID', categoryIds);
  const map = new Map<number, CategoryHistorySnapshot>();
  for (const r of rows) {
    const id = Math.trunc(safeNumeric(r.CategoryID));
    const parentId = Math.trunc(safeNumeric(r.ParentID));
    map.set(id, {
      CategoryID: id,
      CategoryName: r.CategoryName ? String(r.CategoryName) : '',
      SubCategory1: r.SubCategory1 ? String(r.SubCategory1) : '',
      SubCategory2: r.SubCategory2 ? String(r.SubCategory2) : '',
      ParentID: parentId,
      FlowType: r.FlowType ? String(r.FlowType) : '',
      _meta: {
        parentName: categoryNames.get(parentId) ?? (parentId > 0 ? `Category #${parentId}` : ''),
      },
    });
  }
  return map;
}

export function captureRateSnapshots(
  db: Database,
  recNos?: number[]
): Map<number, RateHistorySnapshot> {
  const rows = queryByNumericIds<Record<string, unknown>>(
    db,
    `SELECT RecNo, ExhDate, Dollar, Rupees FROM tblRsDollarExchange`,
    'RecNo',
    recNos
  );
  const map = new Map<number, RateHistorySnapshot>();
  for (const r of rows) {
    const recNo = Math.trunc(safeNumeric(r.RecNo));
    map.set(recNo, {
      RecNo: recNo,
      ExhDate: String(r.ExhDate ?? ''),
      Dollar: safeNumeric(r.Dollar) || 1,
      Rupees: safeNumeric(r.Rupees),
    });
  }
  return map;
}

function buildTxSummary(snap: TxHistorySnapshot): string {
  const amtText =
    snap.RsDollar === '$'
      ? formatUSDWhole(snap.AmountInDollar)
      : formatPKRWhole(snap.Amount);
  return `${snap.TransDate || 'No date'} · ${snap._meta.payeeName} · ${snap._meta.categoryName} · ${amtText}`;
}

function buildPayeeSummary(snap: PayeeHistorySnapshot): string {
  const parts = [snap.PayeeName || `Payee #${snap.PayeeID}`];
  if (snap.Type) parts.push(snap.Type);
  if (snap.SubPayee1) parts.push(snap.SubPayee1);
  if (snap.SubPayee2) parts.push(snap.SubPayee2);
  return parts.join(' · ');
}

function buildCategorySummary(snap: CategoryHistorySnapshot): string {
  const parts = [snap.CategoryName || `Category #${snap.CategoryID}`];
  if (snap._meta.parentName) parts.push(`under ${snap._meta.parentName}`);
  if (snap.FlowType) parts.push(snap.FlowType);
  return parts.join(' · ');
}

function buildRateSummary(snap: RateHistorySnapshot): string {
  return `${snap.ExhDate} · $${snap.Dollar} = Rs ${snap.Rupees.toFixed(2)}`;
}

function insertHistoryRow(
  db: Database,
  params: {
    actionType: RecordHistoryActionType;
    entityType: RecordHistoryEntityType;
    recordId: number;
    actionSource: string;
    batchId: string;
    summaryLabel: string;
    previousObj: unknown;
    newObj: unknown | null;
    changedFields: string[];
  }
): void {
  ensureRecordHistoryTable(db);
  db.run(
    `INSERT INTO tblRecordHistory (
       ActionType, EntityType, RecordID, ActionSource, BatchID,
       SummaryLabel, PreviousRowJson, NewRowJson, ChangedFieldsJson, CreatedAt, RestoredAt
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    [
      params.actionType,
      params.entityType,
      Math.trunc(params.recordId),
      params.actionSource,
      params.batchId,
      params.summaryLabel,
      JSON.stringify(params.previousObj),
      params.newObj === null ? null : JSON.stringify(params.newObj),
      JSON.stringify(params.changedFields),
      new Date().toISOString(),
    ]
  );
}

function diffFields(
  beforeObj: Record<string, unknown>,
  afterObj: Record<string, unknown>,
  fields: string[]
): string[] {
  const changed: string[] = [];
  for (const field of fields) {
    const a = beforeObj[field];
    const b = afterObj[field];
    if (typeof a === 'number' || typeof b === 'number') {
      if (safeNumeric(a) !== safeNumeric(b)) {
        changed.push(field);
      }
    } else if (String(a ?? '') !== String(b ?? '')) {
      changed.push(field);
    }
  }
  return changed;
}

const TX_TRACKED_FIELDS = [
  'TransDate',
  'PayeeName',
  'Category',
  'RsDollar',
  'Amount',
  'AmountInDollar',
  'Note1',
  'Note2',
];

const PAYEE_TRACKED_FIELDS = [
  'PayeeName',
  'PayeeCategory',
  'PayeeCategoryTags',
  'Type',
  'SubPayee1',
  'SubPayee2',
];

const CATEGORY_TRACKED_FIELDS = [
  'CategoryName',
  'SubCategory1',
  'SubCategory2',
  'ParentID',
  'FlowType',
];

const RATE_TRACKED_FIELDS = ['ExhDate', 'Dollar', 'Rupees'];

export function recordTxDelete(
  db: Database,
  before: TxHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before) return;
  insertHistoryRow(db, {
    actionType: 'delete',
    entityType: 'transaction',
    recordId: before.RecNo,
    actionSource,
    batchId,
    summaryLabel: buildTxSummary(before),
    previousObj: before,
    newObj: null,
    changedFields: [],
  });
}

export function recordTxUpdate(
  db: Database,
  before: TxHistorySnapshot | undefined,
  after: TxHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before || !after) return;
  const changed = diffFields(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>,
    TX_TRACKED_FIELDS
  );
  if (changed.length === 0) return;
  insertHistoryRow(db, {
    actionType: 'update',
    entityType: 'transaction',
    recordId: before.RecNo,
    actionSource,
    batchId,
    summaryLabel: buildTxSummary(after),
    previousObj: before,
    newObj: after,
    changedFields: changed,
  });
}

export function recordPayeeDelete(
  db: Database,
  before: PayeeHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before) return;
  insertHistoryRow(db, {
    actionType: 'delete',
    entityType: 'payee',
    recordId: before.PayeeID,
    actionSource,
    batchId,
    summaryLabel: buildPayeeSummary(before),
    previousObj: before,
    newObj: null,
    changedFields: [],
  });
}

export function recordPayeeUpdate(
  db: Database,
  before: PayeeHistorySnapshot | undefined,
  after: PayeeHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before || !after) return;
  const changed = diffFields(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>,
    PAYEE_TRACKED_FIELDS
  );
  if (changed.length === 0) return;
  insertHistoryRow(db, {
    actionType: 'update',
    entityType: 'payee',
    recordId: before.PayeeID,
    actionSource,
    batchId,
    summaryLabel: buildPayeeSummary(after),
    previousObj: before,
    newObj: after,
    changedFields: changed,
  });
}

export function recordCategoryDelete(
  db: Database,
  before: CategoryHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before) return;
  insertHistoryRow(db, {
    actionType: 'delete',
    entityType: 'category',
    recordId: before.CategoryID,
    actionSource,
    batchId,
    summaryLabel: buildCategorySummary(before),
    previousObj: before,
    newObj: null,
    changedFields: [],
  });
}

export function recordCategoryUpdate(
  db: Database,
  before: CategoryHistorySnapshot | undefined,
  after: CategoryHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before || !after) return;
  const changed = diffFields(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>,
    CATEGORY_TRACKED_FIELDS
  );
  if (changed.length === 0) return;
  insertHistoryRow(db, {
    actionType: 'update',
    entityType: 'category',
    recordId: before.CategoryID,
    actionSource,
    batchId,
    summaryLabel: buildCategorySummary(after),
    previousObj: before,
    newObj: after,
    changedFields: changed,
  });
}

export function recordRateDelete(
  db: Database,
  before: RateHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before) return;
  insertHistoryRow(db, {
    actionType: 'delete',
    entityType: 'exchange_rate',
    recordId: before.RecNo,
    actionSource,
    batchId,
    summaryLabel: buildRateSummary(before),
    previousObj: before,
    newObj: null,
    changedFields: [],
  });
}

export function recordRateUpdate(
  db: Database,
  before: RateHistorySnapshot | undefined,
  after: RateHistorySnapshot | undefined,
  actionSource: string,
  batchId = ''
): void {
  if (!before || !after) return;
  const changed = diffFields(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>,
    RATE_TRACKED_FIELDS
  );
  if (changed.length === 0) return;
  insertHistoryRow(db, {
    actionType: 'update',
    entityType: 'exchange_rate',
    recordId: before.RecNo,
    actionSource,
    batchId,
    summaryLabel: buildRateSummary(after),
    previousObj: before,
    newObj: after,
    changedFields: changed,
  });
}

export function collectMediaIdsReferencedInHistory(db: Database): Set<number> {
  const referenced = new Set<number>();
  if (!hasRecordHistoryTable(db)) return referenced;
  const rows = queryRows<{ PreviousRowJson: string | null; NewRowJson: string | null }>(
    db,
    `SELECT PreviousRowJson, NewRowJson FROM tblRecordHistory
     WHERE EntityType = 'transaction'
       AND (PreviousRowJson LIKE '%_meridianNote2%' OR NewRowJson LIKE '%_meridianNote2%')`
  );
  for (const row of rows) {
    for (const jsonStr of [row.PreviousRowJson, row.NewRowJson]) {
      if (!jsonStr) continue;
      try {
        const parsedObj = JSON.parse(jsonStr) as { Note2?: string };
        if (parsedObj.Note2) {
          const parsedNote2 = parseNote2Raw(parsedObj.Note2);
          for (const entry of parsedNote2.entries) {
            if (entry.mediaId !== undefined && entry.mediaId > 0) {
              referenced.add(entry.mediaId);
            }
          }
        }
      } catch {
        // Ignore malformed snapshot JSON
      }
    }
  }
  return referenced;
}

export function readRecordHistory(db: Database): RecordHistoryEntry[] {
  if (!hasRecordHistoryTable(db)) return [];
  const rows = queryRows<Record<string, unknown>>(
    db,
    `SELECT HistoryID, ActionType, EntityType, RecordID, ActionSource, BatchID,
            SummaryLabel, PreviousRowJson, NewRowJson, ChangedFieldsJson, CreatedAt, RestoredAt
     FROM tblRecordHistory
     ORDER BY CreatedAt DESC, HistoryID DESC`
  );

  return rows.map((r) => {
    let changedFields: string[] = [];
    try {
      const parsed = JSON.parse(String(r.ChangedFieldsJson ?? '[]'));
      if (Array.isArray(parsed)) {
        changedFields = parsed.map(String);
      }
    } catch {
      changedFields = [];
    }
    const actionType: RecordHistoryActionType =
      String(r.ActionType ?? '') === 'update' ? 'update' : 'delete';
    const rawEntity = String(r.EntityType ?? '');
    const entityType: RecordHistoryEntityType =
      rawEntity === 'payee' || rawEntity === 'category' || rawEntity === 'exchange_rate'
        ? rawEntity
        : 'transaction';

    return {
      HistoryID: Math.trunc(safeNumeric(r.HistoryID)),
      ActionType: actionType,
      EntityType: entityType,
      RecordID: Math.trunc(safeNumeric(r.RecordID)),
      ActionSource: String(r.ActionSource ?? ''),
      BatchID: String(r.BatchID ?? ''),
      SummaryLabel: String(r.SummaryLabel ?? ''),
      PreviousRowJson: String(r.PreviousRowJson ?? '{}'),
      NewRowJson: r.NewRowJson === null || r.NewRowJson === undefined ? null : String(r.NewRowJson),
      ChangedFields: changedFields,
      CreatedAt: String(r.CreatedAt ?? ''),
      RestoredAt:
        r.RestoredAt === null || r.RestoredAt === undefined || String(r.RestoredAt).trim() === ''
          ? null
          : String(r.RestoredAt),
    };
  });
}

function recordExists(db: Database, table: string, pkCol: string, id: number): boolean {
  const rows = queryRows<{ cnt: number }>(
    db,
    `SELECT COUNT(*) AS cnt FROM ${table} WHERE ${pkCol} = ?`,
    [Math.trunc(id)]
  );
  return Math.trunc(safeNumeric(rows[0]?.cnt)) > 0;
}

function ensurePayeeExistsForTxRestore(
  db: Database,
  payeeId: number,
  fallbackName: string
): number {
  const cleanId = Math.trunc(payeeId);
  if (cleanId > 0 && recordExists(db, 'tblPayees', 'PayeeID', cleanId)) {
    return cleanId;
  }

  // Try restoring deleted payee snapshot with matching PayeeID from tblRecordHistory
  if (cleanId > 0 && hasRecordHistoryTable(db)) {
    const deletedPayeeRows = queryRows<{ HistoryID: number; PreviousRowJson: string }>(
      db,
      `SELECT HistoryID, PreviousRowJson FROM tblRecordHistory
       WHERE ActionType = 'delete' AND EntityType = 'payee' AND RecordID = ?
       ORDER BY HistoryID DESC LIMIT 1`,
      [cleanId]
    );
    if (deletedPayeeRows.length > 0) {
      try {
        const snap = JSON.parse(deletedPayeeRows[0].PreviousRowJson) as PayeeHistorySnapshot;
        db.run(
          `INSERT INTO tblPayees (PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            cleanId,
            snap.PayeeName || fallbackName || `Restored Payee #${cleanId}`,
            Math.trunc(safeNumeric(snap.PayeeCategory)),
            snap.PayeeCategoryTags ?? '',
            snap.Type ?? '',
            snap.SubPayee1 ?? '',
            snap.SubPayee2 ?? '',
          ]
        );
        db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
          new Date().toISOString(),
          Math.trunc(safeNumeric(deletedPayeeRows[0].HistoryID)),
        ]);
        return cleanId;
      } catch {
        // Fall through to fallback creation
      }
    }
  }

  if (cleanId > 0) {
    db.run(
      `INSERT INTO tblPayees (PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
       VALUES (?, ?, 0, '', '', '', '')`,
      [cleanId, fallbackName || `Restored Payee #${cleanId}`]
    );
    return cleanId;
  }
  return 0;
}

function ensureCategoryExistsForTxRestore(
  db: Database,
  categoryId: number,
  fallbackName: string
): number {
  const cleanId = Math.trunc(categoryId);
  if (cleanId > 0 && recordExists(db, 'tblCategory', 'CategoryID', cleanId)) {
    return cleanId;
  }

  if (cleanId > 0 && hasRecordHistoryTable(db)) {
    const deletedCatRows = queryRows<{ HistoryID: number; PreviousRowJson: string }>(
      db,
      `SELECT HistoryID, PreviousRowJson FROM tblRecordHistory
       WHERE ActionType = 'delete' AND EntityType = 'category' AND RecordID = ?
       ORDER BY HistoryID DESC LIMIT 1`,
      [cleanId]
    );
    if (deletedCatRows.length > 0) {
      try {
        const snap = JSON.parse(deletedCatRows[0].PreviousRowJson) as CategoryHistorySnapshot;
        db.run(
          `INSERT INTO tblCategory (CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            cleanId,
            snap.CategoryName || fallbackName || `Restored Category #${cleanId}`,
            snap.SubCategory1 ?? '',
            snap.SubCategory2 ?? '',
            Math.trunc(safeNumeric(snap.ParentID)),
            snap.FlowType || 'unassigned',
          ]
        );
        db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
          new Date().toISOString(),
          Math.trunc(safeNumeric(deletedCatRows[0].HistoryID)),
        ]);
        return cleanId;
      } catch {
        // Fall through to fallback creation
      }
    }
  }

  if (cleanId > 0) {
    db.run(
      `INSERT INTO tblCategory (CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
       VALUES (?, ?, '', '', 0, 'unassigned')`,
      [cleanId, fallbackName || `Restored Category #${cleanId}`]
    );
    return cleanId;
  }
  return 0;
}

function restoreSingleHistoryEntryInternal(
  db: Database,
  entry: RecordHistoryEntry
): { ok: boolean; message: string; restoredRecordId: number; reusedOriginalId: boolean } {
  const now = new Date().toISOString();

  if (entry.EntityType === 'transaction') {
    const snap = JSON.parse(entry.PreviousRowJson) as TxHistorySnapshot;
    const targetRecNo = Math.trunc(safeNumeric(snap.RecNo || entry.RecordID));
    const safePayeeId = ensurePayeeExistsForTxRestore(
      db,
      snap.PayeeName,
      snap._meta?.payeeName ?? ''
    );
    const safeCategoryId = ensureCategoryExistsForTxRestore(
      db,
      snap.Category,
      snap._meta?.categoryName ?? ''
    );

    const exists = targetRecNo > 0 && recordExists(db, 'tblData20252026', 'RecNo', targetRecNo);

    if (entry.ActionType === 'update' && exists) {
      const currentBeforeRevert = captureTxSnapshots(db, [targetRecNo]).get(targetRecNo);
      db.run(
        `UPDATE tblData20252026
         SET TransDate = ?, PayeeName = ?, Category = ?, RsDollar = ?, Amount = ?, AmountInDollar = ?, Note1 = ?, Note2 = ?
         WHERE RecNo = ?`,
        [
          snap.TransDate,
          safePayeeId,
          safeCategoryId,
          snap.RsDollar === '$' ? '$' : 'Rs',
          safeNumeric(snap.Amount),
          safeNumeric(snap.AmountInDollar),
          snap.Note1 ?? '',
          snap.Note2 ?? '',
          targetRecNo,
        ]
      );
      const afterRevert = captureTxSnapshots(db, [targetRecNo]).get(targetRecNo);
      recordTxUpdate(db, currentBeforeRevert, afterRevert, `Restored from History #${entry.HistoryID}`);
      db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
        now,
        entry.HistoryID,
      ]);
      return {
        ok: true,
        message: `Reverted Transaction #${targetRecNo} to its previous state.`,
        restoredRecordId: targetRecNo,
        reusedOriginalId: true,
      };
    }

    // Deleted (or updated record that was later deleted): re-insert
    if (targetRecNo > 0 && !exists) {
      db.run(
        `INSERT INTO tblData20252026 (RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          targetRecNo,
          snap.TransDate,
          safePayeeId,
          safeCategoryId,
          snap.RsDollar === '$' ? '$' : 'Rs',
          safeNumeric(snap.Amount),
          safeNumeric(snap.AmountInDollar),
          snap.Note1 ?? '',
          snap.Note2 ?? '',
        ]
      );
      db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
        now,
        entry.HistoryID,
      ]);
      return {
        ok: true,
        message: `Restored Transaction #${targetRecNo} (${snap._meta?.payeeName ?? 'Transaction'}).`,
        restoredRecordId: targetRecNo,
        reusedOriginalId: true,
      };
    }

    db.run(
      `INSERT INTO tblData20252026 (TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        snap.TransDate,
        safePayeeId,
        safeCategoryId,
        snap.RsDollar === '$' ? '$' : 'Rs',
        safeNumeric(snap.Amount),
        safeNumeric(snap.AmountInDollar),
        snap.Note1 ?? '',
        snap.Note2 ?? '',
      ]
    );
    const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
    const newId = Math.trunc(safeNumeric(idRes[0]?.id));
    db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
      now,
      entry.HistoryID,
    ]);
    return {
      ok: true,
      message: `Restored Transaction as #${newId} (original #${targetRecNo} was already in use).`,
      restoredRecordId: newId,
      reusedOriginalId: false,
    };
  }

  if (entry.EntityType === 'payee') {
    const snap = JSON.parse(entry.PreviousRowJson) as PayeeHistorySnapshot;
    const targetId = Math.trunc(safeNumeric(snap.PayeeID || entry.RecordID));
    const exists = targetId > 0 && recordExists(db, 'tblPayees', 'PayeeID', targetId);

    if (entry.ActionType === 'update' && exists) {
      const currentBeforeRevert = capturePayeeSnapshots(db, [targetId]).get(targetId);
      db.run(
        `UPDATE tblPayees
         SET PayeeName = ?, PayeeCategory = ?, PayeeCategoryTags = ?, Type = ?, SubPayee1 = ?, SubPayee2 = ?
         WHERE PayeeID = ?`,
        [
          snap.PayeeName ?? '',
          Math.trunc(safeNumeric(snap.PayeeCategory)),
          snap.PayeeCategoryTags ?? '',
          snap.Type ?? '',
          snap.SubPayee1 ?? '',
          snap.SubPayee2 ?? '',
          targetId,
        ]
      );
      const afterRevert = capturePayeeSnapshots(db, [targetId]).get(targetId);
      recordPayeeUpdate(db, currentBeforeRevert, afterRevert, `Restored from History #${entry.HistoryID}`);
      db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
        now,
        entry.HistoryID,
      ]);
      return {
        ok: true,
        message: `Reverted Payee "${snap.PayeeName}" (#${targetId}) to its previous state.`,
        restoredRecordId: targetId,
        reusedOriginalId: true,
      };
    }

    if (targetId > 0 && !exists) {
      db.run(
        `INSERT INTO tblPayees (PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          targetId,
          snap.PayeeName ?? '',
          Math.trunc(safeNumeric(snap.PayeeCategory)),
          snap.PayeeCategoryTags ?? '',
          snap.Type ?? '',
          snap.SubPayee1 ?? '',
          snap.SubPayee2 ?? '',
        ]
      );
      db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
        now,
        entry.HistoryID,
      ]);
      return {
        ok: true,
        message: `Restored Payee "${snap.PayeeName}" (#${targetId}).`,
        restoredRecordId: targetId,
        reusedOriginalId: true,
      };
    }

    db.run(
      `INSERT INTO tblPayees (PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        snap.PayeeName ?? '',
        Math.trunc(safeNumeric(snap.PayeeCategory)),
        snap.PayeeCategoryTags ?? '',
        snap.Type ?? '',
        snap.SubPayee1 ?? '',
        snap.SubPayee2 ?? '',
      ]
    );
    const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
    const newId = Math.trunc(safeNumeric(idRes[0]?.id));
    db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
      now,
      entry.HistoryID,
    ]);
    return {
      ok: true,
      message: `Restored Payee "${snap.PayeeName}" as #${newId} (original #${targetId} was already in use).`,
      restoredRecordId: newId,
      reusedOriginalId: false,
    };
  }

  if (entry.EntityType === 'category') {
    const snap = JSON.parse(entry.PreviousRowJson) as CategoryHistorySnapshot;
    const targetId = Math.trunc(safeNumeric(snap.CategoryID || entry.RecordID));
    const exists = targetId > 0 && recordExists(db, 'tblCategory', 'CategoryID', targetId);

    if (entry.ActionType === 'update' && exists) {
      const currentBeforeRevert = captureCategorySnapshots(db, [targetId]).get(targetId);
      db.run(
        `UPDATE tblCategory
         SET CategoryName = ?, SubCategory1 = ?, SubCategory2 = ?, ParentID = ?, FlowType = ?
         WHERE CategoryID = ?`,
        [
          snap.CategoryName ?? '',
          snap.SubCategory1 ?? '',
          snap.SubCategory2 ?? '',
          Math.trunc(safeNumeric(snap.ParentID)),
          snap.FlowType || 'unassigned',
          targetId,
        ]
      );
      const afterRevert = captureCategorySnapshots(db, [targetId]).get(targetId);
      recordCategoryUpdate(db, currentBeforeRevert, afterRevert, `Restored from History #${entry.HistoryID}`);
      db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
        now,
        entry.HistoryID,
      ]);
      return {
        ok: true,
        message: `Reverted Category "${snap.CategoryName}" (#${targetId}) to its previous state.`,
        restoredRecordId: targetId,
        reusedOriginalId: true,
      };
    }

    if (targetId > 0 && !exists) {
      db.run(
        `INSERT INTO tblCategory (CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          targetId,
          snap.CategoryName ?? '',
          snap.SubCategory1 ?? '',
          snap.SubCategory2 ?? '',
          Math.trunc(safeNumeric(snap.ParentID)),
          snap.FlowType || 'unassigned',
        ]
      );
      db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
        now,
        entry.HistoryID,
      ]);
      return {
        ok: true,
        message: `Restored Category "${snap.CategoryName}" (#${targetId}).`,
        restoredRecordId: targetId,
        reusedOriginalId: true,
      };
    }

    db.run(
      `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
       VALUES (?, ?, ?, ?, ?)`,
      [
        snap.CategoryName ?? '',
        snap.SubCategory1 ?? '',
        snap.SubCategory2 ?? '',
        Math.trunc(safeNumeric(snap.ParentID)),
        snap.FlowType || 'unassigned',
      ]
    );
    const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
    const newId = Math.trunc(safeNumeric(idRes[0]?.id));
    db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
      now,
      entry.HistoryID,
    ]);
    return {
      ok: true,
      message: `Restored Category "${snap.CategoryName}" as #${newId} (original #${targetId} was already in use).`,
      restoredRecordId: newId,
      reusedOriginalId: false,
    };
  }

  // Exchange Rate
  const snap = JSON.parse(entry.PreviousRowJson) as RateHistorySnapshot;
  const targetRecNo = Math.trunc(safeNumeric(snap.RecNo || entry.RecordID));
  const exists = targetRecNo > 0 && recordExists(db, 'tblRsDollarExchange', 'RecNo', targetRecNo);

  if (entry.ActionType === 'update' && exists) {
    const currentBeforeRevert = captureRateSnapshots(db, [targetRecNo]).get(targetRecNo);
    db.run(
      `UPDATE tblRsDollarExchange SET ExhDate = ?, Dollar = ?, Rupees = ? WHERE RecNo = ?`,
      [snap.ExhDate, safeNumeric(snap.Dollar) || 1, safeNumeric(snap.Rupees), targetRecNo]
    );
    const afterRevert = captureRateSnapshots(db, [targetRecNo]).get(targetRecNo);
    recordRateUpdate(db, currentBeforeRevert, afterRevert, `Restored from History #${entry.HistoryID}`);
    db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
      now,
      entry.HistoryID,
    ]);
    return {
      ok: true,
      message: `Reverted Exchange Rate #${targetRecNo} (${snap.ExhDate}).`,
      restoredRecordId: targetRecNo,
      reusedOriginalId: true,
    };
  }

  if (targetRecNo > 0 && !exists) {
    db.run(
      `INSERT INTO tblRsDollarExchange (RecNo, ExhDate, Dollar, Rupees) VALUES (?, ?, ?, ?)`,
      [targetRecNo, snap.ExhDate, safeNumeric(snap.Dollar) || 1, safeNumeric(snap.Rupees)]
    );
    db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [
      now,
      entry.HistoryID,
    ]);
    return {
      ok: true,
      message: `Restored Exchange Rate #${targetRecNo} (${snap.ExhDate}).`,
      restoredRecordId: targetRecNo,
      reusedOriginalId: true,
    };
  }

  db.run(`INSERT INTO tblRsDollarExchange (ExhDate, Dollar, Rupees) VALUES (?, ?, ?)`, [
    snap.ExhDate,
    safeNumeric(snap.Dollar) || 1,
    safeNumeric(snap.Rupees),
  ]);
  const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
  const newId = Math.trunc(safeNumeric(idRes[0]?.id));
  db.run(`UPDATE tblRecordHistory SET RestoredAt = ? WHERE HistoryID = ?`, [now, entry.HistoryID]);
  return {
    ok: true,
    message: `Restored Exchange Rate (${snap.ExhDate}) as #${newId}.`,
    restoredRecordId: newId,
    reusedOriginalId: false,
  };
}

export function restoreHistoryEntry(
  db: Database,
  historyId: number
): { ok: boolean; message: string; restoredRecordId?: number } {
  const entries = readRecordHistory(db);
  const entry = entries.find((e) => e.HistoryID === Math.trunc(historyId));
  if (!entry) {
    return { ok: false, message: `History entry #${historyId} not found.` };
  }

  db.run('BEGIN TRANSACTION');
  try {
    const res = restoreSingleHistoryEntryInternal(db, entry);
    db.run('COMMIT');
    return {
      ok: res.ok,
      message: res.message,
      restoredRecordId: res.restoredRecordId,
    };
  } catch (err) {
    db.run('ROLLBACK');
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to restore record.',
    };
  }
}

export function restoreHistoryBatch(
  db: Database,
  historyIds: number[]
): { restoredCount: number; failedCount: number } {
  if (historyIds.length === 0) return { restoredCount: 0, failedCount: 0 };
  const idSet = new Set(historyIds.map((id) => Math.trunc(id)));
  const entries = readRecordHistory(db).filter((e) => idSet.has(e.HistoryID));

  // Order so categories and payees restore before transactions, and newer entries undo first if updates
  const entityOrder: Record<RecordHistoryEntityType, number> = {
    category: 0,
    payee: 1,
    exchange_rate: 2,
    transaction: 3,
  };
  const sorted = [...entries].sort((a, b) => {
    const ea = entityOrder[a.EntityType];
    const eb = entityOrder[b.EntityType];
    if (ea !== eb) return ea - eb;
    return b.HistoryID - a.HistoryID;
  });

  let restoredCount = 0;
  let failedCount = 0;

  db.run('BEGIN TRANSACTION');
  try {
    for (const entry of sorted) {
      try {
        const res = restoreSingleHistoryEntryInternal(db, entry);
        if (res.ok) restoredCount += 1;
        else failedCount += 1;
      } catch {
        failedCount += 1;
      }
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return { restoredCount, failedCount };
}

export function purgeHistoryEntries(db: Database, historyIds: number[]): number {
  if (!hasRecordHistoryTable(db) || historyIds.length === 0) return 0;
  let removed = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(`DELETE FROM tblRecordHistory WHERE HistoryID = ?`);
    for (const id of historyIds) {
      stmt.run([Math.trunc(id)]);
      removed += 1;
    }
    stmt.free();
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return removed;
}

export function clearRestoredHistory(db: Database): number {
  if (!hasRecordHistoryTable(db)) return 0;
  const countRows = queryRows<{ cnt: number }>(
    db,
    `SELECT COUNT(*) AS cnt FROM tblRecordHistory WHERE RestoredAt IS NOT NULL AND RestoredAt != ''`
  );
  const count = Math.trunc(safeNumeric(countRows[0]?.cnt));
  if (count > 0) {
    db.run(`DELETE FROM tblRecordHistory WHERE RestoredAt IS NOT NULL AND RestoredAt != ''`);
  }
  return count;
}

export function clearAllRecordHistory(
  db: Database,
  actionType?: RecordHistoryActionType
): number {
  if (!hasRecordHistoryTable(db)) return 0;
  if (actionType) {
    const countRows = queryRows<{ cnt: number }>(
      db,
      `SELECT COUNT(*) AS cnt FROM tblRecordHistory WHERE ActionType = ?`,
      [actionType]
    );
    const count = Math.trunc(safeNumeric(countRows[0]?.cnt));
    if (count > 0) {
      db.run(`DELETE FROM tblRecordHistory WHERE ActionType = ?`, [actionType]);
    }
    return count;
  }
  const countRows = queryRows<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM tblRecordHistory`);
  const count = Math.trunc(safeNumeric(countRows[0]?.cnt));
  if (count > 0) {
    db.run(`DELETE FROM tblRecordHistory`);
  }
  return count;
}
