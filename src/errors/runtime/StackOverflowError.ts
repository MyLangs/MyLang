import { formatMessage } from "../utils";
import { BaseError } from "../BaseError";

enum StackOverflowCodeError {
  StackOverflow = "STACK_OVERFLOW",
}

const StackOverflowMessageError = {
  [StackOverflowCodeError.StackOverflow]:
    "Maximum call depth of ${limit} exceeded. Raise it with --max-depth",
};

class StackOverflowError extends BaseError {
  constructor(limit: number) {
    super(
      formatMessage(
        StackOverflowMessageError[StackOverflowCodeError.StackOverflow],
        {
          limit,
        },
      ),
      {
        code: StackOverflowCodeError.StackOverflow,
        name: "StackOverflowError",
      },
    );
  }
}

export { StackOverflowError, StackOverflowCodeError };
