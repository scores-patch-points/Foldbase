// service.mjs: the vault. It runs as a hidden login, owns the sealed pieces, and is the only thing on the Mac that can open them.
//
// WHO MAY ASK. The system says which login is calling (wire.mjs peerUid); any login not named in config.json is dropped before a byte is read.
//   the person's login   gets nothing for being that login. The CONNECTION that unlocked (Touch ID and passphrase) may read and write; no other connection of the same login may. When it closes, it is over.
//                        If config.json names the app (the copy only the system can change), only that program may set up, unlock or recover: not another one, whatever it was told.
//   the AIs' login       may read only the pieces the person opened to it by a lease (keys/def-pattern/agent-lease.mjs), and only while the vault is open.
//   the editing login    the same, by a lease of its own.
// THE KEY is in this process's memory only. It is forgotten when: asked, nobody who unlocked is connected, nothing was done for a while, the Mac slept, the screen locked, or another person's session came to the front.
// The service looks at the last three itself, so a program in the person's login cannot keep it open.
//   After a lock, the secret made from the passphrase is kept for the connection that typed it, if there is a chip: its next unlock is a touch. It opens nothing without the chip, and goes when that connection does.
//   Any other program must know the passphrase as well: a touch it tricked out of the person is not enough.
// EVERYTHING opened or refused is written down first (audit.mjs), without names or content.
//
//   node service.mjs <config.json>      (started by launchd; roles.mjs)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as L from './lock.mjs';
import { openPieces, writeWhole, readJson, sweep, solid, NAME } from './pieces.mjs';
import { openAudit } from './audit.mjs';
import { decoder, encode, peerUid, peerProgram, BODY } from './wire.mjs';
import { newRecoveryKey } from '../../app/keys/ins-figure/recovery.mjs';
import { want } from '../../app/keys/sig-ground/agent-want.mjs';
import { grant, revoke, live } from '../../app/keys/def-pattern/agent-lease.mjs';

export const LIMITS = Object.freeze({ idleMs: 15 * 60_000, tickMs: 5000, sleptMs: 30_000, conns: 32, shortest: 10, slowMs: 1000 });   // typed gap: hand-set
const no = (code, message) => Object.assign(new Error(message), { code, said: true });
const LEASES = '\u0000leases', TRY = '\u0000try';   // the vault's own pieces: no caller can name them

/** is this login's session at the screen, and unlocked? Asked of the system, not of the person's programs. null: the system does not say, which opens nothing either */
export const atScreen = (uid) => new Promise((yes) => {
  execFile('/usr/sbin/ioreg', ['-n', 'Root', '-d1', '-a'], { timeout: 20_000, env: {} }, (e, xml) => {
    if (e) return yes(null);
    const p = execFile('/usr/bin/plutil', ['-extract', 'IOConsoleUsers', 'json', '-o', '-', '-'], { timeout: 20_000, env: {} }, (err, json) => {
      try { yes(JSON.parse(json).some((s) => s.kCGSSessionUserIDKey === uid && s.kCGSSessionOnConsoleKey === true && s.CGSSessionScreenIsLocked !== true)); } catch { yes(null); }
    });
    p.stdin.on('error', () => {}); p.stdin.end(xml);
  });
});

