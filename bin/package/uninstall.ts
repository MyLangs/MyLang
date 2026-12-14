import fs from "node:fs/promises";
import path from "node:path";
import { fileExists, readConfig } from "./utils/utils";
import { writeProjectFile } from "./utils/projectFile";
import { ModulesDir, binDirOf, globalRoot, unlinkPackageBins } from "./bin";
import { BaseError } from "../../src/errors/BaseError";

const Buckets = ["dependencies", "devDependencies"] as const;

function assertSafe(name: string, label: string) {
  if (!/^[\w.-]+$/.test(name) || name === "." || name === "..") {
    throw new BaseError(`Invalid ${label}: "${name}"`, { code: "EINVAL" });
  }
}

function parseRef(ref: string): { owner?: string; packageName: string } {
  const [ownerRepo] = ref.split("@");
  const parts = ownerRepo!.split(":");

  if (parts.length === 1) {
    assertSafe(parts[0]!, "package name");
    return { packageName: parts[0]! };
  }

  const [owner, packageName] = parts;

  if (parts.length !== 2 || !owner || !packageName) {
    throw new BaseError(
      `Invalid package format: "${ref}". Expected "owner:repository" or "repository".`,
      { code: "EINVAL", cause: { ref } },
    );
  }

  assertSafe(owner, "owner");
  assertSafe(packageName, "package name");

  return { owner, packageName };
}

async function resolveOwner(
  config: MyLangJSON,
  packageName: string,
  modulesDir: string,
): Promise<string> {
  const owners = new Set<string>();

  for (const bucket of Buckets) {
    const stored = config[bucket]?.[packageName];
    if (typeof stored === "string") {
      const owner = stored.split("@")[0]!.split(":")[0];
      if (owner) owners.add(owner);
    }
  }

  if (!owners.size && (await fileExists(modulesDir))) {
    const entries = await fs.readdir(modulesDir, { withFileTypes: true });
    const checks = await Promise.all(
      entries.map(async (entry) => ({
        name: entry.name,
        found:
          entry.isDirectory() &&
          !entry.name.startsWith(".") &&
          (await fileExists(path.join(modulesDir, entry.name, packageName))),
      })),
    );

    for (const { name, found } of checks) {
      if (found) owners.add(name);
    }
  }

  if (!owners.size) {
    throw new BaseError(`Package "${packageName}" is not installed.`, {
      code: "ENOTFOUND",
      cause: { packageName },
    });
  }

  if (owners.size > 1) {
    const list = [...owners].map((o) => `${o}:${packageName}`).join(", ");

    throw new BaseError(
      `Ambiguous package "${packageName}". Specify the owner: ${list}`,
      { code: "EINVAL", cause: { packageName, owners: [...owners] } },
    );
  }
  return [...owners][0]!;
}

async function uninstallPackage(
  ref?: string,
  options: UninstallOptions = {},
): Promise<void> {
  if (!ref) {
    throw new BaseError(
      "Specify a package: mylang uninstall <owner:repo | repo>",
      { code: "EINVAL" },
    );
  }

  const isGlobal = Boolean(options.global);
  const root = isGlobal ? globalRoot() : process.cwd();
  const modulesDir = path.join(root, ModulesDir);
  const binDir = binDirOf(root, isGlobal);
  const filePath = path.join(root, "mylang.json");
  const config = await readConfig(root, isGlobal);

  const parsed = parseRef(ref);
  const packageName = parsed.packageName;
  const owner =
    parsed.owner ?? (await resolveOwner(config, packageName, modulesDir));

  let removedDir = false;
  const removedFrom: string[] = [];

  const removedBins = await unlinkPackageBins(
    `${owner}/${packageName}`,
    binDir,
  );

  const modulePath = path.join(modulesDir, owner, packageName);
  if (await fileExists(modulePath)) {
    await fs.rm(modulePath, { recursive: true, force: true });
    removedDir = true;

    const ownerDir = path.join(modulesDir, owner);
    if (
      (await fileExists(ownerDir)) &&
      (await fs.readdir(ownerDir)).length === 0
    ) {
      await fs.rmdir(ownerDir);
    }
  }

  for (const bucket of Buckets) {
    const stored = config[bucket]?.[packageName];
    if (typeof stored !== "string") continue;

    const storedOwner = stored.split("@")[0]!.split(":")[0];
    if (storedOwner === owner) {
      delete config[bucket]![packageName];
      removedFrom.push(bucket);
    }
  }

  if (removedFrom.length) {
    await writeProjectFile(filePath, config);
  }

  if (!removedDir && !removedFrom.length && !removedBins.length) {
    throw new BaseError(
      `Package "${owner}/${packageName}" is not installed${isGlobal ? " globally" : ""}.`,
      { code: "ENOTFOUND", cause: { owner, packageName } },
    );
  }

  console.log(`\x1b[32m✓ ${owner}/${packageName} removed.\x1b[0m`);

  if (removedBins.length) {
    console.log(`  \x1b[36mbin\x1b[0m removed: ${removedBins.join(", ")}`);
  }

  if (!removedDir) {
    console.log(
      `\x1b[33m~ Files were not found in ${modulesDir}, config entry removed.\x1b[0m`,
    );
  }

  if (!removedFrom.length) {
    console.log(`\x1b[33m~ Not listed in mylang.json, files removed.\x1b[0m`);
  }
}

export { uninstallPackage };
