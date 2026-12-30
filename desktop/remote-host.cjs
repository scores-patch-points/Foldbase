'use strict';
// Letting the person's other devices control this computer, in the desktop app (app/remote-end.mjs does the work). The device's key is held by the page, so the page signs, one fixed kind of
// statement at a time (engine.mjs signStatement); this process holds the line and the switch. The switch is a file only this process and `remote.mjs` write: no page has a way to it, so
// neither a site nor another device can turn it on.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const HOLD_MS = 20000;   // typed in: how long what the page last said stands while it is loading. After that nobody is a device of this account, and every session ends

const FACTS = 'window.EODB_CONNECTION?EODB_CONNECTION():null';
function createRemoteHost({ dir, page, clock = Date.now, everyMs = 1500, log = () => {}, WS }) {
  let facts = null, at = 0, end = null, ask = null, sig = '', M = null, timer = null, busy = false, trouble = '';
  const fresh = () => (facts && clock() - at < HOLD_MS ? facts : null), devices = () => (fresh() && fresh().devices) || [], own = () => devices().filter((d) => d.status === 'active' && !d.recovery).map((d) => d.pub);
  const stop = () => { if (end) end.stop(); if (ask) ask.stop(); end = ask = null; sig = ''; };
  const sign = (me) => async (text) => { const s = await page(`EODB_CONNECTION_SIGN(${JSON.stringify(text)},${JSON.stringify(me)})`); if (typeof s !== 'string') throw new Error('not signed'); return s; };
  async function tick() {
    if (busy) return; busy = true;
    try {
      const got = await Promise.race([page(FACTS), new Promise((_, no) => { const t = setTimeout(() => no(new Error('no answer')), 5000); if (t.unref) t.unref(); })]).catch(() => null);
      if (got) { facts = got; at = clock(); }
      const f = fresh(), now = f && f.account && f.relay && own().includes(f.me) ? `${f.account} ${f.me}` : '';
      if (now !== sig) {
        stop(); if (now) {
          sig = now; const cfg = { dir, relay: f.relay, acct: f.account, me: f.me, sign: sign(f.me), own, devices, nameOf: (pub) => (devices().find((d) => d.pub === pub) || {}).name, ...(WS ? { WS } : {}) };
          end = M.remoteEnd(cfg); ask = await M.remoteAsk(cfg).catch((e) => { log(`remote: ${e.message}`); return null; });
        }
      }
    } catch (e) { trouble = `Control is not working: ${String(e && e.message || e).slice(0, 80)}`; log(trouble); }
    busy = false;
  }
  return {
    async start() { M = await import(pathToFileURL(path.join(__dirname, '..', 'app', 'remote-end.mjs')).href); require('node:fs').mkdirSync(dir, { recursive: true, mode: 0o700 }); await tick(); timer = setInterval(tick, everyMs); },
    tick, facts: () => ({ page: fresh(), control: M ? M.settings(dir) : { on: false, ways: [] }, inNow: M ? M.inNow(dir) : [], trouble }),
    turn(way, on) { if (!M) return; const s = M.settings(dir), ways = s.ways.filter((w) => w !== way).concat(on ? [way] : []); if (ways.length) M.turnOn(dir, ways, { sshPort: s.sshPort }); else M.turnOff(dir); if (end) end.look(); },
    endAll() { if (!M) return; M.turnOff(dir); if (end) end.look(); },   // out, and not straight back in: it is turned on again by hand
    stop() { clearInterval(timer); stop(); },
  };
}
module.exports = { createRemoteHost, FACTS };
