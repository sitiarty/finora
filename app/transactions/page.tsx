'use client';
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { Transaction, TransactionKind } from '@/lib/types';
import { formatRM } from '@/lib/money';
import { addMonths, formatDate, monthLabel } from '@/lib/dates';
import { transactionTotals } from '@/lib/calc';
import { useFinora } from '@/components/FinoraProvider';
import { AttachIcon } from '@/components/Attachments';
import { KIND_LABEL, TxSheet } from '@/components/TxSheet';
import { useQueryFlag } from '@/components/hooks';
import { Chips, Empty, PageHead, Stat } from '@/components/ui';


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
