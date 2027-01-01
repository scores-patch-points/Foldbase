// AI Chat's words are carried to Elinor's own chat door and her lines come back as one reply.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openDesk, serveDesk } from '../elinor/chat/desk.mjs';
import { EventEmitter } from 'node:events';
import { heardLive, withElinorHere } from '../elinor-here.mjs';
import { makeReaderAsk } from '../vendor/chat/reader-client.mjs';
import { frontOf, makeElinorChat, replyOf, readerRoute, STILL } from '../elinor-chat.mjs';

const inst = { home: '/x', env: { HL_DOOR: 'http://127.0.0.1:1' } };
const res = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
function fake({ die = false } = {}) {
  const runs = [], said = [];
  const spawn = (bin, args) => { runs.push(args[0]); const c = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; if (args[0] === 'start.mjs') setImmediate(() => c.emit('exit', 0)); return c; };
  const get = async (url, o) => {
    if (url.includes('/v1/hyperlexicon')) return res({ schema: 'HyperlexiconDoor@1' });
    if (url.endsWith('/say')) { if (die) throw new TypeError('terminated'); said.push(JSON.parse(o.body)); return res('{"looking":"x"}\n{"note":"You told me."}\n'); }
    return res('page');
  };
  return { runs, said, chat: makeElinorChat({ find: () => inst, spawn, get }) };
}

test('a message goes to her door and her words come back', async () => {
  const f = fake();
  assert.deepEqual(await f.chat.say('Ines lent a ladder.'), { handled: true, text: 'You told me.' });
  assert.equal(f.said[0].text, 'Ines lent a ladder.');
  assert.deepEqual(f.runs, ['chat.mjs']);
  f.chat.close();
});
test('a door that goes down is said, and started again by the next message', async () => {
  const f = fake({ die: true });
  assert.match((await f.chat.say('a')).text, /stopped/);
  assert.equal(f.runs.length, 2, 'asked once more by itself before it is said');
  await f.chat.say('b');
  assert.equal(f.runs.length, 4);
  f.chat.close();
});
test('notes sent to be read are not said to her as messages, and no Elinor means no reader', async () => {
  const f = fake(), got = [], say = (r, code, body) => got.push([code, body]);
  const req = (method, body) => Object.assign((async function* () { yield body; })(), { method, headers: { 'content-type': 'application/json' } });
  await readerRoute(req('POST', '{"message":"a note","attached":true}'), {}, new URL('http://x/reader/api/chat'), f.chat, say);
  assert.equal(f.said.length, 0);
  await readerRoute(req('GET', ''), {}, new URL('http://x/reader/api/state'), makeElinorChat({ find: () => ({ gap: 'none', why: 'it is not on this computer' }) }), say);
  assert.equal(got[1][0], 404);
  f.chat.close();
});
test('the kinds of line her page shows are all said', () => {
  const t = replyOf([{ begin: 1 }, { text: 'Once.', para: true }, { text: 'Then.' }, { offer: { sends: 'x' } }, { answer: { text: 'A lamp.', from: 'Wiktionary' } }]);
  assert.match(t, /^Once\. Then\./); assert.match(t, /From: Wiktionary/); assert.doesNotMatch(t, /button|web/);
});
test('a web offer is held with its words, and only the offered id is pressed', async () => {
  const asked = [], line = (x) => JSON.stringify(x) + '\n';
  const spawn = () => Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill() {} });
  const get = async (url, o) => {
    if (url.includes('/v1/hyperlexicon')) return res({ schema: 'HyperlexiconDoor@1' });
    if (o?.method === 'POST') { asked.push(new URL(url).pathname); return res(url.endsWith('/look') ? line({ note: 'Found it.' }) : line({ offer: { id: 'abc', sends: 'ladder' } })); }
    return res('page');
  };
  const chat = makeElinorChat({ find: () => inst, spawn, get });
  await chat.say('Who built it?');
  assert.deepEqual(chat.offer(), { id: 'abc', sends: 'ladder', books: false });
  assert.equal((await chat.look('other')).handled, false);
  assert.ok(!asked.includes('/look'));
  assert.equal((await chat.look('abc')).text, 'Found it.');
  assert.equal(chat.offer(), null);
  chat.close();
});
test('a reply that is slow is said to be coming, and is given with the next message', async () => {
  let free; const held = new Promise((r) => { free = r; });
  const spawn = () => Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill() {} });
  let n = 0;
  const get = async (url, o) => {
    if (url.includes('/v1/hyperlexicon')) return res({ schema: 'HyperlexiconDoor@1' });
    if (o?.method === 'POST') { if (!n++) await held; return res(JSON.stringify({ note: `answer ${n}` }) + '\n'); }
    return res('page');
  };
  const chat = makeElinorChat({ find: () => inst, spawn, get, replyMs: 30 });
  assert.equal((await chat.say('slow')).text, STILL);
  assert.match((await chat.say('other')).text, /still working on “slow”/);
  free(); await new Promise((r) => setTimeout(r, 20));
  const r = await chat.say('next');
  assert.match(r.text, /^To “slow”:\n\nanswer 1/); assert.match(r.text, /answer 2/);
  chat.close();
});

