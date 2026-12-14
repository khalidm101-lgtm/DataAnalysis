import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Database, SqlJsStatic } from 'sql.js';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Car,
  Cloud,
  Copy,
  Download,
  FileArchive,
  FileDown,
  FileSpreadsheet,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import type {
  CategoryFlowType,
  DbMetadata,
  DisplayCurrency,
  EnrichedTransaction,
  FilterState,
  LedgerSnapshot,
  ListsSubTab,
  MainTab,
  RecordHistoryActionType,
  TableSchemaSummary,
  TransactionRow,
} from './types/ledger';
import {
  bulkAssignCarCategories,
  bulkDeleteTransactions,
  bulkInsertTransactions,
  bulkMergePayeeCluster,
  bulkReassignTransactionFK,
  bulkRecalculateFxAmounts,
  bulkTagPayeesCategories,
  bulkUpdatePayeesMetadata,
  bulkUpsertExchangeRates,
  clearAllRecordHistory,
  clearRestoredHistory,
  convertMissingDollarAmountsInLedger,
  createBlankDatabase,
  createCarBusinessBlankDatabase,
  createSampleDatabase,
  deleteCategorySafe,
  deleteExchangeRate,
  deletePayeeSafe,
  deleteTransaction,
  ensureCarCategoriesAndAutoAssign,
  ensureCarMaintenanceSubcategoriesAndClassify,
  getExchangeRateStats,
  getSqlJs,
  importCsvRowsToDatabase,
  insertCategory,
  insertExchangeRate,
  insertPayee,
  insertTransaction,
  inspectDatabaseSchema,
  mergeDuplicateCategory,
  mergeDuplicatePayee,
  openDatabaseFromBytes,
  pruneUnusedCategories,
  pruneUnusedPayees,
  purgeHistoryEntries,
  readLedgerSnapshot,
  restoreHistoryBatch,
  restoreHistoryEntry,
  tagVehiclePayeesGroup,
  trimAllTextWhitespace,
  unifyVehiclePayeesMerge,
  updateCategory,
  updateCategoryFlowType,
  updateExchangeRate,
  updatePayee,
  updateTransaction,
  updateTransactionInlineFK,
  type CategoryInput,
  type CsvImportBatchInput,
  type DuplicateRateStrategy,
  type ExchangeRateInput,
  type PayeeInput,
  type PayeeMetadataUpdate,
  type TransactionInput,
  type VehicleMergeGroup,
} from './db/sqliteEngine';
import {
  applyCarExtractImportToDatabase,
  buildCarBusinessDatabaseBytes,
  inspectCarBusinessChanges,
  markCarBusinessRecordsExtracted,
  type CarExtractPreviewRow,
  type MeridianCarExtractPackage,
} from './db/carBusinessSync';
import { loadDatabaseFromStorage, saveDatabaseToStorage, type LedgerWorkspaceKey } from './db/indexedDbStorage';
import {
  MONTH_NAMES_LONG,
  enrichTransactions,
  exportTransactionsToCsv,
  formatDateAlpha,
  formatPKRWhole,
  formatUSDWhole,
  getDatePresetRange,
  getFlowTypeLabel,
  getTodayISO,
  normalizeDateToISO,
} from './utils/formatters';
import { getNote2PlainTextSummary } from './utils/note2Media';
import { KpiSummaryGrid } from './components/KpiSummaryGrid';
import { FilterBar } from './components/FilterBar';
import { TransactionForm } from './components/TransactionForm';
import { TransactionTable } from './components/TransactionTable';
import { AnalyticsSection } from './components/AnalyticsSection';
import { FleetPnlSection } from './components/FleetPnlSection';
import { ManageListsView } from './components/ManageListsView';
import { DataHealthView, type HealthSectionFilter } from './components/DataHealthView';
import { RecordHistoryView } from './components/RecordHistoryView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { RepeatTransactionModal } from './components/RepeatTransactionModal';
import { RepeatPayeeRecordsModal } from './components/RepeatPayeeRecordsModal';
import { DuplicateTransactionModal } from './components/DuplicateTransactionModal';
import { CsvImportModal } from './components/CsvImportModal';
import { SectionLabel, type SectionLayoutControls } from './components/SectionLabel';
import { ResizableSectionShell } from './components/ResizableBox';
import {
  GoogleDriveSyncModal,
  type LinkedDriveFileMeta,
} from './components/GoogleDriveSyncModal';
import { ShareCarBusinessModal } from './components/ShareCarBusinessModal';
import { CarBusinessExtractModal } from './components/CarBusinessExtractModal';
import { ImportCarExtractModal } from './components/ImportCarExtractModal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PasswordGateScreen } from './components/PasswordGateScreen';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { broadcastSectionsOpen, useSectionCollapse } from './hooks/useSectionCollapse';
import { useOrderedIds } from './hooks/useLayoutPreferences';
import {
  authFetch,
  EDITION_CHANGE_EVENT,
  fetchCarBusinessExtractsFromServer,
  fetchCarBusinessSeedFromServer,
  getActiveAppScope,
  getAuthSessionSnapshot,
  isStandaloneCarEditionDefault,
  lockSession,
  markCarBusinessExtractImported,
  navigateAppEdition,
  subscribeAuthSession,
  validateStoredSession,
  type AppAuthScope,
  type AuthSessionSnapshot,
} from './services/appLockAuth';
import { START_WITH_BLANK_DATABASE } from './config/appEdition';
import {
  clearCachedToken,
  googleSignIn,
  initAuth,
  logout as googleLogout,
} from './services/googleAuth';
import type { DriveLedgerFile } from './services/googleDriveSync';

type LedgerSectionId = 'sec1' | 'sec2' | 'sec3' | 'sec4' | 'sec5' | 'sec6';
type AnalyticsSectionId = 'sec1' | 'sec3' | 'sec4' | 'sec6' | 'sec7';

const DEFAULT_LEDGER_SECTION_ORDER: readonly LedgerSectionId[] = [
  'sec1',
  'sec2',
  'sec3',
  'sec4',
  'sec5',
  'sec6',
];

const DEFAULT_ANALYTICS_SECTION_ORDER: readonly AnalyticsSectionId[] = [
  'sec1',
  'sec3',
  'sec4',
  'sec6',
  'sec7',
];

const INITIAL_FILTERS: FilterState = {
  datePreset: 'all_time',
  selectedMonth: 'all',
  selectedYear: 'all',
  customStart: '2025-01-01',
  customEnd: getTodayISO(),
  categoryId: 'all',
  payeeId: 'all',
  payeeType: 'all',
  subPayee1: 'all',
  currency: 'all',
  search: '',
};

