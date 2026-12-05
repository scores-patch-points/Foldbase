// live.mjs: video from one linked device to another. The picture goes DIRECTLY between the two browsers (WebRTC, encrypted by DTLS-SRTP) and is
// never stored anywhere. Only the few hundred bytes that introduce them pass through the relay: sealed under the space key (so only a device
// of this space can read or forge them, which also vouches for the connection's fingerprint), left in the one-time drop, and gone once collected.
//
//   const stop = await broadcast({ signal, stream, ice, onState })    // keeps offering to one viewer at a time
//   const stop = await watch({ signal, ice, onStream, onState })
//
// `signal(label)` -> { put(bytes), take() -> bytes | null } is the engine's drop; any two-ended mailbox will do.
// Not covered: two networks that cannot reach each other directly need a TURN server, and none is configured. That is reported, never hidden.

const te = new TextEncoder(), td = new TextDecoder();
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const pack = async (o) => pipe(te.encode(JSON.stringify(o)), new CompressionStream('deflate-raw'));
const unpack = async (b) => JSON.parse(td.decode(await pipe(b, new DecompressionStream('deflate-raw'))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const POLL_MS = 1200, REOFFER_MS = 60000, CONNECT_MS = 20000;   // typed gap: hand-set waits

/** the whole description with its network candidates, so one message each way is enough */
async function described(pc) {
  if (pc.iceGatheringState !== 'complete') await new Promise((r) => { const done = () => { if (pc.iceGatheringState === 'complete') r(); }; pc.addEventListener('icegatheringstatechange', done); setTimeout(r, 4000); });
  return pc.localDescription.sdp;
}

export async function broadcast({ signal, stream, ice = [], onState = () => {} }) {
  let on = true, pc = null;
  const offers = signal('live-offer');
  (async () => {
    while (on) {
      try {
        pc = new RTCPeerConnection({ iceServers: ice });
        for (const t of stream.getTracks()) pc.addTrack(t, stream);
        const nonce = [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('');
        await pc.setLocalDescription(await pc.createOffer());
        const offer = await pack({ nonce, sdp: await described(pc), at: Date.now() });
        await offers.take();                                   // clear an offer left by an earlier go
        await offers.put(offer);
        onState('waiting');
        const answers = signal(`live-answer|${nonce}`); let answer = null; const t0 = Date.now();
        while (on && !answer && Date.now() - t0 < REOFFER_MS) { await sleep(POLL_MS); const a = await answers.take(); if (a) answer = await unpack(a); }
        if (!on) break;
        if (!answer) { pc.close(); continue; }
        await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
        onState('connecting');
        await new Promise((r) => {
          const t = setTimeout(() => { if (pc.connectionState !== 'connected') { onState('unreachable'); r(); } }, CONNECT_MS);
          pc.onconnectionstatechange = () => { const s = pc.connectionState; if (s === 'connected') { clearTimeout(t); onState('live'); } if (['failed', 'closed', 'disconnected'].includes(s)) { clearTimeout(t); r(); } };
        });
        pc.close();
      } catch (e) { onState('error', e); if (pc) pc.close(); await sleep(3000); }
    }
  })();
  return () => { on = false; if (pc) pc.close(); offers.take().catch(() => {}); };
}

export async function watch({ signal, ice = [], onStream, onState = () => {} }) {
  let on = true, pc = null;
  const offers = signal('live-offer');
  (async () => {
    while (on) {
      try {
        onState('looking');
        let offer = null; while (on && !offer) { const o = await offers.take(); if (o) offer = await unpack(o); else await sleep(POLL_MS); }
        if (!on) break;
        pc = new RTCPeerConnection({ iceServers: ice });
        pc.ontrack = (e) => onStream(e.streams[0]);
        await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
        await pc.setLocalDescription(await pc.createAnswer());
        await signal(`live-answer|${offer.nonce}`).put(await pack({ sdp: await described(pc) }));
        onState('connecting');
        await new Promise((r) => {
          const t = setTimeout(() => { if (pc.connectionState !== 'connected') { onState('unreachable'); r(); } }, CONNECT_MS);
          pc.onconnectionstatechange = () => { const s = pc.connectionState; if (s === 'connected') { clearTimeout(t); onState('live'); } if (['failed', 'closed', 'disconnected'].includes(s)) { clearTimeout(t); r(); } };
        });
        pc.close(); if (on) await sleep(1500);
      } catch (e) { onState('error', e); if (pc) pc.close(); await sleep(3000); }
    }
  })();
  return () => { on = false; if (pc) pc.close(); };
}
