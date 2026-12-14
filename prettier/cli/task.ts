/**
 * Formatting one file, from its options to what there is to say about it.
 *
 * A task and its outcome are plain data, so it makes no difference whether `runTask` is
 * called here or in a worker thread (`pool.ts`). It prints nothing but a formatted file:
 * what happened is returned, and reported in the order of the files.
 */

import fs from "node:fs";
import { pipeline } from "node:stream/promises";
import {
  createFormatStream,
  formatFile,
  checkFile,
  formatText,
  replaceIfChanged,
  toStdout,
  readText,
} from "../core/stream";
import { hasFileIgnore, type IgnoreEvent } from "../core/directives";
import { FormatSyntaxError } from "../core/tokenizer";
import { verifyEquivalent } from "../core/verify";
import { formatDocument } from "../documents/document";
import { type BlockProblem } from "../documents/markdown";
import { OptionError, type FileOptions } from "../config/options";
import { kindOf } from "./files";
import { type Mode } from "./report";

interface Task {
  mode: Mode;
  file: string;
  /** The file as messages call it: relative to the current directory. */
  name: string;
  /** The file relative to the project, as `include` names it. */
  relative: string;
  include: readonly string[];
  options: FileOptions;
  verify: boolean;
}

interface Outcome {
  /** `false` when it is not a kind of file that is formatted. */
  known: boolean;
  /** The file was changed, or is not formatted. */
  hit: boolean;
  /** What was kept as written, for the `[skip]` lines. */
  skipped: string[];
  /** Why it could not be formatted. */
  error: string | null;
}

/** Takes what is to be said about a part kept as written. */
type Skip = (message: string) => void;

/** The message for an error: a syntax error as `file:line:column: message`. */
function describeError(file: string, error: unknown): string {
  if (error instanceof FormatSyntaxError) return error.describe(file);
  if (error instanceof OptionError) return error.message;

  // Prettier's syntax errors carry their position, and a code frame after the first line
  const { message, loc } = error as {
    message?: string;
    loc?: { start?: { line: number; column: number } };
  };
  const first = String(message ?? error).split("\n", 1)[0];
  const at = loc?.start ? `:${loc.start.line}:${loc.start.column}` : "";

  return `${file}${at}: ${first}`;
}

/** Reports the parts of `name` kept as written by the ignore directives. */
const reportIgnore =
  (name: string, skip: Skip) =>
  (event: IgnoreEvent): void => {
    if (event.kind === "file") skip(`${name}: file ignored`);
    else if (event.kind === "line") skip(`${name}:${event.line}: line ignored`);
    else skip(`${name}:${event.startLine}-${event.endLine}: block ignored`);
  };

/** Reports the code blocks of the Markdown file `name` kept as written. */
const reportBlock =
  (name: string, skip: Skip) =>
  ({ line, message }: BlockProblem): void =>
    skip(`${name}:${line}: code block kept as written: ${message}`);

/** Format a MyLang file, streamed; returns whether it was changed or is not formatted. */
async function runMyLang(
  { mode, file, name, options, verify }: Task,
  skip: Skip,
): Promise<boolean> {
  if (verify) {
    const original = await readText(file);

    if (!hasFileIgnore(original)) {
      const problem = verifyEquivalent(original, formatText(original, options));

      if (problem) throw new Error(`--verify: ${problem}`);
    }
  }

  const onIgnore = reportIgnore(name, skip);

  switch (mode) {
    case "write":
      return formatFile(file, options, onIgnore);
    case "check":
    case "list":
      return !(await checkFile(file, options, onIgnore));
    case "print":
      await pipeline(
        fs.createReadStream(file),
        createFormatStream(options, onIgnore),
        toStdout,
      );
      return false;
  }
}

/** Format a Markdown or Prettier file; returns whether it was changed or is not formatted. */
async function runDocument(
  { mode, file, name, options }: Task,
  kind: "markdown" | "external",
  skip: Skip,
): Promise<boolean> {
  const original = await readText(file);
  const formatted = await formatDocument(
    original,
    file,
    kind,
    options,
    reportBlock(name, skip),
  );

  switch (mode) {
    case "write":
      return (
        formatted !== original &&
        replaceIfChanged(file, (temporary) =>
          fs.promises.writeFile(temporary, formatted),
        )
      );
    case "check":
    case "list":
      return formatted !== original;
    case "print":
      process.stdout.write(formatted);
      return false;
  }
}

/** Format the file of `task` the way its kind asks for; never throws. */
async function runTask(task: Task): Promise<Outcome> {
  const outcome: Outcome = {
    known: true,
    hit: false,
    skipped: [],
    error: null,
  };
  const skip: Skip = (message) => outcome.skipped.push(message);

  try {
    const kind = await kindOf(
      task.file,
      task.relative,
      task.include,
      task.options,
    );

    if (kind === null) outcome.known = false;
    else
      outcome.hit =
        kind === "mylang"
          ? await runMyLang(task, skip)
          : await runDocument(task, kind, skip);
  } catch (error) {
    outcome.error = describeError(task.name, error);
  }

  return outcome;
}

export {
  runTask,
  describeError,
  reportIgnore,
  reportBlock,
  type Task,
  type Outcome,
};
