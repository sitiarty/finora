'use client';
/** App PIN: PBKDF2-SHA256 (150k iterations) with a random salt. The PIN itself is never stored. */
const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

export const pinSupported = () => !!globalThis.crypto?.subtle;

export async function hashPin(pin: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g)!.map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 150_000 }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}

export async function verifyPin(pin: string, hash: string, salt: string): Promise<boolean> {
  const r = await hashPin(pin, salt);
  // constant-time-ish comparison
  let diff = r.hash.length ^ hash.length;
  for (let i = 0; i < Math.min(r.hash.length, hash.length); i++) diff |= r.hash.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

export const validPin = (pin: string) => /^\d{4,8}$/.test(pin);
