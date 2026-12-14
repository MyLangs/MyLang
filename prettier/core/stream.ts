/**
 * Formatting MyLang as streams: a file is read, tokenized, formatted, written and compared
 * with the original in pieces. What is held at once is one line of tokens and one
 * unfinished token - never the file.
 */

import fs from "node:fs";
import path from "node:path";
import {
  Readable,
  Transform,
  Writable,
  type TransformCallback,
} from "node:stream";
import { pipeline } from "node:stream/promises";
import { TextDecoder } from "node:util";
import { SourceFormatter, type IgnoreReporter } from "./directives";
import { type FormatOptions } from "../config/options";
import { DefaultOptions, SmallFile } from "../config/constants";

/** A decoder that refuses bytes that are not UTF-8: replacing them would lose them. */
const strictDecoder = (): TextDecoder =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Run `decode`, with a clear error for bytes that are not UTF-8. */
function decoding(decode: () => string): string {
  try {
    return decode();
  } catch {
    throw new Error("not a UTF-8 text file: left as it is");
  }
}

/** `bytes`, a whole text, which must be UTF-8. */
const decodeText = (bytes: Buffer): string =>
  decoding(() => strictDecoder().decode(bytes));

/** The whole text of `file`, which must be UTF-8. */
const readText = async (file: string): Promise<string> =>
  decodeText(await fs.promises.readFile(file));

/** A Transform stream that formats MyLang source as it flows through. */
function createFormatStream(
  options: FormatOptions = DefaultOptions,
  onIgnore?: IgnoreReporter,
): Transform {
  const decoder = strictDecoder();
  const formatter = new SourceFormatter(options, onIgnore);

  return new Transform({
    // backpressure works in both directions: a slow writer slows the reader
    highWaterMark: 64 * 1024,

    transform(chunk: Buffer | string, _encoding, done) {
      passOn(done, () =>
        formatter.push(
          typeof chunk === "string"
            ? chunk
            : decoding(() => decoder.decode(chunk, { stream: true })),
        ),
      );
    },

    flush(done) {
      passOn(
        done,
        () =>
          formatter.push(decoding(() => decoder.decode())) + formatter.end(),
      );
    },
  });
}

/** Hand what `produce` returns to a Transform's callback, or the error it throws. */
function passOn(done: TransformCallback, produce: () => string): void {
  let out: string;

  try {
    out = produce();
  } catch (error) {
    done(error as Error);
    return;
  }

  done(null, out.length > 0 ? out : undefined);
}

/** Format a string held in memory. Uses exactly the same ignore rules as streams. */
function formatText(
  text: string,
  options: FormatOptions = DefaultOptions,
  onIgnore?: IgnoreReporter,
): string {
  const formatter = new SourceFormatter(options, onIgnore);
  return formatter.push(text) + formatter.end();
}

/**
 * Does `source`, piped through `steps`, produce exactly the bytes of `file`? Both sides are
 * compared piece by piece as they arrive; neither is ever held whole.
 */
async function sameAsFile(
  file: string,
  source: Readable,
  ...steps: Transform[]
): Promise<boolean> {
  const handle = await fs.promises.open(file, "r");
  let position = 0;
  let same = true;

  try {
    await pipeline([
      source,
      ...steps,
      new Writable({
        write(chunk: Buffer | string, _encoding, done) {
          if (!same) return done();

          const incoming =
            typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          const existing = Buffer.alloc(incoming.length);

          handle
            .read(existing, 0, incoming.length, position)
            .then(({ bytesRead }) => {
              if (bytesRead !== incoming.length || !existing.equals(incoming))
                same = false;

              position += incoming.length;
              done();
            }, done);
        },
      }),
    ]);

    // the original must also end where the other ended
    return same && (await handle.stat()).size === position;
  } finally {
    await handle.close();
  }
}

/** The text of `file` if it is small enough to be held whole, else `null`. */
async function readSmall(file: string): Promise<string | null> {
  const { size } = await fs.promises.stat(file);

  return size <= SmallFile ? readText(file) : null;
}

/** Is `file` exactly what formatting it would produce? */
async function checkFile(
  file: string,
  options: FormatOptions = DefaultOptions,
  onIgnore?: IgnoreReporter,
): Promise<boolean> {
  const small = await readSmall(file);

  if (small !== null) return formatText(small, options, onIgnore) === small;

  return sameAsFile(
    file,
    fs.createReadStream(file),
    createFormatStream(options, onIgnore),
  );
}

/**
 * Replace `file` with what `produce` writes to the temporary path it is given - only when
 * that differs. The new text goes to a temporary file next to the original and is renamed
 * over it, so a file that fails to format, or a run that is interrupted, never leaves a
 * half-written original behind. Returns whether the file changed.
 */
async function replaceIfChanged(
  file: string,
  produce: (temporary: string) => Promise<void>,
): Promise<boolean> {
  const temporary = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${Date.now()}.prettier-tmp`,
  );

  try {
    await produce(temporary);

    if (await sameAsFile(file, fs.createReadStream(temporary))) {
      await fs.promises.unlink(temporary);
      return false;
    }

    const { mode } = await fs.promises.stat(file);

    await fs.promises.chmod(temporary, mode);
    await fs.promises.rename(temporary, file);

    return true;
  } catch (error) {
    await fs.promises.unlink(temporary).catch(() => undefined);
    throw error;
  }
}

/** Format the MyLang file `file` in place, a large one as a stream. Returns whether it changed. */
async function formatFile(
  file: string,
  options: FormatOptions = DefaultOptions,
  onIgnore?: IgnoreReporter,
): Promise<boolean> {
  const small = await readSmall(file);

  if (small !== null) {
    const formatted = formatText(small, options, onIgnore);

    return (
      formatted !== small &&
      replaceIfChanged(file, (temporary) =>
        fs.promises.writeFile(temporary, formatted),
      )
    );
  }

  return replaceIfChanged(file, (temporary) =>
    pipeline(
      fs.createReadStream(file),
      createFormatStream(options, onIgnore),
      fs.createWriteStream(temporary),
    ),
  );
}

/** Copy `source` to standard output, waiting whenever standard output is full. */
async function toStdout(source: AsyncIterable<string | Buffer>): Promise<void> {
  for await (const chunk of source) {
    if (!process.stdout.write(chunk))
      await new Promise((resolve) => process.stdout.once("drain", resolve));
  }
}

export {
  createFormatStream,
  formatText,
  formatFile,
  checkFile,
  sameAsFile,
  replaceIfChanged,
  toStdout,
  readText,
  decodeText,
};
