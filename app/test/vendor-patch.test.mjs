// The one local change to vendored code (app/vendor/README.txt): pharos/core.mjs is upstream's core plus tools/upstream/kept-view/core.patch. This proves it is exactly that and nothing else:
// upstream's core, kept as a fixture, is the pinned one; the patch is the pinned one; and applying the patch to the fixture gives the vendored file, byte for byte.
// What would show it wrong: a hand edit of core.mjs that is not in the patch; a patch that no longer applies to upstream's core; a fixture that is not upstream's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const readme = read('../vendor/README.txt');
const pinned = (label) => { const m = readme.match(new RegExp(`${label}[^:\\n]*: ([0-9a-f]{64})`)); assert.ok(m, `README names ${label}`); return m[1]; };   // regex-ok: reading our own README
const fixture = read('../../tools/upstream/kept-view/fixtures/core-before-kept-view.mjs');
const patch = read('../../tools/upstream/kept-view/core.patch');
const vendored = read('../vendor/pharos/core.mjs');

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

test('1. the fixture is upstream\'s core as pinned, the patch is the pinned patch, and the vendored core is the pinned patched file', () => {
  assert.equal(sha(fixture), pinned('pharos core.mjs upstream sha256'), 'the fixture is not the core the vendor README names');
  assert.equal(sha(patch), pinned('kept-view patch sha256'), 'the patch changed without the README');
  const pin = fs.readFileSync(new URL('../vendor/VENDOR.sha256', import.meta.url), 'utf8').split('\n').find((l) => l.endsWith('  core.mjs'));
  assert.equal(sha(vendored), pin.split(/\s+/)[0], 'core.mjs does not match its pin');
});

test('2. upstream\'s core with the patch applied is the vendored core, byte for byte', () => {
  assert.equal(applyPatch(fixture, patch), vendored);
});

test('3. the applier is not lenient: a patch that does not belong to the text fails, and so does one with a changed line', () => {
  const ctx = patch.split('\n').find((l, i, a) => l.startsWith(' ') && l.trim().length > 12 && a.slice(0, i).some((x) => x.startsWith('@@'))).slice(1);   // a line a hunk depends on
  assert.ok(fixture.includes(ctx));
  assert.throws(() => applyPatch(fixture.replace(ctx, `${ctx} // edited`), patch), /context|removed/);
  assert.throws(() => applyPatch(fixture, patch.replace(/^-([^-].*)$/m, '-NOT THAT LINE')), /removed line/);   // regex-ok: mutating our own patch text
});
