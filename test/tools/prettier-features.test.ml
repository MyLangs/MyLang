import "core:test" as { describe, test, beforeEach, assert, finish };
import "core:fs";
import "core:path";
import "core:os";
import "core:strings";
import "core:json";
import "core:arrays";
import "core:objects";
import "core:bytes";
import "./cli.ml" as cli;

// `mylang prettier`: the language's constructs, bracket groups, Markdown, other files
// through Prettier, overrides, pragmas and the grouped output.

var fixtures = path.resolve("test", "fixtures", "prettier");
var dir = path.join(os.tmpdir(), "mylang-tools-prettier-features");

func freshDir() {
  fs.FSUtils().removeDir(dir);
  fs.FSUtils().ensureDir(dir);
}

func put(name, text) {
  var file = path.join(dir, name);

  fs.FSUtils().ensureDir(path.dirname(file));
  fs.writeFile(file, text);

  return file;
}

func read(name) { return fs.readFile(path.join(dir, name)).toString(); }

func fixture(name) { return fs.readFile(path.join(fixtures, name)).toString(); }

func formatMarkdown(text, flags) {
  freshDir();
  put("doc.md", text);

  var args = ["prettier", "doc.md", "--no-config"];

  for (var flag in flags) { args[length(args)] = flag; }

  return cli.mylang(args, { cwd: dir }).out;
}

func project(settings) {
  put("mylang.json", json.stringify({ name: "fmt-test", prettier: settings }, nil, 2) + "\n");
}

func format(source, flags) {
  var args = ["prettier", "--stdin", "--no-config"];

  for (var flag in flags || []) { args[length(args)] = flag; }

  return cli.mylang(args, { input: source }).out;
}

// formatting `name` gives `expected`, and formatting that again changes nothing
func expectFixture(name, expected) {
  freshDir();
  put(name, fixture(name));

  var once = cli.mylang(["prettier", name, "--no-config", "--no-external"], { cwd: dir });

  assert.equal(once.code, 0);
  assert.equal(once.out, fixture(expected));

  put("again-" + name, once.out);

  var twice = cli.mylang(["prettier", "again-" + name, "--no-config", "--no-external"], { cwd: dir });

  assert.equal(twice.out, once.out);
}

describe("prettier: every construct of the language", func() {
  test("constructs.ml comes out as constructs.expected.ml, and stays so", func() {
    expectFixture("constructs.ml", "constructs.expected.ml");
  });

  test("the formatted program prints exactly what the original printed", func() {
    freshDir();
    put("before.ml", fixture("constructs.ml"));
    put("after.ml", fixture("constructs.expected.ml"));

    var before = cli.mylang(["run", "before.ml"], { cwd: dir });
    var after = cli.mylang(["run", "after.ml"], { cwd: dir });

    assert.equal(before.code, 0);
    assert.equal(after.out, before.out);
  });

  test("--verify proves it", func() {
    freshDir();
    put("c.ml", fixture("constructs.ml"));
    put("b.ml", fixture("brackets.ml"));

    var result = cli.mylang(["prettier", "--verify", "--no-config", "c.ml", "b.ml"], { cwd: dir });

    assert.equal(result.code, 0);
    assert.equal(result.err, "");
  });

  test("a line after ?? or ??= is a continuation", func() {
    assert.equal(format("var a = b\n?? c;\nd ??=\ne;\n"), "var a = b\n  ?? c;\nd ??=\n  e;\n");
  });

  test("the statements under a case label sit one level deeper", func() {
    assert.equal(
      format("match (x) {\ncase 1:\nf();\ndefault: {\ng();\n}\n}\n"),
      "match (x) {\n  case 1:\n    f();\n  default: {\n    g();\n  }\n}\n"
    );
  });

  test("else, catch and finally join the brace before them", func() {
    assert.equal(
      format("if (a) {\nf();\n}\nelse {\ng();\n}\ntry {\nh();\n}\n// why\ncatch (e) {\n}\n"),
      "if (a) {\n  f();\n} else {\n  g();\n}\ntry {\n  h();\n}\n// why\ncatch (e) {\n}\n"
    );
  });
});

