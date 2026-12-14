import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileAudio,
  ImagePlus,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Square,
  X,
} from 'lucide-react';
import type {
  CategoryRow,
  CurrencyCode,
  ExchangeRateRow,
  PayeeRow,
  TransactionRow,
} from '../types/ledger';
import type { CategoryInput, PayeeInput, TransactionInput } from '../db/sqliteEngine';
import {
  formatDateAlpha,
  formatPKRWhole,
  formatRate,
  formatUSDWhole,
  getTodayISO,
  lookupActualRateForDayOrWeek,
  round1,
  round2,
} from '../utils/formatters';
import {
  extractImageFilesFromClipboard,
  MAX_NOTE2_IMAGES,
  parseNote2Value,
  processDroppedImageFiles,
  serializeNote2Value,
  type Note2ImageItem,
} from '../utils/note2Media';
import { authFetch } from '../services/appLockAuth';
import {
  addDaysISO,
  addMonthsISO,
  buildRecurringTransactionInputs,
  findExistingRepeatMatches,
  generateRecurringDates,
  MAX_RECURRING_OCCURRENCES,
  type RepeatExistingCheckResult,
  type RepeatFrequency,
} from '../utils/recurringSchedule';
import { AlphaDateInput } from './AlphaDateInput';
import { SearchableEntitySelect } from './SearchableEntitySelect';
import { EntityQuickModal } from './EntityQuickModal';
import { Note2ImageLightbox } from './Note2ImageLightbox';
import {
  RepeatExistingAlertBanner,
  RepeatExistingAlertModal,
} from './RepeatExistingAlertModal';
import { findCarIncomeCategoryId, isCarPayeeRecord } from '../utils/vehicleUtils';

type FormRowId = 'core' | 'currency_all' | 'notes';
type CoreFieldId = 'date' | 'payee' | 'category';
type CurrencyRowFieldId = 'toggle' | 'rate' | 'rs' | 'usd';
type NoteFieldId = 'note1' | 'note2' | 'submit';

interface FormComparableState {
  transDate: string;
  payeeId: number;
  categoryId: number;
  currencyMode: CurrencyCode;
  amountRsStr: string;
  amountUsdStr: string;
  note1: string;
  note2Serialized: string;
  repeatEnabled: boolean;
  repeatFrequency: RepeatFrequency;
  repeatStartDate: string;
  repeatEndDate: string;
}

interface TransactionFormLayout {
  rows: FormRowId[];
  coreFields: CoreFieldId[];
  currencyRowFields: CurrencyRowFieldId[];
  noteFields: NoteFieldId[];
}

const TX_FORM_LAYOUT_KEY = 'meridian_tx_form_layout_v4';
const LAST_TX_DATE_KEY = 'meridian_last_tx_date';
const LAST_TX_CURRENCY_KEY = 'meridian_last_tx_currency';
const LAST_TX_PAYEE_KEY = 'meridian_last_tx_payee_id';

function loadLastUsedDate(): string {
  if (typeof window === 'undefined') return getTodayISO();
  try {
    const saved = window.localStorage.getItem(LAST_TX_DATE_KEY) ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(saved) ? saved : getTodayISO();
  } catch {
    return getTodayISO();
  }
}

function loadLastUsedCurrency(): CurrencyCode {
  if (typeof window === 'undefined') return 'Rs';
  try {
    const saved = window.localStorage.getItem(LAST_TX_CURRENCY_KEY);
    return saved === '$' || saved === 'Rs' ? saved : 'Rs';
  } catch {
    return 'Rs';
  }
}

function loadLastUsedPayeeId(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const parsed = Number(window.localStorage.getItem(LAST_TX_PAYEE_KEY) ?? 0);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

const DEFAULT_FORM_LAYOUT: TransactionFormLayout = {
  rows: ['core', 'currency_all', 'notes'],
  coreFields: ['date', 'payee', 'category'],
  currencyRowFields: ['toggle', 'rate', 'rs', 'usd'],
  noteFields: ['note1', 'note2', 'submit'],
};

function sanitizeOrder<T extends string>(raw: unknown, defaults: readonly T[]): T[] {
  if (!Array.isArray(raw)) return [...defaults];
  const valid = new Set<string>(defaults);
  const seen = new Set<T>();
  const result: T[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && valid.has(item) && !seen.has(item as T)) {
      seen.add(item as T);
      result.push(item as T);
    }
  }
  for (const fallback of defaults) {
    if (!seen.has(fallback)) result.push(fallback);
  }
  return result;
}

function loadSavedFormLayout(): TransactionFormLayout {
  if (typeof window === 'undefined') return DEFAULT_FORM_LAYOUT;
  try {
    const raw = window.localStorage.getItem(TX_FORM_LAYOUT_KEY);
    if (!raw) return DEFAULT_FORM_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<TransactionFormLayout>;
    return {
      rows: sanitizeOrder(parsed.rows, DEFAULT_FORM_LAYOUT.rows),
      coreFields: sanitizeOrder(parsed.coreFields, DEFAULT_FORM_LAYOUT.coreFields),
      currencyRowFields: sanitizeOrder(
        parsed.currencyRowFields,
        DEFAULT_FORM_LAYOUT.currencyRowFields
      ),
      noteFields: sanitizeOrder(parsed.noteFields, DEFAULT_FORM_LAYOUT.noteFields),
    };
  } catch {
    return DEFAULT_FORM_LAYOUT;
  }
}

interface TransactionFormProps {
  mode: 'create' | 'edit' | 'duplicate';
  editingTransaction?: TransactionRow | null;
  transactions?: TransactionRow[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  exchangeRates: ExchangeRateRow[];
  onSubmit: (
    input: TransactionInput,
    recNo?: number
  ) => void | { recNo?: number } | Promise<void | { recNo?: number }>;
  onBulkSubmit?: (
    inputs: TransactionInput[]
  ) => void | { count?: number } | Promise<void | { count?: number }>;
  onDuplicateRequest?: (sourceRecord: TransactionRow) => void;
  onCancel?: () => void;
  onCreatePayee: (input: PayeeInput) => number;
  onUpdatePayee: (payeeId: number, input: PayeeInput) => void;
  onCreateCategory: (input: CategoryInput) => number;
  onUpdateCategory: (categoryId: number, input: CategoryInput) => void;
}

// Session cache for live historical USD/PKR daily rates from /api/exchange-rates/history
let cachedOnlineRates: ExchangeRateRow[] | null = null;
let onlineRatesPromise: Promise<ExchangeRateRow[]> | null = null;

async function fetchOnlineDailyRatesCached(): Promise<ExchangeRateRow[]> {
  if (cachedOnlineRates) return cachedOnlineRates;
  if (!onlineRatesPromise) {
    onlineRatesPromise = authFetch(
      '/api/exchange-rates/history?source=forex_pk_interbank&rateSide=buying&range=all&interval=1d'
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          rates?: Array<{ ExhDate: string; Dollar: number; Rupees: number }>;
        };
        const rows: ExchangeRateRow[] = (data.rates ?? []).map((r, idx) => ({
          RecNo: -(idx + 1),
          ExhDate: r.ExhDate,
          Dollar: r.Dollar || 1,
          Rupees: round1(r.Rupees),
        }));
        cachedOnlineRates = rows;
        return rows;
      })
      .catch(() => {
        onlineRatesPromise = null;
        return [];
      });
  }
  return onlineRatesPromise;
}

