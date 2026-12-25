// One entry with the wrong shape, from a member's faulty or changed program, must not keep a space shut: the page's own safeEntry and fold are run over every field of every kind of entry they read, each set to what it should never be.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (a, b) => { const i = page.indexOf(a), j = page.indexOf(b, i); assert.ok(i > 0 && j > i, a); return page.slice(i, j); };
const src = cut('const IDISH=', 'const LOGKEPT=').replace(/function safeHtml\(h\)\{.*\n/, "function safeHtml(h){return h==null?null:String(h);}\n") + cut('/* ================= FOLD: state = fold(log)', '/* ================= SEED');   // regex-ok: a line of the page
const quiet = []; const cx = vm.createContext({ console: { warn: (...a) => quiet.push(a.join(' ')) }, window: {}, FONTS: {}, safeBlock: (x) => x, Chat: { foldEntry: (S, e) => { S.chats.push(String(e.body.title || e.body.text || '').trim()); } }, LOG: [] });
vm.runInContext(`${src}; globalThis.run=(L)=>{LOG.length=0;for(const e of L){const x=safeEntry(e);if(x)LOG.push(x);}FOLDED=null;return fold();};`, cx);

const H = 'ab'.repeat(32);
const LOGS = [['space=', { name: 'F' }], ['ws+', { id: 'w1', name: 'W' }], ['ws=', { id: 'w1', name: 'W2' }], ['tb+', { id: 't1', ws: 'w1', name: 'T' }], ['tb=', { id: 't1', name: 'T2' }], ['fld+', { tb: 't1', id: 'f1', n: 'A', t: 'text' }], ['fld=', { tb: 't1', id: 'f1', set: { n: 'B' } }],
  ['row+', { tb: 't1', id: 'r1', v: { f1: 'x' } }], ['rows+', { tb: 't1', rows: [{ id: 'r2', v: { f1: 'y' } }], src: { name: 'a.csv', file: H } }], ['cell=', { tb: 't1', rid: 'r1', fid: 'f1', v: 'z' }], ['view+', { id: 'v1', tb: 't1', json: '{}' }], ['view=', { id: 'v1', tb: 't1', json: '{}' }], ['filen=', { json: '{}' }],
  ['form+', { id: 'o1', tb: 't1', json: '{}' }], ['form=', { id: 'o1', json: '{}' }], ['file+', { ws: 'w1', hash: H, name: 'a', size: 1 }], ['doc+', { id: 'd1', ws: 'w1', title: 'D', kind: 'doc' }], ['doc=', { id: 'd1', title: 'E', labels: ['a'], font: 'serif' }], ['doc+', { id: 's1', ws: 'w1', title: 'S', kind: 'sheet' }],
  ['blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'hi', h: 'hi' }], ['blk=', { doc: 'd1', id: 'b1', x: 'ho', h: 'ho', done: false }], ['blkm=', { doc: 'd1', id: 'b1', after: null }], ['shs=', { doc: 's1', tabs: [{ id: 'x', name: 'One' }], resources: [] }], ['shc=', { doc: 's1', cells: [['x', 0, 0, { v: 1 }]] }],
  ['cmt+', { doc: 'd1', id: 'c1', text: 'q' }], ['cmt=', { doc: 'd1', id: 'c1', resolved: true }], ['share+', { doc: 'd1', who: 'B', role: 'edit' }], ['voice+', { doc: 'd1', hash: H, secs: 1 }], ['voice-t=', { doc: 'd1', hash: H, words: [{ w: 'a', t0: 0, t1: 1 }], text: 'a' }], ['media+', { id: 'm1', title: 'M', secs: 1 }],
  ['project+', { id: 'p1', name: 'P' }], ['feed+', { id: 'e1', url: 'https://a.example', title: 'F' }], ['feed=', { id: 'e1', title: 'G' }], ['chat+', { id: 'h1', title: 'C' }], ['chatmsg+', { chat: 'h1', id: 'i1', role: 'user', text: 't' }], ['ice=', { urls: ['stun:x'] }], ['map', { src: H, col: 'A', term: 'x' }], ['read', { hash: H, tier: 'read' }], ['retract', { of: 'zzz' }], ['tomb+', { of: 'zzz' }]];
const ent = ([op, body], i) => ({ id: `e${i}`, seq: i + 1, ts: 1, ok: true, writer: 'm.x', op, body });
const paths = (o, p = []) => (o && typeof o === 'object' ? Object.keys(o).flatMap((k) => [[...p, k], ...paths(o[k], [...p, k])]) : []);
const WRONG = [5, 'x', true, null, {}, [], [null], [5], [[]], { toString: null, valueOf: null }, [{ toString: null }], { toJSON: 5 }];

test('no field of any kind of entry can stop the fold, and what came before and after it is still there', () => {
  let n = 0; const base = LOGS.map(ent);
  for (let i = 0; i < LOGS.length; i++) for (const body of [...WRONG, ...paths(LOGS[i][1]).flatMap((p) => WRONG.map((w) => { const b = structuredClone(LOGS[i][1]); let o = b; for (const k of p.slice(0, -1)) o = o[k]; o[p.at(-1)] = w; return b; }))]) {
    const L = base.slice(); L.splice(i, 1, ent([LOGS[i][0], body], i)); L.push(ent(['ws+', { id: 'last', name: 'Last' }], 900)); n++;
    let D; try { D = cx.run(L); } catch (e) { assert.fail(`${LOGS[i][0]} ${JSON.stringify(body)}: ${e.message}`); }
    assert.ok(D.ws.some((w) => w.id === 'last'), `${LOGS[i][0]} ${JSON.stringify(body)}`);
  }
  assert.ok(n > 1000, String(n));
});
test('an entry nothing is wrong with is left as it is', () => {
  const v = { f1: { rich: [1, { a: 'b' }] } }, D = cx.run([...LOGS.map(ent), ent(['row+', { tb: 't1', id: 'r9', v }], 800)]);
  assert.equal(JSON.stringify(D.tb[0].r.find((r) => r.id === 'r9').v), JSON.stringify(v)); assert.equal(D.tb[0].r.length, 3); assert.equal(D.docs.find((d) => d.id === 's1').sheet.cells['x|0|0'].v, 1); assert.equal(D.tb[0].r[1].src.name, 'a.csv');
});
test('the counter for new ids: many numbers do not stop the space opening, and a part number in a cell is not counted on from', () => {
  const at = page.indexOf(' const ids=[...JSON.stringify(LOG'), code = page.slice(at, page.indexOf('\n', page.indexOf('CNT=n;', at)));
  const next = (LOG) => new Function('LOG', `let CNT=0;${code}\nreturn [++CNT,++CNT];`)(LOG);
  const rows = Array.from({ length: 200000 }, (_, i) => `ab${100000 + i}`); assert.deepEqual(next([{ body: { rows } }]), [300000, 300001]);
  for (const v of ['sku9007199254740993', 'x1234567890123456789012345']) assert.deepEqual(next([{ body: { v, id: 'd150' } }]), [151, 152]);
  assert.deepEqual(next([]), [101, 102]);
});
