"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Worker-thread entry: parses batches of files off the main thread.
 * Spawned by `parseProjectFiles` for large cold runs.
 */
const worker_threads_1 = require("worker_threads");
const astParser_1 = require("./astParser");
worker_threads_1.parentPort?.on('message', (job) => {
    const out = job.items.map((it) => {
        try {
            return (0, astParser_1.parseFileContent)(it.relPath, it.content, it.hash);
        }
        catch (e) {
            return (0, astParser_1.failedContext)(it.relPath, e);
        }
    });
    worker_threads_1.parentPort.postMessage({ id: job.id, out });
});
//# sourceMappingURL=parseWorker.js.map