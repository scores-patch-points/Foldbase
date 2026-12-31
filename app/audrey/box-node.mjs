// One sandboxed node run in a process of its own, so that the caller is not blocked by it and the whole group
// (this, sandbox-exec, node and what the tests start) can be ended from outside. Started by tools.mjs under
// vendor/writer/audrey/turn/watch.pl:  node box-node.mjs <sandbox.mjs> <json {box, args, cwd, timeout}>
// The sandbox is tekne's, imported unchanged. Does NOT: decide anything or read any file of the repo itself.
import { pathToFileURL } from 'node:url';

const [where, job] = process.argv.slice(2);
const { node } = await import(pathToFileURL(where).href);
const { box, args, cwd, timeout } = JSON.parse(job);
const r = node(box, args, { cwd, timeout });
process.stdout.write(JSON.stringify({ status: r.status, signal: r.signal ?? null, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error?.code ?? null }));
