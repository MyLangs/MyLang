# Changelog

## Unreleased

`mylang prettier` is rewritten: it now formats bracket groups the way Prettier does, knows
every construct of the language, and formats a whole project — `.ml` files itself, Markdown
code blocks, and every other file through Prettier, all from one `mylang.json`.

### Highlights

| | |
| --- | --- |
| **Bracket groups** | A `(` or `[` left open is joined with its lines when it fits, broken at its commas when it does not; a trailing comma keeps a list one item per line. |
| **Every construct** | `case` bodies one level deeper, `} else` / `} catch` / `} finally`, `??` and `??=` continue a line; spread, `++x`, `?.()`, `?.[k]`, `(f)()`, for-in pairs, `case 1, 2:` covered by fixtures. |
| **Other files** | `.js`, `.ts`, `.json`, `.css`, `.yaml`… go through Prettier, with the settings of `mylang.json` (`"external"`). |
| **Long lines** | Objects, `&&` / `\|\|` conditions, ternaries, `+`, method chains and blocks break like Prettier breaks them. |
| **Markdown** | The ```` ```ml ```` blocks of `.md` files are formatted like `.ml` files. |
| **`overrides`** | Options for some files only, by glob. |
| **Pragmas** | `--require-pragma` formats only files with `// @format`; `--insert-pragma` adds it. |
| **Grouped output** | `--output grouped` prints the files by kind, each with its count. |
| **`file:line:column`** | Errors name their place the way editors link it. |
| **Loops after `catch`** | `continue` and `break` work after an error of a nested call has been caught. |
| **Sandbox** | No library hands out host objects, prototypes, interpreter source or engine errors. |
| **Operator precedence** | `10 - f(2) - 1` is `7`: operators after a call, a member or an index used to be grouped wrongly. |

### Formatting

- **Bracket groups (`"wrap": "auto"`, the default).** A line that leaves a `(` or `[` open
  is joined with the lines up to its closing bracket, and the group is laid out again — on
  one line when it fits in `printWidth`, one item per line when it does not. A group whose
  last item ends with a comma is always one item per line. A group stays as written when
  joining it would cross a comment, a multi-line string, a protected line or a `{` at the
  end of a line (a block, or an object laid out over lines). `"wrap": "preserve"` keeps the
  old behaviour.
- **A `(` at the start of a line is never joined** to a line that ends with something it
  could call: there the line break makes it a new statement. `--verify` now checks this too.
- **Long lines** are broken before the `?` and `:` of a ternary, at `||`, `??` or `&&`,
  before each call of a chain of three or more, at `+`, or at the commas of the first `(…)`, `[…]` or object; a condition inside `if (…)`
  gets a line for each operand. A comment at the end of a line does not count towards its
  width. An object only half laid out (`{ a: 1,` with the rest
  below) is joined and laid out again.
- **Blocks** (`{ statements }`) get a line for each statement when their line is too long
  and nothing else is enough, or when they are only half laid out (`func f() { a();` with
  the rest below). One that fits on its line stays there.
- **Bodies without braces** — of `if` and `else` — sit one level deeper than
  their header (they used to lose their indentation), and `else` lines up with its `if`.
- **`case` and `default`**: the statement under a label sits one level deeper.
- **`} else`, `} catch`, `} finally`** are joined onto one line, after a one-line block too.
- **`??` and `??=`** start and end continuation lines like the other operators.

### Files

- **Prettier for everything else.** With `"external": true` (the default) a directory also
  contributes every file Prettier knows, formatted by Prettier with `indent`, `useTabs`,
  `printWidth`, `quote`, `bracketSpacing`, `endOfLine` and the pragma options translated;
  `"external": { … }` adds any other Prettier option. `--no-external` turns it off.
  Prettier is now a dependency, loaded only when such a file comes along.
