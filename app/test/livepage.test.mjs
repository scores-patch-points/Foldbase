// livepage.js, and Browse's part of it (browser-ui.mjs): a page of the web made clickable. Held here: the names stand where the reader put them, what a page says is never markup, whose reading it is is always said, a private
// tab is never read and a page with a sign-in in use only after a yes, and "every page" is off until turned on. The answer used is a made-up one in the bridge's shape; the simple reader is the real vendored one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as K from '../vendor/khora-text.js';
import { page as wholePage } from './page.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const BLOCKS = [{ kind: 'h2', text: 'Life' }, { kind: 'p', text: 'Ada Byron met Lord Byron <b>once</b>. She admired Lord Byron.' }, { kind: 'li', text: 'Byron wrote letters.' }];
const TEXT = BLOCKS.map((b) => b.text).join('\n\n');
const at = (w, n = 0) => { let i = -1; for (let k = 0; k <= n; k++) i = TEXT.indexOf(w, i + 1); return [i, i + w.length]; };
const GOT = { languageName: 'English', sentences: [[0, 4], [6, 6 + 'Ada Byron met Lord Byron <b>once</b>.'.length], [at('She')[0], at('She admired Lord Byron.')[1]], at('Byron wrote letters.')], gaps: [],
  names: [{ ref: 'lord', name: 'Lord Byron', settled: true, spans: [at('Lord Byron'), at('Lord Byron', 1), [at('Byron wrote')[0], at('Byron wrote')[0] + 5]] }, { ref: 'ada', name: 'Ada Byron', settled: true, spans: [at('Ada Byron'), [4 + 2 + 4, 4 + 2 + 9]] }],
  pronouns: [{ ref: 'ada', at: at('She') }], things: [{ id: '7', word: 'letters', spans: [at('letters')] }], does: [], says: [{ at: at('She admired Lord Byron'), of: at('She'), to: at('Lord Byron', 1), not: false }, { at: at('Byron wrote letters'), of: at('Byron wrote').map((x, i) => (i ? x - 6 : x)), to: at('letters'), not: false }],
  words: [[...at('She'), 'PRON', 'she'], [...at('admired'), 'VERB', 'admire'], [...at('wrote'), 'VERB', 'write']], maybe: [{ at: at('once'), none: .1, could: [{ at: at('Ada Byron'), belief: .7 }, { at: at('Lord Byron'), belief: .2 }] }] };
function load(more = {}) {
  const ctx = vm.createContext({ localStorage: { m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, v); }, removeItem(k) { this.m.delete(k); } }, esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), window: { KhoraText: K }, document: {}, URL, console, ...more }); // regex-ok: escaping for markup
  vm.runInContext(['pageread.js', 'mentions.js', 'livepage.js'].map(read).join('\n') + '\n;globalThis.api = { lpText, lpRead, lpHtml, lpBeings, lpWho, lpSaid, lpWith, lpNear, lpCardHtml, lpWordAt, lpWhy, lpFootHtml, lpElinor, lpRemember, lpForget, prProfile, prPanelHtml, prStoreRead, setPR(v) { PR = v; } };', ctx);
  return ctx.api;
}

test('each name stands where the reader put it, and a form two referents share is told apart', () => {
  const a = load(), R = a.lpRead(BLOCKS, GOT, K); assert.equal(a.lpText(BLOCKS).text, TEXT); assert.equal(R.sentences.length, 4); assert.deepEqual(plain(R.sentences.map((s) => s.block)), [0, 1, 1, 2]);
  for (const [i, s] of R.sentences.entries()) for (const x of R.spans[i]) assert.ok(x.surface.startsWith(s.text.slice(x.start, x.end)));
  assert.equal(R.admitted.get('Lord Byron'), 'lord'); assert.equal(R.admitted.get('Byron'), 'lord', 'the one with more mentions has the plain form'); assert.equal(R.admitted.get('Byron (Ada Byron)'), 'ada');
  assert.deepEqual(plain(R.spans[1].map((x) => x.surface)), ['Ada Byron', 'Lord Byron'], 'the longer name is drawn'); assert.deepEqual(plain(R.spans[1][0].inside), ['Byron (Ada Byron)']);
  assert.deepEqual(plain(a.prProfile(R, 'Lord Byron').sentences), [1, 2, 3]);
});

