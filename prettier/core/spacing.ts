/**
 * The space between two tokens on one line, and the quotes of plain strings.
 *
 * `Spacer.render(tokens)` writes one logical line: every pair of neighbouring tokens gets
 * either nothing or one space between them. The decision looks only at the tokens near
 * the pair (and the bracket depth, for the ternary's `:`), so it is the same wherever the
 * line came from - a line of the source, a piece of a long line, or lines joined together.
 */

import { type FmtToken } from "./tokenizer";
import { type FormatOptions } from "../config/options";
import {
  Closers,
  DangerousJoins,
  ExpressionKeywords,
  NotBinary,
  Openers,
  Signs,
  SpacedKeywords,
} from "../config/constants";

const isComment = (t: FmtToken): boolean =>
  t.kind === "lineComment" || t.kind === "blockComment";

/**
 * Is `t` the punctuation `a` (or one of the others)? Asked for every pair of tokens, many
 * times over: hence the parameters, and not a list made for each call.
 */
const isPunct = (
  t: FmtToken | null,
  a: string,
  b?: string,
  c?: string,
  d?: string,
  e?: string,
): boolean =>
  t !== null &&
  t.kind === "punct" &&
  (t.text === a ||
    t.text === b ||
    t.text === c ||
    t.text === d ||
    t.text === e);

/** Is `t` punctuation found in `set`? */
const isPunctIn = (t: FmtToken | null, set: ReadonlySet<string>): boolean =>
  t !== null && t.kind === "punct" && set.has(t.text);

/** Is `t` a word found in `set`? */
const isWordIn = (t: FmtToken | null, set: ReadonlySet<string>): boolean =>
  t !== null && t.kind === "word" && set.has(t.text);

/** Is `t` the word `text` (or one of `texts`)? */
const isWord = (t: FmtToken | null, ...texts: string[]): boolean =>
  t !== null && t.kind === "word" && texts.includes(t.text);

const isOpener = (t: FmtToken | null): boolean => isPunctIn(t, Openers);

const isCloser = (t: FmtToken | null): boolean => isPunctIn(t, Closers);

/** What `joinIsDangerous` found for each pair of operators: there are few of them. */
const joins = new Map<string, Map<string, boolean>>();

/** Would writing `a` and `b` with nothing between them read back as different tokens? */
function joinIsDangerous(a: FmtToken, b: FmtToken): boolean {
  if (a.kind === "word" || a.kind === "number") {
    if (b.kind === "word" || b.kind === "number") return true;
  }

  if (a.kind !== "punct" && a.kind !== "other") return false;
  if (b.kind !== "punct" && b.kind !== "other") return false;

  let after = joins.get(a.text);

  if (!after) joins.set(a.text, (after = new Map()));

  let dangerous = after.get(b.text);

  if (dangerous === undefined) {
    const joined = a.text + b.text;

    dangerous = DangerousJoins.some(
      (op) =>
        op.length > a.text.length &&
        (joined.startsWith(op) || op.startsWith(joined)),
    );
    after.set(b.text, dangerous);
  }

  return dangerous;
}

/** Does an operand begin after `prev` (so `-` and `+` are signs, not operators)? */
function startsOperand(prev: FmtToken | null): boolean {
  if (prev === null) return true;

  if (prev.kind === "word") return ExpressionKeywords.has(prev.text);

  if (prev.kind === "punct")
    return !(isCloser(prev) || isPunct(prev, "++", "--"));

  return false;
}

/** `?` that starts `?.` or `?[` (optional chaining) rather than a ternary. */
function isOptionalChain(question: FmtToken, next: FmtToken | null): boolean {
  return question.text === "?" && isPunct(next, ".", "[");
}

function isUnary(token: FmtToken, prev: FmtToken | null): boolean {
  if (token.text === "!" || token.text === "~") return true;

  // `-x`, and `++x` as opposed to the postfix `x++`
  return Signs.has(token.text) && startsOperand(prev);
}

function isBinary(token: FmtToken, prev: FmtToken | null): boolean {
  if (token.kind !== "punct" || NotBinary.has(token.text)) return false;

  return !isUnary(token, prev);
}

/** Lays out the tokens of one line with the right space between each pair. */
class Spacer {
  constructor(private readonly options: FormatOptions) {}

  /** The tokens of one line, spaced. */
  render(tokens: readonly FmtToken[]): string {
    // open ternaries by bracket depth: their `:` is spaced, any other `:` is not
    const ternaries: number[] = [];
    let depth = 0;
    let out = "";

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      const prev = i > 0 ? tokens[i - 1]! : null;
      const next = i + 1 < tokens.length ? tokens[i + 1]! : null;
      const before = i > 1 ? tokens[i - 2]! : null;
      const open = ternaries[depth] ?? 0;

      if (prev && this.space(prev, token, next, before, open > 0)) out += " ";

      if (isOpener(token)) depth++;
      else if (isCloser(token)) depth--;
      else if (isPunct(token, "?") && !isOptionalChain(token, next))
        ternaries[depth] = open + 1;
      else if (isPunct(token, ":") && open > 0) ternaries[depth] = open - 1;

      out += token.kind === "string" ? this.requote(token.text) : token.text;
    }

