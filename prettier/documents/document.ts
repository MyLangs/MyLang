/**
 * Formatting a file that is not a MyLang source: Markdown (its ```ml blocks, and with
 * `external` the rest of it by Prettier) and everything else Prettier knows. These are read
 * whole, because Prettier reads them whole; MyLang sources never are (`stream.ts`).
 */

import { formatExternal } from "./external";
import {
  formatMarkdownBlocks,
  hasMarkdownPragma,
  lengthenNestedFences,
  type BlockProblem,
} from "./markdown";
import { type FileOptions } from "../config/options";
import { MarkdownPragma } from "../config/constants";

/** `text`, the contents of `file`, formatted as `kind`. */
async function formatDocument(
  text: string,
  file: string,
  kind: "markdown" | "external",
  options: FileOptions,
  onProblem?: (problem: BlockProblem) => void,
): Promise<string> {
  if (kind === "external") return formatExternal(text, file, options);

  if (options.requirePragma && !hasMarkdownPragma(text)) return text;

  let out = text;

  // Prettier may move the lines: say now, by the file's own lines, which blocks stay
  if (options.markdown) formatMarkdownBlocks(text, options, onProblem);

  // Prettier leaves code blocks in a language it does not know exactly as they are; it
  // reads a block nested in a fence as long as its own as two, so the outer one grows
  if (options.external) {
    out = await formatExternal(lengthenNestedFences(out), file, options);
  } else if (options.insertPragma && !hasMarkdownPragma(out)) {
    const eol = options.endOfLine === "crlf" ? "\r\n" : "\n";

    out = MarkdownPragma + eol + eol + out;
  }

  return options.markdown ? formatMarkdownBlocks(out, options) : out;
}

export { formatDocument };
