'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { DataState, MonthKey } from '@/lib/types';
import { applyChanges, Change, commit as dbCommit, loadAll, put } from '@/lib/db';
import { addMonths, currentMonthKL } from '@/lib/dates';
import { generateForMonth } from '@/lib/generate';
import { EMPTY_STATUS, GoogleStatus, misplacedDriveFiles, missingDriveJobs, processQueue, relocateDriveFiles } from '@/lib/sync';
import { accountEmail, clientIdFromEnv, isSignedIn, loadSavedToken, login, logout, prepareGoogle } from '@/lib/drive';
import { I18nKey, translate } from '@/lib/i18n';
import { buildSeed, loadSeedData, SEED_KEY } from '@/lib/seed';
import { withBase } from '@/lib/base';
import { hasLocalContent, hasRemoteContent, isPristine, merge, readRemote, toPayload, unusedDuplicateProfiles, writeRemote } from '@/lib/datasync';
import { allBlobKeys } from '@/lib/db';
import { SYNCED_STORES } from '@/lib/types';

interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error' | 'info';
}

interface Ctx {
  state: DataState;
  ready: boolean;
  fatal: string;
  month: MonthKey;
  setMonth: (m: MonthKey) => void;
  commit: (changes: Change[]) => Promise<boolean>;
  reload: () => Promise<void>;
  toast: (text: string, tone?: Toast['tone']) => void;
  t: (k: I18nKey) => string;
  google: GoogleStatus;
  /** Opens the Google popup — call directly from a click handler. */
  signIn: () => Promise<boolean>;
  signOut: () => void;
  /** Phone ⇄ PC sync through Drive (finora-data.json). */
  syncData: () => Promise<boolean>;
  dataSyncBusy: boolean;
  /** Start without Google on a new device: import the initial commitments locally. */
  startWithoutGoogle: () => Promise<void>;
  runQueue: (only?: string[]) => Promise<{ done: number; failed: number; needLogin: boolean }>;
  queueBusy: boolean;
}

const FinoraContext = createContext<Ctx | null>(null);

export function useFinora(): Ctx {
  const c = useContext(FinoraContext);
  if (!c) throw new Error('useFinora outside provider');
  return c;
}

