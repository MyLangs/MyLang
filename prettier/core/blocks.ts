/**
 * Where a line that holds blocks (`{ statements }`) is to be parted into lines.
 *
 * Unlike the pieces `layout.ts` makes of an expression, the parts found here are lines of
 * their own: the formatter goes through them one by one, as if they had been written so.
 * That is why formatting the result again changes nothing.
 */

import { type FmtToken } from "./tokenizer";
import { isComment, isPunct, isWord, isWordIn } from "./spacing";
import { closerOf, opensObject, topLevel, unclosedOpeners } from "./layout";
import { AfterBlock, AfterBrace } from "../config/constants";

/** Does the `case` or `default` of a `match` start at `index`? */
const startsLabel = (tokens: readonly FmtToken[], index: number): boolean =>
  !isPunct(tokens[index - 1] ?? null, ".") &&
  (isWord(tokens[index]!, "case") ||
    (isWord(tokens[index]!, "default") &&
      isPunct(tokens[index + 1] ?? null, ":")));

/**
 * The indices in `(from, to)` where a new statement starts, after the first one: after a
 * `;`, after the `}` of a block, and at a `case` or `default`. Nothing more can be told
 * from the tokens alone; `a() b()` stays on one line.
 */
function statementStarts(
  tokens: readonly FmtToken[],
  from: number,
  to: number,
): number[] {
  const starts: number[] = [];
  /** Where the body of a `case` starts, until it is known to be one statement or more. */
  let body: number | null = null;
  let inLabel = false;
  const start = (index: number): void => {
    // `case 1: a(); b();`: the first statement goes below the label with the others
    if (body !== null && body > (starts[starts.length - 1] ?? from))
      starts.push(body);

    body = null;
    starts.push(index);
  };

  for (const i of topLevel(tokens, from, to)) {
    const token = tokens[i]!;

    if (startsLabel(tokens, i)) {
      // a statement before a label ends there, whatever its separator
      if (starts[starts.length - 1] !== i && i > from + 1) starts.push(i);

      body = null;
      inLabel = true;
    } else if (inLabel && isPunct(token, ":")) {
      inLabel = false;
      body = i + 1;
    }

    const end = isPunct(token, "{") ? closerOf(tokens, i) : i;
    const next = end + 1;

    if (next >= to || tokens[next]!.kind === "lineComment") continue;

    if (startsLabel(tokens, next)) continue;

    if (isPunct(token, ";")) start(next);
    else if (
      isPunct(token, "{") &&
      tokens[next]!.kind === "word" &&
      !isWordIn(tokens[next]!, AfterBlock) &&
      !isWordIn(tokens[next]!, AfterBrace)
    )
      start(next);
  }

  return starts;
}

/** Does the `{` at `open` open a block, closed at `close`, with something in it? */
function isFullBlock(
  tokens: readonly FmtToken[],
  open: number,
  close: number,
  before: FmtToken | null,
): boolean {
  return (
    isPunct(tokens[open]!, "{") &&
    close < tokens.length &&
    !opensObject(tokens, open, before) &&
    tokens.slice(open + 1, close).some((t) => !isComment(t))
  );
}

/** Does `tokens` hold a block that opens and closes in it, with something in it? */
const holdsBlock = (
  tokens: readonly FmtToken[],
  before: FmtToken | null,
): boolean =>
  tokens.some((_, i) => isFullBlock(tokens, i, closerOf(tokens, i), before));

/** `tokens` cut at `starts`. */
function cut(
  tokens: readonly FmtToken[],
  starts: readonly number[],
): FmtToken[][] {
  const bounds = [0, ...starts, tokens.length];

  return bounds.slice(1).map((end, i) => tokens.slice(bounds[i]!, end));
}

/**
 * The lines of `tokens` with its first block laid out: a line for what opens it, one for
 * each statement in it and one for what follows. An object around the block is laid out
 * before it. `null` when there is no such block.
 */
function layOutBlock(
  tokens: readonly FmtToken[],
  before: FmtToken | null,
): FmtToken[][] | null {
  for (let open = 0; open < tokens.length; open++) {
    if (!isPunct(tokens[open]!, "{")) continue;

    const close = closerOf(tokens, open);

    if (close === tokens.length) continue;

    const commas = (): number[] =>
      topLevel(tokens, open, close)
        .filter((i) => isPunct(tokens[i]!, ",") && i + 1 < close)
        .map((i) => i + 1);

    if (isFullBlock(tokens, open, close, before)) {
      const isEnum = isWord(tokens[open - 2] ?? null, "enum");

      return cut(tokens, [
        open + 1,
        ...(isEnum ? commas() : statementStarts(tokens, open, close)),
        close,
      ]);
    }

    if (holdsBlock(tokens.slice(open + 1, close), tokens[open]!))
      return cut(tokens, [open + 1, ...commas(), close]);

    open = close;
  }

  return null;
}

/**
 * The lines of `tokens` with a line for each statement in it, or `null` if it is one. Up to
 * `from` it is inside brackets opened above, where a `;` is that of a `for`.
 */
function partStatements(
  tokens: readonly FmtToken[],
  from: number,
): FmtToken[][] | null {
  const starts = statementStarts(tokens, from - 1, tokens.length);

  return starts.length > 0 ? cut(tokens, starts) : null;
}

/**
 * Where the content of a block that `tokens` leaves open starts, when it starts on the
 * line of its `{` (`func f() { a();`), or 0: that block is only half laid out.
 */
function openedContent(
  tokens: readonly FmtToken[],
  before: FmtToken | null,
): number {
  const open = unclosedOpeners(tokens).find(
    (i) =>
      isPunct(tokens[i]!, "{") &&
      !opensObject(tokens, i, before) &&
      tokens.slice(i + 1).some((t) => !isComment(t)),
  );

  return open === undefined ? 0 : open + 1;
}

export { cut, holdsBlock, layOutBlock, openedContent, partStatements };
