// content.js — kept for older installed builds; the page is now read on demand through activeTab + scripting.executeScript in popup.js.
// It answers only this extension and only when asked: nothing here is sent anywhere automatically.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender && sender.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) return;
  if (msg && msg.t === 'page') {
    try {
      const text = (document.body && document.body.innerText || '').replace(/\s+/g, ' ').trim();
      sendResponse({ ok: true, page: { title: document.title || '', url: location.href, text: text.slice(0, 20000) } });
    } catch (e) { sendResponse({ ok: false, error: String(e) }); }
  }
});
