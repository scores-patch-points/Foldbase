// beside-carry.test.mjs: the carriers deliver bytes and refuse honestly; trust stays with the SAS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAG_BYTES, tagBytes, fitsTag, ndefForInvite, inviteFromNdef, sasTones, tonesToSas, CHIRP_PREAMBLE, offered } from '../keys/ins-figure/beside-carry.mjs';
import { besideHtml, joinHtml, COPY } from '../network-ui.mjs';
import fs from 'node:fs';

const CODE = 'FBQ1.' + 'a'.repeat(100);

test('a tap carries the whole invite when it fits, and refuses in plain words when not', () => {
  assert.ok(fitsTag(CODE, 'ntag216'));
  const LONG = 'FBQ1.' + 'a'.repeat(300);
  assert.equal(fitsTag(LONG, 'ntag213'), false);
  const recs = ndefForInvite(CODE);
  assert.equal(recs.length, 1);
  assert.equal(inviteFromNdef(recs), CODE);
  assert.throws(() => ndefForInvite(LONG, { tag: 'ntag213' }), /too long for a tap tag/);
  assert.throws(() => ndefForInvite('https://example.test/x'), /not a code made by this app/);
  assert.equal(inviteFromNdef([{ data: new TextEncoder().encode('hello') }]), null);
  assert.equal(tagBytes('nope'), null);
});

test('the chirp carries only the SAS: sixteen letters out, sixteen back', () => {
  const tones = sasTones('abcd-efgh-ijkl-mnop');
  assert.equal(tones.length, 17);
  assert.equal(tones[0], CHIRP_PREAMBLE);
  assert.equal(tonesToSas(tones), 'abcd-efgh-ijkl-mnop');
  assert.equal(tonesToSas(tones.map((f) => f + 30)), 'abcd-efgh-ijkl-mnop');
  assert.equal(tonesToSas(tones.map((f) => f + 400)), null);
  assert.equal(tonesToSas([440, 880, 1200]), null);
  assert.equal(tonesToSas(tones.slice(1)), null);
  assert.throws(() => sasTones('too short'), /sixteen letters/);
  assert.throws(() => sasTones('!!!!-!!!!-!!!!-!!!!'), /sixteen letters/);
});

test('only the buttons this browser can honour: QR, copy and typing always; tap and chirp where the radio is', () => {
  assert.deepEqual(offered({ text: CODE, env: {} }), ['qr', 'copy', 'manual']);
  const rich = { NDEFReader: function () {}, AudioContext: function () {} };
  assert.deepEqual(offered({ text: CODE, env: rich }), ['qr', 'copy', 'nfc', 'chirp', 'listen', 'manual']);
  assert.deepEqual(offered({ text: 'FBQ1.' + 'a'.repeat(300), env: rich, tag: 'ntag213' }), ['qr', 'copy', 'chirp', 'listen', 'manual']);
  assert.ok(TAG_BYTES.ntag216 > TAG_BYTES.ntag215 && TAG_BYTES.ntag215 > TAG_BYTES.ntag213);
});

test('the sheets offer tap and chirp only where the radio is, and every new button is defined in the page', () => {
  const plain = besideHtml({ canScan: true });
  assert.ok(!plain.includes('besideTap') && !plain.includes('besideChirp'), 'no radio, no buttons');
  const rich = besideHtml({ canScan: true, canNfc: true, canChirp: true });
  assert.ok(rich.includes('onclick="besideTap()"') && rich.includes('onclick="besideChirp()"'));
  const joinPlain = joinHtml({ canScan: true });
  assert.ok(!joinPlain.includes('joinListen'));
  assert.ok(joinHtml({ canScan: true, canListen: true }).includes('onclick="joinListen()"'));
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const fn of ['besideTap', 'besideChirp', 'joinListen']) assert.ok(page.includes('function ' + fn + '('), fn + ' is in the page');
  assert.ok(COPY.beside.tap && COPY.beside.play && COPY.join.listen, 'the words exist');
});
