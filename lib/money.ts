import type { Sen } from './types';

/** Parse a user-entered RM string into integer sen without floating-point error. Returns null when empty/invalid. */
export function parseRM(input: string | number | null | undefined): Sen | null {
  if (input === null || input === undefined) return null;
  const s = String(input).trim().replace(/^RM\s*/i, '').replace(/,/g, '');
  if (s === '') return null;
  const m = /^(-)?(\d+)(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const whole = Number(m[2]);
  const frac = Number((m[3] || '').padEnd(2, '0') || '0');
  const sen = whole * 100 + frac;
  if (!Number.isSafeInteger(sen)) return null;
  return m[1] ? -sen : sen;
}

/** Convert whole ringgit (seed data) to sen. */
export const rmToSen = (rm: number): Sen => Math.round(rm * 100);

const fmt = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Format sen as "RM1,600.00". Unknown amounts are NOT formatted as zero. */
export function formatRM(sen: Sen | null | undefined, unknownLabel = 'Belum isi'): string {
  if (sen === null || sen === undefined) return unknownLabel;
  const neg = sen < 0;
  const body = fmt.format(Math.abs(sen) / 100);
  return `${neg ? '-' : ''}RM${body}`;
}

/** Compact format for small cards: RM1.6k etc. Never used for unknown amounts. */
export function formatRMShort(sen: Sen): string {
  const rm = sen / 100;
  if (Math.abs(rm) >= 10000) return `RM${(rm / 1000).toFixed(1)}k`;
  return formatRM(sen);
}

/** Plain decimal string for inputs / CSV (e.g. "1600.00"). */
export function senToInput(sen: Sen | null | undefined): string {
  if (sen === null || sen === undefined) return '';
  const neg = sen < 0;
  const a = Math.abs(sen);
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

export const sumSen = (values: (Sen | null | undefined)[]): Sen =>
  values.reduce<number>((s, v) => s + (typeof v === 'number' ? v : 0), 0);
