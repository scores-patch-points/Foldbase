import { readFileSync } from './rfs.mjs';
export const createRequire = () => (file) => { const module = { exports: {} }; new Function('module', 'exports', readFileSync(String(file), 'utf8'))(module, module.exports); return module.exports; };
export const registerHooks = () => {}, syncBuiltinESMExports = () => {};
export default { createRequire, registerHooks, syncBuiltinESMExports };
