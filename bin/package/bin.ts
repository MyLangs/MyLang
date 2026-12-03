import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { yellow } from "./utils/colors";
import { fileExists, logError } from "./utils/utils";
import { BaseError } from "../../src/errors/BaseError";

/**
 * The bin system.
 *
 *   local   <project>/.module/.bin/<name>      installed by `mylang install`
 *   global  <MYLANG_HOME>/bin/<name>           installed by `mylang install -g`
 *                                              (MYLANG_HOME defaults to ~/.mylang)
 *
 * A package declares its commands in the "bin" field of its mylang.json, as npm does:
 *   "bin": "cli.ml"                       one command, named after the package
 *   "bin": { "tool": "src/tool.ml" }      several named commands
 *
 * Commands are started either from the shell (add the global bin directory to PATH) or with
 * `mylang exec <name>`, which looks in the local bin directories first and then in the global
 * one, and needs no PATH setup at all.
 */

const ModulesDir = ".module";
const LocalDir = ".bin";
const BinName = /^[A-Za-z0-9][\w.-]*$/;
const SafeEntry = /^[\w@+.\-/]+$/;

function globalRoot(): string {
  const override = process.env.MYLANG_HOME;

  return override ? path.resolve(override) : path.join(os.homedir(), ".mylang");
}

function globalBinDir(): string {
  return path.join(globalRoot(), "bin");
}

function binDirOf(root: string, isGlobal: boolean): string {
  return isGlobal
    ? path.join(root, "bin")
    : path.join(root, ModulesDir, LocalDir);
}

function shimFile(binDir: string, name: string): string {
  return path.join(binDir, process.platform === "win32" ? `${name}.cmd` : name);
}

