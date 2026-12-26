// disappearing notes: the expiry rides in the log like any other note change, the sheets offer it, the cards say it, and a sweep enforces it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { page as wholePage } from './page.mjs';
const page = wholePage();
const typed = fs.readFileSync(new URL('../typed.js', import.meta.url), 'utf8');

test('the fold carries the expiry and the history names it', () => {
  assert.ok(page.includes("for(const k of ['color','pinned','archived','labels','vanish','scribble','views'])"), 'vanish folds like colour and pin');
  assert.ok(page.includes("b.vanish!=null?(b.vanish?'Note disappears '"), 'the log says when a note is set to disappear, and when it is kept');
  assert.ok(page.includes('const VANISH=[[0,\'Never\']') && page.includes('86400e3,\'1 day\'') && page.includes('30*86400e3,\'30 days\''), 'never, or hours to a month');
  assert.ok(page.includes('const vanishWord=') && page.includes('const nedTimes=') && page.includes('async function vanishTick()'), 'the words, the picker and the sweep');
});

test('a new note and an open note both offer disappearing, and the card counts down', () => {
  assert.ok(page.includes('<input type="hidden" id="kvan" value="0">') && page.includes("document.getElementById('kvan').value"), 'the new-note sheet asks');
  assert.ok(typed.includes('vanish: now() + s.vanishMs') && page.includes('vanishMs:+kvan.value||0'), 'the choice becomes an absolute time in the log, so every device agrees (typed.js writes the new note)');
  assert.ok(page.includes('async function keepVanish(id,ms)') && page.includes('Disappears \'+esc(vanishWord(d.vanish))'), 'an open note can change or clear it, and says what it holds');
  assert.ok(page.includes('Disappears \'+esc(vanishWord(d.vanish))'), 'the card counts down');
});

test('a scribble fades with each view and goes after two (or its time), unless kept as a note', () => {
  assert.ok(page.includes("for(const k of ['color','pinned','archived','labels','vanish','scribble','views'])"), 'scribble and views fold like colour');
  assert.ok(page.includes('const fade=d.scribble?Math.max(.35,1-.3*(d.views||0)):1;'), 'each look fades it');
  assert.ok(page.includes('async function noteOpen(id){const d=DOC(id);if(d&&d.scribble)'), 'opening writes the view down');
  assert.ok(page.includes('function scribbleDue(d,now){return !!d.scribble&&(d.views||0)>=2;}'), 'two views is the limit');
  assert.ok(page.includes('(d.vanish&&d.vanish<=now)||scribbleDue(d,now)'), 'the sweep takes it');
  assert.ok(page.includes("async function keepAsNote(id){await act('doc=',{id,scribble:false,vanish:null});keepOpen(id);}"), 'and it can be kept');
  assert.ok(page.includes('Snap · goes after two views'), 'the card says so');
  assert.ok(!page.includes('id="kscr"'), 'a scribble is not a checkbox on a note: it is its own thing');
});

test('scribbles are made as scribbles, grouped apart from notes, and can be kept', () => {
  assert.ok(page.includes('function scribbleNew()') && page.includes('async function scribbleSave()'), 'the Scribble button makes one');
  assert.ok(page.includes("onclick=\"scribbleNew()\""), 'offered beside Take a note');
  assert.ok(page.includes("await appendQ('doc=',{id,scribble:true,views:0});"), 'made as a scribble from the start');
  assert.ok(page.includes("const scr=L.filter(d=>d.scribble)") && page.includes("sec('SNAPS',scr)"), 'its own group on the board');
  assert.ok(page.includes("d.scribble?'<span class=\"chip c-p\">'"), 'its editor is the short one: no labels or colours');
  assert.ok(page.includes("class=\"kedmore\"") && page.includes('kedmenulist'), 'the editor keeps its actions under the dots');
});

test('a voice note is one thing: no duplicate .webm on Home, and it plays on its card', () => {
  assert.ok(page.includes('const voiced=new Set();for(const d of D.docs)for(const v of d.voice||[])voiced.add(v.hash);'), 'the attached file is not listed again');
  assert.ok(page.includes('BLOBS.has(v.hash)?voicePlayer(v.hash,v.mime,'), 'the card plays it when the bytes are here');
});

test('like Keep, a checked list item sinks to the bottom of its card, and comes back when unchecked', () => {
  assert.ok(page.includes("const bs=[...src.filter(b=>b.t!=='todo'||!b.done),...src.filter(b=>b.t==='todo'&&b.done)]"), 'done items are drawn last, undone first');
});

test('cards say what they are: pinned, edited, disappearing', () => {
  assert.ok(page.includes('<span class="kpin" title="Pinned">'), 'a pinned note flies a pin');
  assert.ok(page.includes('Edited \'+esc(ago(ts))'), 'a card says when it was touched');
  assert.ok(page.includes('function kcard(d,ts)'), 'the grid hands each card its time');
});

test('the editor pins, archives and copies; a new list sheds rows', () => {
  assert.ok(page.includes('keepPin(') && page.includes('archiveNote(\\\'\'+d.id'), 'pin and archive live in the editor, not only on the card');
  assert.ok(page.includes('async function keepCopy(id)') && page.includes('(copy)'), 'a copy keeps the words and the checks under a new id');
  assert.ok(page.includes('x.innerHTML=ic(\'x\');x.onclick=()=>{w.remove();};'), 'a list row can be thrown away before saving');
  assert.ok(page.includes('onclick="keepNew(false)"') && page.includes('onclick="keepNew(true)"'), 'the take-a-note bar still offers a note and a list');
});

test('the sweep retracts what is due, silently, on a timer', () => {
  assert.ok(page.includes('if(d.eid&&((d.vanish&&d.vanish<=now)||scribbleDue(d,now))){try{await act(\'retract\',{of:d.eid});}'), 'due notes retract by their entry, like a delete with no pop-up');
  assert.ok(page.includes('setInterval(()=>{vanishTick().catch(()=>{});},30000);'), 'every half minute, not every draw');
  assert.ok(page.includes('if(!D||!ENGINE||ENGINE.mirror)return'), 'never on a mirror');
});

test('a note is written on a page, not a form: tools open only when asked, and it can grow into a document', () => {
  assert.ok(page.includes('#sheet:has(>.ned){padding:0;') && page.includes('class="ned-title"') && page.includes('class="ned-text"'), 'title and words with no boxes round them');
  assert.ok(page.includes('class="ned-panel" id="np-\'+name+\'" hidden'), 'colour, labels and disappearing stay shut until a tool is pressed');
  assert.ok(page.includes('async function keepToDoc(id)') && page.includes("await act('doc=',{id,kind:'doc'})"), 'an open note can be made a document');
  assert.ok(page.includes("if(b.kind==='doc'&&d.kind==='note')d.kind='doc';"), 'and the fold takes that one change of kind');
  assert.ok(page.includes("['doc','file-text','Document','docs']") && !page.includes('quickDoc'), 'a new document is offered by the + button, and the home page has no second way beside it');
});

