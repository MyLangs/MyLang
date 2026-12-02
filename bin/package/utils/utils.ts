import fs from "fs/promises";
import path from "path";
import { BaseError } from "../../../src/errors/BaseError";
import { paintText } from "../../../src/output/colors";

function logError(err: unknown, verbose: boolean) {
  if (err instanceof BaseError) {
    console.error(paintText("31", verbose ? err.toString() : err.message));
  } else if (verbose && err instanceof Error && err.stack) {
    console.error(err.stack);
  } else {
    console.error(
      paintText("31", String(err instanceof Error ? err.message : err)),
    );
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readConfig(
  root: string,
  isGlobal: boolean,
): Promise<MyLangJSON> {
  const filePath = path.join(root, "mylang.json");

  if (isGlobal && !(await fileExists(filePath))) return {} as MyLangJSON;

  if (!(await fileExists(filePath))) {
    throw new BaseError(
      '"mylang.json" not found in the current directory. Run `mylang init` first.',
      { code: "ENOTFOUND", files: [filePath] },
    );
  }

  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

export { logError, fileExists, readConfig };
