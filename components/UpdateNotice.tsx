'use client';
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { withBase } from '@/lib/base';

/** Id of the build this page was loaded from (set by scripts/build-pages.mjs; empty in local dev). */
const CURRENT = process.env.NEXT_PUBLIC_BUILD_ID ?? '';
const CHECK_EVERY_MS = 30 * 60 * 1000;

/**
 * Checks version.json (never cached) when the app opens, when it comes back to the foreground and every 30 minutes.
 * When a newer version is live, shows a bar with a one-tap reload. Data is in IndexedDB, so reloading loses nothing.
 */
export function UpdateNotice() {
  const [latest, setLatest] = useState<string | null>(null);

  useEffect(() => {
    if (!CURRENT) return;
    // Drop the cache-busting ?v= left by the previous reload.
    const q = new URLSearchParams(window.location.search);
    if (q.has('v')) {
      q.delete('v');
      window.history.replaceState(null, '', window.location.pathname + (q.toString() ? `?${q}` : '') + window.location.hash);
    }
    let last = 0;
    const check = async () => {
      if (Date.now() - last < 60_000 || !navigator.onLine) return;
      last = Date.now();
      try {
        const r = await fetch(withBase(`/version.json?t=${Date.now()}`), { cache: 'no-store' });
        if (!r.ok) return;
        const { id } = (await r.json()) as { id?: string };
        if (id && id !== CURRENT) setLatest(id);
      } catch {
        /* offline or blocked: try again later */
      }
    };
    void check();
    const onVis = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onVis);
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(timer);
    };
  }, []);

  if (!latest) return null;
  const reload = () => {
    // A new query string makes the browser fetch the new page instead of a cached copy.
    window.location.replace(`${window.location.pathname}?v=${encodeURIComponent(latest)}`);
  };
  return (
    <div className="update-bar" role="status">
      <span>Versi baharu Finora tersedia.</span>
      <button type="button" className="primary sm" onClick={reload}>
        <RefreshCw size={14} /> Muat semula
      </button>
    </div>
  );
}
