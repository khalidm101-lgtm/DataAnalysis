import type {
  CategoryRow,
  DisplayCurrency,
  EnrichedTransaction,
  PayeeRow,
} from '../types/ledger';
import { parseNote2Value } from './note2Media';

export const CANONICAL_VEHICLE_PRESETS = [
  'Alto 1 (BND-263)',
  'Alto 2',
  'Alto 3 (BVH-869)',
  'Alto 4',
  'Alto Fleet (Shared)',
  'Honda BRV (DBB-429)',
  'Toyota Yaris (ATG-625)',
  'Toyota Yaris (BUY-651)',
  'Toyota Yaris (Shared)',
  'Fleet Pool (Unallocated)',
] as const;

export const VEHICLE_PLATE_MAP: Record<string, string> = {
  'Alto 1 (BND-263)': 'BND-263',
  'Alto 2': 'Alto VXR #2',
  'Alto 3 (BVH-869)': 'BVH-869',
  'Alto 4': 'Alto VXR #4',
  'Alto Fleet (Shared)': 'Alto Shared',
  'Honda BRV (DBB-429)': 'DBB-429',
  'Toyota Yaris (ATG-625)': 'ATG-625',
  'Toyota Yaris (BUY-651)': 'BUY-651',
  'Toyota Yaris (Shared)': 'Yaris Shared',
  'Fleet Pool (Unallocated)': 'Fleet Pool',
};

export const CAR_CATEGORY_NAMES = {
  investment: 'Car Investment',
  income: 'Car Income',
  maintenance: 'Car Maintenance',
} as const;

export const CAR_MAINTENANCE_SUBCATEGORY_NAMES = {
  oil_change: 'Car Maintenance - Oil Change',
  tires: 'Car Maintenance - Tires',
  battery: 'Car Maintenance - Battery',
  tracker: 'Car Maintenance - Tracker',
  repairs: 'Car Maintenance - Repairs',
  general_service: 'Car Maintenance - General Service',
} as const;

export type CarMaintenanceSubcategoryKey = keyof typeof CAR_MAINTENANCE_SUBCATEGORY_NAMES;

export interface CarCategorySpec {
  key: 'investment' | 'income' | 'maintenance';
  name: string;
  flowType: 'investment' | 'income' | 'expense';
  subCategory1: string;
  subCategory2: string;
  description: string;
}

export interface CarMaintenanceSubcategorySpec {
  key: CarMaintenanceSubcategoryKey;
  shortLabel: string;
  name: (typeof CAR_MAINTENANCE_SUBCATEGORY_NAMES)[CarMaintenanceSubcategoryKey];
  flowType: 'expense';
  subCategory1: 'Car Maintenance';
  subCategory2: string;
  description: string;
}

export const CAR_CATEGORY_SPECS: readonly CarCategorySpec[] = [
  {
    key: 'investment',
    name: CAR_CATEGORY_NAMES.investment,
    flowType: 'investment',
    subCategory1: 'Vehicle Business',
    subCategory2: 'CapEx / Asset',
    description:
      'Vehicle purchase price, down payments, initial registration/transfer, GPS tracker setup, major pre-service overhaul.',
  },
  {
    key: 'income',
    name: CAR_CATEGORY_NAMES.income,
    flowType: 'income',
    subCategory1: 'Vehicle Business',
    subCategory2: 'Fleet Revenue',
    description:
      'Weekly/monthly rent, Careem/Uber/Yango payouts, driver lease installments, and vehicle sale proceeds.',
  },
  {
    key: 'maintenance',
    name: CAR_CATEGORY_NAMES.maintenance,
    flowType: 'expense',
    subCategory1: 'Vehicle Business',
    subCategory2: 'OpEx & Repairs',
    description:
      'Parent maintenance bucket + subcategories (Oil Change, Tires, Battery, Tracker, Repairs, General Service).',
  },
] as const;

export const CAR_MAINTENANCE_SUBCATEGORY_SPECS: readonly CarMaintenanceSubcategorySpec[] = [
  {
    key: 'oil_change',
    shortLabel: 'Oil Change',
    name: CAR_MAINTENANCE_SUBCATEGORY_NAMES.oil_change,
    flowType: 'expense',
    subCategory1: 'Car Maintenance',
    subCategory2: 'Oil & Filter Service',
    description: 'Engine oil changes, oil/air filters, Mobil/Shell/Havoline/Zic/Caltex lube.',
  },
  {
    key: 'tires',
    shortLabel: 'Tires',
    name: CAR_MAINTENANCE_SUBCATEGORY_NAMES.tires,
    flowType: 'expense',
    subCategory1: 'Car Maintenance',
    subCategory2: 'Tires & Alignment',
    description: 'Car tyres/tires, wheel alignment, balancing, puncture repair, and rims.',
  },
  {
    key: 'battery',
    shortLabel: 'Battery',
    name: CAR_MAINTENANCE_SUBCATEGORY_NAMES.battery,
    flowType: 'expense',
    subCategory1: 'Car Maintenance',
    subCategory2: 'Battery & Electrical',
    description: 'Car battery replacement, AGS/Exide/Volta/Osaka/Daewoo battery, terminals.',
  },
  {
    key: 'tracker',
    shortLabel: 'Tracker',
    name: CAR_MAINTENANCE_SUBCATEGORY_NAMES.tracker,
    flowType: 'expense',
    subCategory1: 'Car Maintenance',
    subCategory2: 'GPS Tracker Fee',
    description: 'GPS vehicle tracker monthly/annual fee, TPL Trakker, SIM & monitoring renewal.',
  },
  {
    key: 'repairs',
    shortLabel: 'Repairs',
    name: CAR_MAINTENANCE_SUBCATEGORY_NAMES.repairs,
    flowType: 'expense',
    subCategory1: 'Car Maintenance',
    subCategory2: 'Mechanical & Body Repairs',
    description: 'Front disc, brakes, springs/suspension, axle bolts, goodee/bushes, AC, body & workshop repairs.',
  },
  {
    key: 'general_service',
    shortLabel: 'General Service',
    name: CAR_MAINTENANCE_SUBCATEGORY_NAMES.general_service,
    flowType: 'expense',
    subCategory1: 'Car Maintenance',
    subCategory2: 'Service, Wash & Tax',
    description: 'Routine servicing, tuning, car wash, detailing, token tax, fitness & general upkeep.',
  },
] as const;

const PERSONAL_NON_BUSINESS_VEHICLE_REGEX =
  /\b(?:usa[-\s]*)?toyota\s*camry(?:\s*2020)?\b|\bcamry\s*2020\b|\busa[-\s]*camry\b|\bcamry\b/i;

export function isPersonalUseVehicleText(text: string): boolean {
  if (!text) return false;
  return PERSONAL_NON_BUSINESS_VEHICLE_REGEX.test(text);
}

export function isPersonalUseVehiclePayee(
  payee: Pick<PayeeRow, 'PayeeName' | 'SubPayee1' | 'SubPayee2'> | undefined
): boolean {
  if (!payee) return false;
  return (
    isPersonalUseVehicleText(payee.PayeeName) ||
    isPersonalUseVehicleText(payee.SubPayee1) ||
    isPersonalUseVehicleText(payee.SubPayee2)
  );
}

export function isPersonalUseVehicleTx(
  tx: Pick<
    EnrichedTransaction,
    'PayeeName' | 'resolvedPayeeName' | 'resolvedPayeeSub1' | 'resolvedPayeeSub2' | 'Note1' | 'Note2'
  >
): boolean {
  if (
    isPersonalUseVehicleText(tx.resolvedPayeeName) ||
    isPersonalUseVehicleText(tx.resolvedPayeeSub1) ||
    isPersonalUseVehicleText(tx.resolvedPayeeSub2)
  ) {
    return true;
  }
  const isUnassigned = tx.PayeeName <= 0 || tx.resolvedPayeeName.startsWith('Unassigned');
  if (isUnassigned) {
    return (
      isPersonalUseVehicleText(tx.Note1) ||
      isPersonalUseVehicleText(parseNote2Value(tx.Note2).text)
    );
  }
  return false;
}

const VEHICLE_NAME_REGEX =
  /(?:^|[^a-z])cars?(?:$|[^a-z])|\bcar(?:rent|wash|serv|maint|tax|insur|tyre|tire|oil|track|batt|inv|inc|exp|fleet|pool|lease|sale|buy|park|rep)[a-z]*\b|\b(alto|yaris|brv|vxr|tyres?|tires?|oil\s*change|gps\s*tracker|car\s*(?:oil|tracker|battery)|civic|corolla|cultus|wagon\s*r|mehran|vehicle|fleet|careem|uber|yango)\b/i;
const PLATE_REGEX = /\b(bnd-263|bvh-869|dbb-429|buy-651|atg-625)\b/i;
const VEHICLE_CATEGORY_REGEX =
  /\b(car\s*-|car\s+investment|car\s+income|car\s+maintenance(?:\s*-\s*(?:oil\s*change|tires?|tyres?|battery|tracker|repairs?|general\s*service))?|car\s+tyres?|car\s+oil(?:\s*change)?|car\s+battery|car\s+tracker|car\s+repairs?|vehicle|fleet)\b/i;

export function isVehiclePayee(payee: PayeeRow): boolean {
  if (isPersonalUseVehiclePayee(payee)) return false;
  const typeLower = payee.Type.trim().toLowerCase();
  if (typeLower === 'vehicle' || typeLower === 'car') return true;
  const text = `${payee.PayeeName} ${payee.SubPayee1} ${payee.SubPayee2} ${payee.Type}`;
  return VEHICLE_NAME_REGEX.test(text) || PLATE_REGEX.test(text);
}

export function isVehicleCategoryName(categoryName: string): boolean {
  return VEHICLE_CATEGORY_REGEX.test(categoryName);
}

export function isCoreCarBusinessCategoryName(categoryName: string): boolean {
  const norm = categoryName.replace(/\s+/g, ' ').trim().toLowerCase();
  return (
    norm === 'car investment' ||
    norm === 'car income' ||
    norm === 'car maintenance'
  );
}

