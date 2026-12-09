import {
  Permissions,
  PermissonKinds,
  isPermissionKind,
  splitList,
  type Grant,
  type PermissionKind,
} from "./Permissions";
import { ResourceLimits, parseSize, parseDuration } from "./ResourceLimits";
import {
  ResourceCounters,
  CountedKinds,
  Descriptions,
  type ResourceCountLimits,
} from "./ResourceCounters";
import {
  PermissionError,
  PermissionCodeError,
} from "../errors/runtime/PermissionError";

/**
 * Turns the security command-line flags into a `Permissions` policy and `ResourceLimits`.
 *
 *   mylang run app.ml --allow-read=./data --allow-net=api.telegram.org \
 *                     --deny-process --max-memory=256MB --timeout=30s
 *
 * Accepted forms: `--allow-read`, `--allow-read=a,b`, `--deny-net`, `--deny-net=host`,
 * `--allow-all` / `-A`, `--max-memory=<size>`, `--timeout=<duration>`.
 */

interface SecurityOptions {
  permissions: Permissions;
  limits: ResourceLimits;
  counters: ResourceCounters;
  used: string[];
}

interface ParseFlagsInit {
  base?: string;
  /** The `permissions` section of `mylang.json`: its presence alone makes a sandbox. */
  project?: unknown;
}

/** The flags that say what a program may do, without their `--`. */
const PermissionFlags = new Set([
  "allow-all",
  "deny-private-net",
  ...PermissonKinds.flatMap((kind) => [`allow-${kind}`, `deny-${kind}`]),
]);

/** Every flag a `permissions` section may hold: the permissions and the limits. */
const ProjectFlags = new Set([
  ...PermissionFlags,
  "max-memory",
  "timeout",
  "max-depth",
  ...CountedKinds.map((kind) => Descriptions[kind].flag.slice(2)),
]);

/** The value `flag` was given, in either of the shapes an options bag uses. */
function flagValue(options: Record<string, any>, flag: string): unknown {
  return options[camel(flag)] ?? options[flag];
}

function isGiven(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false;
}

/**
 * The section's entries as flag options, checked: a misspelt key would otherwise leave
 * the program with less protection than its author wrote down.
 */
function projectOptions(section: unknown): Record<string, unknown> {
  const invalid = (option: string, value: unknown, reason: string) =>
    new PermissionError(PermissionCodeError.InvalidPermissionValue, {
      option: `mylang.json permissions${option}`,
      value: JSON.stringify(value),
      reason,
    });

  if (
    typeof section !== "object" ||
    section === null ||
    Array.isArray(section)
  ) {
    throw invalid(
      "",
      section,
      'expected an object of flags, such as { "allow-read": ["./data"] }',
    );
  }

  for (const [key, value] of Object.entries(section)) {
    if (!ProjectFlags.has(key)) {
      throw invalid(`.${key}`, value, "not a security flag");
    }

    // "false" in quotes is a string, and a string grants: only a real boolean will do
    const [fits, expected] =
      key === "allow-all" || key === "deny-private-net"
        ? [typeof value === "boolean", "expected true or false"]
        : PermissionFlags.has(key)
          ? [
              typeof value === "boolean" ||
                (typeof value === "string" && value.trim() !== "") ||
                (Array.isArray(value) &&
                  value.length > 0 &&
                  value.every((entry) => typeof entry === "string")),
              "expected true, false or a list of strings, which cannot be empty",
            ]
          : [
              typeof value === "string" || typeof value === "number",
              "expected a number or a string such as 256MB or 30s",
            ];

    if (!fits) throw invalid(`.${key}`, value, expected);
  }

  return section as Record<string, unknown>;
}

