// hyphae: the substrate. How devices become nodes, nodes become accounts, accounts share pockets, and sealed bytes travel over anything that can hold them.
// This file is the door: the seam test (test/seam.test.mjs) fails if anything reachable from it names a Foldbase file.
export * from './account.mjs';
export * from './commons.mjs';
export * from './pair.mjs';
export * from './kinds.mjs';
export * from './access-journal.mjs';
export * from './bulk.mjs';
export * from './latest.mjs';
export * from './prune.mjs';
export * as splice from './splice.mjs';   // a namespace: its names (problem, isHalf, ...) are also account.mjs's and pair.mjs's
export * from './recovery.mjs';
export * from './rules.mjs';
export * from './wake.mjs';
export * from './transport.mjs';
export * from './node.mjs';
