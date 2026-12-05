// transcribe.mjs: speech to text on this device. The model (Whisper, English) is fetched once from the public model host and cached by the
// browser; the audio itself is only ever read here. Smaller model on a phone.
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/+esm';
const phone = () => typeof matchMedia === 'function' && matchMedia('(max-width:800px)').matches;
export const MODEL = () => (phone() ? 'Xenova/whisper-tiny.en' : 'Xenova/whisper-base.en');
let ready = null; const listeners = new Set();
export function load() {
  ready ||= (async () => {
    const { pipeline } = await import(LIB);
    return pipeline('automatic-speech-recognition', MODEL(), { dtype: 'q8', device: 'wasm',
      progress_callback: (p) => { if (p.status === 'progress' && String(p.file || '').endsWith('.onnx')) for (const f of listeners) f(`Downloading the speech model (once): ${Math.round(p.progress)}%…`); } });
  })();
  ready.catch(() => { ready = null; });   // a failed download is retried next time
  return ready;
}
/** the recording as 16 kHz mono samples, which is what the model hears */
async function samples(bytes) {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext, ctx = new Ctx();
  try {
    const decoded = await ctx.decodeAudioData(bytes.slice().buffer);
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000), src = off.createBufferSource();
    src.buffer = decoded; src.connect(off.destination); src.start();
    return (await off.startRendering()).getChannelData(0);
  } finally { ctx.close(); }
}
export async function transcribe(bytes, say = () => {}) {
  listeners.add(say);
  try {
    const run = await load();
    say('Listening to the recording…');
    const audio = await samples(bytes);
    const out = await run(audio, { chunk_length_s: 30, stride_length_s: 5 });
    return String(out.text || '').trim().replace(/^[\[(][^\])]*[\])]$/, '');   // regex-ok: the model's non-speech tag, e.g. [BLANK_AUDIO]
  } finally { listeners.delete(say); }
}
