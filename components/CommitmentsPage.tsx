'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight, Download, Pencil, Plus, Settings, TriangleExclamationPoint } from 'lucide-react';
import type { Payment } from '@/lib/types';
import { Change, put } from '@/lib/db';
import { formatRM } from '@/lib/money';
import { addMonths, currentMonthKL, formatDate, monthLabel } from '@/lib/dates';
import { buildRows, householdSummary, profileSummary, Row } from '@/lib/calc';
import { generateForMonth } from '@/lib/generate';
import { buildSeed, loadSeedData, SEED_KEY, SEED_MONTH } from '@/lib/seed';
import { useFinora } from './FinoraProvider';
import { SharedReceipts } from './SharedReceipts';
import { BankBalanceCard } from './BankBalance';
import type { PendingFile } from '@/lib/files';
import { PaymentSheet, STATUS_LABEL } from './PaymentSheet';
import { CommitmentEditSheet } from './CommitmentEditSheet';
import { AttachIcon, CloudIcon } from './Attachments';
import { CircleCheck, confirmDialog, Progress, Stat } from './ui';

type Filter = 'all' | 'unpaid' | 'paid' | 'unknown' | 'noreceipt' | 'cloud';

export function CommitmentsPage() {
  const { state, month, setMonth, commit, toast, t, google, signIn, startWithoutGoogle, dataSyncBusy } = useFinora();
  const newDevice = google.configured && !state.meta['drive:dataJoined'] && !state.meta['welcome:dismissed'] && state.monthly.length === 0;
  const [seedAvailable, setSeedAvailable] = useState(false);
  useEffect(() => {
    if (!state.meta[SEED_KEY]) void loadSeedData().then((d) => setSeedAvailable(!!d));
  }, [state.meta]);
  const [filter, setFilter] = useState<Filter>('all');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [sheet, setSheet] = useState<{ id: string; pay: boolean; files?: PendingFile[] } | null>(null);
  const [edit, setEdit] = useState<{ id: string | null } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('add') === 'commitment') {
      setEdit({ id: null });
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const profiles = useMemo(() => state.profiles.filter((p) => p.active).sort((a, b) => a.order - b.order), [state.profiles]);
  const rows = useMemo(() => buildRows(state, month), [state, month]);
  const visibleProfiles = profileFilter === 'all' ? profiles : profiles.filter((p) => p.id === profileFilter);
  const summary = useMemo(() => householdSummary(state, month, visibleProfiles.map((p) => p.id)), [state, month, visibleProfiles]);
  const single = visibleProfiles.length === 1 ? profileSummary(state, month, visibleProfiles[0], rows) : null;
  const missing = useMemo(() => generateForMonth(state, month, new Date().toISOString()), [state, month]);
  const salaryMonth = rows[0]?.mc.salaryMonth ?? addMonths(month, state.settings.salaryMonthOffset);

  const inScope = rows.filter((r) => visibleProfiles.some((p) => p.id === r.mc.profileId));
  const match = (r: Row) => matchFilter(filter, r);
  const count = (f: Filter) => inScope.filter((r) => matchFilter(f, r)).length;

  const generate = async (m: string) => {
    const items = generateForMonth(state, m, new Date().toISOString());
    if (!items.length) return toast(`Tiada komitmen baharu untuk ${monthLabel(m)}.`, 'info');
    if (await commit(items.map((mc) => put('monthly', mc)))) toast(`${items.length} komitmen dijana untuk ${monthLabel(m)}`);
  };

  const importSeed = async () => {
    const ok = await confirmDialog({
      title: 'Import data awal Disember 2026?',
      message: '24 komitmen (Abg 11, Syg 13) akan ditambah sebagai templat berulang dan rekod Disember 2026. Rekod sedia ada tidak akan ditulis ganti. Item "sudah bayar" diimport tanpa tarikh bayaran dan tanpa resit.',
      confirmLabel: 'Import',
    });
    if (!ok) return;
    try {
      const data = await loadSeedData();
      if (!data) return toast('Fail data awal (seed-data.json) tiada dalam peranti ini.', 'error');
      const res = buildSeed(state, data);
      if (await commit(res.changes)) {
        toast(`${res.created} komitmen diimport${res.skipped.length ? `, ${res.skipped.length} dilangkau (sudah wujud)` : ''}`);
        setMonth(SEED_MONTH);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import gagal', 'error');
    }
  };

  const onCheck = async (r: Row) => {
    if (r.status === 'skipped') return setSheet({ id: r.mc.id, pay: false });
    if (r.status !== 'paid') return setSheet({ id: r.mc.id, pay: true });
    const pays = state.payments.filter((p) => p.monthlyCommitmentId === r.mc.id && !p.reversedAt);
    const ok = await confirmDialog({
      title: `Batalkan status "Dah bayar" untuk ${r.mc.name}?`,
      message: pays.length ? `${pays.length} bayaran (${formatRM(r.paid)}) akan ditanda dibatalkan. Rekod dan resit kekal untuk sejarah.` : 'Pengesahan selesai akan dibuang.',
      confirmLabel: 'Batalkan bayaran',
      danger: true,
    });
    if (!ok) return;
    const now = new Date().toISOString();
    const changes: Change[] = pays.map((p): Change => put('payments', { ...p, reversedAt: now, reversalReason: 'Dibatalkan dari senarai semak', updatedAt: now } as Payment));
    if (r.mc.settledManually) changes.push(put('monthly', { ...r.mc, settledManually: false, updatedAt: now }));
    if (await commit(changes)) toast('Status bayaran dibatalkan');
  };

  const filters: { id: Filter; label: string; count?: number }[] = [
    { id: 'all', label: t('all'), count: count('all') },
    { id: 'unpaid', label: t('unpaid'), count: count('unpaid') },
    { id: 'paid', label: t('paid'), count: count('paid') },
    { id: 'unknown', label: t('unknownAmounts'), count: count('unknown') },
    { id: 'noreceipt', label: t('noReceipt'), count: count('noreceipt') },
    ...(google.configured ? [{ id: 'cloud' as Filter, label: 'Belum di Drive', count: count('cloud') }] : []),
  ];

  return (
    <div className="page commitments">
      <div className="month-bar">
        <button type="button" className="icon-btn lg" onClick={() => setMonth(addMonths(month, -1))} aria-label="Bulan sebelum">
          <ChevronLeft size={22} />
        </button>
        <label className="month-pick">
          <span className="month-title">{monthLabel(month, state.settings.language)}</span>
          <small>
            {t('salaryMonth')}: {monthLabel(salaryMonth, state.settings.language)}
          </small>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Pilih bulan dan tahun" />
        </label>
        <button type="button" className="icon-btn lg" onClick={() => setMonth(addMonths(month, 1))} aria-label="Bulan seterusnya">
          <ChevronRight size={22} />
        </button>
        <div className="month-actions">
          {month !== currentMonthKL() && (
            <button type="button" className="sm" onClick={() => setMonth(currentMonthKL())}>
              <CalendarDays size={15} /> <span className="hide-xs">Bulan ini</span>
            </button>
          )}
          <Link href="/manage" className="btn sm" aria-label={t('manage')}>
            <Settings size={15} /> <span className="hide-xs">Urus</span>
          </Link>
          <button type="button" className="primary sm" onClick={() => setEdit({ id: null })}>
            <Plus size={15} /> <span className="hide-xs">Komitmen</span>
          </button>
        </div>
      </div>

      {newDevice && (
        <div className="banner">
          <div>
            <b>{dataSyncBusy ? 'Memuatkan data dari Google Drive…' : 'Selamat datang ke Finora'}</b>
            <small>Log masuk Google untuk muat data anda dari Drive (sama seperti di PC/telefon lain). Kali pertama? Log masuk juga — data awal akan disediakan dan disimpan dalam Drive.</small>
          </div>
          <div className="head-actions">
            <button type="button" className="primary sm" disabled={dataSyncBusy} onClick={() => void signIn()}>
              Log masuk Google
            </button>
            <button type="button" className="sm" disabled={dataSyncBusy} onClick={() => void startWithoutGoogle()}>
              Guna tanpa Google
            </button>
          </div>
        </div>
      )}

      {!newDevice && seedAvailable && !state.meta[SEED_KEY] && (
        <div className="banner">
          <div>
            <b>Import data awal</b>
            <small>Komitmen Abg & Syg untuk Disember 2026 (gaji November 2026). Diimport hanya bila anda tekan butang ini.</small>
          </div>
          <button type="button" className="primary sm" onClick={importSeed}>
            <Download size={15} /> Import
          </button>
        </div>
      )}

      {missing.length > 0 && (
        <div className="banner subtle">
          <div>
            <b>{missing.length} komitmen berulang belum dijana</b>
            <small>{monthLabel(month)} — {missing.map((m) => m.name).slice(0, 4).join(', ')}{missing.length > 4 ? '…' : ''}</small>
          </div>
          <button type="button" className="sm" onClick={() => generate(month)}>
            Jana
          </button>
        </div>
      )}

      <section className="card summary">
        <div className="summary-top">
          <div>
            <small>{t('projected')}</small>
            <b className={`big ${(single?.projectedWithTransfers ?? summary.projected) < 0 ? 'neg' : ''}`}>{formatRM(single ? single.projectedWithTransfers : summary.projected)}</b>
            {single && single.transferIn > 0 && (
              <small className="muted">
                {formatRM(single.projected)} sebelum pindahan dalaman + {formatRM(single.transferIn)}
              </small>
            )}
          </div>
          <div className="completion">
            <small>
              {t('completion')} {single ? single.completed : summary.completed}/{single ? single.countable : summary.countable}
            </small>
            <Progress value={single ? single.completed : summary.completed} max={single ? single.countable : summary.countable} />
          </div>
        </div>
        <div className="stats">
          <Stat label={t('salary')} value={formatRM(single ? single.salary : summary.income)} />
          <Stat label={t('totalCommitments')} value={formatRM(single ? single.totalKnown : summary.totalKnown)} sub={single ? undefined : summary.transfers ? `tidak termasuk pindahan ${formatRM(summary.transfers)}` : undefined} />
          <Stat label={t('totalPaid')} value={formatRM(single ? single.paid : summary.paid)} tone="ok" />
          <Stat label={t('outstanding')} value={formatRM(single ? single.outstanding : summary.outstanding)} tone={(single ? single.outstanding : summary.outstanding) > 0 ? 'warn' : undefined} />
          <Stat className="xs-hide" label={t('actualCash')} value={formatRM(single ? single.actualCash : summary.actualCash)} />
          <Stat className="xs-hide" label={t('unknownAmounts')} value={single ? single.unknownCount : summary.unknownCount} tone={(single ? single.unknownCount : summary.unknownCount) ? 'warn' : undefined} />
        </div>
        {(single ? single.unknownCount : summary.unknownCount) > 0 && (
          <p className="warn-line">
            <TriangleExclamationPoint size={14} /> {single ? single.unknownCount : summary.unknownCount} komitmen belum ada amaun. Jumlah & baki hanya mengira amaun yang diketahui.
          </p>
        )}
      </section>

      {profileFilter === 'all' && month === currentMonthKL() && <BankBalanceCard month={month} summary={summary} profileIds={visibleProfiles.map((p) => p.id)} />}

      <div className="filter-selects">
        <label>
          <small>Status</small>
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="Penapis status">
            {filters.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
                {o.count !== undefined ? ` (${o.count})` : ''}
              </option>
            ))}
          </select>
        </label>
        {profiles.length > 1 && (
          <label>
            <small>Profil</small>
            <select value={profileFilter} onChange={(e) => setProfileFilter(e.target.value)} aria-label="Penapis profil">
              <option value="all">{t('all')}</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {visibleProfiles.map((p) => {
        const s = profileSummary(state, month, p, rows);
        const list = s.rows.filter(match);
        return (
          <section className="card profile-sec" key={p.id}>
            <header className="profile-head">
              <div className="profile-name">
                <span className="avatar" style={{ background: p.color }}>
                  {p.name.slice(0, 1)}
                </span>
                <div>
                  <b>{p.name}</b>
                  <Link href="/profiles" className="salary-link" title="Ubah gaji">
                    Gaji {formatRM(s.salary)}
                    {!s.salaryRecorded && ' (lalai)'} <Pencil size={11} aria-hidden />
                  </Link>
                </div>
              </div>
              <div className="profile-proj">
                <small>Baki unjuran</small>
                <b className={s.projected < 0 ? 'neg' : ''}>{formatRM(s.projected)}</b>
                {s.transferIn > 0 && <small className="ok-text">+{formatRM(s.transferIn)} pindahan</small>}
              </div>
            </header>
            <div className="mini-stats">
              <span>
                Komitmen <b>{formatRM(s.totalKnown)}</b>
              </span>
              <span>
                Dibayar <b className="ok-text">{formatRM(s.paid)}</b>
              </span>
              <span>
                Baki <b className={s.outstanding ? 'warn-text' : ''}>{formatRM(s.outstanding)}</b>
              </span>
              <span className="xs-hide">
                Selesai <b>{s.completed}/{s.countable}</b>
              </span>
            </div>
            <Progress value={s.completed} max={s.countable} />
            {s.unknownCount > 0 && <small className="warn-text block xs-hide">{s.unknownCount} amaun belum isi</small>}
            {s.rows.length === 0 && <p className="empty">Tiada komitmen bulan ini.</p>}
            {s.rows.length > 0 &&
              GROUPS.map((g) => {
                const all = s.rows.filter((r) => groupOf(r) === g.id);
                const items = list.filter((r) => groupOf(r) === g.id);
                const live = all.filter((r) => r.status !== 'skipped');
                const total = live.reduce((a, r) => a + (r.mc.expectedSen ?? 0), 0);
                const paidG = live.reduce((a, r) => a + r.paid, 0);
                return (
                  <div className={`cgroup ${g.id}`} key={g.id}>
                    <div className="cgroup-head">
                      <b>{g.label}</b>
                      <small>
                        {live.filter((r) => r.status === 'paid').length}/{live.length} · dibayar {formatRM(paidG)} / {formatRM(total)}
                      </small>
                    </div>
                    <ul className="crows">
                      {items.map((r) => (
                        <CommitmentRow key={r.mc.id} r={r} onOpen={() => setSheet({ id: r.mc.id, pay: false })} onCheck={() => onCheck(r)} />
                      ))}
                      {items.length === 0 && <li className="empty small">{all.length ? 'Tiada item untuk penapis ini.' : g.empty}</li>}
                    </ul>
                  </div>
                );
              })}
          </section>
        );
      })}

      {rows.length > 0 && (
        <div className="foot-actions">
          <button type="button" className="sm" onClick={() => generate(addMonths(month, 1))}>
            Jana komitmen {monthLabel(addMonths(month, 1))}
          </button>
        </div>
      )}

      <SharedReceipts onPay={(id, files) => setSheet({ id, pay: true, files })} />
      {sheet && <PaymentSheet mcId={sheet.id} startInPayMode={sheet.pay} initialFiles={sheet.files} onClose={() => setSheet(null)} onEditCommitment={(id) => { setSheet(null); setEdit({ id }); }} />}
      <CommitmentEditSheet open={!!edit} mcId={edit?.id ?? null} month={month} onClose={() => setEdit(null)} />
    </div>
  );
}

function CommitmentRow({ r, onOpen, onCheck }: { r: Row; onOpen: () => void; onCheck: () => void }) {
  const label = r.status === 'paid' ? `${r.mc.name}: dah bayar. Tekan untuk batalkan` : `${r.mc.name}: rekod bayaran`;
  return (
    <li className={`crow ${r.status}`}>
      <CircleCheck status={r.status} onClick={onCheck} label={label} />
      <button type="button" className="crow-main" onClick={onOpen}>
        <span className="crow-text">
          <span className="crow-name">{r.mc.name}</span>
          <span className="crow-meta">
            <span className={`st ${r.status}`}>{STATUS_LABEL[r.status]}</span>
            {r.lastPaidDate && <span>{formatDate(r.lastPaidDate)}</span>}
            {!r.lastPaidDate && r.status === 'unpaid' && r.mc.dueDate && <span>Due {formatDate(r.mc.dueDate)}</span>}
            
            {r.mc.classification === 'transfer' && <span className="tag">Pindahan</span>}
            {r.mc.classification === 'sinking' && <span className="tag">Dana</span>}
            <AttachIcon count={r.attachmentCount} />
            <CloudIcon state={r.cloud} />
          </span>
        </span>
        <span className="crow-amt">
          {r.mc.expectedSen === null ? <span className="unknown">{r.paid ? formatRM(r.paid) : 'Belum isi'}</span> : <b>{formatRM(r.mc.expectedSen)}</b>}
          {r.status === 'partial' && r.mc.expectedSen !== null && <small>dibayar {formatRM(r.paid)}</small>}
        </span>
        <ChevronRight size={17} className="chev" aria-hidden />
      </button>
    </li>
  );
}

function matchFilter(f: Filter, r: Row): boolean {
  switch (f) {
    case 'unpaid':
      return r.status === 'unpaid' || r.status === 'partial';
    case 'paid':
      return r.status === 'paid';
    case 'unknown':
      return r.mc.expectedSen === null && r.status !== 'skipped';
    case 'noreceipt':
      return (r.status === 'paid' || r.status === 'partial') && r.attachmentCount === 0;
    case 'cloud':
      return r.attachmentCount > 0 && r.cloud !== 'synced';
    default:
      return true;
  }
}

type GroupId = 'commitment' | 'savings' | 'emergency';
const GROUPS: { id: GroupId; label: string; empty: string }[] = [
  { id: 'commitment', label: 'Komitmen', empty: 'Tiada komitmen.' },
  { id: 'savings', label: 'Simpanan', empty: 'Tiada simpanan.' },
  { id: 'emergency', label: 'Kecemasan', empty: 'Tiada item. Tetapkan klasifikasi "Dana kecemasan" melalui Edit komitmen.' },
];

/** Savings (ASB, SSPN, Tabung Haji) and emergency funds are shown apart from ordinary commitments. */
function groupOf(r: Row): GroupId {
  if (r.mc.classification === 'savings') return 'savings';
  if (r.mc.classification === 'emergency') return 'emergency';
  return 'commitment';
}
