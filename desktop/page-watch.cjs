'use strict';
// page-watch.cjs: looks at what one page is doing, for the Browser's "What this page is doing" (app/page-doing.mjs puts it into words). It speaks Chromium's debugger protocol to the tab, and only
// while that panel is open on it: attached when it opens, let go when it closes, so ordinary browsing never has it. What scripts are asked about is looked up at the moment of looking
// and the script debugger is switched off again at once.
//
// WHAT IT TAKES: names, addresses and counts. Which events are listened for and by which script; the names of what is stored; which script asked for which host; that a fingerprinting call was made,
// and by which script. Never a key pressed, a value stored, a page's text or a request's body, and nothing is written down or sent anywhere: it is handed to the panel and forgotten.
//
// Fingerprinting can only be seen as it happens, so a small script (PROBE) goes into pages that start to load while the panel is open: it wraps the handful of calls that are used for it and says
// which was made and from where. It answers through a function with a random name that it takes away before the page's own scripts run.

const PROBE = (door) => `(() => {
  const say = window[${JSON.stringify(door)}]; delete window[${JSON.stringify(door)}]; if (typeof say !== 'function') return;
  const told = new Set(), J = JSON.stringify, apply = Reflect.apply;
  const from = () => { const m = /(?:\\(|at )(https?:[^\\s()]+?):\\d+:\\d+/.exec(new Error().stack || ''); return m ? m[1] : location.href; };
  const tell = (kind, script) => { const k = kind + ' ' + script; if (told.has(k) || told.size > 200) return; told.add(k); try { say(J({ kind, script })); } catch {} };
  const wrap = (proto, name, before) => { try { const d = Object.getOwnPropertyDescriptor(proto, name), key = d.get ? 'get' : 'value', real = d[key]; d[key] = new Proxy(real, { apply(f, self, args) { try { before(self, args); } catch {} return apply(f, self, args); } }); Object.defineProperty(proto, name, d); } catch {} };
  const drawn = new WeakMap(), fonts = new Map(), facts = new Map(), sounds = new WeakSet();
  const text = (ctx, [t]) => { const s = drawn.get(ctx.canvas) || new Set(); for (const ch of String(t).slice(0, 200)) s.add(ch); drawn.set(ctx.canvas, s); };
  const read = (canvas, w, h) => { if (w >= 16 && h >= 16 && (drawn.get(canvas) || { size: 0 }).size >= 10) tell('canvas', from()); };
  if (window.CanvasRenderingContext2D) {
    const P = CanvasRenderingContext2D.prototype; wrap(P, 'fillText', text); wrap(P, 'strokeText', text);
    wrap(P, 'getImageData', (c, a) => read(c.canvas, a[2], a[3])); wrap(HTMLCanvasElement.prototype, 'toDataURL', (c) => read(c, c.width, c.height)); wrap(HTMLCanvasElement.prototype, 'toBlob', (c) => read(c, c.width, c.height));
    wrap(P, 'measureText', (c) => { const s = from(), set = fonts.get(s) || new Set(); set.add(c.font); fonts.set(s, set); if (set.size >= 50) tell('font', s); });
  }
  if (window.OfflineAudioContext) { for (const n of ['createOscillator', 'createDynamicsCompressor']) wrap(BaseAudioContext.prototype, n, (c) => { sounds.add(c); }); wrap(OfflineAudioContext.prototype, 'startRendering', (c) => { if (sounds.has(c)) tell('audio', from()); }); }
  for (const G of ['WebGLRenderingContext', 'WebGL2RenderingContext']) if (window[G]) wrap(window[G].prototype, 'getParameter', (_c, [p]) => { if (p === 37445 || p === 37446) tell('graphics', from()); });
  const fact = (n) => () => { const s = from(), set = facts.get(s) || new Set(); set.add(n); facts.set(s, set); if (set.size >= 5) tell('hardware', s); };
  for (const n of ['hardwareConcurrency', 'deviceMemory', 'platform', 'plugins', 'languages', 'maxTouchPoints']) wrap(Navigator.prototype, n, fact(n));
  for (const n of ['colorDepth', 'availWidth', 'availHeight']) wrap(Screen.prototype, n, fact('screen'));
})()`;
/** the names of what a frame has stored; run beside the page, not in it, so the page's own scripts cannot change the answer */
const STORED = `(async () => {
  const soon = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 1500, []))]).catch(() => []), names = (get) => { try { return Object.keys(get()).slice(0, 200); } catch { return []; } };
  return [['Local storage', names(() => localStorage)], ['Session storage', names(() => sessionStorage)],
    ['Databases', await soon((async () => (await indexedDB.databases()).map((d) => d.name))())], ['Caches', await soon((async () => caches.keys())())],
    ['Service workers', await soon((async () => (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope))())]].map(([kind, names]) => ({ kind, names: [...names].map(String) }));
})()`;
const KIND = new Set(['canvas', 'audio', 'font', 'graphics', 'hardware']);
const MOST = 400;   // typed gap: how many different elements are asked for their names on one page

