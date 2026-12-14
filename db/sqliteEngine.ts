import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import type {
  CategoryFlowType,
  CategoryRow,
  CurrencyCode,
  ExchangeRateRow,
  LedgerSnapshot,
  PayeeRow,
  TableSchemaSummary,
  TransactionRow,
} from '../types/ledger';
import {
  lookupExchangeRateForDate,
  normalizeCategoryFlowType,
  normalizeDateToISO,
  resolveExplicitOrCanonicalFlowType,
  round2,
  safeNumeric,
} from '../utils/formatters';
import {
  computeImageContentHash,
  estimateDataUrlByteSize,
  extractMimeFromDataUrl,
  hydrateNote2FromMediaMap,
  parseNote2Raw,
  serializeNote2MediaRefs,
  serializeNote2Value,
} from '../utils/note2Media';
import {
  CAR_CATEGORY_SPECS,
  CAR_MAINTENANCE_SUBCATEGORY_NAMES,
  CAR_MAINTENANCE_SUBCATEGORY_SPECS,
  classifyCarTransactionRule,
  getCarMaintenanceSubcategoryKey,
  isCarBusinessCategoryName,
  isPersonalUseVehiclePayee,
  isPersonalUseVehicleText,
  isVehicleCategoryName,
  isVehiclePayeeWithNumberPlate,
  type CarCategoryTargetName,
  type CarMaintenanceSubcategoryKey,
} from '../utils/vehicleUtils';

import {
  RECORD_HISTORY_TABLE,
  captureCategorySnapshots,
  capturePayeeSnapshots,
  captureRateSnapshots,
  captureTxSnapshots,
  clearAllRecordHistory as clearAllRecordHistoryRaw,
  clearRestoredHistory as clearRestoredHistoryRaw,
  collectMediaIdsReferencedInHistory,
  createHistoryBatchId,
  ensureRecordHistoryTable,
  purgeHistoryEntries as purgeHistoryEntriesRaw,
  readRecordHistory,
  recordCategoryDelete,
  recordCategoryUpdate,
  recordPayeeDelete,
  recordPayeeUpdate,
  recordRateDelete,
  recordRateUpdate,
  recordTxDelete,
  recordTxUpdate,
  restoreHistoryBatch,
  restoreHistoryEntry,
} from './recordHistory';

export const REQUIRED_TABLES = [
  'tblData20252026',
  'tblPayees',
  'tblCategory',
  'tblRsDollarExchange',
] as const;

export const MEDIA_ASSETS_TABLE = 'tblMediaAssets' as const;
export const CAR_SYNC_META_TABLE = 'tblCarSyncMeta' as const;
export const CAR_SYNC_BASELINE_TABLE = 'tblCarSyncBaseline' as const;
export { RECORD_HISTORY_TABLE, restoreHistoryEntry, restoreHistoryBatch };

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

export function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: () => wasmUrl,
    });
  }
  return sqlJsPromise;
}

export function queryRows<T extends Record<string, unknown>>(db: Database, sql: string, params: (string | number | null)[] = []): T[] {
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

export function getTableNames(db: Database): string[] {
  const rows = queryRows<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
  );
  return rows.map((r) => String(r.name));
}

export function getExtraTables(db: Database): string[] {
  const knownLower = new Set([
    ...REQUIRED_TABLES.map((t) => t.toLowerCase()),
    MEDIA_ASSETS_TABLE.toLowerCase(),
    RECORD_HISTORY_TABLE.toLowerCase(),
    CAR_SYNC_META_TABLE.toLowerCase(),
    CAR_SYNC_BASELINE_TABLE.toLowerCase(),
  ]);
  return getTableNames(db).filter((name) => !knownLower.has(name.toLowerCase()));
}

export function validateRequiredTables(db: Database): string[] {
  const existingLower = new Set(getTableNames(db).map((t) => t.toLowerCase()));
  return REQUIRED_TABLES.filter((req) => !existingLower.has(req.toLowerCase()));
}

/**
 * Ensures a core table's identity column is defined as `INTEGER PRIMARY KEY AUTOINCREMENT`
 * so SQLite automatically increments it by +1 for every new row when omitted on INSERT.
 * Migrates legacy/Access-converted schemas (e.g., `INT NOT NULL`, `NUMERIC PRIMARY KEY`,
 * non-rowid PKs, or missing `AUTOINCREMENT`) while preserving all existing IDs, rows,
 * extra columns, and indexes.
 */
function hasIntegerPrimaryKeyAutoincrement(
  tableSql: string,
  pragmaRows: Array<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>,
  pkColName: string
): boolean {
  const pkCols = pragmaRows.filter((c) => Number(c.pk) > 0);
  if (pkCols.length !== 1) return false;
  const pkCol = pkCols[0];
  if (String(pkCol.name).toLowerCase() !== pkColName.toLowerCase()) return false;
  if (String(pkCol.type ?? '').trim().toUpperCase() !== 'INTEGER') return false;
  if (/\bWITHOUT\s+ROWID\b/i.test(tableSql)) return false;
  return /\bAUTOINCREMENT\b/i.test(tableSql);
}

