import type {
  AssignedFlowType,
  CategoryFlowType,
  CategoryRow,
  DatePreset,
  DisplayCurrency,
  EnrichedTransaction,
  ExchangeRateRow,
  PayeeRow,
  TransactionRow,
} from '../types/ledger';
import { getNote2PlainTextSummary } from './note2Media';
import { downloadCsv } from './csvExport';

/**
 * Safely parses numeric values from SQLite cells, treating #REF!, NaN,
 * empty strings, and null/undefined as 0.
 */
export function safeNumeric(val: unknown): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  const str = String(val).trim();
  if (!str || str.toUpperCase().includes('#REF!') || str.toUpperCase() === 'NULL' || str === 'NaN') {
    return 0;
  }
  const cleaned = str.replace(/,/g, '').replace(/^[$₹]/, '').replace(/^Rs\.?/i, '').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Normalizes MM/DD/YYYY, M/D/YYYY, YYYY/MM/DD, or YYYY-MM-DD strings
 * into strict YYYY-MM-DD format.
 */
export function normalizeDateToISO(input: unknown): string {
  if (input === null || input === undefined) return getTodayISO();
  const raw = String(input).trim();
  if (!raw || raw.toUpperCase().includes('#REF!')) return getTodayISO();

  // Strip time suffix if present (e.g. "2025-04-10T00:00:00" or "2025-04-10 12:00:00")
  const datePart = raw.split(/[T\s]/)[0].trim();

  // Already YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(datePart);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const mm = m.padStart(2, '0');
    const dd = d.padStart(2, '0');
    return `${y}-${mm}-${dd}`;
  }

  // MM/DD/YYYY or MM-DD-YYYY
  const usMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(datePart);
  if (usMatch) {
    const [, m, d, y] = usMatch;
    const mm = m.padStart(2, '0');
    const dd = d.padStart(2, '0');
    return `${y}-${mm}-${dd}`;
  }

  // D-MMM-YY or DD-MMM-YYYY (e.g. 12-May-25, 6-Jun-2025)
  const alphaMatch = /^(\d{1,2})[-/\s]([A-Za-z]{3,9})[-/\s](\d{2}|\d{4})$/.exec(datePart);
  if (alphaMatch) {
    const [, dRaw, monRaw, yRaw] = alphaMatch;
    const monthLookup: Record<string, string> = {
      jan: '01',
      feb: '02',
      mar: '03',
      apr: '04',
      may: '05',
      jun: '06',
      jul: '07',
      aug: '08',
      sep: '09',
      oct: '10',
      nov: '11',
      dec: '12',
    };
    const mm = monthLookup[monRaw.slice(0, 3).toLowerCase()];
    const dayNum = Number(dRaw);
    if (mm && Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31) {
      const yyyy =
        yRaw.length === 2 ? (Number(yRaw) <= 79 ? `20${yRaw}` : `19${yRaw}`) : yRaw;
      return `${yyyy}-${mm}-${String(dayNum).padStart(2, '0')}`;
    }
  }

  // Fallback Date parse
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return getTodayISO();
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export const MONTH_NAMES_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/**
 * Formats a YYYY-MM-DD (or parseable) date with an alphabetical month name,
 * e.g. "Nov 29, 2026" (short) or "November 29, 2026" (long).
 */
export function formatDateAlpha(
  input: string | null | undefined,
  style: 'short' | 'long' = 'short'
): string {
  if (!input) return '—';
  const raw = String(input).trim();
  if (!raw || raw === '—') return '—';

  const datePart = raw.split(/[T\s]/)[0].trim();
  let y = '';
  let mNum = 0;
  let dNum = 0;

  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(datePart);
  if (isoMatch) {
    y = isoMatch[1];
    mNum = Number(isoMatch[2]);
    dNum = Number(isoMatch[3]);
  } else {
    const usMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(datePart);
    if (usMatch) {
      mNum = Number(usMatch[1]);
      dNum = Number(usMatch[2]);
      y = usMatch[3];
    }
  }

  if (!y || mNum < 1 || mNum > 12 || dNum < 1 || dNum > 31) {
    return raw;
  }

  const monthName =
    style === 'long' ? MONTH_NAMES_LONG[mNum - 1] : MONTH_NAMES_SHORT[mNum - 1];
  const dd = String(dNum).padStart(2, '0');
  return `${monthName} ${dd}, ${y}`;
}

