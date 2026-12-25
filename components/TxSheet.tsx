'use client';
import { useState } from 'react';
import type { Transaction, TransactionKind } from '@/lib/types';
import { Change, del, put, uid } from '@/lib/db';
import { parseRM, senToInput } from '@/lib/money';
import { todayKL } from '@/lib/dates';
import { makeAttachment, PendingFile } from '@/lib/files';
import { useFinora } from './FinoraProvider';
import { AttachmentList, FilePicker, PendingList } from './Attachments';
import { CATEGORIES } from './CommitmentEditSheet';
import { confirmDialog, Field, Sheet } from './ui';

export const KIND_LABEL: Record<TransactionKind, string> = { income: 'Pendapatan', expense: 'Perbelanjaan', savings: 'Simpanan', transfer: 'Pindahan' };

/** Values to prefill a new transaction (e.g. from a shared receipt). */
export interface TxPrefill {
  description?: string;
  amountSen?: number | null;
  category?: string;
  date?: string;
  files?: PendingFile[];
}

export function TxSheet({ tx, onClose, prefill, onSaved }: { tx: Transaction | null; onClose: () => void; prefill?: TxPrefill; onSaved?: () => void }) {
  const { state, commit, toast } = useFinora();
  const [description, setDescription] = useState(tx?.description ?? prefill?.description ?? '');
  const [amount, setAmount] = useState(senToInput(tx?.amountSen ?? prefill?.amountSen));
  const [date, setDate] = useState(tx?.date ?? prefill?.date ?? todayKL());
  const [kind, setKind] = useState<TransactionKind>(tx?.kind ?? 'expense');
  const [category, setCategory] = useState(tx?.category ?? prefill?.category ?? 'Lain-lain');
  const [profileId, setProfileId] = useState(tx?.profileId ?? state.settings.defaultProfileId ?? '');
  const [notes, setNotes] = useState(tx?.notes ?? '');
  const [files, setFiles] = useState<PendingFile[]>(prefill?.files ?? []);
  const [legacyPaid, setLegacyPaid] = useState(tx?.legacyPaid ?? true);

  const save = async () => {
    if (!description.trim()) return toast('Keterangan diperlukan.', 'error');
    const a = parseRM(amount);
    if (a === null || a <= 0) return toast('Amaun mesti lebih daripada 0.', 'error');
    if (!date) return toast('Tarikh diperlukan.', 'error');
    const now = new Date().toISOString();
    const rec: Transaction = {
      ...(tx ?? {}),
      id: tx?.id ?? uid(),
      createdAt: tx?.createdAt ?? now,
      updatedAt: now,
      description: description.trim(),
      amountSen: a,
      date,
      kind,
      category,
      profileId: profileId || null,
      notes: notes.trim(),
      ...(tx?.legacyKind === 'bill' ? { legacyPaid } : {}),
    };
    const changes: Change[] = [put('transactions', rec)];
    for (const f of files) {
      const att = makeAttachment(f, { ownerType: 'transaction', ownerId: rec.id, profileId: rec.profileId, month: date.slice(0, 7), category: 'receipt' });
      changes.push(put('attachments', att), { type: 'blob', id: att.id, blob: f.file });
    }
    if (await commit(changes)) {
      toast(files.length ? `Transaksi disimpan dengan ${files.length} resit` : 'Transaksi disimpan');
      onSaved?.();
      onClose();
    }
  };

  const remove = async () => {
    if (!tx) return;
    const atts = state.attachments.filter((a) => a.ownerType === 'transaction' && a.ownerId === tx.id);
    const ok = await confirmDialog({ title: `Padam "${tx.description}"?`, message: atts.length ? `${atts.length} lampiran juga akan dipadam.` : undefined, danger: true, confirmLabel: 'Padam' });
    if (!ok) return;
    const changes: Change[] = [del('transactions', tx.id)];
    for (const a of atts) changes.push(del('attachments', a.id), { type: 'blobDelete', id: a.id });
    if (await commit(changes)) {
      toast('Dipadam');
      onClose();
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={tx ? 'Edit transaksi' : 'Transaksi baharu'}
      footer={
        <div className="row-actions">
          {tx && (
            <button type="button" className="danger-ghost" onClick={remove}>
              Padam
            </button>
          )}
          <button type="button" onClick={onClose}>
            Batal
          </button>
          <button type="button" className="primary" onClick={save}>
            Simpan
          </button>
        </div>
      }
    >
      <div className="form-grid">
        <Field label="Jenis">
          <select value={kind} onChange={(e) => setKind(e.target.value as TransactionKind)}>
            {(Object.keys(KIND_LABEL) as TransactionKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Amaun (RM)">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus={!tx} />
        </Field>
        <Field label="Keterangan" className="span2">
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Tarikh">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Kategori">
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {[...new Set([...CATEGORIES, category])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Profil">
          <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">Isi rumah (tiada)</option>
            {state.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Nota">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {tx?.legacyKind === 'bill' && (
          <label className="check span2">
            <input type="checkbox" checked={legacyPaid} onChange={(e) => setLegacyPaid(e.target.checked)} /> Bil V1 sudah dibayar (bil belum bayar tidak dikira sebagai perbelanjaan)
          </label>
        )}
        <div className="span2">
          <span className="label">Resit / lampiran</span>
          <FilePicker onFiles={(f) => setFiles((v) => [...v, ...f])} />
          <PendingList files={files} onRemove={(id) => setFiles((v) => v.filter((x) => x.tempId !== id))} />
          {tx && <AttachmentList items={state.attachments.filter((a) => a.ownerType === 'transaction' && a.ownerId === tx.id)} />}
        </div>
      </div>
    </Sheet>
  );
}
