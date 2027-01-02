// first.js: the first thing the page /elinor/ runs, and it needs no other file: it says at once what is happening, opens "How it works", and only then loads the page's own script (page.mjs)
// WHY BY ITSELF (the owner met a page with two dead buttons, 2027-01-02): in a browser that holds an older Foldbase, Foldbase's service worker answers for the files the two share (../native), from the older version. The page's script then
// does not fit together and is never run, and a script that is not run can say nothing. So this page's own worker (sw.js) is in charge before a shared file is asked for; and where something still does not load, it is said here
// THE WORKERS SHARE MEMORY where the page is served with two headers, and a plain web host sends none: sw.js sets them, from the second time the page is read. So on a first visit it is read twice, before anything is shown to do. Where
// that does not take (a hard reload, a browser without it) Elinor runs all the same, slower
(() => {
  const $ = (i) => document.getElementById(i), now = (t) => { $('now').textContent = t; }, ISO = 'elinor-shared', once = { get: () => { try { return sessionStorage.getItem(ISO); } catch { return 'no'; } }, set: (v) => { try { v ? sessionStorage.setItem(ISO, v) : sessionStorage.removeItem(ISO); } catch { /* kept nowhere */ } } };
  let slow = 0; const opened = globalThis.elinorLoaded = () => clearTimeout(slow), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const failed = (e) => { opened(); console.error(e); now(navigator.onLine === false ? 'This page did not load: there is no network.' : `This page did not load: ${String(e?.message ?? e).split('\n')[0].slice(0, 140)}`); const b = $('go'); b.textContent = 'Try again'; b.hidden = false; b.onclick = async () => { b.disabled = true; now('Loading…'); once.set(null); await Promise.race([globalThis.caches?.delete('elinor-page'), sleep(2000)]).catch(() => {}); location.reload(); }; };
  $('about').onclick = () => import('./about.mjs').then((m) => m.about()).catch(failed);
  now('Loading…'); slow = setTimeout(() => now('Loading. The network is slow.'), 6000);
  (async () => {
    if (globalThis.crossOriginIsolated) once.set(null);
    else if (navigator.serviceWorker && !once.get()) {
      once.set('tried');
      try { const reg = await Promise.race([navigator.serviceWorker.register('sw.js', { scope: './' }), sleep(8000)]), sw = reg && (reg.installing || reg.waiting || reg.active); if (sw) { if (sw.state !== 'activated') await Promise.race([new Promise((ok) => sw.addEventListener('statechange', () => sw.state === 'activated' && ok())), sleep(5000)]); location.reload(); return; } } catch (e) { console.error(e); }
    }
    await import('./page.mjs');
  })().catch(failed);
})();
