/**
 * Breaks one logical line that is too long into several.
 *
 * In this order, the first that applies; every piece is then laid out in turn:
 *
 *   1. before the `?` and the `:` of a ternary;
 *   2. at its own `||`, `??` or else `&&`, each piece after the first a continuation line;
 *   3. before every call of a chain of three or more (`.filter(...).map(...).reduce(...)`);
 *   4. at its own `+`;
 *   5. at the commas of its first bracket group - `(...)`, `[...]` or an object - one item
 *      per line; a group with no commas is broken as 1 to 4 say, inside its brackets.
 *
 * Blocks (`{ statements }`) are not broken here but by `blocks.ts`, when all this is not
 * enough. Every piece is indented exactly as the
 * formatter would indent it had it been a line of the source: that is what makes
 * formatting the result again change nothing, and what `Place` is for.
 */

import { type FmtToken } from "./tokenizer";
import { type FormatOptions } from "../config/options";
import {
  Spacer,
  isCloser,
  isComment,
  isOpener,
  isPunct,
  isWordIn,
  startsOperand,
} from "./spacing";
import {
  ChainLength,
  DeclarationKeywords,
  ExpressionKeywords,
  GroupingKeywords,
  ObjectKeywords,
} from "../config/constants";

/** Where a piece of a line is written, and where the lines that continue it would be. */
interface Place {
  level: number;
  /** The indent of a line that continues this one, `.call()` say. */
  continued: number;
  /** The same for a line continued by `&&`, `||` or `??`. */
  operand: number;
  /** The token before the piece. */
  prev: FmtToken | null;
}

/** Where an expression is broken: the indices at which a new line starts. */
interface Breaks {
  starts: number[];
  by: "continued" | "operand";
}

/** A bracket group to break: at the commas inside it, or as an expression. */
interface GroupSplit {
  open: number;
  close: number;
  commas: number[];
  inner: Breaks | null;
}

/** The index of the bracket that closes the one opened at `open`, or `tokens.length`. */
function closerOf(tokens: readonly FmtToken[], open: number): number {
  let depth = 0;

  for (let i = open; i < tokens.length; i++) {
    if (isOpener(tokens[i]!)) depth++;
    else if (isCloser(tokens[i]!) && --depth === 0) return i;
  }

  return tokens.length;
}

/** The indices of the brackets of `tokens` opened and not closed in it. */
function unclosedOpeners(tokens: readonly FmtToken[]): number[] {
  const open: number[] = [];

  for (let i = 0; i < tokens.length; i++) {
    if (isOpener(tokens[i]!)) open.push(i);
    else if (isCloser(tokens[i]!)) open.pop();
  }

  return open;
}

/** The indices in `(from, to)` of the tokens inside no bracket opened there. */
function topLevel(
  tokens: readonly FmtToken[],
  from: number,
  to: number,
): number[] {
  const found: number[] = [];

  for (let i = from + 1; i < to; i++) {
    found.push(i);

    if (isOpener(tokens[i]!)) i = closerOf(tokens, i);
  }

  return found;
}

/**
 * Is the `{` at `open` that of an object (or of a list of names: `as { a, b }`) rather than
 * of a block? `before` is the token before `tokens`.
 */
function opensObject(
  tokens: readonly FmtToken[],
  open: number,
  before: FmtToken | null,
): boolean {
  if (!isPunct(tokens[open]!, "{")) return false;

  const prev = tokens[open - 1] ?? before;

  if (prev?.kind === "word") return isWordIn(prev, ObjectKeywords);

  // after the `:` of a `case` a block may follow: an object starts with a key
  if (isPunct(prev, ":")) {
    const key = tokens[open + 1] ?? null;

    return isPunct(key, "...", "[") || isPunct(tokens[open + 2] ?? null, ":");
  }

  return prev?.kind === "punct" && !isPunct(prev, ")", "]", "}", "{", ";");
}

/** Is a `(` after `prev` a grouping one, or that of `if` and `while`, and not a call? */
function opensGrouping(prev: FmtToken | null): boolean {
  if (prev === null) return true;
  if (prev.kind === "word")
    return (
      isWordIn(prev, GroupingKeywords) || isWordIn(prev, ExpressionKeywords)
    );

  return prev.kind === "punct" && !isCloser(prev) && !isPunct(prev, "++", "--");
}

