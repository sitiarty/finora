'use client';
import { useEffect, useRef, useState } from 'react';
import { Camera, CloudUpload, Download, Eye, FileText, Image as ImageIcon, Mail, MailCheck, Paperclip, Pencil, Trash, Upload, X } from 'lucide-react';
import type { Attachment } from '@/lib/types';
import { del, getBlob, put } from '@/lib/db';
import { ACCEPT_ATTR, downloadBlob, formatBytes, PendingFile, validateFiles } from '@/lib/files';
import { formatDateTime } from '@/lib/dates';
import { downloadFile, driveFileLink, isSignedIn } from '@/lib/drive';
import { attachmentName } from '@/lib/sync';
import { useFinora } from './FinoraProvider';
import { confirmDialog, Sheet } from './ui';

/** Camera / gallery / file pickers. Validates type, size and duplicates before handing files back. */
export function FilePicker({ onFiles, compact }: { onFiles: (files: PendingFile[]) => void; compact?: boolean }) {
  const { state, toast } = useFinora();
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const handle = async (list: FileList | null, input: HTMLInputElement | null) => {
    if (!list?.length) return;
    setBusy(true);
    try {
      const { ok, errors } = await validateFiles(list, state.attachments);
      errors.forEach((e) => toast(e, 'error'));
      for (const p of ok) if (p.duplicateOf) toast(`${p.file.name} kelihatan sama dengan lampiran sedia ada "${p.duplicateOf}".`, 'info');
      if (ok.length) onFiles(ok);
    } finally {
      setBusy(false);
      if (input) input.value = '';
    }
  };
  return (
    <div className={compact ? 'picker compact' : 'picker'}>
      <button type="button" onClick={() => cam.current?.click()} disabled={busy}>
        <Camera size={17} /> Kamera
      </button>
      <button type="button" onClick={() => gal.current?.click()} disabled={busy}>
        <ImageIcon size={17} /> Galeri
      </button>
      <button type="button" onClick={() => file.current?.click()} disabled={busy}>
        <Upload size={17} /> Fail
      </button>
      <input ref={cam} hidden type="file" accept="image/*" capture="environment" onChange={(e) => handle(e.target.files, e.target)} />
      <input ref={gal} hidden type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => handle(e.target.files, e.target)} />
      <input ref={file} hidden type="file" accept={ACCEPT_ATTR} multiple onChange={(e) => handle(e.target.files, e.target)} />
    </div>
  );
}

