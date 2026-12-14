import type {
  CategoryFlowType,
  CategoryRow,
  CurrencyCode,
  EnrichedTransaction,
  ExchangeRateRow,
  PayeeRow,
} from '../types/ledger';
import {
  lookupExchangeRateForDate,
  normalizeDateToISO,
  round2,
  safeNumeric,
} from './formatters';
import {
  CAR_CATEGORY_SPECS,
  CAR_MAINTENANCE_SUBCATEGORY_SPECS,
  classifyCarMaintenanceSubcategory,
  extractPlateFromPayeeName,
  inferCanonicalVehicle,
  inferCanonicalVehicleFromName,
  isAltoSharedFleetName,
  isCarBusinessCategoryName,
  isPersonalUseVehicleText,
  isVehicleCategoryName,
  isYarisSharedFleetName,
} from './vehicleUtils';

export const ATTACHED_VEHICLE_CSV_URL = '/assets/aistudio/Cars_Data_to_upload_962ebf67.csv';
export const ATTACHED_VEHICLE_CSV_NAME = 'Cars_Data_to_upload_962ebf67.csv';

export interface CsvNewPayeeSpec {
  key: string; // e.g. 'NEW_PAYEE:alto 2 (bry-286)'
  payeeName: string;
  type: string;
  subPayee1: string;
  subPayee2: string;
  defaultCategoryKey: string; // existing id or NEW_CAT:...
  tagCategoryKeys: string[];
}

export interface CsvNewCategorySpec {
  key: string; // e.g. 'NEW_CAT:car investment'
  categoryName: string;
  subCategory1: string;
  subCategory2: string;
  flowType: CategoryFlowType;
}

export interface CsvDuplicateMatch {
  recNo: number;
  transDate: string;
  dayDiff: number; // txDate - csvDate in days
  payeeName: string;
  categoryName: string;
  amountRs: number;
  amountUsd: number;
  note1: string;
  note2: string;
  sameAmount: boolean;
  matchReason: string;
}

export type CsvDuplicateSeverity = 'none' | 'exact_duplicate' | 'date_payee_category';

export interface ParsedCsvImportRow {
  rowIndex: number; // 1-based data row index
  rawDate: string;
  transDate: string; // YYYY-MM-DD
  rawCategory: string;
  rawPayee: string;
  currency: CurrencyCode;
  rawAmount: number;
  amountRs: number;
  amountUsd: number;
  wasNegativeNormalized: boolean;
  exchangeRateUsed: number;
  note1: string;
  note2: string;

  // Payee resolution
  assignedPayeeId: number; // >0 if existing DB payee, 0 if pending new payee
  assignedNewPayeeKey: string | null;
  assignedPayeeLabel: string;
  payeeMatchConfidence: 'exact' | 'plate_or_alias' | 'new_payee' | 'manual';

  // Category resolution
  assignedCategoryId: number; // >0 if existing DB category, 0 if pending new category
  assignedNewCategoryKey: string | null;
  assignedCategoryLabel: string;
  assignedFlowType: CategoryFlowType;
  categoryMatchConfidence: 'exact' | 'subcategory' | 'alias' | 'new_category' | 'manual';

  // Duplicate check (+/- toleranceDays, payee, category)
  duplicateSeverity: CsvDuplicateSeverity;
  duplicateMatches: CsvDuplicateMatch[];
  pooledIncomeHint: string | null;

  // Selection state
  selected: boolean;
}

export interface CsvImportAnalysis {
  fileName: string;
  detectedColumns: {
    date: string;
    category: string;
    payee: string;
    amount: string;
    amountUsd: string | null;
    currency: string | null;
    note1: string | null;
    note2: string | null;
  };
  toleranceDays: number;
  rows: ParsedCsvImportRow[];
  newPayees: CsvNewPayeeSpec[];
  newCategories: CsvNewCategorySpec[];
  skippedMalformedRows: number;
}

export function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function normalizeText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function normalizeLower(s: string): string {
  return normalizeText(s).toLowerCase();
}

