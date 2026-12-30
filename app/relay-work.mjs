// relay-work.mjs: what a put into a box nobody owns costs the sender, so that one flooder cannot fill a relay for everyone. Used by the client (net.mjs) and by the three places that hold sealed bytes:
// relay.mjs, the Cloudflare Worker, and a mailbox started with --open.
//
// A relay that anyone may put into knows nothing about who is putting, and is not to learn anything: no accounts, no addresses, no cookies. So what it asks for is work: a number that, hashed with the
// put it is for, comes out with enough leading zero bits. Checking it is one hash. Finding it is 2^bits of them on average.
//
// THE RULE
//   - A put is FREE while its box stays inside the box's own allowance. A space that is already here and small is never asked for anything, however full the relay is getting.
//   - None of this is asked until the relay's immune response finds it warranted (relay-immune.mjs). Then:
//   - Starting a box, and putting past the allowance, is PAID for. The price rises with the size of the put past the allowance, and with how full the pool is.
//   - The last part of the pool is NOT SOLD: paid puts stop short of it, and what is left is for the free puts of spaces already here.
//   - A proof names the box, the object, its size and the hour. It buys that one put, at that relay's clock, and cannot be saved up or spent twice.
//
// WHAT THIS DOES NOT DO. It bounds what a sender can take for what it is willing to compute. It does not stop one with a great deal of hardware, or one that starts its boxes slowly over days. A relay
// that must hold against those has an owner key (box.mjs: only its holder starts a box), and a relay with an owner key asks nobody for work.
import { sha256 } from './vendor/pharos/core.mjs';
import { FULL_RELAY } from './limits.mjs';

export const WORK_HEADER = 'x-relay-work';
const KB = 1024, HOUR = 60 * 60 * 1000;
/**
 * typed gaps: every number here is hand-set, and none is measured against real traffic. An operator sets their own (fromVars). What the work costs was measured once, to know the order of it (exploratory,
 * 15 Dec 2026, this hash in Node 24 on one Mac at a load average near 300): 46,000 hashes a second, so the 16 bits to start a box took about 1.4 s there. A browser and an idle machine will differ.
 */
export const DEFAULTS = {
  freeBytes: 1024 * KB,   // what a box holds before a put into it costs anything
  boxBits: 16,            // starting a box, with the pool empty
  unitBytes: 64 * KB,     // past the allowance: unitBits for a put of up to this, and one bit more each time the put doubles
  unitBits: 12,
  pressureBits: 6,        // added to every price in proportion to how full the pool is: nothing when it is empty, this when it is full. boxBits + this is at most MOST_BITS, so the price of a new box never passes what a device will pay (it could reach 26 before, and a busy relay refused every new device)
  reserve: 0.2,           // the share of the pool that is not sold
  warnBoxes: 10,          // no work is asked until one source has started this many boxes in a day (relay-immune.mjs)
  warnFill: 0.5,          // or until the pool is this full. 0 asks always
};
/** typed gap: hand-set. The most a device will compute for one put (2^22 hashes on average) before it says the relay asks too much. */
export const MOST_BITS = 22;

const num = (v, d) => { if (v === undefined || v === null || v === '') return d; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
/** what a relay may ask for one put: never more than a device will compute (MOST_BITS), however full the pool or however many boxes one address has started. Asking more is refusing every device. */
export const askFor = (bits) => Math.min(MOST_BITS, Math.max(0, Math.floor(Number(bits) || 0)));
/** the settings to use: what was given, over the defaults. Anything that is not a number of zero or more is ignored. */
export const settings = (given = {}) => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, num(given[k], DEFAULTS[k])]));
/** the settings named in environment or Worker variables: <prefix>WORK_FREE_KB, WORK_BOX_BITS, WORK_UNIT_BITS, WORK_PRESSURE_BITS */
export function fromVars(vars = {}, prefix = '') {
  const get = (k) => vars[`${prefix}WORK_${k}`], kb = get('FREE_KB');
  return settings({ freeBytes: kb === undefined || kb === '' ? undefined : Number(kb) * KB, boxBits: get('BOX_BITS'), unitBits: get('UNIT_BITS'), pressureBits: get('PRESSURE_BITS'), warnBoxes: get('WARN_BOXES'), warnFill: get('WARN_FILL') });
}

