/**
 * What `mylang prettier` prints about the files it went through.
 *
 * With `output: "list"` (the default) every file is printed as soon as it is done. With
 * `output: "grouped"` the files are gathered by category - MyLang, Markdown, JSON... - and
 * printed at the end, each category with its own count. Only names are kept for that,
 * never contents.
 *
 * Results go to standard output (`--list-different` prints nothing but names there);
 * errors and skipped regions always go to standard error, as they happen.
 */

import { paintText } from "../../src/output/colors";
import { categoryOf } from "./files";
import { type OutputStyle } from "../config/options";

/** `--write`, `--check`, `--list-different`, or printing the formatted files. */
type Mode = "write" | "check" | "list" | "print";

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

interface Category {
  total: number;
  /** Files changed (`--write`) or not formatted (`--check`, `--list-different`). */
  hits: string[];
}

/** Prints the results of one run as they come, and its summary at the end. */
class Reporter {
  /** Files gone through, failed ones included. */
  total = 0;
  /** Files changed (`--write`) or found not formatted. */
  hits = 0;
  /** Files that could not be formatted. */
  failures = 0;
  private readonly categories = new Map<string, Category>();

  constructor(
    private readonly mode: Mode,
    private readonly style: OutputStyle,
  ) {}

  /** A file was gone through; `hit` says it was changed, or found not formatted. */
  file(name: string, hit: boolean): void {
    this.total++;

    const category = this.category(name);

    category.total++;

    if (!hit) return;

    this.hits++;

    if (this.style === "grouped") category.hits.push(name);
    else this.printHit(name, "");
  }

  /** A file could not be formatted: reported at once, whatever the style. */
  failed(name: string, message: string): void {
    this.total++;
    this.failures++;
    this.category(name).total++;
    console.error(paintText("31", `[error] ${message}`));
  }

  /** The summary, and with `grouped` every category. */
  finish(): void {
    // printing the files formatted is the output itself: nothing to add to it
    if (this.mode === "print") return;

    if (this.style === "grouped") this.printGroups();

    const notFormatted = plural(this.hits, "file is", "files are");

    if (this.mode === "write")
      console.log(
        paintText(
          "90",
          `${this.hits} of ${plural(this.total, "file")} formatted`,
        ),
      );
    else if (this.mode === "check" && this.hits > 0)
      console.log(
        paintText(
          "33",
          `[warn] ${notFormatted} not formatted; run mylang prettier --write`,
        ),
      );
    else if (this.mode === "check" && this.failures === 0)
      console.log(paintText("32", "All matched files use MyLang style!"));
  }

  /** The category of the file `name`, made the first time it is needed. */
  private category(name: string): Category {
    const key = categoryOf(name);
    let category = this.categories.get(key);

    if (!category) {
      category = { total: 0, hits: [] };
      this.categories.set(key, category);
    }

    return category;
  }

  /** One file changed or not formatted, as the mode prints it. */
  private printHit(name: string, indent: string): void {
    if (this.mode === "write")
      console.log(`${indent}${name} ${paintText("90", "formatted")}`);
    else if (this.mode === "check")
      console.log(paintText("33", `[warn] ${indent}${name}`));
    else console.log(name);
  }

  /** Every category in name order: a heading with its counts, then its files. */
  private printGroups(): void {
    const verb = this.mode === "write" ? "formatted" : "not formatted";
    const names = [...this.categories.keys()].sort();

    for (const name of names) {
      const { total, hits } = this.categories.get(name)!;

      // `--list-different` stays a plain list of names, ordered by category
      if (this.mode === "list") {
        for (const hit of hits) console.log(hit);
        continue;
      }

      const heading = `${name}: ${hits.length} of ${plural(total, "file")} ${verb}`;

      console.log(
        this.mode === "check" && hits.length > 0
          ? paintText("33", `[warn] ${heading}`)
          : paintText("1", heading),
      );

      for (const hit of hits) this.printHit(hit, "  ");
    }
  }
}

export { Reporter, type Mode };
