// browser-host-android.mjs: the browser's host inside the Android app. Every tab is a web view of the phone's own (android/src/app/foldbase/Browse.java), laid over
// the place the Browser leaves for it, so pages run their scripts, sign-ins last and files download. A site sees this phone: nothing goes through a relay.
// `shell` is window.EODB_SHELL.browser (android/web/config.js): send(message), listen(f) -> stop. The page a tab shows is given nothing of the app.

/** Google turns away sign-ins made in an app's web view. It is said, and not got round: the button beside the address opens the page in the phone's browser */
const refused = (url) => { try { return new URL(url).hostname === 'accounts.google.com'; } catch { return false; } };
export const GOOGLE = 'Google may refuse sign-in here. Use \u2197.';

export function androidHost({ shell, view = globalThis, every = 250 }) {
  const listeners = new Set();
  let hole = null, box = null, wanted = false, told = '', timer = null;
  const emit = (ev) => listeners.forEach((f) => f(ev));
  const stop = shell.listen((ev) => {
    if (ev.t === 'tab' && ev.patch) {
      const patch = { ...ev.patch };
      if (typeof patch.url === 'string') Object.assign(patch, { way: 'device', say: refused(patch.url) ? GOOGLE : null });
      return emit({ t: 'tab', id: ev.id, patch });
    }
    emit(ev);
  });
  /** is something of the app's drawn over the place the page has? A web view is above everything the app draws, so it has to step aside */
  const covered = (r) => {
    const doc = hole?.ownerDocument;
    if (!doc?.elementFromPoint) return false;
    return [[0.5, 0.5], [0.1, 0.05], [0.9, 0.05], [0.1, 0.95], [0.9, 0.95]].some(([a, b]) => { const at = doc.elementFromPoint(r.x + r.width * a, r.y + r.height * b); return at && at !== hole && !hole.contains(at); });
  };
  const place = () => {
    if (!box) return;
    const r = hole?.getBoundingClientRect ? hole.getBoundingClientRect() : box;
    const at = { c: 'bounds', x: r.x, y: r.y, w: r.width, h: r.height, dpr: view.devicePixelRatio || 1, visible: wanted && r.width > 0 && r.height > 0 && !covered(r) };
    const text = JSON.stringify(at);
    if (text !== told) { told = text; shell.send(at); }
  };

  return {
    features: ['tabs', 'bookmarks', 'send', 'find', 'downloads', 'clear', 'cookies'],
    surface: true,
    wantsCookies: true,
    note: 'Sites see this device.',
    about: ['Pages are the phone\u2019s own web view. Sites see this device and its address. Nothing goes through a relay.', 'Sign-ins are cookies, kept on this device. Clear them under Browsing data.', 'Google and some others refuse sign-in inside an app. Passkeys do not work here. Open those in your phone\u2019s browser (\u2197).', 'Camera, microphone and location are refused.'],
    mount(el) { hole = el; if (every) timer = setInterval(place, every); },
    bounds(r) { box = r; wanted = r.visible !== false; place(); },
    open({ id, url }) { shell.send({ c: 'open', id, url: url || '' }); },
    close(id) { shell.send({ c: 'close', id }); },
    show(id) { shell.send({ c: 'show', id: id ?? null }); },
    navigate(id, url) { shell.send({ c: 'nav', id, url }); },
    action(id, what) { shell.send({ c: 'act', id, what }); },
    find(id, text, { forward = true, next = false } = {}) { shell.send({ c: 'find', id, text, forward, next }); },
    findStop(id) { shell.send({ c: 'findStop', id }); },
    configure({ keep = true, thirdPartyCookies = 'block' }) { shell.send({ c: 'configure', keep, thirdPartyCookies: thirdPartyCookies === 'allow' }); },
    async clear() { shell.send({ c: 'clear' }); },
    download(item, what) { shell.send({ c: 'download', item, what }); },
    external(id) { shell.send({ c: 'external', id }); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() { if (timer) clearInterval(timer); timer = null; stop?.(); shell.send({ c: 'closeAll' }); },
  };
}
