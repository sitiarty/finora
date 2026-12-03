import type { DataState, HouseholdProfile, ID, MonthKey, MonthlyCommitment, Payment, PaymentStatus, Sen } from './types';
import { addMonths } from './dates';

export function activePayments(state: Pick<DataState, 'payments'>, mcId: ID): Payment[] {
  return state.payments
    .filter((p) => p.monthlyCommitmentId === mcId && !p.reversedAt)
    .sort((a, b) => (a.paidDate ?? a.createdAt).localeCompare(b.paidDate ?? b.createdAt));
}

export function paidSenFor(state: Pick<DataState, 'payments'>, mcId: ID): Sen {
  return activePayments(state, mcId).reduce((s, p) => s + p.amountSen, 0);
}

export function statusOf(mc: MonthlyCommitment, paid: Sen): PaymentStatus {
  if (mc.skipped) return 'skipped';
  if (mc.settledManually) return 'paid';
  if (mc.expectedSen !== null && paid >= mc.expectedSen && paid > 0) return 'paid';
  // Unknown bill amount (e.g. Api/Air): the amount actually paid is the bill → settled.
  if (mc.expectedSen === null && paid > 0) return 'paid';
  if (paid > 0) return 'partial';
  return 'unpaid';
}

/** Outstanding known amount (never negative; unknown expected → 0 known outstanding). */
export function outstandingOf(mc: MonthlyCommitment, paid: Sen, status: PaymentStatus): Sen {
  if (status === 'skipped' || status === 'paid' || mc.expectedSen === null) return 0;
  return Math.max(0, mc.expectedSen - paid);
}

export interface Row {
  mc: MonthlyCommitment;
  paid: Sen;
  status: PaymentStatus;
  outstanding: Sen;
  lastPaidDate: string | null;
  attachmentCount: number;
  /** Google Drive backup state of this commitment's receipts. */
  cloud: 'none' | 'pending' | 'synced' | 'failed';
}

export function buildRows(state: DataState, month: MonthKey): Row[] {
  const attByMc = new Map<string, { n: number; inDrive: number; failed: number }>();
  const failedJobs = new Set(state.syncJobs.filter((j) => j.target === 'drive' && j.status === 'failed').map((j) => j.refId));
  for (const a of state.attachments) {
    if (!a.monthlyCommitmentId) continue;
    const c = attByMc.get(a.monthlyCommitmentId) ?? { n: 0, inDrive: 0, failed: 0 };
    c.n++;
    if (a.driveFileId) c.inDrive++;
    else if (failedJobs.has(a.id)) c.failed++;
    attByMc.set(a.monthlyCommitmentId, c);
  }

  return state.monthly
    .filter((c) => c.month === month)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map((mc) => {
      const pays = activePayments(state, mc.id);
      const paid = pays.reduce((s, p) => s + p.amountSen, 0);
      const status = statusOf(mc, paid);
      const dates = pays.map((p) => p.paidDate).filter(Boolean) as string[];
      // Gmail state = worst state across this commitment's payments that have sync jobs.
      const att = attByMc.get(mc.id);
      const cloud: Row['cloud'] = !att ? 'none' : att.inDrive === att.n ? 'synced' : att.failed ? 'failed' : 'pending';
      return {
        mc,
        paid,
        status,
        outstanding: outstandingOf(mc, paid, status),
        lastPaidDate: dates.length ? dates[dates.length - 1] : null,
        attachmentCount: att?.n ?? 0,
        cloud,
      };
    });
}

/** Salary for a profile in a salary month: recorded MonthlyIncome if present, else profile default. */
export function salaryFor(state: DataState, profile: HouseholdProfile, salaryMonth: MonthKey): { sen: Sen; recorded: boolean } {
  const rec = state.incomes.filter((i) => i.profileId === profile.id && i.salaryMonth === salaryMonth);
  if (rec.length) return { sen: rec.reduce((s, i) => s + i.amountSen, 0), recorded: true };
  return { sen: profile.defaultSalarySen, recorded: false };
}

export interface ProfileSummary {
  profile: HouseholdProfile;
  salaryMonth: MonthKey;
  salary: Sen;
  salaryRecorded: boolean;
  totalKnown: Sen; // all non-skipped known commitments incl. outgoing transfers
  paid: Sen;
  outstanding: Sen;
  unknownCount: number;
  projected: Sen; // salary − known commitments (before incoming transfers)
  transferIn: Sen; // known incoming internal transfers (e.g. Nafkah)
  transferInPaid: Sen;
  projectedWithTransfers: Sen;
  actualCash: Sen; // salary − paid + transfers actually received
  completed: number;
  countable: number;
  rows: Row[];
}