export function formatMonthAlpha(ym: string, style: 'short' | 'long' = 'short'): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  if (!match) return ym;
  const year = match[1];
  const idx = Math.max(0, Math.min(11, Number(match[2]) - 1));
  const name = style === 'long' ? MONTH_NAMES_LONG[idx] : MONTH_NAMES_SHORT[idx];
  return `${name} ${year}`;
}

export function getDatePresetRange(preset: DatePreset): { start: string; end: string } | null {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed

  const pad = (n: number) => String(n).padStart(2, '0');
  const format = (y: number, mZero: number, day: number) => `${y}-${pad(mZero + 1)}-${pad(day)}`;

  switch (preset) {
    case 'this_month': {
      const lastDay = new Date(year, month + 1, 0).getDate();
      return {
        start: format(year, month, 1),
        end: format(year, month, lastDay),
      };
    }
    case 'last_month': {
      const prev = new Date(year, month - 1, 1);
      const py = prev.getFullYear();
      const pm = prev.getMonth();
      const lastDay = new Date(py, pm + 1, 0).getDate();
      return {
        start: format(py, pm, 1),
        end: format(py, pm, lastDay),
      };
    }
    case 'year_2025':
      return { start: '2025-01-01', end: '2025-12-31' };
    case 'year_2026':
      return { start: '2026-01-01', end: '2026-12-31' };
    case 'all_time':
    case 'month_year':
    case 'custom':
    default:
      return null;
  }
}

export function formatUSD(amount: number): string {
  const rounded = Math.round(Math.abs(amount));
  const formatted = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(rounded);
  return amount < 0 ? `-${formatted}` : formatted;
}

export function formatPKR(amount: number): string {
  const rounded = Math.round(Math.abs(amount));
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(rounded);
  return amount < 0 ? `-Rs ${formatted}` : `Rs ${formatted}`;
}

export function formatUSDWhole(amount: number): string {
  return formatUSD(amount);
}

export function formatPKRWhole(amount: number): string {
  return formatPKR(amount);
}

export function formatBothCurrenciesWhole(
  pkrAmount: number,
  usdAmount: number,
  primaryCurrency: DisplayCurrency = 'PKR'
): string {
  return primaryCurrency === 'USD'
    ? `${formatUSDWhole(usdAmount)} / ${formatPKRWhole(pkrAmount)}`
    : `${formatPKRWhole(pkrAmount)} / ${formatUSDWhole(usdAmount)}`;
}

export function formatDisplayCurrency(amount: number, currency: DisplayCurrency): string {
  return currency === 'PKR' ? formatPKRWhole(amount) : formatUSDWhole(amount);
}

export function formatCompactCurrency(amount: number, currency: DisplayCurrency): string {
  const abs = Math.round(Math.abs(amount));
  const sign = amount < 0 ? '-' : '';
  const prefix = currency === 'PKR' ? 'Rs ' : '$';
  if (abs >= 1_000_000) {
    return `${sign}${prefix}${Math.round(abs / 1_000_000)}M`;
  }
  if (abs >= 10_000) {
    return `${sign}${prefix}${Math.round(abs / 1_000)}k`;
  }
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(abs);
  return `${sign}${prefix}${formatted}`;
}

export function formatRate(rate: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(round1(rate));
}

