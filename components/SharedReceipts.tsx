'use client';
import { useEffect, useMemo, useState } from 'react';
import { FolderLock, Share2 } from 'lucide-react';
import type { Row } from '@/lib/calc';
import { buildRows } from '@/lib/calc';
import { Change, put, uid } from '@/lib/db';
import { makeAttachment, PendingFile, validateFiles } from '@/lib/files';
import { formatRM } from '@/lib/money';
import { monthLabel } from '@/lib/dates';
import { useFinora } from './FinoraProvider';
import { PendingList } from './Attachments';
import { STATUS_LABEL } from './PaymentSheet';
import { Sheet } from './ui';

const SHARE_CACHE = 'finora-shared';

/** Read files that the service worker stored after a Web Share Target POST. */
async function readSharedFiles(): Promise<{ files: File[]; text: string }> {
  if (!('caches' in window)) return { files: [], text: '' };
  const cache = await caches.open(SHARE_CACHE);
  const files: File[] = [];
  let text = '';
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    if (!res) continue;
    if (req.url.endsWith('/shared/text')) {
      text = await res.text();
      continue;
    }
    const blob = await res.blob();
    const name = decodeURIComponent(res.headers.get('X-File-Name') || 'resit');
    files.push(new File([blob], name, { type: blob.type }));
  }
  return { files, text };
}

export async function clearSharedFiles() {
  if ('caches' in window) await caches.delete(SHARE_CACHE);
}

/**
 * Shown after sharing a receipt to Finora (e.g. from MAE): choose which commitment it belongs to.
 * Unpaid → opens the payment form with the receipt attached; paid → receipt is added to the existing payment.
 */
export function SharedReceipts({ onPay }: { onPay: (mcId: string, files: PendingFile[]) => void }) {
  const { state, month, commit, toast } = useFinora();
  const [files, setFiles] = useState<PendingFile[] | null>(null);
  const [text, setText] = useState('');
  const rows = useMemo(() => buildRows(state, month).filter((r) => r.status !== 'skipped'), [state, month]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const shared = q.get('shared');
    if (shared === null) return;
    q.delete('shared');
    window.history.replaceState(null, '', window.location.pathname + (q.toString() ? `?${q}` : ''));
    if (shared === 'error') return toast('Gagal menerima fail yang dikongsi.', 'error');
    (async () => {
      const got = await readSharedFiles();
      if (!got.files.length) return toast('Tiada fail diterima. Kongsi resit sebagai gambar atau PDF.', 'info');
      const { ok, errors } = await validateFiles(got.files, state.attachments);
      errors.forEach((e) => toast(e, 'error'));
      if (!ok.length) return clearSharedFiles();
      setText(got.text);
      setFiles(ok);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!files) return null;
  const close = async () => {
    await clearSharedFiles();
    setFiles(null);
  };

  const attachToPaid = async (r: Row): Promise<void> => {
    const pay = state.payments.filter((p) => p.monthlyCommitmentId === r.mc.id && !p.reversedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!pay) return onPick(r, true);
    const now = new Date().toISOString();
    const changes: Change[] = [];
    for (const f of files) {
      const att = makeAttachment(f, { ownerType: 'payment', ownerId: pay.id, paymentId: pay.id, monthlyCommitmentId: r.mc.id, profileId: r.mc.profileId, month: r.mc.month, category: 'receipt' });
      changes.push(put('attachments', att), { type: 'blob', id: att.id, blob: f.file });
    }
    if (pay.withoutReceipt) changes.push(put('payments', { ...pay, withoutReceipt: false, updatedAt: now }));
    if (await commit(changes)) {
      toast(`Resit dilampirkan pada ${r.mc.name}`);
      await close();
    }
  };

  const onPick = async (r: Row, forcePay = false): Promise<void> => {
    if (r.status === 'paid' && !forcePay) return attachToPaid(r);
    const f = files;
    await close();
    onPay(r.mc.id, f);
  };

  const toVault = async () => {
    const changes: Change[] = [];
    for (const f of files) {
      const id = uid();
      changes.push(put('attachments', makeAttachment(f, { id, ownerType: 'document', ownerId: id, month, category: 'receipt', title: f.file.name })), { type: 'blob', id, blob: f.file });
    }
    if (await commit(changes)) {
      toast('Disimpan dalam Peti Dokumen');
      await close();
    }
  };

  const unpaid = rows.filter((r) => r.status !== 'paid');
  const paid = rows.filter((r) => r.status === 'paid');
  const item = (r: Row) => (
    <li key={r.mc.id}>
      <button type="button" className="crow-main" onClick={() => onPick(r)}>
        <span className="crow-text">
          <span className="crow-name">{r.mc.name}</span>
          <span className="crow-meta">
            {state.profiles.find((p) => p.id === r.mc.profileId)?.name} · <span className={`st ${r.status}`}>{STATUS_LABEL[r.status]}</span>
            {r.attachmentCount > 0 && ` · ${r.attachmentCount} resit`}
          </span>
        </span>
        <span className="crow-amt">{r.mc.expectedSen === null ? <span className="unknown">Belum isi</span> : <b>{formatRM(r.mc.expectedSen)}</b>}</span>
      </button>
    </li>
  );

  return (
    <Sheet open onClose={close} title="Resit dikongsi — untuk bayaran mana?">
      <p className="muted small">
        <Share2 size={13} /> {files.length} fail diterima · {monthLabel(month)}
      </p>
      <PendingList files={files} onRemove={(id) => setFiles((v) => (v ?? []).filter((x) => x.tempId !== id))} />
      {text && <p className="note small">{text}</p>}
      <h5 className="section-title">Belum bayar</h5>
      <ul className="list">{unpaid.length ? unpaid.map(item) : <li className="empty">Semua sudah dibayar.</li>}</ul>
      <h5 className="section-title">Dah bayar — tambah resit</h5>
      <ul className="list">{paid.map(item)}</ul>
      <button type="button" style={{ marginTop: 10 }} onClick={toVault}>
        <FolderLock size={16} /> Simpan ke Peti Dokumen sahaja
      </button>
    </Sheet>
  );
}
