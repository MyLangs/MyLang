#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";
import chokidar from "chokidar";
import { packageInt } from "./package/init";
import { packageScripts } from "./package/runScripts";
import {
  installPackage,
  showOutdated,
  updatePackages,
} from "./package/install";
import { uninstallPackage } from "./package/uninstall";
import { execBin, parseExecWords } from "./package/exec";
import { unlinkProjectBins, runLink } from "./package/bin";
import { showInfo } from "./package/info";
import { fileExists, logError } from "./package/utils/utils";
import {
  isResourceLimit,
  applySecurity,
  saveLockFile,
} from "./package/utils/perms";
import { takeNoColorsFlag, disableColors } from "../src/output/colors";
import { loadEnv } from "./package/utils/env";
import { normalizeSandboxArgv } from "./package/utils/argv";

if (takeNoColorsFlag(process.argv)) disableColors();

const pkg = require("../package.json");
const interpreter = () =>
  require("../src/utils/utils") as typeof import("../src/utils/utils");
const testRunner = () =>
  require("./package/runTests") as typeof import("./package/runTests");
const repl = () =>
  require("./package/replMyLang") as typeof import("./package/replMyLang");
const formatter = () =>
  require("../prettier/cli/cli") as typeof import("../prettier/cli/cli");

const program = new Command();

/**
 * Attach the security flags that every command running MyLang code understands.
 * Without any `--allow-*` flag a program is unrestricted; the first `--allow-*`, or a
 * `permissions` section in `mylang.json`, switches it into a sandbox where everything
 * else is denied.
 */
function withSecurityOptions(command: Command): Command {
  return command
    .option("--allow-all", "grant every permission (same as -A)")
    .option("-A", "grant every permission")
    .option(
      "--allow-read [paths]",
      "allow reading files (optionally only these paths)",
    )
    .option(
      "--allow-write [paths]",
      "allow writing files (optionally only these paths)",
    )
    .option(
      "--allow-net [hosts]",
      "allow network access (optionally only these hosts)",
    )
    .option(
      "--allow-env [names]",
      "allow reading/writing environment variables",
    )
    .option("--allow-process [commands]", "allow starting external processes")
    .option(
      "--allow-sys [operations]",
      "allow system introspection (cpus, memory, user)",
    )
    .option("--allow-shell", "allow running commands through a shell")
    .option("--allow-worker [paths]", "allow starting workers")
    .option("--deny-read [paths]", "deny reading files")
    .option("--deny-write [paths]", "deny writing files")
    .option("--deny-net [hosts]", "deny network access")
    .option(
      "--deny-private-net",
      "deny connecting to loopback, private and link-local addresses, checked after DNS",
    )
    .option("--deny-env [names]", "deny environment access")
    .option("--deny-process [commands]", "deny starting external processes")
    .option("--deny-sys [operations]", "deny system introspection")
    .option("--deny-shell", "deny running commands through a shell")
    .option("--deny-worker [paths]", "deny starting workers")
    .option("--max-memory <size>", "abort above this memory usage (e.g. 256MB)")
    .option("--timeout <duration>", "abort after this run time (e.g. 30s)")
    .option(
      "--max-depth <n>",
      "deepest nesting of calls before a StackOverflowError (default 10000)",
    )
    .option("--max-open-files <n>", "most files and watchers held at once")
    .option("--max-connections <n>", "most sockets and servers held at once")
    .option("--max-tasks <n>", "most tasks and child processes running at once")
    .option("--max-workers <n>", "most worker threads running at once")
    .option(
      "--env <files...>",
      "load environment variables from these .env files",
    )
    .option(
      "--frozen",
      "refuse any remote import that is not already recorded in mylang.lock",
    )
    .option(
      "--trace-permissions",
      "print every permission check, then the flags that grant what was used",
    );
}

/** The raw words after the first occurrence of `command` in the process arguments. */
function wordsAfter(command: string): string[] {
  const argv = process.argv.slice(2);
  const at = argv.indexOf(command);

  return at < 0 ? [] : argv.slice(at + 1);
}

program
  .enablePositionalOptions()
  .name("mylang")
  .description("CLI for the MyLang programming language")
  .version(pkg.version, "-v, --version", "print MyLang version")
  .option(
    "--no-colors",
    "turn colour off everywhere, the program's output included (also --no-color)",
  );

/**
 * Runs a single execution pass of the given file.
 *
 * The program finishes asynchronously (the main task settles on the scheduler), so the
 * returned promise is what carries a runtime failure - a resource limit, a permission
 * error or an uncaught throw. Callers must handle it, or Node reports it as an unhandled
 * rejection and prints a stack trace instead of the error.
 */
