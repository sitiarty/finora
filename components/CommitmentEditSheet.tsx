'use client';
import { useEffect, useState } from 'react';
import { Trash } from 'lucide-react';
import type { AmountType, Classification, CommitmentMaster, MonthKey, MonthlyCommitment } from '@/lib/types';
import { Change, del, put, uid } from '@/lib/db';
import { parseRM, senToInput } from '@/lib/money';
import { addMonths, monthLabel } from '@/lib/dates';
import { activePayments } from '@/lib/calc';
import { useFinora } from './FinoraProvider';
import { CLASS_LABEL } from './PaymentSheet';
import { confirmDialog, Field, Sheet } from './ui';

export const CATEGORIES = ['Rumah', 'Kenderaan', 'Pendidikan', 'Penjagaan Anak', 'Keluarga', 'Nafkah', 'Utiliti', 'Telekomunikasi', 'Insurans', 'Simpanan', 'Hutang', 'Makanan', 'Kesihatan', 'Pengangkutan', 'Shopping', 'Lain-lain'];

interface Props {
  open: boolean;
  mcId: string | null; // null = new for `month`
  month: MonthKey;
  onClose: () => void;
}

export function CommitmentEditSheet({ open, mcId, month, onClose }: Props) {
  const { state, commit, toast } = useFinora();
  const mc = state.monthly.find((m) => m.id === mcId) ?? null;
  const profiles = state.profiles.filter((p) => p.active || p.id === mc?.profileId).sort((a, b) => a.order - b.order);
  const [name, setName] = useState('');
  const [profileId, setProfileId] = useState('');
  const [category, setCategory] = useState('Lain-lain');
  const [cls, setCls] = useState<Classification>('expense');
  const [transferTo, setTransferTo] = useState('');
  const [amount, setAmount] = useState('');
  const [amountType, setAmountType] = useState<AmountType>('fixed');
  const [dueDate, setDueDate] = useState('');
  const [receipt, setReceipt] = useState(false);
  const [gmail, setGmail] = useState(false);
  const [notes, setNotes] = useState('');
  const [scope, setScope] = useState<'this' | 'future'>('this');
  const [recurring, setRecurring] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(mc?.name ?? '');
    setProfileId(mc?.profileId ?? state.settings.defaultProfileId ?? profiles[0]?.id ?? '');
    setCategory(mc?.category ?? 'Lain-lain');
    setCls(mc?.classification ?? 'expense');
    setTransferTo(mc?.transferToProfileId ?? '');
    setAmount(senToInput(mc?.expectedSen));
    setAmountType(mc?.amountType ?? 'fixed');
    setDueDate(mc?.dueDate ?? '');
    setReceipt(mc?.receiptRequired ?? state.settings.receiptRequiredDefault);
    setGmail(mc?.autoGmail ?? state.settings.gmailAutoBackup);
    setNotes(mc?.notes ?? '');
    setScope('this');
    setRecurring(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mcId]);

  if (!open) return null;

  const save = async () => {
    if (!name.trim()) return toast('Nama komitmen diperlukan.', 'error');
    if (!profileId) return toast('Pilih profil kewangan.', 'error');
    const expectedSen = amount.trim() === '' ? null : parseRM(amount);
    if (amount.trim() !== '' && (expectedSen === null || expectedSen < 0)) return toast('Amaun tidak sah.', 'error');
    if (cls === 'transfer' && (!transferTo || transferTo === profileId)) return toast('Pilih profil penerima pindahan dalaman.', 'error');
    const now = new Date().toISOString();
    const base = {
      name: name.trim(),
      profileId,
      category,
      classification: cls,
      transferToProfileId: cls === 'transfer' ? transferTo : null,
      amountType,
      receiptRequired: receipt,
      autoGmail: gmail,
    };
    const changes: Change[] = [];
    if (!mc) {
      const order = Math.max(0, ...state.monthly.filter((m) => m.month === month).map((m) => m.order)) + 1;
      let masterId: string | null = null;
      if (recurring) {
        const master: CommitmentMaster = {
          id: uid(),
          createdAt: now,
          updatedAt: now,
          ...base,
          defaultAmountSen: expectedSen,
          variableUsesDefault: false,
          frequency: 'monthly',
          customEvery: null,
          customUnit: null,
          startDate: `${month}-01`,
          endDate: null,
          dueDay: dueDate ? Number(dueDate.slice(8, 10)) : null,
          active: true,
          notes: notes.trim(),
          order,
        };
        masterId = master.id;
        changes.push(put('masters', master));
      }
      const created: MonthlyCommitment = {
        id: uid(),
        createdAt: now,
        updatedAt: now,
        masterId,
        month,
        salaryMonth: addMonths(month, state.settings.salaryMonthOffset),
        ...base,
        expectedSen,
        occurrences: 1,
        dueDate: dueDate || null,
        skipped: false,
        settledManually: false,
        notes: notes.trim(),
        order,
        source: recurring ? 'generated' : 'manual',
      };
      changes.push(put('monthly', created));
    } else {
      changes.push(put('monthly', { ...mc, ...base, expectedSen, dueDate: dueDate || null, notes: notes.trim(), updatedAt: now }));
      if (scope === 'future' && mc.masterId) {
        const master = state.masters.find((m) => m.id === mc.masterId);
        if (master) {
          const per = expectedSen === null ? null : Math.round(expectedSen / Math.max(1, mc.occurrences));
          changes.push(put('masters', { ...master, ...base, defaultAmountSen: per, dueDay: dueDate ? Number(dueDate.slice(8, 10)) : master.dueDay, updatedAt: now }));
          // Update already-generated future months that have no payments yet. Past months are never touched.
          for (const f of state.monthly.filter((x) => x.masterId === master.id && x.month > mc.month)) {
            if (activePayments(state, f.id).length) continue;
            const exp = amountType === 'variable' && !master.variableUsesDefault ? f.expectedSen : per === null ? null : per * f.occurrences;
            changes.push(put('monthly', { ...f, ...base, expectedSen: exp, updatedAt: now }));
          }
        }
      }
    }
    if (await commit(changes)) {
      toast(mc ? 'Komitmen dikemaskini' : 'Komitmen ditambah');
      onClose();
    }
  };

  const remove = async () => {
    if (!mc) return;
    if (activePayments(state, mc.id).length) return toast('Batalkan semua bayaran dahulu sebelum memadam.', 'error');
    const ok = await confirmDialog({
      title: `Padam ${mc.name} untuk ${monthLabel(mc.month)}?`,
      message: 'Hanya rekod bulan ini dipadam. Ia tidak akan dijana semula untuk bulan ini. Gunakan "Langkau" jika mahu simpan rekod.',
      confirmLabel: 'Padam',
      danger: true,
    });
    if (!ok) return;
    const key = `generation:removed:${mc.month}`;
    const changes: Change[] = [del('monthly', mc.id)];
    if (mc.masterId) changes.push({ type: 'meta', key, value: [...(state.meta[key]?.split(',').filter(Boolean) ?? []), mc.masterId].join(',') });
    if (await commit(changes)) {
      toast('Dipadam');
      onClose();
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={mc ? 'Edit komitmen' : `Komitmen baharu · ${monthLabel(month)}`}
      footer={
        <div className="row-actions">
          {mc && (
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
        <Field label="Nama komitmen" className="span2">
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus={!mc} />
        </Field>
        <Field label="Profil">
          <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kategori">
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {[...new Set([...CATEGORIES, category])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Klasifikasi">
          <select value={cls} onChange={(e) => setCls(e.target.value as Classification)}>
            {Object.entries(CLASS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        {cls === 'transfer' ? (
          <Field label="Pindah kepada">
            <select value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
              <option value="">—</option>
              {state.profiles
                .filter((p) => p.id !== profileId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </Field>
        ) : (
          <Field label="Jenis amaun">
            <select value={amountType} onChange={(e) => setAmountType(e.target.value as AmountType)}>
              <option value="fixed">Tetap</option>
              <option value="variable">Berubah</option>
            </select>
          </Field>
        )}
        <Field label="Amaun dijangka (RM)" hint="Biarkan kosong jika belum tahu (Belum isi)">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Belum isi" />
        </Field>
        <Field label="Tarikh akhir bayaran">
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        <Field label="Nota" className="span2">
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <label className="check span2">
          <input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} /> Resit diperlukan
        </label>
        {!mc && (
          <label className="check span2">
            <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} /> Jadikan komitmen berulang bulanan (mula {monthLabel(month)})
          </label>
        )}
        {mc?.masterId && (
          <fieldset className="span2 scope">
            <legend>Skop perubahan</legend>
            <label className="check">
              <input type="radio" name="scope" checked={scope === 'this'} onChange={() => setScope('this')} /> Bulan ini sahaja ({monthLabel(mc.month)})
            </label>
            <label className="check">
              <input type="radio" name="scope" checked={scope === 'future'} onChange={() => setScope('future')} /> Bulan ini & bulan akan datang (kemaskini templat; bulan lepas tidak berubah)
            </label>
          </fieldset>
        )}
      </div>
    </Sheet>
  );
}