describe("prettier: bracket groups", func() {
  test("brackets.ml comes out as brackets.expected.ml, and stays so", func() {
    expectFixture("brackets.ml", "brackets.expected.ml");
  });

  test("a group that fits is joined onto one line", func() {
    assert.equal(format("f(\n  1,\n  2\n);\n"), "f(1, 2);\n");
  });

  test("a trailing comma keeps a group one item per line", func() {
    assert.equal(format("var a = [1, 2,];\n"), "var a = [\n  1,\n  2,\n];\n");
  });

  test("( at the start of a line is never joined to the line before", func() {
    assert.equal(format("f(\n  g\n  (1)\n);\n"), "f(\n  g\n  (1)\n);\n");
  });

  test("a block inside a group keeps its lines", func() {
    var source = "f(\n  func() {\n    return 1;\n  }\n);\n";

    assert.equal(format(source), source);
  });

  test("wrap: preserve keeps every line break the author wrote", func() {
    assert.equal(format("f(\n1,\n2\n);\n", ["--wrap", "preserve"]), "f(\n  1,\n  2\n);\n");
  });
});

describe("prettier: long lines and bodies without braces", func() {
  test("layout.ml comes out as layout.expected.ml, and stays so", func() {
    expectFixture("layout.ml", "layout.expected.ml");
  });

  test("blocks.ml comes out as blocks.expected.ml, and stays so", func() {
    expectFixture("blocks.ml", "blocks.expected.ml");
  });

  test("a block that fits on its line is left there", func() {
    var source = "func f(a) { log(a); return a; }\n";

    assert.equal(format(source), source);
  });

  test("a half laid out block keeps its lines with --wrap preserve", func() {
    var source = "func f() { a();\n  b(); }\n";

    assert.equal(format(source, ["--wrap", "preserve"]), source);
    assert.equal(format(source), "func f() {\n  a();\n  b();\n}\n");
  });

  test("the header of a for is not taken for statements", func() {
    assert.equal(
      format("for (var i = 0; i < 10; i++) { a(i); }\n", ["--print-width", "30"]),
      "for (var i = 0; i < 10; i++) {\n  a(i);\n}\n"
    );
  });

  test("an else lines up with the if it belongs to", func() {
    assert.equal(
      format("if(a)\nif(b)\nc();\nelse\nd();\nelse\ne();\nf();\n"),
      "if (a)\n  if (b)\n    c();\n  else\n    d();\nelse\n  e();\nf();\n"
    );
  });

  test("a condition broken by hand lines up with --wrap preserve", func() {
    var source = "if (\n  a &&\n  b\n)\n  c();\n";

    assert.equal(format(source, ["--wrap", "preserve"]), source);
  });

  test("an object on a short line is left alone", func() {
    assert.equal(format("f({ a: 1,\n b: 2 });\n"), "f({ a: 1, b: 2 });\n");
    assert.equal(format("f({\n  a: 1\n});\n"), "f({\n  a: 1\n});\n");
  });
});

