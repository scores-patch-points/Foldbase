// elinor-here.mjs: AI Chat's reader is a computer's Elinor when there is one (vendor/chat/reader-client.mjs); else hers on this device, when her files are here (native/). The button to fetch them shows only when a
// download place is named (window.ELINOR_PLACE, a folder native/pack.mjs made) and there is neither. No place is named today, so nothing shows.
import { installed } from './native/store.mjs';

export function withElinorHere(far) {
  let computer = null, have = null, own = null, getting = null, size = null, why = '', redraw = () => {};
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const look = async () => { computer = await far.available(); have = computer ? false : !!(await installed()); return computer || have; };
  const mine = async () => (own ??= (await import('./native/client.mjs')).makeNativeElinor());
  return {
    available: look,
    ask: async (q, view, at, opts) => {
      await look(); if (computer || !have) return far.ask(q, view, at, opts);
      const r = await (await mine()).ask(q, view, at);
      if (r.answered && view?.docs?.length) r.text += '\n\nElinor cannot read your space here yet.';
      return r;
    },
    /** the line under the chat that offers her, as it stands; `changed` is called when it should be drawn again */
    getHtml(changed) {
      redraw = changed; const place = globalThis.ELINOR_PLACE; if (!place) return '';
      if (getting !== null) return `<div class="note" id="getelinor" style="padding:4px 12px">Downloading Elinor: ${Math.floor(getting * 100)}%</div>`;
      if (computer === null) { look().then(redraw, () => {}); return ''; }
      if (computer || have) return '';
      if (size === null) { size = 0; import('./native/install.mjs').then((m) => m.offer(new URL(place, location.href))).then((m) => { size = m.bytes; redraw(); }).catch(() => { size = null; }); }
      return size ? `<div class="note" id="getelinor" style="padding:4px 12px"><button class="chipb" onclick="READER.get()">Download Elinor (${(size / 1e9).toFixed(1)} GB)</button>${why ? ` ${esc(why)}` : ''}</div>` : '';
    },
    async get() {
      if (getting !== null) return; getting = 0; why = ''; redraw();
      let shown = 0;
      try { const m = await import('./native/install.mjs'); await m.install(new URL(globalThis.ELINOR_PLACE, location.href), (f) => { getting = f; if (f - shown >= 0.01) { shown = f; redraw(); } }); have = true; }
      catch (e) { why = `That did not finish: ${String(e.message ?? e).slice(0, 120)}`; }
      getting = null; redraw();
    },
  };
}
