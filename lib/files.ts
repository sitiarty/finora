'use client';
import type { Attachment, AttachmentOwner, DocumentCategory, ID, MonthKey } from './types';
import { uid } from './db';

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // per file
export const ALLOWED_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const EXT_TO_MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const ACCEPT_ATTR = 'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp';

export function resolveMime(file: File): string | null {
  if (ALLOWED_MIME[file.type]) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  // Some Android pickers give an empty type; fall back to the extension.
  if (!file.type && EXT_TO_MIME[ext]) return EXT_TO_MIME[ext];
  return null;
}

/** Validate type by magic bytes too, so a renamed executable is rejected. */
async function sniff(file: Blob): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export async function fileHash(file: Blob, name: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', await file.arrayBuffer());
    return 'sha256:' + Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
  }
  // crypto.subtle is unavailable on plain-HTTP LAN origins; fall back to a weaker fingerprint.
  return `fp:${name}:${file.size}`;
}

export interface PendingFile {
  tempId: string;
  file: File;
  mimeType: string;
  hash: string;
  duplicateOf: string | null; // display name of an existing attachment with the same content
}

export async function validateFiles(list: FileList | File[], existing: Attachment[]): Promise<{ ok: PendingFile[]; errors: string[] }> {
  const ok: PendingFile[] = [];
  const errors: string[] = [];
  for (const file of Array.from(list)) {
    const declared = resolveMime(file);
    if (!declared) {
      errors.push(`${file.name}: jenis fail tidak dibenarkan (PDF, JPG, PNG, WEBP sahaja).`);
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      errors.push(`${file.name}: melebihi had 10MB.`);
      continue;
    }
    if (file.size === 0) {
      errors.push(`${file.name}: fail kosong.`);
      continue;
    }
    const actual = await sniff(file);
    if (!actual) {
      errors.push(`${file.name}: kandungan fail tidak sepadan dengan jenis PDF/imej.`);
      continue;
    }
    const hash = await fileHash(file, file.name);
    const dup = existing.find((a) => a.hash === hash) ?? null;
    const dupPending = ok.find((p) => p.hash === hash);
    if (dupPending) {
      errors.push(`${file.name}: fail sama dipilih dua kali.`);
      continue;
    }
    ok.push({ tempId: uid(), file, mimeType: actual, hash, duplicateOf: dup ? dup.displayName : null });
  }
  return { ok, errors };
}

export function makeAttachment(
  p: PendingFile,
  opts: {
    ownerType: AttachmentOwner;
    ownerId: ID;
    paymentId?: ID | null;
    monthlyCommitmentId?: ID | null;
    profileId?: ID | null;
    month?: MonthKey | null;
    category: DocumentCategory;
    title?: string;
    id?: string;
  },
): Attachment {
  const now = new Date().toISOString();
  return {
    id: opts.id ?? uid(),
    createdAt: now,
    updatedAt: now,
    ownerType: opts.ownerType,
    ownerId: opts.ownerId,
    paymentId: opts.paymentId ?? null,
    monthlyCommitmentId: opts.monthlyCommitmentId ?? null,
    profileId: opts.profileId ?? null,
    month: opts.month ?? null,
    category: opts.category,
    title: opts.title ?? p.file.name,
    originalName: p.file.name,
    displayName: p.file.name,
    mimeType: p.mimeType,
    size: p.file.size,
    hash: p.hash,
    uploadedAt: now,
    gmailMessageId: null,
    driveFileId: null,
    driveSync: 'not_configured',
    notes: '',
  };
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadText(name: string, content: string | Blob, type: string) {
  downloadBlob(name, content instanceof Blob ? content : new Blob([content], { type }));
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const DOC_CATEGORIES: { id: DocumentCategory; label: string }[] = [
  { id: 'receipt', label: 'Resit Bayaran' },
  { id: 'bank_statement', label: 'Penyata Bank' },
  { id: 'salary_slip', label: 'Slip Gaji' },
  { id: 'insurance', label: 'Dokumen Insurans' },
  { id: 'loan', label: 'Dokumen Pinjaman' },
  { id: 'savings_statement', label: 'Penyata Simpanan' },
  { id: 'monthly_report', label: 'Laporan Bulanan' },
  { id: 'other', label: 'Dokumen Lain' },
];
