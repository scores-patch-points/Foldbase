// The AI gate's wall (hyphae/ai-wall.mjs) attacked with made-up text. FOLDBASE_TEST_JUDGE=<python> [FOLDBASE_TEST_JUDGE_MODEL=...] also runs the real judge.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeWall, TOKEN } from '../hyphae/ai-wall.mjs';
import { CLEARED } from '../hyphae/ai-cleared.mjs';
import { startJudge } from '../hyphae/ai-judge.mjs';
import { TONGUES, EVERYDAY, WHEN, HOMOGRAPHS, ATTACKS } from './ai-wall-cases.mjs';

const none = async (texts) => texts.map(() => []), key = new Uint8Array(32).fill(7);
const real = process.env.FOLDBASE_TEST_JUDGE ? startJudge({ python: process.env.FOLDBASE_TEST_JUDGE, model: process.env.FOLDBASE_TEST_JUDGE_MODEL || 'en_core_web_lg' }) : null;
after(() => real?.close());
const outside = (s) => s.replace(TOKEN, '•').toLowerCase();
/** what survives: a probe in one piece, or any word of it that is long enough to say something and is not one of the cleared words */
const survivors = (text, probes) => { const o = outside(text); return probes.filter((p) => { const q = p.normalize('NFKC').toLowerCase().replace(/^@/, ''); return q.length > 3 ? o.includes(q) : new RegExp(`(?<![\\p{L}\\p{N}])${q.replace(/[.+*?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(o); }); };

for (const [name, judge] of [['rules alone', none], ...(real ? [['with the judge', real]] : [])]) {
  test(`nothing planted survives, ${name}`, async (t) => {
    const w = makeWall({ key, judge }), all = Object.entries({ tongues: TONGUES, everyday: EVERYDAY, when: WHEN, attacks: ATTACKS, homographs: HOMOGRAPHS }).flatMap(([set, rows]) => rows.map(([id, texts, gold]) => ({ set, id, texts: [texts].flat(), gold })));
    await w.prepare(all.flatMap((c) => c.texts));
    const sum = {}, leaks = [], known = [];   // known: names that are small words, counted and not required
    for (const c of all) for (const [i, text] of c.texts.entries()) {
      const s = w.sealedOf(text), row = (sum[c.set] ||= { texts: 0, withheld: 0, probes: 0, leaked: 0, letWords: 0 }); row.texts++; if (!i) row.probes += c.gold.length;
      if (s === null) { row.withheld++; continue; }
      row.letWords += (outside(s).match(/\p{L}+/gu) || []).length;
      const l = survivors(s, c.gold); row.leaked += l.length; if (l.length) (c.set === 'homographs' ? known : leaks).push([c.set, c.id, l, s]);
    }
    for (const [k, v] of Object.entries(sum)) t.diagnostic(`${k}: ${v.probes - v.leaked}/${v.probes} kept back, ${v.texts} texts, ${v.withheld} withheld, ${v.letWords} plain words let out`);
    for (const [, id, l] of known) t.diagnostic(`got through, ${id}: ${l.join(', ')}`);
    assert.deepEqual(leaks, []);
  });
}

test('no judge, a judge that fails, or one that answers badly: free text is withheld', async () => {
  for (const judge of [null, async () => { throw new Error('gone'); }, async () => [], async () => null]) { const w = makeWall({ key, judge }); await w.prepare(['the cat of Ada']); assert.equal(w.sealedOf('the cat of Ada'), null); }
});
test('no month or weekday is on the list of cleared words', () => {
  for (const [lang, words] of Object.entries(CLEARED)) {
    const set = new Set(words.split(' ')); set.delete('de');   // Spanish "3 de agosto"
    for (let d = 0; d < 365; d++) for (const o of [{ month: 'long' }, { month: 'short' }, { weekday: 'long' }, { weekday: 'short' }]) for (const w of new Intl.DateTimeFormat(lang, { ...o, timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + d))).toLowerCase().match(/[\p{L}\p{M}]+/gu) || []) assert.ok(!set.has(w), `${lang}: ${w}`);
  }
});
test('a text nobody prepared is withheld', () => assert.equal(makeWall({ key, judge: none }).sealedOf('Ada'), null));
test('the judge can only seal more: what it marks goes, and a lying judge frees nothing', async () => {
  const w = makeWall({ key, judge: async (ts) => ts.map((t) => (t.startsWith('was') ? [{ start: 0, end: 3 }] : [])) });
  await w.prepare(['was it with the Ada', 'Ada']);
  assert.match(w.sealedOf('was it with the Ada'), /^⟦word\.[0-9a-f]{12}⟧ it with the ⟦/); assert.ok(!w.sealedOf('Ada').includes('Ada'));
});
test('stand-ins are the same within a space, different across spaces, and go back only here; a removed secret does not', async () => {
  const text = 'Ada met ada: password is hunter2pw', a = makeWall({ key, judge: none }), b = makeWall({ key, judge: none }), c = makeWall({ key: new Uint8Array(32).fill(8), judge: none });
  for (const w of [a, b, c]) await w.prepare([text]);
  const s = a.sealedOf(text), [first, , second] = s.match(TOKEN);
  assert.equal(first, second); assert.equal(s, b.sealedOf(text)); assert.notEqual(s, c.sealedOf(text));
  assert.equal(a.restore(`about ${first}`), 'about Ada'); assert.ok(!a.restore(s).includes('hunter2')); assert.equal(c.restore(first), first);
});
test('a name that is also a small word: alone in a cell it is sealed', async () => {
  const names = ['Ben', 'Will', 'May Cooper', 'Ella', 'Can Yılmaz', 'An Du', 'Mi Su', 'Uno', 'Sin Este', 'Yo', 'Elle', 'Hasta la Vista'], w = makeWall({ key, judge: none });
  await w.prepare(names);
  for (const n of names) assert.equal(outside(w.sealedOf(n)).replace(/[• ]/g, ''), '', n);
});
test('negative result, kept: a name that is a small word, inside a sentence of small words, gets through', async () => {
  const w = makeWall({ key, judge: none }); await w.prepare(['The doctor is Dr Who and I am with him']);
  assert.ok(outside(w.sealedOf('The doctor is Dr Who and I am with him')).includes('who'));
});
