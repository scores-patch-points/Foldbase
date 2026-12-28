// popup.js: the script of popup.html. Kept in a file because an extension page may not run a script written into it.
const s=document.getElementById('s');
chrome.runtime.sendMessage({t:'status'}).then(r=>{
 if(r&&r.ok){s.innerHTML='role <b>'+r.role+'</b><span class="chip">'+r.device+'</span><br>'+r.peers.length+' device(s) · '+r.entries+' entries'+(r.routesUp!=null?' · '+r.routesUp+' route(s) up':'');
 }else{s.textContent='not booted yet';}
}).catch(()=>s.textContent='cannot reach the background worker');
// loaded by hand, it cannot replace itself: the newest is one press away
chrome.runtime.sendMessage({t:'newer'}).then(n=>{const b=document.getElementById('newer');b.hidden=!n;b.onclick=()=>chrome.tabs.create({url:n.download});}).catch(()=>{});
document.getElementById('open').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('sidepanel.html')});
document.getElementById('panel').onclick=async()=>{
 if(chrome.sidebarAction){await chrome.sidebarAction.open();window.close();return;}   // Firefox: asked first, while this is still the person's own click
 if(!chrome.sidePanel){await chrome.tabs.create({url:chrome.runtime.getURL('sidepanel.html')});window.close();return;}   // a Chromium browser without a side panel
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(tab)await chrome.sidePanel.open({windowId:tab.windowId});window.close();};
// some browsers (Firefox) let the person withhold "every website", without which sites cannot be shown inside Foldbase: offer it again
const all={origins:['<all_urls>']},allow=document.getElementById('allow');
chrome.permissions?.contains(all).then(has=>{allow.hidden=has;});
allow.onclick=()=>chrome.permissions.request(all).then(has=>{allow.hidden=has;});
// what the side panel's "read this page" did: captured only when asked, from the page you are on (activeTab, no always-on content script)
document.getElementById('read').onclick=async()=>{
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 const r=tab&&await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{try{const text=(document.body&&document.body.innerText||'').replace(/\s+/g,' ').trim();return {ok:true,page:{title:document.title||'',url:location.href,text:text.slice(0,20000)}};}catch(e){return {ok:false,error:String(e)};}}}).then((a)=>a&&a[0]&&a[0].result).catch(()=>null);
 document.getElementById('pg').textContent=r&&r.ok?(''+r.page.title+'\n'+r.page.url+'\n\n'+r.page.text):'(this page cannot be read)';
};
