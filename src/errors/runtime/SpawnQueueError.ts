import { formatMessage } from "../utils";
import { BaseError } from "../BaseError";

enum SpawnQueueCodeError {
  ValueIsNotSpawn = "VALUE_IS_NOT_SPAWN",
  NotCalledSpawn = "NOT_CALLED_SPAWN",
  WaitNeedsTasks = "WAIT_NEEDS_TASKS",
  WaitEmpty = "WAIT_EMPTY",
  WaitTimeout = "WAIT_TIMEOUT",
  WaitAllFailed = "WAIT_ALL_FAILED",
}

const SpawnQueueMessageError = {
  [SpawnQueueCodeError.ValueIsNotSpawn]:
    "wait takes a task made by spawn, got ${type}",
  [SpawnQueueCodeError.NotCalledSpawn]:
    "When spawning, you must only provide functions, methods, block or calls to them",
  [SpawnQueueCodeError.WaitNeedsTasks]:
    "wait.${method} takes tasks made by spawn, got ${type}${at}",
  [SpawnQueueCodeError.WaitEmpty]:
    "wait.${method} needs at least one task: with none it would wait for ever",
  [SpawnQueueCodeError.WaitTimeout]:
    "The task did not finish in ${ms}ms, so it was cancelled",
  [SpawnQueueCodeError.WaitAllFailed]: "Every task failed: ${reasons}",
};

class SpawnQueueError extends BaseError {
  constructor(code: SpawnQueueCodeError, format?: Record<string, any>) {
    super(
      format
        ? formatMessage(SpawnQueueMessageError[code], format)
        : SpawnQueueMessageError[code],
      {
        code,
        name: "SpawnQueueError",
        ...(format?.files && { files: format.files }),
      },
    );
  }
}

export { SpawnQueueError, SpawnQueueCodeError, SpawnQueueMessageError };
