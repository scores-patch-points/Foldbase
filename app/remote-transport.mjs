// remote-transport.mjs: control with fallback. Actions go direct when the peer link is up, via the relay when it is not.
// The host drains its relay inbox (input/<device>/...) so nothing sent in relay mode is lost; in direct mode messages arrive
// live and the inbox stays empty. Frames (host→viewer) currently travel relay-only via screen-share latestFrame polling —
// direct frame push is the follow-up optimization, not needed for control to already survive a dead peer link.
import { pack, unpack } from './remote-input.mjs';

export function inputName(hostDevice, seq) {
  if (!hostDevice || typeof hostDevice !== 'string' || !Number.isSafeInteger(seq) || seq < 0) return null;
  return `input/${hostDevice}/${seq}`;
}
export function parseInputName(name) {
  const m = /^input\/([^/]+)\/(\d+)$/.exec(String(name || ''));
  if (!m) return null;
  return { hostDevice: m[1], seq: Number(m[2]) };
}

/** send one action: direct first, relay put on failure. Returns {ok,via}. Throws only if both are down (the viewer retries). */
export async function sendAction(direct, relay, hostDevice, act, seq) {
  const text = pack([act]);
  if (direct && typeof direct.send === 'function') {
    try { await direct.send(text); return { ok: true, via: 'direct' }; } catch { /* peer link down: fall to relay */ }
  }
  const name = inputName(hostDevice, seq);
  if (!name || !relay || typeof relay.putNew !== 'function') throw new Error('no-route');
  await relay.putNew(name, new TextEncoder().encode(text));
  return { ok: true, via: 'relay', name };
}

/** host side: read relay inbox entries newer than sinceSeq, oldest first. Returns {actions,nextSeq}. Never throws. */
export async function drainInputs(relay, hostDevice, sinceSeq = -1) {
  try {
    const names = (await relay.list()).filter((n) => typeof n === 'string' && n.startsWith(`input/${hostDevice}/`));
    const seqs = names.map(parseInputName).filter((s) => s && s.seq > sinceSeq).sort((a, b) => a.seq - b.seq);
    const actions = [];
    let next = sinceSeq;
    for (const s of seqs) {
      try {
        const raw = await relay.get(`input/${hostDevice}/${s.seq}`);
        for (const a of unpack(new TextDecoder().decode(raw))) actions.push(a);
        next = Math.max(next, s.seq);
      } catch { /* a corrupt entry is skipped, the cursor still advances past it below */ next = Math.max(next, s.seq); }
    }
    return { actions, nextSeq: next };
  } catch { return { actions: [], nextSeq: sinceSeq }; }
}
