import fs from "fs/promises";
import path from "path";
import { BaseError } from "../../../src/errors/BaseError";
import { paintText } from "../../../src/output/colors";

/** Where an error happened, as the innermost `file:line:column` it carries, shortened for reading. */
function whereOf(err: BaseError): string | null {
  for (let i = err.files.length - 1; i >= 0; i--) {
    // "BinaryExpression <file>:4:13", "price (<file>:3:10)" or "<file>:4:13";
    // "ArrayExpression <file>:3:8 (index 1)" names the item after the place
    const entry = err.files[i]!.trim().replace(/ \(index \d+\)$/, "");
    const found =
      /\(([^()]*:\d+:\d+)\)$/.exec(entry) ??
      /^(?:[A-Za-z]\w* )?(.*:\d+:\d+)$/.exec(entry);

    if (!found) continue;

    const [, place = "", line = ""] = /^(.*)(:\d+:\d+)$/.exec(found[1]!)!;
    const relative = path.relative(process.cwd(), place);

    return (
      (relative.startsWith("..") || path.isAbsolute(relative)
        ? place
        : relative) + line
    );
  }

  return null;
}

function logError(err: unknown, verbose: boolean) {
  if (err instanceof BaseError && !verbose) {
    const named =
      err.name && err.name !== "BaseError" && err.name !== "Error"
        ? `${err.name}: ${err.message}`
        : err.message;
    const where = whereOf(err);

    console.error(paintText("31", where ? `${named}\n  at ${where}` : named));
  } else if (err instanceof BaseError) {
    console.error(paintText("31", err.toString()));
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
