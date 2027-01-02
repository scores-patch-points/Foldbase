// elinor-here.mjs: AI Chat's reader is a computer's Elinor when there is one (vendor/chat/reader-client.mjs); else hers on this device (native/). When neither is there yet, one button under the chat says how
// much there is to fetch from the download place beside the app (elinor-files/, or window.ELINOR_PLACE); nothing is fetched until it is pressed. Once pressed, a closed tab goes on by itself. Where there is no place, nothing shows.
import { begun, installed } from './native/store.mjs';

const AGAIN_MS = 60_000;
/** the computer's Elinor, heard as she speaks: a fetch for reader-client.mjs that asks for lines, tells `on` of each, and hands the client the whole reply it waits for */
export function heardLive(f = (...a) => fetch(...a)) {
  const now = { on: null, signal: null, last: null };
  const live = async (url, o) => {
    if (!now.on || !String(url).endsWith('/api/chat') || JSON.parse(o.body).attached) return f(url, o);
    const none = () => new Response('{"handled":false,"text":""}', { headers: { 'content-type': 'application/json' } });   // let go of: no reply is waited for, and what she was told stays told
    if (now.signal?.aborted) return none();
    try {
    const r = await f(url, { ...o, signal: now.signal ?? undefined, headers: { ...o.headers, accept: 'application/x-ndjson' } });
    now.last = r.ok ? await wholeOf(r, now.on) : null;
    return r.ok ? new Response(JSON.stringify(now.last), { status: 200, headers: { 'content-type': 'application/json' } }) : r;
    } catch (e) { if (now.signal?.aborted) return none(); throw e; }
  };
  return Object.assign(live, { now });
}
/** lines as they come, each told to `on`; the last says the whole. An older server answers once, and that is the whole */
export async function wholeOf(r, on = () => {}) {
  if (!String(r.headers.get('content-type')).includes('ndjson')) return r.json();
  const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '', whole = null;
  for (;;) { const { value, done } = await rd.read(); if (done) break; buf += value; const L = buf.split('\n'); buf = L.pop(); for (const l of L) if (l) { const x = JSON.parse(l); if (x.done) whole = x.done; else on(x); } }
  if (!whole) throw new Error('Elinor stopped before she had answered.');
  return whole;
}
export function withElinorHere(far, live = null) {
  let asked = 0;
  let computer = null, have = null, own = null, getting = null, said = '', tried = 0, offered = null, chosen = false, redraw = () => {};
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const look = async () => { computer = await far.available(); have = computer ? false : !!(await installed()); };
  const mine = async () => (own ??= (await import('./native/client.mjs')).makeNativeElinor());
  const percent = () => `${Math.floor((getting ?? 0) * 100)}%`;
  async function fetchHer() {
    if (getting !== null || (offered !== null && !chosen) || Date.now() - tried < AGAIN_MS) return;
    if (!navigator.storage?.getDirectory || !navigator.serviceWorker || !globalThis.DecompressionStream) return;
    tried = Date.now();
    const from = new URL(globalThis.ELINOR_PLACE || './elinor-files/', location.href);
    let shown = -1;
    const run = async () => {
      const m = await import('./native/install.mjs');
      try {
        const list = await m.offer(from); if (!list) return;
        if (!chosen && !(await begun())) { offered = list.packed ?? 0; redraw(); return; }
        getting = 0; said = ''; redraw();
        await m.install(from, (f) => { getting = f; if (f - shown >= 0.01) { shown = f; redraw(); } }, list);
        have = true;
      } catch (e) {
        if (e instanceof m.NoRoom) said = `There is not enough room on this device for Elinor. She needs ${(e.bytes / 1e9).toFixed(1)} GB free.`;
        else if (getting !== null) said = 'Elinor’s download stopped. It goes on the next time you are here.';
      }
      getting = null; redraw();
    };
    // one tab fetches; another waits for it, then finds her there
    await (navigator.locks ? navigator.locks.request('elinor-install', async () => { if (await installed()) have = true; else await run(); redraw(); }) : run()).catch(() => { getting = null; });
  }
  return {
    available: async () => { await look(); return computer || have || getting !== null; },
    ask: async (q, view, at, opts) => {
      await look();
      if (computer) {
        if (!live) return far.ask(q, view, at, opts);
        Object.assign(live.now, { on: opts?.on ?? (() => {}), signal: opts?.signal ?? null, last: null });
        try { const r = await far.ask(q, view, at, opts); return { ...r, later: !!live.now.last?.later, none: !!live.now.last?.none }; } finally { live.now.on = null; }
      }
      if (!have) return getting !== null ? { answered: false, text: `Elinor is still downloading (${percent()}).`, cites: [] } : far.ask(q, view, at, opts);
      const r = await (await mine()).ask(q, view, at, opts);
      if (r.answered && view?.docs?.length) r.text += '\n\nElinor cannot read your space here yet.';
      return r;
    },
    /** the button was pressed */
    getElinor() { chosen = true; tried = 0; fetchHer(); redraw(); },
    /** the line under the chat: how her download stands; `changed` is called when it should be drawn again */
    getHtml(changed) {
      redraw = changed;
      // asking whether she is here also starts her, so she is asked again while the chat is being used: let go of after a quiet while, she is back before the next question
      if (computer && Date.now() - asked > AGAIN_MS) { asked = Date.now(); far.available().catch(() => {}); }
      if (computer === null) { look().then(redraw, () => {}); return ''; }
      if (computer || have) return '';
      fetchHer();
      const line = getting !== null ? `Downloading Elinor: ${percent()}` : said;
      if (!line && offered !== null && !chosen) return `<div id="getelinor" style="padding:4px 12px"><button class="b" onclick="READER.getElinor()">Get Elinor${offered ? ` (${Math.round(offered / 1e6)} MB)` : ''}</button></div>`;
      return line ? `<div class="note" id="getelinor" style="padding:4px 12px">${esc(line)}</div>` : '';
    },
  };
}
