'use client';
import type { Attachment, DataState, SyncHistory, SyncJob } from './types';
import { Change, getBlob, put, uid } from './db';
import { monthNameMS, parseMonth } from './dates';
import { senToInput } from './money';
import { isSignedIn, moveFile, NeedLogin, ROOT_FOLDER, uploadFile } from './drive';

/** Google Drive connection state (browser-side, like rekodperibadi). */
export interface GoogleStatus {
  configured: boolean; // a Client ID is available
  clientId: string | null;
  signedIn: boolean; // valid access token in this browser tab session
  email: string | null;
}

export const EMPTY_STATUS: GoogleStatus = { configured: false, clientId: null, signedIn: false, email: null };

export function history(kind: SyncHistory['kind'], status: SyncHistory['status'], message: string, jobId: string | null = null): SyncHistory {
  const now = new Date().toISOString();
  return { id: uid(), createdAt: now, updatedAt: now, kind, status, message, jobId };
}

function driveJob(att: Attachment): SyncJob {
  const now = new Date().toISOString();
  return { id: uid(), createdAt: now, updatedAt: now, kind: 'drive_upload', target: 'drive', refId: att.id, reference: `DRV-${att.id}`, status: 'pending', attempts: 0, lastError: '', lastAttemptAt: null, resultId: null, meta: {} };
}

/** Queue every attachment that is not yet in Drive and has no upload job. */
export function missingDriveJobs(state: DataState): Change[] {
  const queued = new Set(state.syncJobs.filter((j) => j.target === 'drive').map((j) => j.refId));
  return state.attachments.filter((a) => !a.driveFileId && !queued.has(a.id)).map((a) => put('syncJobs', driveJob(a)));
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);

const DOC_FOLDER: Record<string, string> = {
  bank_statement: 'Penyata Bank',
  salary_slip: 'Slip Gaji',
  insurance: 'Insurans',
  loan: 'Pinjaman',
  savings_statement: 'Simpanan',
  monthly_report: 'Laporan Bulanan',
  other: 'Dokumen Lain',
  receipt: 'Lain-lain',
};

/**
 * Drive folder & file name — Year / Month / Category, file = Date_Commitment_Amount (receipts).
 * e.g. Finora/2026/12-Disember/Utiliti/2026-12-01_Api_RM100.00.png
 * A second receipt for the same payment gets a "_2" suffix (Drive allows duplicates, but names stay readable).
 */
export function drivePath(state: DataState, a: Attachment): { folder: string; name: string } {
  const month = a.month ?? a.uploadedAt.slice(0, 7);
  const { y, mo } = parseMonth(month);
  const base = `${ROOT_FOLDER}/${y}/${String(mo).padStart(2, '0')}-${monthNameMS(mo)}`;
  const profile = safe(state.profiles.find((p) => p.id === a.profileId)?.name ?? 'Isi rumah');
  const ext = (a.displayName.includes('.') ? a.displayName.slice(a.displayName.lastIndexOf('.')) : '').toLowerCase();
  const siblings = state.attachments.filter((x) => x.ownerId === a.ownerId && x.ownerType === a.ownerType).sort((p, q) => p.createdAt.localeCompare(q.createdAt) || p.id.localeCompare(q.id));
  const idx = siblings.findIndex((x) => x.id === a.id);
  const suffix = idx > 0 ? `_${idx + 1}` : '';

  if (a.category === 'receipt' && a.paymentId) {
    const pay = state.payments.find((p) => p.id === a.paymentId);
    const mc = state.monthly.find((m) => m.id === a.monthlyCommitmentId);
    const date = pay?.paidDate ?? `${month}-01`;
    return { folder: `${base}/${safe(mc?.category ?? 'Lain-lain')}`, name: `${date}_${safe(mc?.name ?? 'Resit')}_RM${senToInput(pay?.amountSen ?? 0)}${suffix}${ext}` };
  }
  if (a.ownerType === 'transaction') {
    const tx = state.transactions.find((t) => t.id === a.ownerId);
    if (tx) return { folder: `${base}/${safe(tx.category)}`, name: `${tx.date}_${safe(tx.description)}_RM${senToInput(tx.amountSen)}${suffix}${ext}` };
  }
  if (a.ownerType === 'statement') {
    const st = state.statements.find((s) => s.id === a.ownerId);
    const label = st ? `${st.bankName}${st.accountNickname ? ` ${st.accountNickname}` : ''}` : a.title;
    return { folder: `${base}/Penyata Bank`, name: `${month}_${safe(label)}_${profile}${suffix}${ext}` };
  }
  const title = safe(a.title && a.title !== a.displayName ? a.title : a.displayName.replace(/\.[^.]+$/, ''));
  return { folder: `${base}/${DOC_FOLDER[a.category] ?? 'Dokumen Lain'}`, name: `${a.uploadedAt.slice(0, 10)}_${title}_${profile}${suffix}${ext}` };
}

/**
 * Upload pending files one at a time. Each state change is saved first; uploads are idempotent
 * (appProperties.finoraId), so an interrupted upload is simply retried later without duplicates.
 */
