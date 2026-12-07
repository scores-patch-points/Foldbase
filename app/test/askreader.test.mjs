import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tellings, makeReaderAsk } from '../askreader.mjs';

const view = { docs: [{ id: 'd1', paras: ['Dario did not give Pavel the lantern.', 'Who knows?', 'Harold'] }] };
const fake = (reply) => { const sent = []; return { sent, fetch: async (url, o) => { if (!o || o.method !== 'POST') return { ok: true, headers: { get: () => 'application/json' } }; const body = JSON.parse(o.body); sent.push([url, body.message]); return { ok: true, json: async () => (url.endsWith('/api/chat') && body.message.endsWith('?') ? reply : { text: 'Noted.' }) }; } }; };

test('notes are told as sentences; a line that asks is not told', () => {
  assert.deepEqual(tellings(view).map((t) => t.text), ['Dario did not give Pavel the lantern.', 'Harold.']);
});
test('a reply that rests on a sentence cites its note; the notes are told once until the space changes', async () => {
  const f = fake({ handled: true, text: 'Not Dario.', evidence: [{ text: 'Dario did not give Pavel the lantern.' }] });
  const R = makeReaderAsk({ fetch: f.fetch });
  assert.deepEqual(await R.ask('Who gave it?', view, 'a'), { answered: true, text: 'Not Dario.', cites: ['doc:d1'] });
  await R.ask('Who gave it?', view, 'a');
  assert.equal(f.sent.filter(([u]) => u.endsWith('/api/new')).length, 1);
  await R.ask('Who gave it?', view, 'b');
  assert.equal(f.sent.filter(([u]) => u.endsWith('/api/new')).length, 2);
});
test('no answer is said as no answer, without the note about lookups', async () => {
  const R = makeReaderAsk({ fetch: fake({ handled: false, text: "I haven't been told about blood. (Your privacy settings held back 4 lookups.)" }).fetch });
  assert.deepEqual(await R.ask('What is my blood type?', view, 'a'), { answered: false, text: "I haven't been told about blood.", cites: [] });
});