export function profileSummary(state: DataState, month: MonthKey, profile: HouseholdProfile, allRows?: Row[]): ProfileSummary {
  const rows = (allRows ?? buildRows(state, month)).filter((r) => r.mc.profileId === profile.id);
  const salaryMonth = rows[0]?.mc.salaryMonth ?? addMonths(month, state.settings.salaryMonthOffset);
  const { sen: salary, recorded } = salaryFor(state, profile, salaryMonth);
  const live = rows.filter((r) => r.status !== 'skipped');
  const totalKnown = live.reduce((s, r) => s + (r.mc.expectedSen ?? 0), 0);
  const paid = live.reduce((s, r) => s + r.paid, 0);
  const outstanding = live.reduce((s, r) => s + r.outstanding, 0);
  const unknownCount = live.filter((r) => r.mc.expectedSen === null).length;
  const incoming = buildRows(state, month).filter(
    (r) => r.mc.classification === 'transfer' && r.mc.transferToProfileId === profile.id && r.status !== 'skipped',
  );
  const transferIn = incoming.reduce((s, r) => s + (r.mc.expectedSen ?? 0), 0);
  const transferInPaid = incoming.reduce((s, r) => s + r.paid, 0);
  const projected = salary - totalKnown;
  return {
    profile,
    salaryMonth,
    salary,
    salaryRecorded: recorded,
    totalKnown,
    paid,
    outstanding,
    unknownCount,
    projected,
    transferIn,
    transferInPaid,
    projectedWithTransfers: projected + transferIn,
    actualCash: salary - paid + transferInPaid,
    completed: live.filter((r) => r.status === 'paid').length,
    countable: live.length,
    rows,
  };
}

export interface HouseholdSummary {
  income: Sen;
  totalKnown: Sen; // external only (internal transfers excluded)
  paid: Sen;
  outstanding: Sen;
  unknownCount: number;
  projected: Sen;
  actualCash: Sen;
  completed: number;
  countable: number;
  transfers: Sen;
  byClass: Record<string, Sen>;
  fixed: Sen;
  variable: Sen;
}

/** Combined household: internal transfers are neither income nor expenditure (no double counting). */
export function householdSummary(state: DataState, month: MonthKey, profileIds: ID[]): HouseholdSummary {
  const rows = buildRows(state, month).filter((r) => profileIds.includes(r.mc.profileId));
  const profiles = state.profiles.filter((p) => profileIds.includes(p.id));
  const salaryMonth = addMonths(month, state.settings.salaryMonthOffset);
  const income = profiles.reduce((s, p) => s + salaryFor(state, p, rows.find((r) => r.mc.profileId === p.id)?.mc.salaryMonth ?? salaryMonth).sen, 0);
  const live = rows.filter((r) => r.status !== 'skipped');
  const isInternal = (r: Row) => r.mc.classification === 'transfer' && !!r.mc.transferToProfileId && profileIds.includes(r.mc.transferToProfileId);
  const ext = live.filter((r) => !isInternal(r));
  const byClass: Record<string, Sen> = {};
  for (const r of ext) byClass[r.mc.classification] = (byClass[r.mc.classification] ?? 0) + (r.mc.expectedSen ?? 0);
  const totalKnown = ext.reduce((s, r) => s + (r.mc.expectedSen ?? 0), 0);
  const paid = ext.reduce((s, r) => s + r.paid, 0);
  return {
    income,
    totalKnown,
    paid,
    outstanding: ext.reduce((s, r) => s + r.outstanding, 0),
    unknownCount: live.filter((r) => r.mc.expectedSen === null).length,
    projected: income - totalKnown,
    actualCash: income - paid,
    completed: live.filter((r) => r.status === 'paid').length,
    countable: live.length,
    transfers: live.filter(isInternal).reduce((s, r) => s + (r.mc.expectedSen ?? 0), 0),
    byClass,
    fixed: ext.filter((r) => r.mc.amountType === 'fixed').reduce((s, r) => s + (r.mc.expectedSen ?? 0), 0),
    variable: ext.filter((r) => r.mc.amountType === 'variable').reduce((s, r) => s + (r.mc.expectedSen ?? 0), 0),
  };
}

/** Actual spending from ad-hoc transactions in a calendar month (legacy unpaid V1 bills excluded). */
export function transactionTotals(state: DataState, month: MonthKey, profileIds: ID[] | null) {
  const tx = state.transactions.filter(
    (t) => t.date.startsWith(month) && (profileIds === null || t.profileId === null || profileIds.includes(t.profileId)) && !(t.legacyKind === 'bill' && t.legacyPaid === false),
  );
  const sum = (k: string) => tx.filter((t) => t.kind === k).reduce((s, t) => s + t.amountSen, 0);
  return { income: sum('income'), expense: sum('expense'), savings: sum('savings'), transfer: sum('transfer'), count: tx.length };
}
