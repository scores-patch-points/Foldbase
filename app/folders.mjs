// folders.mjs: SHARED FOLDERS (FOLDER-KEYS-2026-12-30.md). Each is a small Foldbase of its own: its own log, key, relay box and people. Somebody let into one gets that folder's key and nothing that leads to the maker's Foldbase
// or to another folder. This first version: a folder starts empty, things are COPIED in, and an original is never taken out or changed.
//
// It is opened as any other Foldbase is, in a frame of its own, so nothing in it is ever mixed with one's own things by its id.
// This file has no screen and no storage: `openLink(name, options)` opens an engine, `keep` holds this device's list, sealed by whoever gives it (as in connect.mjs).
import { copyInto, givable, isMade, same, srcOf } from './connect-copy.mjs';
import { bringIn, deadOf } from './google-one.mjs';
import { LANES } from './limits.mjs';
import { parseJoin } from './engine.mjs';
import { keyFromSeed, signBytes, verifyBytes } from './vendor/pharos/identity.mjs';

// WHOSE DEVICE DOES WHAT. The key is changed by the device that made the folder and by no other: a second copy of the maker does not follow a change of key (engine.mjs followRekey), so the person's other devices are let in beside
// it, all as one member, and the maker says whose that member is. Of a folder somebody else made, all of a person's devices are the one member that came in.

