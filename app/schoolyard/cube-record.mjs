// cube-record.mjs: the agent records each act in its own cube cell, on the shared log, in helix order. A cell is an
// operator at a depth (Ground, Figure, Pattern); a kind of entry has one cell, so a mislabelled act cannot be written.
// The one rule kept here: nothing is checked (EVA) that was not first said (DEF).
const OPS = ['NUL', 'SIG', 'INS', 'SEG', 'CON', 'SYN', 'DEF', 'EVA', 'REC'];
const DEPTHS = ['Ground', 'Figure', 'Pattern'];

export function createRecorder({ log, writer = 'prentice', run = new Date().toISOString() }) {
  const h = log.open('default', { writer });
  const declared = new Set();
  const said = new Set();   // ids of this run's expectations
  let n = 0;
  const write = (op, depth, body, of = []) => {
    if (!OPS.includes(op) || !DEPTHS.includes(depth)) throw new Error(`no such cell: ${op}·${depth}`);
    const kind = `prentice-${op.toLowerCase()}-${depth.toLowerCase()}`, cell = `${op}·${depth}`;
    if (!declared.has(kind)) {
      if (!log.hasKind(h, kind)) log.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${kind}`, body: { name: kind, cell } });
      declared.add(kind);
    }
    return log.weave(h, { cell, kind, addr: `run:${run}:${n++}`, body, ...(of.length ? { of } : {}) }).id;
  };
  return {
    record: (op, body, depth = 'Figure', of = []) => { if (op === 'EVA') throw new Error('a check goes through check(), with what was expected'); const id = write(op, depth, body, of); if (op === 'DEF') said.add(id); return id; },
    /** compare what was seen with what was said; refused without the saying */
    check: (expectation, body, depth = 'Figure') => { if (!said.has(expectation)) throw new Error('nothing was expected: no check without a DEF'); return write('EVA', depth, body, [expectation]); },
  };
}
