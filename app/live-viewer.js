// live-viewer.js: the page of a sealed live stream. It asks for the password, derives the key here, fetches sealed chunks, opens them here and plays them through MediaSource. The password and the key never leave
// this page, and the relay only ever sees sealed bytes. Before anything is opened, each piece is checked against the SENDER'S key: the link's id is the hash of that key, so the stream's description, every chunk and
// the end marker must be signed by it. Anyone with the password can seal a chunk that opens; only the sender can sign one, so a chunk from anyone else (the relay, another viewer) is refused, unopened.
// A chunk that does not verify or does not open (a wrong password, or anything changed on the way) stops the stream: nothing partial is played.
// The relay's address is this page's own origin, or `#r=<address>` in the link (https, or http only for this computer), so the page can be served from somewhere you trust while the chunks come from anywhere.
import { deriveKey, openChunk, verifyChunk, verifyManifest, verifyEnd, fromB64, LiveError } from '/live/crypto.js';
const $ = (id) => document.getElementById(id), td = new TextDecoder(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const id = location.pathname.split('/')[2], status = (t) => { $('s').textContent = t || ''; };
function relayBase() {
  const r = new URLSearchParams(location.hash.slice(1)).get('r'); if (!r) return location.origin;
  let u; try { u = new URL(r); } catch { throw new Error('the relay address in this link is not an address'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) throw new Error('the relay address in this link must be https');
  return u.origin;
}
async function get(url, { json = false, tries = 1, wait = 1000 } = {}) {
  for (let i = 0; ; i++) {
    try { const ac = new AbortController(), t = setTimeout(() => ac.abort(), 15000); const r = await fetch(url, { signal: ac.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); clearTimeout(t); if (r.ok) return json ? await r.json() : new Uint8Array(await r.arrayBuffer()); if (r.status !== 404 || i + 1 >= tries) { const e = new Error('status ' + r.status); e.status = r.status; throw e; } }
    catch (e) { if (e.status || i + 1 >= tries) throw e; }
    await sleep(wait);
  }
}
async function watch(password) {
  const base = relayBase(), at = (p) => `${base}/live/${id}/${p}`; status(`Looking for the stream on ${new URL(base).host}…`);
  let m; try { m = await get(at('manifest'), { json: true, tries: 8 }); } catch (e) { throw new Error(e.status === 404 ? 'This stream is not live right now.' : 'Could not reach the stream.'); }
  let sender; try { sender = await verifyManifest(id, m); } catch { throw new Error('This stream is not from the sender its link names, so it was not opened.'); }
  status('Checking the password…'); let key; try { key = await deriveKey(password, fromB64(m.salt), m.iter); } catch (e) { throw new Error(e && e.code === 'weak-kdf' ? 'This stream asks for too little password work, so it was not opened.' : 'Type the password first.'); }
  const epoch = fromB64(m.epoch), ctx = (index, kind) => ({ id, epoch, index, kind }), open = async (index, kind, bytes) => openChunk(key, ctx(index, kind), await verifyChunk(sender, { id, index }, bytes));      // checked as the sender's first, opened second
  let meta; try { meta = JSON.parse(td.decode(await open(0, 'meta', await get(at(0), { tries: 5 })))); } catch (e) { if (e instanceof LiveError) throw new Error(e.code === 'forged' ? 'This stream is not from the sender its link names, so it was not opened.' : 'That password does not open this stream.'); throw new Error('Could not reach the stream.'); }
  if (!window.MediaSource || !MediaSource.isTypeSupported(meta.mime)) throw new Error('This browser cannot play this stream.');
  const ms = new MediaSource(), v = $('v'); v.src = URL.createObjectURL(ms); await new Promise((r) => ms.addEventListener('sourceopen', r, { once: true }));
  const sb = ms.addSourceBuffer(meta.mime); sb.mode = 'sequence';
  const append = (buf) => new Promise((res, rej) => { sb.addEventListener('updateend', res, { once: true }); sb.addEventListener('error', () => rej(new Error('The stream could not be played.')), { once: true }); try { sb.appendBuffer(buf); } catch (e) { rej(e); } });
  const trim = async () => { if (sb.updating || !sb.buffered.length) return; const s0 = sb.buffered.start(0), cut = v.currentTime - 20; if (cut - s0 > 10) { await new Promise((res) => { sb.addEventListener('updateend', res, { once: true }); try { sb.remove(s0, cut); } catch { res(); } }); } };
  await append(await open(1, 'init', await get(at(1), { tries: 5 })));
  $('f').hidden = true; v.hidden = false; status('Live'); let next = Math.max(2, m.oldest || 2, m.latest - 2), silent = 0, started = false;
  for (;;) {
    if (next > m.latest) { await sleep(700); try { m = await get(at('manifest'), { json: true }); silent = 0; } catch (e) { if (e.status === 404 && ++silent > 20) { status('The stream stopped.'); return; } continue; } if (next > m.latest) { if (m.end && next > m.end.last && await verifyEnd(sender, id, m.end)) { if (ms.readyState === 'open') ms.endOfStream(); status('The stream has ended.'); return; } continue; } }      // it is over only if the sender signed that: a relay that stops answering proves nothing
    if (next < (m.oldest || 2)) next = m.oldest;      // too far behind: the relay no longer has it
    let bytes; try { bytes = await get(at(next)); } catch (e) { if (e.status === 404) { next++; continue; } await sleep(1000); continue; }
    let seg; try { seg = await open(next, 'media', bytes); } catch { status('This stream was changed on the way, so it was stopped.'); if (ms.readyState === 'open') ms.endOfStream('decode'); throw new Error('This stream was changed on the way, so it was stopped.'); }
    try { await append(seg); } catch (e) { if (e && e.name === 'QuotaExceededError') { await trim(); await append(seg); } else throw e; }
    next++; await trim();
    if (!started) { started = true; v.play().catch(() => {}); }
    if (v.buffered.length && v.buffered.end(v.buffered.length - 1) - v.currentTime > 10) v.currentTime = v.buffered.end(v.buffered.length - 1) - 3;      // too far behind live: jump
  }
}
$('f').addEventListener('submit', async (e) => {
  e.preventDefault(); const pw = $('p').value; $('p').value = ''; $('f').hidden = true;
  try { await watch(pw); } catch (err) { status(String((err && err.message) || err)); $('f').hidden = false; $('v').hidden = true; $('p').focus(); }
});