describe("prettier: what is never touched", func() {
  beforeEach(freshDir);

  test("a file of an unknown kind is skipped, even when it is named", func() {
    var text = "Hello   world ,  text\n   indented( a )\n";

    put("LICENSE.txt", text);
    put("a.ml", "var  a=1;\n");

    var result = cli.mylang(["prettier", "--write", "*", "--no-config"], { cwd: dir });

    assert.equal(result.code, 0);
    assert.includes(result.err, "[skip] LICENSE.txt");
    assert.equal(read("LICENSE.txt"), text);
    assert.equal(read("a.ml"), "var a = 1;\n");
    assert.equal(cli.mylang(["prettier", "LICENSE.txt"], { cwd: dir }).code, 2);
  });

  test("a file that is not UTF-8 is refused, not rewritten", func() {
    var file = put("bad.ml", bytes.Bytes([118, 32, 32, 255, 10]));
    var result = cli.mylang(["prettier", "--write", "bad.ml", "--no-config"], { cwd: dir });

    assert.equal(result.code, 2);
    assert.includes(result.err, "bad.ml: not a UTF-8 text file");
    assert.equal(fs.readFile(file).length, 5);
  });

  test("installed modules at any depth, and what .gitignore lists", func() {
    put("packages/a/node_modules/lib/index.ml", "var  a=1;\n");
    put("build/out.ml", "var  a=1;\n");
    put("src/generated.ml", "var  a=1;\n");
    put("src/kept.generated.ml", "var  a=1;\n");
    put(".gitignore", "# output\nbuild/\n*generated.ml\n");
    put("src/.gitignore", "!kept.generated.ml\n");

    var result = cli.mylang(["prettier", "-l", "--no-config"], { cwd: dir });

    assert.equal(result.out, "src/kept.generated.ml\n");
  });

  test(".gitignore is not asked with --no-gitignore, or \"gitignore\": false", func() {
    put(".gitignore", "build/\n");
    put("build/out.ml", "var  a=1;\n");
    put("node_modules/lib/index.ml", "var  a=1;\n");

    var asked = cli.mylang(["prettier", "-l", "--no-config"], { cwd: dir });
    var flag = cli.mylang(["prettier", "-l", "--no-config", "--no-gitignore"], { cwd: dir });

    assert.equal(asked.code, 2);
    assert.equal(flag.out, "build/out.ml\n");

    project({ gitignore: false, external: false });

    var option = cli.mylang(["prettier", "-l"], { cwd: dir });

    assert.equal(option.out, "build/out.ml\n");
  });
});

describe("prettier: many files at once", func() {
  beforeEach(freshDir);

  test("threads report what one thread does, in the same order", func() {
    for (var i = 10; i < 50; i++) {
      put($"f{i}.json", i % 2 == 0 ? "{\"a\":1}" : "{ \"a\": 1 }\n");
    }
    put("f30.json", "{ oops");

    var one = cli.mylang(["prettier", "--check", "--no-config", "--jobs", "1"], { cwd: dir });
    var many = cli.mylang(["prettier", "--check", "--no-config", "--jobs", "3"], { cwd: dir });

    assert.equal(many.code, 2);
    assert.includes(many.err, "[error] f30.json:");
    assert.equal(many.out, one.out);
    assert.equal(many.err, one.err);

    var written = cli.mylang(["prettier", "--write", "--no-config"], { cwd: dir });

    assert.includes(written.out, "19 of 40 files formatted");
    assert.equal(read("f48.json"), "{ \"a\": 1 }\n");
    assert.equal(read("f30.json"), "{ oops");
  });

  test("--jobs takes a whole number", func() {
    assert.equal(cli.mylang(["prettier", "--check", "--jobs", "x"], { cwd: dir }).code, 2);
  });
});