export async function processQueue(getState: () => DataState, commit: (c: Change[]) => Promise<void>, only?: string[]): Promise<{ done: number; failed: number; needLogin: boolean }> {
  let done = 0;
  let failed = 0;
  if (!isSignedIn()) return { done, failed, needLogin: true };
  const ids = getState()
    .syncJobs.filter((j) => j.target === 'drive' && (j.status === 'pending' || (only && j.status === 'failed')) && (!only || only.includes(j.id)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((j) => j.id);
  for (const id of ids) {
    const state = getState();
    const j = state.syncJobs.find((x) => x.id === id);
    if (!j) continue;
    const a = state.attachments.find((x) => x.id === j.refId);
    const now = new Date().toISOString();
    if (!a) {
      await commit([put('syncJobs', { ...j, status: 'failed', lastError: 'Lampiran telah dipadam.', updatedAt: now })]);
      failed++;
      continue;
    }
    const syncing: SyncJob = { ...j, status: 'syncing', attempts: j.attempts + 1, lastAttemptAt: now, updatedAt: now };
    await commit([put('syncJobs', syncing)]);
    try {
      const blob = await getBlob(a.id);
      if (!blob) throw new Error('Fail asal tiada dalam peranti ini.');
      const { folder, name } = drivePath(state, a);
      const f = await uploadFile(a.id, blob, folder, name);
      const t = new Date().toISOString();
      const latest = getState().attachments.find((x) => x.id === a.id) ?? a;
      await commit([
        put('syncJobs', { ...syncing, status: 'synced', resultId: f.id, lastError: '', meta: { folder, name }, updatedAt: t }),
        put('attachments', { ...latest, driveFileId: f.id, driveSync: 'synced', updatedAt: t }),
        put('syncHistory', history('drive_upload', 'success', `Drive: ${folder}/${name}`, j.id)),
      ]);
      done++;
    } catch (e) {
      const t = new Date().toISOString();
      if (e instanceof NeedLogin) {
        await commit([put('syncJobs', { ...syncing, status: 'pending', lastError: e.message, updatedAt: t })]);
        return { done, failed, needLogin: true };
      }
      const msg = e instanceof Error ? e.message : 'Ralat tidak diketahui';
      const latest = getState().attachments.find((x) => x.id === a.id) ?? a;
      await commit([
        put('syncJobs', { ...syncing, status: 'failed', lastError: msg, updatedAt: t }),
        put('attachments', { ...latest, driveSync: 'failed', updatedAt: t }),
        put('syncHistory', history('drive_upload', 'failure', `${a.displayName}: ${msg}`, j.id)),
      ]);
      failed++;
    }
  }
  return { done, failed, needLogin: false };
}

/** Per-commitment Drive state for the checklist icon. */
export type CloudState = 'none' | 'pending' | 'synced' | 'failed';
export function cloudStateFor(state: DataState, atts: Attachment[]): CloudState {
  if (!atts.length) return 'none';
  if (atts.every((a) => a.driveFileId)) return 'synced';
  const jobs = state.syncJobs.filter((j) => j.target === 'drive' && atts.some((a) => a.id === j.refId));
  if (jobs.some((j) => j.status === 'failed')) return 'failed';
  return 'pending';
}

/** Attachments already in Drive whose folder/name differs from the current naming format. */
/** Receipts (payment / transaction) are always shown with their automatic name; other files keep their own name. */
export function attachmentName(state: DataState, a: Attachment): string {
  const auto = (a.category === 'receipt' && a.paymentId) || a.ownerType === 'transaction';
  return auto ? drivePath(state, a).name : a.displayName;
}

export function misplacedDriveFiles(state: DataState): Attachment[] {
  return state.attachments.filter((a) => {
    if (!a.driveFileId) return false;
    const job = state.syncJobs.find((j) => j.target === 'drive' && j.refId === a.id && j.status === 'synced');
    const want = drivePath(state, a);
    return !job || job.meta.folder !== want.folder || job.meta.name !== want.name;
  });
}

/**
 * Move & rename existing Drive files to the current layout (Year/Month/Category, Date_Commitment_Amount).
 * Files deleted from Drive by the user are re-queued for upload from this device.
 */
export async function relocateDriveFiles(getState: () => DataState, commit: (c: Change[]) => Promise<void>): Promise<{ moved: number; failed: number; needLogin: boolean }> {
  let moved = 0;
  let failed = 0;
  for (const a of misplacedDriveFiles(getState())) {
    if (!isSignedIn()) return { moved, failed, needLogin: true };
    const state = getState();
    const want = drivePath(state, a);
    const now = new Date().toISOString();
    const job = state.syncJobs.find((j) => j.target === 'drive' && j.refId === a.id);
    try {
      const r = await moveFile(a.driveFileId!, want.folder, want.name);
      if (r === 'missing') {
        // Gone from Drive → upload again (only if the original is still on this device).
        await commit([
          put('attachments', { ...a, driveFileId: null, driveSync: 'pending', updatedAt: now }),
          put('syncJobs', job ? { ...job, status: 'pending', resultId: null, lastError: 'Fail tiada di Drive — dimuat naik semula.', updatedAt: now } : driveJob(a)),
        ]);
        continue;
      }
      const base = job ?? { ...driveJob(a), status: 'synced' as const, resultId: a.driveFileId };
      await commit([
        put('syncJobs', { ...base, status: 'synced', meta: { folder: want.folder, name: want.name }, updatedAt: now }),
        ...(r === 'moved' ? [put('syncHistory', history('drive_upload', 'info', `Dipindah: ${want.folder}/${want.name}`, base.id))] : []),
      ]);
      if (r === 'moved') moved++;
    } catch (e) {
      if (e instanceof NeedLogin) return { moved, failed, needLogin: true };
      failed++;
    }
  }
  return { moved, failed, needLogin: false };
}
