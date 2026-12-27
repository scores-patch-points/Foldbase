// session.mjs: a space held with no screen, for the MCP server, the HTTP API and the command line: where it is kept on this computer, how it is made,
// joined and reopened, whether it may be changed, how fresh it is, and the links that open it elsewhere.
//
// What this computer keeps is sealed (the same store the headless node uses). It opens with the words the person chose: a random key is kept beside the data,
// locked with those words (passphrase.locked). FOLDBASE_PASSPHRASE is for a server nobody sits at. A folder from before, whose key lies open beside it
// (`passphrase`) or is made from FOLDBASE_LINK, still opens; `foldbase protect` locks it. A new one is never made that way.
//
// A link is a share link (eodb-join:...) or the one-time address the app shows under "Link a view-only device" (#p=...). The one-time address is used up
// the first time; what it gave is then in this computer's sealed copy, so the same setting goes on working.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes, webcrypto, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { fsBackend } from '../fs-backend.mjs';
import { readPasted, takeCode } from '../keys/ins-figure/link.mjs';
import { Refused, appAddress } from './data.mjs';
import { same } from './guard.mjs';

globalThis.crypto ||= webcrypto;   // Node 18

const here = path.dirname(fileURLToPath(import.meta.url));
const vendored = (p) => JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', p), 'utf8'));
const sha = (s) => createHash('sha256').update(s).digest('hex');
export const yes = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
const within = (promise, ms) => { let t; return Promise.race([promise, new Promise((r) => { t = setTimeout(() => r({ error: 'timed out' }), ms); })]).finally(() => clearTimeout(t)); };

/* ---- the key, locked with the person's words ---- */
const HARD = { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 };   // typed gap: about a third of a second a guess
const FEWEST = 10;   // typed gap: letters in the words
export const lockedFile = (dir) => path.join(dir, 'passphrase.locked');
function lockKey(dir, words, secret) {
  if (typeof words !== 'string' || [...words].length < FEWEST) throw new Refused(`choose words of at least ${FEWEST} letters`);
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', scryptSync(words.normalize('NFKC'), salt, 32, HARD), iv);
  const ct = Buffer.concat([c.update(secret, 'utf8'), c.final(), c.getAuthTag()]), tmp = `${lockedFile(dir)}.new`, fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify({ v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), ct: ct.toString('base64') })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  if (unlockKey(dir, words, tmp) !== secret) throw new Error('the lock did not open again');
  fs.renameSync(tmp, lockedFile(dir));
}
export function unlockKey(dir, words, file = lockedFile(dir)) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')), b = (s) => Buffer.from(s, 'base64'), ct = b(j.ct);
  if (j.v !== 1) throw new Refused('this folder was locked by a newer Foldbase');
  const d = createDecipheriv('aes-256-gcm', scryptSync(String(words).normalize('NFKC'), b(j.salt), 32, HARD), b(j.iv)); d.setAuthTag(ct.subarray(ct.length - 16));
  try { return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString('utf8'); } catch { throw new Refused('those are not the words', 401); }
}

// One opener at a time per folder: two making a store at once each write their own salt and leave it unreadable, and only one of them can use a one-time
// link. The lock is a file holding the opener's process id; one left by a process that is gone is cleared.
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function abandoned(lock) {
  try { const pid = Number(fs.readFileSync(lock, 'utf8')); return pid > 0 ? !alive(pid) : Date.now() - fs.statSync(lock).mtimeMs > 5000; }   // empty: being written this instant, unless old
  catch { return false; }   // gone meanwhile
}
function clearAbandoned(lock) {
  const clearing = `${lock}.clearing`;   // so that two waiting openers cannot each remove the other's new lock
  try { fs.writeFileSync(clearing, '', { flag: 'wx' }); }
  catch { try { if (Date.now() - fs.statSync(clearing).mtimeMs > 5000) fs.rmSync(clearing, { force: true }); } catch { /* gone */ } return; }
  try { if (abandoned(lock)) fs.rmSync(lock, { force: true }); } finally { fs.rmSync(clearing, { force: true }); }
}
async function exclusively(dir, work) {
  const lock = path.join(dir, 'opening.lock'), until = Date.now() + 120000;
  for (;;) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (abandoned(lock)) clearAbandoned(lock);
    if (Date.now() > until) throw new Refused('another copy of Foldbase is still opening this folder: try again in a moment', 409);
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
  }
  try { return await work(); } finally { fs.rmSync(lock, { force: true }); }
}

