'use client';
import { useEffect, useMemo, useState } from 'react';
import { Upload } from 'lucide-react';
import type { DocumentCategory } from '@/lib/types';
import { Change, put, uid } from '@/lib/db';
import { DOC_CATEGORIES, makeAttachment, PendingFile } from '@/lib/files';
import { currentMonthKL, monthLabel } from '@/lib/dates';
import { useFinora } from '@/components/FinoraProvider';
import { AttachmentList, FilePicker, PendingList } from '@/components/Attachments';
import { useQueryFlag } from '@/components/hooks';
import { Chips, Empty, Field, PageHead, Sheet } from '@/components/ui';

export default function DocumentsPage() {
  const { state, t } = useFinora();
  const [cat, setCat] = useState<'all' | DocumentCategory>('all');
  const [profile, setProfile] = useState('all');
  const [q, setQ] = useState('');
  const [upload, setUpload] = useState(false);
  const [newFlag, clearNew] = useQueryFlag('new');
  useEffect(() => {
    if (newFlag) {
      setUpload(true);
      clearNew();
    }
  }, [newFlag, clearNew]);

  const docs = useMemo(
    () =>
      state.attachments
        .filter((a) => cat === 'all' || a.category === cat)
        .filter((a) => profile === 'all' || a.profileId === profile)
        .filter((a) => {
          if (!q) return true;
          const mc = a.monthlyCommitmentId ? state.monthly.find((m) => m.id === a.monthlyCommitmentId)?.name : '';
          return `${a.title} ${a.displayName} ${a.notes} ${mc} ${a.month ?? ''}`.toLowerCase().includes(q.toLowerCase());
        })
        .sort((a, b) => (b.month ?? '').localeCompare(a.month ?? '') || b.uploadedAt.localeCompare(a.uploadedAt)),
    [state.attachments, state.monthly, cat, profile, q],
  );
  const byMonth = useMemo(() => {
    const m = new Map<string, typeof docs>();
    for (const d of docs) {
      const k = d.month ?? 'Tiada bulan';
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return [...m.entries()];
  }, [docs]);
  const counts = (c: DocumentCategory | 'all') => state.attachments.filter((a) => c === 'all' || a.category === c).length;

  return (
    <div className="page">
      <PageHead
        title={t('documents')}
        sub="Semua resit, penyata dan dokumen disimpan dalam peranti ini (IndexedDB)."
        actions={
          <button type="button" className="primary" onClick={() => setUpload(true)}>
            <Upload size={16} /> Muat naik
          </button>
        }
      />
      <div className="filters">
        <Chips label="Kategori" value={cat} onChange={setCat} options={[{ id: 'all', label: 'Semua', count: counts('all') }, ...DOC_CATEGORIES.map((c) => ({ id: c.id, label: c.label, count: counts(c.id) }))]} />
        <div className="inline-form">
          <select value={profile} onChange={(e) => setProfile(e.target.value)} aria-label="Profil">
            <option value="all">Semua profil</option>
            {state.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input type="search" placeholder="Cari nama fail, komitmen, bulan…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {byMonth.map(([m, items]) => (
        <section className="card" key={m}>
          <h3>{/^\d{4}-\d{2}$/.test(m) ? monthLabel(m) : m}</h3>
          {items.map((a) => (
            <div key={a.id} className="doc-item">
              <small className="muted">
                {DOC_CATEGORIES.find((c) => c.id === a.category)?.label}
                {a.profileId ? ` · ${state.profiles.find((p) => p.id === a.profileId)?.name ?? ''}` : ''}
                {a.monthlyCommitmentId ? ` · ${state.monthly.find((x) => x.id === a.monthlyCommitmentId)?.name ?? ''}` : ''}
                {a.ownerType === 'document' && a.title !== a.displayName ? ` · ${a.title}` : ''}
              </small>
              <AttachmentList items={[a]} />
            </div>
          ))}
        </section>
      ))}
      {!docs.length && (
        <section className="card">
          <Empty>Tiada dokumen.</Empty>
        </section>
      )}
      {upload && <UploadSheet onClose={() => setUpload(false)} />}
    </div>
  );
}

function UploadSheet({ onClose }: { onClose: () => void }) {
  const { state, commit, toast } = useFinora();
  const [category, setCategory] = useState<DocumentCategory>('other');
  const [title, setTitle] = useState('');
  const [profileId, setProfileId] = useState(state.settings.defaultProfileId ?? '');
  const [month, setMonth] = useState(currentMonthKL());
  const [notes, setNotes] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const save = async () => {
    if (!files.length) return toast('Pilih sekurang-kurangnya satu fail.', 'error');
    const changes: Change[] = [];
    for (const f of files) {
      const id = uid();
      const att = { ...makeAttachment(f, { id, ownerType: 'document', ownerId: id, profileId: profileId || null, month: month || null, category, title: title.trim() || f.file.name }), notes: notes.trim() };
      changes.push(put('attachments', att), { type: 'blob', id, blob: f.file });
    }
    if (await commit(changes)) {
      toast(`${files.length} dokumen disimpan`);
      onClose();
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Muat naik dokumen"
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
      <p className="note">Untuk penyata bank gunakan halaman Penyata Bank (ada medan bank & akaun).</p>
      <div className="form-grid">
        <Field label="Kategori">
          <select value={category} onChange={(e) => setCategory(e.target.value as DocumentCategory)}>
            {DOC_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tajuk">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="cth. Polisi insurans anak" />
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
        <Field label="Bulan">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </Field>
        <Field label="Nota" className="span2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="span2">
          <FilePicker onFiles={(f) => setFiles((v) => [...v, ...f])} />
          <PendingList files={files} onRemove={(id) => setFiles((v) => v.filter((x) => x.tempId !== id))} />
        </div>
      </div>
    </Sheet>
  );
}