- **Markdown**: the blocks fenced as `ml`, `mylang` or `mylang2` are formatted (and always
  verified); a block that does not lex, or follows `<!-- @mylang/prettier-ignore -->`, is
  kept as written. A ```` ```markdown ```` block is formatted as a document in turn, at any
  depth: its fences pair up, and before Prettier runs, its fence grows longer than any fence
  inside it. `--no-markdown` turns it off.
- **`overrides`**: `[{ "files": "test/**", "excludeFiles": "…", "options": { … } }]`,
  applied in order; flags still win.
- **`requirePragma` / `insertPragma`** (`--require-pragma`, `--insert-pragma`): `@format` or
  `@prettier` in the comments at the top of a file; `<!-- @format -->` in Markdown.
- **`output: "grouped"`** (`--output grouped`) prints the files of `--write` and `--check`
  by kind — MyLang, Markdown, JSON… — with a count for each.
- **Files of an unknown kind are never touched.** One named outright or by a glob used to be
  formatted as MyLang: `--write "assets/*"` rewrote pictures and text files. It is now
  reported as `[skip]`; list other extensions in `include`. A `.ml` file that is not UTF-8
  is refused instead of losing its bytes.
- **`.gitignore`** files are respected (`--no-gitignore` or `"gitignore": false` turns that
  off), and installed modules are skipped at any depth.
- **`--cache`** (or `"cache": true`) remembers the files found formatted and passes over them
  until they, their options or the formatter change: a second run over a project takes
  under a second. Kept in `.mylang/cache`, which `mylang cache clear` deletes.
- **Faster**: files for Prettier are formatted in up to four threads (`--jobs <n>` sets the
  number), in the same order as before; the `.ml` formatter itself does less work per token,
  small files are read in one piece, and the command no longer loads the interpreter.
- **`--stdin-filepath <file>`** formats standard input as that file would be.
- A misspelt option is answered with the one meant; an unknown flag exits with 2, since 1
  means "not formatted".
- **`mylang init`, `install` and `uninstall`** write `mylang.json` the way the formatter
  would, so a new project passes its own `format:check`.
- **Errors** read `file:line:column: message`, for MyLang and for Prettier alike.
- The default `ignore` also skips `package-lock.json` and `mylang.lock`.

### Inside

- The formatter is split by concern into folders: `core/` (the `.ml` formatter itself),
  `documents/` (Markdown and Prettier), `config/` (options and constants) and `cli/`;
  `dist/prettier/index.js` stays the entry point for code — with shared helpers instead of
  repeated code (bracket tracking, operator lists, writing files, standard output).
- `npm run check:prettier` also checks `"wrap": "preserve"` and every source reshaped
  first (all groups broken, all joined); new fixtures `constructs`, `brackets` and
  `guide.md` in `test/fixtures/prettier/`, tests in `test/tools/prettier-features.test.ml`.

### Fixes

- **Operators after a call, a member, an index, an array or `typeof` keep their
  precedence.** `10 - f(2) - 1` is `7` (it was `9`), `2 * o.n + 1` with `n` of `2` is `5` (it
  was `6`), `1 < f(x) && ok` no longer throws, and `typeof f(1) + "!"` is `"int!"`.
  **Code that relied on the old grouping gives another result.**
- **`fs/stream`**: `on` and `once` return the stream, so `r.on(…).once(…)` works; they used
  to hand out an internal object of the interpreter.
- **`net/http`**: `ctx` no longer carries the Node.js request and response (`__req`,
  `__res`), so it can be walked, copied with `{ ...ctx }` and passed to `json.stringify`.
- **Tests**: `test/index.ml` now runs the files it had left out (`precedence`, `nullish`,
  `exports`, `types`, `install`, `bin`).
- **`continue` and `break` after a caught error.** A loop that caught an error thrown by a
  nested call refused them with "can only exist in iteration block": the interpreter still
  counted itself inside that call. `try`, `defer` and every function call now return to
  where they were.
- **A `defer` that fails after `return`, `break` or `continue`** is an error like any other:
  the `catch` around it used to be skipped silently.
- **No library shows the JavaScript underneath.** All of them were gone through:
  - `json.stringify`, `coreio.printJSON`, `ctx.json` and JSON request bodies write data only:
    functions and struct types are left out (they used to be written as the interpreter's
    own tree) and so are `private` members of a struct. `coreio.dir`, `dirxml` and `table`
    show a function by its name.
  - A key that names a prototype (`constructor`, `toString`, `__proto__`) is an ordinary key
    in `objects`, `json`, `net/url`, `net/http`, `validation`, `workers`, `types`, `crypto`
    and `compress`; `os.getenv("constructor")` is `nil`, not a host function.
  - A function in a text is `[Function: name]`, never source code. `forEach` of a collection
    and of `URLSearchParams` passes the collection itself, `print` shows what it holds now.
  - A missing or wrong argument is named, instead of `Cannot read properties of null` and
    the like. `nil` in place of an options object means no options.
- **`objects`**: `pick` and `omit` also take a list of keys; `create(o)` copies the members
  of `o`; `deepClone` keeps functions, structs and enums inside; `merge` survives a value
  that holds itself. A struct no longer gives away its `private` members.
- **`arrays`**: `with` counts a negative index from the end and refuses one out of range;
  `from` refuses what is not a list, a text, a collection or an object with a `length`;
  `join` and `toString` write objects the way `print` does.
- **An object, a list or a function is refused as a key**: `o[fn] = 1` used the source of `fn`.
- **`crypto.randomPassword(n, { exclude: "." })`** excludes the dot, not everything, and
  hashing an object is an error: every object used to have the same hash.
- **`syncbox.Chan(size, options)`** leaves the object of its options unchanged.

## 2.5.0

A release about safety, a few new things, and above all speed. It starts with numbers:
the operators stop borrowing the host's conversions, so a value of the wrong type is an
error that names both sides, and a number that can no longer be told exactly is an error
rather than a rounded or infinite surprise.

### Highlights

| | |
| --- | --- |
| **Strict operators** | No more silent conversions: `"3" * 2`, `nil + 1` and `[1] + 1` are a `TypeError`. |
| **`TypeError`** | A new error for a value of the wrong type, with a hint on how to convert it. |
| **Exact numbers** | An int past ±2^53, division by zero and an overflow are errors, not `Infinity` or lost digits. |
| **`core:types`** | `typeof` as a library, `is`/`check`, and conversions `int`, `float`, `bigint`, `string`, `bool`. |
| **bigint** | Never mixes with int on its own; `++`/`--` work on it; `10n == 10` is `true`. |
| **Errors with a line** | An uncaught error shows its type and `file:line:column`, and says what to do. |
| **`?.[key]`** | Read a member named by a value that may be missing; `key in o ? a : b` parses. |
| **Locks in `syncbox`** | `Mutex`, `Semaphore(n)` and `Once`, safe with `defer` and with cancellation. |
| **`wait` grows up** | `wait.timeout`, `wait.each`; `race` and `any` cancel the tasks that lost. |
| **Spread** | `[...a, 1]`, `{ ...o, x: 1 }` and `f(...args)`, strict about what it opens (experimental). |
| **Everyday syntax** | `++x`, `o.f?.()`, `for (var [i, v] in list)`, `case 1, 2:`, `(wait task).result`, `(f)()`. |

### Operators

- **Operands must agree.** Arithmetic (`- * / % **`) is between two numbers (int and
  float together) or two bigints. `+` also joins text with text, and puts a number, a
  bigint or a boolean into text (`"n=" + 5`); `nil`, a list or an object is refused, so
  `"[object Object]"` can no longer appear. `< > <= >=` compare numbers (a bigint with an
  int too) or two strings. Anything else is a `TypeError`:
  `Cannot use "*" on string and int: turn the text into a number first, with types.int(x) or types.float(x)`.
- **`==` and `!=`** still compare any two values, lists and objects by their contents; an
  int and a bigint of the same value are now equal.
- **Unary operators**: `-x` and `+x` take a number or a bigint, `~x` an int or a bigint;
  `!x` takes anything. `+"123"` no longer converts text: use `types.int("123")`.
- **Compound assignment** (`+=`, `<<=`…) follows exactly the rules of its operator, for a
  variable and for a member alike, and answers the new value (`x += 2` was the scope's
  table).
- **`++` and `--`** work on a bigint as well.
- **Bitwise operators** work on 32-bit ints: an operand outside -2147483648…4294967295,
  or a shift count outside 0…31, is an error rather than quietly cut to 32 bits. A bigint
  has no `>>>`.
- **`-0`** never appears: a result of zero is `0`.

### Numbers that stay exact

- **An int is a whole number up to ±9007199254740991** (2^53 - 1). An int result past
  that is an error that suggests a bigint; so is an int literal: `9007199254740993` asks
  for `9007199254740993n`, where it used to become `9007199254740992` without a word.
- **Division and remainder by zero** are an error for every number, as they already were
  for a bigint. A float that overflows, or a result that is not a number
  (`(-8) ** (1 / 3)`), is an error too. NaN and infinity are no longer made by any
  operator, and the language and its libraries do not hand them out as constants;
  `typeof` still answers `"nan"` and `"infinity"` for one that comes from the host.
- **`typeof`** answers `"int"` only for an exact whole number; `1e21` is a `"float"`.
- **A bigint** never meets an int or a float on its own: `10n + 1` is a `TypeError` that
  suggests `types.bigint(x)` or `types.int(x)`. A negative bigint exponent and a bigint
  too large for the host are errors in the language's words, not the host's
  (`undefined must be positive`).
- **`numbers/bigint`** refuses an int past the safe range, whose digits are already lost,
  and a float with a fraction, instead of turning either into a different bigint.

### `core:types`

- `types.of(value)` is `typeof` as a function; `types.is(value, "int", "string")` and
  `types.check(value, "number")` test a value, with the groups `number`, `integer` and
  `numeric`; `types.names()` lists every type.
- `types.int`, `types.float` and `types.bigint` convert on purpose: from text (`"0xFF"`,
  `"1_000"`, `"ff"` in base 16, a bigint of any length), from another number (a float is
  cut toward zero) and from a boolean. Text that is not entirely a number is refused.
  `types.tryInt`, `tryFloat` and `tryBigint` answer `nil` instead of throwing.
- `types.string(value)` writes a value as the language does (`nil`, `10`, `[ 1, 2 ]`), and
  `types.bool`, `types.isSafe`, `types.int32`, `types.uint32`, `types.MaxInt`,
  `types.MinInt`, `types.Epsilon` complete it.

### Errors that say where and what to do

- **An uncaught error names its type and its line** without `--verbose`:
  `TypeError: Cannot use "*" on string and float…` followed by `at price.ml:2:10`. It used
  to be the message alone. `--verbose` still prints the whole trace.
- **The numbers are in the message**: `The result of 6402373705728000 * 19 is outside the
  int range…`, `Division by zero: 1 / 0`, `The result of 9007199254740991++ …`.
- **Hints for the usual mistakes**: `"-" * 10` points to `strings.repeat`; a bitwise
  operand past 32 bits points to `types.int32`; `types.int("3.7")` says to read it with
  `types.float` first (`types.int("42.0")` is simply `42`).
- **A list index must be a whole number**: `list[2.5]` and `list[2.5] = x` say so, where
  the read used to answer "Index '2.5' does not exist" and the write did nothing at all.
- **A member that is not there** is refused the same way by `o.a += 1` and `o.a++` (the
  first used to complain about `nil`), and the message says how to read it (`?.`) or start
  it (`??=`). An error inside an assignment to a member is no longer wrapped in
  `Invalid assignment: BaseError: …`.

### Wrapping to 32 bits on purpose

- `types.int32(x)` and `types.uint32(x)` keep the low 32 bits of a number or a bigint, and
  `numbers.imul(a, b)` multiplies in 32 bits. They replace `x | 0` and `x >>> 0`, which the
  strict bitwise operators no longer do quietly: `h = types.int32(h * 31 + c)`.

### Optional access

- **`o?.[key]`** reads a member named by a value and answers `nil` when it is missing, so
  counting is `counts[c] = (counts?.[c] ?? 0) + 1`. It was a syntax error.
- **`key in o ? a : b`** parses; the `in` used to end the expression.

### Locks in `syncbox`

- **`syncbox.Mutex()`**: `lock()` parks while another task holds it, `unlock()` hands it to the
  task that has waited longest, `tryLock()` and `isLocked()` never wait. Locking it twice in
  one task is refused at once (`MUTEX_REENTRANT`) instead of waiting for ever.
- **`syncbox.Semaphore(n)`**: `acquire()`, `release()`, `tryAcquire()`, `available()` — at
  most `n` tasks through one piece of code.
- **`syncbox.Once()`**: `once.do(fn)` runs `fn` the first time; tasks that ask meanwhile wait
  for it and all get its result. A failure is not remembered: the next `do` tries again.
- **They survive cancellation**: a task cancelled while it waits leaves the queue, and one
  cancelled while it holds a lock gives it back through its `defer`. Misuse is a `SyncError`
  with a code (`MUTEX_NOT_LOCKED`, `SEMAPHORE_RELEASE`, `SEMAPHORE_SIZE`).

### `wait`

- **`wait.timeout(task, ms)`** gives the result of a task that finishes in time; a slower one is
  cancelled and `WAIT_TIMEOUT` is thrown. It replaces racing a task against a sleeping one,
  which left the slow task running.
- **`for (var done in wait.each(tasks))`** hands over each task as it finishes, fastest first,
  as `{ index, status, result, error }`; a failure is an item, not a throw.
- **`wait.race` and `wait.any` cancel the tasks that lost.** They used to run on to the end,
  and their work (and output) still happened after the answer was taken.
- **`wait.allSettled` keeps the whole error** in `error` (`name`, `code`), next to `reason`.
- **`wait.any` names every failure** when all fail (`Every task failed: a; b`, `WAIT_ALL_FAILED`)
  instead of `All promises were rejected`.
- **An empty list** is an error for `wait.race` and `wait.any` (`WAIT_EMPTY`) — `wait.race([])`
  used to end in a deadlock.
- **A value that is not a task** is named with its place: `wait.all takes tasks made by spawn,
  got int (index 1)`, and `wait 5` says `wait takes a task made by spawn, got int` instead of
  `Operator wait expected a Spawn instance`.
- The README has a new section on `wait` and one on how `spawn`, `wait` and `syncbox` work
  together: where tasks switch, when a lock is needed and when it is not.

### Spread (experimental)

- **`...value`** opens a list into a list (`[0, ...head, 3]`) or into the arguments of a
  call (`add(...[1, 2, 3])`, for functions, methods, structs and library functions alike),
  and an object or a struct instance into an object (`{ ...defaults, size: 14 }`, the
  later member wins; a struct gives its fields, not its methods). A text opens into its
  characters.
- **It is strict like the operators**: anything else is a `TypeError`
  (`Cannot spread int into a list`), and `nil` is refused with the way to allow it,
  `...(value ?? [])` or `...(value ?? {})`.
- The first spread of a file prints `SpreadExperimental` (`WARN005`).

### Syntax for every day

- **`++x` and `--x`** step first and answer the new value, on a variable, a member, an
  index or a bigint; `x++` still answers the old one.
- **`f?.()` and `o.f?.()`** call a function only when it is there and answer `nil`
  otherwise; `o?.f()` answers `nil` for a nil `o`. Both work as a statement of their own.
- **`for (var [i, v] in list)`** walks a list or a text with the index, and an object with
  the key; `for (var { name } in people)` takes a field of each item.
- **`as const` and `as readonly` on a loop variable**: `for (var x as const in list)`. The
  loop variable is made anew each turn, so it holds, and a closure made in the loop keeps
  its own turn's value (they all used to see the last one).
- **`as const` and `as readonly` on a destructuring**: `var [low, high] = [1, 10] as const`.
- **`case 1, 2:`** matches any of its values, enums included.
- **Members after parentheses**: `(wait task).result`, `(list)[0]`, `(o.inner).f()`. They
  were syntax errors, and `print((list)[0])` printed two values.
- **Calling a value**: `(f)()`, `(func() { return 7; })()`, `adder(1)(2)`, `o.make()()` and
  `make()?.()`. A method in parentheses keeps its object (`(o.get)()`), and a value that is
  not a function is a `TypeError` (`Expected a function to call, got int`). The `(` must be
  on the same line: a line that starts with `(` is a new statement.

### Fixes in `match` and calls

- **Stacked cases** (`case 1: case 2: { … }`) run their block; they quietly matched nothing.
- **`return` inside a case block** returns its value from the function; it answered `nil`.
- **Arguments need a comma**: `add(1 2)` is a syntax error; it used to pass two values.

### Parse errors in the program's words

- **Tokens are written as the program writes them**: `Expected ')' but found ','` instead
  of `Expected ParenthesisClose but found Comma`.
- **`const x = 1` and `let x = 1`** point to `var x = … as const` and `var x = …`.

### Text

- **Interpolation writes values as the language does**: `$"{nil}"` is `nil` rather than
  `null`, a list is `[ 1, 2 ]` rather than `1,2`, an object is shown as `print` shows it.

### Syntax

- **A leading zero** (`017`) is an error that suggests `17` or `0o17`; it used to be read
  as decimal seventeen while looking like octal.
- **A sign before `**`** (`-2 ** 2`) is an error: write `(-2) ** 2` or `-(2 ** 2)`. It used
  to mean `(-2) ** 2`, the opposite of what mathematics means.

### Other changes

- **`spawn` and `wait` are no longer marked experimental**: `WaitExperimental` (`WARN003`)
  is gone.
- **`print` shows a struct instance by its data**: `{ x: 3, y: 4 }` without its methods; a
  field that holds a function is still shown.

### What may surprise you

Programs that leaned on the old conversions now stop with an error naming the line. In
the test suite and the fixtures this meant:

- `"text" + nil` and `"text" + value` where `value` may be `nil`: use `$"text{value}"`.
- `+"123"`, `"3" * 2`: use `types.int("123")` or `types.float(...)`.
- `1 / 0` and `0 / 0` to make infinity or NaN: there is no such value to make any more.
- `numbers.NaN`, `numbers.PositiveInfinity` and `numbers.NegativeInfinity` are removed.
- `a < b < c` is an error instead of comparing a boolean with a number.
- A big int computation such as `2 ** 53` or `123456789 * 987654321`: write it with bigints.
- Bitwise operators on values past 32 bits: use bigints.
- `$"{list}"` now reads `[ 1, 2 ]` instead of `1,2`.
- `h = (h * 31 + c) | 0` and other hashes that relied on `| 0` cutting to 32 bits: use
  `types.int32(...)` or `numbers.imul`.
- `o.a += 1` on a member that does not exist yet: start it with `o.a ??= 0`.
- A message that said `Division by zero in "/"` now says `Division by zero: 1 / 0`.
- A closure made in a `for-in` loop sees its own turn's value, not the last one.
- `add(1 2)` without a comma is a syntax error.
- A task that lost a `wait.race` or a `wait.any` is cancelled: `wait` on it later finds
  `status` `"cancelled"`, not its result.
- `wait.allSettled` items for a failure have an `error` field besides `reason`, so comparing
  the whole item with `{ status, reason }` no longer matches.
- A program that read `WARN003` from the output: the warning is not printed any more.

## 2.4.0

A package management and language release. A package can now be a command, installed
globally and run without mentioning MyLang at all. The language gains two nullish
operators, its precedence rules are put in order, and two modules can import each
other without bringing the interpreter to a standstill. Much of the command line
was rewritten, and its tests found several places where it was eating the
program's own arguments.

### Highlights

| | |
| --- | --- |
| **Package binaries** | A `bin` field in `mylang.json` turns a package into one or more executable commands. |
| **Global packages** | Install a tool globally and run it by name, from any directory. |
| **`mylang link`** | Develop a package locally without reinstalling it after every change. |
| **`??` and `??=`** | A fallback and an assignment that care about nullish values, not truthiness. |
| **Circular imports** | Two modules may import each other. A cycle through the entry file is an error, not a hang. |
| **`strings.graphemes`** | A character as the reader sees it, rather than as Unicode encodes it. |
| **CLI arguments** | Permission flags no longer eat filenames, and a program receives the arguments it was given. |
| **A tighter sandbox** | Seven ways around the permission flags are closed, and `--allow-shell` is new. |
| **Limits that hold** | `--deny-private-net`, `--max-depth`, HTTP response limits and locked package commits. |
| **Package versions** | `owner:repo@^1.2.0`, `mylang outdated` and `mylang update`, each version locked to its commit. |

### Package versions

- **Versions are git tags** spelled `v1.2.3` or `1.2.3`, and a dependency asks for a range as
  npm writes it: `1.2.3`, `^1.2.3`, `~1.2`, `1.x`, `>=1 <2`, `^1 || ^2`, `latest`. Anything
  else after `@` is still a branch or a commit. A pre-release is picked only by a range
  that names one.
- **`mylang install owner:repo`** installs the newest release and saves `owner:repo@^x.y.z`;
  a repository without version tags is installed from its default branch, as before.
- **`mylang outdated`** lists Current, Wanted and Latest for every dependency (`--json`
  too) and exits with `1` when anything could move.
- **`mylang update [pkg]`** moves dependencies to the newest version their range allows;
  `--latest` moves past it and saves the new range.
- **Safely**: `install` keeps the locked version while the range allows it. `mylang.lock`
  records the commit of each version, so a tag moved to other code is refused, and the
  commit is compared again after cloning. A new version is cloned into a temporary folder
  outside the project, checked, and only then moved into place, so a failed update leaves
  the old version. Links inside a package are checked out as plain files.
- **Windows**: `mylang install` failed with `EBUSY` in a project open in VS Code, whose git
  support runs `git status` in a fresh clone and so holds it. Clones are made outside the
  project now, a folder still reported busy is tried again for a few seconds, a failed
  clean-up no longer hides the error that led to it, and a copy a stopped install left in
  `.module` is cleared on the next one.
- **`engines.mylang`** in mylang.json names the MyLang versions a project or a package is
  written for, with every operator node has (`>= > <= < = ^ ~ x ||`). `install` and
  `update` refuse a package outside it, after cloning and before it replaces anything;
  `install`, `update` and `outdated` refuse a project outside its own; `outdated` shows
  what Wanted or Latest needs in an `Engine` column. An unreadable range is an error.
  `--ignore-engines` installs anyway.
- Fixed on the way: the hint that the global bin directory is not on `PATH` never
  appeared, and `mylang install <pkg>` did not wait for `mylang.json` to be written.

### Package binaries

A package used to be something another program imported. It can now also be something
a user runs.

- **`bin` in `mylang.json`.** A package declares an executable by naming its entry file:

  ```json
  {
    "name": "my-tool",
    "bin": "bin/index.ml"
  }
  ```

  The command takes its name from the package's `name`, or from the project directory
  when no name is given. A package that provides more than one command names them
  separately:

  ```json
  {
    "name": "my-tools",
    "bin": {
      "format": "bin/format.ml",
      "check": "bin/check.ml"
    }
  }
  ```

- **`mylang exec <bin> [args...]`** runs a binary provided by an installed package.
  Sandbox options before the command name belong to MyLang; everything after the name
  belongs to the program.
- **Global installation.** A package installed globally exposes its binaries as
  commands in their own right. A formatter called `my-format` can be run as
  `my-format --write src`, rather than `mylang exec my-format --write src`.
- **`mylang link` and `mylang unlink`.** A package being developed locally can be linked
  instead of installed. Its binaries are made available in the same way as those of
  an installed package, and unlinking removes them.
- **Launchers** are generated for shell, CMD and PowerShell. Each puts a `--` between
  the interpreter's arguments and the user's, so a flag intended for the package
  cannot accidentally become a flag for MyLang.

### Language

- **Nullish coalescing (`??`).** The right-hand side supplies a value when the left-hand
  side is nullish. Unlike `||`, it leaves `false`, `0` and an empty string alone.

  ```mylang
  var count = 0;
  var value = count ?? 10; // 0
  ```

- **Nullish assignment (`??=`).** The assignment takes place only when the current
  value is nullish, rather than whenever it is falsy.

  ```mylang
  var count = null;
  count ??= 10;
  ```

- **Operator precedence.** The precedence table was revised to follow Go more closely.
  Several operators had been binding at the wrong level, so an expression without
  parentheses could mean something other than the order of its operators suggested.
  Tests now exercise the precedence rules together, rather than checking each operator
  only on its own.
- **Exponentiation (`**`).** Fixed the parser's handling of exponentiation expressions.
- **Strict structural equality.** The internal `deepEqual` implementation now uses
  strict structural comparison.
- **Missing members.** Accessing an index that does not exist on an array, or a property
  that does not exist on an object, now reports a more explicit error naming the
  missing member.

### Circular imports

Two modules that imported each other used to wait for each other to finish loading.
Neither could finish, so neither did.

- **A module being loaded is now registered before it finishes.** An import that reaches
  it again receives a live placeholder, which is filled when the module completes.
  An `a.ml` that imports `b.ml`, which imports `a.ml`, no longer hangs.
- **A cycle through the entry file is still an error.** It is reported as
  `IMPORT_CIRCULAR` rather than leaving the interpreter waiting indefinitely.
- **Destructuring an unfinished module is an error.** The interpreter reports that the
  module is still loading, rather than pretending that its exports do not exist.
- **Readonly exports stay readonly.** Importing a module as a namespace no longer
  loses the protection of its readonly exports.
- **Duplicate exports are refused.** Naming the same value twice in an `export (...)`
  declaration is now an error.

### The command line

The package commands were largely rewritten. Filesystem operations now go through
`fs/promises`, rather than a mixture of synchronous and asynchronous calls, and the
work shared by the commands is implemented once.

- **Environment files.** The `env` field in `mylang.json` accepts either one file or
  a list of files:

  ```json
  {
    "env": [".env", ".env.local"]
  }
  ```

  `--env` now reaches the environment loader. Previously the loader was given an
  unrelated, nonexistent option instead.
- **A project is not required to run a file.** The CLI reads `mylang.json` only when it
  exists, so `mylang run file.ml` works outside a project directory.
- **`NO_COLOR`** is handled correctly by the refactored commands.
- **`mylang info --verbose`** now respects its verbose flag.
- The refactored commands use `BaseError` instead of native `Error`, keeping their
  diagnostics consistent with the rest of the interpreter.

### Arguments, and who they belong to

A command-line argument has two possible owners: the interpreter and the program it
runs. The CLI was not always keeping the two apart.

- **`run` preserves script arguments.** Everything after a named project script is
  passed to that script. Unknown options intended for the interpreter are still
  refused when running a file.
- **`exec` separates its arguments at the binary name.** Permission and other
  interpreter options belong before the name; the words after it are forwarded
  verbatim. An unknown option before the name is an error.
- **`--` ends interpreter option parsing.** `mylang app.ml -- --bogus` passes
  `--bogus` to the program. Before, the interpreter could refuse it as an extra
  argument.

There was another, less obvious problem: permission flags take an optional value.
The argument parser therefore treated the filename in `mylang --allow-read app.ml`
as the value of `--allow-read`, leaving no file to run. The same happened with
`run --deny-read app.ml` and `test --allow-read t`.

- **Bare permission flags are normalized before parsing.** A bare `--allow-read`
  before the target is turned into `--allow-read=`, so it acts as a switch and leaves
  the filename alone. The same applies to the other `--allow-*` and `--deny-*` flags.
- **`--env` before the target consumes one word**, rather than swallowing the rest
  of the command line.
- Arguments after the target retain their existing interpretation, and those after
  `--` are not touched at all.
- **`run --bogus app.ml`** now reports `unknown option '--bogus'`. Previously it could
  report `Script not found`, which had nothing to do with the actual problem.

The normalization and shared flag definitions live in `bin/package/utils/argv.ts`
and are used by the CLI before Commander parses the arguments.

One ambiguity remains: `mylang --watch app.ml` can still interpret `app.ml` as the
watch path rather than the file to run. Changing that requires preserving the
documented `--watch [path]` form, and is left to a separate change.

### Security

Package installation used to construct Git commands as strings and run them through
a shell. A package reference could therefore contain more than a Git reference.

- Git is now invoked through `execFile`, with arguments passed separately rather
  than interpreted by a shell.
- References are validated before they reach Git.
- A fetch is followed by a checkout of `FETCH_HEAD`, so the revision checked out is
  the one that was fetched.

A security review of the sandbox found several ways around it. All of them are closed:

- **`import` of any other extension and `import.as(path)`** read the file without
  asking `--allow-read`. Both now ask, like every other read.
- **A `.js` import** ran native code that the policy cannot see into, so under
  `--allow-write=./x --allow-read=./x` a program could write a module and import its way
  out. It now needs `--allow-all`, or no flags at all. The same import no longer fails
  on Windows with `ERR_UNSUPPORTED_ESM_URL_SCHEME`.
- **Paths on Windows** were compared as case-sensitive text, so `--deny-read=./secret`
  let through `./SECRET`, a lower-case drive letter, `\\?\C:\...` and
  `\\localhost\C$\...`. Paths are now reduced to one spelling and compared case-blind.
- **`os.chdir`** moved files out of a refusal: the check used the directory the program
  started in, the host the current one. Both now use the current one, and `fs` opens the
  absolute path it checked.
- **`--allow-shell`** is a new permission. `shell: true` in `process` and `os.system`
  turn arguments into a command line, so `--allow-process=git` let `git --version & ...`
  run anything.
- **`net/http`** checked the URL before `requestOptions` were applied, so `hostname`,
  `port` or `socketPath` there could reach any host. The final target is checked now.
- **A remote `import`** followed redirects to any host. Every redirect is now checked
  against `--allow-net`.

Programs that relied on these now need a flag: `os.system` in a sandbox needs
`--allow-shell`, and a `.js` import needs `--allow-all`.

The same review found limits that only held after the damage was done:

- **HTTP responses** were gathered without a bound, and gzip or deflate bodies unpacked
  without one, so a small answer could unfold into gigabytes before `--max-memory` noticed.
  `maxResponseSize` (64 MB) and `maxDecompressedSize` (256 MB) now refuse a body with
  `RESPONSE_TOO_LARGE` as soon as it passes them, and a declared `Content-Length` over the
  limit before anything is read.
- **`--allow-net` judged names, not addresses.** Every connection — `net/http`, `tcp`,
  `tls`, `ws`, `udp` and remote imports — now resolves a name once, checks each address,
  and connects to exactly what was checked. `--deny-net` applies to the addresses too, and
  the new `--deny-private-net` refuses loopback, private, link-local and cloud-metadata
  ranges, which closes DNS rebinding. An address `--allow-net` names exactly stays allowed.
- **Recursion** was bounded only by memory. `--max-depth` (default 10000) ends it with a
  `StackOverflowError` (`STACK_OVERFLOW`) that a program can catch and survive.
- **`crypto.hashPassword`** used PBKDF2 with 1024 iterations and let the caller lower it.
  It now always uses scrypt (`N=2^15, r=8, p=3`) with a fresh salt and takes no options.
  Older hashes still verify, and `crypto.needsRehash` says when to replace one. `md5`,
  `sha1` and `hmacMd5` are documented as unsafe for passwords and signatures.
- **`mylang install`** records the commit of every package in `mylang.lock` and refuses
  another commit for the same reference or an edited checkout. `--frozen` refuses
  unrecorded packages, `--verify-signatures` runs `git verify-commit`, and
  `MYLANG_REGISTRY` points installs at a mirror.

A last pass over the flags themselves:

- **`permissions` in `mylang.json`** writes a project's sandbox down, with the flag names
  without `--`. The section alone makes a sandbox. Permissions on the command line replace
  it rather than add to it, so a cloned project cannot widen what its runner allowed; its
  limits still apply. An unknown key, a quoted `"false"` or an empty list is an error
  rather than a different policy.
- **`--allow-process=git`** compared a name, and Windows looks in the working directory
  first, so a program allowed to write there could drop its own `git.exe`; `options.env`
  could point `PATH` elsewhere too. Under a process list the command is now found in the
  absolute directories of `PATH` and that file is what starts.
- **A child process** inherited the whole environment, so a token the program could not
  read reached a child. A child now gets what the program may read, plus `PATH`, `HOME`,
  `SYSTEMROOT`, `TEMP` and the like.
- **`--trace-permissions`** prints every check and, at the end, the flags that grant
  exactly what the program used.

And a hard pass over how the libraries meet the flags, each found by a program that got
out:

- **`http.Server`** served `static` files and `ctx.sendFile` without `--allow-read`, so
  `--allow-net` alone could publish `/etc/passwd`. A file outside the grant answers `403`.
- **A request's `socketPath`** was checked as a host, so `--allow-net` reached the Docker
  daemon's socket. It is a file and needs `--allow-read`, as in `tcp.connectUnix`.
- **`fs.symlink`** could point anywhere, and **`copyDir`** with `dereference: true` followed
  a junction out of the source. A link may now only lead where the program can read and
  write, and `copyDir` copies links as links.
- **Workers** got no counting limits and a fresh `--timeout`, so a worker could start
  workers past `--max-workers=1` and run longer than the program. They now get the time
  left and the same counts, may not nest under `--max-workers`, and have a heap cap.
- **`--max-memory`** was checked after `strings.repeat`, `padStart`/`padEnd`, `fs.readFile`
  and unpacking had already taken the memory: a 1 MB gzip made 1 GB first. They are refused
  up front, and `compress`/`archive` stop unpacking at the limit.
- **`--deny-net=evil.com`** did not cover `evil.com.`, the same host.
- **`uuid.v1()`** put the machine's MAC address into every id without `--allow-sys`; it now
  uses a random node unless the program may read the network interfaces.

A second pass, harder:

- **`import "owner:name"`** joined the name into a path and read without any check, so
  `import "../../elsewhere:dep"` ran a module from anywhere. It takes two plain names, its
  `main` stays inside the package, and every file goes through `--allow-read`.
- **`--timeout`** did not stop a program stuck in one host call: a backtracking regular
  expression in `validation` ran on with `--timeout=1s`. A watchdog thread now ends it.
- **Windows paths**: `\\host\share` connected to the network under `--deny-net`, and
  `\\.\pipe\docker_engine` was read as a relative path inside `--allow-read=.`. A share now
  needs `--allow-net` too and a device is matched as itself, neither opened before the check.
- **Linux**: `/proc/self/environ` needs `--allow-env`, `/proc/self/mem` and `/dev/mem`
  need `--allow-all`.
- **Socket files** need `--allow-write` as well as `--allow-read`.
- **`requestOptions: { hostname: "" }`** checked an empty host and connected to `host`.
- **`walk` and `getSize`** followed links out of the directory and into loops; `createTemp`
  used `Math.random` names and wrote through whatever was already there; a relative link
  could lead out once renamed, so under a path grant links are stored absolute.

And a third:

- **Prototype pollution**: `objects.merge`, `groupBy` and the like wrote a `"__proto__"`
  key the program chose into `Object.prototype`, and every host option bag inherited it -
  a `path` there sent `tcp.connect` to a named pipe. The shared prototypes take no new
  members once a program starts.
- **`archive.extract`** checked only the destination, so a link already in it carried
  entries out; every entry is now checked.
- **`static`** served `package.json` as `PACKAGE.JSON` or `PACKAG~1.JSO` on Windows; hidden
  names are matched case-blind and again on the file actually found. A malformed `%`
  escape answers `400` instead of `500`.
- **`bigint.random`** used `Math.random`; it takes the system's generator now.
- **`objects.defineProperty`, `defineProperties`, `create`** accepted a `get` or `set`
  and names the language forbids, and reflection worked on values the language keeps
  opaque. Only data descriptors are taken now, and reflection follows the rules of
  reading and assigning a member.

Also fixed on the way: `ctx.send` sends a `bytes` value as binary instead of text, a
failed `tcp`/`tls`/`ws` connection keeps the cause's error code, and an HTTP timeout has
the code `ETIMEDOUT`.

`crypto.hashPassword(password, options)` now refuses options.

### Libraries

- **`strings.graphemes(value)`** splits text into grapheme clusters — characters as
  a reader sees them, rather than individual Unicode code points or UTF-16 code
  units.
- **`strings.graphemeCount(value)`** counts those clusters without the caller having
  to split the string.

  A letter followed by a combining accent, a flag made of two regional indicators,
  or a family emoji made of several joined characters is one grapheme, however many
  code points it contains.

### Runtime

- **Scope storage uses `Map` instead of `Record`.** The interpreter's internal
  variable tables are now maps rather than ordinary JavaScript objects.
- Shared CLI utilities and flag definitions have been consolidated, unused code
  and obsolete backups removed, and parts of the parser and interpreter brought
  into line with the project's coding style.

### Tests

- **Language** — nullish operators, operator precedence and exponentiation.
- **Modules** — circular imports, unfinished modules and export diagnostics.
- **Libraries** — Unicode grapheme segmentation and counting.
- **Android** — cross-platform tests no longer assume that every system exposes
  the same operating system and processor information.
- **Timers** — fixed flaky timer and `Stopwatch` tests that failed under concurrent
  execution.
- **Tools** — package binaries, permission flags, argument forwarding and
  environment configuration.
- **Sandbox** — each way out above has a fixture that tries it: `perm-escape.ml`,
  `perm-repeat.ml`, `perm-bomb.ml`, `perm-nest.ml`, `perm-reach.ml`, `perm-special.ml`,
  `perm-redos.ml` and `perm-third.ml`.
- **Permissions** — one test per closed sandbox bypass: imports, path spellings,
  `os.chdir`, shells, `requestOptions` and redirects; response limits and zip bombs,
  `--deny-private-net`, `--max-depth`; `mylang.json` permissions, which program a
  process list starts, a child's environment, `--trace-permissions`.
- **Install** — `mylang.lock` for packages, against a local git registry: recording,
  a changed commit, local edits, `--frozen` and `--verify-signatures`.
- **Crypto** — scrypt password hashes, older hashes, `needsRehash` and bounded costs.
- **CI** — `.github/workflows/ci.yml` runs the suite, the documentation checks and the
  formatter on Linux, macOS and Windows for every push, pull request, tag and release.
  `.gitattributes` checks every file out with LF, so Windows tests see the same bytes.
- **Documentation checks** — they read files with Windows line endings too: before this
  a CRLF checkout saw 33 of the 426 examples. Examples that start a server and never
  close it are skipped instead of timing out.

The CLI tests were particularly useful here. Of the 92 tests in
`test/tools/bin.test.ml`, 33 were failing — not because the tests were wrong, but
because the CLI was consuming arguments that did not belong to it.

The implementation was fixed without changing the tests. All 92 binary tests now
pass, and the whole `test/tools` directory passes 148 out of 148.

The CLI, `os`, `strings`, `process`, `fs`, `net/http` and `crypto` documentation has been
updated alongside the changes.

## 2.3.0

A tooling and finishing release. The language gains two small pieces of syntax; the
command line gains a formatter and a switch for colour; `iter` gets the half of its API it
had only ever documented; and the integration tests that weave the libraries together found
four bugs, all fixed here.

### Highlights

|                               |                                                                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`mylang prettier`**         | A formatter for the language. Settings in `mylang.json`, `--check` for CI, `--write` to fix, `--stdin` for editors. Streams every file. Changes only whitespace, and `--verify` proves it. |
| **`--no-colors`**             | One switch, every command, every source of colour — the program's own output included.                                                                                                     |
| **`func [symbol.dispose]()`** | A struct declares its disposer (and its iterator) in its own body.                                                                                                                         |
| **`obj.x++`**                 | `++` and `--` on members, indexes and statics.                                                                                                                                             |
| **`iter`, finished**          | `map`, `filter`, `take`, `skip`, `toArray`, `forEach`, and custom iterables everywhere.                                                                                                    |
| **Quiet servers**             | `onError` and `logErrors`; a client that hangs up is no longer a stack trace.                                                                                                              |

### The formatter: `mylang prettier`

- **`mylang prettier [paths...]`** (alias `mylang fmt`) formats `.ml` files. Without a mode it
  prints the result; `--write` rewrites files in place; `--check` and `--list-different`
  change nothing and exit 1 if a file is not formatted; `--stdin` formats standard input to
  standard output. Exit code 2 means something could not be formatted at all.
- **Settings** live in the `"prettier"` section of `mylang.json`: `indent`, `useTabs`,
  `printWidth`, `quote`, `bracketSpacing`, `maxBlankLines`, `endOfLine`, `finalNewline`,
  `include` and `ignore`. Every one has a flag, and a flag beats the file. `--config <file>`
  reads another file, `--no-config` uses the defaults. An unknown option or a bad value is an
  error, never silently ignored.
- **What it does**: indentation from the brackets (one level per line that leaves brackets
  open, however many), continuation lines one level deeper, the space between every two
  tokens, blank lines (none at the edges of a block, at most `maxBlankLines` in a row),
  quotes (the configured one, unless the other needs fewer escapes), and lines over
  `printWidth` broken at the commas of a bracket that opens and closes on them.
- **It only moves whitespace.** No token is ever added, removed or reordered, so a formatted
  program does exactly what it did before. `--verify` re-lexes every result with the
  interpreter's own lexer and refuses any file whose tokens would differ.
- **It streams.** A file is read, tokenized, formatted and written in pieces; what is held
  at once is one line of tokens. A 58 MB file formats with the heap limited to 48 MB.
  `--write` goes through a temporary file renamed over the original only when something
  changed, so an interrupted run or a file with a syntax error never leaves a half-written
  original behind.
- **It lives in `prettier/`** at the root, with its own [README](prettier/README.md):
  `tokenizer.ts` (a chunked tokenizer that takes its operator list from the lexer itself),
  `formatter.ts`, `index.ts` (a Node `Transform` stream and the file functions),
  `options.ts` and `cli.ts`.
- **`mylang init`** asks whether to add formatter settings (`-y` adds them, `--no-prettier`
  does not), writes every option out in `mylang.json`, and adds `format` and
  `format:check` scripts.

### Colour: `--no-colors`

- **`--no-colors`** (or `--no-color`), accepted by every command, before or after it, turns
  colour off for the whole run: the CLI, the test runner, warnings, errors, every library,
  and what the program itself prints — colour codes are removed from standard output and
  standard error on the way out, even ones a program built by hand. Workers and child
  processes inherit the switch.
- **Colour functions return plain text.** `utils/colors` and `coreio.colorize` return the
  text unchanged and `colors.enabled()` is `false`. The first time one is asked for colour, a
  single `ColorsDisabled` warning (`WARN004`) says why — once per run, so a loop that colours
  every line does not repeat it.
- `NO_COLOR` keeps its meaning: the CLI and test runner stop colouring their own output.
  Setting it no longer also sets `FORCE_COLOR`, which made Node warn in every child process.

### Language

- **A struct declares its symbol members.** `func [symbol.dispose]() { ... }` and
  `func [symbol.iterator]() { ... }` may now be written in a struct body, where previously
  the member had to be assigned in `init` because a struct body took identifier names only.
  The disposer is an ordinary method: `this` is the instance, it reaches the struct's
  `private` members, it may call the struct's other methods and it may suspend.

  The brackets hold an expression, evaluated once per instance, and it has to come out as
  one of the two protocol symbols. The parser refuses `private` and `static` on such a
  member — a symbol is not a name `private` could hide, and a protocol belongs to the
  instance rather than to the type — and refuses a bracketed _field_. Instantiation refuses
  a bracketed name that is not a protocol symbol, and the same symbol declared twice.

  Assigning the member in `init` keeps working and means the same thing, which is still the
  way to choose a disposer at run time.

- **`++` and `--` on a member.** `o.n++`, `items[i]--`, `this.count++`, `Counter.created++`.
  Postfix, like the bare-name form: the value is the one before the step. The step goes
  through the same path as `+= 1`, so `readonly`, `const`, enum members and `private` and
  `static` struct members are enforced exactly as for an assignment. The object and the
  index are evaluated once: `next().count++` calls `next` once.

### Libraries

- **`iter` has the functions it documented.** The README promised `map`, `filter`, `take`,
  `skip`, `toArray` and `forEach` and none of them existed. They do now — as functions that
  take the sequence first, like everything else in the language (`iter.take(iter.count(), 3)`),
  not as methods chained on an iterator. `map`, `filter`, `take` and `skip` are lazy: `take`
  stops asking an endless source once it has enough.
- **`iter` accepts custom iterables.** Every `iter` function now takes a value that
  implements `symbol.iterator` in the language — an object with `[symbol.iterator]`, or a
  struct that declares it — calling its `next` as the language function it is. Before, a
  struct was refused, and a plain object with the symbol was walked as key/value pairs,
  disagreeing with `for … in`.
- **`iter` steps may suspend.** A callback given to `map`, `filter`, `takeWhile` and the rest
  may wait, sleep or use a channel; other tasks keep running.
- **`iter` iterators keep one state.** `next()`, `for … in` and every function now read
  from the same source. Before, an iterator's `for … in` restarted from the beginning
  whatever `next()` had already taken, and `count`, `cycle` and others kept two unrelated
  positions.
- **`net/http` servers report errors in one place.** A server used to `console.error` every
  error with its full stack — a client that hung up, a port scanner, a body over the limit —
  and the program could neither see nor silence it. Now `onError: func(event) { ... }`
  receives each one as a value (`kind`, `status`, `method`, `path`, `code`, `message`) on its
  own task and nothing is printed; without it only the server's own failures (the server
  itself, a 5xx) are printed, one line each; `logErrors: true` / `false` prints all or none.

### Fixed

- **`typeof` on a member took the whole expression.** `typeof o.n + " tail"` answered
  `"string"` — the type of the concatenation — because the member chain finished by handing
  the rest of the expression to the expression parser, which put `o.n + " tail"` under the
  `typeof`. A bare name (`typeof n + " tail"`) was already right, so the two disagreed.
  `typeof` now takes the member chain and nothing more. `in` keeps the precedence it had.
- **A struct's `this` changed identity while the instance was built.** Every field and
  method was added by replacing `this` with a fresh copy, so anything that captured `this`
  in `init` — `var self = this`, `this.me = this`, a closure stored on the instance — held
  a discarded copy: unequal to the instance the caller got, missing the methods added after
  it, and writes through it went nowhere. The instance is now one object, filled in place.
  As a side effect a struct's fields are listed in the order they are declared, not reversed.
- **A value that cannot convert itself reported a host crash.** `"size: " + data` and
  `$"{data}"` on a `bytes` value, a `time.Duration`, a `time.Stopwatch` or a parsed url
  failed with `Class constructor toString cannot be invoked without 'new'`, which names
  nothing in the program. The binary operators and string interpolation now say which
  operand it was and that its form has to be asked for. `==` and `!=` still compare such
  values structurally.
- **`url.URL(url.format(parts))` failed.** `format` returns a URL, and `URL` handed it to the
  host as it was, which failed with the same class-constructor message. `URL` now accepts a
  URL this library made, and anything else that is not text gets a clear error.

### Tests

2091 tests, up from 1919. In the language itself, as always:

- **Integration** — four suites weaving the libraries into each other: text and binary
  codecs across seams (`encoding-chain`), one value carried through a chain of libraries
  (`library-mesh`), struct-owned resources against native ones (`struct-resources`), and
  files sent over HTTP and HTTPS, including a self-signed certificate, a 3 MB upload,
  digests checked on arrival and every way a transfer can fail (`file-transfer`).
- **Language** — `update` covers `++` and `--` on members.
- **`iter`** — the new functions, custom iterables, and steps that suspend.
- **Tools** — a new `test/tools` section runs the real `mylang` command line as a child
  process: the formatter (output, modes, file selection, settings, errors, an 8 MB file
  under a 32 MB heap), `--no-colors` across every source of colour, server error reporting,
  and `mylang init`.
- `npm run check:prettier` proves the formatter's promises on every `.ml` file and every
  documented example; `npm run check:prettier:suite` formats the whole test suite and runs
  it.

## 2.2.0

A security, concurrency and library release. Nothing in the language itself changed: the
same syntax, the same `function*`/`yield*` execution, the same cooperative scheduler. What
changed is what a program is allowed to do, what it can do without blocking, and how much
of it can be done without holding everything in memory.

### Language

- **`core:` imports.** Built-in libraries are imported as `core:fs`, `core:tcp` and so on,
  which separates them from a file of your own that happens to share the name.
- **`private` and `static` struct members.** A `private` member is reachable only from
  inside the struct; a `static` one belongs to the struct rather than to an instance.
  Neither involves inheritance, which the language still does not have.
- **`defer` and `symbol.dispose` were rebuilt.** Deferred work now runs in reverse order of
  registration, survives `break`, `continue`, `return` and a thrown error, and runs while a
  task is being cancelled. Releasing a resource twice is not an error.

### Security

A program is unrestricted until the first `--allow-*` flag appears; from then on everything
is denied unless granted, and a `--deny-*` always wins.

- `--allow-read`, `--allow-write`, `--allow-net`, `--allow-env`, `--allow-sys`,
  `--allow-process` and `--allow-worker`, each able to name what it allows.
- `--max-memory` and `--timeout`, plus `--max-open-files`, `--max-connections`,
  `--max-tasks` and `--max-workers`.
- `mylang.lock` records the hash of every remote `import`, so a dependency cannot change
  underneath a program that already ran. `--frozen` refuses a url that is not recorded.

Five ways around the sandbox were found and closed, each verified with the program that
exploited it:

- **Symlinks.** `--allow-read=./data` with a link inside `./data` pointing at `/etc/passwd`
  read the file. Grants and targets are now resolved through their links before comparison.
- **`import`.** Importing a file or a `.json` read it without any read permission; a remote
  `import` reached the network without any net permission. Both are checked now.
- **Memory.** `--max-memory` counted only the heap, so a program holding 400 MB of binary
  buffers sat under a 256 MB limit. Buffers count, and a large allocation is refused before
  it is made rather than after.
- **`os` and `os/system`.** `--allow-env` and `--allow-sys` were documented but never
  enforced. Every variable read and every machine query is checked as it happens.
- **Worker policies.** A thread was given a policy collapsed to one boolean per kind, which
  either lost a path-scoped grant entirely or widened it to the whole disk. The grants cross
  intact.

Reaching a limit no longer drops a program on the spot: every live task is unwound, so
`defer` and `symbol.dispose` run — a buffered file is flushed, a socket closed, a child
killed. Cleanup that suspends gets a short grace period; cleanup that will not finish is cut
off rather than left to hold the program open.

### New libraries

`dns`, `tcp`, `tls`, `udp`, `ws`, `archive`, `compress`, `workers`, `binary`, `validation`,
`process` — and `test`, which moved out of `test/lib` into the language with a
`mylang test` command.

`tcp`, `tls` and `ws` hand back the same socket, implemented once in `net/socket`, so code
that takes a socket works with any of them.

### Data larger than memory

The whole-value functions hold their input and output at once, which a large file cannot
satisfy. These do not:

- `compress.file(kind, src, dest)` and `compress.stream(kind)`
- `archive.extractFile(archive, destination)` and `archive.createFile(dir, archive, format)`
- `crypto.hashFile(path, algorithm)` — which despite its name used to read the whole file
- `process.pipeline(stages)` — the shell's `a | b | c`, with each stage feeding the next

An 82 MB tree packed, compressed, hashed, served and unpacked finishes under
`--max-memory=96MB`; the whole-value equivalents need 256 MB.

Archives written this way are ordinary archives. `tar` long names travel in PAX extended
headers, and a zip carries a zip64 end record past 65,535 entries or 4 GB — in both cases
only when needed, so a small archive stays readable by anything. The system `tar` and
`unzip` read what comes out, byte for byte.

### Threads

- `workers.pool(file, size)` creates its threads once and hands each one job at a time.
  Hashing 16 files on a pool of four took 182 ms against 678 ms for a thread per file.
- `bytes` can cross a worker boundary at all, which it could not before. By default it is
  copied; `post(value, { transfer: true })` hands the memory over instead, which costs
  nothing however large it is and leaves the sending side without the bytes — and saying so
  plainly if it touches them again.
- `mylang test --jobs=N` runs test files on separate threads, under the same policy as the
  run that started them. The suite goes from 18.5 s to 12.3 s on four threads.

### Performance

20–30% off the interpreter's hot paths, by removing work that was repeating for no reason
rather than by changing the design. `docs/PERFORMANCE.md` has the profiles and the
measurements, and `perf/` has the programs.

- An integer or float literal was re-parsed from its text on every evaluation — underscores
  stripped, a regular expression tested — to reach the same answer. Now once, at parse time.
- Every assignment rebuilt its scope's whole variable table, so the cost grew with the
  number of variables in scope and each assignment allocated an object for the collector.
- Every block allocated a list for deferred work whether or not it deferred anything, and a
  loop body is a block.

Tight loops −21%, member reads −20%, calls −21%, constant expressions −30%, garbage
collection from 14% of a loop's time to 9.4%.

### Integration tests, and what they found

`test/integration/` is five files that exercise the seams rather than the libraries: data
moving between libraries, concurrency across them, resources and permissions, protocols
built from several at once, and language features meeting library values. 83 tests, run by
`node index.js` and `mylang test` with everything else.

They were written to find things, and they did:

- **`crypto.base64Decode`, `hexDecode` and `decrypt` destroyed binary data.** Each returned
  a UTF-8 string, so every byte that is not valid UTF-8 came back as U+FFFD — five bytes
  could return as eleven. Encrypting a key, a certificate or an image and decrypting it did
  not give it back. All three now return `bytes`; text round trips through `.toString()`.
- **A binary HTTP body could not be sent or received.** The client declared any body as
  JSON, and a `bytes` value stringified to `{"length":14}` because its data is not an
  enumerable property, so the payload vanished; once that was fixed the host refused the
  value, and once that was fixed the server handed the program a byte-indexed object. A
  binary body is now sent as `application/octet-stream` and arrives as `bytes`.
- **Two modules with the same file name collided** with "X has been initialized", which
  says nothing about the cause or the cure. The error now names the clash and suggests the
  alias that resolves it.

They also confirmed what should hold and might not have: a `bytes` value from any library
is accepted by every other; `length()`, `.length`, `fs.stat().size()` and
`binary.sizeOf()` agree; `crypto.hashFile` and `crypto.hash` agree on the same file;
streaming and whole-value forms of `compress` and `archive` produce interchangeable
results; work in three different libraries really overlaps on one thread; a channel carries
values from a file reader to a hasher; cancelling a task unwinds through a library call and
its `defer` still runs; a counted slot comes back after 60 opens and closes in a loop; a
message split across two writes is reassembled by `readExactly`; and a struct can own a
resource released by `defer`.

### Fixes

- `length(data)` on a `bytes` value counted its methods rather than its bytes.
- `workers.start(...)` followed by `result()` hung for ever when a message was waiting: the
  wait returned immediately, spinning without ever letting the host deliver the reply.
- A remote `import` never worked — the response body was read as `[object Object]`.
- `tcp.isPortFree` parked for ever when the port was free, which is the case it exists for:
  it waited for its probe's `close` event before anything asked the probe to close. Its test
  was called "answers both ways" and only ever checked one.
- An `http` server that could not bind printed the problem and carried on, so the program
  believed it had a server and the only sign was the exit code. `listen` now parks until the
  port is bound, raises a catchable error if it cannot be, and returns `{port, host,
protocol}` — the only way to learn the port when binding to port 0.
- An `http` server kept its `SIGTERM` and `SIGINT` handlers after being closed, and the
  handler, finding no server left to close, swallowed the signal: the process could then
  only be killed by force.
- Releasing an `http` server returned while the host was still closing, so a program that
  gave up a port and bound it again could be refused for a port it no longer held.
- `http.Server()` warned about a missing `public/` directory that nobody had asked for. A
  directory the program names and does not have is now an error; the default's absence is
  not worth a word.
- A broken pipe — `grep -q`, `head -n 1`, anything that stops reading its input — ended the
  whole program instead of being absorbed the way a shell absorbs it.
- A counted resource that failed to get its slot could be left open and unreachable; the
  slot is now released, and the resource closed, before the refusal is raised.
- `iter.enumerate` was documented as yielding a pair and yields `{index, value}`; a parsed
  URL's members are calls, not fields, and the `net/url` README printed the methods
  themselves; `objects.groupBy` takes an object, not a list. All three are corrected.
- `os.chdir` on a worker thread reported a host error code. The working directory belongs to
  the process, and it says so.
- A count limit (`--max-open-files`, `--max-connections`, `--max-workers`) was reported and
  then left the process alive, held up by the sockets or files it had already opened: the
  check for which errors must end the run covered the time and memory limits only, and did
  not look through a wrapped error.

### Documentation

Every library has a README marking which of its methods suspend. Three checks in `tools/`
keep them honest, run together by `npm run check:docs`:

- `check-examples.js` — all 293 documented examples parse. It found `(wait task).result`,
  which the language has never accepted.
- `check-suspends.js` — all 335 documented methods against their compiled form. It found
  three wrong columns, all on methods that only look like they wait.
- `check-members.js` — every documented method exists. It found `chan.tryReceive`, which
  never did.

A fourth check **runs** every example that can run — `npm run check:docs:run`, 182 of them —
because parsing proves an example is the right language and only running it proves it is
the right API. It found eight signature mistakes that reading had not: `colors.hex` and
`colors.rgb` with their arguments the wrong way round, `objects.pick` and `omit` given a
list where the keys are separate arguments, `objects.groupBy` given a list when it takes an
object, `counter.add` for what is really `update`, `uuid.namespaceURL` used as a value when
it is a call, `iter.enumerate` documented as yielding a pair when it yields
`{index, value}`, and a `spawn { ... }` block expected to hand back its last expression when
only `return` does that.

The main README is now a reference rather than an overview: every library has a section with
worked examples and the exact command line it needs, there is a section on permissions in
practice — the same program unrestricted, scoped and fenced, with the real refusal messages
— and a cookbook of thirteen whole tasks. Every example in it runs.

Two READMEs documented an API the library does not have, found while testing rather than by
any of the above, and both are rewritten to what the code actually does:

- **`net/http`** described Express: `func(req, res)` and `res.send(...)`. A handler here
  takes one argument, the context: `func(ctx) { ctx.send(...) }`. A client response answers
  through `status()`, `text()` and `json()` rather than `.status` and `.data`.
- **`syncbox`** described `recv`, `tryRecv`, `len` and `isClosed` as `receive`,
  `tryReceive`, `length` and `closed`.

The tests had been using the real API throughout, which is how the difference came to light.
