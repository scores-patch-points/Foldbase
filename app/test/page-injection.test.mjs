// What another member of a space writes is drawn by the page, and the page is where this device's keys are: markup or script that reaches it can open every space kept at this address.
// Each case here writes what a member can write (any field of an entry, any JSON value in it), runs the page's own code over it (cut out of the page and run in a vm), and reads what
// would be put into the document. Each has a control beside it: the same thing written honestly, which must still be drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as Chat from '../chat.mjs';
import * as Relational from '../relational.mjs';
import { branchesOf } from '../branches.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(app, f), 'utf8');
const page = read('index.html');
const cut = (src) => (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return src.slice(a, b); };
const between = cut(page);
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };

const TAG = '"><img src=x onerror=run()>';   // closes an attribute and opens an element with a handler
const JS = "');run();//";                      // closes a string inside a handler the page wrote
const clean = (html, what) => assert.ok(!html.includes('<img src=x'), `${what} put an element of the writer's into the page:\n${html}`);
const HASH = 'ab'.repeat(32);

/** the page's own door for entries and its own fold, over these entries; `run` evaluates in that page */
function pageWith(written, code = [], globals = {}) {
  const cx = vm.createContext({ Chat, U: { ws: 'w1' }, ENGINE: {}, D: null, ic: () => '', ...globals });
  cx.window = cx;
  vm.runInContext(['var LOG=[];', line('const esc='), line('const FONTS='), between('const IDISH=', 'const photoSrc='), between('/* ================= FOLD: state = fold(log)', '/* ================= SEED'), line('const TB='), line('const wsTables='), ...code].join('\n'), cx);
  cx.WRITTEN = JSON.stringify(written.map(([op, body], i) => ({ id: `e${i}`, seq: i + 1, ts: 1, ok: true, writer: 'guest.0a0b0c0d.x', op, body })));
  vm.runInContext('for(const e of JSON.parse(WRITTEN)){const x=safeEntry(e);if(x)LOG.push(x);}D=fold();', cx);
  return (src) => vm.runInContext(src, cx);
}

// ---- a voice note's transcript: each word carries the second it was heard at, and that second is written into an attribute and a handler
const transcript = [line('const transcriptText='), between('function transcriptBox(', 'async function transcriptSave(')];
const voice = (words) => [['doc+', { id: 'n1', ws: 'w1', title: 'Trip', kind: 'note' }], ['voice+', { doc: 'n1', hash: HASH, secs: 3, mime: 'audio/webm' }], ['voice-t=', { doc: 'n1', hash: HASH, words }]];
test("a transcript word's time written by another member is a number by the time it is drawn", () => {
  for (const bad of [TAG, [TAG], { toString: null, s: TAG }, '1);run();//']) {
    const html = pageWith(voice([{ w: 'hello', t0: bad, t1: bad }]), transcript)('transcriptBox(D.docs[0],D.docs[0].voice[0])');
    clean(html, 'a word time'); assert.ok(!html.includes('run()'), html);
  }
  const html = pageWith(voice([{ w: 'hello', t0: 1.25, t1: 1.6, p: 0.9 }, { w: 'there', t0: 61.5, t1: 62 }]), transcript)('transcriptBox(D.docs[0],D.docs[0].voice[0])');
  assert.ok(html.includes('data-t="1.25"') && html.includes(`vSeek('${HASH}',61.5)`) && html.includes('title="1:01"'), html);
});
test('a transcript kept in the older form, a word as a list, still reads', () => {
  assert.equal(pageWith(voice([['hello', 0, 1], ['there', 1, 2]]), transcript)('transcriptText(D.docs[0].voice[0])'), 'hello there');
  assert.equal(pageWith(voice('not a list'), transcript)('transcriptText(D.docs[0].voice[0])'), '');
});

