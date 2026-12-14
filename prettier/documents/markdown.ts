/**
 * MyLang inside Markdown: the code blocks fenced as ```ml (or ```mylang, ```mylang2) are
 * formatted like `.ml` files, and a block fenced as ```markdown (or ```md) is a document of
 * its own, whose ```ml blocks are formatted in turn; everything else is left as it is (or,
 * with `external`, formatted by Prettier first - which leaves those blocks alone).
 *
 * Inside a Markdown block, fences pair up: a bare fence closes the innermost block opened
 * in it before it closes the Markdown block itself, so an example written with three
 * backticks inside three backticks still reads as the writer meant.
 *
 * A block is kept as written when it does not lex (an example of a syntax error, say),
 * when formatting it would not provably keep its tokens, or when the line before its
 * fence is `<!-- @mylang/prettier-ignore -->` or `<!-- prettier-ignore -->`.
 */

import { formatText } from "../core/stream";
import { verifyEquivalent } from "../core/verify";
import { type FormatOptions } from "../config/options";
import {
  MarkdownFence,
  MarkdownIgnore,
  MarkdownLanguages,
  MarkdownPragmaPattern,
  NestedMarkdownLanguages,
} from "../config/constants";

/** A block that was left as it was, and why. */
interface BlockProblem {
  /** The line of the opening fence, from 1. */
  line: number;
  message: string;
}

/** A fenced code block: the lines of its fences, and what its opening fence says. */
interface Block {
  /** The index of the line of the opening fence. */
  open: number;
  /** The index of the line of the closing fence. */
  close: number;
  /** The indentation of the opening fence. */
  indent: string;
  /** The fence itself: three or more backticks or tildes. */
  marker: string;
  /** The info string, lowercased: `ml`, `markdown`... */
  language: string;
}

/** Does the first non-blank line of `text` hold `<!-- @format -->`? */
function hasMarkdownPragma(text: string): boolean {
  const first = text.split(/\r?\n/).find((line) => line.trim() !== "");

  return first !== undefined && MarkdownPragmaPattern.test(first);
}

const withoutCR = (line: string): string => line.replace(/\r$/, "");

/** The marker of `line` if it is a fence of nothing but its marker, else `null`. */
function bareFence(line: string): string | null {
  const fence = MarkdownFence.exec(withoutCR(line));

  if (!fence || fence[3] !== "") return null;

  return withoutCR(line).trim() === fence[2] ? fence[2]! : null;
}

/** Does the fence `marker` close a block opened with `opener`? */
const closes = (marker: string | null, opener: string): boolean =>
  marker !== null && marker[0] === opener[0] && marker.length >= opener.length;

/** The closed code blocks of `lines`, in order; an unclosed one ends the search. */
function* blocks(lines: readonly string[]): Generator<Block> {
  for (let open = 0; open < lines.length; open++) {
    const fence = MarkdownFence.exec(withoutCR(lines[open]!));

    if (!fence) continue;

    const [, indent = "", marker = "", info = ""] = fence;
    const language = info.toLowerCase();
    const close = closingFence(lines, open, marker, isMarkdown(language));

    if (close === null) return;

    yield { open, close, indent, marker, language };
    open = close;
  }
}

/**
 * The index of the line that closes the block opened at `open` with `marker`, or `null`.
 * In a Markdown block (`nested`), a bare fence first closes the innermost block opened in it.
 */
function closingFence(
  lines: readonly string[],
  open: number,
  marker: string,
  nested: boolean,
): number | null {
  const inner: string[] = [];

  for (let i = open + 1; i < lines.length; i++) {
    const bare = bareFence(lines[i]!);

    if (inner.length > 0 && closes(bare, inner[inner.length - 1]!)) {
      inner.pop();
    } else if (closes(bare, marker)) {
      return i;
    } else if (nested && bare === null) {
      const fence = MarkdownFence.exec(withoutCR(lines[i]!));

      if (fence) inner.push(fence[2]!);
    }
  }

  return null;
}

const isMarkdown = (language: string): boolean =>
  NestedMarkdownLanguages.has(language);

/** The blocks of `lines` from the last, so that editing one leaves the earlier ones in place. */
const blocksFromLast = (lines: readonly string[]): Block[] =>
  [...blocks(lines)].reverse();

