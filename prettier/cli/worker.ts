/** A worker thread of `pool.ts`: formats the files it is sent, one at a time. */

import { parentPort } from "node:worker_threads";
import { runTask, type Task } from "./task";

parentPort!.on("message", async (task: Task) =>
  parentPort!.postMessage(await runTask(task)),
);
