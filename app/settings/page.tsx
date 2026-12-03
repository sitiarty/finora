'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Download, HardDrive, RotateCcw, Upload } from 'lucide-react';
import type { AppSettings } from '@/lib/types';
import { replaceAll, resetAll } from '@/lib/db';
import { buildBackup, parseBackup } from '@/lib/export';
import { downloadBlob, formatBytes } from '@/lib/files';
import { formatDateTime, todayKL } from '@/lib/dates';
import { useFinora } from '@/components/FinoraProvider';
import { NAV } from '@/components/AppShell';
import { PinSettings } from '@/components/PinSettings';
import { confirmDialog, Field, PageHead } from '@/components/ui';

export default function SettingsPage() {
  const { state, commit, toast, reload, t } = useFinora();
  const s = state.settings;
  const [usage, setUsage] = useState<{ used: number; quota: number; persisted: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const refreshUsage = async () => {
    if (!navigator.storage?.estimate) return;
    const e = await navigator.storage.estimate();
    const persisted = (await navigator.storage.persisted?.()) ?? false;
    setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0, persisted });
  };
  useEffect(() => {
    void refreshUsage();
  }, []);

  const update = async (patch: Partial<AppSettings>) => {
    await commit([{ type: 'settings', value: { ...s, ...patch, updatedAt: new Date().toISOString() } }]);
  };

  const exportBackup = async (files: boolean) => {
    setBusy(true);
    try {
      const blob = await buildBackup(state, files);
      downloadBlob(`finora-backup-${todayKL()}${files ? '' : '-tanpa-fail'}.json`, blob);
      await update({ lastBackupAt: new Date().toISOString() });
      toast('Backup dimuat turun. Simpan di tempat selamat — ia mengandungi data kewangan sensitif.');
    } catch (e) {
      toast(`Backup gagal: ${e instanceof Error ? e.message : ''}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const restore = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { data, blobs } = parseBackup(await file.text());
      const counts = `${data.monthly.length} komitmen bulanan, ${data.payments.length} bayaran, ${data.transactions.length} transaksi, ${blobs.size} fail`;
      const ok = await confirmDialog({
        title: 'Pulihkan dari backup?',
        message: `Semua data semasa dalam pelayar ini akan DIGANTI dengan backup (${counts}). Muat turun backup semasa dahulu jika perlu.`,
        confirmLabel: 'Pulihkan',
        danger: true,
        requireText: 'PULIH',
      });
      if (!ok) return;
      setBusy(true);
      await replaceAll(data, blobs);
      await reload();
      toast('Data dipulihkan');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Fail backup tidak sah', 'error');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const reset = async () => {
    const ok = await confirmDialog({
      title: 'Padam SEMUA data Finora?',
      message: 'Semua profil, komitmen, bayaran, transaksi, resit dan dokumen dalam pelayar ini akan dipadam. Tindakan ini tidak boleh dibatalkan.',
      confirmLabel: 'Padam semua',
      danger: true,
      requireText: 'RESET',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await resetAll(false);
      await reload();
      toast('Data telah direset');
    } finally {
      setBusy(false);
    }
  };

  const backupDue = s.backupFrequency !== 'off' && (!s.lastBackupAt || Date.now() - new Date(s.lastBackupAt).getTime() > (s.backupFrequency === 'weekly' ? 7 : 30) * 86400000);

  return (
    <div className="page">
      <PageHead title={t('settings')} />
      <section className="card">
        <h3>Umum</h3>
        <div className="form-grid">
          <Field label="Bahasa aplikasi">
            <select value={s.language} onChange={(e) => update({ language: e.target.value as AppSettings['language'] })}>
              <option value="ms">Bahasa Melayu</option>
              <option value="en">English</option>
            </select>
          </Field>
          <Field label="Tema">
            <select value={s.theme} onChange={(e) => update({ theme: e.target.value as AppSettings['theme'] })}>
              <option value="system">Ikut sistem</option>
              <option value="light">Cerah</option>
              <option value="dark">Gelap</option>
            </select>
          </Field>
          <Field label="Mata wang">
            <select value={s.currency} disabled>
              <option value="MYR">MYR (RM)</option>
            </select>
          </Field>
          <Field label="Format tarikh">
            <select value={s.dateFormat} disabled>
              <option>DD/MM/YYYY</option>
            </select>
          </Field>
          <Field label="Profil lalai">
            <select value={s.defaultProfileId ?? ''} onChange={(e) => update({ defaultProfileId: e.target.value || null })}>
              <option value="">Tiada</option>
              {state.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Halaman pembuka">
            <select value={s.defaultLanding} onChange={(e) => update({ defaultLanding: e.target.value })}>
              {NAV.map((n) => (
                <option key={n.href} value={n.href}>
                  {t(n.key)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Bulan gaji berbanding bulan komitmen" hint="Hanya untuk rekod baharu; rekod sedia ada tidak berubah.">
            <select value={s.salaryMonthOffset} onChange={(e) => update({ salaryMonthOffset: Number(e.target.value) })}>
              <option value={-1}>Bulan sebelum (gaji Nov → komitmen Dis)</option>
              <option value={0}>Bulan yang sama</option>
            </select>
          </Field>
          <Field label="Backup berkala (peringatan)">
            <select value={s.backupFrequency} onChange={(e) => update({ backupFrequency: e.target.value as AppSettings['backupFrequency'] })}>
              <option value="off">Tiada</option>
              <option value="weekly">Mingguan</option>
              <option value="monthly">Bulanan</option>
            </select>
          </Field>
          <label className="check span2">
            <input type="checkbox" checked={s.autoGenerate} onChange={(e) => update({ autoGenerate: e.target.checked })} /> Jana komitmen bulan ini & bulan depan secara automatik bila aplikasi dibuka
          </label>
          <label className="check span2">
            <input type="checkbox" checked={s.receiptRequiredDefault} onChange={(e) => update({ receiptRequiredDefault: e.target.checked })} /> Resit diperlukan secara lalai untuk komitmen baharu
          </label>
        </div>
      </section>

      <section className="card">
        <h3>Google Drive</h3>
        <p className="muted small">Resit & dokumen boleh disimpan dalam Google Drive anda (seperti Rekod Peribadi). Tetapan dan log masuk di halaman Google Sync.</p>
        <Link href="/sync" className="btn sm" style={{ marginTop: 8 }}>
          Buka Google Sync
        </Link>
      </section>

      <section className="card">
        <h3>Data & backup</h3>
        {backupDue && <p className="alert">Backup belum dibuat {s.lastBackupAt ? `sejak ${formatDateTime(s.lastBackupAt)}` : 'lagi'}. Data hanya wujud dalam pelayar ini.</p>}
        <p className="muted small">
          Backup terakhir: {formatDateTime(s.lastBackupAt)}
          {usage && ` · Storan digunakan ${formatBytes(usage.used)} daripada ${formatBytes(usage.quota)} · ${usage.persisted ? 'Storan kekal (persistent) ✓' : 'Storan boleh dibersihkan oleh pelayar'}`}
        </p>
        <div className="head-actions" style={{ marginTop: 10 }}>
          <button type="button" className="primary" disabled={busy} onClick={() => exportBackup(true)}>
            <Download size={16} /> Export backup penuh (dengan fail)
          </button>
          <button type="button" disabled={busy} onClick={() => exportBackup(false)}>
            <Download size={16} /> Export tanpa fail
          </button>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={16} /> Pulihkan data
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => restore(e.target.files?.[0])} />
          {usage && !usage.persisted && (
            <button
              type="button"
              onClick={async () => {
                const ok = await navigator.storage?.persist?.();
                toast(ok ? 'Storan kekal diaktifkan' : 'Pelayar menolak permintaan storan kekal (cuba pasang sebagai aplikasi PWA)', ok ? 'ok' : 'info');
                void refreshUsage();
              }}
            >
              <HardDrive size={16} /> Minta storan kekal
            </button>
          )}
        </div>
      </section>

      <section className="card">
        <h3>Kunci PIN</h3>
        <PinSettings />
      </section>

      <section className="card">
        <h3 className="danger-text">Zon bahaya</h3>
        <p className="muted small">Reset memadam semua data Finora V2 dalam pelayar ini. Salinan V1 asal (jika ada) dikekalkan.</p>
        <button type="button" className="danger" disabled={busy} onClick={reset} style={{ marginTop: 8 }}>
          <RotateCcw size={16} /> Reset data
        </button>
      </section>
      <p className="muted small">Finora V2 · data disimpan secara lokal dalam IndexedDB pelayar ini.</p>
    </div>
  );
}
