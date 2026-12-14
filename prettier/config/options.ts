/**
 * Formatter options: the defaults, how `mylang.json` and the command line override them,
 * and the checks that turn a mistyped option into a clear error instead of a silent default.
 *
 * Precedence, lowest first:
 *
 *   1. the defaults below
 *   2. the `"prettier"` section of `mylang.json` (or of the file given to `--config`)
 *   3. every entry of `"overrides"` whose `files` match the file, in order
 *   4. flags on the command line
 */

import fs from "node:fs";
import path from "node:path";
import { Minimatch } from "minimatch";
import { DefaultProjectConfig } from "./constants";

type QuoteStyle = "double" | "single" | "preserve";
type EndOfLine = "lf" | "crlf";
type WrapStyle = "auto" | "preserve";
type OutputStyle = "list" | "grouped";

/** How one MyLang source is laid out. */
interface FormatOptions {
  /** Spaces per level of indentation (ignored for the width of a tab when `useTabs`). */
  indent: number;
  /** Indent with tabs instead of spaces. */
  useTabs: boolean;
  /** Lines longer than this are broken at the commas of a bracket that closes on them; 0 never breaks. */
  printWidth: number;
  /** The quote plain strings are written with. `"""` and `$"..."` strings are never touched. */
  quote: QuoteStyle;
  /** `{ a: 1 }` rather than `{a: 1}`. */
  bracketSpacing: boolean;
  /** Runs of empty lines are cut down to this many. */
  maxBlankLines: number;
  /** The line ending written. */
  endOfLine: EndOfLine;
  /** End a non-empty file with exactly one line break. */
  finalNewline: boolean;
  /** `auto` joins and breaks bracket groups to fit `printWidth`; `preserve` keeps the author's line breaks. */
  wrap: WrapStyle;
  /** Format only files that start with a `// @format` (or `// @prettier`) comment. */
  requirePragma: boolean;
  /** Add `// @format` to the top of every file formatted that does not have it. */
  insertPragma: boolean;
}

/** Settings that also choose how a file is handled, not only how MyLang is laid out. */
interface FileOptions extends FormatOptions {
  /** Hand files that are not MyLang to Prettier: `false`, `true`, or extra Prettier options. */
  external: boolean | Record<string, unknown>;
  /** Format the ```ml code blocks of Markdown files. */
  markdown: boolean;
}

interface Override {
  /** Globs, relative to the project, of the files the options apply to. */
  files: string[];
  /** Globs of files left out even when `files` matches them. */
  excludeFiles: string[];
  options: Partial<FileOptions>;
}

interface FileSelection {
  /** Which files are MyLang sources, whatever their name (globs, relative to the project). */
  include: string[];
  /** Files and directories never touched (globs, relative to the project). */
  ignore: string[];
  /** Leave out what the `.gitignore` files of the project list. */
  gitignore: boolean;
  /** Pass over the files found formatted before that have not changed since. */
  cache: boolean;
}

interface ProjectConfig extends FileOptions, FileSelection {
  /** Options for some files only. */
  overrides: Override[];
  /** `list` prints one line per file; `grouped` groups the files by their kind. */
  output: OutputStyle;
}

class OptionError extends Error {
  override name = "PrettierOptionError";
}

/** Reads one option's value, or throws a message that says what was expected. */
type Reader = (name: string, value: unknown, source: string) => unknown;

/** The error for option `name`, which must be `expected`; `got` shows what it was. */
function invalid(
  name: string,
  expected: string,
  ...got: unknown[]
): OptionError {
  const shown = got.length > 0 ? `, got ${JSON.stringify(got[0])}` : "";

  return new OptionError(
    `prettier option '${name}' must be ${expected}${shown}`,
  );
}

function expectInt(min: number, max: number): Reader {
  return (name, value) => {
    const number =
      typeof value === "string" && value.trim() !== "" ? Number(value) : value;

    if (
      typeof number === "number" &&
      Number.isInteger(number) &&
      number >= min &&
      number <= max
    )
      return number;

    throw invalid(name, `a whole number from ${min} to ${max}`, value);
  };
}

const expectBool: Reader = (name, value) => {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;

  throw invalid(name, "true or false", value);
};

