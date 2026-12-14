import { BaseError } from "./BaseError";

/**
 * What the engine says when interpreter code meets a value it did not expect:
 * `Cannot read properties of null (reading 'length')`, `text.slice is not a function`.
 * It describes JavaScript, not the program, and always has the same reason.
 */
const EngineText =
  /Cannot (?:read|set) propert(?:y|ies) of .*|Cannot destructure .*|Cannot convert (?:undefined or null|object|a Symbol) .*|Cannot use 'in' operator .*|[^\s:]+ is not (?:a function|iterable|a constructor|an iterator)\b.*|Iterator value .*|Class constructor .*|(?:The )?\S+ argument must be .*instance of .*|Reflect\.\w+ .*|Object prototype may only .*/s;

const PlainText = "an argument is missing or has the wrong type";

/** `message` with the engine's own words replaced by the reason they stand for. */
function plainMessage(message: string): string {
  return message.replace(EngineText, PlainText);
}

/**
 * An error as the program may see it. Errors of the language are returned as they are, and
 * so is a host error that speaks of the program's world (`ENOENT`, "out of range").
 */
function plainError(error: any, where?: string): any {
  if (error instanceof BaseError || !(error instanceof Error)) return error;

  const message = plainMessage(error.message);

  if (message === error.message) return error;

  return new BaseError(message, {
    name: error.name,
    files: where ? [where] : [],
  });
}

export { plainError, plainMessage };