export function ensureTableAutoIncrement(
  db: Database,
  tableName: string,
  pkColName: string,
  extraTableConstraints: string[] = []
): boolean {
  const tableMeta = queryRows<{ name: string; sql: string | null }>(
    db,
    `SELECT name, sql FROM sqlite_master WHERE type = 'table' AND LOWER(name) = LOWER(?)`,
    [tableName]
  );
  if (tableMeta.length === 0) return false;

  const actualTableName = String(tableMeta[0].name);
  const tableSql = String(tableMeta[0].sql ?? '');
  const safeTable = quoteSqliteIdentifier(actualTableName);

  const pragmaRows = queryRows<{
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
  }>(db, `PRAGMA table_info(${safeTable})`);

  if (hasIntegerPrimaryKeyAutoincrement(tableSql, pragmaRows, pkColName)) {
    return false;
  }

  const fkState = queryRows<{ foreign_keys: number }>(db, `PRAGMA foreign_keys`);
  const fkWasOn = Number(fkState[0]?.foreign_keys ?? 0) === 1;
  if (fkWasOn) {
    db.run(`PRAGMA foreign_keys = OFF`);
  }

  const existingIndexes = queryRows<{ name: string; sql: string | null }>(
    db,
    `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND LOWER(tbl_name) = LOWER(?) AND sql IS NOT NULL`,
    [actualTableName]
  );

  const tempTableName = `__meridian_migrate_${actualTableName}`;
  const safeTemp = quoteSqliteIdentifier(tempTableName);

  const existingPkCol = pragmaRows.find(
    (c) => String(c.name).toLowerCase() === pkColName.toLowerCase()
  );
  const actualPkColName = existingPkCol ? String(existingPkCol.name) : pkColName;

  const targetCols = existingPkCol
    ? pragmaRows.map((c) => String(c.name))
    : [actualPkColName, ...pragmaRows.map((c) => String(c.name))];

  const colDefs: string[] = [];
  if (!existingPkCol) {
    colDefs.push(`${quoteSqliteIdentifier(actualPkColName)} INTEGER PRIMARY KEY AUTOINCREMENT`);
  }
  for (const col of pragmaRows) {
    const colName = String(col.name);
    if (colName.toLowerCase() === pkColName.toLowerCase()) {
      colDefs.push(`${quoteSqliteIdentifier(colName)} INTEGER PRIMARY KEY AUTOINCREMENT`);
    } else {
      const colType = String(col.type ?? '').trim() || 'TEXT';
      const dfltClause =
        col.dflt_value !== null && col.dflt_value !== undefined
          ? ` DEFAULT ${String(col.dflt_value)}`
          : '';
      colDefs.push(`${quoteSqliteIdentifier(colName)} ${colType}${dfltClause}`);
    }
  }
  for (const constraint of extraTableConstraints) {
    colDefs.push(constraint);
  }

  db.run('BEGIN TRANSACTION');
  try {
    db.run(`DROP TABLE IF EXISTS ${safeTemp}`);
    db.run(`CREATE TABLE ${safeTemp} (${colDefs.join(', ')})`);

    const existingRows = queryRows<Record<string, unknown>>(db, `SELECT * FROM ${safeTable}`);
    let maxId = 0;
    if (existingPkCol) {
      for (const row of existingRows) {
        const raw = row[actualPkColName];
        const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
        if (Number.isInteger(num) && num > maxId) {
          maxId = num;
        }
      }
    }

    const usedIds = new Set<number>();
    const placeholders = targetCols.map(() => '?').join(', ');
    const quotedCols = targetCols.map((c) => quoteSqliteIdentifier(c)).join(', ');
    const insertStmt = db.prepare(`INSERT INTO ${safeTemp} (${quotedCols}) VALUES (${placeholders})`);

    for (const row of existingRows) {
      let assignedId: number;
      if (existingPkCol) {
        const raw = row[actualPkColName];
        const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
        if (Number.isInteger(num) && num > 0 && !usedIds.has(num)) {
          assignedId = num;
        } else {
          assignedId = ++maxId;
        }
      } else {
        assignedId = ++maxId;
      }
      usedIds.add(assignedId);

      const values: (string | number | Uint8Array | null)[] = targetCols.map((colName) => {
        if (colName.toLowerCase() === actualPkColName.toLowerCase()) {
          return assignedId;
        }
        const val = row[colName];
        if (val === undefined) return null;
        return val as string | number | Uint8Array | null;
      });
      insertStmt.run(values);
    }
    insertStmt.free();

    db.run(`DROP TABLE ${safeTable}`);
    db.run(`ALTER TABLE ${safeTemp} RENAME TO ${safeTable}`);

    for (const idx of existingIndexes) {
      if (idx.sql) {
        try {
          db.run(idx.sql);
        } catch {
          // Ignore incompatible legacy indexes after column type upgrade
        }
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  } finally {
    if (fkWasOn) {
      db.run(`PRAGMA foreign_keys = ON`);
    }
  }

  return true;
}

export function ensureCoreTablesAutoIncrement(db: Database): void {
  ensureTableAutoIncrement(db, 'tblPayees', 'PayeeID');
  ensureTableAutoIncrement(db, 'tblCategory', 'CategoryID');
  ensureTableAutoIncrement(db, 'tblRsDollarExchange', 'RecNo');
  ensureTableAutoIncrement(db, 'tblData20252026', 'RecNo', [
    'FOREIGN KEY (PayeeName) REFERENCES tblPayees(PayeeID)',
    'FOREIGN KEY (Category) REFERENCES tblCategory(CategoryID)',
  ]);
}

function hasMediaAssetsTable(db: Database): boolean {
  const rows = queryRows<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type='table' AND LOWER(name) = LOWER(?)`,
    [MEDIA_ASSETS_TABLE]
  );
  return rows.length > 0;
}

export function ensureMediaAssetsTable(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS tblMediaAssets (
      MediaID INTEGER PRIMARY KEY AUTOINCREMENT,
      ContentHash TEXT NOT NULL UNIQUE,
      FileName TEXT,
      MimeType TEXT,
      DataUrl TEXT NOT NULL,
      ByteSize INTEGER NOT NULL DEFAULT 0,
      CreatedAt TEXT
    );
  `);
}

function upsertMediaAsset(db: Database, item: { name: string; dataUrl: string }): number {
  ensureMediaAssetsTable(db);
  const cleanUrl = item.dataUrl.trim();
  const baseHash = computeImageContentHash(cleanUrl);

  const existingRows = queryRows<{ MediaID: number; ContentHash: string; DataUrl: string }>(
    db,
    `SELECT MediaID, ContentHash, DataUrl FROM tblMediaAssets WHERE ContentHash = ? OR ContentHash LIKE ?`,
    [baseHash, `${baseHash}_%`]
  );

  for (const row of existingRows) {
    if (String(row.DataUrl ?? '').trim() === cleanUrl) {
      return Math.trunc(safeNumeric(row.MediaID));
    }
  }

  const usedHashes = new Set(existingRows.map((r) => String(r.ContentHash ?? '')));
  let candidateHash = baseHash;
  let suffix = 2;
  while (usedHashes.has(candidateHash)) {
    candidateHash = `${baseHash}_${suffix}`;
    suffix += 1;
  }

  db.run(
    `INSERT INTO tblMediaAssets (ContentHash, FileName, MimeType, DataUrl, ByteSize, CreatedAt)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      candidateHash,
      item.name.slice(0, 120),
      extractMimeFromDataUrl(cleanUrl),
      cleanUrl,
      estimateDataUrlByteSize(cleanUrl),
      new Date().toISOString(),
    ]
  );
  const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
  return Math.trunc(safeNumeric(res[0]?.id));
}

export function normalizeNote2ForStorage(db: Database, rawNote2: string | null | undefined): string {
  const str = rawNote2 ?? '';
  const parsed = parseNote2Raw(str);
  if (!parsed.isStructured) {
    return str;
  }
  if (parsed.entries.length === 0) {
    return parsed.text.trim();
  }

  const refs: Array<{ id: string; name: string; mediaId: number }> = [];
  for (const entry of parsed.entries) {
    if (entry.dataUrl) {
      const mediaId = upsertMediaAsset(db, { name: entry.name, dataUrl: entry.dataUrl });
      if (mediaId > 0) {
        refs.push({ id: entry.id, name: entry.name, mediaId });
      }
    } else if (entry.mediaId !== undefined && entry.mediaId > 0) {
      refs.push({ id: entry.id, name: entry.name, mediaId: entry.mediaId });
    }
  }
  return serializeNote2MediaRefs(parsed.text, refs);
}

export function pruneUnusedMediaAssets(db: Database): number {
  if (!hasMediaAssetsTable(db)) return 0;

  const noteRows = queryRows<{ Note2: string | null }>(
    db,
    `SELECT Note2 FROM tblData20252026 WHERE Note2 LIKE '%_meridianNote2%'`
  );
  const referencedIds = new Set<number>();
  for (const row of noteRows) {
    const parsed = parseNote2Raw(row.Note2);
    for (const entry of parsed.entries) {
      if (entry.mediaId !== undefined && entry.mediaId > 0) {
        referencedIds.add(entry.mediaId);
      }
    }
  }

  const historyMediaIds = collectMediaIdsReferencedInHistory(db);
  for (const id of historyMediaIds) {
    referencedIds.add(id);
  }

  const allMedia = queryRows<{ MediaID: number }>(db, `SELECT MediaID FROM tblMediaAssets`);
  let pruned = 0;
  for (const m of allMedia) {
    const id = Math.trunc(safeNumeric(m.MediaID));
    if (id > 0 && !referencedIds.has(id)) {
      db.run(`DELETE FROM tblMediaAssets WHERE MediaID = ?`, [id]);
      pruned += 1;
    }
  }
  return pruned;
}

/**
 * Normalizes MM/DD/YYYY -> YYYY-MM-DD and #REF!/null numeric values -> 0
 * ONLY in the four target schema tables, preserving all other tables untouched.
 */
export function normalizeLoadedDatabase(db: Database): void {
  ensureCoreTablesAutoIncrement(db);
  ensureMediaAssetsTable(db);
  ensureRecordHistoryTable(db);

  db.run('BEGIN TRANSACTION');
  try {
    // Normalize tblData20252026
    const txRows = queryRows<Record<string, unknown>>(
      db,
      `SELECT RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2 FROM tblData20252026`
    );
    const updateTx = db.prepare(
      `UPDATE tblData20252026
       SET TransDate = ?, PayeeName = ?, Category = ?, RsDollar = ?, Amount = ?, AmountInDollar = ?, Note1 = ?, Note2 = ?
       WHERE RecNo = ?`
    );

    for (const r of txRows) {
      const recNo = Math.trunc(safeNumeric(r.RecNo));
      const normDate = normalizeDateToISO(r.TransDate);
      const payeeId = Math.trunc(safeNumeric(r.PayeeName));
      const catId = Math.trunc(safeNumeric(r.Category));
      const rawCur = String(r.RsDollar ?? '').trim();
      const currency: CurrencyCode = rawCur === '$' ? '$' : 'Rs';
      const amt = safeNumeric(r.Amount);
      const amtUsd = safeNumeric(r.AmountInDollar);
      const note1 = r.Note1 === null || r.Note1 === undefined || String(r.Note1).toUpperCase() === '#REF!' ? '' : String(r.Note1);
      const rawNote2 = r.Note2 === null || r.Note2 === undefined || String(r.Note2).toUpperCase() === '#REF!' ? '' : String(r.Note2);
      const note2 = rawNote2.trim().startsWith('{')
        ? normalizeNote2ForStorage(db, rawNote2)
        : rawNote2;

      const needsUpdate =
        normDate !== String(r.TransDate ?? '') ||
        payeeId !== r.PayeeName ||
        catId !== r.Category ||
        currency !== rawCur ||
        amt !== r.Amount ||
        amtUsd !== r.AmountInDollar ||
        note1 !== (r.Note1 ?? '') ||
        note2 !== (r.Note2 ?? '');

      if (needsUpdate) {
        updateTx.run([normDate, payeeId, catId, currency, amt, amtUsd, note1, note2, recNo]);
      }
    }
    updateTx.free();

    // Normalize tblRsDollarExchange
    const rateRows = queryRows<Record<string, unknown>>(
      db,
      `SELECT RecNo, ExhDate, Dollar, Rupees FROM tblRsDollarExchange`
    );
    const updateRate = db.prepare(
      `UPDATE tblRsDollarExchange SET ExhDate = ?, Dollar = ?, Rupees = ? WHERE RecNo = ?`
    );
    for (const r of rateRows) {
      const recNo = Math.trunc(safeNumeric(r.RecNo));
      const normDate = normalizeDateToISO(r.ExhDate);
      const dollar = safeNumeric(r.Dollar) || 1;
      const rupees = safeNumeric(r.Rupees);

      if (normDate !== String(r.ExhDate ?? '') || dollar !== r.Dollar || rupees !== r.Rupees) {
        updateRate.run([normDate, dollar, rupees, recNo]);
      }
    }
    updateRate.free();

    // Ensure tblPayees has PayeeCategoryTags column and normalize numeric fields
    const payeeCols = queryRows<{ name: string }>(db, `PRAGMA table_info(tblPayees)`);
    const hasPayeeTagsCol = payeeCols.some(
      (c) => String(c.name).toLowerCase() === 'payeecategorytags'
    );
    if (!hasPayeeTagsCol) {
      db.run(`ALTER TABLE tblPayees ADD COLUMN PayeeCategoryTags TEXT`);
    }

    const payeeRows = queryRows<Record<string, unknown>>(
      db,
      `SELECT PayeeID, PayeeName, PayeeCategory, Type, SubPayee1, SubPayee2 FROM tblPayees`
    );
    const updatePayee = db.prepare(
      `UPDATE tblPayees SET PayeeName = ?, PayeeCategory = ?, Type = ?, SubPayee1 = ?, SubPayee2 = ? WHERE PayeeID = ?`
    );
    for (const r of payeeRows) {
      const id = Math.trunc(safeNumeric(r.PayeeID));
      const name = r.PayeeName === null || r.PayeeName === undefined ? '' : String(r.PayeeName);
      const pCat = Math.trunc(safeNumeric(r.PayeeCategory));
      const pType = r.Type === null || r.Type === undefined ? '' : String(r.Type);
      const sub1 = r.SubPayee1 === null || r.SubPayee1 === undefined ? '' : String(r.SubPayee1);
      const sub2 = r.SubPayee2 === null || r.SubPayee2 === undefined ? '' : String(r.SubPayee2);
      if (
        pCat !== r.PayeeCategory ||
        name !== (r.PayeeName ?? '') ||
        pType !== (r.Type ?? '') ||
        sub1 !== (r.SubPayee1 ?? '') ||
        sub2 !== (r.SubPayee2 ?? '')
      ) {
        updatePayee.run([name, pCat, pType, sub1, sub2, id]);
      }
    }
    updatePayee.free();

    // Ensure tblCategory has FlowType column and normalize/backfill values
    const catCols = queryRows<{ name: string }>(db, `PRAGMA table_info(tblCategory)`);
    const hasFlowTypeCol = catCols.some((c) => String(c.name).toLowerCase() === 'flowtype');
    if (!hasFlowTypeCol) {
      db.run(`ALTER TABLE tblCategory ADD COLUMN FlowType TEXT`);
    }

    const catRows = queryRows<Record<string, unknown>>(
      db,
      `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType FROM tblCategory`
    );
    const updateCat = db.prepare(
      `UPDATE tblCategory SET CategoryName = ?, SubCategory1 = ?, SubCategory2 = ?, ParentID = ?, FlowType = ? WHERE CategoryID = ?`
    );
    for (const r of catRows) {
      const id = Math.trunc(safeNumeric(r.CategoryID));
      const name = r.CategoryName === null || r.CategoryName === undefined ? '' : String(r.CategoryName);
      const sub1 = r.SubCategory1 === null || r.SubCategory1 === undefined ? '' : String(r.SubCategory1);
      const sub2 = r.SubCategory2 === null || r.SubCategory2 === undefined ? '' : String(r.SubCategory2);
      const parentId = Math.trunc(safeNumeric(r.ParentID));
      const normalizedFlow = resolveExplicitOrCanonicalFlowType(r.FlowType, {
        CategoryName: name,
        SubCategory1: sub1,
      });
      if (
        parentId !== r.ParentID ||
        name !== (r.CategoryName ?? '') ||
        sub1 !== (r.SubCategory1 ?? '') ||
        sub2 !== (r.SubCategory2 ?? '') ||
        normalizedFlow !== r.FlowType
      ) {
        updateCat.run([name, sub1, sub2, parentId, normalizedFlow, id]);
      }
    }
    updateCat.free();

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  cleanupPersonalUseCamryFromCarBusiness(db);
  ensureCarCategoriesAndAutoAssign(db, { autoAssignIfCreated: true });
  ensureCarMaintenanceSubcategoriesAndClassify(db, {
    autoClassifyExisting: true,
    onlyIfCreated: true,
  });
  ensureHouseConstructionForBhariaEnclave(db);
  ensurePlotInvestmentForRazaAli(db);
}

export function openDatabaseFromBytes(SQL: SqlJsStatic, bytes: Uint8Array): Database {
  const db = new SQL.Database(bytes);
  const missing = validateRequiredTables(db);
  if (missing.length > 0) {
    db.close();
    throw new Error(
      `Uploaded SQLite file is missing required table(s): ${missing.join(', ')}. Expected tblData20252026, tblPayees, tblCategory, and tblRsDollarExchange.`
    );
  }
  normalizeLoadedDatabase(db);
  return db;
}

export function readLedgerSnapshot(db: Database): LedgerSnapshot {
  const mediaMap = new Map<number, string>();
  if (hasMediaAssetsTable(db)) {
    const mediaRows = queryRows<{ MediaID: number; DataUrl: string }>(
      db,
      `SELECT MediaID, DataUrl FROM tblMediaAssets`
    );
    for (const m of mediaRows) {
      const id = Math.trunc(safeNumeric(m.MediaID));
      const url = m.DataUrl ? String(m.DataUrl) : '';
      if (id > 0 && url) {
        mediaMap.set(id, url);
      }
    }
  }

  const rawTx = queryRows<Record<string, unknown>>(
    db,
    `SELECT RecNo, TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2
     FROM tblData20252026
     ORDER BY TransDate DESC, RecNo DESC`
  );

  const transactions: TransactionRow[] = rawTx.map((r) => {
    const rawNote2 = r.Note2 ? String(r.Note2) : '';
    const hydratedNote2 =
      mediaMap.size > 0 && rawNote2.trim().startsWith('{')
        ? hydrateNote2FromMediaMap(rawNote2, mediaMap)
        : rawNote2;
    return {
      RecNo: Math.trunc(safeNumeric(r.RecNo)),
      TransDate: normalizeDateToISO(r.TransDate),
      PayeeName: Math.trunc(safeNumeric(r.PayeeName)),
      Category: Math.trunc(safeNumeric(r.Category)),
      RsDollar: String(r.RsDollar ?? '').trim() === '$' ? '$' : 'Rs',
      Amount: safeNumeric(r.Amount),
      AmountInDollar: safeNumeric(r.AmountInDollar),
      Note1: r.Note1 ? String(r.Note1) : '',
      Note2: hydratedNote2,
    };
  });

  ensurePayeeCategoryTagsColumn(db);
  const rawPayees = queryRows<Record<string, unknown>>(
    db,
    `SELECT PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2
     FROM tblPayees
     ORDER BY PayeeName COLLATE NOCASE ASC, PayeeID ASC`
  );

  const payees: PayeeRow[] = rawPayees.map((r) => ({
    PayeeID: Math.trunc(safeNumeric(r.PayeeID)),
    PayeeName: r.PayeeName ? String(r.PayeeName) : '',
    PayeeCategory: Math.trunc(safeNumeric(r.PayeeCategory)),
    PayeeCategoryTags: parsePayeeCategoryTags(r.PayeeCategoryTags),
    Type: r.Type ? String(r.Type) : '',
    SubPayee1: r.SubPayee1 ? String(r.SubPayee1) : '',
    SubPayee2: r.SubPayee2 ? String(r.SubPayee2) : '',
  }));

  const rawCategories = queryRows<Record<string, unknown>>(
    db,
    `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType
     FROM tblCategory
     ORDER BY CategoryName COLLATE NOCASE ASC, CategoryID ASC`
  );

  const categories: CategoryRow[] = rawCategories.map((r) => {
    const CategoryName = r.CategoryName ? String(r.CategoryName) : '';
    const SubCategory1 = r.SubCategory1 ? String(r.SubCategory1) : '';
    const SubCategory2 = r.SubCategory2 ? String(r.SubCategory2) : '';
    const FlowType = resolveExplicitOrCanonicalFlowType(r.FlowType, {
      CategoryName,
      SubCategory1,
    });
    return {
      CategoryID: Math.trunc(safeNumeric(r.CategoryID)),
      CategoryName,
      SubCategory1,
      SubCategory2,
      ParentID: Math.trunc(safeNumeric(r.ParentID)),
      FlowType,
    };
  });

  const rawRates = queryRows<Record<string, unknown>>(
    db,
    `SELECT RecNo, ExhDate, Dollar, Rupees
     FROM tblRsDollarExchange
     ORDER BY ExhDate DESC, RecNo DESC`
  );

  const exchangeRates: ExchangeRateRow[] = rawRates.map((r) => ({
    RecNo: Math.trunc(safeNumeric(r.RecNo)),
    ExhDate: normalizeDateToISO(r.ExhDate),
    Dollar: safeNumeric(r.Dollar) || 1,
    Rupees: safeNumeric(r.Rupees),
  }));

  return {
    transactions,
    payees,
    categories,
    exchangeRates,
    recordHistory: readRecordHistory(db),
    extraTables: getExtraTables(db),
  };
}

// --- CRUD Operations ---

export interface TransactionInput {
  TransDate: string;
  PayeeName: number;
  Category: number;
  RsDollar: CurrencyCode;
  Amount: number;
  AmountInDollar: number;
  Note1: string;
  Note2: string;
}

export function insertTransaction(db: Database, input: TransactionInput): number {
  ensureTableAutoIncrement(db, 'tblData20252026', 'RecNo', [
    'FOREIGN KEY (PayeeName) REFERENCES tblPayees(PayeeID)',
    'FOREIGN KEY (Category) REFERENCES tblCategory(CategoryID)',
  ]);
  const normDate = normalizeDateToISO(input.TransDate);
  const normalizedNote2 = normalizeNote2ForStorage(db, input.Note2 ?? '');
  db.run(
    `INSERT INTO tblData20252026 (TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      normDate,
      Math.trunc(input.PayeeName),
      Math.trunc(input.Category),
      input.RsDollar,
      safeNumeric(input.Amount),
      safeNumeric(input.AmountInDollar),
      input.Note1 ?? '',
      normalizedNote2,
    ]
  );
  const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
  return res[0]?.id ?? 0;
}

export function bulkInsertTransactions(db: Database, inputs: TransactionInput[]): number[] {
  if (inputs.length === 0) return [];
  ensureTableAutoIncrement(db, 'tblData20252026', 'RecNo', [
    'FOREIGN KEY (PayeeName) REFERENCES tblPayees(PayeeID)',
    'FOREIGN KEY (Category) REFERENCES tblCategory(CategoryID)',
  ]);
  ensureMediaAssetsTable(db);

  const insertedIds: number[] = [];
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(
      `INSERT INTO tblData20252026 (TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const input of inputs) {
      const normDate = normalizeDateToISO(input.TransDate);
      const normalizedNote2 = normalizeNote2ForStorage(db, input.Note2 ?? '');
      stmt.run([
        normDate,
        Math.trunc(input.PayeeName),
        Math.trunc(input.Category),
        input.RsDollar,
        safeNumeric(input.Amount),
        safeNumeric(input.AmountInDollar),
        input.Note1 ?? '',
        normalizedNote2,
      ]);
      const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      insertedIds.push(idRes[0]?.id ?? 0);
    }

    stmt.free();
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return insertedIds;
}

export function updateTransaction(db: Database, recNo: number, input: TransactionInput): void {
  const cleanRecNo = Math.trunc(recNo);
  const before = captureTxSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  const normDate = normalizeDateToISO(input.TransDate);
  const normalizedNote2 = normalizeNote2ForStorage(db, input.Note2 ?? '');
  db.run(
    `UPDATE tblData20252026
     SET TransDate = ?, PayeeName = ?, Category = ?, RsDollar = ?, Amount = ?, AmountInDollar = ?, Note1 = ?, Note2 = ?
     WHERE RecNo = ?`,
    [
      normDate,
      Math.trunc(input.PayeeName),
      Math.trunc(input.Category),
      input.RsDollar,
      safeNumeric(input.Amount),
      safeNumeric(input.AmountInDollar),
      input.Note1 ?? '',
      normalizedNote2,
      cleanRecNo,
    ]
  );
  const after = captureTxSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  recordTxUpdate(db, before, after, 'Edit Transaction');
  pruneUnusedMediaAssets(db);
}

export function updateTransactionInlineFK(
  db: Database,
  recNo: number,
  column: 'PayeeName' | 'Category',
  fkId: number
): void {
  const cleanRecNo = Math.trunc(recNo);
  const before = captureTxSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  const sql =
    column === 'PayeeName'
      ? `UPDATE tblData20252026 SET PayeeName = ? WHERE RecNo = ?`
      : `UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`;
  db.run(sql, [Math.trunc(fkId), cleanRecNo]);
  const after = captureTxSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  recordTxUpdate(
    db,
    before,
    after,
    column === 'PayeeName' ? 'Inline Payee Change' : 'Inline Category Change'
  );
}

export function deleteTransaction(
  db: Database,
  recNo: number,
  actionSource = 'Delete Transaction'
): void {
  const cleanRecNo = Math.trunc(recNo);
  const before = captureTxSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  db.run(`DELETE FROM tblData20252026 WHERE RecNo = ?`, [cleanRecNo]);
  recordTxDelete(db, before, actionSource);
  pruneUnusedMediaAssets(db);
}

// Payees CRUD
export function parsePayeeCategoryTags(raw: unknown): number[] {
  if (raw === null || raw === undefined) return [];
  const str = String(raw).trim();
  if (!str) return [];
  const parts = str.startsWith('[')
    ? (() => {
        try {
          const parsed = JSON.parse(str);
          return Array.isArray(parsed) ? parsed.map(String) : [];
        } catch {
          return str.split(/[,;|]/);
        }
      })()
    : str.split(/[,;|]/);
  const seen = new Set<number>();
  const result: number[] = [];
  for (const part of parts) {
    const id = Math.trunc(safeNumeric(part));
    if (id > 0 && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function serializePayeeCategoryTags(tags: number[] | undefined): string {
  if (!tags || tags.length === 0) return '';
  const seen = new Set<number>();
  const clean: number[] = [];
  for (const raw of tags) {
    const id = Math.trunc(safeNumeric(raw));
    if (id > 0 && !seen.has(id)) {
      seen.add(id);
      clean.push(id);
    }
  }
  return clean.join(',');
}

export function ensurePayeeCategoryTagsColumn(db: Database): boolean {
  const payeeCols = queryRows<{ name: string }>(db, `PRAGMA table_info(tblPayees)`);
  const exists = payeeCols.some((c) => String(c.name).toLowerCase() === 'payeecategorytags');
  if (!exists) {
    db.run(`ALTER TABLE tblPayees ADD COLUMN PayeeCategoryTags TEXT`);
    return false;
  }
  return true;
}

export interface PayeeInput {
  PayeeName: string;
  PayeeCategory: number;
  PayeeCategoryTags?: number[];
  Type: string;
  SubPayee1: string;
  SubPayee2: string;
}

export function insertPayee(db: Database, input: PayeeInput): number {
  ensureTableAutoIncrement(db, 'tblPayees', 'PayeeID');
  ensurePayeeCategoryTagsColumn(db);
  const tagsStr = serializePayeeCategoryTags(input.PayeeCategoryTags);
  db.run(
    `INSERT INTO tblPayees (PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      input.PayeeName.trim(),
      Math.trunc(safeNumeric(input.PayeeCategory)),
      tagsStr,
      input.Type.trim(),
      input.SubPayee1.trim(),
      input.SubPayee2.trim(),
    ]
  );
  const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
  const newId = Math.trunc(safeNumeric(res[0]?.id));
  if (input.PayeeCategoryTags === undefined && newId > 0) {
    ensureCarCategoriesAndAutoAssign(db, { autoAssignIfCreated: false });
    ensureHouseConstructionForBhariaEnclave(db);
    ensurePlotInvestmentForRazaAli(db);
  }
  return newId;
}

export function updatePayee(db: Database, payeeId: number, input: PayeeInput): void {
  ensurePayeeCategoryTagsColumn(db);
  const cleanId = Math.trunc(payeeId);
  const before = capturePayeeSnapshots(db, [cleanId]).get(cleanId);
  const tagsStr =
    input.PayeeCategoryTags !== undefined
      ? serializePayeeCategoryTags(input.PayeeCategoryTags)
      : (() => {
          const cur = queryRows<{ PayeeCategoryTags: string | null }>(
            db,
            `SELECT PayeeCategoryTags FROM tblPayees WHERE PayeeID = ?`,
            [cleanId]
          );
          return cur[0]?.PayeeCategoryTags ? String(cur[0].PayeeCategoryTags) : '';
        })();

  db.run(
    `UPDATE tblPayees
     SET PayeeName = ?, PayeeCategory = ?, PayeeCategoryTags = ?, Type = ?, SubPayee1 = ?, SubPayee2 = ?
     WHERE PayeeID = ?`,
    [
      input.PayeeName.trim(),
      Math.trunc(safeNumeric(input.PayeeCategory)),
      tagsStr,
      input.Type.trim(),
      input.SubPayee1.trim(),
      input.SubPayee2.trim(),
      cleanId,
    ]
  );
  const after = capturePayeeSnapshots(db, [cleanId]).get(cleanId);
  recordPayeeUpdate(db, before, after, 'Edit Payee');
}

export function getPayeeUsageCount(db: Database, payeeId: number): number {
  const res = queryRows<{ cnt: number }>(
    db,
    `SELECT COUNT(*) AS cnt FROM tblData20252026 WHERE PayeeName = ?`,
    [Math.trunc(payeeId)]
  );
  return Math.trunc(safeNumeric(res[0]?.cnt));
}

export function deletePayeeSafe(db: Database, payeeId: number): { deleted: boolean; usageCount: number } {
  const cleanId = Math.trunc(payeeId);
  const usageCount = getPayeeUsageCount(db, cleanId);
  if (usageCount > 0) {
    return { deleted: false, usageCount };
  }
  const before = capturePayeeSnapshots(db, [cleanId]).get(cleanId);
  db.run(`DELETE FROM tblPayees WHERE PayeeID = ?`, [cleanId]);
  recordPayeeDelete(db, before, 'Delete Payee');
  return { deleted: true, usageCount: 0 };
}

// Categories CRUD
export interface CategoryInput {
  CategoryName: string;
  SubCategory1: string;
  SubCategory2: string;
  ParentID: number;
  FlowType?: CategoryFlowType;
}

export function insertCategory(db: Database, input: CategoryInput): number {
  ensureTableAutoIncrement(db, 'tblCategory', 'CategoryID');
  const flowType: CategoryFlowType = normalizeCategoryFlowType(input.FlowType) ?? 'unassigned';
  db.run(
    `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
     VALUES (?, ?, ?, ?, ?)`,
    [
      input.CategoryName.trim(),
      input.SubCategory1.trim(),
      input.SubCategory2.trim(),
      Math.trunc(safeNumeric(input.ParentID)),
      flowType,
    ]
  );
  const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
  return res[0]?.id ?? 0;
}

export function updateCategory(db: Database, categoryId: number, input: CategoryInput): void {
  const cleanId = Math.trunc(categoryId);
  const before = captureCategorySnapshots(db, [cleanId]).get(cleanId);
  const flowType: CategoryFlowType = normalizeCategoryFlowType(input.FlowType) ?? 'unassigned';
  db.run(
    `UPDATE tblCategory
     SET CategoryName = ?, SubCategory1 = ?, SubCategory2 = ?, ParentID = ?, FlowType = ?
     WHERE CategoryID = ?`,
    [
      input.CategoryName.trim(),
      input.SubCategory1.trim(),
      input.SubCategory2.trim(),
      Math.trunc(safeNumeric(input.ParentID)),
      flowType,
      cleanId,
    ]
  );
  const after = captureCategorySnapshots(db, [cleanId]).get(cleanId);
  recordCategoryUpdate(db, before, after, 'Edit Category');
}

export function updateCategoryFlowType(
  db: Database,
  categoryId: number,
  flowType: CategoryFlowType
): void {
  const cleanId = Math.trunc(categoryId);
  const before = captureCategorySnapshots(db, [cleanId]).get(cleanId);
  db.run(`UPDATE tblCategory SET FlowType = ? WHERE CategoryID = ?`, [flowType, cleanId]);
  const after = captureCategorySnapshots(db, [cleanId]).get(cleanId);
  recordCategoryUpdate(db, before, after, 'Update Category Flow Type');
}

export function bulkUpdateCategoryFlowTypes(
  db: Database,
  updates: Array<{ categoryId: number; flowType: CategoryFlowType }>
): number {
  if (updates.length === 0) return 0;
  let updated = 0;
  const ids = updates.map((u) => Math.trunc(u.categoryId));
  const beforeMap = captureCategorySnapshots(db, ids);
  const batchId = createHistoryBatchId('flow');
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(`UPDATE tblCategory SET FlowType = ? WHERE CategoryID = ?`);
    for (const u of updates) {
      stmt.run([u.flowType, Math.trunc(u.categoryId)]);
      updated += 1;
    }
    stmt.free();
    const afterMap = captureCategorySnapshots(db, ids);
    for (const id of ids) {
      recordCategoryUpdate(
        db,
        beforeMap.get(id),
        afterMap.get(id),
        'Bulk Update Flow Types',
        batchId
      );
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return updated;
}

export function getCategoryUsageCount(db: Database, categoryId: number): number {
  const res = queryRows<{ cnt: number }>(
    db,
    `SELECT COUNT(*) AS cnt FROM tblData20252026 WHERE Category = ?`,
    [Math.trunc(categoryId)]
  );
  return Math.trunc(safeNumeric(res[0]?.cnt));
}

export function deleteCategorySafe(db: Database, categoryId: number): { deleted: boolean; usageCount: number } {
  const cleanId = Math.trunc(categoryId);
  const usageCount = getCategoryUsageCount(db, cleanId);
  if (usageCount > 0) {
    return { deleted: false, usageCount };
  }
  const before = captureCategorySnapshots(db, [cleanId]).get(cleanId);
  db.run(`DELETE FROM tblCategory WHERE CategoryID = ?`, [cleanId]);
  recordCategoryDelete(db, before, 'Delete Category');
  return { deleted: true, usageCount: 0 };
}

// Exchange Rates CRUD
export interface ExchangeRateInput {
  ExhDate: string;
  Dollar: number;
  Rupees: number;
}

export function insertExchangeRate(db: Database, input: ExchangeRateInput): number {
  ensureTableAutoIncrement(db, 'tblRsDollarExchange', 'RecNo');
  const normDate = normalizeDateToISO(input.ExhDate);
  db.run(
    `INSERT INTO tblRsDollarExchange (ExhDate, Dollar, Rupees) VALUES (?, ?, ?)`,
    [normDate, safeNumeric(input.Dollar) || 1, safeNumeric(input.Rupees)]
  );
  const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
  return res[0]?.id ?? 0;
}

export function updateExchangeRate(db: Database, recNo: number, input: ExchangeRateInput): void {
  const cleanRecNo = Math.trunc(recNo);
  const before = captureRateSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  const normDate = normalizeDateToISO(input.ExhDate);
  db.run(
    `UPDATE tblRsDollarExchange SET ExhDate = ?, Dollar = ?, Rupees = ? WHERE RecNo = ?`,
    [normDate, safeNumeric(input.Dollar) || 1, safeNumeric(input.Rupees), cleanRecNo]
  );
  const after = captureRateSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  recordRateUpdate(db, before, after, 'Edit Exchange Rate');
}

export function deleteExchangeRate(db: Database, recNo: number): void {
  const cleanRecNo = Math.trunc(recNo);
  const before = captureRateSnapshots(db, [cleanRecNo]).get(cleanRecNo);
  db.run(`DELETE FROM tblRsDollarExchange WHERE RecNo = ?`, [cleanRecNo]);
  recordRateDelete(db, before, 'Delete Exchange Rate');
}

export function getExchangeRateStats(db: Database): { count: number; latestDate: string | null } {
  const rows = queryRows<{ ExhDate: unknown }>(db, `SELECT ExhDate FROM tblRsDollarExchange`);
  let latestDate: string | null = null;
  for (const row of rows) {
    const iso = normalizeDateToISO(row.ExhDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && (!latestDate || iso > latestDate)) {
      latestDate = iso;
    }
  }
  return { count: rows.length, latestDate };
}

export type DuplicateRateStrategy = 'skip_existing' | 'overwrite_existing';

export function bulkUpsertExchangeRates(
  db: Database,
  rates: ExchangeRateInput[],
  strategy: DuplicateRateStrategy = 'skip_existing'
): { inserted: number; updated: number; skipped: number } {
  ensureTableAutoIncrement(db, 'tblRsDollarExchange', 'RecNo');
  if (rates.length === 0) {
    return { inserted: 0, updated: 0, skipped: 0 };
  }

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  db.run('BEGIN TRANSACTION');
  try {
    const existingRows = queryRows<{ RecNo: number; ExhDate: string }>(
      db,
      `SELECT RecNo, ExhDate FROM tblRsDollarExchange ORDER BY RecNo ASC`
    );
    const existingByDate = new Map<string, number[]>();
    for (const row of existingRows) {
      const iso = normalizeDateToISO(row.ExhDate);
      const recNo = Math.trunc(safeNumeric(row.RecNo));
      const list = existingByDate.get(iso);
      if (list) list.push(recNo);
      else existingByDate.set(iso, [recNo]);
    }

    const insertStmt = db.prepare(
      `INSERT INTO tblRsDollarExchange (ExhDate, Dollar, Rupees) VALUES (?, ?, ?)`
    );
    const updateStmt = db.prepare(
      `UPDATE tblRsDollarExchange SET Dollar = ?, Rupees = ? WHERE RecNo = ?`
    );
    const deleteDupStmt = db.prepare(`DELETE FROM tblRsDollarExchange WHERE RecNo = ?`);

    for (const item of rates) {
      const normDate = normalizeDateToISO(item.ExhDate);
      const dollar = safeNumeric(item.Dollar) || 1;
      const rupees = safeNumeric(item.Rupees);
      if (rupees <= 0) continue;

      const existingRecNos = existingByDate.get(normDate);
      if (existingRecNos && existingRecNos.length > 0) {
        if (strategy === 'overwrite_existing') {
          const beforeMain = captureRateSnapshots(db, existingRecNos);
          updateStmt.run([dollar, rupees, existingRecNos[0]]);
          const afterMain = captureRateSnapshots(db, [existingRecNos[0]]).get(existingRecNos[0]);
          recordRateUpdate(
            db,
            beforeMain.get(existingRecNos[0]),
            afterMain,
            'Exchange Rate Import Overwrite'
          );
          for (let i = 1; i < existingRecNos.length; i++) {
            deleteDupStmt.run([existingRecNos[i]]);
            recordRateDelete(
              db,
              beforeMain.get(existingRecNos[i]),
              'Exchange Rate Duplicate Cleanup'
            );
          }
          existingByDate.set(normDate, [existingRecNos[0]]);
          updated += 1;
        } else {
          skipped += 1;
        }
      } else {
        insertStmt.run([normDate, dollar, rupees]);
        const lastIdRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
        const newRecNo = Math.trunc(safeNumeric(lastIdRes[0]?.id));
        existingByDate.set(normDate, newRecNo > 0 ? [newRecNo] : []);
        inserted += 1;
      }
    }

    insertStmt.free();
    updateStmt.free();
    deleteDupStmt.free();
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return { inserted, updated, skipped };
}

// Schema Creation & Sample Starter Database
export function createEmptySchemaTables(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS tblPayees (
      PayeeID INTEGER PRIMARY KEY AUTOINCREMENT,
      PayeeName TEXT,
      PayeeCategory INTEGER,
      PayeeCategoryTags TEXT,
      Type TEXT,
      SubPayee1 TEXT,
      SubPayee2 TEXT
    );
    CREATE TABLE IF NOT EXISTS tblCategory (
      CategoryID INTEGER PRIMARY KEY AUTOINCREMENT,
      CategoryName TEXT,
      SubCategory1 TEXT,
      SubCategory2 TEXT,
      ParentID INTEGER,
      FlowType TEXT
    );
    CREATE TABLE IF NOT EXISTS tblRsDollarExchange (
      RecNo INTEGER PRIMARY KEY AUTOINCREMENT,
      ExhDate DATE,
      Dollar NUMERIC,
      Rupees NUMERIC
    );
    CREATE TABLE IF NOT EXISTS tblData20252026 (
      RecNo INTEGER PRIMARY KEY AUTOINCREMENT,
      TransDate DATE,
      PayeeName INTEGER,
      Category INTEGER,
      RsDollar TEXT,
      Amount NUMERIC,
      AmountInDollar NUMERIC,
      Note1 TEXT,
      Note2 TEXT,
      FOREIGN KEY (PayeeName) REFERENCES tblPayees(PayeeID),
      FOREIGN KEY (Category) REFERENCES tblCategory(CategoryID)
    );
    CREATE TABLE IF NOT EXISTS tblMediaAssets (
      MediaID INTEGER PRIMARY KEY AUTOINCREMENT,
      ContentHash TEXT NOT NULL UNIQUE,
      FileName TEXT,
      MimeType TEXT,
      DataUrl TEXT NOT NULL,
      ByteSize INTEGER NOT NULL DEFAULT 0,
      CreatedAt TEXT
    );
  `);
  ensureRecordHistoryTable(db);
}

export function createBlankDatabase(SQL: SqlJsStatic): Database {
  const db = new SQL.Database();
  createEmptySchemaTables(db);
  insertExchangeRate(db, { ExhDate: '2026-11-01', Dollar: 1, Rupees: 278.5 });
  return db;
}

export function createCarBusinessBlankDatabase(SQL: SqlJsStatic): Database {
  const db = new SQL.Database();
  createEmptySchemaTables(db);
  insertExchangeRate(db, { ExhDate: '2026-11-01', Dollar: 1, Rupees: 278.5 });
  ensureCarCategoriesAndAutoAssign(db, { autoAssignIfCreated: false });
  ensureCarMaintenanceSubcategoriesAndClassify(db, {
    autoClassifyExisting: false,
    onlyIfCreated: false,
  });
  return db;
}

export function createSampleDatabase(SQL: SqlJsStatic): Database {
  const db = new SQL.Database();
  createEmptySchemaTables(db);

  db.run('BEGIN TRANSACTION');
  try {
    // Categories
    const categories: Array<[string, string, string, number, CategoryFlowType]> = [
      ['Salary Income', 'Income', 'Primary Compensation', 0, 'income'],
      ['Dividend & Yield Income', 'Income', 'Equity & Sukuk', 0, 'income'],
      ['Equity & ETF Investments', 'Investments', 'Portfolio Allocation', 0, 'investment'],
      ['Zakat & Charity', 'Philanthropy', 'Annual Obligation', 0, 'expense'],
      ['Housing & Maintenance', 'Living', 'Residence', 0, 'expense'],
      ['Groceries & Dining', 'Living', 'Household', 0, 'expense'],
      ['Utilities & Telecom', 'Living', 'Bills', 0, 'expense'],
      ['Healthcare & Medical', 'Living', 'Wellness', 0, 'expense'],
      ['Travel & Transport', 'Living', 'Mobility', 0, 'expense'],
    ];
    for (const c of categories) {
      db.run(
        `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType) VALUES (?, ?, ?, ?, ?)`,
        c
      );
    }

    // Payees
    const payees: Array<[string, number, string, string, string]> = [
      ['Meridian Tech Holdings', 1, 'Income', 'Payroll', 'USD Wire'],
      ['Fidelity Brokerage', 2, 'Investment', 'US Equities', 'VOO / SCHD'],
      ['Meezan Bank Investments', 3, 'Investment', 'Pakistan Mutual', 'PKR'],
      ['Edhi Foundation & Shaukat Khanum', 4, 'Charity', 'Zakat Eligible', 'PKR'],
      ['Al-Khidmat Welfare Trust', 4, 'Charity', 'Sadaqah', 'PKR'],
      ['DHA Estate Management', 5, 'Expense', 'HOA & Repairs', 'PKR'],
      ['Al-Fatah Superstore', 6, 'Expense', 'Groceries', 'PKR'],
      ['K-Electric & SNGPL', 7, 'Expense', 'Utilities', 'PKR'],
      ['Aga Khan University Hospital', 8, 'Expense', 'Medical', 'PKR'],
      ['Emirates & Airblue', 9, 'Expense', 'Airfare', 'USD'],
    ];
    for (const p of payees) {
      db.run(
        `INSERT INTO tblPayees (PayeeName, PayeeCategory, Type, SubPayee1, SubPayee2) VALUES (?, ?, ?, ?, ?)`,
        p
      );
    }

    // Historical Exchange Rates (sorted newest-first when queried)
    const rates: Array<[string, number, number]> = [
      ['2025-03-01', 1, 279.2],
      ['2025-07-15', 1, 281.4],
      ['2025-11-10', 1, 278.8],
      ['2026-02-01', 1, 279.6],
      ['2026-06-01', 1, 280.1],
      ['2026-10-01', 1, 278.5],
      ['2026-11-15', 1, 278.9],
    ];
    for (const r of rates) {
      db.run(`INSERT INTO tblRsDollarExchange (ExhDate, Dollar, Rupees) VALUES (?, ?, ?)`, r);
    }

    // Sample 2025 & 2026 Transactions across Rs and $
    const txs: Array<[string, number, number, CurrencyCode, number, number, string, string]> = [
      ['2025-04-05', 1, 1, '$', 1814800.0, 6500.0, 'April consulting & salary retainer', 'Wire Ref #402'],
      ['2025-04-12', 7, 6, 'Rs', 84500.0, 302.65, 'Monthly household groceries', 'Card'],
      ['2025-05-18', 4, 4, 'Rs', 350000.0, 1253.58, 'Annual Zakat distribution', 'Batch 1'],
      ['2025-08-03', 2, 2, '$', 135072.0, 480.0, 'Quarterly dividend payout', 'SCHD'],
      ['2025-09-20', 8, 7, 'Rs', 62400.0, 221.75, 'Electricity and gas billing', 'Auto-debit'],
      ['2025-11-15', 3, 3, 'Rs', 557600.0, 2000.0, 'Al-Meezan Islamic Equity top-up', 'Long term'],
      ['2026-02-10', 1, 1, '$', 1901280.0, 6800.0, 'Feb compensation transfer', 'Direct'],
      ['2026-03-14', 6, 5, 'Rs', 145000.0, 518.6, 'Annual maintenance & solar service', 'Receipt #88'],
      ['2026-06-22', 10, 9, '$', 406145.0, 1450.0, 'Summer family flight tickets', 'DXB-KHI'],
      ['2026-08-05', 2, 2, '$', 162458.0, 580.0, 'Q2 equity dividend', 'VOO + SCHD'],
      ['2026-10-08', 9, 8, 'Rs', 48500.0, 174.15, 'Annual health screening', 'Family'],
      ['2026-11-02', 1, 1, '$', 1949500.0, 7000.0, 'November salary & bonus', 'USD Direct'],
      ['2026-11-10', 5, 4, 'Rs', 195000.0, 700.18, 'Winter relief & Sadaqah', 'Verified'],
      ['2026-11-18', 7, 6, 'Rs', 92400.0, 331.3, 'November pantry & provisions', 'Branch 2'],
      ['2026-11-21', 8, 7, 'Rs', 54200.0, 194.33, 'Fiber internet & utility bill', 'November'],
    ];

    for (const tx of txs) {
      db.run(
        `INSERT INTO tblData20252026 (TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        tx
      );
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  ensureCarCategoriesAndAutoAssign(db, { autoAssignIfCreated: false });
  return db;
}

// --- Data Health Inspection & Cleanup Operations ---

function quoteSqliteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function inspectDatabaseSchema(db: Database): TableSchemaSummary[] {
  const coreLower = new Set([
    ...REQUIRED_TABLES.map((t) => t.toLowerCase()),
    MEDIA_ASSETS_TABLE.toLowerCase(),
    RECORD_HISTORY_TABLE.toLowerCase(),
    CAR_SYNC_META_TABLE.toLowerCase(),
    CAR_SYNC_BASELINE_TABLE.toLowerCase(),
  ]);
  const tableNames = getTableNames(db);
  return tableNames.map((name) => {
    const safeIdent = quoteSqliteIdentifier(name);
    const countRows = queryRows<{ cnt: number }>(db, `SELECT COUNT(*) AS cnt FROM ${safeIdent}`);
    const rowCount = Math.trunc(safeNumeric(countRows[0]?.cnt));
    const pragmaRows = queryRows<{ name: string; type: string; pk: number }>(
      db,
      `PRAGMA table_info(${safeIdent})`
    );
    return {
      name,
      isCore: coreLower.has(name.toLowerCase()),
      rowCount,
      columns: pragmaRows.map((col) => ({
        name: String(col.name ?? ''),
        type: String(col.type ?? 'ANY'),
        pk: Number(col.pk) > 0,
      })),
    };
  });
}

export function bulkReassignTransactionFK(
  db: Database,
  column: 'PayeeName' | 'Category',
  recNos: number[],
  targetId: number
): number {
  if (recNos.length === 0) return 0;
  const sql =
    column === 'PayeeName'
      ? `UPDATE tblData20252026 SET PayeeName = ? WHERE RecNo = ?`
      : `UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`;

  const cleanIds = Array.from(new Set(recNos.map((r) => Math.trunc(r)).filter((r) => r > 0)));
  const beforeMap = captureTxSnapshots(db, cleanIds);
  const batchId = createHistoryBatchId('fk');
  let updated = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(sql);
    const fk = Math.trunc(targetId);
    for (const recNo of cleanIds) {
      stmt.run([fk, recNo]);
      updated += 1;
    }
    stmt.free();
    const afterMap = captureTxSnapshots(db, cleanIds);
    const sourceLabel =
      column === 'PayeeName' ? 'Bulk Reassign Payee' : 'Bulk Reassign Category';
    for (const recNo of cleanIds) {
      recordTxUpdate(db, beforeMap.get(recNo), afterMap.get(recNo), sourceLabel, batchId);
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return updated;
}

export function bulkRecalculateFxAmounts(
  db: Database,
  updates: Array<{ recNo: number; amount: number; amountInDollar: number }>
): number {
  if (updates.length === 0) return 0;
  const cleanIds = Array.from(
    new Set(updates.map((u) => Math.trunc(u.recNo)).filter((r) => r > 0))
  );
  const beforeMap = captureTxSnapshots(db, cleanIds);
  const batchId = createHistoryBatchId('fx');
  let updated = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(
      `UPDATE tblData20252026 SET Amount = ?, AmountInDollar = ? WHERE RecNo = ?`
    );
    for (const u of updates) {
      stmt.run([safeNumeric(u.amount), safeNumeric(u.amountInDollar), Math.trunc(u.recNo)]);
      updated += 1;
    }
    stmt.free();
    const afterMap = captureTxSnapshots(db, cleanIds);
    for (const recNo of cleanIds) {
      recordTxUpdate(
        db,
        beforeMap.get(recNo),
        afterMap.get(recNo),
        'Bulk FX Recalculation',
        batchId
      );
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return updated;
}

export function convertMissingDollarAmountsInLedger(db: Database): {
  convertedUsdCount: number;
  convertedPkrCount: number;
  skippedNoRateCount: number;
} {
  const rawRates = queryRows<Record<string, unknown>>(
    db,
    `SELECT RecNo, ExhDate, Dollar, Rupees FROM tblRsDollarExchange ORDER BY ExhDate DESC, RecNo DESC`
  );
  const rates: ExchangeRateRow[] = rawRates.map((r) => ({
    RecNo: Math.trunc(safeNumeric(r.RecNo)),
    ExhDate: normalizeDateToISO(r.ExhDate),
    Dollar: safeNumeric(r.Dollar) || 1,
    Rupees: safeNumeric(r.Rupees),
  }));

  const rawTxs = queryRows<Record<string, unknown>>(
    db,
    `SELECT RecNo, TransDate, Amount, AmountInDollar FROM tblData20252026`
  );

  let convertedUsdCount = 0;
  let convertedPkrCount = 0;
  let skippedNoRateCount = 0;
  const updatedRecNos: number[] = [];

  const beforeMap = captureTxSnapshots(db);
  const batchId = createHistoryBatchId('fxconv');

  db.run('BEGIN TRANSACTION');
  try {
    const updateUsdStmt = db.prepare(
      `UPDATE tblData20252026 SET AmountInDollar = ? WHERE RecNo = ?`
    );
    const updatePkrStmt = db.prepare(
      `UPDATE tblData20252026 SET Amount = ? WHERE RecNo = ?`
    );

    for (const row of rawTxs) {
      const recNo = Math.trunc(safeNumeric(row.RecNo));
      const amount = safeNumeric(row.Amount);
      const amountInDollar = safeNumeric(row.AmountInDollar);

      const missingUsd = amount > 0 && amountInDollar === 0;
      const missingPkr = amountInDollar > 0 && amount === 0;
      if (!missingUsd && !missingPkr) continue;

      const transDate = normalizeDateToISO(row.TransDate);
      const lookup = lookupExchangeRateForDate(rates, transDate);
      if (lookup.rupeesPerDollar <= 0) {
        skippedNoRateCount += 1;
        continue;
      }

      if (missingUsd) {
        const usd = round2(amount / lookup.rupeesPerDollar);
        if (usd > 0) {
          updateUsdStmt.run([usd, recNo]);
          convertedUsdCount += 1;
          updatedRecNos.push(recNo);
        }
      } else if (missingPkr) {
        const pkr = round2(amountInDollar * lookup.rupeesPerDollar);
        if (pkr > 0) {
          updatePkrStmt.run([pkr, recNo]);
          convertedPkrCount += 1;
          updatedRecNos.push(recNo);
        }
      }
    }

    updateUsdStmt.free();
    updatePkrStmt.free();
    if (updatedRecNos.length > 0) {
      const afterMap = captureTxSnapshots(db, updatedRecNos);
      for (const recNo of updatedRecNos) {
        recordTxUpdate(
          db,
          beforeMap.get(recNo),
          afterMap.get(recNo),
          'FX Auto-Conversion',
          batchId
        );
      }
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return { convertedUsdCount, convertedPkrCount, skippedNoRateCount };
}

export function bulkDeleteTransactions(
  db: Database,
  recNos: number[],
  actionSource = 'Bulk Delete Transactions'
): number {
  if (recNos.length === 0) return 0;
  const cleanIds = Array.from(new Set(recNos.map((r) => Math.trunc(r)).filter((r) => r > 0)));
  if (cleanIds.length === 0) return 0;
  const beforeMap = captureTxSnapshots(db, cleanIds);
  const batchId = createHistoryBatchId('deltx');
  let deleted = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(`DELETE FROM tblData20252026 WHERE RecNo = ?`);
    for (const recNo of cleanIds) {
      stmt.run([recNo]);
      recordTxDelete(db, beforeMap.get(recNo), actionSource, batchId);
      deleted += 1;
    }
    stmt.free();
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  pruneUnusedMediaAssets(db);
  return deleted;
}

function collapseSpaces(val: string): string {
  return val.replace(/\s+/g, ' ').trim();
}

export function trimAllTextWhitespace(db: Database): {
  txUpdated: number;
  payeesUpdated: number;
  categoriesUpdated: number;
} {
  let txUpdated = 0;
  let payeesUpdated = 0;
  let categoriesUpdated = 0;

  const beforeTxMap = captureTxSnapshots(db);
  const beforePayeeMap = capturePayeeSnapshots(db);
  const beforeCatMap = captureCategorySnapshots(db);
  const updatedTxIds: number[] = [];
  const updatedPayeeIds: number[] = [];
  const updatedCatIds: number[] = [];
  const batchId = createHistoryBatchId('trim');

  db.run('BEGIN TRANSACTION');
  try {
    const txs = queryRows<{ RecNo: number; Note1: string | null; Note2: string | null }>(
      db,
      `SELECT RecNo, Note1, Note2 FROM tblData20252026`
    );
    const txStmt = db.prepare(`UPDATE tblData20252026 SET Note1 = ?, Note2 = ? WHERE RecNo = ?`);
    for (const row of txs) {
      const n1 = row.Note1 ?? '';
      const n2 = row.Note2 ?? '';
      const c1 = collapseSpaces(n1);
      const parsedN2 = parseNote2Raw(n2);
      let c2 = collapseSpaces(n2);
      if (parsedN2.isStructured) {
        const cleanText = collapseSpaces(parsedN2.text);
        const hasRefsOnly =
          parsedN2.entries.length > 0 &&
          parsedN2.entries.every((e) => !e.dataUrl && e.mediaId !== undefined);
        c2 = hasRefsOnly
          ? serializeNote2MediaRefs(
              cleanText,
              parsedN2.entries.map((e) => ({ id: e.id, name: e.name, mediaId: e.mediaId! }))
            )
          : serializeNote2Value(
              cleanText,
              parsedN2.entries
                .filter((e): e is typeof e & { dataUrl: string } => Boolean(e.dataUrl))
                .map((e) => ({
                  id: e.id,
                  name: e.name,
                  dataUrl: e.dataUrl,
                  mediaId: e.mediaId,
                }))
            );
      }
      if (c1 !== n1 || c2 !== n2) {
        const recNo = Math.trunc(safeNumeric(row.RecNo));
        txStmt.run([c1, c2, recNo]);
        txUpdated += 1;
        updatedTxIds.push(recNo);
      }
    }
    txStmt.free();

    const payees = queryRows<{
      PayeeID: number;
      PayeeName: string | null;
      Type: string | null;
      SubPayee1: string | null;
      SubPayee2: string | null;
    }>(db, `SELECT PayeeID, PayeeName, Type, SubPayee1, SubPayee2 FROM tblPayees`);
    const pStmt = db.prepare(
      `UPDATE tblPayees SET PayeeName = ?, Type = ?, SubPayee1 = ?, SubPayee2 = ? WHERE PayeeID = ?`
    );
    for (const p of payees) {
      const name = p.PayeeName ?? '';
      const type = p.Type ?? '';
      const sub1 = p.SubPayee1 ?? '';
      const sub2 = p.SubPayee2 ?? '';
      const cn = collapseSpaces(name);
      const ct = collapseSpaces(type);
      const cs1 = collapseSpaces(sub1);
      const cs2 = collapseSpaces(sub2);
      if (cn !== name || ct !== type || cs1 !== sub1 || cs2 !== sub2) {
        const id = Math.trunc(safeNumeric(p.PayeeID));
        pStmt.run([cn, ct, cs1, cs2, id]);
        payeesUpdated += 1;
        updatedPayeeIds.push(id);
      }
    }
    pStmt.free();

    const cats = queryRows<{
      CategoryID: number;
      CategoryName: string | null;
      SubCategory1: string | null;
      SubCategory2: string | null;
    }>(db, `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2 FROM tblCategory`);
    const cStmt = db.prepare(
      `UPDATE tblCategory SET CategoryName = ?, SubCategory1 = ?, SubCategory2 = ? WHERE CategoryID = ?`
    );
    for (const c of cats) {
      const name = c.CategoryName ?? '';
      const sub1 = c.SubCategory1 ?? '';
      const sub2 = c.SubCategory2 ?? '';
      const cn = collapseSpaces(name);
      const cs1 = collapseSpaces(sub1);
      const cs2 = collapseSpaces(sub2);
      if (cn !== name || cs1 !== sub1 || cs2 !== sub2) {
        const id = Math.trunc(safeNumeric(c.CategoryID));
        cStmt.run([cn, cs1, cs2, id]);
        categoriesUpdated += 1;
        updatedCatIds.push(id);
      }
    }
    cStmt.free();

    if (updatedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, updatedTxIds);
      for (const id of updatedTxIds) {
        recordTxUpdate(db, beforeTxMap.get(id), afterTxMap.get(id), 'Trim Whitespace', batchId);
      }
    }
    if (updatedPayeeIds.length > 0) {
      const afterPayeeMap = capturePayeeSnapshots(db, updatedPayeeIds);
      for (const id of updatedPayeeIds) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(id),
          afterPayeeMap.get(id),
          'Trim Whitespace',
          batchId
        );
      }
    }
    if (updatedCatIds.length > 0) {
      const afterCatMap = captureCategorySnapshots(db, updatedCatIds);
      for (const id of updatedCatIds) {
        recordCategoryUpdate(
          db,
          beforeCatMap.get(id),
          afterCatMap.get(id),
          'Trim Whitespace',
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return { txUpdated, payeesUpdated, categoriesUpdated };
}

export function mergeDuplicatePayee(db: Database, keepId: number, removeId: number): number {
  const keep = Math.trunc(keepId);
  const remove = Math.trunc(removeId);
  if (keep === remove) return 0;

  const affectedTxRows = queryRows<{ RecNo: number }>(
    db,
    `SELECT RecNo FROM tblData20252026 WHERE PayeeName = ?`,
    [remove]
  );
  const affectedTxIds = affectedTxRows.map((r) => Math.trunc(safeNumeric(r.RecNo)));
  const beforeTxMap = captureTxSnapshots(db, affectedTxIds);
  const beforePayee = capturePayeeSnapshots(db, [remove]).get(remove);
  const batchId = createHistoryBatchId('mergep');

  db.run('BEGIN TRANSACTION');
  try {
    const reassigned = affectedTxIds.length;
    if (reassigned > 0) {
      db.run(`UPDATE tblData20252026 SET PayeeName = ? WHERE PayeeName = ?`, [keep, remove]);
      const afterTxMap = captureTxSnapshots(db, affectedTxIds);
      for (const recNo of affectedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(recNo),
          afterTxMap.get(recNo),
          `Merge Payee #${remove} -> #${keep}`,
          batchId
        );
      }
    }
    db.run(`DELETE FROM tblPayees WHERE PayeeID = ?`, [remove]);
    recordPayeeDelete(db, beforePayee, `Merge Payee into #${keep}`, batchId);
    db.run('COMMIT');
    return reassigned;
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
}

export interface PayeeMetadataUpdate {
  payeeId: number;
  PayeeName?: string;
  PayeeCategory?: number;
  Type?: string;
  SubPayee1?: string;
  SubPayee2?: string;
}

export function bulkUpdatePayeesMetadata(db: Database, updates: PayeeMetadataUpdate[]): number {
  if (updates.length === 0) return 0;
  let updated = 0;
  const targetIds = Array.from(
    new Set(updates.map((u) => Math.trunc(u.payeeId)).filter((id) => id > 0))
  );
  const beforeMap = capturePayeeSnapshots(db, targetIds);
  const batchId = createHistoryBatchId('pmeta');

  db.run('BEGIN TRANSACTION');
  try {
    const existingRows = queryRows<{
      PayeeID: number;
      PayeeName: string;
      PayeeCategory: number;
      Type: string;
      SubPayee1: string;
      SubPayee2: string;
    }>(db, `SELECT PayeeID, PayeeName, PayeeCategory, Type, SubPayee1, SubPayee2 FROM tblPayees`);
    const existingMap = new Map(existingRows.map((r) => [Math.trunc(safeNumeric(r.PayeeID)), r]));

    const stmt = db.prepare(
      `UPDATE tblPayees
       SET PayeeName = ?, PayeeCategory = ?, Type = ?, SubPayee1 = ?, SubPayee2 = ?
       WHERE PayeeID = ?`
    );

    const changedIds: number[] = [];
    for (const u of updates) {
      const id = Math.trunc(u.payeeId);
      const current = existingMap.get(id);
      if (!current) continue;

      const nextName =
        u.PayeeName !== undefined ? u.PayeeName.trim() : String(current.PayeeName ?? '').trim();
      if (!nextName) continue;
      const nextCat =
        u.PayeeCategory !== undefined
          ? Math.trunc(safeNumeric(u.PayeeCategory))
          : Math.trunc(safeNumeric(current.PayeeCategory));
      const nextType = u.Type !== undefined ? u.Type.trim() : String(current.Type ?? '').trim();
      const nextSub1 =
        u.SubPayee1 !== undefined ? u.SubPayee1.trim() : String(current.SubPayee1 ?? '').trim();
      const nextSub2 =
        u.SubPayee2 !== undefined ? u.SubPayee2.trim() : String(current.SubPayee2 ?? '').trim();

      stmt.run([nextName, nextCat, nextType, nextSub1, nextSub2, id]);
      updated += 1;
      changedIds.push(id);
    }

    stmt.free();
    if (changedIds.length > 0) {
      const afterMap = capturePayeeSnapshots(db, changedIds);
      for (const id of changedIds) {
        recordPayeeUpdate(
          db,
          beforeMap.get(id),
          afterMap.get(id),
          'Bulk Update Payee Metadata',
          batchId
        );
      }
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return updated;
}

export function bulkMergePayeeCluster(
  db: Database,
  keepId: number,
  removeIds: number[],
  targetMeta?: {
    PayeeName: string;
    PayeeCategory: number;
    Type: string;
    SubPayee1: string;
    SubPayee2: string;
  }
): { reassignedTransactions: number; removedPayees: number } {
  const keep = Math.trunc(keepId);
  const toRemove = Array.from(
    new Set(removeIds.map((id) => Math.trunc(id)).filter((id) => id > 0 && id !== keep))
  );
  if (keep <= 0) return { reassignedTransactions: 0, removedPayees: 0 };

  let reassignedTransactions = 0;
  let removedPayees = 0;

  const beforePayeeMap = capturePayeeSnapshots(db, [keep, ...toRemove]);
  const allTxRows = queryRows<{ RecNo: number; PayeeName: number }>(
    db,
    `SELECT RecNo, PayeeName FROM tblData20252026`
  );
  const removeSet = new Set(toRemove);
  const affectedTxIds = allTxRows
    .filter((r) => removeSet.has(Math.trunc(safeNumeric(r.PayeeName))))
    .map((r) => Math.trunc(safeNumeric(r.RecNo)));
  const beforeTxMap = captureTxSnapshots(db, affectedTxIds);
  const batchId = createHistoryBatchId('pcluster');

  db.run('BEGIN TRANSACTION');
  try {
    if (targetMeta && targetMeta.PayeeName.trim()) {
      db.run(
        `UPDATE tblPayees
         SET PayeeName = ?, PayeeCategory = ?, Type = ?, SubPayee1 = ?, SubPayee2 = ?
         WHERE PayeeID = ?`,
        [
          targetMeta.PayeeName.trim(),
          Math.trunc(safeNumeric(targetMeta.PayeeCategory)),
          targetMeta.Type.trim(),
          targetMeta.SubPayee1.trim(),
          targetMeta.SubPayee2.trim(),
          keep,
        ]
      );
      const afterKeep = capturePayeeSnapshots(db, [keep]).get(keep);
      recordPayeeUpdate(
        db,
        beforePayeeMap.get(keep),
        afterKeep,
        'Merge Payee Cluster (Target)',
        batchId
      );
    }

    const movedTxIds: number[] = [];
    for (const remId of toRemove) {
      const countRes = queryRows<{ cnt: number }>(
        db,
        `SELECT COUNT(*) AS cnt FROM tblData20252026 WHERE PayeeName = ?`,
        [remId]
      );
      const moved = Math.trunc(safeNumeric(countRes[0]?.cnt));
      if (moved > 0) {
        const remTxRows = queryRows<{ RecNo: number }>(
          db,
          `SELECT RecNo FROM tblData20252026 WHERE PayeeName = ?`,
          [remId]
        );
        for (const r of remTxRows) movedTxIds.push(Math.trunc(safeNumeric(r.RecNo)));
        db.run(`UPDATE tblData20252026 SET PayeeName = ? WHERE PayeeName = ?`, [keep, remId]);
        reassignedTransactions += moved;
      }
      db.run(`DELETE FROM tblPayees WHERE PayeeID = ?`, [remId]);
      recordPayeeDelete(
        db,
        beforePayeeMap.get(remId),
        `Merge Payee Cluster into #${keep}`,
        batchId
      );
      removedPayees += 1;
    }

    if (movedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, movedTxIds);
      for (const recNo of movedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(recNo),
          afterTxMap.get(recNo),
          `Merge Payee Cluster -> #${keep}`,
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return { reassignedTransactions, removedPayees };
}

export function mergeDuplicateCategory(db: Database, keepId: number, removeId: number): number {
  const keep = Math.trunc(keepId);
  const remove = Math.trunc(removeId);
  if (keep === remove) return 0;

  const affectedTxIds = queryRows<{ RecNo: number }>(
    db,
    `SELECT RecNo FROM tblData20252026 WHERE Category = ?`,
    [remove]
  ).map((r) => Math.trunc(safeNumeric(r.RecNo)));
  const affectedPayeeIds = queryRows<{ PayeeID: number }>(
    db,
    `SELECT PayeeID FROM tblPayees WHERE PayeeCategory = ?`,
    [remove]
  ).map((r) => Math.trunc(safeNumeric(r.PayeeID)));
  const affectedChildCatIds = queryRows<{ CategoryID: number }>(
    db,
    `SELECT CategoryID FROM tblCategory WHERE ParentID = ?`,
    [remove]
  ).map((r) => Math.trunc(safeNumeric(r.CategoryID)));

  const beforeTxMap = captureTxSnapshots(db, affectedTxIds);
  const beforePayeeMap = capturePayeeSnapshots(db, affectedPayeeIds);
  const beforeCatMap = captureCategorySnapshots(db, [remove, ...affectedChildCatIds]);
  const batchId = createHistoryBatchId('mergec');

  db.run('BEGIN TRANSACTION');
  try {
    const reassigned = affectedTxIds.length;
    db.run(`UPDATE tblData20252026 SET Category = ? WHERE Category = ?`, [keep, remove]);
    db.run(`UPDATE tblPayees SET PayeeCategory = ? WHERE PayeeCategory = ?`, [keep, remove]);
    db.run(`UPDATE tblCategory SET ParentID = ? WHERE ParentID = ?`, [keep, remove]);
    db.run(`DELETE FROM tblCategory WHERE CategoryID = ?`, [remove]);

    if (affectedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, affectedTxIds);
      for (const recNo of affectedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(recNo),
          afterTxMap.get(recNo),
          `Merge Category #${remove} -> #${keep}`,
          batchId
        );
      }
    }
    if (affectedPayeeIds.length > 0) {
      const afterPayeeMap = capturePayeeSnapshots(db, affectedPayeeIds);
      for (const pid of affectedPayeeIds) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(pid),
          afterPayeeMap.get(pid),
          `Merge Category #${remove} -> #${keep}`,
          batchId
        );
      }
    }
    if (affectedChildCatIds.length > 0) {
      const afterCatMap = captureCategorySnapshots(db, affectedChildCatIds);
      for (const cid of affectedChildCatIds) {
        recordCategoryUpdate(
          db,
          beforeCatMap.get(cid),
          afterCatMap.get(cid),
          `Merge Category #${remove} -> #${keep}`,
          batchId
        );
      }
    }
    recordCategoryDelete(db, beforeCatMap.get(remove), `Merge Category into #${keep}`, batchId);

    db.run('COMMIT');
    return reassigned;
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
}

export function pruneUnusedPayees(db: Database, payeeIds: number[]): number {
  if (payeeIds.length === 0) return 0;
  const cleanIds = Array.from(new Set(payeeIds.map((id) => Math.trunc(id)).filter((id) => id > 0)));
  const beforeMap = capturePayeeSnapshots(db, cleanIds);
  const batchId = createHistoryBatchId('prunep');
  let removed = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(`DELETE FROM tblPayees WHERE PayeeID = ?`);
    for (const id of cleanIds) {
      if (getPayeeUsageCount(db, id) === 0) {
        stmt.run([id]);
        recordPayeeDelete(db, beforeMap.get(id), 'Prune Unused Payee', batchId);
        removed += 1;
      }
    }
    stmt.free();
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return removed;
}

export function pruneUnusedCategories(db: Database, categoryIds: number[]): number {
  if (categoryIds.length === 0) return 0;
  const cleanIds = Array.from(
    new Set(categoryIds.map((id) => Math.trunc(id)).filter((id) => id > 0))
  );
  const beforeMap = captureCategorySnapshots(db, cleanIds);
  const batchId = createHistoryBatchId('prunec');
  let removed = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(`DELETE FROM tblCategory WHERE CategoryID = ?`);
    for (const id of cleanIds) {
      if (getCategoryUsageCount(db, id) === 0) {
        stmt.run([id]);
        recordCategoryDelete(db, beforeMap.get(id), 'Prune Unused Category', batchId);
        removed += 1;
      }
    }
    stmt.free();
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return removed;
}

export interface VehicleMergeGroup {
  targetVehicleName: string;
  plateOrTag: string;
  sourcePayeeIds: number[];
  orphanTxRecNos: number[];
}

export function unifyVehiclePayeesMerge(
  db: Database,
  groups: VehicleMergeGroup[]
): { unifiedVehicles: number; mergedPayeesRemoved: number; transactionsUpdated: number } {
  let unifiedVehicles = 0;
  let mergedPayeesRemoved = 0;
  let transactionsUpdated = 0;

  const beforePayeeMap = capturePayeeSnapshots(db);
  const beforeTxMap = captureTxSnapshots(db);
  const updatedPayeeIds = new Set<number>();
  const deletedPayeeIds = new Set<number>();
  const updatedTxIds = new Set<number>();
  const batchId = createHistoryBatchId('vmerge');

  db.run('BEGIN TRANSACTION');
  try {
    const allPayees = queryRows<{ PayeeID: number; PayeeName: string; PayeeCategory: number }>(
      db,
      `SELECT PayeeID, PayeeName, PayeeCategory FROM tblPayees`
    );
    const payeeUsage = new Map<number, number>();
    const usageRows = queryRows<{ PayeeName: number; cnt: number }>(
      db,
      `SELECT PayeeName, COUNT(*) AS cnt FROM tblData20252026 GROUP BY PayeeName`
    );
    for (const u of usageRows) {
      payeeUsage.set(Math.trunc(safeNumeric(u.PayeeName)), Math.trunc(safeNumeric(u.cnt)));
    }

    const payeeById = new Map(allPayees.map((p) => [Math.trunc(safeNumeric(p.PayeeID)), p]));
    const payeeByLowerName = new Map<string, number>();
    for (const p of allPayees) {
      const norm = String(p.PayeeName ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (norm && !payeeByLowerName.has(norm)) {
        payeeByLowerName.set(norm, Math.trunc(safeNumeric(p.PayeeID)));
      }
    }

    for (const g of groups) {
      const targetName = g.targetVehicleName.replace(/\s+/g, ' ').trim();
      const plateTag = g.plateOrTag.replace(/\s+/g, ' ').trim();
      const sourceIds = Array.from(new Set(g.sourcePayeeIds.map((id) => Math.trunc(id)).filter((id) => id > 0)));
      const orphanRecs = Array.from(new Set(g.orphanTxRecNos.map((r) => Math.trunc(r)).filter((r) => r > 0)));
      if (!targetName || (sourceIds.length === 0 && orphanRecs.length === 0)) continue;

      const lowerTarget = targetName.toLowerCase();
      let keepId = payeeByLowerName.get(lowerTarget) ?? 0;

      if (!keepId && sourceIds.length > 0) {
        const sortedSources = [...sourceIds].sort((a, b) => {
          const ua = payeeUsage.get(a) ?? 0;
          const ub = payeeUsage.get(b) ?? 0;
          if (ub !== ua) return ub - ua;
          return a - b;
        });
        keepId = sortedSources[0];
      }

      if (!keepId) {
        db.run(
          `INSERT INTO tblPayees (PayeeName, PayeeCategory, Type, SubPayee1, SubPayee2) VALUES (?, 0, 'Vehicle', ?, ?)`,
          [targetName, targetName, plateTag]
        );
        const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
        keepId = Math.trunc(safeNumeric(res[0]?.id));
        payeeByLowerName.set(lowerTarget, keepId);
      } else {
        const existingPayee = payeeById.get(keepId);
        const keepCat = existingPayee ? Math.trunc(safeNumeric(existingPayee.PayeeCategory)) : 0;
        db.run(
          `UPDATE tblPayees SET PayeeName = ?, PayeeCategory = ?, Type = 'Vehicle', SubPayee1 = ?, SubPayee2 = ? WHERE PayeeID = ?`,
          [targetName, keepCat, targetName, plateTag, keepId]
        );
        updatedPayeeIds.add(keepId);
        payeeByLowerName.set(lowerTarget, keepId);
      }

      for (const srcId of sourceIds) {
        if (srcId === keepId) continue;
        const movedTxRows = queryRows<{ RecNo: number }>(
          db,
          `SELECT RecNo FROM tblData20252026 WHERE PayeeName = ?`,
          [srcId]
        );
        const movedCount = movedTxRows.length;
        if (movedCount > 0) {
          for (const tr of movedTxRows) updatedTxIds.add(Math.trunc(safeNumeric(tr.RecNo)));
          db.run(`UPDATE tblData20252026 SET PayeeName = ? WHERE PayeeName = ?`, [keepId, srcId]);
          transactionsUpdated += movedCount;
        }
        const remCheck = queryRows<{ cnt: number }>(
          db,
          `SELECT COUNT(*) AS cnt FROM tblData20252026 WHERE PayeeName = ?`,
          [srcId]
        );
        if (Math.trunc(safeNumeric(remCheck[0]?.cnt)) === 0) {
          db.run(`DELETE FROM tblPayees WHERE PayeeID = ?`, [srcId]);
          deletedPayeeIds.add(srcId);
          mergedPayeesRemoved += 1;
        }
      }

      if (orphanRecs.length > 0) {
        const orphanStmt = db.prepare(`UPDATE tblData20252026 SET PayeeName = ? WHERE RecNo = ?`);
        for (const recNo of orphanRecs) {
          orphanStmt.run([keepId, recNo]);
          updatedTxIds.add(recNo);
          transactionsUpdated += 1;
        }
        orphanStmt.free();
      }

      unifiedVehicles += 1;
    }

    if (updatedPayeeIds.size > 0) {
      const ids = Array.from(updatedPayeeIds);
      const afterPayeeMap = capturePayeeSnapshots(db, ids);
      for (const id of ids) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(id),
          afterPayeeMap.get(id),
          'Unify Vehicle Payees',
          batchId
        );
      }
    }
    for (const delId of deletedPayeeIds) {
      recordPayeeDelete(db, beforePayeeMap.get(delId), 'Unify Vehicle Payees (Merged)', batchId);
    }
    if (updatedTxIds.size > 0) {
      const ids = Array.from(updatedTxIds);
      const afterTxMap = captureTxSnapshots(db, ids);
      for (const id of ids) {
        recordTxUpdate(db, beforeTxMap.get(id), afterTxMap.get(id), 'Unify Vehicle Payees', batchId);
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  ensureCarCategoriesAndAutoAssign(db, { autoAssignIfCreated: false });
  return { unifiedVehicles, mergedPayeesRemoved, transactionsUpdated };
}

export function tagVehiclePayeesGroup(
  db: Database,
  payeeAssignments: Array<{ payeeId: number; vehicleName: string; plateOrTag: string }>,
  orphanAssignments: Array<{ recNo: number; vehicleName: string; plateOrTag: string }>
): { taggedPayees: number; orphansLinked: number } {
  let taggedPayees = 0;
  let orphansLinked = 0;

  const pIds = Array.from(new Set(payeeAssignments.map((p) => Math.trunc(p.payeeId)).filter((id) => id > 0)));
  const tIds = Array.from(new Set(orphanAssignments.map((o) => Math.trunc(o.recNo)).filter((id) => id > 0)));
  const beforePayeeMap = capturePayeeSnapshots(db, pIds);
  const beforeTxMap = captureTxSnapshots(db, tIds);
  const batchId = createHistoryBatchId('vtag');

  db.run('BEGIN TRANSACTION');
  try {
    const updateStmt = db.prepare(
      `UPDATE tblPayees SET Type = 'Vehicle', SubPayee1 = ?, SubPayee2 = ? WHERE PayeeID = ?`
    );
    for (const item of payeeAssignments) {
      const vName = item.vehicleName.replace(/\s+/g, ' ').trim();
      const plate = item.plateOrTag.replace(/\s+/g, ' ').trim();
      if (!vName || item.payeeId <= 0) continue;
      updateStmt.run([vName, plate, Math.trunc(item.payeeId)]);
      taggedPayees += 1;
    }
    updateStmt.free();

    if (orphanAssignments.length > 0) {
      const allPayees = queryRows<{ PayeeID: number; PayeeName: string; SubPayee1: string }>(
        db,
        `SELECT PayeeID, PayeeName, SubPayee1 FROM tblPayees`
      );
      const vehiclePayeeId = new Map<string, number>();
      for (const p of allPayees) {
        const n1 = String(p.PayeeName ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
        const s1 = String(p.SubPayee1 ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (n1) vehiclePayeeId.set(n1, Math.trunc(safeNumeric(p.PayeeID)));
        if (s1 && !vehiclePayeeId.has(s1)) vehiclePayeeId.set(s1, Math.trunc(safeNumeric(p.PayeeID)));
      }

      const linkStmt = db.prepare(`UPDATE tblData20252026 SET PayeeName = ? WHERE RecNo = ?`);
      for (const orph of orphanAssignments) {
        const vName = orph.vehicleName.replace(/\s+/g, ' ').trim();
        const plate = orph.plateOrTag.replace(/\s+/g, ' ').trim();
        if (!vName) continue;
        const lower = vName.toLowerCase();
        let targetPayeeId = vehiclePayeeId.get(lower) ?? 0;
        if (!targetPayeeId) {
          db.run(
            `INSERT INTO tblPayees (PayeeName, PayeeCategory, Type, SubPayee1, SubPayee2) VALUES (?, 0, 'Vehicle', ?, ?)`,
            [vName, vName, plate]
          );
          const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
          targetPayeeId = Math.trunc(safeNumeric(res[0]?.id));
          vehiclePayeeId.set(lower, targetPayeeId);
        }
        linkStmt.run([targetPayeeId, Math.trunc(orph.recNo)]);
        orphansLinked += 1;
      }
      linkStmt.free();
    }

    if (pIds.length > 0) {
      const afterPayeeMap = capturePayeeSnapshots(db, pIds);
      for (const id of pIds) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(id),
          afterPayeeMap.get(id),
          'Tag Vehicle Payees',
          batchId
        );
      }
    }
    if (tIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, tIds);
      for (const id of tIds) {
        recordTxUpdate(db, beforeTxMap.get(id), afterTxMap.get(id), 'Link Vehicle Transaction', batchId);
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  ensureCarCategoriesAndAutoAssign(db, { autoAssignIfCreated: false });
  return { taggedPayees, orphansLinked };
}

export function cleanupPersonalUseCamryFromCarBusiness(db: Database): {
  updatedPayees: number;
  updatedTransactions: number;
} {
  let updatedPayees = 0;
  let updatedTransactions = 0;

  ensurePayeeCategoryTagsColumn(db);

  const beforePayeeMap = capturePayeeSnapshots(db);
  const beforeTxMap = captureTxSnapshots(db);
  const changedPayeeIds: number[] = [];
  const changedTxIds: number[] = [];
  const batchId = createHistoryBatchId('personalcamry');

  db.run('BEGIN TRANSACTION');
  try {
    const allCats = queryRows<Record<string, unknown>>(
      db,
      `SELECT CategoryID, CategoryName, SubCategory1, ParentID, FlowType FROM tblCategory`
    );

    const maintParentIds = new Set<number>();
    const carCatIds = new Set<number>();
    let expenseCatId = 0;
    let fallbackPersonalExpenseId = 0;

    for (const c of allCats) {
      const cid = Math.trunc(safeNumeric(c.CategoryID));
      const cName = String(c.CategoryName ?? '').replace(/\s+/g, ' ').trim();
      const norm = cName.toLowerCase();
      if (norm === 'car maintenance' || norm === 'car - maintenance') {
        maintParentIds.add(cid);
      }
      if (norm === 'expense' && cid > 0) {
        expenseCatId = cid;
      } else if (
        (norm === 'personal expense' || norm === 'general expense' || norm === 'expenses') &&
        cid > 0 &&
        fallbackPersonalExpenseId === 0
      ) {
        fallbackPersonalExpenseId = cid;
      }
    }

    const targetExpenseCatId = expenseCatId > 0 ? expenseCatId : fallbackPersonalExpenseId;

    for (const c of allCats) {
      const cid = Math.trunc(safeNumeric(c.CategoryID));
      const cName = String(c.CategoryName ?? '');
      const parentId = Math.trunc(safeNumeric(c.ParentID));
      if (
        isCarBusinessCategoryName(cName) ||
        isVehicleCategoryName(cName) ||
        (parentId > 0 && maintParentIds.has(parentId))
      ) {
        carCatIds.add(cid);
      }
    }

    const allPayees = queryRows<Record<string, unknown>>(
      db,
      `SELECT PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2 FROM tblPayees`
    );

    const personalCamryPayeeIds = new Set<number>();
    const updatePayeeStmt = db.prepare(
      `UPDATE tblPayees SET PayeeCategory = ?, PayeeCategoryTags = ?, Type = ?, SubPayee1 = ?, SubPayee2 = ? WHERE PayeeID = ?`
    );

    for (const p of allPayees) {
      const payeeId = Math.trunc(safeNumeric(p.PayeeID));
      const payeeName = String(p.PayeeName ?? '');
      const sub1 = String(p.SubPayee1 ?? '');
      const sub2 = String(p.SubPayee2 ?? '');
      if (
        !isPersonalUseVehiclePayee({
          PayeeName: payeeName,
          SubPayee1: sub1,
          SubPayee2: sub2,
        })
      ) {
        continue;
      }
      personalCamryPayeeIds.add(payeeId);

      const curType = String(p.Type ?? '').trim();
      const curCat = Math.trunc(safeNumeric(p.PayeeCategory));
      const curTags = parsePayeeCategoryTags(p.PayeeCategoryTags);

      const nextType =
        !curType || curType.toLowerCase() === 'vehicle' || curType.toLowerCase() === 'car'
          ? 'Expense'
          : curType;
      const nextSub1 =
        sub1.trim().toLowerCase() === 'toyota camry (2020)' ||
        isPersonalUseVehicleText(sub1)
          ? 'Personal Use'
          : sub1;
      const nextSub2 = sub2.trim().toLowerCase() === 'usa 2020' ? '' : sub2;
      const nextTags = curTags.filter((cid) => !carCatIds.has(cid));
      const nextCat = carCatIds.has(curCat)
        ? targetExpenseCatId > 0
          ? targetExpenseCatId
          : 0
        : curCat;

      const tagsChanged =
        nextTags.length !== curTags.length || nextTags.some((v, idx) => v !== curTags[idx]);
      if (
        nextType !== curType ||
        nextSub1 !== sub1 ||
        nextSub2 !== sub2 ||
        tagsChanged ||
        nextCat !== curCat
      ) {
        updatePayeeStmt.run([
          nextCat,
          serializePayeeCategoryTags(nextTags),
          nextType,
          nextSub1,
          nextSub2,
          payeeId,
        ]);
        updatedPayees += 1;
        changedPayeeIds.push(payeeId);
      }
    }
    updatePayeeStmt.free();

    if (personalCamryPayeeIds.size > 0 && targetExpenseCatId > 0 && carCatIds.size > 0) {
      const txRows = queryRows<Record<string, unknown>>(
        db,
        `SELECT RecNo, PayeeName, Category FROM tblData20252026`
      );
      const updateTxStmt = db.prepare(`UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`);
      for (const tx of txRows) {
        const recNo = Math.trunc(safeNumeric(tx.RecNo));
        const pid = Math.trunc(safeNumeric(tx.PayeeName));
        const cid = Math.trunc(safeNumeric(tx.Category));
        if (personalCamryPayeeIds.has(pid) && carCatIds.has(cid) && cid !== targetExpenseCatId) {
          updateTxStmt.run([targetExpenseCatId, recNo]);
          updatedTransactions += 1;
          changedTxIds.push(recNo);
        }
      }
      updateTxStmt.free();
    }

    if (changedPayeeIds.length > 0) {
      const afterPayeeMap = capturePayeeSnapshots(db, changedPayeeIds);
      for (const id of changedPayeeIds) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(id),
          afterPayeeMap.get(id),
          'Remove Personal Camry 2020 from Car Business',
          batchId
        );
      }
    }
    if (changedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, changedTxIds);
      for (const id of changedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(id),
          afterTxMap.get(id),
          'Reassign Personal Camry 2020 to Expense',
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return { updatedPayees, updatedTransactions };
}

export function ensureCarCategoriesAndAutoAssign(
  db: Database,
  options?: {
    autoAssignIfCreated?: boolean;
    forceAutoAssign?: boolean;
    includeReview?: boolean;
    forceTagPlatePayees?: boolean;
  }
): {
  createdCategories: string[];
  assignedCount: number;
  taggedPlatePayees: number;
  categoryIds: Record<CarCategoryTargetName, number>;
} {
  const createdCategories: string[] = [];
  const categoryIds: Record<CarCategoryTargetName, number> = {
    'Car Investment': 0,
    'Car Income': 0,
    'Car Maintenance': 0,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.oil_change]: 0,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.tires]: 0,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.battery]: 0,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.tracker]: 0,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.repairs]: 0,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.general_service]: 0,
  };

  let hadAllThree = true;
  let assignedCount = 0;
  let taggedPlatePayees = 0;

  ensurePayeeCategoryTagsColumn(db);

  const shouldLogUpdates =
    options?.forceAutoAssign === true || options?.forceTagPlatePayees === true;
  const beforePayeeMap = shouldLogUpdates ? capturePayeeSnapshots(db) : null;
  const beforeTxMap = shouldLogUpdates ? captureTxSnapshots(db) : null;
  const updatedPayeeIds: number[] = [];
  const updatedTxIds: number[] = [];
  const batchId = shouldLogUpdates ? createHistoryBatchId('carauto') : '';

  db.run('BEGIN TRANSACTION');
  try {
    const existingCats = queryRows<Record<string, unknown>>(
      db,
      `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType FROM tblCategory`
    );

    const byNormName = new Map<
      string,
      { CategoryID: number; FlowType: string; SubCategory1: string; SubCategory2: string }
    >();
    for (const c of existingCats) {
      const name = String(c.CategoryName ?? '').replace(/\s+/g, ' ').trim();
      const norm = name.toLowerCase();
      if (norm && !byNormName.has(norm)) {
        byNormName.set(norm, {
          CategoryID: Math.trunc(safeNumeric(c.CategoryID)),
          FlowType: String(c.FlowType ?? ''),
          SubCategory1: String(c.SubCategory1 ?? ''),
          SubCategory2: String(c.SubCategory2 ?? ''),
        });
      }
    }

    for (const spec of CAR_CATEGORY_SPECS) {
      const existing = byNormName.get(spec.name.toLowerCase());
      if (existing && existing.CategoryID > 0) {
        categoryIds[spec.name as CarCategoryTargetName] = existing.CategoryID;
        if (!normalizeCategoryFlowType(existing.FlowType)) {
          db.run(`UPDATE tblCategory SET FlowType = ? WHERE CategoryID = ?`, [
            spec.flowType,
            existing.CategoryID,
          ]);
        }
      } else {
        hadAllThree = false;
        db.run(
          `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
           VALUES (?, ?, ?, 0, ?)`,
          [spec.name, spec.subCategory1, spec.subCategory2, spec.flowType]
        );
        const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
        const newId = Math.trunc(safeNumeric(res[0]?.id));
        categoryIds[spec.name as CarCategoryTargetName] = newId;
        createdCategories.push(spec.name);
      }
    }

    // Populate any already-existing Car Maintenance subcategory IDs
    for (const subSpec of CAR_MAINTENANCE_SUBCATEGORY_SPECS) {
      const existingSub = byNormName.get(subSpec.name.toLowerCase());
      if (existingSub && existingSub.CategoryID > 0) {
        categoryIds[subSpec.name] = existingSub.CategoryID;
      }
    }

    const allCats = queryRows<Record<string, unknown>>(
      db,
      `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType FROM tblCategory`
    );
    const catMap = new Map<number, CategoryRow>();
    for (const r of allCats) {
      const CategoryName = String(r.CategoryName ?? '');
      const SubCategory1 = String(r.SubCategory1 ?? '');
      const CategoryID = Math.trunc(safeNumeric(r.CategoryID));
      catMap.set(CategoryID, {
        CategoryID,
        CategoryName,
        SubCategory1,
        SubCategory2: String(r.SubCategory2 ?? ''),
        ParentID: Math.trunc(safeNumeric(r.ParentID)),
        FlowType: resolveExplicitOrCanonicalFlowType(r.FlowType, {
          CategoryName,
          SubCategory1,
        }),
      });
    }

    const allPayees = queryRows<Record<string, unknown>>(
      db,
      `SELECT PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2 FROM tblPayees`
    );
    const payeeMap = new Map<number, PayeeRow>();
    for (const p of allPayees) {
      const PayeeID = Math.trunc(safeNumeric(p.PayeeID));
      payeeMap.set(PayeeID, {
        PayeeID,
        PayeeName: String(p.PayeeName ?? ''),
        PayeeCategory: Math.trunc(safeNumeric(p.PayeeCategory)),
        PayeeCategoryTags: parsePayeeCategoryTags(p.PayeeCategoryTags),
        Type: String(p.Type ?? ''),
        SubPayee1: String(p.SubPayee1 ?? ''),
        SubPayee2: String(p.SubPayee2 ?? ''),
      });
    }

    const txRows = queryRows<Record<string, unknown>>(
      db,
      `SELECT RecNo, PayeeName, Category, Note1, Note2 FROM tblData20252026`
    );
    const txCatsByPayee = new Map<number, Set<number>>();
    for (const row of txRows) {
      const pid = Math.trunc(safeNumeric(row.PayeeName));
      const cid = Math.trunc(safeNumeric(row.Category));
      if (pid > 0 && cid > 0) {
        let s = txCatsByPayee.get(pid);
        if (!s) {
          s = new Set<number>();
          txCatsByPayee.set(pid, s);
        }
        s.add(cid);
      }
    }

    // Tag all vehicle category payees with a number plate in PayeeName with all 3 Car categories
    const invId = categoryIds['Car Investment'];
    const incId = categoryIds['Car Income'];
    const maintId = categoryIds['Car Maintenance'];
    if (invId > 0 && incId > 0 && maintId > 0) {
      const tagStmt = db.prepare(
        `UPDATE tblPayees SET PayeeCategoryTags = ?, PayeeCategory = ? WHERE PayeeID = ?`
      );
      for (const payee of payeeMap.values()) {
        const txCats = txCatsByPayee.get(payee.PayeeID);
        if (!isVehiclePayeeWithNumberPlate(payee, catMap, txCats)) continue;

        const existingTags = payee.PayeeCategoryTags ?? [];
        const hasAnyTagsSet = existingTags.length > 0;
        const missingOneOfThree =
          !existingTags.includes(invId) ||
          !existingTags.includes(incId) ||
          !existingTags.includes(maintId);

        if ((options?.forceTagPlatePayees === true && missingOneOfThree) || !hasAnyTagsSet) {
          const merged = Array.from(new Set([...existingTags, invId, incId, maintId]));
          const nextTagsStr = serializePayeeCategoryTags(merged);
          const nextDefaultCat =
            payee.PayeeCategory > 0 && catMap.has(payee.PayeeCategory)
              ? payee.PayeeCategory
              : incId;
          tagStmt.run([nextTagsStr, nextDefaultCat, payee.PayeeID]);
          payee.PayeeCategoryTags = merged;
          payee.PayeeCategory = nextDefaultCat;
          taggedPlatePayees += 1;
          updatedPayeeIds.push(payee.PayeeID);
        }
      }
      tagStmt.free();
    }

    const shouldAssign =
      options?.forceAutoAssign === true ||
      (!hadAllThree && options?.autoAssignIfCreated !== false);

    if (shouldAssign) {
      const updateStmt = db.prepare(`UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`);

      for (const row of txRows) {
        const recNo = Math.trunc(safeNumeric(row.RecNo));
        const payeeId = Math.trunc(safeNumeric(row.PayeeName));
        const catId = Math.trunc(safeNumeric(row.Category));
        const currentCat = catMap.get(catId);
        if (currentCat && isCarBusinessCategoryName(currentCat.CategoryName)) {
          continue;
        }

        const ruleMatch = classifyCarTransactionRule({
          payee: payeeMap.get(payeeId),
          category: currentCat,
          note1: row.Note1 ? String(row.Note1) : '',
          note2: row.Note2 ? String(row.Note2) : '',
        });
        if (!ruleMatch) continue;
        if (ruleMatch.confidence !== 'high' && !options?.includeReview) continue;

        const directTargetId = categoryIds[ruleMatch.recommendedCategoryName];
        const targetCatId =
          directTargetId > 0
            ? directTargetId
            : ruleMatch.maintenanceSubKey
              ? maintId
              : 0;
        if (targetCatId > 0 && targetCatId !== catId) {
          updateStmt.run([targetCatId, recNo]);
          assignedCount += 1;
          updatedTxIds.push(recNo);
        }
      }
      updateStmt.free();
    }

    if (shouldLogUpdates && beforePayeeMap && updatedPayeeIds.length > 0) {
      const afterPayeeMap = capturePayeeSnapshots(db, updatedPayeeIds);
      for (const id of updatedPayeeIds) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(id),
          afterPayeeMap.get(id),
          'Tag Plate Payees (3 Car Categories)',
          batchId
        );
      }
    }
    if (shouldLogUpdates && beforeTxMap && updatedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, updatedTxIds);
      for (const id of updatedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(id),
          afterTxMap.get(id),
          'Auto-Assign Car Categories',
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return { createdCategories, assignedCount, taggedPlatePayees, categoryIds };
}

export function ensureCarMaintenanceSubcategoriesAndClassify(
  db: Database,
  options?: { autoClassifyExisting?: boolean; onlyIfCreated?: boolean }
): {
  createdSubcategories: string[];
  reclassifiedCount: number;
  fromParentCount: number;
  fromOtherCount: number;
  subcategoryIds: Record<CarMaintenanceSubcategoryKey, number>;
} {
  const coreRes = ensureCarCategoriesAndAutoAssign(db, {
    autoAssignIfCreated: false,
    forceAutoAssign: false,
  });
  const maintId = coreRes.categoryIds['Car Maintenance'];
  const createdSubcategories: string[] = [];
  const subcategoryIds: Record<CarMaintenanceSubcategoryKey, number> = {
    oil_change: 0,
    tires: 0,
    battery: 0,
    tracker: 0,
    repairs: 0,
    general_service: 0,
  };
  let reclassifiedCount = 0;
  let fromParentCount = 0;
  let fromOtherCount = 0;

  const beforeCatMap = captureCategorySnapshots(db);
  const beforeTxMap = captureTxSnapshots(db);
  const updatedCatIds: number[] = [];
  const updatedTxIds: number[] = [];
  const batchId = createHistoryBatchId('carmaint');

  db.run('BEGIN TRANSACTION');
  try {
    const existingCats = queryRows<Record<string, unknown>>(
      db,
      `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType FROM tblCategory`
    );

    const parsedCats: CategoryRow[] = existingCats.map((r) => {
      const CategoryName = String(r.CategoryName ?? '');
      const SubCategory1 = String(r.SubCategory1 ?? '');
      return {
        CategoryID: Math.trunc(safeNumeric(r.CategoryID)),
        CategoryName,
        SubCategory1,
        SubCategory2: String(r.SubCategory2 ?? ''),
        ParentID: Math.trunc(safeNumeric(r.ParentID)),
        FlowType: resolveExplicitOrCanonicalFlowType(r.FlowType, { CategoryName, SubCategory1 }),
      };
    });

    for (const spec of CAR_MAINTENANCE_SUBCATEGORY_SPECS) {
      const normName = spec.name.toLowerCase();
      let existing =
        parsedCats.find(
          (c) => c.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase() === normName
        ) ??
        parsedCats.find(
          (c) => c.ParentID === maintId && getCarMaintenanceSubcategoryKey(c) === spec.key
        );

      if (existing && existing.CategoryID > 0) {
        subcategoryIds[spec.key] = existing.CategoryID;
        const needsParentFix = maintId > 0 && existing.ParentID !== maintId;
        const needsFlowFix = normalizeCategoryFlowType(existing.FlowType) === null;
        const needsSub1Fix = !existing.SubCategory1.trim();
        if (needsParentFix || needsFlowFix || needsSub1Fix) {
          db.run(
            `UPDATE tblCategory SET ParentID = ?, FlowType = ?, SubCategory1 = ? WHERE CategoryID = ?`,
            [
              maintId > 0 ? maintId : existing.ParentID,
              normalizeCategoryFlowType(existing.FlowType) ?? spec.flowType,
              existing.SubCategory1.trim() || spec.subCategory1,
              existing.CategoryID,
            ]
          );
          updatedCatIds.push(existing.CategoryID);
        }
      } else {
        db.run(
          `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
           VALUES (?, ?, ?, ?, ?)`,
          [spec.name, spec.subCategory1, spec.subCategory2, maintId, spec.flowType]
        );
        const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
        const newId = Math.trunc(safeNumeric(res[0]?.id));
        subcategoryIds[spec.key] = newId;
        createdSubcategories.push(spec.name);
      }
    }

    const shouldAutoClassify =
      options?.autoClassifyExisting !== false &&
      (!options?.onlyIfCreated || createdSubcategories.length > 0);

    if (shouldAutoClassify) {
      const freshCats = queryRows<Record<string, unknown>>(
        db,
        `SELECT CategoryID, CategoryName, SubCategory1, SubCategory2, ParentID, FlowType FROM tblCategory`
      );
      const catMap = new Map<number, CategoryRow>();
      for (const r of freshCats) {
        const CategoryName = String(r.CategoryName ?? '');
        const SubCategory1 = String(r.SubCategory1 ?? '');
        const CategoryID = Math.trunc(safeNumeric(r.CategoryID));
        catMap.set(CategoryID, {
          CategoryID,
          CategoryName,
          SubCategory1,
          SubCategory2: String(r.SubCategory2 ?? ''),
          ParentID: Math.trunc(safeNumeric(r.ParentID)),
          FlowType: resolveExplicitOrCanonicalFlowType(r.FlowType, { CategoryName, SubCategory1 }),
        });
      }

      const allPayees = queryRows<Record<string, unknown>>(
        db,
        `SELECT PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2 FROM tblPayees`
      );
      const payeeMap = new Map<number, PayeeRow>();
      for (const p of allPayees) {
        const PayeeID = Math.trunc(safeNumeric(p.PayeeID));
        payeeMap.set(PayeeID, {
          PayeeID,
          PayeeName: String(p.PayeeName ?? ''),
          PayeeCategory: Math.trunc(safeNumeric(p.PayeeCategory)),
          PayeeCategoryTags: parsePayeeCategoryTags(p.PayeeCategoryTags),
          Type: String(p.Type ?? ''),
          SubPayee1: String(p.SubPayee1 ?? ''),
          SubPayee2: String(p.SubPayee2 ?? ''),
        });
      }

      const txRows = queryRows<Record<string, unknown>>(
        db,
        `SELECT RecNo, PayeeName, Category, Note1, Note2 FROM tblData20252026`
      );
      const updateStmt = db.prepare(`UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`);

      for (const row of txRows) {
        const recNo = Math.trunc(safeNumeric(row.RecNo));
        const payeeId = Math.trunc(safeNumeric(row.PayeeName));
        const catId = Math.trunc(safeNumeric(row.Category));
        const currentCat = catMap.get(catId);
        const currentCatNorm = (currentCat?.CategoryName ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
        const isGenericMaint =
          currentCatNorm === 'car maintenance' || currentCatNorm === 'car - maintenance';
        const isAlreadyCarOther =
          currentCat && isCarBusinessCategoryName(currentCat.CategoryName) && !isGenericMaint;

        // Preserve rows already explicitly in Car Investment, Car Income, or any Maintenance Subcategory
        if (isAlreadyCarOther) continue;

        const ruleMatch = classifyCarTransactionRule({
          payee: payeeMap.get(payeeId),
          category: currentCat,
          note1: row.Note1 ? String(row.Note1) : '',
          note2: row.Note2 ? String(row.Note2) : '',
        });
        if (!ruleMatch || !ruleMatch.maintenanceSubKey || ruleMatch.confidence !== 'high') {
          if (currentCatNorm === 'car - maintenance' && maintId > 0 && maintId !== catId) {
            updateStmt.run([maintId, recNo]);
            updatedTxIds.push(recNo);
          }
          continue;
        }

        const targetId = subcategoryIds[ruleMatch.maintenanceSubKey];
        if (targetId > 0 && targetId !== catId) {
          updateStmt.run([targetId, recNo]);
          reclassifiedCount += 1;
          updatedTxIds.push(recNo);
          if (isGenericMaint) fromParentCount += 1;
          else fromOtherCount += 1;
        }
      }
      updateStmt.free();
    }

    if (updatedCatIds.length > 0) {
      const afterCatMap = captureCategorySnapshots(db, updatedCatIds);
      for (const id of updatedCatIds) {
        recordCategoryUpdate(
          db,
          beforeCatMap.get(id),
          afterCatMap.get(id),
          'Link Car Maintenance Subcategories',
          batchId
        );
      }
    }
    if (updatedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, updatedTxIds);
      for (const id of updatedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(id),
          afterTxMap.get(id),
          'Car Maintenance Subcategory Classification',
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return {
    createdSubcategories,
    reclassifiedCount,
    fromParentCount,
    fromOtherCount,
    subcategoryIds,
  };
}

export function bulkAssignCarCategories(
  db: Database,
  updates: Array<{ recNo: number; categoryId: number }>
): number {
  if (updates.length === 0) return 0;
  const recNos = Array.from(new Set(updates.map((u) => Math.trunc(u.recNo)).filter((r) => r > 0)));
  const beforeMap = captureTxSnapshots(db, recNos);
  const batchId = createHistoryBatchId('carcat');
  let updated = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmt = db.prepare(`UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`);
    for (const item of updates) {
      const catId = Math.trunc(item.categoryId);
      const recNo = Math.trunc(item.recNo);
      if (catId > 0 && recNo > 0) {
        stmt.run([catId, recNo]);
        updated += 1;
      }
    }
    stmt.free();
    const afterMap = captureTxSnapshots(db, recNos);
    for (const recNo of recNos) {
      recordTxUpdate(
        db,
        beforeMap.get(recNo),
        afterMap.get(recNo),
        'Car Category Assignment',
        batchId
      );
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return updated;
}

export function bulkTagPayeesCategories(
  db: Database,
  updates: Array<{ payeeId: number; tags: number[]; defaultCategoryId?: number }>
): number {
  if (updates.length === 0) return 0;
  ensurePayeeCategoryTagsColumn(db);
  const payeeIds = Array.from(
    new Set(updates.map((u) => Math.trunc(u.payeeId)).filter((id) => id > 0))
  );
  const beforeMap = capturePayeeSnapshots(db, payeeIds);
  const batchId = createHistoryBatchId('ptag');
  let updated = 0;
  db.run('BEGIN TRANSACTION');
  try {
    const stmtWithDefault = db.prepare(
      `UPDATE tblPayees SET PayeeCategoryTags = ?, PayeeCategory = ? WHERE PayeeID = ?`
    );
    const stmtTagsOnly = db.prepare(
      `UPDATE tblPayees SET PayeeCategoryTags = ? WHERE PayeeID = ?`
    );
    for (const u of updates) {
      const payeeId = Math.trunc(u.payeeId);
      if (payeeId <= 0) continue;
      const tagsStr = serializePayeeCategoryTags(u.tags);
      if (u.defaultCategoryId !== undefined && u.defaultCategoryId > 0) {
        stmtWithDefault.run([tagsStr, Math.trunc(u.defaultCategoryId), payeeId]);
      } else {
        stmtTagsOnly.run([tagsStr, payeeId]);
      }
      updated += 1;
    }
    stmtWithDefault.free();
    stmtTagsOnly.free();
    const afterMap = capturePayeeSnapshots(db, payeeIds);
    for (const id of payeeIds) {
      recordPayeeUpdate(
        db,
        beforeMap.get(id),
        afterMap.get(id),
        'Payee Category Tagging',
        batchId
      );
    }
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return updated;
}

export function purgeHistoryEntries(db: Database, historyIds: number[]): number {
  const removed = purgeHistoryEntriesRaw(db, historyIds);
  if (removed > 0) {
    pruneUnusedMediaAssets(db);
  }
  return removed;
}

export function clearRestoredHistory(db: Database): number {
  const removed = clearRestoredHistoryRaw(db);
  if (removed > 0) {
    pruneUnusedMediaAssets(db);
  }
  return removed;
}

export function clearAllRecordHistory(
  db: Database,
  actionType?: 'delete' | 'update'
): number {
  const removed = clearAllRecordHistoryRaw(db, actionType);
  if (removed > 0) {
    pruneUnusedMediaAssets(db);
  }
  return removed;
}

function isBhariaEnclaveMatch(text: string): boolean {
  const normalized = text.replace(/[-_(),./]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /\bb[ae]?h?[a]?r[iy]+a\b/i.test(normalized) && /\benclave\b/i.test(normalized);
}

export function ensureHouseConstructionForBhariaEnclave(db: Database): {
  categoryId: number;
  createdCategory: boolean;
  updatedPayees: number;
  updatedTransactions: number;
} {
  ensurePayeeCategoryTagsColumn(db);

  const existingCats = queryRows<Record<string, unknown>>(
    db,
    `SELECT CategoryID, CategoryName, FlowType FROM tblCategory`
  );
  const existingHouseCat = existingCats.find(
    (c) =>
      String(c.CategoryName ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase() === 'house construction'
  );

  const existedBefore = Boolean(existingHouseCat);
  let categoryId = existingHouseCat ? Math.trunc(safeNumeric(existingHouseCat.CategoryID)) : 0;
  let createdCategory = false;
  let updatedPayees = 0;
  let updatedTransactions = 0;

  const beforePayeeMap = capturePayeeSnapshots(db);
  const beforeTxMap = captureTxSnapshots(db);
  const updatedPayeeIds: number[] = [];
  const updatedTxIds: number[] = [];
  const batchId = createHistoryBatchId('houseconst');

  db.run('BEGIN TRANSACTION');
  try {
    if (categoryId <= 0) {
      db.run(
        `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
         VALUES (?, ?, ?, 0, ?)`,
        ['House Construction', 'Real Estate', 'Construction', 'investment']
      );
      const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      categoryId = Math.trunc(safeNumeric(res[0]?.id));
      createdCategory = categoryId > 0;
    } else if (!normalizeCategoryFlowType(existingHouseCat?.FlowType)) {
      db.run(`UPDATE tblCategory SET FlowType = ? WHERE CategoryID = ?`, ['investment', categoryId]);
    }

    if (categoryId > 0) {
      const allPayees = queryRows<Record<string, unknown>>(
        db,
        `SELECT PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2 FROM tblPayees`
      );

      const enclavePayees = allPayees.filter((p) =>
        isBhariaEnclaveMatch(
          `${String(p.PayeeName ?? '')} ${String(p.SubPayee1 ?? '')} ${String(p.SubPayee2 ?? '')}`
        )
      );
      const houseSpecificPayees = enclavePayees.filter((p) =>
        /\bhouse\b/i.test(
          `${String(p.PayeeName ?? '')} ${String(p.SubPayee1 ?? '')} ${String(p.SubPayee2 ?? '')}`
        )
      );
      const targetPayees = houseSpecificPayees.length > 0 ? houseSpecificPayees : enclavePayees;

      if (targetPayees.length > 0) {
        const updatePayeeStmt = db.prepare(
          `UPDATE tblPayees SET PayeeCategory = ?, PayeeCategoryTags = ? WHERE PayeeID = ?`
        );
        const updateTxStmt = db.prepare(
          `UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`
        );

        for (const p of targetPayees) {
          const payeeId = Math.trunc(safeNumeric(p.PayeeID));
          if (payeeId <= 0) continue;

          const currentCat = Math.trunc(safeNumeric(p.PayeeCategory));
          const currentTags = parsePayeeCategoryTags(p.PayeeCategoryTags);
          const shouldAssignPayee = !existedBefore || currentCat <= 0;

          if (shouldAssignPayee && (currentCat !== categoryId || !currentTags.includes(categoryId))) {
            const nextTags = serializePayeeCategoryTags([...currentTags, categoryId]);
            updatePayeeStmt.run([categoryId, nextTags, payeeId]);
            updatedPayees += 1;
            updatedPayeeIds.push(payeeId);
          }

          const payeeTxs = queryRows<{ RecNo: number; Category: number }>(
            db,
            `SELECT RecNo, Category FROM tblData20252026 WHERE PayeeName = ?`,
            [payeeId]
          );
          for (const tx of payeeTxs) {
            const recNo = Math.trunc(safeNumeric(tx.RecNo));
            const txCat = Math.trunc(safeNumeric(tx.Category));
            const shouldAssignTx = !existedBefore ? txCat !== categoryId : txCat <= 0;
            if (recNo > 0 && shouldAssignTx) {
              updateTxStmt.run([categoryId, recNo]);
              updatedTransactions += 1;
              updatedTxIds.push(recNo);
            }
          }
        }

        updatePayeeStmt.free();
        updateTxStmt.free();
      }
    }

    if (updatedPayeeIds.length > 0) {
      const afterPayeeMap = capturePayeeSnapshots(db, updatedPayeeIds);
      for (const id of updatedPayeeIds) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(id),
          afterPayeeMap.get(id),
          'Assign House Construction to Bharia Enclave House',
          batchId
        );
      }
    }
    if (updatedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, updatedTxIds);
      for (const id of updatedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(id),
          afterTxMap.get(id),
          'Assign House Construction to Bharia Enclave House',
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return {
    categoryId,
    createdCategory,
    updatedPayees,
    updatedTransactions,
  };
}

function isRazaAliMatch(text: string): boolean {
  const normalized = text.replace(/[-_(),./]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /\braza\s+ali\b/i.test(normalized);
}

export function ensurePlotInvestmentForRazaAli(db: Database): {
  categoryId: number;
  createdCategory: boolean;
  updatedPayees: number;
  updatedTransactions: number;
} {
  ensurePayeeCategoryTagsColumn(db);
  ensureRecordHistoryTable(db);

  const existingCats = queryRows<Record<string, unknown>>(
    db,
    `SELECT CategoryID, CategoryName, FlowType FROM tblCategory`
  );
  const existingPlotCat = existingCats.find(
    (c) =>
      String(c.CategoryName ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase() === 'plot investment'
  );

  const existedBefore = Boolean(existingPlotCat);
  let categoryId = existingPlotCat ? Math.trunc(safeNumeric(existingPlotCat.CategoryID)) : 0;
  let createdCategory = false;
  let updatedPayees = 0;
  let updatedTransactions = 0;

  let shouldBackfillAllRaza = !existedBefore;
  if (existedBefore && categoryId > 0) {
    const plotTxCount = queryRows<{ cnt: number }>(
      db,
      `SELECT COUNT(*) AS cnt FROM tblData20252026 WHERE Category = ?`,
      [categoryId]
    )[0]?.cnt ?? 0;
    const plotPayeeCount = queryRows<{ cnt: number }>(
      db,
      `SELECT COUNT(*) AS cnt FROM tblPayees WHERE PayeeCategory = ?`,
      [categoryId]
    )[0]?.cnt ?? 0;
    const plotHistoryCount = queryRows<{ cnt: number }>(
      db,
      `SELECT COUNT(*) AS cnt FROM tblRecordHistory WHERE ActionSource = ?`,
      ['Assign Plot Investment to Raza Ali']
    )[0]?.cnt ?? 0;
    shouldBackfillAllRaza =
      safeNumeric(plotTxCount) === 0 &&
      safeNumeric(plotPayeeCount) === 0 &&
      safeNumeric(plotHistoryCount) === 0;
  }

  const beforePayeeMap = capturePayeeSnapshots(db);
  const beforeTxMap = captureTxSnapshots(db);
  const updatedPayeeIds: number[] = [];
  const updatedTxIds: number[] = [];
  const batchId = createHistoryBatchId('plotinv');

  db.run('BEGIN TRANSACTION');
  try {
    if (categoryId <= 0) {
      db.run(
        `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
         VALUES (?, ?, ?, 0, ?)`,
        ['Plot Investment', 'Real Estate', 'Plot', 'investment']
      );
      const res = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      categoryId = Math.trunc(safeNumeric(res[0]?.id));
      createdCategory = categoryId > 0;
    } else if (!normalizeCategoryFlowType(existingPlotCat?.FlowType)) {
      db.run(`UPDATE tblCategory SET FlowType = ? WHERE CategoryID = ?`, ['investment', categoryId]);
    }

    if (categoryId > 0) {
      const allPayees = queryRows<Record<string, unknown>>(
        db,
        `SELECT PayeeID, PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2 FROM tblPayees`
      );

      const exactNamePayees = allPayees.filter((p) =>
        isRazaAliMatch(String(p.PayeeName ?? ''))
      );
      const targetPayees =
        exactNamePayees.length > 0
          ? exactNamePayees
          : allPayees.filter((p) =>
              isRazaAliMatch(
                `${String(p.PayeeName ?? '')} ${String(p.SubPayee1 ?? '')} ${String(p.SubPayee2 ?? '')}`
              )
            );

      if (targetPayees.length > 0) {
        const updatePayeeStmt = db.prepare(
          `UPDATE tblPayees SET PayeeCategory = ?, PayeeCategoryTags = ? WHERE PayeeID = ?`
        );
        const updateTxStmt = db.prepare(
          `UPDATE tblData20252026 SET Category = ? WHERE RecNo = ?`
        );

        for (const p of targetPayees) {
          const payeeId = Math.trunc(safeNumeric(p.PayeeID));
          if (payeeId <= 0) continue;

          const currentCat = Math.trunc(safeNumeric(p.PayeeCategory));
          const currentTags = parsePayeeCategoryTags(p.PayeeCategoryTags);
          const shouldAssignPayee = shouldBackfillAllRaza || currentCat <= 0;

          if (shouldAssignPayee && (currentCat !== categoryId || !currentTags.includes(categoryId))) {
            const nextTags = serializePayeeCategoryTags([...currentTags, categoryId]);
            updatePayeeStmt.run([categoryId, nextTags, payeeId]);
            updatedPayees += 1;
            updatedPayeeIds.push(payeeId);
          }

          const payeeTxs = queryRows<{ RecNo: number; Category: number }>(
            db,
            `SELECT RecNo, Category FROM tblData20252026 WHERE PayeeName = ?`,
            [payeeId]
          );
          for (const tx of payeeTxs) {
            const recNo = Math.trunc(safeNumeric(tx.RecNo));
            const txCat = Math.trunc(safeNumeric(tx.Category));
            const shouldAssignTx = shouldBackfillAllRaza ? txCat !== categoryId : txCat <= 0;
            if (recNo > 0 && shouldAssignTx) {
              updateTxStmt.run([categoryId, recNo]);
              updatedTransactions += 1;
              updatedTxIds.push(recNo);
            }
          }
        }

        updatePayeeStmt.free();
        updateTxStmt.free();
      }
    }

    if (updatedPayeeIds.length > 0) {
      const afterPayeeMap = capturePayeeSnapshots(db, updatedPayeeIds);
      for (const id of updatedPayeeIds) {
        recordPayeeUpdate(
          db,
          beforePayeeMap.get(id),
          afterPayeeMap.get(id),
          'Assign Plot Investment to Raza Ali',
          batchId
        );
      }
    }
    if (updatedTxIds.length > 0) {
      const afterTxMap = captureTxSnapshots(db, updatedTxIds);
      for (const id of updatedTxIds) {
        recordTxUpdate(
          db,
          beforeTxMap.get(id),
          afterTxMap.get(id),
          'Assign Plot Investment to Raza Ali',
          batchId
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  return {
    categoryId,
    createdCategory,
    updatedPayees,
    updatedTransactions,
  };
}

export interface CsvImportBatchInput {
  newCategories: Array<{
    key: string;
    categoryName: string;
    subCategory1: string;
    subCategory2: string;
    flowType: CategoryFlowType;
  }>;
  newPayees: Array<{
    key: string;
    payeeName: string;
    type: string;
    subPayee1: string;
    subPayee2: string;
    defaultCategoryKey: string;
    tagCategoryKeys: string[];
  }>;
  rows: Array<{
    transDate: string;
    payeeId: number;
    newPayeeKey: string | null;
    categoryId: number;
    newCategoryKey: string | null;
    currency: CurrencyCode;
    amountRs: number;
    amountUsd: number;
    note1: string;
    note2: string;
  }>;
}

export function importCsvRowsToDatabase(
  db: Database,
  input: CsvImportBatchInput
): {
  insertedCount: number;
  createdCategoriesCount: number;
  createdPayeesCount: number;
  insertedRecNos: number[];
} {
  if (input.rows.length === 0) {
    return {
      insertedCount: 0,
      createdCategoriesCount: 0,
      createdPayeesCount: 0,
      insertedRecNos: [],
    };
  }

  ensureCoreTablesAutoIncrement(db);
  ensurePayeeCategoryTagsColumn(db);
  ensureMediaAssetsTable(db);

  const catIdByKey = new Map<string, number>();
  const payeeIdByKey = new Map<string, number>();
  const insertedRecNos: number[] = [];
  let createdCategoriesCount = 0;
  let createdPayeesCount = 0;

  const neededNewCatKeys = new Set<string>();
  const neededNewPayeeKeys = new Set<string>();
  for (const row of input.rows) {
    if (row.categoryId <= 0 && row.newCategoryKey) {
      neededNewCatKeys.add(row.newCategoryKey);
    }
    if (row.payeeId <= 0 && row.newPayeeKey) {
      neededNewPayeeKeys.add(row.newPayeeKey);
    }
  }
  for (const np of input.newPayees) {
    if (!neededNewPayeeKeys.has(np.key)) continue;
    if (np.defaultCategoryKey.startsWith('NEW_CAT:')) {
      neededNewCatKeys.add(np.defaultCategoryKey);
    }
    for (const tk of np.tagCategoryKeys) {
      if (tk.startsWith('NEW_CAT:')) {
        neededNewCatKeys.add(tk);
      }
    }
  }

  const resolveCategoryKey = (key: string): number => {
    if (!key) return 0;
    if (key.startsWith('ID:')) {
      return Math.trunc(safeNumeric(key.slice(3)));
    }
    return catIdByKey.get(key) ?? 0;
  };

  db.run('BEGIN TRANSACTION');
  try {
    // 1. Ensure needed new categories exist
    const existingCats = queryRows<{ CategoryID: number; CategoryName: string }>(
      db,
      `SELECT CategoryID, CategoryName FROM tblCategory`
    );
    const catByLowerName = new Map<string, number>();
    for (const c of existingCats) {
      const n = String(c.CategoryName ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (n && !catByLowerName.has(n)) {
        catByLowerName.set(n, Math.trunc(safeNumeric(c.CategoryID)));
      }
    }

    const insertCatStmt = db.prepare(
      `INSERT INTO tblCategory (CategoryName, SubCategory1, SubCategory2, ParentID, FlowType)
       VALUES (?, ?, ?, 0, ?)`
    );
    for (const spec of input.newCategories) {
      if (!neededNewCatKeys.has(spec.key)) continue;
      const cleanName = spec.categoryName.replace(/\s+/g, ' ').trim();
      const lowerName = cleanName.toLowerCase();
      const existingId = catByLowerName.get(lowerName);
      if (existingId && existingId > 0) {
        catIdByKey.set(spec.key, existingId);
        continue;
      }
      const flowType: CategoryFlowType = normalizeCategoryFlowType(spec.flowType) ?? 'unassigned';
      insertCatStmt.run([
        cleanName,
        spec.subCategory1.trim(),
        spec.subCategory2.trim(),
        flowType,
      ]);
      const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      const newId = Math.trunc(safeNumeric(idRes[0]?.id));
      if (newId > 0) {
        catIdByKey.set(spec.key, newId);
        catByLowerName.set(lowerName, newId);
        createdCategoriesCount += 1;
      }
    }
    insertCatStmt.free();

    // 2. Ensure needed new payees exist
    const existingPayees = queryRows<{ PayeeID: number; PayeeName: string }>(
      db,
      `SELECT PayeeID, PayeeName FROM tblPayees`
    );
    const payeeByLowerName = new Map<string, number>();
    for (const p of existingPayees) {
      const n = String(p.PayeeName ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (n && !payeeByLowerName.has(n)) {
        payeeByLowerName.set(n, Math.trunc(safeNumeric(p.PayeeID)));
      }
    }

    const insertPayeeStmt = db.prepare(
      `INSERT INTO tblPayees (PayeeName, PayeeCategory, PayeeCategoryTags, Type, SubPayee1, SubPayee2)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const spec of input.newPayees) {
      if (!neededNewPayeeKeys.has(spec.key)) continue;
      const cleanName = spec.payeeName.replace(/\s+/g, ' ').trim();
      const lowerName = cleanName.toLowerCase();
      const existingId = payeeByLowerName.get(lowerName);
      if (existingId && existingId > 0) {
        payeeIdByKey.set(spec.key, existingId);
        continue;
      }
      const defCatId = resolveCategoryKey(spec.defaultCategoryKey);
      const tagIds = spec.tagCategoryKeys
        .map((tk) => resolveCategoryKey(tk))
        .filter((id) => id > 0);
      const mergedTags = defCatId > 0 ? Array.from(new Set([defCatId, ...tagIds])) : tagIds;
      insertPayeeStmt.run([
        cleanName,
        defCatId,
        serializePayeeCategoryTags(mergedTags),
        spec.type.trim(),
        spec.subPayee1.trim(),
        spec.subPayee2.trim(),
      ]);
      const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      const newId = Math.trunc(safeNumeric(idRes[0]?.id));
      if (newId > 0) {
        payeeIdByKey.set(spec.key, newId);
        payeeByLowerName.set(lowerName, newId);
        createdPayeesCount += 1;
      }
    }
    insertPayeeStmt.free();

    // 3. Insert transactions
    const insertTxStmt = db.prepare(
      `INSERT INTO tblData20252026 (TransDate, PayeeName, Category, RsDollar, Amount, AmountInDollar, Note1, Note2)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const row of input.rows) {
      const resolvedPayeeId =
        row.payeeId > 0
          ? Math.trunc(row.payeeId)
          : row.newPayeeKey
            ? (payeeIdByKey.get(row.newPayeeKey) ?? 0)
            : 0;
      const resolvedCatId =
        row.categoryId > 0
          ? Math.trunc(row.categoryId)
          : row.newCategoryKey
            ? (catIdByKey.get(row.newCategoryKey) ?? 0)
            : 0;

      const normDate = normalizeDateToISO(row.transDate);
      const normalizedNote2 = normalizeNote2ForStorage(db, row.note2 ?? '');
      insertTxStmt.run([
        normDate,
        resolvedPayeeId,
        resolvedCatId,
        row.currency,
        safeNumeric(row.amountRs),
        safeNumeric(row.amountUsd),
        row.note1 ?? '',
        normalizedNote2,
      ]);
      const idRes = queryRows<{ id: number }>(db, `SELECT last_insert_rowid() AS id`);
      insertedRecNos.push(Math.trunc(safeNumeric(idRes[0]?.id)));
    }
    insertTxStmt.free();

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  ensureCarCategoriesAndAutoAssign(db, {
    autoAssignIfCreated: false,
    forceTagPlatePayees: true,
  });
  ensureCarMaintenanceSubcategoriesAndClassify(db, { autoClassifyExisting: false });
  ensureHouseConstructionForBhariaEnclave(db);
  ensurePlotInvestmentForRazaAli(db);

  return {
    insertedCount: insertedRecNos.length,
    createdCategoriesCount,
    createdPayeesCount,
    insertedRecNos,
  };
}




