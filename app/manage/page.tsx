'use client';
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react';
import type { AmountType, Classification, CommitmentMaster, Frequency, IntervalUnit } from '@/lib/types';
import { Change, del, put, uid } from '@/lib/db';
import { formatRM, parseRM, senToInput } from '@/lib/money';
import { addMonths, formatDate, monthLabel, todayKL } from '@/lib/dates';
import { generateForMonth } from '@/lib/generate';
import { activePayments } from '@/lib/calc';
import { useFinora } from '@/components/FinoraProvider';
import { CLASS_LABEL } from '@/components/PaymentSheet';
import { CATEGORIES } from '@/components/CommitmentEditSheet';
import { useQueryFlag } from '@/components/hooks';
import { Chips, confirmDialog, Empty, Field, PageHead, Sheet } from '@/components/ui';

const FREQ_LABEL: Record<Frequency, string> = {
  weekly: 'Mingguan',
  biweekly: 'Setiap 2 minggu',
  monthly: 'Bulanan',
  quarterly: 'Suku tahun',
  semiannual: 'Setiap 6 bulan',
  yearly: 'Tahunan',
  oneoff: 'Sekali sahaja',
  custom: 'Selang tersuai',
};

export default function ManagePage() {
  const { state, commit, toast, month, t } = useFinora();
  const [profile, setProfile] = useState('all');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<CommitmentMaster | 'new' | null>(null);
  const [newFlag, clearNew] = useQueryFlag('new');
  useEffect(() => {
    if (newFlag) {
      setEditing('new');
      clearNew();
    }
  }, [newFlag, clearNew]);

  const profiles = state.profiles.slice().sort((a, b) => a.order - b.order);
  const list = useMemo(
    () =>
      state.masters
        .filter((m) => (profile === 'all' || m.profileId === profile) && (showInactive || m.active))
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)),
    [state.masters, profile, showInactive],
  );

  const move = async (m: CommitmentMaster, dir: -1 | 1) => {
    const same = state.masters.filter((x) => x.profileId === m.profileId).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const i = same.findIndex((x) => x.id === m.id);
    const j = i + dir;
    if (j < 0 || j >= same.length) return;
    [same[i], same[j]] = [same[j], same[i]];
    const now = new Date().toISOString();
    const changes: Change[] = [];
    same.forEach((x, idx) => {
      const order = (profiles.findIndex((p) => p.id === x.profileId) + 1) * 1000 + idx;
      if (x.order !== order) changes.push(put('masters', { ...x, order, updatedAt: now }));
      // Keep unpaid instances from this month onward in the same order.
      for (const mc of state.monthly.filter((c) => c.masterId === x.id && c.month >= month && c.order !== order)) changes.push(put('monthly', { ...mc, order, updatedAt: now }));
    });
    await commit(changes);
  };

  const generate = async (m: string) => {
    const items = generateForMonth(state, m, new Date().toISOString());
    if (!items.length) return toast(`Tiada komitmen baharu untuk ${monthLabel(m)}.`, 'info');
    if (await commit(items.map((x) => put('monthly', x)))) toast(`${items.length} komitmen dijana untuk ${monthLabel(m)}`);
  };

  return (
    <div className="page">
      <PageHead
        title={t('manage')}
        sub="Daftar komitmen berulang sekali; rekod bulanan dijana automatik tanpa membawa status bayaran atau resit."
        actions={
          <>
            <button type="button" onClick={() => generate(addMonths(month, 1))}>
              Jana {monthLabel(addMonths(month, 1))}
            </button>
            <button type="button" className="primary" onClick={() => setEditing('new')}>
              <Plus size={16} /> Komitmen baharu
            </button>
          </>
        }
      />
      <div className="filters">
        <Chips label="Profil" value={profile} onChange={setProfile} options={[{ id: 'all', label: 'Semua' }, ...profiles.map((p) => ({ id: p.id, label: p.name }))]} />
        <label className="check">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Tunjuk tidak aktif
        </label>
      </div>
      <section className="card">
        {list.length === 0 && <Empty>Belum ada komitmen berulang. Import data awal dari halaman Komitmen Bulanan atau tambah baharu.</Empty>}
        <ul className="list">
          {list.map((m) => (
            <li key={m.id}>
              <div className="sort-btns">
                <button type="button" className="icon-btn" onClick={() => move(m, -1)} aria-label="Naik">
                  <ArrowUp size={15} />
                </button>
                <button type="button" className="icon-btn" onClick={() => move(m, 1)} aria-label="Turun">
                  <ArrowDown size={15} />
                </button>
              </div>
              <div className="grow">
                <b>
                  {m.name} {!m.active && <span className="tag">Tidak aktif</span>}
                </b>
                <small>
                  {state.profiles.find((p) => p.id === m.profileId)?.name} · {FREQ_LABEL[m.frequency]}
                  {m.frequency === 'custom' ? ` (${m.customEvery} ${m.customUnit === 'day' ? 'hari' : m.customUnit === 'week' ? 'minggu' : 'bulan'})` : ''} · {CLASS_LABEL[m.classification]} · {m.amountType === 'fixed' ? 'Tetap' : 'Berubah'} · mula {formatDate(m.startDate)}
                  {m.endDate ? ` hingga ${formatDate(m.endDate)}` : ''}
                </small>
              </div>
              <span className={`amt ${m.defaultAmountSen === null ? 'unknown' : ''}`}>{formatRM(m.defaultAmountSen)}</span>
              <button type="button" className="icon-btn" onClick={() => setEditing(m)} aria-label="Edit">
                <Pencil size={16} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      {editing && <MasterSheet master={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function MasterSheet({ master, onClose }: { master: CommitmentMaster | null; onClose: () => void }) {
  const { state, commit, toast, month } = useFinora();
  const profiles = state.profiles.filter((p) => p.active || p.id === master?.profileId);
  const [f, setF] = useState(() => ({
    name: master?.name ?? '',
    profileId: master?.profileId ?? state.settings.defaultProfileId ?? profiles[0]?.id ?? '',
    category: master?.category ?? 'Lain-lain',
    classification: master?.classification ?? ('expense' as Classification),
    transferToProfileId: master?.transferToProfileId ?? '',
    amount: senToInput(master?.defaultAmountSen),
    amountType: master?.amountType ?? ('fixed' as AmountType),
    variableUsesDefault: master?.variableUsesDefault ?? false,
    frequency: master?.frequency ?? ('monthly' as Frequency),
    customEvery: String(master?.customEvery ?? 1),
    customUnit: master?.customUnit ?? ('month' as IntervalUnit),
    startDate: master?.startDate ?? `${month}-01`,
    endDate: master?.endDate ?? '',
    dueDay: master?.dueDay ? String(master.dueDay) : '',
    active: master?.active ?? true,
    receiptRequired: master?.receiptRequired ?? state.settings.receiptRequiredDefault,
    autoGmail: master?.autoGmail ?? state.settings.gmailAutoBackup,
    notes: master?.notes ?? '',
    applyFuture: true,
  }));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    if (!f.name.trim()) return toast('Nama diperlukan.', 'error');
    if (!f.profileId) return toast('Pilih profil.', 'error');
    if (!f.startDate) return toast('Tarikh mula diperlukan.', 'error');
    if (f.endDate && f.endDate < f.startDate) return toast('Tarikh tamat sebelum tarikh mula.', 'error');
    const amt = f.amount.trim() === '' ? null : parseRM(f.amount);
    if (f.amount.trim() !== '' && (amt === null || amt < 0)) return toast('Amaun tidak sah.', 'error');
    if (f.amountType === 'fixed' && amt === null) return toast('Komitmen tetap memerlukan amaun lalai.', 'error');
    if (f.classification === 'transfer' && (!f.transferToProfileId || f.transferToProfileId === f.profileId)) return toast('Pilih profil penerima pindahan.', 'error');
    const due = f.dueDay ? Number(f.dueDay) : null;
    if (due !== null && (!Number.isInteger(due) || due < 1 || due > 31)) return toast('Hari bayaran 1–31.', 'error');
    const every = Number(f.customEvery);
    if (f.frequency === 'custom' && (!Number.isInteger(every) || every < 1)) return toast('Selang tersuai tidak sah.', 'error');
    const now = new Date().toISOString();
    const next: CommitmentMaster = {
      id: master?.id ?? uid(),
      createdAt: master?.createdAt ?? now,
      updatedAt: now,
      name: f.name.trim(),
      profileId: f.profileId,
      category: f.category,
      classification: f.classification,
      transferToProfileId: f.classification === 'transfer' ? f.transferToProfileId : null,
      defaultAmountSen: amt,
      amountType: f.amountType,
      variableUsesDefault: f.amountType === 'variable' && f.variableUsesDefault,
      frequency: f.frequency,
      customEvery: f.frequency === 'custom' ? every : null,
      customUnit: f.frequency === 'custom' ? f.customUnit : null,
      startDate: f.startDate,
      endDate: f.endDate || null,
      dueDay: due,
      active: f.active,
      receiptRequired: f.receiptRequired,
      autoGmail: f.autoGmail,
      notes: f.notes.trim(),
      order: master?.order ?? Math.max(0, ...state.masters.map((m) => m.order)) + 1,
    };
    const changes: Change[] = [put('masters', next)];
    // Master changes never silently alter history: only unpaid instances from the selected month onward are updated, if chosen.
    if (master && f.applyFuture) {
      for (const mc of state.monthly.filter((c) => c.masterId === master.id && c.month >= month)) {
        if (activePayments(state, mc.id).length || mc.skipped) continue;
        const useDefault = next.amountType === 'fixed' || next.variableUsesDefault;
        changes.push(
          put('monthly', {
            ...mc,
            name: next.name,
            profileId: next.profileId,
            category: next.category,
            classification: next.classification,
            transferToProfileId: next.transferToProfileId,
            amountType: next.amountType,
            expectedSen: useDefault ? (amt === null ? null : amt * mc.occurrences) : mc.expectedSen,
            receiptRequired: next.receiptRequired,
            autoGmail: next.autoGmail,
            updatedAt: now,
          }),
        );
      }
    }
    if (await commit(changes)) {
      toast(master ? 'Templat dikemaskini' : 'Komitmen berulang ditambah');
      onClose();
    }
  };

  const remove = async () => {
    if (!master) return;
    const n = state.monthly.filter((c) => c.masterId === master.id).length;
    const ok = await confirmDialog({
      title: `Padam templat "${master.name}"?`,
      message: `${n} rekod bulanan sedia ada TIDAK dipadam. Bulan akan datang tidak lagi dijana. Pertimbangkan "Tidak aktif" sebagai ganti.`,
      confirmLabel: 'Padam templat',
      danger: true,
    });
    if (!ok) return;
    const now = new Date().toISOString();
    const changes: Change[] = [del('masters', master.id)];
    for (const mc of state.monthly.filter((c) => c.masterId === master.id)) changes.push(put('monthly', { ...mc, masterId: null, updatedAt: now }));
    if (await commit(changes)) {
      toast('Templat dipadam');
      onClose();
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={master ? 'Edit komitmen berulang' : 'Komitmen berulang baharu'}
      footer={
        <div className="row-actions">
          {master && (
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
        <Field label="Nama komitmen" className="span2">
          <input value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Profil">
          <select value={f.profileId} onChange={(e) => set('profileId', e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kategori">
          <select value={f.category} onChange={(e) => set('category', e.target.value)}>
            {[...new Set([...CATEGORIES, f.category])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Klasifikasi">
          <select value={f.classification} onChange={(e) => set('classification', e.target.value as Classification)}>
            {Object.entries(CLASS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        {f.classification === 'transfer' && (
          <Field label="Pindah kepada profil">
            <select value={f.transferToProfileId} onChange={(e) => set('transferToProfileId', e.target.value)}>
              <option value="">—</option>
              {state.profiles
                .filter((p) => p.id !== f.profileId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label="Jenis amaun">
          <select value={f.amountType} onChange={(e) => set('amountType', e.target.value as AmountType)}>
            <option value="fixed">Tetap</option>
            <option value="variable">Berubah</option>
          </select>
        </Field>
        <Field label="Amaun lalai setiap kali (RM)" hint={f.amountType === 'variable' ? 'Pilihan untuk amaun berubah' : undefined}>
          <input inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} placeholder={f.amountType === 'variable' ? 'Belum isi' : '0.00'} />
        </Field>
        {f.amountType === 'variable' && (
          <label className="check span2">
            <input type="checkbox" checked={f.variableUsesDefault} onChange={(e) => set('variableUsesDefault', e.target.checked)} /> Isi amaun lalai sebagai anggaran setiap bulan (jika tidak, mula sebagai "Belum isi")
          </label>
        )}
        <Field label="Kekerapan">
          <select value={f.frequency} onChange={(e) => set('frequency', e.target.value as Frequency)}>
            {Object.entries(FREQ_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        {f.frequency === 'custom' && (
          <Field label="Setiap">
            <div className="inline-form">
              <input type="number" min={1} value={f.customEvery} onChange={(e) => set('customEvery', e.target.value)} />
              <select value={f.customUnit} onChange={(e) => set('customUnit', e.target.value as IntervalUnit)}>
                <option value="day">hari</option>
                <option value="week">minggu</option>
                <option value="month">bulan</option>
              </select>
            </div>
          </Field>
        )}
        <Field label={f.frequency === 'biweekly' || f.frequency === 'weekly' ? 'Tarikh bayaran pertama (asas kiraan)' : 'Tarikh mula'}>
          <input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} max="2100-12-31" />
        </Field>
        <Field label="Tarikh tamat (pilihan)">
          <input type="date" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} />
        </Field>
        {!['weekly', 'biweekly', 'oneoff'].includes(f.frequency) && (
          <Field label="Hari bayaran (1–31)">
            <input type="number" min={1} max={31} value={f.dueDay} onChange={(e) => set('dueDay', e.target.value)} />
          </Field>
        )}
        <Field label="Nota" className="span2">
          <textarea rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> Aktif
        </label>
        <label className="check">
          <input type="checkbox" checked={f.receiptRequired} onChange={(e) => set('receiptRequired', e.target.checked)} /> Resit diperlukan
        </label>
        {master && (
          <label className="check span2">
            <input type="checkbox" checked={f.applyFuture} onChange={(e) => set('applyFuture', e.target.checked)} /> Kemaskini rekod belum dibayar dari {monthLabel(month)} dan seterusnya. Bulan sebelum tidak berubah.
          </label>
        )}
        {f.frequency === 'oneoff' && <p className="note span2">Komitmen sekali sahaja hanya dijana pada bulan tarikh mula ({formatDate(f.startDate || todayKL())}) dan tidak berulang.</p>}
      </div>
    </Sheet>
  );
}
