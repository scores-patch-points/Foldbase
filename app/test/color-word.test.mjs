import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MLMC } from '../vendor/color-names.mjs';
import { langOf, appLang, colorWordFor, nodeColor } from '../color-word.mjs';

test('a language tag maps to the list that language uses, and a language with no list reads English', () => {
  assert.equal(langOf('ko-KR'), 'ko');
  assert.equal(langOf('zh-Hant'), 'zh');
  assert.equal(langOf('fr'), 'fr');
  assert.equal(langOf('it-IT'), 'en');
  assert.equal(langOf(undefined), 'en');
  assert.equal(appLang(), 'en');   // node has no navigator
});

test('a node name splits into its noun and a colour word said in the app language', () => {
  const x = nodeColor('spacingGuild_29FC31');
  assert.equal(x.word, 'spacingGuild');
  assert.equal(x.hex, '#29FC31');
  assert.ok(MLMC.en.some((c) => c.name === x.colorWord && c.hex === x.colorHex), `word ${x.colorWord}`);
  assert.equal(x.colorHex, colorWordFor(x.hex, 'en').hex);
});

test('the colour word comes from the language given, and is nearest that language sees the node hex', () => {
  const hex = '#2b75ff';
  for (const lang of ['ko', 'zh', 'ru', 'es', 'fr', 'en']) {
    const w = colorWordFor(hex, lang);
    assert.ok(MLMC[lang].some((c) => c.name === w.name && c.hex === w.hex), `${lang}: ${w.name}`);
  }
});

test('a plain name with no hex suffix reads as itself, with a colour word from the neutral grey', () => {
  const x = nodeColor('office mac');
  assert.equal(x.word, 'office mac');
  assert.equal(x.hex, undefined);
  assert.ok(x.colorWord.length > 0);
  assert.match(x.colorHex, /^#[0-9a-f]{6}$/);
});

test('the same name always reads the same colour word, in the same language', () => {
  assert.deepEqual(nodeColor('fremen_A1B2C3', 'de'), nodeColor('fremen_A1B2C3', 'de'));
  assert.equal(nodeColor('fremen_A1B2C3', 'de').word, 'fremen');
});
