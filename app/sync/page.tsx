'use client';
import { useMemo, useState } from 'react';
import { CloudUpload, ExternalLink, LogIn, LogOut, RefreshCw } from 'lucide-react';
import { put } from '@/lib/db';
import { formatDateTime } from '@/lib/dates';
import { clientIdFromEnv, driveFileLink, ROOT_FOLDER } from '@/lib/drive';
import { drivePath } from '@/lib/sync';
import { useFinora } from '@/components/FinoraProvider';
import { SYNC_LABEL } from '@/components/PaymentSheet';
import { Empty, Field, PageHead, Stat } from '@/components/ui';

export default function SyncPage() {
  const { state, commit, google, signIn, signOut, runQueue, queueBusy, toast, t, syncData, dataSyncBusy } = useFinora();
  const [clientId, setClientId] = useState(state.settings.googleClientId || '');
  const envId = clientIdFromEnv();
  const jobs = useMemo(() => state.syncJobs.filter((j) => j.target === 'drive').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [state.syncJobs]);
  const inDrive = state.attachments.filter((a) => a.driveFileId).length;
  const pending = jobs.filter((j) => j.status === 'pending' || j.status === 'syncing').length;
  const failed = jobs.filter((j) => j.status === 'failed').length;
  const lastOk = jobs.filter((j) => j.status === 'synced').map((j) => j.updatedAt).sort().pop();
  const historyList = state.syncHistory.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 40);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3001';

  const saveClientId = async () => {
    const v = clientId.trim();
    if (v && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(v)) return toast('Client ID mesti berakhir dengan .apps.googleusercontent.com', 'error');
    await commit([{ type: 'settings', value: { ...state.settings, googleClientId: v, updatedAt: new Date().toISOString() } }]);
    toast(v ? 'Client ID disimpan' : 'Client ID dikosongkan');
  };

  const uploadNow = async () => {
    if (!google.signedIn && !(await signIn())) return;
    const r = await runQueue();
    toast(r.needLogin ? 'Sila log masuk Google' : `${r.done} fail dimuat naik${r.failed ? `, ${r.failed} gagal` : ''}`, r.failed ? 'error' : 'ok');
  };

  const retryFailed = async () => {
    const now = new Date().toISOString();
    const f = jobs.filter((j) => j.status === 'failed');
    if (!f.length) return;
    await commit(f.map((j) => put('syncJobs', { ...j, status: 'pending', lastError: '', updatedAt: now })));
    await uploadNow();
  };

  return (
    <div className="page">
      <PageHead title={t('sync')} sub="Resit & dokumen disimpan dalam Google Drive anda — sama seperti Rekod Peribadi." />

      <section className="card">
        <h3>Google Drive</h3>
        <div className="stats">
          <Stat label="Status" value={!google.configured ? 'Belum disediakan' : google.signedIn ? 'Log masuk' : 'Belum log masuk'} tone={google.signedIn ? 'ok' : 'warn'} />
          <Stat label="Akaun" value={google.email ?? '—'} />
          <Stat label="Fail di Drive" value={inDrive} tone="ok" />
          <Stat label="Menunggu upload" value={pending} tone={pending ? 'warn' : undefined} />
          <Stat label="Gagal" value={failed} tone={failed ? 'error' : undefined} />
          <Stat label="Upload terakhir" value={formatDateTime(lastOk)} />
        </div>
        <div className="head-actions" style={{ marginTop: 10 }}>
          {google.configured && !google.signedIn && (
            <button type="button" className="primary" onClick={() => void signIn()}>
              <LogIn size={16} /> Log masuk Google
            </button>
          )}
          {google.signedIn && (
            <button type="button" className="primary" disabled={queueBusy || !pending} onClick={uploadNow}>
              <CloudUpload size={16} /> {queueBusy ? 'Sedang upload…' : `Upload sekarang (${pending})`}
            </button>
          )}
          {failed > 0 && (
            <button type="button" disabled={queueBusy} onClick={retryFailed}>
              <RefreshCw size={16} /> Cuba semula yang gagal
            </button>
          )}
          {google.signedIn && (
            <button type="button" onClick={signOut}>
              <LogOut size={16} /> Log keluar
            </button>
          )}
        </div>
        <label className="check" style={{ marginTop: 10 }}>
          <input
            type="checkbox"
            checked={state.settings.driveSync}
            onChange={(e) => commit([{ type: 'settings', value: { ...state.settings, driveSync: e.target.checked, updatedAt: new Date().toISOString() } }])}
          />{' '}
          Upload resit & dokumen ke Google Drive secara automatik
        </label>
        <p className="muted small" style={{ marginTop: 6 }}>
          Folder: <code>{ROOT_FOLDER}/Tahun/Bulan/Kategori</code>, cth. <code>{ROOT_FOLDER}/2026/12-Disember/Utiliti/2026-12-01_Api_Husband_RM100.00.png</code>. Fail peribadi (tiada pautan awam). Sesi log masuk tamat selepas ±1 jam; fail baharu akan menunggu sehingga anda log masuk semula — tiada data hilang.
        </p>
      </section>

      <section className="card">
        <h3>Segerak data telefon ⇄ PC</h3>
        <p className="muted small">
          Semua rekod (komitmen, bayaran, gaji, transaksi) disimpan dalam satu fail peribadi <code>{ROOT_FOLDER}/finora-data.json</code> dalam Drive anda — sama seperti <code>rekod.json</code> Rekod Peribadi. Setiap peranti log masuk ke akaun Google yang sama akan nampak data yang sama.
          Jika rekod yang sama diubah di dua peranti, versi yang terbaru disimpan.
        </p>
        <div className="stats">
          <Stat label="Segerak terakhir" value={formatDateTime(state.meta['drive:lastDataSync'])} />
          <Stat label="Status" value={state.meta['drive:dataJoined'] ? 'Aktif' : 'Belum disegerak'} tone={state.meta['drive:dataJoined'] ? 'ok' : 'warn'} />
        </div>
        <button
          type="button"
          className="sm"
          style={{ marginTop: 8 }}
          disabled={dataSyncBusy}
          onClick={async () => {
            if (!google.signedIn && !(await signIn())) return;
            if (await syncData()) toast('Data disegerak');
          }}
        >
          <RefreshCw size={15} /> {dataSyncBusy ? 'Sedang segerak…' : 'Segerak sekarang'}
        </button>
      </section>

      <section className="card">
        <h3>Tetapan Client ID</h3>
        <div className="form-grid">
          <Field label="Google OAuth Client ID" className="span2" hint={envId && !clientId ? 'Sedang guna Client ID dari .env.local (NEXT_PUBLIC_GOOGLE_CLIENT_ID).' : 'Bukan rahsia — sama seperti CONFIG.clientId dalam Rekod Peribadi.'}>
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={envId ? '(guna .env.local)' : '1234567890-xxxx.apps.googleusercontent.com'} />
          </Field>
        </div>
        <button type="button" className="sm" style={{ marginTop: 8 }} onClick={saveClientId}>
          Simpan Client ID
        </button>
        <div className="info-box" style={{ marginTop: 10 }}>
          <b>Guna semula projek Google Cloud Rekod Peribadi (±2 minit):</b>
          <ol>
            <li>
              Buka <code>console.cloud.google.com</code> → projek <b>Rekod Peribadi</b> → <b>Google Auth Platform → Clients</b> → pilih Client ID yang sama.
            </li>
            <li>
              Di <b>Authorized JavaScript origins</b> tambah <code>{origin}</code> (dan <code>http://localhost:3001</code>) → <b>Save</b>. Tunggu ±5 minit.
            </li>
            <li>
              Pastikan <b>Google Drive API</b> enabled dan skop <code>drive.file</code> ada (sudah, untuk Rekod Peribadi).
            </li>
            <li>Tekan &quot;Log masuk Google&quot; di atas. Amaran &quot;Google hasn&apos;t verified this app&quot; adalah normal untuk app peribadi → Continue.</li>
          </ol>
          <p className="small" style={{ marginTop: 6 }}>
            Nota Android: Google hanya benarkan log masuk dari <code>localhost</code> atau alamat <code>https://</code>. Alamat Wi-Fi seperti <code>http://192.168.x.x:3001</code> tidak dibenarkan oleh Google, jadi upload Drive dibuat dari PC atau melalui alamat HTTPS.
          </p>
        </div>
      </section>

      <section className="card">
        <h3>Baris gilir upload</h3>
        <ul className="list">
          {jobs.slice(0, 60).map((j) => {
            const a = state.attachments.find((x) => x.id === j.refId);
            const path = a ? drivePath(state, a) : null;
            return (
              <li key={j.id}>
                <div className="grow">
                  <b>{a?.displayName ?? '(lampiran dipadam)'}</b>
                  {path && <small className="mono">{path.folder}</small>}
                  <small className={j.status === 'failed' ? 'danger-text' : j.status === 'synced' ? 'ok-text' : 'warn-text'}>
                    {j.status === 'synced' ? 'Di Drive' : SYNC_LABEL[j.status]} · cubaan {j.attempts} · {formatDateTime(j.updatedAt)}
                    {j.lastError && j.status !== 'synced' ? ` · ${j.lastError}` : ''}
                  </small>
                </div>
                {j.resultId && (
                  <a className="icon-btn" href={driveFileLink(j.resultId)} target="_blank" rel="noopener noreferrer" aria-label="Buka di Drive">
                    <ExternalLink size={15} />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
        {!jobs.length && <Empty>Tiada fail dalam baris gilir.</Empty>}
      </section>

      <section className="card">
        <h3>Sejarah</h3>
        <ul className="list">
          {historyList.map((h) => (
            <li key={h.id}>
              <div className="grow">
                <span className={h.status === 'failure' ? 'danger-text' : h.status === 'success' ? 'ok-text' : ''}>{h.message}</span>
                <small>{formatDateTime(h.createdAt)}</small>
              </div>
            </li>
          ))}
        </ul>
        {!historyList.length && <Empty>Tiada sejarah.</Empty>}
      </section>
    </div>
  );
}