async function executeFile(
  file: string,
  options: Record<string, any>,
  args: string[] = [],
): Promise<unknown> {
  // `path.resolve`, not `path.join(cwd, file)`: command launchers and `mylang exec`
  // pass an absolute path, which joining would glue onto the working directory
  const main = path.resolve(process.cwd(), file);
  const base = path.dirname(main);

  const { run: runFile } = interpreter();

  await loadEnv(options.env);

  applySecurity(process.cwd(), options);

  return runFile(await fs.readFile(main, "utf8"), {
    base,
    main,
    options: { ...options, args },
  });
}

/**
 * Shared implementation for both `mylang <file>` and `mylang run <target>`.
 * Handles optional --watch and consistent error reporting.
 */
async function runTarget(
  file: string,
  options: Record<string, any>,
  args: string[] = [],
) {
  if (options.watch !== undefined && options.watch !== false) {
    const watchPath =
      typeof options.watch === "string" && options.watch.length > 0
        ? options.watch
        : file;
    const delay = parseInt(options.delay, 10);
    let timeout: NodeJS.Timeout | null = null;

    console.info(
      `\x1b[32mWatching '${watchPath}' (delay ${delay}ms)...\x1b[0m`,
    );

    const runOnce = async () => {
      console.clear();
      console.log(`\x1b[32mRunning '${file}'\x1b[0m`);
      try {
        executeFile(file, options, args).then(
          () => console.info(`\x1b[36mDone.\x1b[0m`),
          (err) => logError(err, options.verbose),
        );
      } catch (err) {
        logError(err, options.verbose);
      }
    };

    await runOnce();

    chokidar.watch(watchPath).on("change", () => {
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(runOnce, delay);
    });
    return;
  }

  try {
    executeFile(file, options, args).then(
      () => saveLockFile(options.verbose),
      (err) => {
        saveLockFile(options.verbose);
        logError(err, options.verbose);
        process.exitCode = 1;

        if (isResourceLimit(err)) process.exit(1);
      },
    );
  } catch (err) {
    logError(err, options.verbose);
    process.exitCode = 1;

    if (isResourceLimit(err)) process.exit(1);
  }
}

withSecurityOptions(
  program
    .argument(
      "[file]",
      "MyLang file to run (shorthand for `mylang run <file>`)",
    )
    .argument(
      "[args...]",
      "arguments passed to the program (use -- before them)",
    )
    .option(
      "--watch [path]",
      "re-run on file changes (watches the file itself unless a path is given)",
    )
    .option("--delay <ms>", "debounce delay in ms before re-running", "1000")
    .option("--no-cache", "disable execution cache")
    .option("--verbose", "print full error stacks"),
).action((file, args: string[], _options, command: Command) => {
  if (!file) {
    program.help();
    return;
  }

  // `optsWithGlobals` merges the options declared on the parent program with the
  // command's own: the security flags are declared on both, and commander stores a
  // parsed value on whichever declaration it matched first.
  runTarget(file, command.optsWithGlobals(), args);
});

withSecurityOptions(
  program
    .command("run")
    .description("run a .ml file, or a named script from mylang.json")
    .argument("[target]", "file path or script name (omit to list scripts)")
    .argument(
      "[args...]",
      "arguments passed to the script (use -- before them)",
    )
    .option(
      "--watch [path]",
      "re-run on file changes (watches the file itself unless a path is given)",
    )
    .option("--delay <ms>", "debounce delay in ms before re-running", "1000")
    .option("--no-cache", "disable execution cache")
    .option("--verbose", "print full error stacks")
    .allowUnknownOption(),
).action(async (target, args: string[], _options, command: Command) => {
  const options = command.optsWithGlobals();

  try {
    if (target && target.length > 1 && target.startsWith("-")) {
      console.error(`error: unknown option '${target}'`);
      process.exitCode = 1;
      return;
    }

    const raw = wordsAfter("run");
    const at = raw.indexOf(target);
    const afterTarget = at < 0 ? [] : raw.slice(at + 1);
    const dash = afterTarget.indexOf("--");
    const beforeDash = dash < 0 ? afterTarget : afterTarget.slice(0, dash);

    if (
      target &&
      (await fileExists(target)) &&
      (await fs.stat(target)).isFile()
    ) {
      // typos in the options of `run` still fail; words after `--` are the program's
      const unknown = args.find(
        (a) => a.length > 1 && a.startsWith("-") && beforeDash.includes(a),
      );

      if (unknown) {
        console.error(`error: unknown option '${unknown}'`);
        process.exitCode = 1;
        return;
      }

      runTarget(target, options, args);
      return;
    }

    // a script receives everything after its name, `--allow-*` included
    await packageScripts(
      target,
      dash === 0 ? afterTarget.slice(1) : afterTarget,
    );
  } catch (err) {
    logError(err, options.verbose);
    process.exitCode = process.exitCode || 1;
  }
});

