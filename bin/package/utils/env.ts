import path from "node:path";
import fs from "node:fs/promises";
import dotenv from "dotenv";
import { BaseError } from "../../../src/errors/BaseError";
import { readConfig, fileExists } from "./utils";

type EnvFiles = string | string[] | undefined;

function isEnvFileName(name: string): boolean {
  if (/\.(example|sample|template)$/i.test(name)) return false;
  return name === ".env" || name.startsWith(".env.") || name.endsWith(".env");
}

function envRank(name: string): number {
  if (name === ".env") return 0;
  return name.includes(".local") ? 2 : 1;
}

async function expandEnvPath(target: string): Promise<string[]> {
  let info;

  try {
    info = await fs.stat(target);
  } catch {
    throw new BaseError(`Env path not found: ${target}`, {
      cause: { code: "ENOENT", path: target },
      code: "ENOENT",
      files: [target],
    });
  }

  if (!info.isDirectory()) return [target];

  const entries = await fs.readdir(target, { withFileTypes: true });

  return entries
    .filter((e) => e.isFile() && isEnvFileName(e.name))
    .map((e) => e.name)
    .sort((a, b) => envRank(a) - envRank(b) || a.localeCompare(b))
    .map((name) => path.join(target, name));
}

async function loadEnv(isGlobal: boolean, files?: EnvFiles): Promise<string[]> {
  const root = process.cwd();

  let explicit = [files ?? []].flat().filter(Boolean);

  if (!explicit.length && (await fileExists(path.join(root, "mylang.json")))) {
    const config = await readConfig(root, isGlobal);
    explicit = [config?.env ?? []].flat().filter(Boolean);
  }

  const paths: string[] = [];

  if (explicit.length) {
    for (const item of explicit) {
      paths.push(...(await expandEnvPath(path.resolve(root, item))));
    }
  } else {
    const defaultFile = path.join(root, ".env");
    if (await fileExists(defaultFile)) paths.push(defaultFile);
  }

  if (!paths.length) return [];

  const result = dotenv.config({
    path: [...paths].reverse(),
    override: false,
    quiet: true,
  });

  if (result.error) {
    throw new BaseError(
      `Error loading environment variables: ${result.error.message}`,
      {
        cause: result.error,
        code: "ENOTFOUND",
        files: paths,
      },
    );
  }

  return paths;
}

export { loadEnv };