test('a sentence never runs over the end of a block, and a place outside every sentence is left out', () => {
  const a = load(), R = a.lpRead(BLOCKS, { ...GOT, sentences: [[0, 20]], names: [{ ref: 'z', name: 'z', settled: true, spans: [[70, 75], [0, 20]] }], pronouns: [{ ref: 'z', at: [70, 72] }] }, K);
  assert.deepEqual(plain(R.sentences.map((s) => s.text)), ['Life', TEXT.slice(6, 20)]); assert.equal(R.surfaces.length, 0); assert.equal(R.find(70), -1);
});

test('the page is drawn as text in its own blocks: every word of it, nothing of it as markup, before and after the reading', () => {
  const a = load(), R = a.lpRead(BLOCKS, GOT, K), words = (h) => h.replace(/<[^>]*>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').split(/\s+/).filter(Boolean).join(''); // regex-ok: our own markup, taken off in a test
  for (const h of [a.lpHtml(BLOCKS, null), a.lpHtml(BLOCKS, R)]) { assert.equal(words(h), TEXT.split(/\s+/).join('')); assert.ok(!h.includes('<b>')); assert.ok(h.startsWith('<h2 data-j="0">') && h.includes('<ul><li data-j="2">') && h.endsWith('</ul>')); } // regex-ok: white space
  const bad = [{ kind: 'script', text: '"><img src=x onerror=alert(1)>' }], got = { ...GOT, sentences: [[0, bad[0].text.length]], names: [{ ref: 'r', name: 'x', settled: true, spans: [[0, bad[0].text.length]] }], pronouns: [], does: [] }, h = a.lpHtml(bad, a.lpRead(bad, got, K));
  assert.ok(h.startsWith('<p data-j="0">') && !h.includes('<img') && !h.includes('"">')); a.setPR({ title: '<i>t', source: '<i>', read: a.lpRead(bad, got, K), blocks: bad, live: 'elinor', page: true }); assert.ok(!a.prPanelHtml({ k: 'w', v: 8, word: 'img' }).includes('<img')); assert.ok(!a.prPanelHtml(null).includes('<i>'));
});

test('what a click is on is a place, not a word looked for: a name, the word that stands for it, a common thing, a word left open with who it may be, or only a word', () => {
  const a = load(), R = a.lpRead(BLOCKS, GOT, K), who = (w, n) => a.lpWho(R, at(w, n)[0], w);
  assert.equal(who('Byron').being.ref, 'ada', '"Byron" inside "Ada Byron"'); assert.equal(who('Byron', 2).being.ref, 'lord', 'the same word where it stands for another'); const she = who('She'); assert.deepEqual([she.being.ref, she.via], ['ada', 'She']);
  assert.equal(who('letters').being.key, 't:7'); assert.equal(who('admired').being, undefined); const once = who('once'); assert.deepEqual(plain(once.open.map((o) => [o.being.ref, o.belief])), [['ada', .7], ['lord', .2]], 'not chosen for you');
  assert.deepEqual(plain(a.lpNear(R, who('She').being).map((o) => o.ref)), ['lord'], 'two that share a word are said to be kept apart');
});

test('the card: only the text\'s own sentences, each a click to its place, the part that is said set off, what is said of it before where it is mentioned, "she" named as the reader\'s view, what it is with; and who reads', () => {
  const a = load(), R = a.lpRead(BLOCKS, GOT, K), pr = { title: 'T', source: 's', read: R, blocks: BLOCKS, live: 'elinor', page: true, took: 1000 }; a.setPR(pr);
  const h = a.prPanelHtml({ k: 'w', v: at('She')[0], word: 'She' }); assert.match(h, /<h3>Ada Byron<\/h3>/); assert.match(h, /\u201cShe\u201d here, as Elinor takes it\. It can be wrong\./); assert.match(h, /What is said of it<\/h4><div class="pr-q" role="button" tabindex="0" onclick="prJump\(2\)"><mark class="lp-said">She admired Lord Byron<\/mark>\./); assert.match(h, /Also mentioned<\/h4>.*prJump\(1\)/); assert.match(h, /<h4>Related<\/h4><button[^>]*>Lord Byron/); assert.match(h, /Kept apart/); // regex-ok: our own markup
  assert.ok(!/<b>once<\/b>/.test(h) && h.includes('&lt;b&gt;'), 'nothing the text says is markup'); for (const m of h.matchAll(/prJump\((\d+)\)/g)) assert.ok(R.sentences[Number(m[1])]); // regex-ok: our own markup
  const open = a.prPanelHtml({ k: 'w', v: at('once')[0], word: 'once' }); assert.match(open, /Elinor has not settled it/); assert.match(open, /Ada Byron<\/button> <small>likely/); const word = a.prPanelHtml({ k: 'w', v: at('admired')[0], word: 'admired' }); assert.match(word, /<h3>admired<\/h3><h4>Here<\/h4>/);
  a.setPR({ ...pr, read: null, state: 'no', why: { title: 'Elinor is not on this computer', text: 'x', how: '' } }); const none = a.prPanelHtml({ k: 'w', v: at('She')[0], word: 'She' }); assert.match(none, /Elinor is not on this computer/); assert.ok(!/What is said of it|simple reader/.test(none), 'no other reader stands in'); // regex-ok: our own headings
});

test('the word at a place is the script\'s own, with no spaces needed', () => {
  const a = load({ Intl }); assert.equal(a.lpWordAt('Ada wrote it.', 5), 'wrote'); assert.equal(a.lpWordAt('Ada, it', 3), 'Ada', 'its end is still it'); assert.equal(a.lpWordAt('Ada , it', 4), ''); const th = '\u0e41\u0e21\u0e27\u0e01\u0e34\u0e19\u0e1b\u0e25\u0e32', w = a.lpWordAt(th, 4); assert.ok(w.length > 0 && w.length < th.length && th.includes(w));
});

test('your text is handed only to this computer: on a page served from anywhere else nothing is sent', async () => {
  let n = 0; const far = load({ location: { hostname: 'app.example.com' }, fetch: async () => { n++; return { ok: true, status: 200, json: async () => ({ ready: true }) }; } }); const r = await far.lpElinor(BLOCKS); assert.equal(r.ok, false); assert.equal(n, 0); assert.ok(r.why.title);
});

test('what is missing is said by name before any of the page is handed over', async () => {
  const asked = [], answer = (state, back) => async (u, o) => { asked.push(u); return u.endsWith('state') ? { ok: true, status: 200, json: async () => state } : { ok: back.ok, status: back.ok ? 200 : 503, json: async () => back.body }; };
  const none = await load({ fetch: answer({ ready: false, gap: 'none' }) }).lpElinor(BLOCKS); assert.equal(none.ok, false); assert.equal(none.why.how, ''); assert.match(none.why.text, /cannot be downloaded yet/); assert.match(none.why.title, /not on this computer/); assert.deepEqual(asked, ['./elinor/state']);
  assert.match((await load({ fetch: answer({ ready: false, gap: 'dictionary', why: 'it does not answer' }) }).lpElinor(BLOCKS)).why.text, /reads nothing without its dictionary: it does not answer/);
  const ok = await load({ fetch: answer({ ready: true }, { ok: true, body: { read: GOT, from: 'kept' } }) }).lpElinor(BLOCKS); assert.equal(ok.ok, true); assert.equal(ok.from, 'kept');
  assert.match((await load({ fetch: answer({ ready: true }, { ok: false, body: { code: 'REFUSED', error: 'the gate said no' } }) }).lpElinor(BLOCKS)).why.text, /the gate said no/);
  assert.match((await load({ fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }) }).lpElinor(BLOCKS)).why.title, /cannot be asked/);
});

