// The words and screens for a recovery phrase (recovery-ui.mjs), and the words the code throws (account-recovery.mjs).
// What would show it wrong: a banned word (network-ui.mjs JARGON) or a promise of safety, security or anonymity anywhere a person reads; a screen that leaves out who can use the phrase or that it is shown once;
// the phrase drawn anywhere but the one sheet made to show it; a card that draws what it was not given; a file that holds more than the phrase and what it is for.
// Each negative has a positive control first: the lint is shown to catch a planted word, the sheet is shown to hold the phrase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JARGON } from '../network-ui.mjs';
import { COPY, allWords, recoveryCardHtml, phraseSheetHtml, phraseFile, recoverFormHtml, recoveredHtml } from '../recovery-ui.mjs';
import { AccountRecoveryError } from '../keys/ins-pattern/account-recovery.mjs';
import { newRecoveryKey } from '../keys/ins-figure/recovery.mjs';

/** words that promise what the code does not: a person who has written a phrase down is told what can be done with it, not that it is safe */
const PROMISES = ['safe', 'safely', 'secure', 'securely', 'security', 'anonymous', 'anonymously', 'anonymity', 'protect', 'protected', 'guarantee', 'guaranteed', 'unhackable', 'impossible', 'private'];
const hits = (text, list) => list.filter((bad) => new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i').test(text));   // regex-ok: a lint of our own fixed copy
const phrase = newRecoveryKey();
const h = { esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), ic: (n) => `<i>${n}</i>` };

test('1. the lint is shown to catch what it is for, and then every word a person reads passes it', () => {
  assert.deepEqual(hits('Your phrase is encrypted with a secret key.', JARGON).sort(), ['encrypted', 'key', 'secret']);
  assert.deepEqual(hits('Your phrase is safe, and your account is private and secure.', PROMISES).sort(), ['private', 'safe', 'secure']);
  assert.deepEqual(hits('Foldbase does not keep it on this device.', [...JARGON, ...PROMISES]), []);
  const words = allWords(); assert.ok(words.length > 30, `there is a lot of copy: ${words.length}`);
  for (const s of words) { assert.deepEqual(hits(s, JARGON), [], `a banned word in: ${s}`); assert.deepEqual(hits(s, PROMISES), [], `a promise in: ${s}`); }
  // and the words the code throws are among them
  for (const [code, message] of Object.entries(COPY.recovery.errors)) assert.equal(new AccountRecoveryError(code).message, message);
  assert.ok(words.includes(COPY.recovery.errors.NOT_FOUND) && words.includes(phraseFile('FBRK-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX', new Date(0))));
});

test('2. what a person is told before they have the phrase: who can use it, that it is shown once, and that nothing keeps it', () => {
  const sheet = phraseSheetHtml(phrase, h), card = recoveryCardHtml({ canMake: true }, h);
  for (const html of [sheet, card]) assert.ok(html.includes(h.esc(COPY.recovery.power)), 'whoever has this phrase can lock out all of your devices and take your account over');
  assert.ok(sheet.includes(h.esc(COPY.recovery.once)), 'the sheet says it is shown once and kept nowhere');
  assert.match(COPY.recovery.power, /lock out all of your devices and take your account over/);
  assert.match(COPY.recovery.once, /shown once/); assert.match(COPY.recovery.once, /does not keep it on this device, on any other device or in any place/);
  const file = phraseFile(phrase, new Date('2026-12-10T10:00:00Z'));
  assert.ok(file.includes(`RECOVERY PHRASE: ${phrase}`) && file.includes('Made: 2026-12-10') && file.includes(COPY.recovery.file.power) && file.includes(COPY.recovery.file.once));
  assert.ok(!file.includes('eodb-join'), 'and nothing of the account');
});

test('3. the phrase is drawn on the sheet and nowhere else: a card, a form or a result given a phrase does not show it', () => {
  assert.ok(phraseSheetHtml(phrase, h).includes(phrase), 'control: the sheet made to show it does');
  const smuggled = { have: true, canMake: true, busy: false, error: null, phrase, recoveryPhrase: phrase };
  for (const html of [recoveryCardHtml(smuggled, h), recoveryCardHtml({ ...smuggled, have: false }, h), recoverFormHtml({ ...smuggled, error: 'x' }, h), recoveredHtml({ ...smuggled, retired: [1], others: [1, 2] }, h)]) {
    assert.ok(!html.includes(phrase) && !html.includes(phrase.slice(5)), 'no phrase');
  }
  assert.ok(recoveryCardHtml({ have: true }, h).includes('recoveryEnd()') && !recoveryCardHtml({ have: true }, h).includes('recoveryMake()'), 'once one is set up the card offers to end it, not to make another');
  assert.ok(recoveryCardHtml({ canMake: true }, h).includes('recoveryMake()') && !recoveryCardHtml({ canMake: true }, h).includes('recoveryEnd()'));
  assert.ok(!recoveryCardHtml({ canMake: false }, h).includes('recoveryMake()') && recoveryCardHtml({ canMake: false }, h).includes(h.esc(COPY.recovery.thisDevice)), 'a device that cannot make one says which can');
  assert.ok(!recoveryCardHtml({ canMake: true, busy: true }, h).includes('recoveryMake()'), 'no second press while it is being made');
});

test('4. a new device is told how many earlier devices are locked out, and that the phrase still works until it is ended', () => {
  assert.match(COPY.recovery.back(0), /No other device/); assert.match(COPY.recovery.back(1), /1 earlier device is locked out/); assert.match(COPY.recovery.back(3), /3 earlier devices are locked out/);
  const done = recoveredHtml({ retired: ['a', 'b'], others: [{}] }, h);
  assert.ok(done.includes('2 earlier devices are locked out') && done.includes('1 more Foldbase') && done.includes(h.esc(COPY.recovery.backNext)));
  assert.ok(!recoveredHtml({ retired: [], others: [] }, h).includes('more Foldbase'), 'nothing is said about spaces when there are none');
  assert.ok(recoverFormHtml({}, h).includes('recoveryGo()') && recoverFormHtml({}, h).includes('id="recoverPhrase"'));
  assert.ok(!recoverFormHtml({ busy: true }, h).includes('recoveryGo()'), 'no second press while it works');
  assert.ok(recoverFormHtml({ error: COPY.recovery.errors.NOT_FOUND }, h).includes(h.esc(COPY.recovery.errors.NOT_FOUND)));
});

test('5. what the builders draw is escaped, and the card is the only thing that needs no phrase', () => {
  const evil = '<img src=x onerror=alert(1)>';
  assert.ok(!recoveryCardHtml({ error: evil }, h).includes('<img') && recoveryCardHtml({ error: evil }, h).includes('&lt;img'));
  assert.ok(!recoverFormHtml({ error: evil }, h).includes('<img'));
  assert.ok(!phraseSheetHtml(evil, h).includes('<img'), 'even a phrase is escaped');
  // the inline handlers are the ones the page defines, and only those (a typo here is a button that does nothing)
  const handlers = new Set([recoveryCardHtml({ have: true }, h), recoveryCardHtml({ canMake: true }, h), phraseSheetHtml(phrase, h), recoverFormHtml({}, h)].flatMap((t) => [...t.matchAll(/onclick="([a-zA-Z]+)\(\)"/g)].map((m) => m[1])));   // regex-ok: our own markup
  assert.deepEqual([...handlers].sort(), ['recoveryCopy', 'recoveryEnd', 'recoveryGo', 'recoveryKept', 'recoveryMake', 'recoverySave']);
});
