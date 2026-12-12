// tts.mjs: the voice seam — every way this app speaks, behind one call. Two kinds of provider:
//
//   speechify — brought by the person: their key, their billing, Speechify's cloud voices. The text leaves the device,
//     over https, to api.speechify.ai (or EODB_SPEECHIFY_API). Said plainly wherever it is offered.
//   kokoro, piper — open weights on this device: no key, no billing, nothing leaves. Spoken where serve.mjs runs,
//     which is the pocket device when the page reaches one. Installed by app/vendor/tts/install.mjs, never fetched unasked.
//
// speak() below is the client half: it calls a /tts endpoint (same origin, or a pocket's with a bridge key) and returns audio.
// The server half lives in serve.mjs: speechify is fetched there with the server's key, kokoro/piper are spoken by tts-local.mjs.
import { place } from './oc-find.mjs';

export const PROVIDERS = {
  speechify: { label: 'Speechify (your key)', cloud: true, formats: ['mp3'] },
  kokoro: { label: 'Kokoro (open, on this device)', cloud: false, formats: ['wav'] },
  piper: { label: 'Piper (open, tiny, on this device)', cloud: false, formats: ['wav'] },
};

/** the most that is sent at once: a voice bill and a request log both grow with characters, so one call stays small */
export const MAX_CHARS = 5000;

/** plain words for reading aloud: code is named, not spelled out */
export function speakable(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/\`([^\`]+)\`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, MAX_CHARS);
}

/**
 * ask a /tts endpoint for speech. {provider, voice, text, base, key, fetchImpl}
 * -> {audio: Uint8Array, format, provider, voice}. The key travels only to the endpoint it was given for.
 */
export async function speak({ provider = 'kokoro', voice = '', text = '', base = '/tts', key = '', fetchImpl = fetch } = {}) {
  const p = String(provider || 'kokoro');
  if (!PROVIDERS[p]) throw new Error('there is no voice called ' + p);
  const said = speakable(text);
  if (!said) throw new Error('there is nothing to read aloud');
  const at = String(base || '/tts').replace(/\/+$/, '');
  // the spoken words are the whole of what this sends: an address that carries them in the clear to another machine is not used
  const where = place(at);
  if (where.abs && !where.encrypted) throw new Error(at + ' is not encrypted, so nothing was sent: the words would be readable on the way. Use https, an .onion address, or this computer');
  const r = await fetchImpl(at + '/speak', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify({ provider: p, voice: String(voice || ''), text: said }),
  });
  if (!r.ok) {
    let why = 'HTTP ' + r.status;
    try { const b = await r.json(); why = b?.error || why; } catch { /* not json */ }
    throw new Error(why);
  }
  const buf = new Uint8Array(await r.arrayBuffer());
  if (!buf.length) throw new Error('the voice answered with no audio');
  const format = (r.headers?.get?.('content-type') || '').includes('mpeg') ? 'mp3' : 'wav';
  return { audio: buf, format, provider: p, voice: String(voice || '') };
}

/**
 * Speechify, direct: POST api.speechify.ai/v1/audio/speech with the person's key. Used by serve.mjs, which holds the key —
 * the page never sees it. -> {audio: Uint8Array (mp3), format: 'mp3'}
 */
export async function speakSpeechify({ text, voice, key, base = 'https://api.speechify.ai', fetchImpl = fetch } = {}) {
  if (!key) throw new Error('no Speechify key: set EODB_SPEECHIFY_KEY where serve.mjs runs, from platform.speechify.ai/api-keys');
  const said = speakable(text);
  if (!said) throw new Error('there is nothing to read aloud');
  const at = String(base || 'https://api.speechify.ai').replace(/\/+$/, '');
  const where = place(at);
  if (where.abs && !where.encrypted) throw new Error(at + ' is not encrypted, so nothing was sent');
  const r = await fetchImpl(at + '/v1/audio/speech', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({ input: said, voice_id: String(voice || 'george'), audio_format: 'mp3' }),
  });
  if (!r.ok) {
    let why = 'HTTP ' + r.status;
    try { const b = await r.json(); why = b?.message || b?.error || why; } catch { /* not json */ }
    throw new Error('Speechify answered ' + r.status + ': ' + why);
  }
  const b = await r.json();
  const b64 = b?.audio_data || b?.audioData;
  if (!b64) throw new Error('Speechify answered without audio');
  const bin = atob(String(b64));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { audio: out, format: 'mp3' };
}
