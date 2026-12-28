// no-wasm.mjs: where the web view runs no WebAssembly (GrapheneOS with its WebView JIT off), libcurl runs as plain JavaScript (libcurl.asm.mjs). This stands in for the few parts of
// WebAssembly its loader asks for, and only where there is none. Slower: every byte of the sealed line is worked in the interpreter.
if (typeof globalThis.WebAssembly !== 'object') {
  const { default: build } = await import('./libcurl.asm.mjs');
  globalThis.WebAssembly = {
    Function: function (type, f) { return f; },   // a function put in the table needs no wrapping here
    RuntimeError: class extends Error {},
    instantiate: async (binary, imports) => ({ instance: { exports: build(imports) }, module: null }),
  };
}
