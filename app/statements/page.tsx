'use client';
import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import type { BankStatement } from '@/lib/types';
import { Change, del, put, uid } from '@/lib/db';
import { makeAttachment, PendingFile } from '@/lib/files';
import { currentMonthKL, monthLabel } from '@/lib/dates';
import { useFinora } from '@/components/FinoraProvider';
import { AttachmentList, FilePicker, PendingList } from '@/components/Attachments';
import { useQueryFlag } from '@/components/hooks';
import { confirmDialog, Empty, Field, PageHead, Sheet } from '@/components/ui';

const mkey = (s: BankStatement) => `${s.statementYear}-${String(s.statementMonth).padStart(2, '0')}`;

export default function StatementsPage() {
  const { state, t } = useFinora();
  const [edit, setEdit] = useState<BankStatement | 'new' | null>(null);
  const [year, setYear] = useState('all');
  const [profile, setProfile] = useState('all');
  const [q, setQ] = useState('');
  const [newFlag, clearNew] = useQueryFlag('new');
  useEffect(() => {
    if (newFlag) {
      setEdit('new');
      clearNew();
    }
  }, [newFlag, clearNew]);

  const years = [...new Set(state.statements.map((s) => String(s.statementYear)))].sort().reverse();
  const list = useMemo(
    () =>
      state.statements
        .filter((s) => year === 'all' || String(s.statementYear) === year)
        .filter((s) => profile === 'all' || s.profileId === profile)
        .filter((s) => !q || `${s.bankName} ${s.accountNickname} ${s.notes}`.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => mkey(b).localeCompare(mkey(a)) || a.bankName.localeCompare(b.bankName)),
    [state.statements, year, profile, q],
  );

  return (
    <div className="page">
      <PageHead
        title={t('statements')}
        sub="Transaksi TIDAK diekstrak secara automatik daripada penyata."
        actions={
          <button type="button" className="primary" onClick={() => setEdit('new')}>
            <Plus size={16} /> Penyata
          </button>
        }
      />
      <div className="inline-form">
        <select value={year} onChange={(e) => setYear(e.target.value)} aria-label="Tahun">
          <option value="all">Semua tahun</option>
          {years.map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <select value={profile} onChange={(e) => setProfile(e.target.value)} aria-label="Profil">
          <option value="all">Semua profil</option>
          {state.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input type="search" placeholder="Cari bank…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <section className="card">
        <ul className="list">
          {list.map((s) => {
            const atts = state.attachments.filter((a) => a.ownerType === 'statement' && a.ownerId === s.id);
            const inDrive = atts.length > 0 && atts.every((a) => a.driveFileId);
            return (
              <li key={s.id} className="stmt">
                <div className="grow">
                  <b>
                    {s.bankName} {s.accountNickname && <span className="muted">· {s.accountNickname}</span>}
                  </b>
                  <small>
                    {monthLabel(mkey(s))} · {state.profiles.find((p) => p.id === s.profileId)?.name ?? 'Isi rumah'} · Drive: {inDrive ? 'Disimpan' : atts.length ? 'Menunggu upload' : 'Tiada fail'}
                  </small>
                  {s.notes && <small>{s.notes}</small>}
                  <AttachmentList items={atts} />
                </div>
                <button type="button" className="icon-btn" onClick={() => setEdit(s)} aria-label="Edit">
                  <Pencil size={16} />
                </button>
              </li>
            );
          })}
        </ul>
        {!list.length && <Empty>Tiada penyata bank.</Empty>}
      </section>
      {edit && <StatementSheet st={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function StatementSheet({ st, onClose }: { st: BankStatement | null; onClose: () => void }) {
  const { state, commit, toast } = useFinora();
  const cur = currentMonthKL();
  const [bankName, setBank] = useState(st?.bankName ?? '');
  const [nick, setNick] = useState(st?.accountNickname ?? '');
  const [profileId, setProfileId] = useState(st?.profileId ?? state.settings.defaultProfileId ?? '');
  const [m, setM] = useState(st ? mkey(st) : cur);
  const [notes, setNotes] = useState(st?.notes ?? '');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const existing = st ? state.attachments.filter((a) => a.ownerType === 'statement' && a.ownerId === st.id) : [];

  const save = async () => {
    if (!bankName.trim()) return toast('Nama bank diperlukan.', 'error');
    if (!/^\d{4}-\d{2}$/.test(m)) return toast('Bulan penyata tidak sah.', 'error');
    if (!files.length && !existing.length) return toast('Lampirkan fail penyata.', 'error');
    const [y, mo] = m.split('-').map(Number);
    const now = new Date().toISOString();
    const rec: BankStatement = {
      id: st?.id ?? uid(),
      createdAt: st?.createdAt ?? now,
      updatedAt: now,
      bankName: bankName.trim(),
      accountNickname: nick.trim(),
      profileId: profileId || null,
      statementMonth: mo,
      statementYear: y,
      notes: notes.trim(),
      autoGmail: st?.autoGmail ?? state.settings.gmailAutoBackup,
    };
    const changes: Change[] = [put('statements', rec)];
    for (const f of files) {
      const att = makeAttachment(f, { ownerType: 'statement', ownerId: rec.id, profileId: rec.profileId, month: m, category: 'bank_statement', title: `${rec.bankName} ${m}` });
      changes.push(put('attachments', att), { type: 'blob', id: att.id, blob: f.file });
    }
    if (await commit(changes)) {
      toast('Penyata disimpan');
      onClose();
    }
  };
  const remove = async () => {
    if (!st) return;
    if (!(await confirmDialog({ title: `Padam penyata ${st.bankName} ${mkey(st)}?`, message: `${existing.length} fail juga dipadam dari peranti ini.`, danger: true, confirmLabel: 'Padam' }))) return;
    const changes: Change[] = [del('statements', st.id)];
    for (const a of existing) changes.push(del('attachments', a.id), { type: 'blobDelete', id: a.id });
    if (await commit(changes)) onClose();
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={st ? 'Edit penyata bank' : 'Penyata bank baharu'}
      footer={
        <div className="row-actions">
          {st && (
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
        <Field label="Nama bank">
          <input value={bankName} onChange={(e) => setBank(e.target.value)} list="banks" placeholder="cth. Maybank" />
          <datalist id="banks">
            {['Maybank', 'CIMB', 'Public Bank', 'RHB', 'Hong Leong', 'AmBank', 'Bank Islam', 'Bank Rakyat', 'BSN', 'Affin', 'Alliance', 'UOB', 'OCBC', 'HSBC', 'Standard Chartered', 'GXBank', 'Tabung Haji', 'ASNB'].map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </Field>
        <Field label="Nama panggilan akaun">
          <input value={nick} onChange={(e) => setNick(e.target.value)} placeholder="cth. Akaun gaji" />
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
        <Field label="Bulan & tahun penyata">
          <input type="month" value={m} onChange={(e) => setM(e.target.value)} />
        </Field>
        <Field label="Nota" className="span2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="span2">
          <FilePicker onFiles={(f) => setFiles((v) => [...v, ...f])} />
          <PendingList files={files} onRemove={(id) => setFiles((v) => v.filter((x) => x.tempId !== id))} />
          <AttachmentList items={existing} />
        </div>
      </div>
    </Sheet>
  );
}