withSecurityOptions(
  program
    .command("test")
    .description("run *.test.ml files (defaults to ./test)")
    .argument("[target]", "a test file or a directory of test files")
    .option("--filter <text>", "only run tests whose name contains this text")
    .option("--bail", "stop at the first failure")
    .option("--no-color", "disable coloured output")
    .option("--verbose", "print every test, not only the failures")
    .option(
      "--jobs <n>",
      'run this many test files at once ("auto" picks a number for this machine)',
    ),
).action(async (target, _options, command: Command) => {
  const options = command.optsWithGlobals();

  try {
    const { runTests } = testRunner();

    applySecurity(process.cwd(), options);

    const failed = await runTests(target, options);

    if (failed > 0) process.exitCode = 1;
  } catch (err) {
    logError(err, options.verbose);
    process.exitCode = 1;
  }
});

program
  .command("link")
  .description(
    "make this project's bin commands available globally (like npm link)",
  )
  .argument("[dir]", "project directory", ".")
  .action((dir) => runLink(dir));

program
  .command("unlink")
  .description("remove the global commands created by `mylang link`")
  .argument("[dir]", "project directory", ".")
  .action(async (dir) => {
    try {
      const removed = await unlinkProjectBins(dir);
      console.log(
        removed.length
          ? `\x1b[32m✓ unlinked ${removed.join(", ")}\x1b[0m`
          : "Nothing to unlink.",
      );
    } catch (err) {
      logError(err, false);
      process.exitCode = 1;
    }
  });

program
  .command("exec")
  .description(
    "run a command installed by a package (local first, then global); omit the name to list them",
  )
  .argument("[command]", "command name")
  .argument("[args...]", "arguments passed to the command")
  .usage("[sandbox options (--allow-read=./data ...)] [command] [arguments...]")
  .passThroughOptions()
  .allowUnknownOption()
  .action(async () => {
    try {
      const { flags, name, args } = parseExecWords(wordsAfter("exec"));

      await execBin(name, args, flags);
    } catch (err) {
      logError(err, false);
      process.exitCode = process.exitCode || 1;
    }
  });

program
  .command("prettier")
  .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
  .alias("fmt")
  .description(
    'format .ml files, and through Prettier every other file it knows (settings from the "prettier" section of mylang.json)',
  )
  .argument(
    "[paths...]",
    "files, directories or globs (default: the current directory)",
  )
  .option("-w, --write", "rewrite the files in place")
  .option("-c, --check", "only check; exit 1 if a file is not formatted")
  .option("-l, --list-different", "print the files that are not formatted")
  .option("--stdin", "format standard input to standard output")
  .option(
    "--stdin-filepath <file>",
    "format standard input as this file would be (its kind, its overrides)",
  )
  .option(
    "--verify",
    "prove each result lexes to the same tokens as the original",
  )
  .option(
    "--config <file>",
    "read settings from this file instead of mylang.json",
  )
  .option("--no-config", "ignore mylang.json and use the defaults")
  .option("--indent <n>", "spaces per indentation level")
  .option("--use-tabs", "indent with tabs")
  .option("--print-width <n>", "break lines longer than this (0 never)")
  .option("--quote <style>", "double, single or preserve")
  .option("--no-bracket-spacing", "write {a: 1} rather than { a: 1 }")
  .option(
    "--max-blank-lines <n>",
    "keep at most this many empty lines in a row",
  )
  .option("--end-of-line <style>", "lf or crlf")
  .option("--no-final-newline", "do not end files with a line break")
  .option(
    "--wrap <style>",
    "auto (join and break bracket groups) or preserve (keep line breaks)",
  )
  .option("--require-pragma", "format only files with a // @format comment")
  .option("--insert-pragma", "add // @format to the files formatted")
  .option("--no-external", "leave files that are not MyLang alone")
  .option("--no-markdown", "leave the ```ml blocks of Markdown files alone")
  .option("--no-gitignore", "also format what .gitignore files list")
  .option("--output <style>", "list, or grouped by the kind of file")
  .option("--cache", "pass over files found formatted before and not changed")
  .option("--no-cache", "go through every file, whatever mylang.json says")
  .option("--jobs <n>", "format at most this many files at once")
  .action(async (paths: string[], options, command: Command) => {
    const given = (name: string) =>
      command.getOptionValueSource(name) === "cli";

    try {
      process.exitCode = await formatter().runPrettier(
        paths,
        options,
        given as any,
      );
    } catch (err) {
      logError(err, false);
      process.exitCode = 2;
    }
  });

