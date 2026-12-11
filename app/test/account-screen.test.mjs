// The card on the Devices screen for a person's own devices as one account (network-ui.mjs accountHtml): what it offers, what it shows, and that it says it in plain words.
// What would show it wrong: a Remove button on this device or on one already removed; a device name or key reaching the page unescaped; a way to remove a device while the account is still starting;
// the plain words giving way to a technical word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY, JARGON, allWords, accountHtml, accountAddHtml } from '../network-ui.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (n) => `<i class="ph-${n}"></i>`;
const h = { esc, ic };
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();   // regex-ok: reading our own rendered markup
const A = COPY.account;

test('1. with no account the card offers to start one or to add this device to one, and nothing to remove', () => {
  const html = accountHtml({ have: false }, h);
  assert.match(html, /accountStart\(\)/); assert.match(html, /accountJoinAsk\(\)/);
  assert.doesNotMatch(html, /accountRemove/);
  assert.ok(text(html).includes(A.start) && text(html).includes(A.join) && text(html).includes(A.intro));
});

test('2. while it is being set up it says so and offers nothing; a failure says why, and offers to try again', () => {
  const busy = accountHtml({ have: false, busy: true }, h);
  assert.ok(text(busy).includes(A.starting)); assert.doesNotMatch(busy, /accountStart|accountJoinAsk/);
  const failed = accountHtml({ have: false, error: 'this network has no place to meet yet <b>' }, h);
  assert.ok(text(failed).includes(`${A.failed}: this network has no place to meet yet`)); assert.doesNotMatch(failed, /<b>/); assert.match(failed, /accountStart\(\)/);
});

test('3. a Remove button only for another device that is still in the account', () => {
  const devices = [{ pub: 'a'.repeat(64), name: 'Laptop', self: false, status: 'active' }, { pub: 'b'.repeat(64), name: 'Phone', self: true, status: 'active' }, { pub: 'c'.repeat(64), name: 'Old tablet', self: false, status: 'revoked' }];
  const html = accountHtml({ have: true, ready: true, devices }, h);
  const removes = [...html.matchAll(/accountRemove\('([0-9a-f]+)'\)/g)].map((m) => m[1]);   // regex-ok: reading our own rendered markup
  assert.deepEqual(removes, ['a'.repeat(64)], 'only the laptop');
  const t = text(html);
  assert.ok(t.includes(A.count(2)), 'two devices are in it');
  assert.ok(t.includes(A.you) && t.includes(A.gone), 'this device is marked, the removed one says so');
  assert.ok(html.indexOf('Phone') < html.indexOf('Laptop'), 'this device comes first');
});

test('4. names are escaped, and the first device is shown by its role when it has no name', () => {
  const html = accountHtml({ have: true, ready: true, devices: [{ pub: 'd'.repeat(64), name: '<img src=x onerror=alert(1)>', self: false, status: 'active' }, { pub: 'e'.repeat(64), name: '', self: true, status: 'active' }] }, h);
  assert.doesNotMatch(html, /<img/); assert.match(html, /&lt;img/);
  assert.ok(text(html).includes(A.you));
});

test('4b. another device with no name is not called "this device", and this one is not called it twice', () => {
  const html = accountHtml({ have: true, ready: true, devices: [{ pub: 'a'.repeat(64), name: '', self: true, status: 'active' }, { pub: 'b'.repeat(64), name: '', self: false, status: 'active' }, { pub: 'c'.repeat(64), name: 'Laptop', self: true, status: 'active' }] }, h);
  const t = text(html);
  assert.equal((t.match(new RegExp(A.you, 'g')) || []).length, 2, 'once for the unnamed one itself, once as the tag on the named one');   // regex-ok: counting our own copy
  assert.ok(t.includes(A.unnamed));
  assert.match(html, /<b>One of my devices<\/b>/);
  assert.ok(html.indexOf(`<b>${A.you}</b>`) < html.indexOf(`<b>${A.unnamed}</b>`));
});

test('4c. the heading is in capitals like the ones beside it', () => {
  assert.match(accountHtml({ have: false }, h), new RegExp(`<div class="gt">${A.title.toUpperCase()}</div>`));   // regex-ok: matching our own markup
});

test('5. a device that is not in the account yet says it is waiting, and can open its own devices', () => {
  const html = accountHtml({ have: true, ready: true, devices: [] }, h);
  assert.ok(text(html).includes(A.waiting)); assert.match(html, /accountOpen\(\)/); assert.doesNotMatch(html, /accountRemove/);
  assert.ok(text(accountHtml({ have: true, ready: false, devices: [] }, h)).includes(A.waiting), 'also while its network is still opening');
});

// The link in the add-a-device sheet is a BEARER SECRET: whoever holds it can join. The sheet draws it twice for its one reader (a picture to scan, and the text), and nothing else may carry it.
// `qr` is the page's own picture-maker, handed in like `esc` and `ic`; here a stand-in that records what it was asked to draw.
const LINK = 'eodb-join:2:AbC-_123xyzQ';
const qrStub = () => { const asked = []; return { asked, qr: async (t) => { asked.push(t); return `data:image/svg+xml;charset=utf-8,PICTURE-${asked.length}`; } }; };
const imgs = (html) => html.match(/<img\b[^>]*>/g) || [];   // regex-ok: reading our own rendered markup
const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1];   // regex-ok: reading our own rendered markup
const box = (html) => (html.match(/<textarea\b[^>]*>([^<]*)<\/textarea>/) || [])[1];   // regex-ok: reading our own rendered markup
const outsideBox = (html) => html.replace(/<textarea\b[\s\S]*<\/textarea>/, '');   // regex-ok: reading our own rendered markup

