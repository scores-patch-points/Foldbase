// hyphae-place.js: the sealed drive Foldbase is running from, inside Files. The drive's own program (app/flux-capacitor.mjs) holds it; here its files are listed, opened, and their past looked at.
// `foldbaseHost.sealed` is given by the desktop app only when Foldbase runs from a drive (desktop/preload.cjs). Elsewhere this shows nothing.
const hypDrive=()=>window.foldbaseHost&&window.foldbaseHost.sealed;
const HYP={dir:'',key:null,items:null,err:'',view:null,text:null,folded:null};
/** what a file is shown with, by its name. null: look at its first bytes */
const hypKind=(n)=>{const e=n.slice(n.lastIndexOf('.')+1).toLowerCase();return ['png','jpg','jpeg','gif','webp','heic','svg','avif','bmp'].includes(e)?'image':['mp4','mov','m4v','webm'].includes(e)?'video':['mp3','wav','m4a','aac','flac','ogg'].includes(e)?'audio':e==='pdf'?'pdf':null;};
const HYP_TEXT=1e6;   // typed gap: the most of a text file that is shown
const hypFile=(f)=>hypDrive().url+'file?'+new URLSearchParams({file:f,when:'now'});
/** read a file's start: its text, or null when it is not text */
async function hypPeek(file){const r=await fetch(hypFile(file),{headers:{range:'bytes=0-'+(HYP_TEXT-1)}});if(r.status===416)return {text:'',more:false};if(!r.ok)throw new Error((await r.json()).error||r.statusText);const b=new Uint8Array(await r.arrayBuffer());if(b.includes(0))return null;const total=+(String(r.headers.get('content-range')||'').split('/')[1]||b.length);return {text:new TextDecoder().decode(b),more:total>b.length};}
const hypIsEdit=(n)=>n.toLowerCase().endsWith('.fold.json');
async function hypShow(name,size){const file=hypPath(name);HYP.view={name,file,size};HYP.text=null;HYP.folded=null;render();
 if(hypIsEdit(name)){try{const r=await hypAct('fold',{file});if(HYP.view&&HYP.view.file===file){HYP.folded={url:r.url,kind:r.kind};render();}}catch(e){HYP.folded={err:e.message};render();}return;}
 if(hypKind(name))return;
 try{const t=await hypPeek(file);if(HYP.view&&HYP.view.file===file){HYP.text=t||{none:true};render();}}catch(e){HYP.text={none:true,err:e.message};render();}}
function hypViewHtml(){const v=HYP.view,k=hypKind(v.name),src=hypFile(v.file),T=HYP.text;
 const F=HYP.folded;
 const body=hypIsEdit(v.name)?(!F?'<p class="meta">Folding the edit…</p>':F.err?'<p class="meta">'+esc(F.err)+'</p>':F.kind==='sound'?'<audio controls src="'+esc(F.url)+'"></audio>':F.kind==='pages'?'<iframe class="hyppdf" title="'+esc(v.name)+'" src="'+esc(F.url)+'"></iframe>':F.kind==='words'||F.kind==='rows'?'<p><a class="b g" href="'+esc(F.url)+'" target="_blank" rel="noopener">'+(F.kind==='rows'?'Open the spreadsheet':'Open the Word document')+'</a></p>':'<video class="hypmedia" controls src="'+esc(F.url)+'"></video>'):k==='image'?'<img class="hypmedia" alt="" src="'+esc(src)+'">':k==='video'?'<video class="hypmedia" controls src="'+esc(src)+'"></video>':k==='audio'?'<audio controls src="'+esc(src)+'"></audio>':k==='pdf'?'<iframe class="hyppdf" title="'+esc(v.name)+'" src="'+esc(src)+'"></iframe>'
  :!T?'<p class="meta">Reading…</p>':T.none?'<p class="meta">'+esc(T.err||'Foldbase cannot show this kind of file yet. It can open in its own app.')+'</p>':'<pre class="hyptext">'+esc(T.text)+'</pre>'+(T.more?'<p class="meta">Only the start of it is shown.</p>':'');
 return '<section class="hyp"><div class="fh"><button class="b g" data-hyp="shut">'+ic('arrow-left')+'<span>Back</span></button><h2>'+esc(v.name)+'</h2><span class="meta">'+hypSize(v.size)+'</span><button class="b g u-push" data-hyp="outside"><span>Open in its app</span></button><button class="b g" data-hyp="vhistory">'+ic('clock-counter-clockwise')+'<span>History</span></button></div>'+body+'</section>';}