/** how every engine of a folder is opened, here and in its frame: none changes the key by itself */
export const NEVER = Object.freeze({ eras: { everyMs: Infinity }, rotation: { everyMs: 0 }, holdEverything: true });
export const isFolder = (name) => /^folder-[0-9a-f]{16}$/.test(String(name || ''));   // regex-ok: our own name for a folder's store
const DB = 'w1';   // the database every Foldbase starts with
const LEFT = { 'cmt+': 'comments', 'voice+': 'voice notes', 'view+': 'saved views', 'form+': 'forms' };
const HASH = /^[0-9a-f]{64}$/;   // regex-ok: a file's hash
const te = new TextEncoder(), hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const unb = (t) => Uint8Array.from(atob(t.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
/** WHO SOMEBODY IS, SAID IN A TALK AND NEVER IN THE FOLDER. A key in a folder is made for that folder, so it leads nowhere else. In their own talk with this person (pairs.mjs) they say which one is theirs, signed by that key
 *  for this folder and this talk: nobody can claim somebody else's key, or pass on what was said in another talk. */
const claimMsg = (f, talk, key) => te.encode(JSON.stringify(['foldbase-folder-member/1', f, talk, key]));
const stop = (code, message) => Object.assign(new Error(message), { code });
const short = (t) => String(t || '').trim().slice(0, 60);
const hashes = (v, out) => { if (typeof v === 'string') { if (HASH.test(v)) out.add(v); } else if (v && typeof v === 'object') for (const x of Object.values(v)) hashes(x, out); return out; };

/** what one thing is made of: { items: it and the files inside it, left: the words for what a copy does not carry } */
export function partsOf(S, item) {
  const L = S.view(), dead = deadOf(L), live = L.filter((e) => e.body && e.ok !== false && !dead.has(e.id)), id = item.doc || item.tb, left = new Set(), items = [item], inside = new Set();
  if (id) for (const e of live) {
    const b = e.body; if ((item.doc ? b.doc : b.tb) !== id && !(isMade(e) && b.id === id)) continue;
    if (LEFT[e.op]) { left.add(LEFT[e.op]); continue; }
    if (e.op === 'fld+' && b.to && b.to !== id) left.add('links to other tables');
    hashes(b, inside);
  }
  for (const e of live) if (e.op === 'file+' && inside.has(e.body.hash)) { items.push({ file: e.id }); inside.delete(e.body.hash); }
  return { items, left: [...left] };
}

export function makeFolders({ main, openLink, dropLink = async () => {}, routes, keep, me = () => '', now = () => Date.now(), onChange = () => {} }) {
  let state = null, shut = false; const engines = new Map(), busy = new Map();
  const load = async () => { state ||= { folders: [], past: [], ...(await keep.get()) }; return state; }, save = async () => { await keep.set(state); onChange(); };
  const rec = (id) => { const r = state && state.folders.find((x) => x.id === id && !x.gone); if (!r) throw stop('GONE', 'That folder is gone.'); return r; };
  const turn = (id, work) => { const p = (busy.get(id) || Promise.resolve()).then(work); busy.set(id, p.catch(() => {})); return p; };
  async function engine(id) {
    await load(); const r = rec(id); if (engines.has(id)) return engines.get(id);
    const opening = r.way ? enter(r.name, r.pass, r.way, r.as) : openLink(r.name, { ...NEVER, pass: r.pass, ...(r.adopt ? { adopt: r.adopt } : {}) }); engines.set(id, opening);
    try { const E = await opening; if (r.adopt || r.way) { delete r.adopt; delete r.way; await save(); } return E; } catch (e) { engines.delete(id); if (r.way) r.name = `folder-${random(8)}`; throw e; }
  }
  /** come in by a link, or leave nothing behind */
  async function enter(name, pass, link, as) {
    let E; try { E = await openLink(name, { ...NEVER, pass, join: link, as }); await E.syncOnce(); if (makerOf(E)) return E; } catch (e) { console.warn('folder:', (e && e.message) || e); }
    if (E) E.close(); await dropLink(name); throw stop('LATE', 'This invite is over, or there is no connection. Ask for a new one.');
  }
  const secretOf = async (E) => unb((await E.exportIdentity()).secrets['device-seed']);
  const asFrom = async (secret, root) => { const k = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), one = async (what) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(`foldbase-folder-as|${what}|${root}`)))); return { device: await one('device'), box: await one('box') }; };

  /** the maker's key here: the one the folder's root let in itself, by the grants and not by any name */
  const makerOf = (E) => { const c = E.capabilities().find((x) => x.grantedBy === E.rootPub && !String(x.writer).startsWith('guest.')); return c ? c.subject : null; };
  const said = (E, t, pub) => E.view().filter((e) => e.op === 'step+' && e.ok !== false && e.body && e.body.t === t && typeof e.body.name === 'string' && E.authors(e).includes(pub)).at(-1);
  const titleOf = (E) => { const e = said(E, 'folder', makerOf(E)); return e ? short(e.body.name) : ''; };
  const sayMe = async (E) => { const name = short(me()), was = said(E, 'me', E.devicePub); if (name && !E.mirror && (!was || was.body.name !== name)) { E.append('step+', { t: 'me', name }); await E.settle(); } };
  const peopleOf = (E) => { const maker = makerOf(E), can = new Map(); for (const c of E.capabilities()) if (c.writer !== 'guest.*' && (c.rights.includes('write') || !can.has(c.subject))) can.set(c.subject, c.rights.includes('write'));
    const own = (said(E, 'mine', maker) || { body: {} }).body.name, all = E.members(), me_ = all.some((m) => m.pub === own && m.self);
    return all.filter((m) => m.pub !== own).map((m) => ({ pub: m.pub, self: m.self || (me_ && m.pub === maker), maker: m.pub === maker, edit: m.pub === maker || can.get(m.pub) === true, name: short((said(E, 'me', m.pub) || { body: {} }).body.name) })); };

  // ---- the person's other devices: the same folders, by the sealed list, as links are (connect.mjs) ----
  const listed = () => main.ownDevices().own.length > 0 || main.ownRead().size > 0;
  async function tell(r) {
    if (!listed() || r.own) return; const k = `folder:${r.id}`, was = main.ownRead().get(k); if (was && was.rev >= r.rev) return;
    const v = r.gone ? { id: r.id, rev: r.rev, gone: true } : { id: r.id, rev: r.rev, at: r.at, title: r.title, ...(r.mine ? { way: await (await engine(r.id)).ownLink({ routes, refreshable: true }), as: r.as } : { identity: r.adopt || (await (await engine(r.id)).exportIdentity()) }) };
    try { await main.ownSay(k, v); } catch (e) { if (!['OTHERS', 'NOT_OWN', 'READ_ONLY'].includes(e.code)) throw e; r.alone = true; }   // it stays on this device only
  }
  async function hear() {
    let n = 0;
    for (const [k, v] of main.ownRead()) {
      if (!k.startsWith('folder:') || !v || !v.id) continue; const r = state.folders.find((x) => x.id === v.id);
      if (!r) { if (!v.gone && !state.past.includes(v.id)) { n++; state.folders.push({ id: v.id, name: `folder-${random(8)}`, pass: random(32), at: v.at, title: v.title, mine: false, rev: v.rev, ...(v.way ? { own: true, way: v.way, as: v.as, asOf: v.as.device } : { adopt: v.identity }) }); } }
      else if (v.gone && !r.gone) { n++; await forget(r); } else if (v.rev > r.rev) { n++; r.rev = v.rev; r.title = v.title; if (r.way && v.way) r.way = v.way;
        if (r.own && v.as && v.as.device !== r.asOf) { const E = await Promise.resolve(engines.get(r.id)).catch(() => null); engines.delete(r.id); if (E) E.close(); await dropLink(r.name); Object.assign(r, { name: `folder-${random(8)}`, way: v.way, as: v.as, asOf: v.as.device, out: false }); } }   // the maker shut the old way in (renew)
    }
    if (n) await save();
  }
  async function forget(r) {
    r.gone = true; r.rev += 1; state.past = [...state.past.filter((x) => x !== r.id), r.id].slice(-200); await tell(r).catch(() => {});
    const E = await Promise.resolve(engines.get(r.id)).catch(() => null); engines.delete(r.id); if (E) try { E.close(); } catch (e) { /* closed */ }
    await dropLink(r.name); state.folders = state.folders.filter((x) => x !== r); await save();
  }

  const F = {
    load, engine, list: () => (state ? state.folders : []).filter((r) => !r.gone).map(({ pass, adopt, way, as, asOf, door, ...r }) => ({ ...r })),
    /** what the folder's frame opens its store with, or null for a store that is not one of these */
    optionsFor(name) { const r = state && state.folders.find((x) => x.name === name && !x.gone); return r && !r.adopt && !r.way ? { passphrase: r.pass, ...NEVER } : null; },
    close() { shut = true; for (const p of engines.values()) Promise.resolve(p).then((E) => E.close(), () => {}); engines.clear(); },

    /** a new folder, with nothing in it and nobody else */
    async make(title) {
      await load(); title = short(title); if (!title) throw stop('NAME', 'Name the folder first.');
      const name = `folder-${random(8)}`, pass = random(32), as = { device: random(32), box: random(32) }, E = await openLink(name, { ...NEVER, pass });
      try { E.append('ws+', { id: DB, name: title }); E.append('space=', { name: title }); E.append('step+', { t: 'folder', name: title }); E.append('step+', { t: 'mine', name: keyFromSeed(as.device).pub }); await E.settle(); await sayMe(E); await E.ownLink({ routes, refreshable: true }); } catch (e) { E.close(); await dropLink(name); throw e; }
      const r = { id: E.rootPub, name, pass, as, title, mine: true, at: now(), rev: 1 }; engines.set(r.id, Promise.resolve(E)); state.folders.push(r); await save(); await tell(r); return F.list().find((x) => x.id === r.id);
    },
    /** a way in for ONE person. It shuts when as many have come in as were asked (`tend`), and in a week whatever happens */
    async invite(id, { edit = true } = {}) {
      const r = (await load(), rec(id)); if (!r.mine) throw stop('NOT_MAKER', r.own ? 'Do this on the device that made the folder.' : 'Only the person who made this folder can add people.');
      const E = await engine(id); return turn(id, async () => {
        const link = edit ? await E.share({ routes, edit: true }) : await E.mirrorLink({ routes });
        r.door ||= { asked: 0, had: E.devices().map((d) => d.pub) }; r.door.asked++; await save(); return link;
      });
    },
    /** come in by a way in. `secret`: what only this person's devices hold (theirs of that talk), so that two of them that take the same way in are one person there */
    async join(link, { secret = null } = {}) {
      await load(); const root = parseJoin(link).root, had = state.folders.find((x) => x.id === root && !x.gone); if (had) return F.list().find((x) => x.id === root);
      const heard = main.ownRead().get(`folder:${root}`); if (heard && !heard.gone) { await hear(); return F.list().find((x) => x.id === root); }
      const name = `folder-${random(8)}`, pass = random(32), E = await enter(name, pass, link, await asFrom(secret || crypto.getRandomValues(new Uint8Array(32)), root));
      state.past = state.past.filter((x) => x !== root);
      const r = { id: root, name, pass, title: titleOf(E) || 'Folder', mine: false, at: now(), rev: Math.max(1, (heard && heard.rev || 0) + 1) }; engines.set(root, Promise.resolve(E)); state.folders.push(r); await save();
      await sayMe(E); await E.syncOnce(); await tell(r); return F.list().find((x) => x.id === root);
    },

    givable: () => givable(main),
    /** copy one thing in. The original is only read. -> { title, left } `left`: what of it was not carried, in words */
    async copyIn(id, item) {
      await main.settle(); const thing = givable(main).find((x) => same(x, item)); if (!thing) throw stop('NOT_HERE', 'That can\u2019t be copied.');
      const { items, left } = partsOf(main, item), files = items.filter((x) => x.file).map((x) => main.view().find((e) => e.id === x.file)).filter(Boolean);
      for (const f of files) { if (f.body.size > LANES.sharedFile) throw stop('TOO_BIG', `Over ${LANES.sharedFile / 1048576} MB can\u2019t be copied: ${f.body.name}`); if (!main.blobs.get(f.body.hash)) throw stop('NOT_HERE', `Not on this device: ${f.body.name}. Open it first.`); }   // asked before anything is written
      const E = await engine(id); if (E.mirror) throw stop('VIEW', 'You can only look at this folder.');
      return turn(id, async () => {
        const key = await secretOf(E), src = await srcOf(main, item, key), was = E.view().find((e) => isMade(e) && e.body.src === src), r = rec(id);
        if (was && deadOf(E.view()).has(was.id)) throw stop('TAKEN_OUT', 'It was deleted from this folder.');
        if (was && !(r.going || []).includes(src)) throw stop('THERE', 'It is already in this folder.');   // again would lay the original's later changes over what people wrote there
        r.going = [...new Set([...(r.going || []), src])]; await save();   // one that stopped half way is finished the next time it is asked for
        await copyInto(E, main, items, key, { stay: true, ws: DB });
        const there = new Set(E.view().map((e) => e.body && e.body.src)); for (const x of items) if (!there.has(await srcOf(main, x, key))) throw stop('PART', 'Not all of it was copied. Try again.');
        for (const f of files) if (!E.blobs.get(f.body.hash)) throw stop('PART', 'Not all of it was copied. Try again.');
        r.going = r.going.filter((x) => x !== src); await save(); E.syncOnce().catch(() => {}); return { title: thing.title, left };
      });
    },
    things: async (id) => givable(await engine(id)),
    /** what this person says in a talk (`talk`: its id, the same on both sides) about who they are in the folder */
    async claim(id, talk) { const E = await engine(id), k = keyFromSeed(hex(await secretOf(E))); return { f: id, key: k.pub, g: signBytes(k.priv, claimMsg(id, talk, k.pub)) }; },
    /** everybody in it. `known`: what was said in talks (pairs.mjs vouched). `who`: the one who proved the key is theirs, or null */
    async people(id, known = []) { const L = peopleOf(await engine(id)), sure = known.filter((k) => verifyBytes(k.key, claimMsg(id, k.pair, k.key), k.g)); return L.map((p) => { const k = sure.find((x) => x.key === p.pub); return { ...p, who: k ? { pair: k.pair, name: k.name, ct: k.ct, asked: k.asked } : null }; }); },
    /** a copy of all that is in the folder, in one's own Foldbase */
    async keepCopy(id, o = {}) { const E = await engine(id), n = await bringIn(main, { rootPub: E.rootPub, blobs: E.blobs, google: null, view: () => E.view().filter((e) => e.op !== 'step+' && !(e.op === 'ws+' && e.body.id === DB)) }, o); await main.settle(); return n; },
    /** take a person out: a new key, sealed to those who stay. What they have, they keep */
    async takeOut(id, pub) { const r = (await load(), rec(id)); if (!r.mine) throw stop('NOT_MAKER', r.own ? 'Do this on the device that made the folder.' : 'Only the person who made this folder can take people out.'); const E = await engine(id); return turn(id, async () => { const n = await E.removeDevices([pub]); r.door = null; r.rev++; await save(); await tell(r); return n; }); },
    /** one of the person's own devices was taken out of their Foldbase: the folders made here get a new key and a new way in for the devices that stay. -> the names of those it cannot do that for */
    async renew() {
      await load(); const not = [];
      for (const r of state.folders.filter((x) => !x.gone && !x.out)) {
        if (!r.mine) { not.push(r.title); continue; }
        const E = await engine(r.id); await turn(r.id, async () => { const old = keyFromSeed(r.as.device).pub; r.as = { device: random(32), box: random(32) }; E.append('step+', { t: 'mine', name: keyFromSeed(r.as.device).pub }); await E.settle(); await E.removeDevices([old]); r.door = null; r.rev++; await save(); await tell(r); });
      }
      return not;
    },
    /** out of it. Its maker takes everybody out first and asks the places to forget it */
    async leave(id) {
      const r = (await load(), rec(id)); if (r.own) throw stop('NOT_MAKER', 'Delete it on the device that made it.');
      await turn(id, async () => { if (r.mine) { const E = await engine(id), all = E.devices().map((d) => d.pub); if (all.length) await E.removeDevices(all); await E.syncOnce(); for (const x of E.routeList()) await E.eraseFrom(x.uri); } });
      await forget(r);
    },
    /** once round: what the person's other devices did, who came in, whether this person was taken out */
    async tend() {
      await load(); await hear();
      await Promise.all(state.folders.filter((r) => !r.gone).map(async (r) => { try {
        if (shut) return; const E = await engine(r.id); await E.syncOnce().catch((e) => { if (e.code !== 'REMOVED') throw e; });
        await turn(r.id, async () => {
          const out = !r.mine && !!E.linkMap().removed; if (out !== !!r.out) { r.out = out; await save(); } if (out) return;
          const t = titleOf(E); if (t && t !== r.title) { r.title = t; await save(); }
          await sayMe(E);
          const d = r.door; if (!d) return; const mine = keyFromSeed(r.as.device).pub, came = E.devices().filter((x) => x.pub !== mine && !d.had.includes(x.pub)); if (came.length < d.asked || !came.every((x) => x.ready)) return;
          for (let l; (l = E.openLinks().find((x) => ['share', 'edit', 'mirror'].includes(x.kind)));) if (!(await E.endLink(l.id)).ended) break;   // only the device that asked does this: two would each make a key
          r.door = null; r.rev++; await save();
        });
        delete r.error; await tell(r);
      } catch (e) { r.error = e.message; } }));
    },
  };
  return F;
}