/** Does `tokens` have every bracket it opens closed, and close none but at its start? */
function isBalanced(tokens: readonly FmtToken[], from: number): boolean {
  let depth = 0;

  for (let i = from; i < tokens.length; i++) {
    if (isOpener(tokens[i]!)) depth++;
    else if (isCloser(tokens[i]!) && --depth < 0) return false;
  }

  return depth === 0;
}

/** Where the `?` and `:` of the ternaries of `tokens` let it be broken: before each. */
function breakAtTernary(
  tokens: readonly FmtToken[],
  top: readonly number[],
): Breaks | null {
  const starts: number[] = [];
  let open = 0;

  for (const i of top) {
    if (isPunct(tokens[i]!, "?") && !isPunct(tokens[i + 1] ?? null, ".", "[")) {
      open++;
      starts.push(i);
    } else if (isPunct(tokens[i]!, ":") && open > 0) {
      open--;
      starts.push(i);
    }
  }

  return starts.length > 0 && starts[0] !== 0
    ? { starts, by: "continued" }
    : null;
}

/** Where the `+` of `tokens` let it be broken: after each, as a long text is put together. */
function breakAtPlus(
  tokens: readonly FmtToken[],
  top: readonly number[],
): Breaks | null {
  const starts = top
    .filter(
      (i) =>
        isPunct(tokens[i]!, "+") &&
        i + 1 < tokens.length &&
        !startsOperand(tokens[i - 1] ?? null),
    )
    .map((i) => i + 1);

  return starts.length > 0 ? { starts, by: "continued" } : null;
}

/** Where the operators of `tokens`, at the indices `top`, let it be broken. */
function breakAtOperators(
  tokens: readonly FmtToken[],
  top: readonly number[],
): Breaks | null {
  const weakest = top.filter((i) => isPunct(tokens[i]!, "||", "??"));
  const operators =
    weakest.length > 0 ? weakest : top.filter((i) => isPunct(tokens[i]!, "&&"));
  const starts = operators.map((i) => i + 1);

  // `options || { ... }` reads better with the object broken
  if (
    starts.length === 0 ||
    starts.some((i) => i >= tokens.length || isPunct(tokens[i]!, "{"))
  )
    return null;

  return { starts, by: "operand" };
}

/** Where the calls of the one method chain that ends `tokens` let it be broken. */
function breakAtCalls(
  tokens: readonly FmtToken[],
  top: readonly number[],
  indent: number,
): Breaks | null {
  const calls: number[] = [];

  for (const i of top) {
    const token = tokens[i]!;
    const inChain = calls.length > 0;

    if (
      isPunct(token, ".") &&
      tokens[i + 1]?.kind === "word" &&
      isPunct(tokens[i + 2] ?? null, "(")
    ) {
      calls.push(isPunct(tokens[i - 1] ?? null, "?") ? i - 1 : i);
      continue;
    }

    const isLink =
      isOpener(token) ||
      isPunct(token, ".", "?") ||
      (token.kind === "word" && isPunct(tokens[i - 1] ?? null, "."));
    const isEnd = i === tokens.length - 1 && isPunct(token, ",", ";");

    if (inChain && !isLink && !isEnd && token.kind !== "lineComment")
      return null;
  }

  if (calls.length < ChainLength || calls[0] === 0) return null;

  // a name no longer than the indent leaves nothing to line up with: `db.users()`
  const root = tokens[calls[0]! - 1]!;
  const isShort =
    root.kind === "word" &&
    (root.text.length <= indent || root.text === "this") &&
    !isPunct(tokens[calls[0]! - 2] ?? null, ".");

  return { starts: isShort ? calls.slice(1) : calls, by: "continued" };
}

/** Where `tokens`, as one expression or statement, can be broken outside its brackets. */
function breakExpression(
  tokens: readonly FmtToken[],
  indent: number,
): Breaks | null {
  let from = 0;

  while (from < tokens.length && isCloser(tokens[from]!)) from++;

  if (!isBalanced(tokens, from)) return null;

  const top = topLevel(tokens, from - 1, tokens.length);
  const isSeparator = (i: number): boolean => isPunct(tokens[i]!, ",", ";");
  const code = top.filter((i) => !isComment(tokens[i]!));

  // several statements or declarations on one line are not one expression
  if (code.slice(0, -1).some(isSeparator)) return null;

  return (
    breakAtTernary(tokens, top) ??
    breakAtOperators(tokens, top) ??
    breakAtCalls(tokens, top, indent) ??
    breakAtPlus(tokens, top)
  );
}

/** Does a group in `tokens` end with a comma, which says "one item per line"? */
const hasTrailingComma = (tokens: readonly FmtToken[]): boolean =>
  tokens.some((t, i) => i > 0 && isCloser(t) && isPunct(tokens[i - 1]!, ","));

