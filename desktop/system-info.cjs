'use strict';
// What this computer is, for the page's Storage and resources screen: processor, memory, and the disk that holds the app's data. Read only when asked.
const os = require('node:os');
const fs = require('node:fs');

const SYSTEMS = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
/** the name its owner gave this computer: a Mac keeps one apart from its network name */
function computerName(system = os, run = require('node:child_process').execFileSync) {
  if (system.platform() === 'darwin') try { const n = String(run('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })).trim(); if (n) return n; } catch { /* its network name stands */ }
  const h = String(system.hostname() || ''); return h.endsWith('.local') ? h.slice(0, -6) : h;
}

function systemInfo(dir, { system = os, files = fs } = {}) {
  const cpus = system.cpus() || [];
  const out = { cores: cpus.length, cpu: String((cpus[0] && cpus[0].model) || '').trim(), memory: system.totalmem(), free: 0, total: 0 };
  try { const s = files.statfsSync(dir); out.free = s.bavail * s.bsize; out.total = s.blocks * s.bsize; } catch { /* an older Node: the disk is not said */ }
  return out;
}

module.exports = { systemInfo, computerName, systemName: (p = process.platform) => SYSTEMS[p] || p };
