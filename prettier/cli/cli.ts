/**
 * `mylang prettier [paths...]` - see prettier/README.md.
 *
 * Exit codes, as Prettier uses them:
 *   0  everything is formatted (or was just formatted)
 *   1  `--check` / `--list-different` found files that are not
 *   2  something could not be formatted at all (a syntax error, a bad option, a missing file)
 */

import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createFormatStream, toStdout, decodeText } from "../core/stream";
import { formatDocument } from "../documents/document";
import { selectFiles, isIgnored, kindOf } from "./files";
import { Cache } from "./cache";
import { runTasks } from "./pool";
import {
  describeError,
  reportBlock,
  reportIgnore,
  type Outcome,
  type Task,
} from "./task";
import { Reporter, type Mode } from "./report";
import {
  loadConfig,
  readOptions,
  readJobs,
  optionsFor,
  relativeTo,
  type FileOptions,
} from "../config/options";
import { paintText } from "../../src/output/colors";
import { OpenFiles, OptionFlags } from "../config/constants";

interface PrettierFlags {
  write?: boolean;
  check?: boolean;
  listDifferent?: boolean;
  stdin?: boolean;
  stdinFilepath?: string;
  verify?: boolean;
  config?: string | boolean;
  indent?: string;
  useTabs?: boolean;
  printWidth?: string;
  quote?: string;
  bracketSpacing?: boolean;
  maxBlankLines?: string;
  endOfLine?: string;
  finalNewline?: boolean;
  wrap?: string;
  requirePragma?: boolean;
  insertPragma?: boolean;
  external?: boolean;
  markdown?: boolean;
  output?: string;
  gitignore?: boolean;
  cache?: boolean;
  jobs?: string;
}

/** `name` was given on the command line (not just defaulted by commander)? */
type GivenOnCommandLine = (name: keyof PrettierFlags) => boolean;

/**
 * The settings for this run: defaults, then the config file (with its overrides, applied
 * per file), then the flags - kept apart in `flagOptions`, since they win over overrides.
 */
function resolveConfig(flags: PrettierFlags, given: GivenOnCommandLine) {
  const loaded = loadConfig(
    process.cwd(),
    typeof flags.config === "string" ? flags.config : null,
    flags.config !== false,
  );

  const fromFlags: Record<string, unknown> = {};

  for (const name of OptionFlags)
    if (given(name)) fromFlags[name] = flags[name];

  for (const name of ["output", "gitignore", "cache"] as const)
    if (given(name)) fromFlags[name] = flags[name];

  const { output, gitignore, cache, ...flagOptions } = readOptions(
    fromFlags,
    "the command line",
  );

  return {
    ...loaded,
    config: {
      ...loaded.config,
      ...(output && { output }),
      ...(gitignore !== undefined && { gitignore }),
      ...(cache !== undefined && { cache }),
    },
    jobs: flags.jobs === undefined ? null : readJobs(flags.jobs),
    flagOptions: flagOptions as Partial<FileOptions>,
  };
}

const relative = (file: string): string =>
  relativeTo(process.cwd(), file) || file;

// Diagnostics always go to stderr: --list-different and stdout formatting
// must keep their stdout machine-readable.
const skip = (message: string): void =>
  console.error(paintText("90", `[skip] ${message}`));

/** Print `[error] message`; returns exit code 2. */
function fail(message: string): number {
  console.error(paintText("31", `[error] ${message}`));

  return 2;
}

/** What the flags ask for: `write`, `check`, `list` or `print` (the default). */
function modeOf(flags: PrettierFlags): Mode {
  if (flags.write) return "write";
  if (flags.check) return "check";
  if (flags.listDifferent) return "list";

  return "print";
}

/**
 * Standard input to standard output. MyLang source is streamed end to end; with
 * `--stdin-filepath` the input is treated as that file would be (it need not exist): its
 * kind, its overrides, and left as it is when it is ignored or of no known kind.
 */
