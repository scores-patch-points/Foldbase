// meet.mjs: two people meet by voice. Mine shows a number to say; the other person types it into a Foldbase they opened themselves, and reads six figures back; those are typed into mine.
//
//   the number   PPPPPP SSSSSS. P says where on the relays the two meet and is no secret. S is checked by the exchange that checks a password (merge-auth.mjs): whoever holds P, the relay
//                included, learns nothing to guess S from, and mine answers TRIES guesses, counted before each is answered. Then the number is over.
//   back         six figures the new device makes, checked the same way in the other direction, over the key S gave. Somebody who overheard the number is there with other figures than the person on the phone reads out.
//   the way in   made only after both were right, and sealed under the key the second check ended with.
//
//   in person    a code on my screen, scanned: it holds a secret nobody can guess, so nothing is typed (`hostScan`, `guestScan`). The first device that scans it is the one that gets in, once, while it is on the screen:
//                a photograph of it is as good as it is, which is why it is shown and never sent. The key also needs a one-time key made by the device that scans (X-Wing), so a photograph kept with a
//                recording of the relay opens nothing later.
//
// An invitation by email or text holds neither, nor a link. NOT KEPT OUT: a page that looks like Foldbase, if the person types the number there. That is why the address is said with the number and never sent.
import { makeRecord, ask, answer, prove, accept } from './merge-auth.mjs';
import { meeting } from './pair-typed.mjs';
import { newBox, wrapKey, unwrapKey } from '../con-figure/pq-wrap.mjs';

export const TRIES = 3, NUMBER_MS = 30 * 60_000;   // typed gaps: hand-set
// typed gaps, all hand-set. Somebody on the phone has Foldbase behind the phone's own screen, and a browser then lets a page look only about once a minute: so an answer nobody types is waited for that long and more
const FIRST = 90_000, PROOF = 75_000, SOON = 5 * 60_000, WAIT = 10 * 60_000;   // is anybody there; the end of one guess; each step after it; figures somebody reads out (a relay keeps a drop ten minutes)
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const six = () => { for (;;) { const n = crypto.getRandomValues(new Uint32Array(1))[0]; if (n < 4294000000) return String(n % 1e6).padStart(6, '0'); } };   // every figure as likely as any other
const SAID = { WRONG: 'That number is not right.', TRIES: 'Too many wrong tries.', LATE: 'No answer.', GONE: 'Stopped.' };
const fail = (code) => Object.assign(new Error(SAID[code]), { code });
const only = (text) => [...String(text ?? '')].filter((c) => c >= '0' && c <= '9').join('');
const word = (way, figures) => `foldbase-meet/1/${way}/${figures}`;
const AGAIN = [5_000, 15_000, 35_000, 75_000];   // typed gap: when a message nobody has answered is left again
/**
 * What one side sends and hears. A relay gives a message out once: where the line drops just then (a phone that changes networks) it is gone, and both would wait. So a message is left again until something
 * the other side says shows that it came. Each has a name of its own, so one that comes twice changes nothing.
 */
function line({ again = AGAIN } = {}) {
  const waiting = new Set(), pause = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });
  return {
    async put(M, step, value) {
      const mine = {}; for (const ms of again) (async () => { await pause(ms); if (waiting.has(mine)) await M.say(step, value).catch(() => {}); })();
      waiting.add(mine);
      for (let i = 0, cut = false; ; i++) try { return await M.say(step, value); } catch (e) {
        if (cut && e.status === 409) return; if (i >= 4) { waiting.delete(mine); throw e; } if (e.code !== 'RELAY') cut = true; await new Promise((r) => setTimeout(r, 500 * (i + 1)));   // cut off, it may have arrived after all: then it is `taken` the second time
      }
    },
    /** something only somebody who had the last messages could say */
    async heard(p) { const had = [...waiting], v = await p; for (const m of had) waiting.delete(m); return v; },
    stop() { waiting.clear(); },
  };
}
const late = (e) => { throw e.code === 'LATE' || e.code === 'LEFT' ? fail('LATE') : e; };

export const newNumber = () => six() + six();
/** twelve figures out of whatever was typed, or null */
export const readNumber = (text) => { const n = only(text); return n.length === 12 ? n : null; };
/** in threes, to be read out */
export const spoken = (figures) => figures.match(/.{1,3}/g).join(' ');   // regex-ok: cuts figures into threes

/**
 * My side. `typed({ wrong, left })`: the figures read back to me, or null to stop. `way()`: what the other is given, asked only once both checks were right. `stage('there')`: somebody had the number right.
 * -> what the other sent back
 */
