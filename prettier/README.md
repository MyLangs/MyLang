# `mylang prettier` — the MyLang formatter

```bash
mylang prettier --write          # format the project: .ml files, and the rest through Prettier
mylang prettier --check          # exit 1 if anything is not formatted (for CI)
```

One style for every MyLang file, so a review is about what the code does and never about
where the spaces go. It is opinionated in the way [Prettier](https://prettier.io) is: there
are few options, and the ones there are change taste, not structure.

It formats more than MyLang. The ` ```ml ` code blocks of Markdown files are formatted
like `.ml` files, and every other file Prettier knows — JavaScript, TypeScript, JSON, CSS,
YAML, Markdown itself — is handed to Prettier, with the settings of the same `mylang.json`.
One command and one place for a project's whole style.

Three promises hold for every MyLang source it formats:

1. **It never changes what a program means.** It moves only the space and the line breaks
   _between_ tokens. No token is added, removed, reordered or rewritten — a string's quote
   may change, its value may not — and the one line break the language cares about (a `(`
   at the start of a line is a new statement, not a call) is never added or removed.
   `--verify` re-lexes every result with the language's own lexer and fails if a single
   token differs.
2. **It never holds a file whole.** `.ml` files are read, tokenized, formatted and written
   as streams (one under 64 KB in a single piece). What is in memory at once is one line of tokens, one unfinished token and,
   while a bracket group is being joined, that group's lines (16 KB at most), so a file of
   any size formats in a few megabytes.
3. **It never leaves a file half-written.** `--write` writes the result into a temporary
   file beside the original and renames it over the original only if something changed.
   A file that cannot be formatted is left exactly as it was.

Markdown and the files Prettier formats are read whole, because Prettier reads them whole.

---

## Contents

|                                               |                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------- |
| [Using it](#using-it)                         | the command, its modes, what it prints, its exit codes               |
| [Settings](#settings)                         | the `"prettier"` section of `mylang.json`, every option, `overrides` |
| [Which files](#which-files)                   | directories, globs, `include`, `ignore`, and what each file is       |
| [Other files](#other-files)                   | Markdown code blocks, and everything Prettier formats                |
| [Ignore directives](#ignore-directives)       | preserve files and lines, and show skip diagnostics                  |
| [Pragmas](#pragmas)                           | `// @format`: format only the files that ask for it                  |
| [What it does to code](#what-it-does-to-code) | every rule, with before and after                                    |
| [What it refuses](#what-it-refuses)           | syntax errors, bad options                                           |
| [In a project](#in-a-project)                 | `mylang init`, scripts, CI, an editor                                |
| [How it works](#how-it-works)                 | the streaming design, and why it moves only whitespace               |

---

## Using it

```bash
mylang prettier [paths...] [options]
mylang fmt [paths...] [options]          # the same command
```

`paths` are files, directories or globs; without any, the current directory.

### Modes

| Mode                   | What it does                                                                                | Exit code |
| ---------------------- | ------------------------------------------------------------------------------------------- | --------- |
| _(none)_               | prints each file formatted to standard output                                               | 0         |
| `-w, --write`          | rewrites the files that are not formatted; prints `<file> formatted` for each, then a count | 0         |
| `-c, --check`          | changes nothing; prints `[warn] <file>` for each file that is not formatted                 | 1 if any  |
| `-l, --list-different` | changes nothing; prints only the names of those files                                       | 1 if any  |
| `--stdin`              | formats standard input (MyLang) to standard output                                          | 0         |
| `--stdin-filepath <f>` | the same, formatting the input as the file `<f>` would be: its kind, its overrides          | 0         |

The three file modes cannot be combined. Any mode may add `--verify`.

```bash
$ mylang prettier --check
[warn] src/server.ml
[warn] test/server.test.ml
[warn] 2 files are not formatted; run mylang prettier --write

$ mylang prettier --write
src/server.ml formatted
test/server.test.ml formatted
2 of 14 files formatted

$ mylang prettier --check
All matched files use MyLang style!
```

### Grouped output

With `--output grouped` (or `"output": "grouped"` in `mylang.json`) the files are gathered
by their kind and printed at the end, each kind with its own count:

```bash
$ mylang prettier --check --output grouped
[warn] JSON: 1 of 3 files not formatted
[warn]   package.json
Markdown: 0 of 2 files not formatted
[warn] MyLang: 2 of 14 files not formatted
[warn]   src/server.ml
[warn]   test/server.test.ml
[warn] 3 files are not formatted; run mylang prettier --write
```

The kinds are MyLang, Markdown, JavaScript, TypeScript, JSON, CSS, HTML, Vue, YAML, GraphQL,
Handlebars, and otherwise the extension. `--list-different` stays a plain list of names
(ordered by kind), so its output can still be piped. Errors are printed as they happen.

### Exit codes

| Code | Meaning                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------- |
| `0`  | everything is formatted (or has just been formatted)                                                                       |
| `1`  | `--check` or `--list-different` found files that are not formatted                                                         |
| `2`  | something could not be formatted at all: a syntax error, a bad option, a missing path, an unknown flag, no files to format |

### `--verify`

```bash
mylang prettier --write --verify
```

Before anything is written, each `.ml` file and its formatted version are lexed with the
interpreter's own lexer, and the two token lists must be identical — same kinds, same
values, same order — and every `(` after something it could call must be on that thing's
line exactly when it was before. If they ever differ the file is reported (exit 2) and left
alone. The ` ```ml ` blocks of Markdown are always checked this way; a block that
fails is kept as written.

This cannot fail on correct input — the formatter is built so it cannot — but it is how you
prove that on your own code instead of taking it on trust. It reads each file whole,
because the language's lexer does; without `--verify` nothing is.

### Colour

Output is coloured when the terminal supports it. `--no-colors` (or `--no-color`, or
`NO_COLOR=1`) turns that off, as it does for every `mylang` command.

---

## Settings

Settings come from four places, each overriding the one before:

1. the defaults
2. the `"prettier"` section of `mylang.json` — found by looking in the current directory and
   then upwards, the way `mylang` finds its project everywhere else
3. the entries of `"overrides"` whose `files` match the file, in order
4. flags on the command line

```json
{
  "name": "my-project",
  "prettier": {
    "indent": 2,
    "useTabs": false,
    "printWidth": 100,
    "quote": "double",
    "bracketSpacing": true,
    "maxBlankLines": 1,
    "endOfLine": "lf",
    "finalNewline": true,
    "wrap": "auto",
    "requirePragma": false,
    "insertPragma": false,
    "external": true,
    "markdown": true,
    "include": ["**/*.ml"],
    "ignore": [
      "node_modules/**",
      "mylang_modules/**",
      ".module/**",
      ".mylang/**",
      "dist/**",
      ".git/**",
      "package-lock.json",
      "mylang.lock"
    ],
    "overrides": [],
    "output": "list"
  }
}
```

### Every option

| Option           | Flag                    | Default       | Values                           | What it does                                                                                         |
| ---------------- | ----------------------- | ------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `indent`         | `--indent <n>`          | `2`           | 1–16                             | spaces per level of indentation                                                                      |
| `useTabs`        | `--use-tabs`            | `false`       | `true` / `false`                 | indent with tabs instead                                                                             |
| `printWidth`     | `--print-width <n>`     | `100`         | 0–1000                           | longer lines are [broken](#long-lines); `0` never breaks or joins                                    |
| `quote`          | `--quote <style>`       | `"double"`    | `double` / `single` / `preserve` | the quote plain strings use                                                                          |
| `bracketSpacing` | `--no-bracket-spacing`  | `true`        | `true` / `false`                 | `{ a: 1 }` rather than `{a: 1}`                                                                      |
| `maxBlankLines`  | `--max-blank-lines <n>` | `1`           | 0–10                             | longest run of empty lines kept                                                                      |
| `endOfLine`      | `--end-of-line <style>` | `"lf"`        | `lf` / `crlf`                    | the line ending written                                                                              |
| `finalNewline`   | `--no-final-newline`    | `true`        | `true` / `false`                 | end a file with exactly one line break                                                               |
| `wrap`           | `--wrap <style>`        | `"auto"`      | `auto` / `preserve`              | `auto` joins and breaks [bracket groups](#bracket-groups); `preserve` keeps the author's line breaks |
| `requirePragma`  | `--require-pragma`      | `false`       | `true` / `false`                 | format only files with a [pragma](#pragmas)                                                          |
| `insertPragma`   | `--insert-pragma`       | `false`       | `true` / `false`                 | add the pragma to every file formatted                                                               |
| `external`       | `--no-external`         | `true`        | `true` / `false` / an object     | hand [other files](#other-files) to Prettier; an object is extra Prettier options                    |
| `markdown`       | `--no-markdown`         | `true`        | `true` / `false`                 | format the ` ```ml ` blocks of Markdown files                                                        |
| `include`        | —                       | `["**/*.ml"]` | globs                            | which files are MyLang, whatever their extension                                                     |
| `ignore`         | —                       | see above     | globs                            | files and directories never touched                                                                  |
| `gitignore`      | `--no-gitignore`        | `true`        | `true` / `false`                 | leave out what `.gitignore` files list                                                               |
| `cache`          | `--cache`, `--no-cache` | `false`       | `true` / `false`                 | pass over files [found formatted before](#speed)                                                     |
| `overrides`      | —                       | `[]`          | see below                        | options for some files only                                                                          |
| `output`         | `--output <style>`      | `"list"`      | `list` / `grouped`               | one line per file, or [grouped by kind](#grouped-output)                                             |

Globs are relative to the directory of `mylang.json`.

### Overrides

Some files want other settings — tests with longer lines, an old directory with four-space
indents. Each entry of `"overrides"` names its files and the options that change for them:

```json
{
  "prettier": {
    "indent": 2,
    "overrides": [
      { "files": "legacy/**", "options": { "indent": 4 } },
      { "files": ["*.test.ml", "test/**"], "options": { "printWidth": 120 } },
      {
        "files": "*.json",
        "excludeFiles": "package.json",
        "options": { "indent": 4 }
      }
    ]
  }
}
```

`files` and `excludeFiles` are a glob or a list of globs; a glob without a `/` matches the
file's name in any directory. Every entry that matches applies, in order, so a later one
wins. `options` takes any option of the table except `include`, `ignore`, `overrides` and
`output`. Flags on the command line still beat every override.

### Choosing the settings file

| Flag              | Effect                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `--config <file>` | read settings from this file. If it has a `"prettier"` key, that section is used; otherwise the whole file is the settings |
| `--no-config`     | ignore every file and use the defaults (plus any flags)                                                                    |

```bash
mylang prettier --config style.json --check
mylang prettier --no-config --indent 4 legacy/
```

### Mistakes are errors

A setting the formatter does not know, or a value it cannot use, stops the run with exit
code 2 instead of being ignored — a misspelt option that silently does nothing is the worst
kind of setting:

```
[error] unknown prettier option 'indnet' in /work/app/mylang.json; did you mean 'indent'?
[error] prettier option 'quote' must be one of double, single, preserve, got "curly"
[error] prettier option 'overrides[0]' must be an object with "files" and "options"
```

---

## Which files

```bash
mylang prettier --check                  # the project
mylang prettier --check src test         # two directories
mylang prettier --write "src/**/*.ml"    # a glob (quote it, so the shell does not expand it)
mylang prettier tools/build.ml           # one file, printed formatted
```

- A **directory** is walked recursively; it skips everything `ignore` matches, including
  whole directories, which are not entered. Installed modules (`node_modules`,
  `mylang_modules`, `.module`) are skipped at any depth, and so is everything the
  `.gitignore` files list, each for its own directory — unless `--no-gitignore` (or
  `"gitignore": false`) says not to ask them.
- A **file** named outright is formatted even when `.gitignore` lists it, but not when
  `ignore` does. A **glob** is matched against paths relative to the current directory.
- A file of a **kind it does not know** — a picture, a `LICENSE.txt` — is never touched,
  however it was named: it is reported as `[skip]`. To format files with another extension
  as MyLang, list them in `include`. A `.ml` file that is not UTF-8 is an error.
- A file named twice (directly and through a directory, say) is formatted once.
- All of them are found before the first is formatted, so a misspelt path stops the run
  before anything is written.

What each file found is:

| File                                                     | Formatted by                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------------- |
| `.ml`, or matched by `include`                           | MyLang's formatter                                                |
| `.md`, `.markdown`                                       | Prettier (with `external`), then its ` ```ml ` blocks by MyLang's |
| anything Prettier knows (`.js`, `.ts`, `.json`, `.css`…) | Prettier, with `external`                                         |
| anything else                                            | nothing: never touched                                            |

The default `ignore` leaves alone what is not yours: installed modules (`node_modules`,
`mylang_modules`, `.module`), the interpreter's cache (`.mylang`), build output (`dist`),
`.git`, and the generated lock files.

### Speed

Nearly all the time of a run is Prettier's own: parsing and printing TypeScript, Markdown
and the like. When there are enough such files, they are formatted in up to four threads,
and reported in the same order as by one. `--jobs <n>` sets the most threads to use: `1`
for none, more where memory is plentiful (each thread loads Prettier for itself).
`--no-external` leaves those files out altogether.

`--cache` (or `"cache": true`) makes every run but the first a matter of a moment: files
found formatted are remembered, and passed over until they change.

```bash
mylang prettier --check --cache
```

A file is looked at again when its text, its options, this formatter or the version of
Prettier is another, so the answer is the same as without the cache. One that was
rewritten, or has something to report, is not remembered until a run finds nothing to do
or say about it. With `--verify` every file is gone through. The cache is
`.mylang/cache/prettier.json`, kept out of Git; `mylang cache clear` deletes it.

---

## Other files

### Markdown

Every fenced code block whose language is `ml`, `mylang` or `mylang2` is formatted like a
`.ml` file, at the block's own indentation (inside a list item, say). The rest of the
document is left to Prettier — or, with `"external": false`, left exactly as it is:

````markdown
```ml
var  x=f( 1,2 );
```
````

````markdown
```ml
var x = f(1, 2);
```
````

A block fenced as `markdown` (or `md`) is a document of its own: its `ml` blocks are
formatted too, at any depth. Inside it, fences pair up — a bare fence closes the innermost
block opened in it before it closes the Markdown block — so an example written with three
backticks inside three backticks works as well:

<!-- prettier-ignore -->
`````markdown
```markdown
```ml
var  x=f( 1,2 );
```
```
`````

`````markdown
````markdown
```ml
var x = f(1, 2);
```
````
`````

That is the result with Prettier, which would read three backticks inside three backticks
as two blocks: the outer fence first grows one longer than any fence inside it. With
`"external": false` the fences stay as they are written.

A block is kept as written when it does not lex (an example of an error, say — reported
as `[skip] guide.md:12: code block kept as written: …`), and when the line before its
fence is `<!-- @mylang/prettier-ignore -->` (or Prettier's own `<!-- prettier-ignore -->`).

### Through Prettier

Files that are not MyLang are formatted by [Prettier](https://prettier.io), which comes with
`mylang`. Its settings come from the same `"prettier"` section, translated:

| MyLang option                   | Prettier option                                      |
| ------------------------------- | ---------------------------------------------------- |
| `indent`                        | `tabWidth`                                           |
| `useTabs`, `bracketSpacing`     | the same                                             |
| `printWidth`                    | the same (`0` is a very wide line)                   |
| `quote`                         | `singleQuote` (`preserve` leaves Prettier's default) |
| `endOfLine`                     | the same                                             |
| `requirePragma`, `insertPragma` | the same                                             |

Any other Prettier option goes into `external`, which then is an object:

```json
{ "prettier": { "external": { "semi": false, "trailingComma": "all" } } }
```

`.prettierrc` files are not read: the project's style lives in `mylang.json`. Prettier is
loaded only when the first such file comes along. `"external": false` (or `--no-external`)
makes `mylang prettier` a MyLang-only formatter again.

---

## Ignore directives

Comments can opt a file, one physical line, or a range of lines out of formatting.
The directive must be a **standalone `//` comment** (optional indentation and spaces
before the marker are accepted).

### Whole file

Put `// @mylang/prettier-ignore` on the first nonblank line of a file:

```ml
    // @mylang/prettier-ignore
func    legacy( ) { return  1 ; }
```

The entire file stays **byte-for-byte unchanged**, including leading blank lines, a
possible UTF-8 BOM, and its original line endings. The marker must precede any
actual code; after code it has no special effect.

### One physical line

```ml
func example() {
  // @mylang/prettier-ignore-next-line
  var    x=  [1, 2 ,3];
  var    y= 4;
}
```

The **immediately following physical line** is preserved exactly, including its
indentation and trailing whitespace. Other lines are formatted normally.

### A block of lines

```ml
func example() {
  // @mylang/prettier-ignore-start
  var   x=  1;
  var     y=2;
  // @mylang/prettier-ignore-end
  var   z=3;
}
```

Everything from the start marker through the end marker is kept as-is. An
unclosed `ignore-start` protects the rest of the file. Directives in string
literals and block comments do not count.

### Diagnostic messages

When formatting files or a directory, ignored regions are reported on **stderr**,
so `--list-different` still prints _only_ unformatted filenames on stdout:

```text
[skip] src/legacy.ml: file ignored
[skip] src/main.ml:12: line ignored
[skip] src/tools.ml:8-15: block ignored
```

This applies to `--write`, `--check`, and `--list-different`. Ignored code is not
rewritten and does not cause `--check` to fail. Files ignored by `mylang.json`
patterns are not opened and have no directive diagnostics.

---

## Pragmas

A project that moves to the formatter a file at a time marks the files that are ready:

```ml
// @format
var x = 1;
```

With `requirePragma` (`--require-pragma`), only files that carry the pragma are formatted;
the others are kept byte for byte and pass `--check`. The pragma is `@format` or
`@prettier` in a comment of the file's header — the comments and blank lines before its
first line of code, `//` lines or a `/** … */` block:

```ml
/**
 * The billing module.
 * @format
 */
var rate = 1;
```

With `insertPragma` (`--insert-pragma`), every file formatted that has no pragma gets
`// @format` and a blank line on top; an empty file stays empty. In Markdown the pragma is
`<!-- @format -->`, and for the files Prettier formats it is Prettier's own.

---

## What it does to code

The examples use the default settings.

### Indentation follows the brackets

A line that leaves brackets open indents what follows by **one** level, however many
brackets it opened, and the line that closes them returns to where the opening line was:

```ml
describe("a group", func() {
test("one", func() {
assert.ok(true);
});
});
```

```ml
describe("a group", func() {
  test("one", func() {
    assert.ok(true);
  });
});
```

### `case` bodies are one level deeper

Inside a `match`, the statement under a `case` or `default` label sits one level deeper
than the label:

```ml
match (x) {
  case 1, 2:
    coreio.print("small");
  default: {
    coreio.print("other");
  }
}
```

### Continuation lines are one level deeper

A line that starts with `.`, `?`, `:` or a binary operator (`??` included), or follows a
line that ended with one (or with `=`, `??=` or another assignment), continues the
expression above it:

```ml
var total = first +
  second;

var label = ready
  ? "go"
  : "wait";

var name = given
  ?? "anonymous";
```

A line that starts with `-` or `+` after a `,` or an opening bracket is a new item with a
sign, not a continuation, so `f(a,\n-1)` is not indented twice.

### Bodies without braces

The body of an `if` or `else` without braces (the language lets no other go without them)
sits one level deeper than its header, and an `else` lines up with the `if` it belongs to:

```ml
if (ready)
  start();
else if (failed)
  cancel();
else
  retry();
```

### `} else`

`else`, `catch` and `finally` on the line after a `}` join it, be it alone there or at the
end of a block on one line (`if (a) { b(); }`), unless a comment or a
protected line is between them:

```ml
if (ready) {
  go();
}
else {
  pause();
}
```

```ml
if (ready) {
  go();
} else {
  pause();
}
```

### Spacing

| Before                        | After                     |
| ----------------------------- | ------------------------- |
| `var  x=1+2;`                 | `var x = 1 + 2;`          |
| `f( a ,b )`                   | `f(a, b)`                 |
| `if(x){y();}`                 | `if (x) { y(); }`         |
| `{a:1,b:[1,2]}`               | `{ a: 1, b: [1, 2] }`     |
| `x=cond?1:2`                  | `x = cond ? 1 : 2`        |
| `a ?. b`, `f ?. ( )`          | `a?.b`, `f?.()`           |
| `a?.[ k ]`                    | `a?.[k]`                  |
| `x??y`, `x??=y`               | `x ?? y`, `x ??= y`       |
| `return - x`                  | `return -x`               |
| `o.n ++`, `++ o.n`            | `o.n++`, `++o.n`          |
| `[ ... xs, ... ys ]`          | `[...xs, ...ys]`          |
| `( f ) ( 1 )`                 | `(f)(1)`                  |
| `for(var [i,v] in xs)`        | `for (var [i, v] in xs)`  |
| `case 1,2:`                   | `case 1, 2:`              |
| `func [ symbol.dispose ] ( )` | `func [symbol.dispose]()` |
| `x;   // note`                | `x; // note`              |

Keywords take a space before `(`: `if (`, `for (`, `while (`, `match (`, `catch (`,
`return (`. A function name does not: `func add(`, `add(1)`, `func(`. `import (` and
`export (` keep whatever spacing they were written with, since both forms are used.

Two tokens are never pushed together if that would read back as something else: `- -x`
stays `- -x` rather than becoming `--x`, and `/ /` never becomes a comment.

### Blank lines

- none at the start of the file or at the end;
- none right after an opening bracket or right before a closing one;
- at most `maxBlankLines` in a row anywhere else.

### Quotes

With `"quote": "double"` (the default) a plain string is written with double quotes —
unless that would need more escapes than the quote it has:

| Before         | After                        |
| -------------- | ---------------------------- |
| `'plain'`      | `"plain"`                    |
| `'say "hi"'`   | `'say "hi"'` (fewer escapes) |
| `"say \"hi\""` | `'say "hi"'` (fewer escapes) |
| `'it\'s'`      | `"it's"`                     |

The string's value is identical in every case. `"""` text blocks and `$"..."` interpolated
strings are never touched — not their quotes and not a character inside them. `preserve`
leaves every quote as written.

### Bracket groups

With `"wrap": "auto"` (the default), a `(` or `[` that a line leaves open is joined with
the lines up to its `)` or `]`, and the group is laid out again: on one line when it fits
in `printWidth`,

```ml
var result = run(
  "build",
  ["--fast"]
);
```

```ml
var result = run("build", ["--fast"]);
```

broken at its commas, one item per line, when it does not, and always broken when its last
item ends with a comma — the trailing comma says "keep this a list":

```ml
var steps = ["fetch", "build", "test",];
```

```ml
var steps = [
  "fetch",
  "build",
  "test",
];
```

A group is left as the author wrote it when joining it would cross a comment, a
multi-line string, a protected line, a `{` laid out over lines (a function body or an
object), or a `(` at the start of a line right after something it could call — there the
line break is what makes it a new statement (`f\n(x)` is not `f(x)`):

```ml
test("one", func() {
  assert.ok(true);
});
```

An object whose `{` ends its line stays laid out over lines, the way its author wrote it;
one that is only half laid out (`{ a: 1,` with the rest below) is joined and done again. A
block — the body of a function, an `if`, a struct — is never joined
into one line; when it is [half laid out or too long](#blocks), it is laid out whole.
`"wrap": "preserve"` turns joining off: only lines over `printWidth` are broken.

### Long lines

A line longer than `printWidth` (a comment at its end does not count) is broken by the
first of these that applies, and each piece is laid out again if it still does not fit:

1. **before the `?` and the `:`** of a ternary;
2. **at its `||` and `??`**, or else its `&&`, the operator staying at the end of the line;
3. **before each call of a chain** of three calls or more;
4. **at its `+`**, staying at the end of the line;
5. **at the commas of its first bracket group** — `(…)`, `[…]` or an object `{…}` — one
   item per line, the closing bracket back at the line's own indentation. A condition in
   brackets is broken at its operators, as in 2;
6. **at the statements of its first block**, see below.

```ml
var total = items.filter(func(x) { return x.active; }).map(func(x) { return x.price; }).reduce(add, 0);
if (request.isAuthenticated && request.body.length > 0 && (user.isAdmin || user.id == owner)) { save(); }
var server = { name: "api", host: "127.0.0.1", port: 8080, retries: 3, onError: func(e) { log(e); } };
```

```ml
var total = items
  .filter(func(x) { return x.active; })
  .map(func(x) { return x.price; })
  .reduce(add, 0);
if (
  request.isAuthenticated &&
  request.body.length > 0 &&
  (user.isAdmin || user.id == owner)
) { save(); }
var server = {
  name: "api",
  host: "127.0.0.1",
  port: 8080,
  retries: 3,
  onError: func(e) { log(e); }
};
```

No comma is added. What has none of these — a long string — is left long.

### Blocks

A block that fits on its line stays there: `func double(x) { return x * 2; }`. It is laid
out, a line for each statement, in two cases: when its line is too long and nothing above
is enough, and when it is only half laid out — something follows its `{`, or comes before
its `}`, with the rest on other lines.

```ml
func User(name, age) { this.name = name;
  this.age = age; }
var worker = spawn func() { while (true) { var job = queue.receive(); if (job == nil) { break; } run(job); } };
```

```ml
func User(name, age) {
  this.name = name;
  this.age = age;
}
var worker = spawn func() {
  while (true) { var job = queue.receive(); if (job == nil) { break; } run(job); }
};
```

Several statements on one line are parted the same way when the line is too long. Only a
`;`, the `}` of a block and a `case` are sure signs that a statement ends, so `a() b()`
stays on one line.

### Comments

A trailing comment keeps one space before it. A comment on a line of its own is indented
like code. The inside of a `/* ... */` comment is never changed.

### Line endings and the end of the file

`\r\n` and `\n` in the input are both understood; the output uses `endOfLine`. A byte-order
mark at the start is dropped. With `finalNewline` the file ends with exactly one line break.

---

## What it refuses

Input the language's lexer would refuse is refused here too, as `file:line:column:
message`, and the file is left untouched (exit code 2):

```
[error] src/app.ml:12:9: unterminated string
[error] src/app.ml:40:1: unterminated comment
[error] src/app.ml:3:11: unterminated """ string
[error] data.json:1:7: Unexpected token
```

In a run over many files, the others are still formatted.

---

## In a project

### `mylang init`

`mylang init` asks whether to add formatter settings; `mylang init -y` adds them. Either
way you get every option written out in `mylang.json`, and two scripts:

```json
"scripts": {
  "format": "mylang prettier --write",
  "format:check": "mylang prettier --check"
}
```

```bash
mylang run format
mylang run format:check
```

`mylang init --no-prettier` leaves both out. Re-running `init` on a project keeps the
`"prettier"` section it already has.

### CI

```bash
mylang prettier --check --no-colors --output grouped
```

Exit code 1 fails the build and the log lists every file that needs formatting.

### Editors and pipes

`--stdin` reads standard input and writes standard output as a stream, which is what an
editor's "format on save" needs. `--stdin-filepath src/app.ml` also says which file it is,
so its `overrides` apply and a `.md` or `.json` is formatted as what it is; the file need
not exist, and the input of one that is ignored comes back as it was:

```bash
mylang prettier --stdin < app.ml > app.formatted.ml
```

Settings still come from the `mylang.json` above the current directory.

---

## How it works

```
file ─▶ read stream ─▶ UTF-8 decoder ─▶ directives ─▶ tokenizer ─▶ line formatter ─▶ write stream ─▶ temp file ─▶ rename
         (chunks)       (no split         (one line,    (only the     (the current line,
                         characters)       the header)   unfinished    a group being
                                                         token held)   joined)
```

| File                           | Role                                                                                                                                                                                                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/tokenizer.ts`            | reads text a chunk at a time and returns finished tokens; a token cut by the end of a chunk waits for the next one. It recognises exactly what the interpreter's lexer does — the operator list is taken from the lexer itself — but keeps every token's original text |
| `core/spacing.ts`              | the space between two tokens on a line, and the quotes of strings                                                                                                                                                                                                      |
| `core/formatter.ts`            | takes tokens and writes a line as soon as it is final: indentation from a stack of open bracket groups, `case` bodies, continuation lines, blank lines, joining bracket groups and `} else`, breaking long lines                                                       |
| `core/layout.ts`               | breaks a line that is too long: operators, method chains, bracket groups                                                                                                                                                                                               |
| `core/blocks.ts`               | where a line with blocks or several statements is parted                                                                                                                                                                                                               |
| `core/directives.ts`           | reads the source line by line: ignore comments, the whole-file marker, the pragma                                                                                                                                                                                      |
| `core/stream.ts`               | the streams: `createFormatStream()` (a Node `Transform`), `formatFile()`, `checkFile()`, `formatText()`                                                                                                                                                                |
| `core/verify.ts`               | the proof behind `--verify`                                                                                                                                                                                                                                            |
| `documents/markdown.ts`        | the ` ```ml ` blocks of Markdown                                                                                                                                                                                                                                       |
| `documents/external.ts`        | Prettier, loaded on first use, and the translation of the options                                                                                                                                                                                                      |
| `documents/document.ts`        | a Markdown or Prettier file, start to end                                                                                                                                                                                                                              |
| `config/options.ts`            | defaults, `mylang.json`, `overrides`, validation                                                                                                                                                                                                                       |
| `config/constants.ts`          | every constant: operators, spacing rules, pragmas, categories, defaults                                                                                                                                                                                                |
| `cli/files.ts`                 | finding files, and what each one is                                                                                                                                                                                                                                    |
| `cli/gitignore.ts`             | the rules of `.gitignore` files                                                                                                                                                                                                                                        |
| `cli/report.ts`                | what is printed: one line per file, or grouped by kind                                                                                                                                                                                                                 |
| `cli/task.ts`                  | formatting one file, and what there is to say about it                                                                                                                                                                                                                 |
| `cli/pool.ts`, `cli/worker.ts` | formatting many files at once, in threads                                                                                                                                                                                                                              |
| `cli/cache.ts`                 | `--cache`: the files found formatted before                                                                                                                                                                                                                            |
| `cli/cli.ts`                   | `mylang prettier`: the modes, exit codes                                                                                                                                                                                                                               |
| `index.ts`                     | the API for code                                                                                                                                                                                                                                                       |

**Why only whitespace.** A formatter that rebuilds code from a syntax tree can reflow
anything, but it has to hold the whole tree — the whole file — and every rule it applies is
a chance to change what the program does. This one works on the token stream instead: every
decision is about the space or the line break between two tokens, so the program the
interpreter reads is the same program, and the file never has to fit in memory. Joining a
bracket group and breaking a long line only move breaks between tokens that were already
there.

**Why it settles.** Formatting what is formatted changes nothing. Every piece of a broken
line is indented exactly as it would be had it been a line of the source, and is broken
only as much as that line would be. Brackets broken at their commas join back into the
same line, which is too long again and breaks the same way; a group joined because it fits
joins again. What stops a group being joined — a comment, a `{` at the end of a line — is
taken into account before anything in front of it is broken. The lines a block is laid out
into are gone through one by one, exactly as they are the next time.

**How that is checked.** `npm run check:prettier` formats every `.ml` file and every code
example in the repository's documentation with the default settings, with a deliberately
unusual set (tabs, single quotes, a 40-column width, no blank lines, CRLF) and with
`"wrap": "preserve"`, and for each one checks that the result lexes to the same tokens,
that formatting it again changes nothing, that feeding it through the stream one byte at a
time gives the same result as all at once, and that the source reshaped first — every
group broken, or every group joined — still formats to the same tokens and settles.
`npm run check:prettier:suite` then formats a copy of the whole test suite and runs it —
every test still passes. The command line itself is tested from the language, in
`test/tools/prettier*.test.ml`, with fixtures in `test/fixtures/prettier/`.

**Using it from code.**

```js
const { createFormatStream, DefaultOptions } = require("mylang2/dist/prettier");

fs.createReadStream("app.ml")
  .pipe(createFormatStream({ ...DefaultOptions, indent: 4, wrap: "preserve" }))
  .pipe(process.stdout);
```

`formatText(text, options)`, `formatMarkdownBlocks(text, options)`,
`formatDocument(text, file, kind, options)`, `verifyEquivalent(before, after)`,
`loadConfig()` and `optionsFor(file, config, root)` are exported too.