export function isCarMaintenanceSubcategoryName(categoryName: string): boolean {
  const norm = categoryName.replace(/\s+/g, ' ').trim().toLowerCase();
  return (
    norm === 'car maintenance - oil change' ||
    norm === 'car maintenance - tires' ||
    norm === 'car maintenance - battery' ||
    norm === 'car maintenance - tracker' ||
    norm === 'car maintenance - repairs' ||
    norm === 'car maintenance - general service' ||
    norm.startsWith('car maintenance - ') ||
    norm.startsWith('car maintenance:')
  );
}

export function isCarBusinessCategoryName(categoryName: string): boolean {
  return (
    isCoreCarBusinessCategoryName(categoryName) ||
    isCarMaintenanceSubcategoryName(categoryName)
  );
}

export function getCarMaintenanceSubcategoryKey(
  catOrName:
    | string
    | Pick<CategoryRow, 'CategoryName' | 'SubCategory1' | 'SubCategory2'>
    | undefined
): CarMaintenanceSubcategoryKey | null {
  if (!catOrName) return null;
  const catName = typeof catOrName === 'string' ? catOrName : catOrName.CategoryName;
  const norm = catName.replace(/\s+/g, ' ').trim().toLowerCase();
  const sub2 =
    typeof catOrName === 'string' ? '' : (catOrName.SubCategory2 ?? '').toLowerCase();
  const sub1 =
    typeof catOrName === 'string' ? '' : (catOrName.SubCategory1 ?? '').toLowerCase();

  const isMaintScoped =
    isCarMaintenanceSubcategoryName(norm) ||
    sub1 === 'car maintenance' ||
    norm === 'car tyres' ||
    norm === 'car tires' ||
    norm === 'car - tyres' ||
    norm === 'car - tires' ||
    norm === 'car battery' ||
    norm === 'car tracker' ||
    norm === 'car oil change' ||
    norm === 'car repairs';

  if (!isMaintScoped) return null;

  const hay = `${norm} ${sub2}`;
  if (/\b(tracker|trakker|gps)\b/i.test(hay)) return 'tracker';
  if (/\b(batter(?:y|ies))\b/i.test(hay)) return 'battery';
  if (/\b(tyres?|tires?)\b/i.test(hay)) return 'tires';
  if (/\b(oil(?:\s*change)?|lube|filter)\b/i.test(hay)) return 'oil_change';
  if (/\b(repairs?|mechanical|brake|disc|suspension)\b/i.test(hay)) return 'repairs';
  if (/\b(general\s*service|wash|detailing|tax)\b/i.test(hay)) return 'general_service';
  return null;
}

export function isCarMaintenanceCategory(
  cat: Pick<CategoryRow, 'CategoryID' | 'CategoryName' | 'ParentID' | 'SubCategory1'> | undefined,
  maintenanceParentId?: number
): boolean {
  if (!cat) return false;
  const norm = cat.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase();
  if (norm === 'car maintenance' || norm === 'car - maintenance') return true;
  if (maintenanceParentId && maintenanceParentId > 0 && cat.ParentID === maintenanceParentId) {
    return true;
  }
  if (cat.SubCategory1.trim().toLowerCase() === 'car maintenance') return true;
  return isCarMaintenanceSubcategoryName(norm);
}

export function classifyCarMaintenanceSubcategory(params: {
  payee?: PayeeRow;
  category?: CategoryRow;
  note1?: string;
  note2?: string;
}): {
  key: CarMaintenanceSubcategoryKey;
  spec: CarMaintenanceSubcategorySpec;
  matchedIn: 'category' | 'payee' | 'notes';
} | null {
  const { payee, category, note1 = '', note2 = '' } = params;
  const catText = category
    ? `${category.CategoryName} ${category.SubCategory1} ${category.SubCategory2}`
    : '';
  const payeeText = payee
    ? `${payee.PayeeName} ${payee.SubPayee1} ${payee.SubPayee2}`
    : '';
  const noteText = `${note1} ${parseNote2Value(note2).text}`;

  const detectKey = (txt: string): CarMaintenanceSubcategoryKey | null => {
    if (!txt.trim()) return null;
    if (/\b(tracker|trakker|gps|tracking)\b/i.test(txt)) return 'tracker';
    if (/\b(batter(?:y|ies)|ags|exide|volta|osaka|daewoo\s+battery)\b/i.test(txt)) {
      return 'battery';
    }
    if (
      /\b(tyres?|tires?|puncture|wheel\s*alignment|wheel\s*balanc(?:e|ing)|alignment|bridgestone|dunlop|yokohama|general\s+tyre)\b/i.test(
        txt
      )
    ) {
      return 'tires';
    }
    if (
      /\b(oil(?:\s*change)?|engine\s*oil|oil\s*filter|air\s*filter|ac\s*filter|mobil(?:\s*1)?|shell\s*helix|havoline|zic|caltex|total\s+quartz|lube|lubricant)\b/i.test(
        txt
      )
    ) {
      return 'oil_change';
    }
    if (
      /\b(repairs?|repaired|repairing|front\s*disc|disc(?:\s*set)?|brake(?:s|\s*pads?|\s*shoes?)?|spring(?:\s*ass(?:e)?mbly)?|ass(?:e)?mbly|ax(?:el|le)(?:\s*bolt)?|goodee|godee|bush(?:es|ing)?|suspension|shock(?:s|\s*absorber)?|clutch|pressure\s*plate|radiator|alternator|starter|compressor|ac\s*(?:gas|repair|service|work)|dent(?:ing)?|paint(?:ing)?|bumper|windscreen|windshield|headlight|taillight|side\s*mirror|mirror|silencer|exhaust|gearbox|transmission|bearing|tie\s*rod|ball\s*joint|wiper|horn|wiring|electrical|mechanic|workshop|overhaul)\b/i.test(
        txt
      )
    ) {
      return 'repairs';
    }
    if (
      /\b(general\s*service|car\s*wash|wash(?:ing)?|detailing|polish|wax|tuning|inspection|token\s*tax|e-?tag|etag|fitness|passing|insurance)\b/i.test(
        txt
      )
    ) {
      return 'general_service';
    }
    return null;
  };

  // Priority: Category -> Payee -> Notes
  const fromCat = detectKey(catText);
  if (fromCat) {
    const spec = CAR_MAINTENANCE_SUBCATEGORY_SPECS.find((s) => s.key === fromCat)!;
    return { key: fromCat, spec, matchedIn: 'category' };
  }
  const fromPayee = detectKey(payeeText);
  if (fromPayee) {
    const spec = CAR_MAINTENANCE_SUBCATEGORY_SPECS.find((s) => s.key === fromPayee)!;
    return { key: fromPayee, spec, matchedIn: 'payee' };
  }
  const fromNotes = detectKey(noteText);
  if (fromNotes) {
    const spec = CAR_MAINTENANCE_SUBCATEGORY_SPECS.find((s) => s.key === fromNotes)!;
    return { key: fromNotes, spec, matchedIn: 'notes' };
  }

  return null;
}

export function isCarPayeeRecord(
  payee: Pick<
    PayeeRow,
    'PayeeName' | 'Type' | 'SubPayee1' | 'SubPayee2' | 'PayeeCategory' | 'PayeeCategoryTags'
  >,
  categories: CategoryRow[]
): boolean {
  if (isPersonalUseVehiclePayee(payee)) return false;
  const typeLower = payee.Type.trim().toLowerCase();
  if (typeLower === 'vehicle' || typeLower === 'car') return true;
  const text = `${payee.PayeeName} ${payee.SubPayee1} ${payee.SubPayee2} ${payee.Type}`;
  if (
    VEHICLE_NAME_REGEX.test(text) ||
    PLATE_REGEX.test(text) ||
    hasNumberPlateInPayeeName(payee.PayeeName)
  ) {
    return true;
  }

  const catMap = new Map(categories.map((c) => [c.CategoryID, c]));
  if (payee.PayeeCategory > 0) {
    const defCat = catMap.get(payee.PayeeCategory);
    if (
      defCat &&
      (isCarBusinessCategoryName(defCat.CategoryName) || isVehicleCategoryName(defCat.CategoryName))
    ) {
      return true;
    }
  }

  for (const tagId of payee.PayeeCategoryTags ?? []) {
    const tagCat = catMap.get(tagId);
    if (
      tagCat &&
      (isCarBusinessCategoryName(tagCat.CategoryName) || isVehicleCategoryName(tagCat.CategoryName))
    ) {
      return true;
    }
  }

  return false;
}

export function findCarIncomeCategoryId(categories: CategoryRow[]): number {
  const exact = categories.find(
    (c) => c.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase() === 'car income'
  );
  if (exact) return exact.CategoryID;

  const fallback = categories.find(
    (c) =>
      c.FlowType === 'income' &&
      /\b(car|vehicle|fleet)\b/i.test(`${c.CategoryName} ${c.SubCategory1} ${c.SubCategory2}`)
  );
  return fallback?.CategoryID ?? 0;
}

export function extractPlateFromName(vehicleName: string): string {
  if (VEHICLE_PLATE_MAP[vehicleName]) return VEHICLE_PLATE_MAP[vehicleName];
  const paren = /\(([^)]+)\)/.exec(vehicleName);
  if (paren) return paren[1].trim();
  const plate = /\b([A-Z]{2,4}-\d{3,4})\b/i.exec(vehicleName);
  return plate ? plate[1].toUpperCase() : '';
}

const PAYEE_NAME_PLATE_REGEX =
  /\b(?:bnd-263|bvh-869|dbb-429|buy-651|atg-625|(?!20\d{2}\b|19\d{2}\b)[A-Za-z]{2,4}-\d{2,4}|[A-Za-z]{2,3}\s+(?!20\d{2}\b|19\d{2}\b)\d{3,4})\b/i;

export function extractPlateFromPayeeName(payeeName: string): string {
  const match = PAYEE_NAME_PLATE_REGEX.exec(payeeName);
  return match ? match[0].replace(/\s+/g, ' ').trim().toUpperCase() : '';
}

export function hasNumberPlateInPayeeName(payeeName: string): boolean {
  return PAYEE_NAME_PLATE_REGEX.test(payeeName);
}