// ---- fields whose shape the door checks: the check was only made of strings, and a list is a string again once it is concatenated
const tablesPage = [between('function vWs(){', 'function openFile(')];
test("a table's standard written as a list or an object is not put into the page", () => {
  for (const bad of [[TAG], [[TAG]]]) clean(pageWith([['ws+', { id: 'w1', name: 'Work' }], ['tb+', { id: 't1', ws: 'w1', name: 'Budget', std: bad }]], tablesPage)('vWs()'), 'std as a list');
  assert.ok(pageWith([['ws+', { id: 'w1', name: 'Work' }], ['tb+', { id: 't1', ws: 'w1', name: 'Budget', std: 'OCDS' }]], tablesPage)('vWs()').includes('>OCDS</span>'));
  assert.ok(!pageWith([['ws+', { id: 'w1', name: 'Work' }], ['tb+', { id: 't1', ws: 'w1', name: 'Budget', std: null }]], tablesPage)('vWs()').includes('chip c-n'));
});
test("a paragraph's kind written as a list is not put into an earlier version of a document", () => {
  const code = [line('const bHtml='), between('function blkRow(', 'function curBlk(')];
  const doc = (t) => [['doc+', { id: 'd1', ws: 'w1', title: 'Plan' }], ['blk+', { doc: 'd1', id: 'b1', t, x: 'words' }]];
  clean(pageWith(doc([TAG]), code)('blkRow(D.docs[0],D.docs[0].blocks[0],0,true)'), 'a block kind');
  assert.ok(pageWith(doc('h1'), code)('blkRow(D.docs[0],D.docs[0].blocks[0],0,true)').includes('data-t="h1"'));
});
test('a term or a relation written as a list does not survive the door', () => {
  const at = pageWith([['map', { src: HASH, col: 'Amount', term: [TAG], rel: [TAG], status: 'confirmed' }]]);
  assert.equal(at(`JSON.stringify([D.mapLog[0].term,D.mapLog[0].rel])`), '[null,null]');
  const ok = pageWith([['map', { src: HASH, col: 'Amount', term: 'schema:price', rel: 'exact', status: 'confirmed' }]]);
  assert.equal(ok(`JSON.stringify([D.mapLog[0].term,D.mapLog[0].rel])`), '["schema:price","exact"]');
});

// ---- a change to a field was merged into the field whole, id and kind included
const grid = [between('const FT=[', 'const CAT=['), between('function computeTable(t)', '/* ---- CSV'), line('function fileHashOf'), between('const EDITABLE=', 'function startEdit(')];
const sheet = (...changes) => [['ws+', { id: 'w1', name: 'Work' }], ['tb+', { id: 't1', ws: 'w1', name: 'Budget' }], ['fld+', { tb: 't1', id: 'f1', n: 'Amount', t: 'text' }], ['row+', { tb: 't1', id: 'r1', v: { f1: '12' } }],
  ...changes.map((set) => ['fld=', { tb: 't1', id: 'f1', set }])];
test('a change to a field cannot give it a kind or an id that is markup', () => {
  for (const set of [{ t: TAG }, { t: [TAG] }, { id: TAG }, { t: JS }, { id: JS }]) {
    const run = pageWith(sheet(set), grid), html = run('vData(D.tb[0])');
    clean(html, JSON.stringify(set)); assert.ok(!html.includes(JS), html);
    assert.equal(run('D.tb[0].f[0].id'), 'f1');
    assert.equal(run('D.tb[0].f[0].t'), 'text');
  }
});
test('a change to a field still renames it, retypes it and sets its formula', () => {
  const run = pageWith(sheet({ n: 'Price' }, { t: 'formula', x: '1+1' }, { m: 'schema:price' }, { to: 't1' }), grid);
  assert.equal(run('JSON.stringify(D.tb[0].f[0])'), JSON.stringify({ id: 'f1', n: 'Price', t: 'formula', m: 'schema:price', to: 't1', x: '1+1' }));
});
test('a change to a field that is not an object is left out, and the page still draws', () => {
  for (const set of [null, 'text', 7]) assert.equal(pageWith(sheet(set), grid)('D.tb[0].f[0].n'), 'Amount');
});

// ---- a chat message carries its own account of itself, and the chat's markup (vendor/chat/view.mjs) reads it
const drawn = (body) => pageWith([['chat+', { id: 'c1', title: 'Dinner' }], ['chatmsg+', { chat: 'c1', id: 'm1', role: 'sys', text: 'hi', ...body }]])(
  `D.chats[0].msgs.map(m=>Chat.messageHtml(m,{esc,md:s=>esc(s),ic,badge:()=>''})).join('')`);
