'use client';
import { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { resetAll } from '@/lib/db';
import { verifyPin } from '@/lib/pin';
import { useFinora } from './FinoraProvider';
import { confirmDialog } from './ui';

/**
 * Lock screen shown on open and after the app was in the background for `lockAfterMin` minutes.
 * Note: the PIN protects the screen; it does not encrypt the browser storage.
 */
export function PinLock() {
  const { state, reload, toast } = useFinora();
  const { pinHash, pinSalt, lockAfterMin } = state.settings;
  const [locked, setLocked] = useState(!!pinHash);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const hiddenAt = useRef<number | null>(null);

  useEffect(() => {
    if (!pinHash) {
      setLocked(false);
      return;
    }
    const onVis = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now();
      else if (hiddenAt.current && Date.now() - hiddenAt.current > lockAfterMin * 60_000) setLocked(true);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [pinHash, lockAfterMin]);

  if (!locked || !pinHash || !pinSalt) return null;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || pin.length < 4) return;
    setBusy(true);
    const ok = await verifyPin(pin, pinHash, pinSalt);
    setBusy(false);
    if (ok) {
      setLocked(false);
      setPin('');
      setTries(0);
      return;
    }
    setTries((t) => t + 1);
    setPin('');
    toast('PIN salah', 'error');
  };

  const forgot = async () => {
    const ok = await confirmDialog({
      title: 'Lupa PIN?',
      message: 'PIN tidak boleh dipulihkan. Anda boleh padam SEMUA data Finora dalam peranti ini, kemudian log masuk Google untuk muat semula data dari Drive (jika segerak Drive aktif) atau pulihkan dari fail backup.',
      confirmLabel: 'Padam data peranti ini',
      danger: true,
      requireText: 'RESET',
    });
    if (!ok) return;
    await resetAll(false);
    await reload();
    setLocked(false);
  };

  return (
    <div className="lock">
      <form className="lock-box" onSubmit={submit}>
        <span className="brand">
          finora<b>.</b>
        </span>
        <Lock size={22} aria-hidden />
        <label htmlFor="pin">Masukkan PIN</label>
        <input
          id="pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          autoFocus
          disabled={busy || tries >= 10}
        />
        <button type="submit" className="primary" disabled={busy || pin.length < 4 || tries >= 10}>
          {busy ? 'Menyemak…' : 'Buka'}
        </button>
        {tries >= 10 && <p className="alert small">Terlalu banyak cubaan. Muat semula halaman untuk cuba lagi.</p>}
        <button type="button" className="link" onClick={forgot}>
          Lupa PIN?
        </button>
      </form>
    </div>
  );
}
