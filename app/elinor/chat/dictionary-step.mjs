// dictionary-step.mjs: the instance starts janus's own step that looks words up for whoever asks on the one log (janus native/organs/hyperlexicon/asked-step.mjs), and names that log to them. The hub reads and answers
// nothing itself. The step stays as long as this process does; if it stops before, it is started again, five times, and each time is said. Without one (a janus from before 2026-12-26 has no such step) there is no log to
// ask on, and that is said too: whoever is handed null says for itself what it cannot do.
// thinkingSteps: the same for the three steps a library question's own thinking is asked of (khora perceives, janus cuts, penelope weighs), each its own process, on the same log.
import fs from "node:fs"; import { spawn } from "node:child_process"; import { offers } from "./place.mjs"; import { kept } from "./reader-step.mjs";
/** dictionaryStep({ dir, env }) → dir, the log folder to ask on, or null. `env`: the settings the parts are run with (the log library, and the dictionary janus holds) */
export function dictionaryStep({ dir, env = process.env, step = offers["hyperlexicon.asked"] ?? "", whose = "janus", what = "the dictionary's step", does = "answers for the dictionary", say = console.error, again = 5, pause = 1000, flags = [], signal = null, over = () => {} /* told why, once it is not started again: whoever waits for it need wait no longer */ }) {
  if (!fs.existsSync(step)) { say(`gap: this ${whose} has no step that ${does} on the log`); return null; }
  const c = spawn(process.execPath, ["--max-semi-space-size=4", step, dir, "--stay", ...flags], { env, stdio: ["pipe", "ignore", "pipe"] }); signal?.addEventListener("abort", () => c.kill(), { once: true }); /* whoever started it may let it go: it is not started again */ kept(dir, c, step); let err = ""; c.stderr.on("data", (b) => { err = (err + b).slice(-400); }); c.stdin.on("error", () => {}); for (const x of [c, c.stdin, c.stderr]) x.unref();
  c.on("error", (e) => { err = String(e.message); }); c.on("close", (code) => { if (signal?.aborted) return; say(`gap: ${what} on the log stopped (${code}): ${err.trim().split("\n").at(-1) || "it said nothing"}${again ? "; started again" : ""}`); if (!again) return over(err.trim().split("\n").at(-1) || `it stopped (${code})`); setTimeout(() => dictionaryStep({ dir, env, step, whose, what, does, say, again: again - 1, pause, flags, signal, over }), pause).unref(); });
  return dir;
}
/** thinkingSteps({ dir, env }) → dir, or null when one of the three is not there (each missing one is said) */
export function thinkingSteps({ dir, env = process.env, at = offers, ...more }) {
  return [["perceive.asked", "perceiver", "perceives what another part asks"], ["claims.asked", "reasoner", "cuts what another part asks into claims"], ["weigh.asked", "keeper", "weighs what another part asks"]]
    .map(([role, whose, does]) => dictionaryStep({ dir, env, step: at[role] ?? "", whose, what: `${whose}'s step`, does, ...more })).every(Boolean) ? dir : null;
}
