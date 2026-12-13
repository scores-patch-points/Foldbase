// remote-capture.mjs: every way to get pixels, with fallback. A capture source is async () => Uint8Array (JPEG bytes).
// Real platform calls live in tiny injected shims (a browser page wires getDisplayMedia+video+canvas; the desktop app wires
// desktopCapturer); this module only chooses, calls, and switches — so all of it runs in Node with mock sources.
// Order is quality: the desktop app needs no gesture and sees everything; the browser needs one click and sees its tab.
export function browserSource(platform) {
  // platform: { getDisplayMedia(opts)->stream, attachVideo(stream)->video, grabFrame(video)->Uint8Array }
  return async () => {
    const stream = await platform.getDisplayMedia({ video: true, audio: false });
    try {
      const video = await platform.attachVideo(stream);
      const bytes = await platform.grabFrame(video);
      if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('no pixels');
      return bytes;
    } finally {
      try { for (const t of (stream.getTracks ? stream.getTracks() : [])) t.stop(); } catch { /* stopping must not fail a capture */ }
    }
  };
}

export function electronSource(platform) {
  // platform: { getSources()->[{id,...}], grabSource(source)->Uint8Array }
  return async () => {
    const sources = await platform.getSources();
    if (!sources || !sources.length) throw new Error('no screens');
    const bytes = await platform.grabSource(sources[0]);
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('no pixels');
    return bytes;
  };
}

/** try sources in order; first non-empty bytes win. Returns {ok:true,index,bytes} or {ok:false,why}. Never throws. */
export async function firstWorking(sources) {
  for (let i = 0; i < (sources || []).length; i++) {
    try { const bytes = await sources[i](); if (bytes instanceof Uint8Array && bytes.length) return { ok: true, index: i, bytes }; }
    catch { /* this way is down; try the next */ }
  }
  return { ok: false, why: 'no-capture' };
}

/** sticky capturer: keeps using the source that works, re-scans from the top when it fails. */
export function makeCapturer(sources, { onSwitch } = {}) {
  let at = 0;
  return {
    get index() { return at; },
    async capture() {
      const n = (sources || []).length;
      const order = n ? [at, ...[...Array(n).keys()].filter((i) => i !== at)] : [];
      for (const i of order) {
        try {
          const bytes = await sources[i]();
          if (bytes instanceof Uint8Array && bytes.length) {
            if (i !== at && typeof onSwitch === 'function') try { onSwitch(at, i); } catch { /* listeners must not break capture */ }
            at = i;
            return { ok: true, index: i, bytes };
          }
        } catch { /* keep scanning */ }
      }
      return { ok: false, why: 'no-capture' };
    },
  };
}
