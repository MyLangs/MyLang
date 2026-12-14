/**
 * Formatting many files at once, in worker threads.
 *
 * Nearly all the time of a run goes into Prettier parsing and printing TypeScript,
 * Markdown and the like, one processor busy and the rest idle. A thread has to load
 * Prettier for itself first, so there are only as many as the files are worth: a few
 * files, or a project of `.ml` files alone, are formatted right here.
 */

import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { runTask, type Outcome, type Task } from "./task";
import { MaxThreads, MyLangCost, ThreadCost } from "../config/constants";

/** How many threads `tasks` are worth, at most `jobs`; 1 is none but this one. */
function threadsFor(tasks: readonly Task[], jobs: number | null): number {
  const cost = tasks.reduce(
    (sum, { file, options }) =>
      sum + (file.endsWith(".ml") ? MyLangCost : options.external ? 1 : 0),
    0,
  );
  const most = jobs ?? Math.min(os.availableParallelism(), MaxThreads);

  return Math.max(1, Math.min(most, Math.floor(cost / ThreadCost)));
}

/** Threads that take the next file as soon as they are done with one. */
class Pool {
  private readonly idle: Worker[] = [];
  private readonly waiting: (() => void)[] = [];
  private started = 0;

  constructor(private readonly size: number) {}

  /** Format the file of `task` in the first thread that is free. */
  async run(task: Task): Promise<Outcome> {
    while (this.idle.length === 0 && this.started >= this.size)
      await new Promise<void>((resolve) => this.waiting.push(resolve));

    const worker = this.idle.pop() ?? this.start();

    return new Promise((resolve) => {
      const finish = (outcome: Outcome): void => {
        this.waiting.shift()?.();
        resolve(outcome);
      };
      const done = (outcome: Outcome): void => {
        worker.off("error", broken);
        this.idle.push(worker);
        finish(outcome);
      };
      // the thread itself broke, out of memory say: the next file gets a new one
      const broken = ({ message }: Error): void => {
        worker.off("message", done);
        this.started--;
        finish({
          known: true,
          hit: false,
          skipped: [],
          error: `${task.name}: ${message}`,
        });
      };

      worker.once("message", done);
      worker.once("error", broken);
      worker.postMessage(task);
    });
  }

  private start(): Worker {
    this.started++;

    return new Worker(path.join(__dirname, "worker.js"));
  }

  async close(): Promise<void> {
    await Promise.all(this.idle.map((worker) => worker.terminate()));
  }
}

/** The outcome of every task, in order, each as soon as it and those before it are done. */
async function* runTasks(
  tasks: readonly Task[],
  jobs: number | null,
): AsyncGenerator<[Task, Outcome]> {
  const threads = threadsFor(tasks, jobs);

  if (threads === 1) {
    for (const task of tasks) yield [task, await runTask(task)];
    return;
  }

  const pool = new Pool(threads);

  try {
    const outcomes = tasks.map((task) => pool.run(task));

    for (const [i, task] of tasks.entries()) yield [task, await outcomes[i]!];
  } finally {
    await pool.close();
  }
}

export { runTasks };
