// Reads the TAP that `node --test --test-reporter=tap` prints: how many tests passed and failed, and for
// each failing test its name, where it is, the error and the stack. Paths inside `root` are made
// repo-relative so the same failure reads the same in every sandbox folder.
// Does NOT: run anything, or understand TAP from other runners beyond the ok / not ok lines.
const unquote = (v) => (/^'.*'$/s.test(v) ? v.slice(1, -1).replace(/''/g, "'") : /^".*"$/s.test(v) ? v.slice(1, -1) : v);

export function parseTap(stdout, root = '') {
  const strip = (s) => (root ? s.split(`file://${root}/`).join('').split(`${root}/`).join('') : s);
  const lines = strip(String(stdout ?? '')).split('\n');
  const summary = {}, failing = [];
  let okLines = 0, notOkLines = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sum = /^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/.exec(line);
    if (sum) { summary[sum[1]] = Number(sum[2]); continue; }
    const t = /^(\s*)(not ok|ok) \d+(?: - (.*))?$/.exec(line);
    if (!t) continue;
    const directive = /\s# (SKIP|TODO)\b/i.test(t[3] ?? '');
    if (t[2] === 'ok') { if (!t[1] && !directive) okLines++; continue; }
    if (!t[1] && !directive) notOkLines++;
    // the yaml block under a failing test
    const pad = t[1] + '  ', fields = {};
    if (lines[i + 1] === pad + '---') {
      let j = i + 2, key = null;
      for (; j < lines.length && lines[j] !== pad + '...'; j++) {
        const kv = lines[j].startsWith(pad) && /^([A-Za-z_]\w*):(?: (.*))?$/.exec(lines[j].slice(pad.length));
        if (kv) { key = kv[1]; fields[key] = kv[2] === '|-' || kv[2] === '|' || kv[2] == null ? '' : unquote(kv[2]); }
        else if (key) fields[key] += (fields[key] ? '\n' : '') + lines[j].slice(pad.length + 2);
      }
      i = j;
    }
    if (fields.failureType === 'subtestsFailed') continue; // a suite that failed because a test in it did
    const where = /^(.*):(\d+):(\d+)$/.exec(fields.location ?? '');
    failing.push({ name: (t[3] ?? '').replace(/\s# .*$/, ''), file: where ? where[1] : null, line: where ? Number(where[2]) : null,
      error: fields.error ?? '', errorName: fields.name ?? '', code: fields.code ?? '', failureType: fields.failureType ?? '', stack: fields.stack ?? '',
      expected: fields.expected, actual: fields.actual, operator: fields.operator });
  }
  const counted = 'tests' in summary;
  const pass = counted ? summary.pass ?? 0 : okLines;
  const fail = counted ? (summary.fail ?? 0) + (summary.cancelled ?? 0) : notOkLines;
  return { counted, tests: counted ? summary.tests : okLines + notOkLines, pass, fail, failing, text: lines.join('\n') };
}
