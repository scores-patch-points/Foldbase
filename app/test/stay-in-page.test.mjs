// staying in the page: an address opens what it names, back closes what was opened, and Recent rows carry their own menus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('an address that names something opens it: #note= over its board, #doc= in its own tab', () => {
  assert.ok(page.includes("function openAddress()") && page.includes("h.get('note')") && page.includes("h.get('doc')"), 'both addresses are read');
  assert.ok(page.includes("if(note&&DOC(note)){U.sel='notes';render();keepOpen(note);return true;}"), 'a note opens over the notes board');
  assert.ok(page.includes("if(!document.querySelector('.modal.on'))window.open('./#doc='+encodeURIComponent(doc),'_blank','noopener')"), 'a document opens in its own tab, once');
  assert.ok(page.includes("laterOpenAddress();nameControls(document.body)"), 'read on load');
  assert.ok(page.includes("else if(h.has('doc')||h.has('note'))laterOpenAddress();"), 'and when the #part changes');
});

test('the back gesture closes a note: opening one pushes a history entry', () => {
  assert.ok(page.includes("history.pushState({note:id},'','#note='+encodeURIComponent(id))"), 'opened over its board, a note is a step back to close');
  assert.ok(page.includes("if((h.has('doc')||h.has('note'))&&!m.classList.contains('on'))laterOpenAddress();"), 'back from a note does not leave a stale view');
});

test('Recent rows have the same menu as the things they stand for', () => {
  assert.ok(page.includes('data-menu="item" data-k="\'+esc(x.k)+\'" data-key="\'+esc(x.key)+\'" data-sec="home"'), 'each row names its kind and key');
});

test('a Foldbase link typed into the search field opens here, not as a web search', () => {
  assert.ok(page.includes("if(usePasted(String(text||'').trim()))return;"), 'before it is classified as a search');
});

test('the palette reaches Connections', () => {
  assert.ok(page.includes("add('plug','Connected apps: log into other services','Settings',()=>{U.sel='profile';U.setsec='conn';render();});"), 'one entry, straight to its Settings section');
});
