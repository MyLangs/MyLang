import { FunctionBuilder } from "../FunctionBuilder";
import { Environment } from "../../src/Environment";
import { type StmtType } from "../../src/ast/StmtType";
import { type Gen, park } from "../../src/runtime/coroutine";
import { runtime } from "../../src/runtime/Runtime";
import { BaseError } from "../../src/errors/BaseError";

/** Tasks parked in arrival order; `pass()` hands what they wait for to the first one. */
class Queue {
  private waiting: Array<() => void> = [];

  /**
   * Park until `pass()` picks this task. A task cancelled after it was picked, before it
   * ran again, never uses what it was handed: `giveBack` returns it.
   */
  *park(giveBack: () => void): Gen<void> {
    let picked = false;
    let resumed = false;

    try {
      yield park<void>((wake) => {
        const waiter = () => {
          picked = true;
          wake();
        };

        this.waiting.push(waiter);

        return () => {
          const index = this.waiting.indexOf(waiter);
          if (index !== -1) this.waiting.splice(index, 1);
        };
      });

      resumed = true;
    } finally {
      if (picked && !resumed) giveBack();
    }
  }

  /** Wake the first parked task; `false` when nobody waits. */
  pass(): boolean {
    const next = this.waiting.shift();

    if (!next) return false;

    next();
    return true;
  }
}

/** Every method of a `syncbox` value. */
abstract class SyncMember extends FunctionBuilder {
  constructor(args: any[], astArgs: StmtType[], environment: Environment) {
    super(args, astArgs, environment);
  }

  get pkgInfo() {
    return { name: "syncbox", path: __dirname };
  }

  /** A misuse of a lock, as a `SyncError` with its own code. */
  protected refuse(code: string, message: string): BaseError {
    return new BaseError(message, {
      name: "SyncError",
      code,
      files: [
        `${this.constructor.name} (${this.pkgInfo.path} mylang:${this.pkgInfo.name})`,
      ],
    });
  }
}

/**
 * `syncbox.Mutex()` - one task at a time. Only code that waits between reading and
 * writing shared data needs one: without a wait in between, no other task can run.
 */
class Mutex extends SyncMember {
  call() {
    const state = {
      locked: false,
      owner: null as unknown,
      queue: new Queue(),
    };

    const release = () => {
      state.owner = null;
      if (!state.queue.pass()) state.locked = false;
    };

    return {
      lock: class extends SyncMember {
        *call(): Gen<void> {
          const task = runtime.scheduler.currentTask;

          if (!state.locked) {
            state.locked = true;
            state.owner = task;
            return;
          }

          if (task && state.owner === task) {
            throw this.refuse(
              "MUTEX_REENTRANT",
              "This task already holds the Mutex: it is not reentrant, so a second lock() would wait for ever. Call unlock() first",
            );
          }

          yield state.queue.park(release);
          state.owner = task;
        }
      },
      unlock: class extends SyncMember {
        call(): void {
          if (!state.locked) {
            throw this.refuse(
              "MUTEX_NOT_LOCKED",
              "unlock() of a Mutex that is not locked",
            );
          }

          release();
        }
      },
      tryLock: class extends SyncMember {
        call(): boolean {
          if (state.locked) return false;

          state.locked = true;
          state.owner = runtime.scheduler.currentTask;
          return true;
        }
      },
      isLocked: class extends SyncMember {
        call(): boolean {
          return state.locked;
        }
      },
      [Environment.SymbolFormatedText]: "Mutex",
    };
  }
}

/** `syncbox.Semaphore(n)` - at most `n` tasks at a time. */
class Semaphore extends SyncMember {
  call() {
    const [size] = this.args;

    if (!Number.isSafeInteger(size) || size < 1) {
      throw this.refuse(
        "SEMAPHORE_SIZE",
        `Semaphore(n) needs a whole number of permits, 1 or more, got ${typeof size === "number" ? size : "a " + typeof size}`,
      );
    }

    const state = { free: size as number, held: 0, queue: new Queue() };

    const release = () => {
      state.held--;

      if (state.queue.pass()) {
        state.held++;
      } else {
        state.free++;
      }
    };

    const take = () => {
      if (state.free === 0) return false;

      state.free--;
      state.held++;
      return true;
    };

    return {
      acquire: class extends SyncMember {
        *call(): Gen<void> {
          if (take()) return;

          yield state.queue.park(release);
        }
      },
      release: class extends SyncMember {
        call(): void {
          if (state.held === 0) {
            throw this.refuse(
              "SEMAPHORE_RELEASE",
              "release() of a Semaphore with no permit taken: every release() follows an acquire()",
            );
          }

          release();
        }
      },
      tryAcquire: class extends SyncMember {
        call(): boolean {
          return take();
        }
      },
      available: class extends SyncMember {
        call(): number {
          return state.free;
        }
      },
      [Environment.SymbolFormatedText]: `Semaphore(${size})`,
    };
  }
}

/**
 * `syncbox.Once()` - `once.do(fn)` runs `fn` the first time only. A task that asks while
 * it runs waits for it, and every caller gets its result. If `fn` fails, the error goes
 * to the caller that ran it and the next `do` tries again.
 */
class Once extends SyncMember {
  call() {
    const state = {
      phase: "idle" as "idle" | "running" | "done",
      result: null as any,
      queue: new Queue(),
    };

    return {
      do: class extends SyncMember {
        *call(): Gen<any> {
          const [fn] = this.args;

          this.assertFunction(fn, "fn");

          while (state.phase === "running") {
            yield state.queue.park(() => {});
          }

          if (state.phase === "done") return state.result;

          state.phase = "running";

          try {
            state.result = yield this.executeCallback(fn, []);
            state.phase = "done";
          } finally {
            if (state.phase !== "done") state.phase = "idle";
            while (state.queue.pass());
          }

          return state.result;
        }
      },
      done: class extends SyncMember {
        call(): boolean {
          return state.phase === "done";
        }
      },
      [Environment.SymbolFormatedText]: "Once",
    };
  }
}

export { Mutex, Semaphore, Once };
