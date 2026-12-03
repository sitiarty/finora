// Finora V2 domain model. All money values are integer sen (RM1.00 = 100).
// `null` amount means "unknown / belum isi" and must never be treated as zero.

export type ID = string;
export type ISODate = string; // YYYY-MM-DD (Asia/Kuala_Lumpur calendar date)
export type ISODateTime = string; // full ISO timestamp
export type MonthKey = string; // YYYY-MM
export type Sen = number;

export interface BaseRecord {
  id: ID;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface HouseholdProfile extends BaseRecord {
  name: string;
  role: string;
  defaultSalarySen: Sen;
  monthlyBudgetSen: Sen | null;
  salaryPayDay: number | null; // 1-31
  active: boolean;
  color: string;
  order: number;
}

/** Salary actually received for a given salary month (separate from profile master data). */
export interface MonthlyIncome extends BaseRecord {
  profileId: ID;
  salaryMonth: MonthKey;
  amountSen: Sen;
  receivedDate: ISODate | null;
  notes: string;
}

export type Classification = 'expense' | 'savings' | 'emergency' | 'debt' | 'transfer' | 'sinking' | 'oneoff';
export type AmountType = 'fixed' | 'variable';
export type Frequency = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'oneoff' | 'custom';
export type IntervalUnit = 'day' | 'week' | 'month';

export interface CommitmentMaster extends BaseRecord {
  name: string;
  profileId: ID;
  category: string;
  classification: Classification;
  /** Internal transfer target profile (e.g. Nafkah Syg → Syg). */
  transferToProfileId: ID | null;
  defaultAmountSen: Sen | null; // per occurrence
  amountType: AmountType;
  /** For variable commitments: pre-fill the default amount instead of "Belum isi". */
  variableUsesDefault: boolean;
  frequency: Frequency;
  customEvery: number | null;
  customUnit: IntervalUnit | null;
  startDate: ISODate;
  endDate: ISODate | null;
  dueDay: number | null;
  active: boolean;
  receiptRequired: boolean;
  autoGmail: boolean;
  notes: string;
  order: number;
}

export type CommitmentSource = 'generated' | 'manual' | 'seed';

export interface MonthlyCommitment extends BaseRecord {
  masterId: ID | null;
  month: MonthKey; // commitment month
  salaryMonth: MonthKey;
  profileId: ID;
  name: string;
  category: string;
  classification: Classification;
  transferToProfileId: ID | null;
  expectedSen: Sen | null;
  amountType: AmountType;
  occurrences: number;
  dueDate: ISODate | null;
  skipped: boolean;
  /** Explicitly confirmed as settled (e.g. paid amount differs, or expected amount unknown). */
  settledManually: boolean;
  receiptRequired: boolean;
  autoGmail: boolean;
  notes: string;
  order: number;
  source: CommitmentSource;
}

export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'skipped';
export type PaymentMethod = 'transfer' | 'duitnow' | 'fpx' | 'card' | 'cash' | 'autodebit' | 'cheque' | 'other';

export interface Payment extends BaseRecord {
  monthlyCommitmentId: ID;
  profileId: ID;
  month: MonthKey;
  amountSen: Sen;
  paidDate: ISODate | null;
  method: PaymentMethod | null;
  bankAccount: string;
  reference: string; // unique Finora payment reference, used for Gmail de-duplication
  externalRef: string; // bank / FPX reference entered by user
  notes: string;
  withoutReceipt: boolean;
  autoGmail: boolean;
  reversedAt: ISODateTime | null;
  reversalReason: string;
  source: CommitmentSource;
}

export type TransactionKind = 'income' | 'expense' | 'savings' | 'transfer';

export interface Transaction extends BaseRecord {
  date: ISODate;
  description: string;
  amountSen: Sen;
  kind: TransactionKind;
  category: string;
  profileId: ID | null;
  notes: string;
  legacyKind?: string; // preserved from V1 (expense/income/bill/document)
  legacyPaid?: boolean;
}

export type SyncState = 'not_configured' | 'pending' | 'syncing' | 'synced' | 'failed' | 'uncertain' | 'no_receipt';

export type AttachmentOwner = 'payment' | 'transaction' | 'statement' | 'document';

export type DocumentCategory =
  | 'receipt'
  | 'bank_statement'
  | 'salary_slip'
  | 'insurance'
  | 'loan'
  | 'savings_statement'
  | 'monthly_report'
  | 'other';

export interface Attachment extends BaseRecord {
  ownerType: AttachmentOwner;
  ownerId: ID;
  paymentId: ID | null;
  monthlyCommitmentId: ID | null;
  profileId: ID | null;
  month: MonthKey | null;
  category: DocumentCategory;
  title: string; // used for standalone documents
  originalName: string;
  displayName: string;
  mimeType: string;
  size: number;
  hash: string; // sha-256 when available, otherwise name+size fingerprint
  uploadedAt: ISODateTime;
  gmailMessageId: string | null;
  driveFileId: string | null;
  driveSync: SyncState;
  notes: string;
}

export interface BankStatement extends BaseRecord {
  bankName: string;
  accountNickname: string;
  profileId: ID | null;
  statementMonth: number; // 1-12
  statementYear: number;
  notes: string;
  autoGmail: boolean;
}

export interface Budget extends BaseRecord {
  month: MonthKey;
  category: string;
  profileId: ID | null;
  limitSen: Sen;
}

export interface SavingsGoal extends BaseRecord {
  name: string;
  targetSen: Sen;
  profileId: ID | null;
  targetDate: ISODate | null;
  /** Commitment names whose payments count towards this goal (e.g. "ASB anak"). */
  linkedCommitmentNames: string[];
  openingSen: Sen;
  notes: string;
}

export interface SavingsContribution extends BaseRecord {
  goalId: ID;
  date: ISODate;
  amountSen: Sen;
  notes: string;
}

export type SyncJobKind = 'payment_receipt' | 'bank_statement' | 'monthly_report' | 'test_email' | 'drive_upload';

export interface SyncJob extends BaseRecord {
  kind: SyncJobKind;
  target: 'gmail' | 'drive';
  refId: ID; // payment / statement / attachment id
  reference: string; // unique idempotency key sent to the server
  status: SyncState;
  attempts: number;
  lastError: string;
  lastAttemptAt: ISODateTime | null;
  resultId: string | null; // Gmail message ID or Drive file ID
  meta: Record<string, string>;
}

export interface SyncHistory extends BaseRecord {
  jobId: ID | null;
  kind: SyncJobKind | 'sheets_sync' | 'connection';
  status: 'success' | 'failure' | 'info';
  message: string;
}

export interface Tombstone {
  id: ID;
  store: StoreName;
  deletedAt: ISODateTime;
}

export type Language = 'ms' | 'en';
export type Theme = 'light' | 'dark' | 'system';

export interface AppSettings {
  id: 'app';
  updatedAt: ISODateTime;
  language: Language;
  currency: 'MYR';
  dateFormat: 'DD/MM/YYYY';
  theme: Theme;
  defaultProfileId: ID | null;
  defaultLanding: string;
  salaryMonthOffset: number; // commitment month + offset = salary month (default -1)
  autoGenerate: boolean;
  gmailAutoBackup: boolean;
  backupRecipient: string;
  backupRecipientConfirmed: boolean;
  gmailLabels: boolean;
  driveSync: boolean;
  sheetsSync: boolean;
  receiptRequiredDefault: boolean;
  backupFrequency: 'off' | 'weekly' | 'monthly';
  lastBackupAt: ISODateTime | null;
  monthlyReportDay: number | null; // 1-28, sent when app is opened on/after that day
  lastMonthlyReportSent: MonthKey | null;
  lastSheetsSyncAt: ISODateTime | null;
  /** Google OAuth Client ID (public identifier, not a secret). Falls back to NEXT_PUBLIC_GOOGLE_CLIENT_ID. */
  googleClientId: string;
  /** Optional app PIN (device-local). PBKDF2-SHA256 hash + salt, never the PIN itself. */
  pinHash: string | null;
  pinSalt: string | null;
  lockAfterMin: number;
}

export type StoreName =
  | 'profiles'
  | 'incomes'
  | 'masters'
  | 'monthly'
  | 'payments'
  | 'transactions'
  | 'attachments'
  | 'statements'
  | 'budgets'
  | 'goals'
  | 'contributions'
  | 'syncJobs'
  | 'syncHistory';

export interface StoreMap {
  profiles: HouseholdProfile;
  incomes: MonthlyIncome;
  masters: CommitmentMaster;
  monthly: MonthlyCommitment;
  payments: Payment;
  transactions: Transaction;
  attachments: Attachment;
  statements: BankStatement;
  budgets: Budget;
  goals: SavingsGoal;
  contributions: SavingsContribution;
  syncJobs: SyncJob;
  syncHistory: SyncHistory;
}

export type DataState = { [K in StoreName]: StoreMap[K][] } & {
  settings: AppSettings;
  tombstones: Tombstone[];
  meta: Record<string, string>;
};

export const SYNCED_STORES: StoreName[] = [
  'profiles',
  'incomes',
  'masters',
  'monthly',
  'payments',
  'transactions',
  'attachments',
  'statements',
  'budgets',
  'goals',
  'contributions',
];
