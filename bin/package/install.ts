import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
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
import { Integrity } from "../../src/security/Integrity";
import {
  compareVersions,
  highest,
  engineProblem,
  parseRange,
  parseVersion,
  type Range,
  type Version,
} from "./versions";

const DefaultConcurrency = 6;
const execFileAsync = promisify(execFile);
/** A git ref from a (possibly foreign) mylang.json: no leading dash, no shell or option tricks. */
const GitRefPattern = /^\w[\w./-]*$/;

function git(args: string[]) {
  return execFileAsync("git", args);
}

/** Where `owner/repository` is cloned from; a mirror or a test can point elsewhere. */
function registry(): string {
  return (process.env["MYLANG_REGISTRY"] ?? "https://github.com").replace(
    /\/+$/,
    "",
  );
}

/**
 * Hold an installed checkout to what `mylang.lock` recorded: the same commit, no local
 * edits, and - with `--verify-signatures` - a commit signed by a key git trusts.
 */
async function verifyCheckout(
  modulePath: string,
  ref: string,
  lock: Integrity,
  verifySignatures: boolean,
): Promise<void> {
  const { stdout: head } = await git(["-C", modulePath, "rev-parse", "HEAD"]);
  const commit = head.trim();
  const { stdout: changes } = await git([
    "-C",
    modulePath,
    "status",
    "--porcelain",
  ]);

  if (changes.trim()) {
    throw new Error(
      `${modulePath} has local changes; remove it and install again`,
    );
  }

  if (verifySignatures) {
    await git(["-C", modulePath, "verify-commit", commit]).catch(() => {
      throw new Error(
        `the signature of commit ${commit} could not be verified`,
      );
    });
  }

  lock.verifyPackage(ref, commit);
}

/** What a dependency asks for: a version range, a git ref, or (neither) the newest release. */
interface Dependency {
  owner: string;
  packageName: string;
  /** `owner:repository`, the key in mylang.lock */
  name: string;
  /** `owner/repository`, as printed */
  label: string;
  spec?: string;
  range?: Range;
  gitRef?: string;
}

interface Release {
  tag: string;
  version: Version;
  commit: string;
}

interface Choice {
  /** the mylang.lock entry: `owner:repo`, `owner:repo@ref` or `owner:repo@1.2.3` */
  key: string;
  release?: Release;
  gitRef?: string;
}

/** `install` keeps what mylang.lock has, `update` moves within the range, `latest` past it. */
type Mode = "install" | "update" | "latest";

const AnyRelease = parseRange("*")!;

