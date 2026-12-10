import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  PermissionError,
  PermissionCodeError,
} from "../errors/runtime/PermissionError";

/**
 * Integrity of remote imports (`mylang.lock`).
 *
 * `import "https://…/mod.ml"` fetches code and runs it. Without a record of what that URL
 * served the first time, the same program can run different code tomorrow - because the
 * server changed its mind, or because someone else did. That is the whole of a
 * supply-chain problem, and a hash fixes it.
 *
 * The lock file lives next to `mylang.json`, at the project root:
 *
 *     {
 *       "remote": {
 *         "https://example.com/mod.ml": "sha256-6c9a…"
 *       },
 *       "packages": {
 *         "owner:repo@1.2.0": "git-4f1e…"
 *       }
 *     }
 *
 * `packages` holds the commit each `mylang install` dependency was checked out at, so a
 * later install that gets a different commit for the same reference is refused.
 *
 * On the first fetch the hash is recorded. On every later fetch it is compared, and a
 * mismatch refuses the import rather than running the new code. `--frozen` refuses
 * anything that is not already in the lock file, which is what a build or a CI run wants.
 *
 * No syntax is involved: the lock file is data, and the program that uses it is unchanged.
 */

type LockSection = "remote" | "packages";

type LockData = Record<LockSection, Record<string, string>>;

const LockSections: readonly LockSection[] = ["remote", "packages"];

function emptyLock(): LockData {
  return { remote: {}, packages: {} };
}

const LockFile = "mylang.lock";

function hashOf(content: string | Buffer): string {
  return "sha256-" + createHash("sha256").update(content).digest("hex");
}

class Integrity {
  private root: string | null = null;
  private data: LockData = emptyLock();
  private frozen = false;
  private dirty = false;
  private loaded = false;

  /** Point the mechanism at a project root. Called once, from the CLI. */
  configure(root: string | null, frozen = false): void {
    this.root = root;
    this.frozen = frozen;
    this.data = emptyLock();
    this.dirty = false;
    this.loaded = false;
  }

  get enabled(): boolean {
    return this.root !== null;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  private get path(): string {
    return join(this.root!, LockFile);
  }

  private load(): void {
    if (this.loaded || this.root === null) return;

    this.loaded = true;

    if (!existsSync(this.path)) return;

    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8"));

      for (const section of LockSections) {
        if (parsed && typeof parsed[section] === "object" && parsed[section]) {
          this.data[section] = { ...parsed[section] };
        }
      }
    } catch {
      // a damaged lock file is treated as empty rather than stopping the program;
      // every URL in it is then re-recorded, and `--frozen` still refuses them
    }
  }

  /** The hash recorded for `url`, or `null`. */
  recorded(url: string): string | null {
    this.load();

    return this.data.remote[url] ?? null;
  }

  /**
   * Check what a URL served against the lock file.
   *
   * Throws when the content does not match what was recorded, or when the URL is unknown
   * and the run is frozen. Records the hash when the URL is new.
   */
  verify(url: string, content: string | Buffer): void {
    this.check("remote", url, hashOf(content));
  }

  /** The same, for the commit a `mylang install` dependency was checked out at. */
  verifyPackage(ref: string, commit: string): void {
    this.check("packages", ref, `git-${commit}`);
  }

  /** What follows `name@` in every package entry the lock file holds for `name`. */
  packageRefs(name: string): string[] {
    this.load();

    return Object.keys(this.data.packages)
      .filter((key) => key.startsWith(`${name}@`))
      .map((key) => key.slice(name.length + 1));
  }

  /** The commit recorded for a package entry, or `null`. */
  packageCommit(ref: string): string | null {
    this.load();

    return this.data.packages[ref]?.replace(/^git-/, "") ?? null;
  }

  /** Drop every entry of `name` but `keep`: an update leaves one version behind. */
  forgetPackage(name: string, keep: string): void {
    this.load();

    for (const ref of this.packageRefs(name)) {
      if (`${name}@${ref}` === keep) continue;

      delete this.data.packages[`${name}@${ref}`];
      this.dirty = true;
    }
  }

  private check(section: LockSection, url: string, actual: string): void {
    if (this.root === null) return;

    this.load();

    const expected = this.data[section][url];

    if (expected === undefined) {
      if (this.frozen) {
        throw new PermissionError(PermissionCodeError.IntegrityMissing, {
          url,
          actual,
          file: LockFile,
        });
      }

      this.data[section][url] = actual;
      this.dirty = true;

      return;
    }

    if (expected !== actual) {
      throw new PermissionError(PermissionCodeError.IntegrityMismatch, {
        url,
        expected,
        actual,
        file: LockFile,
      });
    }
  }

  /**
   * Write the lock file when new URLs were recorded. Called when the program finishes;
   * failing to write is reported by the caller, never by stopping the program.
   */
  flush(): string | null {
    if (this.root === null || !this.dirty) return null;

    const ordered = Object.fromEntries(
      LockSections.map((section) => [
        section,
        Object.fromEntries(Object.entries(this.data[section]).sort()),
      ]),
    );

    writeFileSync(this.path, JSON.stringify(ordered, null, 2) + "\n", "utf8");

    this.dirty = false;

    return this.path;
  }

  describe(): Record<string, string> {
    this.load();

    return {
      lockFile: this.root === null ? "disabled" : this.path,
      frozen: this.frozen ? "yes" : "no",
      recorded: String(Object.keys(this.data.remote).length),
      packages: String(Object.keys(this.data.packages).length),
    };
  }
}

const integrity = new Integrity();

export { integrity, Integrity, hashOf, LockFile };