export async function startVault({ config, now = () => Date.now(), screen = atScreen, limits = {}, stretch = L.STRETCH, peer = peerUid, program = peerProgram, owners }) {
  const lim = { ...LIMITS, ...(config.idleMs ? { idleMs: config.idleMs } : {}), ...limits }, { data, socket } = config, run = path.dirname(socket);
  if (typeof process.umask === 'function') process.umask(0o077);
  for (const d of [data, run]) { const bad = solid(d, owners); if (bad) throw new Error(`Foldbase's vault did not start: ${bad}`); if (fs.statSync(d).uid !== process.getuid()) throw new Error(`Foldbase's vault did not start: ${d} is not its own`); }
  if (fs.statSync(data).mode & 0o077) throw new Error(`Foldbase's vault did not start: ${data} can be read by others`);
  const at = { lock: path.join(data, 'lock.json'), recovery: path.join(data, 'recovery.json'), pieces: path.join(data, 'pieces') };
  await fsp.mkdir(at.pieces, { recursive: true, mode: 0o700 }); await sweep(data); await sweep(at.pieces);

  const audit = openAudit(data, { now }), conns = new Set();
  let head = await readJson(at.lock), key = null, pieces = null, leases = [], ended = [], pending = null, used = now(), ticked = now(), turn = Promise.resolve();
  if (head && head.v !== 1) throw new Error("Foldbase's vault did not start: it was written by a newer version");
  audit.note({ what: 'started' });

  // ---- open and shut -------------------------------------------------------------------------------------------
  const forget = (c) => { if (c.half) c.half.fill(0); c.half = null; };
  function shut(why) {
    if (!key) return; key.fill(0); key = null; pieces.close(); pieces = null; leases = []; ended = [];
    for (const c of conns) { c.open = false; if (!(head && head.daily.chip)) forget(c); c.tell({ event: 'locked', why }); }
    audit.note({ what: 'locked', why });
  }
  async function hold(dataKey, secret, conn) {
    if (!pieces) { pieces = await openPieces(at.pieces, dataKey); key = dataKey; const kept = pieces.names().includes(LEASES) ? JSON.parse((await pieces.get(LEASES)).toString('utf8')) : { leases: [], ended: [] }; leases = kept.leases; ended = kept.ended; }
    else if (key !== dataKey) dataKey.fill(0);
    if (secret !== conn.half) { forget(conn); conn.half = secret; }
    if (conn.gone) { forget(conn); if (![...conns].some((c) => c.open)) shut('closed'); return; }
    conn.open = conn.was = true; used = now();   // was: a write already on its way when it locks is refused, and does not end the connection
  }
  const saveLeases = () => pieces.put(LEASES, Buffer.from(JSON.stringify({ leases, ended })));
  const saveHead = async (next) => { await writeWhole(at.lock, JSON.stringify(next)); head = next; };
  const turnOf = (f) => { const p = turn.then(f, f); turn = p.catch(() => {}); return p; };   // one lock or unlock at a time
  const slow = () => new Promise((r) => setTimeout(r, lim.slowMs));

  // ---- what may be asked ---------------------------------------------------------------------------------------
  const mine = (c) => { if (c.who !== 'person') throw no('NOT_YOURS', 'Only you can do that.'); };
  const opened = (c) => { mine(c); if (!key) throw no('LOCKED', 'Locked.'); if (!c.open) throw no('NOT_UNLOCKED', 'Unlock it here first.'); used = now(); };
  const nameOf = (h) => { if (typeof h.name !== 'string' || !h.name || h.name.startsWith('\u0000') || Buffer.byteLength(h.name) > NAME) throw no('NAME', 'That is not a name.'); return h.name; };
  const text = (v) => { if (typeof v !== 'string' || v.length > 4096) throw no('SHAPE', 'That is not text.'); return v; };
  const leaseOf = (c, h) => {
    if (!key) throw no('LOCKED', 'Locked.');
    const l = leases.find((x) => x.id === h.lease && x.to === c.who); if (!l) throw no('NO_LEASE', 'You were not given this.');
    try { live(l, { now: now(), revoked: ended }); } catch (e) { throw no(e.code, e.message); } return l;
  };
  async function atMac() { const at = await screen(config.person); if (at === null) throw no('UNSURE', 'This Mac does not say whether its screen is locked, so the vault stays shut.'); if (!at) throw no('AWAY', 'Unlock your Mac first.'); }
  const ONLY_APP = /^(setup\.|unlock\.|recover$)/;   // regex-ok: names of what may be asked
  async function fromApp(c, op) { if (config.app && c.who === 'person' && ONLY_APP.test(op) && await program(c.socket) !== config.app) throw no('APP', 'Open Foldbase itself.'); }
  async function putQuestion(c, daily, kind) { const q = L.question(daily, { kind, now: now() }); c.q = { ...q, daily }; return q.ask; }
  /** the question this connection was asked, once: right or wrong, it is spent */
  function spend(c, h, kind) { const q = c.q; c.q = null; if (!q || q.ask.id !== h.id || q.ask.kind !== kind || now() > q.until) throw no('STALE', 'Too late. Try again.'); return q; }

  const names = (list) => Buffer.from(JSON.stringify(list));   // in the body: many names are more than a message's head holds
  const ops = {
    hello: (c) => ({ v: 1, who: c.who, state: key ? 'open' : head ? 'locked' : pending ? 'setup' : 'empty', here: c.open, ready: !!(head && head.ready), chip: !!(head && head.daily.chip), pass: !c.half, home: !!(head && head.home) }),

    // setup: nothing is written until the recovery key was typed back, and nothing depends on the chip until it opened the lock once
    'setup.begin': (c, h) => turnOf(async () => {
      mine(c); if (head) throw no('THERE', 'It is already set up.'); if (pending && pending.c !== c) throw no('BUSY', 'It is being set up in another window.');
      if (text(h.passphrase).length < lim.shortest) throw no('SHORT', `Use at least ${lim.shortest} characters.`);
      const salt = crypto.randomBytes(16), secret = await L.fromPassphrase(h.passphrase, salt, stretch), recovery = newRecoveryKey();
      pending = { c, id: crypto.randomBytes(16).toString('hex'), salt, secret, dataKey: crypto.randomBytes(32), recovery: await L.fromRecovery(recovery) };
      if (c.gone) { pending = null; throw no('GONE', ''); }
      return { recoveryKey: recovery };
    }),
    'setup.confirm': (c, h) => turnOf(async () => {
      mine(c); const p = pending; if (!p || p.c !== c) throw no('ORDER', 'Start again.');
      const typed = await L.fromRecovery(text(h.recoveryKey)); if (!typed || !crypto.timingSafeEqual(typed, p.recovery)) throw no('WRONG', 'That is not the key you were shown.');
      const kept = await L.lockRecovery(typed, p.dataKey, p.id);
      await writeWhole(at.recovery, JSON.stringify(kept));
      if (!p.dataKey.equals(await L.openRecovery(typed, await readJson(at.recovery)) || Buffer.alloc(0))) throw no('CHECK', 'The recovery key did not check out.');
      await saveHead({ v: 1, id: p.id, ready: false, salt: L.b64(p.salt), stretch, daily: await L.lockDaily({ secret: p.secret, dataKey: p.dataKey, id: p.id }) });
      pending = null; audit.note({ what: 'made' }); await hold(p.dataKey, p.secret, c); return {};
    }),
    'setup.chip': (c, h) => turnOf(async () => {   // a lock that needs the chip, tried before it is kept
      opened(c); const chip = { blob: text(h.blob), pub: text(h.pub) }; if (!L.isChipKey(chip.pub)) throw no('CHIP', 'That key does not work.');
      return { ask: await putQuestion(c, await L.lockDaily({ secret: c.half, dataKey: key, id: head.id, chip }), 'setup') };
    }),
    'setup.proof': (c, h) => turnOf(async () => {
      opened(c); const q = spend(c, h, 'setup'), shared = await L.answered(q, h), inner = shared && await L.openOuter(q.daily, shared, head.id), got = inner && await L.openInner(inner, c.half, head.id);
      if (!got || !got.equals(key)) { audit.refused({ uid: c.uid, why: 'CHIP' }); throw no('CHIP', 'Touch ID did not open it. Nothing changed.'); }
      await saveHead({ ...head, daily: await L.lockDaily({ secret: c.half, dataKey: key, id: head.id, chip: q.daily.chip }) }); audit.note({ what: 'chip on' }); return {};
    }),
    'setup.finish': (c) => turnOf(async () => {   // its own check: written, read back, removed, and both locks are on the disk as they are here
      opened(c); const made = crypto.randomBytes(64);
      await pieces.put(TRY, made); const again = await openPieces(at.pieces, key);
      try { if (!made.equals(await again.get(TRY) || Buffer.alloc(0))) throw no('CHECK', 'It did not check out.'); } finally { again.close(); }
      await pieces.remove(TRY);
      const disk = await readJson(at.lock), rec = await readJson(at.recovery);
      if (!rec || rec.id !== head.id || JSON.stringify(disk) !== JSON.stringify(head)) throw no('CHECK', 'It did not check out.');
      await saveHead({ ...head, ready: true }); audit.note({ what: 'ready' }); return { chip: !!head.daily.chip };
    }),

    /** Foldbase itself is kept here from now on (or, before the old copy was taken away, not after all): the desktop app asks this before it opens anything */
    home: (c, h) => turnOf(async () => { opened(c); if (!head.ready) throw no('ORDER', 'Finish setting up first.'); await saveHead({ ...head, home: h.on !== false }); audit.note({ what: head.home ? 'home' : 'not home' }); return {}; }),

    'unlock.start': async (c) => { mine(c); if (!head) throw no('EMPTY', 'It is not set up.'); await atMac(); const pass = !c.half; return head.daily.chip ? { pass, ask: await putQuestion(c, head.daily, 'open') } : { pass, ask: null }; },
    'unlock.finish': (c, h) => turnOf(async () => {
      mine(c); if (!head) throw no('EMPTY', 'It is not set up.'); await atMac();
      const wrong = async (why) => { audit.refused({ uid: c.uid, why }); await slow(); throw no('WRONG', 'That did not open it.'); };
      let inner;
      if (head.daily.chip) {
        const q = spend(c, h, 'open'); if (q.daily !== head.daily) throw no('STALE', 'Too late. Try again.');   // opened by someone else since: that lock is gone
        const shared = await L.answered(q, h); inner = shared && await L.openOuter(head.daily, shared, head.id); if (shared) shared.fill(0); if (!inner) return wrong('CHIP');
      } else inner = head.daily.inner;
      const secret = h.passphrase ? await L.fromPassphrase(text(h.passphrase), L.unb64(head.salt), head.stretch) : head.daily.chip ? c.half : null;
      if (!secret) throw no('PASS', 'Type your passphrase.');
      const got = await L.openInner(inner, secret, head.id); if (!got) { forget(c); return wrong('PASS'); }
      await saveHead({ ...head, daily: await L.lockDaily({ secret, dataKey: got, id: head.id, chip: head.daily.chip }) });   // the answer just given opens nothing from here on
      audit.note({ what: 'unlocked', uid: c.uid }); await hold(got, secret, c); return {};
    }),
    recover: (c, h) => turnOf(async () => {   // the passphrase or the chip is lost: the recovery key, and a new passphrase. The chip's lock comes off; it can be put back
      mine(c); if (!head) throw no('EMPTY', 'It is not set up.'); await atMac();
      if (text(h.passphrase).length < lim.shortest) throw no('SHORT', `Use at least ${lim.shortest} characters.`);
      const typed = await L.fromRecovery(text(h.recoveryKey)), got = typed && await L.openRecovery(typed, await readJson(at.recovery));
      if (!got) { audit.refused({ uid: c.uid, why: 'RECOVERY' }); await slow(); throw no('WRONG', 'That is not the recovery key.'); }
      const salt = crypto.randomBytes(16), secret = await L.fromPassphrase(h.passphrase, salt, stretch);
      await saveHead({ ...head, salt: L.b64(salt), stretch, daily: await L.lockDaily({ secret, dataKey: got, id: head.id }) }); audit.note({ what: 'recovered', uid: c.uid }); await hold(got, secret, c); return {};
    }),
    lock: (c) => { mine(c); shut('asked'); return {}; },   // anyone in the person's login may lock it: that can only close

    list: (c, h) => {
      const under = h.under === undefined ? '' : text(h.under);
      if (c.who !== 'person') { const l = leaseOf(c, h); return [{ listed: true }, names(pieces.names().filter((n) => l.open.files.includes(n) && n.startsWith(under)))]; }
      opened(c); return [{ listed: true }, names(pieces.names().filter((n) => !n.startsWith('\u0000') && n.startsWith(under)))];
    },
    async get(c, h) {
      const name = nameOf(h), lease = c.who === 'person' ? (opened(c), null) : leaseOf(c, h);
      if (lease && !lease.open.files.includes(name)) throw no('NOT_GIVEN', 'You were not given this.');
      const from = pieces, id = await from.idOf(name), body = await from.get(name).catch((e) => { throw e.code === 'DAMAGED' ? no('DAMAGED', 'That piece is damaged.') : key ? e : no('LOCKED', 'Locked.'); });
      if (pieces !== from) throw no('LOCKED', 'Locked.');   // locked while it was being read
      if (body) audit.note({ what: 'opened', uid: c.uid, id, ...(lease ? { lease: lease.id } : {}) });
      return [{ there: !!body }, body || undefined];
    },
    async put(c, h, body) {
      opened(c); const name = nameOf(h), from = pieces;
      try { await from.put(name, body, { fresh: h.fresh === true }); } catch (e) { throw e.code === 'EEXIST' ? no('EXISTS', 'It is already there.') : e; }
      if (pieces !== from) from.close(); return {};
    },
    async remove(c, h) { opened(c); const name = nameOf(h), id = await pieces.idOf(name), there = await pieces.remove(name); if (there) audit.note({ what: 'removed', uid: c.uid, id }); return { there }; },

    grant: (c, h) => turnOf(async () => {
      opened(c); if (!['ai', 'edit'].includes(h.to) || !Number.isInteger(config[h.to])) throw no('WHO', 'There is no such login.');
      if (!Array.isArray(h.files) || !h.files.length || h.files.length > 10_000) throw no('SHAPE', 'Say which files.'); h.files.forEach((name) => nameOf({ name }));
      if (!(h.expires <= 8.64e15)) throw no('SHAPE', 'Say until when.');
      let l; try { l = { ...grant(want({ agent: text(h.agent), purpose: text(h.purpose) }), { expires: h.expires, now: now(), open: { files: h.files } }), to: h.to }; } catch (e) { throw no(e.code || 'SHAPE', e.message); }
      leases = [...leases.filter((x) => x.expires > now()), l]; await saveLeases(); audit.note({ what: 'granted', to: h.to, lease: l.id, pieces: h.files.length, until: new Date(l.expires).toISOString() }); return { lease: l.id };
    }),
    revoke: (c, h) => turnOf(async () => { opened(c); const l = leases.find((x) => x.id === h.lease); if (!l) return { there: false }; ended = [...ended.filter((r) => leases.some((x) => x.id === r.revoke)), revoke(l, { now: now() })]; await saveLeases(); audit.note({ what: 'revoked', lease: l.id }); return { there: true }; }),
    leases: (c) => { opened(c); return { leases: leases.map((l) => ({ id: l.id, to: l.to, agent: l.agent, purpose: l.purpose, files: l.open.files, expires: l.expires, ended: ended.some((r) => r.revoke === l.id) })) }; },
    audit: (c, h) => { opened(c); return { rows: audit.last(Math.min(Number(h.last) || 200, 1000)) }; },

    // a copy to keep elsewhere: sealed as it lies here, opened on any computer with the recovery key (restore.mjs)
    async 'copy.list'(c) { opened(c); return { files: ['recovery.json', ...(await fsp.readdir(at.pieces)).filter((n) => !n.startsWith('.')).map((n) => `pieces/${n}`)] }; },
    async 'copy.get'(c, h) { opened(c); if (h.file !== 'recovery.json' && !/^pieces\/[0-9a-f]{64}$/.test(String(h.file))) throw no('NAME', 'That is not a piece.'); return [{}, await fsp.readFile(path.join(data, h.file))]; },   // regex-ok: a file id
  };

  // ---- connections ---------------------------------------------------------------------------------------------
  const whoIs = (uid) => (uid === null ? null : uid === config.person ? 'person' : uid === config.ai ? 'ai' : uid === config.edit ? 'edit' : null);
  const count = { all: 0 };
  async function met(s) {
    s.on('error', () => {});
    if (count.all >= lim.conns * 4) return s.destroy();
    count.all++; s.once('close', () => { count.all--; });
    const uid = await peer(s), who = whoIs(uid);
    if (!who) { try { audit.refused({ uid, why: 'LOGIN' }); } catch { /* the disk is full: still refused */ } return s.destroy(); }
    if (s.destroyed) return; if ([...conns].filter((c) => c.who === who).length >= lim.conns) return s.destroy();   // one login cannot use up another's places
    const c = { socket: s, uid, who, open: false, gone: false, busy: false, half: null, q: null, end: () => s.end(), tell: (h, b) => { if (s.writableLength > 4 * BODY) s.destroy(); if (!s.destroyed && s.writable) s.write(encode(h, b)); } }; conns.add(c);
    let line = Promise.resolve();
    s.on('close', () => { c.gone = true; const was = c.open; c.open = false; if (!c.busy) forget(c); c.q = null; conns.delete(c); if (pending && pending.c === c) { pending.dataKey.fill(0); pending.secret.fill(0); pending = null; } if (was && ![...conns].some((x) => x.open)) shut('closed'); });
    s.on('data', decoder((h, body) => {
      s.pause();
      line = line.then(async () => {
        const op = typeof h.op === 'string' && Object.hasOwn(ops, h.op) ? ops[h.op] : null;
        c.busy = true;
        try { if (!op) throw no('OP', 'Not known.'); await fromApp(c, h.op); const r = await op(c, h, body); if (Array.isArray(r)) c.tell({ n: h.n, ok: true, ...r[0] }, r[1]); else c.tell({ n: h.n, ok: true, ...r }); }
        catch (e) { if (['NOT_YOURS', 'NOT_UNLOCKED', 'NO_LEASE', 'NOT_GIVEN', 'EXPIRED', 'REVOKED', 'AWAY', 'APP', 'UNSURE'].includes(e.code)) try { audit.refused({ uid, why: e.code }); } catch { /* still refused */ } c.tell({ n: h.n, ok: false, code: e.said ? e.code : 'FAILED', message: e.said ? e.message : 'That did not work.' }); }   // what else went wrong may hold a name: it is not passed on
        c.busy = false; if (c.gone) forget(c); s.resume();
      });
    }, { body: () => (c.open || c.was ? BODY : 0), bad: () => s.destroy() }));
    s.resume();
  }

  if (Buffer.byteLength(socket) > 103) throw new Error("Foldbase's vault did not start: the socket's path is too long");
  try { const s = fs.lstatSync(socket); if (!s.isSocket() || s.uid !== process.getuid()) throw new Error(`Foldbase's vault did not start: something else is at ${socket}`); fs.unlinkSync(socket); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const server = net.createServer({ pauseOnConnect: true }, (s) => { met(s).catch(() => s.destroy()); });
  await new Promise((yes, bad) => { server.once('error', bad); server.listen(socket, yes); });
  fs.chmodSync(socket, 0o666);   // any login may knock; the system's word for who it is decides (the folder is the vault's, so nobody can put another socket here)

  const tick = async () => {
    const t = now(), gap = t - ticked; ticked = t; audit.flush();
    if (!key) return;
    if (gap > lim.sleptMs || gap < 0) return shut('slept');   // this clock did not run: the Mac slept
    if (t - used >= lim.idleMs) return shut('idle');
    if (!await screen(config.person)) return shut('screen');
    ticked = now(); if (ticked - t > lim.sleptMs * 2) shut('slept');
  };
  let timer, over = false; const next = () => { if (!over) timer = setTimeout(() => tick().catch(() => shut('unsure')).finally(next), lim.tickMs); }; next();
  return {
    tick, state: () => ({ open: !!key }),
    async stop() { over = true; clearTimeout(timer); server.close(); await turn; shut('stopped'); for (const c of conns) { forget(c); c.end(); } audit.note({ what: 'stopped' }); audit.close(); },
  };
}

/** the runtime and what it loads that is not the system's own */
export const runtimeParts = () => [process.execPath, ...process.report.getReport().sharedObjects].filter((f) => !f.startsWith('/usr/lib/') && !f.startsWith('/System/'));
/** what this program is made of, every part of it: only the system may be able to change it, or whoever can change it owns the vault. '' when it is so */
export function ground(program = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), parts = runtimeParts(), owners = [0]) {
  const all = fs.readdirSync(program, { recursive: true }).map((f) => path.join(program, f));
  for (const f of [...parts, program, ...all]) { const bad = solid(f, owners); if (bad) return bad; } return '';
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === '--screen') { const at = await atScreen(Number(process.argv[3])); console.log(at === null ? 'unsure' : at ? 'yes' : 'no'); process.exit(0); }   // the installer asks this as the vault's login
  try {
    const file = process.argv[2], bad = ground() || solid(file, [0]); if (bad) throw new Error(`Foldbase's vault did not start: ${bad}`);
    if (process.getuid() === 0) throw new Error("Foldbase's vault does not run as the system");
    const v = await startVault({ config: JSON.parse(fs.readFileSync(file, 'utf8')) });
    for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => v.stop().finally(() => process.exit(0)));
  } catch (e) { console.error(e.message); process.exit(1); }
}
