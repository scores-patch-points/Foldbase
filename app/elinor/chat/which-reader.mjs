// which-reader.mjs: the instance starts the reader's own step that says, as an entry on the one log, which reader it is (Panini chain/which-reader.mjs), and names that entry to whoever keeps readings (READER_ENTRY,
// an id: Tekne modules/research/reads.mjs readerSaid). The hub reads nothing of the reader's and takes no stamp from it: only which entry was written for the reader that stands here now, so an older reader's entry
// on the same log is never taken for it. Without one (a reader from before 2026-12-25 has no such step; a step that fails is said) nothing read is kept from one start to the next: slower, never another answer.
import fs from "node:fs"; import { execFile } from "node:child_process"; import { offers } from "./place.mjs";
/** readerEntry({ dir, env }) → { READER_ENTRY: id } | {}: to be spread into what a keeper of readings is handed. `env`: the settings the reader itself is run with */
export function readerEntry({ dir, env = process.env, step = offers["reader.which"] ?? "", say = console.error }) {
  if (!fs.existsSync(step)) { say("gap: this reader has no step that says which reader it is: no reading is kept from one start to the next"); return Promise.resolve({}); }
  return new Promise((ok) => execFile(process.execPath, [step, dir, "start"], { env, encoding: "utf8" }, (e, out, err) => { let id = null; if (!e) try { id = JSON.parse(out.split("\n").find((l) => l.startsWith("{"))).id; } catch { /* it said nothing that can be read */ }
    if (typeof id === "string" && id) return ok({ READER_ENTRY: id }); say(`gap: the reader did not say which reader it is, so no reading is kept from one start to the next: ${String(err || e?.message || "no entry named").trim().split("\n")[0].slice(0, 200)}`); ok({}); }));
}