/**
 * `text` with each Markdown block that holds a fence as long as its own fenced by a longer
 * one - the blocks inside first - so that any other tool, Prettier included, reads it the
 * way it is read here.
 */
function lengthenNestedFences(text: string): string {
  return lengthenLines(text.split("\n")).join("\n");
}

function lengthenLines(lines: string[]): string[] {
  const out = [...lines];

  for (const { open, close, marker, language } of blocksFromLast(lines)) {
    if (!isMarkdown(language) || isIgnored(lines, open)) continue;

    const body = lengthenLines(lines.slice(open + 1, close));
    const longest = body
      .map((line) => MarkdownFence.exec(withoutCR(line))?.[2] ?? "")
      .filter((inner) => inner[0] === marker[0])
      .reduce((max, inner) => Math.max(max, inner.length), 0);
    const fence = marker[0]!.repeat(Math.max(marker.length, longest + 1));

    out.splice(
      open,
      close - open + 1,
      lines[open]!.replace(marker, fence),
      ...body,
      lines[close]!.replace(marker, fence),
    );
  }

  return out;
}

/** `text` with its MyLang code blocks formatted, in Markdown blocks too. */
function formatMarkdownBlocks(
  text: string,
  options: FormatOptions,
  onProblem?: (problem: BlockProblem) => void,
): string {
  // a block is a piece of a document: no pragma, and its last line break is the fence's
  const blockOptions: FormatOptions = {
    ...options,
    requirePragma: false,
    insertPragma: false,
    finalNewline: true,
  };

  return formatLines(text.split("\n"), blockOptions, 0, onProblem).join("\n");
}

/** `lines` with their blocks formatted; `offset` is the number of the line before them. */
function formatLines(
  lines: string[],
  options: FormatOptions,
  offset: number,
  onProblem?: (problem: BlockProblem) => void,
): string[] {
  const out = [...lines];

  for (const { open, close, indent, language } of blocksFromLast(lines)) {
    const body = lines.slice(open + 1, close);

    if (body.length === 0 || isIgnored(lines, open)) continue;

    const fenceLine = offset + open + 1;
    let format: ((source: string) => string | null) | null = null;

    if (MarkdownLanguages.has(language))
      format = (source) =>
        formatMyLang(source, options, (message) =>
          onProblem?.({ line: fenceLine, message }),
        );
    else if (isMarkdown(language))
      format = (source) =>
        formatLines(source.split("\n"), options, fenceLine, onProblem).join(
          "\n",
        );

    if (format)
      out.splice(open + 1, body.length, ...inBlock(body, indent, format));
  }

  return out;
}

/** Is the line before the fence at `open` (blank lines aside) an ignore comment? */
function isIgnored(lines: readonly string[], open: number): boolean {
  for (let i = open - 1; i >= 0; i--) {
    if (lines[i]!.trim() !== "") return MarkdownIgnore.test(lines[i]!);
  }

  return false;
}

/**
 * The lines of a block, passed through `format` as text without the block's indentation
 * and line ending, then given both back; `format` returns `null` to keep the lines.
 */
function inBlock(
  body: string[],
  indent: string,
  format: (source: string) => string | null,
): string[] {
  const crlf = body.some((line) => line.endsWith("\r"));
  const source = body
    .map(withoutCR)
    .map((line) =>
      line.startsWith(indent) ? line.slice(indent.length) : line.trimStart(),
    )
    .join("\n");
  const formatted = format(source);

  if (formatted === null) return body;

  return formatted
    .split("\n")
    .map((line) => (line === "" ? "" : indent + line) + (crlf ? "\r" : ""));
}

/** The source of one MyLang block, formatted; `null`, said why, when it must be kept. */
function formatMyLang(
  source: string,
  options: FormatOptions,
  onProblem: (message: string) => void,
): string | null {
  let formatted: string;

  try {
    formatted = formatText(source, { ...options, endOfLine: "lf" });
  } catch (error) {
    onProblem((error as Error).message);
    return null;
  }

  const problem = verifyEquivalent(source, formatted);

  if (problem) {
    onProblem(problem);
    return null;
  }

  // the file's last line break belongs to the closing fence
  return formatted.replace(/\n$/, "");
}

export {
  formatMarkdownBlocks,
  hasMarkdownPragma,
  lengthenNestedFences,
  type BlockProblem,
};
