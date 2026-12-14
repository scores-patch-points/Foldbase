// live-publish.mjs: the sending side of a sealed live stream. ffmpeg makes H.264 and AAC in fragmented MP4 (a keyframe every two seconds, a constant bit rate so the sizes say little); each fragment is sealed with a key made
// from the password (live-crypto.mjs) and sent to a relay (live-relay.mjs) that cannot read it. The password is never sent anywhere and never put on a command line.
//   chunk 0   sealed description { mime }       chunk 1   sealed start of the file (ftyp + moov)       chunk 2, 3, ...   sealed fragments (moof + mdat), one per keyframe
// Every chunk, the stream's description and its end marker are SIGNED with a key made for this stream and kept only here; the stream's id is the hash of its public half. So anyone with the password can open a stream
// but only this sender can add to it, and a relay or a viewer passing chunks on can check each one without the password (live-crypto.mjs).
import { spawn } from 'node:child_process'; import { randomBytes } from 'node:crypto'; import http from 'node:http'; import https from 'node:https';
import { LIVE, deriveKey, sealChunk, toB64, randomB64, newSender, signChunk, signManifest, signEnd } from './keys/ins-figure/live-crypto.mjs';

/** split a stream of MP4 boxes into: the start (ftyp + moov) and then fragments (moof + mdat); anything else is skipped */
export function makeBoxSplitter(onInit, onFragment) {
  let buf = Buffer.alloc(0), init = [], moof = null;
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 8) return; const size = buf.readUInt32BE(0), type = buf.toString('latin1', 4, 8); if (size < 8) throw new Error('not an MP4 stream'); if (buf.length < size) return;
      const box = buf.subarray(0, size); buf = buf.subarray(size);
      if (type === 'ftyp' || type === 'moov') { init.push(box); if (type === 'moov') { onInit(Buffer.concat(init)); init = []; } }
      else if (type === 'moof') moof = box; else if (type === 'mdat' && moof) { onFragment(Buffer.concat([moof, box])); moof = null; }
    }
  };
}
/** the codec string a browser needs, read from the start of the file: avc1.<profile><constraints><level> and mp4a.40.2 if there is sound */
export function mimeOf(init) {
  const i = init.indexOf('avcC'); if (i < 0) throw new Error('the video is not H.264'); const hex = [...init.subarray(i + 5, i + 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `video/mp4; codecs="avc1.${hex}${init.includes('mp4a') ? ',mp4a.40.2' : ''}"`;
}
const send = (url, method, body) => new Promise((resolve, reject) => {
  const u = new URL(url), lib = u.protocol === 'https:' ? https : http; const r = lib.request(u, { method, headers: body ? { 'content-length': body.length, 'content-type': 'application/octet-stream' } : {} }, (res) => { const b = []; res.on('data', (d) => b.push(d)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(b).toString() })); });
  r.on('error', reject); r.setTimeout(20000, () => r.destroy(new Error('timeout'))); r.end(body || undefined);
});
export const ffmpegArgs = ({ input, format, loop = false, realtime = true, kbps = 1500 }) => [
  '-nostdin', '-v', 'error', ...(realtime ? ['-re'] : []), ...(loop ? ['-stream_loop', '-1'] : []), ...(format ? ['-f', format] : []), '-i', input, '-map', '0:v:0', '-map', '0:a:0?',
  '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
  '-b:v', `${kbps}k`, '-minrate', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps}k`, '-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
  '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1'];
/** start sending. { relay, password, input, ffmpeg, format?, loop?, realtime?, kbps?, iterations?, onEvent? } -> { id, stop(), done } (done resolves when the stream has ended). The id comes from the stream's own signing key. */
export async function publish({ relay, password, input, ffmpeg, format, loop, realtime = true, kbps, iterations = LIVE.iterations, onEvent = () => {} }) {
  if (!password) throw new Error('a password is required'); const base = String(relay).replace(/\/+$/, ''), salt = randomBytes(16), epoch = randomBytes(4), sender = await newSender(), id = sender.id;   // regex-ok: a trailing slash
  const key = await deriveKey(password, salt, iterations), ctx = (index, kind) => ({ id, epoch, index, kind }), at = (p) => `${base}/live/${id}/${p}`;
  const mf = { v: 2, pk: toB64(sender.publicRaw), salt: toB64(salt), iter: iterations, epoch: toB64(epoch) }; mf.sig = await signManifest(sender.privateKey, id, mf);
  const m = await send(at('manifest'), 'PUT', Buffer.from(JSON.stringify(mf))); if (m.status !== 200) throw new Error(`the relay refused the stream (${m.status}): ${m.body.slice(0, 120)}`);
  let index = 2, queue = Promise.resolve(), stopped = false, child;
  const put = (n, kind, data) => { queue = queue.then(async () => { const sealed = await signChunk(sender.privateKey, { id, index: n }, await sealChunk(key, ctx(n, kind), data)); for (let t = 0; t < 4; t++) { try { const r = await send(at(n), 'PUT', Buffer.from(sealed)); if (r.status === 200) { onEvent({ type: 'chunk', index: n, kind, bytes: sealed.length }); return; } if (r.status < 500 && r.status !== 429) throw new Error(`the relay refused chunk ${n} (${r.status})`); } catch (e) { if (t === 3) { onEvent({ type: 'dropped', index: n, why: String(e.message) }); return; } } await new Promise((r) => setTimeout(r, 500 * (t + 1))); } }); return queue; };
  const done = new Promise((resolve, reject) => {
    child = spawn(ffmpeg, ffmpegArgs({ input, format, loop, realtime, kbps }), { stdio: ['ignore', 'pipe', 'pipe'] }); let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
    const split = makeBoxSplitter((init) => { put(0, 'meta', Buffer.from(JSON.stringify({ mime: mimeOf(init) }))); put(1, 'init', init); }, (frag) => put(index++, 'media', frag));
    child.stdout.on('data', (d) => { try { split(d); } catch (e) { child.kill(); reject(e); } });
    child.on('error', reject); child.on('close', async (code) => { await queue; const last = index - 1; await send(at('end'), 'PUT', Buffer.from(JSON.stringify({ last, sig: await signEnd(sender.privateKey, id, last) }))).catch(() => {}); if (code === 0 || stopped) resolve({ chunks: index - 2 }); else reject(new Error(`ffmpeg stopped (${code}): ${err.trim().split('\n').pop()}`)); });
  });
  return { id, stop() { stopped = true; child?.kill('SIGTERM'); }, done };
}
