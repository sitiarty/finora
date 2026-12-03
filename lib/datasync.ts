'use client';
/**
 * Phone ⇄ PC data sync through the user's own Google Drive (same idea as rekodperibadi's rekod.json).
 *
 * Source of truth: the merged file `Finora/finora-data.json` in Drive. Each device keeps a full local copy (IndexedDB).
 * Conflict rule (per record): the version with the newer `updatedAt` wins; ties keep the local copy.
 * Deletions travel as tombstones: a tombstone removes a record only if it is newer than the record's last edit,
 * so an older device can never silently resurrect or overwrite newer data.
 * Files (receipts) are not in this JSON — they live in Drive as normal files and are fetched on demand.
 */
import type { DataState, StoreName, Tombstone } from './types';
import { SYNCED_STORES } from './types';
import { Change, put } from './db';
import { driveJson, findDataFile, writeDataFile } from './drive';

export interface SyncPayload {
  app: 'finora';
  version: 1;
  updatedAt: string;
  records: Partial<Record<StoreName, { id: string; updatedAt: string }[]>>;
  tombstones: Tombstone[];
  meta: Record<string, string>;
}

/** Meta keys that must be shared so devices agree (e.g. seed already imported, generation removals). */
export const sharedMeta = (k: string) => k.startsWith('seed:') || k.startsWith('generation:removed:') || k.startsWith('bank:');

/** For JSON meta values carrying `updatedAt` (e.g. bank balance): keep the newer one. */
function newerJson(a: string, b: string): string {
  const at = (v: string) => {
    try {
      return String((JSON.parse(v) as { updatedAt?: string }).updatedAt ?? '');
    } catch {
      return '';
    }
  };
  return at(a) > at(b) ? a : b;
}

export function toPayload(state: DataState): SyncPayload {
  const records: SyncPayload['records'] = {};
  for (const s of SYNCED_STORES) records[s] = state[s] as unknown as { id: string; updatedAt: string }[];
  return {
    app: 'finora',
    version: 1,
    updatedAt: new Date().toISOString(),
    records,
    tombstones: state.tombstones,
    meta: Object.fromEntries(Object.entries(state.meta).filter(([k]) => sharedMeta(k))),
  };
}

export interface MergeResult {
  payload: SyncPayload; // what goes back to Drive
  local: Change[]; // what this device must apply
  pulled: number;
  removed: number;
}

export function merge(state: DataState, remote: SyncPayload): MergeResult {
  const local: Change[] = [];
  let pulled = 0;
  let removed = 0;

  // Tombstones: union, keep the latest deletion per id.
  const tombs = new Map<string, Tombstone>();
  for (const t of [...state.tombstones, ...(remote.tombstones ?? [])]) {
    const cur = tombs.get(t.id);
    if (!cur || t.deletedAt > cur.deletedAt) tombs.set(t.id, t);
  }

  const out: SyncPayload['records'] = {};
  for (const s of SYNCED_STORES) {
    const mine = new Map((state[s] as unknown as { id: string; updatedAt: string }[]).map((r) => [r.id, r]));
    const theirs = new Map((remote.records?.[s] ?? []).map((r) => [r.id, r]));
    const merged: { id: string; updatedAt: string }[] = [];
    for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
      const a = mine.get(id);
      const b = theirs.get(id);
      const winner = !a ? b! : !b ? a : b.updatedAt > a.updatedAt ? b : a;
      const t = tombs.get(id);
      if (t && t.deletedAt >= winner.updatedAt) {
        if (a) {
          local.push({ type: 'delete', store: s, id });
          removed++;
        }
        continue;
      }
      if (t) tombs.delete(id); // edited after deletion → record wins
      merged.push(winner);
      if (winner !== a) {
        local.push(put(s, winner as never));
        pulled++;
      }
    }
    out[s] = merged;
  }

  const meta = { ...(remote.meta ?? {}) };
  for (const [k, v] of Object.entries(state.meta)) {
    if (!sharedMeta(k)) continue;
    if (k.startsWith('generation:removed:') && meta[k]) meta[k] = [...new Set([...meta[k].split(','), ...v.split(',')])].filter(Boolean).join(',');
    else if (k.startsWith('bank:') && meta[k]) meta[k] = newerJson(meta[k], v);
    else meta[k] = v;
  }
  for (const [k, v] of Object.entries(meta)) if (state.meta[k] !== v) local.push({ type: 'meta', key: k, value: v });

  // Keep tombstones for 180 days (enough for any device to catch up).
  const cutoff = new Date(Date.now() - 180 * 86400000).toISOString();
  return {
    payload: { app: 'finora', version: 1, updatedAt: new Date().toISOString(), records: out, tombstones: [...tombs.values()].filter((t) => t.deletedAt > cutoff), meta },
    local,
    pulled,
    removed,
  };
}

/** Stores that hold real household data (profiles alone are just the automatic defaults). */
const CONTENT_STORES = ['masters', 'monthly', 'payments', 'incomes', 'transactions', 'attachments', 'statements', 'budgets', 'goals', 'contributions'] as const;

/** True when the local device has any real data worth publishing. */
export function hasLocalContent(state: DataState): boolean {
  return CONTENT_STORES.some((k) => (state[k] as unknown[]).length > 0);
}

/** True when the Drive copy holds real data. An empty copy (e.g. written by a fresh browser) must never replace local data. */
export function hasRemoteContent(remote: SyncPayload): boolean {
  return CONTENT_STORES.some((k) => (remote.records?.[k]?.length ?? 0) > 0);
}

/**
 * Profiles with the same name created independently on two devices (e.g. the default Husband/Wife).
 * Returns the ids of duplicates that nothing refers to, so they can be removed safely.
 */
export function unusedDuplicateProfiles(state: DataState): string[] {
  const used = new Set<string>();
  for (const k of SYNCED_STORES) {
    if (k === 'profiles') continue;
    for (const r of state[k] as unknown as { profileId?: string | null; transferToProfileId?: string | null }[]) {
      if (r.profileId) used.add(r.profileId);
      if (r.transferToProfileId) used.add(r.transferToProfileId);
    }
  }
  const groups = new Map<string, DataState['profiles']>();
  for (const p of state.profiles) {
    const n = p.name.trim().toLowerCase();
    groups.set(n, [...(groups.get(n) ?? []), p]);
  }
  const out: string[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const keep = g.find((p) => used.has(p.id)) ?? [...g].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    for (const p of g) if (p.id !== keep.id && !used.has(p.id)) out.push(p.id);
  }
  return out;
}

/** A device whose data is only the automatic first-run setup (no real user entries yet). */
export function isPristine(state: DataState): boolean {
  return (
    state.payments.every((p) => p.source === 'seed') &&
    state.monthly.every((m) => m.source === 'seed' || m.source === 'generated') &&
    state.attachments.length === 0 &&
    state.transactions.length === 0 &&
    state.incomes.every((i) => i.notes === 'Data awal') &&
    state.statements.length === 0 &&
    state.goals.length === 0
  );
}

export async function readRemote(): Promise<{ fileId: string | null; payload: SyncPayload | null }> {
  const f = await findDataFile();
  if (!f) return { fileId: null, payload: null };
  const payload = await driveJson<SyncPayload>(f.id);
  if (payload?.app !== 'finora') throw new Error('Fail data Finora dalam Drive tidak sah.');
  return { fileId: f.id, payload };
}

export async function writeRemote(fileId: string | null, payload: SyncPayload): Promise<string> {
  return writeDataFile(fileId, JSON.stringify(payload));
}
