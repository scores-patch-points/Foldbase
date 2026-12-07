// dafthunk.mjs: Dafthunk's steps as ordinary Foldbase automation nodes. The engine and the steps are vendored (vendor/dafthunk);
// each node here runs one of their steps, so wiring, triggers, devices and the run log stay Foldbase's own.
// Their `fetch` step is left out: Foldbase has its own `http` node.
import { createRunner } from './vendor/dafthunk/anywhere.mjs';

const runner = createRunner({ place: typeof document === 'undefined' ? 'machine' : 'browser' });
const visible = (list) => (list || []).filter((p) => !p.hidden);
const slot = { x: 0, y: 0 };

// what a person typed in a field is text; what arrives on a wire is already a value
function typed(kind, text) {
  if (kind === 'number') { const n = Number(text); if (Number.isNaN(n)) throw new Error(`"${text}" is not a number`); return n; }
  if (kind === 'boolean') return text === true || text === 'true';
  if (kind === 'json' || kind === 'any') { try { return JSON.parse(text); } catch (e) { if (kind === 'any') return text; throw new Error('not valid JSON: ' + e.message); } }
  return text;
}

async function runStep(def, fields, inputs) {
  const filled = def.inputs.map((p) => {
    const wired = inputs[p.name], own = fields[p.name];
    const value = wired !== undefined ? wired : own !== undefined && own !== '' ? typed(p.type, own) : p.value;
    const { value: _, ...port } = p;
    return value === undefined ? port : { ...port, value: p.repeated && !Array.isArray(value) ? [value] : value };
  });
  const record = await runner.run({ id: 'step', name: def.name, trigger: 'manual', edges: [],
    nodes: [{ id: 'step', name: def.name, type: def.type, position: slot, inputs: filled, outputs: def.outputs }] });
  const done = record.nodeExecutions[0];
  if (!done || done.status !== 'completed') throw new Error((done && done.error) || record.error || 'the step did not finish');
  return done.outputs || {};
}

export const DAFTHUNK_NODES = {}, DAFTHUNK_RUNNERS = {};
for (const def of runner.steps()) {
  if (def.type === 'fetch') continue;
  const id = 'df:' + def.type;
  DAFTHUNK_NODES[id] = {
    label: def.name, note: def.description || '', from: 'dafthunk',
    in: visible(def.inputs).map((p) => p.name), out: visible(def.outputs).map((p) => p.name),
    fields: visible(def.inputs).map((p) => [p.name, p.type === 'json' ? 'textarea' : 'text', p.name]),
  };
  DAFTHUNK_RUNNERS[id] = ({ fields, inputs }) => runStep(def, fields, inputs);
}
