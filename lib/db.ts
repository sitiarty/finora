'use client';
import type {
  AppSettings,
  Attachment,
  Budget,
  CommitmentMaster,
  DataState,
  HouseholdProfile,
  SavingsGoal,
  StoreMap,
  StoreName,
  Tombstone,
  Transaction,
} from './types';
import { SYNCED_STORES } from './types';

export const DB_NAME = 'finora';
/**
 * Schema history
 *  v1 (Finora V1): single object store `data`, key `main` → { entries, budgets, goals, bills }.
 *  v2 (Finora V2): normalised stores, attachments as Blobs, sync queue, tombstones.
 *      The V1 `data` store is kept untouched as a read-only backup.
 */
export const DB_VERSION = 2;

export const STORES: StoreName[] = [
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
  'syncJobs',
  'syncHistory',
];

const INDEXES: Partial<Record<StoreName, string[]>> = {
  monthly: ['month', 'masterId'],
  payments: ['monthlyCommitmentId', 'month'],
  attachments: ['ownerId', 'paymentId'],
  incomes: ['profileId'],
  syncJobs: ['status'],
};

export function uid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // randomUUID requires a secure context; plain-HTTP LAN access falls back to getRandomValues.
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function defaultSettings(now: string): AppSettings {
  return {
    id: 'app',
    updatedAt: now,
    language: 'ms',
    currency: 'MYR',
    dateFormat: 'DD/MM/YYYY',
    theme: 'light',
    defaultProfileId: null,
    defaultLanding: '/',
    salaryMonthOffset: -1,
    autoGenerate: true,
    gmailAutoBackup: false,
    backupRecipient: '',
    backupRecipientConfirmed: false,
    gmailLabels: false,
    driveSync: true,
    sheetsSync: false,
    receiptRequiredDefault: false,
    backupFrequency: 'monthly',
    lastBackupAt: null,
    monthlyReportDay: null,
    lastMonthlyReportSent: null,
    lastSheetsSyncAt: null,
    googleClientId: '',
    pinHash: null,
    pinSalt: null,
    lockAfterMin: 5,
  };
}

export function defaultProfiles(now: string): HouseholdProfile[] {
  return [
    { id: uid(), createdAt: now, updatedAt: now, name: 'Husband', role: 'Husband', defaultSalarySen: 0, monthlyBudgetSen: null, salaryPayDay: null, active: true, color: '#0D524A', order: 0 },
    { id: uid(), createdAt: now, updatedAt: now, name: 'Wife', role: 'Wife', defaultSalarySen: 0, monthlyBudgetSen: null, salaryPayDay: null, active: true, color: '#0D9488', order: 1 },
  ];
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) return null;
  const mime = m[1] || 'application/octet-stream';
  try {
    if (m[2]) {
      const bin = atob(m[3]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(m[3])], { type: mime });
  } catch {
    return null;
  }
}

type V1Data = {
  entries?: { id: string; date: string; name: string; amount: number; kind: string; category: string; paid: boolean; files?: { name: string; data: string }[] }[];
  budgets?: Record<string, number>;
  goals?: { name: string; target: number; saved: number }[];
  bills?: { name: string; amount: number; day: number }[];
};

