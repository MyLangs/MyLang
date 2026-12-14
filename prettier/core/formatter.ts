/**
 * Turns a stream of tokens into formatted text, one logical line at a time.
 *
 * What it decides:
 *
 *   - indentation, from the brackets: a line that leaves brackets open indents the lines
 *     after it by one level (however many brackets it opened), and the line that closes
 *     them returns to where the opening line was; inside `match`, the lines after a
 *     `case ...:` or `default:` label sit one level deeper than the label;
 *   - continuation lines (`.method()`, `&& next`, `?? other`, the line after `x =`) one
 *     level deeper;
 *   - the space between every two tokens on a line (`spacing.ts`);
 *   - blank lines: never at the start of a block or the file, never before a closing
 *     bracket, never more than `maxBlankLines` in a row;
 *   - bracket groups (with `wrap: "auto"`): a `(` or `[` left open by a line is joined
 *     with the lines up to its `)` or `]` and laid out again - on one line when it
 *     fits, broken at its commas when it does not, and always broken when the last item
 *     ends with a comma (the "magic trailing comma"); `}` followed by `else`, `catch` or
 *     `finally` on the next line becomes `} else`;
 *   - lines longer than `printWidth`, broken at the commas of a bracket that opens and
 *     closes on that line, one item per line.
 *
 * What it never does is add, remove or reorder a token: only the space and the line breaks
 * between tokens change, so the program means exactly what it meant before. The one place
 * a line break matters to the language - `(` at the start of a line is a new statement,
 * not a call of what ended the line before - is never joined.
 *
 * Only the current logical line is held, plus, while a bracket group is being joined, the
 * lines of that group (at most `HoldLimit` characters), so memory does not grow with the
 * file.
 */

import { type FmtToken } from "./tokenizer";
import { type FormatOptions } from "../config/options";
import {
  LineLayout,
  opensGrouping,
  opensObject,
  unclosedOpeners,
  type Place,
} from "./layout";
import { cut, layOutBlock, openedContent, partStatements } from "./blocks";
import {
  isComment,
  isPunct,
  isPunctIn,
  isWord,
  isWordIn,
  isOpener,
  isCloser,
  startsOperand,
} from "./spacing";
import {
  AfterBlock,
  ContinuedByNext,
  Continues,
  HoldLimit,
  LogicalOperators,
} from "../config/constants";

/**
 * The statement being written, among those at the same depth of brackets: how far the
 * bodies of `if` and `else` without braces have indented it.
 */
interface Statement {
  /** Levels the statement is indented by, as the body of the statements above it. */
  depth: number;
  /** The line before ended with a header (`if (...)`, `else`): its body comes next. */
  afterHeader: boolean;
  /** The depths of the `if`s above that an `else` may still belong to. */
  ifs: number[];
}

/** A group of brackets opened on one line, closed over the lines that follow. */
interface Group {
  /** How many of its brackets are still open, of the `opened`. */
  open: number;
  opened: number;
  /** The last of them is a `{`. */
  brace: boolean;
  /** The indent of the line that opened it. */
  base: number;
  /** The `{` of a `match`: the lines under a `case` label are one level deeper. */
  match: boolean;
  /** A `case` or `default` label has been seen in this `match`. */
  inCase: boolean;
  /** The `(` of an `if`: a body may follow the `)`. */
  header: boolean;
  /** A grouping `(` at the end of its line: operands in it line up. */
  grouping: boolean;
  /** The statement being written inside it. */
  statement: Statement;
}

/** What the lines written so far mean for the indentation of the next. */
interface Tracked {
  groups: Group[];
  outermost: Statement;
}

/** A line that ends with `}`, waiting to see whether `else` follows. */
interface HeldBlock {
  kind: "block";
  lines: FmtToken[][];
}

/** A `(` or `[` left open, with the lines up to the point it is closed. */
interface HeldGroup {
  kind: "group";
  lines: FmtToken[][];
  /** Everything held so far, as one line. */
  joined: FmtToken[];
  /** Brackets opened since the group began and not yet closed. */
  open: number;
  /** How many the first line opened of the brackets being joined. */
  opened: number;
  /** About how much source is held, for `HoldLimit`. */
  size: number;
}

