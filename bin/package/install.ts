import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import cliProgress from "cli-progress";
import { fileExists } from "./utils/utils";
import {
  ModulesDir,
  binDirOf,
  globalRoot,
  isOnPath,
  linkPackageBins,
  pathHint,
  unlinkPackageBins,
} from "./bin";
import { BaseError } from "../../src/errors/BaseError";

const DefaultConcurrency = 6;
const execFileAsync = promisify(execFile);
/** A git ref from a (possibly foreign) mylang.json: no leading dash, no shell or option tricks. */
const GitRefPattern = /^\w[\w./-]*$/;

function git(args: string[]) {
  return execFileAsync("git", args);
}

function parsePackageRef(ref: string): {
  owner: string;
  packageName: string;
  gitRef?: string;
} {
  const [ownerRepo, gitRef] = ref.split("@");
  const [owner, packageName] = ownerRepo!.split(":");

  if (!owner || !packageName) {
    throw new BaseError(
      `Invalid package format: "${ref}". Expected "owner:repository" or "owner:repository@ref".`,
      {
        code: "EINVAL",
        cause: { ref },
      },
    );
  }

  for (const part of [owner, packageName]) {
    if (!/^[\w.-]+$/.test(part) || part.startsWith(".")) {
      throw new BaseError(`Invalid package format: "${ref}".`, {
        code: "EINVAL",
        cause: { part, ref },
      });
    }
  }

  if (gitRef !== undefined && !GitRefPattern.test(gitRef)) {
    throw new BaseError(`Invalid git ref in "${ref}".`, {
      code: "EINVAL",
      cause: { gitRef, ref },
    });
  }

  return { owner, packageName, ...(gitRef && { gitRef }) };
}

function resolveTarget(options: InstallOptions): Target {
  const global = Boolean(options.global);
  const root = global ? globalRoot() : process.cwd();

  return { global, root, binDir: binDirOf(root, global) };
}

async function cloneOne(
  rawRef: string,
  target: Target,
): Promise<{
  owner: string;
  packageName: string;
  skipped: boolean;
  bins: LinkResult;
}> {
  const { owner, packageName, gitRef } = parsePackageRef(rawRef);
  const label = `${owner}/${packageName}`;
  const modulePath = path.join(target.root, ModulesDir, owner, packageName);

  if (await fileExists(modulePath)) {
    const bins = await linkPackageBins(modulePath, label, target.binDir);

    return { owner, packageName, skipped: true, bins };
  }

  await fs.mkdir(path.dirname(modulePath), { recursive: true });

  try {
    await git([
      "clone",
      "--quiet",
      "--depth",
      "1",
      `https://github.com/${owner}/${packageName}`,
      modulePath,
    ]);
    if (gitRef) {
      await git([
        "-C",
        modulePath,
        "fetch",
        "--quiet",
        "--depth",
        "1",
        "origin",
        gitRef,
      ]);
      await git(["-C", modulePath, "checkout", "--quiet", "FETCH_HEAD"]);
    }

    const bins = await linkPackageBins(modulePath, label, target.binDir);

    return { owner, packageName, skipped: false, bins };
  } catch (err) {
    await unlinkPackageBins(label, target.binDir);
    await fs.rm(modulePath, { recursive: true, force: true });
    throw new BaseError(
      `Failed to install "${label}": ${(err as Error).message}`,
      {
        code: "EIO",
        files: [modulePath],
      },
    );
  }
}

/** Print what happened to a package's commands; nothing when it has none. */
function reportBins(label: string, bins: LinkResult, target: Target) {
  for (const name of bins.linked) {
    console.log(`  \x1b[36mbin\x1b[0m ${name}  (${label})`);
  }

  for (const { name, reason } of bins.skipped) {
    console.log(`  \x1b[33m! bin ${name} not linked: ${reason}\x1b[0m`);
  }

  if (target.global && bins.linked.length && !isOnPath(target.binDir)) {
    console.log(`  ${pathHint(target.binDir)}`);
  }
}