/** Convert the V1 single-document store into V2 records inside the upgrade transaction. */
function migrateV1(tx: IDBTransaction, v1: V1Data, profiles: HouseholdProfile[]) {
  const now = new Date().toISOString();
  const toSen = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : 0);
  const firstProfile = profiles[0]?.id ?? null;
  const put = <K extends StoreName>(store: K, value: StoreMap[K]) => tx.objectStore(store).put(value);

  for (const e of v1.entries ?? []) {
    const isDoc = e.kind === 'document';
    if (!isDoc) {
      const t: Transaction = {
        id: e.id || uid(),
        createdAt: now,
        updatedAt: now,
        date: e.date,
        description: e.name,
        amountSen: toSen(e.amount),
        kind: e.kind === 'income' ? 'income' : 'expense',
        category: e.category || 'Lain-lain',
        profileId: null,
        notes: '',
        legacyKind: e.kind,
        legacyPaid: e.paid,
      };
      put('transactions', t);
    }
    (e.files ?? []).forEach((f, i) => {
      const blob = dataUrlToBlob(f.data);
      if (!blob) return;
      const id = uid();
      const a: Attachment = {
        id,
        createdAt: now,
        updatedAt: now,
        ownerType: isDoc ? 'document' : 'transaction',
        ownerId: isDoc ? id : e.id,
        paymentId: null,
        monthlyCommitmentId: null,
        profileId: null,
        month: e.date?.slice(0, 7) ?? null,
        category: isDoc ? 'other' : 'receipt',
        title: isDoc ? `${e.name}${i ? ` (${i + 1})` : ''}` : e.name,
        originalName: f.name,
        displayName: f.name,
        mimeType: blob.type,
        size: blob.size,
        hash: `v1:${f.name}:${blob.size}`,
        uploadedAt: now,
        gmailMessageId: null,
        driveFileId: null,
        driveSync: 'not_configured',
        notes: 'Dipindahkan dari Finora V1',
      };
      put('attachments', a);
      tx.objectStore('blobs').put(blob, id);
    });
  }

  for (const [key, limit] of Object.entries(v1.budgets ?? {})) {
    const [month, category] = key.split(':');
    if (!month || !category) continue;
    const b: Budget = { id: uid(), createdAt: now, updatedAt: now, month, category, profileId: null, limitSen: toSen(limit) };
    put('budgets', b);
  }

  (v1.goals ?? []).forEach((g) => {
    const goal: SavingsGoal = { id: uid(), createdAt: now, updatedAt: now, name: g.name, targetSen: toSen(g.target), profileId: null, targetDate: null, linkedCommitmentNames: [], openingSen: toSen(g.saved), notes: 'Dipindahkan dari Finora V1' };
    put('goals', goal);
  });

  (v1.bills ?? []).forEach((b, i) => {
    if (!firstProfile) return;
    const m: CommitmentMaster = {
      id: uid(),
      createdAt: now,
      updatedAt: now,
      name: b.name,
      profileId: firstProfile,
      category: 'Utiliti',
      classification: 'expense',
      transferToProfileId: null,
      defaultAmountSen: toSen(b.amount),
      amountType: 'fixed',
      variableUsesDefault: false,
      frequency: 'monthly',
      customEvery: null,
      customUnit: null,
      startDate: now.slice(0, 7) + '-01',
      endDate: null,
      dueDay: b.day || null,
      // Imported inactive so V1 templates never silently change a profile's totals.
      active: false,
      receiptRequired: false,
      autoGmail: false,
      notes: 'Templat bil dari Finora V1 — semak profil & kategori, kemudian aktifkan.',
      order: 1000 + i,
    };
    put('masters', m);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const tx = req.transaction!;
      const oldVersion = ev.oldVersion;
      if (oldVersion < 1) db.createObjectStore('data');
      if (oldVersion < 2) {
        for (const s of STORES) {
          const os = db.createObjectStore(s, { keyPath: 'id' });
          for (const idx of INDEXES[s] ?? []) os.createIndex(idx, idx, { unique: false });
        }
        db.createObjectStore('blobs');
        db.createObjectStore('settings', { keyPath: 'id' });
        db.createObjectStore('meta');
        db.createObjectStore('tombstones', { keyPath: 'id' });

        const now = new Date().toISOString();
        const profiles = defaultProfiles(now);
        profiles.forEach((p) => tx.objectStore('profiles').put(p));
        tx.objectStore('settings').put(defaultSettings(now));
        tx.objectStore('meta').put(now, 'schema:v2:createdAt');

        if (oldVersion === 1) {
          const get = tx.objectStore('data').get('main');
          get.onsuccess = () => {
            const v1 = get.result as V1Data | undefined;
            if (v1) {
              migrateV1(tx, v1, profiles);
              tx.objectStore('meta').put(now, 'migration:v1:at');
            }
          };
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => reject(new Error('Finora dibuka dalam tab lain dengan versi lama. Tutup tab lain dan muat semula.'));
  });
  return dbPromise;
}

function reqP<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function loadAll(): Promise<DataState> {
  const db = await openDB();
  const tx = db.transaction([...STORES, 'settings', 'meta', 'tombstones'], 'readonly');
  const out: Partial<DataState> = {};
  await Promise.all(
    STORES.map(async (s) => {
      (out as Record<string, unknown>)[s] = await reqP(tx.objectStore(s).getAll());
    }),
  );
  const settings = (await reqP(tx.objectStore('settings').get('app'))) as AppSettings | undefined;
  out.settings = { ...defaultSettings(new Date().toISOString()), ...(settings ?? {}) };
  out.tombstones = (await reqP(tx.objectStore('tombstones').getAll())) as Tombstone[];
  const metaKeys = (await reqP(tx.objectStore('meta').getAllKeys())) as string[];
  const metaVals = (await reqP(tx.objectStore('meta').getAll())) as string[];
  out.meta = Object.fromEntries(metaKeys.map((k, i) => [String(k), String(metaVals[i])]));
  return out as DataState;
}

export type Change =
  | { type: 'put'; store: StoreName; value: StoreMap[StoreName] }
  | { type: 'delete'; store: StoreName; id: string }
  /** Remove locally without a sync tombstone (used when a fresh device adopts the Drive copy). */
  | { type: 'purge'; store: StoreName; id: string }
  | { type: 'blob'; id: string; blob: Blob }
  | { type: 'blobDelete'; id: string }
  | { type: 'settings'; value: AppSettings }
  | { type: 'meta'; key: string; value: string };

export const put = <K extends StoreName>(store: K, value: StoreMap[K]): Change => ({ type: 'put', store, value });
export const del = (store: StoreName, id: string): Change => ({ type: 'delete', store, id });

/** Atomically write a set of changes. Deletes in synced stores leave a tombstone for cross-device sync. */
export async function commit(changes: Change[]): Promise<Tombstone[]> {
  if (!changes.length) return [];
  const db = await openDB();
  const now = new Date().toISOString();
  const tombs: Tombstone[] = [];
  const stores = new Set<string>(['tombstones']);
  for (const c of changes) {
    if (c.type === 'put' || c.type === 'delete' || c.type === 'purge') stores.add(c.store);
    else if (c.type === 'blob' || c.type === 'blobDelete') stores.add('blobs');
    else if (c.type === 'settings') stores.add('settings');
    else stores.add('meta');
  }
  const tx = db.transaction([...stores], 'readwrite');
  for (const c of changes) {
    if (c.type === 'put') tx.objectStore(c.store).put(c.value);
    else if (c.type === 'delete') {
      tx.objectStore(c.store).delete(c.id);
      if (SYNCED_STORES.includes(c.store)) {
        const t: Tombstone = { id: c.id, store: c.store, deletedAt: now };
        tx.objectStore('tombstones').put(t);
        tombs.push(t);
      }
    } else if (c.type === 'purge') tx.objectStore(c.store).delete(c.id);
    else if (c.type === 'blob') tx.objectStore('blobs').put(c.blob, c.id);
    else if (c.type === 'blobDelete') tx.objectStore('blobs').delete(c.id);
    else if (c.type === 'settings') tx.objectStore('settings').put(c.value);
    else tx.objectStore('meta').put(c.value, c.key);
  }
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error('Transaksi storan dibatalkan (ruang storan penuh?)'));
  });
  return tombs;
}

