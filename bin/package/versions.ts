/**
 * Package versions: git tags spelled as semantic versions (`v1.2.3` or `1.2.3`), and the
 * ranges a dependency may ask for, written the way npm writes them: `1.2.3`, `^1.2.3`,
 * `~1.2`, `1.x`, `>=1.0.0 <2.0.0`, `^1 || ^2`, `*` and `latest`.
 *
 * A pre-release (`2.0.0-beta.1`) is picked only by a range that names a pre-release of
 * the same version, so `^1.0.0` never moves anyone onto a beta.
 */

interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
  /** `1.2.3` or `1.2.3-beta.1`, without the `v` a tag may carry */
  text: string;
}

type Range = (version: Version) => boolean;

const VersionPattern =
  /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

const ComparatorPattern =
  /^(\^|~|>=|<=|>|<|=)?v?(\d{1,9}|[xX*])(?:\.(\d{1,9}|[xX*]))?(?:\.(\d{1,9}|[xX*]))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** Longer than any range a person writes; keeps a hostile mylang.json from costing much. */
const MaxRangeLength = 256;

function parseVersion(text: string): Version | null {
  const match = VersionPattern.exec(text);

  if (!match) return null;

  const [, major, minor, patch, pre] = match;
  const version = {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    pre: pre ? pre.split(".") : [],
  };

  return { ...version, text: text.replace(/^v/, "") };
}

function compareIdentifiers(a: string, b: string): number {
  const numeric = /^\d+$/;

  if (numeric.test(a) && numeric.test(b)) return Number(a) - Number(b);
  if (numeric.test(a)) return -1;
  if (numeric.test(b)) return 1;

  return a < b ? -1 : a > b ? 1 : 0;
}

function compareVersions(a: Version, b: Version): number {
  const core = a.major - b.major || a.minor - b.minor || a.patch - b.patch;

  if (core) return core;
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length;

  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    if (a.pre[i] === undefined) return -1;
    if (b.pre[i] === undefined) return 1;

    const order = compareIdentifiers(a.pre[i]!, b.pre[i]!);

    if (order) return order;
  }

  return 0;
}

function sameCore(a: Version, b: Version): boolean {
  return a.major === b.major && a.minor === b.minor && a.patch === b.patch;
}

const at = (major: number, minor: number, patch: number, pre: string[] = []) =>
  ({ major, minor, patch, pre, text: "" }) as Version;

/** One comparator as the versions it admits: `[from, below)` and the pre-release it names. */
function parseComparator(
  text: string,
): { test: Range; pre: Version | null } | null {
  const match = ComparatorPattern.exec(text);

  if (!match) return null;

  const [, op = "", rawMajor, rawMinor, rawPatch, rawPre] = match;
  const part = (value?: string) =>
    value === undefined || /^[xX*]$/.test(value) ? null : Number(value);
  const major = part(rawMajor);
  const minor = major === null ? null : part(rawMinor);
  const patch = minor === null ? null : part(rawPatch);
  const pre = rawPre ? rawPre.split(".") : [];
  const base = at(major ?? 0, minor ?? 0, patch ?? 0, pre);
  const named = patch !== null && pre.length ? base : null;

  const between = (from: Version | null, below: Version | null): Range => {
    return (v) =>
      (from === null || compareVersions(v, from) >= 0) &&
      (below === null || compareVersions(v, below) < 0);
  };

  // the first version past what a partial or a caret leaves open
  const next = (): Version | null => {
    if (major === null) return null;
    if (minor === null) return at(major + 1, 0, 0);
    if (patch === null) return at(major, minor + 1, 0);

    return null;
  };

  switch (op) {
    case "^": {
      if (major === null) return { test: between(null, null), pre: named };

      const below =
        major > 0 || minor === null
          ? at(major + 1, 0, 0)
          : minor > 0 || patch === null
            ? at(0, minor + 1, 0)
            : at(0, 0, patch + 1);

      return { test: between(base, below), pre: named };
    }
    case "~": {
      if (major === null) return { test: between(null, null), pre: named };

      const below =
        minor === null ? at(major + 1, 0, 0) : at(major, minor + 1, 0);

      return { test: between(base, below), pre: named };
    }
    case ">=":
      return { test: between(base, null), pre: named };
    case "<":
      return { test: between(null, base), pre: named };
    case ">": {
      const after = next();

      return {
        test: after
          ? between(after, null)
          : (v) => compareVersions(v, base) > 0,
        pre: named,
      };
    }
    case "<=": {
      const after = next();

      return {
        test: after
          ? between(null, after)
          : (v) => compareVersions(v, base) <= 0,
        pre: named,
      };
    }
    default:
      return patch === null
        ? { test: between(major === null ? null : base, next()), pre: null }
        : { test: (v) => compareVersions(v, base) === 0, pre: named };
  }
}

/** The range `spec` stands for, or `null` when it is not one (it may be a git ref). */
function parseRange(spec: string): Range | null {
  const text = spec.trim();

  if (text.length > MaxRangeLength) return null;
  if (text === "" || text === "latest") return parseRange("*");

  const alternatives: Range[] = [];

  for (const alternative of text.split("||")) {
    const parts = alternative.trim().split(/\s+/);
    const comparators = parts.map(parseComparator);

    if (!parts[0] || comparators.some((c) => c === null)) return null;

    const all = comparators as { test: Range; pre: Version | null }[];

    alternatives.push(
      (v) =>
        all.every((c) => c.test(v)) &&
        (!v.pre.length || all.some((c) => c.pre && sameCore(c.pre, v))),
    );
  }

  return (v) => alternatives.some((test) => test(v));
}

/** The version of MyLang that is running. */
const MyLangVersion: string = require("../../package.json").version;

/**
 * Why a mylang.json cannot be used with this MyLang, or `null` when it can: its
 * `engines.mylang` is a range, as `engines.node` is for npm, and this version is outside
 * it. A range that cannot be read is a reason too, rather than a requirement ignored.
 */
function engineProblem(config: unknown, who: string): string | null {
  const engines = (config as { engines?: unknown } | null)?.engines;

  if (engines === undefined) return null;

  const wanted = (engines as Record<string, unknown> | null)?.["mylang"];

  if (wanted === undefined && engines !== null && typeof engines === "object") {
    return null;
  }

  if (typeof wanted !== "string") {
    return `${who}: "engines.mylang" must be a version range such as ">=2.4.0"`;
  }

  const range = parseRange(wanted);

  if (!range) {
    return `${who}: "engines.mylang" is not a version range: "${wanted}"`;
  }

  return range(parseVersion(MyLangVersion)!)
    ? null
    : `${who} needs mylang ${wanted}, this is ${MyLangVersion}`;
}

/** The highest of `versions` that `range` admits, or `null`. */
function highest<T extends { version: Version }>(
  versions: T[],
  range: Range,
): T | null {
  return versions
    .filter((entry) => range(entry.version))
    .reduce<T | null>(
      (best, entry) =>
        best === null || compareVersions(entry.version, best.version) > 0
          ? entry
          : best,
      null,
    );
}

export {
  MyLangVersion,
  engineProblem,
  parseVersion,
  parseRange,
  compareVersions,
  highest,
  type Version,
  type Range,
};
