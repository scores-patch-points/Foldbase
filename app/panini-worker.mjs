// panini-worker.mjs: one long-lived process that reads text through Panini's canonical reader, for panini-bridge.mjs. Not part of the page and not started by anything but the bridge.
//
// It reads one JSON line at a time on stdin ({ id, text, language }) and answers one JSON line on stdout ({ id, ok, layers } or { id, ok: false, error }). It holds no state between lines: Panini's reading
// (reading/layers.mjs#readLayers) composes the canonical reader's one read of the text, laid out by layer. That reader writes its read to the pharos log it is given (PHAROS) by its own rule, so nothing is read
// "off the record": the bridge refuses to start this process unless it is given that log's folder (serve.mjs gives it the instance's own).
//
// env (none defaulted here): PANINI (Panini checkout), ZENODOTUS (Zenodotus checkout, beside it and named Zenodotus), KHORA_PRIORS_DIR, PHAROS_HOME (pharos checkout), PHAROS (the log's folder).
// FOLD_FEATCTX_DIR is Panini's own tables folder and is set by the bridge to PANINI/tables when it is not given.
import readline from 'node:readline';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { readLayers } = await import(pathToFileURL(join(process.env.PANINI, 'reading', 'layers.mjs')).href);
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let chain = Promise.resolve();
for await (const line of readline.createInterface({ input: process.stdin })) {
  chain = chain.then(async () => {
    let m; try { m = JSON.parse(line); } catch (e) { return; }
    try { out({ id: m.id, ok: true, layers: await readLayers(String(m.text), { language: String(m.language) }) }); }
    catch (e) { out({ id: m.id, ok: false, error: String((e && e.message) || e).slice(0, 300) }); }
  });
}
