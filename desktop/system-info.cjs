'use strict';
// What this computer is, for the page's Storage and resources screen: processor, memory, and the disk that holds the app's data. Read only when asked.
const os = require('node:os');
const fs = require('node:fs');

function systemInfo(dir, { system = os, files = fs } = {}) {
  const cpus = system.cpus() || [];
  const out = { cores: cpus.length, cpu: String((cpus[0] && cpus[0].model) || '').trim(), memory: system.totalmem(), free: 0, total: 0 };
  try { const s = files.statfsSync(dir); out.free = s.bavail * s.bsize; out.total = s.blocks * s.bsize; } catch { /* an older Node: the disk is not said */ }
  return out;
}

module.exports = { systemInfo };
