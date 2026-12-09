import {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve as resolvePath,
  sep,
} from "node:path";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { BlockList, isIP } from "node:net";
import {
  PermissionError,
  PermissionCodeError,
} from "../errors/runtime/PermissionError";

/**
 * Permission model of MyLang2.
 *
 * A program runs under a `Permissions` policy that is built once, from the CLI flags, and
 * then consulted by every library that touches the outside world (`fs`, `net/http`, `tcp`,
 * `udp`, `dns`, `ws`, `process`, `os`, `workers`, `archive`, ...).
 *
 * Modes
 * -----
 *   unrestricted - no `--allow-*` flag was given: everything is permitted except the kinds
 *                  explicitly denied with `--deny-*`. This is the default, so existing
 *                  programs keep working unchanged.
 *   sandbox      - at least one `--allow-*` flag was given, or `mylang.json` has a
 *                  `permissions` section: every kind is denied unless it was explicitly
 *                  allowed. `--deny-*` always wins over `--allow-*`.
 *
 * A kind may be allowed wholesale (`--allow-read`) or narrowed to a list
 * (`--allow-read=./data,./tmp`, `--allow-net=api.telegram.org`).
 */

type Grant = boolean | string[];

type PermissionKind =
  "read" | "write" | "net" | "env" | "process" | "shell" | "sys" | "worker";

const PermissonKinds: readonly PermissionKind[] = [
  "read",
  "write",
  "net",
  "env",
  "process",
  "shell",
  "sys",
  "worker",
];

interface PermissionsInit {
  /** Explicit allow lists, keyed by kind. */
  allow?: Partial<Record<PermissionKind, Grant>>;
  /** Explicit deny lists, keyed by kind. Deny always wins. */
  deny?: Partial<Record<PermissionKind, Grant>>;
  /** Directory that relative path grants are resolved against (defaults to cwd). */
  base?: string;
  /** `--deny-private-net`: loopback, private, link-local and similar addresses are refused. */
  denyPrivateNet?: boolean;
  /** Deny every kind not allowed, even with no allow list (a `permissions` section). */
  sandbox?: boolean;
  /** `--trace-permissions`: print every check and remember what was asked for. */
  trace?: boolean;
}

const PrivateAddresses = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  PrivateAddresses.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  PrivateAddresses.addSubnet(network, prefix, "ipv6");
}

/** `[::1]` -> `::1`, `::ffff:10.0.0.1` -> `10.0.0.1`. */
function plainAddress(address: string): string {
  const bare = address.replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);

  return mapped ? mapped[1]! : bare;
}

function isPrivateAddress(address: string): boolean {
  const ip = plainAddress(address);
  const family = isIP(ip);

  return (
    family !== 0 && PrivateAddresses.check(ip, family === 4 ? "ipv4" : "ipv6")
  );
}

function isPermissionKind(value: string): value is PermissionKind {
  return (PermissonKinds as readonly string[]).includes(value);
}

/** Split `a,b , c` into `["a", "b", "c"]`, dropping empties. */
function splitList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

const windows = process.platform === "win32";

function isLocalHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");

  return (
    name === "localhost" ||
    name === "::1" ||
    name === hostname().toLowerCase() ||
    (isIP(name) === 4 && name.startsWith("127."))
  );
}

/**
 * Windows reaches one file under many spellings: `\\?\C:\x`, `\\.\C:\x`,
 * `\\?\UNC\localhost\C$\x` and `\\localhost\C$\x` are all `C:\x`.
 *
 * Only a drive or a share is unwrapped: `\\.\pipe\docker_engine` is a device, and read as
 * a relative `pipe\docker_engine` it fell inside `--allow-read=.`.
 */
