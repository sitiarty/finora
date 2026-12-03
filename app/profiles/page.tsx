'use client';
import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash } from 'lucide-react';
import type { HouseholdProfile, MonthlyIncome } from '@/lib/types';
import { del, put, uid } from '@/lib/db';
import { formatRM, parseRM, senToInput } from '@/lib/money';
import { addMonths, formatDate, monthLabel } from '@/lib/dates';
import { householdSummary, profileSummary } from '@/lib/calc';
import { useFinora } from '@/components/FinoraProvider';
import { useQueryFlag } from '@/components/hooks';
import { confirmDialog, Empty, Field, PageHead, Sheet, Stat } from '@/components/ui';

const COLORS = ['#0D524A', '#0D9488', '#16834B', '#7C3AED', '#D97706', '#DB2777', '#2563EB'];

export default function ProfilesPage() {
  const { state, month, t } = useFinora();
  const [edit, setEdit] = useState<HouseholdProfile | 'new' | null>(null);
  const [income, setIncome] = useState<{ profileId: string; rec: MonthlyIncome | null } | null>(null);
  const [incomeFlag, clearIncome] = useQueryFlag('income');
  const profiles = state.profiles.slice().sort((a, b) => a.order - b.order);
  const active = profiles.filter((p) => p.active);
  const salaryMonth = addMonths(month, state.settings.salaryMonthOffset);

  useEffect(() => {
    if (incomeFlag && active[0]) {
      setIncome({ profileId: state.settings.defaultProfileId ?? active[0].id, rec: null });
      clearIncome();
    }
  }, [incomeFlag, active, clearIncome, state.settings.defaultProfileId]);

  const combined = householdSummary(state, month, active.map((p) => p.id));

  return (
    <div className="page">
      <PageHead
        title={t('profiles')}
        sub={`Komitmen ${monthLabel(month)} · gaji ${monthLabel(salaryMonth)}`}
        actions={
          <button type="button" className="primary" onClick={() => setEdit('new')}>
            <Plus size={16} /> Profil baharu
          </button>
        }
      />
      <section className="card">
        <h3>Gabungan isi rumah</h3>
        <div className="stats">
          <Stat label="Pendapatan isi rumah" value={formatRM(combined.income)} />
          <Stat label="Komitmen luaran" value={formatRM(combined.totalKnown)} sub={combined.transfers ? `pindahan dalaman ${formatRM(combined.transfers)} dikecualikan` : undefined} />
          <Stat label="Baki unjuran" value={formatRM(combined.projected)} tone={combined.projected < 0 ? 'error' : 'ok'} />
        </div>
      </section>
      {profiles.map((p) => {
        const s = profileSummary(state, month, p);
        const incomes = state.incomes.filter((i) => i.profileId === p.id).sort((a, b) => b.salaryMonth.localeCompare(a.salaryMonth));
        return (
          <section className="card" key={p.id}>
            <div className="profile-head">
              <div className="profile-name">
                <span className="avatar" style={{ background: p.color }}>
                  {p.name.slice(0, 1)}
                </span>
                <div>
                  <b>
                    {p.name} {!p.active && <span className="tag">Tidak aktif</span>}
                  </b>
                  <small>
                    {p.role} · gaji lalai {formatRM(p.defaultSalarySen)}
                    {p.salaryPayDay ? ` · dibayar hari ${p.salaryPayDay}` : ''}
                    {p.monthlyBudgetSen !== null ? ` · bajet ${formatRM(p.monthlyBudgetSen)}` : ''}
                  </small>
                </div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setEdit(p)} aria-label="Edit profil">
                <Pencil size={16} />
              </button>
            </div>
            <div className="stats">
              <Stat label={`Gaji ${monthLabel(s.salaryMonth, 'ms', true)}`} value={formatRM(s.salary)} sub={s.salaryRecorded ? 'direkod' : 'nilai lalai'} />
              <Stat label="Komitmen" value={formatRM(s.totalKnown)} sub={s.unknownCount ? `${s.unknownCount} belum isi` : undefined} />
              <Stat label="Baki unjuran" value={formatRM(s.projectedWithTransfers)} sub={s.transferIn ? `termasuk pindahan masuk ${formatRM(s.transferIn)}` : undefined} />
            </div>
            <h5 className="section-title">Sejarah gaji bulanan</h5>
            <ul className="list">
              {incomes.slice(0, 12).map((i) => (
                <li key={i.id}>
                  <div className="grow">
                    <b>{monthLabel(i.salaryMonth)}</b>
                    <small>
                      {i.receivedDate ? `Diterima ${formatDate(i.receivedDate)}` : 'Tarikh terima tidak direkod'}
                      {i.notes ? ` · ${i.notes}` : ''}
                    </small>
                  </div>
                  <span className="amt in">{formatRM(i.amountSen)}</span>
                  <button type="button" className="icon-btn" onClick={() => setIncome({ profileId: p.id, rec: i })} aria-label="Edit gaji">
                    <Pencil size={15} />
                  </button>
                </li>
              ))}
              {!incomes.length && <Empty>Tiada rekod gaji. Gaji lalai digunakan.</Empty>}
            </ul>
            <button type="button" className="sm" onClick={() => setIncome({ profileId: p.id, rec: null })}>
              <Plus size={14} /> Rekod gaji bulan
            </button>
          </section>
        );
      })}
      {edit && <ProfileSheet profile={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {income && <IncomeSheet profileId={income.profileId} rec={income.rec} defaultMonth={salaryMonth} onClose={() => setIncome(null)} />}
    </div>
  );
}

function ProfileSheet({ profile, onClose }: { profile: HouseholdProfile | null; onClose: () => void }) {
  const { state, commit, toast } = useFinora();
  const [name, setName] = useState(profile?.name ?? '');
  const [role, setRole] = useState(profile?.role ?? '');
  const [salary, setSalary] = useState(senToInput(profile?.defaultSalarySen ?? 0));
  const [budget, setBudget] = useState(senToInput(profile?.monthlyBudgetSen));
  const [payDay, setPayDay] = useState(profile?.salaryPayDay ? String(profile.salaryPayDay) : '');
  const [activeP, setActive] = useState(profile?.active ?? true);
  const [color, setColor] = useState(profile?.color ?? COLORS[state.profiles.length % COLORS.length]);

  const save = async () => {
    if (!name.trim()) return toast('Nama diperlukan.', 'error');
    if (state.profiles.some((p) => p.id !== profile?.id && p.name.trim().toLowerCase() === name.trim().toLowerCase())) return toast('Nama profil sudah wujud.', 'error');
    const sal = parseRM(salary);
    if (sal === null || sal < 0) return toast('Gaji tidak sah.', 'error');
    const bud = budget.trim() === '' ? null : parseRM(budget);
    if (budget.trim() !== '' && (bud === null || bud < 0)) return toast('Bajet tidak sah.', 'error');
    const day = payDay ? Number(payDay) : null;
    if (day !== null && (!Number.isInteger(day) || day < 1 || day > 31)) return toast('Tarikh gaji 1–31.', 'error');
    const now = new Date().toISOString();
    const p: HouseholdProfile = {
      id: profile?.id ?? uid(),
      createdAt: profile?.createdAt ?? now,
      updatedAt: now,
      name: name.trim(),
      role: role.trim(),
      defaultSalarySen: sal,
      monthlyBudgetSen: bud,
      salaryPayDay: day,
      active: activeP,
      color,
      order: profile?.order ?? state.profiles.length,
    };
    if (await commit([put('profiles', p)])) {
      toast('Profil disimpan');
      onClose();
    }
  };

  const remove = async () => {
    if (!profile) return;
    const used = state.monthly.some((m) => m.profileId === profile.id) || state.masters.some((m) => m.profileId === profile.id) || state.payments.some((m) => m.profileId === profile.id);
    if (used) return toast('Profil ini mempunyai rekod. Nyahaktifkan sahaja.', 'error');
    if (await confirmDialog({ title: `Padam profil ${profile.name}?`, danger: true, confirmLabel: 'Padam' })) {
      if (await commit([del('profiles', profile.id)])) onClose();
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={profile ? `Edit ${profile.name}` : 'Profil baharu'}
      footer={
        <div className="row-actions">
          {profile && (
            <button type="button" className="danger-ghost" onClick={remove}>
              <Trash size={16} /> Padam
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
        <Field label="Nama">
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Peranan">
          <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="cth. Husband / Wife" />
        </Field>
        <Field label="Gaji bulanan lalai (RM)" hint="Gaji sebenar setiap bulan boleh direkod berasingan">
          <input inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value)} />
        </Field>
        <Field label="Bajet bulanan (RM)">
          <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Tiada" />
        </Field>
        <Field label="Tarikh gaji dibayar (hari)">
          <input type="number" min={1} max={31} value={payDay} onChange={(e) => setPayDay(e.target.value)} />
        </Field>
        <Field label="Warna">
          <select value={color} onChange={(e) => setColor(e.target.value)} style={{ color }}>
            {COLORS.map((c) => (
              <option key={c} value={c} style={{ color: c }}>
                ● {c}
              </option>
            ))}
          </select>
        </Field>
        <label className="check span2">
          <input type="checkbox" checked={activeP} onChange={(e) => setActive(e.target.checked)} /> Profil aktif
        </label>
      </div>
    </Sheet>
  );
}

function IncomeSheet({ profileId, rec, defaultMonth, onClose }: { profileId: string; rec: MonthlyIncome | null; defaultMonth: string; onClose: () => void }) {
  const { state, commit, toast } = useFinora();
  const [pid, setPid] = useState(rec?.profileId ?? profileId);
  const profile = state.profiles.find((p) => p.id === pid);
  const [m, setM] = useState(rec?.salaryMonth ?? defaultMonth);
  const [amount, setAmount] = useState(senToInput(rec?.amountSen ?? profile?.defaultSalarySen ?? 0));
  const [date, setDate] = useState(rec?.receivedDate ?? '');
  const [notes, setNotes] = useState(rec?.notes ?? '');
  const save = async () => {
    const a = parseRM(amount);
    if (a === null || a < 0) return toast('Amaun tidak sah.', 'error');
    if (!/^\d{4}-\d{2}$/.test(m)) return toast('Bulan gaji tidak sah.', 'error');
    if (!rec && state.incomes.some((i) => i.profileId === pid && i.salaryMonth === m)) return toast('Gaji bulan ini sudah direkod — edit rekod sedia ada.', 'error');
    const now = new Date().toISOString();
    const r: MonthlyIncome = { id: rec?.id ?? uid(), createdAt: rec?.createdAt ?? now, updatedAt: now, profileId: pid, salaryMonth: m, amountSen: a, receivedDate: date || null, notes: notes.trim() };
    if (await commit([put('incomes', r)])) {
      toast('Gaji direkod');
      onClose();
    }
  };
  const remove = async () => {
    if (rec && (await confirmDialog({ title: 'Padam rekod gaji ini?', danger: true, confirmLabel: 'Padam' })) && (await commit([del('incomes', rec.id)]))) onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Rekod gaji bulanan"
      footer={
        <div className="row-actions">
          {rec && (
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
        <Field label="Profil">
          <select value={pid} onChange={(e) => setPid(e.target.value)} disabled={!!rec}>
            {state.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bulan gaji">
          <input type="month" value={m} onChange={(e) => setM(e.target.value)} />
        </Field>
        <Field label="Amaun diterima (RM)">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Tarikh diterima">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Nota" className="span2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="cth. termasuk bonus / OT" />
        </Field>
      </div>
    </Sheet>
  );
}