/** how full the pool is, from 0 to 1: by bytes or by boxes, whichever is nearer its limit (L is limits.mjs's) */
export function fillOf(L, { total = 0, boxes = 0 }) {
  return Math.min(1, Math.max(L.totalBytes ? total / L.totalBytes : 0, L.boxes ? boxes / L.boxes : 0));
}
/** what this put is asked for, in bits; 0 is free. `used` is what its box holds now, `isNew` whether the box holds nothing, `total` and `boxes` what the whole relay holds. */
export function price(W, L, { size, isNew, used, total = 0, boxes = 0 }) {
  const past = Math.max(0, used + size - Math.max(used, W.freeBytes));
  if (!isNew && !past) return 0;
  const size_ = past ? W.unitBits + Math.ceil(Math.log2(Math.max(1, Math.ceil(past / W.unitBytes)))) : 0;
  return Math.max(isNew ? W.boxBits : 0, size_) + Math.floor(W.pressureBits * fillOf(L, { total, boxes }));
}
/** is there room for this put, given whether it had to be paid for? null when there is, else the refusal */
export function room(W, L, { size, total, paid }) {
  return paid && L.totalBytes && total + size > L.totalBytes * (1 - W.reserve) ? { status: 507, why: FULL_RELAY } : null;
}

const te = new TextEncoder();
/** the same hash, by Node's own code where this runs on Node: several times faster, which is most of what a paid put costs there */
const own = globalThis.process?.getBuiltinModule?.('node:crypto');
const quick = own ? (b) => own.createHash('sha256').update(b).digest() : sha256;
const about = ({ box, name, size, hour }) => `foldbase-work/1|${box}|${size}|${hour}|${name}|`;
function zeroBits(h) {
  let n = 0;
  for (const b of h) { if (b === 0) { n += 8; continue; } return n + Math.clz32(b) - 24; }
  return n;
}
export const hourOf = (now) => Math.floor(now / HOUR);
/** does this header pay `bits` for this very put, now? */
export function paysFor(header, { box, name, size, bits, now }) {
  if (typeof header !== 'string' || header.length > 64) return false;
  const [h, nonce, ...rest] = header.split('.'), hour = Number(h);
  if (rest.length || !nonce || !Number.isSafeInteger(hour) || Math.abs(hour - hourOf(now)) > 1) return false;
  return zeroBits(sha256(te.encode(about({ box, name, size, hour }) + nonce))) >= bits;
}
/** what a relay answers, with 428, to a put it wants work for */
export const ask = (bits, now) => JSON.stringify({ work: { bits, hour: hourOf(now) } });
export function readAsk(body) {
  try { const w = JSON.parse(body).work; return w && Number.isInteger(w.bits) && w.bits > 0 && w.bits <= 256 && Number.isSafeInteger(w.hour) ? { bits: w.bits, hour: w.hour } : null; } catch (e) { return null; }
}

const BATCH = 256;
/** try `count` numbers from `from` against one put: the first that pays `bits`, or null. In a browser the built-in hash is asked many at a time: a phone that runs JavaScript without its compiler (hardened
 *  browsers do) is 30 times slower at hashing in JavaScript, and starting one box took it from 20 seconds to minutes (measured 27 Dec 2026, Chromium with --jitless: 12,500 a second against 370,000) */
export async function search(head, bits, from, count) {
  const native = !own && globalThis.crypto?.subtle;
  for (let i = from, end = from + count; i < end;) {
    const nonces = []; for (const stop = Math.min(end, i + (native ? BATCH : 1)); i < stop; i++) nonces.push(i.toString(36));
    const hashes = native ? await Promise.all(nonces.map((x) => native.digest('SHA-256', te.encode(head + x)))) : [quick(te.encode(head + nonces[0]))];
    const at = hashes.findIndex((h) => zeroBits(native ? new Uint8Array(h) : h) >= bits);
    if (at >= 0) return { nonce: nonces[at], tried: i - from - nonces.length + at + 1 };
  }
  return { nonce: null, tried: count };
}