/** Lines held back because they may yet be joined with the lines after them. */
type Held = HeldBlock | HeldGroup;

const newStatement = (): Statement => ({
  depth: 0,
  afterHeader: false,
  ifs: [],
});

const isMultiline = (t: FmtToken): boolean => t.text.includes("\n");

/** The last token of `tokens` that is not a comment. */
function lastCode(tokens: readonly FmtToken[]): FmtToken | null {
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (!isComment(tokens[i]!)) return tokens[i]!;
  }

  return null;
}

/** `case ...:` and `default:` start a branch of a `match`. */
function isCaseLabel(tokens: readonly FmtToken[]): boolean {
  const [first = null, second = null] = tokens;

  return (
    isWord(first, "case") || (isWord(first, "default") && isPunct(second, ":"))
  );
}

/**
 * May the line, which leaves the brackets at `unclosed` open, be joined with those after
 * it? Not with a comment or a multi-line string in it, nor with an open block, nor with an
 * object whose `{` ends the line: its author laid it out over lines, and it stays so. One
 * that goes on after its `{` (`{ a: 1,`) is half laid out, and is joined to be done again.
 */
function isJoinable(
  tokens: readonly FmtToken[],
  unclosed: readonly number[],
  before: FmtToken | null,
): boolean {
  if (tokens.some((t) => isComment(t) || isMultiline(t))) return false;

  return unclosed.every(
    (i) =>
      !isPunct(tokens[i]!, "{") ||
      (i < tokens.length - 1 && opensObject(tokens, i, before)),
  );
}

/** Does this line open the block of a `match` (`match (x) {`)? */
function opensMatch(tokens: readonly FmtToken[]): boolean {
  return (
    isPunct(lastCode(tokens), "{") &&
    tokens.some(
      (t, i) => isWord(t, "match") && !isPunct(tokens[i - 1] ?? null, "."),
    )
  );
}

/** Could a `(` written right after `t` be a call of it? */
function endsValue(t: FmtToken | null): boolean {
  if (t === null) return false;

  return t.kind === "punct" ? isCloser(t) : !isComment(t);
}

/** Is the `(` at `open` that of an `if`? Only its body may go without braces. */
const opensHeader = (tokens: readonly FmtToken[], open: number): boolean =>
  isPunct(tokens[open]!, "(") &&
  isWord(tokens[open - 1] ?? null, "if") &&
  !isPunct(tokens[open - 2] ?? null, ".");

/**
 * Does the line end with `else`, or with the `)` of an `if`, so that the
 * next line is its body? `closed` is the group from an earlier line that it closed last.
 */
function endsWithHeader(
  tokens: readonly FmtToken[],
  closed: Group | null,
): boolean {
  let end = tokens.length - 1;

  while (end >= 0 && isComment(tokens[end]!)) end--;

  if (end < 0) return false;

  const last = tokens[end]!;

  if (isWord(last, "else")) return !isPunct(tokens[end - 1] ?? null, ".");
  if (!isPunct(last, ")")) return false;

  const opener = unclosedOpeners(tokens.slice(0, end)).pop();

  return opener === undefined
    ? closed !== null && closed.open === 0 && closed.header
    : opensHeader(tokens, opener);
}

/** Append `line` to `target`, as written on the same line: the line break becomes a space. */
function appendLine(target: FmtToken[], line: readonly FmtToken[]): FmtToken[] {
  if (line.length > 0)
    target.push({ ...line[0]!, spaceBefore: true }, ...line.slice(1));

  return target;
}

const sizeOf = (tokens: readonly FmtToken[]): number =>
  tokens.reduce((sum, t) => sum + t.text.length + 1, 0);

