'use client';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FileJson, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { addMonths, monthLabel } from '@/lib/dates';
import { reportHTML, reportTable, summaryTable, toCSV, toXLSX } from '@/lib/export';
import { downloadText } from '@/lib/files';
import { useFinora } from '@/components/FinoraProvider';
import { Chips, PageHead } from '@/components/ui';

export default function ReportsPage() {
  const { state, month, setMonth, toast, t } = useFinora();
  const profiles = state.profiles.filter((p) => p.active).sort((a, b) => a.order - b.order);
  const [scope, setScope] = useState('all');
  const ids = scope === 'all' ? profiles.map((p) => p.id) : [scope];
  const scopeName = scope === 'all' ? 'Isi-rumah' : profiles.find((p) => p.id === scope)?.name ?? 'Profil';
  const title = `Laporan Bulanan ${monthLabel(month)} — ${scope === 'all' ? 'Isi rumah' : scopeName}`;
  const summary = useMemo(() => summaryTable(state, month, ids), [state, month, ids]);
  const detail = useMemo(() => reportTable(state, month, ids), [state, month, ids]);
  const base = `Finora-${month}-${scopeName}`;

  const printPDF = () => {
    const w = window.open('', '_blank');
    if (!w) return toast('Benarkan pop-up untuk cetak / simpan PDF.', 'error');
    w.document.open();
    w.document.write(reportHTML(state, month, ids, title));
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  };
  const json = () => {
    const mcs = state.monthly.filter((m) => m.month === month && ids.includes(m.profileId));
    const mcIds = new Set(mcs.map((m) => m.id));
    const data = {
      app: 'finora-report',
      month,
      scope: scopeName,
      generatedAt: new Date().toISOString(),
      profiles: state.profiles.filter((p) => ids.includes(p.id)),
      incomes: state.incomes.filter((i) => ids.includes(i.profileId)),
      commitments: mcs,
      payments: state.payments.filter((p) => mcIds.has(p.monthlyCommitmentId)),
      attachments: state.attachments.filter((a) => a.monthlyCommitmentId && mcIds.has(a.monthlyCommitmentId)),
    };
    downloadText(`${base}.json`, JSON.stringify(data, null, 2), 'application/json');
  };

  return (
    <div className="page">
      <PageHead title={t('reports')} sub="Abg, Syg atau gabungan isi rumah. Pindahan dalaman tidak dikira dua kali dalam laporan gabungan." />
      <div className="month-bar">
        <button type="button" className="icon-btn lg" onClick={() => setMonth(addMonths(month, -1))} aria-label="Bulan sebelum">
          <ChevronLeft size={20} />
        </button>
        <label className="month-pick">
          <span className="month-title">{monthLabel(month)}</span>
          <small>Gaji {monthLabel(addMonths(month, state.settings.salaryMonthOffset))}</small>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </label>
        <button type="button" className="icon-btn lg" onClick={() => setMonth(addMonths(month, 1))} aria-label="Bulan seterusnya">
          <ChevronRight size={20} />
        </button>
      </div>
      <Chips label="Skop laporan" value={scope} onChange={setScope} options={[{ id: 'all', label: 'Gabungan' }, ...profiles.map((p) => ({ id: p.id, label: p.name }))]} />
      <div className="head-actions">
        <button type="button" onClick={printPDF}>
          <Printer size={16} /> PDF
        </button>
        <button type="button" onClick={() => downloadText(`${base}.csv`, toCSV([...summary, [], ...detail]), 'text/csv;charset=utf-8')}>
          <FileText size={16} /> CSV
        </button>
        <button type="button" onClick={() => downloadText(`${base}.xlsx`, toXLSX([{ name: 'Ringkasan', rows: summary }, { name: 'Komitmen', rows: detail }]), '')}>
          <FileSpreadsheet size={16} /> Excel
        </button>
        <button type="button" onClick={json}>
          <FileJson size={16} /> JSON
        </button>
      </div>
      <section className="card">
        <h3>{title}</h3>
        <div className="table-wrap">
          <Table rows={summary} />
        </div>
      </section>
      <section className="card">
        <h3>Butiran komitmen</h3>
        <div className="table-wrap">
          <Table rows={detail} />
        </div>
        {detail.length <= 1 && <p className="empty">Tiada komitmen untuk bulan ini.</p>}
      </section>
    </div>
  );
}

function Table({ rows }: { rows: (string | number | null)[][] }) {
  return (
    <table>
      <thead>
        <tr>
          {rows[0].map((h, i) => (
            <th key={i} className={i > 0 && typeof rows[1]?.[i] !== 'undefined' && /RM/.test(String(h)) ? 'num' : ''}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(1).map((r, ri) => (
          <tr key={ri}>
            {r.map((c, ci) => (
              <td key={ci} className={/RM/.test(String(rows[0][ci])) ? 'num' : ''}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
