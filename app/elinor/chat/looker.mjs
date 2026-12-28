#!/usr/bin/env node
// looker.mjs <desk>: THE WEB, IN ITS OWN PROCESS. It, and the step of Tekne's that it starts, are the only parts of her that ask anything of the network, and they are handed only what a person was shown and
// pressed yes to: the question and the words that would be sent (entries space.look on the desk). It does not open the space's items. The gate and the reading are Tekne's (its modules/research/asked-step.mjs --web,
// asked on a log: shelf.mjs); when the words it would send are not the ones shown, nothing is sent.
import fs from "node:fs"; import path from "node:path"; import { pathToFileURL as U } from "node:url"; import { ROOT, cfg } from "./place.mjs"; // INSTANCE_ROOT, or run in the instance's folder import { openDesk, serveDesk } from "./desk.mjs"; import { openShelf } from "./shelf.mjs";
const dir = path.resolve(process.argv[2] ?? ""); if (!process.argv[2]) { console.error("node looker.mjs <desk folder>"); process.exit(1); } if ((cfg.web ?? "ask") === "never") { console.error("looking things up on the web is switched off here"); process.exit(1); }
const env = JSON.parse(fs.readFileSync(path.join(ROOT, "run/env.json"), "utf8")); delete process.env.PHAROS_MEMBERS; const P = await import(U(path.join(env.PHAROS_HOME, "lib/pharos.mjs")).href);
const shelf = openShelf({ env, dir: path.join(dir, "web"), P, web: true, keep: true, many: 2 });
serveDesk({ desk: openDesk({ dir, P, writer: "looker" }), asks: "space.look", respond: ({ question, sends }) => shelf.look(question, sends) });
console.log("looking on the web only when a press is on the desk: " + dir);