class LineFormatter {
  private readonly layout: LineLayout;
  private readonly eol: string;
  private readonly reflow: boolean;
  private line: FmtToken[] = [];
  private groups: Group[] = [];
  /** The statement being written outside all brackets. */
  private outermost = newStatement();
  private held: Held | null = null;
  private blankLines = 0;
  private emittedAny = false;
  /** A protected line already carries its own newline (possibly CRLF). */
  private lastRaw = false;
  /** That protected line ended with its own line break. */
  private rawEndedWithEol = false;
  /** The last code token of the last line written (comments skipped). */
  private lastToken: FmtToken | null = null;

  constructor(private readonly options: FormatOptions) {
    this.layout = new LineLayout(options);
    this.eol = options.endOfLine === "crlf" ? "\r\n" : "\n";
    this.reflow = options.wrap === "auto";
  }

  /** Take one token; returns formatted text that is now final (often empty). */
  write(token: FmtToken): string {
    if (token.kind !== "newline") {
      this.line.push(token);
      return "";
    }

    const line = this.line;

    this.line = [];

    return this.take(line);
  }

  /** The end of the input: the last line, and the final newline. */
  end(): string {
    let out = this.flushLine() + this.release();

    if (this.emittedAny && this.options.finalNewline && !this.lastRaw)
      out += this.eol;

    return out;
  }

  /** Emit an ignored physical line verbatim, while keeping indentation context. */
  writeRawLine(raw: string, originalEol: string, tokens: FmtToken[]): string {
    let out = this.flushLine() + this.release();

    out += this.separator(this.takeBlankLines()) + raw + originalEol;
    this.emittedAny = true;
    this.lastRaw = true;
    this.rawEndedWithEol = originalEol.length > 0;

    // its brackets still indent the lines after it
    const code = tokens.filter((token) => token.kind !== "newline");

    if (code.length > 0) {
      this.track(code, false);
      this.lastToken = lastCode(code) ?? this.lastToken;
    }

    return out;
  }

  /** One logical line arrived (empty for a blank line). */
  private take(tokens: FmtToken[]): string {
    const held = this.held;

    if (held === null) return this.start(tokens);

    // blank lines wait with what is held: they vanish if it is joined
    if (tokens.length === 0) {
      held.lines.push(tokens);
      return "";
    }

    if (held.kind === "block") {
      this.held = null;

      if (isWordIn(tokens[0]!, AfterBlock))
        return this.start(appendLine([...held.lines[0]!], tokens));

      held.lines.push(tokens);

      return this.replay(held);
    }

    held.lines.push(tokens);

    const verdict = this.extend(held, tokens);

    if (verdict === "more") return "";

    this.held = null;

    return verdict === "joined" ? this.start(held.joined) : this.replay(held);
  }

  /** A line with nothing held before it: write it, or hold it if it may be joined. */
  private start(tokens: FmtToken[]): string {
    if (tokens.length === 0) {
      this.blankLines++;
      return "";
    }

    if (this.reflow) {
      const half = this.halfLaid(tokens);

      if (half > 0) return this.takeAll(cut(tokens, [half]));

      const open = this.startsGroup(tokens);

      if (open > 0) {
        this.hold(tokens, open);
        return "";
      }

      if (isPunct(tokens[tokens.length - 1]!, "}")) {
        this.held = { kind: "block", lines: [tokens] };
        return "";
      }
    }

    return this.emit(tokens);
  }

  /** Go through `lines`, the parts of one line, as through lines of the source. */
  private takeAll(lines: FmtToken[][]): string {
    let out = "";

    for (const line of lines) out += this.take(line);

    return out;
  }

  /**
   * The brackets of `tokens` that close one opened on a line above, in order: where each
   * is, whether it closes the `{` such a line ended with, and whether statements follow it
   * rather than the rest of a call or a list.
   */
  private closersOfAbove(
    tokens: readonly FmtToken[],
  ): { at: number; closesBrace: boolean; thenStatements: boolean }[] {
    const found = [];
    let top = this.groups.length - 1;
    let open = this.groups[top]?.open ?? 0;
    let depth = 0;

    const inBrace = (): boolean => {
      const group = this.groups[top];

      return group !== undefined && group.brace && open === group.opened;
    };

    for (let i = 0; i < tokens.length && top >= 0; i++) {
      if (isOpener(tokens[i]!)) depth++;
      else if (isCloser(tokens[i]!) && --depth < 0) {
        const closesBrace = isPunct(tokens[i]!, "}") && inBrace();

        depth = 0;

        if (--open === 0) open = this.groups[--top]?.open ?? 0;

        found.push({
          at: i,
          closesBrace,
          thenStatements: top < 0 || inBrace(),
        });
      }
    }

    return found;
  }

