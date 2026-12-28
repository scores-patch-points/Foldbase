// place.mjs — the instance this door talks for. INSTANCE_ROOT names its folder (else the one it is run in). Everything about her is read from what its own start wrote under run/:
// the settings, the files each repo offers by role, and the settings every step is handed. This door locates no other repo: it is handed those.
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
export const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(process.env.INSTANCE_ROOT ?? process.cwd());
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "run", f), "utf8")); } catch (e) { if (e.code === "ENOENT") return {}; throw e; } };
export const cfg = read("config.json"), offers = read("offers.json");
if (process.env.ELINOR_DOOR) cfg.door = process.env.ELINOR_DOOR; // a trial, or a second instance on one machine, answers on its own port
/** a file offered for a role, loaded */
export const lib = (role) => { if (!offers[role]) throw new Error(`refused: nothing in this instance offers "${role}"`); return import(pathToFileURL(offers[role]).href); };
