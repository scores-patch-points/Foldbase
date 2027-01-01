// pair-typed.mjs: add a device I control. My device shows a QR code holding only a meeting secret. The new device shows six figures, and they are typed into mine: one way. The figures are checked by
// the same exchange that checks a password (merge-auth.mjs), so whoever else scanned the QR code learns nothing from it, and one code allows one try. Then the person
// signs in: the Foldbase password typed on the new device (or a passkey used there) is checked by mine, by the same exchange under the key the figures gave (nothing about it is learnt by either side or the relay), and every try is
// counted by mine. So neither a photographed code nor my device left unlocked is enough. Only then is the way in sent, sealed under the key that check ended with. The new device then says what it holds, and mine says whether it worked.
import { makeRecord, ask, answer, prove, accept } from './merge-auth.mjs';
import { leave, collect } from './link.mjs';
import { hkdf } from '../kdf.mjs';

const te = new TextEncoder(), td = new TextDecoder(), PIECE = 150;   // so many full marks in one message: a relay takes 4096 bytes, and 200 were a little more
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''), random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const fail = (code, message) => Object.assign(new Error(message), { code });
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', te.encode(t)));
export const marksOf = (entries) => Promise.all(entries.map(async (e) => (await sha(String(e.id))).slice(0, 12)));
const password = (figures) => `foldbase-typed/${figures}`;
const aes = async (secret, label) => crypto.subtle.importKey('raw', await hkdf(te.encode(secret), new Uint8Array(0), te.encode(`foldbase-typed/1/${label}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
const seal = async (key, value) => { const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(value)))), out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out; };
const open = async (key, bytes) => { const b = new Uint8Array(bytes); return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, key, b.subarray(12)))); };

const LOOK_MS = 3000, LATE_MS = 60_000;   // typed in: how long one look is waited for, and how long its answer may still come
const QUICK_MS = 15_000, QUICK_LOOK = 120;   // typed in: an answer nobody types comes at once, so it is looked for often at first, then every lookMs
/** the drops one meeting uses, each collected once. `relays`: the same list on both devices */
export async function meeting(secret, relays, { waitMs = 600_000, soonMs = 30_000, lookMs = 500, stopped = () => false } = {}) {
  const key = await aes(secret, 'drop'), id = async (step) => (await sha(`foldbase-typed/1|${secret}|${step}`)).slice(0, 32);
  return {
    /** what the other device sends by itself, with nobody typing: where it does not come soon, that device was closed or reloaded */
    async soon(step) { try { return await this.hear(step, soonMs); } catch (e) { throw e.code === 'LATE' ? fail('LEFT', 'The other device has gone. Make a new code.') : e; } },
    link: await sha(`foldbase-typed/1|link|${secret}`),
    // said once ONE relay has it: the slower ones get their copy behind
    async say(step, value, last = false) {
      const at = await id(step), body = await seal(key, value), to = (at_) => leave(at_, at, body, {}, (status) => Object.assign(fail('RELAY', `The relay would not take it (${status})`), { status }), last);
      try { await Promise.any([relays].flat().map((r) => to([r]))); } catch (e) { throw e.errors ? e.errors[0] : e; }
    },
    async hear(step, ms = waitMs) {
      // a relay gives a message once and then has it no more: so a look that is slow is not given up, only no longer waited for before the next one, and what it brings still counts
      // Each relay is looked at by itself, so that a slow one does not hold up the looks at a quick one.
      const at = await id(step), began = Date.now(), end = began + ms; let came = null, tell; const here = new Promise((r) => { tell = r; }), wait = (t) => Promise.race([here, new Promise((r) => setTimeout(r, t))]);
      const look = async (relay) => { while (!came && !stopped() && Date.now() <= end) {
        await Promise.race([collect([relay], at, (body) => open(key, body), LATE_MS).then((v) => { came ||= { v }; tell(); }, () => { /* not there yet */ }), wait(LOOK_MS)]); if (came) return;
        await wait(Date.now() - began < QUICK_MS ? Math.min(QUICK_LOOK, lookMs) : lookMs);
      } };
      const looks = Promise.all([...new Set([relays].flat())].map(look)); while (!came && !stopped() && Date.now() <= end) await Promise.race([here, looks, new Promise((r) => setTimeout(r, 250))]);
      if (came) return came.v; if (!stopped()) throw fail('LATE', 'The other device did not answer.');
      throw fail('GONE', 'Stopped.');
    },
  };
}
const SHORTS = 600, AHEAD = 8;   // typed in: so many short marks in one message (4096 bytes at most), and so many messages left before the other end has taken them (a relay keeps 20 for one sender)
const sumOf = (marks) => sha([...marks].sort().join('|'));
const short = (m) => btoa(String.fromCharCode(...m.slice(0, 6).match(/../g).map((x) => parseInt(x, 16))));   // regex-ok: hex pairs. Four letters for a mark's first three bytes
export const newSecret = () => random(16);

/** the new device. `login({ wrong, left, unknown })`: the Foldbase password typed here, or a passkey's { id, password } (keylogin.mjs mergeOf; `unknown`: the other device has not met that passkey), or null to stop: asked before the figures are shown, and again when it was wrong; `show(figures)`; `join(link)` joins and gives the records it then holds. Ends when mine has been told */
export async function arrive(secret, relays, { show, join, login, ...o }) {
  let text = await login({ wrong: false }); if (!text) throw fail('GONE', 'Stopped.');
  const M = await meeting(secret, relays, o), figures = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0'), record = await makeRecord(password(figures)), keeper = random(32);
  await M.say('hello', { v: 2, keeper }); show(figures);
  const asked = await M.hear('ask'), at = { link: M.link, asker: asked.asker, keeper }, mine = await answer(record, asked.msg, at);
  await M.say('answer', { msg: mine.msg });
  const proved = await M.soon('proof'); if (!proved.msg) throw fail('WRONG', 'The code typed did not match. Scan a new one.');
  if (proved.v !== 2) throw fail('OLD', 'Update Foldbase on the other device, then make a new code.');
  const met = await accept(mine, proved.msg), line = await aes(met, 'login'), tell = async (step, v) => M.say(step, { sealed: b64(await seal(line, v)) }), told = async (step, soon) => open(line, unb64((await (soon ? M.soon(step) : M.hear(step))).sealed));
  let key = null;
  for (let i = 0; !key; i++) {
    const me = { link: await sha(`login|${met}`), asker: random(32), keeper }, a = await ask(text.password || text, me); await tell(`login-${i}`, { asker: me.asker, msg: a.msg, ...(text.id ? { id: text.id } : {}) });
    const got = await told(`login-answer-${i}`, true); if (got.no) throw fail('TOO_MANY', got.no);
    const p = got.unknown ? null : await prove(a, got.msg); if (p) { key = p.key; await tell(`login-proof-${i}`, { msg: p.msg }); break; }
    text = got.left > 0 ? await login({ wrong: true, left: got.left, ...(got.unknown ? { unknown: true } : {}) }) : null; await tell(`login-proof-${i}`, { msg: null, stop: !text });
    if (!text) throw got.left > 0 ? fail('GONE', 'Stopped.') : fail('TOO_MANY', 'Too many wrong passwords. Try again tomorrow.');
  }
  const way = await open(await aes(key, 'way'), unb64((await M.hear('way')).sealed));
  let marks, why = null, sum = null, missing = 0, list = null;
  const listed = async () => { const over = await aes(key, 'way'); let all = ''; for (let i = 0; i < way.wants; i++) { if (i && i % AHEAD === 0) await M.say(`took-${i}`, {}); all += await open(over, unb64((await M.soon(`want-${i}`)).sealed)); } return new Set(all.match(/.{4}/g)); };   // regex-ok: cuts it into fours
  if (way.wants > 0) { list = listed(); list.catch(() => {}); }
  const whole = list && (async (entries) => { try { const need = await list, has = new Set((await marksOf(entries)).map(short)); return [...need].every((m) => has.has(m)); } catch (e) { return false; } });
  try { marks = await marksOf(await join(way.link, whole)); const need = list && await list.catch(() => null); if (need) { const had = marks.filter((m) => need.has(short(m))), has = new Set(had.map(short)); missing = [...need].filter((m) => !has.has(m)).length; sum = await sumOf(had); marks = []; } } catch (e) { why = String((e && e.message) || e).slice(0, 200); marks = []; }
  const pieces = Math.max(1, Math.ceil(marks.length / PIECE)), back = await aes(key, 'done');
  for (let i = 0; i < pieces; i++) await M.say(`done-${i}`, { sealed: b64(await seal(back, { why, pieces, ...(sum ? { sum, missing } : {}), marks: marks.slice(i * PIECE, (i + 1) * PIECE) })) }, i === pieces - 1);
  if (why) throw fail('JOIN', why);
}

/** my device. `typed()` gives the figures; `login`: { answer(msg, at) -> { msg, left, ... } or null when no tries are left, counted before it answers; passed() }; `way()` the link in, asked only once the figures and the password were right; `want`: the marks of what is here. -> { ok, records, missing, why? } */
export async function welcome(secret, relays, { typed, way, login, want, stage = () => {}, ...o }) {
  const M = await meeting(secret, relays, o), { keeper, v } = await M.hear('hello'); if (v !== 2) throw fail('OLD', 'Update Foldbase on the new device, then make a new code.');
  stage('there'); const figures = String(await typed()).replace(/\D/g, ''), at = { link: M.link, asker: random(32), keeper };
  stage('checking'); const a = await ask(password(figures), at);
  await M.say('ask', { asker: at.asker, msg: a.msg });
  const p = await prove(a, (await M.soon('answer')).msg);
  if (!p) { await M.say('proof', { msg: null }); throw fail('WRONG', 'That code does not match. Make a new one.'); }
  await M.say('proof', { v: 2, msg: p.msg }); stage('login');
  const line = await aes(p.key, 'login'), link = await sha(`login|${p.key}`), tell = async (step, x) => M.say(step, { sealed: b64(await seal(line, x)) }), told = async (step, soon) => open(line, unb64((await (soon ? M.soon(step) : M.hear(step))).sealed));
  let key = null;
  for (let i = 0; !key; i++) {
    const got = await told(`login-${i}`, true), kept = await login.answer(got.msg, { link, asker: got.asker, keeper }, got.id);
    if (!kept) { const no = 'Too many wrong passwords. Try again tomorrow.'; await tell(`login-answer-${i}`, { no }); throw fail('TOO_MANY', no); }
    await tell(`login-answer-${i}`, kept.unknown ? { unknown: true, left: kept.left } : { msg: kept.msg, left: kept.left });
    const proof = await told(`login-proof-${i}`); if (proof.stop) throw fail('LOGIN', kept.left > 0 ? 'Stopped on the new device.' : 'Too many wrong passwords. Try again tomorrow.');
    if (proof.msg && !kept.unknown) { try { key = await accept(kept, proof.msg); } catch (e) { throw fail('LOGIN', 'The sign-in could not be checked.'); } }
  }
  await login.passed(); const over = await aes(key, 'way'), wants = Math.ceil(want.length / SHORTS); await M.say('way', { sealed: b64(await seal(over, { link: await way(), wants })) });
  // a short mark for each record, so that the new device knows when it has them all. Where the list is lost it costs time only: the answer is then every full mark
  (async () => { for (let i = 0; i < wants; i++) { if (i && i % AHEAD === 0) await M.hear(`took-${i}`); await M.say(`want-${i}`, { sealed: b64(await seal(over, want.slice(i * SHORTS, (i + 1) * SHORTS).map(short).join(''))) }); } })().catch(() => {});
  stage('copying'); const back = await aes(key, 'done'), has = new Set();
  for (let i = 0, pieces = 1; i < pieces; i++) {
    const got = await open(back, unb64((await M.hear(`done-${i}`)).sealed)); if (got.why) return { ok: false, why: got.why };
    if (got.sum && got.sum === await sumOf(want)) return { ok: true, records: want.length, missing: 0 };   // made from the full marks of just these records: only a device that has every one can say it
    if (got.sum && got.missing > 0) return { ok: false, records: want.length, missing: got.missing };
    pieces = got.pieces; for (const m of got.marks) has.add(m);
  }
  const missing = want.filter((m) => !has.has(m)).length;
  return { ok: !missing, records: want.length, missing };
}
