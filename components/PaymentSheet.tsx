'use client';
import { useEffect, useMemo, useState } from 'react';
import { MailCheck, Paperclip, Pencil, RotateCcw, SkipForward, Undo2, ExternalLink, Search } from 'lucide-react';
import type { Payment, PaymentMethod, SyncJob } from '@/lib/types';
import { Change, put, uid } from '@/lib/db';
import { formatRM, parseRM, senToInput } from '@/lib/money';
import { formatDate, monthLabel, todayKL } from '@/lib/dates';
import { activePayments, statusOf } from '@/lib/calc';
import { makePaymentReference, SEED_PAYMENT_NOTE } from '@/lib/seed';
import { makeAttachment, PendingFile } from '@/lib/files';
import { history } from '@/lib/sync';
import { driveFileLink } from '@/lib/drive';
import { useFinora } from './FinoraProvider';
import { AttachmentList, FilePicker, PendingList } from './Attachments';
import { confirmDialog, Field, Sheet } from './ui';

export const METHODS: { id: PaymentMethod; label: string }[] = [
  { id: 'transfer', label: 'Pindahan bank' },
  { id: 'duitnow', label: 'DuitNow' },
  { id: 'fpx', label: 'FPX' },
  { id: 'autodebit', label: 'Auto debit' },
  { id: 'card', label: 'Kad' },
  { id: 'cash', label: 'Tunai' },
  { id: 'cheque', label: 'Cek' },
  { id: 'other', label: 'Lain-lain' },
];
export const STATUS_LABEL = { paid: 'Dah bayar', partial: 'Bayar separa', unpaid: 'Belum bayar', skipped: 'Dilangkau' } as const;
export const SYNC_LABEL: Record<string, string> = {
  not_configured: 'Belum dikonfigurasi',
  pending: 'Menunggu',
  syncing: 'Sedang sync',
  synced: 'Selesai',
  failed: 'Gagal',
  uncertain: 'Tidak pasti',
  no_receipt: 'Tiada resit',
};

interface Props {
  mcId: string | null;
  startInPayMode: boolean;
  onClose: () => void;
  onEditCommitment: (id: string) => void;
  /** Receipts shared from another app (Web Share Target), pre-attached to a new payment. */
  initialFiles?: PendingFile[];
}

