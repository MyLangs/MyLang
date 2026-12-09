import { lookup as dnsLookup, type LookupOptions } from "node:dns";
import { isIP } from "node:net";
import { Permissions, findCommand, type PermissionKind } from "./Permissions";
import { ResourceLimits } from "./ResourceLimits";
import { ResourceCounters, type CountedKind } from "./ResourceCounters";
import {
  PermissionError,
  PermissionCodeError,
} from "../errors/runtime/PermissionError";
import { BaseError } from "../errors/BaseError";

/** What a child needs to start at all, passed on even when the program may not read it. */
const ChildEssentials = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "LANG",
  "TERM",
]);

/**
 * The security context of the running program.
 *
 * There is exactly one interpreter per process (see `runtime`), so the policy lives in a
 * module-level singleton that every built-in library consults through the small helpers
 * below. Libraries never build their own policy and never see the CLI flags.
 *
 *   import { security } from "../../src/security";
 *
 *   security.read(filePath);          // throws PermissionError when not allowed
 *   security.net(`${host}:${port}`);
 *   if (security.can("process")) ...  // never throws
 */

class SecurityContext {
  private _permissions: Permissions = Permissions.unrestricted();
  private _limits: ResourceLimits = new ResourceLimits();
  private _counters: ResourceCounters = new ResourceCounters();

  get permissions(): Permissions {
    return this._permissions;
  }

  get limits(): ResourceLimits {
    return this._limits;
  }

  get counters(): ResourceCounters {
    return this._counters;
  }

  /** Install the policy built from the CLI flags. Called once, before the program starts. */
  configure(
    permissions: Permissions,
    limits: ResourceLimits,
    counters: ResourceCounters = new ResourceCounters(),
  ): void {
    this._permissions = permissions;
    this._limits = limits;
    this._counters = counters;
  }

  /** Drop every restriction (used between REPL runs and by embedders). */
  reset(): void {
    this._permissions = Permissions.unrestricted();
    this._limits = new ResourceLimits();
    this._counters = new ResourceCounters();
  }

  /** Take one resource of `kind`, or throw when the program already holds its limit. */
  acquire(kind: CountedKind): void {
    this._counters.acquire(kind);
  }

  /** Give one back. Safe to call twice. */
  release(kind: CountedKind): void {
    this._counters.release(kind);
  }

  /** Never throws: `true` when `target` is permitted for `kind`. */
  can(kind: PermissionKind, target?: string): boolean {
    return this._permissions.query(kind, target);
  }

  /** Throws `PermissionError` unless `target` is permitted for `kind`. */
  check(kind: PermissionKind, target?: string): void {
    this._permissions.check(kind, target);
  }

  read(path: string): void {
    this._permissions.check("read", path);
  }

  write(path: string): void {
    this._permissions.check("write", path);
  }

  /** `host`, `host:port` or a full URL. */
  net(target: string): void {
    this._permissions.check("net", target);
  }

  /**
   * Socket options for a connection to `host`: the name is resolved once, every address
   * it resolved to is checked, and the socket connects to exactly what was checked, so a
   * name that rebinds between a check and a connect has nothing to rebind.
   */
  connectOptions(host: string): { lookup: SecurityContext["lookup"] } {
    if (isIP(host.replace(/^\[|\]$/g, "")))
      this._permissions.checkAddress(host);

    return { lookup: this.lookup };
  }

  readonly lookup = (
    hostname: string,
    options: LookupOptions,
    callback: (...result: any[]) => void,
  ): void => {
    dnsLookup(hostname, options, (error, address, family) => {
      if (error) return callback(error);

      try {
        const found = Array.isArray(address) ? address : [{ address }];

        for (const entry of found)
          this._permissions.checkAddress(entry.address);
      } catch (refused) {
        return callback(refused as Error);
      }

      callback(null, address, family);
    });
  };

  env(name?: string): void {
    this._permissions.check("env", name);
  }

  process(command?: string): void {
    this._permissions.check("process", command);
  }

  /**
   * The file to start for `command`. Under a process list it is the real path the check
   * matched, so neither the working directory nor a child's `PATH` can swap the program.
   */
  command(command: string): string {
    this._permissions.check("process", command);

    if (!this._permissions.pinsCommands()) return command;

    const found = findCommand(command);

    if (found === null) {
      throw new BaseError(`command not found in PATH: ${command}`, {
        code: "ENOENT",
      });
    }

    return found;
  }

  /**
   * The environment a child starts with: what the program may read itself, the few
   * variables a program needs to start, and `extra` on top.
   */
  childEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
    const own = this._permissions.allowsAll("env")
      ? process.env
      : Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) =>
              this.can("env", name) ||
              (ChildEssentials.has(name.toUpperCase()) &&
                !this._permissions.refuses("env", name)),
          ),
        );

    return { ...own, ...extra };
  }

  shell(command?: string): void {
    this._permissions.check("shell", command);
  }

  /** Native JavaScript runs outside the policy, so it needs every permission. */
  native(file: string): void {
    if (this._permissions.unrestricted()) return;

    throw new PermissionError(PermissionCodeError.PermissionDenied, {
      kind: "all",
      target: file,
      hint: "",
    });
  }

  sys(operation?: string): void {
    this._permissions.check("sys", operation);
  }

  worker(target?: string): void {
    this._permissions.check("worker", target);
  }

  /** The violated resource limit, or `null`. Used by the scheduler. */
  violation(now?: number): PermissionError | null {
    return this._limits.violation(now);
  }

  /**
   * Throw unless a buffer of `bytes` still fits inside `--max-memory`.
   * Called by anything that allocates a buffer whose size the program chose.
   */
  allocation(bytes: number): void {
    const violation = this._limits.checkAllocation(bytes);

    if (violation) throw violation;
  }
}

const security = new SecurityContext();

export { security, SecurityContext };
