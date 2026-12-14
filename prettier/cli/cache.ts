/**
 * What `--cache` remembers between runs: which files were found formatted, so that the
 * next run passes over those that have not changed.
 *
 * A file is known by a hash of everything its result depends on: its text, its name and
 * options, the code of this formatter and the version of Prettier. Any change to one of
 * them makes a different hash, so there is nothing to invalidate by hand. Only good news
 * is kept: a file that was rewritten, failed, or has something to report is gone through
 * again. The cache is a help and never a condition: one that cannot be read or written is
 * done without.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { type Outcome, type Task } from "./task";
import { CacheFile, FormatterFolders } from "../config/constants";

/** The files seen before, by their project-relative names. */
type Entries = Record<string, { hash: string; known: boolean }>;

/** The code that decides how a file is formatted, as one hash. */
function formatterHash(): string {
  const hash = createHash("sha1");

  for (const folder of FormatterFolders) {
    const dir = path.join(__dirname, "..", folder);

    for (const name of fs.readdirSync(dir).sort())
      hash.update(fs.readFileSync(path.join(dir, name)));
  }

  try {
    hash.update(require("prettier/package.json").version);
  } catch {
    // not installed: the files that need it fail, and those are not kept
  }

  return hash.digest("hex");
}

/** The cache file at `file`; empty when there is none, or it is not one. */
function readEntries(file: string): Entries {
  try {
    const entries: unknown = JSON.parse(fs.readFileSync(file, "utf8"));

    return entries !== null && typeof entries === "object"
      ? (entries as Entries)
      : {};
  } catch {
    return {};
  }
}

class Cache {
  private readonly file: string;
  private readonly entries: Entries;
  private readonly formatter = formatterHash();
  private readonly hashes = new Map<Task, string>();

  constructor(private readonly root: string) {
    this.file = path.join(root, CacheFile);
    this.entries = readEntries(this.file);
  }

  /** The outcome of `task` when its file is as it was found formatted, else `null`. */
  async find(task: Task): Promise<Outcome | null> {
    let hash: string;

    try {
      hash = await this.hash(task);
    } catch {
      // it cannot be read: formatting it will say why
      return null;
    }

    this.hashes.set(task, hash);

    const entry = this.entries[task.relative];

    // the proof `--verify` asks for may not have been made then
    if (entry?.hash !== hash || task.verify) return null;

    return { known: entry.known, hit: false, skipped: [], error: null };
  }

  /** Remember the file of `task`, if `outcome` says there is nothing to do or say about it. */
  add(task: Task, { known, hit, skipped, error }: Outcome): void {
    const hash = this.hashes.get(task);

    if (hash && !hit && error === null && skipped.length === 0)
      this.entries[task.relative] = { hash, known };
    else delete this.entries[task.relative];
  }

  /** Write the cache, without the files that are gone. */
  async save(): Promise<void> {
    const seen = new Set([...this.hashes.keys()].map((task) => task.relative));

    for (const name of Object.keys(this.entries))
      if (!seen.has(name) && !fs.existsSync(path.join(this.root, name)))
        delete this.entries[name];

    const dir = path.dirname(this.file);
    const temporary = `${this.file}.${process.pid}.tmp`;

    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, ".gitignore"), "*\n");
      await fs.promises.writeFile(temporary, JSON.stringify(this.entries));
      await fs.promises.rename(temporary, this.file);
    } catch {
      await fs.promises.unlink(temporary).catch(() => undefined);
    }
  }

  private async hash({
    file,
    relative,
    include,
    options,
  }: Task): Promise<string> {
    const hash = createHash("sha1").update(
      JSON.stringify([this.formatter, relative, include, options]),
    );

    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);

    return hash.digest("hex");
  }
}

export { Cache };
