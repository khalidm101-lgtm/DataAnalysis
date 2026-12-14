import type { CategoryFlowType, CategoryRow, EnrichedTransaction, PayeeRow } from '../types/ledger';
import {
  inferCanonicalVehicle,
  isPersonalUseVehiclePayee,
  isVehiclePayee,
} from './vehicleUtils';

export interface PayeeMergeCandidateMember {
  payee: PayeeRow;
  txCount: number;
  volumePkr: number;
  volumeUsd: number;
}

export interface NearDuplicatePayeeGroup {
  id: string;
  reason: 'exact_normalized' | 'shared_prefix' | 'fuzzy_similar';
  reasonLabel: string;
  rootLabel: string;
  suggestedKeepId: number;
  suggestedPayeeName: string;
  suggestedType: string;
  suggestedCategoryId: number;
  suggestedSubPayee1: string;
  suggestedSubPayee2: string;
  members: PayeeMergeCandidateMember[];
  totalTxCount: number;
}

export interface PayeeMetadataSuggestion {
  payee: PayeeRow;
  txCount: number;
  dominantCategoryId: number;
  dominantCategoryName: string;
  dominantCategoryPct: number;
  dominantFlowType: CategoryFlowType | null;
  dominantCurrencyLabel: string;
  suggestedType: string;
  suggestedCategoryId: number;
  suggestedSubPayee1: string;
  suggestedSubPayee2: string;
  missingType: boolean;
  missingDefaultCategory: boolean;
  missingSubPayee1: boolean;
  missingSubPayee2: boolean;
  needsAttention: boolean;
}

export interface PayeeAdvisorSummary {
  mergeGroups: NearDuplicatePayeeGroup[];
  metadataRows: PayeeMetadataSuggestion[];
  counts: {
    totalPayees: number;
    mergeGroupCount: number;
    missingTypeCount: number;
    missingDefaultCategoryCount: number;
    missingSubPayee1Count: number;
    needsAttentionCount: number;
  };
}

const NOISE_SUFFIX_WORDS = new Set([
  'ltd',
  'limited',
  'llc',
  'inc',
  'pvt',
  'co',
  'corp',
  'company',
  'traders',
  'enterprise',
  'enterprises',
  'store',
  'mart',
  'shop',
  'services',
  'service',
  'bill',
  'bills',
  'account',
  'acct',
  'pkr',
  'usd',
  'rs',
  'bank',
]);

function normalizeWhitespace(val: string): string {
  return val.replace(/\s+/g, ' ').trim();
}

function normalizeAlnum(val: string): string {
  return val
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPrefixRoot(name: string): string {
  const clean = normalizeWhitespace(name);
  // Split on common structured delimiters: "Vendor - Tag", "Vendor: Tag", "Vendor / Tag", "Vendor (Tag)"
  const splitParts = clean.split(/\s+[-–—:/|]\s+|\s*\([^)]*\)\s*|\s*\[[^\]]*\]\s*/);
  const first = normalizeAlnum(splitParts[0] ?? clean);
  if (first.length >= 3) return first;
  return normalizeAlnum(clean);
}

function extractDelimitedTag(name: string): string {
  const clean = normalizeWhitespace(name);
  const paren = /\(([^)]+)\)/.exec(clean);
  if (paren && paren[1].trim()) return paren[1].trim();
  const dashSplit = clean.split(/\s+[-–—:/|]\s+/);
  if (dashSplit.length > 1) {
    return dashSplit.slice(1).join(' · ').trim();
  }
  return '';
}

function coreTokens(name: string): string[] {
  const alnum = normalizeAlnum(name);
  if (!alnum) return [];
  const rawTokens = alnum.split(' ').filter(Boolean);
  const filtered = rawTokens.filter((t) => !NOISE_SUFFIX_WORDS.has(t));
  return filtered.length > 0 ? filtered : rawTokens;
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = prev[j];
      if (a[i - 1] === b[j - 1]) {
        prev[j] = diag;
      } else {
        prev[j] = 1 + Math.min(diag, prev[j], prev[j - 1]);
      }
      diag = temp;
    }
  }
  return prev[b.length];
}