const hypUrl=(what,q)=>hypDrive().url+'api/'+what+(q?'?'+new URLSearchParams(q):'');
async function hypAsk(what,q){const r=await fetch(hypUrl(what,q)),v=await r.json();if(!r.ok)throw new Error(v.error);return v;}
async function hypAct(what,b){const r=await fetch(hypUrl(what),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}),v=await r.json();if(!r.ok)throw new Error(v.error);return v;}
const hypPath=(n)=>HYP.dir?HYP.dir+'/'+n:n;
const hypSize=(n)=>n>=1e9?(n/1e9).toFixed(1)+' GB':n>=1e6?(n/1e6).toFixed(1)+' MB':n>=1e3?(n/1e3).toFixed(0)+' KB':n+' bytes';
async function hypLoad(){const dir=HYP.dir;try{const l=await hypAsk('list',{when:'now',dir});if(dir!==HYP.dir)return;HYP.items=l.items.filter((x)=>!x.name.startsWith('.'));HYP.err='';}catch(e){HYP.err=e.message;HYP.items=[];}render();}
function hypGo(d){HYP.dir=d;HYP.items=null;HYP.view=null;render();}
function hypFilesHtml(){
 if(!hypDrive())return '';
 if(HYP.view)return hypViewHtml();
 if(HYP.items===null&&HYP.key!==HYP.dir){HYP.key=HYP.dir;hypLoad();}
 const up=HYP.dir?'<button class="srow" data-hyp="up">'+ic('arrow-left')+'<span>Back</span></button>':'';
 const rows=(HYP.items||[]).map((x,i)=>'<div class="srow hyprow"><button class="b g hypname" data-hyp="open" data-i="'+i+'">'+ic(x.t==='d'?'folder':'file')+'<span>'+esc(x.name)+'</span></button><span class="meta">'+(x.t==='d'?'':hypSize(x.size))+'</span><button class="b g" data-hyp="history" data-i="'+i+'">'+ic('clock-counter-clockwise')+'<span>History</span></button></div>').join('');
 return '<section class="hyp"><h2>'+esc(hypDrive().name)+(HYP.dir?' / '+esc(HYP.dir):'')+'</h2>'+(HYP.err?'<p class="meta">'+esc(HYP.err)+'</p>':'')+up+(HYP.items===null?'<p class="meta">Reading the drive…</p>':rows||'<p class="meta">Nothing here.</p>')+'<button class="b g" data-hyp="lines">'+ic('git-branch')+'<span>Timelines</span></button></section>';}
async function hypHistory(name){const file=hypPath(name);try{const v=(await hypAsk('versions',{file})).versions;
  openSheet('<div class="fh"><h2>'+esc(name)+'</h2><button class="b g u-push" onclick="closeM()">'+ic('x')+'</button></div>'+v.map((x,i)=>'<div class="srow"><span>'+esc(x.when?new Date(x.when).toLocaleString():'before times were kept')+'</span><span class="meta">'+(x.there?hypSize(x.size):'deleted')+'</span>'+(x.there&&x.whole&&i?'<button class="b g" data-hyp="back" data-f="'+esc(file)+'" data-t="'+x.when+'"><span>Put back</span></button>':'')+'</div>').join(''));
  document.getElementById('modal').classList.add('on');}catch(e){toast(e.message);}}
if(typeof document!=='undefined')document.addEventListener('click',async(ev)=>{const b=ev.target.closest&&ev.target.closest('[data-hyp]');if(!b)return;const w=b.dataset.hyp,x=(HYP.items||[])[+b.dataset.i];
 try{if(w==='up'){const c=HYP.dir.split('/');c.pop();hypGo(c.join('/'));}else if(w==='open'){if(x.t==='d')hypGo(hypPath(x.name));else await hypShow(x.name,x.size);}
  else if(w==='shut'){HYP.view=null;render();}else if(w==='outside')await hypAct('open',{file:HYP.view.file});else if(w==='vhistory')await hypHistory(HYP.view.name);
  else if(w==='history')await hypHistory(x.name);else if(w==='lines')window.open(hypDrive().url+'#flux');
  else if(w==='back'){if(!confirm('Put this file back as it was then?'))return;await hypAct('back',{file:b.dataset.f,when:+b.dataset.t});closeM();HYP.items=null;HYP.key=null;render();}}catch(e){toast(e.message);}});