export function TransactionForm({
  mode,
  editingTransaction,
  transactions = [],
  payees,
  categories,
  exchangeRates,
  onSubmit,
  onBulkSubmit,
  onDuplicateRequest,
  onCancel,
  onCreatePayee,
  onUpdatePayee,
  onCreateCategory,
  onUpdateCategory,
}: TransactionFormProps) {
  const [transDate, setTransDate] = useState<string>(getTodayISO());
  const [payeeId, setPayeeId] = useState<number>(payees[0]?.PayeeID ?? 0);
  const [categoryId, setCategoryId] = useState<number>(categories[0]?.CategoryID ?? 0);
  const [currencyMode, setCurrencyMode] = useState<CurrencyCode>('Rs');
  const [amountRsStr, setAmountRsStr] = useState<string>('');
  const [amountUsdStr, setAmountUsdStr] = useState<string>('');
  const [note1, setNote1] = useState<string>('');
  const [note2Text, setNote2Text] = useState<string>('');
  const [note2Images, setNote2Images] = useState<Note2ImageItem[]>([]);
  const [note2DragActive, setNote2DragActive] = useState<boolean>(false);
  const [note2Processing, setNote2Processing] = useState<boolean>(false);
  const [note2Error, setNote2Error] = useState<string>('');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [recordingAudio, setRecordingAudio] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [transcribingAudio, setTranscribingAudio] = useState<boolean>(false);
  const [audioError, setAudioError] = useState<string>('');
  const [audioEmbedBlocked, setAudioEmbedBlocked] = useState<boolean>(false);
  const [manualRateOverride, setManualRateOverride] = useState<string | null>(null);
  const [onlineRates, setOnlineRates] = useState<ExchangeRateRow[]>(() => cachedOnlineRates ?? []);
  const [fetchingOnlineRate, setFetchingOnlineRate] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [saveConfirmation, setSaveConfirmation] = useState<string>('');
  const [repeatEnabled, setRepeatEnabled] = useState<boolean>(false);
  const [repeatFrequency, setRepeatFrequency] = useState<RepeatFrequency>('monthly');
  const [repeatStartDate, setRepeatStartDate] = useState<string>(getTodayISO());
  const [repeatEndDate, setRepeatEndDate] = useState<string>(() => addMonthsISO(getTodayISO(), 3));
  const [quickEditRecNo, setQuickEditRecNo] = useState<number | null>(null);
  const [baselineState, setBaselineState] = useState<FormComparableState | null>(null);
  const [pendingRepeatConfirm, setPendingRepeatConfirm] = useState<{
    baseInput: TransactionInput;
    repeatDates: string[];
    rateOverride: number | null;
    checkResult: RepeatExistingCheckResult;
  } | null>(null);
  const [submittingRepeatConfirm, setSubmittingRepeatConfirm] = useState<boolean>(false);
  const pendingMissingSideFillRef = useRef<boolean>(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const note2FileInputRef = useRef<HTMLInputElement | null>(null);
  const note2DragDepthRef = useRef<number>(0);
  const allowInitialListDefaultRef = useRef<boolean>(true);
  const lastSavedRecNoRef = useRef<number | null>(null);
  const lastUsedDateRef = useRef<string>(loadLastUsedDate());
  const lastUsedCurrencyRef = useRef<CurrencyCode>(loadLastUsedCurrency());
  const lastUsedPayeeIdRef = useRef<number>(loadLastUsedPayeeId());

  const recordLastUsedDate = (dateStr: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    lastUsedDateRef.current = dateStr;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LAST_TX_DATE_KEY, dateStr);
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  const recordLastUsedCurrency = (cur: CurrencyCode) => {
    lastUsedCurrencyRef.current = cur;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LAST_TX_CURRENCY_KEY, cur);
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  const recordLastUsedPayee = (id: number) => {
    if (id <= 0) return;
    lastUsedPayeeIdRef.current = id;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LAST_TX_PAYEE_KEY, String(id));
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  useEffect(() => {
    if (!saveConfirmation) return;
    const timer = window.setTimeout(() => setSaveConfirmation(''), 7000);
    return () => window.clearTimeout(timer);
  }, [saveConfirmation]);

  const layout = useMemo(() => loadSavedFormLayout(), []);

  const repeatDates = useMemo(
    () =>
      repeatEnabled
        ? generateRecurringDates(
            repeatStartDate,
            repeatEndDate,
            repeatFrequency,
            MAX_RECURRING_OCCURRENCES
          )
        : [],
    [repeatEnabled, repeatStartDate, repeatEndDate, repeatFrequency]
  );

  const [entityModal, setEntityModal] = useState<{
    open: boolean;
    entityType: 'payee' | 'category';
    modalMode: 'create' | 'edit';
    initialName?: string;
    editingId?: number;
  }>({ open: false, entityType: 'payee', modalMode: 'create' });

  // 1. Check local SQLite tblRsDollarExchange for exact day or same week (±7 days)
  const localWeekLookup = useMemo(
    () => lookupActualRateForDayOrWeek(exchangeRates, transDate),
    [exchangeRates, transDate]
  );

  // 2. If not found locally for that day/week, automatically fetch historical daily market rates
  useEffect(() => {
    if (localWeekLookup.rupeesPerDollar !== null || !/^\d{4}-\d{2}-\d{2}$/.test(transDate)) {
      return;
    }
    if (cachedOnlineRates) {
      setOnlineRates(cachedOnlineRates);
      return;
    }

    let cancelled = false;
    setFetchingOnlineRate(true);
    void fetchOnlineDailyRatesCached().then((rows) => {
      if (cancelled) return;
      setOnlineRates(rows);
      setFetchingOnlineRate(false);
    });
    return () => {
      cancelled = true;
    };
  }, [localWeekLookup.rupeesPerDollar, transDate]);

  const onlineWeekLookup = useMemo(() => {
    if (localWeekLookup.rupeesPerDollar !== null) {
      return { rupeesPerDollar: null, matchedRate: null, matchType: 'none' as const, dayDiff: null };
    }
    return lookupActualRateForDayOrWeek(onlineRates, transDate);
  }, [localWeekLookup.rupeesPerDollar, onlineRates, transDate]);

  const actualDayOrWeekRate = useMemo(() => {
    if (localWeekLookup.rupeesPerDollar !== null && localWeekLookup.matchedRate) {
      return {
        rate: round1(localWeekLookup.rupeesPerDollar),
        source: 'local' as const,
        matchedDate: localWeekLookup.matchedRate.ExhDate,
        matchType: localWeekLookup.matchType,
      };
    }
    if (onlineWeekLookup.rupeesPerDollar !== null && onlineWeekLookup.matchedRate) {
      return {
        rate: round1(onlineWeekLookup.rupeesPerDollar),
        source: 'market' as const,
        matchedDate: onlineWeekLookup.matchedRate.ExhDate,
        matchType: onlineWeekLookup.matchType,
      };
    }
    return {
      rate: null,
      source: 'none' as const,
      matchedDate: null,
      matchType: 'none' as const,
    };
  }, [localWeekLookup, onlineWeekLookup]);

  const effectiveRate = useMemo<number | null>(() => {
    if (manualRateOverride !== null) {
      const parsed = Number(manualRateOverride);
      if (Number.isFinite(parsed) && parsed > 0) {
        return round1(parsed);
      }
      return null;
    }
    return actualDayOrWeekRate.rate;
  }, [manualRateOverride, actualDayOrWeekRate.rate]);

  // Clean up microphone stream & timer on unmount
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  // Populate form when editing or initializing
  useEffect(() => {
    setFormError('');
    setAudioError('');
    setAudioEmbedBlocked(false);
    setNote2Error('');
    if ((mode === 'edit' || mode === 'duplicate') && editingTransaction) {
      const parsedN2 = parseNote2Value(editingTransaction.Note2);
      const normalizedN2 = serializeNote2Value(parsedN2.text, parsedN2.images);
      const rsStr = String(editingTransaction.Amount);
      const usdStr = String(editingTransaction.AmountInDollar);
      setTransDate(editingTransaction.TransDate);
      setPayeeId(editingTransaction.PayeeName);
      setCategoryId(editingTransaction.Category);
      setCurrencyMode(editingTransaction.RsDollar);
      setAmountRsStr(rsStr);
      setAmountUsdStr(usdStr);
      setNote1(editingTransaction.Note1);
      setNote2Text(parsedN2.text);
      setNote2Images(parsedN2.images);
      setManualRateOverride(null);
      setQuickEditRecNo(null);
      setBaselineState({
        transDate: editingTransaction.TransDate,
        payeeId: editingTransaction.PayeeName,
        categoryId: editingTransaction.Category,
        currencyMode: editingTransaction.RsDollar,
        amountRsStr: rsStr,
        amountUsdStr: usdStr,
        note1: editingTransaction.Note1,
        note2Serialized: normalizedN2,
        repeatEnabled: false,
        repeatFrequency: 'monthly',
        repeatStartDate: editingTransaction.TransDate,
        repeatEndDate: addMonthsISO(editingTransaction.TransDate, 3),
      });
      pendingMissingSideFillRef.current =
        (editingTransaction.Amount > 0 && editingTransaction.AmountInDollar === 0) ||
        (editingTransaction.AmountInDollar > 0 && editingTransaction.Amount === 0);
    } else if (mode === 'create') {
      const initDate = getTodayISO();
      const initPayeeId =
        payeeId && payees.some((p) => p.PayeeID === payeeId)
          ? payeeId
          : payees[0]?.PayeeID ?? 0;
      const initPayee = payees.find((p) => p.PayeeID === initPayeeId);
      const carIncId =
        initPayee && isCarPayeeRecord(initPayee, categories)
          ? findCarIncomeCategoryId(categories)
          : 0;
      const initCategoryId =
        carIncId > 0
          ? carIncId
          : categoryId && categories.some((c) => c.CategoryID === categoryId)
            ? categoryId
            : categories[0]?.CategoryID ?? 0;
      setTransDate(initDate);
      setPayeeId(initPayeeId);
      setCategoryId(initCategoryId);
      setCurrencyMode('Rs');
      setAmountRsStr('');
      setAmountUsdStr('');
      setNote1('');
      setNote2Text('');
      setNote2Images([]);
      setManualRateOverride(null);
      setQuickEditRecNo(null);
      setBaselineState({
        transDate: initDate,
        payeeId: initPayeeId,
        categoryId: initCategoryId,
        currencyMode: 'Rs',
        amountRsStr: '',
        amountUsdStr: '',
        note1: '',
        note2Serialized: '',
        repeatEnabled: false,
        repeatFrequency,
        repeatStartDate,
        repeatEndDate,
      });
      pendingMissingSideFillRef.current = false;
    }
  }, [mode, editingTransaction]);

  // When editing/duplicating a row with one side equal to 0, auto-fill the missing side once the day/week rate resolves
  useEffect(() => {
    if (
      (mode !== 'edit' && mode !== 'duplicate') ||
      !pendingMissingSideFillRef.current ||
      effectiveRate === null ||
      effectiveRate <= 0
    ) {
      return;
    }
    const rs = Number(amountRsStr);
    const usd = Number(amountUsdStr);
    if (currencyMode === 'Rs' && Number.isFinite(rs) && rs > 0 && (!Number.isFinite(usd) || usd === 0)) {
      setAmountUsdStr(String(round2(rs / effectiveRate)));
      pendingMissingSideFillRef.current = false;
    } else if (currencyMode === '$' && Number.isFinite(usd) && usd > 0 && (!Number.isFinite(rs) || rs === 0)) {
      setAmountRsStr(String(round2(usd * effectiveRate)));
      pendingMissingSideFillRef.current = false;
    } else if (Number.isFinite(rs) && rs > 0 && (!Number.isFinite(usd) || usd === 0)) {
      setAmountUsdStr(String(round2(rs / effectiveRate)));
      pendingMissingSideFillRef.current = false;
    } else if (Number.isFinite(usd) && usd > 0 && (!Number.isFinite(rs) || rs === 0)) {
      setAmountRsStr(String(round2(usd * effectiveRate)));
      pendingMissingSideFillRef.current = false;
    }
  }, [mode, effectiveRate, currencyMode, amountRsStr, amountUsdStr]);

  // Keep selected Payee/Category valid when lists load initially (unless user explicitly cleared via New Transaction)
  useEffect(() => {
    if (mode !== 'create' || !allowInitialListDefaultRef.current) return;
    let resolvedPayeeId = payeeId;
    if (payeeId === 0 && payees.length > 0) {
      resolvedPayeeId = payees[0].PayeeID;
      setPayeeId(resolvedPayeeId);
      setBaselineState((prev) =>
        prev && prev.payeeId === 0 ? { ...prev, payeeId: resolvedPayeeId } : prev
      );
    }
    if (categoryId === 0 && categories.length > 0) {
      const targetPayee = payees.find((p) => p.PayeeID === resolvedPayeeId);
      const carIncId =
        targetPayee && isCarPayeeRecord(targetPayee, categories)
          ? findCarIncomeCategoryId(categories)
          : 0;
      const nextC = carIncId > 0 ? carIncId : categories[0].CategoryID;
      setCategoryId(nextC);
      setBaselineState((prev) =>
        prev && prev.categoryId === 0 ? { ...prev, categoryId: nextC } : prev
      );
    }
  }, [mode, payees, categories, payeeId, categoryId]);

  useEffect(() => {
    if (quickEditRecNo !== null && !transactions.some((t) => t.RecNo === quickEditRecNo)) {
      setQuickEditRecNo(null);
    }
  }, [quickEditRecNo, transactions]);

  const recalculateFromPrimary = (
    activeMode: CurrencyCode,
    rsValStr: string,
    usdValStr: string,
    rate: number | null
  ) => {
    if (rate === null || rate <= 0) return;
    if (activeMode === 'Rs') {
      const rs = Number(rsValStr);
      if (rsValStr.trim() === '' || !Number.isFinite(rs)) {
        setAmountUsdStr('');
      } else {
        setAmountUsdStr(String(round2(rs / rate)));
      }
    } else {
      const usd = Number(usdValStr);
      if (usdValStr.trim() === '' || !Number.isFinite(usd)) {
        setAmountRsStr('');
      } else {
        setAmountRsStr(String(round2(usd * rate)));
      }
    }
  };

  const handleDateChange = (newDate: string) => {
    setTransDate(newDate);
    if (mode === 'create') {
      recordLastUsedDate(newDate);
    }
    if (manualRateOverride === null) {
      const localMatch = lookupActualRateForDayOrWeek(exchangeRates, newDate);
      const marketMatch =
        localMatch.rupeesPerDollar !== null
          ? null
          : lookupActualRateForDayOrWeek(onlineRates, newDate);
      const nextRate = localMatch.rupeesPerDollar ?? marketMatch?.rupeesPerDollar ?? null;
      if (nextRate !== null) {
        recalculateFromPrimary(currencyMode, amountRsStr, amountUsdStr, round1(nextRate));
      }
    }
  };

  const handleCurrencyModeChange = (nextMode: CurrencyCode) => {
    setCurrencyMode(nextMode);
    if (mode === 'create') {
      recordLastUsedCurrency(nextMode);
    }
    recalculateFromPrimary(nextMode, amountRsStr, amountUsdStr, effectiveRate);
  };

  const handleAmountRsChange = (val: string) => {
    pendingMissingSideFillRef.current = false;
    setAmountRsStr(val);
    if (currencyMode !== 'Rs') {
      setCurrencyMode('Rs');
      if (mode === 'create') recordLastUsedCurrency('Rs');
    }
    const num = Number(val);
    if (val.trim() === '' || !Number.isFinite(num)) {
      setAmountUsdStr('');
    } else if (effectiveRate !== null && effectiveRate > 0) {
      setAmountUsdStr(String(round2(num / effectiveRate)));
    }
  };

  const handleAmountUsdChange = (val: string) => {
    pendingMissingSideFillRef.current = false;
    setAmountUsdStr(val);
    if (currencyMode !== '$') {
      setCurrencyMode('$');
      if (mode === 'create') recordLastUsedCurrency('$');
    }
    const num = Number(val);
    if (val.trim() === '' || !Number.isFinite(num)) {
      setAmountRsStr('');
    } else if (effectiveRate !== null && effectiveRate > 0) {
      setAmountRsStr(String(round2(num * effectiveRate)));
    }
  };

  const handleRateOverrideChange = (val: string) => {
    if (val === '') {
      setManualRateOverride('');
      return;
    }
    // Enforce at most 1 decimal digit
    if (!/^\d*(\.\d?)?$/.test(val)) {
      const parsed = Number(val);
      if (!Number.isFinite(parsed)) return;
      const roundedStr = String(round1(parsed));
      setManualRateOverride(roundedStr);
      const r = round1(parsed);
      if (r > 0) recalculateFromPrimary(currencyMode, amountRsStr, amountUsdStr, r);
      return;
    }
    setManualRateOverride(val);
    const parsed = Number(val);
    if (Number.isFinite(parsed) && parsed > 0) {
      recalculateFromPrimary(currencyMode, amountRsStr, amountUsdStr, round1(parsed));
    }
  };

  const stopAudioTracksAndTimer = () => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  const transcribeAudioBlob = async (blob: Blob, fallbackMimeType = 'audio/webm') => {
    if (blob.size === 0) {
      setAudioError('Recorded audio was empty. Please speak and try again.');
      return;
    }
    if (blob.size > 12 * 1024 * 1024) {
      setAudioError('Audio file exceeds the 12 MB limit.');
      return;
    }

    setTranscribingAudio(true);
    setAudioError('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Failed to read audio recording.'));
        reader.onerror = () => reject(new Error('Failed to read audio recording.'));
        reader.readAsDataURL(blob);
      });

      const commaIdx = dataUrl.indexOf(',');
      const audioBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      const mimeType = (blob.type || fallbackMimeType).split(';')[0].trim() || 'audio/webm';

      const res = await authFetch('/api/transcribe-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64, mimeType }),
      });
      const payload = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Transcription failed (HTTP ${res.status})`);
      }

      const transcript = (payload.text ?? '').trim();
      if (!transcript) {
        setAudioError('No speech detected in audio.');
        return;
      }

      setNote1((prev) => {
        const existing = prev.trim();
        return existing ? `${existing} ${transcript}` : transcript;
      });
    } catch (err) {
      setAudioError(
        err instanceof Error ? err.message : 'Unable to transcribe audio right now.'
      );
    } finally {
      setTranscribingAudio(false);
    }
  };

  const handleToggleRecordNote1 = async () => {
    setAudioError('');
    setAudioEmbedBlocked(false);
    if (recordingAudio) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setRecordingAudio(false);
      return;
    }

    const isEmbeddedFrame = (() => {
      try {
        return typeof window !== 'undefined' && window.self !== window.top;
      } catch {
        return true;
      }
    })();

    const policyAllowsMic = (() => {
      if (typeof document === 'undefined') return true;
      const docWithPolicy = document as unknown as {
        permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
        featurePolicy?: { allowsFeature?: (feature: string) => boolean };
      };
      const policy = docWithPolicy.permissionsPolicy ?? docWithPolicy.featurePolicy;
      if (policy && typeof policy.allowsFeature === 'function') {
        try {
          return policy.allowsFeature('microphone');
        } catch {
          return true;
        }
      }
      return true;
    })();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      if (isEmbeddedFrame) {
        setAudioEmbedBlocked(true);
        setAudioError(
          'Microphone recording is unavailable inside this embedded preview. Open Meridian Ledger in a new tab or upload an audio file.'
        );
      } else {
        setAudioError(
          'Microphone recording is unavailable in this browser. Use the audio upload button instead.'
        );
      }
      return;
    }

    if (isEmbeddedFrame && !policyAllowsMic) {
      setAudioEmbedBlocked(true);
      setAudioError(
        'Microphone is blocked inside the embedded preview frame. Open Meridian Ledger in a new tab to use the mic, or upload an audio clip.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const candidateTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      const supportedMime =
        candidateTypes.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      setRecordingSeconds(0);
      setRecordingAudio(true);

      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || supportedMime || 'audio/webm';
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        mediaRecorderRef.current = null;
        stopAudioTracksAndTimer();
        setRecordingAudio(false);
        const blob = new Blob(chunks, { type: mime });
        void transcribeAudioBlob(blob, mime);
      };

      recorder.onerror = () => {
        stopAudioTracksAndTimer();
        setRecordingAudio(false);
        setAudioError('Microphone recording encountered an error.');
      };

      recorder.start(250);
    } catch (err) {
      stopAudioTracksAndTimer();
      setRecordingAudio(false);
      const errName = err instanceof Error ? err.name : '';
      const isDenied = errName === 'NotAllowedError' || errName === 'SecurityError';
      const isMissing = errName === 'NotFoundError' || errName === 'DevicesNotFoundError';
      if (isDenied && isEmbeddedFrame) {
        setAudioEmbedBlocked(true);
        setAudioError(
          'Microphone is blocked inside this embedded preview frame. Open Meridian Ledger in a new tab to grant mic access, or upload an audio clip.'
        );
      } else if (isDenied) {
        setAudioError('Microphone permission denied. Allow mic access in browser site settings or upload an audio clip.');
      } else if (isMissing) {
        setAudioError('No microphone detected on this device. Connect a mic or upload an audio clip.');
      } else {
        setAudioError('Could not access microphone. You can still upload an audio file.');
      }
    }
  };

  const handleAudioFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void transcribeAudioBlob(file, file.type || 'audio/mp3');
  };

  const handleAttachNote2Files = async (fileList: FileList | File[]) => {
    if (!fileList || fileList.length === 0) return;
    setNote2Error('');
    setNote2Processing(true);
    try {
      const { items, warnings } = await processDroppedImageFiles(fileList, note2Images.length);
      if (items.length > 0) {
        setNote2Images((prev) => [...prev, ...items].slice(0, MAX_NOTE2_IMAGES));
      }
      if (warnings.length > 0) {
        setNote2Error(warnings[0]);
      }
    } finally {
      setNote2Processing(false);
    }
  };

  const handleRemoveNote2Image = (id: string) => {
    setNote2Images((prev) => prev.filter((img) => img.id !== id));
    setNote2Error('');
  };

  const handleNote2Paste = (e: React.ClipboardEvent) => {
    const imageFiles = extractImageFilesFromClipboard(e.clipboardData);
    if (imageFiles.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    void handleAttachNote2Files(imageFiles);
  };

  const resolveMostRelevantPayeeId = (): number => {
    const validPayeeIds = new Set(payees.map((p) => p.PayeeID));
    if (lastUsedPayeeIdRef.current > 0 && validPayeeIds.has(lastUsedPayeeIdRef.current)) {
      return lastUsedPayeeIdRef.current;
    }
    if (payeeId > 0 && validPayeeIds.has(payeeId)) {
      return payeeId;
    }
    let latestTx: TransactionRow | null = null;
    for (const tx of transactions) {
      if (!validPayeeIds.has(tx.PayeeName)) continue;
      if (
        !latestTx ||
        tx.TransDate > latestTx.TransDate ||
        (tx.TransDate === latestTx.TransDate && tx.RecNo > latestTx.RecNo)
      ) {
        latestTx = tx;
      }
    }
    return latestTx ? latestTx.PayeeName : 0;
  };

  const resolveMostRelevantCategoryForPayee = (
    targetPayeeId: number,
    inlinePayee?: PayeeInput
  ): number => {
    if (targetPayeeId <= 0 && !inlinePayee) return 0;
    const validCategoryIds = new Set(categories.map((c) => c.CategoryID));
    const foundPayee = inlinePayee ?? payees.find((p) => p.PayeeID === targetPayeeId);

    // 0. Car / Vehicle payees always default to Car Income for new records
    if (foundPayee && isCarPayeeRecord(foundPayee, categories)) {
      const carIncomeId = findCarIncomeCategoryId(categories);
      if (carIncomeId > 0) return carIncomeId;
    }

    // 1. Explicit Default Category on the payee takes precedence if valid
    if (foundPayee && foundPayee.PayeeCategory > 0 && validCategoryIds.has(foundPayee.PayeeCategory)) {
      return foundPayee.PayeeCategory;
    }

    // 2. Most frequent (tie-broken by most recent date & RecNo) historical category for this payee
    const stats = new Map<number, { count: number; latestDate: string; latestRecNo: number }>();
    for (const tx of transactions) {
      if (tx.PayeeName !== targetPayeeId || !validCategoryIds.has(tx.Category)) continue;
      const existing = stats.get(tx.Category);
      if (existing) {
        existing.count += 1;
        if (
          tx.TransDate > existing.latestDate ||
          (tx.TransDate === existing.latestDate && tx.RecNo > existing.latestRecNo)
        ) {
          existing.latestDate = tx.TransDate;
          existing.latestRecNo = tx.RecNo;
        }
      } else {
        stats.set(tx.Category, {
          count: 1,
          latestDate: tx.TransDate,
          latestRecNo: tx.RecNo,
        });
      }
    }

    let bestCatId = 0;
    let bestCount = 0;
    let bestDate = '';
    let bestRecNo = -1;
    for (const [catId, info] of stats.entries()) {
      if (
        info.count > bestCount ||
        (info.count === bestCount && info.latestDate > bestDate) ||
        (info.count === bestCount && info.latestDate === bestDate && info.latestRecNo > bestRecNo)
      ) {
        bestCatId = catId;
        bestCount = info.count;
        bestDate = info.latestDate;
        bestRecNo = info.latestRecNo;
      }
    }
    if (bestCatId > 0) return bestCatId;

    // 2b. Tagged categories on the payee (e.g. Car Income / Car Maintenance / Car Investment)
    if (foundPayee && Array.isArray(foundPayee.PayeeCategoryTags) && foundPayee.PayeeCategoryTags.length > 0) {
      const validTagged = foundPayee.PayeeCategoryTags.filter((cid) => validCategoryIds.has(cid));
      if (validTagged.length > 0) {
        const carInc = categories.find(
          (c) =>
            validTagged.includes(c.CategoryID) &&
            c.CategoryName.trim().toLowerCase() === 'car income'
        );
        return carInc ? carInc.CategoryID : validTagged[0];
      }
    }

    // 3. Fallback: match payee Type or SubPayee1 against category names if unambiguous
    if (foundPayee) {
      const hints = [foundPayee.Type, foundPayee.SubPayee1]
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 3);
      for (const hint of hints) {
        const match = categories.find((c) => {
          const catText = `${c.CategoryName} ${c.SubCategory1} ${c.SubCategory2}`.toLowerCase();
          return catText.includes(hint);
        });
        if (match) return match.CategoryID;
      }
    }

    return 0;
  };

  const handleNewTransactionReset = () => {
    const nextDate = lastUsedDateRef.current || getTodayISO();
    const nextCurrency = lastUsedCurrencyRef.current || 'Rs';
    const nextPayeeId = resolveMostRelevantPayeeId();
    const nextCategoryId =
      nextPayeeId > 0 ? resolveMostRelevantCategoryForPayee(nextPayeeId) : 0;
    const nextEnd =
      repeatFrequency === 'weekly' ? addDaysISO(nextDate, 28) : addMonthsISO(nextDate, 3);

    allowInitialListDefaultRef.current = false;
    setQuickEditRecNo(null);
    setTransDate(nextDate);
    setRepeatEnabled(false);
    setRepeatStartDate(nextDate);
    setRepeatEndDate(nextEnd);
    setPayeeId(nextPayeeId);
    setCategoryId(nextCategoryId);
    setCurrencyMode(nextCurrency);
    setAmountRsStr('');
    setAmountUsdStr('');
    setNote1('');
    setNote2Text('');
    setNote2Images([]);
    setNote2Error('');
    setAudioError('');
    setManualRateOverride(null);
    setFormError('');
    setSaveConfirmation('');
    setBaselineState({
      transDate: nextDate,
      payeeId: nextPayeeId,
      categoryId: nextCategoryId,
      currencyMode: nextCurrency,
      amountRsStr: '',
      amountUsdStr: '',
      note1: '',
      note2Serialized: '',
      repeatEnabled: false,
      repeatFrequency,
      repeatStartDate: nextDate,
      repeatEndDate: nextEnd,
    });
    pendingMissingSideFillRef.current = false;
  };

  const handleStartQuickEdit = (targetRecNo?: number) => {
    if (transactions.length === 0) return;

    const sortedByRecency = [...transactions].sort((a, b) => {
      if (a.TransDate !== b.TransDate) return b.TransDate.localeCompare(a.TransDate);
      return b.RecNo - a.RecNo;
    });

    let targetTx: TransactionRow | undefined;
    if (targetRecNo !== undefined) {
      targetTx = transactions.find((t) => t.RecNo === targetRecNo);
    }
    if (!targetTx && lastSavedRecNoRef.current !== null) {
      targetTx = transactions.find((t) => t.RecNo === lastSavedRecNoRef.current);
    }
    if (!targetTx && payeeId > 0) {
      targetTx = sortedByRecency.find((t) => t.PayeeName === payeeId);
    }
    if (!targetTx) {
      targetTx = sortedByRecency[0];
    }
    if (!targetTx) return;

    const parsedN2 = parseNote2Value(targetTx.Note2);
    const normalizedN2 = serializeNote2Value(parsedN2.text, parsedN2.images);
    const rsStr = String(targetTx.Amount);
    const usdStr = String(targetTx.AmountInDollar);

    allowInitialListDefaultRef.current = false;
    setQuickEditRecNo(targetTx.RecNo);
    setRepeatEnabled(false);
    setTransDate(targetTx.TransDate);
    setPayeeId(targetTx.PayeeName);
    setCategoryId(targetTx.Category);
    setCurrencyMode(targetTx.RsDollar);
    setAmountRsStr(rsStr);
    setAmountUsdStr(usdStr);
    setNote1(targetTx.Note1);
    setNote2Text(parsedN2.text);
    setNote2Images(parsedN2.images);
    setManualRateOverride(null);
    setFormError('');
    setSaveConfirmation('');
    setNote2Error('');
    setAudioError('');
    pendingMissingSideFillRef.current = false;
    setBaselineState({
      transDate: targetTx.TransDate,
      payeeId: targetTx.PayeeName,
      categoryId: targetTx.Category,
      currencyMode: targetTx.RsDollar,
      amountRsStr: rsStr,
      amountUsdStr: usdStr,
      note1: targetTx.Note1,
      note2Serialized: normalizedN2,
      repeatEnabled: false,
      repeatFrequency,
      repeatStartDate: targetTx.TransDate,
      repeatEndDate: addMonthsISO(targetTx.TransDate, 3),
    });
  };

  const handleResetRate = () => {
    setManualRateOverride(null);
    recalculateFromPrimary(currencyMode, amountRsStr, amountUsdStr, actualDayOrWeekRate.rate);
  };

  const handleOpenDuplicate = () => {
    if (!onDuplicateRequest) return;
    const parsedRs = amountRsStr.trim() !== '' ? Number(amountRsStr) : NaN;
    const parsedUsd = amountUsdStr.trim() !== '' ? Number(amountUsdStr) : NaN;
    const hasRs = Number.isFinite(parsedRs) && parsedRs > 0;
    const hasUsd = Number.isFinite(parsedUsd) && parsedUsd > 0;
    const hasNotes =
      note1.trim() !== '' || note2Text.trim() !== '' || note2Images.length > 0;

    if (hasRs || hasUsd || hasNotes) {
      const rate = effectiveRate && effectiveRate > 0 ? effectiveRate : 0;
      const draftRs = hasRs ? round2(parsedRs) : rate > 0 && hasUsd ? round2(parsedUsd * rate) : 0;
      const draftUsd = hasUsd ? round2(parsedUsd) : rate > 0 && hasRs ? round2(parsedRs / rate) : 0;
      onDuplicateRequest({
        RecNo: 0,
        TransDate: transDate || getTodayISO(),
        PayeeName: payeeId || payees[0]?.PayeeID || 0,
        Category: categoryId || categories[0]?.CategoryID || 0,
        RsDollar: currencyMode,
        Amount: draftRs,
        AmountInDollar: draftUsd,
        Note1: note1.trim(),
        Note2: serializeNote2Value(note2Text, note2Images),
      });
      return;
    }

    const sortedByRecency = [...transactions].sort((a, b) => {
      if (a.TransDate !== b.TransDate) return b.TransDate.localeCompare(a.TransDate);
      return b.RecNo - a.RecNo;
    });
    const latestForPayee =
      payeeId > 0 ? sortedByRecency.find((t) => t.PayeeName === payeeId) : undefined;
    const fallbackSource = latestForPayee ?? sortedByRecency[0];

    if (fallbackSource) {
      onDuplicateRequest(fallbackSource);
      return;
    }

    onDuplicateRequest({
      RecNo: 0,
      TransDate: transDate || getTodayISO(),
      PayeeName: payeeId || payees[0]?.PayeeID || 0,
      Category: categoryId || categories[0]?.CategoryID || 0,
      RsDollar: currencyMode,
      Amount: 0,
      AmountInDollar: 0,
      Note1: '',
      Note2: '',
    });
  };

  const handlePayeeSelect = (id: number) => {
    setPayeeId(id);
    setSaveConfirmation('');
    if (mode === 'create') {
      recordLastUsedPayee(id);
      const relevantCategory = resolveMostRelevantCategoryForPayee(id);
      if (relevantCategory > 0) {
        setCategoryId(relevantCategory);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaveConfirmation('');

    if (!transDate) {
      setFormError('Transaction date is required.');
      return;
    }
    if (!payeeId) {
      setFormError('Please select or create a Payee.');
      return;
    }
    if (!categoryId) {
      setFormError('Please select or create a Category.');
      return;
    }

    const hasRsInput = amountRsStr.trim() !== '' && Number.isFinite(Number(amountRsStr));
    const hasUsdInput = amountUsdStr.trim() !== '' && Number.isFinite(Number(amountUsdStr));
    const parsedRs = hasRsInput ? Number(amountRsStr) : NaN;
    const parsedUsd = hasUsdInput ? Number(amountUsdStr) : NaN;

    if (!hasRsInput && !hasUsdInput) {
      setFormError('Please enter a valid transaction amount.');
      return;
    }

    if ((!hasRsInput || !hasUsdInput) && (effectiveRate === null || effectiveRate <= 0)) {
      setFormError(
        'No exchange rate found for this day or week. Enter an exchange rate (up to 1 decimal) or enter both amounts.'
      );
      return;
    }

    const finalRs = hasRsInput
      ? round2(parsedRs)
      : round2((parsedUsd || 0) * (effectiveRate ?? 0));
    const finalUsd = hasUsdInput
      ? round2(parsedUsd)
      : round2((parsedRs || 0) / (effectiveRate || 1));

    if (finalRs === 0 && finalUsd === 0) {
      setFormError('Amount cannot be zero.');
      return;
    }

    const baseInput: TransactionInput = {
      TransDate: transDate,
      PayeeName: payeeId,
      Category: categoryId,
      RsDollar: currencyMode,
      Amount: finalRs,
      AmountInDollar: finalUsd,
      Note1: note1.trim(),
      Note2: serializeNote2Value(note2Text, note2Images),
    };

    const executeBulkRepeatSave = async (inputsToSave: TransactionInput[]) => {
      if (!onBulkSubmit || inputsToSave.length === 0) return;
      await onBulkSubmit(inputsToSave);
      recordLastUsedDate(transDate);
      recordLastUsedCurrency(currencyMode);
      recordLastUsedPayee(payeeId);
      const savedPayeeName =
        payees.find((p) => p.PayeeID === payeeId)?.PayeeName ?? `Payee #${payeeId}`;
      setSaveConfirmation(
        `${inputsToSave.length} recurring record${inputsToSave.length === 1 ? '' : 's'} (${savedPayeeName}) created and uploaded to SQLite database.`
      );
      setRepeatEnabled(false);
      setAmountRsStr('');
      setAmountUsdStr('');
      setNote1('');
      setNote2Text('');
      setNote2Images([]);
      setNote2Error('');
      setAudioError('');
      setBaselineState({
        transDate,
        payeeId,
        categoryId,
        currencyMode,
        amountRsStr: '',
        amountUsdStr: '',
        note1: '',
        note2Serialized: '',
        repeatEnabled: false,
        repeatFrequency,
        repeatStartDate,
        repeatEndDate,
      });
    };

    if (quickEditRecNo === null && repeatEnabled && onBulkSubmit) {
      if (repeatDates.length === 0) {
        setFormError(
          'Select a valid repeat time period (End Date on or after Start Date).'
        );
        return;
      }

      const rateOverride = manualRateOverride !== null ? effectiveRate : null;
      const existingCheck = findExistingRepeatMatches({
        transactions,
        payees,
        categories,
        targetPayeeId: payeeId,
        currencyMode,
        amountRs: finalRs,
        amountUsd: finalUsd,
        scheduledDates: repeatDates,
        frequency: repeatFrequency,
        excludeRecNo: mode === 'edit' ? editingTransaction?.RecNo : undefined,
      });

      if (existingCheck.allMatches.length > 0) {
        setPendingRepeatConfirm({
          baseInput,
          repeatDates,
          rateOverride,
          checkResult: existingCheck,
        });
        return;
      }

      const inputs = buildRecurringTransactionInputs(
        baseInput,
        repeatDates,
        exchangeRates,
        onlineRates,
        rateOverride
      );

      await executeBulkRepeatSave(inputs);
      return;
    }

    const targetRecNo =
      mode === 'edit' && editingTransaction
        ? editingTransaction.RecNo
        : mode === 'create' && quickEditRecNo !== null
          ? quickEditRecNo
          : undefined;

    const submitResult = await onSubmit(baseInput, targetRecNo);

    if (mode === 'create') {
      recordLastUsedDate(transDate);
      recordLastUsedCurrency(currencyMode);
      recordLastUsedPayee(payeeId);
      const savedPayeeName =
        payees.find((p) => p.PayeeID === payeeId)?.PayeeName ?? `Payee #${payeeId}`;

      if (targetRecNo !== undefined) {
        lastSavedRecNoRef.current = targetRecNo;
        const savedRsStr = String(finalRs);
        const savedUsdStr = String(finalUsd);
        setAmountRsStr(savedRsStr);
        setAmountUsdStr(savedUsdStr);
        setNote1(baseInput.Note1);
        setSaveConfirmation(
          `Record #${targetRecNo} (${savedPayeeName}) updated and uploaded to SQLite database.`
        );
        setBaselineState({
          transDate,
          payeeId,
          categoryId,
          currencyMode,
          amountRsStr: savedRsStr,
          amountUsdStr: savedUsdStr,
          note1: baseInput.Note1,
          note2Serialized: baseInput.Note2,
          repeatEnabled: false,
          repeatFrequency,
          repeatStartDate,
          repeatEndDate,
        });
      } else {
        const newRecNo =
          submitResult && typeof submitResult === 'object' && submitResult.recNo
            ? submitResult.recNo
            : null;
        if (newRecNo !== null) {
          lastSavedRecNoRef.current = newRecNo;
        }
        const recPart = newRecNo !== null ? `Record #${newRecNo}` : 'Record';
        setSaveConfirmation(
          `${recPart} (${savedPayeeName}) saved and uploaded to SQLite database.`
        );
        setAmountRsStr('');
        setAmountUsdStr('');
        setNote1('');
        setNote2Text('');
        setNote2Images([]);
        setNote2Error('');
        setAudioError('');
        setBaselineState({
          transDate,
          payeeId,
          categoryId,
          currencyMode,
          amountRsStr: '',
          amountUsdStr: '',
          note1: '',
          note2Serialized: '',
          repeatEnabled: false,
          repeatFrequency,
          repeatStartDate,
          repeatEndDate,
        });
      }
    }
  };

  const payeeOptions = useMemo(
    () =>
      payees.map((p) => ({
        id: p.PayeeID,
        label: p.PayeeName,
        secondary: [p.Type, p.SubPayee1].filter(Boolean).join(' · '),
      })),
    [payees]
  );

  const selectedPayeeTaggedCategories = useMemo(() => {
    const selectedPayee = payees.find((p) => p.PayeeID === payeeId);
    const tagIds = selectedPayee?.PayeeCategoryTags ?? [];
    if (tagIds.length === 0) return [];
    const catMap = new Map(categories.map((c) => [c.CategoryID, c]));
    return tagIds
      .map((cid) => catMap.get(cid))
      .filter((c): c is CategoryRow => Boolean(c));
  }, [payees, payeeId, categories]);

  const categoryOptions = useMemo(() => {
    const taggedSet = new Set(selectedPayeeTaggedCategories.map((c) => c.CategoryID));
    const ordered =
      taggedSet.size > 0
        ? [
            ...categories.filter((c) => taggedSet.has(c.CategoryID)),
            ...categories.filter((c) => !taggedSet.has(c.CategoryID)),
          ]
        : categories;
    return ordered.map((c) => {
      const baseSec = [c.SubCategory1, c.SubCategory2].filter(Boolean).join(' · ');
      return {
        id: c.CategoryID,
        label: c.CategoryName,
        secondary: taggedSet.has(c.CategoryID)
          ? baseSec
            ? `Tagged · ${baseSec}`
            : 'Tagged'
          : baseSec,
      };
    });
  }, [categories, selectedPayeeTaggedCategories]);

  const currentNote2Serialized = useMemo(
    () => serializeNote2Value(note2Text, note2Images),
    [note2Text, note2Images]
  );

  const isFormDirty = useMemo(() => {
    if (!baselineState) return false;
    return (
      transDate !== baselineState.transDate ||
      payeeId !== baselineState.payeeId ||
      categoryId !== baselineState.categoryId ||
      currencyMode !== baselineState.currencyMode ||
      amountRsStr !== baselineState.amountRsStr ||
      amountUsdStr !== baselineState.amountUsdStr ||
      note1 !== baselineState.note1 ||
      currentNote2Serialized !== baselineState.note2Serialized ||
      repeatEnabled !== baselineState.repeatEnabled ||
      (repeatEnabled &&
        (repeatFrequency !== baselineState.repeatFrequency ||
          repeatStartDate !== baselineState.repeatStartDate ||
          repeatEndDate !== baselineState.repeatEndDate))
    );
  }, [
    baselineState,
    transDate,
    payeeId,
    categoryId,
    currencyMode,
    amountRsStr,
    amountUsdStr,
    note1,
    currentNote2Serialized,
    repeatEnabled,
    repeatFrequency,
    repeatStartDate,
    repeatEndDate,
  ]);

  const canSubmit = mode === 'duplicate' ? true : isFormDirty;

  const liveRepeatAmountPreview = useMemo(() => {
    const hasRs = amountRsStr.trim() !== '' && Number.isFinite(Number(amountRsStr));
    const hasUsd = amountUsdStr.trim() !== '' && Number.isFinite(Number(amountUsdStr));
    const parsedRs = hasRs ? Number(amountRsStr) : 0;
    const parsedUsd = hasUsd ? Number(amountUsdStr) : 0;
    const rate = effectiveRate && effectiveRate > 0 ? effectiveRate : 0;
    const rs = hasRs ? round2(parsedRs) : rate > 0 && hasUsd ? round2(parsedUsd * rate) : 0;
    const usd = hasUsd ? round2(parsedUsd) : rate > 0 && hasRs ? round2(parsedRs / rate) : 0;
    return { rs, usd };
  }, [amountRsStr, amountUsdStr, effectiveRate]);

  const liveRepeatExistingCheck = useMemo(() => {
    if (quickEditRecNo !== null || !repeatEnabled) {
      return {
        toleranceDays: repeatFrequency === 'weekly' ? 3 : 10,
        allMatches: [],
        dateRangeMatches: [],
        otherDateMatches: [],
        nonOverlappingDates: [],
      };
    }
    return findExistingRepeatMatches({
      transactions,
      payees,
      categories,
      targetPayeeId: payeeId,
      currencyMode,
      amountRs: liveRepeatAmountPreview.rs,
      amountUsd: liveRepeatAmountPreview.usd,
      scheduledDates: repeatDates,
      frequency: repeatFrequency,
      excludeRecNo: mode === 'edit' ? editingTransaction?.RecNo : undefined,
    });
  }, [
    mode,
    editingTransaction,
    quickEditRecNo,
    repeatEnabled,
    transactions,
    payees,
    categories,
    payeeId,
    currencyMode,
    liveRepeatAmountPreview,
    repeatDates,
    repeatFrequency,
  ]);

  const recentEditableTransactions = useMemo(() => {
    if (mode !== 'create') return [];
    const payeeNameMap = new Map(payees.map((p) => [p.PayeeID, p.PayeeName]));
    return [...transactions]
      .sort((a, b) => {
        if (a.TransDate !== b.TransDate) return b.TransDate.localeCompare(a.TransDate);
        return b.RecNo - a.RecNo;
      })
      .slice(0, 60)
      .map((tx) => ({
        tx,
        label: `#${tx.RecNo} · ${formatDateAlpha(tx.TransDate)} · ${payeeNameMap.get(tx.PayeeName) ?? `Payee #${tx.PayeeName}`} · ${formatPKRWhole(tx.Amount)} / ${formatUSDWhole(tx.AmountInDollar)}`,
      }));
  }, [mode, transactions, payees]);

  const editingPayeeObj =
    entityModal.entityType === 'payee' && entityModal.editingId
      ? payees.find((p) => p.PayeeID === entityModal.editingId) ?? null
      : null;

  const editingCategoryObj =
    entityModal.entityType === 'category' && entityModal.editingId
      ? categories.find((c) => c.CategoryID === entityModal.editingId) ?? null
      : null;

  const displayedRateValue =
    manualRateOverride !== null
      ? manualRateOverride
      : actualDayOrWeekRate.rate !== null
        ? String(actualDayOrWeekRate.rate)
        : '';

  const renderRowContent = (rowId: FormRowId) => {
    switch (rowId) {
      case 'core':
        return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            {layout.coreFields.map((fieldId) => {
              if (fieldId === 'date') {
                return (
                  <div key="date" className="md:col-span-3">
                    <label
                      htmlFor="quick-trans-date"
                      className="block text-xs font-bold tracking-wide text-teal-800"
                    >
                      Transaction Date
                    </label>
                    <AlphaDateInput
                      id="quick-trans-date"
                      value={transDate}
                      ariaLabel="Transaction Date"
                      onChange={(next) => {
                        handleDateChange(next);
                        if (/^\d{4}-\d{2}-\d{2}$/.test(next)) {
                          setRepeatStartDate(next);
                          if (repeatEndDate < next) {
                            setRepeatEndDate(
                              repeatFrequency === 'weekly'
                                ? addDaysISO(next, 28)
                                : addMonthsISO(next, 3)
                            );
                          }
                        }
                      }}
                      required
                    />
                  </div>
                );
              }

              if (fieldId === 'payee') {
                return (
                  <div key="payee" className="md:col-span-5">
                    <SearchableEntitySelect
                      label="Payee"
                      placeholder="Select a payee..."
                      options={payeeOptions}
                      selectedId={payeeId}
                      onChange={handlePayeeSelect}
                      searchLabelOnly={true}
                      addNewLabel="+ Add New Payee"
                      onAddNew={(prefill) =>
                        setEntityModal({
                          open: true,
                          entityType: 'payee',
                          modalMode: 'create',
                          initialName: prefill,
                        })
                      }
                      onEditSelected={(id) =>
                        setEntityModal({
                          open: true,
                          entityType: 'payee',
                          modalMode: 'edit',
                          editingId: id,
                        })
                      }
                    />
                  </div>
                );
              }

              return (
                <div key="category" className="md:col-span-4">
                  <SearchableEntitySelect
                    label="Category"
                    placeholder="Select a category..."
                    options={categoryOptions}
                    selectedId={categoryId}
                    onChange={setCategoryId}
                    addNewLabel="+ Add New Category"
                    onAddNew={(prefill) =>
                      setEntityModal({
                        open: true,
                        entityType: 'category',
                        modalMode: 'create',
                        initialName: prefill,
                      })
                    }
                    onEditSelected={(id) =>
                      setEntityModal({
                        open: true,
                        entityType: 'category',
                        modalMode: 'edit',
                        editingId: id,
                      })
                    }
                  />
                  {selectedPayeeTaggedCategories.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      <span className="text-[10px] font-medium text-slate-500">Tagged:</span>
                      {selectedPayeeTaggedCategories.map((cat) => {
                        const active = categoryId === cat.CategoryID;
                        return (
                          <button
                            key={`tagged-cat-${cat.CategoryID}`}
                            type="button"
                            onClick={() => setCategoryId(cat.CategoryID)}
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                              active
                                ? 'border-teal-700 bg-teal-700 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-500 hover:text-teal-800'
                            }`}
                          >
                            {cat.CategoryName}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );

      case 'currency_all':
        return (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div
              className={`flex flex-col gap-3 lg:flex-row lg:items-end ${
                mode === 'create' ? 'lg:flex-nowrap' : 'lg:flex-wrap'
              }`}
            >
              {layout.currencyRowFields.map((fieldId) => {
                if (fieldId === 'toggle') {
                  return (
                    <div key="toggle" className="shrink-0">
                      <span className="block text-xs font-bold tracking-wide text-teal-800">
                        Currency
                      </span>
                      <fieldset className="mt-1.5 flex items-center gap-2">
                        <legend className="sr-only">Entry Currency Mode</legend>
                        <label
                          aria-label="Enter in Rupees (Rs)"
                          className={`flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                            currencyMode === 'Rs'
                              ? 'border-teal-700 bg-white text-teal-900 shadow-xs'
                              : 'border-slate-200 bg-white/60 text-slate-600 hover:bg-white'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`currency-mode-${mode}`}
                            value="Rs"
                            checked={currencyMode === 'Rs'}
                            onChange={() => handleCurrencyModeChange('Rs')}
                            className="h-4 w-4 accent-teal-700"
                          />
                          <span>Rs</span>
                        </label>

                        <label
                          aria-label="Enter in Dollars ($)"
                          className={`flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                            currencyMode === '$'
                              ? 'border-teal-700 bg-white text-teal-900 shadow-xs'
                              : 'border-slate-200 bg-white/60 text-slate-600 hover:bg-white'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`currency-mode-${mode}`}
                            value="$"
                            checked={currencyMode === '$'}
                            onChange={() => handleCurrencyModeChange('$')}
                            className="h-4 w-4 accent-teal-700"
                          />
                          <span>$</span>
                        </label>
                      </fieldset>
                    </div>
                  );
                }

                if (fieldId === 'rate') {
                  return (
                    <div key="rate" className="shrink-0">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold tracking-wide text-teal-800">Rate (1 USD)</span>
                        {manualRateOverride !== null ? (
                          actualDayOrWeekRate.rate !== null ? (
                            <button
                              type="button"
                              onClick={handleResetRate}
                              className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Reset ({formatRate(actualDayOrWeekRate.rate)})</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500">Manual</span>
                          )
                        ) : fetchingOnlineRate ? (
                          <span className="text-[11px] text-slate-500">Looking up...</span>
                        ) : actualDayOrWeekRate.source === 'local' ? (
                          <span className="text-[11px] text-slate-500">
                            {actualDayOrWeekRate.matchType === 'exact_day'
                              ? formatDateAlpha(actualDayOrWeekRate.matchedDate)
                              : `Wk ${formatDateAlpha(actualDayOrWeekRate.matchedDate)}`}
                          </span>
                        ) : actualDayOrWeekRate.source === 'market' ? (
                          <span className="text-[11px] text-teal-700">
                            {actualDayOrWeekRate.matchType === 'exact_day'
                              ? `Forex.pk ${formatDateAlpha(actualDayOrWeekRate.matchedDate)}`
                              : `Wk ${formatDateAlpha(actualDayOrWeekRate.matchedDate)}`}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-amber-700">No rate</span>
                        )}
                      </div>
                      <div className="relative mt-1.5">
                        <input
                          type="number"
                          step="0.1"
                          min="0.1"
                          placeholder="—"
                          aria-label="Exchange rate in Rupees per 1 USD (up to 1 decimal)"
                          value={displayedRateValue}
                          onChange={(e) => handleRateOverrideChange(e.target.value)}
                          className="min-h-[40px] w-32 rounded-lg border border-slate-200 bg-white pl-3 pr-8 py-2 font-mono text-[15px] font-medium text-slate-950 tabular-nums focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                        />
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-500">
                          Rs
                        </span>
                      </div>
                    </div>
                  );
                }

                if (fieldId === 'rs') {
                  return (
                    <div key="rs" className="min-w-[160px] flex-1">
                      <label className="flex items-center justify-between gap-2 text-xs font-bold tracking-wide text-teal-800 whitespace-nowrap">
                        <span>Amount in Rupees (Rs)</span>
                        <span className="text-[11px] font-normal text-slate-500">
                          {currencyMode === 'Rs' ? 'Primary' : 'Auto'}
                        </span>
                      </label>
                      <div className="relative mt-1.5">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-medium text-slate-400">
                          Rs
                        </span>
                        <input
                          type="number"
                          step="any"
                          value={amountRsStr}
                          onChange={(e) => handleAmountRsChange(e.target.value)}
                          placeholder="0"
                          className={`min-h-[40px] w-full rounded-lg border py-2 pl-9 pr-3 font-mono text-[15px] tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700 ${
                            currencyMode === 'Rs'
                              ? 'border-teal-600/60 bg-white font-semibold text-slate-950'
                              : 'border-slate-200 bg-white/80 font-medium text-slate-800'
                          }`}
                        />
                      </div>
                    </div>
                  );
                }

                if (fieldId === 'usd') {
                  return (
                    <div key="usd" className="min-w-[160px] flex-1">
                      <label className="flex items-center justify-between gap-2 text-xs font-bold tracking-wide text-teal-800 whitespace-nowrap">
                        <span>Amount in Dollars ($)</span>
                        <span className="text-[11px] font-normal text-slate-500">
                          {currencyMode === '$' ? 'Primary' : 'Auto'}
                        </span>
                      </label>
                      <div className="relative mt-1.5">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-medium text-slate-400">
                          $
                        </span>
                        <input
                          type="number"
                          step="any"
                          value={amountUsdStr}
                          onChange={(e) => handleAmountUsdChange(e.target.value)}
                          placeholder="0"
                          className={`min-h-[40px] w-full rounded-lg border py-2 pl-7 pr-3 font-mono text-[15px] tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700 ${
                            currencyMode === '$'
                              ? 'border-teal-600/60 bg-white font-semibold text-slate-950'
                              : 'border-slate-200 bg-white/80 font-medium text-slate-800'
                          }`}
                        />
                      </div>
                    </div>
                  );
                }

                return null;
              })}
            </div>
          </div>
        );

      case 'notes':
        return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            {layout.noteFields.map((fieldId) => {
              if (fieldId === 'note1') {
                const formattedDuration = `${Math.floor(recordingSeconds / 60)}:${String(
                  recordingSeconds % 60
                ).padStart(2, '0')}`;
                return (
                  <div key="note1" className="md:col-span-4">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold tracking-wide text-teal-800">
                        Note 1
                      </label>
                      {recordingAudio ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 tabular-nums">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />
                          <span>Recording {formattedDuration}</span>
                        </span>
                      ) : transcribingAudio ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>Transcribing audio...</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={note1}
                        onChange={(e) => setNote1(e.target.value)}
                        placeholder="Primary description or dictate with mic"
                        className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[15px] font-medium text-slate-950 placeholder:text-sm placeholder:font-normal placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                      />
                      <button
                        type="button"
                        onClick={handleToggleRecordNote1}
                        disabled={transcribingAudio}
                        title={
                          recordingAudio
                            ? 'Stop recording and transcribe into Note 1'
                            : 'Record audio and transcribe into Note 1'
                        }
                        aria-label={
                          recordingAudio
                            ? 'Stop recording and transcribe'
                            : 'Record voice note for Note 1'
                        }
                        className={`inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-50 ${
                          recordingAudio
                            ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-700 hover:bg-teal-50 hover:text-teal-800'
                        }`}
                      >
                        {transcribingAudio ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : recordingAudio ? (
                          <Square className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Mic className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => audioFileInputRef.current?.click()}
                        disabled={recordingAudio || transcribingAudio}
                        title="Upload an audio file to transcribe into Note 1"
                        aria-label="Upload audio file for Note 1"
                        className="inline-flex h-[40px] w-[36px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <FileAudio className="h-4 w-4" />
                      </button>
                      <input
                        ref={audioFileInputRef}
                        type="file"
                        accept="audio/*"
                        onChange={handleAudioFileSelected}
                        className="hidden"
                      />
                    </div>
                    {audioError && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-medium text-red-600">
                        <span>{audioError}</span>
                        {audioEmbedBlocked && typeof window !== 'undefined' && (
                          <a
                            href={window.location.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-teal-700/30 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-900 transition-colors hover:bg-teal-100"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Open in new tab</span>
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              if (fieldId === 'note2') {
                return (
                  <div
                    key="note2"
                    className="md:col-span-4"
                    onPaste={handleNote2Paste}
                    onDragEnter={(e) => {
                      if (!e.dataTransfer?.types?.includes('Files')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      note2DragDepthRef.current += 1;
                      setNote2DragActive(true);
                    }}
                    onDragOver={(e) => {
                      if (!e.dataTransfer?.types?.includes('Files')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'copy';
                      if (!note2DragActive) setNote2DragActive(true);
                    }}
                    onDragLeave={(e) => {
                      if (!e.dataTransfer?.types?.includes('Files')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      note2DragDepthRef.current = Math.max(0, note2DragDepthRef.current - 1);
                      if (note2DragDepthRef.current === 0) {
                        setNote2DragActive(false);
                      }
                    }}
                    onDrop={(e) => {
                      if (!e.dataTransfer?.files?.length) return;
                      e.preventDefault();
                      e.stopPropagation();
                      note2DragDepthRef.current = 0;
                      setNote2DragActive(false);
                      void handleAttachNote2Files(e.dataTransfer.files);
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold tracking-wide text-teal-800">
                        Note 2
                      </label>
                      {note2Images.length > 0 && (
                        <span className="text-[11px] font-medium text-teal-700 tabular-nums">
                          {note2Images.length}/{MAX_NOTE2_IMAGES} image
                          {note2Images.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={note2Text}
                      onChange={(e) => setNote2Text(e.target.value)}
                      placeholder="Reference, tag, or paste (Ctrl+V) / drag images"
                      className="mt-1.5 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[15px] font-medium text-slate-950 placeholder:text-sm placeholder:font-normal placeholder:text-slate-400 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                    />
                    <div
                      onClick={() => note2FileInputRef.current?.click()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          note2FileInputRef.current?.click();
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      aria-label="Drop images, paste from clipboard, or click to browse for Note 2"
                      className={`mt-1.5 cursor-pointer rounded-lg border border-dashed px-2.5 py-2 transition-colors focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700 ${
                        note2DragActive
                          ? 'border-teal-600 bg-teal-50 text-teal-900'
                          : 'border-slate-300 bg-slate-50/70 text-slate-500 hover:border-slate-400 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {note2Processing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700" />
                          ) : (
                            <ImagePlus className="h-3.5 w-3.5 text-slate-500" />
                          )}
                          <span>
                            {note2DragActive
                              ? 'Drop images to attach to Note 2'
                              : note2Processing
                                ? 'Compressing images...'
                                : 'Drag & drop, paste (Ctrl+V), or browse images'}
                          </span>
                        </span>
                        <span className="text-[10px] text-slate-400">Multi</span>
                      </div>
                      <input
                        ref={note2FileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        multiple
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const files = e.target.files;
                          if (files && files.length > 0) {
                            void handleAttachNote2Files(files);
                          }
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </div>

                    {note2Images.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {note2Images.map((img, imgIdx) => (
                          <div
                            key={img.id}
                            className="group relative h-12 w-12 overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                          >
                            <button
                              type="button"
                              onClick={() => setLightboxIndex(imgIdx)}
                              title={`Preview ${img.name}`}
                              className="h-full w-full focus:outline-none"
                            >
                              <img
                                src={img.dataUrl}
                                alt={img.name}
                                className="h-full w-full object-cover"
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveNote2Image(img.id)}
                              title={`Remove ${img.name}`}
                              aria-label={`Remove ${img.name}`}
                              className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-900/75 text-white opacity-90 transition-opacity hover:bg-red-600 group-hover:opacity-100"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {note2Error && (
                      <p className="mt-1 text-[11px] font-medium text-amber-700">{note2Error}</p>
                    )}
                  </div>
                );
              }

              return (
                <div key="submit" className="flex flex-col justify-end md:col-span-4">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {onCancel && (
                      <button
                        type="button"
                        onClick={onCancel}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <X className="h-4 w-4" />
                        <span>Cancel</span>
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={!canSubmit}
                      title={
                        !canSubmit
                          ? 'Update the record first to enable Save'
                          : undefined
                      }
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 sm:w-auto whitespace-nowrap shrink-0"
                    >
                      <Save className="h-4 w-4" />
                      <span>
                        {repeatEnabled && repeatDates.length > 0 && quickEditRecNo === null
                          ? `Save ${repeatDates.length} Transactions`
                          : mode === 'edit'
                            ? 'Update Entry'
                            : mode === 'duplicate'
                              ? 'Save Duplicated Record'
                              : 'Save'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        );
    }
  };

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Status Banner & Action Controls */}
        {(formError ||
          saveConfirmation ||
          quickEditRecNo !== null ||
          mode === 'create' ||
          mode === 'edit' ||
          mode === 'duplicate' ||
          onBulkSubmit ||
          onDuplicateRequest) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div className="flex min-h-[32px] flex-1 flex-wrap items-center gap-2">
              {mode === 'create' && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleNewTransactionReset}
                    title="Clear fields and start a new transaction"
                    className="inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-600 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleStartQuickEdit()}
                    disabled={transactions.length === 0}
                    title={
                      transactions.length === 0
                        ? 'No saved records available to edit'
                        : quickEditRecNo !== null
                          ? `Editing Record #${quickEditRecNo}`
                          : 'Edit a saved record'
                    }
                    className={`inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold text-white transition-colors focus-visible:outline-2 focus-visible:outline-red-600 whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-40 ${
                      quickEditRecNo !== null
                        ? 'bg-red-700 ring-2 ring-red-300 hover:bg-red-800'
                        : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
              )}

              {formError ? (
                <p className="text-xs font-medium text-red-600">{formError}</p>
              ) : saveConfirmation ? (
                <div
                  role="status"
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{saveConfirmation}</span>
                  <button
                    type="button"
                    onClick={() => setSaveConfirmation('')}
                    className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
                    aria-label="Dismiss save confirmation"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : mode === 'edit' ? (
                <p className="text-xs text-slate-500">
                  Update any field below to enable saving changes.
                </p>
              ) : mode === 'duplicate' ? (
                <p className="text-xs text-slate-500">
                  Edit the duplicated details below and save as a new transaction.
                </p>
              ) : null}

              {mode === 'create' && quickEditRecNo !== null && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-xs">
                  <span className="font-semibold text-amber-900 whitespace-nowrap">
                    Editing Record #{quickEditRecNo}
                  </span>
                  <select
                    aria-label="Choose record to edit"
                    value={String(quickEditRecNo)}
                    onChange={(e) => handleStartQuickEdit(Number(e.target.value))}
                    className="max-w-[280px] rounded border border-amber-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-800 focus:border-teal-700 focus:outline-none"
                  >
                    {recentEditableTransactions.map((item) => (
                      <option key={item.tx.RecNo} value={String(item.tx.RecNo)}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleNewTransactionReset}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    <X className="h-3 w-3" />
                    <span>Exit Edit</span>
                  </button>
                </div>
              )}
            </div>

            {(onDuplicateRequest || (onBulkSubmit && quickEditRecNo === null)) && (
              <div className="flex flex-wrap items-center gap-2">
                {onDuplicateRequest && (
                  <button
                    type="button"
                    onClick={handleOpenDuplicate}
                    title="Copy or duplicate a record into a pop-up window to edit and save"
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5 text-teal-700" />
                    <span>Copy / Duplicate</span>
                  </button>
                )}

                {onBulkSubmit && quickEditRecNo === null && (
                  <button
                    type="button"
                    onClick={() => {
                      setRepeatEnabled((prev) => {
                        const next = !prev;
                        if (next) {
                          const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(transDate)
                            ? transDate
                            : getTodayISO();
                          setRepeatStartDate(baseDate);
                          setRepeatEndDate(
                            repeatFrequency === 'weekly'
                              ? addDaysISO(baseDate, 28)
                              : addMonthsISO(baseDate, 3)
                          );
                        }
                        return next;
                      });
                    }}
                    aria-pressed={repeatEnabled}
                    className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      repeatEnabled
                        ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    <span>{repeatEnabled ? 'Repeat Schedule On' : 'Repeat Weekly / Monthly'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Recurring Weekly / Monthly Schedule Panel */}
        {quickEditRecNo === null && repeatEnabled && onBulkSubmit && (
          <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <span className="block text-xs font-bold tracking-wide text-teal-800">
                  Repeat Frequency
                </span>
                <div className="mt-1.5 inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  {(
                    [
                      { id: 'weekly', label: 'Every Week' },
                      { id: 'monthly', label: 'Every Month' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setRepeatFrequency(opt.id);
                        const base = /^\d{4}-\d{2}-\d{2}$/.test(repeatStartDate)
                          ? repeatStartDate
                          : transDate;
                        setRepeatEndDate(
                          opt.id === 'weekly' ? addDaysISO(base, 28) : addMonthsISO(base, 3)
                        );
                      }}
                      className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                        repeatFrequency === opt.id
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="quick-repeat-start"
                    className="block text-xs font-bold tracking-wide text-teal-800"
                  >
                    From Date
                  </label>
                  <AlphaDateInput
                    id="quick-repeat-start"
                    value={repeatStartDate}
                    ariaLabel="From Date"
                    onChange={setRepeatStartDate}
                    className="mt-1.5 min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                    textClassName="font-mono text-sm font-medium text-slate-950 tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="quick-repeat-end"
                    className="block text-xs font-bold tracking-wide text-teal-800"
                  >
                    To Date (End of Period)
                  </label>
                  <AlphaDateInput
                    id="quick-repeat-end"
                    value={repeatEndDate}
                    min={repeatStartDate}
                    ariaLabel="To Date"
                    onChange={setRepeatEndDate}
                    className="mt-1.5 min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                    textClassName="font-mono text-sm font-medium text-slate-950 tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-col items-start gap-1 lg:items-end">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-900">
                  <CalendarClock className="h-3.5 w-3.5 text-teal-700" />
                  <span>
                    {repeatDates.length > 0
                      ? `Creates ${repeatDates.length} record${repeatDates.length === 1 ? '' : 's'}`
                      : 'Invalid date range'}
                  </span>
                </span>
                {repeatDates.length > 0 && (
                  <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                    {formatDateAlpha(repeatDates[0])} → {formatDateAlpha(repeatDates[repeatDates.length - 1])}
                  </span>
                )}
              </div>
            </div>

            {liveRepeatExistingCheck.allMatches.length > 0 && (
              <RepeatExistingAlertBanner
                payeeName={
                  payees.find((p) => p.PayeeID === payeeId)?.PayeeName ?? `Payee #${payeeId}`
                }
                amountRs={liveRepeatAmountPreview.rs}
                amountUsd={liveRepeatAmountPreview.usd}
                checkResult={liveRepeatExistingCheck}
              />
            )}
          </div>
        )}

        {/* Form Rows */}
        <div className="space-y-4">
          {layout.rows.map((rowId) => (
            <div key={rowId}>{renderRowContent(rowId)}</div>
          ))}
        </div>
      </form>

      <EntityQuickModal
        open={entityModal.open}
        entityType={entityModal.entityType}
        mode={entityModal.modalMode}
        initialName={entityModal.initialName}
        editingPayee={editingPayeeObj}
        editingCategory={editingCategoryObj}
        categories={categories}
        onClose={() => setEntityModal((prev) => ({ ...prev, open: false }))}
        onSavePayee={(input, existingId) => {
          if (existingId) {
            onUpdatePayee(existingId, input);
          } else {
            const newId = onCreatePayee(input);
            setPayeeId(newId);
            if (mode === 'create') {
              recordLastUsedPayee(newId);
              const nextCatId = resolveMostRelevantCategoryForPayee(newId, input);
              if (nextCatId > 0) {
                setCategoryId(nextCatId);
              } else if (input.PayeeCategory > 0) {
                setCategoryId(input.PayeeCategory);
              }
            } else if (input.PayeeCategory > 0) {
              setCategoryId(input.PayeeCategory);
            }
          }
        }}
        onSaveCategory={(input, existingId) => {
          if (existingId) {
            onUpdateCategory(existingId, input);
          } else {
            const newId = onCreateCategory(input);
            setCategoryId(newId);
          }
        }}
      />

      {lightboxIndex !== null && (
        <Note2ImageLightbox
          images={note2Images}
          activeIndex={lightboxIndex}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}

      {pendingRepeatConfirm && (
        <RepeatExistingAlertModal
          open={Boolean(pendingRepeatConfirm)}
          payeeName={
            payees.find((p) => p.PayeeID === pendingRepeatConfirm.baseInput.PayeeName)
              ?.PayeeName ?? `Payee #${pendingRepeatConfirm.baseInput.PayeeName}`
          }
          amountRs={pendingRepeatConfirm.baseInput.Amount}
          amountUsd={pendingRepeatConfirm.baseInput.AmountInDollar}
          plannedCount={pendingRepeatConfirm.repeatDates.length}
          checkResult={pendingRepeatConfirm.checkResult}
          submitting={submittingRepeatConfirm}
          onCreateAllAnyway={async () => {
            if (!onBulkSubmit || submittingRepeatConfirm) return;
            setSubmittingRepeatConfirm(true);
            try {
              const inputs = buildRecurringTransactionInputs(
                pendingRepeatConfirm.baseInput,
                pendingRepeatConfirm.repeatDates,
                exchangeRates,
                onlineRates,
                pendingRepeatConfirm.rateOverride
              );
              await onBulkSubmit(inputs);
              recordLastUsedDate(transDate);
              recordLastUsedCurrency(currencyMode);
              recordLastUsedPayee(payeeId);
              const savedPayeeName =
                payees.find((p) => p.PayeeID === payeeId)?.PayeeName ?? `Payee #${payeeId}`;
              setSaveConfirmation(
                `${inputs.length} recurring record${inputs.length === 1 ? '' : 's'} (${savedPayeeName}) created and uploaded to SQLite database.`
              );
              setPendingRepeatConfirm(null);
              setRepeatEnabled(false);
              setAmountRsStr('');
              setAmountUsdStr('');
              setNote1('');
              setNote2Text('');
              setNote2Images([]);
              setNote2Error('');
              setAudioError('');
              setBaselineState({
                transDate,
                payeeId,
                categoryId,
                currencyMode,
                amountRsStr: '',
                amountUsdStr: '',
                note1: '',
                note2Serialized: '',
                repeatEnabled: false,
                repeatFrequency,
                repeatStartDate,
                repeatEndDate,
              });
            } finally {
              setSubmittingRepeatConfirm(false);
            }
          }}
          onSkipOverlapsAndCreate={async () => {
            if (!onBulkSubmit || submittingRepeatConfirm) return;
            const nonOverlapping = pendingRepeatConfirm.checkResult.nonOverlappingDates;
            if (nonOverlapping.length === 0) return;
            setSubmittingRepeatConfirm(true);
            try {
              const inputs = buildRecurringTransactionInputs(
                pendingRepeatConfirm.baseInput,
                nonOverlapping,
                exchangeRates,
                onlineRates,
                pendingRepeatConfirm.rateOverride
              );
              await onBulkSubmit(inputs);
              recordLastUsedDate(transDate);
              recordLastUsedCurrency(currencyMode);
              recordLastUsedPayee(payeeId);
              const savedPayeeName =
                payees.find((p) => p.PayeeID === payeeId)?.PayeeName ?? `Payee #${payeeId}`;
              setSaveConfirmation(
                `${inputs.length} recurring record${inputs.length === 1 ? '' : 's'} (${savedPayeeName}) created and uploaded to SQLite database.`
              );
              setPendingRepeatConfirm(null);
              setRepeatEnabled(false);
              setAmountRsStr('');
              setAmountUsdStr('');
              setNote1('');
              setNote2Text('');
              setNote2Images([]);
              setNote2Error('');
              setAudioError('');
              setBaselineState({
                transDate,
                payeeId,
                categoryId,
                currencyMode,
                amountRsStr: '',
                amountUsdStr: '',
                note1: '',
                note2Serialized: '',
                repeatEnabled: false,
                repeatFrequency,
                repeatStartDate,
                repeatEndDate,
              });
            } finally {
              setSubmittingRepeatConfirm(false);
            }
          }}
          onCancel={() => {
            if (!submittingRepeatConfirm) setPendingRepeatConfirm(null);
          }}
        />
      )}
    </>
  );
}