describe("prettier: --cache", func() {
  beforeEach(freshDir);

  var cacheFile = ".mylang/cache/prettier.json";

  func check(flags) {
    return cli.mylang(arrays.concat(["prettier", "--check", "--cache"], flags), { cwd: dir });
  }

  func cached() { return arrays.join(objects.keys(json.parse(read(cacheFile))), ","); }

  test("remembers the files found formatted, and only those", func() {
    put("good.ml", "var a = 1;\n");
    put("bad.ml", "var  a=1;\n");
    put("broken.ml", "var s = \"open\n");
    put("noted.ml", "// @mylang/prettier-ignore\nvar  a=1;\n");

    for (var i = 0; i < 2; i++) {
      var result = check(["--no-config"]);

      assert.equal(result.code, 2);
      assert.includes(result.out, "[warn] bad.ml");
      assert.includes(result.err, "[error] broken.ml:1:");
      assert.includes(result.err, "[skip] noted.ml: file ignored");
      assert.equal(cached(), "good.ml");
    }
  });

  test("a changed file, or changed options, are looked at again", func() {
    put("a.ml", "f() {\n  a;\n}\n");

    assert.equal(check([]).code, 0);
    assert.equal(check([]).code, 0);
    assert.equal(check(["--indent", "4"]).code, 1);

    put("a.ml", "f() {\n a;\n}\n");
    assert.equal(check([]).code, 1);
  });

  test("a damaged cache is done without, and \"cache\": true needs no flag", func() {
    project({ cache: true, external: false });
    put("a.ml", "var  a=1;\n");
    put(cacheFile, "{ oops");

    assert.equal(cli.mylang(["prettier", "--write"], { cwd: dir }).code, 0);
    assert.equal(read("a.ml"), "var a = 1;\n");
    assert.equal(cli.mylang(["prettier", "--check"], { cwd: dir }).code, 0);
    assert.includes(cached(), "a.ml");
  });
});

describe("prettier: small kindnesses", func() {
  beforeEach(freshDir);

  test("a misspelt option is answered with the one meant", func() {
    project({ indnet: 4 });

    var result = cli.mylang(["prettier", "--check"], { cwd: dir });

    assert.equal(result.code, 2);
    assert.includes(result.err, "did you mean 'indent'?");
  });

  test("an unknown flag is an error (2), not a file that needs formatting (1)", func() {
    assert.equal(cli.mylang(["prettier", "--chek"], { cwd: dir }).code, 2);
  });

  test("--stdin-filepath formats the input as that file would be", func() {
    project({ overrides: [{ files: "*.test.ml", options: { indent: 4 } }] });

    var json = cli.mylang(["prettier", "--stdin-filepath", "a.json"], { cwd: dir, input: "{\"a\":1}" });
    var test = cli.mylang(["prettier", "--stdin-filepath", "a.test.ml"], { cwd: dir, input: "f(){\na;\n}" });
    var other = cli.mylang(["prettier", "--stdin-filepath", "a.txt"], { cwd: dir, input: "a  b" });

    assert.equal(json.out, "{ \"a\": 1 }\n");
    assert.equal(test.out, "f() {\n    a;\n}\n");
    assert.equal(other.out, "a  b");
  });

  test("a kept Markdown block is reported at the line it has in the file", func() {
    put("a.md", "# T\ntext\n```ml\nvar s = \"open\n```\n");

    var result = cli.mylang(["prettier", "-l", "a.md", "--no-config"], { cwd: dir });

    assert.includes(result.err, "a.md:3: code block kept as written");
  });
});

