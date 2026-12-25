// dmd-axis.mjs (dmd-PREREG.md): kind-axis.mjs, with a lookup that takes only the differences that make a difference for this purpose.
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
const PLACE_WORDS = ['Add location', 'Where'], PLACE_NEW = ['Venue', 'Address', 'Place', 'Spot', 'Site', 'Locale', 'Destination', 'Whereabouts'];
const SAVE_WORDS = ['Save', 'Create', 'Done', 'Confirm'], SAVE_NEW = ['Schedule it', 'Submit', 'Finish', 'Book it', 'Publish', 'Keep', 'Record', 'OK'];
const STRANGE = { title: ['Caption', 'Heading', 'Label'], desc: ['Remarks', 'Commentary', 'Memo'], guests: ['Companions', 'Participants', 'Company'] };
const snap = (seed, skin, place, save, strangers = null) => ev(`(async () => {
  const strangers = ${JSON.stringify(strangers)};
  makeScenario(${seed}, { skin: ${JSON.stringify(skin)}, arch: 'dialog', trap: 'none' });
  V.w.location = ${JSON.stringify(place)}; V.w.save = ${JSON.stringify(save)}; V.guestsMode = 'input'; if (strangers) Object.assign(V.w, strangers);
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
const WORDS = [...new Set([...PLACE_WORDS, ...PLACE_NEW, ...SAVE_WORDS, ...SAVE_NEW, ...Object.values(STRANGE).flat(), ...(await ev(`Object.values(WORDS).flat()`)), 'name@example.com', 'cancel'].flatMap((x) => String(x).toLowerCase().split(' ')))].sort();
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
const ARMS = ['its kind', 'whole dict', 'stance', 'wrong+stance'];
const wordsOf = (c) => [...new Set(c.filter((f) => ['label', 'ph', 'text'].includes(f.split(':')[0])).map((f) => f.slice(f.indexOf(':') + 1)))];
// the differences that make a difference for one purpose, from the training pages and a null
function dmds(pages, book) {
  const means = pages.map((p) => p.c.map((c) => new Set(wordsOf(c).flatMap((w) => book[w] || []))));
  const served = new Set(pages.flatMap((p) => wordsOf(p.c[p.y]))), inDefs = new Map();
  for (const w of served) for (const t of new Set(book[w] || [])) inDefs.set(t, (inDefs.get(t) || 0) + 1);
  const all = [...new Set(means.flatMap((p) => p.flatMap((s) => [...s])))];
  const base = new Map(all.map((t) => [t, means.reduce((a, p) => a + p.filter((s) => s.has(t)).length / p.length, 0)]));
  const excess = (ys) => { const hit = new Map(); means.forEach((p, i) => { for (const t of p[ys[i]]) hit.set(t, (hit.get(t) || 0) + 1); }); return new Map(all.map((t) => [t, (hit.get(t) || 0) - base.get(t)])); };
  let x = 12345; const rand = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
  const tops = Array.from({ length: 500 }, () => Math.max(...excess(means.map((p) => Math.floor(rand() * p.length))).values())).sort((a, b) => a - b);
  const line = tops[474], real = excess(pages.map((p) => p.y));
  return new Set(all.filter((t) => (inDefs.get(t) || 0) >= 2 && real.get(t) > line));
}
function withStance(train, book) {
  const keep = dmds(train, book), seen = new Set(train.flatMap((p) => p.c.flatMap(wordsOf)));
  const add = (only) => (p) => ({ y: p.y, c: p.c.map((c) => [...c, ...new Set(wordsOf(c).filter((w) => !only || !seen.has(w)).flatMap((w) => (book[w] || []).filter((t) => keep.has(t)).map((t) => 'means:' + t)))]) });
  const j = learn(train.map(add(false)));
  return { keep, judge: (p) => j(add(true)(p)) };
}
const found = {};
const out = { home: {}, reskin: {}, 'new words': {} };
let seed = Number(process.env.FIRST || 13000), skipped = 0;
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
    'new words': await many(2 * N, (i, s) => snap(s, held, pick(PLACE_NEW, i), pick(SAVE_NEW, i + Math.floor(i / 8)), process.env.STRANGERS ? Object.fromEntries(Object.entries(STRANGE).map(([k, l]) => [k, pick(l, Math.floor(i / 8) + k.length)])) : null)),
  };
  for (const what of ['place', 'save']) {
    const train = kind.map((p) => p[what]), plainJ = learn(train), wholeJ = learn(train.map(withDefs(defs)));
    const right = withStance(train, defs), off = withStance(train, wrong);
    (found[what] ??= []).push([...right.keep].sort());
    const judge = { 'its kind': plainJ, 'whole dict': (p) => wholeJ(withDefs(defs)(p)), stance: right.judge, 'wrong+stance': off.judge };
    for (const [cond, pages] of Object.entries(tests)) {
      const o = (out[cond][what] ??= { n: 0, chance: 0, ...Object.fromEntries(ARMS.map((a) => [a, 0])) });
      if (cond === 'new words') pages.forEach((p, i) => { const w = what === 'place' ? pick(PLACE_NEW, i) : pick(SAVE_NEW, i + Math.floor(i / 8)); const q = ((out.words ??= {})[what] ??= {}); const r = (q[w] ??= { n: 0, 'its kind': 0, stance: 0 }); r.n++; r['its kind'] += judge['its kind'](p[what]); r.stance += judge.stance(p[what]); });
      for (const p of pages) { o.n++; o.chance += 1 / p[what].c.length; for (const a in judge) o[a] += judge[a](p[what]); }
    }
  }
  console.error(`fold ${k + 1}/${folds} (${held}) done`);
}
const pct = (x, n) => `${Math.round(100 * x / n)}%`;
for (const [what, title] of [['place', 'which box takes the place'], ['save', 'which button saves']]) {
  console.log(`\n${title.padEnd(28)}${ARMS.map((a) => a.padStart(12)).join('')}${'chance'.padStart(8)}   pages`);
  for (const cond of ['home', 'reskin', 'new words']) { const o = out[cond][what]; console.log(`  ${cond.padEnd(26)}${ARMS.map((a) => pct(o[a], o.n).padStart(12)).join('')}${pct(o.chance, o.n).padStart(8)}   ${o.n}`); }
}
for (const what in found) console.log(`\nDMDs for ${what}, by fold: ${found[what].map((k) => (k.length ? k.slice(0, 14).join(' ') + (k.length > 14 ? ` … (${k.length})` : '') : '(none)')).join('  |  ')}`);
for (const what in out.words) console.log(`\nnever-seen words, ${what}:  ` + Object.entries(out.words[what]).map(([w, r]) => `${w} ${pct(r['its kind'], r.n)}->${pct(r.stance, r.n)}`).join('   '));
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify({ first: Number(process.env.FIRST || 13000), N, folds, skipped, out }, null, 1));
process.exit(0);
