// connect.mjs: CONNECT, THEN MERGE (CONNECT-MERGE-2026-12-26.md). A link is a small Foldbase of its own between two devices, made for one code, with keys, a name and an identity on each side made for it. A code gives that and nothing
// else. Afterwards a person gives chosen things over it (connect-copy.mjs), or one side says "This is mine too" and proves the other's Foldbase password (keys/ins-figure/merge-auth.mjs).
//
// THE STEPS, entries of one kind in the link, each believed only when the other end signed it:
//   hello  { h, c }            both, once connected: a promise of a number not yet said (c names it, h is its hash)
//   want   { id, n }           "This is mine too"
//   open   { id, r, h, c }     that number, and the promise of the next. Both screens now show six figures made from n, r and both devices' keys. Neither side could choose its part after seeing the other's
//   ready | no                 the person at the other device said yes, or no
//   ask, answer, proof { i }   the password check, at most GUESSES times a link and GUESSES_DAY a day. An answer is one guess, whether or not the asker ever says it was wrong
//   way    { box }             the way into the whole Foldbase, sealed under the key that check ended with
//   joined { box }             the new device's key in that Foldbase, sealed the same way, so that the first one knows it without comparing codes
//   move   { sealed }          a person who took one of their devices out: the way into a fresh link, sealed to the other end's own key
//   talk, heard { sealed }     a person, not a device of one's own: the talk in Messages that goes with this link (pairs.mjs), and this side's keys for it
//
// ONE PERSON, ONE WAY. A person met by a code gets a talk; a person met by an invite gets a link when something is first shared (`forPair`, whose way in goes over the talk). Either way there is one record here, with `pair`, the talk's id.
//
// This file has no screen and no storage: `openLink(name, options)` opens an engine, `keep` holds this device's list, sealed by whoever gives it.
import * as M from './keys/ins-figure/merge-auth.mjs';
import { readInvite } from './keys/ins-figure/beside.mjs';
import { LANES } from './limits.mjs';
import { chosen, copyInto, fromOther, givable, isMade, same, srcOf } from './connect-copy.mjs';
import { bringIn } from './google-one.mjs';
import { parseJoin } from './engine.mjs';

export const GUESSES = 5, GUESSES_DAY = 10;   // typed gaps: hand-set
/** the largest file that can be sent: what the shared places carry. A larger one stays in its owner's own storage (bulk-lane.mjs) */
export const MAX_SEND = LANES.sharedFile;

const DAY = 86400e3, te = new TextEncoder();
const fail = (code, message) => Object.assign(new Error(message), { code });
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16)), random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (t) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(t))));
const unb = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const pause = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref && ms > 60_000) t.unref(); });
const SAID = {
  USED: 'This code was already used, or is too old. Make a new one.', TWICE: 'Two devices used this code. Make a new one.', LATE: 'The other device did not answer. Keep Foldbase open on both.',
  NO: 'The other device said no.', TOO_MANY: 'Too many wrong passwords. Try again tomorrow, or use the recovery key.', GONE: 'That connection is gone.', OTHERS: 'Do this on the device that made the Foldbase.', CANT: 'The other device could not let this one in.',
};
const stop = (code) => fail(code, SAID[code] || SAID.CANT);
const NEVER = { eras: { everyMs: Infinity }, rotation: { everyMs: 0 }, holdEverything: true };   // several of a person's devices speak as one here: none changes the key by itself, or two would at once