export function isVehiclePayeeWithNumberPlate(
  payee: PayeeRow,
  categoriesById?: Map<number, CategoryRow>,
  txCategoryIdsForPayee?: Set<number>
): boolean {
  if (isPersonalUseVehiclePayee(payee)) return false;
  if (!hasNumberPlateInPayeeName(payee.PayeeName)) return false;
  if (isVehiclePayee(payee)) return true;

  if (categoriesById && payee.PayeeCategory > 0) {
    const defCat = categoriesById.get(payee.PayeeCategory);
    if (
      defCat &&
      (isVehicleCategoryName(defCat.CategoryName) || isCarBusinessCategoryName(defCat.CategoryName))
    ) {
      return true;
    }
  }

  if (categoriesById && txCategoryIdsForPayee) {
    for (const cid of txCategoryIdsForPayee) {
      const c = categoriesById.get(cid);
      if (
        c &&
        (isVehicleCategoryName(c.CategoryName) || isCarBusinessCategoryName(c.CategoryName))
      ) {
        return true;
      }
    }
  }

  return false;
}

export function isAltoSharedFleetName(name: string): boolean {
  const cleanName = name.replace(/\s+/g, ' ').trim();
  const lower = cleanName.toLowerCase();
  if (!lower.includes('alto') && !lower.includes('vxr')) return false;

  const hasExplicitPlate =
    lower.includes('bnd-263') ||
    lower.includes('bvh-869') ||
    hasNumberPlateInPayeeName(cleanName);
  if (hasExplicitPlate) return false;

  return (
    /\b(income|shared|fleet|pool)\b/i.test(lower) ||
    /\bcars\b/i.test(lower) ||
    /\bcar\s*(?:-|–)?\s*(?:inc|income)\b/i.test(lower) ||
    /\b(?:1|2|3|4|one|two|three|four)\s*[-–]?\s*alto\b/i.test(lower) ||
    /\balto\s*(?:1|2|3|4|one|two|three|four)\s*cars?\b/i.test(lower) ||
    /\b1\s*[-–to]+\s*4\b/i.test(lower)
  );
}

export function isYarisSharedFleetName(name: string): boolean {
  const cleanName = name.replace(/\s+/g, ' ').trim();
  const lower = cleanName.toLowerCase();
  if (!lower.includes('yaris')) return false;

  const hasExplicitPlate =
    lower.includes('buy-651') ||
    lower.includes('atg-625') ||
    hasNumberPlateInPayeeName(cleanName);
  if (hasExplicitPlate) return false;

  return (
    /\b(?:2|two)\s*(?:yaris\s*)?cars?\b/i.test(lower) ||
    /\b(?:income|shared|fleet|pool|comission|commission)\b/i.test(lower) ||
    !/\b(name\s*change|tracker)\b/i.test(lower)
  );
}

export function inferCanonicalVehicleFromName(payeeName: string, fallbackId?: number): {
  vehicleName: string;
  plateOrTag: string;
} {
  const cleanName = payeeName.replace(/\s+/g, ' ').trim();
  const lower = cleanName.toLowerCase();

  // Alto units & shared 1-4 Alto Car Income pool
  if (lower.includes('alto') || lower.includes('vxr')) {
    if (lower.includes('bnd-263')) {
      return { vehicleName: 'Alto 1 (BND-263)', plateOrTag: 'BND-263' };
    }
    if (lower.includes('bvh-869')) {
      return { vehicleName: 'Alto 3 (BVH-869)', plateOrTag: 'BVH-869' };
    }
    if (isAltoSharedFleetName(cleanName)) {
      return { vehicleName: 'Alto Fleet (Shared)', plateOrTag: 'Alto Shared' };
    }
    const namedPlate = extractPlateFromPayeeName(cleanName);
    if (namedPlate) {
      return { vehicleName: `Alto (${namedPlate})`, plateOrTag: namedPlate };
    }
    if (/\b1\b/.test(lower) || /-\s*1\s*-/.test(lower)) {
      return { vehicleName: 'Alto 1 (BND-263)', plateOrTag: 'BND-263' };
    }
    if (/\b2\b/.test(lower) || /-\s*2\s*-/.test(lower)) {
      return { vehicleName: 'Alto 2', plateOrTag: 'Alto VXR #2' };
    }
    if (/\b3\b/.test(lower) || /-\s*3\s*-/.test(lower)) {
      return { vehicleName: 'Alto 3 (BVH-869)', plateOrTag: 'BVH-869' };
    }
    if (/\b4\b/.test(lower) || /-\s*4\s*-/.test(lower)) {
      return { vehicleName: 'Alto 4', plateOrTag: 'Alto VXR #4' };
    }
    return {
      vehicleName: 'Alto Fleet (Shared)',
      plateOrTag: 'Alto Shared',
    };
  }

  // Honda BRV
  if (lower.includes('brv') || lower.includes('dbb-429')) {
    return { vehicleName: 'Honda BRV (DBB-429)', plateOrTag: 'DBB-429' };
  }

  // Toyota Yaris variants (including "Yaris 2 Cars" shared fleet)
  if (lower.includes('yaris')) {
    if (lower.includes('buy-651')) {
      return {
        vehicleName: 'Toyota Yaris (BUY-651)',
        plateOrTag: 'BUY-651',
      };
    }
    if (
      lower.includes('atg-625') ||
      lower.includes('name change') ||
      lower.includes('tracker')
    ) {
      return {
        vehicleName: 'Toyota Yaris (ATG-625)',
        plateOrTag: 'ATG-625',
      };
    }
    const namedPlate = extractPlateFromPayeeName(cleanName);
    if (namedPlate) {
      return {
        vehicleName: `Toyota Yaris (${namedPlate})`,
        plateOrTag: namedPlate,
      };
    }
    if (isYarisSharedFleetName(cleanName)) {
      return {
        vehicleName: 'Toyota Yaris (Shared)',
        plateOrTag: 'Yaris Shared',
      };
    }
    return {
      vehicleName: 'Toyota Yaris (Shared)',
      plateOrTag: 'Yaris Shared',
    };
  }

  // Pooled fleet income
  if (/\bcars?\s*-\s*income\b/i.test(lower) || lower === 'cars income') {
    return {
      vehicleName: 'Fleet Pool (Unallocated)',
      plateOrTag: 'Fleet Pool',
    };
  }

  return {
    vehicleName: cleanName || (fallbackId ? `Vehicle #${fallbackId}` : 'Fleet Pool (Unallocated)'),
    plateOrTag: extractPlateFromName(cleanName),
  };
}

export function inferCanonicalVehicle(payee: PayeeRow): {
  vehicleName: string;
  plateOrTag: string;
  isExplicitlyUnified: boolean;
} {
  if (payee.Type.trim().toLowerCase() === 'vehicle' && payee.SubPayee1.trim()) {
    const vName = payee.SubPayee1.trim();
    return {
      vehicleName: vName,
      plateOrTag: payee.SubPayee2.trim() || extractPlateFromName(vName),
      isExplicitlyUnified: true,
    };
  }

  const inferred = inferCanonicalVehicleFromName(payee.PayeeName, payee.PayeeID);
  return {
    vehicleName: inferred.vehicleName,
    plateOrTag: inferred.plateOrTag,
    isExplicitlyUnified: false,
  };
}

export function inferVehicleForOrphanCarTx(tx: EnrichedTransaction): string | null {
  if (isPersonalUseVehicleTx(tx)) return null;
  const isUnassigned = tx.PayeeName <= 0 || tx.resolvedPayeeName.startsWith('Unassigned');
  if (!isUnassigned) return null;

  const noteText = `${tx.Note1} ${parseNote2Value(tx.Note2).text}`.toLowerCase();
  const catText = tx.resolvedCategoryName.toLowerCase();
  const isCarTx =
    isVehicleCategoryName(tx.resolvedCategoryName) ||
    /\b(car|battery|tyre|tire|brv|alto|yaris|vxr)\b/i.test(noteText);

  if (!isCarTx) return null;

  if (noteText.includes('brv') || noteText.includes('dbb-429')) {
    return 'Honda BRV (DBB-429)';
  }
  if (noteText.includes('bnd-263')) {
    return 'Alto 1 (BND-263)';
  }
  if (noteText.includes('bvh-869')) {
    return 'Alto 3 (BVH-869)';
  }
  if (isAltoSharedFleetName(noteText)) {
    return 'Alto Fleet (Shared)';
  }
  if (noteText.includes('alto 1')) return 'Alto 1 (BND-263)';
  if (noteText.includes('alto 3')) return 'Alto 3 (BVH-869)';
  if (noteText.includes('alto 2')) return 'Alto 2';
  if (noteText.includes('alto 4')) return 'Alto 4';
  if (noteText.includes('alto')) return 'Alto Fleet (Shared)';
  if (noteText.includes('buy-651')) return 'Toyota Yaris (BUY-651)';
  if (noteText.includes('atg-625')) return 'Toyota Yaris (ATG-625)';
  if (noteText.includes('yaris')) return 'Toyota Yaris (Shared)';
  if (catText.includes('tyre') || catText.includes('tire')) {
    return 'Fleet Pool (Unallocated)';
  }
  return 'Fleet Pool (Unallocated)';
}

export interface DetectedVehiclePayee {
  payee: PayeeRow;
  txCount: number;
  incomePkr: number;
  expensePkr: number;
  investmentPkr: number;
  incomeUsd: number;
  expenseUsd: number;
  investmentUsd: number;
  categoriesUsed: string[];
  suggestedVehicle: string;
  suggestedVehicleByRule: string;
  suggestedPlate: string;
  isExplicitlyUnified: boolean;
}

export interface UnassignedCarTransaction {
  tx: EnrichedTransaction;
  suggestedVehicle: string;
}

export interface FleetAnalysisResult {
  detectedPayees: DetectedVehiclePayee[];
  unassignedCarTxs: UnassignedCarTransaction[];
  canonicalVehicleOptions: string[];
  fragmentationSummary: {
    totalVehiclePayees: number;
    distinctCanonicalVehicles: number;
    unmergedVehicles: number;
    unassignedCarTxCount: number;
    needsUnification: boolean;
  };
}

