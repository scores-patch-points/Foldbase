// live-gate.mjs: what is personal fires, each thing has to be allowed by itself, and nothing is sent to any place until it is. With a stand-in for the name reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { review, gate, allow, textOf, textsOf, GateError } from '../live-gate.mjs';

const reader = (names) => async (texts) => texts.map((t) => names.flatMap(([n, kind]) => { const at = t.indexOf(n); return at < 0 ? [] : [{ start: at, end: at + n.length, kind }]; }));
const values = (l) => l.map((f) => f.value);
const calm = 'We grow basil and we sell it at the market, so come and see us.';

test('shapes fire whatever they are dressed as; a date and an ordinary number do not', async () => {
  const r = await review([`${calm} Call (615) 555-0142, write ann [at] example [dot] com, or pay 4111 1111 1111 1111. Open since 2026-12-30, 250 plants.`], reader([]));
  assert.deepEqual(r.map((f) => f.kind).sort(), ['card', 'email', 'number']); assert.ok(values(r).includes('ann@example.com'));
});
test('an address split by a tag, in a link, in a comment or written as entities is still found', async () => {
  for (const html of ['<p>an<b>n@exa</b>mple.com</p>', '<a href="mailto:ann@example.com">write</a>', '<!-- ann@example.com --><p>x</p>', '<p>ann&#64;example.com</p>', '<img alt="ann@example.com" src="a.png">'])
    assert.deepEqual(values(await review([textOf(html)], reader([]))), [html.startsWith('<a') ? 'ann@example.com' : 'ann@example.com'], html);
});
test('names the reader finds fire once each, and a name in the contacts fires with no reader at all', async () => {
  const r = await review([`${calm} Ask Harriet Lindqvist. Harriet Lindqvist knows.`], reader([['Harriet Lindqvist', 'PERSON'], ['Harriet', 'NAME']])); assert.deepEqual(r.map((f) => [f.kind, f.value]), [['PERSON', 'Harriet Lindqvist']]);
  const c = await review(['priya is on the team'], { people: ['Priya de Souza'] }); assert.ok(values(c).includes('priya')); assert.ok(!values(await review(['de la'], { people: ['Priya de Souza'] })).includes('de'));
});
test('it never says clean of what it did not read: no reader, a reader that fails, one that answers badly, and another language', async () => {
  for (const judge of [null, async () => { throw new Error('gone'); }, async () => [], async () => null]) assert.equal((await review([calm], judge))[0].kind, 'unread');
  assert.equal((await review(['Nuestro jardín está en la calle y abre los sábados por la mañana para todos'], reader([])))[0].kind, 'unread');
  assert.equal((await review(['我们的花园在街上，每个星期六开放。'], reader([])))[0].kind, 'unread'); assert.deepEqual(await review([calm], reader([])), []);
});
test('all that fired must be allowed; a new value, and the same value somewhere else, fire again', async () => {
  const s = {}, text = [`${calm} ann@example.com and bob@example.com`], stop = async (scope, t) => { try { await gate(s, scope, t, reader([])); return []; } catch (e) { assert.ok(e instanceof GateError); return e.findings; } };
  const first = await stop('site', text); assert.equal(first.length, 2);
  await allow(s, 'site', first.slice(0, 1)); assert.deepEqual(values(await stop('site', text)), ['bob@example.com']);
  await allow(s, 'site', first); assert.deepEqual(await stop('site', text), []);
  assert.deepEqual(values(await stop('site', [text[0] + ' cat@example.com'])), ['cat@example.com']); assert.equal((await stop('form:1', text)).length, 2);
  assert.ok(!JSON.stringify(s).includes('example.com'), 'what was allowed is not written down');
});
test('every piece of writing in a form is read, its own ids are not', () => assert.deepEqual(textsOf({ title: 'Ask Ann', pages: [{ elements: [{ name: 'f1', title: { default: 'Hi' }, choices: ['A'] }] }] }, new Set(['f1'])), ['Ask Ann', 'Hi', 'A']));
