// A question asked a second time is answered at once from what was kept, and only while what the answer stood on still stands.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openKept } from '../elinor/chat/kept.mjs';
import { openDesk, serveDesk } from '../elinor/chat/desk.mjs';

/** a log in memory and on the disk, with just what kept.mjs and desk.mjs use */
function logs() {
  const store = new Map(); let n = 0;
  const h = (name, o) => { const k = `${o.dir}/${name}`; if (!store.has(k)) store.set(k, { E: [], B: new Map() }); return store.get(k); };
  const weave = (r, e) => { const x = { ...e, id: `e${n++}`, at: new Date().toISOString() }; r.E.push(x); return x; };
  return { open: h, entries: (r) => r.E.slice(), hasKind: (r, k) => r.E.some((e) => e.kind === 'kind' && e.body.name === k), weave, weaveUnchained: weave, canonical: JSON.stringify,
    putBlob: (r, b) => { const k = `b${n++}`; r.B.set(k, b); return k; }, getBlob: (r, k) => r.B.get(k), fileEntries: () => ({ entries: [] }) };
}
const noun = [{ upos: 'PROPN', feats: '_' }], pron = [{ upos: 'PRON', feats: 'Person=3|PronType=Prs' }];
const heard = (rows = noun, x = {}) => ({ language: 'eng', rows, said: [{ act: 'question', ...x }] });
const ask = (x = {}) => ({ talk: 'a', text: 'What is the capital of France?', locale: null, mode: { quick: true }, own: [], before: '', ...x });
const PARIS = [{ looking: 'x' }, { tongue: { says: [{ value: 'Paris' }] } }];
const give = (K, a, lines = PARIS, how = {}) => K.keep(K.at(a), a, lines, { by: 'found', heard: heard(), ...how });
const fresh = (P = logs(), version = 'v1') => openKept({ P, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'kept-')), version, say: (x) => assert.fail(x) });