    return out;
  }

  /**
   * Is there a space between `prev` and `token`? `before` is the token before `prev`, and
   * `inTernary` says whether a `:` here belongs to a ternary. Whatever the rules say, two
   * tokens that would fuse into a different one stay apart.
   */
  private space(
    prev: FmtToken,
    token: FmtToken,
    next: FmtToken | null,
    before: FmtToken | null,
    inTernary: boolean,
  ): boolean {
    return (
      this.decide(prev, token, next, before, inTernary) ||
      joinIsDangerous(prev, token)
    );
  }

  private decide(
    prev: FmtToken,
    token: FmtToken,
    next: FmtToken | null,
    before: FmtToken | null,
    inTernary: boolean,
  ): boolean {
    const { bracketSpacing } = this.options;

    // comments keep one space from what is around them
    if (isComment(token) || isComment(prev)) return true;

    // tokens of an unknown kind keep the spacing they were written with
    if (prev.kind === "other" || token.kind === "other")
      return token.spaceBefore;

    // `1 .x` and `1.x` lex differently: keep whichever was written
    if (prev.kind === "number" && isPunct(token, ".")) return token.spaceBefore;

    if (isPunct(token, ",", ";")) return false;

    // braces: `{}` empty, `{ a }` with bracketSpacing, a space before an opening one
    if (isPunct(token, "}")) return !isPunct(prev, "{") && bracketSpacing;
    if (isPunct(prev, "{")) return bracketSpacing;

    if (isPunct(prev, ",", ";")) return !isCloser(token);

    if (isPunct(token, ")", "]")) return false;
    if (isPunct(prev, "(", "[")) return false;

    // member access and spread: `a.b`, `...{ a }`
    if (isPunct(prev, ".", "...")) return false;

    if (isPunct(token, "{")) return true;
    if (isPunct(token, ".")) return false;

    // optional chaining: `a?.b`, `a?[i]`
    if (isPunct(token, "?") && isOptionalChain(token, next)) return false;
    if (isPunct(prev, "?") && isOptionalChain(prev, token)) return false;

    if (isPunct(token, "?")) return true;
    if (isPunct(token, ":")) return inTernary;
    if (isPunct(prev, "?", ":")) return true;

    // after a closing brace: `} else`, `}.x`, `})`; `}[` and `}(` can be an index or a
    // call on an object literal as well as a new statement, so they keep what was written
    if (isPunct(prev, "}")) {
      if (isPunct(token, "[", "(")) return token.spaceBefore;
      return !isPunct(token, ")", "]", ".");
    }

    if (isPunct(token, "(", "["))
      return this.beforeCallOrIndex(prev, token, before);

    // a postfix `i++` sticks to its operand; a prefix `++i` is spaced like any prefix
    if (isPunct(token, "++", "--") && !isUnary(token, prev)) return false;

    // nothing separates a prefix operator from its operand
    if (prev.kind === "punct" && isUnary(prev, before)) return false;

    // after a postfix `i++`, the next token is spaced as after any value
    if (isPunct(prev, "++", "--")) return true;

    if (isPunct(token, "...")) return !isOpener(prev);

    if (isBinary(token, prev) || isBinary(prev, before)) return true;

    // a prefix operator after something: `= -x`, `return !x`; `(!x` is handled above
    if (token.kind === "punct" && isUnary(token, prev)) return !isOpener(prev);

    return true;
  }

  /** `(` and `[`: a call or an index sticks to its target, a keyword does not. */
  private beforeCallOrIndex(
    prev: FmtToken,
    token: FmtToken,
    before: FmtToken | null,
  ): boolean {
    const p = prev.text;

    if (prev.kind === "word") {
      // a member name is never a keyword: `import.as(...)`, `x.match(...)`
      if (isPunct(before, ".")) return false;
      if (p === "import" || p === "export") return token.spaceBefore;
      if (p === "func") return token.text === "[";
      return SpacedKeywords.has(p);
    }

    if (
      prev.kind === "string" ||
      prev.kind === "template" ||
      prev.kind === "triple"
    )
      return token.text === "(" ? false : token.spaceBefore;

    if (prev.kind !== "punct") return false;

    // `-(x)`, `!(a && b)`: a prefix operator keeps its operand
    if (isUnary(prev, before)) return false;
    if (p === ")" || p === "]") return false;
    if (p === "++" || p === "--") return true;

    // after an operator, a comma, `return`... it starts an operand
    return !isCloser(prev);
  }

  /**
   * A `'...'` or `"..."` string in the configured quote, unless that quote would need more
   * escapes than the one it has. The string's value never changes: `\'` and `\"` are both
   * valid in either kind of string, so moving a quote between escaped and plain is safe.
   */
  private requote(raw: string): string {
    const style = this.options.quote;

    if (style === "preserve") return raw;

    return reencode(raw, cheaperQuote(raw, style === "double" ? '"' : "'"));
  }
}

/** `preferred`, unless the string holds more of it than of the other quote. */
function cheaperQuote(raw: string, preferred: string): string {
  const other = preferred === '"' ? "'" : '"';
  let preferredCount = 0;
  let otherCount = 0;

  for (let i = 1; i < raw.length - 1; i++) {
    let ch = raw[i]!;

    if (ch === "\\") ch = raw[++i] ?? "";

    if (ch === preferred) preferredCount++;
    else if (ch === other) otherCount++;
  }

  return preferredCount > otherCount ? other : preferred;
}

/** The string `raw` rewritten between `quote`s, escaping exactly the quotes that need it. */
function reencode(raw: string, quote: string): string {
  let out = quote;

  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i]!;

    if (ch === "\\") {
      const escaped = raw[++i] ?? "";

      if (escaped === '"' || escaped === "'")
        out += escaped === quote ? "\\" + escaped : escaped;
      else out += "\\" + escaped;

      continue;
    }

    out += ch === quote ? "\\" + ch : ch;
  }

  return out + quote;
}

export {
  Spacer,
  isComment,
  isPunct,
  isPunctIn,
  isWord,
  isWordIn,
  isOpener,
  isCloser,
  startsOperand,
};
