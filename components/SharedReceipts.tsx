'use client';
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FolderLock, Plus, Receipt, Share2 } from 'lucide-react';
import type { Transaction } from '@/lib/types';
import type { Row } from '@/lib/calc';
import { buildRows } from '@/lib/calc';
import { Change, put, uid } from '@/lib/db';
import { makeAttachment, PendingFile, validateFiles } from '@/lib/files';
import { formatRM, parseRM } from '@/lib/money';
import { addMonths, currentMonthKL, formatDate, monthLabel, todayKL } from '@/lib/dates';
import { generateForMonth } from '@/lib/generate';
import { useFinora } from './FinoraProvider';
import { PendingList } from './Attachments';
import { STATUS_LABEL } from './PaymentSheet';
import { Sheet } from './ui';
import { TxPrefill, TxSheet } from './TxSheet';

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

/** Best-effort guess from the shared text / file names (e.g. "GrabFood … RM25.90"). Everything stays editable. */
function guessTx(text: string, files: PendingFile[]): Omit<TxPrefill, 'files'> {
  const all = `${text}\n${files.map((f) => f.file.name).join('\n')}`;
  const m = text.match(/RM\s?([\d,]+(?:\.\d{1,2})?)/i);
  const amountSen = m ? parseRM(m[1].replace(/,/g, '')) : null;
  const category = /grab\s?food|foodpanda|shopee\s?food|makan|restoran|restaurant|food/i.test(all)
    ? 'Makanan'
    : /grab|maxim|indrive|airasia ride|petrol|shell|petronas|caltex|tol\b|touch.?n.?go/i.test(all)
      ? 'Pengangkutan'
      : /shopee|lazada|tiktok shop/i.test(all)
        ? 'Shopping'
        : undefined;
  const line = text.split('\n').map((x) => x.trim()).find((x) => x && !/^https?:/i.test(x)) ?? '';
  return { description: line.slice(0, 80), amountSen, category };
}

export async function clearSharedFiles() {
  if ('caches' in window) await caches.delete(SHARE_CACHE);
}

/**
 * Shown after sharing a receipt to Finora (e.g. from MAE): choose which commitment it belongs to.
 * Unpaid → opens the payment form with the receipt attached; paid → receipt is added to the existing payment.
 */
export function SharedReceipts({ onPay }: { onPay: (mcId: string, files: PendingFile[]) => void }) {
  const { state, month: pageMonth, setMonth, commit, toast } = useFinora();
  // Month whose commitments the receipt is for (defaults to the month on screen; can be changed in the sheet).
  const [month, setPickMonth] = useState(pageMonth);
  const [files, setFiles] = useState<PendingFile[] | null>(null);
  const [text, setText] = useState('');
  const [txPrefill, setTxPrefill] = useState<TxPrefill | null>(null);
  const rows = useMemo(() => buildRows(state, month).filter((r) => r.status !== 'skipped'), [state, month]);
  const missing = useMemo(() => generateForMonth(state, month, new Date().toISOString()), [state, month]);
  // Daily transactions in the chosen month that have no receipt yet.
  const recentTx = useMemo(() => {
    const m = month;
    const has = new Set(state.attachments.filter((a) => a.ownerType === 'transaction').map((a) => a.ownerId));
    return state.transactions.filter((t) => t.date.startsWith(m) && !has.has(t.id)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  }, [state.transactions, state.attachments, month]);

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

  if (txPrefill) {
    return (
      <TxSheet
        tx={null}
        prefill={txPrefill}
        onSaved={() => {
          setFiles(null);
          void clearSharedFiles();
        }}
        onClose={() => setTxPrefill(null)}
      />
    );
  }

  const attachToTx = async (t: Transaction): Promise<void> => {
    const changes: Change[] = [];
    for (const f of files) {
      const att = makeAttachment(f, { ownerType: 'transaction', ownerId: t.id, profileId: t.profileId, month: t.date.slice(0, 7), category: 'receipt' });
      changes.push(put('attachments', att), { type: 'blob', id: att.id, blob: f.file });
    }
    if (await commit(changes)) {
      toast(`Resit dilampirkan pada ${t.description}`);
      await close();
    }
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
    setMonth(r.mc.month);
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
    <Sheet open onClose={close} title="Resit dikongsi — simpan di mana?">
      <p className="muted small">
        <Share2 size={13} /> {files.length} fail diterima
      </p>
      <div className="share-month">
        <button type="button" className="icon-btn" onClick={() => setPickMonth(addMonths(month, -1))} aria-label="Bulan sebelum">
          <ChevronLeft size={18} />
        </button>
        <label className="month-pick">
          <b>{monthLabel(month)}</b>
          <small className="muted">Bulan komitmen / transaksi</small>
          <input type="month" value={month} onChange={(e) => e.target.value && setPickMonth(e.target.value)} aria-label="Pilih bulan" />
        </label>
        <button type="button" className="icon-btn" onClick={() => setPickMonth(addMonths(month, 1))} aria-label="Bulan seterusnya">
          <ChevronRight size={18} />
        </button>
      </div>
      <PendingList files={files} onRemove={(id) => setFiles((v) => (v ?? []).filter((x) => x.tempId !== id))} />
      {text && <p className="note small">{text}</p>}
      <h5 className="section-title">Belanja harian (Transaksi)</h5>
      <button type="button" className="primary" style={{ width: '100%' }} onClick={() => setTxPrefill({ ...guessTx(text, files), files, date: month === currentMonthKL() ? todayKL() : `${month}-01` })}>
        <Plus size={16} /> Transaksi baharu — cth. Grab, makan, barang dapur
      </button>
      {recentTx.length > 0 && (
        <>
          <small className="muted">Atau lampirkan pada transaksi {monthLabel(month)} yang belum ada resit:</small>
          <ul className="list">
            {recentTx.map((t) => (
              <li key={t.id}>
                <button type="button" className="crow-main" onClick={() => void attachToTx(t)}>
                  <span className="crow-text">
                    <span className="crow-name">
                      <Receipt size={13} /> {t.description}
                    </span>
                    <span className="crow-meta">
                      {formatDate(t.date)} · {t.category}
                      {t.profileId ? ` · ${state.profiles.find((p) => p.id === t.profileId)?.name ?? ''}` : ''}
                    </span>
                  </span>
                  <span className="crow-amt">
                    <b>{formatRM(t.amountSen)}</b>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h5 className="section-title">Komitmen belum bayar — {monthLabel(month)}</h5>
      {missing.length > 0 && (
        <button
          type="button"
          className="sm"
          onClick={async () => {
            if (await commit(missing.map((mc) => put('monthly', mc)))) toast(`${missing.length} komitmen dijana untuk ${monthLabel(month)}`);
          }}
        >
          <Plus size={14} /> Jana {missing.length} komitmen berulang untuk {monthLabel(month)}
        </button>
      )}
      <ul className="list">{unpaid.length ? unpaid.map(item) : <li className="empty">Semua sudah dibayar.</li>}</ul>
      <h5 className="section-title">Komitmen dah bayar — tambah resit</h5>
      <ul className="list">{paid.map(item)}</ul>
      <button type="button" style={{ marginTop: 10 }} onClick={toVault}>
        <FolderLock size={16} /> Simpan ke Peti Dokumen sahaja
      </button>
    </Sheet>
  );
}