export default function App() {
  const [scope, setScope] = useState<AppAuthScope>(() => getActiveAppScope());
  const [authSession, setAuthSession] = useState<AuthSessionSnapshot>(() =>
    getAuthSessionSnapshot(scope)
  );

  useEffect(() => {
    const syncScope = () => {
      const nextScope = getActiveAppScope();
      setScope(nextScope);
      setAuthSession(getAuthSessionSnapshot(nextScope));
    };
    window.addEventListener('popstate', syncScope);
    window.addEventListener(EDITION_CHANGE_EVENT, syncScope);
    return () => {
      window.removeEventListener('popstate', syncScope);
      window.removeEventListener(EDITION_CHANGE_EVENT, syncScope);
    };
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title =
        scope === 'car_business'
          ? 'Car Business Ledger — Meridian Fleet Edition'
          : 'Meridian Ledger — Multi-Currency SQLite Financial Ledger';
    }
  }, [scope]);

  useEffect(() => {
    return subscribeAuthSession((snap) => {
      setAuthSession({ ...snap, scope });
    });
  }, [scope]);

  useEffect(() => {
    if (authSession.unlocked) {
      void validateStoredSession(scope);
    }
  }, [authSession.unlocked, scope]);

  if (!authSession.unlocked) {
    return (
      <PasswordGateScreen
        scope={scope}
        onUnlocked={() => setAuthSession(getAuthSessionSnapshot(scope))}
      />
    );
  }

  return <UnlockedMeridianLedger key={scope} scope={scope} envManaged={authSession.envManaged} />;
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function UnlockedMeridianLedger({
  scope,
  envManaged,
}: {
  scope: AppAuthScope;
  envManaged: boolean;
}) {
  const isCarBiz = scope === 'car_business';
  const storageWorkspace: LedgerWorkspaceKey = isCarBiz ? 'car_business' : 'main';
  const forexAutoSyncKey = isCarBiz
    ? 'meridian_car_forexpk_autosync_enabled'
    : 'meridian_forexpk_autosync_enabled';
  const forexLastSyncAtKey = isCarBiz
    ? 'meridian_car_forexpk_last_sync_at'
    : 'meridian_forexpk_last_sync_at';
  const forexLastSyncDateKey = isCarBiz
    ? 'meridian_car_forexpk_last_sync_date'
    : 'meridian_forexpk_last_sync_date';
  const forexSyncedMarkerKey = isCarBiz
    ? 'meridian_car_forexpk_interbank_buying_synced_v2'
    : 'meridian_forexpk_interbank_buying_synced_v2';

  const sqlRef = useRef<SqlJsStatic | null>(null);
  const dbRef = useRef<Database | null>(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [shareCarModalOpen, setShareCarModalOpen] = useState(false);
  const [carExtractModalOpen, setCarExtractModalOpen] = useState(false);
  const [importCarExtractModalOpen, setImportCarExtractModalOpen] = useState(false);
  const [reloadCarSeedConfirmOpen, setReloadCarSeedConfirmOpen] = useState(false);
  const [pendingCarExtractsCount, setPendingCarExtractsCount] = useState(0);

  useEffect(() => {
    return () => {
      if (dbRef.current) {
        dbRef.current.close();
        dbRef.current = null;
      }
    };
  }, []);

  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<LedgerSnapshot>({
    transactions: [],
    payees: [],
    categories: [],
    exchangeRates: [],
    recordHistory: [],
    extraTables: [],
  });
  const [dbMeta, setDbMeta] = useState<DbMetadata>({
    fileName: isCarBiz
      ? 'Car_Business_Ledger.db'
      : START_WITH_BLANK_DATABASE
        ? 'Meridian_Ledger_New.db'
        : 'Sample_Ledger_2025_2026.db',
    lastModified: new Date().toISOString(),
    isSample: !isCarBiz && !START_WITH_BLANK_DATABASE,
    extraTables: [],
  });
  const [tableSchemas, setTableSchemas] = useState<TableSchemaSummary[]>([]);

  const [activeTab, setActiveTab] = useState<MainTab>('ledger');
  const [listsSubTab, setListsSubTab] = useState<ListsSubTab>('categories');
  const [healthSectionFilter, setHealthSectionFilter] = useState<HealthSectionFilter>('all');
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>(isCarBiz ? 'PKR' : 'USD');
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [section1Open, toggleSection1Open] = useSectionCollapse('Section 1', true);
  const [quickAddOpen, toggleQuickAddOpen, setQuickAddOpen] = useSectionCollapse('Section 2', true);
  const {
    order: ledgerSectionOrder,
    moveByDelta: moveLedgerSection,
    moveBefore: moveLedgerSectionBefore,
  } = useOrderedIds<LedgerSectionId>(
    isCarBiz ? 'meridian_car_ledger_section_order_v1' : 'meridian_ledger_section_order_v1',
    DEFAULT_LEDGER_SECTION_ORDER
  );
  const {
    order: analyticsSectionOrder,
    moveByDelta: moveAnalyticsSection,
    moveBefore: moveAnalyticsSectionBefore,
  } = useOrderedIds<AnalyticsSectionId>(
    isCarBiz ? 'meridian_car_analytics_section_order_v1' : 'meridian_analytics_section_order_v1',
    DEFAULT_ANALYTICS_SECTION_ORDER
  );
  const [draggedSectionId, setDraggedSectionId] = useState<string | null>(null);
  const [dropTargetSectionId, setDropTargetSectionId] = useState<string | null>(null);
  const [editingTx, setEditingTx] = useState<TransactionRow | null>(null);
  const [duplicatingRecord, setDuplicatingRecord] = useState<TransactionRow | null>(null);
  const [repeatingTx, setRepeatingTx] = useState<EnrichedTransaction | null>(null);
  const [repeatSummaryModal, setRepeatSummaryModal] = useState<{
    payeeId: number;
    payeeName: string;
    categoryId: number;
    categoryName: string;
    createdRecNos: number[];
  } | null>(null);
  const [deletingTx, setDeletingTx] = useState<EnrichedTransaction | null>(null);
  const [csvImportOpen, setCsvImportOpen] = useState<boolean>(false);
  const [resetConfirmMode, setResetConfirmMode] = useState<'blank' | null>(null);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem(forexAutoSyncKey);
    return saved === null ? true : saved === 'true';
  });
  const [syncingForexPk, setSyncingForexPk] = useState<boolean>(false);
  const [downloadingSourceBackup, setDownloadingSourceBackup] = useState<boolean>(false);
  const [downloadingAppCopy, setDownloadingAppCopy] = useState<boolean>(false);
  const [lastForexSyncAt, setLastForexSyncAt] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(forexLastSyncAtKey);
  });

  const [banner, setBanner] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [isSigningInDrive, setIsSigningInDrive] = useState(false);
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [linkedDriveFile, setLinkedDriveFile] = useState<LinkedDriveFileMeta | null>(() => {
    if (typeof window === 'undefined' || isCarBiz) return null;
    try {
      const raw = window.localStorage.getItem('meridian_drive_linked_file_v1');
      return raw ? (JSON.parse(raw) as LinkedDriveFileMeta) : null;
    } catch {
      return null;
    }
  });
  const [hasUnsyncedDriveChanges, setHasUnsyncedDriveChanges] = useState<boolean>(() => {
    if (typeof window === 'undefined' || isCarBiz) return false;
    return window.localStorage.getItem('meridian_drive_unsynced_v1') === 'true';
  });

  const showNotice = useCallback((type: 'error' | 'success', text: string) => {
    setBanner({ type, text });
  }, []);

  useEffect(() => {
    if (isCarBiz) return;
    const unsubscribe = initAuth(
      (user) => {
        setDriveUser(user);
        setHasDriveToken(true);
      },
      (user) => {
        setDriveUser(user);
        setHasDriveToken(false);
      }
    );
    return unsubscribe;
  }, [isCarBiz]);

  const refreshPendingCarExtractsCount = useCallback(async () => {
    if (isCarBiz) return;
    try {
      const list = await fetchCarBusinessExtractsFromServer();
      setPendingCarExtractsCount(list.filter((e) => !e.importedAt).length);
    } catch {
      // Ignore silent background poll error
    }
  }, [isCarBiz]);

  useEffect(() => {
    if (!isCarBiz) {
      void refreshPendingCarExtractsCount();
    }
  }, [isCarBiz, refreshPendingCarExtractsCount]);

  const persistLinkedDriveFile = useCallback(
    (file: LinkedDriveFileMeta | null) => {
      if (isCarBiz) return;
      setLinkedDriveFile(file);
      if (typeof window !== 'undefined') {
        if (file) {
          window.localStorage.setItem('meridian_drive_linked_file_v1', JSON.stringify(file));
        } else {
          window.localStorage.removeItem('meridian_drive_linked_file_v1');
        }
      }
    },
    [isCarBiz]
  );

  const setUnsyncedDriveFlag = useCallback(
    (dirty: boolean) => {
      if (isCarBiz) return;
      setHasUnsyncedDriveChanges(dirty);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('meridian_drive_unsynced_v1', String(dirty));
      }
    },
    [isCarBiz]
  );

  const handleDriveSignIn = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setIsSigningInDrive(true);
    try {
      const { user } = await googleSignIn();
      setDriveUser(user);
      setHasDriveToken(true);
      showNotice(
        'success',
        `Connected Google Drive${user.email ? ` (${user.email})` : ''}.`
      );
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      showNotice('error', message);
      return { ok: false, error: message };
    } finally {
      setIsSigningInDrive(false);
    }
  }, [showNotice]);

  const handleDriveSignOut = useCallback(async () => {
    await googleLogout();
    setDriveUser(null);
    setHasDriveToken(false);
    showNotice('success', 'Signed out of Google Drive.');
  }, [showNotice]);

  const handleDriveTokenExpired = useCallback(() => {
    clearCachedToken();
    setHasDriveToken(false);
  }, []);

  useEffect(() => {
    if (!banner || banner.type === 'error') return;
    const timer = window.setTimeout(() => setBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  const syncFromDb = useCallback(
    async (db: Database, metaOverride?: DbMetadata) => {
      const nextSnap = readLedgerSnapshot(db);
      setSnapshot(nextSnap);
      setTableSchemas(inspectDatabaseSchema(db));

      const nextMeta: DbMetadata = metaOverride
        ? { ...metaOverride, extraTables: nextSnap.extraTables, lastModified: new Date().toISOString() }
        : {
            ...dbMeta,
            extraTables: nextSnap.extraTables,
            lastModified: new Date().toISOString(),
          };

      if (metaOverride) {
        setDbMeta(nextMeta);
      } else {
        setDbMeta((prev) => ({
          ...prev,
          extraTables: nextSnap.extraTables,
          lastModified: nextMeta.lastModified,
        }));
      }

      const bytes = db.export();
      await saveDatabaseToStorage(bytes, nextMeta, storageWorkspace);
      setUnsyncedDriveFlag(true);
    },
    [dbMeta, setUnsyncedDriveFlag, storageWorkspace]
  );

  const handleLoadBytesFromDrive = useCallback(
    async (bytes: Uint8Array, file: DriveLedgerFile) => {
      if (!sqlRef.current) return;
      const nextDb = openDatabaseFromBytes(sqlRef.current, bytes);
      if (dbRef.current) {
        dbRef.current.close();
      }
      dbRef.current = nextDb;

      const snap = readLedgerSnapshot(nextDb);
      const nextMeta: DbMetadata = {
        fileName: file.name,
        lastModified: file.modifiedTime || new Date().toISOString(),
        isSample: false,
        extraTables: snap.extraTables,
      };
      setSnapshot(snap);
      setTableSchemas(inspectDatabaseSchema(nextDb));
      const pkrCount = snap.transactions.filter((t) => t.RsDollar === 'Rs').length;
      setDisplayCurrency(
        snap.transactions.length > 0 && pkrCount > snap.transactions.length / 2 ? 'PKR' : 'USD'
      );
      setDbMeta(nextMeta);
      setFilters(INITIAL_FILTERS);
      await saveDatabaseToStorage(nextDb.export(), nextMeta, storageWorkspace);
      persistLinkedDriveFile({
        id: file.id,
        name: file.name,
        modifiedTime: file.modifiedTime,
      });
      setUnsyncedDriveFlag(false);
      showNotice(
        'success',
        `Loaded "${file.name}" from Google Drive (${snap.transactions.length} transactions).`
      );
    },
    [persistLinkedDriveFile, setUnsyncedDriveFlag, showNotice, storageWorkspace]
  );

  // Initialize sql.js + restore from IndexedDB or load starter/shared DB
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const SQL = await getSqlJs();
        if (cancelled) return;
        sqlRef.current = SQL;

        const stored = await loadDatabaseFromStorage(storageWorkspace);
        if (cancelled) return;

        let db: Database;
        let meta: DbMetadata;

        if (stored) {
          try {
            db = openDatabaseFromBytes(SQL, stored.bytes);
            meta = stored.meta;
          } catch {
            db = isCarBiz
              ? createCarBusinessBlankDatabase(SQL)
              : START_WITH_BLANK_DATABASE
                ? createBlankDatabase(SQL)
                : createSampleDatabase(SQL);
            meta = {
              fileName: isCarBiz
                ? 'Car_Business_Ledger.db'
                : START_WITH_BLANK_DATABASE
                  ? 'Meridian_Ledger_New.db'
                  : 'Sample_Ledger_2025_2026.db',
              lastModified: new Date().toISOString(),
              isSample: !isCarBiz && !START_WITH_BLANK_DATABASE,
              extraTables: [],
            };
          }
        } else if (isCarBiz) {
          try {
            const seed = await fetchCarBusinessSeedFromServer();
            if (cancelled) return;
            const seedBytes = base64ToUint8(seed.dbBase64);
            db = openDatabaseFromBytes(SQL, seedBytes);
            meta = {
              fileName: seed.meta.fileName || 'Car_Business_Ledger.db',
              lastModified: seed.meta.publishedAt || new Date().toISOString(),
              isSample: false,
              extraTables: [],
            };
            showNotice(
              'success',
              `Loaded shared Car Business Ledger (${seed.meta.txCount} transactions).`
            );
          } catch {
            db = createCarBusinessBlankDatabase(SQL);
            meta = {
              fileName: 'Car_Business_Ledger.db',
              lastModified: new Date().toISOString(),
              isSample: false,
              extraTables: [],
            };
          }
        } else if (START_WITH_BLANK_DATABASE) {
          db = createBlankDatabase(SQL);
          meta = {
            fileName: 'Meridian_Ledger_New.db',
            lastModified: new Date().toISOString(),
            isSample: false,
            extraTables: [],
          };
        } else {
          db = createSampleDatabase(SQL);
          meta = {
            fileName: 'Sample_Ledger_2025_2026.db',
            lastModified: new Date().toISOString(),
            isSample: true,
            extraTables: [],
          };
        }

        dbRef.current = db;
        const nextSnap = readLedgerSnapshot(db);
        setSnapshot(nextSnap);
        setTableSchemas(inspectDatabaseSchema(db));
        const pkrCount = nextSnap.transactions.filter((t) => t.RsDollar === 'Rs').length;
        if (nextSnap.transactions.length > 0 && pkrCount > nextSnap.transactions.length / 2) {
          setDisplayCurrency('PKR');
        }
        const finalMeta = { ...meta, extraTables: nextSnap.extraTables };
        setDbMeta(finalMeta);
        await saveDatabaseToStorage(db.export(), finalMeta, storageWorkspace);

        const todayIso = getTodayISO();
        const autoSyncPref =
          typeof window === 'undefined' ||
          window.localStorage.getItem(forexAutoSyncKey) !== 'false';
        const lastSyncDate =
          typeof window !== 'undefined'
            ? window.localStorage.getItem(forexLastSyncDateKey)
            : null;
        const { count: existingRateCount, latestDate: latestDbRateDate } = getExchangeRateStats(db);

        const isEmptyRates = existingRateCount === 0;
        const needsIncrementalRefresh =
          autoSyncPref &&
          (isEmptyRates ||
            (lastSyncDate !== todayIso && (!latestDbRateDate || latestDbRateDate < todayIso)));

        if (needsIncrementalRefresh) {
          const daysBehind = latestDbRateDate
            ? Math.floor((Date.parse(todayIso) - Date.parse(latestDbRateDate)) / 86400000)
            : Number.POSITIVE_INFINITY;
          const fetchRange: '1y' | '2y' | '5y' | 'all' = !latestDbRateDate
            ? 'all'
            : daysBehind <= 350
              ? '1y'
              : daysBehind <= 700
                ? '2y'
                : daysBehind <= 1800
                  ? '5y'
                  : 'all';
          void (async () => {
            setSyncingForexPk(true);
            try {
              const res = await authFetch(
                `/api/exchange-rates/history?source=forex_pk_interbank&rateSide=buying&range=${fetchRange}&interval=1d`,
                undefined,
                scope
              );
              if (!res.ok) return;
              const data = (await res.json()) as {
                earliestDate?: string | null;
                latestDate?: string | null;
                rates?: ExchangeRateInput[];
              };
              if (!cancelled && dbRef.current === db && data.rates && data.rates.length > 0) {
                const normalizedRates = data.rates
                  .map((r) => ({ ...r, ExhDate: normalizeDateToISO(r.ExhDate) }))
                  .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.ExhDate));
                const newRatesOnly = latestDbRateDate
                  ? normalizedRates.filter((r) => r.ExhDate > latestDbRateDate)
                  : normalizedRates;

                const summary =
                  newRatesOnly.length > 0
                    ? bulkUpsertExchangeRates(db, newRatesOnly, 'skip_existing')
                    : { inserted: 0, updated: 0, skipped: 0 };
                const fxConversion = convertMissingDollarAmountsInLedger(db);
                const syncTimestamp = new Date().toISOString();

                if (
                  summary.inserted > 0 ||
                  fxConversion.convertedUsdCount > 0 ||
                  fxConversion.convertedPkrCount > 0
                ) {
                  const syncedSnap = readLedgerSnapshot(db);
                  setSnapshot(syncedSnap);
                  setTableSchemas(inspectDatabaseSchema(db));
                  const updatedMeta = {
                    ...finalMeta,
                    extraTables: syncedSnap.extraTables,
                    lastModified: syncTimestamp,
                  };
                  setDbMeta(updatedMeta);
                  await saveDatabaseToStorage(db.export(), updatedMeta, storageWorkspace);
                }

                if (typeof window !== 'undefined') {
                  window.localStorage.setItem(
                    forexSyncedMarkerKey,
                    data.latestDate ?? '1'
                  );
                  window.localStorage.setItem(forexLastSyncDateKey, todayIso);
                  window.localStorage.setItem(forexLastSyncAtKey, syncTimestamp);
                }
                setLastForexSyncAt(syncTimestamp);
                if (
                  summary.inserted > 0 ||
                  fxConversion.convertedUsdCount > 0 ||
                  fxConversion.convertedPkrCount > 0
                ) {
                  const convText =
                    fxConversion.convertedUsdCount > 0
                      ? ` · Converted ${fxConversion.convertedUsdCount} missing $ amount${fxConversion.convertedUsdCount === 1 ? '' : 's'}`
                      : '';
                  showNotice(
                    'success',
                    summary.inserted > 0
                      ? `Imported ${summary.inserted} new Forex.pk Interbank Buying rate${summary.inserted === 1 ? '' : 's'} into tblRsDollarExchange${latestDbRateDate ? ` (after ${formatDateAlpha(latestDbRateDate)})` : ''}${convText}.`
                      : `Converted ${fxConversion.convertedUsdCount} missing $ amount${fxConversion.convertedUsdCount === 1 ? '' : 's'} using tblRsDollarExchange.`
                  );
                }
              }
            } catch {
              // Silent background fallback if offline
            } finally {
              if (!cancelled) setSyncingForexPk(false);
            }
          })();
        } else {
          const hasMissingSide = nextSnap.transactions.some(
            (t) =>
              (t.Amount > 0 && t.AmountInDollar === 0) ||
              (t.AmountInDollar > 0 && t.Amount === 0)
          );
          if (hasMissingSide && nextSnap.exchangeRates.length > 0) {
            const fxConversion = convertMissingDollarAmountsInLedger(db);
            if (fxConversion.convertedUsdCount > 0 || fxConversion.convertedPkrCount > 0) {
              const convertedSnap = readLedgerSnapshot(db);
              setSnapshot(convertedSnap);
              setTableSchemas(inspectDatabaseSchema(db));
              await saveDatabaseToStorage(db.export(), finalMeta, storageWorkspace);
              if (fxConversion.convertedUsdCount > 0) {
                showNotice(
                  'success',
                  `Converted ${fxConversion.convertedUsdCount} missing dollar amount${fxConversion.convertedUsdCount === 1 ? '' : 's'} using Forex.pk Interbank Buying rates.`
                );
              }
            }
          }
        }
      } catch (err) {
        showNotice(
          'error',
          err instanceof Error ? err.message : 'Failed to initialize SQLite engine.'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    forexAutoSyncKey,
    forexLastSyncAtKey,
    forexLastSyncDateKey,
    forexSyncedMarkerKey,
    isCarBiz,
    scope,
    showNotice,
    storageWorkspace,
  ]);

  // Enrich & Filter Transactions
  const enrichedTransactions = useMemo(
    () => enrichTransactions(snapshot.transactions, snapshot.payees, snapshot.categories),
    [snapshot.transactions, snapshot.payees, snapshot.categories]
  );

  const availableYears = useMemo(() => {
    const yearSet = new Set<string>(['2025', '2026', getTodayISO().slice(0, 4)]);
    for (const tx of snapshot.transactions) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(tx.TransDate)) {
        yearSet.add(tx.TransDate.slice(0, 4));
      }
    }
    return Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  }, [snapshot.transactions]);

  const filteredTransactions = useMemo(() => {
    const presetRange = getDatePresetRange(filters.datePreset);
    const searchLower = filters.search.trim().toLowerCase();

    return enrichedTransactions.filter((tx) => {
      if (presetRange) {
        if (tx.TransDate < presetRange.start || tx.TransDate > presetRange.end) return false;
      } else if (filters.datePreset === 'month_year') {
        if (filters.selectedYear !== 'all' && tx.TransDate.slice(0, 4) !== filters.selectedYear) {
          return false;
        }
        if (filters.selectedMonth !== 'all' && tx.TransDate.slice(5, 7) !== filters.selectedMonth) {
          return false;
        }
      } else if (filters.datePreset === 'custom') {
        if (filters.customStart && tx.TransDate < filters.customStart) return false;
        if (filters.customEnd && tx.TransDate > filters.customEnd) return false;
      }

      if (filters.categoryId !== 'all' && tx.Category !== filters.categoryId) return false;
      if (filters.payeeIds && filters.payeeIds.length > 0) {
        if (!filters.payeeIds.includes(tx.PayeeName)) return false;
      } else if (filters.payeeId !== 'all' && tx.PayeeName !== filters.payeeId) {
        return false;
      }
      if (filters.payeeType !== 'all') {
        const typeVal = tx.resolvedPayeeType.trim();
        if (filters.payeeType === '__unassigned__') {
          if (typeVal !== '') return false;
        } else if (typeVal !== filters.payeeType) {
          return false;
        }
      }
      if (filters.subPayee1 !== 'all') {
        const sub1Val = tx.resolvedPayeeSub1.trim();
        if (filters.subPayee1 === '__unassigned__') {
          if (sub1Val !== '') return false;
        } else if (sub1Val !== filters.subPayee1) {
          return false;
        }
      }
      if (filters.currency !== 'all' && tx.RsDollar !== filters.currency) return false;

      if (searchLower) {
        const hay = `${tx.resolvedPayeeName} ${tx.resolvedCategoryName} ${tx.resolvedPayeeType} ${tx.resolvedPayeeSub1} ${tx.resolvedPayeeSub2} ${tx.Note1} ${getNote2PlainTextSummary(tx.Note2)}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }

      return true;
    });
  }, [enrichedTransactions, filters]);

  const hasActiveFilters =
    filters.datePreset !== 'all_time' ||
    filters.categoryId !== 'all' ||
    filters.payeeId !== 'all' ||
    (filters.payeeIds && filters.payeeIds.length > 0) ||
    filters.payeeType !== 'all' ||
    filters.subPayee1 !== 'all' ||
    filters.currency !== 'all' ||
    filters.search.trim() !== '';

  const filterSyncKey = useMemo(() => JSON.stringify(filters), [filters]);

  const filterRangeLabel = useMemo(() => {
    switch (filters.datePreset) {
      case 'this_month': {
        const now = new Date();
        return `${MONTH_NAMES_LONG[now.getMonth()]} ${now.getFullYear()}`;
      }
      case 'last_month': {
        const now = new Date();
        const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        return `${MONTH_NAMES_LONG[prev.getMonth()]} ${prev.getFullYear()}`;
      }
      case 'year_2025':
        return 'Year 2025';
      case 'year_2026':
        return 'Year 2026';
      case 'month_year': {
        const mLabel =
          filters.selectedMonth !== 'all'
            ? MONTH_NAMES_LONG[Math.max(0, Math.min(11, Number(filters.selectedMonth) - 1))]
            : '';
        if (mLabel && filters.selectedYear !== 'all') return `${mLabel} ${filters.selectedYear}`;
        if (filters.selectedYear !== 'all') return `Year ${filters.selectedYear}`;
        if (mLabel) return `${mLabel} (All Years)`;
        return 'All Time';
      }
      case 'custom': {
        const start = filters.customStart ? formatDateAlpha(filters.customStart) : 'Start';
        const end = filters.customEnd ? formatDateAlpha(filters.customEnd) : 'End';
        return `${start} – ${end}`;
      }
      case 'all_time':
      default:
        return 'All Time';
    }
  }, [filters]);

  const runForexPkSyncIntoDb = async (
    targetDb: Database,
    targetMeta: DbMetadata,
    options?: {
      range?: 'all' | '5y' | '2y' | '1y';
      strategy?: DuplicateRateStrategy;
      onlyNewRecords?: boolean;
      contextLabel?: string;
    }
  ) => {
    const onlyNewRecords = options?.onlyNewRecords ?? true;
    const strategy = options?.strategy ?? 'skip_existing';
    const { latestDate: latestDbRateDate } = getExchangeRateStats(targetDb);
    const todayIso = getTodayISO();
    const daysBehind = latestDbRateDate
      ? Math.floor((Date.parse(todayIso) - Date.parse(latestDbRateDate)) / 86400000)
      : Number.POSITIVE_INFINITY;
    const range =
      options?.range ??
      (onlyNewRecords && latestDbRateDate
        ? daysBehind <= 350
          ? '1y'
          : daysBehind <= 700
            ? '2y'
            : daysBehind <= 1800
              ? '5y'
              : 'all'
        : 'all');

    setSyncingForexPk(true);
    try {
      const res = await authFetch(
        `/api/exchange-rates/history?source=forex_pk_interbank&rateSide=buying&range=${range}&interval=1d`,
        undefined,
        scope
      );
      const data = (await res.json()) as {
        earliestDate?: string | null;
        latestDate?: string | null;
        rates?: ExchangeRateInput[];
        error?: string;
      };
      if (!res.ok || !data.rates || data.rates.length === 0) {
        throw new Error(data.error ?? `Failed to fetch Forex.pk rates (${res.status})`);
      }
      if (dbRef.current !== targetDb) return;

      const normalizedRates = data.rates
        .map((r) => ({ ...r, ExhDate: normalizeDateToISO(r.ExhDate) }))
        .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.ExhDate));
      const ratesToImport =
        onlyNewRecords && latestDbRateDate
          ? normalizedRates.filter((r) => r.ExhDate > latestDbRateDate)
          : normalizedRates;

      const summary =
        ratesToImport.length > 0
          ? bulkUpsertExchangeRates(targetDb, ratesToImport, strategy)
          : { inserted: 0, updated: 0, skipped: 0 };
      const fxConversion = convertMissingDollarAmountsInLedger(targetDb);
      const syncTimestamp = new Date().toISOString();

      if (
        summary.inserted > 0 ||
        summary.updated > 0 ||
        fxConversion.convertedUsdCount > 0 ||
        fxConversion.convertedPkrCount > 0
      ) {
        await syncFromDb(targetDb, {
          ...targetMeta,
          lastModified: syncTimestamp,
        });
      }

      if (typeof window !== 'undefined') {
        window.localStorage.setItem(
          forexSyncedMarkerKey,
          data.latestDate ?? '1'
        );
        window.localStorage.setItem(forexLastSyncDateKey, todayIso);
        window.localStorage.setItem(forexLastSyncAtKey, syncTimestamp);
      }
      setLastForexSyncAt(syncTimestamp);
      const convText =
        fxConversion.convertedUsdCount > 0
          ? ` Converted ${fxConversion.convertedUsdCount} missing $ amount${fxConversion.convertedUsdCount === 1 ? '' : 's'}.`
          : '';
      if (summary.inserted > 0) {
        showNotice(
          'success',
          `Imported ${summary.inserted} new Forex.pk Interbank Buying rate${summary.inserted === 1 ? '' : 's'} into tblRsDollarExchange${latestDbRateDate ? ` (after ${formatDateAlpha(latestDbRateDate)})` : ''}.${convText}`
        );
      } else if (!options?.contextLabel) {
        showNotice(
          'success',
          `Exchange rate table is already up to date${latestDbRateDate ? ` through ${formatDateAlpha(latestDbRateDate)}` : ''} — no new Forex.pk records to import.${convText}`
        );
      } else if (fxConversion.convertedUsdCount > 0) {
        showNotice(
          'success',
          `Converted ${fxConversion.convertedUsdCount} missing $ amount${fxConversion.convertedUsdCount === 1 ? '' : 's'} using tblRsDollarExchange.`
        );
      }
    } catch (err) {
      if (!options?.contextLabel) {
        showNotice(
          'error',
          err instanceof Error ? err.message : 'Unable to sync Forex.pk Interbank Buying rates.'
        );
      }
    } finally {
      setSyncingForexPk(false);
    }
  };

  const handleToggleAutoSync = (enabled: boolean) => {
    setAutoSyncEnabled(enabled);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(forexAutoSyncKey, String(enabled));
    }
    if (enabled && dbRef.current) {
      void runForexPkSyncIntoDb(dbRef.current, dbMeta, {
        onlyNewRecords: true,
        strategy: 'skip_existing',
      });
    } else {
      showNotice('success', 'Automatic Forex.pk Interbank sync paused.');
    }
  };

  const handleManualForexPkSync = () => {
    if (!dbRef.current) return;
    void runForexPkSyncIntoDb(dbRef.current, dbMeta, {
      onlyNewRecords: true,
      strategy: 'skip_existing',
    });
  };

  // Export Updated SQLite (.db)
  const handleExportSqlite = () => {
    if (!dbRef.current) return;
    const bytes = dbRef.current.export();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'application/x-sqlite3' });
    const url = URL.createObjectURL(blob);

    const baseName = dbMeta.fileName.replace(/\.(db|sqlite|sqlite3)$/i, '');
    const outName = `${baseName}_updated_${getTodayISO()}.db`;

    const link = document.createElement('a');
    link.href = url;
    link.download = outName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showNotice('success', `Exported "${outName}" with all tables intact.`);
  };

  // Export CSV
  const handleExportCsv = () => {
    const baseName = dbMeta.fileName.replace(/\.(db|sqlite|sqlite3)$/i, '');
    const outName = `${baseName}_export_${getTodayISO()}.csv`;
    exportTransactionsToCsv(filteredTransactions, outName);
    showNotice('success', `Exported ${filteredTransactions.length} rows to CSV.`);
  };

  // Import CSV
  const handleConfirmCsvImport = async (batch: CsvImportBatchInput, fileName: string) => {
    if (!dbRef.current) return;
    const summary = importCsvRowsToDatabase(dbRef.current, batch);
    await syncFromDb(dbRef.current);
    setCsvImportOpen(false);
    const extras: string[] = [];
    if (summary.createdPayeesCount > 0) {
      extras.push(`${summary.createdPayeesCount} new payee${summary.createdPayeesCount === 1 ? '' : 's'}`);
    }
    if (summary.createdCategoriesCount > 0) {
      extras.push(
        `${summary.createdCategoriesCount} new categor${summary.createdCategoriesCount === 1 ? 'y' : 'ies'}`
      );
    }
    const extraText = extras.length > 0 ? ` (created ${extras.join(' and ')})` : '';
    showNotice(
      'success',
      `Imported ${summary.insertedCount} transaction${summary.insertedCount === 1 ? '' : 's'} from "${fileName}"${extraText}.`
    );
  };

  // Backup Source Code (.zip)
  const handleDownloadSourceZip = async () => {
    if (downloadingSourceBackup) return;
    setDownloadingSourceBackup(true);
    try {
      const response = await authFetch('/api/backup-source');
      if (!response.ok) {
        let message = `Failed to create source code backup (HTTP ${response.status}).`;
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson.error) message = errJson.error;
        } catch {
          // ignore non-JSON error body
        }
        showNotice('error', message);
        return;
      }

      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const nameMatch = /filename="([^"]+)"/i.exec(disposition);
      const outName = nameMatch?.[1] ?? `meridian-ledger-source-backup-${getTodayISO()}.zip`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = outName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      showNotice(
        'success',
        `Downloaded source code backup "${outName}". Also export your .db file to keep your data backed up.`
      );
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to download source code backup.'
      );
    } finally {
      setDownloadingSourceBackup(false);
    }
  };

  // Download Clean Copy of Meridian Ledger (.zip) for a New Dataset
  const handleDownloadCopyZip = async () => {
    if (downloadingAppCopy) return;
    setDownloadingAppCopy(true);
    try {
      const response = await authFetch('/api/export-copy-zip');
      if (!response.ok) {
        let message = `Failed to create Meridian Ledger copy (HTTP ${response.status}).`;
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson.error) message = errJson.error;
        } catch {
          // ignore non-JSON error body
        }
        showNotice('error', message);
        return;
      }

      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const nameMatch = /filename="([^"]+)"/i.exec(disposition);
      const outName = nameMatch?.[1] ?? `meridian-ledger-copy-${getTodayISO()}.zip`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = outName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      showNotice(
        'success',
        `Downloaded clean Meridian Ledger copy "${outName}". Import it via GitHub into AI Studio (or run locally) to start with a separate blank database.`
      );
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to download Meridian Ledger copy.'
      );
    } finally {
      setDownloadingAppCopy(false);
    }
  };

  const handleResetDatabase = async (mode: 'blank') => {
    if (!sqlRef.current) return;
    const nextDb = isCarBiz
      ? createCarBusinessBlankDatabase(sqlRef.current)
      : createBlankDatabase(sqlRef.current);

    if (dbRef.current) {
      dbRef.current.close();
    }
    dbRef.current = nextDb;

    const nextMeta: DbMetadata = {
      fileName: isCarBiz ? 'Car_Business_Ledger.db' : 'Personal_Ledger.db',
      lastModified: new Date().toISOString(),
      isSample: false,
      extraTables: [],
    };
    setFilters(INITIAL_FILTERS);
    await syncFromDb(nextDb, nextMeta);
    setResetConfirmMode(null);
    showNotice(
      'success',
      isCarBiz
        ? 'Created clean Car Business SQLite ledger.'
        : 'Created new blank SQLite ledger.'
    );

    if (autoSyncEnabled) {
      void runForexPkSyncIntoDb(nextDb, nextMeta, {
        onlyNewRecords: true,
        strategy: 'skip_existing',
        contextLabel: mode,
      });
    }
  };

  const buildCarSeedForShare = useCallback(() => {
    if (!sqlRef.current || !dbRef.current) {
      throw new Error('Database engine is not ready yet.');
    }
    return buildCarBusinessDatabaseBytes(
      sqlRef.current,
      dbRef.current,
      dbMeta.fileName
    );
  }, [dbMeta.fileName]);

  const handleMarkCarRecordsExtracted = async (recNos?: number[]) => {
    if (!dbRef.current) return;
    markCarBusinessRecordsExtracted(dbRef.current, recNos);
    await syncFromDb(dbRef.current);
  };

  const handleReloadCarSeedFromServer = async () => {
    if (!sqlRef.current) return;
    try {
      const seed = await fetchCarBusinessSeedFromServer();
      const seedBytes = base64ToUint8(seed.dbBase64);
      const nextDb = openDatabaseFromBytes(sqlRef.current, seedBytes);
      if (dbRef.current) {
        dbRef.current.close();
      }
      dbRef.current = nextDb;
      const nextMeta: DbMetadata = {
        fileName: seed.meta.fileName || 'Car_Business_Ledger.db',
        lastModified: seed.meta.publishedAt || new Date().toISOString(),
        isSample: false,
        extraTables: [],
      };
      setFilters(INITIAL_FILTERS);
      await syncFromDb(nextDb, nextMeta);
      setReloadCarSeedConfirmOpen(false);
      showNotice(
        'success',
        `Loaded latest shared Car Business copy (${seed.meta.txCount} transactions).`
      );
    } catch (err) {
      setReloadCarSeedConfirmOpen(false);
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to fetch shared Car Business copy.'
      );
    }
  };

  const handleApplyCarExtractImport = async (
    selectedRows: CarExtractPreviewRow[],
    pkg: MeridianCarExtractPackage,
    serverExtractId?: string
  ) => {
    if (!dbRef.current) return;
    const result = applyCarExtractImportToDatabase(dbRef.current, selectedRows, pkg);
    await syncFromDb(dbRef.current);
    if (serverExtractId) {
      try {
        await markCarBusinessExtractImported(serverExtractId);
      } catch {
        // Non-blocking if extract was already removed
      }
      await refreshPendingCarExtractsCount();
    }
    const parts: string[] = [];
    if (result.insertedCount > 0) parts.push(`${result.insertedCount} new`);
    if (result.updatedCount > 0) parts.push(`${result.updatedCount} updated`);
    if (result.createdPayeesCount > 0) parts.push(`${result.createdPayeesCount} new payee(s)`);
    if (result.createdCategoriesCount > 0) {
      parts.push(`${result.createdCategoriesCount} new categor${result.createdCategoriesCount === 1 ? 'y' : 'ies'}`);
    }
    showNotice(
      'success',
      parts.length > 0
        ? `Imported Car Business data into Main Ledger: ${parts.join(', ')}.`
        : 'No records imported.'
    );
  };

  // Transaction Mutations
  const handleCreateTransaction = async (
    input: TransactionInput
  ): Promise<{ recNo: number } | undefined> => {
    if (!dbRef.current) return undefined;
    const newRecNo = insertTransaction(dbRef.current, input);
    await syncFromDb(dbRef.current);
    const payeeName =
      snapshot.payees.find((p) => p.PayeeID === input.PayeeName)?.PayeeName ??
      `Payee #${input.PayeeName}`;
    showNotice(
      'success',
      `Record #${newRecNo} (${payeeName}) saved and uploaded to SQLite database.`
    );
    return { recNo: newRecNo };
  };

  const handleQuickAddSubmit = async (
    input: TransactionInput,
    recNo?: number
  ): Promise<{ recNo: number } | undefined> => {
    if (!dbRef.current) return undefined;
    if (recNo !== undefined && recNo > 0) {
      updateTransaction(dbRef.current, recNo, input);
      await syncFromDb(dbRef.current);
      const payeeName =
        snapshot.payees.find((p) => p.PayeeID === input.PayeeName)?.PayeeName ??
        `Payee #${input.PayeeName}`;
      showNotice(
        'success',
        `Record #${recNo} (${payeeName}) updated and uploaded to SQLite database.`
      );
      return { recNo };
    }
    return handleCreateTransaction(input);
  };

  const handleBulkCreateTransactions = async (
    inputs: TransactionInput[],
    sourceLabel?: string
  ): Promise<{ count: number } | undefined> => {
    if (!dbRef.current || inputs.length === 0) return undefined;
    const insertedIds = bulkInsertTransactions(dbRef.current, inputs);
    await syncFromDb(dbRef.current);
    const firstPayeeId = inputs[0]?.PayeeName ?? 0;
    const firstCategoryId = inputs[0]?.Category ?? 0;
    const payeeName =
      sourceLabel ??
      snapshot.payees.find((p) => p.PayeeID === firstPayeeId)?.PayeeName ??
      `Payee #${firstPayeeId}`;
    const categoryName =
      snapshot.categories.find((c) => c.CategoryID === firstCategoryId)?.CategoryName ??
      `Category #${firstCategoryId}`;
    showNotice(
      'success',
      `Created ${insertedIds.length} recurring record${insertedIds.length === 1 ? '' : 's'} (${payeeName}) and uploaded to SQLite database.`
    );
    setRepeatSummaryModal({
      payeeId: firstPayeeId,
      payeeName,
      categoryId: firstCategoryId,
      categoryName,
      createdRecNos: insertedIds,
    });
    return { count: insertedIds.length };
  };

  const handleUpdateTransaction = async (input: TransactionInput, recNo?: number) => {
    if (!dbRef.current || !recNo) return;
    updateTransaction(dbRef.current, recNo, input);
    setEditingTx(null);
    await syncFromDb(dbRef.current);
    showNotice(
      'success',
      `Record #${recNo} updated and uploaded to SQLite database.`
    );
  };

  const handleInlineUpdateFK = (
    recNo: number,
    column: 'PayeeName' | 'Category',
    fkId: number
  ) => {
    if (!dbRef.current) return;
    updateTransactionInlineFK(dbRef.current, recNo, column, fkId);
    void syncFromDb(dbRef.current);
  };

  const handleConfirmDeleteTransaction = () => {
    if (!dbRef.current || !deletingTx) return;
    deleteTransaction(dbRef.current, deletingTx.RecNo, 'Manual Delete');
    setDeletingTx(null);
    void syncFromDb(dbRef.current);
    showNotice('success', 'Transaction moved to Trash & History.');
  };

  const handleDeleteFromRepeatModal = async (tx: EnrichedTransaction) => {
    if (!dbRef.current) return;
    deleteTransaction(dbRef.current, tx.RecNo, 'Repeat Modal Delete');
    await syncFromDb(dbRef.current);
    setRepeatSummaryModal((prev) =>
      prev
        ? {
            ...prev,
            createdRecNos: prev.createdRecNos.filter((id) => id !== tx.RecNo),
          }
        : null
    );
    showNotice('success', `Moved record #${tx.RecNo} (${tx.resolvedPayeeName}) to Trash & History.`);
  };

  // Payee / Category / Rate Mutations
  const handleCreatePayee = (input: PayeeInput): number => {
    if (!dbRef.current) return 0;
    const newId = insertPayee(dbRef.current, input);
    void syncFromDb(dbRef.current);
    return newId;
  };

  const handleUpdatePayee = (payeeId: number, input: PayeeInput) => {
    if (!dbRef.current) return;
    updatePayee(dbRef.current, payeeId, input);
    void syncFromDb(dbRef.current);
  };

  const handleDeletePayee = (payeeId: number) => {
    if (!dbRef.current) return { deleted: false, usageCount: 0 };
    const result = deletePayeeSafe(dbRef.current, payeeId);
    if (result.deleted) {
      void syncFromDb(dbRef.current);
      showNotice('success', 'Payee removed.');
    }
    return result;
  };

  const handleCreateCategory = (input: CategoryInput): number => {
    if (!dbRef.current) return 0;
    const newId = insertCategory(dbRef.current, input);
    void syncFromDb(dbRef.current);
    return newId;
  };

  const handleUpdateCategory = (categoryId: number, input: CategoryInput) => {
    if (!dbRef.current) return;
    updateCategory(dbRef.current, categoryId, input);
    void syncFromDb(dbRef.current);
  };

  const handleUpdateCategoryFlowType = (categoryId: number, flowType: CategoryFlowType) => {
    if (!dbRef.current) return;
    updateCategoryFlowType(dbRef.current, categoryId, flowType);
    void syncFromDb(dbRef.current);
    showNotice('success', `Updated category flow type to ${getFlowTypeLabel(flowType)}.`);
  };

  const handleDeleteCategory = (categoryId: number) => {
    if (!dbRef.current) return { deleted: false, usageCount: 0 };
    const result = deleteCategorySafe(dbRef.current, categoryId);
    if (result.deleted) {
      void syncFromDb(dbRef.current);
      showNotice('success', 'Category removed.');
    }
    return result;
  };

  const handleCreateRate = (input: ExchangeRateInput): number => {
    if (!dbRef.current) return 0;
    const id = insertExchangeRate(dbRef.current, input);
    void syncFromDb(dbRef.current);
    return id;
  };

  const handleUpdateRate = (recNo: number, input: ExchangeRateInput) => {
    if (!dbRef.current) return;
    updateExchangeRate(dbRef.current, recNo, input);
    void syncFromDb(dbRef.current);
  };

  const handleDeleteRate = (recNo: number) => {
    if (!dbRef.current) return;
    deleteExchangeRate(dbRef.current, recNo);
    void syncFromDb(dbRef.current);
    showNotice('success', 'Exchange rate removed.');
  };

  const handleBulkImportRates = (
    rates: ExchangeRateInput[],
    strategy: DuplicateRateStrategy,
    sourceLabel?: string
  ) => {
    if (!dbRef.current) return { inserted: 0, updated: 0, skipped: 0 };
    const summary = bulkUpsertExchangeRates(dbRef.current, rates, strategy);
    const fxConversion = convertMissingDollarAmountsInLedger(dbRef.current);
    void syncFromDb(dbRef.current);
    const convText =
      fxConversion.convertedUsdCount > 0
        ? ` Converted ${fxConversion.convertedUsdCount} missing $ amount${fxConversion.convertedUsdCount === 1 ? '' : 's'}.`
        : '';
    showNotice(
      'success',
      `Imported ${sourceLabel ?? 'online'} rates into tblRsDollarExchange: ${summary.inserted} added, ${summary.updated} updated, ${summary.skipped} skipped.${convText}`
    );
    return summary;
  };

  const handleConvertMissingDollars = () => {
    if (!dbRef.current) return;
    const fxConversion = convertMissingDollarAmountsInLedger(dbRef.current);
    if (fxConversion.convertedUsdCount > 0 || fxConversion.convertedPkrCount > 0) {
      void syncFromDb(dbRef.current);
      showNotice(
        'success',
        `Converted ${fxConversion.convertedUsdCount} missing dollar amount${fxConversion.convertedUsdCount === 1 ? '' : 's'} using tblRsDollarExchange.`
      );
    } else {
      showNotice('success', 'All transactions with Rupees already have Dollar amounts filled.');
    }
  };

  const jumpToLedgerWithCategory = (categoryId: number) => {
    setFilters({ ...INITIAL_FILTERS, categoryId });
    setActiveTab('ledger');
  };

  const jumpToLedgerWithCategoryMonth = (categoryId: number, month?: string) => {
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const [yearStr, monthStr] = month.split('-');
      setFilters({
        ...INITIAL_FILTERS,
        datePreset: 'month_year',
        selectedYear: yearStr,
        selectedMonth: monthStr,
        categoryId,
      });
    } else {
      setFilters((prev) => ({ ...prev, categoryId }));
    }
    setActiveTab('ledger');
  };

  const handleDeleteEnrichedTransaction = async (tx: EnrichedTransaction) => {
    if (!dbRef.current) return;
    deleteTransaction(dbRef.current, tx.RecNo, 'Summary Modal Delete');
    await syncFromDb(dbRef.current);
    showNotice('success', `Moved record #${tx.RecNo} (${tx.resolvedPayeeName}) to Trash & History.`);
  };

  const jumpToLedgerWithPayee = (payeeId: number) => {
    setFilters({ ...INITIAL_FILTERS, payeeId });
    setActiveTab('ledger');
  };

  const jumpToLedgerWithVehicle = (payeeIds: number[], label: string) => {
    if (payeeIds.length === 1) {
      setFilters({ ...INITIAL_FILTERS, payeeId: payeeIds[0] });
    } else {
      setFilters({ ...INITIAL_FILTERS, payeeIds, payeeGroupLabel: label });
    }
    setActiveTab('ledger');
  };

  // Data Health & Cleanup Handlers
  const handleDirectDeleteTransaction = (recNo: number) => {
    if (!dbRef.current) return;
    deleteTransaction(dbRef.current, recNo, 'Duplicate Cleanup');
    void syncFromDb(dbRef.current);
    showNotice('success', `Moved duplicate transaction #${recNo} to Trash & History.`);
  };

  const handleBulkDeleteTransactions = (recNos: number[]): number => {
    if (!dbRef.current) return 0;
    const count = bulkDeleteTransactions(dbRef.current, recNos, 'Bulk Duplicate Cleanup');
    void syncFromDb(dbRef.current);
    showNotice('success', `Moved ${count} duplicate transaction(s) to Trash & History.`);
    return count;
  };

  const handleBulkReassignFK = (
    column: 'PayeeName' | 'Category',
    recNos: number[],
    targetId: number
  ): number => {
    if (!dbRef.current) return 0;
    const count = bulkReassignTransactionFK(dbRef.current, column, recNos, targetId);
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      `Reassigned ${column === 'PayeeName' ? 'Payee' : 'Category'} on ${count} transaction(s).`
    );
    return count;
  };

  const handleBulkRecalculateFx = (
    updates: Array<{ recNo: number; amount: number; amountInDollar: number }>,
    label: string
  ) => {
    if (!dbRef.current) return;
    bulkRecalculateFxAmounts(dbRef.current, updates);
    void syncFromDb(dbRef.current);
    showNotice('success', label);
  };

  const handleTrimWhitespace = () => {
    if (!dbRef.current) return;
    const res = trimAllTextWhitespace(dbRef.current);
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      `Trimmed whitespace on ${res.txUpdated} transaction(s), ${res.payeesUpdated} payee(s), and ${res.categoriesUpdated} category(s).`
    );
  };

  const handleMergePayee = (keepId: number, removeId: number) => {
    if (!dbRef.current) return;
    const moved = mergeDuplicatePayee(dbRef.current, keepId, removeId);
    void syncFromDb(dbRef.current);
    showNotice('success', `Merged duplicate payee #${removeId} into #${keepId} (${moved} tx updated).`);
  };

  const handleMergeCategory = (keepId: number, removeId: number) => {
    if (!dbRef.current) return;
    const moved = mergeDuplicateCategory(dbRef.current, keepId, removeId);
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      `Merged duplicate category #${removeId} into #${keepId} (${moved} tx updated).`
    );
  };

  const handlePruneUnusedPayees = (ids: number[]) => {
    if (!dbRef.current) return;
    const removed = pruneUnusedPayees(dbRef.current, ids);
    void syncFromDb(dbRef.current);
    showNotice('success', `Removed ${removed} unused payee(s).`);
  };

  const handlePruneUnusedCategories = (ids: number[]) => {
    if (!dbRef.current) return;
    const removed = pruneUnusedCategories(dbRef.current, ids);
    void syncFromDb(dbRef.current);
    showNotice('success', `Removed ${removed} unused category(s).`);
  };

  const handleMergeVehiclePayees = (groups: VehicleMergeGroup[]) => {
    if (!dbRef.current) return;
    const res = unifyVehiclePayeesMerge(dbRef.current, groups);
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      `Unified ${res.unifiedVehicles} vehicle payee(s): ${res.transactionsUpdated} transaction(s) updated, ${res.mergedPayeesRemoved} redundant payee(s) merged.`
    );
  };

  const handleTagVehiclePayees = (
    payeeAssignments: Array<{ payeeId: number; vehicleName: string; plateOrTag: string }>,
    orphanAssignments: Array<{ recNo: number; vehicleName: string; plateOrTag: string }>
  ) => {
    if (!dbRef.current) return;
    const res = tagVehiclePayeesGroup(dbRef.current, payeeAssignments, orphanAssignments);
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      `Tagged ${res.taggedPayees} vehicle payee(s) for Per-Car P&L${
        res.orphansLinked > 0 ? ` and linked ${res.orphansLinked} unassigned car transaction(s)` : ''
      }.`
    );
  };

  const handleBulkUpdatePayeesMetadata = (updates: PayeeMetadataUpdate[], label?: string) => {
    if (!dbRef.current) return;
    const updatedCount = bulkUpdatePayeesMetadata(dbRef.current, updates);
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      label ?? `Updated metadata on ${updatedCount} payee(s) in tblPayees.`
    );
  };

  const handleMergePayeeCluster = (
    keepId: number,
    removeIds: number[],
    targetMeta: {
      PayeeName: string;
      PayeeCategory: number;
      Type: string;
      SubPayee1: string;
      SubPayee2: string;
    }
  ) => {
    if (!dbRef.current) return;
    const res = bulkMergePayeeCluster(dbRef.current, keepId, removeIds, targetMeta);
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      `Merged ${res.removedPayees} payee(s) into "${targetMeta.PayeeName}" (#${keepId}) · Reassigned ${res.reassignedTransactions} transaction(s).`
    );
  };

  const handleEnsureCarCategories = (autoAssignPending = true) => {
    if (!dbRef.current) return;
    const res = ensureCarCategoriesAndAutoAssign(dbRef.current, {
      forceAutoAssign: autoAssignPending,
      forceTagPlatePayees: true,
    });
    void syncFromDb(dbRef.current);
    const createdText =
      res.createdCategories.length > 0
        ? `Created ${res.createdCategories.join(', ')}.`
        : 'All 3 car categories ready.';
    const assignedText =
      res.assignedCount > 0 ? ` Assigned ${res.assignedCount} car transaction(s).` : '';
    const taggedText =
      res.taggedPlatePayees > 0
        ? ` Tagged ${res.taggedPlatePayees} number-plate payee(s) with all 3 car categories.`
        : '';
    showNotice('success', `${createdText}${assignedText}${taggedText}`);
  };

  const handleEnsureCarMaintenanceSubcategories = (autoClassifyExisting = true) => {
    if (!dbRef.current) return;
    const res = ensureCarMaintenanceSubcategoriesAndClassify(dbRef.current, {
      autoClassifyExisting,
    });
    void syncFromDb(dbRef.current);
    const createdText =
      res.createdSubcategories.length > 0
        ? `Created ${res.createdSubcategories.length} maintenance subcategor${res.createdSubcategories.length === 1 ? 'y' : 'ies'}.`
        : 'All 4 Car Maintenance subcategories ready.';
    const classifiedText =
      res.reclassifiedCount > 0
        ? ` Auto-classified ${res.reclassifiedCount} existing record(s) (${res.fromParentCount} from Car Maintenance, ${res.fromOtherCount} from other categories).`
        : '';
    showNotice('success', `${createdText}${classifiedText}`);
  };

  const handleBulkAssignCarCategories = (
    updates: Array<{ recNo: number; categoryId: number }>,
    label?: string
  ) => {
    if (!dbRef.current || updates.length === 0) return;
    const count = bulkAssignCarCategories(dbRef.current, updates);
    void syncFromDb(dbRef.current);
    showNotice('success', label ?? `Updated ${count} car transaction category assignment(s).`);
  };

  const handleBulkTagPayeesCategories = (
    updates: Array<{ payeeId: number; tags: number[]; defaultCategoryId?: number }>,
    label?: string
  ) => {
    if (!dbRef.current || updates.length === 0) return;
    const count = bulkTagPayeesCategories(dbRef.current, updates);
    void syncFromDb(dbRef.current);
    showNotice('success', label ?? `Updated category tags on ${count} payee(s).`);
  };

  const handleTagAllPlatePayees = () => {
    if (!dbRef.current) return;
    const res = ensureCarCategoriesAndAutoAssign(dbRef.current, {
      forceTagPlatePayees: true,
      autoAssignIfCreated: false,
    });
    void syncFromDb(dbRef.current);
    showNotice(
      'success',
      res.taggedPlatePayees > 0
        ? `Tagged ${res.taggedPlatePayees} vehicle number-plate payee(s) with Car Investment, Car Income, and Car Maintenance.`
        : 'All vehicle number-plate payees already have all 3 car categories tagged.'
    );
  };

  const jumpToCarCategoriesAdvisor = () => {
    setHealthSectionFilter('car_categories');
    setActiveTab('health');
    broadcastSectionsOpen(true, ['Section H6B']);
  };

  const getActiveTabSectionKeys = (): string[] => {
    if (activeTab === 'ledger') {
      return [
        'Section 2',
        'Section 3',
        'Section 4',
        'Section 5',
        'Section 6',
        'Section 6A',
        'Section 6B',
        'Section 6C',
      ];
    }
    if (activeTab === 'analytics') {
      return ['Section 3', 'Section 4', 'Section 6', 'Section 6A', 'Section 6B', 'Section 6C', 'Section 7'];
    }
    if (activeTab === 'lists') {
      return ['Section L1', 'Section L2:categories', 'Section L2:payees', 'Section L2:rates'];
    }
    if (activeTab === 'health') {
      return [
        'Section H1',
        'Section H2',
        'Section H3',
        'Section H4',
        'Section H5',
        'Section H6',
        'Section H6B',
        'Section H7',
        'Section H8',
        'Section H9',
      ];
    }
    return ['Section T1', 'Section T2', 'Section T3'];
  };

  const handleRestoreHistoryEntry = (historyId: number) => {
    if (!dbRef.current) return;
    const res = restoreHistoryEntry(dbRef.current, historyId);
    void syncFromDb(dbRef.current);
    showNotice(res.ok ? 'success' : 'error', res.message);
  };

  const handleRestoreHistoryBatch = (historyIds: number[]) => {
    if (!dbRef.current || historyIds.length === 0) return;
    const res = restoreHistoryBatch(dbRef.current, historyIds);
    void syncFromDb(dbRef.current);
    showNotice(
      res.failedCount > 0 && res.restoredCount === 0 ? 'error' : 'success',
      `Restored ${res.restoredCount} record(s)${res.failedCount > 0 ? ` (${res.failedCount} failed)` : ''}.`
    );
  };

  const handlePurgeHistoryEntries = (historyIds: number[]) => {
    if (!dbRef.current || historyIds.length === 0) return;
    const removed = purgeHistoryEntries(dbRef.current, historyIds);
    void syncFromDb(dbRef.current);
    showNotice('success', `Permanently removed ${removed} history snapshot(s).`);
  };

  const handleClearRestoredHistory = () => {
    if (!dbRef.current) return;
    const removed = clearRestoredHistory(dbRef.current);
    void syncFromDb(dbRef.current);
    showNotice('success', `Cleared ${removed} already-restored log entry(s).`);
  };

  const handleClearAllHistory = (actionType?: RecordHistoryActionType) => {
    if (!dbRef.current) return;
    const removed = clearAllRecordHistory(dbRef.current, actionType);
    void syncFromDb(dbRef.current);
    const label =
      actionType === 'delete'
        ? 'trash entry(s)'
        : actionType === 'update'
          ? 'update log entry(s)'
          : 'history entry(s)';
    showNotice('success', `Permanently cleared ${removed} ${label}.`);
  };

  const activeTrashAndUpdateCount = useMemo(
    () => snapshot.recordHistory.filter((e) => e.RestoredAt === null).length,
    [snapshot.recordHistory]
  );

  const carPendingChangeCount = useMemo(() => {
    if (!isCarBiz || !dbRef.current) return 0;
    try {
      const summary = inspectCarBusinessChanges(dbRef.current);
      return summary.newCount + summary.modifiedCount;
    } catch {
      return 0;
    }
  }, [isCarBiz, snapshot]);

  const buildSectionLayout = <T extends string>(
    id: T,
    idx: number,
    total: number,
    onMoveDelta: (id: T, delta: -1 | 1) => void,
    onMoveBefore: (src: T, target: T) => void
  ): SectionLayoutControls => ({
    canMoveUp: idx > 0,
    canMoveDown: idx < total - 1,
    onMoveUp: () => onMoveDelta(id, -1),
    onMoveDown: () => onMoveDelta(id, 1),
    onSectionDragStart: (e: DragEvent<HTMLDivElement>) => {
      e.stopPropagation();
      setDraggedSectionId(id);
      e.dataTransfer.setData('application/x-ledger-section', id);
      e.dataTransfer.effectAllowed = 'move';
    },
    onSectionDragEnd: () => {
      setDraggedSectionId(null);
      setDropTargetSectionId(null);
    },
    onSectionDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes('application/x-ledger-section')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropTargetSectionId !== id) setDropTargetSectionId(id);
    },
    onSectionDrop: (e: DragEvent<HTMLDivElement>) => {
      const src = e.dataTransfer.getData('application/x-ledger-section') as T | '';
      if (!src) return;
      e.preventDefault();
      if (src !== id) onMoveBefore(src, id);
      setDraggedSectionId(null);
      setDropTargetSectionId(null);
    },
    isDragged: draggedSectionId === id,
    isDropTarget: dropTargetSectionId === id && draggedSectionId !== id,
  });

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('ledger');
            }}
            className="inline-flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            {isCarBiz && <Car className="h-5 w-5 text-teal-700" />}
            <span>{isCarBiz ? 'Car Business Ledger' : 'Meridian Ledger'}</span>
            {isCarBiz && (
              <span className="hidden rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 sm:inline-block">
                Fleet Edition
              </span>
            )}
          </a>

          {/* Zone 2: Primary Navigation Links (Desktop) */}
          <nav className="hidden items-center gap-6 md:flex" aria-label="Primary Navigation">
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'ledger'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Ledger
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'analytics'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Analytics
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('lists')}
              className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'lists'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Manage Lists
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('health')}
              className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'health'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Data Health
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'history'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Trash &amp; History
              {activeTrashAndUpdateCount > 0 ? ` (${activeTrashAndUpdateCount})` : ''}
            </button>
          </nav>

          {/* Zone 3: Mode Actions, Mobile Install & Lock */}
          <div className="flex items-center gap-2 shrink-0">
            {isCarBiz ? (
              <button
                type="button"
                onClick={() => setCarExtractModalOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
                title="Extract new or edited Car Business transactions for the main Meridian Ledger"
              >
                <FileDown className="h-3.5 w-3.5" />
                <span>Extract New Data</span>
                {carPendingChangeCount > 0 && (
                  <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                    {carPendingChangeCount}
                  </span>
                )}
              </button>
            ) : !hasDriveToken ? (
              <GoogleSignInButton
                compact
                label={driveUser ? 'Reconnect Drive' : 'Sign in with Google'}
                disabled={isSigningInDrive}
                onClick={() => {
                  void handleDriveSignIn().then((res) => {
                    if (res.ok) setDriveModalOpen(true);
                  });
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => setDriveModalOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100 whitespace-nowrap shrink-0"
                title="Manage Google Drive Ledger Sync"
              >
                <Cloud className="h-3.5 w-3.5 text-teal-700" />
                <span>Drive Sync</span>
                {linkedDriveFile && hasUnsyncedDriveChanges && (
                  <span
                    className="h-2 w-2 rounded-full bg-amber-500"
                    title="Local changes not yet synced to Google Drive"
                  />
                )}
              </button>
            )}
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => lockSession(scope)}
              title={isCarBiz ? 'Lock Car Business Ledger' : 'Lock Meridian Ledger'}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Lock className="h-3.5 w-3.5 text-slate-600" />
              <span>Lock</span>
            </button>
          </div>
        </div>

        {/* Mobile Navigation Strip */}
        <nav
          className="flex items-center gap-1 overflow-x-auto border-t border-slate-100 px-4 py-1.5 md:hidden"
          aria-label="Mobile Navigation"
        >
          {(
            [
              { id: 'ledger', label: 'Ledger' },
              { id: 'analytics', label: 'Analytics' },
              { id: 'lists', label: 'Manage Lists' },
              { id: 'health', label: 'Data Health' },
              {
                id: 'history',
                label:
                  activeTrashAndUpdateCount > 0
                    ? `Trash (${activeTrashAndUpdateCount})`
                    : 'Trash & History',
              },
            ] as Array<{ id: MainTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-[1360px] space-y-5 px-4 py-5 sm:px-6">
        {/* Feedback Banner */}
        {banner && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
              banner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="rounded p-1 hover:bg-black/5"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {(() => {
          const renderSection1 = (sectionLayout?: SectionLayoutControls) => (
            <ResizableSectionShell
              key="sec1"
              itemKey="section-1-controls"
              label="Section 1 Database Controls"
              isOpen={section1Open}
              minHeight={96}
              isDragged={sectionLayout?.isDragged}
              isDropTarget={sectionLayout?.isDropTarget}
              onDragOver={sectionLayout?.onSectionDragOver}
              onDrop={sectionLayout?.onSectionDrop}
            >
              {({ isResized, hasCustomHeight, resetSize }) => (
                <section
                  aria-label="SQLite Database Controls"
                  className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
                    hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
                  }`}
                >
                  <SectionLabel
                    code="Section 1"
                    title="Database & Backup Controls"
                    isOpen={section1Open}
                    onToggleOpen={toggleSection1Open}
                    collapsedSummary={`${dbMeta.fileName} · ${snapshot.transactions.length} tx · ${snapshot.payees.length} payees`}
                    onExpandAll={() => broadcastSectionsOpen(true, getActiveTabSectionKeys())}
                    onCollapseAll={() => broadcastSectionsOpen(false, getActiveTabSectionKeys())}
                    canMoveUp={sectionLayout?.canMoveUp}
                    canMoveDown={sectionLayout?.canMoveDown}
                    onMoveUp={sectionLayout?.onMoveUp}
                    onMoveDown={sectionLayout?.onMoveDown}
                    onSectionDragStart={sectionLayout?.onSectionDragStart}
                    onSectionDragEnd={sectionLayout?.onSectionDragEnd}
                    isResized={isResized}
                    onResetSize={resetSize}
                  />
                  {section1Open && (
                    <div
                      className={`flex flex-col gap-2.5 px-4 py-2.5 lg:flex-row lg:items-center lg:justify-between ${
                        hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 lg:flex-nowrap">
                          <span
                            className="font-mono font-semibold text-slate-900 truncate max-w-[220px]"
                            title={dbMeta.fileName}
                          >
                            {dbMeta.fileName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums whitespace-nowrap">
                            {snapshot.transactions.length} tx
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums whitespace-nowrap">
                            {snapshot.payees.length} payees
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums whitespace-nowrap">
                            {snapshot.categories.length} categories
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {!isCarBiz && (
                          <>
                            <button
                              type="button"
                              onClick={() => setShareCarModalOpen(true)}
                              title="Create and share a password-protected Car Business Ledger copy with your friend"
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50/80 px-2.5 py-1 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100 whitespace-nowrap shrink-0"
                            >
                              <Car className="h-3.5 w-3.5 text-teal-700" />
                              <span>Share Car Copy</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setImportCarExtractModalOpen(true)}
                              title="Import extracted new or edited Car Business transactions from your friend"
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-700/30 bg-emerald-50/80 px-2.5 py-1 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 whitespace-nowrap shrink-0"
                            >
                              <Upload className="h-3.5 w-3.5 text-emerald-700" />
                              <span>Import Car Data</span>
                              {pendingCarExtractsCount > 0 && (
                                <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                                  {pendingCarExtractsCount}
                                </span>
                              )}
                            </button>
                          </>
                        )}

                        {isCarBiz && (
                          <>
                            <button
                              type="button"
                              onClick={() => setCarExtractModalOpen(true)}
                              title="Extract new and modified Car Business transactions for the main Meridian Ledger"
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
                            >
                              <FileDown className="h-3.5 w-3.5" />
                              <span>Extract New Data</span>
                              {carPendingChangeCount > 0 && (
                                <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                                  {carPendingChangeCount}
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => setReloadCarSeedConfirmOpen(true)}
                              title="Fetch the latest Car Business copy published by the owner"
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className="h-3.5 w-3.5 text-teal-700" />
                              <span>Reload Shared Copy</span>
                            </button>

                            {!isStandaloneCarEditionDefault() && (
                              <button
                                type="button"
                                onClick={() => navigateAppEdition('owner')}
                                title="Return to main Meridian Ledger without re-entering your password"
                                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                              >
                                <ArrowLeft className="h-3.5 w-3.5 text-slate-600" />
                                <span>Main Ledger</span>
                              </button>
                            )}
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => setPasswordModalOpen(true)}
                          title="Manage Ledger Password Protection"
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                          <span>Password</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleExportSqlite}
                          title="Export Updated SQLite (.db)"
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3.5 w-3.5 text-teal-700" />
                          <span>Export .db</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setCsvImportOpen(true)}
                          title="Import CSV transactions with ±3 day duplicate check & automatic payee/category matching"
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50/70 px-2.5 py-1 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100 whitespace-nowrap shrink-0"
                        >
                          <Upload className="h-3.5 w-3.5 text-teal-700" />
                          <span>Import CSV</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleExportCsv}
                          title="Export filtered rows to CSV"
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5 text-slate-500" />
                          <span>Export CSV</span>
                        </button>

                        {!isCarBiz && (
                          <>
                            <button
                              type="button"
                              onClick={handleDownloadSourceZip}
                              disabled={downloadingSourceBackup}
                              title="Download a .zip backup of the Ledger source code to run locally on your PC"
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
                            >
                              <FileArchive className="h-3.5 w-3.5 text-indigo-700" />
                              <span>
                                {downloadingSourceBackup ? 'Creating .zip...' : 'Backup (.zip)'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={handleDownloadCopyZip}
                              disabled={downloadingAppCopy}
                              title="Download a clean copy of Meridian Ledger (starts with a blank database for a different set of data)"
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-semibold text-indigo-900 transition-colors hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
                            >
                              <Copy className="h-3.5 w-3.5 text-indigo-700" />
                              <span>
                                {downloadingAppCopy ? 'Creating Copy...' : 'Copy App (.zip)'}
                              </span>
                            </button>
                          </>
                        )}

                        {!isCarBiz && dbMeta.isSample && (
                          <button
                            type="button"
                            onClick={() => setResetConfirmMode('blank')}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>New Blank .db</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}
            </ResizableSectionShell>
          );

          const renderSection2 = (sectionLayout?: SectionLayoutControls) => (
            <ResizableSectionShell
              key="sec2"
              itemKey="section-2-quick-add"
              label="Section 2 Quick-Add"
              isOpen={quickAddOpen}
              minHeight={140}
              isDragged={sectionLayout?.isDragged}
              isDropTarget={sectionLayout?.isDropTarget}
              onDragOver={sectionLayout?.onSectionDragOver}
              onDrop={sectionLayout?.onSectionDrop}
            >
              {({ isResized, hasCustomHeight, resetSize }) => (
                <section
                  className={`rounded-xl border-2 border-slate-800 bg-white shadow-xs ${
                    hasCustomHeight ? 'flex h-full flex-col overflow-hidden' : ''
                  }`}
                >
                  <SectionLabel
                    code="Section 2"
                    title="Quick-Add Transaction"
                    isOpen={quickAddOpen}
                    onToggleOpen={toggleQuickAddOpen}
                    collapsedSummary="Two-way PKR / USD calculator & auto-save entry form"
                    canMoveUp={sectionLayout?.canMoveUp}
                    canMoveDown={sectionLayout?.canMoveDown}
                    onMoveUp={sectionLayout?.onMoveUp}
                    onMoveDown={sectionLayout?.onMoveDown}
                    onSectionDragStart={sectionLayout?.onSectionDragStart}
                    onSectionDragEnd={sectionLayout?.onSectionDragEnd}
                    isResized={isResized}
                    onResetSize={resetSize}
                  />

                  {quickAddOpen && (
                    <div className={`p-5 ${hasCustomHeight ? 'min-h-0 flex-1 overflow-y-auto' : ''}`}>
                      <p className="mb-3 text-xs text-slate-500">
                        Two-way PKR / USD calculator with historical exchange rate lookup · Enter
                        details below — saved automatically to SQLite.
                      </p>
                      <TransactionForm
                        mode="create"
                        transactions={snapshot.transactions}
                        payees={snapshot.payees}
                        categories={snapshot.categories}
                        exchangeRates={snapshot.exchangeRates}
                        onSubmit={handleQuickAddSubmit}
                        onBulkSubmit={(inputs) => handleBulkCreateTransactions(inputs)}
                        onDuplicateRequest={(draft) => setDuplicatingRecord(draft)}
                        onCreatePayee={handleCreatePayee}
                        onUpdatePayee={handleUpdatePayee}
                        onCreateCategory={handleCreateCategory}
                        onUpdateCategory={handleUpdateCategory}
                      />
                    </div>
                  )}
                </section>
              )}
            </ResizableSectionShell>
          );

          const renderSection3 = (sectionLayout?: SectionLayoutControls) => (
            <KpiSummaryGrid
              key="sec3"
              transactions={filteredTransactions}
              categories={snapshot.categories}
              displayCurrency={displayCurrency}
              onDisplayCurrencyChange={setDisplayCurrency}
              filters={filters}
              syncedRangeLabel={filterRangeLabel}
              activeCategoryId={filters.categoryId}
              onSelectCategoryFilter={jumpToLedgerWithCategoryMonth}
              onInlineUpdateFK={handleInlineUpdateFK}
              onEditTransaction={(tx) => setEditingTx(tx)}
              onDuplicateTransaction={(tx) => setDuplicatingRecord(tx)}
              onRepeatTransaction={(tx) => setRepeatingTx(tx)}
              onDeleteTransaction={handleDeleteEnrichedTransaction}
              onOpenDataHealth={() => setActiveTab('health')}
              onOpenCarCategoryAdvisor={jumpToCarCategoriesAdvisor}
              sectionLayout={sectionLayout}
            />
          );

          const renderSection4 = (sectionLayout?: SectionLayoutControls) => (
            <FilterBar
              key="sec4"
              filters={filters}
              categories={snapshot.categories}
              payees={snapshot.payees}
              availableYears={availableYears}
              totalCount={enrichedTransactions.length}
              filteredCount={filteredTransactions.length}
              onChange={setFilters}
              onReset={() => setFilters(INITIAL_FILTERS)}
              onExportCsv={handleExportCsv}
              sectionLayout={sectionLayout}
            />
          );

          const renderSection5 = (sectionLayout?: SectionLayoutControls) => (
            <TransactionTable
              key="sec5"
              transactions={filteredTransactions}
              payees={snapshot.payees}
              categories={snapshot.categories}
              hasActiveFilters={hasActiveFilters}
              filterKey={filterSyncKey}
              filterSummaryLabel={filterRangeLabel}
              onInlineUpdateFK={handleInlineUpdateFK}
              onEdit={(tx) => setEditingTx(tx)}
              onDuplicate={(tx) => setDuplicatingRecord(tx)}
              onRepeat={(tx) => setRepeatingTx(tx)}
              onDeleteRequest={(tx) => setDeletingTx(tx)}
              onOpenNewForm={() => setQuickAddOpen(true)}
              onResetFilters={() => setFilters(INITIAL_FILTERS)}
              sectionLayout={sectionLayout}
            />
          );

          const renderSection6 = (sectionLayout?: SectionLayoutControls) => (
            <AnalyticsSection
              key="sec6"
              transactions={filteredTransactions}
              displayCurrency={displayCurrency}
              periodLabel={filterRangeLabel}
              activePayeeType={filters.payeeType}
              activeSubPayee1={filters.subPayee1}
              onSelectCategoryFilter={(catId) =>
                setFilters((prev) => ({
                  ...prev,
                  categoryId: prev.categoryId === catId ? 'all' : catId,
                }))
              }
              onSelectPayeeTypeFilter={(payeeType) =>
                setFilters((prev) => ({
                  ...prev,
                  payeeType: prev.payeeType === payeeType ? 'all' : payeeType,
                }))
              }
              onSelectSubPayee1Filter={(subPayee1) =>
                setFilters((prev) => ({
                  ...prev,
                  subPayee1: prev.subPayee1 === subPayee1 ? 'all' : subPayee1,
                }))
              }
              onEditTransaction={(tx) => setEditingTx(tx)}
              onDuplicateTransaction={(tx) => setDuplicatingRecord(tx)}
              onRepeatTransaction={(tx) => setRepeatingTx(tx)}
              onDeleteTransaction={handleDeleteEnrichedTransaction}
              sectionLayout={sectionLayout}
            />
          );

          const renderSection7 = (sectionLayout?: SectionLayoutControls) => (
            <FleetPnlSection
              key="sec7"
              transactions={filteredTransactions}
              allTransactions={enrichedTransactions}
              payees={snapshot.payees}
              categories={snapshot.categories}
              displayCurrency={displayCurrency}
              onFilterLedgerByVehicle={jumpToLedgerWithVehicle}
              onMergeVehiclePayees={handleMergeVehiclePayees}
              onTagVehiclePayees={handleTagVehiclePayees}
              onFilterLedgerByPayee={jumpToLedgerWithPayee}
              onOpenCarCategoryAdvisor={jumpToCarCategoriesAdvisor}
              sectionLayout={sectionLayout}
            />
          );

          return (
            <>
              {activeTab !== 'ledger' && activeTab !== 'analytics' && renderSection1()}

              {loading ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {[0, 1, 2, 3].map((idx) => (
                      <div
                        key={idx}
                        className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white p-5"
                      />
                    ))}
                  </div>
                  <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
                </div>
              ) : (
                <>
                  {activeTab === 'ledger' && (
                    <div className="space-y-5">
                      {ledgerSectionOrder.map((secId, idx) => {
                        const layout = buildSectionLayout(
                          secId,
                          idx,
                          ledgerSectionOrder.length,
                          moveLedgerSection,
                          moveLedgerSectionBefore
                        );
                        if (secId === 'sec1') return renderSection1(layout);
                        if (secId === 'sec2') return renderSection2(layout);
                        if (secId === 'sec3') return renderSection3(layout);
                        if (secId === 'sec4') return renderSection4(layout);
                        if (secId === 'sec5') return renderSection5(layout);
                        if (secId === 'sec6') return renderSection6(layout);
                        return null;
                      })}
                    </div>
                  )}

                  {activeTab === 'analytics' && (
                    <div className="space-y-5">
                      {analyticsSectionOrder.map((secId, idx) => {
                        const layout = buildSectionLayout(
                          secId,
                          idx,
                          analyticsSectionOrder.length,
                          moveAnalyticsSection,
                          moveAnalyticsSectionBefore
                        );
                        if (secId === 'sec1') return renderSection1(layout);
                        if (secId === 'sec3') return renderSection3(layout);
                        if (secId === 'sec4') return renderSection4(layout);
                        if (secId === 'sec6') return renderSection6(layout);
                        if (secId === 'sec7') return renderSection7(layout);
                        return null;
                      })}
                    </div>
                  )}

            {activeTab === 'lists' && (
              <ManageListsView
                subTab={listsSubTab}
                onSubTabChange={setListsSubTab}
                categories={snapshot.categories}
                payees={snapshot.payees}
                exchangeRates={snapshot.exchangeRates}
                transactions={snapshot.transactions}
                autoSyncEnabled={autoSyncEnabled}
                syncingForexPk={syncingForexPk}
                lastForexSyncAt={lastForexSyncAt}
                onToggleAutoSync={handleToggleAutoSync}
                onSyncForexPkNow={handleManualForexPkSync}
                onConvertMissingDollars={handleConvertMissingDollars}
                onCreateCategory={handleCreateCategory}
                onUpdateCategory={handleUpdateCategory}
                onUpdateCategoryFlowType={handleUpdateCategoryFlowType}
                onDeleteCategory={handleDeleteCategory}
                onCreatePayee={handleCreatePayee}
                onUpdatePayee={handleUpdatePayee}
                onDeletePayee={handleDeletePayee}
                onCreateRate={handleCreateRate}
                onUpdateRate={handleUpdateRate}
                onDeleteRate={handleDeleteRate}
                onBulkImportRates={handleBulkImportRates}
                onFilterLedgerByCategory={jumpToLedgerWithCategory}
                onFilterLedgerByPayee={jumpToLedgerWithPayee}
                onOpenCarCategoryAdvisor={jumpToCarCategoriesAdvisor}
              />
            )}

            {activeTab === 'health' && (
              <DataHealthView
                dbFileName={dbMeta.fileName}
                transactions={enrichedTransactions}
                payees={snapshot.payees}
                categories={snapshot.categories}
                exchangeRates={snapshot.exchangeRates}
                tableSchemas={tableSchemas}
                displayCurrency={displayCurrency}
                onInlineUpdateFK={handleInlineUpdateFK}
                onEditTransaction={(tx) => setEditingTx(tx)}
                onDeleteTransaction={handleDirectDeleteTransaction}
                onBulkDeleteTransactions={handleBulkDeleteTransactions}
                onBulkReassignFK={handleBulkReassignFK}
                onBulkRecalculateFx={handleBulkRecalculateFx}
                onTrimWhitespace={handleTrimWhitespace}
                onMergePayee={handleMergePayee}
                onMergeCategory={handleMergeCategory}
                onPruneUnusedPayees={handlePruneUnusedPayees}
                onPruneUnusedCategories={handlePruneUnusedCategories}
                onUpdateCategoryFlowType={handleUpdateCategoryFlowType}
                onMergeVehiclePayees={handleMergeVehiclePayees}
                onTagVehiclePayees={handleTagVehiclePayees}
                onBulkUpdatePayeesMetadata={handleBulkUpdatePayeesMetadata}
                onMergePayeeCluster={handleMergePayeeCluster}
                onEnsureCarCategories={handleEnsureCarCategories}
                onEnsureMaintenanceSubcategories={handleEnsureCarMaintenanceSubcategories}
                onBulkAssignCarCategories={handleBulkAssignCarCategories}
                onBulkTagPayeesCategories={handleBulkTagPayeesCategories}
                onTagAllPlatePayees={handleTagAllPlatePayees}
                activeSection={healthSectionFilter}
                onSectionChange={setHealthSectionFilter}
                onNavigateToRates={() => {
                  setListsSubTab('exchange_rates');
                  setActiveTab('lists');
                }}
                onFilterLedgerByCategory={jumpToLedgerWithCategory}
                onFilterLedgerByPayee={jumpToLedgerWithPayee}
              />
            )}

            {activeTab === 'history' && (
              <RecordHistoryView
                entries={snapshot.recordHistory}
                payees={snapshot.payees}
                categories={snapshot.categories}
                onRestoreEntry={handleRestoreHistoryEntry}
                onRestoreBatch={handleRestoreHistoryBatch}
                onPurgeEntries={handlePurgeHistoryEntries}
                onClearRestored={handleClearRestoredHistory}
                onClearAllHistory={handleClearAllHistory}
              />
            )}
                </>
              )}
            </>
          );
        })()}
      </main>

      {/* Edit Transaction Modal */}
      {editingTx && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-tx-modal-title"
        >
          <div className="my-8 w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 id="edit-tx-modal-title" className="text-base font-semibold text-slate-900">
                  Edit Transaction #{editingTx.RecNo}
                </h3>
                <p className="text-xs text-slate-500">
                  Changes save directly to tblData20252026 in IndexedDB-persisted SQLite
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close edit modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <TransactionForm
              mode="edit"
              editingTransaction={editingTx}
              transactions={snapshot.transactions}
              payees={snapshot.payees}
              categories={snapshot.categories}
              exchangeRates={snapshot.exchangeRates}
              onSubmit={handleUpdateTransaction}
              onBulkSubmit={async (inputs) => {
                setEditingTx(null);
                return handleBulkCreateTransactions(inputs);
              }}
              onDuplicateRequest={(draft) => {
                setEditingTx(null);
                setDuplicatingRecord(draft);
              }}
              onCancel={() => setEditingTx(null)}
              onCreatePayee={handleCreatePayee}
              onUpdatePayee={handleUpdatePayee}
              onCreateCategory={handleCreateCategory}
              onUpdateCategory={handleUpdateCategory}
            />
          </div>
        </div>
      )}

      {/* Copy / Duplicate Record Pop-up Editor */}
      <DuplicateTransactionModal
        sourceRecord={duplicatingRecord}
        transactions={enrichedTransactions}
        payees={snapshot.payees}
        categories={snapshot.categories}
        exchangeRates={snapshot.exchangeRates}
        onSaveDuplicate={handleCreateTransaction}
        onSaveRepeatBatch={(inputs) => handleBulkCreateTransactions(inputs)}
        onClose={() => setDuplicatingRecord(null)}
        onCreatePayee={handleCreatePayee}
        onUpdatePayee={handleUpdatePayee}
        onCreateCategory={handleCreateCategory}
        onUpdateCategory={handleUpdateCategory}
      />

      {/* Repeat Selected Transaction Modal */}
      <RepeatTransactionModal
        transaction={repeatingTx}
        transactions={snapshot.transactions}
        payees={snapshot.payees}
        categories={snapshot.categories}
        exchangeRates={snapshot.exchangeRates}
        onConfirm={async (inputs, sourceTx) => {
          setRepeatingTx(null);
          await handleBulkCreateTransactions(inputs, sourceTx.resolvedPayeeName);
        }}
        onClose={() => setRepeatingTx(null)}
      />

      {/* Pop-up List of Newly Created & Existing Records for Matching Payee & Category */}
      <RepeatPayeeRecordsModal
        summary={repeatSummaryModal}
        allTransactions={enrichedTransactions}
        onFilterLedgerToMatch={(payeeId, categoryId) => {
          setFilters({ ...INITIAL_FILTERS, payeeId, categoryId });
          setActiveTab('ledger');
        }}
        onEditRecord={(tx) => setEditingTx(tx)}
        onDuplicateRecord={(tx) => setDuplicatingRecord(tx)}
        onRepeatRecord={(tx) => setRepeatingTx(tx)}
        onDeleteRecord={handleDeleteFromRepeatModal}
        onClose={() => setRepeatSummaryModal(null)}
      />

      {/* Delete Transaction Confirmation */}
      <ConfirmDialog
        open={Boolean(deletingTx)}
        title={`Delete Transaction #${deletingTx?.RecNo ?? ''}?`}
        message={
          deletingTx
            ? `Move the ${formatDateAlpha(deletingTx.TransDate)} entry for "${deletingTx.resolvedPayeeName}" (${formatPKRWhole(deletingTx.Amount)} / ${formatUSDWhole(deletingTx.AmountInDollar)}) to Trash & History? You can restore it anytime from the Trash & History tab.`
            : ''
        }
        confirmLabel="Move to Trash"
        onConfirm={handleConfirmDeleteTransaction}
        onCancel={() => setDeletingTx(null)}
      />

      {/* Reset / Blank Database Confirmation */}
      <ConfirmDialog
        open={Boolean(resetConfirmMode)}
        title="Create New Blank SQLite Ledger?"
        message="This replaces the active browser-stored database in IndexedDB. Export your current .db file first if you want to keep unsaved changes."
        confirmLabel="Create Blank .db"
        variant="warning"
        onConfirm={() => resetConfirmMode && void handleResetDatabase(resetConfirmMode)}
        onCancel={() => setResetConfirmMode(null)}
      />

      {/* Smart CSV Import Modal */}
      <CsvImportModal
        open={csvImportOpen}
        existingTransactions={enrichedTransactions}
        payees={snapshot.payees}
        categories={snapshot.categories}
        exchangeRates={snapshot.exchangeRates}
        onClose={() => setCsvImportOpen(false)}
        onConfirmImport={handleConfirmCsvImport}
      />

      {/* Google Drive Sync Modal (Owner Main Ledger only) */}
      {!isCarBiz && (
        <GoogleDriveSyncModal
          isOpen={driveModalOpen}
          onClose={() => setDriveModalOpen(false)}
          user={driveUser}
          hasToken={hasDriveToken}
          isSigningIn={isSigningInDrive}
          onSignIn={handleDriveSignIn}
          onSignOut={handleDriveSignOut}
          onTokenExpired={handleDriveTokenExpired}
          currentDbFileName={dbMeta.fileName}
          currentTxCount={snapshot.transactions.length}
          currentPayeeCount={snapshot.payees.length}
          currentCategoryCount={snapshot.categories.length}
          linkedDriveFile={linkedDriveFile}
          hasUnsyncedChanges={hasUnsyncedDriveChanges}
          exportCurrentDbBytes={() => (dbRef.current ? dbRef.current.export() : null)}
          onLoadBytesFromDrive={handleLoadBytesFromDrive}
          onDriveFileSynced={(file) => {
            persistLinkedDriveFile({
              id: file.id,
              name: file.name,
              modifiedTime: file.modifiedTime,
            });
            setUnsyncedDriveFlag(false);
            setDbMeta((prev) => ({
              ...prev,
              fileName: file.name,
              isSample: false,
              lastModified: file.modifiedTime || new Date().toISOString(),
            }));
          }}
          onDriveFileDeleted={(fileId) => {
            if (linkedDriveFile?.id === fileId) {
              persistLinkedDriveFile(null);
              setUnsyncedDriveFlag(false);
            }
          }}
          onNotice={showNotice}
        />
      )}

      {/* Owner: Share Car Business Copy Modal */}
      {!isCarBiz && (
        <ShareCarBusinessModal
          isOpen={shareCarModalOpen}
          onClose={() => setShareCarModalOpen(false)}
          buildCarSeed={buildCarSeedForShare}
          onOpenCarBusiness={() => {
            setShareCarModalOpen(false);
            navigateAppEdition('car_business');
          }}
          onOpenPasswordSettings={() => {
            setShareCarModalOpen(false);
            setPasswordModalOpen(true);
          }}
          onNotice={showNotice}
        />
      )}

      {/* Owner: Import Car Business Extract Modal */}
      {!isCarBiz && (
        <ImportCarExtractModal
          isOpen={importCarExtractModalOpen}
          onClose={() => setImportCarExtractModalOpen(false)}
          sql={sqlRef.current}
          mainSnapshot={snapshot}
          onApplyImport={handleApplyCarExtractImport}
          onNotice={showNotice}
        />
      )}

      {/* Car Business: Extract New Data Modal */}
      {isCarBiz && (
        <CarBusinessExtractModal
          isOpen={carExtractModalOpen}
          onClose={() => setCarExtractModalOpen(false)}
          db={dbRef.current}
          fileName={dbMeta.fileName}
          onMarkExtracted={handleMarkCarRecordsExtracted}
          onExportCarDb={handleExportSqlite}
          onNotice={showNotice}
        />
      )}

      {/* Car Business: Reload Shared Copy Confirmation */}
      {isCarBiz && (
        <ConfirmDialog
          open={reloadCarSeedConfirmOpen}
          title="Reload Latest Shared Car Business Copy?"
          message="This downloads the latest Car Business database published by the owner and replaces your local browser copy. Extract any new entries first if you want to keep unsent edits."
          confirmLabel="Reload Shared Copy"
          variant="warning"
          onConfirm={() => void handleReloadCarSeedFromServer()}
          onCancel={() => setReloadCarSeedConfirmOpen(false)}
        />
      )}

      <ChangePasswordModal
        isOpen={passwordModalOpen}
        scope={scope}
        envManaged={envManaged}
        onClose={() => setPasswordModalOpen(false)}
        onLockNow={() => lockSession(scope)}
        onNotice={showNotice}
      />

      <OfflineIndicator />
    </div>
  );
}