function toLocalPath(target: string): string {
  if (!windows) return target;

  let path = target.replace(/\//g, "\\");
  const device = /^\\\\[?.]\\(?:(unc)\\|(?=[a-z]:))/i.exec(path);

  if (device) path = (device[1] ? "\\\\" : "") + path.slice(device[0].length);

  const share = /^\\\\([^\\]+)\\([a-z])\$(?=\\|$)/i.exec(path);

  if (share && isLocalHost(share[1]!)) {
    path = `${share[2]}:` + path.slice(share[0].length);
  }

  return path;
}

/**
 * The machine a `\\server\share\...` path is on, or `null` for this one: opening it is a
 * network connection, and resolving its name a DNS query, so it needs `--allow-net` too.
 */
function remoteHost(path: string): string | null {
  const unc = windows ? /^\\\\([^\\]+)\\/.exec(path) : null;

  if (!unc) return null;

  const host = unc[1]!;

  return host === "." || host === "?" || isLocalHost(host)
    ? null
    : host.toLowerCase();
}

/**
 * What a special file on Linux hands out beyond its bytes: a process's environment is the
 * environment, and its memory - or the machine's - is everything, as code written there
 * runs outside the policy.
 */
function specialFile(path: string): "env" | "all" | null {
  if (process.platform !== "linux") return null;

  const full = resolveLinks(path);

  const proc =
    /^\/proc\/(?:\d+|self|thread-self)(?:\/task\/\d+)?\/(environ|mem)$/.exec(
      full,
    );

  if (proc) return proc[1] === "environ" ? "env" : "all";

  return /^\/dev\/(?:k?mem|port)$/.test(full) ? "all" : null;
}

const CommandExtensions = windows
  ? (process.env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
  : [];

function isExecutable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (!windows) accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The program `command` names, as an absolute real path, or `null`.
 *
 * A bare name is looked up only in the absolute directories of `PATH`: not in the working
 * directory, which Windows would search first, so a program cannot drop its own `git.exe`
 * next to itself and have it run as the allowed `git`.
 */
function findCommand(command: string, from = process.cwd()): string | null {
  const local = toLocalPath(command);
  const candidates =
    isAbsolute(local) || /[\\/]/.test(local)
      ? [resolvePath(from, local)]
      : (process.env["PATH"] ?? "")
          .split(delimiter)
          .filter((dir) => isAbsolute(dir))
          .map((dir) => join(dir, local));

  for (const candidate of candidates) {
    const spellings = windows
      ? [
          ...(extname(candidate) ? [candidate] : []),
          ...CommandExtensions.map((ext) => candidate + ext),
        ]
      : [candidate];
    const found = spellings.find(isExecutable);

    if (found) return realpathSync.native(found);
  }

  return null;
}

function samePath(a: string, b: string): boolean {
  return windows ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** `/a/b` contains `/a/b` and `/a/b/c`, but not `/a/bc`; case-blind on Windows. */
function isInside(parent: string, child: string): boolean {
  if (samePath(parent, child)) return true;

  if (windows) {
    parent = parent.toLowerCase();
    child = child.toLowerCase();
  }

  const prefix = parent.endsWith(sep) ? parent : parent + sep;

  return child.startsWith(prefix);
}

/**
 * The path with every symbolic link resolved.
 *
 * Comparing paths as text is not enough: a link inside an allowed directory can point
 * anywhere, so `--allow-read=./data` plus `./data/link` would otherwise hand out the whole
 * file system. Both the grants and the targets are resolved through this, so a link is
 * judged by where it actually leads.
 *
 * A path that does not exist yet (the usual case for a write) has no real path of its own,
 * so the nearest existing ancestor is resolved and the remaining segments are appended -
 * which is what decides where the file would be created.
 */
function resolveLinks(full: string): string {
  // a share or a device is not touched before the check: resolving `\\host\share` is
  // already the connection, and opening `\\.\pipe\x` to resolve it connects to the pipe
  if (remoteHost(full) !== null || (windows && /^\\\\[.?]\\/.test(full))) {
    return full;
  }

  try {
    return realpathSync.native(full);
  } catch {
    // does not exist yet: fall through and resolve as much of it as does
  }

  const tail: string[] = [basename(full)];
  let dir = dirname(full);

  for (;;) {
    try {
      return join(realpathSync.native(dir), ...tail.slice().reverse());
    } catch {
      const parent = dirname(dir);

      if (parent === dir) return full;

      tail.push(basename(dir));
      dir = parent;
    }
  }
}

/** `Example.COM.` -> `example.com`: the trailing dot names the same host. */
function hostName(host: string): string {
  return host.toLowerCase().replace(/\.$/, "");
}

/**
 * Split a net target into host and (optional) port.
 * Accepts `host`, `host:port`, `[v6]:port` and full URLs (`https://host/path`).
 */
function parseNetTarget(target: string): { host: string; port: string | null } {
  let value = String(target).trim();

  const schemeMatch = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.exec(value);

  if (schemeMatch) {
    try {
      const url = new URL(value);

      return {
        host: hostName(url.hostname),
        port: url.port ? url.port : null,
      };
    } catch {
      value = value.slice(schemeMatch[0].length);
    }
  }

  const slash = value.indexOf("/");
  if (slash !== -1) value = value.slice(0, slash);

  if (value.startsWith("[")) {
    const close = value.indexOf("]");

    if (close !== -1) {
      const host = hostName(value.slice(1, close));
      const rest = value.slice(close + 1);

      return {
        host,
        port: rest.startsWith(":") ? rest.slice(1) : null,
      };
    }
  }

  const colon = value.lastIndexOf(":");

  if (colon !== -1 && value.indexOf(":") === colon) {
    return {
      host: hostName(value.slice(0, colon)),
      port: value.slice(colon + 1) || null,
    };
  }

  return { host: hostName(value), port: null };
}

/** `host` or `host:port`, the form a net grant is kept in. */
function netEntry(target: string): string {
  const { host, port } = parseNetTarget(target);

  return port ? `${host}:${port}` : host;
}

class Permissions {
  public readonly sandboxed: boolean;
  public readonly denyPrivateNet: boolean;
  public readonly trace: boolean;

  private readonly allow: Map<PermissionKind, Grant> = new Map();
  private readonly denied: Map<PermissionKind, Grant> = new Map();
  private readonly base: string;
  /** What the program asked for under `--trace-permissions`; `true` is a whole kind. */
  private readonly asked: Map<PermissionKind, Set<string> | true> = new Map();

  constructor(init: PermissionsInit = {}) {
    this.base = init.base ?? process.cwd();

    for (const kind of PermissonKinds) {
      const grant = init.allow?.[kind];
      if (grant !== undefined)
        this.allow.set(kind, this.normalize(kind, grant));

      const refusal = init.deny?.[kind];
      if (refusal !== undefined)
        this.denied.set(kind, this.normalize(kind, refusal));
    }

    this.sandboxed = init.sandbox === true || this.allow.size > 0;
    this.denyPrivateNet = init.denyPrivateNet === true;
    this.trace = init.trace === true;
  }

  /** A policy that permits everything: used when no security flags were given at all. */
  static unrestricted(base?: string): Permissions {
    return new Permissions(base === undefined ? {} : { base });
  }

  /** Human-readable description of the policy, for `mylang info` and error hints. */
  describe(): Record<string, string> {
    const summary: Record<string, string> = {};

    for (const kind of PermissonKinds) {
      const refusal = this.denied.get(kind);

      if (refusal === true) {
        summary[kind] = "denied";
        continue;
      }

      const grant = this.allow.get(kind);

      if (grant === true) summary[kind] = "allowed";
      else if (Array.isArray(grant)) summary[kind] = grant.join(", ");
      else summary[kind] = this.sandboxed ? "denied" : "allowed";

      if (Array.isArray(refusal) && refusal.length > 0) {
        summary[kind] += ` (except ${refusal.join(", ")})`;
      }
    }

    if (this.denyPrivateNet) summary["net"] += " (no private addresses)";

    return summary;
  }

  /**
   * The policy as plain data, so another thread can rebuild exactly this one.
   *
   * The stored grants are already normalized - absolute paths, lowercased hosts - and
   * normalizing them again changes nothing, so a rebuilt policy decides every check the
   * same way this one does. Coarse booleans would not do: a worker given `read: true`
   * because `--allow-read=./data` was set would be able to read anything.
   */
  serialize(): PermissionsInit {
    const allow: Partial<Record<PermissionKind, Grant>> = {};
    const deny: Partial<Record<PermissionKind, Grant>> = {};

    for (const [kind, grant] of this.allow) {
      allow[kind] = Array.isArray(grant) ? grant.slice() : grant;
    }

    for (const [kind, grant] of this.denied) {
      deny[kind] = Array.isArray(grant) ? grant.slice() : grant;
    }

    return {
      base: this.base,
      allow,
      deny,
      denyPrivateNet: this.denyPrivateNet,
      sandbox: this.sandboxed,
      trace: this.trace,
    };
  }

  /** Is `target` permitted for `kind`? Never throws. */
  query(kind: PermissionKind, target?: string): boolean {
    if (
      (kind === "read" || kind === "write") &&
      target !== undefined &&
      !this.onlyFiles(target)
    ) {
      return false;
    }

    if (this.refuses(kind, target)) return false;

    const grant = this.allow.get(kind);

    if (grant === true) return true;

    if (Array.isArray(grant)) return this.matches(kind, grant, target);

    return !this.sandboxed;
  }

  /** The path reaches nothing but a file, or the policy also allows what else it reaches. */
  private onlyFiles(target: string): boolean {
    const resolved = this.resolve(target);
    const host = remoteHost(resolved);

    if (host !== null) {
      return this.query("net", host) && !this.refusesAddress(host);
    }

    const special = specialFile(resolved);

    if (special === null) return true;

    return special === "env" ? this.allowsAll("env") : this.unrestricted();
  }

  /** A `--deny-*` names `target`, or the whole kind. */
  refuses(kind: PermissionKind, target?: string): boolean {
    const refusal = this.denied.get(kind);

    return (
      refusal === true ||
      (Array.isArray(refusal) && this.matches(kind, refusal, target))
    );
  }

  /** The whole kind is permitted: no list narrows it either way. */
  allowsAll(kind: PermissionKind): boolean {
    const grant = this.allow.get(kind);

    return (
      !this.denied.has(kind) &&
      (grant === true || (!this.sandboxed && grant === undefined))
    );
  }

  /** A process list is in force, so commands are found by their real path, not their name. */
  pinsCommands(): boolean {
    return (
      Array.isArray(this.allow.get("process")) ||
      Array.isArray(this.denied.get("process"))
    );
  }

  /** No flag narrows anything, so native code cannot widen the policy. */
  unrestricted(): boolean {
    return (
      this.denied.size === 0 &&
      !this.denyPrivateNet &&
      PermissonKinds.every((kind) => this.query(kind))
    );
  }

  /** Throw a `PermissionError` unless `target` is permitted for `kind`. */
  check(kind: PermissionKind, target?: string, files?: string[]): void {
    const allowed = this.query(kind, target);

    if (this.trace) this.record(kind, target, allowed);

    if (allowed) return;

    this.refuse(
      kind,
      target === undefined ? kind : this.display(kind, target),
      files,
    );
  }

  /**
   * An address a host name resolved to, checked before it is connected to: `--deny-net`
   * names it, or `--deny-private-net` refuses it unless `--allow-net` names it exactly.
   */
  checkAddress(address: string): void {
    if (this.refusesAddress(address)) this.refuse("net", plainAddress(address));
  }

  /** `checkAddress` without the throw. */
  refusesAddress(address: string): boolean {
    const ip = plainAddress(address);
    const refusal = this.denied.get("net");
    const names = (entries: Grant | undefined) =>
      Array.isArray(entries) && this.matches("net", entries, ip);

    return (
      refusal === true ||
      names(refusal) ||
      (this.denyPrivateNet &&
        isPrivateAddress(ip) &&
        !names(this.allow.get("net")))
    );
  }

  private record(
    kind: PermissionKind,
    target: string | undefined,
    allowed: boolean,
  ) {
    const shown = target === undefined ? "" : this.display(kind, target);

    process.stderr.write(
      `\x1b[90mpermission ${kind}${shown && ` ${shown}`}: ${allowed ? "allowed" : "denied"}\x1b[0m\n`,
    );

    const seen = this.asked.get(kind);

    if (seen === true) return;

    if (target === undefined) {
      this.asked.set(kind, true);
      return;
    }

    const entry =
      kind === "read" || kind === "write"
        ? this.relativeToBase(shown)
        : kind === "net"
          ? netEntry(target)
          : target;

    if (seen === undefined) this.asked.set(kind, new Set([entry]));
    else seen.add(entry);
  }

  private relativeToBase(full: string): string {
    const base = resolveLinks(this.base);

    return isInside(base, full) ? `.${sep}${relative(base, full)}` : full;
  }

  /** The flags that grant exactly what the program asked for under `--trace-permissions`. */
  usedFlags(): string[] {
    return PermissonKinds.flatMap((kind) => {
      const seen = this.asked.get(kind);

      if (seen === undefined) return [];
      if (seen === true) return [`--allow-${kind}`];

      return [`--allow-${kind}=${[...seen].join(",")}`];
    });
  }

  private refuse(kind: PermissionKind, shown: string, files?: string[]): never {
    throw new PermissionError(PermissionCodeError.PermissionDenied, {
      kind,
      target: shown,
      hint:
        kind === "read" || kind === "write"
          ? `=${shown}`
          : kind === "net"
            ? `=${parseNetTarget(shown).host}`
            : "",
      ...(files && { files }),
    });
  }

  /** Grants are fixed against `base`; targets follow the working directory, as the host does. */
  resolve(target: string, from = process.cwd()): string {
    return resolvePath(from, toLocalPath(target));
  }

  /**
   * The path a grant is actually compared against: absolute, with `.` and `..` collapsed
   * and every symbolic link followed.
   */
  resolveForCheck(target: string): string {
    return resolveLinks(this.resolve(target));
  }

  private display(kind: PermissionKind, target: string): string {
    return kind === "read" || kind === "write"
      ? this.resolveForCheck(target)
      : target;
  }

  private normalize(kind: PermissionKind, grant: Grant): Grant {
    if (typeof grant === "boolean") return grant;

    const entries = grant
      .map((entry) => String(entry).trim())
      .filter((entry) => entry.length > 0);

    if (entries.length === 0) return true;

    if (kind === "read" || kind === "write") {
      return entries.map((entry) =>
        resolveLinks(this.resolve(entry, this.base)),
      );
    }

    if (kind === "net") return entries.map(netEntry);

    if (kind === "process") {
      return entries.map((entry) =>
        entry === "*" ? entry : (findCommand(entry, this.base) ?? entry),
      );
    }

    return entries.map((entry) => entry.toLowerCase());
  }

  private matches(
    kind: PermissionKind,
    entries: string[],
    target?: string,
  ): boolean {
    if (target === undefined) return entries.length > 0;

    if (kind === "read" || kind === "write") {
      const full = this.resolveForCheck(target);

      return entries.some((entry) => isInside(entry, full));
    }

    if (kind === "net") {
      const asked = parseNetTarget(target);

      return entries.some((entry) => {
        const allowed = parseNetTarget(entry);

        if (allowed.host !== asked.host && allowed.host !== "*") return false;

        return allowed.port === null || allowed.port === asked.port;
      });
    }

    if (kind === "process") {
      const found = findCommand(String(target));

      return entries.some(
        (entry) => entry === "*" || (found !== null && samePath(entry, found)),
      );
    }

    const asked = String(target).toLowerCase();

    return entries.some((entry) => entry === asked || entry === "*");
  }
}

export {
  Permissions,
  resolveLinks,
  findCommand,
  PermissonKinds,
  isPermissionKind,
  parseNetTarget,
  splitList,
  type PermissionKind,
  type PermissionsInit,
  type Grant,
};
