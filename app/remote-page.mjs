// remote-page.mjs: the host end of driving — turns validated actions into DOM calls. document/window are injected
// (the real ones in the browser, mocks in tests), so this module proves which DOM APIs it touches without needing a page.
// Dead simple on purpose: click what is under the tap, scroll the viewport, type into the focused field, Backspace/Enter do
// the obvious thing. Anything fancier (selectors, gestures) is a new action kind, not a special case here.
export function domPage(document, window) {
  const GenEvt = (window && window.Event) || function (t, o) { this.type = t; this.bubbles = !!(o && o.bubbles); };
  const KeyEvt = (window && window.KeyboardEvent) || GenEvt;
  return {
    async tap(x, y) {
      const el = document.elementFromPoint(x, y);
      if (!el) throw new Error('no-element');
      if (typeof el.focus === 'function') try { el.focus(); } catch { /* focus is courtesy, click is the act */ }
      if (typeof el.click !== 'function') throw new Error('not-clickable');
      el.click();
      return true;
    },
    async scroll(dx, dy) { window.scrollBy(dx, dy); return true; },
    async type(text) {
      const el = document.activeElement;
      if (!el || !('value' in el)) throw new Error('no-field');
      el.value = String(el.value || '') + text;
      el.dispatchEvent(new GenEvt('input', { bubbles: true }));
      return true;
    },
    async key(k) {
      const el = document.activeElement || document.body;
      if (k === 'Backspace' && el && 'value' in el) {
        el.value = String(el.value || '').slice(0, -1);
        el.dispatchEvent(new GenEvt('input', { bubbles: true }));
        return true;
      }
      if (k === 'Enter' && el && el.tagName === 'BUTTON' && typeof el.click === 'function') { el.click(); return true; }
      if (el && typeof el.dispatchEvent === 'function') {
        el.dispatchEvent(new KeyEvt('keydown', { bubbles: true, key: k }));
        el.dispatchEvent(new KeyEvt('keyup', { bubbles: true, key: k }));
        return true;
      }
      throw new Error('no-target');
    },
  };
}
