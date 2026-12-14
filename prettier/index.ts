/**
 * The MyLang formatter, for use from code.
 *
 *   createFormatStream(options)          a Transform: MyLang source in, formatted text out
 *   formatFile(path, options)            format one .ml file in place; only if it changed
 *   checkFile(path, options)             is this .ml file already formatted?
 *   formatText(text, options)            the same for a string in memory
 *   formatMarkdownBlocks(text, options)  the ```ml code blocks of a Markdown text
 *   formatDocument(text, file, kind, …)  Markdown or any file Prettier knows
 *   verifyEquivalent(before, after)      the proof `--verify` runs
 *
 * See README.md for how it works and what it promises.
 */

import {
  createFormatStream,
  formatText,
  formatFile,
  checkFile,
  replaceIfChanged,
} from "./core/stream";
import { formatMarkdownBlocks, hasMarkdownPragma } from "./documents/markdown";
import { formatDocument } from "./documents/document";
import { verifyEquivalent } from "./core/verify";
import { FormatSyntaxError } from "./core/tokenizer";
import {
  hasFileIgnore,
  type IgnoreReporter,
  type IgnoreEvent,
} from "./core/directives";
import {
  PragmaLine,
  DefaultOptions,
  DefaultFileOptions,
  DefaultProjectConfig,
} from "./config/constants";
import {
  loadConfig,
  optionsFor,
  type FormatOptions,
  type FileOptions,
  type ProjectConfig,
} from "./config/options";

export {
  createFormatStream,
  formatText,
  formatFile,
  checkFile,
  replaceIfChanged,
  formatMarkdownBlocks,
  hasMarkdownPragma,
  formatDocument,
  verifyEquivalent,
  FormatSyntaxError,
  hasFileIgnore,
  PragmaLine,
  DefaultOptions,
  DefaultFileOptions,
  DefaultProjectConfig,
  loadConfig,
  optionsFor,
  type IgnoreReporter,
  type IgnoreEvent,
  type FormatOptions,
  type FileOptions,
  type ProjectConfig,
};
