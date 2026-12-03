'use client';
/**
 * Google Drive storage — same approach as the rekodperibadi app:
 * Google Identity Services token popup in the browser, Client ID only (no client secret, no server),
 * scope `drive.file` (Finora can only see files it created itself). Files are private; no sharing links are created.
 */

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MULTIPART_MAX = 5 * 1024 * 1024;
const TOKEN_KEY = 'finora.drive.token';
export const ROOT_FOLDER = 'Finora';

export class NeedLogin extends Error {}

/* ---------------- Google Identity Services (token model) ---------------- */

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  callback: (r: TokenResponse) => void;
  error_callback?: (e: { type?: string; message?: string }) => void;
  requestAccessToken: (o?: { prompt?: string; hint?: string }) => void;
}
interface GoogleOAuth {
  initTokenClient: (c: { client_id: string; scope: string; callback: (r: TokenResponse) => void }) => TokenClient;
  hasGrantedAllScopes: (r: TokenResponse, ...scopes: string[]) => boolean;
  revoke: (token: string, done?: () => void) => void;
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth } };
  }
}

let accessToken: string | null = null;
let tokenExp = 0;
let tokenClient: TokenClient | null = null;
let tokenClientId: string | null = null;
let gisPromise: Promise<void> | null = null;

export function clientIdFromEnv(): string | null {
  return process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || null;
}

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisPromise = null;
      reject(new Error('Tidak dapat memuatkan Google Sign-In. Semak sambungan internet.'));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

/** Pre-load the GIS script so the popup can open synchronously from a click. */
export async function prepareGoogle(clientId: string): Promise<void> {
  await loadGis();
  if (!tokenClient || tokenClientId !== clientId) {
    tokenClient = window.google!.accounts!.oauth2!.initTokenClient({ client_id: clientId, scope: DRIVE_SCOPE, callback: () => {} });
    tokenClientId = clientId;
  }
}

export function loadSavedToken(): boolean {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null') as { token: string; exp: number } | null;
    if (t && t.exp > Date.now() + 60_000) {
      accessToken = t.token;
      tokenExp = t.exp;
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export const isSignedIn = () => !!accessToken && tokenExp > Date.now() + 60_000;
export const tokenExpiry = () => tokenExp;

/** Must be called directly from a button click (Google opens a popup). */
export function login(clientId: string, prompt = ''): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = () => {
      const tc = tokenClient!;
      tc.callback = (r) => {
        if (r.error || !r.access_token) return reject(new Error(r.error_description || r.error || 'Log masuk gagal.'));
        if (!window.google!.accounts!.oauth2!.hasGrantedAllScopes(r, DRIVE_SCOPE)) return reject(new Error('Sila tandakan kebenaran akses Google Drive semasa log masuk.'));
        accessToken = r.access_token;
        tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000;
        try {
          sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: accessToken, exp: tokenExp }));
        } catch {
          /* ignore */
        }
        resolve();
      };
      tc.error_callback = (e) => reject(new Error(e?.type === 'popup_closed' ? 'Tetingkap log masuk ditutup.' : e?.message || 'Log masuk gagal.'));
      tc.requestAccessToken({ prompt });
    };
    if (tokenClient && tokenClientId === clientId) start();
    else prepareGoogle(clientId).then(start, reject);
  });
}