export function makeConnect({ main, openLink, dropLink = async () => {}, routes, keep, extra = async () => null, people = null, now = () => Date.now(), waitMs = 600_000, lookMs = 1500, onChange = () => {} }) {
  let state = null, shut = false; const engines = new Map(), asks = new Map(), held = new Map(), looks = new Map(), busy = new Map();
  const load = async () => { state ||= { links: [], day: [], past: [], ...(await keep.get()) }; return state; }, save = async () => { await keep.set(state); onChange(); };
  const rec = (id) => { const r = state && state.links.find((x) => x.id === id && !x.gone); if (!r) throw stop('GONE'); return r; };
  /** one at a time for each link: a look, a step and a copy never cross */
  const turn = (id, work) => { const p = (busy.get(id) || Promise.resolve()).then(work); busy.set(id, p.catch(() => {})); return p; };
  const options = (r) => ({ ...NEVER, ...(r.pass ? { pass: r.pass } : {}) });
  async function engine(id) {
    await load(); const r = rec(id); if (engines.has(id)) return engines.get(id);
    const opening = openLink(r.name, { ...options(r), ...(r.adopt ? { adopt: r.adopt } : {}) }); engines.set(id, opening);
    try { const E = await opening; if (r.adopt) { delete r.adopt; await save(); } return E; } catch (e) { engines.delete(id); throw e; }
  }
  const otherOf = (E) => { const o = E.members().filter((m) => !m.self); return o.length === 1 ? o[0] : null; };
  const place = (E, asking) => { const o = otherOf(E); if (!o) throw stop('GONE'); return { link: E.rootPub, asker: asking ? E.devicePub : o.pub, keeper: asking ? o.pub : E.devicePub }; };
  // a step is said when one place has it, and the other end's is read from whichever place has it first: nobody waits for the slowest
  const sooner = (pass, quick) => Promise.race([pass, quick.then((got) => got || pass)]);
  const say = async (E, body) => { E.append('step+', body); await E.settle(); await sooner(E.syncOnce(), E.sendNow()); };
  const look = async (E) => { const had = theirs(E).length, pass = E.syncOnce(); await sooner(pass, E.takeNow(() => theirs(E).length > had)); };
  const steps = (E, pub) => E.view().filter((e) => e.op === 'step+' && e.ok !== false && e.body && typeof e.body.t === 'string' && E.authors(e).includes(pub));
  const theirs = (E) => { const o = otherOf(E); return o ? steps(E, o.pub) : []; }, ours = (E) => steps(E, E.devicePub);
  /** look until `find(steps of the other end)` gives something */
  async function until(E, find, ms = waitMs) {
    for (const end = Date.now() + ms; !shut;) { await look(E); const got = await find(theirs(E)); if (got) return got; if (Date.now() > end) break; await pause(lookMs); }
    throw stop('LATE');
  }
  // the promised numbers come from the link's own secret, so that any of the person's devices can keep a promise another one made
  const secretOf = async (E) => unb((await E.exportIdentity()).secrets['device-seed']);
  const numberFor = async (E, c) => { const k = await crypto.subtle.importKey('raw', await secretOf(E), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return hex(new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(`foldbase-promise|${c}`)))); };
  const promise = async (E) => { const c = random(16); return { c, h: await sha(await numberFor(E, c)) }; };
  const hello = async (E) => { if (!ours(E).some((e) => e.body.t === 'hello')) await say(E, { t: 'hello', ...(await promise(E)) }); };
  /** the keys this side takes in a link it is let into, worked out from what all of this person's devices hold: two that take the same way in are one there */
  const asFrom = async (secret, link) => { const k = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), one = async (what) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(`foldbase-link-as|${what}|${parseJoin(link).root}`)))); return { device: await one('device'), box: await one('box') }; };
  const figures = async (at, id, n, r) => String(parseInt((await sha(JSON.stringify(['foldbase-figures', at.link, at.asker, at.keeper, id, n, r]))).slice(0, 8), 16) % 1000000).padStart(6, '0');

  /** what a Foldbase holds: a short fingerprint of each record. Sent in pieces, so that a long log still goes */
  const marks = async (E) => Promise.all(E.viewAll().map(async (e) => (await sha(String(e.id))).slice(0, 12))), PIECE = 2000, wanted_ = new Map();

  const passkey = (id) => (/^[0-9a-f]{32}$/.test(String(id)) && (main.ownRead().get(`passkey:${id}`) || ((state && state.passkeys) || {})[id])) || null;   // regex-ok: id format
  const password = () => main.ownRead().get('password') || (state && state.password) || null;
  /** what is left to guess: over this link since its last success (its log says), and today */
  const left = (E) => { const mine = ours(E), last = mine.findLastIndex((e) => e.body.t === 'way'); state.day = state.day.filter((t) => now() - t < DAY); return Math.min(GUESSES - mine.slice(last + 1).filter((e) => e.body.t === 'answer').length, GUESSES_DAY - state.day.length); };
  async function wayIn() {
    const others = main.role !== 'guest' && main.ownDevices().others.length > 0;
    if (main.role === 'guest' && main.ownDevices().others.length) throw stop('OTHERS');
    return others ? main.deviceLink({ routes, name: 'Device' }) : main.ownLink({ routes, refreshable: true });   // with other people in, a way in of its own: two that came by the same one would show as one person's
  }

  /** the asked device's side of a merge: whatever the other end said that has not been dealt with */
  async function heed(id) {
    const E = await engine(id), r = rec(id), said = theirs(E), mine = ours(E); let at; try { at = place(E, false); } catch (e) { return; }
    const dealt = (t, k) => mine.some((e) => e.body.t === t && e.body.id === k.id && (k.i === undefined || e.body.i === k.i));
    const once = (t) => { const seen = new Set(); return said.filter((e) => e.body.t === t && typeof e.body.id === 'string' && !seen.has(`${e.body.id}|${e.body.i}`) && seen.add(`${e.body.id}|${e.body.i}`)); };   // the first of each: one said again is the same one
    const wants = once('want'), ended = (k) => dealt('no', k) || dealt('way', k);
    for (const e of wants) {
      const w = e.body; if (typeof w.n !== 'string' || ended(w)) continue;
      if (!dealt('open', w)) {
        if (left(E) <= 0) { await say(E, { t: 'no', id: w.id, why: 'TOO_MANY' }); continue; }
        const c = mine.filter((x) => x.body.t === 'hello' || x.body.t === 'open').at(-1); if (!c) continue;
        await say(E, { t: 'open', id: w.id, r: await numberFor(E, c.body.c), ...(await promise(E)) });
      }
      const o = ours(E).find((x) => x.body.t === 'open' && x.body.id === w.id), fn = asks.get(id);
      if (!fn || held.has(w.id) || dealt('ready', w) || Date.now() - e.ts > waitMs) continue;
      const verdict = { stage: null }; let end; verdict.outcome = new Promise((r) => { end = r; });
      held.set(w.id, { yes: false, end, verdict });
      const settle = (body) => turn(id, async () => { if (!dealt2(E, w.id)) await say(E, body); });
      Promise.resolve(fn({
        id: w.id, number: await figures(at, w.id, w.n, o.body.r), get needsPassword() { return !password(); },
        /** how it ended, on this device that showed the code: { ok, records, missing, unsent } or { ok: false, why } */
        outcome: verdict.outcome, onStage: (f) => { verdict.stage = f; },
        yes: async () => { if (!password()) throw fail('NO_PASSWORD', 'Make a password first.'); await main.settle(); const h0 = held.get(w.id); if (h0) h0.want = await marks(main); await settle({ t: 'ready', id: w.id }); const h = held.get(w.id); if (h) h.yes = true; watch(id); },
        no: async () => { await settle({ t: 'no', id: w.id, why: 'NO' }); held.delete(w.id); },
      })).catch(() => {});
    }
    for (const e of once('ask')) {
      const { id: k, i, m } = e.body, h = held.get(k); if (!h || !h.yes || ended(e.body) || dealt('answer', e.body)) continue;
      if (left(E) <= 0) { await say(E, { t: 'no', id: k, why: 'TOO_MANY' }); h.end({ ok: false, why: SAID.TOO_MANY }); continue; }
      if (h.verdict.stage) h.verdict.stage('password');
      state.day.push(now()); await save();   // counted before it is answered
      try { h.answer = await M.answer(password(), m, at); h.i = i; await say(E, { t: 'answer', id: k, i, m: h.answer.msg, left: left(E) - 1 }); } catch (x) { await say(E, { t: 'no', id: k, why: 'CANT' }); }
    }
    for (const e of once('proof')) {
      const { id: k, i, m } = e.body, h = held.get(k); if (!h || !h.answer || h.i !== i || ended(e.body)) continue; const a = h.answer; h.answer = null; let key;
      try { key = await M.accept(a, m); } catch (x) { continue; }   // not the password, or changed on the way
      try { await main.settle(); await main.syncOnce().catch(() => {});   // what is here is at a relay before the other device goes to look
        await say(E, { t: 'way', id: k, box: await M.sealWith(key, 'way', JSON.stringify({ link: await wayIn(), root: main.rootPub, extra: await extra().catch(() => null) })) }); h.key = key; state.day = []; await save(); if (h.verdict.stage) h.verdict.stage('copying'); } catch (x) { await say(E, { t: 'no', id: k, why: x.code === 'OTHERS' ? 'OTHERS' : 'CANT' }); }
    }
    for (const e of once('failed')) { const h = held.get(e.body.id); if (h && h.yes) h.end({ ok: false, why: String(e.body.why || SAID.CANT).slice(0, 200) }); }
    for (const e of once('joined')) {
      const h = held.get(e.body.id); if (!h || !h.key || h.met) continue;
      try { const j = JSON.parse(await M.openWith(h.key, 'joined', e.body.box)); await main.syncOnce(); if (!main.members().some((x) => x.pub === j.pub)) continue;
        const got = once('have').filter((x) => x.body.id === e.body.id); if (got.length < (j.pieces || 0)) continue;
        const has = new Set(); for (const x of got) for (const m of JSON.parse(await M.openWith(h.key, 'have', x.body.box))) has.add(m);
        if (main.role !== 'guest' && await main.verifyMember(j.pub, j.code)) await main.markMine(j.pub); h.met = true;
        const want = h.want || [], missing = want.filter((m) => !has.has(m)).length, unsent = main.fileProblems ? main.fileProblems().filter((x) => x.to === 'send').length : 0;
        h.end(j.pieces ? { ok: !missing, records: want.length, missing, unsent } : { ok: false, why: 'The other device runs an older Foldbase, so it could not be checked.' }); await main.settle(); await main.syncOnce(); if (r.pair && people) await people.drop(r.pair).catch(() => {}); await forget(id); } catch (x) { /* looked at again */ }
      return;
    }
    await talks(id, E, r, said, mine).catch(() => {});   // looked at again
    // the other end took one of its devices out: the link goes on under new keys
    const moved = said.filter((e) => e.body.t === 'move').at(-1); if (moved && !r.gone) { try { await follow(r, await E.openSealed(moved.body.sealed), await secretOf(E)); } catch (x) { /* looked at again */ } }
  }
  /** the talk that goes with this link: begun by either end, or by both at once, and then the one whose key sorts first is followed */
  async function talks(id, E, r, said, mine) {
    if (!people) return; const o = otherOf(E), t = said.find((e) => e.body.t === 'talk'), h = said.filter((e) => e.body.t === 'heard').at(-1), began = mine.some((e) => e.body.t === 'talk');
    if (t && !mine.some((e) => e.body.t === 'heard') && !(began && E.devicePub < o.pub)) {
      const got = await people.join(await E.openSealed(t.body.sealed), { name: r.label || '' }), was = r.pair; await say(E, { t: 'heard', sealed: await E.sealFor(o.box, got.text) });
      await change(id, (x) => { x.pair = got.id; }); if (was && was !== got.id) await people.drop(was);
    }
    if (h && began && r.pair && !r.met) { await people.learn(r.pair, await E.openSealed(h.body.sealed)); r.met = true; await save(); }
  }
  const dealt2 = (E, k) => ours(E).some((e) => e.body.id === k && ['ready', 'no', 'way'].includes(e.body.t));
  /** look at a link again and again while someone is asked something over it */
  function watch(id) {
    if (looks.has(id)) return; const end = Date.now() + waitMs; looks.set(id, true);
    (async () => { while (!shut && Date.now() < end && state.links.some((x) => x.id === id && !x.gone)) { try { const E = await engine(id); await turn(id, async () => { await E.syncOnce(); await heed(id); }); } catch (e) { /* not reachable this time */ } await pause(lookMs); } looks.delete(id); })();
  }

  async function forget(id) {   // on this device: the store goes with it
    const r = state.links.find((x) => x.id === id); if (!r) return; r.gone = true; r.rev = (r.rev || 0) + 1; delete r.adopt; state.past = [...(state.past || []).filter((x) => x !== id), id].slice(-200); await save(); await tell(r);
    const E = await engines.get(id); engines.delete(id); if (E) { try { E.close(); } catch (e) { /* closed */ } } await dropLink(r.name); state.links = state.links.filter((x) => x !== r || listed()); await save();
  }
  const fresh = (E, name, o = {}) => ({ id: E.rootPub, name, at: now(), shared: [], rev: 1, ...o });
  /** alone with the other end: only one came in, the door is shut, and the key is one the code never held */
  async function closeDoor(E) {
    for (const end = Date.now() + waitMs; ;) {
      await E.syncOnce(); const in_ = E.devices(); if (in_.length > 1) throw stop('TWICE');
      if (in_.length === 1 && in_[0].ready) break; if (shut || Date.now() > end) throw stop('LATE'); await pause(lookMs);
    }
    await E.syncOnce(); await E.rotateKeys(); if (E.devices().length !== 1) throw stop('TWICE');
    // A straight connection shows each side the other's address, so it was for meeting only: turn it off when a relay place is there to carry what follows. Where no relay took the link (a full or busy one), keep the straight connection, or the steps after this never arrive.
    const relaysOk = E.routeList().some((r) => r.ok === true && !String(r.uri).startsWith('webrtc:')), straight = E.directPeers().length > 0;
    if ((!straight || relaysOk) && E.shareRoutes().some((u) => !u.startsWith('webrtc:'))) await E.setDirect(false);
    await hello(E);
  }

  // ---- the person's other devices: the same links, by the sealed list ----
  const listed = () => main.ownDevices().own.length > 0 || main.ownRead().size > 0;
  async function tell(r) {
    if (!listed() || r.next) return; const v = r.gone ? { id: r.id, rev: r.rev, gone: true } : { id: r.id, rev: r.rev, at: r.at, label: r.label || '', shared: r.shared, ...(r.pair ? { pair: r.pair } : {}), identity: r.adopt || (await (await engine(r.id)).exportIdentity()) };
    const was = main.ownRead().get(`link:${r.id}`); if (was && was.rev >= v.rev) return;
    try { await main.ownSay(`link:${r.id}`, v); } catch (e) { if (!['OTHERS', 'NOT_OWN', 'READ_ONLY'].includes(e.code)) throw e; r.alone = true; }   // it stays on this device only
  }
  async function hear() {
    for (const [k, v] of main.ownRead()) {
      if (!k.startsWith('link:') || !v || !v.id) continue; const r = state.links.find((x) => x.id === v.id);
      if (!r) { if (!v.gone) state.links.push({ id: v.id, name: `link-${random(8)}`, pass: random(32), at: v.at, label: v.label, shared: v.shared || [], ...(v.pair ? { pair: v.pair } : {}), rev: v.rev, adopt: v.identity }); } else if (v.rev > (r.rev || 0)) { if (v.gone) { await forget(r.id); continue; } r.rev = v.rev; r.label = v.label; r.shared = v.shared || []; if (v.pair) r.pair = v.pair; }
    }
    await save();
  }
  async function change(id, work) { await load(); const r = rec(id); work(r); r.rev = (r.rev || 0) + 1; await save(); await tell(r); return r; }

  /** `r`: the link this one takes the place of, if any. `secret`: what only this person's devices hold */
  async function follow(r, text, secret, more = {}) {
    const { link } = JSON.parse(text), root = parseJoin(link).root; if (state.links.some((x) => x.id === root)) { if (r) await forget(r.id); return; }   // another of the person's devices was quicker
    const name = `link-${random(8)}`, pass = random(32), E = await openLink(name, { ...NEVER, pass, join: link, as: await asFrom(secret, link) }); await E.syncOnce();
    const next = fresh(E, name, { pass, label: (r || {}).label || '', shared: (r || {}).shared || [], ...(r && r.pair ? { pair: r.pair } : {}), ...more }); engines.set(next.id, Promise.resolve(E)); state.links.push(next); await save(); await hello(E).catch(() => {}); await tell(next); if (r) await forget(r.id); return next;
  }

  const C = {
    list: () => (state ? state.links : []).filter((r) => !r.gone && !r.next).map(({ pass, adopt, ...r }) => ({ ...r })),
    engine, load, close() { shut = true; for (const p of engines.values()) Promise.resolve(p).then((E) => E.close(), () => {}); engines.clear(); },
    hasPassword: () => !!password(),
    /** the Foldbase password: what it is checked against is kept, not the password */
    async setPassword(text) { await load(); const v = await M.makeRecord(text); try { await main.ownSay('password', v); delete state.password; } catch (e) { if (!['OTHERS', 'NOT_OWN'].includes(e.code)) throw e; state.password = v; } await save(); return v; },
    /** a passkey that may sign in a device being added (keylogin.mjs mergeOf): kept as the password is, as something to check against */
    async setPasskey({ id, password: p }) { await load(); const v = await M.makeRecord(p); try { await main.ownSay(`passkey:${id}`, v); } catch (e) { if (!['OTHERS', 'NOT_OWN'].includes(e.code)) throw e; (state.passkeys ||= {})[id] = v; await save(); } },
    /** is this the Foldbase password? The same check two devices make, with this one at both ends */
    async checkPassword(text) { await load(); const p = password(); if (!p) return false; const at = { link: main.rootPub, asker: main.devicePub, keeper: main.rootPub }, a = await M.ask(text, at), k = await M.answer(p, a.msg, at), w = await M.prove(a, k.msg); if (!w) return false; try { await M.accept(k, w.msg); return true; } catch (e) { return false; } },
    /** for a device being added by typed figures (pair-typed.mjs): the Foldbase password typed there, checked here. Every answer is one guess of the day's, counted before it is given; null when none are left */
    login: {
      answer: async (msg, at, id) => { await load(); state.day = state.day.filter((t) => now() - t < DAY); const kept = id ? passkey(id) : password(); if (id && !kept) return { unknown: true, left: GUESSES_DAY - state.day.length }; if (!kept || state.day.length >= GUESSES_DAY) return null; state.day.push(now()); await save(); return { ...await M.answer(kept, msg, at), left: GUESSES_DAY - state.day.length }; },
      passed: async () => { state.day = []; await save(); },
    },
    /** show a code: { code, sas, reply, cancel, done }. `done` gives the new link, once the other device is in and nobody else can be */
    async show({ label = '' } = {}) {
      await load(); const name = `link-${random(8)}`, pass = random(32), E = await openLink(name, { ...NEVER, pass }); let over = false;
      const drop = async () => { try { E.close(); } catch (e) { /* closed */ } await dropLink(name); };
      try {
        await E.beDm(1); const shown = await E.besideStart({ routes }); shown.done.catch(() => {});
        const done = (async () => { try { await Promise.race([shown.done, (async () => { while (!over && !shut && !E.devices().length) await pause(lookMs); })()]); if (over) throw stop('GONE'); await closeDoor(E); const r = fresh(E, name, { pass, label }); engines.set(r.id, Promise.resolve(E)); state.links.push(r); await save(); await tell(r); return { ...r }; } catch (e) { if (!over) { over = true; await drop(); } throw e; } })(); done.catch(() => {});
        return { code: shown.code, sas: shown.sas, reply: shown.reply, done, engine: E, cancel: () => { if (!over) { over = true; shown.cancel(); drop().catch(() => {}); } } };
      } catch (e) { await drop(); throw e; }
    },
    /** take a code shown by another device. `shown(text)`: the code to show back, where the two have no other way */
    async take(text, { shown = () => {}, label = '', waitMs: ms = waitMs } = {}) {
      await load(); const i = readInvite(text), link = i ? i.link : text, name = `link-${random(8)}`, pass = random(32); let E = null;
      try {
        E = await openLink(name, { ...NEVER, pass, join: link, ...(i ? { beside: { text, shown, waitMs: ms } } : {}) });
        try { await until(E, (s) => s.some((e) => e.body.t === 'hello'), ms); } catch (e) { throw e.code === 'LATE' ? stop('USED') : e; }   // the greeting is under the key made once the door was shut
        if (E.shareRoutes().some((u) => !u.startsWith('webrtc:'))) await E.setDirect(false);
        await hello(E); const r = fresh(E, name, { pass, label }); engines.set(r.id, Promise.resolve(E)); state.links.push(r); await save(); await tell(r); return { ...r };
      } catch (e) { if (E) { try { E.close(); } catch (x) { /* closed */ } } await dropLink(name); throw e; }
    },
    /** be asked when the other end says "This is mine too": fn({ number, needsPassword, yes(), no() }) */
    onAsk(id, fn, { look = true } = {}) { asks.set(id, fn); if (look) load().then(() => watch(id)); return () => asks.delete(id); },   // `look: false`: heard at the next tend(), not asked for every moment
    /** "This is mine too", on the device that is to join the other's Foldbase. `password({ wrong, left })` gives what the person typed, or null to stop. -> { link, root, key, id } */
    async merge(id, { password: typed, number = () => {} }) {
      const E = await engine(id), at = place(E, true), k = random(16), n = random(16); wanted_.set(id, k);
      const promised = await until(E, (s) => s.filter((e) => e.body.t === 'hello' || e.body.t === 'open').at(-1)); await say(E, { t: 'want', id: k, n });
      const of = (s, ...t) => s.find((e) => e.body.id === k && t.includes(e.body.t)), noOr = (e) => { if (e && e.body.t === 'no') throw stop(SAID[e.body.why] ? e.body.why : 'CANT'); return e; };
      const o = noOr(await until(E, (s) => of(s, 'open', 'no'))); if (await sha(String(o.body.r)) !== promised.body.h) throw stop('CANT');
      number(await figures(at, k, n, o.body.r)); noOr(await until(E, (s) => of(s, 'ready', 'no')));
      for (let i = 0, tries; ; i++) {
        if (tries !== undefined && tries <= 0) throw stop('TOO_MANY');
        const pw = await typed({ wrong: i > 0, left: tries }); if (pw == null) { throw stop('GONE'); }
        const a = await M.ask(pw, at); await say(E, { t: 'ask', id: k, i, m: a.msg });
        const r = noOr(await until(E, (s) => of(s, 'no') || s.find((e) => e.body.t === 'answer' && e.body.id === k && e.body.i === i))); tries = Number(r.body.left);
        const p = await M.prove(a, r.body.m); if (!p) continue;
        await say(E, { t: 'proof', id: k, i, m: p.msg }); const w = noOr(await until(E, (s) => of(s, 'way', 'no'))); return { ...JSON.parse(await M.openWith(p.key, 'way', w.body.box)), key: p.key, id: k };
      }
    },
    /** the new device is in (`joined`: its engine there): the first one is told its key, and this link, which now has the same person at both ends, goes */
    async merged(id, r, joined) {
      const E = await engine(id); await joined.syncOnce(); const all = await marks(joined), pieces = Math.max(1, Math.ceil(all.length / PIECE));
      for (let i = 0; i < pieces; i++) await say(E, { t: 'have', id: r.id, i, box: await M.sealWith(r.key, 'have', JSON.stringify(all.slice(i * PIECE, (i + 1) * PIECE))) });
      await say(E, { t: 'joined', id: r.id, box: await M.sealWith(r.key, 'joined', JSON.stringify({ pub: joined.devicePub, code: await joined.myCode(), pieces })) });
    },
    /** "This is mine too" stopped on this device: the one that showed the code is told why */
    async failed(id, why) { const k = wanted_.get(id); if (!k) return; const E = await engine(id); await say(E, { t: 'failed', id: k, why: String(why).slice(0, 200) }); },
    /** this device's links, for the Foldbase it goes on in after a merge; `not`: the one it merged over */
    async carry(not) { await load(); const out = []; for (const r of state.links) if (!r.gone && r.id !== not) out.push({ ...r, rev: (r.rev || 0) + 1 }); return out; },
    async takeOver(links) { await load(); for (const r of links) if (!state.links.some((x) => x.id === r.id)) state.links.push(r); await save(); },

    givable: () => givable(main),
    share: (id, item) => change(id, (r) => { if (!r.shared.some((x) => same(x, item))) r.shared.push(item); }),
    unshare: (id, item) => change(id, (r) => { r.shared = r.shared.filter((x) => !same(x, item)); }),
    rename: (id, label) => change(id, (r) => { r.label = String(label || '').slice(0, 60); }),
    // ---- a person: one talk and one link ----
    /** this end is a person, not a device of one's own: they get a talk in Messages */
    async befriend(id) { await load(); const r = rec(id); if (!people || r.pair) return r.pair || null; const E = await engine(id), o = otherOf(E); if (!o) throw stop('GONE');
      return turn(id, async () => { if (r.pair) return r.pair; const p = await people.propose({ name: r.label || '' }); await change(id, (x) => { x.pair = p.id; }); await say(E, { t: 'talk', sealed: await E.sealFor(o.box, p.text) }); return p.id; }); },
    ofPair: (pair) => C.list().find((r) => r.pair === pair) || null,
    /** the link with somebody met by an invite, made when it is first needed. `send(card)` takes the way in to them over the talk */
    async forPair(pair, { send, after = 0 }) {
      await load(); const had = C.ofPair(pair); if (had) return had;
      const name = `link-${random(8)}`, pass = random(32), E = await openLink(name, { ...NEVER, pass }); await E.beDm(1); const link = await E.share({ routes, edit: true, until: null, soon: true });
      const r = fresh(E, name, { pass, pair }); engines.set(r.id, Promise.resolve(E)); state.links.push(r); await save(); await hello(E); await tell(r); await send({ k: 'link', link, n: Math.max(now(), after + 1) }); return { ...r };
    },
    /** the ways in that came and went over a talk ({ mine, card }): the newest is the one both use */
    async fromPair(pair, sent, secret) {
      await load(); const ways = sent.map((m) => { try { return { mine: m.mine, link: m.card.link, n: m.card.n || 0, root: parseJoin(m.card.link).root }; } catch (e) { return null; } }).filter(Boolean).sort((a, b) => a.n - b.n || (a.root < b.root ? -1 : 1)), w = ways.at(-1);
      if (!w || w.mine || !secret || (state.past || []).includes(w.root) || state.links.some((r) => r.id === w.root) || main.ownRead().get(`link:${w.root}`)) return null;
      return follow(state.links.find((r) => r.pair === pair && !r.gone) || null, JSON.stringify({ link: w.link }), unhex(secret), { pair });
    },
    /** send one thing: share it, copy it over and put it at the relay, so that it is there when the other end looks, this device open or not. -> { src, kind, title } */
    async give(id, item) {
      await main.settle();   // what was just added counts only once it is signed
      const thing = givable(main).find((x) => same(x, item)); if (!thing) throw fail('NOT_HERE', 'That can\u2019t be sent.');
      const file = item.file && main.view().find((e) => e.id === item.file);
      if (file && file.body.size > MAX_SEND) throw fail('TOO_BIG', `Over ${MAX_SEND / 1048576} MB can\u2019t be sent.`);
      if (file && !main.blobs.get(file.body.hash)) throw fail('NOT_HERE', 'That file isn\u2019t on this device.');
      await change(id, (r) => { if (!r.shared.some((x) => same(x, item))) r.shared.push(item); });
      const E = await engine(id);
      return turn(id, async () => {
        const key = await secretOf(E); await copyInto(E, main, rec(id).shared, key);
        const sent = await E.sendNow(file ? file.body.hash : null);   // done when one place has it; the others, and the rest of the pass, go on behind
        E.syncOnce().catch(() => {});
        if (file && !sent) throw fail('NOT_SENT', 'Not sent. No room, or no connection.');
        return { src: await srcOf(main, item, key), kind: thing.kind, title: thing.title };
      });
    },
    /** one thing that was sent here, brought into this Foldbase: { doc | tb | file, kind } with its ids here; null when it has not arrived */
    async receive(id, src, o = {}) {
      const E = await engine(id), find = () => { const S = fromOther(E), e = S.view().find((x) => isMade(x) && x.body.src === src); return e && (e.op !== 'file+' || S.blobs.get(e.body.hash)) ? { S, e } : null; };
      let got = find(); if (!got) { await E.takeNow(() => !!find()); got = find(); } if (!got) { await turn(id, () => E.syncOnce()); got = find(); } if (!got) return null;
      const { S, e } = got, item = e.op === 'doc+' ? { doc: e.body.id } : e.op === 'tb+' ? { tb: e.body.id } : { file: e.id }, pick = chosen([item]);
      await bringIn(main, { ...S, view: () => S.view().filter((x) => x.op === 'retract' || x.op === 'tomb+' || pick(x)) }, o); await main.settle();
      const L = main.view(), made = L.find((x) => isMade(x) && x.body.src === `${S.rootPub}:${e.id}`), gone = !made || L.some((x) => x.op === 'retract' && x.body.of === made.id);
      if (gone) return { gone: true };
      return e.op === 'doc+' ? { doc: made.body.id, kind: made.body.kind || 'doc' } : e.op === 'tb+' ? { tb: made.body.id, kind: 'table' } : { file: made.body.hash, kind: 'file' };
    },
    /** what the other end gave */
    async given(id) { return givable(fromOther(await engine(id))); },
    /** a copy of what the other end gave, in this Foldbase: it stays when they take theirs back */
    async keepCopy(id, o = {}) { const n = await bringIn(main, fromOther(await engine(id)), o); await main.settle(); return n; },
    async disconnect(id) { await load(); rec(id); await forget(id); },
    /** one of the person's devices was taken out: every link goes on under keys it does not hold. The other end follows when it next looks */
    async renew() {
      await load(); await hear();
      for (const r of state.links.filter((x) => !x.gone && !x.next)) {
        const old = await engine(r.id), o = otherOf(old); if (!o) { await forget(r.id); continue; }
        const name = `link-${random(8)}`, pass = random(32), E = await openLink(name, { ...NEVER, pass }); await E.beDm(1); const link = await E.share({ routes, edit: true, until: null });
        await say(old, { t: 'move', sealed: await old.sealFor(o.box, JSON.stringify({ link })) });
        const next = fresh(E, name, { pass, label: r.label, shared: r.shared, ...(r.pair ? { pair: r.pair } : {}) }); engines.set(next.id, Promise.resolve(E)); state.links.push(next); await save(); await hello(E); await tell(next); await forget(r.id);
      }
    },
    /** once round: what the person's other devices did, what the other ends said, what is given brought in step */
    async tend() {
      await load(); await hear();
      await Promise.all([...state.links].filter((r) => !r.gone).map(async (r) => { try {   // each link by itself: one with a slow place holds up no other
        const E = await engine(r.id); await E.syncOnce(); await turn(r.id, () => heed(r.id));   // the pass is the engine's own queue: a send does not wait behind it
        if (!state.links.some((x) => x.id === r.id && !x.gone)) return;
        await turn(r.id, async () => { const n = await copyInto(E, main, r.shared, await secretOf(E)); if (n.wrote || n.withdrew) await E.syncOnce(); }); await tell(r);
      } catch (e) { r.error = e.message; } }));
    },
  };
  return C;
}
