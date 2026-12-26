// video-link.mjs: "Add my phone" with no relay and no network. The screen then carries the Foldbase itself: first one still code a phone's own camera
// opens (it holds the key), then a moving code Foldbase reads. The codec is the offline one (offline/fountain.mjs, qr.mjs, pack.mjs); nothing new here.
// The code on the screen opens nothing by itself: what it carries is a file locked with the Foldbase password, typed on the phone. Whoever films the whole of it can guess at that password on their own computer (PBKDF2, 600,000 rounds).
import { encoder, decoder, MAX_PAYLOAD } from './offline/fountain.mjs';
import { pack, unpack, newKey } from './offline/pack.mjs';
import { draw } from './offline/qr.mjs';

export const BLOCK = 500, FRAME_MS = 100;
// typed gaps: how long the still code is held first, then how often and how long it comes back for a camera that missed it. Tried by hand, not measured on phones.
export const HOLD_MS = 8000, CYCLE_MS = 6000, BACK_MS = 1500;
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

export const readVideoLink = (text) => /#v=([0-9a-f]{64})(?![0-9a-f])/.exec(String(text || ''))?.[1] || null;   // regex-ok: our own link format
export const linkFor = (base, key) => `${base}#v=${key}`;
/** is the still code on the screen at `ms` since the start? */
export const stillAt = (ms) => ms < HOLD_MS || (ms - HOLD_MS) % CYCLE_MS >= CYCLE_MS - BACK_MS;

/** the Foldbase as frames. Files that do not fit are left out and named; if the rest does not fit either, nothing is sent and the error says so. */
export async function makeVideo(engine, { password, base, routes = [], key = newKey(), block = BLOCK, max = MAX_PAYLOAD } = {}) {
  if (!password) throw Object.assign(new Error('A Foldbase goes over a screen only under its password.'), { code: 'NO_PASSWORD' });
  const sealedOf = async (noFiles) => {
    const r = await engine.exportFile({ password, own: true, routes, noFiles });
    return { r, sealed: await pack(key, { name: 'foldbase', bytes: new Uint8Array(await r.blob.arrayBuffer()) }) };
  };
  let { r, sealed } = await sealedOf(false);
  if (sealed.length > max) ({ r, sealed } = await sealedOf(true));
  if (sealed.length > max) throw Object.assign(new Error(`Too much for a screen: ${mb(sealed.length)}, and it carries ${mb(max)}. Nothing was sent.`), { code: 'TOO_BIG' });
  const e = encoder(sealed, { block });
  return { key, url: linkFor(base, key), bytes: sealed.length, K: e.K, frame: (i) => e.frame(i), leftOut: [...r.leftOut, ...r.missing].map((f) => f.name) };
}

/** the still code: drawn like the frames, so one canvas serves both */
export function drawLink(canvas, url) {
  const { modules } = globalThis.QRCodeLib.create(url, { errorCorrectionLevel: 'M' }), n = modules.size, cell = Math.max(2, Math.floor(1000 / (n + 8))), side = (n + 8) * cell;
  if (canvas.width !== side) { canvas.width = side; canvas.height = side; }
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, side, side); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.data[y * n + x]) g.fillRect((x + 4) * cell, (y + 4) * cell, cell, cell);
}

/** shows `v` on `canvas` until alive() says no */
export function play(canvas, v, alive, { now = () => Date.now(), later = setTimeout } = {}) {
  const t0 = now(); let i = 0, still = false;
  const step = () => {
    if (!alive()) return;
    if (stillAt(now() - t0)) { if (!still) drawLink(canvas, v.url); still = true; }
    else { draw(canvas, v.frame(i++)); still = false; }
    later(step, FRAME_MS);
  };
  step();
}

/** the other side: frames in, the sealed file out */
export function collector(key) {
  const d = decoder();
  return {
    add(bytes) { if (bytes) d.add(bytes); return d.progress; },
    get done() { return d.done; },
    async file() {
      const got = d.done ? await unpack(key, d.result()) : null;
      if (!got) throw new Error('That was not sealed with this code. Start again from the first code.');
      return got.bytes;
    },
  };
}
