'use client';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import type { Budget } from '@/lib/types';
import { Change, del, put, uid } from '@/lib/db';
import { formatRM, parseRM, senToInput } from '@/lib/money';
import { addMonths, monthLabel } from '@/lib/dates';
import { buildRows } from '@/lib/calc';
import { useFinora } from '@/components/FinoraProvider';
import { CATEGORIES } from '@/components/CommitmentEditSheet';
import { PageHead, Progress, Stat } from '@/components/ui';

export default function BudgetPage() {
  const { state, month, setMonth, commit, toast, t } = useFinora();
  const [profile, setProfile] = useState('all');
  const pid = profile === 'all' ? null : profile;

  // Actual spending per category: commitment payments (excluding internal transfers & savings) + expense transactions.
  const spent = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of buildRows(state, month)) {
      if (pid && r.mc.profileId !== pid) continue;
      if (r.mc.classification === 'transfer' || r.mc.classification === 'savings' || r.mc.classification === 'emergency') continue;
      m[r.mc.category] = (m[r.mc.category] ?? 0) + r.paid;
    }
    for (const tx of state.transactions) {
      if (!tx.date.startsWith(month) || tx.kind !== 'expense') continue;
      if (pid && tx.profileId !== pid) continue;
      if (tx.legacyKind === 'bill' && tx.legacyPaid === false) continue;
      m[tx.category] = (m[tx.category] ?? 0) + tx.amountSen;
    }
    return m;
  }, [state, month, pid]);

  const budgets = state.budgets.filter((b) => b.month === month && (b.profileId ?? null) === pid);
  const cats = [...new Set([...CATEGORIES, ...Object.keys(spent), ...budgets.map((b) => b.category)])].filter((c) => c !== 'Simpanan');
  const totalLimit = budgets.reduce((s, b) => s + b.limitSen, 0);
  const totalSpent = cats.reduce((s, c) => s + (spent[c] ?? 0), 0);
  const profileBudget = pid ? state.profiles.find((p) => p.id === pid)?.monthlyBudgetSen ?? null : null;

  const setLimit = async (category: string, value: string) => {
    const existing = budgets.find((b) => b.category === category);
    const sen = value.trim() === '' ? null : parseRM(value);
    if (value.trim() !== '' && (sen === null || sen < 0)) return toast('Amaun tidak sah.', 'error');
    if (sen === null || sen === 0) {
      if (existing) await commit([del('budgets', existing.id)]);
      return;
    }
    if (existing?.limitSen === sen) return;
    const now = new Date().toISOString();
    const b: Budget = existing ? { ...existing, limitSen: sen, updatedAt: now } : { id: uid(), createdAt: now, updatedAt: now, month, category, profileId: pid, limitSen: sen };
    await commit([put('budgets', b)]);
  };

  const copyPrev = async () => {
    const prev = state.budgets.filter((b) => b.month === addMonths(month, -1) && (b.profileId ?? null) === pid);
    if (!prev.length) return toast('Tiada bajet bulan lepas.', 'info');
    const now = new Date().toISOString();
    const changes: Change[] = prev.filter((p) => !budgets.some((b) => b.category === p.category)).map((p) => put('budgets', { ...p, id: uid(), month, createdAt: now, updatedAt: now }));
    if (!changes.length) return toast('Semua kategori sudah ada bajet.', 'info');
    if (await commit(changes)) toast(`${changes.length} bajet disalin`);
  };

  return (
    <div className="page">
      <PageHead
        title={t('budget')}
        sub="Belanja = bayaran komitmen (tidak termasuk simpanan & pindahan dalaman) + transaksi perbelanjaan."
        actions={
          <button type="button" onClick={copyPrev}>
            <Copy size={16} /> Salin bulan lepas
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
        <select value={profile} onChange={(e) => setProfile(e.target.value)} style={{ width: 'auto', marginLeft: 'auto' }} aria-label="Profil">
          <option value="all">Isi rumah</option>
          {state.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="stats">
        <Stat label="Jumlah bajet kategori" value={formatRM(totalLimit)} sub={profileBudget !== null ? `Bajet profil ${formatRM(profileBudget)}` : undefined} />
        <Stat label="Belanja sebenar" value={formatRM(totalSpent)} />
        <Stat label="Baki bajet" value={formatRM(totalLimit - totalSpent)} tone={totalLimit - totalSpent < 0 ? 'error' : 'ok'} />
      </div>
      <section className="card">
        <div className="budget-list">
          {cats.map((c) => {
            const b = budgets.find((x) => x.category === c);
            const used = spent[c] ?? 0;
            if (!b && !used) return <BudgetRow key={`${month}:${pid}:${c}`} c={c} used={0} limit={null} onSave={setLimit} faded />;
            return <BudgetRow key={`${month}:${pid}:${c}`} c={c} used={used} limit={b?.limitSen ?? null} onSave={setLimit} />;
          })}
        </div>
      </section>
    </div>
  );
}

function BudgetRow({ c, used, limit, onSave, faded }: { c: string; used: number; limit: number | null; onSave: (c: string, v: string) => void; faded?: boolean }) {
  const [v, setV] = useState(senToInput(limit));
  const over = limit !== null && used > limit;
  return (
    <div className={`budget-row${faded ? ' faded' : ''}`}>
      <div className="budget-top">
        <b>{c}</b>
        <small className={over ? 'danger-text' : 'muted'}>
          {formatRM(used)}
          {limit !== null ? ` / ${formatRM(limit)}` : ''}
        </small>
        <input
          className="budget-input"
          inputMode="decimal"
          placeholder="Had RM"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onBlur={() => onSave(c, v)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label={`Had bajet ${c}`}
        />
      </div>
      {limit !== null && <Progress value={used} max={limit} tone={over ? 'error' : used > limit * 0.8 ? 'warn' : 'primary'} />}
    </div>
  );
}