export function analyzeFleetAndPayees(
  transactions: EnrichedTransaction[],
  payees: PayeeRow[],
  categories: CategoryRow[]
): FleetAnalysisResult {
  const categoryMap = new Map(categories.map((c) => [c.CategoryID, c]));

  // Find any payees referenced by vehicle-category transactions even if payee name is ambiguous
  const payeeIdsUsedInCarCategories = new Set<number>();
  const txByPayee = new Map<number, EnrichedTransaction[]>();
  const unassignedCarTxs: UnassignedCarTransaction[] = [];

  for (const tx of transactions) {
    if (isPersonalUseVehicleTx(tx)) continue;
    if (tx.PayeeName > 0) {
      const list = txByPayee.get(tx.PayeeName);
      if (list) list.push(tx);
      else txByPayee.set(tx.PayeeName, [tx]);

      const cat = categoryMap.get(tx.Category);
      if (cat && isVehicleCategoryName(cat.CategoryName)) {
        payeeIdsUsedInCarCategories.add(tx.PayeeName);
      }
    }

    const orphanSuggestion = inferVehicleForOrphanCarTx(tx);
    if (orphanSuggestion) {
      unassignedCarTxs.push({ tx, suggestedVehicle: orphanSuggestion });
    }
  }

  const detectedPayees: DetectedVehiclePayee[] = [];

  for (const p of payees) {
    if (isPersonalUseVehiclePayee(p)) continue;
    if (!isVehiclePayee(p) && !payeeIdsUsedInCarCategories.has(p.PayeeID)) {
      continue;
    }

    const txs = txByPayee.get(p.PayeeID) ?? [];
    let incomePkr = 0;
    let expensePkr = 0;
    let investmentPkr = 0;
    let incomeUsd = 0;
    let expenseUsd = 0;
    let investmentUsd = 0;
    const catSet = new Set<string>();

    for (const tx of txs) {
      catSet.add(tx.resolvedCategoryName);
      const pkr = Math.abs(tx.Amount);
      const usd = Math.abs(tx.AmountInDollar);
      if (tx.flowType === 'income') {
        incomePkr += pkr;
        incomeUsd += usd;
      } else if (tx.flowType === 'investment') {
        investmentPkr += pkr;
        investmentUsd += usd;
      } else {
        expensePkr += pkr;
        expenseUsd += usd;
      }
    }

    const inferred = inferCanonicalVehicle(p);
    const byRule = inferCanonicalVehicleFromName(p.PayeeName, p.PayeeID);
    detectedPayees.push({
      payee: p,
      txCount: txs.length,
      incomePkr,
      expensePkr,
      investmentPkr,
      incomeUsd,
      expenseUsd,
      investmentUsd,
      categoriesUsed: Array.from(catSet),
      suggestedVehicle: inferred.vehicleName,
      suggestedVehicleByRule: byRule.vehicleName,
      suggestedPlate: inferred.plateOrTag,
      isExplicitlyUnified: inferred.isExplicitlyUnified,
    });
  }

  // Build fragmentation summary
  const byVehicle = new Map<string, DetectedVehiclePayee[]>();
  for (const dp of detectedPayees) {
    const arr = byVehicle.get(dp.suggestedVehicle);
    if (arr) arr.push(dp);
    else byVehicle.set(dp.suggestedVehicle, [dp]);
  }

  let unmergedVehicles = 0;
  for (const group of byVehicle.values()) {
    const allUnified =
      group.length === 1 && group[0].isExplicitlyUnified;
    if (!allUnified) {
      unmergedVehicles += 1;
    }
  }

  const canonicalOptionSet = new Set<string>(CANONICAL_VEHICLE_PRESETS);
  for (const dp of detectedPayees) canonicalOptionSet.add(dp.suggestedVehicle);
  for (const u of unassignedCarTxs) canonicalOptionSet.add(u.suggestedVehicle);

  const needsUnification =
    unassignedCarTxs.length > 0 ||
    detectedPayees.length > byVehicle.size ||
    detectedPayees.some((dp) => !dp.isExplicitlyUnified);

  return {
    detectedPayees,
    unassignedCarTxs,
    canonicalVehicleOptions: Array.from(canonicalOptionSet),
    fragmentationSummary: {
      totalVehiclePayees: detectedPayees.length,
      distinctCanonicalVehicles: byVehicle.size,
      unmergedVehicles,
      unassignedCarTxCount: unassignedCarTxs.length,
      needsUnification,
    },
  };
}

export interface CarMaintenanceBreakdown {
  oilChangePkr: number;
  oilChangeUsd: number;
  tiresPkr: number;
  tiresUsd: number;
  batteryPkr: number;
  batteryUsd: number;
  trackerPkr: number;
  trackerUsd: number;
  repairsPkr: number;
  repairsUsd: number;
  generalServicePkr: number;
  generalServiceUsd: number;
  generalMaintPkr: number;
  generalMaintUsd: number;
}

export function createEmptyMaintenanceBreakdown(): CarMaintenanceBreakdown {
  return {
    oilChangePkr: 0,
    oilChangeUsd: 0,
    tiresPkr: 0,
    tiresUsd: 0,
    batteryPkr: 0,
    batteryUsd: 0,
    trackerPkr: 0,
    trackerUsd: 0,
    repairsPkr: 0,
    repairsUsd: 0,
    generalServicePkr: 0,
    generalServiceUsd: 0,
    generalMaintPkr: 0,
    generalMaintUsd: 0,
  };
}

function addToMaintenanceBreakdown(
  target: CarMaintenanceBreakdown,
  source: CarMaintenanceBreakdown
): void {
  target.oilChangePkr += source.oilChangePkr;
  target.oilChangeUsd += source.oilChangeUsd;
  target.tiresPkr += source.tiresPkr;
  target.tiresUsd += source.tiresUsd;
  target.batteryPkr += source.batteryPkr;
  target.batteryUsd += source.batteryUsd;
  target.trackerPkr += source.trackerPkr;
  target.trackerUsd += source.trackerUsd;
  target.repairsPkr += source.repairsPkr;
  target.repairsUsd += source.repairsUsd;
  target.generalServicePkr += source.generalServicePkr;
  target.generalServiceUsd += source.generalServiceUsd;
  target.generalMaintPkr += source.generalMaintPkr;
  target.generalMaintUsd += source.generalMaintUsd;
}

export interface PerCarPnlRow {
  vehicleName: string;
  plateOrTag: string;
  sourcePayees: PayeeRow[];
  payeeIds: number[];
  isUnified: boolean;
  txCount: number;
  unassignedTxCount: number;
  income: number;
  incomePkr: number;
  incomeUsd: number;
  operatingExpense: number;
  operatingExpensePkr: number;
  operatingExpenseUsd: number;
  maintenanceBreakdown: CarMaintenanceBreakdown;
  netOperatingPnl: number;
  netOperatingPnlPkr: number;
  netOperatingPnlUsd: number;
  marginPct: number | null;
  investmentCapex: number;
  investmentCapexPkr: number;
  investmentCapexUsd: number;
  paybackPct: number | null;
  firstDate: string;
  lastDate: string;
}

export interface FleetFamilySubtotal {
  id: 'alto' | 'yaris';
  label: string;
  memberVehicles: string[];
  payeeIds: number[];
  groupCount: number;
  txCount: number;
  income: number;
  incomePkr: number;
  incomeUsd: number;
  operatingExpense: number;
  operatingExpensePkr: number;
  operatingExpenseUsd: number;
  maintenanceBreakdown: CarMaintenanceBreakdown;
  netOperatingPnl: number;
  netOperatingPnlPkr: number;
  netOperatingPnlUsd: number;
  marginPct: number | null;
  investmentCapex: number;
  investmentCapexPkr: number;
  investmentCapexUsd: number;
  paybackPct: number | null;
}

export interface FleetPnlSummary {
  rows: PerCarPnlRow[];
  familySubtotals: FleetFamilySubtotal[];
  totals: {
    vehicleCount: number;
    txCount: number;
    income: number;
    incomePkr: number;
    incomeUsd: number;
    operatingExpense: number;
    operatingExpensePkr: number;
    operatingExpenseUsd: number;
    maintenanceBreakdown: CarMaintenanceBreakdown;
    netOperatingPnl: number;
    netOperatingPnlPkr: number;
    netOperatingPnlUsd: number;
    investmentCapex: number;
    investmentCapexPkr: number;
    investmentCapexUsd: number;
    marginPct: number | null;
  };
}

