'use client';
import { useMemo, useState } from 'react';
import type { DataState, MonthKey } from '@/lib/types';
import { formatRM, formatRMShort } from '@/lib/money';
import { addMonths, monthLabel } from '@/lib/dates';
import { buildRows, householdSummary, profileSummary, transactionTotals } from '@/lib/calc';
import { useFinora } from '@/components/FinoraProvider';
import { PageHead, Progress, Stat } from '@/components/ui';

function monthFigures(state: DataState, month: MonthKey, ids: string[], category: string) {
  let spend = 0;
  let savings = 0;
  let paidCommit = 0;
  const byCat: Record<string, number> = {};
  for (const r of buildRows(state, month)) {
    if (!ids.includes(r.mc.profileId) || r.status === 'skipped') continue;
    if (category !== 'all' && r.mc.category !== category) continue;
    const internal = r.mc.classification === 'transfer' && r.mc.transferToProfileId && ids.includes(r.mc.transferToProfileId);
    if (internal) continue;
    if (r.mc.classification === 'savings' || r.mc.classification === 'emergency' || r.mc.classification === 'sinking') savings += r.paid;
    else {
      spend += r.paid;
      byCat[r.mc.category] = (byCat[r.mc.category] ?? 0) + r.paid;
    }
    paidCommit += r.paid;
  }
  const tx = state.transactions.filter(
    (t) => t.date.startsWith(month) && (t.profileId === null || ids.includes(t.profileId)) && (category === 'all' || t.category === category) && !(t.legacyKind === 'bill' && t.legacyPaid === false),
  );
  for (const t of tx) {
    if (t.kind === 'expense') {
      spend += t.amountSen;
      byCat[t.category] = (byCat[t.category] ?? 0) + t.amountSen;
    } else if (t.kind === 'savings') savings += t.amountSen;
  }
  return { spend, savings, paidCommit, byCat };
}