export function PaymentSheet({ mcId, startInPayMode, onClose, onEditCommitment, initialFiles }: Props) {
  const { state, commit, toast, google, signIn } = useFinora();
  const mc = state.monthly.find((m) => m.id === mcId) ?? null;
  const profile = state.profiles.find((p) => p.id === mc?.profileId);
  const allPayments = useMemo(() => state.payments.filter((p) => p.monthlyCommitmentId === mcId).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [state.payments, mcId]);
  const active = mc ? activePayments(state, mc.id) : [];
  const paid = active.reduce((s, p) => s + p.amountSen, 0);
  const status = mc ? statusOf(mc, paid) : 'unpaid';

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Payment | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [bank, setBank] = useState('');
  const [extRef, setExtRef] = useState('');
  const [notes, setNotes] = useState('');
  const [noReceipt, setNoReceipt] = useState(false);
  const [autoGmail, setAutoGmail] = useState(false);
  const [settle, setSettle] = useState(false);
  const [setExpected, setSetExpected] = useState(true);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [busy, setBusy] = useState(false);

  const [addingTo, setAddingTo] = useState<string | null>(null);

  const openForm = (p: Payment | null) => {
    if (!mc) return;
    setEditing(p);
    const outstanding = mc.expectedSen === null ? null : Math.max(0, mc.expectedSen - paid);
    setAmount(p ? senToInput(p.amountSen) : outstanding ? senToInput(outstanding) : '');
    setDate(p ? p.paidDate ?? '' : todayKL());
    setMethod(p?.method ?? '');
    setBank(p?.bankAccount ?? lastBank(state.payments, mc.profileId));
    setExtRef(p?.externalRef ?? '');
    setNotes(p?.notes === SEED_PAYMENT_NOTE ? '' : p?.notes ?? '');
    setNoReceipt(p?.withoutReceipt ?? false);
    setAutoGmail(p?.autoGmail ?? (mc.autoGmail || state.settings.gmailAutoBackup));
    setSettle(false);
    setSetExpected(mc.expectedSen === null);
    setFiles(p ? [] : initialFiles ?? []);
    setFormOpen(true);
  };

  useEffect(() => {
    if (mc && startInPayMode && status !== 'paid' && status !== 'skipped') openForm(null);
    else setFormOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mcId, startInPayMode]);

  if (!mc) return null;

  const savePayment = async () => {
    const amt = parseRM(amount);
    if (amt === null || amt <= 0) return toast('Masukkan amaun bayaran yang sah.', 'error');
    if (!date) return toast('Masukkan tarikh bayaran.', 'error');
    const existingAtt = editing ? state.attachments.filter((a) => a.paymentId === editing.id).length : 0;
    if (mc.receiptRequired && !noReceipt && files.length + existingAtt === 0) return toast('Komitmen ini memerlukan resit. Lampirkan resit atau tandakan "Bayar tanpa resit".', 'error');

    const otherPaid = paid - (editing && !editing.reversedAt ? editing.amountSen : 0);
    const newTotal = otherPaid + amt;
    const expected = mc.expectedSen === null && setExpected ? newTotal : mc.expectedSen;
    if (expected !== null && newTotal > expected) {
      const ok = await confirmDialog({
        title: 'Bayaran melebihi amaun dijangka',
        message: `Jumlah dibayar ${formatRM(newTotal)} melebihi ${formatRM(expected)} sebanyak ${formatRM(newTotal - expected)}. Teruskan sebagai lebihan bayaran?`,
        confirmLabel: 'Ya, rekod lebihan',
      });
      if (!ok) return;
    }

    setBusy(true);
    const now = new Date().toISOString();
    const payment: Payment = {
      id: editing?.id ?? uid(),
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
      monthlyCommitmentId: mc.id,
      profileId: mc.profileId,
      month: mc.month,
      amountSen: amt,
      paidDate: date,
      method: method || null,
      bankAccount: bank.trim(),
      reference: editing?.reference ?? makePaymentReference(mc.month, profile?.name ?? 'P'),
      externalRef: extRef.trim(),
      notes: notes.trim(),
      withoutReceipt: noReceipt && files.length + existingAtt === 0,
      autoGmail,
      reversedAt: editing?.reversedAt ?? null,
      reversalReason: editing?.reversalReason ?? '',
      source: editing?.source === 'seed' ? 'seed' : 'manual',
    };
    const changes: Change[] = [put('payments', payment)];
    for (const f of files) {
      const att = makeAttachment(f, { ownerType: 'payment', ownerId: payment.id, paymentId: payment.id, monthlyCommitmentId: mc.id, profileId: mc.profileId, month: mc.month, category: 'receipt' });
      changes.push(put('attachments', att), { type: 'blob', id: att.id, blob: f.file });
    }
    const mcNext = { ...mc, updatedAt: now };
    let mcChanged = false;
    if (mc.expectedSen === null && setExpected) {
      mcNext.expectedSen = newTotal;
      mcChanged = true;
    }
    if (settle && !mc.settledManually && expected !== null && newTotal < expected) {
      mcNext.settledManually = true;
      mcChanged = true;
    }
    if (mcChanged) changes.push(put('monthly', mcNext));

    changes.push(put('syncHistory', history('payment_receipt', 'info', `Bayaran ${editing ? 'dikemaskini' : 'disimpan'}: ${mc.name} ${formatRM(amt)}`)));

    const ok = await commit(changes);
    setBusy(false);
    if (!ok) return;
    toast(editing ? 'Bayaran dikemaskini' : 'Bayaran disimpan');
    setFormOpen(false);
    setFiles([]);
    // Opened from the circular checkbox → return to the checklist after saving.
    if (startInPayMode && !editing) onClose();
  };

  const reverse = async (p: Payment) => {
    const ok = await confirmDialog({
      title: 'Batalkan bayaran ini?',
      message: `${formatRM(p.amountSen)} pada ${formatDate(p.paidDate)} akan ditanda sebagai dibatalkan. Rekod dan lampiran disimpan untuk sejarah.`,
      confirmLabel: 'Batalkan bayaran',
      danger: true,
    });
    if (!ok) return;
    const now = new Date().toISOString();
    const changes: Change[] = [put('payments', { ...p, reversedAt: now, reversalReason: 'Dibatalkan oleh pengguna', updatedAt: now })];
    if (mc.settledManually && active.length <= 1) changes.push(put('monthly', { ...mc, settledManually: false, updatedAt: now }));
    if (await commit(changes)) toast('Bayaran dibatalkan');
  };

  const toggleSkip = async () => {
    if (!mc.skipped && active.length) return toast('Komitmen yang ada bayaran tidak boleh dilangkau.', 'error');
    const ok = await confirmDialog({ title: mc.skipped ? 'Aktifkan semula komitmen bulan ini?' : `Langkau ${mc.name} untuk ${monthLabel(mc.month)}?`, message: mc.skipped ? undefined : 'Bulan lain tidak terjejas.' });
    if (ok && (await commit([put('monthly', { ...mc, skipped: !mc.skipped, updatedAt: new Date().toISOString() })]))) toast(mc.skipped ? 'Diaktifkan semula' : 'Dilangkau untuk bulan ini');
  };

  const unsettle = async () => {
    if (await confirmDialog({ title: 'Buang pengesahan "selesai"?', message: 'Status akan dikira semula berdasarkan bayaran.' })) await commit([put('monthly', { ...mc, settledManually: false, updatedAt: new Date().toISOString() })]);
  };

  /** Attach receipts to an existing payment (e.g. imported "already paid" items). Drive upload follows automatically. */
  const addReceipts = async (p: Payment, picked: PendingFile[]) => {
    if (!picked.length) return;
    const now = new Date().toISOString();
    const changes: Change[] = [];
    for (const f of picked) {
      const att = makeAttachment(f, { ownerType: 'payment', ownerId: p.id, paymentId: p.id, monthlyCommitmentId: mc.id, profileId: mc.profileId, month: mc.month, category: 'receipt' });
      changes.push(put('attachments', att), { type: 'blob', id: att.id, blob: f.file });
    }
    if (p.withoutReceipt) changes.push(put('payments', { ...p, withoutReceipt: false, updatedAt: now }));
    if (!(await commit(changes))) return;
    setAddingTo(null);
    toast(`${picked.length} resit ditambah`);
    if (state.settings.driveSync && google.configured && !google.signedIn) toast('Resit disimpan. Log masuk Google (Google Sync) untuk upload ke Drive.', 'info');
  };

  const amtNow = parseRM(amount);
  const otherPaidNow = paid - (editing && !editing.reversedAt ? editing.amountSen : 0);
  const isShort = mc.expectedSen !== null && amtNow !== null && amtNow > 0 && otherPaidNow + amtNow < mc.expectedSen;

  const footer = formOpen ? (
    <div className="row-actions">
      <button type="button" onClick={() => setFormOpen(false)} disabled={busy}>
        Batal
      </button>
      <button type="button" className="primary" onClick={savePayment} disabled={busy}>
        Simpan bayaran
      </button>
    </div>
  ) : (
    <div className="row-actions">
      <button type="button" onClick={toggleSkip}>
        {mc.skipped ? <Undo2 size={16} /> : <SkipForward size={16} />} {mc.skipped ? 'Batal langkau' : 'Langkau bulan ini'}
      </button>
      <button type="button" onClick={() => onEditCommitment(mc.id)}>
        <Pencil size={16} /> Edit komitmen
      </button>
      {!mc.skipped && (
        <button type="button" className="primary" onClick={() => openForm(null)}>
          + Rekod bayaran
        </button>
      )}
    </div>
  );

  return (
    <Sheet open onClose={onClose} title={formOpen ? (editing ? 'Edit bayaran' : 'Rekod bayaran') : 'Butiran bayaran'} footer={footer}>
      <div className="pay-head">
        <div>
          <h4>{mc.name}</h4>
          <p className="muted small">
            {profile?.name} · Komitmen {monthLabel(mc.month)} · Gaji {monthLabel(mc.salaryMonth)}
          </p>
        </div>
        <span className={`pill ${status}`}>{STATUS_LABEL[status]}</span>
      </div>
      <div className="kv">
        <span>Amaun dijangka</span>
        <b className={mc.expectedSen === null ? 'unknown' : ''}>{formatRM(mc.expectedSen)}</b>
        <span>Jumlah dibayar</span>
        <b>{formatRM(paid)}</b>
        {mc.expectedSen !== null && status !== 'paid' && status !== 'skipped' && (
          <>
            <span>Baki</span>
            <b>{formatRM(Math.max(0, mc.expectedSen - paid))}</b>
          </>
        )}
        {mc.dueDate && (
          <>
            <span>Tarikh akhir</span>
            <b>{formatDate(mc.dueDate)}</b>
          </>
        )}
        <span>Kategori</span>
        <b>
          {mc.category} · {CLASS_LABEL[mc.classification]}
        </b>
      </div>
      {mc.settledManually && (
        <p className="note">
          Ditanda selesai secara manual.{' '}
          <button type="button" className="link" onClick={unsettle}>
            Buang tanda
          </button>
        </p>
      )}
      {mc.notes && <p className="note">{mc.notes}</p>}

      {formOpen && (
        <div className="form-grid">
          <Field label="Amaun bayaran (RM)">
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus />
          </Field>
          <Field label="Tarikh bayaran">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Kaedah bayaran">
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              <option value="">—</option>
              {METHODS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Akaun bank">
            <input value={bank} onChange={(e) => setBank(e.target.value)} placeholder="cth. Maybank Abg" />
          </Field>
          <Field label="Rujukan bayaran (bank/FPX)">
            <input value={extRef} onChange={(e) => setExtRef(e.target.value)} />
          </Field>
          <Field label="Nota" className="span2">
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <div className="span2">
            <span className="label">Resit / lampiran</span>
            <FilePicker onFiles={(f) => setFiles((v) => [...v, ...f])} />
            <PendingList files={files} onRemove={(id) => setFiles((v) => v.filter((x) => x.tempId !== id))} />
            {editing && <AttachmentList items={state.attachments.filter((a) => a.paymentId === editing.id)} />}
          </div>
          <label className="check span2">
            <input type="checkbox" checked={noReceipt} onChange={(e) => setNoReceipt(e.target.checked)} /> Bayar tanpa resit
          </label>
          {mc.expectedSen === null && <p className="note span2">Amaun belum isi — jumlah bayaran ini akan dijadikan amaun bil bulan ini.</p>}
          {!mc.settledManually && isShort && (
            <label className="check span2">
              <input type="checkbox" checked={settle} onChange={(e) => setSettle(e.target.checked)} /> Sahkan komitmen ini selesai walaupun amaun berbeza
            </label>
          )}
        </div>
      )}

      <h5 className="section-title">Sejarah bayaran</h5>
      {allPayments.length === 0 && <p className="muted small">Belum ada bayaran.</p>}
      <ul className="history">
        {allPayments.map((p) => {
          const atts = state.attachments.filter((a) => a.paymentId === p.id);
          return (
            <li key={p.id} className={p.reversedAt ? 'reversed' : ''}>
              <div className="history-top">
                <b>{formatRM(p.amountSen)}</b>
                <span className="muted small">
                  {p.paidDate ? formatDate(p.paidDate) : 'Tarikh tidak direkod'}
                  {p.method ? ` · ${METHODS.find((m) => m.id === p.method)?.label}` : ''}
                  {p.bankAccount ? ` · ${p.bankAccount}` : ''}
                </span>
                {p.reversedAt && <span className="pill unpaid">Dibatalkan</span>}
                {!p.reversedAt && (
                  <span className="history-actions">
                    <button type="button" className="icon-btn" onClick={() => openForm(p)} aria-label="Edit bayaran">
                      <Pencil size={15} />
                    </button>
                    <button type="button" className="icon-btn danger-text" onClick={() => reverse(p)} aria-label="Batalkan bayaran">
                      <RotateCcw size={15} />
                    </button>
                  </span>
                )}
              </div>
              <small className="muted mono">{p.reference}</small>
              {p.externalRef && <small className="muted">Rujukan bank: {p.externalRef}</small>}
              {p.notes && <small className="muted">{p.notes}</small>}
              {p.withoutReceipt && !atts.length && <small className="muted">Tiada resit</small>}
              <AttachmentList items={atts} />
              {!p.reversedAt && (
                <div className="pay-actions">
                  <button type="button" className="link" onClick={() => setAddingTo(addingTo === p.id ? null : p.id)}>
                    <Paperclip size={13} /> {atts.length ? 'Tambah resit' : 'Upload resit'}
                  </button>
                </div>
              )}
              {addingTo === p.id && <FilePicker compact onFiles={(f) => addReceipts(p, f)} />}
              {atts.length > 0 && google.configured && state.settings.driveSync && (
                <div className={`sync-line ${atts.every((a) => a.driveFileId) ? 'synced' : atts.some((a) => a.driveSync === 'failed') ? 'failed' : 'pending'}`}>
                  <span>
                    Google Drive: {atts.filter((a) => a.driveFileId).length}/{atts.length} dimuat naik
                    {!atts.every((a) => a.driveFileId) && !google.signedIn ? ' — log masuk Google untuk upload' : ''}
                  </span>
                  {atts.find((a) => a.driveFileId) && (
                    <a href={driveFileLink(atts.find((a) => a.driveFileId)!.driveFileId!)} target="_blank" rel="noopener noreferrer" className="link">
                      <ExternalLink size={13} /> Buka di Drive
                    </a>
                  )}
                  {!atts.every((a) => a.driveFileId) && !google.signedIn && (
                    <button type="button" className="link" onClick={() => void signIn()}>
                      Log masuk Google
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

export const CLASS_LABEL = { expense: 'Perbelanjaan', savings: 'Simpanan', emergency: 'Dana kecemasan', debt: 'Bayaran hutang', transfer: 'Pindahan dalaman', sinking: 'Dana terkumpul', oneoff: 'Sekali sahaja' } as const;

function lastBank(payments: Payment[], profileId: string): string {
  const p = [...payments].filter((x) => x.profileId === profileId && x.bankAccount).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return p?.bankAccount ?? '';
}
