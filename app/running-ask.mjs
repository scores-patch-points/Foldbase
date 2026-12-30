// running-ask.mjs: seeing what runs on the person's OTHER devices, and stopping it there. It is a kind of work (work.mjs) that each device answers under a name of its own, so that it goes sealed to that one device
// and is answered by nobody else. running.mjs does the looking and the stopping, on the computer it is about.
//
// WHO MAY ASK. Only a device on the person's own list, whose own key signed that very request (engine.ownDevices, signedByOne), and only while nobody else is in the Foldbase and it is not said to be for others. It is asked
// again at every request. Any member may ask for a model; none may ask for this. A device that joined answers only once its person said there that the Foldbase is theirs (own-share.mjs).
// WHAT IS WRITTEN. A request and its answer are entries, sealed to the two devices, and a log keeps what it holds. So it is asked only when the person looks or presses, never on a timer, and an answer holds programs' names and
// figures, never the words after a name.
// Asked twice, a stop does nothing the second time: it names the program, its number and when it began.
import { ask, askable, deviceOf, WORK } from './infer.mjs';
import { nameOf } from './work.mjs';

const kindOf = (device) => ({ name: `running-${device}`, v: 1 }), HEAD = `${WORK}running-`;
export const isRunning = (model) => String(model).startsWith(HEAD);
/** what this device answers with: for work.mjs `doer`. `watcher`: running.mjs makeRunning, or the desktop app's way to it */
export const runningKind = (space, watcher) => ({ ...kindOf(deviceOf(space.writer)), run: (q) => watcher.ask(q) });
/** is this request from one of the person's own devices, with nobody else here? */
export function mayAsk(space, entry) {
  const d = space.ownDevices(); return !space.mirror && !d.others.length && space.audience() !== 'others' && space.onOwnList() && space.signedByOne(entry, d.own);
}
/** the other devices that can be looked at now */
export function runningOn(space) {
  if (space.ownDevices().others.length) return [];
  const said = new Set(space.view().filter((e) => e.op === 'infer-node=').map((e) => deviceOf(e.writer)));
  return [...said].filter((d) => askable(space, nameOf(kindOf(d))).some((n) => n.device === d && space.trustsDevice(n.card.pub)));
}
export async function askRunning(space, device, q, how = {}) { return JSON.parse((await ask(space, { waitMs: 45_000, ...how, prompt: JSON.stringify(q), model: nameOf(kindOf(device)) })).text); }
