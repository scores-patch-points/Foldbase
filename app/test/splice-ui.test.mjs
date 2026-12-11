// The words and the sheet for joining two networks (splice-ui.mjs). Pure strings, so the sheet is read as a person would, and the lint reads every sentence.
// What would show it wrong: a technical word in anything a person reads; a promise of anonymity, safety or security; a clash shown with one side marked as the one to keep; a note that does not say
// whose words each side is; the sheet asking a member to do what only the person who made the network can; markup from a network's name reaching the page.
// Every negative assertion has a positive control asserted first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY, allWords, modelOf, spliceHtml } from '../splice-ui.mjs';
import { JARGON } from '../network-ui.mjs';

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();   // regex-ok: strips tags from our own HTML to read what a person would see
const PROMISES = ['anonymous', 'anonymity', 'safe', 'safely', 'secure', 'securely', 'security', 'guarantee', 'guaranteed', 'untraceable', 'protected', 'unhackable'];
const found = (list, s) => list.filter((bad) => new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i').test(s));   // regex-ok: a lint of our own fixed copy

const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64);
const name = (r) => ({ [A]: 'Work', [B]: 'Home', [C]: 'Club' }[r]);
const clash = { addr: 'setting:audience', key: 'audience', open: true, blocks: true, sides: [{ root: A, name: 'Work', value: 'me' }, { root: B, name: 'Home', value: 'others' }] };
const view = (o = {}) => ({ links: [{ roots: [A, B], state: 'counts', why: '', code: '' }], pockets: [{ roots: [A, B], clashes: [clash], blocked: true }], ...o });

test('1. every sentence a person reads avoids the technical words and promises nothing about anonymity, safety or security', () => {
  const words = allWords(); assert.ok(words.length > 25, `there is copy to check: ${words.length}`);
  for (const s of words) { assert.deepEqual(found(JARGON, s), [], s); assert.deepEqual(found(PROMISES, s), [], s); assert.ok(s.trim().length > 0 && !/undefined|\[object/.test(s), s); }   // regex-ok: a lint of our own fixed copy
  const html = [spliceHtml(modelOf(view(), A, name)), spliceHtml(modelOf(view({ links: [{ roots: [A, B], state: 'unseen', why: '', code: '' }] }), A, name)), spliceHtml(modelOf(view({ links: [{ roots: [A, B], state: 'refused', why: 'x', code: 'HALF' }] }), A, name))];
  for (const h of html) { const t = text(h); assert.deepEqual(found(JARGON, t), [], t); assert.deepEqual(found(PROMISES, t), [], t); }
});

test('2. the checker itself can fail: a technical word and a promise are both found', () => {
  assert.deepEqual(found(JARGON, 'Your data is encrypted with an API token.').sort(), ['api', 'encrypted', 'token']);
  assert.deepEqual(found(PROMISES, 'This is safe and anonymous.').sort(), ['anonymous', 'safe']);
  assert.deepEqual(found([...JARGON, ...PROMISES], 'Nothing is copied or taken from either network.'), [], 'control: our own words pass');
});

test('3. a clash is shown with both sides\' words, no side marked, and the way out is for each person to change their own', () => {
  const t = text(spliceHtml(modelOf(view(), A, name)));
  assert.match(t, /They do not agree about who the network is for/);
  assert.match(t, /This network says only the devices of the person who made it/);
  assert.match(t, /Home says other people too/);
  assert.match(t, /Nothing has been changed for either of you, and nothing has been picked/);
  assert.match(t, /The person who made a network can change their own to match the other/);
  assert.match(t, /nobody from the other network is let in/, 'the door being held is said');
  assert.ok(!/older|newer|winner|wins|keep this|pick this/i.test(t), 'no side is favoured');   // regex-ok: reading our own rendered copy
  const same = text(spliceHtml(modelOf(view({ pockets: [{ roots: [A, B], clashes: [], blocked: false }] }), A, name)));
  assert.match(same, /agree about everything they have both set/, 'control: with no clash it says so');
  assert.ok(!/nobody from the other network is let in/.test(same));   // regex-ok: reading our own rendered copy
});

test('4. the sheet says what this network is joined with, and what a half or a lost founder means, in plain words', () => {
  const m = (state, code = '') => text(spliceHtml(modelOf(view({ links: [{ roots: [A, B], state, why: 'x', code }] }), A, name)));
  assert.match(m('counts'), /Joined with Home\./);
  assert.match(m('unseen'), /Joined with Home, which this device cannot see yet/);
  assert.match(m('refused', 'HALF'), /does not count: only one of the two has agreed/);
  assert.match(m('refused', 'FOUNDER'), /no longer the one who made that network/);
  assert.match(m('refused', 'BAD_SIGNATURE'), /not signed by both of them/);
  assert.match(text(spliceHtml(modelOf({ links: [], pockets: [{ roots: [A], clashes: [], blocked: false }] }, A, name))), /not joined to any other/);
});

test('5. a network only joins what it holds a link for: a link that does not name this network is not shown, and a clash from other networks is not either', () => {
  const v = view({ links: [{ roots: [B, C], state: 'counts', why: '', code: '' }], pockets: [{ roots: [A], clashes: [], blocked: false }, { roots: [B, C], clashes: [clash], blocked: true }] });
  assert.equal(modelOf(view(), A, name).links.length, 1, 'control: a link that names this network is shown');
  const m = modelOf(v, A, name);
  assert.deepEqual(m.links, []);
  assert.deepEqual(m.notes, []);
  assert.equal(m.doorHeld, false);
});

test('6. only the person who made the network is offered the steps; a member is told who can; a name cannot put markup on the page', () => {
  const m = modelOf(view(), A, (r) => (r === B ? '<img src=x onerror=alert(1)>' : 'Work'));
  const maker = spliceHtml(m), member = spliceHtml(m, undefined, { can: false });
  assert.match(maker, /data-splice="offer"/); assert.match(maker, /data-splice="settle"/, 'control: the maker has the buttons');
  assert.ok(!/data-splice=/.test(member), 'a member has none');   // regex-ok: reading our own rendered markup
  assert.match(text(member), /Only the person who made this network can join it to another/);
  assert.ok(!/<img/.test(maker) && /&lt;img/.test(maker), 'a name is text, never markup');   // regex-ok: reading our own rendered markup
  const noSettle = modelOf(view({ pockets: [{ roots: [A, B], clashes: [{ ...clash, key: 'members-may-add', sides: [{ root: A, name: 'Work', value: true }, { root: B, name: 'Home', value: false }] }], blocked: false }] }), A, name);
  assert.match(text(spliceHtml(noSettle)), /whether members may add other people/);
  assert.match(text(spliceHtml(noSettle)), /This network says yes\. Home says no\./);
  assert.match(text(spliceHtml(noSettle)), /can only be changed by hand for now/, 'a rule the engine cannot change yet says so');
});
