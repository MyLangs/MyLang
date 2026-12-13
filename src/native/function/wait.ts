import { Spawn } from "../../runtime/Spawn";
import { Environment } from "../../Environment";
import { type StmtType } from "../../ast/StmtType";
import { FunctionBuilder } from "../../../library/FunctionBuilder";
import {
  SpawnQueueError,
  SpawnQueueCodeError,
} from "../../errors/runtime/SpawnQueueError";
import { type Gen, park } from "../../runtime/coroutine";
import { runtime } from "../../runtime/Runtime";
import { isTypeArgs } from "../../../library/utils/utils";

abstract class WaitBuilder extends FunctionBuilder {
  /** The name after `wait.`, for messages. */
  protected abstract readonly method: string;

  constructor(args: any[], astArgs: StmtType[], environment: Environment) {
    super(args, astArgs, environment);
  }

  get pkgInfo() {
    return {
      name: "wait",
      path: __dirname,
    };
  }

  protected refuse(code: SpawnQueueCodeError, format: Record<string, any>) {
    return new SpawnQueueError(code, {
      method: this.method,
      ...format,
      files: this.environment.get("import").paths,
    });
  }

  /** The tasks of `wait.x([a, b])` or `wait.x(a, b)`; `atLeastOne` for those that pick one. */
  protected collect(atLeastOne = false): Spawn<any>[] {
    const list: any[] =
      this.args.length === 1 && Array.isArray(this.args[0])
        ? this.args[0]
        : this.args;

    if (atLeastOne && list.length === 0) {
      throw this.refuse(SpawnQueueCodeError.WaitEmpty, {});
    }

    return list.map((value, index) => this.task(value, ` (index ${index})`));
  }

  protected task(value: any, at = ""): Spawn<any> {
    const handler = value?.[Environment.SpawnQueueSymbol];

    if (!(handler instanceof Spawn)) {
      throw this.refuse(SpawnQueueCodeError.WaitNeedsTasks, {
        type: isTypeArgs(value),
        at,
      });
    }

    return handler;
  }

  /** Park until `pick` chooses a settled task (it is asked again after each one settles). */
  protected *first(
    tasks: Spawn<any>[],
    pick: (task: Spawn<any>, settled: number) => boolean,
  ): Gen<Spawn<any> | null> {
    return yield park<Spawn<any> | null>((wake) => {
      let settled = 0;
      let done = false;

      const unsubscribe = tasks.map((task) =>
        task.onSettled(() => {
          if (done) return;

          settled++;

          if (pick(task, settled)) {
            done = true;
            wake(task);
          } else if (settled === tasks.length) {
            done = true;
            wake(null);
          }
        }),
      );

      return () => unsubscribe.forEach((off) => off());
    });
  }
}

/** `wait.all(tasks)` - every result in order; the first failure cancels the rest. */
class allWait extends WaitBuilder {
  protected readonly method = "all";

  *call(): Gen<any[]> {
    const tasks = this.collect();
    const results: any[] = [];

    for (let i = 0; i < tasks.length; i++) {
      const handler = tasks[i]!;

      yield handler.join();

      if (handler.error) {
        for (const rest of tasks.slice(i)) rest.cancel();

        (handler.error as any).cause = { index: i };
        (handler.error as any).message += ` (index ${i})`;
        throw handler.error;
      }

      results.push(handler.result);
    }

    return results;
  }
}

/** `wait.race(tasks)` - the first to finish, success or failure; the others are cancelled. */
class raceWait extends WaitBuilder {
  protected readonly method = "race";

  *call(): Gen<any> {
    const tasks = this.collect(true);
    const winner = (yield this.first(tasks, () => true))!;

    for (const task of tasks) task.cancel();

    if (winner.error) throw winner.error;

    return winner.result;
  }
}

/** `wait.any(tasks)` - the first success; the others are cancelled. Fails only if all do. */
class anyWait extends WaitBuilder {
  protected readonly method = "any";

  *call(): Gen<any> {
    const tasks = this.collect(true);
    const winner = yield this.first(
      tasks,
      (task) => task.status === "fulfilled",
    );

    if (!winner) {
      throw this.refuse(SpawnQueueCodeError.WaitAllFailed, {
        reasons: tasks
          .map((task) =>
            task.status === "cancelled"
              ? "cancelled"
              : ((task.error as Error)?.message ?? String(task.error)),
          )
          .join("; "),
      });
    }

    for (const task of tasks) task.cancel();

    return winner.result;
  }
}

/** `wait.allSettled(tasks)` - how each one ended; never throws. */
class allSettledWait extends WaitBuilder {
  protected readonly method = "allSettled";

  *call(): Gen<any[]> {
    const tasks = this.collect();
    const results: Record<string, any>[] = [];

    for (const task of tasks) {
      yield task.join();

      if (task.error) {
        results.push({
          status: task.status,
          reason: (task.error as Error).message,
          error: task.error,
        });
        continue;
      }

      results.push({ status: task.status, value: task.result });
    }

    return results;
  }
}

/**
 * `wait.timeout(task, ms)` - its result if it finishes in time; otherwise the task is
 * cancelled and a `WAIT_TIMEOUT` error is thrown. A failure of the task is thrown as is.
 */
class timeoutWait extends WaitBuilder {
  protected readonly method = "timeout";

  *call(): Gen<any> {
    const [value, ms] = this.args;
    const task = this.task(value);

    this.assertNumber(ms, "ms");

    if (ms < 0) {
      throw this.throwErrorFormatters(
        new Error(`wait.timeout needs 0 or more milliseconds, got ${ms}`),
      );
    }

    const finished: boolean = yield park<boolean>((wake) => {
      const stopTimer = runtime.scheduler.after(ms, () => wake(false));
      const unsubscribe = task.onSettled(() => {
        stopTimer();
        wake(true);
      });

      return () => {
        stopTimer();
        unsubscribe();
      };
    });

    if (!finished) {
      task.cancel();
      throw this.refuse(SpawnQueueCodeError.WaitTimeout, { ms });
    }

    if (task.error) throw task.error;

    return task.result;
  }
}

/**
 * `for (var done in wait.each(tasks))` - each task as it finishes, fastest first:
 * `{ index, status, result, error }`. A failure is an item, not a throw; leaving the
 * loop early leaves the remaining tasks running.
 */
class eachWait extends WaitBuilder {
  protected readonly method = "each";

  call() {
    const tasks = this.collect();

    return {
      *[Environment.SymbolCoIterator](
        visit: (value: any) => Gen<boolean | void>,
      ): Gen<void> {
        const finished: number[] = [];
        let notify: (() => void) | null = null;

        const unsubscribe = tasks.map((task, index) =>
          task.onSettled(() => {
            finished.push(index);
            notify?.();
          }),
        );

        try {
          for (let delivered = 0; delivered < tasks.length; delivered++) {
            if (finished.length === 0) {
              yield park<void>((wake) => {
                notify = () => {
                  notify = null;
                  wake();
                };

                return () => {
                  notify = null;
                };
              });
            }

            const index = finished.shift()!;
            const task = tasks[index]!;
            const item = {
              index,
              status: task.status,
              result: task.result,
              error: task.error,
            };

            if ((yield visit(item)) === false) return;
          }
        } finally {
          unsubscribe.forEach((off) => off());
        }
      },
      [Environment.SymbolFormatedText]: `wait.each { ${tasks.length} tasks }`,
    };
  }
}

export { allWait, raceWait, allSettledWait, anyWait, timeoutWait, eachWait };
