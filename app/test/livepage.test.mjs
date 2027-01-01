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
  const ctx = vm.createContext({ Intl, localStorage: { m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, v); }, removeItem(k) { this.m.delete(k); } }, esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), window: { KhoraText: K }, document: {}, URL, console, ...more }); // regex-ok: escaping for markup
  vm.runInContext(['pageread.js', 'mentions.js', 'pagekinds.js', 'livepage.js'].map(read).join('\n') + '\n;globalThis.api = { lpText, lpRead, lpHtml, lpBeings, lpWho, lpSaid, lpWith, lpNear, lpCardHtml, lpWordAt, lpWhy, lpFootHtml, lpElinor, lpRemember, lpForget, pkKind, pkWhy, pkTrace, pkCan, pkAmounts, pkNumbers, pkNumberAt, lpCountHtml, pkLayout, pkChoose, pkWords, pkLaid, lpFault, lpOfferHtml, lpMarks, lpPick, prProfile, prPanelHtml, prStoreRead, setPR(v) { PR = v; } };', ctx);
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
  const a = load(); assert.equal(a.lpWordAt('Ada wrote it.', 5), 'wrote'); assert.equal(a.lpWordAt('Ada, it', 3), 'Ada', 'its end is still it'); assert.equal(a.lpWordAt('Ada , it', 4), ''); const th = '\u0e41\u0e21\u0e27\u0e01\u0e34\u0e19\u0e1b\u0e25\u0e32', w = a.lpWordAt(th, 4); assert.ok(w.length > 0 && w.length < th.length && th.includes(w));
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
  assert.deepEqual(T.cleanPage({ title: 5, blocks: [{ kind: 'script', text: ' a\n b ' }, { kind: 'h1', text: '' }, null, { kind: 'li', text: { toString: () => 'x' } }] }), { title: '5', blocks: [{ kind: 'p', text: 'a b', lines: [0, 2] }, { kind: 'li', text: 'x' }], cut: false });
  const long = T.cleanPage({ blocks: [{ kind: 'p', text: 'a'.repeat(T.MOST + 1) }] }); assert.deepEqual([long.cut, long.blocks.length], [true, 0]); assert.deepEqual(T.cleanPage(null).blocks, []); new vm.Script(T.PAGE_TEXT);
  for (const left of ['[contenteditable]', 'input', 'textarea', '[role=textbox]', '[aria-hidden=true]']) assert.ok(T.PAGE_TEXT.includes(left), left);
});