function expectOneOf(...allowed: string[]): Reader {
  return (name, value) => {
    if (typeof value === "string" && allowed.includes(value)) return value;

    throw invalid(name, `one of ${allowed.join(", ")}`, value);
  };
}

/** A glob or a list of globs, always returned as a list. */
const expectGlobs: Reader = (name, value) => {
  if (typeof value === "string") return [value];

  if (Array.isArray(value) && value.every((item) => typeof item === "string"))
    return value;

  throw invalid(name, "a glob or a list of glob strings");
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const expectExternal: Reader = (name, value) => {
  if (isObject(value)) return value;

  if (typeof value === "boolean") return value;
  if (value === "true" || value === "false") return value === "true";

  throw invalid(name, "true, false or an object of Prettier options", value);
};

/** Every option a file can have, and how each is read. */
const FileOptionReaders: Record<keyof FileOptions, Reader> = {
  indent: expectInt(1, 16),
  useTabs: expectBool,
  printWidth: expectInt(0, 1000),
  quote: expectOneOf("double", "single", "preserve"),
  bracketSpacing: expectBool,
  maxBlankLines: expectInt(0, 10),
  endOfLine: expectOneOf("lf", "crlf"),
  finalNewline: expectBool,
  wrap: expectOneOf("auto", "preserve"),
  requirePragma: expectBool,
  insertPragma: expectBool,
  external: expectExternal,
  markdown: expectBool,
};

const expectOverrides: Reader = (name, value, source) => {
  if (!Array.isArray(value)) throw invalid(name, "a list");

  return value.map((entry, index): Override => {
    const where = `${name}[${index}]`;

    if (
      !isObject(entry) ||
      entry["files"] === undefined ||
      !isObject(entry["options"])
    )
      throw invalid(where, 'an object with "files" and "options"');

    for (const key of Object.keys(entry)) {
      if (!["files", "excludeFiles", "options"].includes(key))
        throw new OptionError(
          `unknown key '${key}' in prettier option '${where}'`,
        );
    }

    const globs = (key: string): string[] =>
      entry[key] === undefined
        ? []
        : (expectGlobs(`${where}.${key}`, entry[key], source) as string[]);

    return {
      files: globs("files"),
      excludeFiles: globs("excludeFiles"),
      options: readFields(
        entry["options"],
        FileOptionReaders,
        `${where}.options in ${source}`,
      ),
    };
  });
};

const ProjectOptionReaders: Record<keyof ProjectConfig, Reader> = {
  ...FileOptionReaders,
  include: expectGlobs,
  ignore: expectGlobs,
  gitignore: expectBool,
  cache: expectBool,
  overrides: expectOverrides,
  output: expectOneOf("list", "grouped"),
};

/** How many letters must be added, removed or changed to turn `a` into `b`. */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);

  for (let i = 1; i <= a.length; i++) {
    const next = [i];

    for (let j = 1; j <= b.length; j++)
      next.push(
        Math.min(
          row[j]! + 1,
          next[j - 1]! + 1,
          row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );

    row = next;
  }

  return row[b.length]!;
}

/** What an unknown `name` was probably meant to be, or every known name. */
function suggestion(name: string, known: readonly string[]): string {
  const distance = (option: string): number =>
    editDistance(name.toLowerCase(), option.toLowerCase());
  const [closest = ""] = [...known].sort((a, b) => distance(a) - distance(b));

  return distance(closest) <= Math.max(2, Math.floor(closest.length / 3))
    ? `did you mean '${closest}'?`
    : `known options: ${known.join(", ")}`;
}

/**
 * Validate the options of `raw` against `readers` and return them typed. An unknown name
 * is an error: a misspelt option that silently does nothing is the worst kind of setting.
 */
function readFields<T>(
  raw: Record<string, unknown>,
  readers: Record<string, Reader>,
  source: string,
): Partial<T> {
  const out: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue;

    const read = readers[name];

    if (!read) {
      throw new OptionError(
        `unknown prettier option '${name}' in ${source}; ${suggestion(name, Object.keys(readers))}`,
      );
    }

    out[name] = read(name, value, source);
  }

  return out as Partial<T>;
}

/** Validate a partial set of project options from any source. */
function readOptions(
  raw: Record<string, unknown>,
  source: string,
): Partial<ProjectConfig> {
  return readFields<ProjectConfig>(raw, ProjectOptionReaders, source);
}

