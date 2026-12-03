import type { ISODate, MonthKey } from './types';

export const TZ = 'Asia/Kuala_Lumpur';

const MONTHS_MS = ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT_MS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];
const SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Today's calendar date in Malaysia as YYYY-MM-DD. */
export function todayKL(): ISODate {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export const currentMonthKL = (): MonthKey => todayKL().slice(0, 7);

export function parseMonth(m: MonthKey): { y: number; mo: number } {
  const [y, mo] = m.split('-').map(Number);
  return { y, mo };
}

export function addMonths(m: MonthKey, n: number): MonthKey {
  const { y, mo } = parseMonth(m);
  const idx = y * 12 + (mo - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

export function monthDiff(a: MonthKey, b: MonthKey): number {
  const A = parseMonth(a);
  const B = parseMonth(b);
  return (B.y - A.y) * 12 + (B.mo - A.mo);
}

export function daysInMonth(m: MonthKey): number {
  const { y, mo } = parseMonth(m);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

export function monthLabel(m: MonthKey, lang: 'ms' | 'en' = 'ms', short = false): string {
  if (!/^\d{4}-\d{2}$/.test(m)) return m;
  const { y, mo } = parseMonth(m);
  const names = short ? (lang === 'en' ? SHORT_EN : SHORT_MS) : lang === 'en' ? MONTHS_EN : MONTHS_MS;
  return `${names[mo - 1]} ${y}`;
}

export const monthNameEN = (mo: number) => MONTHS_EN[mo - 1];

/** DD/MM/YYYY display format. */
export function formatDate(d: ISODate | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  if (!y || !m || !day) return d;
  return `${day}/${m}/${y}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(dt);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(dt);
  return `${date} ${time}`;
}

/** Day-number arithmetic on calendar dates (UTC based so DST never applies). */
export function dateToDays(d: ISODate): number {
  const [y, m, day] = d.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, day) / 86400000);
}

export function daysToDate(n: number): ISODate {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}

export function clampDay(m: MonthKey, day: number): ISODate {
  const d = Math.min(Math.max(1, day), daysInMonth(m));
  return `${m}-${String(d).padStart(2, '0')}`;
}

export const nowISO = () => new Date().toISOString();

/** Malay month name, e.g. 12 → "Disember". */
export const monthNameMS = (mo: number) => MONTHS_MS[mo - 1];