async function runWithConcurrency<T>(
  items: string[],
  worker: (item: string) => Promise<T>,
  concurrency: number,
  onProgress: () => void,
): Promise<T[]> {
  const results: T[] = new Array(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    const index = cursor++;
    if (index >= items.length) return;
    results[index] = await worker(items[index]!);
    onProgress();
    return next();
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, next),
  );
  return results;
}

async function readConfig(
  filePath: string,
  target: Target,
): Promise<MyLangJSON> {
  if (!(await fileExists(filePath)) && target.global) {
    await fs.mkdir(target.root, { recursive: true });

    await writeConfig(filePath, {
      name: "mylang-global",
      version: "1.0.0",
      dependencies: {},
    } as MyLangJSON);
  }

  if (!(await fileExists(filePath))) {
    throw new BaseError(
      '"mylang.json" not found in the current directory. Run `mylang init` first.',
      { code: "ENOTFOUND", files: [filePath] },
    );
  }
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function writeConfig(filePath: string, config: MyLangJSON) {
  await fs.writeFile(filePath, JSON.stringify(config, null, 2) + "\n");
}

async function installPackage(
  name?: string,
  options: InstallOptions = {},
): Promise<void> {
  const target = resolveTarget(options);
  const filePath = path.join(target.root, "mylang.json");
  const config = await readConfig(filePath, target);
  const concurrency = options.concurrency ?? DefaultConcurrency;

  if (name) {
    const { owner, packageName } = parsePackageRef(name);
    console.log(
      `Installing ${owner}/${packageName}${target.global ? " globally" : ""}...`,
    );

    const result = await cloneOne(name, target);

    const bucket = options.dev ? "devDependencies" : "dependencies";
    config[bucket] = { ...(config[bucket] || {}), [result.packageName]: name };
    writeConfig(filePath, config);

    console.log(
      result.skipped
        ? `\x1b[33m~ ${owner}/${packageName} already installed.\x1b[0m`
        : `\x1b[32m✓ ${owner}/${packageName} installed.\x1b[0m`,
    );
    reportBins(`${owner}/${packageName}`, result.bins, target);
    return;
  }

  const dependencies = Object.values(config.dependencies || {}) as string[];
  const devDependencies = Object.values(
    config.devDependencies || {},
  ) as string[];
  const allPackages = [...dependencies, ...devDependencies];

  if (!allPackages.length) {
    console.log("Nothing to install.");
    return;
  }

  console.log(
    `Installing ${allPackages.length} package(s)${target.global ? " globally" : ""}...`,
  );

  const progressBar = new cliProgress.SingleBar({
    format: "[ {bar} ] {percentage}% | {value}/{total} | {duration_formatted}",
    barCompleteChar: "█",
    barIncompleteChar: "░",
    hideCursor: true,
  });
  progressBar.start(allPackages.length, 0);

  const installed: string[] = [];
  const skipped: string[] = [];
  const failed: { ref: string; error: string }[] = [];
  const binReports: { label: string; bins: LinkResult }[] = [];

  await runWithConcurrency(
    allPackages,
    async (ref) => {
      try {
        const result = await cloneOne(ref, target);
        const label = `${result.owner}/${result.packageName}`;

        (result.skipped ? skipped : installed).push(label);

        if (result.bins.linked.length || result.bins.skipped.length) {
          binReports.push({ label, bins: result.bins });
        }
      } catch (err) {
        failed.push({ ref, error: (err as Error).message });
      }
    },
    concurrency,
    () => progressBar.increment(),
  );

  progressBar.stop();

  if (installed.length) {
    console.log("\n\x1b[32m✓ Installed:\x1b[0m");
    installed.forEach((dep) => console.log(`  + ${dep}`));
  }
  if (skipped.length) {
    console.log("\n\x1b[33m~ Already present:\x1b[0m");
    skipped.forEach((dep) => console.log(`  = ${dep}`));
  }
  if (binReports.length) {
    console.log("\n\x1b[36mCommands:\x1b[0m");
    binReports.forEach(({ label, bins }) => reportBins(label, bins, target));
  }
  if (failed.length) {
    console.log("\n\x1b[31m✗ Failed:\x1b[0m");
    failed.forEach(({ ref, error }) => console.log(`  - ${ref}: ${error}`));
    process.exitCode = 1;
  }
}

export { installPackage };