  /**
   * Where a line is to be parted because a block on it is laid out over lines at one end
   * only: after the `{` of one it leaves open, or before the `}` of one opened on a line
   * above. 0 when there is none.
   */
  private halfLaid(tokens: readonly FmtToken[]): number {
    if (this.options.printWidth === 0) return 0;

    const closer = this.closersOfAbove(tokens).find(
      ({ at, closesBrace }) => at > 0 && closesBrace,
    );

    return closer?.at ?? openedContent(tokens, this.lastToken);
  }

  /** Where `tokens` gets to statements, past the brackets opened on lines above. */
  private statementsFrom(tokens: readonly FmtToken[]): number {
    const top = this.groups[this.groups.length - 1];

    if (!top || (top.brace && top.open === top.opened)) return 0;

    const closer = this.closersOfAbove(tokens).find((c) => c.thenStatements);

    return closer ? closer.at + 1 : tokens.length;
  }

  /**
   * How many brackets the line leaves open to be joined with the lines after it: one when
   * it ends with a `(` or `[`, else all it leaves open - none when a block or an object
   * laid out by hand is among them (see `isJoinable`).
   */
  private startsGroup(tokens: readonly FmtToken[]): number {
    if (this.options.printWidth === 0 || sizeOf(tokens) > HoldLimit) return 0;

    const unclosed = unclosedOpeners(tokens);

    if (!isJoinable(tokens, unclosed, this.lastToken)) return 0;

    // a line that ends with its bracket starts a group of one: the brackets before it may
    // be pieces of a long line broken earlier, which belong to the lines around it
    return isPunct(tokens[tokens.length - 1]!, "(", "[") ? 1 : unclosed.length;
  }

  /** Add the next line to a group being joined: is it complete, still open, or not joinable? */
  private extend(
    held: HeldGroup,
    tokens: FmtToken[],
  ): "more" | "joined" | "abandon" {
    // `(` starting a line after a value is a new statement, not a call
    if (isPunct(tokens[0]!, "(") && endsValue(lastCode(held.joined)))
      return "abandon";

    const last = held.joined[held.joined.length - 1]!;

    for (const token of tokens) {
      if (isComment(token) || isMultiline(token)) return "abandon";

      if (isOpener(token)) held.open++;
      else if (isCloser(token)) held.open--;

      if (held.open === 0) {
        appendLine(held.joined, tokens);
        return "joined";
      }
    }

    if (!isJoinable(tokens, unclosedOpeners(tokens), last)) return "abandon";

    appendLine(held.joined, tokens);
    held.size += sizeOf(tokens);

    return held.size > HoldLimit ? "abandon" : "more";
  }

  /** Hold a line until the last `open` brackets it leaves open are closed. */
  private hold(tokens: FmtToken[], open: number): void {
    this.held = {
      kind: "group",
      lines: [tokens],
      joined: [...tokens],
      open,
      opened: open,
      size: sizeOf(tokens),
    };
  }

  /**
   * Held lines that cannot be joined: the first is written as it is - or held again for
   * the brackets inside the outermost one, which may well close - and the rest are new.
   */
  private replay(held: Held): string {
    const [first = [], ...rest] = held.lines;
    let out = "";

    if (held.kind === "group" && held.opened > 1)
      this.hold(first, held.opened - 1);
    else out += this.emit(first);

    for (const line of rest) out += this.take(line);

    return out;
  }

  /** Tokens still waiting for their line break, as a line of their own. */
  private flushLine(): string {
    const line = this.line;

    this.line = [];

    return line.length > 0 ? this.take(line) : "";
  }