test('a chat message written by another member is drawn as words', () => {
  const src = (over) => ({ addr: 'file:abc', title: 'notes.txt', at: 2, of: 7, ...over });
  const cases = {
    mode: { account: { mode: TAG, parts: [] } },
    'mode as a list': { account: { mode: [TAG], parts: [] } },
    standing: { account: { mode: 'tell', parts: [{ standing: TAG, text: 'a' }] } },
    'count of refused words': { account: { mode: 'tell', parts: [{ standing: 'follows', text: 'a' }], refused: { length: TAG } } },
    'passage number': { sources: [src({ at: TAG })] },
    'passage count': { sources: [src({ of: TAG })] },
    check: { checks: [{ standing: TAG, s: 'x' }] },
  };
  for (const [what, body] of Object.entries(cases)) clean(drawn(body), what);
});
test('an address in a chat message cannot close the handler it is written into', () => {
  const cases = {
    source: { sources: [{ addr: JS, title: 'notes.txt', at: 1, of: 1 }] },
    'source as a list': { sources: [{ addr: [JS], title: 'notes.txt', at: 1, of: 1 }] },
    quote: { account: { mode: 'tell', parts: [{ standing: 'excerpt', at: JS, text: 'q' }] } },
    'further citation': { cites: [JS], account: { mode: 'tell', parts: [{ standing: 'excerpt', at: 'file:abc', text: 'q' }] } },
    truth: { account: { mode: 'lie', parts: [{ standing: 'lie', text: 'x', truth: [{ text: 't', at: JS }] }] } },
    backslash: { sources: [{ addr: 'file:abc\\', title: ');run();//', at: 1, of: 1 }] },
  };
  for (const [what, body] of Object.entries(cases)) {
    const html = drawn(body), handlers = html.split('onclick="').slice(1).map((s) => s.slice(0, s.indexOf('"')));
    assert.ok(handlers.length, `${what}: nothing was drawn to click`);
    for (const h of handlers) { assert.match(h, /^goSrc\('[^'\\]*'\)$/, `${what}: ${h}`); }   // regex-ok: the shape of a handler the page wrote
  }
});
test('an honest chat message keeps its sources, its quotes and its checks', () => {
  const html = drawn({ sources: [{ addr: 'file:abc', title: 'notes.txt', at: 2, of: 7, how: 'by words' }], checks: [{ standing: 'supported', s: 'It rained.' }] });
  for (const bit of [`goSrc('file:abc')`, 'passage 2 of 7', 'by words', 'ck supported', 'It rained.']) assert.ok(html.includes(bit), bit);
  const quote = drawn({ cites: ['doc:d9'], account: { mode: 'tell', parts: [{ standing: 'excerpt', at: 'page:p1x.3', text: 'It rained.' }], refused: ['x', 'y'] } });
  for (const bit of [`goSrc('page:p1x.3')`, `goSrc('doc:d9')`, '2 refused', 'It rained.']) assert.ok(quote.includes(bit), bit);
  assert.ok(drawn({ account: { mode: 'lie', parts: [{ standing: 'lie', text: 'x', truth: [{ text: 't', at: 'tb:t1' }] }] } }).includes('A LIE you asked for'));
});

// ---- markdown in a reply, with the name of a file a member chose inside the citation's title
const md = (text, files = []) => pageWith(files.map((f) => ['file+', { ws: 'w1', hash: f.hash, name: f.name, size: 1 }]), [line('const shownName='), between('function srcLabel(a)', 'async function askModel(')], { TEXT: text })('md(TEXT)');
test('a file name written like a link stays inside the title of the citation to it', () => {
  for (const name of ['[x](onmouseover=run//)', '[x](autofocus/onfocus=run//)', '`[a](b)`', '**[a](onclick=run//)**']) {
    assert.equal(md('see [file:abc123]', [{ hash: 'abc123', name }]), `see <a class="src" onclick="goSrc('file:abc123')" title="${name}" aria-label="Open ${name}">↗ source</a>`);
  }
});
test('a link whose address holds a citation is not made into a link', () => {
  const html = md('[x](https://a.example/[file:abc123])', [{ hash: 'abc123', name: ' onmouseover=run//' }]);
  assert.ok(!html.includes('<a href='), html);
  assert.ok(html.includes('title=" onmouseover=run//"'), html);
});
test('only web and mail addresses in a reply become links', () => {
  for (const href of ['javascript:run//', 'JavaScript:run//', '\u0001javascript:run//', 'data:text/html,x', 'vbscript:run']) assert.ok(!md(`[go](${href})`).includes('<a href='), href);
  assert.equal(md('[site](https://example.com/a?b=1)'), '<a href="https://example.com/a?b=1" target="_blank" rel="noopener">site</a>');
  assert.equal(md('write [us](mailto:a@example.com) now'), 'write <a href="mailto:a@example.com" target="_blank" rel="noopener">us</a> now');
  assert.equal(md('[**bold**](http://e.example)'), '<a href="http://e.example" target="_blank" rel="noopener"><b>bold</b></a>');
});
test('the rest of markdown is as it was', () => {
  assert.equal(md('## Plan\n**go** *now* `x<y`\n- one\n- two'), '<h3>Plan</h3><br><b>go</b> <i>now</i> <code>x&lt;y</code><br><ul><li>one</li><li>two</li></ul>');
  assert.equal(md('```\na <b>\n```'), '<pre class="code"><br>a &lt;b&gt;<br></pre>');
  assert.equal(md('forged \u00010\u0001 placeholder [file:abc123]', [{ hash: 'abc123', name: 'n.txt' }]), `forged 0 placeholder <a class="src" onclick="goSrc('file:abc123')" title="n.txt" aria-label="Open n.txt">↗ source</a>`);
});

// ---- screens that read the log without going through the door
test('an automation saved by another member opens with ids and places of its own kind', () => {
  const run = pageWith([], [between('function autoLoad(w)', 'function autoLoadById(')], { AUTO: null, drawAuto: () => {}, autoLive: () => [] });
  run(`autoLoad(${JSON.stringify({ id: 'e1', body: { name: 'digest',
    nodes: [{ id: TAG, type: 'http', fields: {} }, { id: JS, type: 'http' }, { id: [TAG], type: 'http' }, { id: 'a1', type: 'http', x: TAG, y: [TAG] }, { id: 'a2', type: 'store', x: 260, y: 40, fields: { name: 'Feed' } }, null],
    edges: [{ from: TAG, fromPort: 'json', to: 'a2', toPort: 'rows' }, { from: 'a1', fromPort: TAG, to: 'a2', toPort: 'rows' }, { from: 'a1', fromPort: 'json', to: 'a2', toPort: 'rows' }, null] } })})`);
  assert.equal(run('JSON.stringify(AUTO.nodes)'), JSON.stringify([{ id: 'a1', type: 'http', x: 0, y: 0, fields: {} }, { id: 'a2', type: 'store', x: 260, y: 40, fields: { name: 'Feed' } }]));
  assert.equal(run('JSON.stringify(AUTO.edges)'), JSON.stringify([{ from: 'a1', fromPort: 'json', to: 'a2', toPort: 'rows' }]));
});
test("the SQL screen does not write a table's id from the log into a button", () => {
  const screen = (id) => pageWith([], [between('function vSql(){', 'function runSql(){')], { Relational, crumb: () => '', convertMenu: () => '',
    ENGINE: { view: () => [{ id: 'e1', seq: 1, op: 'tb+', body: { id, ws: 'w1', name: 'Budget' } }] } })('vSql()');
  clean(screen(TAG), 'a table id');
  assert.ok(!screen(JS).includes(JS));
  assert.ok(screen('t1').includes(`convertDl('csv','t1')`));
});
test('a branch whose id is not an id is not a branch', () => {
  const L = [TAG, JS, 'b"onclick=run()', 'bm2x9k1ab', 'draft-2'].map((id, i) => ({ id: `e${i}`, seq: i + 1, op: 'branch+', ok: true, body: { id, name: `line ${i}` } }));
  assert.deepEqual([...branchesOf(L).keys()], ['bm2x9k1ab', 'draft-2']);
});

// ---- mail and calendars (people.js)
const people = cut(read('people.js'));
test("an attachment's hash written by another member is a hash or nothing", () => {
  const draw = (hash, have) => {
    const cx = vm.createContext({ SHOWN: {}, TEXTS: new Map(), D: { files: [] }, BLOBS: { has: () => have }, ic: () => '', fmtSize: () => '1 B', wantWords: () => {}, armoredMail: () => false, wordsOf: () => 'hello', strs: (a) => a || [], nameOf: String, bare: String, whenText: () => '' });
    vm.runInContext([line('const esc='), people('function vMessage(m) {', 'async function saveAtt(')].join('\n'), cx);
    cx.M = { id: 'm1', from: 'ana', to: ['ben'], att: [{ name: 'plan.pdf', hash, size: 1 }] };
    return vm.runInContext('vMessage(M)', cx);
  };
  for (const have of [false, true]) { clean(draw(TAG, have), 'an attachment hash'); assert.ok(!draw(JS, have).includes(JS)); clean(draw([TAG], have), 'an attachment hash as a list'); }
  assert.ok(draw(HASH, false).includes(`fetchAttachment('${HASH}')`));
});
test("a calendar's name from another member is read by its checkbox, never run", () => {
  let html = '';
  const id = `a0|${JS}`, cx = vm.createContext({ ENGINE: {}, ic: () => '', hostFetch: () => true, hiddenCals: () => new Set(), bottomSheet: (t, b) => { html = b; },
    PIM: () => ({ subStatus: new Map(), sources: new Map([[id, { id, name: 'Shared', color: '#fff', kind: 'ics' }]]) }) });
  vm.runInContext([line('const esc='), people('function calendarsSheet() {', 'function toggleCal(')].join('\n') + '\ncalendarsSheet();', cx);
  assert.ok(html.includes('onchange="toggleCal(this.dataset.id)"'), html);
  assert.ok(html.includes(`data-id="a0|${JS}"`), html);
  assert.ok(html.includes('onclick="refreshOne(this.dataset.id)"') && html.includes('onclick="removeCalendar(this.dataset.id)"'), html);
  assert.ok(!html.includes("Cal('") && !html.includes("refreshOne('"), html);
});

test('the page exposes fetchSharedFile for its classic script: a file link opens for a new device', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /import \{[^}]*\bfetchSharedFile\b[^}]*\} from '\.\/net\.mjs'/, 'net.mjs is imported in the module script');
  assert.match(html, /window\.fetchSharedFile\s*=\s*fetchSharedFile/, 'and put where openSharedFile (a classic script) can call it');
});