function arePayeeNamesFuzzyRelated(a: string, b: string): boolean {
  const normA = normalizeAlnum(a);
  const normB = normalizeAlnum(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  // Compact match ignoring hyphens/spaces (e.g., "Al-Fatah" vs "Al Fatah" vs "AlFatah")
  const compactA = normA.replace(/\s+/g, '');
  const compactB = normB.replace(/\s+/g, '');
  if (compactA === compactB && compactA.length >= 4) return true;

  // Avoid merging clearly numbered different entities (e.g. "Alto 1" vs "Alto 2", "Unit 1" vs "Unit 2")
  const numsA = Array.from(normA.matchAll(/\b\d+\b/g)).map((m) => m[0]);
  const numsB = Array.from(normB.matchAll(/\b\d+\b/g)).map((m) => m[0]);
  if (numsA.length > 0 && numsB.length > 0 && numsA.join('|') !== numsB.join('|')) {
    return false;
  }

  const tokensA = coreTokens(a);
  const tokensB = coreTokens(b);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  const intersection = tokensA.filter((t) => setB.has(t));

  // Core token subset (e.g. "Meezan Bank" vs "Meezan Bank Ltd" or "Al Fatah" vs "Al Fatah Superstore")
  if (
    (intersection.length === setA.size || intersection.length === setB.size) &&
    intersection.join(' ').length >= 5
  ) {
    return true;
  }

  // Minor typo distance on similar-length strings (>= 6 chars)
  if (compactA.length >= 6 && compactB.length >= 6 && Math.abs(compactA.length - compactB.length) <= 2) {
    const dist = levenshteinDistance(compactA, compactB);
    if (dist <= 2 && dist / Math.max(compactA.length, compactB.length) <= 0.2) {
      return true;
    }
  }

  return false;
}

function inferPayeeTypeFromContext(
  payee: PayeeRow,
  dominantCategory: CategoryRow | undefined,
  dominantFlow: CategoryFlowType | null
): string {
  const existingType = normalizeWhitespace(payee.Type);
  const isPersonalCamry = isPersonalUseVehiclePayee(payee);
  if (
    existingType &&
    existingType.toLowerCase() !== 'other' &&
    !(isPersonalCamry && (existingType.toLowerCase() === 'vehicle' || existingType.toLowerCase() === 'car'))
  ) {
    return existingType;
  }

  if (!isPersonalCamry && isVehiclePayee(payee)) return 'Vehicle';

  const combinedText = `${payee.PayeeName} ${dominantCategory?.CategoryName ?? ''} ${dominantCategory?.SubCategory1 ?? ''}`.toLowerCase();
  if (/\b(zakat|charity|sadaqah|sadqa|welfare|foundation|edhi|khidmat|shaukat|philanthropy)\b/.test(combinedText)) {
    return 'Charity';
  }

  if (dominantFlow === 'income') return 'Income';
  if (dominantFlow === 'investment') return 'Investment';
  if (dominantFlow === 'expense') return 'Expense';
  if (dominantFlow === 'loan') return 'Other';

  return existingType || 'Expense';
}

export function analyzePayeesAdvisor(
  transactions: EnrichedTransaction[],
  payees: PayeeRow[],
  categories: CategoryRow[]
): PayeeAdvisorSummary {
  const categoryMap = new Map(categories.map((c) => [c.CategoryID, c]));

  const txStatsByPayee = new Map<
    number,
    {
      count: number;
      volumePkr: number;
      volumeUsd: number;
      catCounts: Map<number, number>;
      currencyCounts: { Rs: number; $: number };
    }
  >();

  for (const tx of transactions) {
    if (tx.PayeeName <= 0) continue;
    let stat = txStatsByPayee.get(tx.PayeeName);
    if (!stat) {
      stat = {
        count: 0,
        volumePkr: 0,
        volumeUsd: 0,
        catCounts: new Map(),
        currencyCounts: { Rs: 0, $: 0 },
      };
      txStatsByPayee.set(tx.PayeeName, stat);
    }
    stat.count += 1;
    stat.volumePkr += Math.abs(tx.Amount);
    stat.volumeUsd += Math.abs(tx.AmountInDollar);
    if (tx.Category > 0) {
      stat.catCounts.set(tx.Category, (stat.catCounts.get(tx.Category) ?? 0) + 1);
    }
    if (tx.RsDollar === '$') stat.currencyCounts.$ += 1;
    else stat.currencyCounts.Rs += 1;
  }

  // 1. Metadata & Hygiene Audit per Payee
  const metadataRows: PayeeMetadataSuggestion[] = payees.map((payee) => {
    const stat = txStatsByPayee.get(payee.PayeeID);
    const txCount = stat?.count ?? 0;

    let dominantCategoryId = 0;
    let dominantCatCount = 0;
    if (stat) {
      for (const [catId, cnt] of stat.catCounts.entries()) {
        if (cnt > dominantCatCount) {
          dominantCatCount = cnt;
          dominantCategoryId = catId;
        }
      }
    }

    const dominantCatObj = dominantCategoryId > 0 ? categoryMap.get(dominantCategoryId) : undefined;
    const dominantCategoryName = dominantCatObj?.CategoryName ?? '';
    const dominantCategoryPct = txCount > 0 ? Math.round((dominantCatCount / txCount) * 100) : 0;
    const dominantFlowType = dominantCatObj?.FlowType ?? null;

    const rsCnt = stat?.currencyCounts.Rs ?? 0;
    const usdCnt = stat?.currencyCounts.$ ?? 0;
    const dominantCurrencyLabel =
      rsCnt > 0 && usdCnt > 0 ? 'PKR + USD' : usdCnt > 0 ? 'USD' : rsCnt > 0 ? 'PKR' : '';

    const currentType = normalizeWhitespace(payee.Type);
    const currentDefaultCat = categoryMap.has(payee.PayeeCategory) ? payee.PayeeCategory : 0;
    const currentSub1 = normalizeWhitespace(payee.SubPayee1);
    const currentSub2 = normalizeWhitespace(payee.SubPayee2);

    const suggestedType = inferPayeeTypeFromContext(payee, dominantCatObj, dominantFlowType);
    const suggestedCategoryId =
      currentDefaultCat > 0
        ? currentDefaultCat
        : dominantCategoryId > 0 && dominantCategoryPct >= 50
          ? dominantCategoryId
          : dominantCategoryId;

    let suggestedSubPayee1 = currentSub1;
    let suggestedSubPayee2 = currentSub2;

    if (suggestedType.toLowerCase() === 'vehicle') {
      const veh = inferCanonicalVehicle(payee);
      if (!suggestedSubPayee1) suggestedSubPayee1 = veh.vehicleName;
      if (!suggestedSubPayee2) suggestedSubPayee2 = veh.plateOrTag;
    } else {
      if (!suggestedSubPayee1) {
        if (suggestedType === 'Charity') {
          const lower = `${payee.PayeeName} ${dominantCategoryName}`.toLowerCase();
          suggestedSubPayee1 = lower.includes('zakat') ? 'Zakat Eligible' : 'Charity / Welfare';
        } else if (dominantCatObj?.SubCategory1?.trim()) {
          suggestedSubPayee1 = dominantCatObj.SubCategory1.trim();
        } else if (dominantCatObj?.CategoryName?.trim()) {
          suggestedSubPayee1 = dominantCatObj.CategoryName.trim();
        }
      }
      if (!suggestedSubPayee2) {
        const tag = extractDelimitedTag(payee.PayeeName);
        suggestedSubPayee2 = tag || dominantCurrencyLabel;
      }
    }

    const missingType = !currentType;
    const missingDefaultCategory = currentDefaultCat === 0 && dominantCategoryId > 0;
    const missingSubPayee1 = !currentSub1;
    const missingSubPayee2 = !currentSub2;
    const needsAttention = missingType || missingDefaultCategory || missingSubPayee1;

    return {
      payee,
      txCount,
      dominantCategoryId,
      dominantCategoryName,
      dominantCategoryPct,
      dominantFlowType,
      dominantCurrencyLabel,
      suggestedType,
      suggestedCategoryId,
      suggestedSubPayee1,
      suggestedSubPayee2,
      missingType,
      missingDefaultCategory,
      missingSubPayee1,
      missingSubPayee2,
      needsAttention,
    };
  });

  // Sort metadata rows: active payees needing attention first, then by txCount desc
  metadataRows.sort((a, b) => {
    if (a.needsAttention !== b.needsAttention) return a.needsAttention ? -1 : 1;
    if (b.txCount !== a.txCount) return b.txCount - a.txCount;
    return a.payee.PayeeName.localeCompare(b.payee.PayeeName);
  });

  const suggestionByPayeeId = new Map(metadataRows.map((r) => [r.payee.PayeeID, r]));

  // 2. Near-Duplicate / Mergeable Payee Clusters using Disjoint-Set (Union-Find)
  const n = payees.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const reasons = new Map<string, 'exact_normalized' | 'shared_prefix' | 'fuzzy_similar'>();

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number, reason: 'exact_normalized' | 'shared_prefix' | 'fuzzy_similar') => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    const lo = Math.min(ra, rb);
    const hi = Math.max(ra, rb);
    parent[hi] = lo;
    const key = `${lo}:${hi}`;
    if (!reasons.has(key)) reasons.set(key, reason);
  };

  // Precompute prefix roots & normalized forms
  const exactNormMap = new Map<string, number[]>();
  const prefixRootMap = new Map<string, number[]>();

  for (let i = 0; i < n; i++) {
    const p = payees[i];
    const exact = normalizeWhitespace(p.PayeeName).toLowerCase();
    if (exact) {
      const list = exactNormMap.get(exact) ?? [];
      list.push(i);
      exactNormMap.set(exact, list);
    }

    const prefix = extractPrefixRoot(p.PayeeName);
    if (prefix && prefix.length >= 4) {
      const list = prefixRootMap.get(prefix) ?? [];
      list.push(i);
      prefixRootMap.set(prefix, list);
    }
  }

  for (const idxs of exactNormMap.values()) {
    for (let k = 1; k < idxs.length; k++) {
      union(idxs[0], idxs[k], 'exact_normalized');
    }
  }

  for (const idxs of prefixRootMap.values()) {
    if (idxs.length < 2) continue;
    // Skip merging numbered different vehicles if prefix happened to strip something subtle
    for (let k = 1; k < idxs.length; k++) {
      const a = payees[idxs[0]].PayeeName;
      const b = payees[idxs[k]].PayeeName;
      const numsA = Array.from(a.matchAll(/\b\d+\b/g)).map((m) => m[0]);
      const numsB = Array.from(b.matchAll(/\b\d+\b/g)).map((m) => m[0]);
      if (numsA.length > 0 && numsB.length > 0 && numsA.join('|') !== numsB.join('|')) {
        continue;
      }
      union(idxs[0], idxs[k], 'shared_prefix');
    }
  }

  // Pairwise fuzzy similarity (fast for typical ledger payee lists up to ~1,000 payees)
  if (n <= 1200) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (find(i) === find(j)) continue;
        if (arePayeeNamesFuzzyRelated(payees[i].PayeeName, payees[j].PayeeName)) {
          union(i, j, 'fuzzy_similar');
        }
      }
    }
  }

  const clusterMap = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const list = clusterMap.get(root) ?? [];
    list.push(i);
    clusterMap.set(root, list);
  }

  const mergeGroups: NearDuplicatePayeeGroup[] = [];
  for (const [rootIdx, memberIdxs] of clusterMap.entries()) {
    if (memberIdxs.length < 2) continue;

    const members: PayeeMergeCandidateMember[] = memberIdxs
      .map((idx) => {
        const payee = payees[idx];
        const stat = txStatsByPayee.get(payee.PayeeID);
        return {
          payee,
          txCount: stat?.count ?? 0,
          volumePkr: stat?.volumePkr ?? 0,
          volumeUsd: stat?.volumeUsd ?? 0,
        };
      })
      .sort((a, b) => {
        if (b.txCount !== a.txCount) return b.txCount - a.txCount;
        return a.payee.PayeeID - b.payee.PayeeID;
      });

    const primary = members[0];
    const primarySuggestion = suggestionByPayeeId.get(primary.payee.PayeeID);
    const totalTxCount = members.reduce((sum, m) => sum + m.txCount, 0);

    // Determine dominant reason in cluster
    const hasExact = members.every(
      (m) =>
        normalizeWhitespace(m.payee.PayeeName).toLowerCase() ===
        normalizeWhitespace(primary.payee.PayeeName).toLowerCase()
    );
    const rootTokens = members.map((m) => extractPrefixRoot(m.payee.PayeeName));
    const hasSharedPrefix =
      !hasExact && rootTokens.every((r) => r && r === rootTokens[0]);

    const reason: NearDuplicatePayeeGroup['reason'] = hasExact
      ? 'exact_normalized'
      : hasSharedPrefix
        ? 'shared_prefix'
        : 'fuzzy_similar';

    const reasonLabel =
      reason === 'exact_normalized'
        ? 'Exact Duplicate Name'
        : reason === 'shared_prefix'
          ? 'Shared Root / Prefix'
          : 'Similar Name / Variant';

    // Pick cleanest canonical name (shortest clean root if prefix-shared, otherwise highest-usage name)
    const cleanRootCandidates = members
      .map((m) => normalizeWhitespace(m.payee.PayeeName.split(/\s+[-–—:/|]\s+/)[0] ?? m.payee.PayeeName))
      .filter(Boolean)
      .sort((a, b) => a.length - b.length);

    const suggestedPayeeName =
      reason === 'shared_prefix' && cleanRootCandidates[0] && cleanRootCandidates[0].length >= 4
        ? cleanRootCandidates[0]
        : normalizeWhitespace(primary.payee.PayeeName);

    mergeGroups.push({
      id: `merge_grp_${rootIdx}_${primary.payee.PayeeID}`,
      reason,
      reasonLabel,
      rootLabel: extractPrefixRoot(suggestedPayeeName) || suggestedPayeeName,
      suggestedKeepId: primary.payee.PayeeID,
      suggestedPayeeName,
      suggestedType: primarySuggestion?.suggestedType ?? (primary.payee.Type || 'Expense'),
      suggestedCategoryId: primarySuggestion?.suggestedCategoryId ?? primary.payee.PayeeCategory,
      suggestedSubPayee1: primarySuggestion?.suggestedSubPayee1 ?? primary.payee.SubPayee1,
      suggestedSubPayee2: primarySuggestion?.suggestedSubPayee2 ?? primary.payee.SubPayee2,
      members,
      totalTxCount,
    });
  }

  mergeGroups.sort((a, b) => b.totalTxCount - a.totalTxCount);

  return {
    mergeGroups,
    metadataRows,
    counts: {
      totalPayees: payees.length,
      mergeGroupCount: mergeGroups.length,
      missingTypeCount: metadataRows.filter((r) => r.missingType).length,
      missingDefaultCategoryCount: metadataRows.filter((r) => r.missingDefaultCategory).length,
      missingSubPayee1Count: metadataRows.filter((r) => r.missingSubPayee1).length,
      needsAttentionCount: metadataRows.filter((r) => r.needsAttention).length,
    },
  };
}