export function round1(n: number): number {
  return Math.round((n + Number.EPSILON) * 10) / 10;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function parseIsoDateUtcMs(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo, d);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Finds the actual exchange rate on the exact transaction day or within that week (±7 days).
 * Never returns a hardcoded default fallback rate. Rounds rate up to 1 decimal place.
 */
export function lookupActualRateForDayOrWeek(
  rates: ExchangeRateRow[],
  transDate: string
): {
  rupeesPerDollar: number | null;
  matchedRate: ExchangeRateRow | null;
  matchType: 'exact_day' | 'same_week' | 'none';
  dayDiff: number | null;
} {
  if (!rates.length || !/^\d{4}-\d{2}-\d{2}$/.test(transDate)) {
    return { rupeesPerDollar: null, matchedRate: null, matchType: 'none', dayDiff: null };
  }

  const targetMs = parseIsoDateUtcMs(transDate);
  if (targetMs === null) {
    return { rupeesPerDollar: null, matchedRate: null, matchType: 'none', dayDiff: null };
  }

  const MS_PER_DAY = 86_400_000;
  let bestRate: ExchangeRateRow | null = null;
  let bestAbsDays = Infinity;
  let bestSignedDays = 0;

  for (const r of rates) {
    const dollarUnit = safeNumeric(r.Dollar) || 1;
    const rupeesVal = safeNumeric(r.Rupees);
    if (rupeesVal <= 0) continue;

    const rMs = parseIsoDateUtcMs(normalizeDateToISO(r.ExhDate));
    if (rMs === null) continue;

    const signedDays = Math.round((rMs - targetMs) / MS_PER_DAY);
    const absDays = Math.abs(signedDays);
    if (absDays > 7) continue;

    // Prefer smaller distance; on ties, prefer on-or-before (signedDays <= 0), then newer RecNo
    const isBetter =
      absDays < bestAbsDays ||
      (absDays === bestAbsDays && signedDays <= 0 && bestSignedDays > 0) ||
      (absDays === bestAbsDays &&
        (signedDays <= 0) === (bestSignedDays <= 0) &&
        bestRate !== null &&
        r.RecNo > bestRate.RecNo);

    if (isBetter) {
      bestRate = r;
      bestAbsDays = absDays;
      bestSignedDays = signedDays;
    }
  }

  if (!bestRate) {
    return { rupeesPerDollar: null, matchedRate: null, matchType: 'none', dayDiff: null };
  }

  const dollarUnit = safeNumeric(bestRate.Dollar) || 1;
  const rupeesVal = safeNumeric(bestRate.Rupees);
  const roundedRate = round1(rupeesVal / dollarUnit);

  return {
    rupeesPerDollar: roundedRate > 0 ? roundedRate : null,
    matchedRate: bestRate,
    matchType: bestAbsDays === 0 ? 'exact_day' : 'same_week',
    dayDiff: bestSignedDays,
  };
}

/**
 * Finds the actual rate on that day/week first, or closest historical rate on or before transDate.
 * Never returns a hardcoded fallback rate if tblRsDollarExchange is empty.
 */
export function lookupExchangeRateForDate(
  rates: ExchangeRateRow[],
  transDate: string
): { rupeesPerDollar: number; matchedRate: ExchangeRateRow | null; isFallbackLatest: boolean } {
  if (!rates.length) {
    return { rupeesPerDollar: 0, matchedRate: null, isFallbackLatest: true };
  }

  const weekMatch = lookupActualRateForDayOrWeek(rates, transDate);
  if (weekMatch.rupeesPerDollar !== null && weekMatch.matchedRate) {
    return {
      rupeesPerDollar: weekMatch.rupeesPerDollar,
      matchedRate: weekMatch.matchedRate,
      isFallbackLatest: false,
    };
  }

  const normalizedTarget = normalizeDateToISO(transDate);
  const sortedDesc = [...rates].sort((a, b) => {
    if (a.ExhDate !== b.ExhDate) return b.ExhDate.localeCompare(a.ExhDate);
    return b.RecNo - a.RecNo;
  });

  const onOrBefore = sortedDesc.find((r) => r.ExhDate <= normalizedTarget);
  const chosen = onOrBefore ?? sortedDesc[0];
  const dollarUnit = safeNumeric(chosen.Dollar) || 1;
  const rupeesVal = safeNumeric(chosen.Rupees);
  const rupeesPerDollar = rupeesVal > 0 ? round1(rupeesVal / dollarUnit) : 0;

  return {
    rupeesPerDollar,
    matchedRate: chosen,
    isFallbackLatest: !onOrBefore,
  };
}

export const ASSIGNED_FLOW_TYPES: AssignedFlowType[] = ['income', 'expense', 'investment', 'loan'];

export const FLOW_TYPE_LABELS: Record<CategoryFlowType, string> = {
  income: 'Income',
  expense: 'Expense',
  investment: 'Investment / Asset',
  loan: 'Loan / Transfer',
  unassigned: 'Unassigned',
};

export function getFlowTypeLabel(flowType: CategoryFlowType): string {
  return FLOW_TYPE_LABELS[flowType] ?? 'Unassigned';
}

export function normalizeCategoryFlowType(val: unknown): AssignedFlowType | null {
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'income') return 'income';
  if (s === 'expense') return 'expense';
  if (s === 'investment' || s === 'investment / asset' || s === 'investments' || s === 'asset') {
    return 'investment';
  }
  if (s === 'loan' || s === 'loan / transfer' || s === 'loans' || s === 'transfer') {
    return 'loan';
  }
  return null;
}

