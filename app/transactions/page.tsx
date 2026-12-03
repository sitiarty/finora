'use client';
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { Transaction, TransactionKind } from '@/lib/types';
import { Change, del, put, uid } from '@/lib/db';
import { formatRM, parseRM, senToInput } from '@/lib/money';
import { addMonths, formatDate, monthLabel, todayKL } from '@/lib/dates';
import { transactionTotals } from '@/lib/calc';
import { makeAttachment, PendingFile } from '@/lib/files';
import { useFinora } from '@/components/FinoraProvider';
import { AttachIcon, AttachmentList, FilePicker, PendingList } from '@/components/Attachments';
import { CATEGORIES } from '@/components/CommitmentEditSheet';
import { useQueryFlag } from '@/components/hooks';
import { Chips, confirmDialog, Empty, Field, PageHead, Sheet, Stat } from '@/components/ui';

const KIND_LABEL: Record<TransactionKind, string> = { income: 'Pendapatan', expense: 'Perbelanjaan', savings: 'Simpanan', transfer: 'Pindahan' };

export default function TransactionsPage() {
  const { state, month, setMonth, t } = useFinora();
  const [kind, setKind] = useState<'all' | TransactionKind>('all');
  const [profile, setProfile] = useState('all');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Transaction | 'new' | null>(null);
  const [newFlag, clearNew] = useQueryFlag('new');
  useEffect(() => {
    if (newFlag) {
      setEdit('new');
      clearNew();
    }
  }, [newFlag, clearNew]);

  const list = useMemo(
    () =>
      state.transactions
        .filter((x) => x.date.startsWith(month))
        .filter((x) => kind === 'all' || x.kind === kind)
        .filter((x) => profile === 'all' || x.profileId === profile)
        .filter((x) => !q || `${x.description} ${x.category} ${x.notes}`.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [state.transactions, month, kind, profile, q],
  );
  const totals = transactionTotals(state, month, profile === 'all' ? null : [profile]);
  const attCount = (id: string) => state.attachments.filter((a) => a.ownerType === 'transaction' && a.ownerId === id).length;

  return (
    <div className="page">
      <PageHead
        title={t('transactions')}
        sub="Perbelanjaan & pendapatan harian di luar komitmen bulanan."
        actions={
          <button type="button" className="primary" onClick={() => setEdit('new')}>
            <Plus size={16} /> Transaksi
          </button>
        }
      />
      <div className="month-bar">
        <button type="button" className="icon-btn lg" onClick={() => setMonth(addMonths(month, -1))} aria-label="Bulan sebelum">
          <ChevronLeft size={20} />
        </button>
        <label className="month-pick">
          <span className="month-title">{monthLabel(month)}</span>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </label>
        <button type="button" className="icon-btn lg" onClick={() => setMonth(addMonths(month, 1))} aria-label="Bulan seterusnya">
          <ChevronRight size={20} />
        </button>
      </div>
      <div className="stats">
        <Stat label="Pendapatan" value={formatRM(totals.income)} tone="ok" />
        <Stat label="Perbelanjaan" value={formatRM(totals.expense)} />
        <Stat label="Simpanan" value={formatRM(totals.savings)} />
      </div>
      <div className="filters">
        <Chips
          label="Jenis"
          value={kind}
          onChange={setKind}
          options={[{ id: 'all', label: 'Semua' }, ...(Object.keys(KIND_LABEL) as TransactionKind[]).map((k) => ({ id: k, label: KIND_LABEL[k] }))]}
        />
        <div className="inline-form">
          <select value={profile} onChange={(e) => setProfile(e.target.value)} aria-label="Profil">
            <option value="all">Semua profil</option>
            {state.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input type="search" placeholder="Cari…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <section className="card">
        <ul className="list">
          {list.map((x) => (
            <li key={x.id}>
              <button type="button" className="crow-main" onClick={() => setEdit(x)}>
                <span className="grow crow-text">
                  <span className="crow-name">{x.description}</span>
                  <span className="crow-meta">
                    {formatDate(x.date)} · {x.category} · {KIND_LABEL[x.kind]}
                    {x.profileId && ` · ${state.profiles.find((p) => p.id === x.profileId)?.name ?? ''}`}
                    {x.legacyKind === 'bill' && <span className="tag">Bil V1{x.legacyPaid === false ? ' · belum bayar' : ''}</span>}
                    <AttachIcon count={attCount(x.id)} />
                  </span>
                </span>
                <span className={`amt ${x.kind === 'income' ? 'in' : ''}`}>
                  {x.kind === 'income' ? '+' : '−'}
                  {formatRM(x.amountSen)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!list.length && <Empty>Tiada transaksi untuk {monthLabel(month)}.</Empty>}
      </section>
      {edit && <TxSheet tx={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function TxSheet({ tx, onClose }: { tx: Transaction | null; onClose: () => void }) {
  const { state, commit, toast } = useFinora();
  const [description, setDescription] = useState(tx?.description ?? '');
  const [amount, setAmount] = useState(senToInput(tx?.amountSen));
  const [date, setDate] = useState(tx?.date ?? todayKL());
  const [kind, setKind] = useState<TransactionKind>(tx?.kind ?? 'expense');
  const [category, setCategory] = useState(tx?.category ?? 'Lain-lain');
  const [profileId, setProfileId] = useState(tx?.profileId ?? state.settings.defaultProfileId ?? '');
  const [notes, setNotes] = useState(tx?.notes ?? '');
  const [files, setFiles] = useState<PendingFile[]>([]);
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
      toast('Transaksi disimpan');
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
