'use strict';
// What only a program on this computer can do to keep a space reachable (app/reach.mjs, app/local-bridge.mjs): a public address of its own, and places a page cannot get to (a folder, IPFS).
// The public address leads to a relay made for it and never to this app's own server. The bridges are on 127.0.0.1, each with a token; what is needed to start one again is kept sealed with the system's own key.
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

exports.createReachHost = function createReachHost({ dir, app, safeStorage, dialog, shell, origin, keysWindow = null, emit = () => {}, load = (f) => import(pathToFileURL(path.join(__dirname, '..', 'app', f)).href) }) {
  let reach = null, making = null, found = []; const bridges = [], file = path.join(dir, 'places.bin');
  const get = async () => (reach ||= await (making ||= load('reach.mjs').then((m) => m.createReach({ dir: path.join(dir, 'reach'), onChange: (s) => emit(s) }))));
  const sealed = () => safeStorage.isEncryptionAvailable();
  const save = () => { if (sealed()) fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(bridges.map((b) => b.kept))), { mode: 0o600 }); };
  // IPFS is the app's own (app/kubo.mjs). ONE PROGRAM FOR EACH SPACE, with a folder and an identity of its own, and one for the person's own computers: whoever is connected to a program can ask it for anything it holds and is told
  // every name it listens for, so one for all spaces let the people of one fetch the sealed pieces of another and see that it is there (found 1 Jan 2027). Each is started when its place needs it and stopped when it does not,
  // is connected to the devices of that space only, and turns everyone else away (app/ipfs-circle.mjs). Who they are is kept with the place, sealed
  const home = path.join(dir, 'ipfs'), MOST_PROGRAMS = 4;   // typed gap, hand-set: how many spaces at once; each takes some memory
  let ownPeople = [], coming = []; const ownFile = path.join(dir, 'own-people.bin'), spaces = new Map();   // secret -> its program
  const program = (at, people, again = async () => {}) => {
    let node = null, word = '', allowed = '', joined = new Map(), ending = Promise.resolve(), fitting = Promise.resolve();
    const everyone = () => { const m = new Map(); for (const p of people()) m.set(p.peer, [...new Set([...(m.get(p.peer) || []), ...p.at])]); return m; }, ids = () => [...everyone().keys()].sort();
    const up = () => (node ||= ending.then(() => load('kubo.mjs')).then(async (k) => {
      const bin = await k.getKubo(home), only = ids(); allowed = only.join(' '); joined = new Map(); word ||= require('node:crypto').randomBytes(32).toString('hex');
      return k.startKubo(at, bin, { only, word, log: (t) => console.warn('Foldbase IPFS:', t) });
    }).catch((e) => { node = null; throw e; }));
    const stop = () => { const n = node; node = null; if (n) ending = n.then((x) => x.stop(), () => {}); return ending; };
    /** the program, knowing who it should: it is told who may connect as it starts, so it is started again when that has changed, and then asked to hold a connection to each */
    const fit = () => {
      const p = fitting.then(async () => {
        let n = await up(); if (allowed !== ids().join(' ')) { await stop(); n = await up(); await again(); }
        const call = (await load('ipfs-carrier.mjs')).speak(n.api, n.word);
        for (const [peer, a] of everyone()) { const s = a.join(' '); if (!a.length || joined.get(peer) === s) continue; const args = a.map((x) => ['arg', `${x}/p2p/${peer}`]); await call('swarm/peering/add', args); joined.set(peer, s); call('swarm/connect', args, { ms: 20_000 }).catch(() => {}); }   // one that is off now is tried again by the program itself
        return call;
      }); fitting = p.catch(() => {}); return p;
    };
    return { up, stop, fit };
  };
  const peopleOf = (secret) => [...bridges.map((b) => b.kept), ...coming].find((k) => k.kind === 'ipfs' && k.secret === secret)?.people || [];
  const spaceProgram = (secret) => { let p = spaces.get(secret); if (!p) spaces.set(secret, p = program(path.join(home, 's', require('node:crypto').createHash('sha256').update(`foldbase-ipfs-home/1|${secret}`).digest('hex').slice(0, 12)), () => peopleOf(secret))); return p; };
  const ownProgram = program(home, () => ownPeople, () => ways.again()), ownEnd = () => { if (!ways.needsIpfs()) ownProgram.stop(); };
  // browsing through another of the person's computers, and letting theirs through this one (own-way.cjs)
  const ways = require('./own-way.cjs').createOwnWay({ load, ipfs: () => ownProgram.up(), log: (t) => console.warn('Foldbase, own computers:', t) });
  const signs = new Map(); let signed = 0;
  /** the page signs: the device's key stays there. An answer that does not come is none */
  const signBy = (page) => (text) => new Promise((ok, no) => { const id = ++signed, late = setTimeout(() => { signs.delete(id); no(new Error('no signature')); }, 10_000); signs.set(id, (sig) => { clearTimeout(late); signs.delete(id); ok(sig); }); page.send('foldbase:reach:sign', id, text); });
  // public websites and forms (app/public-ipfs.mjs) run in a second one with an identity of its own, so that a public page does not name the node sealed pieces move through. On while anything is published
  let pub = null; const pubDir = path.join(dir, 'ipfs-public'), pubList = path.join(pubDir, 'sites.json');
  const sites = () => { try { return JSON.parse(fs.readFileSync(pubList, 'utf8')); } catch { return []; } };
  const setSites = (l) => { fs.mkdirSync(pubDir, { recursive: true, mode: 0o700 }); fs.writeFileSync(pubList, JSON.stringify(l), { mode: 0o600 }); };
  const markOf = (secret) => require('node:crypto').createHash('sha256').update(`foldbase-public-mark|${secret}`).digest('hex').slice(0, 16);
  const pubNode = () => (pub ||= Promise.all([load('kubo.mjs'), load('public-ipfs.mjs')]).then(async ([k, p]) => { const n = await k.startKubo(pubDir, await k.getKubo(path.join(dir, 'ipfs')), { open: true, log: (t) => console.warn('Foldbase public IPFS:', t) }); return { ...p.publicIpfs({ ...n, log: (t) => console.warn('Foldbase public IPFS:', t) }), stop: n.stop }; }).catch((e) => { pub = null; throw e; }));
  const pubEnd = () => { const n = pub; pub = null; if (n) n.then((x) => x.stop(), () => {}); };
  const pubKeep = () => { if (sites().length) pubNode().catch((e) => { console.warn('Foldbase: public pages are not up yet:', e.message); setTimeout(pubKeep, 60_000).unref?.(); }); };
  let judge = null, judgeEnd = null, saver = null, keysOpen = false; const judgeStop = () => { const j = judge; judge = null; if (j) j.close(); };
  const ownRead = () => { try { if (sealed()) ownPeople = JSON.parse(safeStorage.decryptString(fs.readFileSync(ownFile))); } catch { /* none yet */ } }; ownRead();
  const open = async (kept) => { const m = await load('local-bridge.mjs'), own = kept.kind === 'ipfs' ? await spaceProgram(kept.secret).up() : {}, b = await m.startLocalBridge({ ...kept, ...(own.api ? { api: own.api, word: own.word, circle: true } : {}), cors: [origin()], log: (t) => console.warn('Foldbase:', t) }); const it = { ...b, kept: { ...kept, token: b.token, port: b.port } }; bridges.push(it); return it; };
  return {
    status: async () => (await get()).status(), start: async () => (await get()).start(), stop: async () => { const r = await get(); await r.stop(); return r.status(); },
    allow: async (list, space) => (await get()).allow((Array.isArray(list) ? list : []).map(String), String(space || '')),
    /** the bridges there were last time, at the same addresses: the page still has their routes. One that cannot start (a stick not plugged in) is tried again every minute */
    async restore() {
      pubKeep();   // not waited for: the page opens meanwhile
      let list = []; try { if (sealed()) list = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); } catch { return; }
      coming = list;   // so that the program knows all of them from its start
      for (const kept of list) { const go = async () => { try { await open(kept); coming = coming.filter((k) => k !== kept); if (kept.kind === 'ipfs') spaceProgram(kept.secret).fit().catch((e) => console.warn('Foldbase IPFS:', e.message)); } catch (e) { console.warn('Foldbase: a place is not there yet:', e.message); setTimeout(go, 60_000).unref?.(); } }; await go(); }
    },
    /** file servers announcing themselves on this network (app/lan-find.mjs); remembered, so that only one of them can be opened */
    async find() { try { found = await (await load('lan-find.mjs')).find(); return { servers: found }; } catch (e) { return { error: e.message }; } },
    /** hand one that was found to the system's own file window, which asks for its sign-in and mounts it */
    async open(host, kind) {
      const s = found.find((x) => x.host === host && x.offers.some((o) => o.kind === kind));
      if (!s || !['smb', 'afp', 'nfs'].includes(kind) || !/^[A-Za-z0-9._-]+$/.test(s.host)) return { error: 'Not one that was found' };   // regex-ok: a host name. It comes from the network, so it is checked
      try { await shell.openExternal(`${kind}://${s.host.replace(/\.$/, '')}`); return {}; } catch (e) { return { error: e.message }; }
    },
    /** a place disconnected on the page is closed here too, so that it does not come back at the next start */
    async drop(route) {
      const i = bridges.findIndex((b) => b.route === String(route)); if (i < 0) return {};
      const [b] = bridges.splice(i, 1); save(); await b.close().catch(() => {}); if (b.kept.kind === 'ipfs') { spaces.get(b.kept.secret)?.stop(); spaces.delete(b.kept.secret); } return {};
    },
    /** whose devices may be connected to over IPFS for a space (its `secret`, as given to `add`) or, with 'own', for the person's account. `list` null only asks. -> { peer, at, people } (this computer's, and who is kept) or { error } */
    async people(where, list) {
      try {
        const { cleanPeople } = await load('ipfs-circle.mjs'), kept = where === 'own' ? null : bridges.find((b) => b.kept.kind === 'ipfs' && b.kept.secret === where)?.kept; if (where !== 'own' && !kept) return { error: 'not connected' };
        if (list) { const next = cleanPeople(list), had = kept ? kept.people || [] : ownPeople; if (JSON.stringify(had) !== JSON.stringify(next)) { if (kept) { kept.people = next; save(); } else { ownPeople = next; if (sealed()) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(ownFile, safeStorage.encryptString(JSON.stringify(next)), { mode: 0o600 }); } } } }
        const me = JSON.parse((await (await (kept ? spaceProgram(kept.secret) : ownProgram).fit())('id')).toString()); return { peer: me.ID, at: me.Addresses || [], people: kept ? kept.people || [] : ownPeople };
      } catch (e) { return { error: `IPFS: ${e.message}` }; }
    },
    /** a public website or form on IPFS. No files: only its lasting name. -> { name } or { error } */
    async site(secret, files) {
      try {
        const n = await pubNode(); if (!files) { const name = await n.name(secret); if (!sites().length) pubEnd(); return { name }; }
        const r = await n.put(secret, files), m = markOf(secret), l = sites(); if (!l.includes(m)) setSites([...l, m]); return r;
      } catch (e) { if (!sites().length) pubEnd(); return { error: `IPFS: ${e.message}` }; }
    },
    /** names and places in what is about to be public (app/live-gate.mjs), by Microsoft Presidio as published (app/pii-check.py), installed by app/local/ai-reader.mjs; it opens no connection. { spans, about } | { none } | { error } */
    async judge(texts) {
      try {
        if (!judge) { const python = (await load('local/ai-reader.mjs')).readerPython(); if (!python) return { none: true }; judge = (await load('hyphae/ai-judge.mjs')).startJudge({ python, script: pathToFileURL(path.join(__dirname, '..', 'app', 'pii-check.py')) }); }
        clearTimeout(judgeEnd); const { about } = await judge.ready; return { spans: await judge(texts.map(String)), about };
      } catch (e) { judgeStop(); return { error: e.message }; } finally { judgeEnd = setTimeout(judgeStop, 5 * 60_000); judgeEnd.unref?.(); }
    },
    /** put the checker on this computer (app/local/ai-reader.mjs: pinned files, about 560 MB). -> {} or { error } */
    async checker() { try { await (await load('local/ai-reader.mjs')).installReader(); return {}; } catch (e) { return { error: e.message }; } },
    /** show one page at a public address (app/wayback.mjs) until it is saved. One at a time: the last one ends. The page has been through the check (app/archive-org.mjs). -> { address } or { error } */
    async wayback(name, html) {
      if (saver) saver.stop();
      try { const go = (await load('archive-org.mjs')).eitherWay((await load('by-relay.mjs')).byRelay()); saver = (await load('wayback.mjs')).savePage({ dir: path.join(dir, 'reach'), name, html, fetcher: go }); saver.done.catch(() => {}); return { address: await saver.shown }; } catch (e) { return { error: e.message }; }
    },
    /** wait until the person has saved it there -> { url } or { error }; or, with `stop`, take the address away */
    async saved(stop) { const s = saver; if (!s) return { error: 'Nothing is being shown.' }; if (stop) { s.stop(); return {}; } try { return await s.done; } catch (e) { return { error: e.message }; } finally { if (saver === s) saver = null; } },
    /** one request to archive.org by a relay, for when it cannot be reached from here (app/by-relay.mjs, which goes nowhere else). -> { status, headers, body } or { error } */
    async carry(url, o) {
      try { const r = await (await load('by-relay.mjs')).byRelay()(url, o); return { status: r.status, headers: [...r.headers], body: new Uint8Array(await r.arrayBuffer()) }; } catch (e) { return { error: e.message }; }
    },
    /** the person signs in to archive.org in a window of its own (archive-keys.cjs). One at a time. -> { access, secret } | { stopped } | { error } */
    async archiveKeys(window) { if (!keysWindow || keysOpen) return { stopped: true }; keysOpen = true; try { return await keysWindow(window); } catch (e) { return { error: e.message }; } finally { keysOpen = false; } },
    /** one public page (app/make-page.mjs), kept here and listed by its title. -> { cid } or { error } */
    async page(text, title) { try { const r = await (await pubNode()).page(text), m = 'page:' + r.cid; if (!sites().some((x) => x.split(' ')[0] === m)) setSites([...sites(), (m + ' ' + title.replace(/\s+/g, ' ').slice(0, 100)).trim()]); return r; } catch (e) { if (!sites().length) pubEnd(); return { error: `IPFS: ${e.message}` }; } },   // regex-ok: spaces in a title
    pages: () => sites().filter((x) => x.startsWith('page:')).map((x) => { const i = (x + ' ').indexOf(' '); return { cid: x.slice(5, i), title: x.slice(i + 1) }; }).reverse(),
    async pageEnd(cid) { try { await (await pubNode()).pageEnd(cid); setSites(sites().filter((x) => x.split(' ')[0] !== 'page:' + cid)); if (!sites().length) pubEnd(); return {}; } catch (e) { return { error: `IPFS: ${e.message}` }; } },
    async siteEnd(secret) {
      try { const m = markOf(secret); if (!sites().includes(m)) return {}; await (await pubNode()).end(secret); setSites(sites().filter((x) => x !== m)); if (!sites().length) pubEnd(); return {}; } catch (e) { return { error: `IPFS: ${e.message}` }; }
    },
    async add(window, kind, secret) {
      try {
        if (kind === 'ipfs') { const had = bridges.find((b) => b.kept.kind === 'ipfs' && b.kept.secret === secret); if (!had && bridges.filter((x) => x.kept.kind === 'ipfs').length >= MOST_PROGRAMS) return { error: 'IPFS carries four Foldbases at most on this computer' }; const b = had || await open({ kind, secret: String(secret) }); save(); return { route: b.route }; }
        if (kind !== 'folder') return null;
        const r = await dialog.showOpenDialog(window, { title: 'The folder that syncs', buttonLabel: 'Use this folder', ...(process.platform === 'darwin' ? { defaultPath: '/Volumes' } : {}), properties: ['openDirectory', 'createDirectory'] }); if (r.canceled || !r.filePaths[0]) return null;
        const dirOf = path.join(r.filePaths[0], 'Foldbase (locked)'); fs.mkdirSync(dirOf, { recursive: true });   // a folder of its own in it, so that what is there stays apart
        const had = bridges.find((b) => b.kept.dir === dirOf), b = had || await open({ kind, dir: dirOf }); save(); return { route: b.route };
      } catch (e) { return { error: kind === 'ipfs' ? `IPFS could not start: ${e.message}` : `That folder could not be used: ${e.message}` }; }
    },
    ways,
    async way(page, c) {
      const id = (x) => (/^[0-9a-f]{64}$/.test(x) ? x : ''), o = c || {}, serve = o.serve === true;   // regex-ok: a key's hex format
      const r = await ways.set({ acct: id(o.acct), me: id(o.me), own: (Array.isArray(o.own) ? o.own : []).map(id).filter(Boolean), serve, via: id(o.via), peer: String(o.peer || ''), always: o.always === true, sign: signBy(page) });
      ownEnd(); return r;
    },
    register(ipcMain, { from, own }) {
      const on = (name, f) => ipcMain.handle(`foldbase:reach:${name}`, (e, ...a) => { if (!own(e.senderFrame ? e.senderFrame.url : '')) throw new Error('not for this page'); return f(e, ...a); });
      on('people', (_e, w, l) => this.people(String(w), Array.isArray(l) ? l : null)); on('way', (e, c) => this.way(e.sender, c)); on('signed', (_e, n, sig) => { signs.get(n)?.(String(sig || '')); });
      on('status', () => this.status()); on('start', () => this.start()); on('stop', () => this.stop()); on('allow', (_e, l, s) => this.allow(l, s)); on('find', () => this.find()); on('drop', (_e, r) => this.drop(String(r))); on('open', (_e, h, k) => this.open(String(h), String(k))); on('site', (_e, s, f) => this.site(String(s), Array.isArray(f) ? f : null)); on('page', (_e, t, n) => this.page(String(t), String(n || ''))); on('pages', () => this.pages()); on('pageEnd', (_e, c) => this.pageEnd(String(c))); on('judge', (_e, t) => this.judge(Array.isArray(t) ? t : [])); on('checker', () => this.checker()); on('wayback', (_e, n, h) => this.wayback(String(n), String(h))); on('carry', (_e, u, o) => this.carry(String(u), { method: String((o && o.method) || 'GET'), headers: (o && o.headers) || {}, body: o && o.body instanceof Uint8Array ? o.body : null })); on('saved', (_e, x) => this.saved(x === true)); on('archiveKeys', (e) => this.archiveKeys(from(e))); on('siteEnd', (_e, s) => this.siteEnd(String(s))); on('add', (e, k, s) => this.add(from(e), String(k), String(s || '')));
    },
    /** nothing is left running when the app goes: the tunnel is stopped at once, before anything that waits */
    end() { if (reach) reach.stop().catch(() => {}); for (const b of bridges) b.close().catch(() => {}); ways.end(); ownProgram.stop(); for (const p of spaces.values()) p.stop(); pubEnd(); clearTimeout(judgeEnd); judgeStop(); if (saver) saver.stop(); },
  };
};