export function computePerCarPnl(
  transactions: EnrichedTransaction[],
  payees: PayeeRow[],
  categories: CategoryRow[],
  displayCurrency: DisplayCurrency
): FleetPnlSummary {
  const categoryMap = new Map(categories.map((c) => [c.CategoryID, c]));
  const payeeMap = new Map(payees.map((p) => [p.PayeeID, p]));

  const carCategoryIds = new Set(
    categories
      .filter((c) => isVehicleCategoryName(c.CategoryName) || isCarBusinessCategoryName(c.CategoryName))
      .map((c) => c.CategoryID)
  );
  const payeeIdsWithCarCategory = new Set<number>();
  for (const tx of transactions) {
    if (isPersonalUseVehicleTx(tx)) continue;
    if (tx.PayeeName > 0 && carCategoryIds.has(tx.Category)) {
      payeeIdsWithCarCategory.add(tx.PayeeName);
    }
  }

  const vehicleInfoByPayeeId = new Map<
    number,
    { vehicleName: string; plateOrTag: string; isExplicitlyUnified: boolean }
  >();
  for (const p of payees) {
    if (isPersonalUseVehiclePayee(p)) continue;
    if (isVehiclePayee(p) || payeeIdsWithCarCategory.has(p.PayeeID)) {
      vehicleInfoByPayeeId.set(p.PayeeID, inferCanonicalVehicle(p));
    }
  }

  interface MutableBucket {
    vehicleName: string;
    plateOrTag: string;
    payeeMap: Map<number, PayeeRow>;
    allExplicitlyUnified: boolean;
    txCount: number;
    unassignedTxCount: number;
    income: number;
    incomePkr: number;
    incomeUsd: number;
    operatingExpense: number;
    operatingExpensePkr: number;
    operatingExpenseUsd: number;
    maintenanceBreakdown: CarMaintenanceBreakdown;
    investmentCapex: number;
    investmentCapexPkr: number;
    investmentCapexUsd: number;
    firstDate: string;
    lastDate: string;
  }

  const buckets = new Map<string, MutableBucket>();

  const getOrCreateBucket = (vehicleName: string, plateOrTag: string): MutableBucket => {
    let b = buckets.get(vehicleName);
    if (!b) {
      b = {
        vehicleName,
        plateOrTag,
        payeeMap: new Map(),
        allExplicitlyUnified: true,
        txCount: 0,
        unassignedTxCount: 0,
        income: 0,
        incomePkr: 0,
        incomeUsd: 0,
        operatingExpense: 0,
        operatingExpensePkr: 0,
        operatingExpenseUsd: 0,
        maintenanceBreakdown: createEmptyMaintenanceBreakdown(),
        investmentCapex: 0,
        investmentCapexPkr: 0,
        investmentCapexUsd: 0,
        firstDate: '',
        lastDate: '',
      };
      buckets.set(vehicleName, b);
    }
    return b;
  };

  for (const tx of transactions) {
    if (isPersonalUseVehicleTx(tx)) continue;
    const pkrVal = Math.abs(tx.Amount);
    const usdVal = Math.abs(tx.AmountInDollar);
    const val = displayCurrency === 'PKR' ? pkrVal : usdVal;
    let targetVehicle: string | null = null;
    let targetPlate = '';
    let isOrphan = false;

    if (tx.PayeeName > 0 && vehicleInfoByPayeeId.has(tx.PayeeName)) {
      const info = vehicleInfoByPayeeId.get(tx.PayeeName)!;
      targetVehicle = info.vehicleName;
      targetPlate = info.plateOrTag;
    } else if (tx.PayeeName > 0 && carCategoryIds.has(tx.Category)) {
      const p = payeeMap.get(tx.PayeeName);
      if (p) {
        const info = inferCanonicalVehicle(p);
        targetVehicle = info.vehicleName;
        targetPlate = info.plateOrTag;
      }
    } else {
      const orphanVehicle = inferVehicleForOrphanCarTx(tx);
      if (orphanVehicle) {
        targetVehicle = orphanVehicle;
        targetPlate = extractPlateFromName(orphanVehicle);
        isOrphan = true;
      }
    }

    if (!targetVehicle) continue;

    const bucket = getOrCreateBucket(targetVehicle, targetPlate);
    if (isOrphan) {
      bucket.unassignedTxCount += 1;
      bucket.allExplicitlyUnified = false;
    } else if (tx.PayeeName > 0) {
      const p = payeeMap.get(tx.PayeeName);
      if (p) {
        bucket.payeeMap.set(p.PayeeID, p);
        const info = vehicleInfoByPayeeId.get(p.PayeeID);
        if (!info?.isExplicitlyUnified) {
          bucket.allExplicitlyUnified = false;
        }
      }
    }

    bucket.txCount += 1;
    if (!bucket.firstDate || tx.TransDate < bucket.firstDate) bucket.firstDate = tx.TransDate;
    if (!bucket.lastDate || tx.TransDate > bucket.lastDate) bucket.lastDate = tx.TransDate;

    if (tx.flowType === 'income') {
      bucket.income += val;
      bucket.incomePkr += pkrVal;
      bucket.incomeUsd += usdVal;
    } else if (tx.flowType === 'investment') {
      bucket.investmentCapex += val;
      bucket.investmentCapexPkr += pkrVal;
      bucket.investmentCapexUsd += usdVal;
    } else if (tx.flowType === 'expense') {
      bucket.operatingExpense += val;
      bucket.operatingExpensePkr += pkrVal;
      bucket.operatingExpenseUsd += usdVal;

      const txCat = categoryMap.get(tx.Category);
      const subKey = getCarMaintenanceSubcategoryKey(txCat ?? tx.resolvedCategoryName);
      if (subKey === 'oil_change') {
        bucket.maintenanceBreakdown.oilChangePkr += pkrVal;
        bucket.maintenanceBreakdown.oilChangeUsd += usdVal;
      } else if (subKey === 'tires') {
        bucket.maintenanceBreakdown.tiresPkr += pkrVal;
        bucket.maintenanceBreakdown.tiresUsd += usdVal;
      } else if (subKey === 'battery') {
        bucket.maintenanceBreakdown.batteryPkr += pkrVal;
        bucket.maintenanceBreakdown.batteryUsd += usdVal;
      } else if (subKey === 'tracker') {
        bucket.maintenanceBreakdown.trackerPkr += pkrVal;
        bucket.maintenanceBreakdown.trackerUsd += usdVal;
      } else if (subKey === 'repairs') {
        bucket.maintenanceBreakdown.repairsPkr += pkrVal;
        bucket.maintenanceBreakdown.repairsUsd += usdVal;
      } else if (subKey === 'general_service') {
        bucket.maintenanceBreakdown.generalServicePkr += pkrVal;
        bucket.maintenanceBreakdown.generalServiceUsd += usdVal;
      } else {
        bucket.maintenanceBreakdown.generalMaintPkr += pkrVal;
        bucket.maintenanceBreakdown.generalMaintUsd += usdVal;
      }
    }
  }

  const rows: PerCarPnlRow[] = Array.from(buckets.values()).map((b) => {
    const netOperatingPnl = b.income - b.operatingExpense;
    const netOperatingPnlPkr = b.incomePkr - b.operatingExpensePkr;
    const netOperatingPnlUsd = b.incomeUsd - b.operatingExpenseUsd;
    const marginPct = b.income > 0 ? (netOperatingPnl / b.income) * 100 : null;
    const paybackPct = b.investmentCapex > 0 ? (netOperatingPnl / b.investmentCapex) * 100 : null;
    const sourcePayees = Array.from(b.payeeMap.values());
    return {
      vehicleName: b.vehicleName,
      plateOrTag: b.plateOrTag,
      sourcePayees,
      payeeIds: sourcePayees.map((p) => p.PayeeID),
      isUnified:
        b.allExplicitlyUnified && sourcePayees.length === 1 && b.unassignedTxCount === 0,
      txCount: b.txCount,
      unassignedTxCount: b.unassignedTxCount,
      income: b.income,
      incomePkr: b.incomePkr,
      incomeUsd: b.incomeUsd,
      operatingExpense: b.operatingExpense,
      operatingExpensePkr: b.operatingExpensePkr,
      operatingExpenseUsd: b.operatingExpenseUsd,
      maintenanceBreakdown: b.maintenanceBreakdown,
      netOperatingPnl,
      netOperatingPnlPkr,
      netOperatingPnlUsd,
      marginPct,
      investmentCapex: b.investmentCapex,
      investmentCapexPkr: b.investmentCapexPkr,
      investmentCapexUsd: b.investmentCapexUsd,
      paybackPct,
      firstDate: b.firstDate,
      lastDate: b.lastDate,
    };
  });

  // Sort: named vehicles by Net Operating P&L descending (or activity), shared/pool at bottom
  rows.sort((a, b) => {
    const aIsPool = a.vehicleName.includes('Pool') || a.vehicleName.includes('Shared');
    const bIsPool = b.vehicleName.includes('Pool') || b.vehicleName.includes('Shared');
    if (aIsPool !== bIsPool) return aIsPool ? 1 : -1;
    if (b.netOperatingPnl !== a.netOperatingPnl) return b.netOperatingPnl - a.netOperatingPnl;
    return b.income - a.income;
  });

  const totalIncome = rows.reduce((s, r) => s + r.income, 0);
  const totalIncomePkr = rows.reduce((s, r) => s + r.incomePkr, 0);
  const totalIncomeUsd = rows.reduce((s, r) => s + r.incomeUsd, 0);
  const totalOpEx = rows.reduce((s, r) => s + r.operatingExpense, 0);
  const totalOpExPkr = rows.reduce((s, r) => s + r.operatingExpensePkr, 0);
  const totalOpExUsd = rows.reduce((s, r) => s + r.operatingExpenseUsd, 0);
  const totalBreakdown = createEmptyMaintenanceBreakdown();
  for (const r of rows) addToMaintenanceBreakdown(totalBreakdown, r.maintenanceBreakdown);
  const totalNetPnl = totalIncome - totalOpEx;
  const totalNetPnlPkr = totalIncomePkr - totalOpExPkr;
  const totalNetPnlUsd = totalIncomeUsd - totalOpExUsd;
  const totalCapex = rows.reduce((s, r) => s + r.investmentCapex, 0);
  const totalCapexPkr = rows.reduce((s, r) => s + r.investmentCapexPkr, 0);
  const totalCapexUsd = rows.reduce((s, r) => s + r.investmentCapexUsd, 0);
  const totalTxCount = rows.reduce((s, r) => s + r.txCount, 0);

  const buildFamilySubtotal = (
    id: 'alto' | 'yaris',
    label: string,
    predicate: (r: PerCarPnlRow) => boolean
  ): FleetFamilySubtotal | null => {
    const matched = rows.filter(predicate);
    if (matched.length === 0) return null;

    const txCount = matched.reduce((s, r) => s + r.txCount, 0);
    const income = matched.reduce((s, r) => s + r.income, 0);
    const incomePkr = matched.reduce((s, r) => s + r.incomePkr, 0);
    const incomeUsd = matched.reduce((s, r) => s + r.incomeUsd, 0);
    const operatingExpense = matched.reduce((s, r) => s + r.operatingExpense, 0);
    const operatingExpensePkr = matched.reduce((s, r) => s + r.operatingExpensePkr, 0);
    const operatingExpenseUsd = matched.reduce((s, r) => s + r.operatingExpenseUsd, 0);
    const famBreakdown = createEmptyMaintenanceBreakdown();
    for (const r of matched) addToMaintenanceBreakdown(famBreakdown, r.maintenanceBreakdown);
    const netOperatingPnl = income - operatingExpense;
    const netOperatingPnlPkr = incomePkr - operatingExpensePkr;
    const netOperatingPnlUsd = incomeUsd - operatingExpenseUsd;
    const investmentCapex = matched.reduce((s, r) => s + r.investmentCapex, 0);
    const investmentCapexPkr = matched.reduce((s, r) => s + r.investmentCapexPkr, 0);
    const investmentCapexUsd = matched.reduce((s, r) => s + r.investmentCapexUsd, 0);
    const payeeIds = Array.from(new Set(matched.flatMap((r) => r.payeeIds)));

    return {
      id,
      label,
      memberVehicles: matched.map((r) => r.vehicleName),
      payeeIds,
      groupCount: matched.length,
      txCount,
      income,
      incomePkr,
      incomeUsd,
      operatingExpense,
      operatingExpensePkr,
      operatingExpenseUsd,
      maintenanceBreakdown: famBreakdown,
      netOperatingPnl,
      netOperatingPnlPkr,
      netOperatingPnlUsd,
      marginPct: income > 0 ? (netOperatingPnl / income) * 100 : null,
      investmentCapex,
      investmentCapexPkr,
      investmentCapexUsd,
      paybackPct: investmentCapex > 0 ? (netOperatingPnl / investmentCapex) * 100 : null,
    };
  };

  const isAltoRow = (r: PerCarPnlRow) => {
    const hay = `${r.vehicleName} ${r.plateOrTag} ${r.sourcePayees.map((p) => p.PayeeName).join(' ')}`.toLowerCase();
    return /\b(alto|vxr|bnd-263|bvh-869)\b/i.test(hay);
  };

  const isYarisRow = (r: PerCarPnlRow) => {
    const hay = `${r.vehicleName} ${r.plateOrTag} ${r.sourcePayees.map((p) => p.PayeeName).join(' ')}`.toLowerCase();
    return /\b(yaris|atg-625|buy-651)\b/i.test(hay);
  };

  const familySubtotals: FleetFamilySubtotal[] = [
    buildFamilySubtotal('alto', 'All Altos Combined', isAltoRow),
    buildFamilySubtotal('yaris', 'All Yaris Combined', isYarisRow),
  ].filter((x): x is FleetFamilySubtotal => x !== null);

  return {
    rows,
    familySubtotals,
    totals: {
      vehicleCount: rows.length,
      txCount: totalTxCount,
      income: totalIncome,
      incomePkr: totalIncomePkr,
      incomeUsd: totalIncomeUsd,
      operatingExpense: totalOpEx,
      operatingExpensePkr: totalOpExPkr,
      operatingExpenseUsd: totalOpExUsd,
      maintenanceBreakdown: totalBreakdown,
      netOperatingPnl: totalNetPnl,
      netOperatingPnlPkr: totalNetPnlPkr,
      netOperatingPnlUsd: totalNetPnlUsd,
      investmentCapex: totalCapex,
      investmentCapexPkr: totalCapexPkr,
      investmentCapexUsd: totalCapexUsd,
      marginPct: totalIncome > 0 ? (totalNetPnl / totalIncome) * 100 : null,
    },
  };
}

