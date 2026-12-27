// work.mjs: work shared between the devices of a space. It goes the way a question to a model goes (infer.mjs): sealed to one device, claimed once, answered in the log.
//   a kind of work: { name, v, run(input) -> output }      input and output are JSON. The same input must give the same output: it may be run twice. `v` changes when the code does
//   doer([kind, ...], runtime?)                            what this device can do, for infer.mjs's serve(); `runtime`: a model it serves as well
//   await share(space, kind, inputs)                       -> outputs in order; done here and on the person's other devices at once
// No code travels: a device does only the kinds its own person put on it. Work goes only to devices this person trusts; with none, all of it is done here.
// Worth it for much computing on little data: a request carries at most infer.mjs's maxPrompt characters, and a trip takes seconds.
import { ask, askable, isWork, T, WORK } from './infer.mjs';

export const nameOf = ({ name, v }) => `${WORK}${name}@${v}`;

export function doer(kinds, runtime = null) {
  const can = new Map(kinds.map((k) => [nameOf(k), k]));
  return {
    kind: 'work', url: runtime?.url, get def() { return runtime?.def || ''; }, windows: () => (runtime?.windows ? runtime.windows() : {}),
    async models(o) { let models = []; if (runtime) try { models = await runtime.models(o); } catch (e) { if (!can.size) throw e; } return [...models.filter((m) => !isWork(m)), ...can.keys()]; },   // a model that is down does not stop the work
    async generate(req) {
      if (!isWork(req.model)) { if (!runtime) throw new Error('no model here'); return runtime.generate(req); }
      const text = JSON.stringify(await can.get(req.model).run(JSON.parse(req.prompt)));
      if (text === undefined || text.length > T.maxPrompt) throw new Error('the output is not something one answer can carry');
      return { text, model: req.model };
    },
  };
}

/** `report(where)` is told who did each: a device's name, or 'here' */
export async function share(space, kind, inputs, { report = () => {}, signal = null, ...how } = {}) {
  const name = nameOf(kind), out = new Array(inputs.length), done = new Set(), away = new Map(), queue = inputs.map((_, i) => i);   // away: what another device has now -> how to call it off
  try { await space.syncOnce?.(); } catch { /* offline: by what is known here */ }
  const others = askable(space, name).filter((n) => space.trustsDevice(n.card.pub));
  const finish = (i, v, where) => { if (done.has(i)) return; done.add(i); out[i] = v; report(where); away.get(i)?.abort(); };
  const lane = async () => {   // one for each other device; it ends at the first failure, and what it had is done here
    while (queue.length && !signal?.aborted) {
      const i = queue.shift(), prompt = JSON.stringify(inputs[i]);
      if (prompt.length > T.maxPrompt) { queue.push(i); if (queue.every((k) => JSON.stringify(inputs[k]).length > T.maxPrompt)) return; continue; }
      const off = new AbortController(); away.set(i, off);
      try { const a = await ask(space, { ...how, prompt, model: name, signal: off.signal }); finish(i, JSON.parse(a.text), a.node); } catch { if (!done.has(i)) { queue.unshift(i); return; } } finally { away.delete(i); }
    }
  };
  const lanes = others.map(lane);
  try {
    while (done.size < inputs.length) {
      if (signal?.aborted) throw Object.assign(new Error('stopped'), { code: 'ABORTED' });
      const i = queue.shift() ?? [...away.keys()].find((k) => !done.has(k));   // nothing left to begin: what is still away is done here too, and the first answer counts
      if (i !== undefined) finish(i, await kind.run(inputs[i]), 'here');
      await new Promise((r) => setTimeout(r, 0));   // the lanes get their turn
    }
  } finally { queue.length = 0; for (const off of away.values()) off.abort(); await Promise.all(lanes); }
  return out;
}