export function FinoraProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<DataState | null>(null);
  const [fatal, setFatal] = useState('');
  const [month, setMonthState] = useState<MonthKey>('');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [google, setGoogle] = useState<GoogleStatus>(EMPTY_STATUS);
  const [queueBusy, setQueueBusy] = useState(false);
  const ref = useRef<DataState | null>(null);
  const queueLock = useRef(false);
  const syncLock = useRef(false);
  const applyingRemote = useRef(false);
  const dirtyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncDataRef = useRef<() => Promise<boolean>>(async () => false);
  const [dataSyncBusy, setDataSyncBusy] = useState(false);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((v) => [...v, { id, text, tone }]);
    setTimeout(() => setToasts((v) => v.filter((x) => x.id !== id)), tone === 'error' ? 7000 : 3500);
  }, []);

  const commit = useCallback(
    async (changes: Change[]) => {
      if (!ref.current) return false;
      try {
        const tombs = await dbCommit(changes);
        const next = applyChanges(ref.current, changes, tombs);
        const touchesData = changes.some((c) => ((c.type === 'put' || c.type === 'delete') && SYNCED_STORES.includes(c.store)) || (c.type === 'meta' && (c.key.startsWith('seed:') || c.key.startsWith('generation:removed:'))));
        if (touchesData && !applyingRemote.current && next.meta['drive:dataJoined'] && isSignedIn()) {
          if (dirtyTimer.current) clearTimeout(dirtyTimer.current);
          dirtyTimer.current = setTimeout(() => void syncDataRef.current(), 8000);
        }
        ref.current = next;
        setState(next);
        return true;
      } catch (e) {
        toast(`Gagal simpan: ${e instanceof Error ? e.message : 'ralat storan'}`, 'error');
        return false;
      }
    },
    [toast],
  );

  const commitOrThrow = useCallback(
    async (c: Change[]) => {
      if (!(await commit(c))) throw new Error('Storan gagal');
    },
    [commit],
  );

  const reload = useCallback(async () => {
    const s = await loadAll();
    ref.current = s;
    setState(s);
  }, []);


  const runQueue = useCallback(
    async (only?: string[]) => {
      if (queueLock.current || !ref.current) return { done: 0, failed: 0, needLogin: false };
      queueLock.current = true;
      setQueueBusy(true);
      try {
        const r = await processQueue(() => ref.current!, commitOrThrow, only);
        // Keep Drive tidy: move/rename files that do not follow the current folder & naming format.
        if (!r.needLogin) {
          const m = await relocateDriveFiles(() => ref.current!, commitOrThrow);
          if (m.needLogin) r.needLogin = true;
        }
        if (r.needLogin) setGoogle((g) => ({ ...g, signedIn: false }));
        return r;
      } finally {
        queueLock.current = false;
        setQueueBusy(false);
      }
    },
    [commitOrThrow],
  );

  // Initial load: storage, interrupted-sync recovery, recurring generation, Google status.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await loadAll();
        if (cancelled) return;
        ref.current = s;
        setState(s);
        const now = new Date().toISOString();
        // Uploads interrupted mid-way are retried later; Drive uploads are idempotent (no duplicates).
        const interrupted = s.syncJobs.filter((j) => j.status === 'syncing');
        if (interrupted.length) {
          await commit(interrupted.map((j) => put('syncJobs', { ...j, status: 'pending', lastError: 'Upload terganggu — akan dicuba semula.', updatedAt: now })));
        }
        // One-time: switched from Gmail to Google Drive (like rekodperibadi). Old Gmail jobs were never sent → remove them; enable Drive backup.
        if (!ref.current!.meta['drive:switch:v1']) {
          const old = ref.current!.syncJobs.filter((j) => j.target === 'gmail');
          const st = ref.current!.settings;
          await commit([
            ...old.map((j) => ({ type: 'delete' as const, store: 'syncJobs' as const, id: j.id })),
            { type: 'settings', value: { ...st, driveSync: true, updatedAt: now } },
            { type: 'meta', key: 'drive:switch:v1', value: now },
          ]);
        }
        const cur = currentMonthKL();
        setMonthState(cur);
        // First run: show the household's commitments automatically (only when no commitments exist yet,
        // so existing records are never overwritten; buildSeed is also guarded against duplicates).
        // One-time rename requested by the user: Abg → Husband, Syg → Wife (records & IDs unchanged).
        if (!ref.current!.meta['rename:husband-wife:v1']) {
          const map: Record<string, string> = { abg: 'Husband', syg: 'Wife' };
          const cur = ref.current!;
          const renames = cur.profiles
            .filter((p) => map[p.name.trim().toLowerCase()] && !cur.profiles.some((o) => o.name.toLowerCase() === map[p.name.trim().toLowerCase()].toLowerCase()))
            .map((p) => {
              const name = map[p.name.trim().toLowerCase()];
              return put('profiles', { ...p, name, role: name, updatedAt: now });
            });
          await commit([...renames, { type: 'meta', key: 'rename:husband-wife:v1', value: now }]);
        }
        // One-time: user prefers a soft light background → switch stored "system" theme to light.
        if (!ref.current!.meta['theme:light-default:v1']) {
          const st = ref.current!.settings;
          await commit([
            ...(st.theme === 'system' ? [{ type: 'settings' as const, value: { ...st, theme: 'light' as const, updatedAt: now } }] : []),
            { type: 'meta', key: 'theme:light-default:v1', value: now },
          ]);
        }
        // One-time fix: unknown-amount bills that already have payments get their amount from the payments.
        if (!ref.current!.meta['fix:unknown-paid:v1']) {
          const cur = ref.current!;
          const fixes: Change[] = [];
          for (const mc of cur.monthly) {
            if (mc.expectedSen !== null) continue;
            const paid = cur.payments.filter((p) => p.monthlyCommitmentId === mc.id && !p.reversedAt).reduce((a, p) => a + p.amountSen, 0);
            if (paid > 0) fixes.push(put('monthly', { ...mc, expectedSen: paid, updatedAt: now }));
          }
          await commit([...fixes, { type: 'meta', key: 'fix:unknown-paid:v1', value: now }]);
        }
        const fresh = ref.current!;
        const googleOn = !!(fresh.settings.googleClientId || clientIdFromEnv());
        if (!googleOn && !fresh.meta[SEED_KEY] && fresh.monthly.length === 0 && !fresh.masters.some((m) => m.active)) {
          try {
            const data = await loadSeedData();
            if (data) await commit(buildSeed(fresh, data).changes);
          } catch {
            /* already imported */
          }
        }
        if (s.settings.autoGenerate) {
          let changes: Change[] = [];
          for (const m of [cur, addMonths(cur, 1)]) {
            const temp = applyChanges(ref.current!, changes, []);
            changes = changes.concat(generateForMonth(temp, m, now).map((mc) => put('monthly', mc)));
          }
          if (changes.length) await commit(changes);
        }
      } catch (e) {
        setFatal(e instanceof Error ? e.message : 'IndexedDB tidak tersedia dalam pelayar ini.');
      }
      const clientId = ref.current?.settings.googleClientId || clientIdFromEnv();
      if (clientId && !cancelled) {
        const signedIn = loadSavedToken();
        setGoogle({ configured: true, clientId, signedIn, email: null });
        prepareGoogle(clientId).catch(() => {});
        if (signedIn) accountEmail().then((email) => !cancelled && setGoogle((g) => ({ ...g, email })));
      }
    })();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register(withBase('/sw.js'), { scope: withBase('/') }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [commit]);

  // Theme
  useEffect(() => {
    if (!state) return;
    const apply = () => {
      const dark = state.settings.theme === 'dark' || (state.settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.documentElement.lang = state.settings.language;
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [state?.settings.theme, state?.settings.language, state]);

  // Keep the Client ID in sync with settings.
  const settingsClientId = state?.settings.googleClientId;
  useEffect(() => {
    if (!state) return;
    const clientId = settingsClientId || clientIdFromEnv();
    setGoogle((g) => (g.clientId === clientId ? g : { ...g, configured: !!clientId, clientId, signedIn: !!clientId && isSignedIn() }));
    if (clientId) prepareGoogle(clientId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsClientId, ready(state)]);

  // Every receipt / document not yet in Drive gets an upload job; uploads run whenever signed in.
  useEffect(() => {
    if (!state || !google.configured || !state.settings.driveSync) return;
    const candidates = missingDriveJobs(state);
    if (candidates.length) {
      void allBlobKeys().then((keys) => {
        const have = new Set(keys);
        const ok = candidates.filter((c) => c.type === 'put' && have.has((c.value as { refId: string }).refId));
        if (ok.length) void commit(ok);
      });
    }
    if (google.signedIn && !queueLock.current && (state.syncJobs.some((j) => j.target === 'drive' && j.status === 'pending') || misplacedDriveFiles(state).length > 0)) void runQueue();
  }, [state, google.configured, google.signedIn, commit, runQueue]);

  useEffect(() => {
    const onOnline = () => isSignedIn() && void runQueue();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [runQueue]);

  /** Import the initial commitments locally and generate the current + next month. */
  const seedLocal = useCallback(async () => {
    const st = ref.current;
    if (!st || st.meta[SEED_KEY]) return;
    try {
      const data = await loadSeedData();
      if (!data) return;
      await commit(buildSeed(st, data).changes);
    } catch {
      return;
    }
    const now = new Date().toISOString();
    let changes: Change[] = [];
    for (const m of [currentMonthKL(), addMonths(currentMonthKL(), 1)]) {
      const temp = applyChanges(ref.current!, changes, []);
      changes = changes.concat(generateForMonth(temp, m, now).map((mc) => put('monthly', mc)));
    }
    if (changes.length) await commit(changes);
  }, [commit]);

  const syncData = useCallback(async (): Promise<boolean> => {
    if (syncLock.current || !ref.current || !isSignedIn()) return false;
    syncLock.current = true;
    setDataSyncBusy(true);
    const now = () => new Date().toISOString();
    try {
      const { fileId, payload } = await readRemote();
      const st = ref.current;
      if (!payload) {
        // First device: seed if completely empty, then publish this device's data.
        if (!st.meta[SEED_KEY] && st.monthly.length === 0 && !st.masters.some((m) => m.active)) await seedLocal();
        // Never publish an empty copy: another device (e.g. the PC) must be the one that creates the Drive file.
        if (!hasLocalContent(ref.current)) return true;
        const id = await writeRemote(null, toPayload(ref.current));
        await commit([{ type: 'meta', key: 'drive:dataFileId', value: id }, { type: 'meta', key: 'drive:dataJoined', value: now() }, { type: 'meta', key: 'drive:lastDataSync', value: now() }]);
        return true;
      }
      applyingRemote.current = true;
      if (!hasLocalContent(st) && !hasRemoteContent(payload)) {
        // Both sides empty: nothing to do yet (don't mark as joined, so real data can be adopted later).
        applyingRemote.current = false;
        return true;
      }
      if (!st.meta['drive:dataJoined'] && isPristine(st) && hasRemoteContent(payload)) {
        // New phone/PC with only the automatic setup → adopt the Drive copy exactly (no duplicates).
        const remoteIds = new Set(SYNCED_STORES.flatMap((k) => (payload.records[k] ?? []).map((r) => r.id)));
        const purge = SYNCED_STORES.flatMap((k) => (st[k] as unknown as { id: string }[]).filter((r) => !remoteIds.has(r.id)).map((r) => ({ type: 'purge' as const, store: k, id: r.id })));
        const res = merge({ ...st, ...Object.fromEntries(SYNCED_STORES.map((k) => [k, []])), tombstones: [] } as typeof st, payload);
        await commit([...purge, ...res.local]);
      } else {
        const res = merge(st, payload);
        if (res.local.length) await commit(res.local);
        // Default Husband/Wife profiles created separately on two devices → keep the one in use.
        const dupes = unusedDuplicateProfiles(ref.current);
        if (dupes.length) await commit(dupes.map((id) => ({ type: 'delete' as const, store: 'profiles' as const, id })));
        const finalPayload = dupes.length ? toPayload(ref.current) : res.payload;
        const before = JSON.stringify([payload.records, payload.tombstones, payload.meta]);
        const after = JSON.stringify([finalPayload.records, finalPayload.tombstones, finalPayload.meta]);
        if (before !== after) await writeRemote(fileId, finalPayload);
      }
      applyingRemote.current = false;
      await commit([{ type: 'meta', key: 'drive:dataFileId', value: fileId! }, { type: 'meta', key: 'drive:dataJoined', value: ref.current.meta['drive:dataJoined'] || now() }, { type: 'meta', key: 'drive:lastDataSync', value: now() }]);
      return true;
    } catch (e) {
      toast(`Segerak data gagal: ${e instanceof Error ? e.message : 'ralat'}`, 'error');
      return false;
    } finally {
      applyingRemote.current = false;
      syncLock.current = false;
      setDataSyncBusy(false);
    }
  }, [commit, toast, seedLocal]);
  syncDataRef.current = syncData;

  // Sync on open (if still signed in) and whenever the app comes back to the foreground.
  useEffect(() => {
    if (!state || !google.signedIn) return;
    void syncData();
    const onVis = () => document.visibilityState === 'visible' && isSignedIn() && void syncData();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google.signedIn, ready(state)]);

  const startWithoutGoogle = useCallback(async () => {
    await seedLocal();
    await commit([{ type: 'meta', key: 'welcome:dismissed', value: new Date().toISOString() }]);
  }, [seedLocal, commit]);

  const signIn = useCallback(async () => {
    const clientId = google.clientId;
    if (!clientId) {
      toast('Masukkan Google Client ID dahulu (Google Sync).', 'error');
      return false;
    }
    try {
      await login(clientId);
      const email = await accountEmail();
      setGoogle((g) => ({ ...g, signedIn: true, email }));
      toast(email ? `Log masuk sebagai ${email}` : 'Log masuk Google berjaya');
      void syncDataRef.current();
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Log masuk gagal', 'error');
      return false;
    }
  }, [google.clientId, toast]);

  const signOut = useCallback(() => {
    logout();
    setGoogle((g) => ({ ...g, signedIn: false, email: null }));
  }, []);

  const setMonth = useCallback((m: MonthKey) => setMonthState(m), []);
  const lang = state?.settings.language ?? 'ms';
  const t = useCallback((k: I18nKey) => translate(lang, k), [lang]);

  const value = useMemo<Ctx | null>(
    () =>
      state
        ? { state, ready: true, fatal, month: month || currentMonthKL(), setMonth, commit, reload, toast, t, google, signIn, signOut, runQueue, queueBusy, syncData, dataSyncBusy, startWithoutGoogle }
        : null,
    [state, fatal, month, setMonth, commit, reload, toast, t, google, signIn, signOut, runQueue, queueBusy, syncData, dataSyncBusy, startWithoutGoogle],
  );

  if (fatal && !state) return <div className="fatal">{fatal}</div>;
  if (!value) return <div className="boot"><span className="brand">finora<b>.</b></span><small>Memuatkan data…</small></div>;
  return (
    <FinoraContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((x) => (
          <div key={x.id} className={`toast ${x.tone}`}>{x.text}</div>
        ))}
      </div>
    </FinoraContext.Provider>
  );
}

function ready(s: DataState | null) {
  return !!s;
}