/** what a person pasted (a link, or a web address holding one) -> { join } or, for a one-time address, { code, base } */
export function readLink(text) {
  const got = readPasted(text);
  if (got?.join) return { join: got.join };
  if (got?.code) { let base; try { base = new URL(String(text).trim()).origin; } catch { throw new Refused('paste the whole one-time address, starting with https://'); } return { code: got.code, base }; }
  if (got) throw new Refused('that link is locked with a password, which only a person can type. In the app use "Link a view-only device" instead');
  throw new Refused('that is not a Foldbase share link (eodb-join:..., or the address "Link a view-only device" gives)');
}
const linkId = (link) => { const l = readLink(link); return l.join || l.code; };
/** a relay as a person writes it -> a route */
export function toRoute(relay) {
  const s = String(relay ?? '').trim();
  if (s.startsWith('mailbox:')) return s;
  let u; try { u = new URL(s.startsWith('relay:') ? s.slice('relay:'.length) : s); } catch { throw new Refused('a relay is a web address, like https://your-foldbase.example'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Refused('a relay address starts with https:// (or http:// on this computer)');
  let p = u.pathname; while (p.endsWith('/')) p = p.slice(0, -1);
  return `relay:${u.origin}${p}`;
}

export class Session {
  constructor(o = {}) {
    this.o = { write: false, who: 'AI assistant', syncMs: 5000, ...o };
    if (this.o.leaseFile) this.o.write = false;   // an outside agent on a lease only reads what the lease releases (connect/leased.mjs)
    if (this.o.link) { this.o.link = String(this.o.link).trim(); readLink(this.o.link); }   // one that cannot be read is said at once
    this.space = o.space || null; this.owned = false; this.opening = null; this.lastSync = 0; this.named = false; this.queue = Promise.resolve();
  }
  /** settings come from the environment, where secrets do not show in a list of processes */
  static fromEnv(env = process.env, over = {}) {
    return new Session({
      dir: env.FOLDBASE_DIR, link: env.FOLDBASE_LINK?.trim() || undefined, passphrase: env.FOLDBASE_PASSPHRASE || undefined, write: yes(env.FOLDBASE_WRITE),
      relay: env.FOLDBASE_RELAY, relayKey: env.FOLDBASE_RELAY_KEY, appUrl: env.FOLDBASE_APP_URL, filesDir: env.FOLDBASE_FILES_DIR,
      inbox: { server: env.FOLDBASE_INBOX_SERVER, token: env.FOLDBASE_INBOX_TOKEN }, ...over,
    });
  }
  /** a space someone else opened and will close (server.mjs) */
  static around(space, o = {}) { return new Session({ ...o, space }); }

  get dir() { return path.resolve(this.o.dir || path.join(os.homedir(), '.foldbase', 'spaces', this.o.link ? sha(linkId(this.o.link)).slice(0, 16) : 'default')); }
  held() { return fs.existsSync(path.join(this.dir, 'store', 'meta', 'keymode.json')); }
  hasSpace() { return !!(this.space || this.o.link || this.held()); }

  keyFor(dir, had, id, derive) {
    if (this.o.passphrase) return { passphrase: this.o.passphrase };
    if (fs.existsSync(lockedFile(dir))) {
      if (!this.o.words) throw new Refused('this Foldbase is locked: a person opens it at the terminal (`foldbase unlock`)', 401);
      return { passphrase: unlockKey(dir, this.o.words), iterations: 1000 };
    }
    const file = path.join(dir, 'passphrase');
    // a random or derived passphrase needs no stretching
    if (fs.existsSync(file)) return { passphrase: fs.readFileSync(file, 'utf8').trim(), iterations: 1000 };
    if (id && derive && had) return { passphrase: sha(`foldbase-home/1|${id}`), iterations: 1000 };
    if (had) throw new Refused(`the copy in ${dir} is sealed with a passphrase that was not given: set FOLDBASE_PASSPHRASE (or FOLDBASE_LINK, if it was made from a link)`, 401);
    if (!this.o.words) throw new Refused('a new Foldbase needs words to lock it with: make it at the terminal, or set FOLDBASE_PASSPHRASE for a server nobody sits at', 401);
    const passphrase = randomBytes(32).toString('base64url');
    lockKey(dir, this.o.words, passphrase);
    return { passphrase, iterations: 1000 };
  }
  /** how this folder is kept: 'none', 'locked' (the person's words), 'given' (FOLDBASE_PASSPHRASE), or 'open' (its key can be read or worked out by any program here) */
  keeping() {
    if (!this.held()) return 'none';
    if (fs.existsSync(lockedFile(this.dir))) return 'locked';
    if (fs.existsSync(path.join(this.dir, 'passphrase')) || (this.o.link && !this.o.passphrase)) return 'open';
    return 'given';
  }
  /** are these the person's words for this folder? */
  provedBy(words) {
    if (fs.existsSync(lockedFile(this.dir))) { try { unlockKey(this.dir, words); return true; } catch { return false; } }
    return !!this.o.passphrase && same(String(words), this.o.passphrase);
  }
  /** lock a folder whose key lies open. The space is opened with the locked key before the open one is removed. */
  async protect(words) {
    if (this.keeping() !== 'open') throw new Refused(this.keeping() === 'none' ? 'there is no space here' : 'this folder is not open: nothing to do');
    const file = path.join(this.dir, 'passphrase');
    lockKey(this.dir, words, fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : sha(`foldbase-home/1|${linkId(this.o.link)}`));
    this.o.words = words;
    try { await this.get(); } catch (e) { fs.rmSync(lockedFile(this.dir), { force: true }); throw e; }
    fs.rmSync(file, { force: true });
  }

  async _open(how) {
    const dir = this.dir, madeDir = !fs.existsSync(dir);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { return await exclusively(dir, () => this._openAlone(dir, how)); }
    catch (e) { if (madeDir) try { fs.rmdirSync(dir); } catch { /* not empty */ } throw e; }
  }
  async _openAlone(dir, { link, derive, isNew }) {
    const had = this.held();   // looked at only now: another copy may just have made it
    if (had && isNew) throw new Refused('there is already a space here: use it, or point FOLDBASE_DIR at an empty folder to make another', 409);
    const making = ['store', 'blobs', 'foldbase.json', 'passphrase.locked'].filter((n) => !fs.existsSync(path.join(dir, n)));
    const wanted = link ? readLink(link) : null, id = wanted ? wanted.join || wanted.code : null, mark = id ? sha(id).slice(0, 32) : null;
    const configFile = path.join(dir, 'foldbase.json');
    let config = {}; try { config = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch { /* none yet, or a headless node's folder */ }
    if (wanted && had && config.link && config.link !== mark) throw new Refused(`${dir} already holds a different space: set FOLDBASE_DIR to another folder`, 409);
    let join = had ? undefined : wanted?.join, spent = false;
    if (wanted?.code && !had) {
      try { join = await takeCode(wanted.code, wanted.base); } catch (e) { throw new Refused(`the one-time link could not be used: ${e.message}`, 409); }
      spent = true;
    }
    const storeName = config.name || this.o.name || 'eodb';   // the space's own title is in its sealed log, not in this open file
    let space;
    try {
      space = await openSpace({ name: storeName, backend: fsBackend(path.join(dir, 'store')), blobBackend: fsBackend(path.join(dir, 'blobs')), cells: vendored('pharos/cells.json'), names: vendored('node-names.json'), ...this.keyFor(dir, had, id, derive), join, autosync: true, syncMs: this.o.syncMs, holdEverything: !!this.o.holdEverything, commons: true, redundancy: true });   // the McCauley rule (commons-escape.mjs), as in the app
      if (wanted && had && space.role !== 'guest') { space.close(); throw new Refused(`${dir} holds a space of its own: set FOLDBASE_DIR to another folder`, 409); }
    } catch (e) {
      // a join that failed leaves nothing behind, so that it can be tried again; but a one-time link is spent, so what it gave is kept for the next try
      if (!had && !spent) for (const n of making) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
      else if (spent && !fs.existsSync(configFile)) fs.writeFileSync(configFile, JSON.stringify({ v: 1, name: storeName, link: mark }), { mode: 0o600 });
      throw e;
    }
    if (!fs.existsSync(configFile)) fs.writeFileSync(configFile, JSON.stringify({ v: 1, name: storeName, ...(mark ? { link: mark } : {}) }), { mode: 0o600 });
    this.space = space; this.owned = true;
    return space;
  }

  /** the space, opened the first time it is asked for */
  async get() {
    if (this.space) return this.space;
    if (!this.hasSpace()) throw new Refused(`there is no space here yet: ${this.o.noSpace || 'create one (create_space) or join one with a share link (join_space, or set FOLDBASE_LINK)'}`, 409);
    return (this.opening ||= this._open({ link: this.o.link, derive: true }).finally(() => { this.opening = null; }));
  }
  /** the relay is the person's own setting (FOLDBASE_RELAY, --relay), never something asked for: it is sent the space and the owner key of a relay */
  async create({ name } = {}) {
    const no = this.writeRefusal(); if (no) throw new Refused(no, 403);
    if (this.hasSpace()) throw new Refused('there is already a space here: use it, or point FOLDBASE_DIR at an empty folder to make another', 409);
    const title = [...String(name || 'Foldbase')].filter((c) => c.charCodeAt(0) >= 32 && c !== '/' && c !== '\\').join('').trim().slice(0, 60) || 'Foldbase';
    const route = this.o.relay ? toRoute(this.o.relay) : null;   // checked before anything is made
    const space = await this._open({ isNew: true });
    space.append('ws+', { id: 'w1', name: 'My database' });   // as the app starts a new space
    space.append('space=', { name: title });
    await space.settle();
    if (route) await this.shareThrough(route);
    return space;
  }
  async join(link) {
    if (this.hasSpace()) throw new Refused('there is already a space here: point FOLDBASE_DIR at an empty folder to join another', 409);
    return this._open({ link, derive: false });
  }
  async shareThrough(route) {
    const space = await this.get();
    if (this.o.relayKey) await space.setRelayKey(route, this.o.relayKey);
    await space.share({ routes: [route] });
    await space.settle();
  }

  /** a link that opens this space somewhere else: view only unless `access` is "edit". Making one is a change. */
  async link({ access = 'view' } = {}) {
    const no = this.writeRefusal(); if (no) throw new Refused(no, 403);
    const space = await this.fresh();
    if (space.role === 'guest') throw new Refused('only the computer or device that made this space can make links to it', 403);
    // where the space is sent is never taken from the request: whoever asks may be acting on text read from the space
    if (!space.report().share) {
      if (!this.o.relay) throw new Refused('this space is only on this computer so far. A link needs a relay both devices can reach: set FOLDBASE_RELAY (command line: --relay) to the web address you open Foldbase at', 409);
      await this.shareThrough(toRoute(this.o.relay));
    }
    if (space.byHandOnly) throw new Refused('this space is only moved by file, so a link alone opens nothing', 409);
    const link = access === 'edit' ? await space.share() : await space.mirrorLink();
    await space.settle();
    const app = appAddress(space, this.o.appUrl), problem = space.report().share?.error;
    return {
      access, link, ...(app ? { open_in_browser: `${app}#join=${link}` } : {}),
      keep_secret: access === 'edit' ? 'Anyone holding this can read, change and delete everything in the space.' : 'Anyone holding this can read everything in the space.',
      ...(problem ? { problem: `the relay has not taken the space yet (${problem}), so the link will not open until it does` } : {}),
    };
  }

  /** the space, with what other devices and other programs on this computer have written */
  async fresh() {
    const space = await this.get();
    try { await space._store.refresh(); } catch { /* the next time */ }
    if (space.report().share && Date.now() - this.lastSync > 3000) { await within(space.syncOnce(), 20000); this.lastSync = Date.now(); }
    if (space.report().share?.removed) throw new Refused('the owner of this space has cut this connection off, so nothing more is read or changed here', 403);
    return space;
  }
  /** after a change: kept, then sent. Says which of the two happened. */
  async saved() {
    const space = this.space;
    await space.settle(); await space.blobs.settled();
    if (!space.report().share) return { saved: 'on this computer only (the space is not shared yet)' };
    await within(space.syncOnce(), 60000); this.lastSync = Date.now();
    const r = space.report().share;
    return r.pending || r.error ? { saved: 'on this computer; not sent to the other devices yet', problem: r.error || `${r.pending} changes are waiting` } : { saved: 'and synced' };
  }
  syncState() {
    const r = this.space?.report().share;
    if (!r) return { shared: false };
    return { shared: true, last_synced: r.last ? new Date(r.last).toISOString() : null, ...(r.error ? { problem: r.error } : {}), ...(r.pending ? { changes_waiting_to_send: r.pending } : {}), ...(r.alone ? { note: 'nothing from the device that made the space has arrived yet' } : {}) };
  }
  writeRefusal() {
    if (!this.o.write) return 'changes are not allowed on this connection. To allow them, set FOLDBASE_WRITE=1 (command line: --write)';
    if (this.space?.mirror) return 'this connection joined with a view-only link, so it can read but not change anything. Changes need a link that can edit';
    return null;
  }
  /** a linked device that is about to write says what it is, so that its changes can be told apart in the app */
  nameMe() {
    const s = this.space;
    if (this.named || !s || s.role !== 'guest' || s.mirror || !this.o.who) return;
    this.named = true;
    try { if (!s.profile().username) s.setProfile({ username: this.o.who }); } catch { /* an older space: it goes unnamed */ }
  }
  /** one thing at a time: two changes at once would each check against a space without the other */
  one(work) { const done = this.queue.then(work, work); this.queue = done.catch(() => {}); return done; }
  async close() {
    await this.queue;
    if (!this.space || !this.owned) return;
    try { await this.space.settle(); await this.space.blobs.settled(); if (this.space.report().share?.pending) await within(this.space.syncOnce(), 10000); } catch { /* kept here; sent next time */ }
    this.space.close(); this.space = null;
  }
}