async function runStdin(
  filepath: string | undefined,
  { config, root, flagOptions }: ReturnType<typeof resolveConfig>,
): Promise<number> {
  const name = filepath ?? "<stdin>";

  try {
    const options = filepath
      ? optionsFor(filepath, config, root, flagOptions)
      : { ...config, ...flagOptions };
    const inProject = filepath ? relativeTo(root, filepath) : "";
    const kind = !filepath
      ? "mylang"
      : isIgnored(inProject, config, false)
        ? null
        : await kindOf(filepath, inProject, config.include, options);

    if (kind === null) {
      skip(`${name}: ignored, or not a kind of file this formats`);
      await toStdout(process.stdin);
    } else if (kind === "mylang") {
      await pipeline(
        process.stdin,
        createFormatStream(options, reportIgnore(name, skip)),
        toStdout,
      );
    } else {
      const text = await readStream(process.stdin);

      process.stdout.write(
        await formatDocument(
          text,
          path.resolve(filepath!),
          kind,
          options,
          reportBlock(name, skip),
        ),
      );
    }

    return 0;
  } catch (error) {
    return fail(describeError(name, error));
  }
}

/** Everything `source` holds, as text. */
async function readStream(source: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of source) chunks.push(Buffer.from(chunk));

  return decodeText(Buffer.concat(chunks));
}

/** `runTasks`, only for the files `cache` does not know; the order stays that of `tasks`. */
async function* runCached(
  tasks: readonly Task[],
  jobs: number | null,
  cache: Cache,
): ReturnType<typeof runTasks> {
  const found: (Outcome | null)[] = [];

  // a few at a time: a system lets only so many files be open at once
  for (let i = 0; i < tasks.length; i += OpenFiles)
    found.push(
      ...(await Promise.all(
        tasks.slice(i, i + OpenFiles).map((task) => cache.find(task)),
      )),
    );

  const rest = runTasks(
    tasks.filter((_, i) => found[i] === null),
    jobs,
  );

  for (const [i, task] of tasks.entries()) {
    const known = found[i];

    if (known) {
      yield [task, known];
      continue;
    }

    const next = await rest.next();

    if (next.done) break;

    cache.add(...next.value);
    yield next.value;
  }

  // lets `rest` stop its threads
  await rest.next();
  await cache.save();
}

/** `mylang prettier`: format, check or print `targets`; returns the exit code. */
async function runPrettier(
  targets: string[],
  flags: PrettierFlags,
  given: GivenOnCommandLine,
): Promise<number> {
  let resolved;

  try {
    resolved = resolveConfig(flags, given);
  } catch (error) {
    return fail((error as Error).message);
  }

  const { config, root, flagOptions, jobs } = resolved;

  if (
    [flags.write, flags.check, flags.listDifferent].filter(Boolean).length > 1
  )
    return fail("--write, --check and --list-different cannot be combined");

  if (flags.stdin || flags.stdinFilepath)
    return runStdin(flags.stdinFilepath, resolved);

  const mode = modeOf(flags);
  const reporter = new Reporter(mode, config.output);
  const tasks: Task[] = [];
  const named = new Set<Task>();

  try {
    for await (const selected of selectFiles(targets, root, config)) {
      const { file } = selected;
      const task: Task = {
        mode,
        file,
        name: relative(file),
        relative: relativeTo(root, file),
        include: config.include,
        options: optionsFor(file, config, root, flagOptions),
        verify: Boolean(flags.verify),
      };

      tasks.push(task);
      if (selected.named) named.add(task);
    }

    // files printed to standard output are written by one thread, in order
    const outcomes =
      mode === "print"
        ? runTasks(tasks, 1)
        : config.cache
          ? runCached(tasks, jobs, new Cache(root))
          : runTasks(tasks, jobs);

    for await (const [task, outcome] of outcomes) {
      outcome.skipped.forEach(skip);

      if (outcome.error !== null) reporter.failed(task.name, outcome.error);
      else if (outcome.known) reporter.file(task.name, outcome.hit);
      else if (named.has(task))
        skip(
          `${task.name}: not a kind of file this formats (list it in "include" to format it as MyLang)`,
        );
    }
  } catch (error) {
    return fail(describeError(targets.join(" ") || ".", error));
  }

  if (reporter.total === 0) return fail("no files to format");

  reporter.finish();

  if (reporter.failures > 0) return 2;

  return reporter.hits > 0 && (mode === "check" || mode === "list") ? 1 : 0;
}

export { runPrettier, type PrettierFlags };
