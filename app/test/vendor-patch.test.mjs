// The local changes to vendored code (app/vendor/README.txt): pharos/core.mjs is upstream's core plus tools/upstream/kept-view/core.patch plus tools/upstream/lazy-conflicts/core.patch plus tools/upstream/held-order/core.patch plus tools/upstream/said-again/core.patch plus tools/upstream/quick-door/core.patch plus tools/upstream/stand-ins/core.patch plus tools/upstream/flat-hash/core.patch (each applied to the result of the one before), pharos/gate.mjs and pharos/carrier.mjs are upstream's plus tools/upstream/quick-door/gate.patch and carrier.patch,
// pharos/browser-store.mjs is upstream's plus tools/upstream/store-buffer/store.patch plus tools/upstream/add-passphrase/store.patch plus tools/upstream/store-choice/store.patch plus tools/upstream/full-disk/store.patch plus tools/upstream/on-disk/store.patch (each applied to the result of the one before), and pharos/access.mjs is upstream's plus tools/upstream/effective-retractions/access.patch plus tools/upstream/dated-grants/access.patch plus tools/upstream/guest-lanes/access.patch (each applied to the result of the one before).
// This proves each is exactly that and nothing else: upstream's file, kept as a fixture, is the pinned one; each patch is the pinned one; and applying the patches to the fixture in order gives the vendored file, byte for byte.
// What would show it wrong: a hand edit of a vendored file that is not in its patch; a patch that no longer applies to upstream's file; a fixture that is not upstream's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const readme = read('../vendor/README.txt');
const pinned = (label) => { const m = readme.match(new RegExp(`${label}[^:\\n]*: ([0-9a-f]{64})`)); assert.ok(m, `README names ${label}`); return m[1]; };   // regex-ok: reading our own README
/** apply a unified diff to a text: every context and removed line is checked against the text, so a patch that does not belong to it fails */
export function applyPatch(src, diff) {
  const lines = src.split('\n'), out = [], ph = diff.split('\n'); let at = 0, i = 0;
  while (i < ph.length && !ph[i].startsWith('@@')) i++;
  while (i < ph.length) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(ph[i]);   // regex-ok: a diff header
    if (!m) { i++; continue; }
    const start = Number(m[1]) - (Number(m[2] ?? 1) === 0 ? 0 : 1);
    while (at < start) out.push(lines[at++]);
    i++;
    while (i < ph.length && !ph[i].startsWith('@@')) {
      const l = ph[i++], c = l[0], t = l.slice(1);
      if (c === ' ') { assert.equal(lines[at], t, `context at line ${at + 1}`); out.push(lines[at++]); }
      else if (c === '-') { assert.equal(lines[at], t, `removed line ${at + 1}`); at++; }
      else if (c === '+') out.push(t);
    }
  }
  while (at < lines.length) out.push(lines[at++]);
  return out.join('\n');
}

