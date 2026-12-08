// popup.js: the script of popup.html. Kept in a file because an extension page may not run a script written into it.
const s=document.getElementById('s');
chrome.runtime.sendMessage({t:'status'}).then(r=>{
 if(r&&r.ok){s.innerHTML='role <b>'+r.role+'</b><span class="chip">'+r.device+'</span><br>'+r.peers.length+' device(s) · '+r.entries+' entries'+(r.routesUp!=null?' · '+r.routesUp+' route(s) up':'');
 }else{s.textContent='not booted yet';}
}).catch(()=>s.textContent='cannot reach the background worker');
document.getElementById('open').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('sidepanel.html')});
