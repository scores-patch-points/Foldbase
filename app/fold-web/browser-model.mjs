// browser-model.mjs: a small model run in this browser, in a worker of its own (no localStorage, so no key is in its reach). The library is
// the one transcribe.mjs already runs, held to the same checksums; the model is fetched once from the public model host, at a named commit,
// and kept by the browser. What it is asked never leaves the device.
import { CODE } from '../transcribe.mjs';

const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/';
async function checked(name) {
  const r = await fetch(LIB + name, { integrity: CODE[name], credentials: 'omit' });
  if (!r.ok) throw new Error('the model program could not be fetched');
  return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' }));
}

let loaded = null, held = '';
async function load({ repo, revision }, say) {
  if (held === repo) return loaded;
  const [lib, mjs, wasm] = await Promise.all(Object.keys(CODE).map(checked)), tf = await import(lib);
  tf.env.backends.onnx.wasm.wasmPaths = { mjs, wasm };
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null);
  const device = gpu ? 'webgpu' : 'wasm', dtype = !gpu ? 'q8' : gpu.features.has('shader-f16') ? 'q4f16' : 'q4';
  const progress_callback = (p) => { if (p.status === 'progress' && p.total > 1e6) say(`Downloading the model (once): ${Math.round(p.progress)}%`); };
  const tokenizer = await tf.AutoTokenizer.from_pretrained(repo, { revision, progress_callback });
  const model = await tf.AutoModelForCausalLM.from_pretrained(repo, { revision, device, dtype, progress_callback });
  held = repo;
  return (loaded = { tf, tokenizer, model, device });
}

self.onmessage = async ({ data }) => {
  const say = (text) => self.postMessage({ type: 'progress', text });
  try {
    say('Loading the model');
    const { tf, tokenizer, model, device } = await load(data, say);
    const input = tokenizer.apply_chat_template(data.messages, { add_generation_prompt: true, return_dict: true });
    let made = 0;
    const streamer = new tf.TextStreamer(tokenizer, { skip_prompt: true, callback_function: () => say(`Writing (${device === 'wasm' ? 'slow: no graphics chip here' : 'on your graphics chip'}): ${++made}`) });
    const out = await model.generate({ ...input, max_new_tokens: data.max, do_sample: false, streamer });
    const read = input.input_ids.dims[1], ids = out.slice(null, [read, null]);
    if (ids.dims[1] >= data.max) throw new Error('the answer was cut off; nothing from that step ran');
    self.postMessage({ type: 'done', text: tokenizer.batch_decode(ids, { skip_special_tokens: true })[0] });
  } catch (e) { self.postMessage({ type: 'failed', text: e?.message || String(e) }); }
};
