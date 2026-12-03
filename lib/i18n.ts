import type { Language } from './types';

const dict = {
  commitments: ['Komitmen Bulanan', 'Monthly Commitments'],
  dashboard: ['Dashboard', 'Dashboard'],
  transactions: ['Transaksi', 'Transactions'],
  manage: ['Urus Komitmen', 'Manage Commitments'],
  profiles: ['Profil Isi Rumah', 'Household Profiles'],
  budget: ['Bajet', 'Budget'],
  savings: ['Matlamat Simpanan', 'Savings Goals'],
  documents: ['Peti Dokumen', 'Document Vault'],
  statements: ['Penyata Bank', 'Bank Statements'],
  reports: ['Laporan', 'Reports'],
  sync: ['Google Sync', 'Google Sync'],
  settings: ['Tetapan', 'Settings'],
  home: ['Utama', 'Home'],
  add: ['Tambah', 'Add'],
  docsShort: ['Dokumen', 'Documents'],
  more: ['Lagi', 'More'],
  all: ['Semua', 'All'],
  unpaid: ['Belum bayar', 'Unpaid'],
  paid: ['Dah bayar', 'Paid'],
  partial: ['Separa', 'Partial'],
  skipped: ['Dilangkau', 'Skipped'],
  unknown: ['Belum isi', 'Not set'],
  noReceipt: ['Tiada resit', 'No receipt'],
  gmailUnsynced: ['Gmail belum sync', 'Gmail not synced'],
  save: ['Simpan', 'Save'],
  cancel: ['Batal', 'Cancel'],
  delete: ['Padam', 'Delete'],
  edit: ['Edit', 'Edit'],
  salary: ['Gaji', 'Salary'],
  totalCommitments: ['Jumlah komitmen', 'Total commitments'],
  totalPaid: ['Dah bayar', 'Paid'],
  outstanding: ['Baki perlu bayar', 'Outstanding'],
  projected: ['Baki unjuran', 'Projected balance'],
  actualCash: ['Tunai sebenar', 'Actual cash'],
  unknownAmounts: ['Amaun belum isi', 'Unknown amounts'],
  completion: ['Selesai', 'Completed'],
  salaryMonth: ['Bulan gaji', 'Salary month'],
} as const;

export type I18nKey = keyof typeof dict;

export function translate(lang: Language, key: I18nKey): string {
  return dict[key][lang === 'en' ? 1 : 0];
}