export function logout() {
  if (accessToken) window.google?.accounts?.oauth2?.revoke(accessToken, () => {});
  accessToken = null;
  tokenExp = 0;
  folderCache.clear();
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------- Drive API ---------------- */

function token(): string {
  if (isSignedIn()) return accessToken!;
  throw new NeedLogin('Sesi Google tamat. Tekan "Log masuk Google".');
}

async function drive(url: string, opts: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token()}`, ...((opts.headers as Record<string, string>) ?? {}) } });
  if (res.status === 401) {
    accessToken = null;
    throw new NeedLogin('Sesi Google tamat. Tekan "Log masuk Google".');
  }
  return res;
}

async function driveOk<T>(url: string, opts?: RequestInit): Promise<T> {
  const res = await drive(url, opts);
  if (!res.ok) {
    let detail = '';
    try {
      detail = ((await res.json()) as { error?: { message?: string } }).error?.message || '';
    } catch {
      /* ignore */
    }
    throw new Error(`Drive ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

const q = (s: string) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

async function findOne(query: string): Promise<{ id: string; webViewLink?: string } | null> {
  const r = await driveOk<{ files: { id: string; webViewLink?: string }[] }>(`${DRIVE}/files?q=${encodeURIComponent(query)}&fields=files(id,webViewLink)&orderBy=createdTime&pageSize=1&spaces=drive`);
  return r.files[0] ?? null;
}

const folderCache = new Map<string, string>();

export async function ensureFolder(path: string): Promise<string> {
  if (folderCache.has(path)) return folderCache.get(path)!;
  let parent = 'root';
  let sofar = '';
  for (const part of path.split('/')) {
    sofar = sofar ? `${sofar}/${part}` : part;
    if (folderCache.has(sofar)) {
      parent = folderCache.get(sofar)!;
      continue;
    }
    const f =
      (await findOne(`name=${q(part)} and ${q(parent)} in parents and trashed=false and mimeType=${q(FOLDER_MIME)}`)) ??
      (await driveOk<{ id: string }>(`${DRIVE}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: part, mimeType: FOLDER_MIME, parents: [parent] }),
      }));
    folderCache.set(sofar, f.id);
    parent = f.id;
  }
  return parent;
}

function multipartBody(meta: object, blob: Blob) {
  const b = 'finora' + Math.random().toString(36).slice(2);
  return {
    type: `multipart/related; boundary=${b}`,
    body: new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob, `\r\n--${b}--`]),
  };
}

/**
 * Upload one file. Idempotent: the Finora attachment ID is stored in appProperties, and an existing
 * file with that ID is reused, so a retry after a network failure never creates a duplicate.
 */
export async function uploadFile(finoraId: string, blob: Blob, folderPath: string, name: string): Promise<{ id: string; webViewLink?: string }> {
  const existing = await findOne(`appProperties has { key='finoraId' and value=${q(finoraId)} } and trashed=false`);
  if (existing) return existing;
  const parent = await ensureFolder(folderPath);
  const meta = { name, parents: [parent], appProperties: { finoraId } };
  const fields = 'fields=id,webViewLink';
  if (blob.size <= MULTIPART_MAX) {
    const m = multipartBody(meta, blob);
    return driveOk(`${UPLOAD}/files?uploadType=multipart&${fields}`, { method: 'POST', headers: { 'Content-Type': m.type }, body: m.body });
  }
  const init = await drive(`${UPLOAD}/files?uploadType=resumable&${fields}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type || 'application/octet-stream' },
    body: JSON.stringify(meta),
  });
  const loc = init.headers.get('Location');
  if (!init.ok || !loc) throw new Error(`Gagal mula upload (${init.status})`);
  const res = await fetch(loc, { method: 'PUT', body: blob });
  if (!res.ok) throw new Error(`Upload terputus (${res.status})`);
  return res.json();
}

/** Download an original file from Drive (used when the file is not on this device). */
export async function downloadFile(fileId: string): Promise<Blob> {
  const res = await drive(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`);
  if (!res.ok) throw new Error(`Drive ${res.status}`);
  return res.blob();
}

export async function accountEmail(): Promise<string | null> {
  try {
    const r = await driveOk<{ user?: { emailAddress?: string } }>(`${DRIVE}/about?fields=user(emailAddress)`);
    return r.user?.emailAddress ?? null;
  } catch {
    return null;
  }
}

export const driveFileLink = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;

/**
 * Move an existing Finora file into another folder and/or rename it (no re-upload).
 * Returns 'missing' when the file no longer exists in Drive (e.g. deleted by the user).
 */
export async function moveFile(fileId: string, folderPath: string, name: string): Promise<'moved' | 'unchanged' | 'missing'> {
  const res = await drive(`${DRIVE}/files/${encodeURIComponent(fileId)}?fields=parents,name,trashed`);
  if (res.status === 404) return 'missing';
  if (!res.ok) throw new Error(`Drive ${res.status}`);
  const cur = (await res.json()) as { parents?: string[]; name: string; trashed?: boolean };
  if (cur.trashed) return 'missing';
  const parent = await ensureFolder(folderPath);
  const parents = cur.parents ?? [];
  const params = new URLSearchParams({ fields: 'id' });
  if (!parents.includes(parent)) params.set('addParents', parent);
  const remove = parents.filter((p) => p !== parent);
  if (remove.length) params.set('removeParents', remove.join(','));
  if (cur.name === name && !params.has('addParents') && !remove.length) return 'unchanged';
  await driveOk(`${DRIVE}/files/${encodeURIComponent(fileId)}?${params}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
  return 'moved';
}

/* ---------------- Data file (phone ⇄ PC sync), like rekodperibadi's rekod.json ---------------- */
export const DATA_NAME = 'finora-data.json';

export async function findDataFile(): Promise<{ id: string } | null> {
  const byProp = await findOne(`appProperties has { key='finoraData' and value='v1' } and trashed=false`);
  if (byProp) return byProp;
  const root = await ensureFolder(ROOT_FOLDER);
  return findOne(`name=${q(DATA_NAME)} and ${q(root)} in parents and trashed=false`);
}

export async function driveJson<T>(fileId: string): Promise<T> {
  return driveOk<T>(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media&_=${Date.now()}`);
}

export async function writeDataFile(fileId: string | null, json: string): Promise<string> {
  const content = new Blob([json], { type: 'application/json' });
  if (fileId) {
    const r = await driveOk<{ id: string }>(`${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: content });
    return r.id;
  }
  const m = multipartBody({ name: DATA_NAME, mimeType: 'application/json', parents: [await ensureFolder(ROOT_FOLDER)], appProperties: { finoraData: 'v1' } }, content);
  const r = await driveOk<{ id: string }>(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': m.type }, body: m.body });
  return r.id;
}
