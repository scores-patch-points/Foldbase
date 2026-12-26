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
