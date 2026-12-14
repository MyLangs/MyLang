/**
 * `.gitignore` files, read as Git reads them, so that what is not in the repository is not
 * formatted either. Each directory adds its own rules to those of the directories above
 * it; of all the rules that match a path the last one decides, and `!` takes a path back.
 */

import fs from "node:fs";
import path from "node:path";
import { Minimatch } from "minimatch";

interface Rule {
  /** The directory of the `.gitignore` the rule is in: its glob is relative to it. */
  base: string;
  glob: Minimatch;
  /** `!pattern`: what matches is not ignored after all. */
  negated: boolean;
  /** `pattern/`: only directories match. */
  directoryOnly: boolean;
}

/** One line of the `.gitignore` in `base`, or `null` for a blank line or a comment. */
function parseRule(line: string, base: string): Rule | null {
  let pattern = line.trimEnd();

  if (pattern === "" || pattern.startsWith("#")) return null;

  const negated = pattern.startsWith("!");

  if (negated) pattern = pattern.slice(1);

  const directoryOnly = pattern.endsWith("/");

  if (directoryOnly) pattern = pattern.slice(0, -1);

  // a pattern with a slash is anchored to its directory; any other matches at any depth
  const glob = pattern.includes("/")
    ? pattern.replace(/^\//, "")
    : `**/${pattern}`;

  return {
    base,
    glob: new Minimatch(glob, { dot: true, nobrace: true, noext: true }),
    negated,
    directoryOnly,
  };
}

/** The rules of the `.gitignore` in `dir` itself; none when there is no such file. */
async function rulesIn(dir: string): Promise<Rule[]> {
  let text: string;

  try {
    text = await fs.promises.readFile(path.join(dir, ".gitignore"), "utf8");
  } catch {
    return [];
  }

  return text
    .split(/\r?\n/)
    .map((line) => parseRule(line, dir))
    .filter((rule) => rule !== null);
}

/**
 * The rules that hold above `dir`, outermost first: those of every directory from the top
 * of its Git repository down to its parent. Outside a repository there are none.
 */
async function rulesAbove(dir: string): Promise<Rule[]> {
  const above: string[] = [];

  for (let at = dir; !fs.existsSync(path.join(at, ".git"));) {
    const parent = path.dirname(at);

    if (parent === at) return [];

    above.unshift(parent);
    at = parent;
  }

  return (await Promise.all(above.map(rulesIn))).flat();
}

/** Do `rules` ignore the file or directory `file`? */
function isGitIgnored(
  rules: readonly Rule[],
  file: string,
  directory: boolean,
): boolean {
  let ignored = false;

  for (const { base, glob, negated, directoryOnly } of rules) {
    if (negated !== ignored || (directoryOnly && !directory)) continue;

    const relative = path.relative(base, file).split(path.sep).join("/");

    if (glob.match(relative)) ignored = !negated;
  }

  return ignored;
}

export { rulesIn, rulesAbove, isGitIgnored, type Rule };