export async function host(number, relays, { typed, way, stage = () => {}, numberMs = NUMBER_MS, ...o }) {
  const { put, heard, stop } = line(o), P = number.slice(0, 6), record = await makeRecord(word('there', number.slice(6))), end = Date.now() + numberMs, seen = new Set(), opts = { lookMs: 1500, soonMs: SOON, ...o };
  const door = await meeting(`meet|${P}`, relays, opts); let first = null;
  for (let tries = 0; !first;) {
    if (tries >= TRIES) throw fail('TRIES');
    const k = await door.hear('knock', Math.max(0, end - Date.now())).catch(late);
    if (!k || typeof k.n !== 'string' || k.n.length !== 64 || seen.has(k.n)) continue; seen.add(k.n);   // a second relay's copy of one already answered
    const M = await meeting(`meet|${P}|${k.n}`, relays, opts), keeper = random(32); let mine;
    try { mine = await answer(record, k.msg, { link: M.link, asker: k.n, keeper }); } catch { continue; }   // not a step of this check: nothing was told
    tries++; await put(M, 'answer', { keeper, msg: mine.msg, left: TRIES - tries });
    try { const p = await heard(M.hear('proof', Math.min(PROOF, opts.soonMs))); if (p.msg) first = await accept(mine, p.msg); } catch (e) { stop(); if (e.code === 'GONE') throw e; }
  }
  stage('there');
  const L = await meeting(first, relays, opts); let key = null;
  for (let i = 0; !key; i++) {
    if (i >= TRIES) throw fail('TRIES');
    const figures = await typed({ wrong: i > 0, left: TRIES - i }); if (figures == null) { await put(L, `ask-${i}`, { stop: true }).catch(() => {}); throw fail('GONE'); }
    const at = { link: L.link, asker: random(32), keeper: '' }, { keeper } = i ? { keeper: L.keeper } : await heard(L.soon('ready')).catch(late); L.keeper = at.keeper = keeper;
    const a = await ask(word('back', only(figures)), at); await put(L, `ask-${i}`, { asker: at.asker, msg: a.msg });
    const p = await prove(a, (await heard(L.soon(`answer-${i}`)).catch(late)).msg); await put(L, `proof-${i}`, { msg: p ? p.msg : null }); if (p) key = p.key;
  }
  const W = await meeting(key, relays, opts); await put(W, 'way', { way: await way() });
  return (await heard(W.soon('done')).catch(late)).back;
}

/** The other side. `show(figures)`: to be read out. `take(way)`: uses what came, and gives what goes back. -> what `take` gave as `result` */
export async function guest(number, relays, { show, take, waitMs = WAIT, ...o }) {
  const { put, heard } = line(o), P = number.slice(0, 6), n = random(32), opts = { lookMs: 700, soonMs: SOON, ...o, waitMs };
  const door = await meeting(`meet|${P}`, relays, opts), M = await meeting(`meet|${P}|${n}`, relays, opts), at = { link: M.link, asker: n, keeper: n };   // the other's key is put in when it is known, before anything is proved
  const a = await ask(word('there', number.slice(6)), at); await put(door, 'knock', { n, msg: a.msg });
  const got = await heard(M.hear('answer', Math.min(FIRST, opts.soonMs))).catch(late); at.keeper = got.keeper;
  const p = await prove(a, got.msg); await put(M, 'proof', { msg: p ? p.msg : null }); if (!p) throw fail(got.left > 0 ? 'WRONG' : 'TRIES');
  const L = await meeting(p.key, relays, opts), figures = six(), record = await makeRecord(word('back', figures)), keeper = random(32); let key = null;
  await put(L, 'ready', { keeper }); show(figures);
  for (let i = 0; !key; i++) {
    if (i >= TRIES) throw fail('TRIES');
    const asked = await heard(L.hear(`ask-${i}`)).catch(late); if (asked.stop) throw fail('GONE');
    const mine = await answer(record, asked.msg, { link: L.link, asker: asked.asker, keeper }); await put(L, `answer-${i}`, { msg: mine.msg });
    const said = await heard(L.soon(`proof-${i}`)).catch(late); if (said.msg) key = await accept(mine, said.msg);
  }
  const W = await meeting(key, relays, opts), { back, result } = await take((await heard(W.soon('way')).catch(late)).way);
  await put(W, 'done', { back }); return result;
}

/* ---- scanned ---- */
export const newCode = () => random(16);
export const isCode = (t) => typeof t === 'string' && t.length === 32 && [...t].every((c) => '0123456789abcdef'.includes(c));
/** my side of a code on my screen: one device, once. `way()` as above -> what came back */
export async function hostScan(code, relays, { way, stage = () => {}, numberMs = NUMBER_MS, ...o }) {
  const { put, heard } = line(o), opts = { lookMs: 400, soonMs: SOON, ...o }, D = await meeting(`scan|${code}`, relays, opts), k = await D.hear('knock', numberMs).catch(late), r = random(32);
  stage('there'); const wrap = await wrapKey(k.box, r, { aad: `foldbase-scan/1|${code}|${k.box}` }), W = await meeting(`scan|${code}|${r}`, relays, opts);
  await Promise.all([put(D, 'wrap', { wrap }), way().then((w) => put(W, 'way', { way: w }))]);
  return (await heard(W.soon('done')).catch(late)).back;
}
/** the device that scanned it. `take` as above */
export async function guestScan(code, relays, { take, ...o }) {
  const { put, heard } = line(o), opts = { lookMs: 400, soonMs: SOON, ...o }, D = await meeting(`scan|${code}`, relays, opts), box = newBox();
  await put(D, 'knock', { box: box.pub }); const { wrap } = await heard(D.hear('wrap', Math.min(FIRST, opts.soonMs))).catch(late), r = await unwrapKey(box.secret, wrap, { aad: `foldbase-scan/1|${code}|${box.pub}` }); if (!r) throw fail('LATE');   // made for another device
  const W = await meeting(`scan|${code}|${r}`, relays, opts), { back, result } = await take((await heard(W.soon('way')).catch(late)).way);
  await put(W, 'done', { back }); return result;
}
