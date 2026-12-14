/**
 * The proof behind `--verify`: the original and the formatted text, lexed by the
 * language's own lexer, must be the same tokens - same kinds, same values, same order -
 * and every `(` after something it could call must stay on that thing's line or off it,
 * as it was, since
 * that is the one place a line break changes what the parser reads (`f\n(x)` is two
 * statements, `f(x)` one call).
 */

import { Lexer } from "../../src/lexer/Lexer";
import { TokenType } from "../../src/lexer/token/TokenType";
import { Callable } from "../config/constants";

/** `null` when `formatted` means exactly what `original` means, else what differs. */
function verifyEquivalent(original: string, formatted: string): string | null {
  const before = new Lexer(original).analyze();

  // what does not lex was refused before it was formatted: there is nothing to compare
  if (before.errors.length > 0) return null;

  const after = new Lexer(formatted).analyze();

  if (after.errors.length > 0)
    return `formatting produced code that does not lex: ${after.errors[0]!.message}`;

  if (before.tokens.length !== after.tokens.length)
    return `token count changed from ${before.tokens.length} to ${after.tokens.length}`;

  for (let i = 0; i < before.tokens.length; i++) {
    const a = before.tokens[i]!;
    const b = after.tokens[i]!;

    if (a.type !== b.type || a.value !== b.value)
      return `token ${i + 1} changed from ${JSON.stringify(a.value)} to ${JSON.stringify(b.value)}`;

    if (
      a.type === TokenType.ParenthesisOpen &&
      i > 0 &&
      Callable.has(before.tokens[i - 1]!.type)
    ) {
      // `(` at the start of a line is a new statement, not a call
      const sameLine = (tokens: typeof before.tokens) =>
        tokens[i]!.position.line === tokens[i - 1]!.position.line;

      if (sameLine(before.tokens) !== sameLine(after.tokens)) {
        return `the line break before "(" at ${b.position.line}:${b.position.column} ${
          sameLine(before.tokens) ? "was added" : "was removed"
        }: that changes whether it is a call`;
      }
    }
  }

  return null;
}

export { verifyEquivalent };
