/* Finora service worker.
   Main job: receive receipts "Shared" from other apps (e.g. MAE, Gallery) via Web Share Target,
   keep them temporarily in this phone's Cache Storage, then open Finora with ?shared=1.
   Nothing is sent anywhere: files stay on the phone until you attach them to a payment. */
const SHARE_CACHE = 'finora-shared';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) e.respondWith(handleShare(e.request));
});

async function handleShare(request) {
  const scope = self.registration.scope;
  try {
    const form = await request.formData();
    const files = form.getAll('files').filter((f) => f && typeof f === 'object' && f.size > 0);
    const cache = await caches.open(SHARE_CACHE);
    for (const k of await cache.keys()) await cache.delete(k);
    let i = 0;
    for (const f of files.slice(0, 10)) {
      await cache.put(
        new URL(`shared/${i}`, scope).href,
        new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name || `resit-${i + 1}`) } }),
      );
      i++;
    }
    const text = ['title', 'text', 'url'].map((k) => form.get(k)).filter((v) => typeof v === 'string' && v.trim()).join('\n');
    if (text) await cache.put(new URL('shared/text', scope).href, new Response(text.slice(0, 2000)));
    return Response.redirect(`${scope}?shared=${i}`, 303);
  } catch (err) {
    return Response.redirect(`${scope}?shared=error`, 303);
  }
}