/** Commander turns `--allow-read` into `allowRead`; accept both shapes. */
function camel(kind: string): string {
  return kind.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function toGrant(value: unknown): Grant {
  if (value === true || value === "" || value === undefined) return true;
  if (value === false) return false;

  if (Array.isArray(value)) {
    const entries = value.flatMap((entry) => splitList(String(entry)));
    return entries.length === 0 ? true : entries;
  }

  const entries = splitList(String(value));

  return entries.length === 0 ? true : entries;
}

/**
 * Build the security policy from an options object (as produced by commander) or from a
 * raw `argv` slice. Unknown keys are ignored, so it is safe to pass the whole options bag.
 */
function parseSecurityFlags(
  options: Record<string, any> = {},
  init: ParseFlagsInit = {},
): SecurityOptions {
  const allow: Partial<Record<PermissionKind, Grant>> = {};
  const deny: Partial<Record<PermissionKind, Grant>> = {};
  const used: string[] = [];

  // Permissions on the command line are the whole answer, never added to the file's: a
  // cloned project's mylang.json must not hand `--allow-process` to someone who ran it
  // with `--allow-read=.`. Its limits still apply, as they only ever narrow.
  const commandLine =
    isGiven(options["A"]) ||
    [...PermissionFlags].some((flag) => isGiven(flagValue(options, flag)));
  const sandbox = init.project !== undefined && !commandLine;

  if (init.project !== undefined) {
    const section = Object.entries(projectOptions(init.project)).filter(
      ([key]) => !commandLine || !PermissionFlags.has(key),
    );
    const given = Object.entries(options).filter(
      ([, value]) => value !== undefined,
    );

    options = { ...Object.fromEntries(section), ...Object.fromEntries(given) };
    used.push("mylang.json");
  }

  const allowAll = flagValue(options, "allow-all") ?? options["A"];

  if (allowAll) {
    used.push("--allow-all");
    for (const kind of PermissonKinds) allow[kind] = true;
  }

  for (const kind of PermissonKinds) {
    const allowValue = flagValue(options, `allow-${kind}`);
    const denyValue = flagValue(options, `deny-${kind}`);

    if (isGiven(allowValue)) {
      allow[kind] = toGrant(allowValue);

      // `--allow-read=` is the bare switch, but a list of nothing (`--allow-net=,`) is a
      // mistake that must not turn into `--allow-net`
      if (allowValue !== true && allowValue !== "" && allow[kind] === true) {
        throw new PermissionError(PermissionCodeError.InvalidPermissionValue, {
          option: `--allow-${kind}`,
          value: String(allowValue),
          reason: `an empty list would allow everything; give --allow-${kind} alone for that`,
        });
      }

      used.push(
        allowValue === true
          ? `--allow-${kind}`
          : `--allow-${kind}=${toGrantText(allow[kind]!)}`,
      );
    }

    if (isGiven(denyValue)) {
      deny[kind] = toGrant(denyValue);
      used.push(
        denyValue === true
          ? `--deny-${kind}`
          : `--deny-${kind}=${toGrantText(deny[kind]!)}`,
      );
    }
  }

  const denyPrivateNet = isGiven(flagValue(options, "deny-private-net"));

  if (denyPrivateNet) used.push("--deny-private-net");

  const trace = isGiven(flagValue(options, "trace-permissions"));

  const permissions = new Permissions({
    allow,
    deny,
    denyPrivateNet,
    sandbox,
    trace,
    ...(init.base !== undefined && { base: init.base }),
  });

  const rawMemory = flagValue(options, "max-memory");
  const rawTimeout = options["timeout"];

  let maxMemory: number | null = null;
  let timeout: number | null = null;

  if (isGiven(rawMemory)) {
    maxMemory = parseSize(String(rawMemory));

    if (maxMemory === null) {
      throw new PermissionError(PermissionCodeError.InvalidPermissionValue, {
        option: "--max-memory",
        value: String(rawMemory),
        reason: "expected a size such as 256MB, 512kb or 1g",
      });
    }

    used.push(`--max-memory=${rawMemory}`);
  }

  if (isGiven(rawTimeout)) {
    timeout = parseDuration(String(rawTimeout));

    if (timeout === null) {
      throw new PermissionError(PermissionCodeError.InvalidPermissionValue, {
        option: "--timeout",
        value: String(rawTimeout),
        reason: "expected a duration such as 30s, 500ms or 2m",
      });
    }

    used.push(`--timeout=${rawTimeout}`);
  }

  // `--max-open-files`, `--max-connections`, `--max-tasks`, `--max-workers`
  const counts: ResourceCountLimits = {};

  for (const kind of CountedKinds) {
    const parsed = wholeNumber(options, Descriptions[kind].flag, used);

    if (parsed !== null) counts[kind] = parsed;
  }

  const maxDepth = wholeNumber(options, "--max-depth", used);

  return {
    permissions,
    limits: new ResourceLimits({ maxMemory, timeout, maxDepth }),
    counters: new ResourceCounters(counts),
    used,
  };
}

/** A positive whole number given as `flag`, or `null` when it was not given. */
function wholeNumber(
  options: Record<string, any>,
  flag: string,
  used: string[],
): number | null {
  const raw = flagValue(options, flag.slice(2));

  if (!isGiven(raw)) return null;

  const parsed = Number(raw);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new PermissionError(PermissionCodeError.InvalidPermissionValue, {
      option: flag,
      value: String(raw),
      reason: "expected a positive whole number",
    });
  }

  used.push(`${flag}=${parsed}`);

  return parsed;
}

function toGrantText(grant: Grant): string {
  return grant === true ? "" : Array.isArray(grant) ? grant.join(",") : "";
}

/**
 * Parse raw `argv` entries (used by the REPL and by embedders that do not go through
 * commander). Returns an options bag in the shape `parseSecurityFlags` expects.
 */
function collectSecurityArgs(argv: string[]): Record<string, any> {
  const options: Record<string, any> = {};

  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;

    const equals = arg.indexOf("=");
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    const value = equals === -1 ? true : arg.slice(equals + 1);

    if (
      name === "allow-all" ||
      name === "deny-private-net" ||
      name === "trace-permissions"
    ) {
      options[camel(name)] = true;
      continue;
    }

    if (
      name === "max-memory" ||
      name === "timeout" ||
      name.startsWith("max-")
    ) {
      options[camel(name)] = value;
      continue;
    }

    const match = /^(allow|deny)-(.+)$/.exec(name);

    if (match && isPermissionKind(match[2]!)) {
      options[camel(name)] = value;
    }
  }

  return options;
}

export { parseSecurityFlags, collectSecurityArgs, type SecurityOptions };
