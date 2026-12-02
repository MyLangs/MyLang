import fs from "node:fs/promises";
import { type Dirent } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { cyan, green, red, dim } from "../package/utils/colors";
import { run as runFile } from "../../src/utils/utils";
import { state as testState } from "../../library/test/state";
import { security } from "../../src/security";
import { colorsEnabled } from "../../src/output/colors";
import { fileExists } from "./utils/utils";
import { BaseError } from "../../src/errors/BaseError";

/**
 * `mylang test` - discover and run MyLang test files.
 *
 *   mylang test                      every *.test.ml under ./test (or ./tests, or .)
 *   mylang test path/to/file.test.ml a single file
 *   mylang test ./suite              every *.test.ml under that directory
 *   mylang test --filter auth        only tests whose full name contains "auth"
 *
 * Each file runs in its own interpreter, in order, and the totals are aggregated by the
 * `test` library (which keeps them in one place for the whole process). The process exits
 * with code 1 when anything failed.
 */

const TestSuffix = ".test.ml";
const DefaultDirs = ["test", "tests", "spec"];
const IgnoredDirs = new Set([
  "node_modules",
  ".git",
  ".module",
  ".mylang",
  "dist",
]);

/** The compiled worker, next to this file in `dist`. */
const TestWorker = path.join(__dirname, "testWorker.js");

function printSummary(): void {
  console.log("");
  console.log("══════════════════════════════════════════════════════════");

  if (testState.failed > 0) {
    console.log(red("Failures:"));

    for (const failure of testState.failures) {
      const where = failure.file ? `${failure.file} › ` : "";

      console.log(red(`  • ${where}${failure.name}`));
      console.log(red(`      ${failure.error}`));
    }

    console.log("");
  }

  const line =
    `Tests: ${testState.total}   Passed: ${testState.passed}   ` +
    `Failed: ${testState.failed}   Skipped: ${testState.skipped}`;

  console.log(testState.failed > 0 ? red(line) : green(line));
}

/** How many files to run at once, from `--jobs` and what the machine can do. */
function resolveJobs(
  requested: number | string | undefined,
  files: number,
): number {
  if (requested === undefined) return 1;

  const asked = String(requested).trim().toLowerCase();
  const wanted =
    asked === "auto" || asked === ""
      ? Math.max(2, Math.min(os.cpus().length, 8))
      : Number(asked);

  if (!Number.isInteger(wanted) || wanted < 1) {
    throw new BaseError(
      `--jobs expects a positive whole number or "auto", received "${requested}"`,
      { code: "EINVAL", cause: { requested, asked } },
    );
  }

  return Math.max(1, Math.min(wanted, files));
}

/** Every `*.test.ml` below `dir`, sorted so runs are reproducible. */
async function collect(dir: string, found: string[] = []): Promise<string[]> {
  let entries: Dirent[];

  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".")) continue;

    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (IgnoredDirs.has(entry.name)) continue;

      await collect(full, found);
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(TestSuffix)) found.push(full);
  }

  return found;
}

/** Work out which files a target refers to. */
async function resolveTargets(target: string | undefined): Promise<string[]> {
  if (target) {
    const full = path.resolve(process.cwd(), target);

    if (!(await fileExists(full))) {
      throw new BaseError(`No such test target: ${target}`, {
        code: "ENOTFOUND",
        files: [full],
        cause: { target, full },
      });
    }

    return (await fs.stat(full)).isDirectory() ? await collect(full) : [full];
  }

  for (const candidate of DefaultDirs) {
    const full = path.resolve(process.cwd(), candidate);

    if ((await fileExists(full)) && (await fs.stat(full)).isDirectory()) {
      const files = await collect(full);

      if (files.length > 0) return files;
    }
  }

  return await collect(process.cwd());
}

