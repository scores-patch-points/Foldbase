// scan.mjs: read a QR code with the device's camera. Browser only. It asks the camera for one picture at a time and hands each to a DECODER; the first code read ends it.
//
// Which decoder: the browser's own (`BarcodeDetector`, in Chrome on Android and some others) when it has one, else `globalThis.jsQR` if the page has loaded that library (vendor/jsqr, not
// loaded yet: see ACCESS.md). With neither, `canScan()` says so and the page offers a box to paste into instead. A decoder is any function (imageData | video) -> text | null, so the loop is
// tested here without a camera.
//
// The camera is asked for only when a person pressed a button for it, and it is released the moment a code is read or the person closes the sheet.

/** a decoder made from what this browser has, or null */
export function pickDecoder(g = globalThis) {
  if (typeof g.BarcodeDetector === 'function') {
    let det = null;
    return { kind: 'native', async read(video) { det ||= new g.BarcodeDetector({ formats: ['qr_code'] }); const found = await det.detect(video); return found && found[0] ? found[0].rawValue : null; } };
  }
  if (typeof g.jsQR === 'function') {
    let canvas = null, ctx = null;
    return { kind: 'jsqr', async read(video) {
      const w = video.videoWidth, hgt = video.videoHeight; if (!w || !hgt) return null;
      const scale = Math.min(1, 720 / Math.max(w, hgt)), cw = Math.round(w * scale), ch = Math.round(hgt * scale);   // typed gap: 720 px is what was tried; larger is slower and no better on a clear code
      canvas ||= g.document.createElement('canvas'); canvas.width = cw; canvas.height = ch; ctx ||= canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, cw, ch); const img = ctx.getImageData(0, 0, cw, ch), r = g.jsQR(img.data, cw, ch, { inversionAttempts: 'attemptBoth' });
      return r && r.data ? r.data : null;
    } };
  }
  return null;
}
// the Android app gets no camera yet (android/web/config.js says when it does)
export const canScan = (g = globalThis) => !(g.EODB_SHELL && !g.EODB_SHELL.capture) && !!(g.navigator && g.navigator.mediaDevices && g.navigator.mediaDevices.getUserMedia) && !!pickDecoder(g);

/**
 * Point the camera and read until a code is found. `onText(text)` is called with each different thing read (a code that is not one of ours may be read first, so the caller decides whether to go on:
 * return true to stop). Resolves to { stop() }. Rejects with the browser's own reason if the camera is refused or missing.
 */
export async function startScan(video, onText, { decoder = pickDecoder(), media = globalThis.navigator && globalThis.navigator.mediaDevices, everyMs = 120, later = (f, ms) => setTimeout(f, ms) } = {}) {
  if (!decoder) throw new Error('this browser cannot read a code with the camera');
  const stream = await media.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  let stopped = false, last = '';
  video.srcObject = stream; video.setAttribute('playsinline', ''); video.muted = true; try { await video.play(); } catch (e) { /* the page may start it itself */ }
  const stop = () => { if (stopped) return; stopped = true; for (const t of stream.getTracks()) t.stop(); try { video.srcObject = null; } catch (e) { /* gone */ } };
  const tick = async () => {
    if (stopped) return;
    try { const text = await decoder.read(video); if (text && text !== last) { last = text; if (await onText(text)) return stop(); } } catch (e) { /* a frame that could not be read: the next one will */ }
    if (!stopped) later(tick, everyMs);
  };
  later(tick, 0);
  return { stop };
}
