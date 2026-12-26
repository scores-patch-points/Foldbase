'use strict';
// Radio (Reticulum, and LoRa through an RNode) for the desktop app: app/reticulum/radio.mjs, run from the main process. The page gets no serial port.
// Nothing of Reticulum is fetched or run until the person says yes to its licence on the Settings card. It is kept in <userData>/radio and removed from there.
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

exports.createRadioHost = function createRadioHost({ dir, load = (f) => import(pathToFileURL(path.join(__dirname, '..', 'app', f)).href) }) {
  const home = path.join(dir, 'radio'), onFile = path.join(home, 'on.json');
  let R = null, radio = null, starting = null, error = '', said = '', chat = null;
  const inboxFile = path.join(home, 'inbox.json');   // what arrived and the page has not taken yet
  const inbox = () => { try { return JSON.parse(fs.readFileSync(inboxFile, 'utf8')); } catch { return []; } };
  const came = (from, text) => { if (R.parsePiece(text)) return; fs.writeFileSync(inboxFile, JSON.stringify([...inbox(), { from, text: text.slice(0, 1000), at: Date.now() }].slice(-200)), { mode: 0o600 }); };
  const mod = async () => (R ||= await load('reticulum/radio.mjs'));
  const status = async () => {
    const r = await mod(), out = { licence: { short: r.LICENCE.short, ours: r.LICENCE.ours, conditions: r.LICENCE.conditions, source: r.LICENCE.source }, fetched: !!r.rnsPython(home, r.PINS, { lxmf: true }), on: !!radio, starting: !!starting, error, said, regions: Object.fromEntries(Object.entries(r.REGIONS).map(([k, v]) => [k, v.words])), read: r.READ_WORDS, signals: r.SIGNAL_WORDS };
    if (radio) { try { const s = await radio.status(); Object.assign(out, { address: s.address, interfaces: s.interfaces, heard: s.heard ? s.heard * 1000 : 0 }); } catch (e) { out.error = `no answer from Reticulum: ${e.message}`; } }
    return out;
  };
  /** rnode: a port names a radio; '' means only Reticulum already running here; left out (on restore) keeps what was chosen last */
  async function start({ yes = false, rnode, region = '' } = {}) {
    if (radio) return status();
    if (starting) { await starting.catch(() => {}); return status(); }
    const r = await mod(); error = '';
    starting = (async () => {
      if (yes !== true && !fs.existsSync(path.join(home, '.foldbase-rns', 'licence.json'))) throw Object.assign(new Error(r.LICENCE.short), { code: 'LICENCE' });
      if (rnode) r.rnodeConfig({ port: String(rnode), region: String(region) });   // checked before anything is fetched
      const python = await r.getRns(home, { yes: true, say: (t) => { said = t; } });
      if (rnode) r.writeRadioConfig(home, { port: String(rnode), region: String(region) });   // only when a radio is named
      else if (rnode === '') r.writeHereConfig(home);   // the port was cleared: back to Reticulum already running here
      const it = radio = await r.startRadio({ dir: home, python });
      it.process.on('exit', () => { if (radio === it) { radio = null; error = 'Reticulum stopped.'; } });
      fs.writeFileSync(onFile, '{"on":true}\n');
      chat = await it.listen(came);
    })();
    try { await starting; } catch (e) { error = e.code === 'LICENCE' ? '' : String(e.message || e); } finally { starting = null; said = ''; }
    return status();
  }
  return {
    status, start,
    async stop() { const r = radio; radio = null; if (chat) chat.close(); chat = null; fs.rmSync(onFile, { force: true }); if (r) await r.stop(); return status(); },
    async remove() { await this.stop(); (await mod()).removeRns(home, { all: true }); return status(); },
    /** ask the person's own home node to read a page; the answer is its words */
    async ask(to, url) { if (!radio) throw new Error('Radio is off.'); if (!/^[0-9a-f]{32}$/.test(String(to))) throw new Error('That is not an address of your home computer (32 letters and digits).'); return radio.ask(String(to), String(url)); },   // regex-ok: a hash
    send(to, text) { if (!chat) throw new Error('Radio is off.'); if (!/^[0-9a-f]{32}$/.test(String(to))) throw new Error('Not a radio address.'); chat.send(String(to), String(text).slice(0, 500)); },   // regex-ok: a hash
    /** what arrived, once the page has written it down (`seen`: how many of them it has) */
    take(seen = 0) { if (seen > 0) fs.writeFileSync(inboxFile, JSON.stringify(inbox().slice(seen)), { mode: 0o600 }); return inbox(); },
    /** turned on last time: on again, with nothing asked (the yes was given then) */
    async restore() { if (fs.existsSync(onFile) && fs.existsSync(path.join(home, '.foldbase-rns', 'licence.json'))) await start({ yes: true }); },
    register(ipcMain, { own }) {
      const on = (name, f) => ipcMain.handle(`foldbase:radio:${name}`, (e, ...a) => { if (!own(e.senderFrame ? e.senderFrame.url : '')) throw new Error('not for this page'); return f(...a); });
      on('status', () => status()); on('start', (o) => start(o || {})); on('stop', () => this.stop()); on('remove', () => this.remove()); on('ask', (to, url) => this.ask(to, url)); on('send', (to, text) => this.send(to, text)); on('take', (n) => this.take(n));
    },
    end() { if (radio) radio.stop().catch(() => {}); },
  };
};