// A patch applied to the result of another has `produces`: the fixture of the next one (which is pinned in turn), and the vendored file is pinned only after the last.
const PATCHED = [
  { file: 'core.mjs', up: 'pharos core.mjs upstream sha256', patchPin: 'kept-view patch sha256', fixture: '../../tools/upstream/kept-view/fixtures/core-before-kept-view.mjs', patch: '../../tools/upstream/kept-view/core.patch', produces: '../../tools/upstream/lazy-conflicts/fixtures/core-before-lazy-conflicts.mjs' },
  { file: 'core.mjs', up: 'pharos core.mjs with the kept view only sha256', patchPin: 'lazy-conflicts patch sha256', fixture: '../../tools/upstream/lazy-conflicts/fixtures/core-before-lazy-conflicts.mjs', patch: '../../tools/upstream/lazy-conflicts/core.patch', produces: '../../tools/upstream/held-order/fixtures/core-before-held-order.mjs' },
  { file: 'core.mjs', up: 'pharos core.mjs with the kept view and lazy conflicts sha256', patchPin: 'held-order patch sha256', fixture: '../../tools/upstream/held-order/fixtures/core-before-held-order.mjs', patch: '../../tools/upstream/held-order/core.patch', produces: '../../tools/upstream/said-again/fixtures/core-before-said-again.mjs' },
  { file: 'core.mjs', up: 'pharos core.mjs with the kept view, lazy conflicts and held order sha256', patchPin: 'said-again patch sha256', fixture: '../../tools/upstream/said-again/fixtures/core-before-said-again.mjs', patch: '../../tools/upstream/said-again/core.patch', produces: '../../tools/upstream/quick-door/fixtures/core-before-quick-door.mjs' },
  { file: 'core.mjs', up: 'pharos core.mjs with the kept view, lazy conflicts, held order and said-again sha256', patchPin: 'quick-door core patch sha256', fixture: '../../tools/upstream/quick-door/fixtures/core-before-quick-door.mjs', patch: '../../tools/upstream/quick-door/core.patch', produces: '../../tools/upstream/stand-ins/fixtures/core-before-stand-ins.mjs' },
  { file: 'core.mjs', up: 'pharos core.mjs with the kept view, lazy conflicts, held order, said-again and quick door sha256', patchPin: 'stand-ins patch sha256', fixture: '../../tools/upstream/stand-ins/fixtures/core-before-stand-ins.mjs', patch: '../../tools/upstream/stand-ins/core.patch', produces: '../../tools/upstream/flat-hash/fixtures/core-before-flat-hash.mjs' },
  { file: 'core.mjs', up: 'pharos core.mjs with the kept view, lazy conflicts, held order, said-again, quick door and stand-ins sha256', patchPin: 'flat-hash patch sha256', fixture: '../../tools/upstream/flat-hash/fixtures/core-before-flat-hash.mjs', patch: '../../tools/upstream/flat-hash/core.patch' },
  { file: 'gate.mjs', up: 'pharos gate.mjs upstream sha256', patchPin: 'quick-door gate patch sha256', fixture: '../../tools/upstream/quick-door/fixtures/gate-before.mjs', patch: '../../tools/upstream/quick-door/gate.patch' },
  { file: 'carrier.mjs', up: 'pharos carrier.mjs upstream sha256', patchPin: 'quick-door carrier patch sha256', fixture: '../../tools/upstream/quick-door/fixtures/carrier-before.mjs', patch: '../../tools/upstream/quick-door/carrier.patch' },
  { file: 'browser-store.mjs', up: 'pharos browser-store.mjs upstream sha256', patchPin: 'store-buffer patch sha256', fixture: '../../tools/upstream/store-buffer/fixtures/browser-store-before.mjs', patch: '../../tools/upstream/store-buffer/store.patch', produces: '../../tools/upstream/add-passphrase/fixtures/browser-store-before-add-passphrase.mjs' },
  { file: 'browser-store.mjs', up: 'pharos browser-store.mjs with the store buffer only sha256', patchPin: 'add-passphrase patch sha256', fixture: '../../tools/upstream/add-passphrase/fixtures/browser-store-before-add-passphrase.mjs', patch: '../../tools/upstream/add-passphrase/store.patch', produces: '../../tools/upstream/store-choice/fixtures/browser-store-before-store-choice.mjs' },
  { file: 'browser-store.mjs', up: 'pharos browser-store.mjs with the store buffer and add-passphrase sha256', patchPin: 'store-choice patch sha256', fixture: '../../tools/upstream/store-choice/fixtures/browser-store-before-store-choice.mjs', patch: '../../tools/upstream/store-choice/store.patch', produces: '../../tools/upstream/full-disk/fixtures/browser-store-before-full-disk.mjs' },
  { file: 'browser-store.mjs', up: 'pharos browser-store.mjs with the store buffer, add-passphrase and store-choice sha256', patchPin: 'full-disk patch sha256', fixture: '../../tools/upstream/full-disk/fixtures/browser-store-before-full-disk.mjs', patch: '../../tools/upstream/full-disk/store.patch', produces: '../../tools/upstream/on-disk/fixtures/browser-store-before-on-disk.mjs' },
  { file: 'browser-store.mjs', up: 'pharos browser-store.mjs with the store buffer, add-passphrase, store-choice and full-disk sha256', patchPin: 'on-disk patch sha256', fixture: '../../tools/upstream/on-disk/fixtures/browser-store-before-on-disk.mjs', patch: '../../tools/upstream/on-disk/store.patch' },
  { file: 'access.mjs', up: 'pharos access.mjs upstream sha256', patchPin: 'effective-retractions patch sha256', fixture: '../../tools/upstream/effective-retractions/fixtures/access-before.mjs', patch: '../../tools/upstream/effective-retractions/access.patch', produces: '../../tools/upstream/dated-grants/fixtures/access-before-dated-grants.mjs' },
  { file: 'access.mjs', up: 'pharos access.mjs with the effective retractions only sha256', patchPin: 'dated-grants patch sha256', fixture: '../../tools/upstream/dated-grants/fixtures/access-before-dated-grants.mjs', patch: '../../tools/upstream/dated-grants/access.patch', produces: '../../tools/upstream/guest-lanes/fixtures/access-before-guest-lanes.mjs' },
  { file: 'access.mjs', up: 'pharos access.mjs with the effective retractions and dated grants sha256', patchPin: 'guest-lanes patch sha256', fixture: '../../tools/upstream/guest-lanes/fixtures/access-before-guest-lanes.mjs', patch: '../../tools/upstream/guest-lanes/access.patch' },
];
for (const P of PATCHED) {
  const fixture = read(P.fixture), patch = read(P.patch), vendored = read(`../vendor/pharos/${P.file}`), expected = P.produces ? read(P.produces) : vendored, name = `${P.file} (${P.patchPin.replace(' sha256', '')})`;
  test(`${name}: the fixture is the file as pinned, the patch is the pinned patch, and what it makes is the pinned file`, () => {
    assert.equal(sha(fixture), pinned(P.up), 'the fixture is not the file the vendor README names');
    assert.equal(sha(patch), pinned(P.patchPin), 'the patch changed without the README');
    if (!P.produces) {   // the last patch of a file makes the vendored file, which VENDOR.sha256 pins
      const pin = fs.readFileSync(new URL('../vendor/VENDOR.sha256', import.meta.url), 'utf8').split('\n').find((l) => l.endsWith(`  ${P.file}`));
      assert.equal(sha(vendored), pin.split(/\s+/)[0], `${P.file} does not match its pin`);
    }
  });
  test(`${name}: the fixture with the patch applied is the next file, byte for byte${P.produces ? ' (the fixture of the next patch)' : ' (the vendored file)'}`, () => {
    assert.equal(applyPatch(fixture, patch), expected);
  });
  test(`${name}: the applier is not lenient: a patch that does not belong to the text fails, and so does one with a changed line`, () => {
    const ctx = patch.split('\n').find((l, i, a) => l.startsWith(' ') && l.trim().length > 12 && a.slice(0, i).some((x) => x.startsWith('@@')) && fixture.split(l.slice(1)).length === 2).slice(1);   // a line a hunk depends on, that is in the text once (or the edit below could land elsewhere)
    assert.ok(fixture.includes(ctx));
    assert.throws(() => applyPatch(fixture.replace(ctx, `${ctx} // edited`), patch), /context|removed/);
    const takes = /^-([^-].*)$/m;   // regex-ok: mutating our own patch text
    if (takes.test(patch)) assert.throws(() => applyPatch(fixture, patch.replace(takes, '-NOT THAT LINE')), /removed line/);
    else assert.throws(() => applyPatch(fixture, patch.replace(` ${ctx}`, ' NOT THAT LINE')), /context/);   // a patch that only adds takes no line away: a changed line around it must fail
  });
}
