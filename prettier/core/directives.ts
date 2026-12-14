/**
 * The comments that steer the formatter, read as the source streams past:
 *
 *   // @mylang/prettier-ignore             first non-blank line: the whole file is kept
 *   // @mylang/prettier-ignore-next-line   the next physical line is kept
 *   // @mylang/prettier-ignore-start/-end  the lines between are kept
 *   // @format  (or // @prettier)          the pragma `requirePragma` asks for and
 *                                          `insertPragma` writes
 *
 * A whole-file marker, or a file without the pragma under `requirePragma`, preserves the
 * original byte-for-byte (including CRLF and a possible BOM). Other markers protect
 * physical source lines; they are never sent through the formatter.
 *
 * Only one unfinished physical line is buffered at once, plus the file's header (its
 * leading blank and comment lines, at most `HeaderLimit` of them) while it is not yet
 * known whether the file is ignored or carries the pragma.
 */
import { StreamTokenizer, type FmtToken } from "./tokenizer";
import { LineFormatter } from "./formatter";
import type { FormatOptions } from "../config/options";
import {
  Directive,
  DirectivePrefix,
  PragmaComment,
  PragmaLine,
  HeaderLimit,
} from "../config/constants";

/** A part of the source kept as written, reported as it is passed. */
type IgnoreEvent =
  | { kind: "file" }
  | { kind: "line"; line: number }
  | { kind: "block"; startLine: number; endLine: number };

type IgnoreReporter = (event: IgnoreEvent) => void;

const isBlank = (line: string): boolean => /^[﻿\s]*$/.test(line);

/** The directive `line` is (`ignore`, `ignore-next-line`...), or `null`. */
function directive(line: string): string | null {
  // few lines hold one: do not run the pattern over the rest
  if (!line.includes(DirectivePrefix)) return null;

  return Directive.exec(line)?.[1] ?? null;
}

/** Does `text`, held whole (as `--verify` holds it), start with the whole-file marker? */
function hasFileIgnore(text: string): boolean {
  const first = text.replace(/^[﻿\s]*/, "").split(/\r?\n/, 1)[0] ?? "";
  return directive(first) === "ignore";
}

/** A line of the file's header, held until the header is over. */
interface HeaderLine {
  line: string;
  eol: string;
  number: number;
}

/** Formats a source line by line, honouring the directives above. */
class SourceFormatter {
  private readonly tokenizer = new StreamTokenizer();
  private readonly formatter: LineFormatter;
  private pending = "";
  /** Leading lines not yet formatted: blank ones, and comments while the pragma is looked for. */
  private header: HeaderLine[] = [];
  /** The header holds a line that is not blank. */
  private headerHasText = false;
  /** The header is inside a `/* ... *\/` comment. */
  private inHeaderComment = false;
  private hasPragma = false;
  /** The file's header is still being read. */
  private inHeader = true;
  /** The whole file is kept as written. */
  private ignoredFile = false;
  /** The next line is kept as written. */
  private ignoreNextLine = false;
  /** The line of the `ignore-start` of the block being kept, if one is open. */
  private blockStart: number | null = null;
  private lineNumber = 1;

  constructor(
    private readonly options: FormatOptions,
    private readonly report?: IgnoreReporter,
  ) {
    this.formatter = new LineFormatter(options);
  }

  /** Feed a decoded chunk; output is whatever is now final. */
  push(chunk: string): string {
    const text = this.pending + chunk;
    let out = "";
    let start = 0;

    let end = text.indexOf("\n");

    while (end !== -1) {
      const hasCR = end > start && text[end - 1] === "\r";
      const line = text.slice(start, hasCR ? end - 1 : end);

      out += this.consumeLine(line, hasCR ? "\r\n" : "\n");
      start = end + 1;
      end = text.indexOf("\n", start);
    }

    this.pending = text.slice(start);

    return out;
  }

  /** Flush the final line, including a file that does not end in a newline. */
  end(): string {
    let out = "";

    if (this.pending.length > 0) out += this.consumeLine(this.pending, "");
    this.pending = "";

    if (this.inHeader) out += this.startBody(false);

    if (this.ignoredFile) return out;

    if (this.blockStart !== null) this.endBlock(this.lineNumber - 1);

    return out + this.write(this.tokenizer.end()) + this.formatter.end();
  }

  /** Hand tokens to the line formatter; returns the text that became final. */
  private write(tokens: readonly FmtToken[]): string {
    let out = "";

    for (const token of tokens) out += this.formatter.write(token);

    return out;
  }

