// elinor-door-lines.test.mjs: a saying waits for the sayings before it to be heard, and for nobody's library.
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import { openLines } from "../elinor/chat/lines.mjs";
const later = () => { let go; const p = new Promise((y) => { go = y; }); return { p, go }; }, tick = () => new Promise((y) => setImmediate(y));
test("a saying let go of holds nobody up, and its own answer still comes when it is ready", async () => {
  const L = openLines(), book = later(), order = []; const a = L.said(async (free) => { order.push("a heard"); free(); await book.p; order.push("a answered"); return "a"; }), b = L.said(async () => { order.push("b"); return "b"; });
  assert.equal(await b, "b"); assert.deepEqual(order, ["a heard", "b"]); book.go(); assert.equal(await a, "a"); assert.deepEqual(order, ["a heard", "b", "a answered"]);
});
test("FALSIFIER: one that never lets go is waited for, so the log is written by one saying at a time", async () => {
  const L = openLines(), slow = later(); let ran = false; const a = L.said(() => slow.p), b = L.said(() => { ran = true; }); await tick(); await tick(); assert.equal(ran, false); slow.go(); await a; await b; assert.equal(ran, true);
});
test("library questions go one after another; one that fails, before or after letting go, stops nobody", async () => {
  const L = openLines(), first = later(); let ran = false; const a = L.library(() => first.p), b = L.library(() => { ran = true; }); await tick(); assert.equal(ran, false); first.go(); await a; await b; assert.equal(ran, true);
  await assert.rejects(L.library(async () => { throw new Error("x"); }), /x/); assert.equal(await L.library(() => 1), 1);
  await assert.rejects(L.said(async () => { throw new Error("y"); }), /y/); await assert.rejects(L.said(async (free) => { free(); await tick(); throw new Error("z"); }), /z/); assert.equal(await L.said(() => 2), 2);
});
test("the page puts what comes late under the question it answers", () => { const s = fs.readFileSync(new URL("../elinor/chat/page.html", import.meta.url), "utf8"), send = s.slice(s.indexOf("async function send("), s.indexOf('fetch("/about")')); assert.equal(send.split("log.append(").length - 1, 1, "only its own box is put on the page's list"); assert.match(send, /r\.free/); });
test("one whose asker has left before its turn is passed over; one already begun is finished, and the next goes on", async () => {
  const L = openLines(), slow = later(), ran = []; let left = false; const gone = () => left, a = L.said(async () => { ran.push("a"); await slow.p; return "a"; }, gone), b = L.said(() => { ran.push("b"); }, gone), c = L.said(() => { ran.push("c"); return "c"; });
  await tick(); left = true; slow.go(); assert.equal(await a, "a"); assert.equal(await b, null); assert.equal(await c, "c"); assert.deepEqual(ran, ["a", "c"]); assert.equal(await L.library(() => ran.push("d"), gone), null); assert.equal(await L.library(() => "e"), "e");
});