// ---- a link to one file, opened on this origin. A blob address opened in a tab is a page of the origin that made it, run as whatever type it was given.
test('a file opened from a link is handed over as bytes, whatever its sender says it is', async () => {
  for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', '']) {
    let made = null, shown = '';
    const cx = vm.createContext({ Blob, ic: () => '', fmtSize: () => '1 B', fetchSharedFile: async () => ({ bytes: new Uint8Array([60]), name: 'invoice', type }),
      URL: { createObjectURL: (b) => { made = b.type; return 'blob:made'; } }, document: { body: { set innerHTML(v) { shown = v; } } } });
    vm.runInContext([line('const esc='), between('async function openSharedFile(link){', '// drawn as SVG, not on a canvas')].join('\n'), cx);
    await vm.runInContext("openSharedFile('x')", cx);
    assert.equal(made, 'application/octet-stream', type);
    assert.ok(shown.includes('href="blob:made" download="invoice"'), shown);
  }
});

// ---- names from outside, inside a handler. Escaping for HTML does nothing there: the browser undoes it before the script is read, so these are read from the element instead.
const handlersOf = (html) => [...html.split('onclick="').slice(1), ...html.split('oninput="').slice(1)].map((s) => s.slice(0, s.indexOf('"')));
test("a space's name, which a share link chooses, is not written into a handler on the look sheet", () => {
  const tint = cut(read('spacetint.js')), name = `Trip${JS}`;
  for (const look of [{ auto: false, none: false, hue: 30, strength: 'soft' }, { auto: true, none: true, hue: 30, strength: 'soft' }]) {
    let html = '';
    const cx = vm.createContext({ currentSpace: () => name, spaceLabel: (s) => s, spaceLook: () => look, bottomSheet: (t, b) => { html = b; }, ST_HUES: [30, 200], ST_HUE_NAMES: ['Orange', 'Blue'], ST_STRENGTH: { soft: 1, strong: 2 }, ST_STRENGTH_NAMES: { soft: 'Soft', strong: 'Strong' } });
    vm.runInContext([line('const esc='), tint('function spaceLookSheet(space) {', '\n}\n') + '\n}', 'spaceLookSheet()'].join('\n'), cx);
    const handlers = handlersOf(html);
    assert.ok(handlers.length >= 4, html);
    for (const h of handlers) { assert.ok(!h.includes('Trip') && !h.includes('run()'), h); assert.ok(h.includes('this.dataset.space'), h); }
    assert.equal(html.split(`data-space="Trip${JS}"`).length - 1, handlers.length, html);
  }
});
test("a contact's address is not written into the handler of the button that writes to them", () => {
  const cx = vm.createContext({ ic: () => '', emails: [`ana@example.com`, `a@b.c${JS}`], key: null, msgTo: () => {}, strs: (x) => x || [], P: { mail: [] }, c: { id: `c1${JS}`, name: `Ana${JS}`, phones: [`1${JS}`] } });
  const html = vm.runInContext([line('const esc='), "let h = '';", people("  h += '<div class=\"pbtns\">'", "  if (P.mail.length) h += '<div class=\"gt\">MAIL</div>'"), 'h'].join('\n'), cx);
  assert.deepEqual(handlersOf(html), ['msgTo(this.dataset.n,this.dataset.c)', 'compose(null,[this.dataset.to])', 'compose(null,[this.dataset.to])']);
  assert.ok(html.includes('data-to="ana@example.com"') && html.includes(`data-to="a@b.c${JS}"`), html);
});

