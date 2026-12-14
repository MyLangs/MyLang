/**
 * A tokenizer that reads MyLang source a piece at a time.
 *
 * `push(chunk)` takes whatever arrived and returns every token that is now complete; a
 * token cut off by the end of the chunk waits for the next one. The only text held is that
 * unfinished token, so a file of any size is tokenized in the memory of its longest token.
 *
 * It sees exactly what the language's own lexer sees - strings ('...', "...", """...""",
 * $"..."), comments, numbers, names and operators - but keeps every token's text as it was
 * written, and remembers whether whitespace came before it. The formatter only ever
 * changes the space *between* tokens, so the program means the same before and after.
 */

import { LongestPunctuation, PunctuationByFirst } from "../config/constants";

type TokenKind =
  | "word"
  | "number"
  | "string"
  | "template"
  | "triple"
  | "lineComment"
  | "blockComment"
  | "punct"
  | "newline"
  | "other";

interface FmtToken {
  kind: TokenKind;
  /** The token exactly as written. */
  text: string;
  /** Was there whitespace (not a line break) right before it? */
  spaceBefore: boolean;
  line: number;
  column: number;
}

class FormatSyntaxError extends Error {
  override name = "PrettierSyntaxError";

  constructor(
    message: string,
    public readonly line: number,
    public readonly column: number,
  ) {
    super(message);
  }

  /** `file:line:column: message`, the form editors and terminals turn into a link. */
  describe(file: string): string {
    return `${file}:${this.line}:${this.column}: ${this.message}`;
  }
}

/** What a character may be part of, by its code: a bit for each of the classes below. */
const WordStart = 1;
const Digit = 2;
const Space = 4;
const classes = new Uint8Array(0x10000);

for (const c of "abcdefghijklmnopqrstuvwxyz_")
  classes[c.charCodeAt(0)] = classes[c.toUpperCase().charCodeAt(0)] = WordStart;
for (const c of "0123456789") classes[c.charCodeAt(0)] = Digit;
for (const c of " \t\f\v\u00a0\ufeff") classes[c.charCodeAt(0)] = Space;

/** Is the character of `text` at `index` one of the classes in `mask`? */
const isA = (mask: number, text: string, index: number): boolean =>
  (classes[text.charCodeAt(index)]! & mask) !== 0;

class StreamTokenizer {
  private buffer = "";
  private line = 1;
  private column = 1;
  private spaceSeen = false;

  /** Feed the next piece of text; returns the tokens it completed. */
  push(chunk: string): FmtToken[] {
    this.buffer += chunk;

    return this.scan(false);
  }

  /** No more text: return the rest, or throw if something was left open. */
  end(): FmtToken[] {
    const tokens = this.scan(true);

    if (this.buffer.length > 0) throw this.error("unexpected end of input");

    return tokens;
  }

  /** Is a token that can span lines (a comment, a string) still unfinished? */
  get hasPendingToken(): boolean {
    return /^\s*(?:\/\*|"""|\$"|["'])/.test(this.buffer);
  }

  /** The tokens held back only to see the character after them, as they are now. */
  flushPending(): FmtToken[] {
    return this.scan(true);
  }

  /** Move past a line that is written as it is, without being tokenized. */
  skipPhysicalLine(): void {
    this.lineBreak();
  }

  /** A line-break token at the current position; moves the position to the next line. */
  private lineBreak(): FmtToken {
    const token: FmtToken = {
      kind: "newline",
      text: "\n",
      spaceBefore: false,
      line: this.line,
      column: this.column,
    };

    this.line++;
    this.column = 1;
    this.spaceSeen = false;

    return token;
  }

  private scan(final: boolean): FmtToken[] {
    const tokens: FmtToken[] = [];
    const text = this.buffer;
    let pos = 0;

    const emit = (
      kind: TokenKind,
      end: number,
      written = text.slice(pos, end),
    ) => {
      tokens.push({
        kind,
        text: written,
        spaceBefore: this.spaceSeen,
        line: this.line,
        column: this.column,
      });

      // only these can hold a line break
      if (kind === "template" || kind === "triple" || kind === "blockComment")
        this.advance(text, pos, end);
      else this.column += end - pos;

      this.spaceSeen = false;
      pos = end;
    };

    while (pos < text.length) {
      const c = text[pos]!;
      const next = text[pos + 1];

      // `\r\n` is one line break: wait for the character after `\r`
      if (c === "\r") {
        if (next === undefined && !final) break;

        if (next === "\n") {
          tokens.push(this.lineBreak());
          pos += 2;
          continue;
        }

        this.spaceSeen = true;
        this.column++;
        pos++;
        continue;
      }

      if (c === "\n") {
        tokens.push(this.lineBreak());
        pos++;
        continue;
      }

      if (isA(Space, text, pos)) {
        this.spaceSeen = true;
        this.column++;
        pos++;
        continue;
      }

      if (c === "/") {
        if (next === undefined && !final) break;

        if (next === "/") {
          const end = text.indexOf("\n", pos);

          if (end === -1) {
            if (!final) break;

            // a trailing `\r` belongs to the line break, not the comment
            emit(
              "lineComment",
              text.endsWith("\r") ? text.length - 1 : text.length,
            );
            continue;
          }

          emit("lineComment", text[end - 1] === "\r" ? end - 1 : end);
          continue;
        }

        if (next === "*") {
          const end = text.indexOf("*/", pos + 2);

          if (end === -1) {
            if (!final) break;
            throw this.error("unterminated comment");
          }

          emit("blockComment", end + 2);
          continue;
        }
      }

      if (c === '"' || c === "'" || c === "$") {
        const end = this.stringEnd(text, pos, final);

        if (end === null) break;

        if (end === -1) {
          emit("other", pos + 1);
          continue;
        }

        const kind: TokenKind =
          c === "$"
            ? "template"
            : text.startsWith('"""', pos)
              ? "triple"
              : "string";

        emit(kind, end);
        continue;
      }

      if (isA(Digit, text, pos)) {
        const end = this.numberEnd(text, pos);

        // one character past it must be visible: `1.` may yet become `1.5`, `1e` `1e-3`
        if (end >= text.length - 1 && !final) break;

        emit("number", end);
        continue;
      }

      if (isA(WordStart, text, pos)) {
        let end = pos + 1;

        while (end < text.length && isA(WordStart | Digit, text, end)) end++;

        if (end === text.length && !final) break;

        emit("word", end);
        continue;
      }

      // an operator may be up to four characters long: wait until they are all here
      if (text.length - pos < LongestPunctuation && !final) break;

      const operator = PunctuationByFirst.get(c)?.find((candidate) =>
        text.startsWith(candidate, pos),
      );

      // the text of an operator is the table's own string: it compares and hashes fast
      if (operator) emit("punct", pos + operator.length, operator);
      else emit("other", pos + 1);
    }