function parseIsoUtcMs(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

function findHeaderIndex(headers: string[], candidates: string[]): number {
  const normHeaders = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  for (const cand of candidates) {
    const normCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
    const idx = normHeaders.indexOf(normCand);
    if (idx !== -1) return idx;
  }
  return -1;
}

function extractCanonicalPlateUpper(text: string): string {
  const explicit = /\b(ATG-625|BND-263|BRY-286|BTG-236|BUY-651|BVH-869|DBB-429|BNZ-681)\b/i.exec(
    text
  );
  if (explicit) return explicit[1].toUpperCase();
  return extractPlateFromPayeeName(text);
}

function deriveCleanVehiclePayeeSpec(rawPayeeName: string): {
  payeeName: string;
  type: string;
  subPayee1: string;
  subPayee2: string;
  isVehicle: boolean;
} {
  const clean = normalizeText(rawPayeeName);
  const lower = clean.toLowerCase();
  if (isPersonalUseVehicleText(clean)) {
    return {
      payeeName: clean,
      type: 'Expense',
      subPayee1: 'Personal Use',
      subPayee2: '',
      isVehicle: false,
    };
  }
  const plate = extractCanonicalPlateUpper(clean);

  if (plate === 'ATG-625') {
    return {
      payeeName: 'Toyota Yaris (ATG-625)',
      type: 'Vehicle',
      subPayee1: 'Toyota Yaris (ATG-625)',
      subPayee2: 'ATG-625',
      isVehicle: true,
    };
  }
  if (plate === 'BUY-651') {
    return {
      payeeName: 'Toyota Yaris (BUY-651)',
      type: 'Vehicle',
      subPayee1: 'Toyota Yaris (BUY-651)',
      subPayee2: 'BUY-651',
      isVehicle: true,
    };
  }
  if (plate === 'BND-263') {
    return {
      payeeName: 'Alto 1 (BND-263)',
      type: 'Vehicle',
      subPayee1: 'Alto 1 (BND-263)',
      subPayee2: 'BND-263',
      isVehicle: true,
    };
  }
  if (plate === 'BRY-286') {
    return {
      payeeName: 'Alto 2 (BRY-286)',
      type: 'Vehicle',
      subPayee1: 'Alto 2 (BRY-286)',
      subPayee2: 'BRY-286',
      isVehicle: true,
    };
  }
  if (plate === 'BVH-869') {
    return {
      payeeName: 'Alto 3 (BVH-869)',
      type: 'Vehicle',
      subPayee1: 'Alto 3 (BVH-869)',
      subPayee2: 'BVH-869',
      isVehicle: true,
    };
  }
  if (plate === 'BNZ-681') {
    return {
      payeeName: 'Alto 4 (BNZ-681)',
      type: 'Vehicle',
      subPayee1: 'Alto 4 (BNZ-681)',
      subPayee2: 'BNZ-681',
      isVehicle: true,
    };
  }
  if (plate === 'DBB-429') {
    return {
      payeeName: 'Honda BRV (DBB-429)',
      type: 'Vehicle',
      subPayee1: 'Honda BRV (DBB-429)',
      subPayee2: 'DBB-429',
      isVehicle: true,
    };
  }
  if (plate === 'BTG-236' || lower.includes('suzuki avery') || lower.includes('suzuki every')) {
    return {
      payeeName: plate ? `Suzuki Avery (${plate})` : 'Suzuki Avery (BTG-236)',
      type: 'Vehicle',
      subPayee1: plate ? `Suzuki Avery (${plate})` : 'Suzuki Avery (BTG-236)',
      subPayee2: plate || 'BTG-236',
      isVehicle: true,
    };
  }
  if (lower.includes('motorcycle') || lower.includes('motor cycle') || lower.includes('bike')) {
    return {
      payeeName: 'Honda MotorCycle',
      type: 'Vehicle',
      subPayee1: 'Honda MotorCycle',
      subPayee2: 'MotorCycle',
      isVehicle: true,
    };
  }
  if (isAltoSharedFleetName(clean) || /\b[234]\s+alto\s+cars?\s+income\b/i.test(clean)) {
    return {
      payeeName: clean,
      type: 'Vehicle',
      subPayee1: 'Alto Fleet (Shared)',
      subPayee2: 'Alto Shared',
      isVehicle: true,
    };
  }

  const inferred = inferCanonicalVehicleFromName(clean);
  const looksVehicle =
    !isPersonalUseVehicleText(clean) &&
    (Boolean(plate) ||
      /\b(car|alto|yaris|brv|suzuki|vxr|motorcycle|fleet|vehicle)\b/i.test(clean));

  return {
    payeeName: clean || 'Unassigned Vehicle',
    type: looksVehicle ? 'Vehicle' : 'Expense',
    subPayee1: looksVehicle ? inferred.vehicleName : '',
    subPayee2: looksVehicle ? plate || inferred.plateOrTag : '',
    isVehicle: looksVehicle,
  };
}

function getVehicleUnitKeyForPayeeName(name: string, sub1 = '', sub2 = ''): string {
  const combined = `${name} ${sub1} ${sub2}`;
  if (isPersonalUseVehicleText(combined)) return '';
  const lower = normalizeLower(combined);
  const plate = extractCanonicalPlateUpper(combined);
  if (plate) return `plate:${plate}`;

  if (isAltoSharedFleetName(name) || isAltoSharedFleetName(sub1) || /\b[234]\s+alto\s+cars?/i.test(lower)) {
    return 'pool:alto_shared';
  }
  if (lower.includes('alto') || lower.includes('vxr')) {
    if (/\b(?:alto|vxr)\s*(?:-|\/|\s)*\s*xr\b/i.test(lower) || /\balto\s*4\b/i.test(lower)) {
      return 'unit:alto_4';
    }
    if (/\balto\s*2\b/i.test(lower)) return 'unit:alto_2';
    if (/\balto\s*1\b/i.test(lower)) return 'unit:alto_1';
    if (/\balto\s*3\b/i.test(lower)) return 'unit:alto_3';
  }
  if (lower.includes('suzuki avery') || lower.includes('suzuki every')) return 'plate:BTG-236';
  if (lower.includes('honda motorcycle') || lower.includes('motorcycle')) return 'unit:honda_motorcycle';
  if (lower.includes('brv')) return 'plate:DBB-429';
  if (isYarisSharedFleetName(name)) return 'pool:yaris_shared';
  return '';
}

function matchCategoryInDb(
  rawCategory: string,
  note1: string,
  note2: string,
  categories: CategoryRow[]
): {
  categoryId: number;
  newCategorySpec: CsvNewCategorySpec | null;
  label: string;
  flowType: CategoryFlowType;
  confidence: 'exact' | 'subcategory' | 'alias' | 'new_category';
} {
  const cleanCat = normalizeText(rawCategory);
  const lowerCat = cleanCat.toLowerCase();

  // 1. Check Maintenance Subcategories when the CSV category is Car Maintenance
  if (lowerCat === 'car maintenance' || lowerCat === 'car - maintenance') {
    const subMatch = classifyCarMaintenanceSubcategory({ note1, note2 });
    if (subMatch) {
      const targetSub = categories.find(
        (c) => normalizeLower(c.CategoryName) === subMatch.spec.name.toLowerCase()
      );
      if (targetSub) {
        return {
          categoryId: targetSub.CategoryID,
          newCategorySpec: null,
          label: targetSub.CategoryName,
          flowType: targetSub.FlowType,
          confidence: 'subcategory',
        };
      }
      if (subMatch.key === 'tires') {
        const legacyTyres = categories.find((c) => {
          const n = normalizeLower(c.CategoryName);
          return n === 'car - tyres' || n === 'car tyres' || n === 'car tires';
        });
        if (legacyTyres) {
          return {
            categoryId: legacyTyres.CategoryID,
            newCategorySpec: null,
            label: legacyTyres.CategoryName,
            flowType: legacyTyres.FlowType,
            confidence: 'subcategory',
          };
        }
      }
      const key = `NEW_CAT:${subMatch.spec.name.toLowerCase()}`;
      return {
        categoryId: 0,
        newCategorySpec: {
          key,
          categoryName: subMatch.spec.name,
          subCategory1: subMatch.spec.subCategory1,
          subCategory2: subMatch.spec.subCategory2,
          flowType: subMatch.spec.flowType,
        },
        label: subMatch.spec.name,
        flowType: subMatch.spec.flowType,
        confidence: 'subcategory',
      };
    }
  }

  // 2. Exact category name match
  const exact = categories.find((c) => normalizeLower(c.CategoryName) === lowerCat);
  if (exact) {
    return {
      categoryId: exact.CategoryID,
      newCategorySpec: null,
      label: exact.CategoryName,
      flowType: exact.FlowType,
      confidence: 'exact',
    };
  }

  // 3. Canonical aliases for vehicle categories
  if (lowerCat === 'car investment' || lowerCat === 'car - investment') {
    const carInv = categories.find((c) => normalizeLower(c.CategoryName) === 'car investment');
    if (carInv) {
      return {
        categoryId: carInv.CategoryID,
        newCategorySpec: null,
        label: carInv.CategoryName,
        flowType: carInv.FlowType,
        confidence: 'exact',
      };
    }
    const spec = CAR_CATEGORY_SPECS.find((s) => s.key === 'investment')!;
    const fallbackInv = categories.find((c) => normalizeLower(c.CategoryName) === 'investment');
    if (fallbackInv) {
      return {
        categoryId: fallbackInv.CategoryID,
        newCategorySpec: null,
        label: fallbackInv.CategoryName,
        flowType: fallbackInv.FlowType,
        confidence: 'alias',
      };
    }
    const key = `NEW_CAT:${spec.name.toLowerCase()}`;
    return {
      categoryId: 0,
      newCategorySpec: {
        key,
        categoryName: spec.name,
        subCategory1: spec.subCategory1,
        subCategory2: spec.subCategory2,
        flowType: spec.flowType,
      },
      label: spec.name,
      flowType: spec.flowType,
      confidence: 'new_category',
    };
  }

  if (lowerCat === 'car income' || lowerCat === 'car - income') {
    const carInc = categories.find((c) => normalizeLower(c.CategoryName) === 'car income');
    if (carInc) {
      return {
        categoryId: carInc.CategoryID,
        newCategorySpec: null,
        label: carInc.CategoryName,
        flowType: carInc.FlowType,
        confidence: 'exact',
      };
    }
    const fallbackInc = categories.find((c) => normalizeLower(c.CategoryName) === 'income');
    if (fallbackInc) {
      return {
        categoryId: fallbackInc.CategoryID,
        newCategorySpec: null,
        label: fallbackInc.CategoryName,
        flowType: fallbackInc.FlowType,
        confidence: 'alias',
      };
    }
    const spec = CAR_CATEGORY_SPECS.find((s) => s.key === 'income')!;
    const key = `NEW_CAT:${spec.name.toLowerCase()}`;
    return {
      categoryId: 0,
      newCategorySpec: {
        key,
        categoryName: spec.name,
        subCategory1: spec.subCategory1,
        subCategory2: spec.subCategory2,
        flowType: spec.flowType,
      },
      label: spec.name,
      flowType: spec.flowType,
      confidence: 'new_category',
    };
  }

  if (lowerCat === 'car maintenance' || lowerCat === 'car - maintenance') {
    const carMaint = categories.find((c) => normalizeLower(c.CategoryName) === 'car maintenance');
    if (carMaint) {
      return {
        categoryId: carMaint.CategoryID,
        newCategorySpec: null,
        label: carMaint.CategoryName,
        flowType: carMaint.FlowType,
        confidence: 'exact',
      };
    }
    const legacyMaint = categories.find(
      (c) => normalizeLower(c.CategoryName) === 'car - maintenance'
    );
    if (legacyMaint) {
      return {
        categoryId: legacyMaint.CategoryID,
        newCategorySpec: null,
        label: legacyMaint.CategoryName,
        flowType: legacyMaint.FlowType,
        confidence: 'alias',
      };
    }
    const spec = CAR_CATEGORY_SPECS.find((s) => s.key === 'maintenance')!;
    const key = `NEW_CAT:${spec.name.toLowerCase()}`;
    return {
      categoryId: 0,
      newCategorySpec: {
        key,
        categoryName: spec.name,
        subCategory1: spec.subCategory1,
        subCategory2: spec.subCategory2,
        flowType: spec.flowType,
      },
      label: spec.name,
      flowType: spec.flowType,
      confidence: 'new_category',
    };
  }

  // Fallback for any other category name
  const subSpecMatch = CAR_MAINTENANCE_SUBCATEGORY_SPECS.find(
    (s) => s.name.toLowerCase() === lowerCat
  );
  const inferredFlow: CategoryFlowType = subSpecMatch
    ? 'expense'
    : /income|salary|profit|rent/i.test(cleanCat)
      ? 'income'
      : /invest|capex|asset/i.test(cleanCat)
        ? 'investment'
        : /loan/i.test(cleanCat)
          ? 'loan'
          : 'expense';

  const fallbackName = subSpecMatch ? subSpecMatch.name : cleanCat || 'Car Expense';
  const key = `NEW_CAT:${fallbackName.toLowerCase()}`;
  return {
    categoryId: 0,
    newCategorySpec: {
      key,
      categoryName: fallbackName,
      subCategory1: subSpecMatch
        ? subSpecMatch.subCategory1
        : isCarBusinessCategoryName(fallbackName)
          ? 'Vehicle Business'
          : 'Imported',
      subCategory2: subSpecMatch ? subSpecMatch.subCategory2 : '',
      flowType: inferredFlow,
    },
    label: fallbackName,
    flowType: inferredFlow,
    confidence: 'new_category',
  };
}

function matchPayeeInDb(
  rawPayeeName: string,
  payees: PayeeRow[],
  defaultCatKey: string,
  carCategoryKeys: string[]
): {
  payeeId: number;
  newPayeeSpec: CsvNewPayeeSpec | null;
  label: string;
  confidence: 'exact' | 'plate_or_alias' | 'new_payee';
} {
  const cleanRaw = normalizeText(rawPayeeName);
  const lowerRaw = cleanRaw.toLowerCase();

  // 1. Exact PayeeName match
  const exact = payees.find((p) => normalizeLower(p.PayeeName) === lowerRaw);
  if (exact) {
    return {
      payeeId: exact.PayeeID,
      newPayeeSpec: null,
      label: exact.PayeeName,
      confidence: 'exact',
    };
  }

  const derived = deriveCleanVehiclePayeeSpec(cleanRaw);
  const derivedLower = derived.payeeName.toLowerCase();

  // 2. Exact match on derived clean name or SubPayee1
  const cleanNameMatch = payees.find(
    (p) =>
      normalizeLower(p.PayeeName) === derivedLower ||
      (p.SubPayee1 && normalizeLower(p.SubPayee1) === derivedLower)
  );
  if (cleanNameMatch) {
    return {
      payeeId: cleanNameMatch.PayeeID,
      newPayeeSpec: null,
      label: cleanNameMatch.PayeeName,
      confidence: 'plate_or_alias',
    };
  }

  // 3. Match by explicit number plate (strongest stable vehicle identifier)
  const plate = extractCanonicalPlateUpper(cleanRaw);
  if (plate) {
    const plateMatch = payees.find((p) => {
      const pPlate = extractCanonicalPlateUpper(`${p.PayeeName} ${p.SubPayee1} ${p.SubPayee2}`);
      return pPlate === plate;
    });
    if (plateMatch) {
      return {
        payeeId: plateMatch.PayeeID,
        newPayeeSpec: null,
        label: plateMatch.PayeeName,
        confidence: 'plate_or_alias',
      };
    }

    // Special legacy DB aliases without plates
    if (plate === 'BNZ-681') {
      const altoXrOr4 = payees.find((p) => {
        const n = normalizeLower(`${p.PayeeName} ${p.SubPayee1}`);
        if (isAltoSharedFleetName(p.PayeeName)) return false;
        return (
          n.includes('alto xr') ||
          n === 'alto 4' ||
          /\balto\s*4\b/.test(n) ||
          n.includes('alto/vxr 4')
        );
      });
      if (altoXrOr4) {
        return {
          payeeId: altoXrOr4.PayeeID,
          newPayeeSpec: null,
          label: altoXrOr4.PayeeName,
          confidence: 'plate_or_alias',
        };
      }
    }
    if (plate === 'BRY-286') {
      const alto2 = payees.find((p) => {
        const n = normalizeLower(`${p.PayeeName} ${p.SubPayee1}`);
        if (isAltoSharedFleetName(p.PayeeName)) return false;
        return n === 'alto 2' || /\balto\/?vxr\s*2\b/.test(n);
      });
      if (alto2) {
        return {
          payeeId: alto2.PayeeID,
          newPayeeSpec: null,
          label: alto2.PayeeName,
          confidence: 'plate_or_alias',
        };
      }
    }
  }

  // 4. Shared Alto income pool aliases ("2 Alto Cars Income", "3 Alto Cars Income")
  if (/\b2\s*alto\s*cars?\s*income\b/i.test(cleanRaw)) {
    const legacy2 = payees.find((p) => {
      const n = normalizeLower(p.PayeeName);
      return n.includes('alto') && n.includes('2') && n.includes('income');
    });
    if (legacy2) {
      return {
        payeeId: legacy2.PayeeID,
        newPayeeSpec: null,
        label: legacy2.PayeeName,
        confidence: 'plate_or_alias',
      };
    }
  }
  if (/\b3\s*alto\s*cars?\s*income\b/i.test(cleanRaw)) {
    const legacy3 = payees.find((p) => {
      const n = normalizeLower(p.PayeeName);
      return n.includes('alto') && n.includes('3') && n.includes('income');
    });
    if (legacy3) {
      return {
        payeeId: legacy3.PayeeID,
        newPayeeSpec: null,
        label: legacy3.PayeeName,
        confidence: 'plate_or_alias',
      };
    }
  }
  if (isAltoSharedFleetName(cleanRaw) || /\b[234]\s*alto\s*cars?\s*income\b/i.test(cleanRaw)) {
    const unifiedShared = payees.find(
      (p) =>
        normalizeLower(p.PayeeName) === 'alto fleet (shared)' ||
        normalizeLower(p.SubPayee1) === 'alto fleet (shared)'
    );
    if (unifiedShared) {
      return {
        payeeId: unifiedShared.PayeeID,
        newPayeeSpec: null,
        label: unifiedShared.PayeeName,
        confidence: 'plate_or_alias',
      };
    }
  }

  // 5. Motorcycle / Suzuki Avery aliases
  if (lowerRaw.includes('motorcycle') || lowerRaw.includes('motor cycle')) {
    const moto = payees.find((p) =>
      /\b(motorcycle|motor\s*cycle)\b/i.test(`${p.PayeeName} ${p.SubPayee1}`)
    );
    if (moto) {
      return {
        payeeId: moto.PayeeID,
        newPayeeSpec: null,
        label: moto.PayeeName,
        confidence: 'plate_or_alias',
      };
    }
  }

  // 6. Queue new payee creation
  const key = `NEW_PAYEE:${derived.payeeName.toLowerCase()}`;
  return {
    payeeId: 0,
    newPayeeSpec: {
      key,
      payeeName: derived.payeeName,
      type: derived.type,
      subPayee1: derived.subPayee1,
      subPayee2: derived.subPayee2,
      defaultCategoryKey: defaultCatKey,
      tagCategoryKeys: derived.isVehicle ? carCategoryKeys : [],
    },
    label: derived.payeeName,
    confidence: 'new_payee',
  };
}

function arePayeesEquivalentForDuplicate(
  csvRawPayee: string,
  csvAssignedPayeeId: number,
  tx: EnrichedTransaction,
  payeeById: Map<number, PayeeRow>
): { matched: boolean; reason: string } {
  if (csvAssignedPayeeId > 0 && tx.PayeeName === csvAssignedPayeeId) {
    return { matched: true, reason: 'Same Payee' };
  }

  const csvNorm = normalizeLower(csvRawPayee);
  const txPayeeObj = payeeById.get(tx.PayeeName);
  const txNorm = normalizeLower(tx.resolvedPayeeName);
  if (csvNorm && txNorm === csvNorm) {
    return { matched: true, reason: 'Same Payee Name' };
  }

  const csvUnit = getVehicleUnitKeyForPayeeName(csvRawPayee);
  const txUnit = getVehicleUnitKeyForPayeeName(
    tx.resolvedPayeeName,
    txPayeeObj?.SubPayee1 ?? tx.resolvedPayeeSub1,
    txPayeeObj?.SubPayee2 ?? tx.resolvedPayeeSub2
  );

  if (csvUnit && txUnit && csvUnit === txUnit) {
    return { matched: true, reason: `Same Vehicle (${csvUnit.replace(/^(plate|unit|pool):/, '')})` };
  }

  // Legacy plate-less Yaris/Alto auxiliary payees (e.g. "Car-Toyota Yaris Comission", "Car-Toyota Yaris Tracker")
  if (
    csvUnit.startsWith('plate:') &&
    (!txUnit || txUnit === 'pool:yaris_shared') &&
    ((csvRawPayee.toLowerCase().includes('yaris') && txNorm.includes('yaris')) ||
      (csvRawPayee.toLowerCase().includes('brv') && txNorm.includes('brv')))
  ) {
    const txHasOtherPlate = Boolean(extractCanonicalPlateUpper(tx.resolvedPayeeName));
    if (!txHasOtherPlate) {
      return { matched: true, reason: 'Same Vehicle Family (Legacy Payee)' };
    }
  }

  // Legacy Alto 4 ("Car - Alto XR") vs BNZ-681
  if (
    csvUnit === 'plate:BNZ-681' &&
    txUnit === 'unit:alto_4'
  ) {
    return { matched: true, reason: 'Same Vehicle (Alto 4 / Car - Alto XR)' };
  }

  // Legacy Alto 2 vs BRY-286
  if (csvUnit === 'plate:BRY-286' && txUnit === 'unit:alto_2') {
    return { matched: true, reason: 'Same Vehicle (Alto 2 / BRY-286)' };
  }

  return { matched: false, reason: '' };
}

function getCanonicalCategoryBucket(
  catName: string,
  flowType: CategoryFlowType
): string {
  const n = normalizeLower(catName);
  if (n === 'car investment' || n === 'car - investment' || n === 'investment' || flowType === 'investment') {
    return 'car_investment';
  }
  if (n === 'car income' || n === 'car - income' || n === 'income' || flowType === 'income') {
    return 'car_income';
  }
  if (
    n === 'car maintenance' ||
    n === 'car - maintenance' ||
    n.startsWith('car maintenance -') ||
    n === 'car - tyres' ||
    n === 'car tyres' ||
    n === 'car tires' ||
    n === 'expense' ||
    flowType === 'expense'
  ) {
    return 'car_maintenance';
  }
  return n;
}

function areCategoriesEquivalentForDuplicate(
  csvRawCategory: string,
  csvAssignedCategoryId: number,
  csvFlowType: CategoryFlowType,
  tx: EnrichedTransaction
): boolean {
  if (csvAssignedCategoryId > 0 && tx.Category === csvAssignedCategoryId) {
    return true;
  }
  const csvNorm = normalizeLower(csvRawCategory);
  const txNorm = normalizeLower(tx.resolvedCategoryName);
  if (csvNorm && txNorm === csvNorm) {
    return true;
  }
  return (
    getCanonicalCategoryBucket(csvRawCategory, csvFlowType) ===
    getCanonicalCategoryBucket(tx.resolvedCategoryName, tx.flowType)
  );
}

export function evaluateDuplicateForCsvRow(params: {
  transDate: string;
  rawPayee: string;
  assignedPayeeId: number;
  rawCategory: string;
  assignedCategoryId: number;
  assignedFlowType: CategoryFlowType;
  amountRs: number;
  existingTransactions: EnrichedTransaction[];
  payees: PayeeRow[];
  toleranceDays: number;
}): {
  severity: CsvDuplicateSeverity;
  matches: CsvDuplicateMatch[];
  pooledIncomeHint: string | null;
} {
  const {
    transDate,
    rawPayee,
    assignedPayeeId,
    rawCategory,
    assignedCategoryId,
    assignedFlowType,
    amountRs,
    existingTransactions,
    payees,
    toleranceDays,
  } = params;

  const csvMs = parseIsoUtcMs(transDate);
  if (csvMs === null) {
    return { severity: 'none', matches: [], pooledIncomeHint: null };
  }

  const MS_PER_DAY = 86_400_000;
  const payeeById = new Map(payees.map((p) => [p.PayeeID, p]));
  const matches: CsvDuplicateMatch[] = [];
  let pooledHint: string | null = null;
  const csvBucket = getCanonicalCategoryBucket(rawCategory, assignedFlowType);

  for (const tx of existingTransactions) {
    const txMs = parseIsoUtcMs(tx.TransDate);
    if (txMs === null) continue;
    const dayDiff = Math.round((txMs - csvMs) / MS_PER_DAY);
    if (Math.abs(dayDiff) > toleranceDays) continue;

    // Pooled Cars - Income informational hint
    if (
      csvBucket === 'car_income' &&
      normalizeLower(tx.resolvedPayeeName) === 'cars - income' &&
      tx.flowType === 'income'
    ) {
      pooledHint = `DB has pooled "Cars - Income" on ${tx.TransDate} (Rs ${Math.round(tx.Amount).toLocaleString('en-US')})`;
    }

    const payeeCheck = arePayeesEquivalentForDuplicate(rawPayee, assignedPayeeId, tx, payeeById);
    if (!payeeCheck.matched) continue;

    const catMatched = areCategoriesEquivalentForDuplicate(
      rawCategory,
      assignedCategoryId,
      assignedFlowType,
      tx
    );
    if (!catMatched) continue;

    const txAbs = Math.abs(tx.Amount);
    const sameAmount = Math.abs(txAbs - amountRs) < 0.5;
    matches.push({
      recNo: tx.RecNo,
      transDate: tx.TransDate,
      dayDiff,
      payeeName: tx.resolvedPayeeName,
      categoryName: tx.resolvedCategoryName,
      amountRs: tx.Amount,
      amountUsd: tx.AmountInDollar,
      note1: tx.Note1,
      note2: tx.Note2,
      sameAmount,
      matchReason: `${payeeCheck.reason} · ${dayDiff === 0 ? 'Same Day' : `${dayDiff > 0 ? `+${dayDiff}` : dayDiff}d`}`,
    });
  }

  matches.sort((a, b) => {
    if (a.sameAmount !== b.sameAmount) return a.sameAmount ? -1 : 1;
    const absA = Math.abs(a.dayDiff);
    const absB = Math.abs(b.dayDiff);
    if (absA !== absB) return absA - absB;
    return b.recNo - a.recNo;
  });

  const severity: CsvDuplicateSeverity =
    matches.length === 0
      ? 'none'
      : matches.some((m) => m.sameAmount)
        ? 'exact_duplicate'
        : 'date_payee_category';

  return { severity, matches, pooledIncomeHint: pooledHint };
}

export function analyzeCsvForImport(params: {
  csvText: string;
  fileName: string;
  existingTransactions: EnrichedTransaction[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  exchangeRates: ExchangeRateRow[];
  toleranceDays?: number;
}): CsvImportAnalysis {
  const {
    csvText,
    fileName,
    existingTransactions,
    payees,
    categories,
    exchangeRates,
    toleranceDays = 3,
  } = params;

  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    throw new Error('CSV file must include a header row and at least one data row.');
  }

  const headers = matrix[0].map((h) => normalizeText(h));
  const dateIdx = findHeaderIndex(headers, ['Date', 'TransDate', 'TransactionDate']);
  const categoryIdx = findHeaderIndex(headers, ['Category', 'CategoryName']);
  const payeeIdx = findHeaderIndex(headers, ['Payee Name', 'PayeeName', 'Payee']);
  const amountIdx = findHeaderIndex(headers, [
    'Amount(Rs)',
    'AmountRs',
    'AmountPKR',
    'Amount',
  ]);
  const amountUsdIdx = findHeaderIndex(headers, ['AmountInDollar', 'AmountUSD', 'USD']);
  const currencyIdx = findHeaderIndex(headers, ['Currency', 'RsDollar']);
  const note1Idx = findHeaderIndex(headers, ['Note1', 'Notes', 'Memo', 'Description']);
  const note2Idx = findHeaderIndex(headers, ['Note2', 'Note 2', 'Details']);

  if (dateIdx === -1 || payeeIdx === -1 || amountIdx === -1) {
    throw new Error(
      `CSV header is missing required columns (found: ${headers.join(', ')}). Expected Date, Payee Name, and Amount(Rs) / Amount.`
    );
  }

  const newCategoriesMap = new Map<string, CsvNewCategorySpec>();
  const newPayeesMap = new Map<string, CsvNewPayeeSpec>();

  // Ensure canonical 3 car category keys exist in map if missing from DB, for vehicle payee tagging
  const ensureCarCategoryKey = (targetName: 'Car Investment' | 'Car Income' | 'Car Maintenance'): string => {
    const existing = categories.find(
      (c) => normalizeLower(c.CategoryName) === targetName.toLowerCase()
    );
    if (existing) return `ID:${existing.CategoryID}`;
    const spec = CAR_CATEGORY_SPECS.find((s) => s.name === targetName)!;
    const key = `NEW_CAT:${spec.name.toLowerCase()}`;
    if (!newCategoriesMap.has(key)) {
      newCategoriesMap.set(key, {
        key,
        categoryName: spec.name,
        subCategory1: spec.subCategory1,
        subCategory2: spec.subCategory2,
        flowType: spec.flowType,
      });
    }
    return key;
  };

  const rows: ParsedCsvImportRow[] = [];
  let skippedMalformedRows = 0;

  for (let i = 1; i < matrix.length; i++) {
    const rawRow = matrix[i];
    const rawDate = normalizeText(rawRow[dateIdx] ?? '');
    const rawCategory = categoryIdx >= 0 ? normalizeText(rawRow[categoryIdx] ?? '') : '';
    const rawPayee = normalizeText(rawRow[payeeIdx] ?? '');
    const rawAmountStr = normalizeText(rawRow[amountIdx] ?? '');
    const rawCurrencyCell = currencyIdx >= 0 ? normalizeText(rawRow[currencyIdx] ?? '') : '';
    const note1 = note1Idx >= 0 ? normalizeText(rawRow[note1Idx] ?? '') : '';
    const note2 = note2Idx >= 0 ? normalizeText(rawRow[note2Idx] ?? '') : '';

    if (!rawDate && !rawPayee && !rawAmountStr) {
      continue;
    }
    if (!rawDate) {
      skippedMalformedRows += 1;
      continue;
    }

    const transDate = normalizeDateToISO(rawDate);
    const amountHeader = headers[amountIdx] ?? '';
    const currency: CurrencyCode =
      rawCurrencyCell === '$' ||
      (/\$/i.test(amountHeader) && !/rs|pkr/i.test(amountHeader))
        ? '$'
        : 'Rs';

    const rawAmount = safeNumeric(rawAmountStr);
    const wasNegativeNormalized = rawAmount < 0;
    const absAmount = round2(Math.abs(rawAmount));

    const rateLookup = lookupExchangeRateForDate(exchangeRates, transDate);
    const rateUsed = rateLookup.rupeesPerDollar;

    let amountRs = absAmount;
    let amountUsd = 0;
    if (amountUsdIdx >= 0 && normalizeText(rawRow[amountUsdIdx] ?? '') !== '') {
      amountUsd = round2(Math.abs(safeNumeric(rawRow[amountUsdIdx])));
    } else if (currency === '$') {
      amountUsd = absAmount;
      amountRs = rateUsed > 0 ? round2(absAmount * rateUsed) : 0;
    } else {
      amountRs = absAmount;
      amountUsd = rateUsed > 0 && absAmount > 0 ? round2(absAmount / rateUsed) : 0;
    }

    // Match Category
    const catMatch = matchCategoryInDb(
      rawCategory || 'Car Expense',
      note1,
      note2,
      categories
    );
    if (catMatch.newCategorySpec) {
      newCategoriesMap.set(catMatch.newCategorySpec.key, catMatch.newCategorySpec);
    }

    const catKey =
      catMatch.categoryId > 0
        ? `ID:${catMatch.categoryId}`
        : (catMatch.newCategorySpec?.key ?? '');

    const carCatKeys = [
      ensureCarCategoryKey('Car Investment'),
      ensureCarCategoryKey('Car Income'),
      ensureCarCategoryKey('Car Maintenance'),
    ];

    // Match Payee
    const payeeMatch = matchPayeeInDb(rawPayee, payees, catKey, carCatKeys);
    if (payeeMatch.newPayeeSpec) {
      const existingNew = newPayeesMap.get(payeeMatch.newPayeeSpec.key);
      if (!existingNew) {
        newPayeesMap.set(payeeMatch.newPayeeSpec.key, payeeMatch.newPayeeSpec);
      }
    }

    // Duplicate Check (+/- toleranceDays, payee, category)
    const dup = evaluateDuplicateForCsvRow({
      transDate,
      rawPayee,
      assignedPayeeId: payeeMatch.payeeId,
      rawCategory,
      assignedCategoryId: catMatch.categoryId,
      assignedFlowType: catMatch.flowType,
      amountRs,
      existingTransactions,
      payees,
      toleranceDays,
    });

    rows.push({
      rowIndex: i,
      rawDate,
      transDate,
      rawCategory,
      rawPayee,
      currency,
      rawAmount,
      amountRs,
      amountUsd,
      wasNegativeNormalized,
      exchangeRateUsed: rateUsed,
      note1,
      note2,
      assignedPayeeId: payeeMatch.payeeId,
      assignedNewPayeeKey: payeeMatch.newPayeeSpec?.key ?? null,
      assignedPayeeLabel: payeeMatch.label,
      payeeMatchConfidence: payeeMatch.confidence,
      assignedCategoryId: catMatch.categoryId,
      assignedNewCategoryKey: catMatch.newCategorySpec?.key ?? null,
      assignedCategoryLabel: catMatch.label,
      assignedFlowType: catMatch.flowType,
      categoryMatchConfidence: catMatch.confidence,
      duplicateSeverity: dup.severity,
      duplicateMatches: dup.matches,
      pooledIncomeHint: dup.pooledIncomeHint,
      selected: dup.severity === 'none',
    });
  }

  return {
    fileName,
    detectedColumns: {
      date: headers[dateIdx] ?? 'Date',
      category: categoryIdx >= 0 ? headers[categoryIdx] : '(Auto)',
      payee: headers[payeeIdx] ?? 'Payee Name',
      amount: headers[amountIdx] ?? 'Amount(Rs)',
      amountUsd: amountUsdIdx >= 0 ? headers[amountUsdIdx] : null,
      currency: currencyIdx >= 0 ? headers[currencyIdx] : null,
      note1: note1Idx >= 0 ? headers[note1Idx] : null,
      note2: note2Idx >= 0 ? headers[note2Idx] : null,
    },
    toleranceDays,
    rows,
    newPayees: Array.from(newPayeesMap.values()),
    newCategories: Array.from(newCategoriesMap.values()),
    skippedMalformedRows,
  };
}
