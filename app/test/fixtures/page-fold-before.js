// The page's fold(), copied VERBATIM from app/index.html at f5f8bdb, before the by-id indexes (10 Dec 2026), MINUS one removed op (the script-link setter, gone Dec 2026 in the removal of outside-provider integrations).
// It is the oracle: test/page-fold.test.mjs runs it and the page's fold over the same random logs and fails on any difference.
function fold(upto){
 const L=LOG.slice(0,upto==null?LOG.length:upto);
 const dead=new Set();   // newest first, so withdrawing a withdrawal brings the thing back
 for(const e of L)if(e.op==='tomb+'&&e.body)dead.add(e.body.of);   // deleted for good: no retraction brings it back
 for(let i=L.length-1;i>=0;i--)if(L[i].op==='retract'&&!dead.has(L[i].id))dead.add(L[i].body.of);
  const S={filen:'',forms:[],ws:[],tb:[],files:[],docs:[],media:[],relay:null,projects:[],feeds:[],chats:[],reads:{},maps:{},mapLog:[]};
 for(const e of L){if(e.op==='retract'||(dead.has(e.id)&&e.op!=='blk+'))continue;const b=e.body;
  const tb=()=>S.tb.find(x=>x.id===b.tb);
  switch(e.op){
    case 'space=':S.name=String(b.name||'');break;
    case 'ice=':if(!String(e.writer).startsWith('guest.'))S.relay=b.urls&&b.urls.length?{urls:b.urls,username:String(b.username||''),credential:String(b.credential||'')}:null;break;   // only the founder sets it
    case 'media+':S.media.push({...b,eid:e.id});break;
    case 'ws=':{const x=S.ws.find(w=>w.id===b.id);if(x&&b.name)x.name=String(b.name);break;}
    case 'tb=':{const x=S.tb.find(t=>t.id===b.id);if(x&&b.name)x.name=String(b.name);break;}
    case 'ws+':S.ws.push({id:b.id,name:b.name,eid:e.id});break;
    case 'feed+':if(entText(b.url).startsWith('https://')&&!S.feeds.some(x=>x.id===b.id))S.feeds.push({id:b.id,url:entText(b.url),title:entText(b.title),eid:e.id});break;
    case 'feed=':{const i=S.feeds.findIndex(x=>x.id===b.id);if(i>=0){if(b.off)S.feeds.splice(i,1);else if(b.title)S.feeds[i]={...S.feeds[i],title:entText(b.title)};}break;}
    case 'chat+':case 'chatmsg+':case 'chat=':Chat.foldEntry(S,e);break;
    case 'project+':S.projects.push({id:b.id,name:b.name,eid:e.id});break;
   case 'tb+':S.tb.push({id:b.id,ws:b.ws,name:b.name,std:b.std,f:[],r:[],eid:e.id});break;
   case 'fld+':{const t=tb();if(t)t.f.push({id:b.id,n:b.n,t:b.t,m:b.m,to:b.to,x:b.x});break;}
   case 'fld=':{const t=tb();const f=t&&t.f.find(x=>x.id===b.id);if(f)Object.assign(f,b.set);break;}
   // a form's answer collected by two devices at once is one row
   case 'row+':{const t=tb();if(t&&!(String(b.id).startsWith('rsub_')&&t.r.some(r=>r.id===b.id)))t.r.push({id:b.id,v:{...b.v},eid:e.id});break;}
   case 'filen=':S.filen=String(b.json||'');break;
   case 'form+':S.forms.push({id:b.id,tb:b.tb,json:String(b.json||''),eid:e.id});break;
   case 'form=':{const x=S.forms.find(f=>f.id===b.id);if(x)x.json=String(b.json||'');break;}
   case 'rows+':{const t=tb();if(t)for(const r of b.rows)t.r.push({id:r.id,v:{...r.v},src:b.src,eid:e.id});break;}
   case 'cell=':{const t=tb();const r=t&&t.r.find(x=>x.id===b.rid);if(r)r.v[b.fid]=b.v;break;}
   case 'file+':S.files.push({...b,eid:e.id,seq:e.seq});break;
    case 'blkm=':{const d=S.docs.find(x=>x.id===b.doc);if(d){const i=d.blocks.findIndex(x=>x.id===b.id);if(i>=0){const [m]=d.blocks.splice(i,1);const j=b.after?d.blocks.findIndex(x=>x.id===b.after):-1;if(b.after&&j<0)d.blocks.push(m);else d.blocks.splice(j+1,0,m);}}break;}
    case 'shs=':{const d=S.docs.find(x=>x.id===b.doc);if(d){d.sheet=d.sheet||{tabs:{},cells:{}};for(const t of b.tabs||[])if(/^[\w-]{1,80}$/.test(t.id))d.sheet.tabs[t.id]={...(d.sheet.tabs[t.id]||{}),...t};if(Array.isArray(b.resources))d.sheet.resources=b.resources;}break;}   // regex-ok: id format
    case 'shc=':{const d=S.docs.find(x=>x.id===b.doc);if(d){d.sheet=d.sheet||{tabs:{},cells:{}};for(const [sid,r,c,v] of b.cells||[])if(/^[\w-]{1,80}$/.test(sid))d.sheet.cells[sid+'|'+(+r)+'|'+(+c)]=v;}break;}   // regex-ok: id format
    case 'doc+':S.docs.push({id:b.id,ws:b.ws,title:b.title,kind:b.kind||'doc',projectId:b.projectId||null,blocks:[],voice:[],cmts:[],shares:[],eid:e.id,seq:e.seq,ts:e.ts});break;
    case 'doc=':{const d=S.docs.find(x=>x.id===b.id);if(d){if(b.title!=null)d.title=b.title;if(b.font)d.font=b.font;if('projectId' in b)d.projectId=b.projectId;for(const k of ['color','pinned','archived','labels'])if(k in b)d[k]=b[k];}break;}
   case 'cmt+':{const d=S.docs.find(x=>x.id===b.doc);if(d)d.cmts.push({...b,seq:e.seq});break;}
   case 'cmt=':{const d=S.docs.find(x=>x.id===b.doc);const c=d&&d.cmts.find(x=>x.id===b.id);if(c)c.resolved=b.resolved;break;}
   case 'share+':{const d=S.docs.find(x=>x.id===b.doc);if(d)d.shares.push({who:b.who,role:b.role});break;}
   case 'blk+':{const d=S.docs.find(x=>x.id===b.doc);if(d){const nb={id:b.id,bn:b.bn||null,t:b.t||'p',x:b.x||'',h:b.h||null,done:false,eid:e.id,dead:dead.has(e.id)};const i=b.after?d.blocks.findIndex(x=>x.id===b.after):-1;if(b.after&&i<0)d.blocks.push(nb);else d.blocks.splice(i+1,0,nb);}break;}
   case 'blk=':{const d=S.docs.find(x=>x.id===b.doc);const k=d&&d.blocks.find(x=>x.id===b.id);if(k){if('bn' in b)k.bn=b.bn;else if(b.x!=null||b.t)k.bn=null;if(b.x!=null)k.x=b.x;if('h' in b)k.h=b.h;if(b.t)k.t=b.t;if(b.done!=null)k.done=b.done;}break;}
   case 'voice+':{const d=S.docs.find(x=>x.id===b.doc);if(d)d.voice.push({hash:b.hash,secs:b.secs,mime:b.mime});break;}
   case 'voice-t=':{const d=S.docs.find(x=>x.id===b.doc),v=d&&d.voice.find(x=>x.hash===b.hash);if(v){v.words=b.words;v.tmodel=b.model;v.text=b.text||'';v.edited=!!b.edited;v.tlang=b.lang||'';v.twave=!!b.waveform;}break;}
   case 'read':(S.reads[b.hash]=S.reads[b.hash]||[]).push({...b,eid:e.id,seq:e.seq});break;
   case 'map':{(S.maps[b.src]=S.maps[b.src]||{})[b.col]={...b,n:e.seq,eid:e.id};S.mapLog.push({...b,n:e.seq,ts:e.ts});break;}
  }}
 S.docs.forEach(d=>{d.blocks=d.blocks.filter(x=>!x.dead);});
 S.tb=S.tb.filter(t=>S.ws.some(w=>w.id===t.ws));   // a database that is gone takes its tables out of view
 if(window.Chat&&Chat.forget)S.chats=Chat.forget(S.chats,Chat.goneAddrs(LOG));   // a reply stops showing words of anything since deleted for good
 return S;}