test('6. the link sheet shows a picture to scan and the link as text, both made from exactly the link', async () => {
  const { asked, qr } = qrStub(), html = await accountAddHtml(LINK, { ...h, qr });
  assert.deepEqual(asked, [LINK], 'the picture is drawn once, from the link and nothing else');
  assert.equal(imgs(html).length, 1, 'one picture'); assert.equal(attr(imgs(html)[0], 'src'), 'data:image/svg+xml;charset=utf-8,PICTURE-1', 'the picture shown is the one that was drawn');
  assert.equal(box(html), LINK, 'the text link is still there, in a box to select it'); assert.match(html, /<textarea\b[^>]*\breadonly\b/);   // regex-ok: matching our own markup
  assert.ok(text(html).includes(A.addScan) && text(html).includes(A.addCare), 'it says to scan it, and to show it only to your own device');
  assert.ok(!text(html).includes(A.addNoPicture), 'and does not say there is no picture');
});

test('6a. the picture has plain-words alt text, and it is not the link', async () => {
  const { qr } = qrStub(), html = await accountAddHtml(LINK, { ...h, qr }), alt = attr(imgs(html)[0], 'alt');
  assert.equal(alt, A.addPicture); assert.ok(alt.trim().length > 20, 'a sentence, not a word');
  assert.ok(!alt.includes(LINK) && !alt.includes('AbC'), 'it describes the picture and does not carry the link');
});

test('6b. the link is escaped in the box, and the picture is drawn from the link as it is, not as it is escaped', async () => {
  const odd = 'eodb-join:1:abc"><script>&amp;\'';
  const { asked, qr } = qrStub(), html = await accountAddHtml(odd, { ...h, qr });
  assert.doesNotMatch(html, /<script>/); assert.ok(text(html).includes(A.addScan));   // regex-ok: matching our own markup
  assert.equal(box(html), esc(odd), 'the box holds the escaped text');
  assert.deepEqual(asked, [odd], 'the picture holds the real link: an escaped copy would scan as a different link');
});

test('6c. NOTHING ELSE CARRIES THE LINK: once in the box, not in the picture\'s tag, a note, an action, a log or a request', async () => {
  const seen = [], real = { fetch: globalThis.fetch }, kept = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace']) { kept[k] = console[k]; console[k] = (...a) => seen.push([k, ...a]); }
  globalThis.fetch = (...a) => { seen.push(['fetch', ...a]); return Promise.reject(new Error('no requests')); };
  let html, asked;
  try { const s = qrStub(); asked = s.asked; html = await accountAddHtml(LINK, { ...h, qr: s.qr }); } finally { Object.assign(console, kept); globalThis.fetch = real.fetch; }
  assert.equal(html.split(LINK).length - 1, 1, 'the link is in the page once: in the box');
  const rest = outsideBox(html); assert.ok(!rest.includes(LINK) && !rest.includes('AbC-_123'), 'not in anything but the box');
  assert.doesNotMatch(rest, /\bhref=|\bonclick="[^"]*(?:eodb|AbC)|\bdata-/);   // regex-ok: reading our own rendered markup
  assert.deepEqual(seen, [], 'nothing was logged or sent');
  assert.deepEqual(asked, [LINK]);
});

test('6d. when no picture can be made the link is still there as text, the sheet says so plainly, and the failure carries no link', async () => {
  const seen = []; const kept = console.error; console.error = (...a) => seen.push(a);
  try {
    for (const [why, qr] of [['the picture-maker refuses (too long)', async () => { throw new Error(`The amount of data is too big ${LINK}`); }], ['it throws at once', () => { throw new Error('no generator'); }], ['it gives nothing back', async () => ''], ['it gives a web address, which would send the link to be drawn elsewhere', async (t) => `https://qr.example/draw?d=${t}`], ['there is none', undefined]]) {
      const html = await accountAddHtml(LINK, { ...h, qr });
      assert.equal(imgs(html).length, 0, `no picture: ${why}`); assert.equal(box(html), LINK, `the text link remains: ${why}`);
      const t = text(outsideBox(html)); assert.ok(t.includes(A.addNoPicture) && t.includes(A.addHelp), `it says so in plain words: ${why}`); assert.ok(!t.includes(A.addScan) && !t.includes('too big') && !t.includes('AbC') && !html.includes('qr.example'), why);
    }
  } finally { console.error = kept; }
  assert.deepEqual(seen, [], 'a refused picture is said on the sheet, never logged (the message could carry the link)');
});

test('7. every word on the card is plain: none of the technical words the rest of the screens avoid', () => {
  const words = allWords().join(' ').toLowerCase().split(/[^a-z0-9]+/);   // regex-ok: splitting our own copy to lint it
  assert.deepEqual(JARGON.filter((j) => !j.includes(' ') && words.includes(j)), []);
  assert.ok(allWords().some((w) => w === A.title), 'and the card\'s words are among the ones linted');
  for (const w of [A.addScan, A.addPicture, A.addNoPicture, A.addCare]) assert.ok(typeof w === 'string' && allWords().includes(w), `the picture sheet's words are linted too: ${w}`);
  assert.equal(A.count(1), '1 device'); assert.equal(A.count(3), '3 devices');
});