describe("prettier: Markdown", func() {
  test("the ```ml blocks of a Markdown file are formatted, nothing else", func() {
    expectFixture("guide.md", "guide.expected.md");
  });

  test("a block that does not lex is kept, and said so", func() {
    freshDir();
    put("bad.md", "```ml\nvar s = \"open\n```\n");

    var result = cli.mylang(["prettier", "-l", "bad.md", "--no-config", "--no-external"], { cwd: dir });

    assert.equal(result.code, 0);
    assert.includes(result.err, "bad.md:1: code block kept as written");
  });

  test("```ml inside a ````markdown block is formatted", func() {
    var source = "````markdown\n```ml\nvar  x=f( 1,2 );\n```\n````\n";
    var expected = "````markdown\n```ml\nvar x = f(1, 2);\n```\n````\n";

    assert.equal(formatMarkdown(source, ["--no-external"]), expected);
    assert.equal(formatMarkdown(source, []), expected);
  });

  test("```ml inside a ```markdown block: the fences pair up", func() {
    var source = "```markdown\n```ml\nvar  x=f( 1,2 );\n```\n```\n";

    assert.equal(
      formatMarkdown(source, ["--no-external"]),
      "```markdown\n```ml\nvar x = f(1, 2);\n```\n```\n"
    );
    // Prettier would read it as two blocks: the outer fence grows first
    assert.equal(formatMarkdown(source, []), "````markdown\n```ml\nvar x = f(1, 2);\n```\n````\n");
  });

  test("Markdown blocks nest at any depth, and stay put on a second run", func() {
    var source = "````markdown\n```markdown\n```ml\nif(a){b( );}\n```\n```\n````\n";
    var once = formatMarkdown(source, []);

    assert.equal(once, "`````markdown\n````markdown\n```ml\nif (a) { b(); }\n```\n````\n`````\n");
    assert.equal(formatMarkdown(once, []), once);
    assert.equal(
      formatMarkdown(source, ["--no-external"]),
      "````markdown\n```markdown\n```ml\nif (a) { b(); }\n```\n```\n````\n"
    );
  });

  test("a broken block inside a Markdown block is reported at its own line", func() {
    freshDir();
    put("bad.md", "# T\n\n```markdown\ntext\n\n```ml\nvar s = \"open\n```\n```\n");

    var result = cli.mylang(["prettier", "-l", "bad.md", "--no-config", "--no-external"], { cwd: dir });

    assert.includes(result.err, "bad.md:6: code block kept as written");
  });

  test("--no-markdown leaves Markdown alone", func() {
    freshDir();
    put("a.md", "```ml\nvar  x=1;\n```\n");

    var result = cli.mylang(
      ["prettier", "-l", "a.md", "--no-config", "--no-external", "--no-markdown"],
      { cwd: dir }
    );

    assert.equal(result.out, "");
  });
});

describe("prettier: other files go to Prettier", func() {
  beforeEach(freshDir);

  test("JSON and JavaScript are formatted with the settings of mylang.json", func() {
    project({ indent: 4, quote: "single" });
    put("data.json", '{"a":1,"b":[\n1,2]}');
    put("code.js", 'const a={b:"c"}');

    var result = cli.mylang(["prettier", "--write", "data.json", "code.js"], { cwd: dir });

    assert.equal(result.code, 0);
    assert.equal(read("data.json"), '{ "a": 1, "b": [1, 2] }\n');
    assert.equal(read("code.js"), "const a = { b: 'c' };\n");
  });

  test("a directory hands Prettier what it knows and passes over the rest", func() {
    put("a.ml", "var  x=1;\n");
    put("b.json", '{"a":1}');
    put("c.txt", "anything   at all");

    var result = cli.mylang(["prettier", "-l", ".", "--no-config"], { cwd: dir });

    assert.includes(result.out, "a.ml");
    assert.includes(result.out, "b.json");
    assert.notIncludes(result.out, "c.txt");
  });

  test("--no-external formats MyLang only", func() {
    put("a.ml", "var  x=1;\n");
    put("b.json", '{"a":1}');

    var result = cli.mylang(["prettier", "-l", ".", "--no-config", "--no-external"], { cwd: dir });

    assert.equal(strings.trim(result.out), "a.ml");
  });

  test("Prettier's own options come from external", func() {
    project({ external: { semi: false } });
    put("code.js", "const a = 1;\n");

    var result = cli.mylang(["prettier", "code.js"], { cwd: dir });

    assert.equal(result.out, "const a = 1\n");
  });

  test("a syntax error in a JSON file is reported with its position", func() {
    put("bad.json", '{"a": }');

    var result = cli.mylang(["prettier", "--check", "bad.json", "--no-config"], { cwd: dir });

    assert.equal(result.code, 2);
    assert.includes(result.err, "bad.json:1:");
  });
});

