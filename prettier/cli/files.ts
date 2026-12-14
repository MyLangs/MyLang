/**
 * Which files a run touches, and what each of them is.
 *
 * Paths on the command line are files, directories or globs. A directory is walked
 * directory by directory; what `ignore` or a `.gitignore` matches is skipped,
 * and installed modules are at any depth; directories skipped are not entered.
 *
 * Every file is one of:
 *
 *   markdown   `.md` - Prettier (with `external`), then the ```ml blocks by this formatter
 *   mylang     `.ml`, or what `include` matches - this formatter, streamed
 *   external   anything Prettier knows, when `external` is on
 *
 * A file of any other kind is never touched: it may be a picture, or someone's prose. One
 * named outright (or by a glob) is reported as skipped.
 */

import fs from "node:fs";
import path from "node:path";
import { minimatch } from "minimatch";
import { externalParser } from "../documents/external";
import {
  OptionError,
  matchesAny,
  toPosix,
  relativeTo,
  type FileOptions,
  type ProjectConfig,
} from "../config/options";
import {
  Categories,
  InstalledDirectories,
  MarkdownExtensions,
} from "../config/constants";
import { rulesIn, rulesAbove, isGitIgnored, type Rule } from "./gitignore";

type FileKind = "mylang" | "markdown" | "external";

/** The category a file is reported under: `MyLang`, `JSON`... or its extension. */
function categoryOf(file: string): string {
  const extension = path.extname(file).toLowerCase();

  return (
    Categories[extension] ??
    (extension ? extension.slice(1).toUpperCase() : "other")
  );
}

/**
 * How `file` is formatted with `options`, or `null` when it is not formatted at all.
 * `include` are the globs of the project's MyLang files, matched against `relative`.
 */
async function kindOf(
  file: string,
  relative: string,
  include: readonly string[],
  options: FileOptions,
): Promise<FileKind | null> {
  const extension = path.extname(file).toLowerCase();

  // Markdown is never read as MyLang: it is formatted as Markdown, or not at all
  if (MarkdownExtensions.has(extension))
    return options.markdown || options.external ? "markdown" : null;

  if (
    extension === ".ml" ||
    include.some((glob) => matchesGlob(relative, glob))
  )
    return "mylang";

  if (options.external && (await externalParser(file)) !== null)
    return "external";

  return null;
}

const isGlob = (text: string): boolean => /[*?[\]{}]/.test(text);

/** Does the project-relative `relative` match `glob`, dot files included? */
const matchesGlob = (relative: string, glob: string): boolean =>
  minimatch(relative, glob, { dot: true });

/** Is `relative` ignored? A directory also is when a glob names what is inside it (`dist/**`). */
function isIgnored(
  relative: string,
  config: ProjectConfig,
  directory: boolean,
): boolean {
  return (
    matchesAny(relative, config.ignore) ||
    (directory &&
      (matchesAny(relative + "/", config.ignore) ||
        matchesAny(relative + "/x", config.ignore)))
  );
}

/**
 * Every file under `dir` that `ignore` does not exclude (and, with `only`, that `only`
 * matches), walked lazily. `above` are the `.gitignore` rules of the directories over it.
 * Which of the files are formatted, and how, is `kindOf`'s decision.
 */
async function* walk(
  dir: string,
  root: string,
  config: ProjectConfig,
  above: readonly Rule[],
  only?: string,
): AsyncGenerator<string> {
  let entries: fs.Dirent[];

  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  const rules =
    config.gitignore && entries.some((entry) => entry.name === ".gitignore")
      ? [...above, ...(await rulesIn(dir))]
      : above;

  for (const entry of entries) {
    const directory = entry.isDirectory();

    if (directory && InstalledDirectories.has(entry.name)) continue;

    const full = path.join(dir, entry.name);
    const relative = relativeTo(root, full);

    if (
      isIgnored(relative, config, directory) ||
      isGitIgnored(rules, full, directory)
    )
      continue;

    if (directory) {
      yield* walk(full, root, config, rules, only);
    } else if (
      entry.isFile() &&
      (only === undefined || matchesGlob(relative, only))
    ) {
      yield full;
    }
  }
}

interface Selected {
  file: string;
  /** Named outright on the command line, rather than found in a directory or by a glob. */
  named: boolean;
}

/** The files the arguments name, in order, each once. */
async function* selectFiles(
  targets: string[],
  root: string,
  config: ProjectConfig,
): AsyncGenerator<Selected> {
  const seen = new Set<string>();
  const above = async (dir: string): Promise<Rule[]> =>
    config.gitignore ? rulesAbove(dir) : [];

  /** `file`, unless it was already selected. */
  const once = function* (file: string, named: boolean) {
    const resolved = path.resolve(file);

    if (seen.has(resolved)) return;

    seen.add(resolved);
    yield { file: resolved, named };
  };

  for (const target of targets.length > 0 ? targets : ["."]) {
    if (isGlob(target)) {
      const cwd = process.cwd();
      const rules = await above(cwd);

      for await (const file of walk(cwd, cwd, config, rules, toPosix(target)))
        yield* once(file, true);

      continue;
    }

    let stat: fs.Stats;

    try {
      stat = await fs.promises.stat(target);
    } catch {
      throw new OptionError(`no such file or directory: ${target}`);
    }

    if (stat.isDirectory()) {
      const dir = path.resolve(target);

      for await (const file of walk(dir, root, config, await above(dir)))
        yield* once(file, false);
    } else {
      const relative = relativeTo(root, target);

      if (!isIgnored(relative, config, false)) yield* once(target, true);
    }
  }
}

export {
  selectFiles,
  isIgnored,
  kindOf,
  categoryOf,
  type FileKind,
  type Selected,
};
