'use client';
import { useState } from 'react';
import { Lock } from 'lucide-react';
import { hashPin, pinSupported, validPin, verifyPin } from '@/lib/pin';
import { useFinora } from './FinoraProvider';
import { Field } from './ui';

export function PinSettings() {
  const { state, commit, toast } = useFinora();
  const s = state.settings;
  const [cur, setCur] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const has = !!s.pinHash && !!s.pinSalt;

  const save = async (patch: Partial<typeof s>) => commit([{ type: 'settings', value: { ...s, ...patch, updatedAt: new Date().toISOString() } }]);

  const checkCurrent = async () => {
    if (!has) return true;
    if (await verifyPin(cur, s.pinHash!, s.pinSalt!)) return true;
    toast('PIN semasa salah.', 'error');
    return false;
  };

  const setNew = async () => {
    if (!validPin(pin)) return toast('PIN mesti 4–8 digit nombor.', 'error');
    if (pin !== pin2) return toast('PIN tidak sepadan.', 'error');
    setBusy(true);
    try {
      if (!(await checkCurrent())) return;
      const { hash, salt } = await hashPin(pin);
      if (await save({ pinHash: hash, pinSalt: salt })) {
        toast(has ? 'PIN ditukar' : 'Kunci PIN diaktifkan');
        setCur('');
        setPin('');
        setPin2('');
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      if (!(await checkCurrent())) return;
      if (await save({ pinHash: null, pinSalt: null })) {
        toast('Kunci PIN dibuang');
        setCur('');
      }
    } finally {
      setBusy(false);
    }
  };

  if (!pinSupported()) return <p className="muted small">Kunci PIN memerlukan sambungan selamat (HTTPS atau localhost).</p>;

  return (
    <>
      <p className="muted small">
        <Lock size={13} /> {has ? 'Kunci PIN aktif pada peranti ini.' : 'Tiada PIN. Disyorkan untuk telefon.'} PIN melindungi skrin app; ia tidak menyulitkan storan pelayar — kekalkan kunci skrin telefon.
      </p>
      <div className="form-grid">
        {has && (
          <Field label="PIN semasa">
            <input type="password" inputMode="numeric" maxLength={8} value={cur} onChange={(e) => setCur(e.target.value.replace(/\D/g, ''))} />
          </Field>
        )}
        <Field label={has ? 'PIN baharu (4–8 digit)' : 'PIN (4–8 digit)'}>
          <input type="password" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Field label="Ulang PIN">
          <input type="password" inputMode="numeric" maxLength={8} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Field label="Kunci semula selepas di latar belakang">
          <select value={s.lockAfterMin} onChange={(e) => void save({ lockAfterMin: Number(e.target.value) })}>
            {[1, 5, 15, 60].map((m) => (
              <option key={m} value={m}>
                {m} minit
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="head-actions" style={{ marginTop: 8 }}>
        <button type="button" className="primary sm" disabled={busy} onClick={setNew}>
          {has ? 'Tukar PIN' : 'Aktifkan PIN'}
        </button>
        {has && (
          <button type="button" className="sm" disabled={busy} onClick={remove}>
            Buang PIN
          </button>
        )}
      </div>
    </>
  );
}
