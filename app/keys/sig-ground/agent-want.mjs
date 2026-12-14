// agent-want.mjs: an outside agent says what it wants BEFORE it is given anything: who it is, what for, which tools, sealed or gated.
// SIG·Ground: attend to which part of the space is wanted (the Beacon's declaration; hyphae/test/reseal.test.mjs holds the key-wrapping half as a todo). It gives no access: only the owner's grant (agent-lease.mjs) does.
// A want with no purpose is refused. A purpose is words for the owner to read, not a rule the code checks.
export class LeaseError extends Error { constructor(code, message) { super(message); this.name = 'LeaseError'; this.code = code; } }
export const MODES = ['sealed', 'gated'];

export function want({ agent, purpose, tools = [], mode = 'gated' } = {}) {
  if (typeof agent !== 'string' || !agent.trim()) throw new LeaseError('SHAPE', 'an agent says who it is');
  if (typeof purpose !== 'string' || !purpose.trim()) throw new LeaseError('SHAPE', 'an agent says what it wants the space for');
  if (!MODES.includes(mode)) throw new LeaseError('SHAPE', `the mode is ${MODES.join(' or ')}`);
  if (!Array.isArray(tools) || tools.some((t) => typeof t !== 'string')) throw new LeaseError('SHAPE', 'tools is a list of names');
  return Object.freeze({ agent: agent.trim(), purpose: purpose.trim(), tools: Object.freeze([...tools]), mode });
}