  /** The end of the input or a protected line: nothing more can be joined. */
  private release(): string {
    let out = "";

    // replaying may hold a later line again
    while (this.held !== null) {
      const held = this.held;

      this.held = null;
      out += this.replay(held);
    }

    return out;
  }

  /** Write one logical line. */
  private emit(tokens: FmtToken[]): string {
    const before = this.lastToken;
    const state = this.mayPart(tokens) ? this.state() : null;
    const from = state ? this.statementsFrom(tokens) : 0;
    const level = this.track(tokens, true);
    const place: Place = { level, ...this.nextLine(), prev: before };
    const { lines, stuck } = this.layout.line(tokens, place);

    if (state !== null && this.layout.isWide(tokens, level)) {
      const parts =
        partStatements(tokens, from) ??
        (stuck ? layOutBlock(tokens, before) : null);

      if (parts !== null) {
        this.restore(state);
        return this.takeAll(parts);
      }
    }

    const blanks = this.takeBlankLines();
    // no blank line after an opening bracket, or before a closing one
    const kept = isCloser(tokens[0]!) || isOpener(this.lastToken) ? 0 : blanks;
    const out = this.separator(kept) + lines.join(this.eol);

    this.emittedAny = true;
    this.lastRaw = false;
    this.lastToken = lastCode(tokens) ?? this.lastToken;

    return out;
  }

  /**
   * May the line have to be parted into statements, or a block in it laid out? Only when
   * it is long.
   */
  private mayPart(tokens: readonly FmtToken[]): boolean {
    const { printWidth, indent } = this.options;
    const deepest = this.currentIndent() + this.statement().depth + 3;

    return (
      printWidth > 0 &&
      sizeOf(tokens) + deepest * indent > printWidth &&
      tokens.some((t, i) => i < tokens.length - 1 && isPunct(t, "{", ";"))
    );
  }

  /** What `track` changes, to go back to if the line is written another way. */
  private state(): Tracked {
    const copy = (statement: Statement): Statement => ({
      ...statement,
      ifs: [...statement.ifs],
    });

    return {
      groups: this.groups.map((group) => ({
        ...group,
        statement: copy(group.statement),
      })),
      outermost: copy(this.outermost),
    };
  }

  private restore({ groups, outermost }: Tracked): void {
    this.groups = groups;
    this.outermost = outermost;
  }

  /** The blank lines waiting before the next line, at most `maxBlankLines`; resets them. */
  private takeBlankLines(): number {
    const blanks = Math.min(this.blankLines, this.options.maxBlankLines);

    this.blankLines = 0;

    return blanks;
  }

  /** What goes between the last line written and the next: its line break, and `blanks`. */
  private separator(blanks: number): string {
    if (!this.emittedAny) return "";

    const ended = this.lastRaw && this.rawEndedWithEol;

    return this.eol.repeat((ended ? 0 : 1) + blanks);
  }

  /**
   * Apply a line's brackets to the stack of open groups and return the line's indent: the
   * indent of the group its leading closers return to, or the current one - deeper under a
   * `case` label, as the body of a header without braces, and as a continuation line.
   */
  private track(tokens: readonly FmtToken[], continuation: boolean): number {
    let indent = this.currentIndent();
    let closed: Group | null = null;
    let index = 0;

    while (index < tokens.length && isCloser(tokens[index]!)) {
      const group = this.closeOne();

      if (closed === null && group !== null) indent = group.base;

      closed = group ?? closed;
      index++;
    }

    const top = this.groups[this.groups.length - 1];

    if (index > 0) {
      if (isWord(tokens[index] ?? null, "else"))
        this.startStatement(tokens.slice(index), false);
    } else if (top?.match && isCaseLabel(tokens)) {
      top.inCase = true;
      Object.assign(top.statement, newStatement());
    } else {
      if (top?.match && top.inCase) indent++;

      const continues =
        continuation &&
        !this.statement().afterHeader &&
        this.isContinuation(tokens[0]!);

      indent += this.startStatement(tokens, continues);

      if (continues && !(top?.grouping && this.isOperand(tokens[0]!))) indent++;
    }

    // the openers left on the line form one new group
    const unclosed = unclosedOpeners(tokens.slice(index)).map((i) => i + index);
    let pending = 0;

    for (const token of tokens.slice(index)) {
      if (isOpener(token)) pending++;
      else if (isCloser(token)) {
        if (pending > 0) pending--;
        else closed = this.closeOne() ?? closed;
      }
    }

    if (unclosed.length > 0) {
      const innermost = unclosed[unclosed.length - 1]!;

      this.groups.push({
        open: unclosed.length,
        opened: unclosed.length,
        brace: isPunct(tokens[innermost]!, "{"),
        base: indent,
        match: opensMatch(tokens),
        inCase: false,
        header: opensHeader(tokens, unclosed[0]!),
        grouping:
          innermost === tokens.length - 1 &&
          isPunct(tokens[innermost]!, "(") &&
          opensGrouping(tokens[innermost - 1] ?? this.lastToken),
        statement: newStatement(),
      });
    }

    // a comment between a header and its body changes nothing
    if (lastCode(tokens) !== null)
      this.statement().afterHeader = endsWithHeader(tokens, closed);

    return indent;
  }

