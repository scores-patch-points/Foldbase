// commons-shadow.mjs: the engine-facing side of the commons trace. SHADOW ONLY: it records and compares; it never decides.
//
// Off by default (`openSpace({ commons: true })`). The engine tells it what happened on its own routes; `report()` gives this device's own standings. It lives
// apart from the log (as facade/marks.mjs keeps marks in `<log>.marks/`): it does not enlarge the log, change a fold or a position, or travel with anything.
//
// GUARD. Whatever happens inside the shadow, the engine must not feel it: `guard()` wraps every method so an exception is counted and swallowed. The gate for any
// adaptive feature is that the final state is identical with it on and off (pharos/lib/sig.mjs: "PHAROS_NO_SIG=1 ... changes no answer"); this is what lets that
// be tested with a shadow sabotaged on purpose (app/test/commons-gate.test.mjs).
import { makeTrace } from './commons-trace.mjs';
import { standingsOf } from './commons-standing.mjs';

export function makeShadow(opts) {
  const trace = makeTrace(opts);
  return {
    trace,
    listed: (uri, names, ms) => trace.listed(uri, names, ms),
    answered: (uri, ms) => trace.answered(uri, ms),
    pushed: (uri, name) => trace.pushed(uri, name),
    failed: (uri, err) => trace.failed(uri, err),
    report: () => standingsOf(trace),
    forget: () => trace.forget(),
  };
}

/** every method of a shadow, wrapped so it can never throw into the engine; `errors` counts what was swallowed */
export function guard(shadow) {
  const out = { errors: 0, inner: shadow };
  for (const k of ['listed', 'answered', 'pushed', 'failed', 'report', 'forget']) {
    const f = shadow && shadow[k];
    out[k] = typeof f === 'function' ? (...a) => { try { return f.apply(shadow, a); } catch (e) { out.errors++; return k === 'report' ? [] : undefined; } } : () => undefined;
  }
  return out;
}