test('a page is remembered by its address, only when it may be; another page then says it has the name too; forgetting takes the web pages and leaves the rest', async () => {
  const a = load({ fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) }), R = a.lpRead(BLOCKS, GOT, K), page = { title: 'P', url: 'https://a.example/p', blocks: BLOCKS };
  a.lpRemember({ page, read: R, remember: false }); assert.equal(a.prStoreRead().length, 0); a.lpRemember({ page, read: R, remember: true }); a.lpRemember({ page: { ...page, title: 'P2' }, read: R, remember: true }); assert.equal(a.prStoreRead().length, 1);
  a.setPR({ title: 'Q', source: 'b.example', url: 'https://b.example/', read: R, blocks: BLOCKS, live: 'elinor', page: true }); assert.match(a.prPanelHtml({ k: 'w', v: at('Lord Byron')[0], word: 'Lord' }), /data-u="https:\/\/a\.example\/p"/); await a.lpForget(); assert.equal(a.prStoreRead().length, 0);
});

test('the desktop host: a private tab is refused, a sign-in in use asks first, and what the page gives back is only known kinds and strings, never a part passed off as the whole', () => {
  const T = createRequire(import.meta.url)('../../desktop/page-text.cjs'), host = fs.readFileSync(new URL('../../desktop/browser-host.cjs', import.meta.url), 'utf8'), body = host.slice(host.indexOf('async pageText('), host.indexOf('/** the sites with a kept sign-in; use one always'));
  assert.ok(body.indexOf("no: 'private'") > 0 && body.indexOf("no: 'private'") < body.indexOf('PAGE_TEXT')); assert.ok(body.indexOf("if (signedIn && !asked) return { no: 'ask' }") > 0 && body.indexOf("no: 'ask'") < body.indexOf('PAGE_TEXT')); assert.ok(body.includes('executeJavaScriptInIsolatedWorld(WORLD')); assert.ok(body.includes('!!t.jar.asked') && host.includes('if (asking) { jar.asked = true;'), 'a tab that has shown a sign-in page counts as signed in');
  assert.deepEqual(T.cleanPage({ title: 5, blocks: [{ kind: 'script', text: ' a\n b ' }, { kind: 'h1', text: '' }, null, { kind: 'li', text: { toString: () => 'x' } }] }), { title: '5', blocks: [{ kind: 'p', text: 'a b' }, { kind: 'li', text: 'x' }], cut: false });
  const long = T.cleanPage({ blocks: [{ kind: 'p', text: 'a'.repeat(T.MOST + 1) }] }); assert.deepEqual([long.cut, long.blocks.length], [true, 0]); assert.deepEqual(T.cleanPage(null).blocks, []); new vm.Script(T.PAGE_TEXT);
  for (const left of ['[contenteditable]', 'input', 'textarea', '[role=textbox]', '[aria-hidden=true]']) assert.ok(T.PAGE_TEXT.includes(left), left);
});

test('Browse: every page is off until turned on, never for a private tab or by itself where a sign-in is in use, a signed-in page is not remembered, and the parts are in the page', () => {
  const ui = read('browser-ui.mjs'), start = ui.slice(ui.indexOf('async function startLive('), ui.indexOf('const useSimple')); assert.ok(ui.includes("read('bz-live-every', false) === true"));
  assert.ok(start.includes("t.private ? { no: 'private' }")); assert.ok(start.includes("if (got.no === 'ask') { if (auto) return dropLive(id)")); assert.ok(start.includes('settings().keep && !got.signedIn'));
  assert.ok(ui.includes('every() && ev.id === b.active && !t.private')); const page = wholePage(); assert.ok(page.indexOf('<script src="./livepage.js">') > page.indexOf('<script src="./pageread.js">')); for (const f of ['livepage.js', 'elinor-bridge.mjs', 'elinor-worker.mjs']) assert.ok(read('installs.mjs').includes(`'app/${f}'`));
  assert.ok(!/fetch\(\s*['"`]https?:/.test(read('livepage.js'))); // regex-ok: our own source holds no address elsewhere
});