  /** The statement being written inside the innermost open group. */
  private statement(): Statement {
    return this.groups[this.groups.length - 1]?.statement ?? this.outermost;
  }

  /**
   * A line at the depth of the current statement: go on to the statement it starts, unless
   * it `continues` that one. Returns how many levels the line is indented as a body.
   */
  private startStatement(
    tokens: readonly FmtToken[],
    continues: boolean,
  ): number {
    const statement = this.statement();
    const [first = null, second = null] = tokens;
    const isElse = isWord(first, "else");

    if (lastCode(tokens) === null)
      return statement.afterHeader ? statement.depth + 1 : 0;

    if (statement.afterHeader) {
      // a `{` on its own line belongs to the header, not to its body
      if (!isPunct(first, "{")) statement.depth++;
    } else if (isElse) {
      statement.depth = statement.ifs.pop() ?? statement.depth;
    } else if (!continues) {
      statement.depth = 0;
      statement.ifs = [];
    }

    if (isWord(first, "if") || (isElse && isWord(second, "if")))
      statement.ifs.push(statement.depth);

    return statement.depth;
  }

  /** Where a line that continues the one just tracked would be indented. */
  private nextLine(): Pick<Place, "continued" | "operand"> {
    const top = this.groups[this.groups.length - 1];
    const level =
      this.currentIndent() +
      (top?.match && top.inCase ? 1 : 0) +
      this.statement().depth;

    return { continued: level + 1, operand: top?.grouping ? level : level + 1 };
  }

  /** The indent of a line inside the innermost open group. */
  private currentIndent(): number {
    const top = this.groups[this.groups.length - 1];

    return top ? top.base + 1 : 0;
  }

  /** Close one bracket; returns the group it belonged to, or `null` if none was open. */
  private closeOne(): Group | null {
    const top = this.groups[this.groups.length - 1];

    if (!top) return null;

    top.open--;

    if (top.open === 0) this.groups.pop();

    return top;
  }

  /** Is the line starting with `first` joined to the one before by `&&`, `||` or `??`? */
  private isOperand(first: FmtToken): boolean {
    return (
      isPunctIn(first, LogicalOperators) ||
      isPunctIn(this.lastToken, LogicalOperators)
    );
  }

  /** Does a line starting with `first` continue the expression of the line before? */
  private isContinuation(first: FmtToken): boolean {
    const last = this.lastToken;

    if (isPunctIn(last, ContinuedByNext)) return true;

    if (isPunctIn(first, Continues)) {
      // after a separator or an opening bracket a new item starts: nothing continues
      if (isPunct(last, ",", ";") || isOpener(last)) return false;

      // `-` and `+` are signs unless the line above ended with a value
      if (first.text === "-" || first.text === "+")
        return last !== null && !startsOperand(last) && !isPunct(last, "}");

      return true;
    }

    return false;
  }
}

export { LineFormatter };