describe("prettier: overrides", func() {
  beforeEach(freshDir);

  test("an override applies to the files it names, in order", func() {
    project({
      indent: 2,
      overrides: [
        { files: "legacy/**", options: { indent: 4 } },
        { files: "*.test.ml", excludeFiles: "keep.test.ml", options: { quote: "single" } }
      ]
    });
    put("a.ml", 'func f(){\nreturn "x";\n}\n');
    put("legacy/b.ml", 'func f(){\nreturn "x";\n}\n');
    put("c.test.ml", 'var s = "x";\n');
    put("keep.test.ml", 'var s = "x";\n');

    cli.mylang(["prettier", "--write", "."], { cwd: dir });

    assert.equal(read("a.ml"), 'func f() {\n  return "x";\n}\n');
    assert.equal(read("legacy/b.ml"), 'func f() {\n    return "x";\n}\n');
    assert.equal(read("c.test.ml"), "var s = 'x';\n");
    assert.equal(read("keep.test.ml"), 'var s = "x";\n');
  });

  test("a flag beats an override", func() {
    project({ overrides: [{ files: "*.ml", options: { indent: 4 } }] });
    put("a.ml", "func f(){\nreturn 1;\n}\n");

    var result = cli.mylang(["prettier", "a.ml", "--indent", "3"], { cwd: dir });

    assert.equal(result.out, "func f() {\n   return 1;\n}\n");
  });

  test("a malformed override is an error", func() {
    project({ overrides: [{ files: "*.ml", options: { indnet: 4 } }] });
    put("a.ml", "var x = 1;\n");

    var result = cli.mylang(["prettier", "a.ml"], { cwd: dir });

    assert.equal(result.code, 2);
    assert.includes(result.err, "unknown prettier option 'indnet'");
  });
});

describe("prettier: pragmas", func() {
  beforeEach(freshDir);

  test("--require-pragma formats only files that ask for it", func() {
    put("with.ml", "// @format\nvar  x=1;\n");
    put("doc.ml", "/**\n * A library.\n * @prettier\n */\nvar  x=1;\n");
    put("without.ml", "var  x=1;\n");

    var result = cli.mylang(["prettier", "--write", "--require-pragma", "."], { cwd: dir });

    assert.equal(result.code, 0);
    assert.equal(read("with.ml"), "// @format\nvar x = 1;\n");
    assert.equal(read("doc.ml"), "/**\n * A library.\n * @prettier\n */\nvar x = 1;\n");
    assert.equal(read("without.ml"), "var  x=1;\n");
  });

  test("--insert-pragma adds it once", func() {
    var once = format("var  x=1;\n", ["--insert-pragma"]);

    assert.equal(once, "// @format\n\nvar x = 1;\n");
    assert.equal(format(once, ["--insert-pragma"]), once);
  });

  test("--insert-pragma leaves an empty file empty", func() {
    assert.equal(format("\n\n", ["--insert-pragma"]), "");
  });
});

describe("prettier: output", func() {
  beforeEach(freshDir);

  test("--output grouped gathers the files by their kind", func() {
    put("a.ml", "var  x=1;\n");
    put("b.ml", "var x = 1;\n");
    put("c.json", '{"a":1}');

    var result = cli.mylang(
      ["prettier", "--check", ".", "--no-config", "--output", "grouped", "--no-colors"],
      { cwd: dir }
    );

    assert.equal(result.code, 1);
    assert.includes(result.out, "[warn] JSON: 1 of 1 file not formatted\n[warn]   c.json\n");
    assert.includes(result.out, "[warn] MyLang: 1 of 2 files not formatted\n[warn]   a.ml\n");
  });

  test("output: grouped in mylang.json does the same for --write", func() {
    project({ output: "grouped", external: false });
    put("a.ml", "var  x=1;\n");

    var result = cli.mylang(["prettier", "--write", ".", "--no-colors"], { cwd: dir });

    assert.includes(result.out, "MyLang: 1 of 1 file formatted\n  a.ml formatted\n");
  });

  test("--list-different stays a plain list of names", func() {
    put("a.ml", "var  x=1;\n");

    var result = cli.mylang(["prettier", "-l", ".", "--no-config", "--output", "grouped"], { cwd: dir });

    assert.equal(result.out, "a.ml\n");
  });
});

finish("tools: prettier features");