// In a browser the work is done off the page, on ONE of the machine's cores (relay-work-worker.mjs): nobody at the device should notice it. Four took half of a Mac with eight for minutes (30 Dec 2026).
// Measured the same day, Chrome on that Mac: four workers 612,000 hashes a second on 4.2 processors, one 252,000 on 1.1. It takes a run of numbers, and when it is done takes the next from the put that has waited
// longest for one, so that no put is ever left behind another. Where workers cannot be had (a service worker, a page from a file, an older browser), and on Node, it is done here as before.
const CHUNK = 4096, MOST_CORES = 1;   // typed gaps: hand-set
let pool;
const jobs = new Set();
function hands() {
  if (pool !== undefined) return pool;
  pool = null;
  if (own || typeof Worker !== 'function') return pool;
  try {
    pool = Array.from({ length: Math.min(MOST_CORES, Math.max(1, (globalThis.navigator?.hardwareConcurrency || 2) - 1)) }, () => {
      const w = new Worker(new URL('./relay-work-worker.mjs', import.meta.url), { type: 'module' });
      w.job = null; w.onmessage = ({ data }) => took(w, data); w.onerror = (e) => { e.preventDefault?.(); noHands(); };
      return w;
    });
  } catch (e) { pool = null; }
  return pool;
}
function feed(w) {
  const job = jobs.values().next().value; if (!job) return;
  jobs.delete(job); jobs.add(job);   // to the back of the line
  w.job = job; w.postMessage({ head: job.head, bits: job.bits, from: job.next, count: CHUNK }); job.next += CHUNK;
}
function took(w, { nonce, tried }) {
  const job = w.job; w.job = null;
  if (job && jobs.has(job)) {
    const enough = job.spend(tried) === false;
    if (nonce !== null || enough) { jobs.delete(job); job.done(nonce); }
  }
  feed(w);
}
/** the workers cannot run here: what is waiting is done on the page instead */
function noHands() {
  for (const w of pool || []) w.terminate();
  pool = null;
  for (const job of jobs) job.done(undefined);
  jobs.clear();
}

/** do the work for one put: the header to send with it, or null if it is more than `most`, or `spend(hashes)` said to stop. The page stays usable meanwhile. */
export async function solve({ box, name, size, hour, bits, most = MOST_BITS, spend = () => true }) {
  if (bits > most) return null;
  const head = about({ box, name, size, hour });
  if (hands()) {
    const nonce = await new Promise((done) => { jobs.add({ head, bits, next: 0, spend, done }); for (const w of pool) if (!w.job) feed(w); });
    if (nonce !== undefined) return nonce === null ? null : `${hour}.${nonce}`;
  }
  for (let from = 0; ; from += CHUNK) {
    const { nonce, tried } = await search(head, bits, from, CHUNK);
    if (nonce !== null) { spend(tried); return `${hour}.${nonce}`; }
    if (spend(tried) === false) return null;
    await new Promise((r) => setTimeout(r, 0));   // the event loop is given back every few thousand hashes
  }
}

/**
 * send a put, and if the answer is that it costs work, do the work and send it again. `send(headers)` -> a Response; `of()` -> { box, name, size } of the put.
 * A price this device will not pay is thrown as a 507, which the sync pass reads as "that place is full" and never as "send smaller pieces".
 */
export async function paying(send, of, again) {
  let r = await send({});
  for (let tries = 0; r.status === 428 && tries < 3; tries++) {   // the price can rise between the asking and the paying
    const a = readAsk(await r.text().catch(() => '')); if (!a) break;
    const header = await solve({ ...(await of()), ...a });
    if (!header) throw Object.assign(new Error('this relay is busy enough that it asks for more work than this device will do'), { status: 507 });
    if (again) await again();   // the whole body goes out once more: a caller that counts what it sends counts this too
    r = await send({ [WORK_HEADER]: header });
  }
  if (r.status === 428) throw Object.assign(new Error('this relay would not take the work that was done for it'), { status: 507 });
  return r;
}
