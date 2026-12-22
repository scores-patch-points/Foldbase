// agent.mjs: the ONE door hyphae offers for showing content to an outside agent (a model provider, an MCP client, the HTTP API): what an agent may see (the lease), what it is
// shown (the gate: names become stand-ins, free text is withheld unless the field is opened), and what it keeps (a workspace sealed at rest). Hyphae decides who can read bytes;
// an app decides what the bytes mean, so the three pieces stay where the cube map puts them and nothing is written twice: this file only re-exports them, and
// test/hyphae-agent-door.test.mjs fails if a name here is anything but the module's own export.
//
// Why a door and not a move: `test/keys-map.test.mjs` holds the owner's rule that the folder of a key module is its cell on the EO cube (lease DEF·Pattern, gate SEG·Ground, seal INS·Figure),
// and about twenty files and `map-data.mjs` name those paths. Moving the three files under hyphae/ breaks that rule; whether to give it up is the owner's call (PRIVATE-RATCHET.md).
export { grant, revoke, check, live, narrow, within, fromLines, LeaseError, READ_TOOLS } from '../keys/def-pattern/agent-lease.mjs';
export { makeGate, gateFs, kindOf, conforms, WITHHELD, PLAIN, PII } from '../keys/seg-ground/agent-gate.mjs';
export { sealed, sealBytes, openBytes } from '../keys/ins-figure/agent-seal.mjs';