export default function DashboardPage() {
  const { state, month, setMonth, t } = useFinora();
  const profiles = state.profiles.filter((p) => p.active).sort((a, b) => a.order - b.order);
  const [profile, setProfile] = useState('all');
  const [category, setCategory] = useState('all');
  const ids = profile === 'all' ? profiles.map((p) => p.id) : [profile];
  const cats = [...new Set(state.monthly.map((m) => m.category).concat(state.transactions.map((x) => x.category)))].sort();

  const h = useMemo(() => householdSummary(state, month, ids), [state, month, ids]);
  const fig = useMemo(() => monthFigures(state, month, ids, category), [state, month, ids, category]);
  const txt = transactionTotals(state, month, ids);
  const trend = useMemo(() => Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map((m) => ({ m, ...monthFigures(state, m, ids, category), income: householdSummary(state, m, ids).income })), [state, month, ids, category]);
  const maxTrend = Math.max(1, ...trend.map((x) => Math.max(x.spend, x.savings, x.income)));
  const cashFlow = h.income + txt.income - fig.spend - fig.savings;
  const catEntries = Object.entries(fig.byCat).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...catEntries.map((c) => c[1]));
  const [year, mo] = month.split('-');

  // Three simple groups, same as the Monthly Commitments page. Internal transfers (e.g. Nafkah Syg) are excluded.
  const live = buildRows(state, month).filter(
    (r) =>
      ids.includes(r.mc.profileId) &&
      r.status !== 'skipped' &&
      (category === 'all' || r.mc.category === category) &&
      !(r.mc.classification === 'transfer' && r.mc.transferToProfileId && ids.includes(r.mc.transferToProfileId)),
  );
  const groups = (
    [
      { id: 'commitment', label: 'Komitmen', empty: 'Tiada', match: (c: string) => c !== 'savings' && c !== 'emergency' },
      { id: 'savings', label: 'Simpanan', empty: 'Tiada simpanan', match: (c: string) => c === 'savings' },
      { id: 'emergency', label: 'Kecemasan', empty: 'Tiada item kecemasan', match: (c: string) => c === 'emergency' },
    ] as const
  ).map((g) => {
    const items = live.filter((r) => g.match(r.mc.classification));
    return {
      ...g,
      items,
      total: items.reduce((a, r) => a + (r.mc.expectedSen ?? 0), 0),
      paid: items.reduce((a, r) => a + r.paid, 0),
      done: items.filter((r) => r.status === 'paid').length,
    };
  });
  const groupsTotal = groups.reduce((a, g) => a + g.total, 0);
  const groupsPaid = groups.reduce((a, g) => a + g.paid, 0);
  const groupsOutstanding = live.reduce((a, r) => a + r.outstanding, 0);
  const liveCount = live.length;
  const doneCount = live.filter((r) => r.status === 'paid').length;
  const names = (cls: string) => {
    const n = live.filter((r) => r.mc.classification === cls).map((r) => r.mc.name);
    return n.length ? ` (${n.join(', ')})` : '';
  };

  return (
    <div className="page">
      <PageHead title={t('dashboard')} sub={`${monthLabel(month)} · gaji ${monthLabel(addMonths(month, state.settings.salaryMonthOffset))}`} />
      <div className="inline-form dash-filters">
        <select value={mo} onChange={(e) => setMonth(`${year}-${e.target.value}`)} aria-label="Bulan">
          {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => (
            <option key={m} value={m}>
              {monthLabel(`${year}-${m}`).split(' ')[0]}
            </option>
          ))}
        </select>
        <select value={year} onChange={(e) => setMonth(`${e.target.value}-${mo}`)} aria-label="Tahun">
          {Array.from({ length: 7 }, (_, i) => String(Number(year) - 3 + i)).map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <select value={profile} onChange={(e) => setProfile(e.target.value)} aria-label="Profil">
          <option value="all">Isi rumah</option>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Kategori">
          <option value="all">Semua kategori</option>
          {cats.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>

      <section className="card">
        <h3>Ringkasan bulan ini</h3>
        <div className="flow">
          <FlowStep label="Gaji" value={h.income} note={profiles.filter((p) => ids.includes(p.id)).map((p) => `${p.name} ${formatRM(profileSummary(state, month, p).salary)}`).join(' · ')} />
          <FlowStep label="Jumlah komitmen" value={groupsTotal} op="−" note={h.unknownCount ? `${h.unknownCount} belum ada amaun` : 'semua item bulan ini'} />
          <FlowStep label="Baki jika semua dibayar" value={h.income - groupsTotal} op="=" tone={h.income - groupsTotal < 0 ? 'error' : 'hero'} note="baki unjuran" />
        </div>
        <div className="stats">
          <Stat label="Dah bayar" value={formatRM(groupsPaid)} tone="ok" sub={`${doneCount}/${liveCount} item selesai`} />
          <Stat label="Belum bayar" value={formatRM(groupsOutstanding)} tone={groupsOutstanding ? 'warn' : undefined} sub={groupsOutstanding ? 'masih perlu dibayar' : 'semua selesai'} />
          <Stat label="Duit masih ada sekarang" value={formatRM(h.income - groupsPaid)} sub="gaji tolak yang sudah dibayar" />
        </div>
        {h.unknownCount > 0 && <p className="warn-line">{h.unknownCount} komitmen belum ada amaun (cth. Api/Air) — jumlah hanya mengira amaun yang diketahui.</p>}
      </section>

      <div className="grid3">
        {groups.map((g) => (
          <section className={`card group-card ${g.id}`} key={g.id}>
            <div className="group-top">
              <b>{g.label}</b>
              <small>{g.done}/{g.items.length} selesai</small>
            </div>
            <span className="group-amt">{formatRM(g.total)}</span>
            <Progress value={g.paid} max={g.total || 1} />
            <small className="muted block">
              Dibayar {formatRM(g.paid)}
              {g.total - g.paid > 0 ? ` · baki ${formatRM(Math.max(0, g.total - g.paid))}` : ''}
            </small>
            <small className="group-items">{g.items.length ? g.items.map((r) => r.mc.name).join(', ') : g.empty}</small>
          </section>
        ))}
      </div>

      <details className="card details">
        <summary>Butiran lanjut</summary>
        <dl className="explain">
          <dt>Komitmen tetap · berubah</dt>
          <dd>
            <b>{formatRM(h.fixed)}</b> · <b>{formatRM(h.variable)}</b> — tetap = amaun sama setiap bulan (Rumah, Unifi); berubah = amaun lain-lain (Api, Air).
          </dd>
          <dt>Bayaran hutang</dt>
          <dd>
            <b>{formatRM(h.byClass.debt ?? 0)}</b> — ansuran pinjaman/hutang{names('debt')}.
          </dd>
          <dt>Sekali sahaja</dt>
          <dd>
            <b>{formatRM(h.byClass.oneoff ?? 0)}</b> — bayaran sekali, tidak berulang{names('oneoff')}.
          </dd>
          <dt>Dana terkumpul</dt>
          <dd>
            <b>{formatRM(h.byClass.sinking ?? 0)}</b> — duit diasingkan setiap bulan untuk bayaran besar akan datang{names('sinking')}.
          </dd>
          <dt>Pindahan dalaman</dt>
          <dd>
            <b>{formatRM(h.transfers)}</b> — duit antara Husband &amp; Wife sahaja (cth. nafkah). Tidak dikira sebagai perbelanjaan isi rumah.
          </dd>
          <dt>Perbelanjaan sebenar</dt>
          <dd>
            <b>{formatRM(fig.spend)}</b> — duit yang betul-betul sudah keluar (bayaran + transaksi), tidak termasuk simpanan.
          </dd>
          <dt>Simpanan sebenar</dt>
          <dd>
            <b>{formatRM(fig.savings)}</b> — simpanan yang sudah dibayar bulan ini.
          </dd>
          <dt>Aliran tunai bersih</dt>
          <dd>
            <b className={cashFlow < 0 ? 'danger-text' : 'ok-text'}>{formatRM(cashFlow)}</b> — pendapatan tolak perbelanjaan & simpanan sebenar{txt.income ? ` (termasuk pendapatan lain ${formatRM(txt.income)})` : ''}.
          </dd>
        </dl>
      </details>

      <div className="grid2">
        <section className="card">
          <h3>Trend 6 bulan</h3>
          <div className="chart" role="img" aria-label="Trend perbelanjaan dan simpanan">
            {trend.map((x) => (
              <div className="col" key={x.m} title={`${monthLabel(x.m)}: belanja ${formatRM(x.spend)}, simpanan ${formatRM(x.savings)}`}>
                <div className="bars">
                  <span className="b alt" style={{ height: `${(x.income / maxTrend) * 100}%` }} />
                  <span className="b" style={{ height: `${(x.spend / maxTrend) * 100}%` }} />
                  <span className="b sav" style={{ height: `${(x.savings / maxTrend) * 100}%` }} />
                </div>
                <small>{monthLabel(x.m, 'ms', true).replace(/ \d{2}(\d{2})$/, " '$1")}</small>
              </div>
            ))}
          </div>
          <div className="legend">
            <span>
              <i style={{ background: 'var(--accent)' }} />
              Pendapatan
            </span>
            <span>
              <i style={{ background: 'var(--secondary)' }} />
              Perbelanjaan
            </span>
            <span>
              <i style={{ background: 'var(--primary)' }} />
              Simpanan
            </span>
          </div>
        </section>
        <section className="card">
          <h3>Perbelanjaan ikut kategori</h3>
          {catEntries.map(([c, v]) => (
            <div className="hbar" key={c}>
              <span>{c}</span>
              <span className="track">
                <span style={{ width: `${(v / maxCat) * 100}%` }} />
              </span>
              <b className="amt">{formatRMShort(v)}</b>
            </div>
          ))}
          {!catEntries.length && <p className="empty">Tiada perbelanjaan dibayar bulan ini.</p>}
        </section>
      </div>
    </div>
  );
}

function FlowStep({ label, value, note, op, tone }: { label: string; value: number; note?: string; op?: string; tone?: 'hero' | 'error' }) {
  return (
    <div className={`flow-step ${tone ?? ''}`}>
      {op && <span className="flow-op">{op}</span>}
      <small>{label}</small>
      <b>{formatRM(value)}</b>
      {note && <span className="sub">{note}</span>}
    </div>
  );
}
