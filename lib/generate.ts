import type { CommitmentMaster, DataState, MonthKey, MonthlyCommitment } from './types';
import { addMonths, clampDay, dateToDays, daysInMonth, monthDiff } from './dates';

/** Number of occurrences of a master commitment inside a commitment month (0 = not due). */
export function occurrencesInMonth(m: CommitmentMaster, month: MonthKey): number {
  const start = m.startDate;
  const startMonth = start.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  if (monthEnd < start) return 0;
  if (m.endDate && m.endDate < monthStart) return 0;

  const countEveryDays = (step: number) => {
    // Count dates start + k*step that fall inside [monthStart, monthEnd] (and before endDate).
    const s = dateToDays(start);
    const a = Math.max(dateToDays(monthStart), s);
    const b = Math.min(dateToDays(monthEnd), m.endDate ? dateToDays(m.endDate) : Infinity);
    if (b < a) return 0;
    const firstK = Math.ceil((a - s) / step);
    const lastK = Math.floor((b - s) / step);
    return Math.max(0, lastK - firstK + 1);
  };
  const everyMonths = (n: number) => {
    const d = monthDiff(startMonth, month);
    return d >= 0 && d % n === 0 ? 1 : 0;
  };

  switch (m.frequency) {
    case 'weekly':
      return countEveryDays(7);
    case 'biweekly':
      return countEveryDays(14);
    case 'monthly':
      return everyMonths(1);
    case 'quarterly':
      return everyMonths(3);
    case 'semiannual':
      return everyMonths(6);
    case 'yearly':
      return everyMonths(12);
    case 'oneoff':
      return month === startMonth ? 1 : 0;
    case 'custom': {
      const n = Math.max(1, m.customEvery ?? 1);
      if (m.customUnit === 'day') return countEveryDays(n);
      if (m.customUnit === 'week') return countEveryDays(n * 7);
      return everyMonths(n);
    }
  }
}

/** First due date in the month for display. */
function dueDateFor(m: CommitmentMaster, month: MonthKey): string | null {
  if (m.frequency === 'weekly' || m.frequency === 'biweekly' || (m.frequency === 'custom' && m.customUnit !== 'month')) {
    const step = m.frequency === 'weekly' ? 7 : m.frequency === 'biweekly' ? 14 : (m.customEvery ?? 1) * (m.customUnit === 'week' ? 7 : 1);
    const s = dateToDays(m.startDate);
    const a = Math.max(dateToDays(`${month}-01`), s);
    const k = Math.ceil((a - s) / step);
    return new Date((s + k * step) * 86400000).toISOString().slice(0, 10);
  }
  if (m.dueDay) return clampDay(month, m.dueDay);
  if (m.frequency === 'oneoff') return m.startDate;
  return null;
}

export function instanceFromMaster(m: CommitmentMaster, month: MonthKey, salaryOffset: number, now: string, occurrences: number): MonthlyCommitment {
  const per = m.defaultAmountSen;
  const useDefault = m.amountType === 'fixed' || m.variableUsesDefault;
  return {
    // Deterministic ID: two devices generating the same month produce the same record (no duplicates after sync).
    id: `mc-${m.id}-${month}`,
    createdAt: now,
    updatedAt: now,
    masterId: m.id,
    month,
    salaryMonth: addMonths(month, salaryOffset),
    profileId: m.profileId,
    name: m.name,
    category: m.category,
    classification: m.classification,
    transferToProfileId: m.transferToProfileId,
    expectedSen: useDefault && per !== null ? per * occurrences : null,
    amountType: m.amountType,
    occurrences,
    dueDate: dueDateFor(m, month),
    skipped: false,
    settledManually: false,
    receiptRequired: m.receiptRequired,
    autoGmail: m.autoGmail,
    notes: occurrences > 1 ? `${occurrences} kali bulan ini` : '',
    order: m.order,
    source: 'generated',
  };
}

/**
 * Create missing monthly instances from active masters. Never duplicates (masterId+month),
 * never recreates a one-off that already exists in any month, never copies payment status/receipts.
 */
export function generateForMonth(state: DataState, month: MonthKey, now: string): MonthlyCommitment[] {
  const existing = new Set(state.monthly.map((c) => `${c.masterId}:${c.month}`));
  const deletedKeys = new Set(state.meta[`generation:removed:${month}`]?.split(',') ?? []);
  const out: MonthlyCommitment[] = [];
  for (const m of state.masters) {
    if (!m.active) continue;
    if (existing.has(`${m.id}:${month}`) || deletedKeys.has(m.id)) continue;
    if (m.frequency === 'oneoff' && state.monthly.some((c) => c.masterId === m.id)) continue;
    const n = occurrencesInMonth(m, month);
    if (n <= 0) continue;
    out.push(instanceFromMaster(m, month, state.settings.salaryMonthOffset, now, n));
  }
  return out;
}
