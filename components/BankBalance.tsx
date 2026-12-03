'use client';
import { useState } from 'react';
import { Landmark, Pencil } from 'lucide-react';
import type { ID, MonthKey } from '@/lib/types';
import { formatRM, parseRM, senToInput } from '@/lib/money';
import { formatDate, todayKL } from '@/lib/dates';
import { HouseholdSummary, transactionTotals } from '@/lib/calc';
import { useFinora } from './FinoraProvider';

/** Joint-account balance, kept in shared meta so it syncs phone ⇄ PC (newest wins). */
export const BANK_KEY = 'bank:joint';
interface BankBalance {
  amountSen: number;
  date: string;
  updatedAt: string;
}

function readBank(meta: Record<string, string>): BankBalance | null {
  try {
    const v = meta[BANK_KEY];
    if (!v) return null;
    const b = JSON.parse(v) as BankBalance;
    return Number.isInteger(b.amountSen) && typeof b.date === 'string' ? b : null;
  } catch {
    return null;
  }
}

export function BankBalanceCard({ month, summary, profileIds }: { month: MonthKey; summary: HouseholdSummary; profileIds: ID[] }) {
  const { state, commit, toast } = useFinora();
  const bank = readBank(state.meta);
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayKL());

  const open = () => {
    setAmount(bank ? senToInput(bank.amountSen) : '');
    setDate(todayKL());
    setEditing(true);
  };
  const save = async () => {
    const sen = parseRM(amount);
    if (sen === null) return toast('Masukkan baki bank, cth. 3722.28', 'error');
    const value: BankBalance = { amountSen: sen, date, updatedAt: new Date().toISOString() };
    if (await commit([{ type: 'meta', key: BANK_KEY, value: JSON.stringify(value) }])) {
      setEditing(false);
      toast('Baki akaun bersama disimpan');
    }
  };

  if (editing || !bank) {
    return (
      <section className="card bank-card">
        <div className="bank-head">
          <Landmark size={18} />
          <b>Baki akaun bersama</b>
        </div>
        {!editing ? (
          <div className="bank-empty">
            <small className="muted">Isi baki bank semasa untuk tahu berapa yang betul-betul boleh dibelanja selepas komitmen yang belum dibayar.</small>
            <button type="button" className="sm primary" onClick={open}>
              Isi baki bank
            </button>
          </div>
        ) : (
          <div className="inline-form bank-form">
            <label>
              <small>Baki (RM)</small>
              <input inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="cth. 3722.28" onKeyDown={(e) => e.key === 'Enter' && void save()} />
            </label>
            <label>
              <small>Tarikh</small>
              <input type="date" value={date} max={todayKL()} onChange={(e) => setDate(e.target.value)} />
            </label>
            <div className="row-actions">
              <button type="button" className="sm" onClick={() => setEditing(false)}>
                Batal
              </button>
              <button type="button" className="sm primary" onClick={() => void save()}>
                Simpan
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  const spendable = bank.amountSen - summary.outstanding;
  // What Finora expects to be left: salary − commitments paid + other income − daily spending − ad-hoc savings.
  const tx = transactionTotals(state, month, profileIds);
  const expected = summary.actualCash + tx.income - tx.expense - tx.savings;
  const diff = bank.amountSen - expected;

  return (
    <section className="card bank-card">
      <div className="bank-head">
        <Landmark size={18} />
        <b>Baki akaun bersama</b>
        <small className="muted">pada {formatDate(bank.date)}</small>
        <button type="button" className="icon-btn" onClick={open} aria-label="Kemas kini baki bank">
          <Pencil size={15} />
        </button>
      </div>
      <div className="bank-calc">
        <span>Baki bank</span>
        <b>{formatRM(bank.amountSen)}</b>
        <span>− Komitmen belum bayar</span>
        <b>{formatRM(summary.outstanding)}</b>
        <span className="total">Boleh dibelanja</span>
        <b className={`total ${spendable < 0 ? 'neg' : 'ok-text'}`}>{formatRM(spendable)}</b>
      </div>
      {summary.unknownCount > 0 && (
        <small className="warn-line">{summary.unknownCount} komitmen belum ada amaun (cth. Api) — belum ditolak.</small>
      )}
      <details className="bank-check">
        <summary>Semak dengan kiraan Finora</summary>
        <div className="bank-calc">
          <span>Gaji − komitmen dibayar</span>
          <b>{formatRM(summary.actualCash)}</b>
          {tx.income > 0 && (
            <>
              <span>+ Pendapatan lain</span>
              <b>{formatRM(tx.income)}</b>
            </>
          )}
          <span>− Belanja harian direkod</span>
          <b>{formatRM(tx.expense)}</b>
          {tx.savings > 0 && (
            <>
              <span>− Simpanan (transaksi)</span>
              <b>{formatRM(tx.savings)}</b>
            </>
          )}
          <span className="total">Kiraan Finora</span>
          <b className="total">{formatRM(expected)}</b>
          <span>Perbezaan dengan bank</span>
          <b className={diff < 0 ? 'neg' : ''}>
            {diff > 0 ? '+' : ''}
            {formatRM(diff)}
          </b>
        </div>
        <small className="muted">
          {Math.abs(diff) < 100
            ? 'Hampir sama — rekod anda lengkap.'
            : diff < 0
              ? `Bank kurang ${formatRM(-diff)} daripada kiraan: mungkin ada belanja yang belum direkod di Transaksi, atau komitmen yang dibayar lebih daripada amaun.`
              : `Bank lebih ${formatRM(diff)} daripada kiraan: mungkin baki bulan lepas, pendapatan lain yang belum direkod, atau komitmen yang ditanda "Dah bayar" tetapi belum keluar dari akaun ini.`}{' '}
          Anggaran ini menganggap kedua-dua gaji masuk ke akaun bersama.
        </small>
      </details>
    </section>
  );
}
