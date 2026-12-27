// hyphae-place.js: the sealed drive Foldbase is running from, inside Files. The drive's own program (app/flux-capacitor.mjs) holds it; here its files are listed, opened, and their past looked at.
// `window.foldbaseDrive` is given by the desktop app only when Foldbase runs from a drive (desktop/preload.cjs). Elsewhere this shows nothing.
const HYP={dir:'',key:null,items:null,err:''};
const hypUrl=(what,q)=>window.foldbaseDrive.url+'api/'+what+(q?'?'+new URLSearchParams(q):'');
async function hypAsk(what,q){const r=await fetch(hypUrl(what,q)),v=await r.json();if(!r.ok)throw new Error(v.error);return v;}
async function hypAct(what,b){const r=await fetch(hypUrl(what),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}),v=await r.json();if(!r.ok)throw new Error(v.error);return v;}
const hypPath=(n)=>HYP.dir?HYP.dir+'/'+n:n;
const hypSize=(n)=>n>=1e9?(n/1e9).toFixed(1)+' GB':n>=1e6?(n/1e6).toFixed(1)+' MB':n>=1e3?(n/1e3).toFixed(0)+' KB':n+' bytes';
async function hypLoad(){const dir=HYP.dir;try{const l=await hypAsk('list',{when:'now',dir});if(dir!==HYP.dir)return;HYP.items=l.items.filter((x)=>!x.name.startsWith('.'));HYP.err='';}catch(e){HYP.err=e.message;HYP.items=[];}render();}
function hypGo(d){HYP.dir=d;HYP.items=null;render();}
function hypFilesHtml(){
 if(!window.foldbaseDrive)return '';
 if(HYP.items===null&&HYP.key!==HYP.dir){HYP.key=HYP.dir;hypLoad();}
 const up=HYP.dir?'<button class="srow" data-hyp="up">'+ic('arrow-left')+'<span>Back</span></button>':'';
 const rows=(HYP.items||[]).map((x,i)=>'<div class="srow hyprow"><button class="b g hypname" data-hyp="open" data-i="'+i+'">'+ic(x.t==='d'?'folder':'file')+'<span>'+esc(x.name)+'</span></button><span class="meta">'+(x.t==='d'?'':hypSize(x.size))+'</span><button class="b g" data-hyp="history" data-i="'+i+'">'+ic('clock-counter-clockwise')+'<span>History</span></button></div>').join('');
 return '<section class="hyp"><h2>'+esc(window.foldbaseDrive.name)+(HYP.dir?' / '+esc(HYP.dir):'')+'</h2>'+(HYP.err?'<p class="meta">'+esc(HYP.err)+'</p>':'')+up+(HYP.items===null?'<p class="meta">Reading the drive…</p>':rows||'<p class="meta">Nothing here.</p>')+'<button class="b g" data-hyp="lines">'+ic('git-branch')+'<span>Timelines</span></button></section>';}
async function hypHistory(name){const file=hypPath(name);try{const v=(await hypAsk('versions',{file})).versions;
  openSheet('<div class="fh"><h2>'+esc(name)+'</h2><button class="b g u-push" onclick="closeM()">'+ic('x')+'</button></div>'+v.map((x,i)=>'<div class="srow"><span>'+esc(x.when?new Date(x.when).toLocaleString():'before times were kept')+'</span><span class="meta">'+(x.there?hypSize(x.size):'deleted')+'</span>'+(x.there&&x.whole&&i?'<button class="b g" data-hyp="back" data-f="'+esc(file)+'" data-t="'+x.when+'"><span>Put back</span></button>':'')+'</div>').join(''));
  document.getElementById('modal').classList.add('on');}catch(e){toast(e.message);}}
if(typeof document!=='undefined')document.addEventListener('click',async(ev)=>{const b=ev.target.closest&&ev.target.closest('[data-hyp]');if(!b)return;const w=b.dataset.hyp,x=(HYP.items||[])[+b.dataset.i];
 try{if(w==='up'){const c=HYP.dir.split('/');c.pop();hypGo(c.join('/'));}else if(w==='open'){if(x.t==='d')hypGo(hypPath(x.name));else await hypAct('open',{file:hypPath(x.name)});}
  else if(w==='history')await hypHistory(x.name);else if(w==='lines')window.open(window.foldbaseDrive.url+'#flux');
  else if(w==='back'){if(!confirm('Put this file back as it was then?'))return;await hypAct('back',{file:b.dataset.f,when:+b.dataset.t});closeM();HYP.items=null;HYP.key=null;render();}}catch(e){toast(e.message);}});
