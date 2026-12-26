// On a phone, a notice at the bottom (changes not sent yet, Safari may delete) sits above the + button, so + can still be tapped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { page as wholePage, rulesFor } from './page.mjs';

const page = wholePage();
const px = (decl) => Number((/bottom:calc\((\d+)px/.exec(decl) || /bottom:(\d+)px/.exec(decl) || [])[1]);   // regex-ok: CSS
const phone = (css) => [...css.matchAll(/@media \(max-width:800px\),\(max-height:500px\) and \(pointer:coarse\)\{([^{}]*)\{([^{}]*)\}\}/g)];   // regex-ok: CSS
const fab = phone(rulesFor(/^#fab$/)).map((m) => m[2]).join(';');
const top = px(fab) + Number(/height:(\d+)px/.exec(fab)[1]);   // regex-ok: CSS

test('the + button is where the notices are measured from', () => { assert.ok(top >= 120, String(top)); });

test('"not sent yet" sits above +', () => {
  const plain = phone(rulesFor(/^#storebar$/)).filter((m) => /bottom:/.test(m[2])).at(-1);   // regex-ok: CSS
  assert.ok(px(plain[2]) >= top, plain[2]);
});

test('"Safari may delete" sits above +, and leaves the sidebar alone on a wide screen', () => {
  const i = page.indexOf("b.id='keepbar'"), inline = page.slice(i, page.indexOf('\n', i));
  const css = rulesFor(/^#keepbar$/), decl = /bottom:/.test(inline) ? inline : css;   // regex-ok: CSS
  assert.ok(px(decl) >= top, decl.slice(0, 300));
  assert.ok(decl.includes('left:max(8px, calc(100vw - 440px))'), 'kept to the right on a wide screen');
});

test('on a phone the notices stack: the update bar, then Safari\'s notice, then "not sent yet", none on top of another', () => {
  const at = (sel) => { const m = phone(rulesFor(sel)).filter((x) => /bottom:/.test(x[2])).at(-1); assert.ok(m, String(sel)); return px(m[2]); };   // regex-ok: CSS
  const up = at(/^#upbar$/), keepUp = at(/^body:has\(#upbar\) #keepbar$/), storeKeep = at(/^body:has\(#keepbar\) #storebar$/), storeBoth = at(/^body:has\(#keepbar\):has\(#upbar\) #storebar$/);   // regex-ok: CSS
  const UPBAR = 48, KEEPBAR = 60;   // their heights, measured at 390x844
  assert.ok(keepUp >= up + UPBAR, `Safari's notice (${keepUp}) is clear of the update bar (${up}+${UPBAR})`);
  assert.ok(storeKeep >= 140 + KEEPBAR, `"not sent yet" (${storeKeep}) is clear of Safari's notice`);
  assert.ok(storeBoth >= keepUp + KEEPBAR, `"not sent yet" (${storeBoth}) is clear of Safari's notice above the update bar (${keepUp})`);
});
