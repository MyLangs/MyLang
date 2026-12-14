# `bin`: the MyLang command line

The `mylang` command: run programs, manage projects and packages, test, format and explore
the language interactively.

```text
mylang [options] [file]
mylang <command> [options]
```

- [Structure](#structure)
- [Commands](#commands)
- [Security flags](#security-flags)
- [Environment files](#environment-files)
- [`mylang.json`](#mylangjson)
- [Packages and commands (`bin`)](#packages-and-commands-bin)
- [Scripts](#scripts)
- [Testing](#testing)
- [REPL](#repl)
- [Colour](#colour)
- [Environment variables](#environment-variables)
- [Exit codes](#exit-codes)

---

## Structure

```text
bin/
├── index.ts               entry point: declares every command and its options
└── package/
    ├── init.ts            mylang init
    ├── install.ts         mylang install
    ├── uninstall.ts       mylang uninstall
    ├── info.ts            mylang info
    ├── runScripts.ts      mylang run <script>
    ├── runTests.ts        mylang test
    ├── testWorker.js      worker thread that runs one test file (used by --jobs)
    ├── replMyLang.ts      mylang repl
    ├── bin.ts             the bin system: launchers, link/unlink, PATH helpers
    ├── exec.ts            mylang exec
    └── utils/
        ├── env.ts         loading .env files
        ├── perms.ts       --allow-* / --deny-* / --max-* into a security policy
        ├── colors.ts      colour helpers for CLI messages
        └── utils.ts       logError, fileExists, readConfig
```

`index.ts` only wires commands together. Each file in `package/` exports one function that
does the work, so a command can be tested or reused without going through the parser.

---

## Commands

| Command                         | Alias          | What it does                                                        |
| ------------------------------- | -------------- | ------------------------------------------------------------------- |
| `mylang <file>`                 |                | Run a `.ml` file (shorthand for `mylang run <file>`)                |
| `mylang run [target] [args…]`   |                | Run a file, or a named script from `mylang.json`                    |
| `mylang test [target]`          |                | Run `*.test.ml` files                                               |
| `mylang repl`                   |                | Start an interactive session                                        |
| `mylang init`                   |                | Create `mylang.json` (and an entry file) in the current directory   |
| `mylang install [pkg]`          | `i`            | Install a package, or every dependency when no name is given        |
| `mylang outdated`               |                | List dependencies that have a newer version                         |
| `mylang update [pkg]`           | `up`           | Update dependencies within their range, or past it with `--latest`  |
| `mylang uninstall <pkg>`        | `remove`, `rm` | Remove an installed package                                         |
| `mylang info`                   |                | Show the project, its scripts, bin commands, dependencies and cache |
| `mylang exec [command] [args…]` |                | Run a command installed by a package; no name lists the commands    |
| `mylang link [dir]`             |                | Make this project's `bin` commands available globally               |
| `mylang unlink [dir]`           |                | Remove the global commands created by `link`                        |
| `mylang prettier [paths…]`      | `fmt`          | Format `.ml` files, and other files through Prettier                |
| `mylang cache clear`            |                | Delete `.mylang/cache` in the current directory                     |
| `mylang version`                |                | Print the version (also `-v`, `--version`)                          |

Global option: `--no-colors` (also `--no-color`), see [Colour](#colour).

### `run`

```bash
mylang app.ml                    # a file
mylang run app.ml                # the same
mylang run start                 # a script from mylang.json
mylang run test -- --filter auth # arguments for a script go after --
mylang run                       # no target: list the scripts
mylang app.ml --watch            # re-run when the file changes
mylang app.ml --watch src --delay 300
```

If `target` is an existing file it is run as a program, otherwise it is looked up in `scripts`.

| Option                                      | Meaning                                                           |
| ------------------------------------------- | ----------------------------------------------------------------- |
| `--watch [path]`                            | Re-run on changes. Watches the file itself unless a path is given |
| `--delay <ms>`                              | Debounce before re-running (default `1000`)                       |
| `--no-cache`                                | Disable the execution cache                                       |
| `--verbose`                                 | Print full error stacks and the active security flags             |
| `--env <files…>`                            | Load environment variables from these files or directories        |
| plus every [security flag](#security-flags) |                                                                   |

### `test`

```bash
mylang test                      # every *.test.ml under ./test
mylang test path/to/a.test.ml    # one file
mylang test ./suite --jobs auto  # a directory, in parallel
mylang test --filter auth --bail
```

See [Testing](#testing).

### `init`

```bash
mylang init        # ask for name, version, description, author, license, repository, entry file
mylang init -y     # accept the defaults
mylang init --no-prettier   # do not add formatter settings
```

Defaults come from the directory name and from `git config` (author, repository). The command
adds `start` and `dev` scripts, plus `format` and `format:check` unless `--no-prettier` is given,
and offers to create the entry file (`index.ml` by default).

### `install` and `uninstall`

```bash
mylang install                   # everything in dependencies and devDependencies
mylang install owner:repo        # newest release (or the default branch if none)
mylang install owner:repo@^1.2.0 # a version range: 1.2.0, ~1.2, 1.x, >=1 <2, latest
mylang install owner:repo@main   # a branch or commit
mylang install -D owner:repo     # save to devDependencies
mylang install -g owner:repo     # for every project
mylang install --frozen          # only the commits already in mylang.lock
mylang install --verify-signatures  # only commits signed by a key git trusts

mylang uninstall owner:repo      # or just: mylang uninstall repo
mylang uninstall -g owner:repo

mylang outdated                  # Package / Current / Wanted / Latest / Type
mylang outdated --json
mylang update                    # every dependency, within its range
mylang update owner:repo --latest   # past the range; mylang.json gets ^<version>
mylang update --verify-signatures
```

- A package is a GitHub repository, cloned shallowly with `git`, so `git` must be on `PATH`.
- Local packages live in `.module/<owner>/<repo>`, global ones in `<MYLANG_HOME>/.module/<owner>/<repo>`.
- Already installed packages are skipped and reported with `~`/`=`, but their commands are
  linked again.
- Up to six packages are cloned at once.
- A version is a tag spelled `v1.2.3` or `1.2.3`. Without a range the newest release is
  installed and saved as `^<version>`; a repository with no such tags is installed from
  its default branch.
- A package is cloned into a temporary folder outside the project, checked, and only then
  moved into place, so a failed install or update leaves what was there, and the
  launchers of a new package are removed again. Outside the project, an editor that has
  it open (VS Code runs `git status` in every repository it finds) cannot hold the fresh
  clone; a folder Windows still reports busy is tried again for a few seconds, and a copy
  a stopped install left in `.module` is cleared on the next one.
- Links inside a package are checked out as plain files (`core.symlinks=false`).
- A package or project whose `engines.mylang` rules out the running version is refused,
  see [`engines.mylang`](#enginesmylang); `--ignore-engines` installs it anyway.
- `install` keeps the version recorded in `mylang.lock` while the range allows it;
  `update` moves to the newest the range allows, `--latest` to the newest there is.
  `outdated` exits with `1` when anything could move.
- The commit each package was checked out at is recorded in `mylang.lock` under `packages`,
  per version (`owner:repo@1.2.3`), so a tag moved to another commit is refused.
  A later install that gets another commit for the same reference, or finds local edits in
  an installed package, is refused; `--frozen` also refuses a package that is not recorded.
- `--verify-signatures` runs `git verify-commit` on every package, so it needs the signing
  keys configured in git (`gpg.ssh.allowedSignersFile` or a GPG keyring).
- `MYLANG_REGISTRY` replaces `https://github.com` as the place packages are cloned from.
- `--verbose` prints full error stacks.

### `info`

```bash
mylang info            # human-readable
mylang info --json     # machine-readable
```

Shows name, version, description, author, license, repository, homepage, keywords, the entry
file (with a check that it exists), scripts, bin commands, dependencies (installed or not),
the environment (MyLang, Node, platform, directory), the size of the cache and a tip listing
recommended fields missing from `mylang.json`.

`--verbose` adds paths and extra detail: the config path, the absolute entry path, bin file
checks, the cache directory, fields of `mylang.json` that MyLang does not know, and for each
dependency its key and original specifier.

---

### `prettier`

```bash
mylang prettier --write                    # format the project
mylang prettier --check --output grouped   # for CI: which files, by kind
mylang prettier --stdin < app.ml           # for an editor
```

`.ml` files go through MyLang's own streaming formatter; the ` ```ml ` blocks of
Markdown files too; every other file [Prettier](https://prettier.io) knows (JavaScript,
TypeScript, JSON, CSS, YAML…) goes through Prettier. All of them take their settings from
the `"prettier"` section of `mylang.json`, with `overrides` for some files only.

| Flag                                      | Effect                                                     |
| ----------------------------------------- | ---------------------------------------------------------- |
| `-w, --write` / `-c, --check` / `-l`      | rewrite / exit 1 if anything is not formatted / list names |
| `--stdin`                                 | standard input to standard output                          |
| `--stdin-filepath <file>`                 | the same, formatted as that file would be                  |
| `--verify`                                | prove every `.ml` result means the same as the original    |
| `--wrap <auto\|preserve>`                 | join and break bracket groups, or keep the line breaks     |
| `--require-pragma` / `--insert-pragma`    | only files with `// @format` / add it                      |
| `--no-external` / `--no-markdown`         | leave other files / Markdown alone                         |
| `--no-gitignore`                          | also format what `.gitignore` files list                   |
| `--output <list\|grouped>`                | one line per file, or grouped by kind of file              |
| `--cache` / `--no-cache`                  | pass over files found formatted before and not changed     |
| `--jobs <n>`                              | format at most this many files at once                     |
| `--config <file>` / `--no-config`         | another settings file / the defaults                       |
| `--indent`, `--print-width`, `--quote`, … | any setting, beating `mylang.json`                         |

Everything else — every option, ignore comments, exit codes, how it works — is in
[prettier/README.md](../prettier/README.md).

## Security flags

`run`, `test` and `mylang <file>` accept the same flags. With **no** `--allow-*` flag a program
is unrestricted. The first `--allow-*`, or a `permissions` section in
[`mylang.json`](#mylangjson), switches it into a sandbox where everything not allowed is
denied. Permissions given on the command line replace that section rather than add to it;
its limits still apply. A `.js` import is native code, so it needs `--allow-all` or no
flags at all.

| Flag                                                                                                                       | Grants                                                                     |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `--allow-all`, `-A`                                                                                                        | Every permission                                                           |
| `--allow-read [paths]`                                                                                                     | Reading files, optionally only these paths                                 |
| `--allow-write [paths]`                                                                                                    | Writing files, optionally only these paths                                 |
| `--allow-net [hosts]`                                                                                                      | Network access, optionally only these hosts                                |
| `--allow-env [names]`                                                                                                      | Reading and writing environment variables                                  |
| `--allow-process [commands]`                                                                                               | Starting external processes                                                |
| `--deny-private-net`                                                                                                       | Refuse loopback, private and link-local addresses, checked after DNS       |
| `--allow-shell`                                                                                                            | Running commands through a shell (`shell: true`, `os.system`)              |
| `--allow-sys [operations]`                                                                                                 | System introspection (cpus, memory, user)                                  |
| `--allow-worker [paths]`                                                                                                   | Starting workers                                                           |
| `--deny-read`, `--deny-write`, `--deny-net`, `--deny-env`, `--deny-process`, `--deny-shell`, `--deny-sys`, `--deny-worker` | The opposite: refuse that kind of access, optionally for the named targets |

Resource limits, which a program cannot catch its way out of:

| Flag                    | Limit                                          |
| ----------------------- | ---------------------------------------------- |
| `--max-memory <size>`   | Abort above this memory usage (`256MB`)        |
| `--timeout <duration>`  | Abort after this run time (`30s`)              |
| `--max-open-files <n>`  | Most files and watchers held at once           |
| `--max-connections <n>` | Most sockets and servers held at once          |
| `--max-tasks <n>`       | Most tasks and child processes running at once |
| `--max-workers <n>`     | Most worker threads running at once            |
| `--max-depth <n>`       | Deepest call nesting, default 10000; catchable |

`--frozen` refuses any remote import that is not already recorded in `mylang.lock`. Without
it, remote imports used during a run are recorded in `mylang.lock` when the program ends.

`--trace-permissions` prints every permission check to stderr and, when the program ends,
the flags that grant exactly what it used:
`permissions used: --allow-read=./data/users.json --allow-net=api.telegram.org`.

```bash
mylang server.ml --allow-net=localhost --allow-read=./public --max-memory 256MB --timeout 1m
```

> **Reading variables from a program.** Inside a MyLang program use `os.getenv("NAME")` or
> `os.environ()`, both of which need `--allow-env`.

---

## Environment files

`run` (and `mylang <file>`) load environment variables before the program starts. The
`test` command does not.

**Which files.** In order of priority:

1. `--env <files…>` on the command line;
2. the `env` field of `mylang.json`;
3. `./.env`, if it exists.

Each entry is a **file or a directory**. A directory contributes every env file directly
inside it (not its subdirectories): `.env`, `.env.*` and `*.env`, except names ending in
`.example`, `.sample` or `.template`. Within a directory the order is `.env`, then the rest
alphabetically, then `*.local` files last.

**Which value wins.**

- The real environment always wins: `FOO=1 mylang run app.ml` is not overridden by any file.
- Between files, later ones win over earlier ones.
- A listed path that does not exist is an error. A missing default `.env` is not.

```bash
mylang app.ml --env .env .env.local
mylang app.ml --env ./config/env
```

```json
{ "env": [".env", "config/env", ".env.local"] }
```

---

## `mylang.json`

```json
{
  "name": "my-project",
  "version": "1.0.0",
  "description": "A MyLang project",
  "author": "Name <mail@example.com>",
  "license": "MIT",
  "repository": "https://github.com/owner/repo",
  "homepage": "https://example.com",
  "keywords": ["cli"],
  "main": "index.ml",
  "bin": { "tool": "src/tool.ml" },
  "env": [".env", ".env.local"],
  "scripts": {
    "start": "mylang index.ml",
    "dev": "mylang index.ml --watch",
    "format": "mylang prettier --write"
  },
  "dependencies": { "x": "owner:repo@^1.0.0" },
  "devDependencies": {},
  "engines": { "mylang": ">=2.3.0" },
  "prettier": {},
  "permissions": { "allow-read": ["./data"], "allow-net": ["api.example.com"] }
}
```

| Field                             | Used by                                                               |
| --------------------------------- | --------------------------------------------------------------------- |
| `main` (or `entry`)               | The entry file shown by `info`                                        |
| `scripts`                         | `mylang run <name>`                                                   |
| `bin`                             | Commands a package provides, see below                                |
| `env`                             | Default [environment files](#environment-files); a string or an array |
| `dependencies`, `devDependencies` | `mylang install` with no name                                         |
| `engines.mylang`                  | The MyLang versions it runs on; `install`, `update`, `outdated`       |
| `prettier`                        | `mylang prettier`                                                     |
| `permissions`                     | The project's sandbox: [security flags](#security-flags) without `--` |

`mylang.lock` is a separate file, written when a run records remote imports.

### `engines.mylang`

The versions of MyLang a project or a package is written for, as a range the way
`engines.node` is one for npm: `>=2.3.0`, `^2.3.0`, `~2.3`, `2.x`, `>2.0.0 <3`,
`^2 || ^3`, `=2.3.0`.

- `install`, `update` and `outdated` refuse to work on a project whose own range rules out
  the running version.
- A package whose range rules it out is not installed: it is checked after cloning, before
  it replaces anything, so an update to such a version leaves the old one in place.
- `outdated` adds an `Engine` column (`engine` in `--json`) when Wanted or Latest needs
  another MyLang.
- A range that cannot be read is refused rather than ignored.
- `--ignore-engines` installs anyway.

---

## Packages and commands (`bin`)

A package declares its commands in `bin`, as npm does:

```json
{ "bin": "cli.ml" }
```

```json
{ "bin": { "tool": "src/tool.ml", "other": "src/other.ml" } }
```

A string defines one command named after the package. An object defines several.

| Where  | Directory                                       | Created by                         |
| ------ | ----------------------------------------------- | ---------------------------------- |
| Local  | `<project>/.module/.bin/`                       | `mylang install`                   |
| Global | `<MYLANG_HOME>/bin/` (default `~/.mylang/bin/`) | `mylang install -g`, `mylang link` |

Each command is a small launcher (a shell script, or `.cmd` on Windows). A launcher records
which package owns it, so one package never overwrites or removes another package's command.
A name that is already taken is skipped and reported.

**Running a command.**

```bash
mylang exec              # list the commands visible from here
mylang exec tool a b     # run `tool` with arguments
```

`exec` looks in the local bin directory first and then in the global one, and needs no
`PATH` setup. The exit code of the command becomes the exit code of `mylang exec`.

Sandbox flags go **before** the command name and take their values with `=`; everything
after the name reaches the command untouched, so its own `--verbose` or `--allow-net` are
never read as `mylang` options:

```bash
mylang exec --allow-read=./data tool a --flag --verbose b
mylang exec --max-memory=256MB --allow-net=localhost tool
```

The program is started as `mylang run <entry> <sandbox flags> -- <arguments>`. An unknown
flag before the name is an error. The launchers made by `mylang link` put the same `--`
before `"$@"`.
A local command hides a global one of the same name.

To call a command from the shell, add the global bin directory to `PATH`. `install -g`
and `link` print a hint for your platform.

**Developing a package.**

```bash
mylang link      # in the project: expose its own bin commands globally
mylang unlink    # remove them again
```

`link` points the global launchers at the files in your working copy, like `npm link`.

---

## Scripts

Everything after a script's name is passed to the script verbatim, `--allow-*` included
(`mylang run test --allow-net` hands `--allow-net` to the script). For a file, flags after
its name are still `run` options and a misspelt one is `unknown option`; words after `--`
are the program's and are never checked.

```bash
mylang run build
mylang run build -- --release
```

- The script is a shell command, run in the project root with inherited stdio.
- `pre<name>` runs before it and `post<name>` after it. A failing step stops the chain and its
  exit code is returned.
- Arguments after `--` are appended to the script, quoted for the current shell.
- The local and global bin directories are put in front of `PATH`, so scripts can call
  installed commands by name.
- `MYLANG_SCRIPT` is set to the script name.

---

## Testing

`mylang test` runs `*.test.ml` files. With no target it looks in `./test`, then `./tests`,
then the current directory. Files are sorted, so runs are reproducible.

| Option            | Meaning                                                             |
| ----------------- | ------------------------------------------------------------------- |
| `--filter <text>` | Only tests whose full name contains this text                       |
| `--bail`          | Stop at the first failure                                           |
| `--verbose`       | Print every test, not only the failures                             |
| `--jobs <n>`      | Run this many files at once; `auto` picks 2 to 8 from the CPU count |
| `--no-color`      | Plain output                                                        |
| security flags    | Applied to the tests as to any program                              |

With `--jobs` greater than 1, each file runs in its own worker thread (`testWorker.js`) and
its output is printed as one block. The command exits with `1` if any test fails.

---

## REPL

```bash
mylang repl
```

| Command           | What it does                                   |
| ----------------- | ---------------------------------------------- |
| `.help`           | Show the list of commands                      |
| `.exit`           | Leave (or press Ctrl+D)                        |
| `.clear`          | Clear the screen                               |
| `.reset`          | Forget all variables                           |
| `.load <file>`    | Run a file inside the current session          |
| `.save <file>`    | Save the successful inputs of the session      |
| `.history`        | Show the inputs of this session                |
| `.time`           | Toggle execution time display                  |
| `.tokens`, `.ast` | Show the tokens or the syntax tree of an input |

History is kept in `~/.mylang_history` (override with `MYLANG_HISTORY`).

---

## Colour

`--no-colors` (or `--no-color`) turns colour off for the whole run: the CLI, the test runner,
warnings, errors, every library, and the program's own output. It is read and removed from
the arguments before any command sees it. Everything after `--` belongs to the program.

`NO_COLOR` on its own is weaker: the CLI and the test runner stop colouring their own output,
and colours a program prints itself are left alone.

---

## Environment variables

| Variable           | Meaning                                                               |
| ------------------ | --------------------------------------------------------------------- |
| `MYLANG_HOME`      | Global root for packages and commands (default `~/.mylang`)           |
| `MYLANG_HISTORY`   | REPL history file (default `~/.mylang_history`)                       |
| `MYLANG_SCRIPT`    | Set for the scripts started by `mylang run <name>`                    |
| `MYLANG_NO_COLORS` | Set to `1` by `--no-colors`; inherited by workers and child processes |
| `NO_COLOR`         | Standard switch, see [Colour](#colour)                                |

---

## Exit codes

| Code | When                                                                               |
| ---- | ---------------------------------------------------------------------------------- |
| `0`  | Success                                                                            |
| `1`  | A program failed, a test failed, a command failed, or a resource limit was reached |
| `2`  | `mylang prettier` could not run (as opposed to `1` for files that need formatting) |

`mylang exec` returns the exit code of the command it ran. A resource limit
(`--max-memory`, `--timeout`, …) ends the process immediately.