program
  .command("init")
  .description("initialize a new MyLang project")
  .option("-y, --yes", "accept default settings")
  .option("--no-prettier", "do not add formatter settings to mylang.json")
  .action((options) => {
    try {
      packageInt(options);
    } catch (err) {
      logError(err, options.verbose);
      process.exitCode = 1;
    }
  });

program
  .command("repl")
  .description("start an interactive MyLang REPL")
  .action(async () => {
    try {
      await repl().replMyLang(pkg.version);
    } catch (err) {
      logError(err, false);
      process.exitCode = 1;
    }
  });

program
  .command("install")
  .alias("i")
  .description("install a package (omit name to install all dependencies)")
  .argument("[pkg]", "package name")
  .option(
    "-g, --global",
    "install for every project (commands go to the global bin directory)",
  )
  .option("-D, --dev", "save to devDependencies")
  .option(
    "--frozen",
    "refuse any package whose commit is not recorded in mylang.lock",
  )
  .option(
    "--verify-signatures",
    "refuse a package whose commit is not signed by a key git trusts",
  )
  .option(
    "--ignore-engines",
    "install even when engines.mylang in a mylang.json rules this version out",
  )
  .option("--verbose", "print full error stacks")
  .action(async (pkgName, options) => {
    try {
      await installPackage(pkgName, {
        global: options.global,
        dev: options.dev,
        frozen: options.frozen,
        verifySignatures: options.verifySignatures,
        ignoreEngines: options.ignoreEngines,
      });
    } catch (err) {
      logError(err, options.verbose);
      process.exitCode = 1;
    }
  });

program
  .command("outdated")
  .description(
    "list dependencies with a newer version: installed, allowed by the range, newest",
  )
  .option("-g, --global", "check the global packages")
  .option("--json", "print as JSON")
  .option(
    "--ignore-engines",
    "check even when this project's engines.mylang rules this version out",
  )
  .option("--verbose", "print full error stacks")
  .action(async (options) => {
    try {
      await showOutdated({
        global: options.global,
        json: options.json,
        ignoreEngines: options.ignoreEngines,
      });
    } catch (err) {
      logError(err, options.verbose);
      process.exitCode = 1;
    }
  });

program
  .command("update")
  .alias("up")
  .description(
    "update dependencies to the newest version their range allows (omit name for all)",
  )
  .argument("[pkg]", "package (owner:repo)")
  .option("-g, --global", "update the global packages")
  .option(
    "--latest",
    "move past the range to the newest version, and save the new range",
  )
  .option(
    "--verify-signatures",
    "refuse a version whose commit is not signed by a key git trusts",
  )
  .option(
    "--ignore-engines",
    "install even when engines.mylang in a mylang.json rules this version out",
  )
  .option("--verbose", "print full error stacks")
  .action(async (pkgName, options) => {
    try {
      await updatePackages(pkgName, {
        global: options.global,
        latest: options.latest,
        verifySignatures: options.verifySignatures,
        ignoreEngines: options.ignoreEngines,
      });
    } catch (err) {
      logError(err, options.verbose);
      process.exitCode = 1;
    }
  });

program
  .command("uninstall")
  .aliases(["remove", "rm"])
  .description("remove an installed package")
  .argument("<pkg>", "package (owner:repo or repo)")
  .option("-g, --global", "remove a globally installed package")
  .option("--verbose", "print full error stacks")
  .action(async (pkgName, options) => {
    try {
      await uninstallPackage(pkgName, { global: options.global });
    } catch (err) {
      logError(err, options.verbose);
      process.exitCode = 1;
    }
  });

program
  .command("info")
  .description("show info about the current project (from mylang.json)")
  .option("--json", "print as JSON")
  .option("--verbose", "print full error stacks")
  .action(async (options) => {
    try {
      await showInfo(pkg.version, options);
    } catch (err) {
      logError(err, options.verbose);
      process.exitCode = 1;
    }
  });

const cache = program
  .command("cache")
  .description("manage the local execution cache");

cache
  .command("clear")
  .description("remove cached execution data")
  .action(async () => {
    const cacheDir = path.join(process.cwd(), ".mylang", "cache");
    if (!(await fileExists(cacheDir))) {
      console.log("Cache is already empty.");
      return;
    }
    await fs.rm(cacheDir, { recursive: true, force: true });
    console.log(`\x1b[36mCache cleared (${cacheDir})\x1b[0m`);
  });

program
  .command("version")
  .description("print MyLang version")
  .action(() => console.log(pkg.version));

program.parse(normalizeSandboxArgv(process.argv));
