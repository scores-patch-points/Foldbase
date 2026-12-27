// word-panel.mjs: click a word in a note, a document, a table, a text file, a PDF, a mail and a chat, in a real browser, with the real Elinor reading.
//
//   ELINOR_HOME=<an Elinor folder whose dictionary answers> node app/e2e/word-panel.mjs            (SHOTS=<folder> keeps screenshots)
//
// Everything in it is made up. The server, its home folder, the readings and the browser are of this run and are removed after it. With no Chrome or no Elinor it says so and exits 0.
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { browser, ok, done, sleep, READY, APP } from './offline-lib.mjs';
import { CHROME } from './chrome.mjs';

if (!CHROME || !process.env.ELINOR_HOME) { console.log(`skipped: ${CHROME ? 'set ELINOR_HOME to an Elinor folder whose dictionary answers' : 'no Chrome found'}`); process.exit(0); }
export const TRUST = `The Harbour House Trust

Ines Calloway founded the Harbour House Trust in 1974 with her brother Tomas. She had been a ferry pilot, and she knew every boat on the river. The Trust bought an old customs house on Pell Street and turned it into a school for boat builders.

Mercury came to the school in 1990. Mercury was a grey cat who slept in the sail loft.

Today the Harbour House Trust teaches forty students a year. Its oldest boat, the Marigold, still carries passengers across the river on Sundays.`;
const SPANISH = `Elena Ferrán abrió la imprenta en Valdemora en 1962. Ella había aprendido el oficio con su abuela. La imprenta publicó los poemas de Bruno Salas cuando nadie más quería leerlos.

Bruno Salas escribió una carta a Elena Ferrán. El reloj sigue en la imprenta.`;
const METAL = ['The old hat factory on Quarry Lane used mercury to treat felt.', 'In 1990 a chemist found mercury in the river, below the factory wall.', 'The council asked the factory to clean the river bed.'];
const EVIL = 'Ines Calloway wrote <img src=x onerror="window.__pwned=1"> on the Marigold. <script>window.__pwned=1</script> The Marigold sank.';
/** a PDF of some paragraphs, each a list of lines as they are set on the page */
export function pdf(paras) {
  let y = 780, body = 'BT /F1 12 Tf\n'; const safe = (t) => t.replace(/[\\()]/g, (c) => '\\' + c);   // regex-ok: PDF string escapes
  for (const lines of paras) { for (const l of lines) { body += `1 0 0 1 60 ${y} Tm (${safe(l)}) Tj\n`; y -= 15; } y -= 22; }
  body += 'ET'; const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', `<</Length ${body.length}>>stream\n${body}\nendstream`];
  let out = '%PDF-1.4\n'; const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return p; }), x = out.length;
  return `${out}xref\n0 6\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
}
/** a Word file of some paragraphs: a zip with nothing pressed */
function docx(paras) {
  const files = [['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + paras.map((x) => `<w:p><w:r><w:t>${x}</w:t></w:r></w:p>`).join('') + '</w:body></w:document>']], out = [], dir = []; let at = 0;
  for (const [name, text] of files) { const n = Buffer.from(name), d = Buffer.from(text), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = zlib.crc32(d); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42); out.push(h, n, d); dir.push(c, n); at += 30 + n.length + d.length; }
  const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(3, 8); e.writeUInt16LE(3, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...out, d, e]).toString('base64');
}
const LETTER = ['Dear Tomas Calloway,', 'The sailmaker finished the new sail on Tuesday. She stored it in the loft at Pell Street.'];
const LOG = '# Log\n\nThe harbour master closed the slipway in **June**. A crane lifted the Heron onto the quay.\n';
const MINUTES = `The board met at Pell Street on 4 March. Ines Calloway chaired the meeting.\n\nThe Marigold needs a new keel. The treasurer said the keel will cost nine thousand pounds, and the board agreed to pay for it.`;
const PAPER = pdf([['Survey of the Marigold'], ['The surveyor examined the Marigold at the slipway in May. She found rot in', 'the keel and two cracked ribs. The mast is sound.'], ['The surveyor told Ines Calloway that the boat should not carry passengers', 'until the keel is replaced.']]);

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'word-panel-')), port = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const env = { ...process.env, HOME: home, FOLDBASE_ELINOR_DIR: path.join(home, 'elinor'), EODB_BRIDGE_TOKEN: 'e2e-bridge' }; delete env.PHAROS_MEMBERS; delete env.PHAROS;
const server = spawn(process.execPath, [path.join(APP, 'serve.mjs'), String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let said = ''; server.stderr.on('data', (d) => { said += d; }); server.stdout.on('data', () => {});
const base = `http://127.0.0.1:${port}`, shots = process.env.SHOTS; if (shots) fs.mkdirSync(shots, { recursive: true });
let b; const times = [], seen = {};
try {
  for (let i = 0; i < 300; i++) { if (await fetch(base).then((r) => r.ok, () => false)) break; await sleep(200); }
  b = await browser(path.join(home, 'chrome'), { shape: 'desktop' }); const { run, until, cdp, s } = b;
  const shot = async (name) => { if (!shots) return; await sleep(500); const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, s); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.data, 'base64')); };
  await b.go(`${base}/?new=1`); ok('the app opens', await until(READY, 180000), JSON.stringify(b.errors.slice(0, 2)) + said.slice(-300));
  await run(`fetch('./pair/bridge',{method:'POST',headers:{authorization:'Bearer e2e-bridge'}}).then(r=>r.status)`);
  ok('Elinor answers from her throwaway home', (await run(`fetch('./elinor/state').then(r=>r.json())`)).ready === true, JSON.stringify(await run(`fetch('./elinor/state').then(r=>r.json())`)));
  await run(`(async()=>{
    const put=async(name,bytes,type)=>{const hash=await putBlob(bytes,type);await appendQ('file+',{ws:'w1',hash,name,size:bytes.length,type,at:'Today'});return hash;},te=new TextEncoder();
    const doc=async(id,title,kind,paras)=>{await appendQ('doc+',{id,ws:'w1',title,kind});let after=null;for(const [i,x] of paras.entries()){await appendQ('blk+',{doc:id,id:id+'b'+i,after,t:'p',x});after=id+'b'+i;}};
    await doc('trust','The Harbour House Trust','note',${JSON.stringify(TRUST.split('\n\n').slice(1))});
    await doc('metal','The hat factory','doc',${JSON.stringify(METAL)});
    await doc('casa','La casa del r\\u00edo','note',${JSON.stringify(SPANISH.split('\n\n'))});
    await doc('evil','Odd words','note',[${JSON.stringify(EVIL)}]);
    await appendQ('tb+',{id:'boats',ws:'w1',name:'Boats'});
    for(const [id,n,t] of [['bn','Name','text'],['bk','Keeper','text'],['by','Built','number'],['bw','Notes','longtext']])await appendQ('fld+',{tb:'boats',id,n,t});
    await appendQ('rows+',{tb:'boats',rows:[{id:'m1',v:{bn:'Marigold',bk:'Ines Calloway',by:1931,bw:'The Marigold carries passengers on Sundays. Tomas Calloway repaired her mast in 1988, and the harbour master inspects her every spring.'}},{id:'m2',v:{bn:'Heron',bk:'Tomas Calloway',by:1950,bw:'The Heron is laid up in the yard.'}}]});
    window.TXT=await put('minutes.txt',te.encode(${JSON.stringify(MINUTES)}),'text/plain');await addFiles([new File([te.encode(${JSON.stringify(PAPER)})],'survey.pdf',{type:'application/pdf'})]);window.MDF=await put('log.md',te.encode(${JSON.stringify(LOG)}),'text/markdown');await addFiles([new File([Uint8Array.from(atob('${docx(LETTER)}'),c=>c.charCodeAt(0))],'letter.docx',{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),new File(['Boat,Keeper\\nMarigold,Ines Calloway\\nHeron,Tomas Calloway\\n'],'keepers.csv',{type:'text/csv'})]);D=fold();window.DOCX=D.files.find(f=>f.name==='letter.docx').hash;window.CSVF=D.files.find(f=>f.name==='keepers.csv').hash;window.PDFH=D.files.find(f=>f.name==='survey.pdf').hash;
    await appendQ('chat+',{id:'c1',ws:'w1',title:'Boats'});await appendQ('chatmsg+',{chat:'c1',id:'cm1',role:'sys',text:'The harbour master inspects the Marigold every spring.'});
    await appendQ('mail+',{id:'msg1',from:'Tomas Calloway <tomas@example.org>',to:['me@example.org'],subj:'The keel',date:new Date().toISOString(),text:'The keel has arrived. Ines Calloway will meet the carpenter at the slipway on Friday.'});
    D=fold();render();return 1})()`); await until('!!chatFileText(D.files.find(f=>f.name==="survey.pdf"))', 30000);

  /** press the middle of the n-th `word` inside `where` with the mouse, as a hand would. `alt`: with Alt held */
  const spot = (where, word, n = 0) => run(`(()=>{const root=[...document.querySelectorAll(${JSON.stringify(where)})];let k=${n};for(const el of root){if(el.matches('input,textarea')){const cs=getComputedStyle(el),m=document.createElement('div');for(const p of cs)m.style[p]=cs[p];m.style.position='fixed';const q=el.getBoundingClientRect();m.style.left=q.left+'px';m.style.top=q.top+'px';m.style.width=q.width+'px';m.style.height='auto';m.style.zIndex=-1;m.style.whiteSpace=el.tagName==='TEXTAREA'?'pre-wrap':'pre';m.textContent=el.value;document.body.append(m);let i=-1;do i=el.value.indexOf(${JSON.stringify(word)},i+1);while(i>=0&&k-->0);if(i<0){m.remove();continue;}const r=document.createRange();r.setStart(m.firstChild,i);r.setEnd(m.firstChild,i+${word.length});const b=r.getClientRects()[0];m.remove();return{x:b.x+b.width/2,y:b.y+b.height/2};}
    const w=document.createTreeWalker(el,4);for(let t=w.nextNode();t;t=w.nextNode()){let i=-1;while((i=t.nodeValue.indexOf(${JSON.stringify(word)},i+1))>=0){if(k-->0)continue;const r=document.createRange();r.setStart(t,i);r.setEnd(t,i+${word.length});r.startContainer.parentElement.scrollIntoView({block:'center'});const b=r.getClientRects()[0];return{x:b.x+b.width/2,y:b.y+b.height/2};}}}return null})()`);
  const press = async (p, alt) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1, modifiers: alt ? 1 : 0 }, s); };
  const card = () => run(`(document.querySelector('#ex-panel:not([hidden]) #pr-panel')||{}).innerText||''`);
  const ask = async (kind, where, word, { alt = false, n = 0 } = {}) => {
    ok(`${kind}: the word is on the screen`, await until(`!!document.querySelector(${JSON.stringify(where)})`, 60000)); await sleep(400); let p = await spot(where, word, n); for (let i = 0; !p && i < 60; i++) { await sleep(500); p = await spot(where, word, n); } if (!ok(`${kind}: “${word}” is found`, !!p)) return '';
    await run('PR=null;WA_MORE=null;1'); const t = Date.now(); await press(p, alt); const open = await until(`!!document.querySelector('#ex-panel:not([hidden]) #pr-panel h3')`, 10000), first = Date.now() - t; ok(`${kind}: the panel opens`, open); const got = await until(`PR&&(PR.state==='ready'||PR.state==='no')`, 900000), took = Date.now() - t;
    await until('WA_MORE&&WA_MORE.done&&WA_MORE.dict', 60000); const said = await card(); times.push({ kind, word, panel: first, read: took }); seen[kind] = said; ok(`${kind}: Elinor read it`, got && (await run('PR.state')) === 'ready', said.slice(0, 200)); return said;
  };
  const close = () => run('exClose();if(typeof closeM==="function")closeM();1');

  // a note, being edited: Alt with the click
  await run(`openSrc('doc:trust');1`); let c = await ask('note', '.ned[data-doc="trust"] textarea[data-b="trustb0"]', 'Calloway', { alt: true });
  ok('note: the card is hers, with what is said of her', c.includes('Calloway') && c.includes('founded the Harbour House Trust in 1974') && c.includes('ferry pilot'), c.slice(0, 300));
  ok('note: it is also in the table and the PDF', c.includes('Boats') && c.includes('survey.pdf'), c); await shot('note');
  ok('note: the click did not change or close it', await run(`!!document.querySelector('.modal.on .ned[data-doc="trust"]') && DOC('trust').blocks.length===3`));
  c = await ask('note, again', '.ned[data-doc="trust"] textarea[data-b="trustb0"]', 'boat', { alt: true }); ok('note: a common word has a card and the dictionary', c.startsWith('boat') && /in the dictionary/i.test(c), c.slice(0, 200)); await shot('note-common-word');
  await run(`[...document.querySelectorAll('#ex-panel .pr-q[data-a^="file:"]')][0]?.click();1`); await sleep(2500); await shot('jump-to-file'); await close();
  // one word, two things
  await run(`openSrc('doc:trust');1`); c = await ask('ambiguous word', '.ned[data-doc="trust"] textarea[data-b="trustb1"]', 'Mercury', { alt: true });
  ok('ambiguous: here a cat, and the metal elsewhere, kept apart', c.includes('grey cat') && c.includes('The hat factory') && c.includes('Mercury') && /planet|metal/.test(c), c); await shot('ambiguous'); await close();   // regex-ok: words of the test's own text
  // another language
  await run(`openSrc('doc:casa');1`); c = await ask('Spanish', '.ned[data-doc="casa"] textarea[data-b="casab0"]', 'imprenta', { alt: true }); ok('Spanish: read as Spanish, with a Spanish sense', c.includes('español') && /printing|print/.test(c), c); await shot('spanish'); await close();   // regex-ok: words of the dictionary's answer
  // what a page says is never markup
  await run(`openSrc('doc:evil');1`); c = await ask('hostile text', '.ned[data-doc="evil"] textarea[data-b="evilb0"]', 'Marigold', { alt: true }); ok('hostile text stays text', !(await run('window.__pwned')) && !(await run(`!!document.querySelector('#ex-panel img, #ex-panel script')`))); await close();
  // a table: Alt on a cell, and a plain click still edits
  await run(`openSrc('tb:boats');1`); c = await ask('table cell', 'td[data-c="boats|m1|bw"]', 'passengers', { alt: true }); ok('table: the record and what is said', /in this record/i.test(c) && /person who rides|one who rides|travel/i.test(c) && c.includes('repaired her mast') && c.includes('carries passengers on Sundays'), c.slice(0, 500)); ok('table: Alt did not start an edit', !(await run('!!U.edit'))); await shot('table');
  await run('exClose();1'); await press(await spot('td[data-c="boats|m2|bn"]', 'Heron')); await sleep(500); ok('table: a plain click still edits', await run('!!U.edit')); await run('U.edit=null;render();1');
  // files, read only: a plain click
  await run(`openSrc('file:'+TXT);1`); c = await ask('text file', '.viewer.v-text pre', 'treasurer'); ok('text file: the statement', c.includes('said the keel will cost nine thousand pounds'), c.slice(0, 300)); await shot('text-file');
  await run(`document.querySelector('#ex-panel .pr-q').click();1`); await sleep(600); ok('text file: a statement leads back to its place', await run(`CSS.highlights.has('wa-on')&&[...CSS.highlights.get('wa-on')][0].toString().includes('treasurer')`)); await shot('text-file-jump'); await run('exClose();1');
  await run(`openSrc('file:'+PDFH);1`); ok('PDF: its words are laid over it', await until(`document.querySelectorAll('.pdfwords span').length>3&&VW.words`, 60000)); c = await ask('PDF', '.pdfwords', 'surveyor'); ok('PDF: a statement across two lines', c.includes('She found rot in the keel and two cracked ribs') || c.includes('examined the Marigold at the slipway'), c.slice(0, 400)); await shot('pdf');
  ok('PDF: the sentence read is not listed again as elsewhere', !/further on here/i.test(c), c);   // regex-ok: our own heading
  await run(`document.querySelector('#ex-panel .pr-q').click();1`); await sleep(600); ok('PDF: and back to its place', await run(`CSS.highlights.has('wa-on')&&[...CSS.highlights.get('wa-on')][0].toString().includes('Marigold')`)); await shot('pdf-jump'); await run('exClose();1');
  // Markdown as it is shown, a Word file as a page, a CSV file as a page (its grid is drawn as a picture, with no words to click)
  await run(`openSrc('file:'+MDF);1`); c = await ask('Markdown file', '.viewer.v-md', 'crane'); ok('Markdown: the statement', c.includes('A crane lifted the Heron onto the quay'), c.slice(0, 300)); await shot('markdown'); await run('exClose();1');
  await until(`!!chatFileText(D.files.find(f=>f.hash===DOCX))`, 30000); await run(`openSrc('file:'+DOCX);readItem({k:'file',key:DOCX});1`); ok('Word file, as a page: read', await until(`PR&&PR.page&&PR.state==='ready'`, 300000), await run(`JSON.stringify([PR&&PR.state,PR&&PR.why])`)); await sleep(300); await press(await spot('#pr-text', 'sailmaker')); ok('Word file: the statement', await until(`(document.querySelector('#pr-layer #pr-panel')||{}).innerText?.includes('finished the new sail on Tuesday')`, 5000), await run(`document.querySelector('#pr-layer #pr-panel').innerText`)); await shot('word-file'); await run('closeRead();1');
  await run(`openSrc('file:'+CSVF);readItem({k:'file',key:CSVF});1`); ok('CSV file, as a page: read', await until(`PR&&PR.page&&PR.state==='ready'`, 300000), await run(`JSON.stringify([PR&&PR.state,PR&&PR.why])`)); await sleep(300); const cell = await spot('#pr-text', 'Heron'); if (ok('CSV file: its words are there', !!cell)) { await press(cell); ok('CSV file: the card', await until(`document.querySelector('#pr-layer #pr-panel h3')?.textContent.includes('Heron')`, 20000), await run(`document.querySelector('#pr-layer #pr-panel').innerText`)); await shot('csv'); } await run('closeRead();1');
  // Explore: every click, with the names marked where they stand
  await run(`setExplore(true,true);openSrc('mail:msg1');1`); await sleep(500); await press(await spot('pre.mbody', 'Friday')); ok('Explore: a plain click on any word', await until(`PR&&PR.state==='ready'&&document.querySelector('#ex-panel:not([hidden]) h3')?.textContent==='Friday'`, 300000), await card()); await run('exClose();setExplore(false,true);1');
  // a document looked at, a mail
  await run(`openSrc('doc:metal');1`); c = await ask('document', '#edhost [data-id="metalb1"]', 'chemist'); ok('document: the statement', c.includes('found mercury in the river'), c.slice(0, 300)); await shot('document'); await run('exClose();1');
  await run(`openSrc('mail:msg1');1`); c = await ask('mail', 'pre.mbody', 'carpenter'); ok('mail: the statement', c.includes('will meet the carpenter'), c.slice(0, 300)); await shot('mail');
  // a chat message
  await run('exClose();1'); await run(`U.sel='chat';U.chatId='c1';render();1`); c = await ask('chat', '.cmsg .cbody', 'inspects'); ok('chat: the statement', c.includes('inspects the Marigold every spring'), c.slice(0, 300)); await shot('chat');
  // a reply of the AI, asked for as a person asks; a talk between two people (its entries as pairs.mjs writes them)
  await run(`exClose();U.chatId=null;U.chatBackend='model';render();document.getElementById('cq').value='Who chaired the meeting?';askSend();1`); ok('AI Chat: a reply comes', await until(`!asking&&document.querySelectorAll('.cmsg.cs .cbody').length>0&&!document.querySelector('.cmsg.cs .think')`, 120000)); await sleep(500);
  const word = await run(`(()=>{const b=[...document.querySelectorAll('.cmsg.cs .cbody')].pop(),w=document.createTreeWalker(b,4);for(let t=w.nextNode();t;t=w.nextNode()){if(t.parentElement.closest('a,button,summary,details'))continue;const m=[...new Intl.Segmenter(undefined,{granularity:'word'}).segment(t.nodeValue)].find(x=>x.isWordLike&&x.segment.length>3);if(m)return m.segment;}return ''})()`); c = await ask('AI Chat reply', '.cmsg.cs .cbody', word); ok('AI Chat reply: a card of its word', c.toLowerCase().includes(word.toLowerCase()), c.slice(0, 300)); await shot('ai-reply'); await run('exClose();1');
  await run(`(async()=>{const id='ab'.repeat(12),at=Date.now()-6e4;await ENGINE.appendSealed('dm-pair+',{id,name:'Tomas',me:'Ada',side:'a',relays:[],at,s:'cd'.repeat(32)});await appendQ('dm-in+',{pair:id,id:'01'.repeat(12),x:'The sailmaker mended the Heron before the storm. Can you pay for the canvas?',at:at+1000});await appendQ('dm-out+',{pair:id,id:'02'.repeat(12),x:'Yes. Ines Calloway will bring the money to the slipway.',at:at+2000});await ENGINE.settle();D=fold();await pairsNow();MSG.open={via:'pair',id};U.sel='messages';render();return 1})()`);
  c = await ask('Messages, theirs', '.ithread .ib.them > span', 'sailmaker'); ok('Messages: the statement, and only that message', c.includes('mended the Heron before the storm') && (await run(`document.querySelector('#ex-panel .ex-head').innerText`)).includes('Messages'), c.slice(0, 300)); ok('Messages: what they wrote is not kept as a reading', await run(`ENGINE.readings.of('').then(l=>l.length===0)`)); await shot('messages');
  ok('Messages: beside the panel the talk is whole and can be answered', await run(`(()=>{const p=document.getElementById('ex-panel').getBoundingClientRect().left,b=document.querySelector('.isend').getBoundingClientRect(),at=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return !!(at&&at.closest('.isend'))&&[...document.querySelectorAll('.ib')].every(e=>e.getBoundingClientRect().right<=p)})()`));
  c = await ask('Messages, yours', '.ithread .ib.me > span', 'money'); ok('Messages: yours too', c.includes('will bring the money to the slipway'), c.slice(0, 300)); await run(`exClose();MSG.open=null;1`);
  // a file as a page of its own
  await run(`exClose();openSrc('file:'+TXT);readItem({k:'file',key:TXT});1`); ok('as a page: read, and every word a click', await until(`PR&&PR.page&&PR.state==='ready'`, 120000)); await sleep(300); await press(await spot('#pr-text', 'keel')); ok('as a page: the card', await until(`document.querySelector('#pr-layer #pr-panel h3')?.textContent==='keel'`, 5000), await run(`document.querySelector('#pr-layer #pr-panel').innerText`)); await shot('as-a-page'); await run('closeRead();1');
  // the keys
  await run('exClose();1'); await run(`openSrc('doc:trust');1`); await sleep(500); await run(`(()=>{const t=document.querySelector('.ned[data-doc="trust"] textarea[data-b="trustb0"]');t.focus();t.setSelectionRange(3,3);return 1})()`);
  const key = (k, code, mod = 0) => Promise.all(['keyDown', 'keyUp'].map((type) => cdp.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, modifiers: mod }, s)));
  const t0 = Date.now(); await key('Enter', 13, 1); ok('keys: Alt and Enter opens the word at the caret', await until(`document.querySelector('#ex-panel:not([hidden]) #pr-panel h3')?.textContent.startsWith('Ines')&&PR.state==='ready'`, 60000), await card()); times.push({ kind: 'note, read before', word: 'Ines', panel: null, read: Date.now() - t0 });
  await key('Escape', 27); await sleep(200); ok('keys: Escape closes the panel and leaves the note open', await run(`document.getElementById('ex-panel').hidden&&!!document.querySelector('.modal.on .ned')`)); await close();
  // what is kept, and where
  const plain = await run(`(async()=>{await new Promise(r=>setTimeout(r,500));const out=[];for(const i of await indexedDB.databases()){const d=await new Promise(r=>{const q=indexedDB.open(i.name);q.onsuccess=()=>r(q.result);});for(const n of d.objectStoreNames)await new Promise(r=>{const c=d.transaction(n).objectStore(n).openCursor();c.onsuccess=()=>{const x=c.result;if(!x)return r();const s=JSON.stringify([String(x.key),x.value],(k,v)=>v instanceof Uint8Array||v instanceof ArrayBuffer?new TextDecoder('latin1').decode(v):v)||'';if(s.includes('ferry pilot')||s.includes('grey cat'))out.push(i.name+'/'+n+'/'+String(x.key).slice(0,60));x.continue();};});d.close();}return{out,local:JSON.stringify({...localStorage}).includes('Calloway'),kept:(await ENGINE.readings.of('doc:trust')).length}})()`);
  ok('nothing read is in the browser unsealed', plain.out.length === 0 && !plain.local, JSON.stringify(plain)); ok('the reading is kept sealed', plain.kept === 1, JSON.stringify(plain));
  const left = fs.existsSync(path.join(home, 'elinor')) ? fs.readdirSync(path.join(home, 'elinor'), { recursive: true }).map(String) : []; ok('the reader left no pages on the disk', !left.some((f) => f.startsWith('pages') || f.startsWith('log')), left.join(' '));
  ok('no text or word went to another host', b.requests.every((u) => u.startsWith(base) || u.startsWith('data:') || u.startsWith('blob:') || !/calloway|mercury|imprenta|marigold/i.test(decodeURIComponent(u))), b.requests.filter((u) => !u.startsWith(base)).slice(0, 5).join(' '));   // regex-ok: the test's own words
  // a light screen, and no Elinor: the panel says so and what it can do still comes
  await run(`setTheme('light');1`); await run(`openSrc('doc:trust');1`); await ask('light', '.ned[data-doc="trust"] textarea[data-b="trustb0"]', 'Calloway', { alt: true }); await shot('note-light'); await close(); await run(`(window.__f=fetch,window.fetch=(u,o)=>String(u).includes('elinor/')?Promise.resolve(new Response(JSON.stringify(String(u).includes('state')?{ready:false,gap:'none'}:{gap:'none'}),{status:String(u).includes('state')?200:503})):window.__f(u,o),openSrc('file:'+PDFH),1)`);
  await until(`document.querySelectorAll('.pdfwords span').length>3&&VW.words`, 60000); await run('WA_MEM.clear();ENGINE.readings.forget(()=>true).then(()=>1)'); await sleep(400); await run('PR=null;WA_MORE=null;1'); await press(await spot('.pdfwords', 'slipway')); ok('no Elinor: it says so', await until(`document.querySelector('#ex-panel #pr-panel')?.innerText.includes('Elinor is not on this computer')`, 8000)); await until('WA_MORE&&WA_MORE.done', 5000); await sleep(200); c = await card(); ok('no Elinor: the sentence and your own things still show', c.includes('at the slipway in May') && c.includes('The keel'), c); await shot('no-elinor-light'); await run('window.fetch=window.__f;exClose();1');
  // a phone's shape, dark; a word held
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, s); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }, s); await run(`setTheme('dark');1`);
  await run(`openSrc('file:'+TXT);1`); await sleep(1200); const at = await spot('.viewer.v-text pre', 'treasurer');
  await run(`(()=>{document.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',bubbles:true}));const n=document.querySelector('.viewer.v-text pre').firstChild,i=n.nodeValue.indexOf('treasurer'),r=document.createRange();r.setStart(n,i);r.setEnd(n,i+9);const s=getSelection();s.removeAllRanges();s.addRange(r);return 1})()`);
  ok('phone: a held word offers About', await until(`!!document.getElementById('wa-about') && !document.getElementById('wa-about').hidden`, 20000)); await shot('phone-held'); await run(`document.getElementById('wa-about').click();1`); ok('phone: and opens the card', await until(`PR&&PR.state==='ready'&&!document.getElementById('ex-panel').hidden`, 60000) && !!at); await sleep(600); await shot('phone-dark');
  ok('nothing broke on the page', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
} catch (e) { ok('the run finished', false, e.stack); }
console.table(times); if (process.env.SAID) fs.writeFileSync(process.env.SAID, JSON.stringify(seen, null, 1));
if (b) await b.close().catch(() => {}); server.kill(); await new Promise((r) => { server.on('exit', r); setTimeout(r, 5000); }); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
done();
