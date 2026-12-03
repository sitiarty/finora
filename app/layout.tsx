import './style.css';
import type { Metadata, Viewport } from 'next';
import { FinoraProvider } from '@/components/FinoraProvider';
import { AppShell } from '@/components/AppShell';
import { BASE_PATH } from '@/lib/base';

export const metadata: Metadata = {
  title: 'Finora — Own your finances.',
  description: 'Pengurusan kewangan peribadi dan isi rumah',
  manifest: `${BASE_PATH}/manifest.json`,
  icons: { icon: `${BASE_PATH}/icon.svg`, apple: `${BASE_PATH}/icon-192.png` },
  appleWebApp: { capable: true, title: 'Finora', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#0D524A' },
    { media: '(prefers-color-scheme: dark)', color: '#2B3130' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ms" suppressHydrationWarning>
      <body>
        <FinoraProvider>
          <AppShell>{children}</AppShell>
        </FinoraProvider>
      </body>
    </html>
  );
}
