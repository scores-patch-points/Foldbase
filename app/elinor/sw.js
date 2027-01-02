// sw.js (scope elinor/): two things a plain web host does not do. It sets the two headers that let this page's workers share memory (native/node/sys.mjs: a look at the disk then costs next to nothing), and it keeps the page's own
// files, so Elinor opens with no network once she is here. Nothing is sent and nothing is asked of anybody else.
addEventListener('install', () => skipWaiting()); addEventListener('activate', (e) => e.waitUntil(clients.claim()));
const own = (r) => { const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/elinor-files/')) return;
  e.respondWith((async () => { const c = await caches.open('elinor-page'); try { const got = await fetch(r); if (got.ok) await c.put(r, got.clone()); return got.status === 200 ? own(got) : got; } catch (err) { const kept = await c.match(r); if (kept) return own(kept); throw err; } })());
});