/** The value of `--jobs`: how many files are formatted at once, at most. */
const readJobs = (value: string): number =>
  expectInt(1, 256)("jobs", value, "the command line") as number;

interface LoadedConfig {
  config: ProjectConfig;
  /** The file the settings came from, or `null` for the defaults alone. */
  file: string | null;
  /** The directory globs are relative to. */
  root: string;
}

/** The nearest `mylang.json` at or above `start`, or `null`. */
function findProjectFile(start: string): string | null {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "mylang.json");

    if (fs.existsSync(candidate)) return candidate;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * The project's settings. With `explicit` the file is read whatever it is called, and its
 * absence is an error; otherwise `mylang.json` is looked for from `start` upwards, the
 * way `mylang` finds its project everywhere else.
 */
function loadConfig(
  start: string,
  explicit: string | null,
  useFile = true,
): LoadedConfig {
  const defaults: LoadedConfig = {
    config: { ...DefaultProjectConfig },
    file: null,
    root: start,
  };

  if (!useFile) return defaults;

  const file = explicit ? path.resolve(explicit) : findProjectFile(start);

  if (explicit && !fs.existsSync(file!))
    throw new OptionError(`config file not found: ${explicit}`);
  if (!file) return defaults;

  let parsed: unknown;

  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new OptionError(
      `cannot read ${file}: ${(error as Error)?.message ?? error}`,
    );
  }

  const section = prettierSection(parsed, file);

  if (!isObject(section))
    throw new OptionError(`"prettier" in ${file} must be an object`);

  return {
    config: { ...DefaultProjectConfig, ...readOptions(section, file) },
    file,
    root: path.dirname(file),
  };
}

/**
 * The settings in the parsed `file`: `mylang.json` keeps them under "prettier" (none there
 * means the defaults); a file of their own may hold them bare.
 */
function prettierSection(parsed: unknown, file: string): unknown {
  if (isObject(parsed) && "prettier" in parsed) return parsed["prettier"];

  return path.basename(file) === "mylang.json" ? {} : parsed;
}

const toPosix = (file: string): string => file.split(path.sep).join("/");

/** `file` relative to `root`, with `/` between its parts. */
const relativeTo = (root: string, file: string): string =>
  toPosix(path.relative(root, path.resolve(file)));

/** The globs used so far, compiled once: each is matched against every file. */
const compiled = new Map<string, Minimatch>();

function compile(glob: string): Minimatch {
  let matcher = compiled.get(glob);

  if (!matcher) {
    // `matchBase` lets a glob without a slash, like `*.test.ml`, match in any directory
    matcher = new Minimatch(glob, { dot: true, matchBase: true });
    compiled.set(glob, matcher);
  }

  return matcher;
}

/** Does the project-relative path `relative` match any of `globs`? */
const matchesAny = (relative: string, globs: readonly string[]): boolean =>
  globs.some((glob) => compile(glob).match(relative));

/**
 * The options for one file: the project's, then every matching override in order, then
 * the flags given on the command line (`flags`), which always win.
 */
function optionsFor(
  file: string,
  config: ProjectConfig,
  root: string,
  flags: Partial<FileOptions> = {},
): FileOptions {
  const relative = relativeTo(root, file);
  let options: FileOptions = pickFileOptions(config);

  for (const override of config.overrides) {
    if (
      matchesAny(relative, override.files) &&
      !matchesAny(relative, override.excludeFiles)
    )
      options = { ...options, ...override.options };
  }

  return { ...options, ...flags };
}

/** Only the file options of a project configuration. */
function pickFileOptions(config: FileOptions): FileOptions {
  const names = Object.keys(FileOptionReaders) as (keyof FileOptions)[];

  return Object.fromEntries(
    names.map((name) => [name, config[name]]),
  ) as unknown as FileOptions;
}

export {
  OptionError,
  readOptions,
  readJobs,
  loadConfig,
  optionsFor,
  matchesAny,
  toPosix,
  relativeTo,
  type FormatOptions,
  type FileOptions,
  type FileSelection,
  type ProjectConfig,
  type Override,
  type QuoteStyle,
  type EndOfLine,
  type WrapStyle,
  type OutputStyle,
  type LoadedConfig,
};
