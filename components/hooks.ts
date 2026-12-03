'use client';
import { useEffect, useState } from 'react';

/** Read a query-string flag once on mount and strip it from the URL (avoids useSearchParams/Suspense). */
export function useQueryFlag(name: string): [string | null, () => void] {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const val = q.get(name);
    if (val !== null) {
      setV(val);
      q.delete(name);
      const rest = q.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
  }, [name]);
  return [v, () => setV(null)];
}