/** Does a block open and close in `tokens`? */
const closesBlock = (tokens: readonly FmtToken[]): boolean =>
  tokens.some(
    (t, i) =>
      isPunct(t, "{") &&
      closerOf(tokens, i) < tokens.length &&
      !opensObject(tokens, i, null),
  );

/** Lays out logical lines, broken where they are longer than `printWidth`. */
class LineLayout {
  private readonly spacer: Spacer;
  /**
   * The pieces of the current line already laid out, by their first token: `widthSplit`
   * tries a group before it is chosen, and nested ones would be tried over and over.
   */
  private readonly known = new Map<FmtToken, Map<string, string[]>>();

  constructor(private readonly options: FormatOptions) {
    this.spacer = new Spacer(options);
  }

  /** Lines too wide that hold a closed block, which is for the formatter to lay out. */
  private readonly blocked = new Set<string>();

  /**
   * One logical line, as one or more physical lines. `stuck` says that one of them is
   * still too wide, and that laying out a block in it would help.
   */
  line(
    tokens: readonly FmtToken[],
    place: Place,
  ): { lines: string[]; stuck: boolean } {
    this.known.clear();
    this.blocked.clear();

    const lines = this.lines(tokens, place);

    return { lines, stuck: lines.some((line) => this.blocked.has(line)) };
  }

  /** Is `tokens` wider than `printWidth` on one line? */
  isWide(tokens: readonly FmtToken[], level: number): boolean {
    const text = this.spacer.render(tokens);

    return !text.includes("\n") && this.isTooWide(tokens, text, level);
  }

  /** A line or a piece of one, broken if it must be. */
  private lines(tokens: readonly FmtToken[], place: Place): string[] {
    const text = this.spacer.render(tokens);
    const whole = [this.indentText(place.level) + text];

    // a multi-line comment or string carries its own layout
    if (text.includes("\n")) return whole;

    const tooWide = this.isTooWide(tokens, text, place.level);

    if (!tooWide) return this.broken(tokens, place, false) ?? whole;

    const pieces = this.known.get(tokens[0]!) ?? new Map<string, string[]>();
    const key = [
      tokens.length,
      place.level,
      place.continued,
      place.operand,
    ].join();
    const result = pieces.get(key) ?? this.broken(tokens, place, true) ?? whole;

    if (result === whole && closesBlock(tokens)) this.blocked.add(whole[0]!);

    this.known.set(tokens[0]!, pieces.set(key, result));

    return result;
  }

  /** `tokens` over several lines, or `null` when nothing in them is to be broken. */
  private broken(
    tokens: readonly FmtToken[],
    place: Place,
    tooWide: boolean,
  ): string[] | null {
    if (tooWide) {
      const breaks = breakExpression(tokens, this.options.indent);

      if (breaks) return this.pieces(tokens, breaks, place);
    }

    const split =
      (tooWide ? this.widthSplit(tokens, place) : null) ??
      (this.options.wrap === "auto" && hasTrailingComma(tokens)
        ? this.findSplit(tokens, place.prev, true)
        : null);

    return split ? this.group(tokens, split, place) : null;
  }

  /** `tokens` broken at `breaks`: the first piece in `place`, the rest continuing it. */
  private pieces(
    tokens: readonly FmtToken[],
    { starts, by }: Breaks,
    place: Place,
  ): string[] {
    const bounds = [0, ...starts, tokens.length];

    return bounds.slice(1).flatMap((end, i) => {
      const start = bounds[i]!;

      return this.lines(tokens.slice(start, end), {
        ...place,
        level: i === 0 ? place.level : place[by],
        prev: tokens[start - 1] ?? place.prev,
      });
    });
  }

  /** `tokens` with the group `split` broken open, its content one level deeper. */
  private group(
    tokens: readonly FmtToken[],
    split: GroupSplit,
    place: Place,
  ): string[] {
    return [
      ...this.lines(tokens.slice(0, split.open + 1), place),
      ...this.content(tokens, split, place),
      ...this.lines(tokens.slice(split.close), {
        ...place,
        prev: tokens[split.close - 1]!,
      }),
    ];
  }