export type CarCategoryTargetName =
  | typeof CAR_CATEGORY_NAMES.investment
  | typeof CAR_CATEGORY_NAMES.income
  | typeof CAR_CATEGORY_NAMES.maintenance
  | (typeof CAR_MAINTENANCE_SUBCATEGORY_NAMES)[CarMaintenanceSubcategoryKey];

export interface CarTxRuleMatch {
  qualifies: boolean;
  recommendedCategoryName: CarCategoryTargetName;
  confidence: 'high' | 'review';
  reason: string;
  matchedBy: 'payee' | 'category' | 'expense_payee_note' | 'orphan_note';
  maintenanceSubKey?: CarMaintenanceSubcategoryKey | null;
}

export function classifyCarTransactionRule(params: {
  payee?: PayeeRow;
  category?: CategoryRow;
  note1: string;
  note2: string;
}): CarTxRuleMatch | null {
  const { payee, category, note1, note2 } = params;
  const notePlain = `${note1 ?? ''} ${parseNote2Value(note2).text}`.trim();
  const noteLower = notePlain.toLowerCase();

  if (isPersonalUseVehiclePayee(payee) || (!payee && isPersonalUseVehicleText(notePlain))) {
    return null;
  }

  const payeeMatchesCar = payee ? isVehiclePayee(payee) : false;
  const catName = category?.CategoryName ?? '';
  const categoryMatchesCar = category
    ? isVehicleCategoryName(catName) || isCarBusinessCategoryName(catName)
    : false;
  const noteMatchesCar = VEHICLE_NAME_REGEX.test(noteLower) || PLATE_REGEX.test(noteLower);

  const payeeText = payee
    ? `${payee.PayeeName} ${payee.Type} ${payee.SubPayee1} ${payee.SubPayee2}`.toLowerCase()
    : '';
  const isExpensePayee =
    /\bexpense\b/i.test(payee?.PayeeName ?? '') || /\bexpense\b/i.test(payee?.Type ?? '');

  let matchedBy: CarTxRuleMatch['matchedBy'] | null = null;
  if (payeeMatchesCar) {
    matchedBy = 'payee';
  } else if (categoryMatchesCar) {
    matchedBy = 'category';
  } else if (isExpensePayee && noteMatchesCar) {
    matchedBy = 'expense_payee_note';
  } else if (!payee && noteMatchesCar) {
    matchedBy = 'orphan_note';
  }

  if (!matchedBy) return null;

  const catFlow = category?.FlowType ?? 'unassigned';
  const catText = category
    ? `${category.CategoryName} ${category.SubCategory1} ${category.SubCategory2}`.toLowerCase()
    : '';
  const combinedSignals = `${payeeText} ${noteLower}`;
  const subMatch = classifyCarMaintenanceSubcategory({ payee, category, note1, note2 });

  // Rule 1: Category Investment for Payee like 'car' -> Car Investment
  if (catFlow === 'investment' || /\b(investment|capex|asset)\b/i.test(catText)) {
    return {
      qualifies: true,
      recommendedCategoryName: CAR_CATEGORY_NAMES.investment,
      confidence: 'high',
      reason: 'Category Investment + Car payee/record',
      matchedBy,
      maintenanceSubKey: null,
    };
  }

  // Rule 2: Category Income with Payee like 'car' -> Car Income
  if (catFlow === 'income' || /\b(income|revenue|earning)\b/i.test(catText)) {
    return {
      qualifies: true,
      recommendedCategoryName: CAR_CATEGORY_NAMES.income,
      confidence: 'high',
      reason: 'Category Income + Car payee/record',
      matchedBy,
      maintenanceSubKey: null,
    };
  }

  // Rule 3: Expense category or Expense payee with like 'car' -> Car Maintenance (or specific Subcategory)
  if (
    catFlow === 'expense' ||
    /\b(expense|maintenance|repair|tyre|tire|oil|battery|tracker|service|fuel|petrol)\b/i.test(
      catText
    ) ||
    isExpensePayee
  ) {
    const hasPurchaseCue =
      /\b(purchase|down\s*payment|buy\s+car|bought\s+car|capex|initial\s+reg)\b/i.test(noteLower);

    if (subMatch && !hasPurchaseCue) {
      const sourceText =
        subMatch.matchedIn === 'category'
          ? 'category'
          : subMatch.matchedIn === 'payee'
            ? 'payee'
            : 'notes';
      return {
        qualifies: true,
        recommendedCategoryName: subMatch.spec.name,
        confidence: 'high',
        reason: `Matched ${subMatch.spec.shortLabel} keyword in ${sourceText} → ${subMatch.spec.name}`,
        matchedBy,
        maintenanceSubKey: subMatch.key,
      };
    }

    return {
      qualifies: true,
      recommendedCategoryName: CAR_CATEGORY_NAMES.maintenance,
      confidence: hasPurchaseCue ? 'review' : 'high',
      reason: hasPurchaseCue
        ? 'Expense flow, but notes mention purchase — check Maintenance vs Investment'
        : isExpensePayee
          ? 'Expense payee with car/vehicle match -> Car Maintenance'
          : 'Expense category + Car payee/record',
      matchedBy,
      maintenanceSubKey: null,
    };
  }

  // Fallback for Loan / Transfer / Unassigned categories on car records
  if (/\b(income|rent|rental|lease|careem|uber|yango|payout)\b/i.test(combinedSignals)) {
    return {
      qualifies: true,
      recommendedCategoryName: CAR_CATEGORY_NAMES.income,
      confidence: 'review',
      reason: `${catFlow === 'loan' ? 'Loan/Transfer' : 'Unassigned'} flow — income/rent cue in payee or notes`,
      matchedBy,
      maintenanceSubKey: null,
    };
  }

  if (/\b(investment|purchase|down\s*payment|capex|asset|buy)\b/i.test(combinedSignals)) {
    return {
      qualifies: true,
      recommendedCategoryName: CAR_CATEGORY_NAMES.investment,
      confidence: 'review',
      reason: `${catFlow === 'loan' ? 'Loan/Transfer' : 'Unassigned'} flow — investment/purchase cue in payee or notes`,
      matchedBy,
      maintenanceSubKey: null,
    };
  }

  if (subMatch) {
    return {
      qualifies: true,
      recommendedCategoryName: subMatch.spec.name,
      confidence: 'review',
      reason: `${catFlow === 'loan' ? 'Loan/Transfer' : 'Unassigned'} flow — ${subMatch.spec.shortLabel} cue in ${subMatch.matchedIn}`,
      matchedBy,
      maintenanceSubKey: subMatch.key,
    };
  }

  return {
    qualifies: true,
    recommendedCategoryName: CAR_CATEGORY_NAMES.maintenance,
    confidence: 'review',
    reason: `${catFlow === 'loan' ? 'Loan/Transfer' : 'Unassigned'} flow — verify Maintenance vs Investment`,
    matchedBy,
    maintenanceSubKey: null,
  };
}

export type CarAssignmentRowStatus =
  | 'assigned_matching'
  | 'assigned_custom'
  | 'pending_reassignment'
  | 'pending_subcategory'
  | 'needs_review';

export interface AnalyzedCarCategoryRow {
  tx: EnrichedTransaction;
  currentCategory: CategoryRow | undefined;
  payee: PayeeRow | undefined;
  recommendedCategoryName: CarCategoryTargetName;
  recommendedCategoryId: number | null;
  confidence: 'high' | 'review';
  reason: string;
  matchedBy: CarTxRuleMatch['matchedBy'];
  status: CarAssignmentRowStatus;
  isInCarCategory: boolean;
  isMaintenanceSplitCandidate: boolean;
  currentMaintenanceSubKey: CarMaintenanceSubcategoryKey | null;
  recommendedMaintenanceSubKey: CarMaintenanceSubcategoryKey | null;
}

export interface CarCategoryBucketSummary {
  spec: CarCategorySpec;
  category: CategoryRow | null;
  txCount: number;
  pkrTotal: number;
  usdTotal: number;
}