function createWatch(contents, door = `_${require('node:crypto').randomBytes(12).toString('hex')}`) {
  const dbg = contents.debugger, sessions = new Map();   // '' is the page itself; the others are frames of other sites, which Chromium keeps in processes of their own
  let on = false, mainFrame = '', fromStart = false, by = new Map(), prints = new Map();
  const send = (method, params = {}, id = '') => dbg.sendCommand(method, params, id || undefined);
  const soft = (...a) => send(...a).catch(() => null);
  const forget = () => { on = false; sessions.clear(); by = new Map(); prints = new Map(); fromStart = false; };
  const hostIn = (url) => { try { return new URL(url).host; } catch { return ''; } };

  async function enter(id) {
    sessions.set(id, { contexts: new Map(), scripts: new Map() });
    await soft('Page.enable', {}, id);
    await soft('Runtime.addBinding', { name: door }, id);
    await soft('Page.addScriptToEvaluateOnNewDocument', { source: PROBE(door) }, id);
    await soft('Runtime.enable', {}, id);
    await soft('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }, id);   // no bodies are held
    await soft('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, id);
  }
  const HEARD = {
    'Target.attachedToTarget': async ({ sessionId, targetInfo }) => { try { if (targetInfo.type === 'iframe') await enter(sessionId); } finally { await soft('Runtime.runIfWaitingForDebugger', {}, sessionId); if (targetInfo.type !== 'iframe') await soft('Target.detachFromTarget', { sessionId }); } },
    'Target.detachedFromTarget': ({ sessionId }) => { sessions.delete(sessionId); },
    'Runtime.executionContextCreated': ({ context }, id) => { const s = sessions.get(id); if (s && context.auxData && context.auxData.isDefault) s.contexts.set(context.id, { frame: context.auxData.frameId, origin: context.origin }); },
    'Runtime.executionContextDestroyed': ({ executionContextId }, id) => { sessions.get(id)?.contexts.delete(executionContextId); },
    'Runtime.executionContextsCleared': (_p, id) => { sessions.get(id)?.contexts.clear(); },
    'Runtime.bindingCalled': ({ name, payload }) => { if (name !== door || prints.size > 500) return; let p; try { p = JSON.parse(payload); } catch { return; } if (p && KIND.has(p.kind)) prints.set(`${p.kind} ${p.script}`, { kind: p.kind, script: String(p.script).slice(0, 500) }); },
    'Debugger.scriptParsed': ({ scriptId, url, stackTrace }, id) => { sessions.get(id)?.scripts.set(scriptId, url || (stackTrace && stackTrace.callFrames[0] && stackTrace.callFrames[0].url) || ''); },
    'Network.requestWillBeSent': ({ request, initiator, type, frameId, redirectResponse }, id) => {
      if (type === 'Document' && !id && frameId === mainFrame && !redirectResponse) { by = new Map(); prints = new Map(); fromStart = true; }   // a new page: what was seen belongs to the one before
      let stack = initiator.stack, asked = ''; while (stack && !asked) { asked = (stack.callFrames.find((f) => f.url) || {}).url || ''; stack = stack.parent; }
      const host = hostIn(request.url), who = asked || initiator.url || ''; if (!host || !who) return;
      if (!by.has(host)) by.set(host, new Set()); if (by.get(host).size < 20) by.get(host).add(who);
    },
  };
  const heard = (_event, method, params, id) => { const f = HEARD[method]; if (f && on) Promise.resolve(f(params, id || '')).catch(() => {}); };
  const gone = () => { stopHearing(); forget(); };   // Chromium let go of it: the developer tools were opened, or the page went
  const stopHearing = () => { dbg.off('message', heard); dbg.off('detach', gone); };

  /** the elements and windows of one session's frames, and who listens on them */
  async function listeners(id, out) {
    const s = sessions.get(id); if (!s) return;
    s.scripts.clear();
    await soft('Debugger.setSkipAllPauses', { skip: true }, id); await soft('Debugger.enable', { maxScriptsCacheSize: 0 }, id); await soft('Debugger.setSkipAllPauses', { skip: true }, id);   // a page's own `debugger` line must not stop it
    try {
      const tree = await soft('Page.getFrameTree', {}, id), depth = new Map(), urls = new Map();
      const walk = (t, d) => { depth.set(t.frame.id, d); urls.set(t.frame.id, t.frame.url); (t.childFrames || []).forEach((c) => walk(c, d + 1)); }; if (tree) walk(tree.frameTree, 0);
      const seen = new Set(), named = new Map();
      const nameOf = async (node) => {
        if (named.has(node)) return named.get(node); if (named.size >= MOST) return 'an element';
        const d = await soft('DOM.describeNode', { backendNodeId: node }, id), n = d && d.node; let name = 'an element';
        if (n) { const at = n.attributes || [], a = (k) => { const i = at.indexOf(k); return i >= 0 && i % 2 === 0 ? at[i + 1] : ''; }; name = n.nodeType === 9 ? 'the whole page' : `${n.localName || n.nodeName}${a('id') ? `#${a('id').slice(0, 40)}` : a('name') ? `[${a('name').slice(0, 40)}]` : ''}`; }
        named.set(node, name); return name;
      };
      // the innermost frames first: what is found in one is its own, and is not counted again for the page around it
      for (const [ctx, { frame }] of [...s.contexts].sort((x, y) => (depth.get(y[1].frame) || 0) - (depth.get(x[1].frame) || 0))) for (const what of ['window', 'document']) {
        const at = await soft('Runtime.evaluate', { expression: what, contextId: ctx, objectGroup: 'foldbase-look', silent: true }, id), objectId = at && at.result && at.result.objectId; if (!objectId) continue;
        const r = await soft('DOMDebugger.getEventListeners', what === 'window' ? { objectId } : { objectId, depth: -1, pierce: true }, id);
        for (const l of (r && r.listeners) || []) {
          const key = [what === 'window' ? `w${ctx}` : l.backendNodeId, l.type, l.scriptId, l.lineNumber, l.columnNumber, l.useCapture].join(); if (seen.has(key)) continue; seen.add(key);
          const row = { type: l.type, on: what === 'window' ? 'the whole window' : await nameOf(l.backendNodeId), script: s.scripts.get(l.scriptId) || '', line: l.lineNumber + 1, frame: urls.get(frame) || '', top: !id && frame === mainFrame };
          const k = JSON.stringify(row), had = out.get(k); if (had) had.n++; else out.set(k, { ...row, n: 1 });
        }
      }
    } finally { await soft('Runtime.releaseObjectGroup', { objectGroup: 'foldbase-look' }, id); await soft('Debugger.disable', {}, id); s.scripts.clear(); }
  }
  async function stored(id, out) {
    const tree = await soft('Page.getFrameTree', {}, id); if (!tree) return;
    const frames = []; const walk = (t) => { frames.push(t.frame); (t.childFrames || []).forEach(walk); }; walk(tree.frameTree);
    for (const f of frames.slice(0, 40)) {
      const origin = f.securityOrigin; if (!origin || origin === 'null' || !origin.startsWith('http') || out.has(origin)) continue; out.set(origin, []);
      const w = await soft('Page.createIsolatedWorld', { frameId: f.id, worldName: 'foldbase-look' }, id); if (!w) continue;
      const r = await soft('Runtime.evaluate', { expression: STORED, contextId: w.executionContextId, awaitPromise: true, returnByValue: true, silent: true }, id);
      out.set(origin, (r && r.result && Array.isArray(r.result.value) ? r.result.value : []).map((x) => ({ origin, kind: x.kind, names: x.names })));
    }
  }

  return {
    get on() { return on; },
    /** attach. False when it cannot: something else (the developer tools) has the page. */
    async start() {
      if (on) return true;
      try { dbg.attach('1.3'); } catch { return false; }
      on = true; dbg.on('message', heard); dbg.on('detach', gone);
      const tree = await soft('Page.getFrameTree'); mainFrame = tree ? tree.frameTree.frame.id : '';
      await enter(''); return on;
    },
    /** what the page is doing now, or null when it cannot be looked at */
    async look() {
      if (!on) return null;
      const heardBy = new Map(), kept = new Map();
      for (const id of [...sessions.keys()]) { await listeners(id, heardBy); await stored(id, kept); }
      if (!on) return null;
      return { fromStart, listeners: [...heardBy.values()], stored: [...kept.values()].flat(), by: Object.fromEntries([...by].map(([h, set]) => [h, [...set]])), prints: [...prints.values()] };
    },
    stop() { if (!on) return; stopHearing(); forget(); try { dbg.detach(); } catch { /* it was let go already */ } },
  };
}

module.exports = { createWatch, PROBE, STORED };
