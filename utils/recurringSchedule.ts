import type {
  CategoryRow,
  CurrencyCode,
  ExchangeRateRow,
  PayeeRow,
  TransactionRow,
} from '../types/ledger';
import type { TransactionInput } from '../db/sqliteEngine';
import { lookupActualRateForDayOrWeek, round1, round2 } from './formatters';

export type RepeatFrequency = 'weekly' | 'monthly';

export const MAX_RECURRING_OCCURRENCES = 120;

export interface RepeatExistingMatch {
  tx: TransactionRow;
  payeeName: string;
  categoryName: string;
  isDateRangeOverlap: boolean;
  matchedScheduledDate: string | null;
  dayOffset: number | null;
}

export interface RepeatExistingCheckResult {
  toleranceDays: number;
  allMatches: RepeatExistingMatch[];
  dateRangeMatches: RepeatExistingMatch[];
  otherDateMatches: RepeatExistingMatch[];
  nonOverlappingDates: string[];
}

function parseISOParts(dateISO: string): { year: number; month: number; day: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return null;
  const [y, m, d] = dateISO.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { year: y, month: m, day: d };
}

function toUtcDayNumber(dateISO: string): number | null {
  const parts = parseISOParts(dateISO);
  if (!parts) return null;
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000);
}

function formatISOParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysInMonthUTC(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDaysISO(dateISO: string, days: number): string {
  const parts = parseISOParts(dateISO);
  if (!parts) return dateISO;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return formatISOParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addMonthsISO(dateISO: string, months: number): string {
  const parts = parseISOParts(dateISO);
  if (!parts) return dateISO;
  const totalMonths = parts.year * 12 + (parts.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = daysInMonthUTC(targetYear, targetMonth);
  const targetDay = Math.min(parts.day, maxDay);
  return formatISOParts(targetYear, targetMonth, targetDay);
}

export function generateRecurringDates(
  startDateISO: string,
  endDateISO: string,
  frequency: RepeatFrequency,
  maxOccurrences = MAX_RECURRING_OCCURRENCES
): string[] {
  const startParts = parseISOParts(startDateISO);
  const endParts = parseISOParts(endDateISO);
  if (!startParts || !endParts) return [];
  if (endDateISO < startDateISO) return [];

  const dates: string[] = [];
  for (let idx = 0; idx < maxOccurrences; idx++) {
    const nextDate =
      frequency === 'weekly'
        ? addDaysISO(startDateISO, idx * 7)
        : addMonthsISO(startDateISO, idx);
    if (nextDate > endDateISO) break;
    dates.push(nextDate);
  }
  return dates;
}

export function buildRecurringTransactionInputs(
  base: TransactionInput,
  dates: string[],
  exchangeRates: ExchangeRateRow[],
  onlineRates: ExchangeRateRow[],
  fixedRateOverride: number | null
): TransactionInput[] {
  return dates.map((transDate) => {
    let rateToUse: number | null =
      fixedRateOverride !== null && fixedRateOverride > 0 ? round1(fixedRateOverride) : null;

    if (rateToUse === null) {
      const localMatch = lookupActualRateForDayOrWeek(exchangeRates, transDate);
      if (localMatch.rupeesPerDollar !== null && localMatch.rupeesPerDollar > 0) {
        rateToUse = round1(localMatch.rupeesPerDollar);
      } else {
        const marketMatch = lookupActualRateForDayOrWeek(onlineRates, transDate);
        if (marketMatch.rupeesPerDollar !== null && marketMatch.rupeesPerDollar > 0) {
          rateToUse = round1(marketMatch.rupeesPerDollar);
        }
      }
    }

    let amount = base.Amount;
    let amountInDollar = base.AmountInDollar;

    if (rateToUse !== null && rateToUse > 0) {
      if (base.RsDollar === '$') {
        amountInDollar = round2(base.AmountInDollar);
        amount = round2(amountInDollar * rateToUse);
      } else {
        amount = round2(base.Amount);
        amountInDollar = round2(amount / rateToUse);
      }
    }

    return {
      ...base,
      TransDate: transDate,
      Amount: amount,
      AmountInDollar: amountInDollar,
    };
  });
}

export function getRepeatDateToleranceDays(frequency: RepeatFrequency): number {
  return frequency === 'weekly' ? 3 : 10;
}

export function findExistingRepeatMatches(params: {
  transactions: TransactionRow[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  targetPayeeId: number;
  currencyMode: CurrencyCode;
  amountRs: number;
  amountUsd: number;
  scheduledDates: string[];
  frequency: RepeatFrequency;
  excludeRecNo?: number;
}): RepeatExistingCheckResult {
  const {
    transactions,
    payees,
    categories,
    targetPayeeId,
    currencyMode,
    amountRs,
    amountUsd,
    scheduledDates,
    frequency,
    excludeRecNo,
  } = params;

  const toleranceDays = getRepeatDateToleranceDays(frequency);

  const emptyResult: RepeatExistingCheckResult = {
    toleranceDays,
    allMatches: [],
    dateRangeMatches: [],
    otherDateMatches: [],
    nonOverlappingDates: scheduledDates,
  };

  if (targetPayeeId <= 0) return emptyResult;
  const targetAmount = currencyMode === '$' ? round2(amountUsd) : round2(amountRs);
  if (!Number.isFinite(targetAmount) || targetAmount <= 0) return emptyResult;

  const payeeNameMap = new Map(payees.map((p) => [p.PayeeID, p.PayeeName]));
  const categoryNameMap = new Map(categories.map((c) => [c.CategoryID, c.CategoryName]));
  const targetPayeeNormalized = (payeeNameMap.get(targetPayeeId) ?? '').trim().toLowerCase();

  const scheduledEntries = scheduledDates
    .map((iso) => ({ iso, dayNum: toUtcDayNumber(iso) }))
    .filter((entry): entry is { iso: string; dayNum: number } => entry.dayNum !== null);

  const overlappingScheduledSet = new Set<string>();
  const allMatches: RepeatExistingMatch[] = [];

  for (const tx of transactions) {
    const txPayeeName = payeeNameMap.get(tx.PayeeName) ?? `Payee #${tx.PayeeName}`;
    const payeeMatches =
      tx.PayeeName === targetPayeeId ||
      (targetPayeeNormalized !== '' && txPayeeName.trim().toLowerCase() === targetPayeeNormalized);
    if (!payeeMatches) continue;

    const txAmount = currencyMode === '$' ? round2(tx.AmountInDollar) : round2(tx.Amount);
    if (Math.abs(txAmount - targetAmount) >= 0.01) continue;

    const txDayNum = toUtcDayNumber(tx.TransDate);
    let closestScheduledDate: string | null = null;
    let closestOffset: number | null = null;
    let closestAbsDiff = Number.POSITIVE_INFINITY;

    if (txDayNum !== null) {
      for (const sched of scheduledEntries) {
        const diff = txDayNum - sched.dayNum;
        const absDiff = Math.abs(diff);
        if (absDiff <= toleranceDays) {
          overlappingScheduledSet.add(sched.iso);
        }
        if (absDiff < closestAbsDiff) {
          closestAbsDiff = absDiff;
          closestOffset = diff;
          closestScheduledDate = sched.iso;
        }
      }
    }

    const isDateRangeOverlap = closestAbsDiff <= toleranceDays;

    if (excludeRecNo !== undefined && tx.RecNo === excludeRecNo && !isDateRangeOverlap) {
      continue;
    }

    allMatches.push({
      tx,
      payeeName: txPayeeName,
      categoryName: categoryNameMap.get(tx.Category) ?? `Category #${tx.Category}`,
      isDateRangeOverlap,
      matchedScheduledDate: isDateRangeOverlap ? closestScheduledDate : null,
      dayOffset: isDateRangeOverlap ? closestOffset : null,
    });
  }

  allMatches.sort((a, b) => {
    if (a.isDateRangeOverlap !== b.isDateRangeOverlap) {
      return a.isDateRangeOverlap ? -1 : 1;
    }
    if (a.tx.TransDate !== b.tx.TransDate) {
      return b.tx.TransDate.localeCompare(a.tx.TransDate);
    }
    return b.tx.RecNo - a.tx.RecNo;
  });

  const dateRangeMatches = allMatches.filter((m) => m.isDateRangeOverlap);
  const otherDateMatches = allMatches.filter((m) => !m.isDateRangeOverlap);
  const nonOverlappingDates = scheduledDates.filter((d) => !overlappingScheduledSet.has(d));

  return {
    toleranceDays,
    allMatches,
    dateRangeMatches,
    otherDateMatches,
    nonOverlappingDates,
  };
}

