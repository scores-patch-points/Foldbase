// transcribe.mjs: speech to text on this device. The model (Whisper, English) is fetched once from the public model host and cached by the
// browser; the audio itself is only ever read here. Smaller model on a phone.
// The code that runs it (three files, 22 MB) is not in this app's own files. It comes from a public host and runs only if it is byte for byte what is named here: the browser refuses anything else.
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/';
export const CODE = {
  'transformers.min.js': 'sha384-RdWOraTKe5MePFYkuq2G7SQ1g9bu1cR0sKmQc+GNq7zd3kcs+5Js4ZYp8uilPtq2',
  'ort-wasm-simd-threaded.jsep.mjs': 'sha384-7GJqH5vc83Yt7VHwrMXTM8bNCrt/e/8eCtok8zlB2u5dwqmhzSakzCkQWrfYGRN4',
  'ort-wasm-simd-threaded.jsep.wasm': 'sha384-u/bDsx39c+wt0LbHmOCydxt4fyiig3118hQgOTfOvrfkgScM4hRo2IwTtlxyoI02',
};
/** one of those files, checked, as an address in this page */
async function checked(name) {
  const r = await fetch(LIB + name, { integrity: CODE[name], credentials: 'omit' }); if (!r.ok) throw new Error('the speech program could not be fetched');
  return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' }));
}
const phone = () => typeof matchMedia === 'function' && matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches;
export const MODEL = () => (phone() ? 'Xenova/whisper-tiny.en' : 'Xenova/whisper-base.en');
let ready = null; const listeners = new Set();
export function load() {
  ready ||= (async () => {
    const [lib, mjs, wasm] = await Promise.all(Object.keys(CODE).map(checked)), { pipeline, env } = await import(lib);
    env.backends.onnx.wasm.wasmPaths = { mjs, wasm };   // else it fetches its other two files itself, unchecked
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
