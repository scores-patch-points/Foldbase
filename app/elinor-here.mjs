// elinor-here.mjs: AI Chat's reader is a computer's Elinor when there is one (vendor/chat/reader-client.mjs); else hers on this device (native/). When neither is there yet, her files fetch themselves from the download
// place beside the app (elinor-files/, or window.ELINOR_PLACE) the first time AI Chat is open, going on from where a closed tab left off. Where there is no place, nothing shows and nothing is fetched.
import { installed } from './native/store.mjs';

const AGAIN_MS = 60_000;
export function withElinorHere(far) {
  let computer = null, have = null, own = null, getting = null, said = '', tried = 0, redraw = () => {};
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const look = async () => { computer = await far.available(); have = computer ? false : !!(await installed()); };
  const mine = async () => (own ??= (await import('./native/client.mjs')).makeNativeElinor());
  const percent = () => `${Math.floor((getting ?? 0) * 100)}%`;
  async function fetchHer() {
    if (getting !== null || Date.now() - tried < AGAIN_MS) return;
    if (!navigator.storage?.getDirectory || !navigator.serviceWorker || !globalThis.DecompressionStream) return;
    tried = Date.now();
    const from = new URL(globalThis.ELINOR_PLACE || './elinor-files/', location.href);
    let shown = -1;
    const run = async () => {
      const m = await import('./native/install.mjs');
      try {
        const list = await m.offer(from); if (!list) return;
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
      if (computer) return far.ask(q, view, at, opts);
      if (!have) return getting !== null ? { answered: false, text: `Elinor is still downloading (${percent()}).`, cites: [] } : far.ask(q, view, at, opts);
      const r = await (await mine()).ask(q, view, at);
      if (r.answered && view?.docs?.length) r.text += '\n\nElinor cannot read your space here yet.';
      return r;
    },
    /** the line under the chat: how her download stands; `changed` is called when it should be drawn again */
    getHtml(changed) {
      redraw = changed;
      if (computer === null) { look().then(redraw, () => {}); return ''; }
      if (computer || have) return '';
      fetchHer();
      const line = getting !== null ? `Downloading Elinor: ${percent()}` : said;
      return line ? `<div class="note" id="getelinor" style="padding:4px 12px">${esc(line)}</div>` : '';
    },
  };
}