  /** The lines between the brackets of a broken group. */
  private content(
    tokens: readonly FmtToken[],
    { open, close, commas, inner }: GroupSplit,
    place: Place,
  ): string[] {
    const level = place.level + 1;
    const inside: Place = {
      level,
      continued: level + 1,
      operand: level + 1,
      prev: tokens[open]!,
    };

    if (inner) {
      if (opensGrouping(tokens[open - 1] ?? place.prev)) inside.operand = level;

      return this.pieces(tokens.slice(open + 1, close), inner, inside);
    }

    // each item runs up to and including its comma; the last one up to the bracket
    const bounds = [open + 1, ...commas.map((comma) => comma + 1), close];

    return bounds.slice(1).flatMap((end, i) => {
      const start = bounds[i]!;
      const prev = tokens[start - 1]!;

      return start < end
        ? this.lines(tokens.slice(start, end), { ...inside, prev })
        : [];
    });
  }

  /**
   * The group to break in a line that is too wide: the first, unless breaking an object
   * after it, or a group with one to break in it, is enough. The brackets before an open
   * `{` are joined again when the result is formatted, so when all that comes before it
   * fits on one line they must not be broken here either.
   * The names a declaration takes apart (`var { a, b } = ...`) are the last to break.
   */
  private widthSplit(
    tokens: readonly FmtToken[],
    place: Place,
  ): GroupSplit | null {
    const fits = ({ open }: GroupSplit): boolean => {
      const line = tokens.slice(0, open + 1);

      return !this.isTooWide(line, this.spacer.render(line), place.level);
    };
    const isObject = ({ open }: GroupSplit): boolean =>
      isPunct(tokens[open]!, "{");
    const breaksObject = (split: GroupSplit): boolean =>
      tokens
        .slice(split.open, split.close)
        .some(
          (t, i) =>
            isPunct(t, "{") && opensObject(tokens, split.open + i, null),
        ) &&
      this.content(tokens, split, place).some((line) => line.endsWith("{"));
    let first = this.findSplit(tokens, place.prev, false);

    if (
      first &&
      isObject(first) &&
      isWordIn(tokens[first.open - 1] ?? place.prev, DeclarationKeywords)
    ) {
      const later = this.findSplit(tokens, place.prev, false, first.close);

      if (later && fits(later)) first = later;
    }

    let next = first;

    while (next && !isObject(next) && (next === first || !breaksObject(next)))
      next = this.findSplit(tokens, place.prev, false, next.close);

    return next && fits(next) ? next : first;
  }

  /**
   * The first group at or after `from` that opens and closes within `tokens`, outside any
   * block, and can be broken - with `magic`, only one whose last item ends with a comma.
   */
  private findSplit(
    tokens: readonly FmtToken[],
    before: FmtToken | null,
    magic: boolean,
    from = 0,
  ): GroupSplit | null {
    for (let open = from; open < tokens.length; open++) {
      const opener = tokens[open]!;

      if (!isOpener(opener)) continue;

      const close = closerOf(tokens, open);
      const isBrace = isPunct(opener, "{");

      if (isBrace && !opensObject(tokens, open, before)) {
        open = close;
        continue;
      }

      if (close === tokens.length) continue;

      const top = topLevel(tokens, open, close);

      // a block after all, or the header of a `for`
      if (top.some((i) => isPunct(tokens[i]!, ";"))) {
        if (isBrace) open = close;
        continue;
      }

      const commas = top.filter((i) => isPunct(tokens[i]!, ","));

      if (magic) {
        if (commas[commas.length - 1] === close - 1)
          return { open, close, commas, inner: null };
        continue;
      }

      if (commas.length > 0 || (isBrace && top.length > 0))
        return { open, close, commas, inner: null };

      const inner = isPunct(opener, "(")
        ? breakExpression(tokens.slice(open + 1, close), this.options.indent)
        : null;

      if (inner) return { open, close, commas, inner };
    }

    return null;
  }

  /** Is the line wider than `printWidth`, not counting a comment at its end? */
  private isTooWide(
    tokens: readonly FmtToken[],
    text: string,
    level: number,
  ): boolean {
    const { printWidth, indent } = this.options;

    if (printWidth === 0) return false;

    const last = tokens[tokens.length - 1]!;
    const code =
      last.kind === "lineComment" && tokens.length > 1
        ? text.slice(0, -last.text.length).trimEnd()
        : text;

    return level * indent + code.length > printWidth;
  }

  private indentText(level: number): string {
    return this.options.useTabs
      ? "\t".repeat(level)
      : " ".repeat(level * this.options.indent);
  }
}

export {
  closerOf,
  topLevel,
  LineLayout,
  opensGrouping,
  opensObject,
  unclosedOpeners,
  type Place,
};
