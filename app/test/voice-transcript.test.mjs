// A voice note keeps its audio and its transcript together: the player stays with the note wherever it is opened, the transcript is one editable
// thing under that player (correcting it corrects the transcript, marked edited), and a copy carries both along.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { page as wholePage } from './page.mjs';
const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const page = wholePage();

test('the fold keeps the transcript with its voice note: text, times, credit, and whether a person corrected it', () => {
  assert.ok(page.includes('v.words=b.words;v.tmodel=b.model;v.text=b.text||\'\';v.edited=!!b.edited;v.tlang=b.lang||\'\';v.twave=!!b.waveform;'), 'kept, overwriting the earlier reading or correction');
  const before = fs.readFileSync(app + '/test/fixtures/page-fold-before.js', 'utf8');
  assert.ok(before.includes('v.words=b.words;v.tmodel=b.model;v.text=b.text||\'\';v.edited=!!b.edited;v.tlang=b.lang||\'\';v.twave=!!b.waveform;'), 'the oracle keeps exactly the same, so the fold comparison still proves the state');
});

test('transcribing keeps one transcript per voice note on every path, not a printed paragraph', () => {
  assert.ok(page.includes("await appendQ('voice-t=',{doc:docId,hash,text,model,lang,waveform,words});"), 'browser and desktop readings land in the same entry');
  assert.ok(!page.includes('id:empty.id,x:text') && !page.includes("after:last?last.id:null,t:'p',x:text"), 'no copy is printed into the blocks beside it');
});

test('the transcript is shown and corrected where the note is opened: the document and the note editor', () => {
  assert.ok(page.includes('function transcriptBox(d,v)') && page.includes('const transcriptText=v=>'), 'one renderer, words or text');
  assert.ok(page.includes("'+transcriptBox(d,v)+'</div>';}") && page.includes("transcriptBox(d,v)+'</div>').join('')"), 'under the player in the document card');
  assert.ok(page.includes('<div class="ned" data-doc="\'+id+\'"') && page.includes('transcriptBox(d,v)'), 'and in the note editor, with the player above it');
  assert.ok(page.includes('onclick="transcriptSave(') && page.includes('correctedTranscript({words:v.words||[],model:v.tmodel,lang:v.tlang,waveform:v.twave},{doc:docId,hash},text)'), 'saving corrects the transcript, keeping the machine times underneath');
  assert.ok(page.includes('ENGINE.mirror||U.hist||!t') && page.includes('U.tedit===v.hash&&!ENGINE.mirror&&!U.hist'), 'no editing on a mirror or over history, only where it can be kept');
  assert.ok(page.includes('<span class="chip c-n">corrected</span>') && page.includes("case 'voice-t=':return (b.edited?'Transcript corrected"), 'a corrected transcript says so, in place and in the log');
});

test('a finished transcript draws where it is looked at, unless the person is typing', () => {
  assert.ok(page.includes('function redrawAfterTranscript(docId)') && page.includes("ae.closest('.modal')&&(ae.tagName==='TEXTAREA'||ae.tagName==='INPUT')"), 'the note editor draws again, but never over unsaved typing');
});

test('a copy carries the voice notes and their transcripts, so the audio stays with it', () => {
  assert.ok(page.includes("await appendQ('voice+',{doc:nid,hash:v.hash,secs:v.secs,mime:v.mime});"), 'each recording is attached to the copy');
  assert.ok(page.includes("e.op==='voice-t='&&e.body&&e.body.doc===id&&e.body.hash===v.hash") && page.includes("await appendQ('voice-t=',{...prior.body,doc:nid});"), 'with its latest transcript, re-addressed to the copy');
});

test('one recording plays at a time, so there is never audio with no visible control', () => {
  assert.ok(page.includes("document.addEventListener('play'") && page.includes("querySelectorAll('audio')") && page.includes('x!==a&&!x.paused'), 'starting one stills the others');
});

test('speed and skip-back ride with every voice player, on a thumb-sized target', () => {
  assert.ok(page.includes('function voicePlayer(h,mime,style)') && page.includes('class="vplay"'), 'one player renderer, everywhere the audio sits');
  assert.ok(page.includes('function vRate(h,btn)') && page.includes('aria-label="Playback speed"') && page.includes('1×'), 'speed cycles where the comp puts it, on the surface');
  assert.ok(page.includes('function vBack(h)') && page.includes('Back 10 seconds'), 'the "what was that" control is one tap away');
  assert.ok(page.includes('.vplay .vtools .b{min-height:44px}'), 'player controls are a finger wide, not a mouse');
});

test('the transcript is the scrubber: a word seeks the audio, the heard word lights as it plays', () => {
  assert.ok(page.includes('class="vw"') && page.includes('function vSeek(h,sec)'), 'each heard word seeks to when it was heard');
  assert.ok(page.includes('function vTick(a)') && page.includes('.vw.on'), 'the playing word lights as the audio moves');
  assert.ok(page.includes('<span class="chip c-n">corrected</span>'), 'a corrected transcript still says so');
});

test('the note editor is a full page on a phone, with its Done always reachable', () => {
  assert.ok(page.includes("classList.add('on','ful')") && page.includes("classList.remove('on','ful','bottom','ctx','center')"), 'every editor opens full-bleed and closes it again');
  assert.ok(page.includes('.modal.ful .sheet') && page.includes('height:100dvh'), 'the sheet becomes the page on a narrow screen, down to the safe area');
  assert.ok(page.includes('.ned-body{flex:1;min-height:0;overflow-y:auto') && page.includes('.ned-bar,.ned-tools{display:flex'), 'only the words scroll: the way back and the tools stay put');
});

test('buttons are a finger wide on a phone, ghost buttons included', () => {
  assert.ok(page.includes('button.b,button.g,a.b,.it,.wsh{min-height:44px}'), 'the small-button exception is gone');
});