test('asked again, in another talk and after other things were said, it is given again', () => {
  const K = fresh(); assert.equal(K.find(ask()), null); assert.equal(give(K, ask()), true);
  assert.deepEqual(K.find(ask({ talk: 'b', before: 'we spoke of ships' })).lines, [PARIS[1]]);
  assert.equal(K.find(ask({ text: 'What is the capital of Spain?' })), null);
});
test('a new start has it; another edition of her does not', () => {
  const P = logs(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-')), open = (version) => openKept({ P, dir, version });
  give(open('v1'), ask()); assert.deepEqual(open('v1').find(ask()).lines, [PARIS[1]]); assert.equal(open('v2').find(ask()), null);
});
test('something told, or a text of theirs more or fewer, and it is worked out again', () => {
  const K = fresh(), own = ask({ own: ['n1'] }); give(K, own); assert.ok(K.find(own));
  assert.equal(K.find(ask({ own: ['n1', 'n2'] })), null); assert.equal(K.find(ask()), null);
  K.heard('a', 'I put it in the drawer.', { said: [{ act: 'statement', asserted: true }] }); assert.equal(K.find(own), null);
});
test('an answer given over their own texts is on no log, and goes when a text goes', () => {
  const P = logs(), K = fresh(P), own = ask({ own: ['n1'] }); give(K, own); const r = [...P.entries(P.open('kept', { dir: 'none' }))]; assert.equal(r.length, 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-')), K2 = openKept({ P, dir, version: 'v1' }); give(K2, own); assert.equal(P.entries(P.open('kept', { dir })).filter((e) => e.kind === 'elinor.kept').length, 0);
  K.forget(); assert.equal(K.find(own), null);
});
test('what leans on what was said before is given again only where the same was', () => {
  const K = fresh(), a = ask({ text: 'When did he die?', before: 'Ada Lovelace' }); give(K, a, PARIS, { heard: heard(pron) });
  assert.ok(K.find(ask({ ...a, before: 'Ada Lovelace\nWhen did he die?' })), 'straight after, in the same talk');
  K.at(ask({ text: 'Who was Byron?' })); assert.equal(K.find(ask({ ...a, before: 'Byron' })), null); assert.ok(K.find(ask({ ...a, talk: 'b' })), 'another talk, the same before it');
  const M = fresh(), m = ask({ text: 'What is Mercury?', before: 'planets' }); give(M, m, [{ tongue: { says: [1], others: ['the god'] } }]); assert.equal(M.find(ask({ ...m, talk: 'b', before: 'metals' })), null);
});
test('the clock, her own record, a telling, a fault and a claim are not kept', () => {
  const K = fresh();
  for (const x of [{ clock: 1 }, { herself: 1 }, { recalled: 1 }, { again: 1 }]) assert.equal(give(K, ask(), PARIS, { by: 'settled', heard: heard(noun, x) }), false);
  assert.equal(give(K, ask(), PARIS, { by: 'never' }), false); assert.equal(give(K, ask(), [{ error: 'broke' }]), false); assert.equal(give(K, ask(), [{ note: '∅' }], { by: null, heard: { rows: noun, said: [{ act: 'statement' }] } }), false);
  assert.equal(K.find(ask()), null);
});
test('a question that found nothing says so at once, marked to be looked for again', () => {
  const K = fresh(); assert.equal(give(K, ask(), [{ note: '∅' }], { by: null }), true); assert.equal(K.find(ask()).none, true); give(K, ask()); assert.equal(K.find(ask()).none, false);
});
test('what came of a press is what is given the next time', () => {
  const K = fresh(); give(K, ask(), [{ choose: { id: 'i', sends: 'france capital' } }], { by: 'found', offers: () => ({ sends: 'france capital', quick: true }) });
  assert.deepEqual(K.find(ask()).offers, { i: { sends: 'france capital', quick: true } }); K.looked('i', [{ looking: 'x' }, { found: { groups: [1] } }]); assert.deepEqual(K.find(ask()).lines, [{ found: { groups: [1] } }]);
});
test('on a desk, one asked before does not wait for one being worked on', async () => {
  const P = logs(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-kept-')), desk = openDesk({ dir, P, writer: 'x' }); let free; const held = new Promise((r) => { free = r; });
  const s = serveDesk({ desk, every: 5, quick: (m) => (m.text === 'again' ? { out: [{ note: 'kept' }] } : null), respond: async () => { await held; return { out: [{ note: 'new' }] }; } });
  desk.say('space.message', 'm1', { id: '1', chat: 'c', text: 'long' }); await new Promise((r) => setTimeout(r, 30)); desk.say('space.message', 'm2', { id: '2', chat: 'c', text: 'again' }); await new Promise((r) => setTimeout(r, 40));
  const of = () => desk.entries().filter((e) => e.kind === 'elinor.reply').map((e) => e.body.re); assert.deepEqual(of(), ['2']); free(); await new Promise((r) => setTimeout(r, 40)); s.stop(); assert.deepEqual(of(), ['2', '1']);
});
test('an answer cut short is given at once, looked for again, and on no log until it is whole', () => {
  const P = logs(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-')), K = openKept({ P, dir, version: 'v1' }), on = () => P.entries(P.open('kept', { dir })).filter((e) => e.kind === 'elinor.kept').length;
  give(K, ask(), [{ tongue: { says: [{ value: 'Lyon' }], cut: true } }]); assert.equal(K.find(ask()).none, true); assert.equal(on(), 0);
  give(K, ask(), [{ note: '∅' }], { by: null }); assert.equal(K.find(ask()).lines[0].tongue.says[0].value, 'Lyon', 'not found this time: what was found stays');
  give(K, ask()); assert.equal(K.find(ask()).none, false); assert.deepEqual(K.find(ask()).lines, [PARIS[1]]); assert.equal(on(), 1);
  give(K, ask({ text: 'Who?' }), [{ tongue: { unmet: true, says: [] } }]); assert.equal(K.find(ask({ text: 'Who?' })).none, true);
});
test('whether anything was told in a talk is known, and a question is no telling', () => {
  const K = fresh(); assert.equal(K.told('a'), false); K.heard('a', 'Who swam?', heard()); assert.equal(K.told('a'), false);
  K.heard('a', 'Mona swam.', { said: [{ act: 'statement', asserted: true }] }); assert.equal(K.told('a'), true); assert.equal(K.told('b'), false);
});
