'use client';
import type { DataState, ID, MonthKey } from './types';
import { STORES, allBlobKeys, getBlob } from './db';
import { buildRows, householdSummary, profileSummary } from './calc';
import { formatDate, monthLabel } from './dates';
import { senToInput } from './money';

export type Cell = string | number | null;

/* ---------------- Monthly report data ---------------- */

const CLS: Record<string, string> = { expense: 'Perbelanjaan', savings: 'Simpanan', emergency: 'Dana kecemasan', debt: 'Hutang', transfer: 'Pindahan dalaman', sinking: 'Dana terkumpul', oneoff: 'Sekali sahaja' };
const STATUS: Record<string, string> = { paid: 'Dah bayar', partial: 'Separa', unpaid: 'Belum bayar', skipped: 'Dilangkau' };

export function reportTable(state: DataState, month: MonthKey, profileIds: ID[]): Cell[][] {
  const head: Cell[] = ['Profil', 'Komitmen', 'Kategori', 'Klasifikasi', 'Bulan komitmen', 'Bulan gaji', 'Amaun dijangka (RM)', 'Dibayar (RM)', 'Baki (RM)', 'Status', 'Tarikh bayaran', 'Resit', 'Google Drive'];
  const rows: Cell[][] = [head];
  for (const r of buildRows(state, month)) {
    if (!profileIds.includes(r.mc.profileId)) continue;
    const pays = state.payments.filter((p) => p.monthlyCommitmentId === r.mc.id && !p.reversedAt);
    rows.push([
      state.profiles.find((p) => p.id === r.mc.profileId)?.name ?? '',
      r.mc.name,
      r.mc.category,
      CLS[r.mc.classification],
      r.mc.month,
      r.mc.salaryMonth,
      r.mc.expectedSen === null ? 'Belum isi' : senToInput(r.mc.expectedSen),
      senToInput(r.paid),
      senToInput(r.outstanding),
      STATUS[r.status],
      pays.map((p) => (p.paidDate ? formatDate(p.paidDate) : 'tidak direkod')).join('; '),
      r.attachmentCount ? `Ada (${r.attachmentCount})` : pays.length ? 'Tiada' : '',
      r.cloud === 'none' ? '' : r.cloud === 'synced' ? 'Di Drive' : r.cloud === 'failed' ? 'Gagal' : 'Menunggu',
    ]);
  }
  return rows;
}

export function summaryTable(state: DataState, month: MonthKey, profileIds: ID[]): Cell[][] {
  const out: Cell[][] = [['Ringkasan', 'Pendapatan (RM)', 'Komitmen diketahui (RM)', 'Dibayar (RM)', 'Baki perlu bayar (RM)', 'Baki unjuran (RM)', 'Tunai sebenar (RM)', 'Simpanan (RM)', 'Hutang (RM)', 'Amaun belum isi']];
  for (const p of state.profiles.filter((x) => profileIds.includes(x.id))) {
    const s = profileSummary(state, month, p);
    const sav = s.rows.filter((r) => r.mc.classification === 'savings' && r.status !== 'skipped').reduce((a, r) => a + (r.mc.expectedSen ?? 0), 0);
    const debt = s.rows.filter((r) => r.mc.classification === 'debt' && r.status !== 'skipped').reduce((a, r) => a + (r.mc.expectedSen ?? 0), 0);
    out.push([p.name, senToInput(s.salary), senToInput(s.totalKnown), senToInput(s.paid), senToInput(s.outstanding), senToInput(s.projectedWithTransfers), senToInput(s.actualCash + 0), senToInput(sav), senToInput(debt), s.unknownCount]);
  }
  if (profileIds.length > 1) {
    const h = householdSummary(state, month, profileIds);
    out.push(['Isi rumah (tanpa pindahan dalaman)', senToInput(h.income), senToInput(h.totalKnown), senToInput(h.paid), senToInput(h.outstanding), senToInput(h.projected), senToInput(h.actualCash), senToInput(h.byClass.savings ?? 0), senToInput(h.byClass.debt ?? 0), h.unknownCount]);
  }
  return out;
}

/* ---------------- CSV ---------------- */

