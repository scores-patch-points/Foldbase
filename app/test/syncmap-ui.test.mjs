// syncmap-ui.mjs: the sync map and the branch history, drawn as strings. What matters here is what could hurt: a device's name is the person's (or another
// device's) text and must never become markup, and no number may reach a drawing as NaN or undefined.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headline, deviceLine, syncCard, historySvg, nameOf, bytesWords, holdingsCard } from '../syncmap-ui.mjs';
import { syncMap } from '../syncmap.mjs';
import { historyMap, MAIN } from '../branches.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));   // regex-ok: markup characters, not language
const h = { esc, ic: (n) => `<i data-ic="${n}"></i>`, ago: (t) => `ago(${t})` };
const dev = (device, level, o = {}) => ({ device, name: '', self: false, level, writes: 3, heardAt: 1_700_000_000_000, seen: 4, of: 5, share: 0.8, lag: 1, lagging: [], missing: 0, ...o });
const map = (devices, o = {}) => ({ self: 'aaaaaaaa', level: 'in-sync', counts: { inSync: 0, behind: 0, ahead: 0, diverged: 0, unheard: 0 }, entries: 5, heads: [], forked: false, missing: 0, network: null, routes: [], devices: [{ ...dev('aaaaaaaa', 'self'), self: true }, ...devices], ...o });

test('a headline for every level, and the tone says whether to look', () => {
  const c = (o) => ({ inSync: 0, behind: 0, ahead: 0, diverged: 0, unheard: 0, ...o });
  const tones = Object.fromEntries([['solo', {}], ['in-sync', c({ inSync: 2 })], ['behind', c({ behind: 1 })], ['ahead', c({ ahead: 2 })], ['diverged', c({ diverged: 1 })], ['offline', {}], ['removed', {}], ['unheard', c({ unheard: 1 })]]
    .map(([level, counts]) => [level, headline(map([], { level, counts: c(counts) })).tone]));
  assert.deepEqual(tones, { solo: 'off', 'in-sync': 'ok', behind: 'warn', ahead: 'warn', diverged: 'warn', offline: 'bad', removed: 'bad', unheard: 'off' });
  assert.match(headline(map([], { level: 'behind', counts: c({ behind: 1 }) })).title, /^1 device has not seen/);
  assert.match(headline(map([], { level: 'behind', counts: c({ behind: 3 }) })).title, /^3 devices have not seen/);
  assert.match(headline(map([], { level: 'behind', counts: c({ behind: 1 }), network: { pending: 2 } })).detail, /2 changes not sent yet/);
});

test('each device is described by what the log shows, in a line, with the time as data', () => {
  assert.match(deviceLine(dev('b', 'in-sync'), h), /^Has seen everything here · last heard ago\(1700000000000\)$/);
  assert.match(deviceLine(dev('b', 'behind', { lag: 1 }), h), /^Has not seen the latest 1 change here/);
  assert.match(deviceLine(dev('b', 'ahead', { missing: 2 }), h), /^Knows 2 changes this device has not received/);
  assert.match(deviceLine(dev('b', 'unheard', { heardAt: null }), h), /nothing can be said/);
});

test('a device\'s name is text, never markup, in its row', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const m = map([dev('bbbbbbbb', 'behind', { name: evil })], { level: 'behind', counts: { inSync: 0, behind: 1, ahead: 0, diverged: 0, unheard: 0 } });
  const html = syncCard(m, h);
  assert.ok(!html.includes('<img'), 'no tag got out'); assert.ok(html.includes('&lt;img'));
  assert.equal(nameOf(dev('guest.abcd1234', 'in-sync')), 'Device abcd');
});

test('the sync card is rows and a sentence, with no picture of the devices, for none, one, several and many devices', () => {
  const levels = ['in-sync', 'behind', 'ahead', 'diverged', 'unheard', 'mirror'];
  for (const n of [0, 1, 2, 5, 10, 11, 40]) {
    const ds = Array.from({ length: n }, (_, i) => dev(`d${String(i).padStart(7, '0')}`, levels[i % 6], { share: (i + 1) / 50, heardAt: levels[i % 6] === 'unheard' ? null : 1 }));
    const html = syncCard(map(ds), h);
    assert.ok(!/NaN|undefined|Infinity/.test(html), `n=${n}`);   // regex-ok: asserting on numbers that must not be there
    assert.ok(!html.includes('<svg') && !html.includes('<circle'), `n=${n}: no drawing of the devices`);
    assert.equal(html.split('class="lrow"').length - 1, n, `n=${n}: one row for each other device`);
  }
});

