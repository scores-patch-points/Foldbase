// qr.mjs: fountain frames as QR codes on a screen, and read back from a camera. Uses vendor/qrcode.js (window.QRCodeLib) to draw; reads with the browser's
// BarcodeDetector where there is one, else vendor/jsqr (window.jsQR: iPhone Safari).
import { encode, decode } from './base45.mjs';

export function draw(canvas, frame) {
  const { modules } = globalThis.QRCodeLib.create([{ data: encode(frame), mode: 'alphanumeric' }], { errorCorrectionLevel: 'L' });
  const n = modules.size, quiet = 4, cell = Math.max(2, Math.floor(1000 / (n + 2 * quiet))), side = (n + 2 * quiet) * cell;
  if (canvas.width !== side) { canvas.width = side; canvas.height = side; }
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, side, side); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.data[y * n + x]) g.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell);
}

/** read(video) -> frame bytes | null */
export function reader({ force } = {}) {
  if (force !== 'jsqr' && typeof globalThis.BarcodeDetector === 'function') {
    const det = new globalThis.BarcodeDetector({ formats: ['qr_code'] });
    return { kind: 'the browser’s own reader', async read(video) { const [f] = await det.detect(video); return f ? decode(f.rawValue) : null; } };
  }
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  return {
    kind: 'jsQR 1.4.0',
    async read(video) {
      const w = video.videoWidth, h = video.videoHeight; if (!w) return null;
      const side = Math.min(w, h), size = Math.min(side, 900);   // the middle square: that is where the code is held
      canvas.width = canvas.height = size; g.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
      const r = globalThis.jsQR(g.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' });
      return r && r.data ? decode(r.data) : null;
    },
  };
}