test('a slow answer can be fetched when it is there, once, and the next message does not repeat it', async () => {
  let free; const held = new Promise((r) => { free = r; });
  const spawn = () => Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill() {} });
  let n = 0;
  const get = async (url, o) => { if (url.includes('/v1/hyperlexicon')) return res({ schema: 'HyperlexiconDoor@1' }); if (o?.method === 'POST') { if (!n++) await held; return res('{"note":"answer"}\n'); } return res('page'); };
  const chat = makeElinorChat({ find: () => inst, spawn, get, replyMs: 20 });
  assert.equal((await chat.say('slow')).later, true);
  assert.deepEqual(chat.later(), { waiting: true });
  free(); await new Promise((r) => setTimeout(r, 20));
  assert.equal(chat.later().out.text, 'answer');
  assert.deepEqual(chat.later(), {});
  assert.equal((await chat.say('next')).text, 'answer');
  chat.close();
});
test('what she does and says is on the page before she has finished, and the page still gets the whole', async () => {
  let free; const held = new Promise((r) => { free = r; }), asked = [];
  const spawn = () => Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill() {} }), enc = new TextEncoder();
  const get = async (url, o) => {
    if (url.includes('/v1/hyperlexicon')) return res({ schema: 'HyperlexiconDoor@1' });
    if (o?.method !== 'POST') return res('page');
    asked.push(JSON.parse(o.body));
    return new Response(new ReadableStream({ async start(c) { c.enqueue(enc.encode('{"looking":"Reading your question…"}\n{"note":"Fir')); c.enqueue(enc.encode('st."}\n')); await held; c.enqueue(enc.encode('{"note":"Second."}\n')); c.close(); } }));
  };
  const chat = makeElinorChat({ find: () => inst, spawn, get });
  const server = http.createServer((q, r) => readerRoute(q, r, new URL(q.url, 'http://x'), chat, (w, code, body) => { w.writeHead(code, { 'content-type': 'application/json' }); w.end(JSON.stringify(body)); }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const live = heardLive(), reader = withElinorHere(makeReaderAsk({ fetch: live, base: `http://127.0.0.1:${server.address().port}/reader` }), live), heard = [];
  const whole = reader.ask('Why?', { docs: [] }, 'k', { on: (x) => heard.push(x) });
  for (let i = 0; i < 200 && !heard.some((x) => x.so); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(heard.some((x) => x.doing === 'Reading your question…'));
  assert.equal(heard.at(-1).so, 'First.');
  free();
  const r = await whole;
  assert.equal(r.text, 'First.\n\nSecond.'); assert.equal(r.answered, true);
  assert.equal(asked[0].quick, true); assert.equal(asked[0].always, false, 'nothing is looked up on the web without a press');
  chat.close(); server.close(); server.closeAllConnections();
});
test('what she finds in her encyclopedia or on the web is shown, never called nothing', () => {
  const X = { thing: { t: 'Nashville' }, what: { t: 'mayor' }, says: [{ key: 'founded', value: '1779', cites: ['https://example.org/a_(b)'] }], held: { edited: '2026' }, url: 'https://en.wikipedia.org/wiki/Nashville' };
  const t = replyOf([{ looking: 'x' }, { thinks: { t: 'y' } }, { tongue: X }, { tongue: X }, { free: true }]);
  assert.match(t, /1779/); assert.match(t, /\[example\.org\]\(https:\/\/example\.org\/a_%28b%29\)/); assert.equal(t.match(/1779/g).length, 1, 'the same answer again takes its place');
  assert.match(replyOf([{ short: { answer: 'Blue', thing: 'sky', passages: [{ t: 'The sky is blue.', title: 'Sky', url: 'https://example.org/' }] } }]), /“The sky is blue\.”/);
  assert.match(replyOf([{ tongue: { ...X, url: 'javascript:alert(1)' } }]), /^(?![\s\S]*javascript:)/);
  assert.ok(replyOf([{ choose: { id: 'a', sends: 'w' } }]));
  assert.match(replyOf([{ versions: { differ: true, key: 'height', groups: [{ value: '8 m', at: [{ lang: 'fr' }] }] } }]), /8 m/);
});
test('on a desk, what she says so far comes before the reply', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-part-')), log = [];
  const P = { open: () => ({}), hasKind: () => true, weave: (h, e) => log.push({ ...e, id: String(log.length) }), entries: () => [...log] };
  const desk = openDesk({ dir, P, writer: 'x' }); let free; const held = new Promise((r) => { free = r; });
  const s = serveDesk({ desk, every: 5, respond: async (m, part) => { part([{ note: 'so far' }]); await held; return { out: [{ note: 'all' }], rest: Promise.resolve() }; } });
  desk.say('space.message', 'm', { id: '1', chat: 'c', text: 'q' });
  const of = (k) => log.filter((e) => e.kind === k);
  for (let i = 0; i < 100 && !of('elinor.part').length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(JSON.parse(desk.read(of('elinor.part')[0].body.blob)).out[0].note, 'so far'); assert.equal(of('elinor.reply').length, 0);
  free(); for (let i = 0; i < 100 && !of('elinor.reply').length; i++) await new Promise((r) => setTimeout(r, 5));
  s.stop(); assert.deepEqual(JSON.parse(desk.read(of('elinor.reply')[0].body.blob)).out, [{ note: 'all' }]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a talk with nothing of the space goes to the quickest node; one with a note stays here; a front that fails is not felt', async () => {
  const at = []; let bad = false;
  const spawn = () => Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill() {} });
  const get = async (url, o) => {
    if (url.includes('/v1/hyperlexicon')) return res({ schema: 'HyperlexiconDoor@1' });
    if (url === 'http://127.0.0.1:9/nodes') return res({ nodes: { far: { ms: 5 } } });
    if (o?.method === 'POST') { const far = url.startsWith('http://127.0.0.1:9/'); at.push(far ? 'front' : 'here'); if (far && bad) throw new TypeError('gone'); return res(url.endsWith('/look') ? '{"note":"found"}\n' : '{"note":"yes"}\n{"offer":{"id":"o","sends":"w"}}\n'); }
    return res('page');
  };
  const chat = makeElinorChat({ find: () => inst, spawn, get, front: 'http://127.0.0.1:9' });
  await chat.say('a'); assert.deepEqual(at, ['front']);
  await chat.look('o'); assert.deepEqual(at, ['front', 'front'], 'what was offered there is looked up there');
  bad = true; assert.equal((await chat.say('b')).text, 'yes'); assert.deepEqual(at.slice(2), ['front', 'here']);
  bad = false; chat.attach('a note'); await chat.say('c'); assert.equal(at.at(-1), 'here');
  assert.equal(frontOf('http://example.org:80'), null); assert.equal(frontOf('http://127.0.0.1:8797/'), 'http://127.0.0.1:8797');
  chat.close();
});

test('a part that fails once is asked again by itself; twice, and it is said', async () => {
  const spawn = () => Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill() {} }); let n = 0, fails = 1;
  const get = async (url, o) => (url.includes('/v1/hyperlexicon') ? res({ schema: 'HyperlexiconDoor@1' }) : o?.method === 'POST' ? res(n++ < fails ? '{"looking":"x"}\n{"error":"late"}\n' : '{"note":"yes"}\n') : res('page'));
  const chat = makeElinorChat({ find: () => inst, spawn, get });
  assert.equal((await chat.say('a')).text, 'yes'); assert.equal(n, 2);
  n = 0; fails = 9; assert.match((await chat.say('b')).text, /could not finish/); assert.equal(n, 2);
  chat.close();
});