    this.buffer = text.slice(pos);

    return tokens;
  }

  /**
   * Where the string starting at `pos` ends (exclusive), following the language's lexer:
   * `'...'` and `"..."` stay on one line, `"""..."""` and `$"..."` may span lines, and a
   * backslash always takes the next character with it. `null` means more text is needed;
   * `-1` means the `$` does not start a string at all.
   */
  private stringEnd(text: string, pos: number, final: boolean): number | null {
    const c = text[pos]!;
    let quote = c;
    let i = pos + 1;
    let multiline = false;

    if (c === "$") {
      if (pos + 1 >= text.length) return final ? -1 : null;
      if (text[pos + 1] !== '"') return -1;

      quote = '"';
      i = pos + 2;
      multiline = true;
    } else if (c === '"') {
      if (text.length - pos < 3 && !final) return null;

      if (text.startsWith('"""', pos)) {
        for (let j = pos + 3; j < text.length; j++) {
          if (text[j] === "\\") {
            j++;
            continue;
          }

          if (text.startsWith('"""', j)) return j + 3;
        }

        if (!final) return null;
        throw this.error('unterminated """ string');
      }
    }

    for (; i < text.length; i++) {
      const ch = text[i]!;

      if (ch === "\\") {
        if (i + 1 >= text.length) break;
        i++;
        continue;
      }

      if (ch === quote) return i + 1;

      if (ch === "\n" && !multiline) {
        throw this.error("unterminated string");
      }
    }

    if (!final) return null;

    throw this.error("unterminated string");
  }

  /** Where the number starting at `pos` ends: digits, letters (hex, `n`, `e`), `_`, a decimal point, an exponent sign. */
  private numberEnd(text: string, pos: number): number {
    const prefix = text.slice(pos, pos + 2).toLowerCase();
    const based = prefix === "0x" || prefix === "0b" || prefix === "0o";
    let end = pos + 1;
    let seenDot = false;

    while (end < text.length) {
      const ch = text[end]!;

      if (isA(WordStart | Digit, text, end)) {
        end++;
        continue;
      }

      if (
        ch === "." &&
        !seenDot &&
        !based &&
        end + 1 < text.length &&
        isA(Digit, text, end + 1)
      ) {
        seenDot = true;
        end++;
        continue;
      }

      const before = text[end - 1]!;

      if (
        (ch === "+" || ch === "-") &&
        !based &&
        (before === "e" || before === "E")
      ) {
        end++;
        continue;
      }

      break;
    }

    return end;
  }

  /** A syntax error at the current position. */
  private error(message: string): FormatSyntaxError {
    return new FormatSyntaxError(message, this.line, this.column);
  }

  /** Move the position over `text[from, to)`. */
  private advance(text: string, from: number, to: number): void {
    const lastBreak = text.lastIndexOf("\n", to - 1);

    if (lastBreak < from) {
      this.column += to - from;
      return;
    }

    let i = text.indexOf("\n", from);

    while (i !== -1 && i < to) {
      this.line++;
      i = text.indexOf("\n", i + 1);
    }

    this.column = to - lastBreak;
  }
}

export { StreamTokenizer, FormatSyntaxError, type FmtToken, type TokenKind };
