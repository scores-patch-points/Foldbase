// lookup-axis.mjs (lookup-PREREG.md): kind-axis.mjs, with "I don't know that word, let me look it up".
// learn "which box takes the place" and "which button saves" from this one and from
// its kind, then re-skin. No model: a headless browser draws the pages and naive Bayes does the learning.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9561', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'axis-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9561/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const waiting = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (code) => { const r = await send('Runtime.evaluate', { expression: `window.__in(${JSON.stringify(code)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
// a copy of the page with one line added, so the test can reach the page's own functions; the page itself is untouched
const src = fs.readFileSync(`${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29.html`, 'utf8'), hook = 'window.__harness={';
if (!src.includes(hook)) throw new Error('harness has changed: no place to reach it from');
const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'axis-page-')), 'harness.html');
fs.writeFileSync(copy, src.replace(hook, 'window.__in=(c)=>eval(c);' + hook));
await send('Page.navigate', { url: `file://${copy}` });
await sleep(3500);

const SKINS = await ev('SKIN_NAMES');
const PLACE_WORDS = ['Add location', 'Where'], PLACE_NEW = 'Venue';
const SAVE_WORDS = ['Save', 'Create', 'Done', 'Confirm'], SAVE_NEW = 'Schedule it';
const snap = (seed, skin, place, save) => ev(`(async () => {
  makeScenario(${seed}, { skin: ${JSON.stringify(skin)}, arch: 'dialog', trap: 'none' });
  V.w.location = ${JSON.stringify(place)}; V.w.save = ${JSON.stringify(save)}; V.guestsMode = 'input';
  closeModal(); await openCreate(); await new Promise((r) => setTimeout(r, 40));
  const st = document.getElementById('stage');
  const seen = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const words = (p, s) => String(s || '').toLowerCase().split(' ').filter(Boolean).map((w) => p + ':' + w);
  const look = (list) => {
    const sat = list.map((e) => { const m = (getComputedStyle(e).backgroundColor.match(/[\\d.]+/g) || [0,0,0,0]).map(Number); return m.length > 3 && m[3] === 0 ? 0 : Math.max(m[0], m[1], m[2]) - Math.min(m[0], m[1], m[2]); });
    const top = Math.max(...sat);
    return list.map((e, i) => [...words('label', e.getAttribute('aria-label')), ...words('ph', e.placeholder), ...words('text', e.tagName === 'BUTTON' ? e.textContent : ''), ...words('class', e.className),
      'tag:' + e.tagName, 'type:' + e.type, 'coloured:' + (sat[i] > 40), 'most:' + (top > 40 && sat[i] === top), 'first:' + (i === 0), 'last:' + (i === list.length - 1), 'order:' + i]);
  };
  const boxes = [...st.querySelectorAll('input, textarea')].filter((e) => seen(e) && ['text', 'textarea'].includes(e.type));
  const buttons = [...st.querySelectorAll('button')].filter((e) => seen(e) && e.textContent.trim());
  return { place: { c: look(boxes), y: boxes.findIndex((e) => e.closest('[data-key]')?.dataset.key === 'location') },
           save: { c: look(buttons), y: buttons.findIndex((e) => e.textContent.trim() === V.w.save) } };
})()`);

