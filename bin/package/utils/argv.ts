/**
 * Command-line words, read before commander sees them.
 *
 * The sandbox flags `--allow-read [paths]`, `--deny-net [hosts]` ... have an *optional*
 * value, and commander gives an optional value to the next word whatever it is:
 * `mylang --allow-read app.ml` would read `app.ml` as the path list and find no file to
 * run. In MyLang a value is written with `=` (`--allow-read=./data`); a bare flag is a
 * switch and never takes the file or the command that follows it.
 */

const BareFlags = new Set(["--allow-all", "-A", "--frozen"]);

const ListFlag = /^--(allow|deny)-(read|write|net|env|process|sys|worker)$/;
const ValueFlag =
  /^--(max-memory|timeout|max-open-files|max-connections|max-tasks|max-workers|env)$/;
const NextWordFlag =
  /^--(max-memory|timeout|max-open-files|max-connections|max-tasks|max-workers|delay|filter|jobs)$/;

const OtherCommands = new Set([
  "link",
  "unlink",
  "exec",
  "prettier",
  "fmt",
  "init",
  "repl",
  "install",
  "i",
  "uninstall",
  "remove",
  "rm",
  "info",
  "cache",
  "version",
  "help",
]);

const isWord = (word: string) => !word.startsWith("-") || word === "-";

/**
 * Make the flags that stand before the file (or the script of `run`, or the target of
 * `test`) mean what they say:
 *
 *   --allow-read app.ml      ->  --allow-read= app.ml      (a bare switch)
 *   --env .env app.ml        ->  --env=.env app.ml         (one file; `--env a b` is for after the file)
 *
 * Everything from the file on, and everything after `--`, is returned as it came.
 * `argv` is a full `process.argv`; the result can be given to `program.parse`.
 */
function normalizeSandboxArgv(argv: string[]): string[] {
  const head = argv.slice(0, 2);
  const words = argv.slice(2);
  const out: string[] = [];

  let needed = 1;
  let seen = 0;

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;

    if (word === "--") return [...head, ...out, ...words.slice(i)];

    if (isWord(word)) {
      seen++;

      if (seen === 1 && OtherCommands.has(word)) {
        return [...head, ...out, ...words.slice(i)];
      }

      if (seen === 1 && (word === "run" || word === "test")) needed = 2;

      out.push(word);

      if (seen >= needed) return [...head, ...out, ...words.slice(i + 1)];
      continue;
    }

    const next = words[i + 1];
    const hasNext = next !== undefined && next !== "--" && isWord(next);

    if (word.includes("=") || BareFlags.has(word)) {
      out.push(word);
    } else if (ListFlag.test(word)) {
      out.push(`${word}=`);
    } else if (word === "--env" && hasNext) {
      out.push(`--env=${next}`);
      i++;
    } else if (NextWordFlag.test(word) && hasNext) {
      out.push(word, next);
      i++;
    } else {
      out.push(word);
    }
  }

  return [...head, ...out];
}

export { BareFlags, ListFlag, ValueFlag, isWord, normalizeSandboxArgv };
