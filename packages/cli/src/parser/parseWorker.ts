/**
 * Worker-thread entry: parses batches of files off the main thread.
 * Spawned by `parseProjectFiles` for large cold runs.
 */
import { parentPort } from 'worker_threads';
import { failedContext, parseFileContent } from './astParser';

export interface ParseJob {
  id: number;
  items: { relPath: string; content: string; hash: string }[];
}

parentPort?.on('message', (job: ParseJob) => {
  const out = job.items.map((it) => {
    try {
      return parseFileContent(it.relPath, it.content, it.hash);
    } catch (e) {
      return failedContext(it.relPath, e);
    }
  });
  parentPort!.postMessage({ id: job.id, out });
});
