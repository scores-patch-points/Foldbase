export const isMainThread = true, workerData = null, parentPort = null, threadId = 0;
export class Worker { constructor() { throw new Error('worker_threads: not here yet'); } }
export class MessageChannelShim {}
export default { isMainThread, workerData, parentPort, threadId, Worker };
