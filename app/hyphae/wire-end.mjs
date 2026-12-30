// wire-end.mjs: a node's end of the person's own network (wire.mjs). It keeps this device's card in the sealed list, reads the others', and leaves the plan in a file for the administrator's part (wire-up.mjs) to carry
// out. It runs as the person, never as administrator, and starts no program. On a hub it also runs the meeting point (wire-relay.mjs). Node only.
//
// IT IS ON BY ITSELF, once the administrator's part is there (`sudo wireguard.mjs install`, once): that is somebody at the computer. Until then this device says nothing and leaves no plan.
// What it is on WITH is nothing: no service here can be reached until someone at the computer names it (`on --open`). That is a file beside the node, never an entry in the log, so no other device can open one by syncing.
// The WireGuard key and the halves of the pairs' secrets are kept with the node's other keys, sealed. The plan holds this device's key and the pairs' secrets in the open, in a file only this user can read,
// because the program that needs them is another one; it is emptied when this is turned off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import * as W from './wire.mjs';
import { wireRelay } from './wire-relay.mjs';
import { told } from './wire-up.mjs';

export const LOOK_MS = 2000, TOUCH_MS = 60_000, LAN_MS = 10 * 60_000;   // typed gaps: hand-set. LAN_MS: how often a move to another house may be told
export const planFile = (dir) => path.join(path.resolve(dir), 'wireguard-plan.json');
const setFile = (dir) => path.join(dir, 'wireguard.json');
const put = (file, o) => { const t = `${file}.${process.pid}`; fs.writeFileSync(t, JSON.stringify(o) + '\n', { mode: 0o600 }); fs.renameSync(t, file); };

/** what this computer was told: { on, open: ['22'], hub: host | null, listen }. No file: on, with nothing let in. A broken one, or anything unknown in it: off */
export function settings(dir) {
  const off = { on: false, open: [], hub: null, listen: W.LISTEN };
  let text; try { text = fs.readFileSync(setFile(dir), 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { ...off, on: true } : off; }
  try {
    const o = JSON.parse(text);
    if (o.on !== true || !Array.isArray(o.open) || !o.open.every((s) => typeof s === 'string' && W.service(s)) || !(o.hub === null || W.isHost(o.hub)) || !W.isPort(o.listen)) return off;
    return { on: true, open: o.open, hub: o.hub, listen: o.listen };
  } catch { return off; }
}
export function turnOn(dir, { open = [], hub = null, listen = W.LISTEN } = {}) {
  const bad = open.filter((s) => !W.service(s)); if (bad.length) throw new Error(`not a service: ${bad.join(', ')}. A port, such as 22 or 53/udp`);
  if (hub !== null && !W.isHost(hub)) throw new Error('--hub takes the public address of this computer, or its name');
  if (!W.isPort(listen) || (hub && listen >= W.FIRST_PORT && listen < W.FIRST_PORT + W.MOST_PAIRS)) throw new Error('--listen takes a port, outside those a hub keeps for others');
  put(setFile(dir), { on: true, open: [...new Set(open.map(String))], hub, listen });
}
export const turnOff = (dir) => put(setFile(dir), { on: false });

/* ONLY THIS WAY (`wireguard.mjs require on`, off unless said): this person's devices reach this computer, and it reaches them, over WireGuard or not at all: the other lines between devices (remote-end.mjs, and the way out for
   browsing) are refused. It is one file for the whole login, since the node and the desktop app keep folders of their own. No file: not required. A file that cannot be read, or says anything but a plain no: required.
   The sealed log still travels by its own routes: the keys, and the news that a device was put out, come that way. */
const needFile = () => process.env.FOLDBASE_WIREGUARD_ONLY_FILE || path.join(os.homedir(), '.foldbase', 'wireguard-only.json');
export function wireRequired(file = needFile()) { let t; try { t = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code !== 'ENOENT'; } try { return JSON.parse(t).required !== false; } catch { return true; } }
export function requireWire(on, file = needFile()) { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); put(file, { required: !!on }); }
export const ONLY_WIRE = 'This computer only connects over WireGuard.';