export function toCSV(rows: Cell[][]): string {
  const esc = (v: Cell) => {
    let s = v === null ? '' : String(v);
    // Prevent spreadsheet formula injection.
    if (/^[=+@-]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}

/* ---------------- XLSX (minimal OOXML in an uncompressed zip) ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: { name: string; data: Uint8Array }[]): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const colName = (i: number) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

export function toXLSX(sheets: { name: string; rows: Cell[][] }[]): Blob {
  const enc = new TextEncoder();
  const sheetXml = (rows: Cell[][]) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
      .map(
        (r, ri) =>
          `<row r="${ri + 1}">${r
            .map((v, ci) => {
              const ref = `${colName(ci)}${ri + 1}`;
              const num = typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && ri > 0);
              if (v === null || v === '') return '';
              return num ? `<c r="${ref}"><v>${Number(v)}</v></c>` : `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
            })
            .join('')}</row>`,
      )
      .join('')}</sheetData></worksheet>`;
  const names = sheets.map((s, i) => xml(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Sheet${i + 1}`));
  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
        .map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`,
    },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.rows) })),
  ];
  return zip(files.map((f) => ({ name: f.name, data: enc.encode(f.data) })));
}

/* ---------------- Printable HTML report (Save as PDF via the browser) ---------------- */

export function reportHTML(state: DataState, month: MonthKey, profileIds: ID[], title: string): string {
  const table = (rows: Cell[][]) =>
    `<table><thead><tr>${rows[0].map((h) => `<th>${xml(String(h))}</th>`).join('')}</tr></thead><tbody>${rows
      .slice(1)
      .map((r) => `<tr>${r.map((c) => `<td>${xml(c === null ? '' : String(c))}</td>`).join('')}</tr>`)
      .join('')}</tbody></table>`;
  return `<!doctype html><html lang="ms"><head><meta charset="utf-8"><title>${xml(title)}</title><style>body{font-family:system-ui,sans-serif;color:#172b28;margin:24px}h1{color:#0d524a;margin:0}table{border-collapse:collapse;width:100%;font-size:11px;margin:12px 0}th,td{border:1px solid #dde6e0;padding:4px 6px;text-align:left}th{background:#f5f7f4}small{color:#61756f}@media print{body{margin:8mm}}</style></head><body><h1>finora.</h1><small>Own your finances.</small><h2>${xml(title)}</h2><p>Bulan komitmen: ${monthLabel(month)}</p>${table(summaryTable(state, month, profileIds))}${table(reportTable(state, month, profileIds))}<small>Dijana ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })} (MYT). Amaun "Belum isi" tidak dikira sebagai RM0.</small></body></html>`;
}

/* ---------------- Full JSON backup / restore ---------------- */

export interface BackupFile {
  app: 'finora';
  version: 2;
  exportedAt: string;
  data: DataState;
  blobs: Record<string, { type: string; base64: string }>;
}

async function blobToBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function buildBackup(state: DataState, includeFiles: boolean): Promise<Blob> {
  const blobs: BackupFile['blobs'] = {};
  if (includeFiles) {
    for (const k of await allBlobKeys()) {
      const b = await getBlob(k);
      if (b) blobs[k] = { type: b.type, base64: await blobToBase64(b) };
    }
  }
  const file: BackupFile = { app: 'finora', version: 2, exportedAt: new Date().toISOString(), data: state, blobs };
  return new Blob([JSON.stringify(file)], { type: 'application/json' });
}

export function parseBackup(text: string): { data: DataState; blobs: Map<string, Blob> } {
  const f = JSON.parse(text) as Partial<BackupFile> & { entries?: unknown };
  if (f.app !== 'finora' || f.version !== 2 || !f.data) {
    if (Array.isArray(f.entries)) throw new Error('Ini fail backup Finora V1. Pemindahan V1 berlaku automatik dari storan pelayar; fail V1 tidak boleh dipulihkan di sini.');
    throw new Error('Bukan fail backup Finora V2 yang sah.');
  }
  for (const s of STORES) if (!Array.isArray((f.data as unknown as Record<string, unknown>)[s])) throw new Error(`Backup rosak: jadual ${s} tiada.`);
  if (!f.data.settings) throw new Error('Backup rosak: tetapan tiada.');
  const blobs = new Map<string, Blob>();
  for (const [k, v] of Object.entries(f.blobs ?? {})) {
    const bin = atob(v.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    blobs.set(k, new Blob([bytes], { type: v.type }));
  }
  return { data: { ...f.data, tombstones: f.data.tombstones ?? [], meta: f.data.meta ?? {} }, blobs };
}
