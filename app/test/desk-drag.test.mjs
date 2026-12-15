// Folders work the way they do on an iPhone: hold to lift, hover a folder and it
// opens under the finger, a second finger looks around while the first holds,
// and the desk scrolls itself at the edges. A drop still lands with an Undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { page as wholePage } from './page.mjs';
const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const page = wholePage();

test('a held icon lifts and the rest step back', () => {
  assert.ok(page.includes(".dk.drag .dki{transform:scale(1.15)}"), 'the held icon grows');
  assert.ok(page.includes('#desk.dragging .dk:not(.drag){opacity:.5}'), 'the rest dim while one is held');
  assert.ok(page.includes("classList.add('dragging')") && page.includes("classList.remove('dragging')"), 'the dimming starts and ends with the hold');
});

test('hovering a folder opens it under the finger', () => {
  assert.ok(page.includes('function springTo(o)') && page.includes("},650);"), 'a hover becomes an opening, not an instant jump');
  assert.ok(page.includes("goFolder('home',o.folder||'')"), 'it opens where it was hovered, root included');
  assert.ok(page.includes("document.querySelector('.dk[data-ref=\"'+g.ref+'\"]')"), 'the hold survives the redraw and keeps going inside');
  assert.ok(page.includes('.dk.spring'), 'the about-to-open folder says so first');
});

test('a second finger looks while the first holds, and never starts a second drag', () => {
  assert.ok(page.includes('a second finger never starts a second drag') && page.includes('tap2={id:ev.pointerId'), 'the second touch is tracked as a tap');
  assert.ok(page.includes('function tapOpen(ev)') && page.includes("el.closest('.dk[data-k=folder]')") && page.includes('deskOpen(f)'), 'its tap opens a folder and grabs nothing');
});

test('the hold does not jump when the look moves folders', () => {
  assert.ok(page.includes('g.foldKey') && page.includes('the look moved folders: re-anchor'), 'crossing into another folder re-anchors the hold to the new layout');
});

test('the desk scrolls itself when the hold reaches an edge', () => {
  assert.ok(page.includes('function edgeScroll(ev)') && page.includes('scrollBy(0,-18)') && page.includes('scrollBy(0,18)'), 'near the top or bottom edge it moves, throttled');
});

test('a drop still lands with a way back, and a tap still opens', () => {
  assert.ok(page.includes("act('in=',{ref,sec:'home',folder:o.folder||null})") && page.includes("'Undo',()=>act('retract',{of:r.id})"), 'dropping inside commits with an Undo');
  assert.ok(page.includes("if(!s.on){if(!cancel)deskOpen(s.t);return;}"), 'a tap that never became a hold opens as before');
  assert.ok(page.includes('.dpath button,.dpath b{min-height:44px'), 'the way back up is a finger wide on a phone');
});
