'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ChartColumn,
  Ellipsis,
  FileText,
  FolderLock,
  House,
  Landmark,
  LayoutDashboard,
  ListChecks,
  PiggyBank,
  Plus,
  RefreshCw,
  Settings,
  Users,
  Wallet,
} from 'lucide-react';
import { useFinora } from './FinoraProvider';
import { ConfirmHost, Sheet } from './ui';
import { PinLock } from './PinLock';
import { UpdateNotice } from './UpdateNotice';
import type { I18nKey } from '@/lib/i18n';

export const NAV: { href: string; key: I18nKey; icon: typeof House }[] = [
  { href: '/', key: 'commitments', icon: ListChecks },
  { href: '/dashboard', key: 'dashboard', icon: LayoutDashboard },
  { href: '/transactions', key: 'transactions', icon: ArrowLeftRight },
  { href: '/manage', key: 'manage', icon: Settings },
  { href: '/profiles', key: 'profiles', icon: Users },
  { href: '/budget', key: 'budget', icon: Wallet },
  { href: '/savings', key: 'savings', icon: PiggyBank },
  { href: '/documents', key: 'documents', icon: FolderLock },
  { href: '/statements', key: 'statements', icon: Landmark },
  { href: '/reports', key: 'reports', icon: ChartColumn },
  { href: '/sync', key: 'sync', icon: RefreshCw },
  { href: '/settings', key: 'settings', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { t, state, google } = useFinora();
  const path = usePathname();
  const router = useRouter();
  const [addOpen, setAddOpen] = useState(false);
  const pending = state.syncJobs.filter((j) => j.target === 'drive' && ['pending', 'failed'].includes(j.status)).length;

  // Honour the "default landing page" setting once per browser session.
  useEffect(() => {
    const target = state.settings.defaultLanding;
    if (path === '/' && target && target !== '/' && !sessionStorage.getItem('finora:landed')) {
      sessionStorage.setItem('finora:landed', '1');
      router.replace(target);
    } else sessionStorage.setItem('finora:landed', '1');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isActive = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));
  const go = (href: string) => {
    setAddOpen(false);
    router.push(href);
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/" className="brand">
          finora<b>.</b>
        </Link>
        <small className="tagline">Own your finances.</small>
        <nav>
          {NAV.map(({ href, key, icon: Icon }) => (
            <Link key={href} href={href} className={isActive(href) ? 'nav active' : 'nav'}>
              <Icon size={17} aria-hidden />
              <span>{t(key)}</span>
              {href === '/sync' && pending > 0 && <em className="badge">{pending}</em>}
            </Link>
          ))}
        </nav>
        <div className="side-foot">
          <span className={google.signedIn ? 'dot ok' : 'dot'} />
          {google.signedIn ? `Drive: ${google.email ?? 'disambung'}` : google.configured ? 'Google Drive: belum log masuk' : 'Google Drive belum disediakan'}
        </div>
      </aside>

      <main className="main">{children}</main>

      <nav className="bottom-nav" aria-label="Navigasi utama">
        <Link href="/" className={isActive('/') ? 'active' : ''}>
          <House size={21} aria-hidden />
          <span>{t('home')}</span>
        </Link>
        <Link href="/transactions" className={isActive('/transactions') ? 'active' : ''}>
          <ArrowLeftRight size={21} aria-hidden />
          <span>{t('transactions')}</span>
        </Link>
        <button type="button" className="fab" onClick={() => setAddOpen(true)} aria-label={t('add')}>
          <Plus size={26} aria-hidden />
        </button>
        <Link href="/documents" className={isActive('/documents') ? 'active' : ''}>
          <FileText size={21} aria-hidden />
          <span>{t('docsShort')}</span>
        </Link>
        <Link href="/more" className={isActive('/more') || (!['/', '/transactions', '/documents'].some((h) => isActive(h)) && path !== '/') ? 'active' : ''}>
          <Ellipsis size={21} aria-hidden />
          <span>{t('more')}</span>
          {pending > 0 && <em className="badge">{pending}</em>}
        </Link>
      </nav>

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title={t('add')}>
        <div className="action-grid">
          <button type="button" onClick={() => go('/?add=commitment')}>
            <ListChecks size={20} /> Komitmen bulan ini
          </button>
          <button type="button" onClick={() => go('/manage?new=1')}>
            <Settings size={20} /> Komitmen berulang
          </button>
          <button type="button" onClick={() => go('/transactions?new=1')}>
            <ArrowLeftRight size={20} /> Transaksi
          </button>
          <button type="button" onClick={() => go('/documents?new=1')}>
            <FolderLock size={20} /> Dokumen
          </button>
          <button type="button" onClick={() => go('/statements?new=1')}>
            <Landmark size={20} /> Penyata bank
          </button>
          <button type="button" onClick={() => go('/profiles?income=1')}>
            <Users size={20} /> Rekod gaji
          </button>
        </div>
      </Sheet>
      <UpdateNotice />
      <PinLock />
      <ConfirmHost />
    </div>
  );
}
