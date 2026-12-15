'use strict';
// claim-hands.cjs: the little the agent may do on real pages while an account is being claimed (the rules are app/setup/claim.mjs). It works through
// the same debugger hands as drive-agent.cjs, and offers less: it can open an address, type an email address into an email box, and read where a page
// is and what kind of boxes it has. It has no way to press anything, and no way to reach a password box.
// The mailbox reads, from the search of the person's webmail for one sender, only the sender, time and address of each result, and opens only those
// that the rules say are from Cloudflare.
const { cdpDriver } = require('./drive-agent.cjs');
const { VISIBLE_IN_PAGE } = require('./page-rules.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SETTLE = 150, TRIES = 100;   // typed, not measured: how long a page is given to finish loading

const BOXES = `${VISIBLE_IN_PAGE}
  const emailBox = () => [...document.querySelectorAll('input[type=email], input[autocomplete=email], input[autocomplete=username]')].find((e) => e.type !== 'password' && vis(e) && !e.disabled && !e.readOnly);`;

function pages(debuggerApi) {
  const d = cdpDriver(debuggerApi);
  const ready = async () => { for (let i = 0; i < TRIES; i++) { try { if (await d.evaluate(`document.readyState === 'complete'`)) return; } catch { /* between two pages */ } await sleep(SETTLE); } };
  return {
    d,
    async open(url) { const r = await d.send('Page.navigate', { url }); if (r && r.errorText) throw new Error(`the page could not be opened (${r.errorText})`); await sleep(SETTLE); await ready(); },
    async read(expression) { try { return await d.evaluate(expression); } catch { return null; } },   // null while a page is between two loads
    ready,
  };
}

function claimHands(debuggerApi, { checkHosts, show = null }) {
  const p = pages(debuggerApi);
  return {
    open: p.open,
    async look() {
      const found = await p.read(`(() => { if (document.readyState !== 'complete') return null; ${BOXES}
        const box = emailBox(), hosts = ${JSON.stringify(checkHosts)};
        const check = [...document.querySelectorAll('iframe')].some((f) => { try { return hosts.includes(new URL(f.src, location.href).host); } catch { return false; } })
          || !!document.querySelector('input[name="cf-turnstile-response"]');
        return JSON.stringify({ host: location.host, path: location.pathname, password: [...document.querySelectorAll('input[type=password]')].some(vis), email: !!box, emailEmpty: !!box && !box.value, humanCheck: check }); })()`);
      return found ? JSON.parse(found) : null;
    },
    async fillEmail(address) {
      // the focus is checked again in the same step, so what is typed can only land in the email box
      const there = await p.read(`(() => { ${BOXES} const e = emailBox(); if (!e || e.value) return false; e.focus(); return document.activeElement === e && e.type !== 'password'; })()`);
      if (there) await p.d.send('Input.insertText', { text: String(address) });
      return !!there;
    },
    async show() { if (show) await show(); else await p.d.send('Page.bringToFront'); },
  };
}

/**
 * A webmail page as a mailbox. `provider` says where things are on that provider's page, as data:
 *   { search(sender) -> url, signedInMark, row, from: [selector, attribute], at: [selector, attribute], link: selector, subject, signedBy: [selector, attribute] | null, body }
 * `accept(address)` says whose messages may be opened; a result from anyone else is never opened. The inbox itself is never opened: only the search.
 */
function webmailBox(debuggerApi, provider, { senders, accept, show = null }) {
  const p = pages(debuggerApi);
  const q = (x) => JSON.stringify(x);
  const home = provider.search(senders[0]);
  let went = false;
  const had = new Map();   // a message is opened once, however often the search is run
  const state = () => p.read(`JSON.stringify({ origin: location.origin, form: !!document.querySelector('input[type=password], input[type=email]'), mark: !!document.querySelector(${q(provider.signedInMark)}) })`).then((s) => s && JSON.parse(s));
  return {
    async signedIn() {
      if (!went) { await p.open(home); went = true; }
      let s = await state();
      // back on the mail's own site, signed in but somewhere else: go to the search. A sign-in page (here or anywhere else) is left alone, or
      // whatever the person is typing would be thrown away.
      if (s && !s.form && !s.mark && s.origin === new URL(home).origin) { await p.open(home); s = await state(); }
      return !!s && s.mark && !s.form;
    },
    async find({ since }) {
      const seen = new Map();
      for (const sender of senders) {
        await p.open(provider.search(sender));
        const rows = JSON.parse((await p.read(`JSON.stringify([...document.querySelectorAll(${q(provider.row)})].map((r) => ({
          from: r.querySelector(${q(provider.from[0])})?.getAttribute(${q(provider.from[1])}) || '',
          at: Date.parse(r.querySelector(${q(provider.at[0])})?.getAttribute(${q(provider.at[1])}) || '') || 0,
          href: r.querySelector(${q(provider.link)})?.href || '' })))`)) || '[]');
        for (const r of rows) if (r.href && r.at >= since && accept(r.from)) seen.set(r.href, r);
      }
      const out = [];
      for (const r of [...seen.values()].sort((a, b) => b.at - a.at).slice(0, 3)) {
        if (had.has(r.href)) { out.push(had.get(r.href)); continue; }
        await p.open(r.href);
        const signed = provider.signedBy ? `document.querySelector(${q(provider.signedBy[0])})?.getAttribute(${q(provider.signedBy[1])}) || null` : 'null';
        const one = await p.read(`JSON.stringify({ subject: (document.querySelector(${q(provider.subject)})?.textContent || '').trim().slice(0, 200), signedBy: ${signed},
          links: [...document.querySelectorAll(${q(`${provider.body} a[href]`)})].map((a) => a.href).slice(0, 40) })`);
        if (one) { had.set(r.href, { from: r.from, at: r.at, ...JSON.parse(one) }); out.push(had.get(r.href)); }
      }
      return out;
    },
    async show() { if (show) await show(); else await p.d.send('Page.bringToFront'); },
  };
}

module.exports = { claimHands, webmailBox };
