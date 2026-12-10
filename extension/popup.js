// popup.js: the script of popup.html. Kept in a file because an extension page may not run a script written into it.
const s=document.getElementById('s');
chrome.runtime.sendMessage({t:'status'}).then(r=>{
 if(r&&r.ok){s.innerHTML='role <b>'+r.role+'</b><span class="chip">'+r.device+'</span><br>'+r.peers.length+' device(s) · '+r.entries+' entries'+(r.routesUp!=null?' · '+r.routesUp+' route(s) up':'');
 }else{s.textContent='not booted yet';}
}).catch(()=>s.textContent='cannot reach the background worker');
document.getElementById('open').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('sidepanel.html')});
document.getElementById('panel').onclick=async()=>{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(tab)await chrome.sidePanel.open({windowId:tab.windowId});window.close();};
// what the side panel's "read this page" did: captured only when asked, from the page you are on
document.getElementById('read').onclick=async()=>{
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 const r=await chrome.tabs.sendMessage(tab.id,{t:'page'}).catch(()=>null);
 document.getElementById('pg').textContent=r&&r.ok?(''+r.page.title+'\n'+r.page.url+'\n\n'+r.page.text):'(this page cannot be read)';
};
