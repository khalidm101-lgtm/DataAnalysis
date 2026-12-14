export type CurrencyCode = 'Rs' | '$';
export type DisplayCurrency = 'PKR' | 'USD';
export type AssignedFlowType = 'income' | 'expense' | 'investment' | 'loan';
export type CategoryFlowType = AssignedFlowType | 'unassigned';

export interface TransactionRow {
  RecNo: number;
  TransDate: string; // YYYY-MM-DD
  PayeeName: number; // FK -> tblPayees.PayeeID
  Category: number; // FK -> tblCategory.CategoryID
  RsDollar: CurrencyCode;
  Amount: number;
  AmountInDollar: number;
  Note1: string;
  Note2: string;
}

export interface PayeeRow {
  PayeeID: number;
  PayeeName: string;
  PayeeCategory: number;
  PayeeCategoryTags?: number[];
  Type: string;
  SubPayee1: string;
  SubPayee2: string;
}

export interface CategoryRow {
  CategoryID: number;
  CategoryName: string;
  SubCategory1: string;
  SubCategory2: string;
  ParentID: number;
  FlowType: CategoryFlowType;
}

export interface ExchangeRateRow {
  RecNo: number;
  ExhDate: string; // YYYY-MM-DD
  Dollar: number;
  Rupees: number;
}

export interface EnrichedTransaction extends TransactionRow {
  resolvedPayeeName: string;
  resolvedCategoryName: string;
  resolvedCategoryParentId: number;
  resolvedCategoryParentName: string;
  resolvedSubCategory1: string;
  resolvedPayeeType: string;
  resolvedPayeeSub1: string;
  resolvedPayeeSub2: string;
  flowType: CategoryFlowType;
}

export type DatePreset =
  | 'this_month'
  | 'last_month'
  | 'year_2025'
  | 'year_2026'
  | 'month_year'
  | 'custom'
  | 'all_time';

export interface FilterState {
  datePreset: DatePreset;
  selectedMonth: string; // 'all' | '01'..'12'
  selectedYear: string; // 'all' | 'YYYY'
  customStart: string;
  customEnd: string;
  categoryId: number | 'all';
  payeeId: number | 'all';
  payeeIds?: number[];
  payeeGroupLabel?: string;
  payeeType: string | 'all';
  subPayee1: string | 'all';
  currency: 'all' | CurrencyCode;
  search: string;
}

export interface DbMetadata {
  fileName: string;
  lastModified: string;
  isSample: boolean;
  extraTables: string[];
}

export type RecordHistoryActionType = 'delete' | 'update';
export type RecordHistoryEntityType = 'transaction' | 'payee' | 'category' | 'exchange_rate';

export interface RecordHistoryEntry {
  HistoryID: number;
  ActionType: RecordHistoryActionType;
  EntityType: RecordHistoryEntityType;
  RecordID: number;
  ActionSource: string;
  BatchID: string;
  SummaryLabel: string;
  PreviousRowJson: string;
  NewRowJson: string | null;
  ChangedFields: string[];
  CreatedAt: string;
  RestoredAt: string | null;
}

export interface LedgerSnapshot {
  transactions: TransactionRow[];
  payees: PayeeRow[];
  categories: CategoryRow[];
  exchangeRates: ExchangeRateRow[];
  recordHistory: RecordHistoryEntry[];
  extraTables: string[];
}

export interface TableSchemaSummary {
  name: string;
  isCore: boolean;
  rowCount: number;
  columns: Array<{ name: string; type: string; pk: boolean }>;
}

export type MainTab = 'ledger' | 'analytics' | 'lists' | 'health' | 'history';
export type ListsSubTab = 'categories' | 'payees' | 'exchange_rates';
