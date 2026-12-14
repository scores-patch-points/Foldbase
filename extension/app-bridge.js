// app-bridge.js: runs only on the addresses Foldbase is served from (frames.js). It tells the worker that this tab is showing Foldbase, and, once
// the worker has made ready for it, tells the page that the extension is here.
(() => {
  const hello = () => chrome.runtime.sendMessage({ t: 'foldbase:hello' }).then((r) => {
    if (!r?.ok) return;
    document.documentElement.dataset.foldbaseExtension = r.version;
    window.dispatchEvent(new CustomEvent('foldbase-extension'));
  }).catch(() => {});
  hello();
  window.addEventListener('pageshow', (e) => { if (e.persisted) hello(); });   // back to this page from the browser's own memory of it
})();
