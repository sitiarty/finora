'use client';
import { useState } from 'react';
import { Pencil, Plus, Trash } from 'lucide-react';
import type { DataState, SavingsContribution, SavingsGoal } from '@/lib/types';
import { Change, del, put, uid } from '@/lib/db';
import { formatRM, parseRM, senToInput } from '@/lib/money';
import { formatDate, todayKL } from '@/lib/dates';
import { householdSummary } from '@/lib/calc';
import { useFinora } from '@/components/FinoraProvider';
import { confirmDialog, Empty, Field, PageHead, Progress, Sheet, Stat } from '@/components/ui';

/** Saved = opening balance + manual contributions + payments of linked savings commitments (e.g. ASB anak). */
function goalProgress(state: DataState, g: SavingsGoal) {
  const contrib = state.contributions.filter((c) => c.goalId === g.id).reduce((s, c) => s + c.amountSen, 0);
  const names = g.linkedCommitmentNames.map((n) => n.trim().toLowerCase()).filter(Boolean);
  const linkedMc = new Set(state.monthly.filter((m) => names.includes(m.name.trim().toLowerCase()) && (!g.profileId || m.profileId === g.profileId)).map((m) => m.id));
  const linked = state.payments.filter((p) => !p.reversedAt && linkedMc.has(p.monthlyCommitmentId)).reduce((s, p) => s + p.amountSen, 0);
  return { contrib, linked, saved: g.openingSen + contrib + linked };
}