// ---- the same for a file or a recording shown in the page: what is on screen can be opened in a tab of its own
test('an SVG from another member is shown from an address that is a page of nobody, and a picture is shown as before', async () => {
  const show = async (name, type) => {
    let made = null, shown = null;
    const node = () => ({ appendChild(x) { shown = x; }, classList: { toggle() {} } });
    const cx = vm.createContext({ Blob, TextDecoder, encodeURIComponent, addEventListener: () => {}, isDark: () => false, U: {}, document: { documentElement: { dataset: {} }, getElementById: () => ({ dataset: { hash: HASH }, appendChild() {} }), createElement: node },
      D: { files: [{ hash: HASH, name, type }] }, BLOBS: { get: () => ({ bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') }) }, URL: { createObjectURL: (b) => { made = b.type; return 'blob:made'; } } });
    vm.runInContext(read('viewing.js'), cx);
    await vm.runInContext('mountViewer()', cx);
    return { made, src: shown && shown.src };
  };
  for (const [name, type] of [['logo.svg', 'image/svg+xml'], ['logo.SVG', ''], ['logo', 'image/svg+xml'], ['logo', 'image/svg+xml; charset=utf-8'], ['logo', 'image/anything+XML']]) {
    const r = await show(name, type);
    assert.equal(r.made, null, `${name} ${type}: no address of this origin is made for it`);
    assert.ok(r.src.startsWith('data:image/svg+xml;charset=utf-8,%3Csvg'), `${name} ${type}: ${r.src}`);
  }
  assert.deepEqual(await show('cat.png', 'image/png'), { made: 'image/png', src: 'blob:made' });
  assert.deepEqual(await show('cat', 'image/webp'), { made: 'image/webp', src: 'blob:made' });
});
test('a voice note or a folder picture whose writer calls it a page is not handed to the browser as one', () => {
  const typeOf = (code, given) => {
    let made = null;
    const cx = vm.createContext({ Blob, URL: { createObjectURL: (b) => { made = b.type; return 'blob:made'; } }, BLOBS: { get: () => ({ bytes: new Uint8Array([1]), type: given }) }, fetchIcon: () => {}, GIVEN: given, HASH });
    vm.runInContext(code, cx);
    return made;
  };
  const audio = (t) => typeOf([line('const URLS={};function audioUrl'), 'audioUrl(HASH,GIVEN)'].join('\n'), t);
  const icon = (t) => typeOf([line('const _iurl=new Map();'), line('function iconUrl(hash)'), 'iconUrl(HASH)'].join('\n'), t);
  for (const t of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml']) { assert.equal(audio(t), 'audio/webm', t); assert.equal(icon(t), 'image/png', t); }
  assert.equal(audio('audio/mp4'), 'audio/mp4'); assert.equal(audio('audio/webm;codecs=opus'), 'audio/webm;codecs=opus'); assert.equal(audio('video/webm'), 'video/webm'); assert.equal(audio(''), 'audio/webm');
  for (const t of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) assert.equal(icon(t), t);
});
