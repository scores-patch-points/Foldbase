// which languages the door makes ready: those that were talked in, and none that is typed in
import { test } from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { lately, dayIn } from "../elinor/chat/lately.mjs";
const log = (entries) => ({ open: () => 0, entries: () => entries }), told = (language, source = "asker:a", evidence = "dictionary") => ({ kind: "panini.language", body: { language, source, evidence } });
test("the languages last talked in, newest first; before any, the machine's own", () => { const hub = fs.mkdtempSync(path.join(os.tmpdir(), "lately-")); try {
  assert.deepEqual(lately({ P: log([]), hub, locale: "tr-TR" }), [{ language: "tr", tag: "tr-TR" }], "no log yet"); fs.mkdirSync(path.join(hub, "talk"));
  assert.deepEqual(lately({ P: log([told("deu"), told("jpn"), told("fas"), told("fas")]), hub, locale: "en-US" }).map((x) => x.language), ["fas", "jpn"]);
  assert.deepEqual(lately({ P: log([told("deu"), told("eng", "waking"), told("eng", "asker:b", "host")]), hub, locale: "en-US" }).map((x) => x.language), ["deu"], "what the door said to itself, and what only the machine's settings told, are not what the person talks in");
} finally { fs.rmSync(hub, { recursive: true, force: true }); } });
test("what is read ahead is in the language asked for", () => { const of = (l) => dayIn(l, 0); assert.notEqual(of("deu"), of("eng")); assert.match(of("jpn"), /\p{Script=Han}/u); assert.notEqual(dayIn("deu", 1), of("deu")); assert.ok(dayIn("not a tag at all")); });
