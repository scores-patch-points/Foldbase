// The security guide: every option is judged against every kind of person with a goal, with a reason; the badge follows from the table, and the orderings that must hold do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../security-guide.mjs';

const N = G.THREATS.length;
test('the threats are people who want something, and every option has a judgment and a reason for each of them, and nothing else', () => {
  assert.equal(N, 8); assert.equal(new Set(G.THREATS.map((t) => t.id)).size, N); assert.equal(new Set(G.OPTIONS.map((o) => o.id)).size, G.OPTIONS.length);
  for (const t of G.THREATS) { assert.ok(t.title.startsWith('People who want to '), t.id); assert.ok(t.short.length < 30, `${t.id} has a short heading`); }
  for (const want of ['see what you are saying', 'see who you talk to']) assert.ok(G.THREATS.some((t) => t.title.endsWith(want)), want);
  for (const o of G.OPTIONS) {
    assert.deepEqual(Object.keys(o.cells).sort(), G.THREATS.map((t) => t.id).sort(), o.id); assert.ok(['keep', 'share'].includes(o.kind) && o.name, o.id);
    for (const t of G.THREATS) { const [v, why] = o.cells[t.id]; assert.ok(['yes', 'part', 'no'].includes(v), `${o.id}/${t.id}`); assert.ok(why.length > 8 && why.endsWith('.'), `${o.id}/${t.id} says why`); }
  }
});

test('the badge is the number of threats covered, a part counting half, and its band is a third of the scale', () => {
  const o = (cells) => ({ cells: Object.fromEntries(G.THREATS.map((t, i) => [t.id, [cells[i], 'x']])) }), fill = (k, v, rest) => [...Array(k).fill(v), ...Array(N - k).fill(rest)];
  assert.deepEqual(G.badge(o(fill(N, 'yes', 'yes'))), { score: N, of: N, band: 'strong', label: 'Strong', text: `${N} of ${N}` });
  assert.equal(G.badge(o(fill(N - 1, 'yes', 'part'))).score, N - 0.5);
  assert.equal(G.badge(o(fill(0, 'no', 'no'))).text, `0 of ${N}`);
  const third = N / 3;
  assert.equal(G.badge(o(fill(Math.floor(2 * third), 'yes', 'no'))).band, 'good', 'two thirds of the scale or less is Good at most'); assert.equal(G.badge(o(fill(Math.floor(2 * third) + 1, 'yes', 'no'))).band, 'strong', 'more than two thirds is Strong');
  assert.equal(G.badge(o(fill(Math.floor(third), 'yes', 'no'))).band, 'basic', 'a third of the scale or less is Basic'); assert.equal(G.badge(o(fill(Math.floor(third) + 1, 'yes', 'no'))).band, 'good', 'more than a third is Good');
  assert.equal(G.badge(o([...Array(N - 1).fill('no'), 'part'])).score, 0.5);
});

test('orderings that must hold: a public link is the weakest, a private place beats it, nothing in between sees more than it should, and a VPN-only relay beats the same relay open to everyone', () => {
  const s = (id) => G.score(G.option(id)), b = (id) => G.badge(G.option(id)).band;
  assert.equal(b('gshare'), 'basic', 'a Google link anyone can open straight from Google is the weakest way there is');
  assert.ok(s('gshare') < s('gdrive') && s('gshare') < s('gshare-pull') && s('gshare') < s('relay'), 'every other way is better than that');
  assert.ok(s('gshare-pull') > s('gshare'), 'opening the same link through a relay is better than opening it straight from Google');
  assert.ok(s('rshare') > s('gshare-pull') && s('rshare') > s('gshare'), 'a file only your VPN can reach beats any public link');
  assert.ok(G.option('rshare').cells.reach[0] === 'yes' && G.option('gshare').cells.reach[0] === 'no', 'that is the difference: who can even ask');
  assert.ok(s('relay-vpn') > s('relay'), 'a relay that answers only on your VPN beats the same relay open to everyone');
  assert.ok(s('direct') >= s('relay'), 'no third party holding it is at least as good as a relay');
  assert.equal(G.option('gshare').cells.who[0], 'no', 'Google sees who opens a link it hosts'); assert.equal(G.option('gdrive').cells.who[0], 'yes', 'but never learns who you share with from a private folder');
  assert.equal(G.option('relay').cells.where[0], 'no', 'a relay sees where you connect from'); assert.notEqual(G.option('relay-vpn').cells.where[0], 'no', 'unless you come through a VPN');
  for (const o of G.OPTIONS) assert.equal(o.cells.read[0], 'yes', `${o.id}: nobody can see what you are saying: it is locked before it goes`);
  assert.ok(G.OPTIONS.every((o) => G.badge(o).score > 0), 'nothing scores nothing');
});