/** Apply committed changes to the in-memory snapshot (pure). */
export function applyChanges(state: DataState, changes: Change[], tombs: Tombstone[]): DataState {
  const next: DataState = { ...state };
  const touched = new Set<StoreName>();
  for (const c of changes) {
    if (c.type === 'put' || c.type === 'delete' || c.type === 'purge') {
      if (!touched.has(c.store)) {
        (next as Record<string, unknown>)[c.store] = [...(next[c.store] as unknown[])];
        touched.add(c.store);
      }
      const arr = next[c.store] as { id: string }[];
      const id = c.type === 'put' ? (c.value as { id: string }).id : c.id;
      const i = arr.findIndex((x) => x.id === id);
      if (c.type === 'put') {
        if (i >= 0) arr[i] = c.value as { id: string };
        else arr.push(c.value as { id: string });
      } else if (i >= 0) arr.splice(i, 1);
    } else if (c.type === 'settings') next.settings = c.value;
    else if (c.type === 'meta') next.meta = { ...next.meta, [c.key]: c.value };
  }
  if (tombs.length) {
    const ids = new Set(tombs.map((t) => t.id));
    next.tombstones = [...state.tombstones.filter((t) => !ids.has(t.id)), ...tombs];
  }
  return next;
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  const db = await openDB();
  return (await reqP(db.transaction('blobs').objectStore('blobs').get(id))) as Blob | undefined;
}

export async function allBlobKeys(): Promise<string[]> {
  const db = await openDB();
  return (await reqP(db.transaction('blobs').objectStore('blobs').getAllKeys())) as string[];
}

export async function readLegacyV1(): Promise<unknown> {
  const db = await openDB();
  return reqP(db.transaction('data').objectStore('data').get('main'));
}

/** Replace the whole database (restore). Caller must confirm with the user first. */
export async function replaceAll(state: DataState, blobs: Map<string, Blob>): Promise<void> {
  const db = await openDB();
  const names = [...STORES, 'blobs', 'settings', 'meta', 'tombstones'];
  const tx = db.transaction(names, 'readwrite');
  for (const n of names) tx.objectStore(n).clear();
  for (const s of STORES) for (const r of state[s] as { id: string }[]) tx.objectStore(s).put(r);
  tx.objectStore('settings').put(state.settings);
  for (const [k, v] of Object.entries(state.meta)) tx.objectStore('meta').put(v, k);
  for (const t of state.tombstones) tx.objectStore('tombstones').put(t);
  for (const [k, b] of blobs) tx.objectStore('blobs').put(b, k);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error ?? new Error('Restore dibatalkan'));
  });
}

/** Clear all V2 data (reset). The V1 legacy `data` store is also cleared only when requested. */
export async function resetAll(includeLegacy: boolean): Promise<void> {
  const db = await openDB();
  const names = [...STORES, 'blobs', 'settings', 'meta', 'tombstones', ...(includeLegacy ? ['data'] : [])];
  const tx = db.transaction(names, 'readwrite');
  for (const n of names) tx.objectStore(n).clear();
  const now = new Date().toISOString();
  defaultProfiles(now).forEach((p) => tx.objectStore('profiles').put(p));
  tx.objectStore('settings').put(defaultSettings(now));
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