test('Browse: every page is off until turned on, never for a private tab or by itself where a sign-in is in use, a signed-in page is not remembered, and the parts are in the page', () => {
  const ui = read('browser-ui.mjs'), start = ui.slice(ui.indexOf('async function startLive('), ui.indexOf('const useSimple')); assert.ok(ui.includes("read('bz-live-every', false) === true"));
  assert.ok(start.includes("t.private ? { no: 'private' }")); assert.ok(start.includes("if (got.no === 'ask') { if (auto) return dropLive(id)")); assert.ok(start.includes('settings().keep && !got.signedIn'));
  assert.ok(ui.includes('every() && ev.id === b.active && !t.private')); const page = wholePage(); assert.ok(page.indexOf('<script src="./livepage.js">') > page.indexOf('<script src="./pageread.js">')); for (const f of ['livepage.js', 'elinor-bridge.mjs', 'elinor-worker.mjs']) assert.ok(read('installs.mjs').includes(`'app/${f}'`));
  assert.ok(!/fetch\(\s*['"`]https?:/.test(read('livepage.js'))); // regex-ok: our own source holds no address elsewhere
});

// a page with a row of blocks: [text, 'a' (asks for something) | 'n' (counts something out) | 't' (a telling) | '', the nouns in it, kind]. The marks are given as the reader gives them: this holds what is made of them, not the reading.
function pageOf(rows) {
  const blocks = rows.map(([text, , , kind]) => ({ kind: kind || 'p', text })), got = { ...GOT, language: 'en', sentences: [], names: [], pronouns: [], things: [], says: [], maybe: [], words: [], asks: [], amounts: [] }; let o = 0;
  for (const [text, mark, nouns = []] of rows) { got.sentences.push([o, o + text.length]); if (mark === 'a') got.asks.push([o, o + 3]); if (mark === 't') got.says.push({ at: [o, o + text.length], of: [o, o + 9], to: null, not: false }); if (mark === 'n') got.amounts.push([o, o + 1, nouns]); for (const n of nouns) { const i = text.indexOf(n); got.words.push([o + i, o + i + n.length, 'NOUN', n]); } o += text.length + 2; }
  return { blocks, got };
}
const prose = (n, from = 0) => Array.from({ length: n }, (_, i) => [`Something was told here, part ${from + i}`, 't', ['part']]);
const offer = (a, rows) => { const { blocks, got } = pageOf(rows), R = a.lpRead(blocks, got, K), o = a.pkKind(R); return o.key && { o, R, blocks, said: o.parts.map((p) => blocks[p.j].text) }; };

test('what a page is for: the steps and what they use are found by how close the asking stands on this page, whatever the page is about, and the talk round them is left out', () => {
  const a = load(), cake = [['Dough', '', [], 'h6'], ['3 eggs', 'n', ['eggs']], ['1 cup milk', 'n', ['milk']], ['Method', '', [], 'h2'], ['Mix the eggs and milk', 'a', ['eggs', 'milk']], ['Pour milk over eggs', 'a', ['milk', 'eggs']], ['Turn the eggs', 'a', ['eggs']], ['Cool the milk', 'a', ['milk']], ['Serve the eggs', 'a', ['eggs']]];
  const got = offer(a, [...prose(12), ...cake, ...prose(14, 20)]); assert.ok(got); assert.deepEqual(plain(got.said), cake.map((r) => r[0])); assert.deepEqual(plain(got.o.parts.map((p) => p.kind)), ['head', 'need', 'need', 'head', 'step', 'step', 'step', 'step', 'step']);
  const bike = [['Undo the bolt', 'a', ['bolt']], ['Lift the wheel off the bolt', 'a', ['wheel', 'bolt']], ['Clean the wheel', 'a', ['wheel']], ['Oil the bolt', 'a', ['bolt']], ['Put the wheel back', 'a', ['wheel']]]; assert.deepEqual(plain(offer(a, [...prose(15), ...bike, ...prose(15, 30)]).said), bike.map((r) => r[0]), 'no amounts are needed');
});

test('what a page is for: nothing is claimed of a page that only has an order here and there, says the same button over and over, or is told throughout; and a page read before this was marked claims nothing', () => {
  const a = load(), stray = [...prose(8), ['Join the club', 'a', ['club']], ...prose(9, 10), ['See all books', 'a', ['books']], ...prose(8, 30), ['Report a fault', 'a', ['fault']], ...prose(6, 50)]; assert.ok(!offer(a, stray));
  assert.ok(!offer(a, prose(10).flatMap((p) => [p, ['Reply', 'a', []]])), 'the same words again and again are the page\'s furniture'); assert.ok(!offer(a, prose(20)));
  const { blocks, got } = pageOf(prose(5)); delete got.asks; delete got.amounts; assert.equal(a.pkKind(a.lpRead(blocks, got, K)).key, '');
  const ends = [['Cut the cord', 'a', ['cord']], ['Tie the cord', 'a', ['cord']], ['Pull the cord', 'a', ['cord']], ['Burn the cord', 'a', ['cord']], ['Wax the cord', 'a', ['cord']]]; assert.deepEqual(plain(offer(a, [...prose(15), ...ends, ['Read more stories', 'a', ['stories']], ...prose(15, 40)]).said), ends.map((r) => r[0]), 'an order about something else, right after, is not one of the steps');
  assert.ok(!offer(a, [...prose(10), ['I ate 2 cords', 'n', ['soup']], ...ends, ...prose(12, 40)]).said.includes('I ate 2 cords'), 'a count of what the steps do not use');
});

test('what a page is for, on the card: first, in the page\'s own lines, as text and never as markup, with each amount to tick and each step a click to its place', () => {
  const a = load(), rows = [...prose(12), ['3 <b>eggs</b> 1 cup milk', 'n', ['eggs']], ['Mix the eggs', 'a', ['eggs']], ['Beat the eggs', 'a', ['eggs']], ['Fry the eggs', 'a', ['eggs']], ['Salt the eggs', 'a', ['eggs']], ['Eat the eggs', 'a', ['eggs']], ...prose(12, 30)], { blocks, got } = pageOf(rows); blocks[12].lines = [0, 14];
  const R = a.lpRead(blocks, got, K), h = a.lpOfferHtml({ read: R, job: { ticks: new Set() } }); assert.equal(h.split('type="checkbox"').length - 1, 2, 'one for each line the page wrote'); assert.ok(h.includes('>3</button> &lt;b&gt;eggs&lt;/b&gt;</span>') && h.includes('>1</button> cup milk</span>') && !h.includes('<b>')); assert.equal(h.split('lp-step-row').length - 1, 5); assert.ok(h.includes('what is wrong'));
});

test('the names to mark on the page are places in its blocks; only what Elinor settled is marked', () => {
  const a = load(), R = a.lpRead(BLOCKS, GOT, K), marks = plain(a.lpMarks(R)); assert.ok(marks.length >= 3); for (const [j, s, e] of marks) assert.ok(['Ada Byron', 'Lord Byron', 'Byron'].includes(BLOCKS[j].text.slice(s, e)), BLOCKS[j].text.slice(s, e));
});

test('the page stays as it is: what the host runs in it puts nothing into it, and takes and gives only numbers; a page whose words were not given out cannot be made interactive', () => {
  const src = fs.readFileSync(new URL('../../desktop/page-live.cjs', import.meta.url), 'utf8'), L = createRequire(import.meta.url)('../../desktop/page-live.cjs'), host = fs.readFileSync(new URL('../../desktop/browser-host.cjs', import.meta.url), 'utf8'), body = host.slice(host.indexOf('async pageLive('), host.indexOf('/** the sites with a kept sign-in; use one always'));
  for (const w of ['innerHTML', 'append', 'insertBefore', 'setAttribute', 'createElement(', 'surroundContents', 'preventDefault', 'stopPropagation']) assert.ok(!src.includes(w), w);
  assert.equal(L.liveScript('eval', {}), ''); const s = L.liveScript('jump', { j: '1);alert(1', a: -4, e: 3 }); assert.ok(s.endsWith('("jump",{"j":0,"a":0,"e":3})')); new vm.Script(L.liveScript('start', { texts: ['a'], marks: [[0, 0, 1], 'x'] })); assert.ok(L.liveScript('start', { texts: ['</script>'], marks: [[0, 0, 1], 'x'] }).endsWith('"marks":[[0,0,1]]})'));
  assert.deepEqual(L.cleanLive('next', { j: 1, at: 2, more: 'x' }), { j: 1, at: 2 }); assert.equal(L.cleanLive('next', { j: '1', at: 2 }), null); assert.equal(L.cleanLive('next', null), null);
  assert.ok(body.includes('t.isPrivate') && body.includes('!t.live') && body.includes("(what !== 'stop' && plainUrl(contents.getURL()) !== t.live)") && body.includes('executeJavaScriptInIsolatedWorld(WORLD')); assert.ok(host.indexOf("t.live = got ?") > host.indexOf("no: 'never'"), 'only after every refusal');
});

const COOK = [...prose(12), ['3/4 cup milk, warm (100-110F)', 'n', ['milk']], ['2 1/4 cups (300g) flour', 'n', ['flour']], ['Mix the milk and flour', 'a', ['milk', 'flour']], ['Beat the milk', 'a', ['milk']], ['Roll flour for 10 minutes', 'a', ['flour']], ['Bake the flour at 350F', 'a', ['flour']], ['Cool the milk', 'a', ['milk']], ...prose(12, 30)];
const cook = (a, rows = COOK) => { const { blocks, got } = pageOf(rows), R = a.lpRead(blocks, got, K), k = a.pkKind(R); return { R, k, row: (words, o) => { const p = k.parts.find((x) => blocks[x.j].text === words); return a.pkAmounts(R, p, p.rows[0], o).map((x) => x.text).join(''); } }; };

test('amounts: what is counted is made more or less, in every way the page writes a number; minutes, heat and sizes stay; what was changed says what the page has', () => {
  const a = load(), c = cook(a); assert.equal(c.k.key, 'do+count'); assert.deepEqual(plain(a.pkCan(c.R)), { times: true, measure: true, parts: ['need', 'step'] });
  assert.equal(c.row('3/4 cup milk, warm (100-110F)', { times: 2 }), '1 1/2 cup milk, warm (100-110F)'); assert.equal(c.row('2 1/4 cups (300g) flour', { times: 2 }), '4 1/2 cups (600g) flour'); assert.equal(c.row('2 1/4 cups (300g) flour', { times: 1 / 3 }), '3/4 cups (100g) flour');
  assert.equal(c.row('Roll flour for 10 minutes', { times: 3 }), 'Roll flour for 10 minutes'); assert.equal(c.row('Bake the flour at 350F', { times: 3 }), 'Bake the flour at 350F');
  const p = c.k.parts[0]; assert.equal(a.pkAmounts(c.R, p, p.rows[0], { times: 2 }).find((x) => x.was).was, '3/4'); assert.equal(c.row('3/4 cup milk, warm (100-110F)', {}), '3/4 cup milk, warm (100-110F)', 'as it is, it is the page\'s own');
  assert.deepEqual(plain(a.pkNumbers('\u00bd cup, 1\u00bd cup, 2-4 eggs, 1-inch', 'en').map((x) => [x.lo, x.hi, x.joined])), [[.5, null, false], [1.5, null, false], [2, 4, false], [1, null, true]]);
});

test('any number you point at can be the one the rest follows, and the panel has each amount to click; without amounts there is none', () => {
  const a = load(), rows = [...COOK.slice(0, 12), ['Makes 8 buns', 'n', []], ...COOK.slice(12)], { blocks, got } = pageOf(rows), R = a.lpRead(blocks, got, K), at = R.text.indexOf('8 buns'), pr = { read: R, job: { jump: () => {} } };
  assert.deepEqual(plain(a.pkNumberAt(R, at)), { j: 12, lo: 8, start: 6, end: 7 }); assert.equal(a.pkNumberAt(R, at + 3), null); assert.ok(a.lpCountHtml(pr, at).includes('value="8"')); assert.equal(a.lpCountHtml(pr, at + 3), '');
  const h = a.lpOfferHtml(pr); assert.ok(h.includes('lpAmount(event,0.75)') && h.includes('lpAmount(event,300)') && !h.includes('lpAmount(event,10)') && !h.includes('lpAmount(event,350)'));
});

test('what is needed is a list wherever it stands, with all its items; what stands between it and the steps is not taken for either, and a list of steps goes on to its end', () => {
  const a = load(), rows = [['You need', 'n', []], ['2 boards', 'n', ['board']], ['8 screws', 'n', ['screw']], ['Glue', 'n', []], ...prose(9), ['Steps', 'n', []], ['Sand the boards', 'a', ['board']], ['Drill the boards', 'a', ['board']], ['Turn the screws', 'a', ['screw']], ['Glue the boards', 'a', ['board']], ['Hang the boards', 'a', ['board']], ['And now it is done', 'n', []], ...prose(9, 30)], { blocks, got } = pageOf(rows); for (const j of [1, 2, 3, 14, 15, 16, 17, 18, 19]) blocks[j].kind = 'li'; blocks[0].kind = blocks[13].kind = 'h2';
  const k = a.pkKind(a.lpRead(blocks, got, K)); assert.deepEqual(plain(k.parts.map((p) => [p.j, p.kind])), [[0, 'head'], [1, 'need'], [2, 'need'], [3, 'need'], [13, 'head'], [14, 'step'], [15, 'step'], [16, 'step'], [17, 'step'], [18, 'step'], [19, 'step']]);
});

test('measures: the other system is worked out only where the page does not give it itself, and heat with it', () => {
  const a = load(), c = cook(a); assert.match(c.row('3/4 cup milk, warm (100-110F)', { measure: 'metric' }), /^175 mL milk, warm \(40-45\u00b0C\)$/); assert.equal(c.row('2 1/4 cups (300g) flour', { measure: 'metric' }), '2 1/4 cups (300g) flour'); assert.equal(c.row('Bake the flour at 350F', { measure: 'metric' }), 'Bake the flour at 175\u00b0C'); // regex-ok: a measure
});

test('a measure is known by every spelling the browser has for it, and the evidence never contradicts the kind', () => {
  const a = load(), c = cook(a); assert.deepEqual(plain(a.pkNumbers('1 litre, 1 liter, 2 Litres', 'en').map((x) => x.unit && x.unit[3])), ['liter', 'liter', 'liter']);
  const w = plain(a.pkWhy(c.R)); assert.ok(w.every((x) => x.holds), JSON.stringify(w));
});

test('what can be changed is the kind\'s: a page with steps and nothing counted has no amounts and no measures', () => {
  const a = load(), c = cook(a, [...prose(15), ['Undo the bolt', 'a', ['bolt']], ['Lift the wheel off the bolt', 'a', ['wheel', 'bolt']], ['Clean the wheel', 'a', ['wheel']], ['Oil the bolt', 'a', ['bolt']], ['Put the wheel back', 'a', ['wheel']], ...prose(15, 30)]);
  assert.equal(c.k.key, 'do'); assert.deepEqual(plain(a.pkCan(c.R)), { times: false, measure: false, parts: ['step'] }); const h = a.lpOfferHtml({ read: c.R, job: {} }); assert.ok(!h.includes('lp-times') && !h.includes('Measures') && h.includes('Layout'));
});

test('a layout follows the kind: used by itself on a page nearer to the one it was made on than others read, offered where that cannot be told, and never again where you said no', () => {
  const a = load(), c = cook(a), words = plain(a.pkWords(c.R)), L = { id: 'x', name: 'Mine', kind: 'do+count', order: 'needs-first', pages: [{ title: 'T', words }] }, other = { kind: 'do+count', words: ['of screw', 'of panel'] };
  assert.equal(a.pkChoose(c.R, [L], []).layout.id, 'x', 'the page itself'); const near = { ...L, pages: [{ title: 'T', words: [...words.slice(1), 'of egg'] }] };
  assert.equal(a.pkChoose(c.R, [near], []).sure, false); assert.equal(a.pkChoose(c.R, [near], [other]).sure, true); assert.equal(a.pkChoose(c.R, [{ ...near, not: [{ title: '', words }] }], [other]).layout.id, ''); assert.equal(a.pkChoose(c.R, [{ ...near, kind: 'do' }], [other]).layout.id, '', 'another kind');
  const bad = plain(a.pkLayout({ order: 'x', looks: { need: '<b>', evil: 'y' }, hide: ['step', 'z'], size: 9, pages: 'n' })); assert.deepEqual([bad.order, bad.looks.need, bad.hide, bad.size, bad.pages, 'evil' in bad.looks], ['page', 'ticks', ['step'], 'normal', [], false]);
  assert.equal(a.pkLaid(c.R, a.pkLayout({ order: 'steps-first' }))[0].kind, 'step'); assert.ok(a.pkLaid(c.R, a.pkLayout({ hide: ['need'] })).every((p) => p.kind !== 'need'));
});

test('a fault names the first stage that lost it, is written down, and changes nothing for the page; a page that is not to be remembered leaves only the stage', () => {
  const ctx = load({ window: { KhoraText: K }, document: { getElementById: () => null, querySelector: () => null } }), c = cook(ctx), tr = (j) => plain(ctx.pkTrace(c.R, j)).find((s) => !s.ok)?.stage; assert.equal(tr(0), 'marks'); assert.equal(tr(13), undefined); assert.equal(tr(999), 'words');
  const rep = cook(ctx, [...prose(12), ['Reply to the post', 'a', ['post']], ['Reply to the post', 'a', ['post']], ...prose(5, 40)]); assert.equal(plain(ctx.pkTrace(rep.R, 12)).find((s) => !s.ok).stage, 'once'); const before = JSON.stringify(c.k), job = { pr: { read: c.R }, read: c.R, page: { title: 'Secret', url: 'https://a.example/x' }, remember: false }, f = ctx.lpFault(job, 0); assert.deepEqual([f.stage, f.title, f.url, f.part], ['marks', '', '', '']); assert.equal(JSON.stringify(ctx.pkKind(c.R)), before); assert.equal(ctx.lpFault({ ...job, remember: true }, 0).title, 'Secret');
});

test('a short page with a few steps in a row is not thrown out by the luck of the shuffles: five in a row of eighteen hold wherever they stand, three do not', () => {
  const a = load(), at = (n, from, of) => { const rows = [...prose(from), ...Array.from({ length: n }, (_, i) => [`Turn the wheel ${'abcdefgh'[i]}`, 'a', ['wheel']]), ...prose(of - n - from, 40)]; return !!offer(a, rows); };
  assert.deepEqual([0, 3, 7, 13].map((f) => at(5, f, 18)), [true, true, true, true]); assert.deepEqual([0, 7].map((f) => at(3, f, 18)), [false, false]);
});

test('an item is one saying: readers\' comments in a list, with amounts in them, are not what is needed', () => {
  const a = load(), rows = [['You need', 'n', []], ['2 eggs', 'n', ['egg']], ['3 cups flour', 'n', ['flour']], ...prose(9), ['Beat the eggs', 'a', ['egg']], ['Add the flour', 'a', ['flour']], ['Mix the eggs in', 'a', ['egg']], ['Bake the flour', 'a', ['flour']], ['Eat the eggs', 'a', ['egg']], ...prose(9, 30), ['I used 4 eggs. It was good.', 'n', ['egg']], ['We had 5 eggs. They were fine.', 'n', ['egg']], ['My 6 eggs broke. I wept.', 'n', ['egg']]], { blocks, got } = pageOf(rows); for (const j of [1, 2, 26, 27, 28]) blocks[j].kind = 'li';
  got.sentences = got.sentences.flatMap((s) => { const [x, y] = s, t = blocks.map((b) => b.text).join('\n\n').slice(x, y), i = t.indexOf('. '); return i < 0 ? [s] : [[x, x + i + 1, ...s.slice(2)], [x + i + 2, y, ...s.slice(2)]]; });
  assert.deepEqual(plain(a.pkKind(a.lpRead(blocks, got, K)).parts.filter((p) => p.kind === 'need').map((p) => p.j)), [1, 2]);
});
