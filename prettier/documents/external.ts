/**
 * Files that are not MyLang - JavaScript, TypeScript, JSON, Markdown, CSS, YAML and the rest
 * Prettier knows - are handed to [Prettier](https://prettier.io) itself, with settings
 * taken from the same `"prettier"` section of `mylang.json`: `indent`, `useTabs`,
 * `printWidth`, `quote`, `bracketSpacing`, `endOfLine`, the pragma options, and whatever
 * Prettier options `external` lists. `.prettierrc` files are not read: one project, one
 * place for its style.
 *
 * Prettier is loaded only when the first such file comes along, so a run over `.ml` files
 * alone never pays for it.
 */

import type * as Prettier from "prettier";
import { OptionError, type FileOptions } from "../config/options";

let loaded: typeof Prettier | null = null;

/** The Prettier package, loaded the first time it is needed. */
function prettier(): typeof Prettier {
  if (loaded) return loaded;

  try {
    loaded = require("prettier") as typeof Prettier;
  } catch {
    throw new OptionError(
      'Prettier is not installed: run npm install prettier, or set "external": false',
    );
  }

  return loaded;
}

/** The Prettier parser for `file`, or `null` when Prettier does not know the kind of file. */
async function externalParser(file: string): Promise<string | null> {
  const info = await prettier().getFileInfo(file);

  return info.ignored ? null : info.inferredParser;
}

/** The project's options as Prettier's. */
function prettierOptions(file: string, options: FileOptions): Prettier.Options {
  const extra = typeof options.external === "object" ? options.external : {};

  return {
    filepath: file,
    tabWidth: options.indent,
    useTabs: options.useTabs,
    // Prettier always breaks somewhere; "never" is as wide as a line can sensibly be
    printWidth: options.printWidth === 0 ? 10_000 : options.printWidth,
    ...(options.quote === "preserve"
      ? {}
      : { singleQuote: options.quote === "single" }),
    bracketSpacing: options.bracketSpacing,
    endOfLine: options.endOfLine,
    requirePragma: options.requirePragma,
    insertPragma: options.insertPragma,
    ...extra,
  };
}

/** `text`, the contents of `file`, formatted by Prettier. */
async function formatExternal(
  text: string,
  file: string,
  options: FileOptions,
): Promise<string> {
  return prettier().format(text, prettierOptions(file, options));
}

export { externalParser, formatExternal, prettierOptions };
