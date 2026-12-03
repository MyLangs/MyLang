import { spawn } from "node:child_process";
import { colorsEnabled } from "../../src/output/colors";
import {
  BinName,
  binDirs,
  findBin,
  globalBinDir,
  listBins,
  withBinPath,
} from "./bin";
import { cyan, dim } from "./utils/colors";
import { BaseError } from "../../src/errors/BaseError";

const BareFlags = new Set(["--allow-all", "-A", "--frozen"]);
const ListFlag = /^--(allow|deny)-(read|write|net|env|process|sys|worker)$/;
const ValueFlag =
  /^--(max-memory|timeout|max-open-files|max-connections|max-tasks|max-workers|env)$/;

async function listCommands(cwd: string): Promise<void> {
  const bins = await listBins(cwd);

  if (!bins.length) {
    console.log("No commands installed.");
    console.log(
      dim(
        "  `mylang install owner:repo` adds a project's commands, `mylang install -g owner:repo` adds them for every project.",
      ),
    );
    return;
  }

  const width = Math.max(...bins.map((b) => b.name.length));

  console.log("Available commands:");

  for (const bin of bins) {
    const origin = `${bin.label || "unknown"}${bin.global ? " (global)" : ""}`;

    console.log(`  ${cyan(bin.name.padEnd(width))}  ${dim(origin)}`);
  }
}

/**
 * Split the words after `mylang exec` into sandbox flags, the command name and the
 * command's own arguments.
 *
 * Only words before the name are inspected. Value-taking flags are written with `=`
 * because without it `--allow-net tool` cannot be told from `--allow-net=tool`; the
 * words after the name belong to the command and are never looked at.
 */
function parseExecWords(words: string[]): {
  flags: string[];
  name: string | undefined;
  args: string[];
} {
  const flags: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;

    if (word === "--") {
      return { flags, name: words[i + 1], args: words.slice(i + 2) };
    }

    if (!word.startsWith("-") || word === "-") {
      return { flags, name: word, args: words.slice(i + 1) };
    }

    const eq = word.indexOf("=");
    const key = eq < 0 ? word : word.slice(0, eq);
    const hasValue = eq >= 0;

    const valid =
      (BareFlags.has(key) && !hasValue) ||
      ListFlag.test(key) ||
      (ValueFlag.test(key) && hasValue && eq < word.length - 1);

    if (!valid) {
      const needsValue = ValueFlag.test(key) && !hasValue;

      throw new BaseError(
        needsValue
          ? `Option "${key}" needs a value, write ${key}=<value>.`
          : `Unknown option "${word}" before the command name. ` +
              "Sandbox options go before the name and take values with '=' " +
              "(for example --allow-read=./data); everything after the name is " +
              "passed to the command as it is.",
        { code: "EINVAL", cause: { option: word } },
      );
    }

    flags.push(word);
  }

  return { flags, name: undefined, args: [] };
}

/**
 * Run a command installed by `mylang install` (local first, then global).
 *
 * The command is started by a new MyLang process running its entry file, exactly as its
 * launcher would do, but without needing `mylang` or the bin directory on PATH. The exit
 * code of the command becomes the exit code of this process.
 */
async function execBin(
  name?: string,
  args: string[] = [],
  flags: string[] = [],
): Promise<void> {
  const cwd = process.cwd();

  if (!name) {
    await listCommands(cwd);
    return;
  }

  const bin = await findBin(name, cwd);

  if (!bin) {
    const where = (await binDirs(cwd)).map((d) => `  ${d.dir}`);
    const reason = BinName.test(name)
      ? `Command "${name}" not found.`
      : `Invalid command name "${name}".`;

    throw new BaseError(
      [
        reason,
        where.length
          ? `Looked in:\n${where.join("\n")}`
          : `No bin directories exist yet (local: .module/.bin, global: ${globalBinDir()}).`,
        "Run `mylang exec` to list the available commands.",
      ].join("\n"),
      { code: "ENOTFOUND" },
    );
  }

  const cli = process.argv[1];

  if (!cli)
    throw new BaseError("Cannot locate the MyLang executable.", {
      code: "ENOTFOUND",
    });

  const childArgs = [
    ...process.execArgv,
    cli,
    ...(colorsEnabled() ? [] : ["--no-colors"]),
    "run",
    bin.entry,
    ...flags,
    // everything after `--` belongs to the program, whatever it looks like
    "--",
    ...args,
  ];

  const code = await new Promise<number>(async (resolve, reject) => {
    const child = spawn(process.execPath, childArgs, {
      stdio: "inherit",
      cwd,
      env: {
        ...(await withBinPath(process.env, cwd)),
        MYLANG_BIN: bin.name,
      },
    });

    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    const onTerm = forward("SIGTERM");

    process.on("SIGTERM", onTerm);
    child.on("error", reject);
    child.on("close", (exit, signal) => {
      process.off("SIGTERM", onTerm);
      resolve(exit ?? (signal ? 1 : 0));
    });
  });

  if (code !== 0) process.exitCode = code;
}

export { execBin, listCommands, parseExecWords };
