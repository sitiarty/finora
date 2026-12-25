'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { PaymentStatus } from '@/lib/types';

/* ---------- Circular payment checkbox (never strike-through names) ---------- */
export function CircleCheck({ status, onClick, label, disabled }: { status: PaymentStatus; onClick?: () => void; label: string; disabled?: boolean }) {
  const cls = status === 'paid' ? 'cc paid' : status === 'partial' ? 'cc partial' : status === 'skipped' ? 'cc skipped' : 'cc';
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-label={label} title={label} role="checkbox" aria-checked={status === 'paid' ? true : status === 'partial' ? 'mixed' : false}>
      {status === 'paid' && <Check size={15} strokeWidth={3.2} aria-hidden />}
    </button>
  );
}

export function Progress({ value, max, tone = 'primary' }: { value: number; max: number; tone?: 'primary' | 'warn' | 'error' }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className={`bar ${tone}`} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ---------- Bottom sheet on mobile, centred modal on desktop ---------- */
export function Sheet({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="sheet-head">
          <span className="grip" aria-hidden />
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------- Promise-based confirm dialog ---------- */
type ConfirmOpts = { title: string; message?: React.ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean; requireText?: string };
type Pending = ConfirmOpts & { resolve: (v: boolean) => void };
let pushConfirm: ((p: Pending) => void) | null = null;

export function confirmDialog(opts: ConfirmOpts): Promise<boolean> {
  return new Promise((resolve) => {
    if (!pushConfirm) return resolve(window.confirm(opts.title));
    pushConfirm({ ...opts, resolve });
  });
}

export function ConfirmHost() {
  const [p, setP] = useState<Pending | null>(null);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    pushConfirm = (x) => {
      setTyped('');
      setP(x);
    };
    return () => {
      pushConfirm = null;
    };
  }, []);
  if (!p) return null;
  const close = (v: boolean) => {
    p.resolve(v);
    setP(null);
  };
  const blocked = !!p.requireText && typed.trim() !== p.requireText;
  return (
    <div className="overlay top" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-label={p.title}>
        <h3>{p.title}</h3>
        {p.message && <div className="muted dialog-msg">{p.message}</div>}
        {p.requireText && (
          <label className="field">
            <span>
              Taip <b>{p.requireText}</b> untuk sahkan
            </span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
          </label>
        )}
        <div className="row-actions">
          <button type="button" onClick={() => close(false)}>
            {p.cancelLabel ?? 'Batal'}
          </button>
          <button type="button" className={p.danger ? 'danger' : 'primary'} disabled={blocked} onClick={() => close(true)} autoFocus={!p.requireText}>
            {p.confirmLabel ?? 'Teruskan'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Field({ label, children, hint, className }: { label: string; children: React.ReactNode; hint?: string; className?: string }) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span>{label}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
    </label>
  );
}

/** Filter picker shown as a labelled dropdown (keeps the old Chips API so every page uses the same control). */
export function Chips<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; count?: number }[]; label: string }) {
  return (
    <label className="filter-select">
      <small>{label}</small>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} aria-label={label}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.count !== undefined ? ` (${o.count})` : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Stat({ label, value, sub, tone, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'ok' | 'warn' | 'error' | 'brand'; className?: string }) {
  return (
    <div className={`stat ${tone ?? ''} ${className ?? ''}`}>
      <small>{label}</small>
      <b>{value}</b>
      {sub && <span className="sub">{sub}</span>}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function PageHead({ title, sub, actions }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {actions && <div className="head-actions">{actions}</div>}
    </div>
  );
}