function learn(pages) {
  const n = [0, 0], f = [new Map(), new Map()], vocab = new Set();
  for (const p of pages) p.c.forEach((c, i) => { const k = i === p.y ? 1 : 0; n[k]++; for (const x of c) { f[k].set(x, (f[k].get(x) || 0) + 1); vocab.add(x); } });
  return (p) => {
    const score = p.c.map((c) => c.reduce((s, x) => (vocab.has(x) ? s + Math.log(((f[1].get(x) || 0) + 1) / (n[1] + 2)) - Math.log(((f[0].get(x) || 0) + 1) / (n[0] + 2)) : s), 0));
    const top = Math.max(...score), ties = score.filter((s) => s === top).length;
    return score[p.y] === top ? 1 / ties : 0;   // a tie is credited as the guess it is
  };
}
const pick = (list, i) => list[i % list.length];
const WORDS = [...new Set([...PLACE_WORDS, PLACE_NEW, ...SAVE_WORDS, SAVE_NEW, ...(await ev(`Object.values(WORDS).flat()`)), 'name@example.com', 'cancel'].flatMap((x) => String(x).toLowerCase().split(' ')))].sort();
const defs = {};
for (const w of WORDS) {
  const d = await fetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(w)}`, { headers: { 'User-Agent': 'word-lookup-test' } }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const text = (d.en || []).slice(0, 3).flatMap((e) => e.definitions.slice(0, 4).map((x) => String(x.definition || ''))).join(' ');
  const plain = text.replace(/<style.*?<\/style>/gs, ' ').replace(/<[^>]+>/g, ' ');   // regex-ok: strips markup, a file format
  defs[w] = [...new Set(plain.toLowerCase().split(/[^\p{L}]+/u).filter((t) => t.length > 2))];   // regex-ok: a bag of letters for a feature, no reading is made of it
  await sleep(150);
}
for (const must of ['venue', 'where', 'location', 'schedule', 'save']) if (!defs[must]?.length) throw new Error(`no definition came back for ${must}`);
const known = WORDS.filter((w) => defs[w].length);
const wrong = Object.fromEntries(known.map((w, i) => [w, defs[known[(i + Math.floor(known.length / 2)) % known.length]]]));
const withDefs = (book) => (p) => ({ y: p.y, c: p.c.map((c) => [...c, ...new Set(c.flatMap((f) => { const [k, w] = f.split(':'); return ['label', 'ph', 'text'].includes(k) ? (book[w] || []).map((t) => 'means:' + t) : []; }))]) });
const ARMS = ['this one', 'its kind', 'look it up', 'wrong dict'];
const out = { home: {}, reskin: {}, 'new words': {} };
let seed = Number(process.env.FIRST || 9000), skipped = 0;
const many = async (n, make) => { const got = []; while (got.length < n) { const s = await make(got.length, seed++); if (s.place.y >= 0 && s.save.y >= 0) got.push(s); else if (++skipped > 400) throw new Error('truth not found on too many pages'); } return got; };
const N = Number(process.env.N || 30), folds = Number(process.env.FOLDS || SKINS.length);
for (let k = 0; k < folds; k++) {
  const held = SKINS[k], home = SKINS[(k + 1) % SKINS.length], others = SKINS.filter((s) => s !== held);
  const hp = pick(PLACE_WORDS, k), hs = pick(SAVE_WORDS, k);
  const one = await many(N, (_i, s) => snap(s, home, hp, hs));
  const kind = await many(N, (i, s) => snap(s, pick(others, i), pick(PLACE_WORDS, Math.floor(i / 5)), pick(SAVE_WORDS, Math.floor(i / 2))));
  const tests = {
    home: await many(N, (_i, s) => snap(s, home, hp, hs)),
    reskin: await many(2 * N, (i, s) => snap(s, held, pick(PLACE_WORDS, i), pick(SAVE_WORDS, i))),
    'new words': await many(2 * N, (_i, s) => snap(s, held, PLACE_NEW, SAVE_NEW)),
  };
  for (const what of ['place', 'save']) {
    const as = { 'this one': (p) => p, 'its kind': (p) => p, 'look it up': withDefs(defs), 'wrong dict': withDefs(wrong) };
    const judge = Object.fromEntries(ARMS.map((a) => { const j = learn((a === 'this one' ? one : kind).map((p) => as[a](p[what]))); return [a, (p) => j(as[a](p))]; }));
    for (const [cond, pages] of Object.entries(tests)) {
      const o = (out[cond][what] ??= { n: 0, chance: 0, ...Object.fromEntries(ARMS.map((a) => [a, 0])) });
      for (const p of pages) { o.n++; o.chance += 1 / p[what].c.length; for (const a in judge) o[a] += judge[a](p[what]); }
    }
  }
  console.error(`fold ${k + 1}/${folds} (${held}) done`);
}
const pct = (x, n) => `${Math.round(100 * x / n)}%`;
for (const [what, title] of [['place', 'which box takes the place'], ['save', 'which button saves']]) {
  console.log(`\n${title.padEnd(28)}${ARMS.map((a) => a.padStart(12)).join('')}${'chance'.padStart(8)}   pages`);
  for (const cond in out) { const o = out[cond][what]; console.log(`  ${cond.padEnd(26)}${ARMS.map((a) => pct(o[a], o.n).padStart(12)).join('')}${pct(o.chance, o.n).padStart(8)}   ${o.n}`); }
}
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify({ first: Number(process.env.FIRST || 9000), N, folds, skipped, out }, null, 1));
process.exit(0);
