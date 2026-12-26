// for tests: the real command line with a person at it, who types WORDS (`_typed.mjs cli ...`), and the tools of a space this program holds itself, over MCP
// (`_typed.mjs mcp`). Neither is a door in the app: the shipped commands are app/connect/cli.mjs and mcp.mjs, and keeper.test.mjs is about those.
import { WORDS, ask } from './_words.mjs';
import { run } from '../connect/cli.mjs';
import { serve } from '../connect/mcp.mjs';
import { Session } from '../connect/session.mjs';
import { failed } from '../cli-start.mjs';

const [what, ...args] = process.argv.slice(2);
if (what === 'cli') run(args, { ask }).catch(failed('foldbase'));
else {
  console.log = console.info = console.debug = (...a) => process.stderr.write(`${a.join(' ')}\n`);
  let session; try { session = Session.fromEnv(process.env, { words: WORDS, ...(process.env.FOLDBASE_LEASE ? { leaseFile: process.env.FOLDBASE_LEASE } : {}) }); } catch (e) { process.stderr.write(`foldbase: ${e.message}\n`); process.exit(2); }
  const served = serve(session);
  if (session.hasSpace()) session.one(() => session.get()).catch((e) => process.stderr.write(`foldbase: ${e.message}\n`));
  await served; await session.close(); process.exit(0);
}
