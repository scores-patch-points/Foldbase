'use strict';
// What only a program on this computer can do to keep a space reachable (app/reach.mjs, app/local-bridge.mjs): a public address of its own, and places a page cannot get to (a folder, IPFS).
// The public address leads to a relay made for it and never to this app's own server. The bridges are on 127.0.0.1, each with a token; what is needed to start one again is kept sealed with the system's own key.
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

exports.createReachHost = function createReachHost({ dir, app, safeStorage, dialog, origin, emit = () => {}, load = (f) => import(pathToFileURL(path.join(__dirname, '..', 'app', f)).href) }) {
  let reach = null, making = null; const bridges = [], file = path.join(dir, 'places.bin');
  const get = async () => (reach ||= await (making ||= load('reach.mjs').then((m) => m.createReach({ dir: path.join(dir, 'reach'), onChange: (s) => emit(s) }))));
  const sealed = () => safeStorage.isEncryptionAvailable();
  const save = () => { if (sealed()) fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(bridges.map((b) => b.kept))), { mode: 0o600 }); };
  const open = async (kept) => { const m = await load('local-bridge.mjs'), b = await m.startLocalBridge({ ...kept, cors: [origin()], log: (t) => console.warn('Foldbase:', t) }); const it = { ...b, kept: { ...kept, token: b.token, port: b.port } }; bridges.push(it); return it; };
  return {
    status: async () => (await get()).status(), start: async () => (await get()).start(), stop: async () => { const r = await get(); await r.stop(); return r.status(); },
    allow: async (list, space) => (await get()).allow((Array.isArray(list) ? list : []).map(String), String(space || '')),
    /** the bridges there were last time, at the same addresses: the page still has their routes. One that cannot start (a stick not plugged in) is tried again every minute */
    async restore() {
      let list = []; try { if (sealed()) list = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); } catch { return; }
      for (const kept of list) { const go = async () => { try { await open(kept); } catch (e) { console.warn('Foldbase: a place is not there yet:', e.message); setTimeout(go, 60_000).unref?.(); } }; await go(); }
    },
    async add(window, kind, secret) {
      try {
        if (kind === 'ipfs') { const had = bridges.find((b) => b.kept.kind === 'ipfs' && b.kept.secret === secret); const b = had || await open({ kind, secret: String(secret) }); save(); return { route: b.route }; }
        if (kind !== 'folder') return null;
        const r = await dialog.showOpenDialog(window, { title: 'The folder that syncs', buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] }); if (r.canceled || !r.filePaths[0]) return null;
        const dirOf = path.join(r.filePaths[0], 'Foldbase (locked)'); fs.mkdirSync(dirOf, { recursive: true });   // a folder of its own in it, so that what is there stays apart
        const had = bridges.find((b) => b.kept.dir === dirOf), b = had || await open({ kind, dir: dirOf }); save(); return { route: b.route };
      } catch (e) { return { error: kind === 'ipfs' ? 'IPFS did not answer on this computer. Install IPFS Desktop, open it, then try again.' : `That folder could not be used: ${e.message}` }; }
    },
    register(ipcMain, { from, own }) {
      const on = (name, f) => ipcMain.handle(`foldbase:reach:${name}`, (e, ...a) => { if (!own(e.senderFrame ? e.senderFrame.url : '')) throw new Error('not for this page'); return f(e, ...a); });
      on('status', () => this.status()); on('start', () => this.start()); on('stop', () => this.stop()); on('allow', (_e, l, s) => this.allow(l, s)); on('add', (e, k, s) => this.add(from(e), String(k), String(s || '')));
    },
    /** nothing is left running when the app goes: the tunnel is stopped at once, before anything that waits */
    end() { if (reach) reach.stop().catch(() => {}); for (const b of bridges) b.close().catch(() => {}); },
  };
};
