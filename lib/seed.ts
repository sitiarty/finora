import type { AmountType, Classification, CommitmentMaster, DataState, Frequency, HouseholdProfile, MonthlyCommitment, MonthlyIncome, Payment } from './types';
import { Change, put, uid } from './db';
import { rmToSen } from './money';
import { addMonths } from './dates';
import { withBase } from './base';

export const SEED_KEY = 'seed:2026-12:v1';
export const SEED_MONTH = '2026-12';
export const SEED_PAYMENT_NOTE = 'Diimport sebagai sudah dibayar — tarikh bayaran tidak direkod.';

export type SeedRow = { name: string; rm: number | null; paid: boolean; cls: Classification; freq: Frequency; amountType: AmountType; category: string; to?: string };

/** Personal initial data lives in public/seed-data.json, which is git-ignored (never published). */
export interface SeedData {
  month: string;
  profiles: { name: string; oldName?: string; salaryRM: number; color: string; rows: SeedRow[] }[];
}

/** Load the local initial-data file. Returns null when absent (e.g. the public GitHub Pages build). */
export async function loadSeedData(): Promise<SeedData | null> {
  try {
    const r = await fetch(withBase('/seed-data.json'), { cache: 'no-store' });
    if (!r.ok) return null;
    const d = (await r.json()) as SeedData;
    if (!Array.isArray(d?.profiles) || !d.profiles.every((p) => typeof p.name === 'string' && Array.isArray(p.rows))) return null;
    return d;
  } catch {
    return null;
  }
}

export interface SeedResult {
  changes: Change[];
  created: number;
  skipped: string[];
}

/**
 * Build the December 2026 initial import. Only adds records; never overwrites existing ones.
 * Paid items get a payment record with NO payment date and NO receipt; nothing is marked Gmail synced.
 */
export function buildSeed(state: DataState, data: SeedData): SeedResult {
  if (state.meta[SEED_KEY]) throw new Error('Data awal Disember 2026 telah diimport sebelum ini.');
  const now = new Date().toISOString();
  const changes: Change[] = [];
  const skipped: string[] = [];
  let created = 0;

  const ensureProfile = (name: string, oldName: string | undefined, salarySen: number, color: string, order: number): HouseholdProfile => {
    const names = [name.toLowerCase(), ...(oldName ? [oldName.toLowerCase()] : [])];
    const found = state.profiles.find((p) => names.includes(p.name.trim().toLowerCase()));
    if (found) {
      // Default profiles start with no salary; fill it from the initial data (never overwrite a value the user set).
      if (!found.defaultSalarySen && salarySen) {
        const upd = { ...found, defaultSalarySen: salarySen, updatedAt: now };
        changes.push(put('profiles', upd));
        return upd;
      }
      return found;
    }
    const p: HouseholdProfile = { id: uid(), createdAt: now, updatedAt: now, name, role: name, defaultSalarySen: salarySen, monthlyBudgetSen: null, salaryPayDay: null, active: true, color, order };
    changes.push(put('profiles', p));
    return p;
  };
  const seeded = data.profiles.map((p, i) => ({ def: p, profile: ensureProfile(p.name, p.oldName, rmToSen(p.salaryRM), p.color, i) }));
  const byName = new Map(seeded.map((x) => [x.def.name.toLowerCase(), x.profile]));
  const salaryMonth = addMonths(SEED_MONTH, -1);

  for (const { def, profile } of seeded) {
    if (!state.incomes.some((i) => i.profileId === profile.id && i.salaryMonth === salaryMonth)) {
      const inc: MonthlyIncome = { id: uid(), createdAt: now, updatedAt: now, profileId: profile.id, salaryMonth, amountSen: rmToSen(def.salaryRM), receivedDate: null, notes: 'Data awal' };
      changes.push(put('incomes', inc));
    }
  }

  const add = (profile: HouseholdProfile, rows: SeedRow[], base: number) => {
    rows.forEach((r, i) => {
      const exists = state.monthly.some((c) => c.month === SEED_MONTH && c.profileId === profile.id && c.name.trim().toLowerCase() === r.name.toLowerCase());
      if (exists) {
        skipped.push(`${profile.name}: ${r.name}`);
        return;
      }
      const sen = r.rm === null ? null : rmToSen(r.rm);
      const master: CommitmentMaster = {
        id: uid(),
        createdAt: now,
        updatedAt: now,
        name: r.name,
        profileId: profile.id,
        category: r.category,
        classification: r.cls,
        transferToProfileId: r.to ? byName.get(r.to.toLowerCase())?.id ?? null : null,
        defaultAmountSen: sen,
        amountType: r.amountType,
        variableUsesDefault: false,
        frequency: r.freq,
        customEvery: null,
        customUnit: null,
        // Start date for the fortnightly item is a placeholder — set the real first payment date in Manage Commitments.
        startDate: `${SEED_MONTH}-01`,
        endDate: null,
        dueDay: null,
        active: true,
        receiptRequired: false,
        autoGmail: false,
        notes: r.freq === 'biweekly' ? 'Sila tetapkan tarikh mula sebenar untuk kiraan 2 minggu.' : '',
        order: base + i,
      };
      const mc: MonthlyCommitment = {
        id: uid(),
        createdAt: now,
        updatedAt: now,
        masterId: master.id,
        month: SEED_MONTH,
        salaryMonth,
        profileId: profile.id,
        name: r.name,
        category: r.category,
        classification: r.cls,
        transferToProfileId: master.transferToProfileId,
        expectedSen: sen,
        amountType: r.amountType,
        occurrences: 1,
        dueDate: null,
        skipped: false,
        settledManually: false,
        receiptRequired: false,
        autoGmail: false,
        notes: '',
        order: base + i,
        source: 'seed',
      };
      changes.push(put('masters', master), put('monthly', mc));
      if (r.paid && sen !== null) {
        const pay: Payment = {
          id: uid(),
          createdAt: now,
          updatedAt: now,
          monthlyCommitmentId: mc.id,
          profileId: profile.id,
          month: SEED_MONTH,
          amountSen: sen,
          paidDate: null,
          method: null,
          bankAccount: '',
          reference: makePaymentReference(SEED_MONTH, profile.name),
          externalRef: '',
          notes: SEED_PAYMENT_NOTE,
          withoutReceipt: true,
          autoGmail: false,
          reversedAt: null,
          reversalReason: '',
          source: 'seed',
        };
        changes.push(put('payments', pay));
      }
      created++;
    });
  };
  seeded.forEach(({ def, profile }, i) => add(profile, def.rows, i * 100));
  changes.push({ type: 'meta', key: SEED_KEY, value: now });
  return { changes, created, skipped };
}

export function makePaymentReference(month: string, profileName: string): string {
  const tag = profileName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'P';
  const rand = uid().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `FIN-${month.replace('-', '')}-${tag}-${rand}`;
}