  /** Source text to format. */
  private formatted(text: string): string {
    return this.write(this.tokenizer.push(text));
  }

  /**
   * A protected line, written as it is. It is lexed on its own, only to follow its brackets
   * for the indentation of the lines after it, and may be anything at all - even invalid.
   */
  private raw(line: string, eol: string): string {
    let tokens: FmtToken[] = [];

    try {
      const reader = new StreamTokenizer();

      tokens = [...reader.push(line + "\n"), ...reader.end()];
    } catch {
      tokens = [];
    }

    const out = this.write(this.tokenizer.flushPending());

    if (eol) this.tokenizer.skipPhysicalLine();

    return out + this.formatter.writeRawLine(line, eol, tokens);
  }

  /** One physical line of the source, without its line break `eol`. */
  private consumeLine(line: string, eol: string): string {
    const number = this.lineNumber++;

    if (this.ignoredFile) return line + eol;

    if (!this.inHeader) return this.consumeContent(line, eol, number);

    if (!this.headerHasText && directive(line) === "ignore") {
      this.ignoredFile = true;
      this.report?.({ kind: "file" });
      return this.releaseHeader() + line + eol;
    }

    const blank = isBlank(line);

    if (
      (blank || this.isHeaderComment(line)) &&
      this.header.length < HeaderLimit
    ) {
      this.header.push({ line, eol, number });
      this.headerHasText ||= !blank;
      return "";
    }

    // `startBody` may find the file is to be kept (no pragma under `requirePragma`)
    const header = this.startBody(true);
    const body = this.ignoredFile
      ? line + eol
      : this.consumeContent(line, eol, number);

    return header + body;
  }

  /** Is `line` part of the comment header the pragma is looked for in? */
  private isHeaderComment(line: string): boolean {
    const { requirePragma, insertPragma } = this.options;

    if (!requirePragma && !insertPragma) return false;

    const trimmed = line.trim();
    const inComment = this.inHeaderComment || trimmed.startsWith("/*");

    this.inHeaderComment = inComment && !trimmed.includes("*/");

    if (!inComment && !trimmed.startsWith("//")) return false;

    if (PragmaComment.test(trimmed)) this.hasPragma = true;

    return true;
  }

  /** The header held back so far, exactly as written. */
  private releaseHeader(): string {
    const out = this.header.map((h) => h.line + h.eol).join("");

    this.header = [];

    return out;
  }

  /**
   * The header is over: decide what the file needs, then format the header. `codeFollows`
   * says whether a line of code ended it, rather than the end of the file.
   */
  private startBody(codeFollows: boolean): string {
    this.inHeader = false;

    const { requirePragma, insertPragma } = this.options;

    if (requirePragma && !this.hasPragma) {
      this.ignoredFile = true;
      return this.releaseHeader();
    }

    const header = this.header;
    let out = "";

    this.header = [];

    // an empty file stays empty
    if (insertPragma && !this.hasPragma && (codeFollows || this.headerHasText))
      out += this.formatted(`${PragmaLine}\n\n`);

    for (const h of header) out += this.consumeContent(h.line, h.eol, h.number);

    return out;
  }

  /** Report the protected block that started at `blockStart` and ends at `endLine`. */
  private endBlock(endLine: number): void {
    this.report?.({ kind: "block", startLine: this.blockStart!, endLine });
    this.blockStart = null;
  }

  /** A line after the header: kept as written under a directive, or formatted. */
  private consumeContent(line: string, eol: string, number: number): string {
    const found = directive(line);
    // a line inside a multi-line string or comment is not a directive
    const marker =
      found !== null && this.tokenizer.hasPendingToken ? null : found;

    if (this.blockStart !== null) {
      const out = this.raw(line, eol);

      if (marker === "ignore-end") this.endBlock(number);

      return out;
    }

    if (this.ignoreNextLine) {
      this.ignoreNextLine = false;
      this.report?.({ kind: "line", line: number });
      return this.raw(line, eol);
    }

    if (marker === "ignore-next-line") {
      this.ignoreNextLine = true;
      return this.raw(line, eol);
    }

    if (marker === "ignore-start") {
      this.blockStart = number;
      return this.raw(line, eol);
    }

    // an unmatched end marker, or a whole-file marker after code, is an ordinary comment
    return this.formatted(line + eol);
  }
}

export {
  SourceFormatter,
  hasFileIgnore,
  type IgnoreEvent,
  type IgnoreReporter,
};