/**
 * Resolves explicit flow type from stored FlowType or exact canonical category label
 * (e.g. legacy DBs whose CategoryName/SubCategory1 is literally "Income" or "Investment").
 * Does NOT perform substring keyword guessing — any other unmapped category returns 'unassigned'.
 */
export function resolveExplicitOrCanonicalFlowType(
  rawFlowType: unknown,
  category?: Pick<CategoryRow, 'CategoryName' | 'SubCategory1'>
): CategoryFlowType {
  const explicit = normalizeCategoryFlowType(rawFlowType);
  if (explicit) return explicit;

  const exactSub1 = normalizeCategoryFlowType(category?.SubCategory1);
  if (exactSub1) return exactSub1;

  const exactCat = normalizeCategoryFlowType(category?.CategoryName);
  if (exactCat) return exactCat;

  return 'unassigned';
}

export function classifyTransaction(
  _tx: TransactionRow,
  category?: CategoryRow
): { flowType: CategoryFlowType } {
  const explicit = category ? normalizeCategoryFlowType(category.FlowType) : null;
  return {
    flowType: explicit ?? 'unassigned',
  };
}

export function enrichTransactions(
  transactions: TransactionRow[],
  payees: PayeeRow[],
  categories: CategoryRow[]
): EnrichedTransaction[] {
  const payeeMap = new Map(payees.map((p) => [p.PayeeID, p]));
  const categoryMap = new Map(categories.map((c) => [c.CategoryID, c]));

  return transactions.map((tx) => {
    const payee = payeeMap.get(tx.PayeeName);
    const category = categoryMap.get(tx.Category);
    const parentCategory =
      category && category.ParentID > 0 ? categoryMap.get(category.ParentID) : undefined;
    const { flowType } = classifyTransaction(tx, category);

    return {
      ...tx,
      resolvedPayeeName: payee?.PayeeName ?? `Unassigned (#${tx.PayeeName})`,
      resolvedCategoryName: category?.CategoryName ?? `Uncategorized (#${tx.Category})`,
      resolvedCategoryParentId: category?.ParentID ?? 0,
      resolvedCategoryParentName: parentCategory?.CategoryName ?? '',
      resolvedSubCategory1: category?.SubCategory1 ?? '',
      resolvedPayeeType: payee?.Type ?? '',
      resolvedPayeeSub1: payee?.SubPayee1 ?? '',
      resolvedPayeeSub2: payee?.SubPayee2 ?? '',
      flowType,
    };
  });
}

export function exportTransactionsToCsv(rows: EnrichedTransaction[], fileName: string): void {
  const headers = [
    'RecNo',
    'TransDate',
    'PayeeName',
    'CategoryName',
    'Currency',
    'Amount',
    'AmountInDollar',
    'Note1',
    'Note2',
  ];

  downloadCsv(
    fileName,
    headers,
    rows.map((r) => [
      r.RecNo,
      r.TransDate,
      r.resolvedPayeeName,
      r.resolvedCategoryName,
      r.RsDollar,
      r.Amount.toFixed(2),
      r.AmountInDollar.toFixed(2),
      r.Note1,
      getNote2PlainTextSummary(r.Note2),
    ])
  );
}
