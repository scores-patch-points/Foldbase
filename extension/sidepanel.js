// sidepanel.js: the script of sidepanel.html. Kept in a file because an extension page may not run a script written into it.
const st=document.getElementById('st');
chrome.runtime.sendMessage({t:'status'}).then(r=>{ if(r&&r.ok)st.textContent=r.role+' · '+r.device+' · '+r.peers.length+' device(s) · '+r.entries+' entries'; else st.textContent='not booted'; });
document.getElementById('cap').onclick=async()=>{
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 const r=await chrome.tabs.sendMessage(tab.id,{t:'page'}).catch(()=>null);
 document.getElementById('pg').textContent=r&&r.ok?(''+r.page.title+'\n'+r.page.url+'\n\n'+r.page.text):'(this page cannot be read)';
};
