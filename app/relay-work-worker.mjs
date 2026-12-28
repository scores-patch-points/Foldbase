// relay-work-worker.mjs: a run of the work a put costs (relay-work.mjs), off the page. It is told what to hash and which numbers to try, and answers with the one that pays, or none.
import { search } from './relay-work.mjs';
onmessage = async ({ data: { head, bits, from, count } }) => postMessage(await search(head, bits, from, count));
