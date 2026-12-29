// pair-typed.mjs: add a device I control. My device shows a QR code holding only a meeting secret. The new device shows six figures, and they are typed into mine: one way. The figures are checked by
// the same exchange that checks a password (merge-auth.mjs), so whoever else scanned the QR code learns nothing from it, and one code allows one try. Only then is the way in sent, sealed under the
// key the two ended with. The new device then says what it holds, and mine says whether it worked.
import { makeRecord, ask, answer, prove, accept } from './merge-auth.mjs';
import { leave, collect } from './link.mjs';
import { hkdf } from '../kdf.mjs';

const te = new TextEncoder(), td = new TextDecoder(), PIECE = 200;
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''), random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const fail = (code, message) => Object.assign(new Error(message), { code });
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', te.encode(t)));
export const marksOf = (entries) => Promise.all(entries.map(async (e) => (await sha(String(e.id))).slice(0, 12)));
const password = (figures) => `foldbase-typed/${figures}`;
const aes = async (secret, label) => crypto.subtle.importKey('raw', await hkdf(te.encode(secret), new Uint8Array(0), te.encode(`foldbase-typed/1/${label}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
const seal = async (key, value) => { const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(value)))), out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out; };
const open = async (key, bytes) => { const b = new Uint8Array(bytes); return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, key, b.subarray(12)))); };

/** the drops one meeting uses, each collected once. `relays`: the same list on both devices */
async function meeting(secret, relays, { waitMs = 600_000, lookMs = 500, stopped = () => false } = {}) {
  const key = await aes(secret, 'drop'), id = async (step) => (await sha(`foldbase-typed/1|${secret}|${step}`)).slice(0, 32);
  return {
    link: await sha(`foldbase-typed/1|link|${secret}`),
    async say(step, value) { await leave(relays, await id(step), await seal(key, value), {}, (status) => fail('RELAY', `The relay would not take it (${status})`)); },
    async hear(step, ms = waitMs) {
      for (const end = Date.now() + ms; !stopped();) {
        try { return await collect(relays, await id(step), (body) => open(key, body), 3000); } catch (e) { /* not there yet */ }
        if (Date.now() > end) throw fail('LATE', 'The other device did not answer.');
        await new Promise((r) => setTimeout(r, lookMs));
      }
      throw fail('GONE', 'Stopped.');
    },
  };
}
export const newSecret = () => random(16);

/** the new device. `show(figures)`; `join(link)` joins and gives the records it then holds. Ends when mine has been told */
export async function arrive(secret, relays, { show, join, ...o }) {
  const M = await meeting(secret, relays, o), figures = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0'), record = await makeRecord(password(figures)), keeper = random(32);
  await M.say('hello', { keeper }); show(figures);
  const asked = await M.hear('ask'), at = { link: M.link, asker: asked.asker, keeper }, mine = await answer(record, asked.msg, at);
  await M.say('answer', { msg: mine.msg });
  const proved = await M.hear('proof'); if (!proved.msg) throw fail('WRONG', 'The code typed did not match. Scan a new one.');
  const key = await accept(mine, proved.msg), way = await open(await aes(key, 'way'), unb64(proved.way));
  let marks, why = null; try { marks = await marksOf(await join(way.link)); } catch (e) { why = String((e && e.message) || e).slice(0, 200); marks = []; }
  const pieces = Math.max(1, Math.ceil(marks.length / PIECE)), back = await aes(key, 'done');
  for (let i = 0; i < pieces; i++) await M.say(`done-${i}`, { sealed: b64(await seal(back, { why, pieces, marks: marks.slice(i * PIECE, (i + 1) * PIECE) })) });
  if (why) throw fail('JOIN', why);
}

/** my device. `typed()` gives the figures; `way()` the link in, asked only once they matched; `want`: the marks of what is here. -> { ok, records, missing, why? } */
export async function welcome(secret, relays, { typed, way, want, stage = () => {}, ...o }) {
  const M = await meeting(secret, relays, o), { keeper } = await M.hear('hello');
  stage('there'); const figures = String(await typed()).replace(/\D/g, ''), at = { link: M.link, asker: random(32), keeper };
  stage('checking'); const a = await ask(password(figures), at);
  await M.say('ask', { asker: at.asker, msg: a.msg });
  const p = await prove(a, (await M.hear('answer')).msg);
  if (!p) { await M.say('proof', { msg: null }); throw fail('WRONG', 'That code does not match. Make a new one.'); }
  await M.say('proof', { msg: p.msg, way: b64(await seal(await aes(p.key, 'way'), { link: await way() })) });
  stage('copying'); const back = await aes(p.key, 'done'), has = new Set();
  for (let i = 0, pieces = 1; i < pieces; i++) {
    const got = await open(back, unb64((await M.hear(`done-${i}`)).sealed)); if (got.why) return { ok: false, why: got.why };
    pieces = got.pieces; for (const m of got.marks) has.add(m);
  }
  const missing = want.filter((m) => !has.has(m)).length;
  return { ok: !missing, records: want.length, missing };
}