test('the history drawing: a lane for each line, marks, forks and merges, and a marker per device, from a real log', () => {
  const E = (id, op, br, extra = {}) => ({ id, op, br, ok: true, writer: 'aaaaaaaa.t', ts: 1, of: [], seen: [], body: {}, addr: id, ...extra });
  const L = [E('e1', 'cell=', null), E('e2', 'branch+', null, { body: { id: 'x', name: 'Draft <b>', from: MAIN } }), E('e3', 'cell=', 'x'), E('e4', 'cell=', null, { writer: 'bbbbbbbb.t' }), E('e5', 'branch-merge+', null, { body: { id: 'm', from: 'x', into: MAIN, take: 'all' } })];
  const hist = historyMap(L, { self: 'aaaaaaaa', deviceOf: (w) => String(w).split('.')[0] });
  const svg = historySvg(hist, h, { open: 'x' });
  assert.ok(!/NaN|undefined/.test(svg));   // regex-ok: asserting on numbers that must not be there
  assert.equal(svg.split('<svg').length - 1, 1);
  assert.ok(svg.includes('Draft &lt;b&gt;') && !svg.includes('Draft <b>'), 'a branch name is text');
  assert.ok(svg.includes('● '), 'the open line is marked');
  assert.equal((svg.match(/<path d="M[^"]*" fill="none" stroke="var\(--blue\)"/g) || []).length, 1, 'one fork');   // regex-ok: counting our own drawing's marks
  assert.equal((svg.match(/stroke="var\(--acc\)" stroke-width="1.5"/g) || []).length, 1, 'one merge');   // regex-ok: counting our own drawing's marks
  assert.equal(historySvg(historyMap([E('e1', 'cell=', null)], {}), h).split('<g>').length - 1, 1, 'with no branches: main alone, and its one device');
});

test('sizes are said as a person reads them', () => {
  assert.deepEqual([0, 1, 999, 1000, 12345, 340e6, 1.2e9, 480e9, NaN, -5].map(bytesWords), ['0 bytes', '1 bytes', '999 bytes', '1 KB', '12.3 KB', '340 MB', '1.2 GB', '480 GB', '0 bytes', '0 bytes']);
});

test('the files card says what is here and where the rest is read from, and never calls a device behind for bytes it chose not to keep', () => {
  const hold = { policy: 'asked', files: 212, bytes: 480e9, unsized: 0, here: { files: 3, bytes: 1.2e9 }, media: 2, cache: { bytes: 100e6, budget: 256e6 },
    kinds: { video: { files: 150, bytes: 470e9, here: 1, hereBytes: 1e9 }, other: { files: 62, bytes: 10e9, here: 2, hereBytes: 0.2e9 }, audio: { files: 0, bytes: 0, here: 0, hereBytes: 0 } } };
  const html = holdingsCard(hold, h);
  assert.ok(html.includes('212 files in this space (480 GB)') && html.includes('3 on this device (1.2 GB)'));
  assert.ok(html.includes('plays as it arrives and is not copied here'));
  assert.ok(html.includes('150 videos') && html.includes('Read on demand') === false && html.includes('Some here'), 'a kind with some held is "Some here"');
  assert.ok(html.includes('100 MB used of 256 MB'));
  assert.ok(!/behind|out of step|not synced/i.test(html), 'bytes are never an out-of-step verdict');   // regex-ok: asserting on our own labels
  assert.ok(!/NaN|undefined/.test(html));   // regex-ok: asserting on numbers that must not be there
  assert.equal(holdingsCard({ ...hold, files: 0 }, h), '', 'no files, no card');
  assert.ok(holdingsCard({ ...hold, policy: 'everything' }, h).includes('keeps every file'));
  assert.ok(holdingsCard({ ...hold, kinds: { video: { files: 5, bytes: 5, here: 0, hereBytes: 0 } } }, h).includes('Read on demand'));
});

test('the sync card says once that every listed device can read everything in the space, and that part of a space cannot be kept from someone', () => {
  const m = map([dev('bbbbbbbb', 'in-sync', { share: 1, lag: 0 })]);
  const html = syncCard(m, h);
  assert.ok(html.includes('each can read everything in it') && html.includes('its own space') && html.includes('Only your own devices'));
  assert.ok(!syncCard(map([]), h).includes('each can read everything'), 'alone: nothing to say');
});

test('a mirror is worded as view only, never as behind, and a space of only mirrors says nothing is wrong', () => {
  const m = map([dev('guest.bbbbbbbb', 'mirror', { name: 'Home server', share: 0, lag: 3 })], { level: 'mirrors', counts: { inSync: 0, behind: 0, ahead: 0, diverged: 0, unheard: 0, mirrors: 1 } });
  const html = syncCard(m, h);
  assert.ok(html.includes('View only') && html.includes('Mirror') && html.includes('Nothing is wrong with it'));
  assert.ok(!/Behind|Has not seen/.test(html), 'not called behind');   // regex-ok: asserting on our own labels
  assert.ok(!/NaN|undefined/.test(html));   // regex-ok: asserting on numbers that must not be there
  assert.equal(headline(m).tone, 'off');
});
