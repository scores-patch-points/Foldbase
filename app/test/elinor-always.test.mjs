// Elinor answers every message in AI Chat, whatever model is chosen beside her. The page's own code is cut out of index.html and run with stand-ins for the models and for her.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const a = page.indexOf('const chatGap='), b = page.indexOf('/* the conversations sit beside the thread', a);
assert.ok(a > 0 && b > a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function world({ mode, local = async () => 'from the model', her = async (on) => { on({ so: 'hers' }); return { answered: true, text: 'hers', cites: [] }; }, here = true, pick = 'ollama:m', entries = [], ext }) {
  const seen = [], signals = [];
  const cx = { window: null, U: { chatBackend: 'model' }, ENGINE: {}, WEB_OFFER: null, AbortController, location: { href: 'http://x/' },
    chatMode: () => mode, chatLocalChosen: () => pick, chatExtSaved: () => entries[0]?.id || '', notesToo: () => false, aiNoted() {}, chatGiven: async () => ({ docs: [] }), chatKey: () => '', talking: () => false, webOffer: async () => {}, fileCards: async () => null, chatSources: () => [],
    EODB_DOORS: { refuseOffDevice() {} }, EODB_OWN: { OLLAMA: 'o', local, entries: () => entries, ask: ext }, EODB_FAR: { offers: () => [], chatFar: async () => { throw new Error('no device'); } },
    Chat: { follows: (text, premises, step) => ({ mode: 'tell', parts: [{ text, standing: 'follows', premises, step }] }) },
    READER: { available: async () => here, ask: async (q, v, k, o) => { signals.push(o.signal); return her(o.on); } } };
  cx.window = cx; vm.createContext(cx); vm.runInContext(page.slice(a, b), cx);
  return { signals, seen, ask: () => cx.ask('q', [], null, () => {}, (x) => seen.push(x)) };
}
test('a model that fails, one that says nothing, and none chosen: her reply stands, and the account says why', async () => {
  for (const o of [{ mode: 'local', local: async () => { throw new Error('refused'); } }, { mode: 'local', local: async () => ' ' }, { mode: 'local', pick: '' }, { mode: 'local', pick: 'device:z' }, { mode: 'external' }, { mode: 'external', entries: [{ id: 'e', url: 'https://x', model: 'm' }], ext: async () => { throw new Error('401'); } }]) {
    const r = await world(o).ask(); assert.equal(r.answer, 'hers', JSON.stringify(o)); assert.match(r.account.parts[0].step, /answered by the chat\. ./);
  }
});
test('she speaks at once while the model is still at it, and both are kept', async () => {
  const w = world({ mode: 'local', local: async () => { await sleep(60); return 'from the model'; } }), p = w.ask();
  await sleep(20); assert.equal(w.seen[0].so, 'hers');
  const r = await p; assert.match(r.answer, /^hers\n\n---\n\nfrom the model$/);
});
test('a model that answers first is the reply, and she is let go of', async () => {
  const w = world({ mode: 'local', her: () => sleep(200).then(() => ({ answered: true, text: 'hers', cites: [] })) }), r = await w.ask();
  assert.equal(r.answer, 'from the model'); assert.ok(w.signals.every((s) => s.aborted));
});
test('an offer to look is not put over a model\'s answer', async () => {
  const w = world({ mode: 'local', local: async () => { await sleep(40); return 'from the model'; }, her: async () => ({ answered: true, none: true, text: 'I don’t know this yet.', cites: [] }) });
  assert.equal((await w.ask()).answer, 'from the model');
});
test('where there is no Elinor and the model fails, both are said', async () => {
  const r = await world({ mode: 'local', here: false, local: async () => { throw new Error('refused'); } }).ask();
  assert.match(r.answer, /refused/); assert.match(r.answer, /not on this device|not running on this device/);
});