export function PendingList({ files, onRemove }: { files: PendingFile[]; onRemove: (id: string) => void }) {
  if (!files.length) return null;
  return (
    <ul className="att-list">
      {files.map((f) => (
        <li key={f.tempId}>
          {f.mimeType === 'application/pdf' ? <FileText size={16} /> : <ImageIcon size={16} />}
          <span className="att-name">{f.file.name}</span>
          <small>{formatBytes(f.file.size)}</small>
          {f.duplicateOf && <small className="warn-text">Mungkin pendua</small>}
          <button type="button" className="icon-btn" onClick={() => onRemove(f.tempId)} aria-label="Buang">
            <X size={15} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function AttachmentList({ items, allowDelete = true }: { items: Attachment[]; allowDelete?: boolean }) {
  const { state, commit, toast } = useFinora();
  const nameOf = (a: Attachment) => attachmentName(state, a);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState('');

  const download = async (a: Attachment) => {
    const blob = await getBlob(a.id);
    if (blob) return downloadBlob(nameOf(a), blob);
    if (a.driveFileId) {
      if (!isSignedIn()) return toast('Fail tiada dalam peranti ini. Log masuk Google untuk muat turun dari Drive.', 'error');
      try {
        return downloadBlob(nameOf(a), await downloadFile(a.driveFileId));
      } catch {
        return toast('Gagal muat turun dari Drive.', 'error');
      }
    }
    toast('Fail asal tiada dalam peranti ini.', 'error');
  };
  const remove = async (a: Attachment) => {
    const ok = await confirmDialog({
      title: `Padam lampiran "${nameOf(a)}"?`,
      message: a.gmailMessageId || a.driveFileId ? 'Salinan di Google Drive tidak akan dipadam.' : 'Tindakan ini tidak boleh dibatalkan.',
      confirmLabel: 'Padam',
      danger: true,
    });
    if (ok && (await commit([del('attachments', a.id), { type: 'blobDelete', id: a.id }]))) toast('Lampiran dipadam');
  };
  const saveName = async (a: Attachment) => {
    const n = name.trim();
    if (!n) return;
    const ext = a.originalName.includes('.') ? '.' + a.originalName.split('.').pop() : '';
    const finalName = ext && !n.toLowerCase().endsWith(ext.toLowerCase()) ? n + ext : n;
    if (await commit([put('attachments', { ...a, displayName: finalName, updatedAt: new Date().toISOString() })])) setRenaming(null);
  };

  if (!items.length) return null;
  return (
    <>
      <ul className="att-list">
        {items.map((a) => (
          <li key={a.id}>
            {a.mimeType === 'application/pdf' ? <FileText size={16} /> : <ImageIcon size={16} />}
            {renaming === a.id ? (
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveName(a);
                }}
              >
                <input value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Nama baharu" />
                <button className="primary sm">OK</button>
              </form>
            ) : (
              <button type="button" className="att-name link" onClick={() => setPreview(a)}>
                {nameOf(a)}
              </button>
            )}
            <small>{formatBytes(a.size)}</small>
            {a.driveFileId && (
              <a className="icon-btn ok-text" href={driveFileLink(a.driveFileId!)} target="_blank" rel="noopener noreferrer" title="Buka dalam Google Drive">
                <CloudUpload size={15} />
              </a>
            )}
            <button type="button" className="icon-btn" onClick={() => setPreview(a)} aria-label="Pratonton">
              <Eye size={15} />
            </button>
            <button type="button" className="icon-btn" onClick={() => download(a)} aria-label="Muat turun">
              <Download size={15} />
            </button>
            {nameOf(a) === a.displayName && (<button
              type="button"
              className="icon-btn"
              onClick={() => {
                setRenaming(a.id);
                setName(a.displayName.replace(/\.[^.]+$/, ''));
              }}
              aria-label="Tukar nama"
            >
              <Pencil size={15} />
            </button>)}
            {allowDelete && (
              <button type="button" className="icon-btn danger-text" onClick={() => remove(a)} aria-label="Padam">
                <Trash size={15} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <PreviewSheet att={preview} onClose={() => setPreview(null)} onDownload={download} />
    </>
  );
}

export function PreviewSheet({ att, onClose, onDownload }: { att: Attachment | null; onClose: () => void; onDownload: (a: Attachment) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let u: string | null = null;
    setUrl(null);
    setMissing(false);
    if (!att) return;
    getBlob(att.id).then((b) => {
      if (!b) {
        if (att.driveFileId && isSignedIn())
          downloadFile(att.driveFileId).then(
            (d) => {
              u = URL.createObjectURL(d);
              setUrl(u);
            },
            () => setMissing(true),
          );
        else setMissing(true);
        return;
      }
      u = URL.createObjectURL(b);
      setUrl(u);
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [att]);
  if (!att) return null;
  return (
    <Sheet
      open
      wide
      onClose={onClose}
      title={att.displayName}
      footer={
        <div className="row-actions">
          {url && (
            <a className="btn" href={url} target="_blank" rel="noopener noreferrer">
              <Eye size={16} /> Buka tab baru
            </a>
          )}
          <button type="button" className="primary" onClick={() => onDownload(att)}>
            <Download size={16} /> Muat turun asal
          </button>
        </div>
      }
    >
      <p className="muted small">
        {formatBytes(att.size)} · {att.mimeType} · dimuat naik {formatDateTime(att.uploadedAt)}
        {att.driveFileId && ' · Di Google Drive ✓'}
      </p>
      {missing && <p className="alert">Fail asal tiada dalam peranti ini.</p>}
      {url && (att.mimeType === 'application/pdf' ? <iframe className="pdf-frame" src={url} title={att.displayName} /> : <img className="img-preview" src={url} alt={att.displayName} />)}
    </Sheet>
  );
}

export function AttachIcon({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="att-ico" title={`${count} lampiran`}>
      <Paperclip size={14} aria-label={`${count} lampiran`} />
      {count > 1 && <small>{count}</small>}
    </span>
  );
}

/** Google Drive backup state of a commitment's receipts. */
export function CloudIcon({ state }: { state: string }) {
  if (state === 'none') return null;
  const map: Record<string, [string, string]> = {
    synced: ['ok-text', 'Resit di Google Drive'],
    pending: ['warn-text', 'Resit belum di Google Drive'],
    failed: ['danger-text', 'Upload Google Drive gagal'],
  };
  const [cls, label] = map[state] ?? ['muted', state];
  return (
    <span title={label} className="att-ico">
      <CloudUpload size={14} className={cls} aria-label={label} />
    </span>
  );
}