function parsePackageRef(ref: string): Dependency {
  const at = ref.indexOf("@");
  const ownerRepo = at < 0 ? ref : ref.slice(0, at);
  const spec = at < 0 ? undefined : ref.slice(at + 1);
  const [owner, packageName, ...rest] = ownerRepo.split(":");

  if (!owner || !packageName || rest.length) {
    throw new BaseError(
      `Invalid package format: "${ref}". Expected "owner:repository", "owner:repository@version" or "owner:repository@ref".`,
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

  const dependency: Dependency = {
    owner,
    packageName,
    name: `${owner}:${packageName}`,
    label: `${owner}/${packageName}`,
  };

  if (spec === undefined) return dependency;

  const range = parseRange(spec);

  if (range) return { ...dependency, spec, range };

  if (!GitRefPattern.test(spec)) {
    throw new BaseError(`Invalid version or git ref in "${ref}".`, {
      code: "EINVAL",
      cause: { spec, ref },
    });
  }

  return { ...dependency, gitRef: spec };
}

function resolveTarget(options: InstallOptions): Target {
  const global = Boolean(options.global);
  const root = global ? globalRoot() : process.cwd();

  return { global, root, binDir: binDirOf(root, global) };
}

function repositoryOf(dependency: Dependency): string {
  return `${registry()}/${dependency.owner}/${dependency.packageName}`;
}

/** Every tag of the repository that is a version, with the commit it points at. */
async function releasesOf(dependency: Dependency): Promise<Release[]> {
  const { stdout } = await git([
    "ls-remote",
    "--tags",
    repositoryOf(dependency),
  ]);
  const commits = new Map<string, string>();

  for (const line of stdout.split("\n")) {
    const [commit, ref] = line.trim().split("\t");

    if (!commit || !ref?.startsWith("refs/tags/")) continue;

    const name = ref.slice("refs/tags/".length);
    const peeled = name.endsWith("^{}");
    const tag = peeled ? name.slice(0, -3) : name;

    // an annotated tag is listed twice: the tag object, then `^{}` with its commit
    if (peeled || !commits.has(tag)) commits.set(tag, commit);
  }

  return [...commits].flatMap(([tag, commit]) => {
    const version = GitRefPattern.test(tag) ? parseVersion(tag) : null;

    return version ? [{ tag, version, commit }] : [];
  });
}

function listVersions(releases: Release[]): string {
  return (
    releases
      .map((release) => release.version)
      .sort(compareVersions)
      .map((version) => version.text)
      .join(", ") || "none"
  );
}

/** Which release (or ref) a dependency gets in this mode. */
async function choose(
  dependency: Dependency,
  lock: Integrity,
  mode: Mode,
): Promise<Choice> {
  if (dependency.gitRef) {
    return {
      key: `${dependency.name}@${dependency.gitRef}`,
      gitRef: dependency.gitRef,
    };
  }

  const releases = await releasesOf(dependency);

  // a repository with no version tags is installed from its default branch, as before
  if (!releases.length && !dependency.range) return { key: dependency.name };

  const range =
    mode === "latest" ? AnyRelease : (dependency.range ?? AnyRelease);
  const locked = new Set(lock.packageRefs(dependency.name));
  const pick =
    (mode === "install" &&
      highest(
        releases.filter((release) => locked.has(release.version.text)),
        range,
      )) ||
    highest(releases, range);

  if (!pick) {
    throw new Error(
      `no version matches "${dependency.spec ?? "*"}" (available: ${listVersions(releases)})`,
    );
  }

  return { key: `${dependency.name}@${pick.version.text}`, release: pick };
}

async function headOf(modulePath: string): Promise<string> {
  const { stdout } = await git(["-C", modulePath, "rev-parse", "HEAD"]);

  return stdout.trim();
}

/**
 * Clone what was chosen into `dir`. Links in the package are checked out as plain files:
 * a link to `~/.ssh/id_rsa` named `index.ml` would otherwise be read as the package.
 */
async function fetchInto(
  dir: string,
  dependency: Dependency,
  choice: Choice,
): Promise<void> {
  await git([
    "clone",
    "--quiet",
    "--depth",
    "1",
    "--config",
    "core.symlinks=false",
    ...(choice.release ? ["--branch", choice.release.tag] : []),
    repositoryOf(dependency),
    dir,
  ]);

  if (choice.gitRef) {
    await git([
      "-C",
      dir,
      "fetch",
      "--quiet",
      "--depth",
      "1",
      "origin",
      choice.gitRef,
    ]);
    await git(["-C", dir, "checkout", "--quiet", "FETCH_HEAD"]);
  }

  // the tag may have been moved between listing and cloning
  if (choice.release && (await headOf(dir)) !== choice.release.commit) {
    throw new Error(
      `tag ${choice.release.tag} changed while it was being installed`,
    );
  }
}

/** Put a checked checkout in place of the old one; the old one stays if anything fails. */
/**
 * Windows holds a folder for a moment after files in it were written: an antivirus scans
 * a fresh clone, an editor or indexer opens it. A rename or a removal then fails with
 * EBUSY or EPERM, and succeeds a little later, so it is tried again for a few seconds.
 */
const BusyCodes = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

async function patiently<T>(operation: () => Promise<T>): Promise<T> {
  for (let delay = 50; ; delay *= 2) {
    try {
      return await operation();
    } catch (error) {
      if (!BusyCodes.has((error as NodeJS.ErrnoException).code ?? "")) {
        throw error;
      }

      if (delay > 3200) {
        throw new Error(
          `${(error as Error).message}; a program still has files there open (an editor, an antivirus scan, a running program): close it and install again`,
        );
      }

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/** Remove a folder of ours; a failure here never hides the error that led to it. */
async function discard(dir: string): Promise<void> {
  await patiently(() => fs.rm(dir, { recursive: true, force: true })).catch(
    () => {},
  );
}

/** Staged and replaced copies a failed or stopped install left behind: `.<name>.<hex>`. */
async function discardLeftovers(modulePath: string): Promise<void> {
  const name = path.basename(modulePath);
  const parent = path.dirname(modulePath);
  const entries = await fs.readdir(parent).catch(() => [] as string[]);

  for (const entry of entries) {
    if (
      entry.startsWith(`.${name}.`) &&
      /^[0-9a-f]{12}(\.old)?$/.test(entry.slice(name.length + 2))
    ) {
      await discard(path.join(parent, entry));
    }
  }
}

/** Move a folder in; across drives (EXDEV) that is a copy. */
async function moveIn(from: string, to: string): Promise<void> {
  try {
    await patiently(() => fs.rename(from, to));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;

    await fs.cp(from, to, { recursive: true, verbatimSymlinks: true });
  }
}

async function replaceModule(modulePath: string, staged: string) {
  const old = path.join(
    path.dirname(modulePath),
    `.${path.basename(modulePath)}.${randomBytes(6).toString("hex")}.old`,
  );
  const existed = await fileExists(modulePath);

  if (existed) await patiently(() => fs.rename(modulePath, old));

  try {
    await moveIn(staged, modulePath);
  } catch (error) {
    await discard(modulePath);
    if (existed) await patiently(() => fs.rename(old, modulePath));
    throw error;
  }

  if (existed) await discard(old);
}

interface Installed {
  dependency: Dependency;
  skipped: boolean;
  version?: string;
  bins: LinkResult;
}

async function installOne(
  dependency: Dependency,
  target: Target,
  lock: Integrity,
  options: InstallOptions,
  mode: Mode,
): Promise<Installed> {
  const { label } = dependency;
  const modulePath = path.join(
    target.root,
    ModulesDir,
    dependency.owner,
    dependency.packageName,
  );
  const verifySignatures = Boolean(options.verifySignatures);
  const existed = await fileExists(modulePath);

  // a package linked from a local folder for development is left alone
  if (existed && (await fs.lstat(modulePath)).isSymbolicLink()) {
    const bins = await linkPackageBins(modulePath, label, target.binDir);

    return { dependency, skipped: true, bins };
  }

  const choice = await choose(dependency, lock, mode);
  const version = choice.release?.version.text;

  if (
    existed &&
    (!choice.release || (await headOf(modulePath)) === choice.release.commit)
  ) {
    await verifyCheckout(modulePath, choice.key, lock, verifySignatures);

    const bins = await linkPackageBins(modulePath, label, target.binDir);

    return { dependency, skipped: true, ...(version && { version }), bins };
  }

  // cloned outside the project: an editor that opens the project (VS Code's git support
  // runs `git status` in every new repository it sees) would hold a clone made inside it,
  // and Windows refuses to move a folder some process is working in
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "mylang-install-"));
  const staged = path.join(scratch, dependency.packageName);

  await fs.mkdir(path.dirname(modulePath), { recursive: true });
  await discardLeftovers(modulePath);

  try {
    await fetchInto(staged, dependency, choice);
    refuseEngine(
      await readJson(path.join(staged, "mylang.json")),
      label + (version ? `@${version}` : ""),
      options,
    );
    await verifyCheckout(staged, choice.key, lock, verifySignatures);
    await replaceModule(modulePath, staged);
    await discard(scratch);

    if (choice.release) lock.forgetPackage(dependency.name, choice.key);

    const bins = await linkPackageBins(modulePath, label, target.binDir);

    return { dependency, skipped: false, ...(version && { version }), bins };
  } catch (err) {
    await discard(scratch);

    if (!existed) await unlinkPackageBins(label, target.binDir);

    throw new BaseError(
      `Failed to install "${label}": ${(err as Error).message}`,
      {
        code: "EIO",
        files: [modulePath],
      },
    );
  }
}

/** The version a dependency is installed at, as mylang.lock recorded its commit. */
async function installedVersion(
  dependency: Dependency,
  root: string,
  lock: Integrity,
): Promise<string | null> {
  const modulePath = path.join(
    root,
    ModulesDir,
    dependency.owner,
    dependency.packageName,
  );

  if (!(await fileExists(modulePath))) return null;

  const head = await headOf(modulePath).catch(() => null);

  if (head === null) return "linked";

  const ref = lock
    .packageRefs(dependency.name)
    .find(
      (ref) =>
        parseVersion(ref) &&
        lock.packageCommit(`${dependency.name}@${ref}`) === head,
    );

  return ref ?? `git ${head.slice(0, 7)}`;
}

/** Print what happened to a package's commands; nothing when it has none. */
async function reportBins(label: string, bins: LinkResult, target: Target) {
  for (const name of bins.linked) {
    console.log(`  \x1b[36mbin\x1b[0m ${name}  (${label})`);
  }

  for (const { name, reason } of bins.skipped) {
    console.log(`  \x1b[33m! bin ${name} not linked: ${reason}\x1b[0m`);
  }

  if (target.global && bins.linked.length && !(await isOnPath(target.binDir))) {
    console.log(`  ${pathHint(target.binDir)}`);
  }
}

async function runWithConcurrency<T>(
  items: string[],
  worker: (item: string) => Promise<T>,
  concurrency: number,
  onProgress: () => void = () => {},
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

/** Everything one command needs: the project, its config and its lock file. */
async function openProject(options: InstallOptions) {
  const target = resolveTarget(options);
  const filePath = path.join(target.root, "mylang.json");
  const config = await readConfig(filePath, target);
  const lock = new Integrity();

  lock.configure(target.root, Boolean(options.frozen));
  refuseEngine(config, "this project", options);

  return { target, filePath, config, lock };
}

/** Stop unless `--ignore-engines`: a package written for another MyLang is not installed. */
function refuseEngine(config: unknown, who: string, options: InstallOptions) {
  const problem = options.ignoreEngines ? null : engineProblem(config, who);

  if (problem) {
    throw new BaseError(`${problem} (--ignore-engines installs it anyway)`, {
      code: "EENGINE",
    });
  }
}

async function readJson(file: string): Promise<unknown> {
  if (!(await fileExists(file))) return null;

  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
}

/**
 * The `engines.mylang` a release asks for, read without checking it out: the tag alone is
 * fetched into a bare repository and its mylang.json read from there.
 */
async function engineOf(
  dependency: Dependency,
  release: Release,
): Promise<string | null> {
  const bare = await fs.mkdtemp(path.join(os.tmpdir(), "mylang-engine-"));

  try {
    await git(["init", "--quiet", "--bare", bare]);
    await git([
      "-C",
      bare,
      "fetch",
      "--quiet",
      "--depth",
      "1",
      repositoryOf(dependency),
      `refs/tags/${release.tag}`,
    ]);

    const { stdout } = await git([
      "-C",
      bare,
      "show",
      "FETCH_HEAD:mylang.json",
    ]).catch(() => ({ stdout: "null" }));

    const label = `${dependency.label}@${release.version.text}`;

    return engineProblem(JSON.parse(stdout), label);
  } catch {
    return null;
  } finally {
    await fs.rm(bare, { recursive: true, force: true });
  }
}

const Buckets = ["dependencies", "devDependencies"] as const;

/** `[bucket, key, ref]` for every dependency, or for those `only` names. */
function dependenciesOf(config: MyLangJSON, only?: string) {
  const wanted = only === undefined ? null : parsePackageRef(only);
  const found = Buckets.flatMap((bucket) =>
    Object.entries(config[bucket] ?? {}).map(
      ([key, ref]) => [bucket, key, String(ref)] as const,
    ),
  ).filter(
    ([, key, ref]) =>
      wanted === null ||
      (key === wanted.packageName && parsePackageRef(ref).name === wanted.name),
  );

  if (wanted && !found.length) {
    throw new BaseError(
      `"${wanted.name}" is not a dependency of this project`,
      {
        code: "ENOTFOUND",
      },
    );
  }

  return found;
}

/**
 * What mylang.json keeps for a package installed by name: what was asked for, or else a
 * range from the version it got (`^1.2.0`; a pre-release exactly).
 */
function savedRef(
  dependency: Dependency,
  result: Installed,
  asked = true,
): string {
  if (asked && (dependency.spec !== undefined || dependency.gitRef)) {
    return `${dependency.name}@${dependency.spec ?? dependency.gitRef}`;
  }

  if (!result.version) return dependency.name;

  return `${dependency.name}@${parseVersion(result.version)!.pre.length ? "" : "^"}${result.version}`;
}

async function installPackage(
  name?: string,
  options: InstallOptions = {},
): Promise<void> {
  const { target, filePath, config, lock } = await openProject(options);

  try {
    if (name) {
      await installNamed(name, options, target, filePath, config, lock);
    } else {
      await installAll(options, target, config, lock);
    }
  } finally {
    lock.flush();
  }
}

async function installNamed(
  name: string,
  options: InstallOptions,
  target: Target,
  filePath: string,
  config: MyLangJSON,
  lock: Integrity,
): Promise<void> {
  const dependency = parsePackageRef(name);

  console.log(
    `Installing ${dependency.label}${target.global ? " globally" : ""}...`,
  );

  const result = await installOne(dependency, target, lock, options, "install");
  const bucket = options.dev ? "devDependencies" : "dependencies";

  config[bucket] = {
    ...(config[bucket] || {}),
    [dependency.packageName]: savedRef(dependency, result),
  };
  await writeConfig(filePath, config);

  const at = result.version ? `@${result.version}` : "";

  console.log(
    result.skipped
      ? `\x1b[33m~ ${dependency.label}${at} already installed.\x1b[0m`
      : `\x1b[32m✓ ${dependency.label}${at} installed.\x1b[0m`,
  );
  await reportBins(dependency.label, result.bins, target);
}

async function installAll(
  options: InstallOptions,
  target: Target,
  config: MyLangJSON,
  lock: Integrity,
): Promise<void> {
  const allPackages = dependenciesOf(config).map(([, , ref]) => ref);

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
        const result = await installOne(
          parsePackageRef(ref),
          target,
          lock,
          options,
          "install",
        );
        const label =
          result.dependency.label +
          (result.version ? `@${result.version}` : "");

        (result.skipped ? skipped : installed).push(label);

        if (result.bins.linked.length || result.bins.skipped.length) {
          binReports.push({ label, bins: result.bins });
        }
      } catch (err) {
        failed.push({ ref, error: (err as Error).message });
      }
    },
    options.concurrency ?? DefaultConcurrency,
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
    for (const { label, bins } of binReports) {
      await reportBins(label, bins, target);
    }
  }
  reportFailures(failed);
}

function reportFailures(failed: { ref: string; error: string }[]) {
  if (!failed.length) return;

  console.log("\n\x1b[31m✗ Failed:\x1b[0m");
  failed.forEach(({ ref, error }) => console.log(`  - ${ref}: ${error}`));
  process.exitCode = 1;
}

interface OutdatedRow {
  package: string;
  current: string;
  wanted: string;
  latest: string;
  type: string;
  /** why Wanted or Latest cannot be installed with this MyLang; empty when both can */
  engine: string;
}

/**
 * `mylang outdated`: every dependency with the version installed, the newest its range
 * allows, and the newest there is. Exits with 1 when anything could move, as npm does.
 */
async function showOutdated(options: InstallOptions & { json?: boolean }) {
  const { target, config, lock } = await openProject(options);
  const rows: OutdatedRow[] = [];
  const failed: { ref: string; error: string }[] = [];

  const entries = dependenciesOf(config);

  await runWithConcurrency(
    entries.map((_, index) => String(index)),
    async (index) => {
      const [bucket, , ref] = entries[Number(index)]!;

      try {
        const dependency = parsePackageRef(ref);

        if (dependency.gitRef) return;

        const releases = await releasesOf(dependency);

        if (!releases.length) return;

        const current =
          (await installedVersion(dependency, target.root, lock)) ?? "missing";
        const wanted = highest(releases, dependency.range ?? AnyRelease);
        const latest = highest(releases, AnyRelease);
        const problems = await Promise.all(
          [...new Set([wanted, latest])].map((release) =>
            release ? engineOf(dependency, release) : null,
          ),
        );
        const row = {
          package: dependency.label,
          current,
          wanted: wanted?.version.text ?? "none",
          latest: latest?.version.text ?? "none",
          type: bucket,
          engine: problems.filter(Boolean).join("; "),
        };

        if (row.current !== row.wanted || row.wanted !== row.latest) {
          rows.push(row);
        }
      } catch (err) {
        failed.push({ ref, error: (err as Error).message });
      }
    },
    options.concurrency ?? DefaultConcurrency,
  );

  rows.sort((a, b) => a.package.localeCompare(b.package));

  if (options.json) {
    console.log(JSON.stringify(rows, null, 2));
  } else if (!rows.length) {
    console.log("\x1b[32mEverything is up to date.\x1b[0m");
  } else {
    const header: OutdatedRow = {
      package: "Package",
      current: "Current",
      wanted: "Wanted",
      latest: "Latest",
      type: "Type",
      engine: "Engine",
    };
    const columns = (Object.keys(header) as (keyof OutdatedRow)[]).filter(
      (column) => column !== "engine" || rows.some((row) => row.engine),
    );
    const width = (column: keyof OutdatedRow) =>
      Math.max(...[header, ...rows].map((row) => row[column].length));

    for (const row of [header, ...rows]) {
      console.log(
        columns.map((column) => row[column].padEnd(width(column))).join("  "),
      );
    }
  }

  reportFailures(failed);

  if (rows.length) process.exitCode = 1;
}

/**
 * `mylang update [pkg]`: move dependencies to the newest version their range allows, or
 * with `--latest` to the newest there is, rewriting the range in mylang.json to match.
 * Every new version goes through the same checks as an install, and replaces the old one
 * only once it passed them.
 */
async function updatePackages(
  name: string | undefined,
  options: InstallOptions & { latest?: boolean },
) {
  const { target, filePath, config, lock } = await openProject(options);
  const mode: Mode = options.latest ? "latest" : "update";
  const failed: { ref: string; error: string }[] = [];
  let changed = false;

  try {
    for (const [bucket, key, ref] of dependenciesOf(config, name)) {
      try {
        const dependency = parsePackageRef(ref);

        if (dependency.gitRef) continue;

        const before = await installedVersion(dependency, target.root, lock);
        const result = await installOne(
          dependency,
          target,
          lock,
          options,
          mode,
        );

        if (mode === "latest" && result.version) {
          const saved = savedRef(dependency, result, false);

          if (saved !== ref) {
            config[bucket]![key] = saved;
            changed = true;
          }
        }

        console.log(
          result.skipped
            ? `\x1b[33m= ${dependency.label}@${result.version ?? "?"} is up to date\x1b[0m`
            : `\x1b[32m✓ ${dependency.label} ${before ?? "missing"} → ${result.version}\x1b[0m`,
        );
        await reportBins(dependency.label, result.bins, target);
      } catch (err) {
        failed.push({ ref, error: (err as Error).message });
      }
    }

    if (changed) await writeConfig(filePath, config);
  } finally {
    lock.flush();
  }

  reportFailures(failed);
}

export { installPackage, showOutdated, updatePackages, parsePackageRef };
