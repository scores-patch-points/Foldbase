// A status dot is a small coloured circle with a fixed width and height. The page also has a general `.dot` rule for count pills (padding 0 6px), and a status dot that does not
// override that padding comes out as an oval: 7px of width plus 12px of padding is 19px across and 7px high. Every rule that sizes a dot must say padding:0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
const rules = [...html.matchAll(/([^{}]*\.dot)\s*\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));   // regex-ok: CSS, not language
const decl = (body, name) => { const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(body); return m ? m[1].trim() : null; };   // regex-ok: CSS, not language

test('1. every rule that gives a dot a width and a height is a circle: same size both ways, no padding, round', () => {
  const sized = rules.filter((r) => decl(r.body, 'width') && decl(r.body, 'height'));
  assert.ok(sized.length >= 3, `found the status dots (${sized.length})`);
  for (const r of sized) {
    assert.equal(decl(r.body, 'width'), decl(r.body, 'height'), `${r.selector}: as wide as it is high`);
    assert.equal(decl(r.body, 'padding'), '0', `${r.selector}: no padding, or the general .dot rule's side padding makes it an oval`);
    assert.equal(decl(r.body, 'border-radius'), '50%', `${r.selector}: round`);
    assert.equal(decl(r.body, 'flex'), 'none', `${r.selector}: a flex row must not squeeze it`);
  }
});

test('2. the control: the general .dot rule is still a count pill, so the test above is what keeps status dots out of it', () => {
  const general = rules.find((r) => r.selector === '.dot');
  assert.ok(general && /0 6px/.test(decl(general.body, 'padding') || ''), 'the count pill keeps its padding');   // regex-ok: CSS, not language
});
