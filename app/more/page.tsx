'use client';
import Link from 'next/link';
import { useFinora } from '@/components/FinoraProvider';
import { NAV } from '@/components/AppShell';
import { PageHead } from '@/components/ui';

export default function MorePage() {
  const { t } = useFinora();
  return (
    <div className="page">
      <PageHead title={t('more')} />
      <div className="action-grid">
        {NAV.map(({ href, key, icon: Icon }) => (
          <Link key={href} href={href} className="btn more-link">
            <Icon size={20} /> {t(key)}
          </Link>
        ))}
      </div>
    </div>
  );
}
