// Prove the formatter's promises on everything in this repository.
//
//   node tools/check-prettier.js               every .ml file and every documented example
//   node tools/check-prettier.js --run-suite   ...then format a copy of the test suite and run it
//
// For each source, under the default settings, under a deliberately unusual set (tabs,
// single quotes, a 40-column width, no blank lines, CRLF) and with `wrap: "preserve"`, it
// checks that:
//
//   - the result lexes to exactly the same tokens as the original (nothing but whitespace
//     moved, and no "(" moved onto or off the line of what it could call)
//   - formatting the result again changes nothing (idempotent)
//   - streaming the source one byte at a time, and seven at a time, gives the same result
//     as formatting it whole (no token is ever split by a chunk boundary)
//   - reshaped first - every bracket group broken (a 1-column width) or joined (a
//     1000-column width) - and then formatted, it still means the same and is still
//     idempotent: joining and breaking groups always settles
const fs = require("node:fs");
const { readText } = require("./text");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const { formatText, createFormatStream } = require(
  path.join(root, "dist/prettier/index"),
);
const { verifyEquivalent } = require(
  path.join(root, "dist/prettier/core/verify"),
);
const { DefaultOptions } = require(
  path.join(root, "dist/prettier/config/constants"),
);
const { Lexer } = require(path.join(root, "dist/src/lexer/Lexer"));

const UNUSUAL = {
  ...DefaultOptions,
  quote: "single",
  useTabs: true,
  printWidth: 40,
  bracketSpacing: false,
  maxBlankLines: 0,
  endOfLine: "crlf",
};

const PRESERVE = { ...DefaultOptions, wrap: "preserve" };

function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", ".git"].includes(entry.name)) continue;

    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) yield* files(full);
    else yield full;
  }
}

function sources() {
  const out = [];

  for (const file of files(root)) {
    const name = path.relative(root, file);

    if (file.endsWith(".ml")) out.push([name, fs.readFileSync(file, "utf8")]);

    if (file.endsWith(".md")) {
      const text = readText(file);
      let index = 0;

      for (const match of text.matchAll(
        /```(ml|mylang2|mylang)\n([\s\S]*?)```/g,
      )) {
        out.push([`${name} (example ${++index})`, match[2]]);
      }
    }
  }

  return out;
}

function streamed(text, size, options) {
  return new Promise((resolve, reject) => {
    const stream = createFormatStream(options);
    let out = "";

    stream.on("data", (chunk) => (out += chunk));
    stream.on("end", () => resolve(out));
    stream.on("error", reject);

    const bytes = Buffer.from(text);

    for (let i = 0; i < bytes.length; i += size)
      stream.write(bytes.subarray(i, i + size));

    stream.end();
  });
}

async function main() {
  const all = sources();
  const failures = [];
  let checked = 0;
  let skipped = 0;

  for (const [name, source] of all) {
    // a source the language itself refuses (a fixture that is meant to fail) proves nothing
    if (new Lexer(source).analyze().errors.length > 0) {
      skipped++;
      continue;
    }

    checked++;

    for (const [label, options] of [
      ["default", DefaultOptions],
      ["unusual", UNUSUAL],
      ["preserve", PRESERVE],
    ]) {
      let formatted;

      try {
        formatted = formatText(source, options);
      } catch (error) {
        failures.push(`${name} [${label}]: threw ${error.message}`);
        continue;
      }

      const problem = verifyEquivalent(source, formatted);

      if (problem) failures.push(`${name} [${label}]: ${problem}`);

      if (formatText(formatted, options) !== formatted) {
        failures.push(
          `${name} [${label}]: formatting twice is not the same as once`,
        );
      }

      for (const width of [1, 1000]) {
        if (options === PRESERVE) break;

        const reshaped = formatText(
          formatText(source, { ...options, printWidth: width }),
          options,
        );
        const changed = verifyEquivalent(source, reshaped);

        if (changed)
          failures.push(`${name} [${label}, reshaped at ${width}]: ${changed}`);
        else if (formatText(reshaped, options) !== reshaped)
          failures.push(
            `${name} [${label}, reshaped at ${width}]: not idempotent`,
          );
      }

      for (const size of [1, 7]) {
        if ((await streamed(source, size, options)) !== formatted) {
          failures.push(
            `${name} [${label}]: streamed in ${size}-byte pieces differs`,
          );
          break;
        }
      }
    }
  }

  console.log(
    `${checked} sources checked three ways each, ${skipped} skipped (refused by the lexer), ${failures.length} problems\n`,
  );

  for (const failure of failures) console.log(failure);

  if (failures.length > 0) process.exitCode = 1;

  if (process.argv.includes("--run-suite") && failures.length === 0) runSuite();
}

/** Copy the project, format its test suite, and run the suite there. */
function runSuite() {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "mylang-prettier-suite-"));

  console.log(
    `formatting a copy of the test suite in ${copy} and running it...`,
  );

  fs.cpSync(root, copy, {
    recursive: true,
    filter: (source) =>
      !source.includes(`${path.sep}node_modules`) &&
      !source.includes(`${path.sep}.git`),
  });
  // a junction needs no administrator rights on Windows; elsewhere the type is ignored
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(copy, "node_modules"),
    "junction",
  );

  const cli = path.join(copy, "dist/bin/index.js");
  const targets = [
    "test/language",
    "test/library",
    "test/integration",
    "test/tools",
    "test/index.ml",
  ];

  // the formatter's own fixtures are meant to be unformatted, so they are left as they are
  execFileSync(
    "node",
    [cli, "prettier", ...targets, "--write", "--no-config", "--no-colors"],
    {
      cwd: copy,
      stdio: "inherit",
    },
  );

  execFileSync("node", ["index.js"], {
    cwd: copy,
    stdio: "inherit",
    env: { ...process.env, NO_COLOR: "1" },
  });

  fs.rmSync(copy, { recursive: true, force: true });
}

main();