export function newWireKey() { const { privateKey } = generateKeyPairSync('x25519'), j = privateKey.export({ format: 'jwk' }), b = (s) => Buffer.from(s, 'base64url').toString('base64'); return { priv: b(j.d), pub: b(j.x) }; }
const lanNow = () => Object.entries(os.networkInterfaces()).filter(([n]) => !/^(utun|tun|tap|wg|docker|br-|veth|hyphae|bridge|vmnet)/.test(n)).flatMap(([, l]) => l).filter((i) => i.family === 'IPv4' && !i.internal && W.isHome(i.address)).map((i) => i.address).sort().slice(0, W.MOST_LAN);   // regex-ok: names of made-up network cards

/** the engine's refusals to write to the sealed list: a device that joined may not while other people are in the Foldbase, for that would show them whose it is */
const CANNOT = ['OTHERS', 'NOT_OWN', 'READ_ONLY'];

/**
 * cfg: { dir, space, acct(): the account's id or null, own(): its active devices, by key; ready?(): is the administrator's part there, for this node; log?, lan?, clock?, lookMs?, relay? } -> { look(), stop(), now() }
 * `space` is the person's own Foldbase (engine): devicePub, signStatement, members, sealFor, openSealed, ownRead, ownSay, heldNote, holdNote.
 */