async function readShim(binDir: string, name: string): Promise<Shim | null> {
  let text: string;

  try {
    text = await fs.readFile(shimFile(binDir, name), "utf8");
  } catch {
    return null;
  }

  const label =
    text.match(/^(?:#|REM)\s+mylang-bin:[ \t]*(.*?)\s*$/m)?.[1] ?? "";
  const entry =
    text.match(/^(?:#|REM)\s+mylang-entry:[ \t]*(.+?)\s*$/m)?.[1] ?? null;

  return { label, entry };
}

/**
 * Write the launcher files for one executable of a package.
 *
 * Every launcher carries two comment lines that the rest of the bin system reads back:
 *   mylang-bin:   who owns it ("owner/repo"), so a package never overwrites or removes
 *                 another package's command
 *   mylang-entry: the .ml file it starts, relative to the launcher, so `mylang exec`
 *                 can start it without going through the shell
 */
async function createBin(
  name: string,
  entry: string,
  binDir: string,
  owner = "",
) {
  await fs.mkdir(binDir, { recursive: true });

  const relativeRaw = path.relative(binDir, path.resolve(entry));
  const relative = relativeRaw.replace(/\\/g, "/");
  const absolute = path.isAbsolute(relativeRaw);

  const markers = (comment: string) => [
    `${comment} mylang-bin: ${owner}`,
    `${comment} mylang-entry: ${relative}`,
  ];

  if (process.platform === "win32") {
    await fs.writeFile(
      path.join(binDir, `${name}.cmd`),
      [
        "@echo off",
        ...markers("REM"),
        `mylang run "${absolute ? "" : "%~dp0"}${relative.replace(/\//g, "\\")}" -- %*`,
        "exit /b %errorlevel%",
        "",
      ].join("\r\n"),
    );

    await fs.writeFile(
      path.join(binDir, `${name}.ps1`),
      [
        ...markers("#"),
        `& mylang run "${absolute ? "" : "$PSScriptRoot/"}${relative}" -- @args`,
        "exit $LASTEXITCODE",
        "",
      ].join("\n"),
    );
  } else {
    const file = path.join(binDir, name);

    await fs.writeFile(
      file,
      [
        "#!/usr/bin/env sh",
        ...markers("#"),
        'SELF="$0"',
        'while [ -L "$SELF" ]; do',
        '  LINK="$(readlink "$SELF")"',
        '  case "$LINK" in /*) SELF="$LINK" ;; *) SELF="$(dirname "$SELF")/$LINK" ;; esac',
        "done",
        'DIR="$(cd "$(dirname "$SELF")" && pwd)"',
        `exec mylang run "$DIR/${relative}" -- "$@"`,
        "",
      ].join("\n"),
      { mode: 0o755 },
    );

    await fs.chmod(file, 0o755);
  }
}

/** `bin` as a name -> file map; a plain string is a command named after the package. */
async function normalizeBin(
  manifest: any,
  fallbackName: string,
): Promise<Record<string, string>> {
  const field = manifest?.bin;

  if (typeof field === "string") {
    const name =
      typeof manifest.name === "string" ? manifest.name : fallbackName;

    return { [name]: field };
  }

  if (field && typeof field === "object") {
    return Object.fromEntries(
      Object.entries(field).filter(([, entry]) => typeof entry === "string"),
    ) as Record<string, string>;
  }

  return {};
}

/**
 * Create the launchers for the commands a package declares.
 * Safe to run again: launchers owned by the same package are rewritten, launchers that
 * belong to someone else are left alone and reported.
 */
async function linkPackageBins(
  modulePath: string,
  label: string,
  binDir: string,
): Promise<LinkResult> {
  const result: LinkResult = { linked: [], skipped: [] };
  const manifestPath = path.join(modulePath, "mylang.json");

  if (!(await fileExists(manifestPath))) return result;

  let manifest: unknown;

  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  } catch (err) {
    result.skipped.push({
      name: "(mylang.json)",
      reason: `could not be read: ${(err as Error).message}`,
    });
    return result;
  }

  const root = path.resolve(modulePath);

  for (const [name, entry] of Object.entries(
    await normalizeBin(manifest, path.basename(modulePath)),
  )) {
    const skip = (reason: string) => result.skipped.push({ name, reason });

    if (!BinName.test(name)) {
      skip("invalid command name");
      continue;
    }

    if (!SafeEntry.test(entry)) {
      skip(`unsupported characters in "${entry}"`);
      continue;
    }

    const target = path.resolve(root, entry);
    const inside = path.relative(root, target);

    if (
      inside === ".." ||
      inside.startsWith(`..${path.sep}`) ||
      path.isAbsolute(inside)
    ) {
      skip(`"${entry}" is outside the package`);
      continue;
    }

    if (!(await fileExists(target)) || !(await fs.stat(target)).isFile()) {
      skip(`entry "${entry}" not found`);
      continue;
    }

    if (await fileExists(shimFile(binDir, name))) {
      const owner = (await readShim(binDir, name))?.label;

      if (owner !== label) {
        skip(`already provided by ${owner || "another program"}`);
        continue;
      }
    }

    await createBin(name, target, binDir, label);
    result.linked.push(name);
  }

  return result;
}

/** Remove every launcher in `binDir` that was created for `label`. Returns their names. */
async function unlinkPackageBins(
  label: string,
  binDir: string,
): Promise<string[]> {
  let files: string[];

  try {
    files = await fs.readdir(binDir);
  } catch {
    return [];
  }

  const removed = new Set<string>();

  for (const file of files) {
    const full = path.join(binDir, file);
    let head: string;

    try {
      if (!(await fs.stat(full)).isFile()) continue;
      head = (await fs.readFile(full, "utf8")).slice(0, 600);
    } catch {
      continue;
    }

    const owner = head.match(/^(?:#|REM)\s+mylang-bin:[ \t]*(.*?)\s*$/m)?.[1];

    if (owner === label) {
      await fs.rm(full, { force: true });
      removed.add(file.replace(/\.(cmd|ps1)$/i, ""));
    }
  }

  return [...removed];
}

/** Bin directories that exist, nearest project first, the global one last. */
async function binDirs(
  cwd: string,
): Promise<{ dir: string; global: boolean }[]> {
  const dirs: { dir: string; global: boolean }[] = [];
  let current = path.resolve(cwd);

  for (;;) {
    const candidate = path.join(current, ModulesDir, LocalDir);

    if (await fileExists(candidate))
      dirs.push({ dir: candidate, global: false });

    const parent = path.dirname(current);

    if (parent === current) break;
    current = parent;
  }

  const global = globalBinDir();

  if ((await fileExists(global)) && !dirs.some((d) => d.dir === global)) {
    dirs.push({ dir: global, global: true });
  }

  return dirs;
}

async function findBin(
  name: string,
  cwd: string,
): Promise<FoundBin | undefined> {
  if (!BinName.test(name)) return undefined;

  for (const { dir, global } of await binDirs(cwd)) {
    const shim = await readShim(dir, name);

    if (!shim?.entry) continue;

    const entry = path.resolve(dir, shim.entry);

    if (await fileExists(entry)) {
      return { name, label: shim.label, entry, dir, global };
    }
  }

  return undefined;
}

/** All commands visible from `cwd`. A local command hides a global one of the same name. */
async function listBins(cwd: string): Promise<FoundBin[]> {
  const seen = new Map<string, FoundBin>();

  for (const { dir, global } of await binDirs(cwd)) {
    let files: string[];

    try {
      files = await fs.readdir(dir);
    } catch {
      continue;
    }

    for (const file of files) {
      if (file.startsWith(".")) continue;
      if (process.platform === "win32" && !/\.cmd$/i.test(file)) continue;

      const name =
        process.platform === "win32" ? file.replace(/\.cmd$/i, "") : file;

      if (seen.has(name)) continue;

      const shim = await readShim(dir, name);

      if (!shim?.entry) continue;

      seen.set(name, {
        name,
        label: shim.label,
        entry: path.resolve(dir, shim.entry),
        dir,
        global,
      });
    }
  }

  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Make the commands of the project in `projectDir` available globally, pointing at its own files. */
async function linkProjectBins(projectDir: string) {
  const dir = path.resolve(projectDir);
  const manifestPath = path.join(dir, "mylang.json");

  if (!(await fileExists(manifestPath))) {
    throw new BaseError(`"mylang.json" not found in ${dir}.`, {
      code: "ENOTFOUND",
      files: [manifestPath],
      cause: { dir, manifestPath },
    });
  }

  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));

  if (!Object.keys(await normalizeBin(manifest, path.basename(dir))).length) {
    throw new BaseError('No "bin" field in mylang.json, nothing to link.', {
      code: "ENOTFOUND",
      files: [manifestPath],
    });
  }

  const name = String(manifest.name ?? path.basename(dir)).replace(
    /[^\w.@-]/g,
    "_",
  );
  const label = `link/${name}`;
  const binDir = globalBinDir();

  return { label, binDir, result: await linkPackageBins(dir, label, binDir) };
}

/** Remove the global commands created by `linkProjectBins` for this project. */
async function unlinkProjectBins(projectDir: string): Promise<string[]> {
  const dir = path.resolve(projectDir);
  const manifest = JSON.parse(
    await fs.readFile(path.join(dir, "mylang.json"), "utf8"),
  );
  const name = String(manifest.name ?? path.basename(dir)).replace(
    /[^\w.@-]/g,
    "_",
  );

  return await unlinkPackageBins(`link/${name}`, globalBinDir());
}

async function runLink(dir: string) {
  try {
    const { label, binDir, result } = await linkProjectBins(dir);

    for (const name of result.linked)
      console.log(`\x1b[32m✓ linked ${name}\x1b[0m  (${label})`);
    for (const s of result.skipped)
      console.log(`\x1b[33m! ${s.name} not linked: ${s.reason}\x1b[0m`);
    if (result.linked.length && !(await isOnPath(binDir)))
      console.log(pathHint(binDir));
  } catch (err) {
    logError(err, false);
    process.exitCode = 1;
  }
}

/** `env` with the bin directories in front of PATH, so scripts and commands can call each other by name. */
async function withBinPath(
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<NodeJS.ProcessEnv> {
  const key =
    Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
  const dirs = (await binDirs(cwd)).map((d) => d.dir);

  return {
    ...env,
    [key]: [...dirs, env[key]].filter(Boolean).join(path.delimiter),
  };
}

async function isOnPath(dir: string): Promise<boolean> {
  const norm = (p: string) =>
    process.platform === "win32"
      ? path.resolve(p).toLowerCase()
      : path.resolve(p);
  const target = norm(dir);

  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .some((p) => norm(p) === target);
}

/** One line telling the person how to put the global bin directory on PATH. */
function pathHint(dir: string): string {
  if (process.platform === "win32") {
    return yellow(
      `Add ${dir} to PATH (System Properties -> Environment Variables), or use \`mylang exec <command>\`.`,
    );
  }

  return yellow(
    `Add it to PATH:  export PATH="${dir}:$PATH"   (or use \`mylang exec <command>\`)`,
  );
}

export {
  ModulesDir,
  LocalDir,
  BinName,
  globalRoot,
  globalBinDir,
  normalizeBin,
  binDirOf,
  linkPackageBins,
  unlinkPackageBins,
  findBin,
  listBins,
  linkProjectBins,
  unlinkProjectBins,
  runLink,
  binDirs,
  withBinPath,
  isOnPath,
  pathHint,
};