export interface CarMaintenanceSubcategorySummary {
  spec: CarMaintenanceSubcategorySpec;
  category: CategoryRow | null;
  txCount: number;
  pkrTotal: number;
  usdTotal: number;
}

export interface CarCategoryAnalysisResult {
  carCategories: {
    investment: CategoryRow | null;
    income: CategoryRow | null;
    maintenance: CategoryRow | null;
  };
  missingCategorySpecs: CarCategorySpec[];
  missingMaintenanceSubcategorySpecs: CarMaintenanceSubcategorySpec[];
  maintenanceSubcategories: CarMaintenanceSubcategorySummary[];
  customMaintenanceChildren: CategoryRow[];
  carMaintenanceCombined: {
    txCount: number;
    pkrTotal: number;
    usdTotal: number;
    directTxCount: number;
    directPkrTotal: number;
    directUsdTotal: number;
    subTxCount: number;
    subPkrTotal: number;
    subUsdTotal: number;
  };
  buckets: CarCategoryBucketSummary[];
  rows: AnalyzedCarCategoryRow[];
  counts: {
    totalCarTxs: number;
    assignedCount: number;
    pendingHighCount: number;
    maintenanceSplitCount: number;
    unassignedMaintCount: number;
    needsReviewCount: number;
    alteredCustomCount: number;
  };
}