export default function SavingsPage() {
  const { state, month, t } = useFinora();
  const [edit, setEdit] = useState<SavingsGoal | 'new' | null>(null);
  const [contrib, setContrib] = useState<SavingsGoal | null>(null);
  const active = state.profiles.filter((p) => p.active).map((p) => p.id);
  const hh = householdSummary(state, month, active);
  const savingsCommitmentNames = [...new Set(state.monthly.filter((m) => m.classification === 'savings').map((m) => m.name))];

  return (
    <div className="page">
      <PageHead
        title={t('savings')}
        sub="ASB, SSPN dan Tabung Haji dikira sebagai simpanan, bukan perbelanjaan."
        actions={
          <button type="button" className="primary" onClick={() => setEdit('new')}>
            <Plus size={16} /> Matlamat
          </button>
        }
      />
      <div className="stats">
        <Stat label="Komitmen simpanan bulan ini" value={formatRM(hh.byClass.savings ?? 0)} />
        <Stat label="Dana terkumpul (sinking)" value={formatRM(hh.byClass.sinking ?? 0)} />
        <Stat label="Matlamat aktif" value={state.goals.length} />
      </div>
      {state.goals.map((g) => {
        const p = goalProgress(state, g);
        const contributions = state.contributions.filter((c) => c.goalId === g.id).sort((a, b) => b.date.localeCompare(a.date));
        return (
          <section className="card" key={g.id}>
            <div className="profile-head">
              <div>
                <b>{g.name}</b>
                <small className="block">
                  {g.profileId ? state.profiles.find((x) => x.id === g.profileId)?.name : 'Isi rumah'}
                  {g.targetDate ? ` · sasaran ${formatDate(g.targetDate)}` : ''}
                  {g.linkedCommitmentNames.length ? ` · dipaut: ${g.linkedCommitmentNames.join(', ')}` : ''}
                </small>
              </div>
              <button type="button" className="icon-btn" onClick={() => setEdit(g)} aria-label="Edit">
                <Pencil size={16} />
              </button>
            </div>
            <div className="mini-stats">
              <span>
                Terkumpul <b>{formatRM(p.saved)}</b>
              </span>
              <span>
                Sasaran <b>{formatRM(g.targetSen)}</b>
              </span>
              <span>
                Baki <b>{formatRM(Math.max(0, g.targetSen - p.saved))}</b>
              </span>
            </div>
            <Progress value={p.saved} max={g.targetSen} />
            <small className="muted block">
              Baki awal {formatRM(g.openingSen)} · sumbangan manual {formatRM(p.contrib)} · bayaran komitmen dipaut {formatRM(p.linked)}
            </small>
            {contributions.length > 0 && (
              <ul className="list">
                {contributions.slice(0, 6).map((c) => (
                  <li key={c.id}>
                    <span className="grow">
                      <b>{formatDate(c.date)}</b>
                      {c.notes && <small>{c.notes}</small>}
                    </span>
                    <span className="amt in">{formatRM(c.amountSen)}</span>
                    <ContribDelete c={c} />
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="sm" onClick={() => setContrib(g)}>
              <Plus size={14} /> Sumbangan
            </button>
          </section>
        );
      })}
      {!state.goals.length && (
        <section className="card">
          <Empty>Belum ada matlamat simpanan.</Empty>
        </section>
      )}
      {edit && <GoalSheet goal={edit === 'new' ? null : edit} suggestions={savingsCommitmentNames} onClose={() => setEdit(null)} />}
      {contrib && <ContribSheet goal={contrib} onClose={() => setContrib(null)} />}
    </div>
  );
}

function ContribDelete({ c }: { c: SavingsContribution }) {
  const { commit } = useFinora();
  return (
    <button
      type="button"
      className="icon-btn danger-text"
      aria-label="Padam sumbangan"
      onClick={async () => {
        if (await confirmDialog({ title: `Padam sumbangan ${formatRM(c.amountSen)}?`, danger: true, confirmLabel: 'Padam' })) await commit([del('contributions', c.id)]);
      }}
    >
      <Trash size={15} />
    </button>
  );
}

function GoalSheet({ goal, suggestions, onClose }: { goal: SavingsGoal | null; suggestions: string[]; onClose: () => void }) {
  const { state, commit, toast } = useFinora();
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(senToInput(goal?.targetSen));
  const [opening, setOpening] = useState(senToInput(goal?.openingSen ?? 0));
  const [profileId, setProfileId] = useState(goal?.profileId ?? '');
  const [date, setDate] = useState(goal?.targetDate ?? '');
  const [linked, setLinked] = useState<string[]>(goal?.linkedCommitmentNames ?? []);
  const [notes, setNotes] = useState(goal?.notes ?? '');
  const save = async () => {
    if (!name.trim()) return toast('Nama diperlukan.', 'error');
    const tg = parseRM(target);
    const op = parseRM(opening || '0');
    if (tg === null || tg <= 0) return toast('Sasaran tidak sah.', 'error');
    if (op === null || op < 0) return toast('Baki awal tidak sah.', 'error');
    const now = new Date().toISOString();
    const g: SavingsGoal = { id: goal?.id ?? uid(), createdAt: goal?.createdAt ?? now, updatedAt: now, name: name.trim(), targetSen: tg, openingSen: op, profileId: profileId || null, targetDate: date || null, linkedCommitmentNames: linked, notes: notes.trim() };
    if (await commit([put('goals', g)])) {
      toast('Matlamat disimpan');
      onClose();
    }
  };
  const remove = async () => {
    if (!goal) return;
    if (!(await confirmDialog({ title: `Padam matlamat ${goal.name}?`, message: 'Sumbangan manual juga dipadam. Bayaran komitmen tidak terjejas.', danger: true, confirmLabel: 'Padam' }))) return;
    const changes: Change[] = [del('goals', goal.id), ...state.contributions.filter((c) => c.goalId === goal.id).map((c) => del('contributions', c.id))];
    if (await commit(changes)) onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={goal ? 'Edit matlamat' : 'Matlamat simpanan baharu'}
      footer={
        <div className="row-actions">
          {goal && (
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
        <Field label="Nama matlamat" className="span2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="cth. ASB anak" />
        </Field>
        <Field label="Sasaran (RM)">
          <input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Field label="Baki awal (RM)">
          <input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} />
        </Field>
        <Field label="Profil">
          <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">Isi rumah</option>
            {state.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tarikh sasaran">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <div className="span2">
          <span className="label">Paut komitmen simpanan (bayaran dikira automatik)</span>
          {suggestions.length === 0 && <p className="muted small">Tiada komitmen berklasifikasi simpanan.</p>}
          <div className="chips">
            {suggestions.map((n) => (
              <button type="button" key={n} className={linked.includes(n) ? 'chip on' : 'chip'} onClick={() => setLinked((v) => (v.includes(n) ? v.filter((x) => x !== n) : [...v, n]))}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <Field label="Nota" className="span2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

function ContribSheet({ goal, onClose }: { goal: SavingsGoal; onClose: () => void }) {
  const { commit, toast } = useFinora();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayKL());
  const [notes, setNotes] = useState('');
  const save = async () => {
    const a = parseRM(amount);
    if (a === null || a === 0) return toast('Amaun tidak sah (gunakan nilai negatif untuk pengeluaran).', 'error');
    const now = new Date().toISOString();
    if (await commit([put('contributions', { id: uid(), createdAt: now, updatedAt: now, goalId: goal.id, date, amountSen: a, notes: notes.trim() })])) {
      toast('Sumbangan direkod');
      onClose();
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Sumbangan · ${goal.name}`}
      footer={
        <div className="row-actions">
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
        <Field label="Amaun (RM)">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        <Field label="Tarikh">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Nota" className="span2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