export function wireEnd({ dir, space, acct: account, own, ready = () => told()?.for === planFile(dir), log = () => {}, lan = lanNow, clock = Date.now, lookMs = LOOK_MS, relay = wireRelay({ log }) }) {
  const me = space.devicePub, name = W.cardName(me), file = planFile(dir), opened = new Map();
  let line = Promise.resolve(), stopped = false, last = '', touched = 0, said = '', facts = { on: false, devices: [] };
  const tell = (t) => { if (t !== said) { said = t; if (t) log(t); } };
  const leave = (p) => { const text = JSON.stringify(p); if (text !== last || !fs.existsSync(file)) { put(file, p); last = text; touched = clock(); } else if (clock() - touched >= TOUCH_MS) { const t = new Date(); fs.utimesSync(file, t, t); touched = clock(); } };
  const unsigned = (c) => { if (!c) return ''; const { at, sig, ...rest } = c; return JSON.stringify(W.sorted(rest)); };

  async function off() {
    if (fs.existsSync(file)) leave({ v: 1, on: false }); await relay.set([]); facts = { on: false, devices: [] };
    if (space.ownRead().get(name)) await space.ownSay(name, null).catch((e) => { if (!CANNOT.includes(e.code)) throw e; });
  }
  async function pass() {
    const set = settings(dir), acct = account(), active = new Set(own()); if (!set.on || !acct || !active.has(me)) return off();
    const up = ready(); if (!up && !set.hub) { if (fs.existsSync(file)) leave({ v: 1, on: false }); await relay.set([]); facts = { on: true, waiting: true, devices: [] }; return; }   // a hub passes the others' packets on with no tunnel of its own
    const others = [...active].filter((d) => d !== me), box = new Map(space.members().map((m) => [m.pub, m.box])), read = space.ownRead();
    const cards = new Map(); for (const d of others) { const c = W.readCard(acct, d, read.get(W.cardName(d))); if (c) cards.set(d, c); }

    // this device's key, its half for each of the others (a new one when a device comes with another key to be written to with), and on a hub the ports. Kept before anything of it is told
    const had = await space.heldNote('wire'), keep = had && had.acct === acct ? had : { acct, key: newWireKey(), halves: {}, ports: {} }; let changed = keep !== had;
    for (const d of Object.keys(keep.halves)) if (!active.has(d)) { delete keep.halves[d]; changed = true; }
    for (const d of others) {
      const b = box.get(d); if (!b || keep.halves[d]?.box === b) continue;
      const half = W.newHalf(); keep.halves[d] = { half, box: b, wrap: await space.sealFor(b, W.halfText(acct, me, d, half)) }; changed = true;
    }
    if (set.hub) { const ports = W.portsFor(others.filter((d) => !cards.get(d)?.hub), keep.ports); if (JSON.stringify(W.sorted(ports)) !== JSON.stringify(W.sorted(keep.ports))) { keep.ports = ports; changed = true; } }
    if (changed) await space.holdNote('wire', keep);

    const mine = read.get(name), next = { device: me, wg: keep.key.pub, listen: set.listen, lan: lan(), hub: set.hub ? { host: set.hub, pairs: keep.ports } : null, halves: Object.fromEntries(Object.entries(keep.halves).map(([d, h]) => [d, h.wrap])) };
    const before = W.readCard(acct, me, mine), moved = before && unsigned({ ...before, lan: next.lan }) === unsigned({ v: 1, ...next });   // only the house changed, or nothing did
    let card = before, cannot = '';
    if (!before || (!moved || clock() - before.at >= LAN_MS) && unsigned(before) !== unsigned({ v: 1, ...next })) {
      card = W.makeCard(acct, { ...next, at: Math.max(clock(), (before?.at || 0) + 1) }, (t) => space.signStatement(t));
      try { await space.ownSay(name, card); } catch (e) { if (!before || !CANNOT.includes(e.code)) throw e; card = before; cannot = e.message; }   // what it said before still stands, and who is in and who is out goes on below: a device put out must not stay in because this one may not write
    }
    cards.set(me, card);

    const secrets = new Map(), waiting = [];
    for (const d of others) {
      const w = cards.get(d)?.halves[me], own2 = keep.halves[d]; let half = null;
      if (w && own2) { const k = JSON.stringify(w); if (!opened.has(k)) { let t = null; try { t = W.halfFrom(await space.openSealed(w), acct, d, me); } catch { /* not for this key: they will make another */ } opened.set(k, t); } half = opened.get(k); }
      if (half) secrets.set(d, W.pairSecret(acct, me, own2.half, d, half)); else waiting.push(d);
    }
    if (stopped) return;
    if (JSON.stringify(settings(dir)) !== JSON.stringify(set) || !own().includes(me)) return off();   // turned off, or put out, while this ran
    if (!up) { if (fs.existsSync(file)) leave({ v: 1, on: false }); } else leave(W.plan({ acct, me, privateKey: keep.key.priv, listen: set.listen, open: set.open, cards, secrets }));
    const ports = !set.hub ? [] : others.flatMap((a) => others.filter((b) => b > a).map((b) => ({ port: keep.ports[W.pairOf(a, b)], keys: [cards.get(a)?.wg, cards.get(b)?.wg] }))).filter((p) => p.port && p.keys[0] && p.keys[1] && p.keys[0] !== p.keys[1]);
    await relay.set(ports);
    facts = { on: true, address: W.addressOf(acct, me), hub: set.hub, open: set.open, relay: relay.state(), devices: others.map((d) => ({ device: d, address: W.addressOf(acct, d), ready: secrets.has(d), hub: !!cards.get(d)?.hub })) };
    tell(cannot && `wireguard: a change here was not told to your other devices: ${cannot}`);
  }
  const look = () => { const p = line.then(() => (stopped ? undefined : pass())).catch((e) => tell(`wireguard: ${e.message}`)); line = p; return p; };
  const timer = setInterval(look, lookMs); timer.unref?.(); look();
  /** the node is ending: the tunnel goes with it, or a device put out meanwhile would still be let in */
  return { look, now: () => facts, async stop() { stopped = true; clearInterval(timer); await line; try { if (fs.existsSync(file)) put(file, { v: 1, on: false }); } catch { /* the folder is gone */ } await relay.close(); } };
}