export function analyzeCarCategoryAssignments(
  transactions: EnrichedTransaction[],
  payees: PayeeRow[],
  categories: CategoryRow[]
): CarCategoryAnalysisResult {
  const payeeMap = new Map(payees.map((p) => [p.PayeeID, p]));
  const categoryMap = new Map(categories.map((c) => [c.CategoryID, c]));

  const findCatByName = (targetName: string): CategoryRow | null => {
    const normTarget = targetName.toLowerCase();
    return (
      categories.find(
        (c) => c.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase() === normTarget
      ) ?? null
    );
  };

  const carInvestment = findCatByName(CAR_CATEGORY_NAMES.investment);
  const carIncome = findCatByName(CAR_CATEGORY_NAMES.income);
  const carMaintenance = findCatByName(CAR_CATEGORY_NAMES.maintenance);
  const maintId = carMaintenance?.CategoryID ?? 0;

  const subCatByKey = {} as Record<CarMaintenanceSubcategoryKey, CategoryRow | null>;
  for (const spec of CAR_MAINTENANCE_SUBCATEGORY_SPECS) {
    let found = findCatByName(spec.name);
    if (!found && maintId > 0) {
      found =
        categories.find(
          (c) => c.ParentID === maintId && getCarMaintenanceSubcategoryKey(c) === spec.key
        ) ?? null;
    }
    subCatByKey[spec.key] = found;
  }

  const carCatByName: Record<CarCategoryTargetName, CategoryRow | null> = {
    [CAR_CATEGORY_NAMES.investment]: carInvestment,
    [CAR_CATEGORY_NAMES.income]: carIncome,
    [CAR_CATEGORY_NAMES.maintenance]: carMaintenance,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.oil_change]: subCatByKey.oil_change,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.tires]: subCatByKey.tires,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.battery]: subCatByKey.battery,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.tracker]: subCatByKey.tracker,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.repairs]: subCatByKey.repairs,
    [CAR_MAINTENANCE_SUBCATEGORY_NAMES.general_service]: subCatByKey.general_service,
  };

  const missingCategorySpecs = CAR_CATEGORY_SPECS.filter(
    (spec) => carCatByName[spec.name as CarCategoryTargetName] === null
  );

  const missingMaintenanceSubcategorySpecs = CAR_MAINTENANCE_SUBCATEGORY_SPECS.filter(
    (spec) => subCatByKey[spec.key] === null
  );

  const standardSubIds = new Set(
    Object.values(subCatByKey)
      .filter((c): c is CategoryRow => c !== null)
      .map((c) => c.CategoryID)
  );
  const customMaintenanceChildren =
    maintId > 0
      ? categories.filter((c) => c.ParentID === maintId && !standardSubIds.has(c.CategoryID))
      : [];

  const rows: AnalyzedCarCategoryRow[] = [];

  for (const tx of transactions) {
    if (isPersonalUseVehicleTx(tx)) continue;
    const payee = payeeMap.get(tx.PayeeName);
    const currentCategory = categoryMap.get(tx.Category);

    const ruleMatch = classifyCarTransactionRule({
      payee,
      category: currentCategory,
      note1: tx.Note1,
      note2: tx.Note2,
    });
    if (!ruleMatch) continue;

    const currentCatNorm = (currentCategory?.CategoryName ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    const isChildOfMaint =
      Boolean(currentCategory) &&
      ((maintId > 0 && currentCategory!.ParentID === maintId) ||
        isCarMaintenanceSubcategoryName(currentCatNorm));
    const isInCarCategory = isCarBusinessCategoryName(currentCatNorm) || isChildOfMaint;
    const currentMaintenanceSubKey = getCarMaintenanceSubcategoryKey(currentCategory);
    const recommendedMaintenanceSubKey = ruleMatch.maintenanceSubKey ?? null;
    const recommendedCat = carCatByName[ruleMatch.recommendedCategoryName];

    const isGenericCarMaintenance =
      currentCatNorm === CAR_CATEGORY_NAMES.maintenance.toLowerCase() ||
      currentCatNorm === 'car - maintenance';
    const isMaintenanceSplitCandidate =
      recommendedMaintenanceSubKey !== null &&
      (!isInCarCategory || isGenericCarMaintenance) &&
      currentCategory?.CategoryID !== recommendedCat?.CategoryID;

    let status: CarAssignmentRowStatus;
    if (isInCarCategory) {
      if (isMaintenanceSplitCandidate) {
        status = 'pending_subcategory';
      } else if (
        currentCatNorm === ruleMatch.recommendedCategoryName.toLowerCase() ||
        (recommendedMaintenanceSubKey !== null &&
          currentMaintenanceSubKey === recommendedMaintenanceSubKey)
      ) {
        status = 'assigned_matching';
      } else {
        status = 'assigned_custom';
      }
    } else if (ruleMatch.confidence === 'high') {
      status = 'pending_reassignment';
    } else {
      status = 'needs_review';
    }

    rows.push({
      tx,
      currentCategory,
      payee,
      recommendedCategoryName: ruleMatch.recommendedCategoryName,
      recommendedCategoryId: recommendedCat?.CategoryID ?? null,
      confidence: ruleMatch.confidence,
      reason: ruleMatch.reason,
      matchedBy: ruleMatch.matchedBy,
      status,
      isInCarCategory,
      isMaintenanceSplitCandidate,
      currentMaintenanceSubKey,
      recommendedMaintenanceSubKey,
    });
  }

  const buckets: CarCategoryBucketSummary[] = CAR_CATEGORY_SPECS.map((spec) => {
    const cat = carCatByName[spec.name as CarCategoryTargetName];
    let txCount = 0;
    let pkrTotal = 0;
    let usdTotal = 0;
    if (cat) {
      for (const tx of transactions) {
        if (isPersonalUseVehicleTx(tx)) continue;
        if (tx.Category === cat.CategoryID) {
          txCount += 1;
          pkrTotal += Math.abs(tx.Amount);
          usdTotal += Math.abs(tx.AmountInDollar);
        }
      }
    }
    return {
      spec,
      category: cat,
      txCount,
      pkrTotal,
      usdTotal,
    };
  });

  const maintenanceSubcategories: CarMaintenanceSubcategorySummary[] =
    CAR_MAINTENANCE_SUBCATEGORY_SPECS.map((spec) => {
      const cat = subCatByKey[spec.key];
      let txCount = 0;
      let pkrTotal = 0;
      let usdTotal = 0;
      if (cat) {
        for (const tx of transactions) {
          if (isPersonalUseVehicleTx(tx)) continue;
          if (tx.Category === cat.CategoryID) {
            txCount += 1;
            pkrTotal += Math.abs(tx.Amount);
            usdTotal += Math.abs(tx.AmountInDollar);
          }
        }
      }
      return { spec, category: cat, txCount, pkrTotal, usdTotal };
    });

  const maintDirectBucket = buckets.find((b) => b.spec.key === 'maintenance');
  const directTxCount = maintDirectBucket?.txCount ?? 0;
  const directPkrTotal = maintDirectBucket?.pkrTotal ?? 0;
  const directUsdTotal = maintDirectBucket?.usdTotal ?? 0;

  let subTxCount = 0;
  let subPkrTotal = 0;
  let subUsdTotal = 0;
  const allMaintChildIds = new Set<number>([
    ...Array.from(standardSubIds),
    ...customMaintenanceChildren.map((c) => c.CategoryID),
  ]);
  if (allMaintChildIds.size > 0) {
    for (const tx of transactions) {
      if (isPersonalUseVehicleTx(tx)) continue;
      if (allMaintChildIds.has(tx.Category)) {
        subTxCount += 1;
        subPkrTotal += Math.abs(tx.Amount);
        subUsdTotal += Math.abs(tx.AmountInDollar);
      }
    }
  }

  const assignedCount = rows.filter((r) => r.isInCarCategory).length;
  const pendingHighCount = rows.filter((r) => r.status === 'pending_reassignment').length;
  const maintenanceSplitCount = rows.filter((r) => r.isMaintenanceSplitCandidate).length;
  const unassignedMaintCount = rows.filter((r) => {
    const cNorm = (r.currentCategory?.CategoryName ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    return (
      (cNorm === CAR_CATEGORY_NAMES.maintenance.toLowerCase() || cNorm === 'car - maintenance') &&
      r.currentMaintenanceSubKey === null
    );
  }).length;
  const needsReviewCount = rows.filter((r) => r.status === 'needs_review').length;
  const alteredCustomCount = rows.filter((r) => r.status === 'assigned_custom').length;

  return {
    carCategories: {
      investment: carInvestment,
      income: carIncome,
      maintenance: carMaintenance,
    },
    missingCategorySpecs,
    missingMaintenanceSubcategorySpecs,
    maintenanceSubcategories,
    customMaintenanceChildren,
    carMaintenanceCombined: {
      txCount: directTxCount + subTxCount,
      pkrTotal: directPkrTotal + subPkrTotal,
      usdTotal: directUsdTotal + subUsdTotal,
      directTxCount,
      directPkrTotal,
      directUsdTotal,
      subTxCount,
      subPkrTotal,
      subUsdTotal,
    },
    buckets,
    rows,
    counts: {
      totalCarTxs: rows.length,
      assignedCount,
      pendingHighCount,
      maintenanceSplitCount,
      unassignedMaintCount,
      needsReviewCount,
      alteredCustomCount,
    },
  };
}

export interface VehiclePlatePayeeTagStatus {
  payee: PayeeRow;
  plate: string;
  hasPlateInName: boolean;
  txCount: number;
  currentTags: number[];
  hasInvTag: boolean;
  hasIncTag: boolean;
  hasMaintTag: boolean;
  hasAllThreeTags: boolean;
}

export interface VehiclePlatePayeesSummary {
  platePayees: VehiclePlatePayeeTagStatus[];
  otherVehiclePayees: VehiclePlatePayeeTagStatus[];
  carCategoryIds: {
    investment: number;
    income: number;
    maintenance: number;
  };
  counts: {
    platePayeesCount: number;
    fullyTaggedPlateCount: number;
    missingTagsPlateCount: number;
  };
}

export function analyzeVehiclePlatePayeeTags(
  transactions: EnrichedTransaction[],
  payees: PayeeRow[],
  categories: CategoryRow[]
): VehiclePlatePayeesSummary {
  const categoryMap = new Map(categories.map((c) => [c.CategoryID, c]));
  const findCatId = (target: CarCategoryTargetName) =>
    categories.find(
      (c) => c.CategoryName.replace(/\s+/g, ' ').trim().toLowerCase() === target.toLowerCase()
    )?.CategoryID ?? 0;

  const invId = findCatId(CAR_CATEGORY_NAMES.investment);
  const incId = findCatId(CAR_CATEGORY_NAMES.income);
  const maintId = findCatId(CAR_CATEGORY_NAMES.maintenance);

  const txCountByPayee = new Map<number, number>();
  const txCatsByPayee = new Map<number, Set<number>>();
  for (const tx of transactions) {
    if (tx.PayeeName <= 0) continue;
    txCountByPayee.set(tx.PayeeName, (txCountByPayee.get(tx.PayeeName) ?? 0) + 1);
    if (tx.Category > 0) {
      let set = txCatsByPayee.get(tx.PayeeName);
      if (!set) {
        set = new Set<number>();
        txCatsByPayee.set(tx.PayeeName, set);
      }
      set.add(tx.Category);
    }
  }

  const platePayees: VehiclePlatePayeeTagStatus[] = [];
  const otherVehiclePayees: VehiclePlatePayeeTagStatus[] = [];

  for (const p of payees) {
    const txCats = txCatsByPayee.get(p.PayeeID);
    const hasPlate = isVehiclePayeeWithNumberPlate(p, categoryMap, txCats);
    const isVeh = hasPlate || isVehiclePayee(p);
    if (!isVeh) continue;

    const tags = Array.isArray(p.PayeeCategoryTags) ? p.PayeeCategoryTags : [];
    const tagSet = new Set(tags);
    const hasInvTag = invId > 0 && tagSet.has(invId);
    const hasIncTag = incId > 0 && tagSet.has(incId);
    const hasMaintTag = maintId > 0 && tagSet.has(maintId);

    const item: VehiclePlatePayeeTagStatus = {
      payee: p,
      plate: hasPlate ? extractPlateFromPayeeName(p.PayeeName) : extractPlateFromName(p.PayeeName),
      hasPlateInName: hasPlate,
      txCount: txCountByPayee.get(p.PayeeID) ?? 0,
      currentTags: tags,
      hasInvTag,
      hasIncTag,
      hasMaintTag,
      hasAllThreeTags: invId > 0 && incId > 0 && maintId > 0 && hasInvTag && hasIncTag && hasMaintTag,
    };

    if (hasPlate) {
      platePayees.push(item);
    } else {
      otherVehiclePayees.push(item);
    }
  }

  const fullyTaggedPlateCount = platePayees.filter((p) => p.hasAllThreeTags).length;

  return {
    platePayees,
    otherVehiclePayees,
    carCategoryIds: {
      investment: invId,
      income: incId,
      maintenance: maintId,
    },
    counts: {
      platePayeesCount: platePayees.length,
      fullyTaggedPlateCount,
      missingTagsPlateCount: platePayees.length - fullyTaggedPlateCount,
    },
  };
}

const WEEK_MONTH_SHORT = [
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
];

export function isCarIncomeTransaction(tx: EnrichedTransaction): boolean {
  if (isPersonalUseVehicleTx(tx)) return false;
  if (tx.flowType !== 'income') return false;
  const normCat = (tx.resolvedCategoryName || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const normParent = (tx.resolvedCategoryParentName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const normSub1 = (tx.resolvedSubCategory1 || '').trim().toLowerCase();
  if (
    normCat === 'car maintenance' ||
    normParent === 'car maintenance' ||
    normSub1 === 'car maintenance' ||
    normCat === 'car investment' ||
    isCarMaintenanceSubcategoryName(normCat)
  ) {
    return false;
  }
  return (
    normCat === 'car income' ||
    normParent === 'car income' ||
    normSub1 === 'car income' ||
    isVehicleCategoryName(tx.resolvedCategoryName || '')
  );
}

export interface CarIncomeWeekBucket {
  startDate: string; // YYYY-MM-DD (Monday)
  endDate: string; // YYYY-MM-DD (Sunday)
  label: string; // e.g., Nov 2–8
  fullLabel: string; // e.g., Nov 2–8, 2026
  count: number;
  pkr: number;
  usd: number;
}

export interface CarIncomeWeeklySummary {
  categoryIds: number[];
  count: number;
  totalPkr: number;
  totalUsd: number;
  calendarWeeks: number;
  activeWeeksCount: number;
  perCalendarWeekPkr: number;
  perCalendarWeekUsd: number;
  perActiveWeekPkr: number;
  perActiveWeekUsd: number;
  weeks: CarIncomeWeekBucket[];
}

function parseIsoDateUtcMs(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt.getTime();
}

function formatUtcIso(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatWeekRangeLabels(monMs: number, sunMs: number): { label: string; fullLabel: string } {
  const mon = new Date(monMs);
  const sun = new Date(sunMs);
  const m1 = WEEK_MONTH_SHORT[mon.getUTCMonth()];
  const m2 = WEEK_MONTH_SHORT[sun.getUTCMonth()];
  const d1 = mon.getUTCDate();
  const d2 = sun.getUTCDate();
  const y1 = mon.getUTCFullYear();
  const y2 = sun.getUTCFullYear();

  if (y1 !== y2) {
    const label = `${m1} ${d1}, ${y1}–${m2} ${d2}, ${y2}`;
    return { label, fullLabel: label };
  }
  if (m1 === m2) {
    const label = `${m1} ${d1}–${d2}`;
    return { label, fullLabel: `${label}, ${y1}` };
  }
  const label = `${m1} ${d1}–${m2} ${d2}`;
  return { label, fullLabel: `${label}, ${y1}` };
}

export function computeCarIncomeWeeklySummary(
  transactions: EnrichedTransaction[],
  effectiveMonth: string
): CarIncomeWeeklySummary | null {
  const matching = transactions.filter(isCarIncomeTransaction);
  if (matching.length === 0) return null;

  const categoryIds = new Set<number>();
  let totalPkr = 0;
  let totalUsd = 0;
  let minMs = Number.POSITIVE_INFINITY;
  let maxMs = Number.NEGATIVE_INFINITY;

  const weekMap = new Map<
    string,
    {
      startDate: string;
      endDate: string;
      label: string;
      fullLabel: string;
      count: number;
      pkr: number;
      usd: number;
    }
  >();

  for (const tx of matching) {
    categoryIds.add(tx.Category);
    const pkr = Math.abs(tx.Amount);
    const usd = Math.abs(tx.AmountInDollar);
    totalPkr += pkr;
    totalUsd += usd;

    const ms = parseIsoDateUtcMs(tx.TransDate);
    if (ms === null) continue;
    if (ms < minMs) minMs = ms;
    if (ms > maxMs) maxMs = ms;

    const dt = new Date(ms);
    const day = dt.getUTCDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monMs = ms + diffToMonday * 86400000;
    const sunMs = monMs + 6 * 86400000;
    const startDate = formatUtcIso(monMs);
    const endDate = formatUtcIso(sunMs);

    let bucket = weekMap.get(startDate);
    if (!bucket) {
      const { label, fullLabel } = formatWeekRangeLabels(monMs, sunMs);
      bucket = {
        startDate,
        endDate,
        label,
        fullLabel,
        count: 0,
        pkr: 0,
        usd: 0,
      };
      weekMap.set(startDate, bucket);
    }
    bucket.count += 1;
    bucket.pkr += pkr;
    bucket.usd += usd;
  }

  let calendarWeeks = 1;
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(effectiveMonth);
  if (monthMatch) {
    const y = Number(monthMatch[1]);
    const m = Number(monthMatch[2]);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    calendarWeeks = daysInMonth / 7;
  } else if (Number.isFinite(minMs) && Number.isFinite(maxMs)) {
    const spanDays = Math.max(1, Math.round((maxMs - minMs) / 86400000) + 1);
    calendarWeeks = Math.max(1, spanDays / 7);
  }

  const weeks = Array.from(weekMap.values()).sort((a, b) =>
    effectiveMonth === 'all'
      ? b.startDate.localeCompare(a.startDate)
      : a.startDate.localeCompare(b.startDate)
  );

  const activeWeeksCount = weeks.length;
  const perCalendarWeekPkr = calendarWeeks > 0 ? totalPkr / calendarWeeks : 0;
  const perCalendarWeekUsd = calendarWeeks > 0 ? totalUsd / calendarWeeks : 0;
  const perActiveWeekPkr = activeWeeksCount > 0 ? totalPkr / activeWeeksCount : 0;
  const perActiveWeekUsd = activeWeeksCount > 0 ? totalUsd / activeWeeksCount : 0;

  return {
    categoryIds: Array.from(categoryIds),
    count: matching.length,
    totalPkr,
    totalUsd,
    calendarWeeks,
    activeWeeksCount,
    perCalendarWeekPkr,
    perCalendarWeekUsd,
    perActiveWeekPkr,
    perActiveWeekUsd,
    weeks,
  };
}