/** Run every selected test file, print the summary, and return the number of failures. */
async function runTests(
  target: string | undefined,
  options: TestOptions = {},
): Promise<number> {
  const files = await resolveTargets(target);

  testState.reset();
  testState.underRunner = true;
  testState.verbose = Boolean(options.verbose);
  testState.bail = Boolean(options.bail);
  testState.color = options.color !== false && colorsEnabled();
  testState.filter = options.filter ?? null;

  if (files.length === 0) {
    console.log(`No ${TestSuffix} files found.`);
    return 0;
  }

  const jobs = resolveJobs(options.jobs, files.length);

  console.log("");
  console.log(
    cyan(
      `Running ${files.length} test file${files.length === 1 ? "" : "s"}` +
        (jobs > 1 ? ` on ${jobs} threads` : ""),
    ),
  );

  if (jobs > 1) {
    await runInParallel(files, jobs, options);

    testState.currentFile = null;
    printSummary();

    return testState.failed;
  }

  for (const file of files) {
    if (testState.bailed) break;

    const relative = path.relative(process.cwd(), file) || file;

    console.log("");
    console.log(dim(relative));

    testState.currentFile = relative;

    try {
      await runFile(await fs.readFile(file, "utf8"), {
        base: path.dirname(file),
        main: file,
        options,
      });
    } catch (error: any) {
      testState.failed++;
      testState.failures.push({
        name: `${relative} (file did not run)`,
        error: error?.message ? String(error.message) : String(error),
        file: relative,
      });

      console.log(
        red(
          `  ✗ ${relative} could not be executed: ${error?.message ?? error}`,
        ),
      );

      if (testState.bail) testState.bailed = true;
    }
  }

  testState.currentFile = null;

  printSummary();

  return testState.failed;
}

/**
 * Run the files across `jobs` threads, printing each file's output as one block.
 *
 * The queue is shared: a thread that finishes takes the next file, so one slow file does
 * not leave the others idle. Output is buffered per file rather than interleaved, so a
 * parallel run reads the same way a serial one does - the files just appear in the order
 * they finish.
 */
async function runInParallel(
  files: string[],
  jobs: number,
  options: TestOptions,
): Promise<void> {
  const queue = files.slice();
  const policy = {
    permissions: security.permissions.serialize(),
    limits: {
      maxMemory: security.limits.maxMemory,
      timeout: security.limits.timeout,
    },
    counts: security.counters.serialize(),
  };

  /** Fold one worker's report into the totals the summary prints. */
  const absorb = (result: WorkerResult): void => {
    console.log("");
    console.log(dim(result.relative));

    for (const line of result.output) console.log(line);

    testState.passed += result.passed;
    testState.failed += result.failed;
    testState.skipped += result.skipped;

    for (const failure of result.failures) testState.failures.push(failure);
    for (const skip of result.skips) testState.skips.push(skip);

    if (result.failure !== null) {
      testState.failed++;
      testState.failures.push({
        name: `${result.relative} (file did not run)`,
        error: result.failure,
        file: result.relative,
      });

      console.log(
        red(`  ✗ ${result.relative} could not be executed: ${result.failure}`),
      );
    }

    if (testState.bail && (result.failed > 0 || result.failure !== null)) {
      testState.bailed = true;
    }
  };

  /** One file in one worker; resolves once its report is in. */
  const runOne = (file: string): Promise<void> =>
    new Promise<void>((resolve) => {
      const relative = path.relative(process.cwd(), file) || file;

      const worker = new Worker(TestWorker, {
        workerData: { file, relative, options, policy },
        stdout: true,
        stderr: true,
      });

      let reported = false;

      worker.on("message", (result: WorkerResult) => {
        reported = true;
        absorb(result);
      });

      worker.on("error", (error: Error) => {
        if (reported) return;

        reported = true;
        absorb({
          relative,
          output: [],
          failure: error?.message ? String(error.message) : String(error),
          passed: 0,
          failed: 0,
          skipped: 0,
          failures: [],
          skips: [],
        });
      });

      worker.on("exit", (code) => {
        if (!reported) {
          absorb({
            relative,
            output: [],
            failure: `the thread stopped before reporting (exit code ${code})`,
            passed: 0,
            failed: 0,
            skipped: 0,
            failures: [],
            skips: [],
          });
        }

        resolve();
      });
    });

  /** One thread, taking files off the shared queue until it runs dry. */
  const thread = async (): Promise<void> => {
    for (;;) {
      if (testState.bailed) return;

      const next = queue.shift();

      if (next === undefined) return;

      await runOne(next);
    }
  };

  await Promise.all(Array.from({ length: jobs }, () => thread()));
}

export { runTests, collect, resolveTargets };
