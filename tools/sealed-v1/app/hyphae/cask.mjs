// cask.mjs: the door to sealing bytes under a passphrase, to leave on a drive. Re-exported like agent.mjs, and not from index.mjs (the module lives in keys/, by its cell).
export { makeCask, openCask, ROUNDS } from '../keys/ins-figure/cask.mjs';
