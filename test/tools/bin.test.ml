import "core:test" as { describe, test, beforeEach, assert, finish };
import "core:fs";
import "core:path";
import "core:os";
import "core:json";
import "core:arrays";
import "core:strings";
import "./cli.ml" as cli;

// Command-line flags in every position: before and after the file, before and after
// `run`, with `--` and in `exec`. A probe program reports which permissions it was given,
// so a flag that was misread (a value taken from the file name, a deny that did nothing)
// shows up as a different line of output.

var root = path.join(os.tmpdir(), "mylang-tools-flags");
var home = path.join(root, "home");
var proj = path.join(root, "proj");

var ALL = "RAN,read,write,env";

func write(name, text) { fs.writeFile(path.join(proj, name), text); }

func fresh() {
  var utils = fs.FSUtils();

  utils.removeDir(root);
  utils.ensureDir(home);
  utils.ensureDir(path.join(proj, "t"));

  write("data.txt", "data");
  write(".one.env", "MYLANG_FLAGS_ONE=1\n");
  write("spin.ml", "while (true) { var x = 1; }\n");
  write("app.ml", "import \"core:coreio\";\nimport \"core:fs\";\nimport \"core:os\";\n" +
    "var out = \"RAN\";\n" +
    "try { fs.readFile(\"./data.txt\"); out = out + \",read\"; } catch (e) {}\n" +
    "try { fs.writeFile(\"./out.txt\", \"x\"); out = out + \",write\"; } catch (e) {}\n" +
    "try { os.getenv(\"HOME\"); out = out + \",env\"; } catch (e) {}\n" +
    "coreio.print(out);\n");
  write("t/a.test.ml", "import \"core:test\" as { describe, test, assert, finish };\nimport \"core:fs\";\n" +
    "describe(\"probe\", func() { test(\"reads\", func() { assert.isTrue(fs.exists(\"./data.txt\")); }); });\n" +
    "finish(\"probe\");\n");
  write("mylang.json", json.stringify({
    name: "flags",
    version: "1.0.0",
    bin: { tool: "app.ml" },
    scripts: { echoargs: "echo" }
  }));
}

func run(args) { return cli.mylang(args, { cwd: proj, env: { MYLANG_HOME: home } }); }

func plain(text) { return strings.replaceAll(text, "\"", ""); }

// what the probe reported, as the single line it prints
func probe(args) { return strings.trim(run(args).out); }

// the same flags in the five places they can be written around the file
func layouts(flags) {
  return [
    ["flag, file", arrays.concat(flags, ["app.ml"])],
    ["file, flag", arrays.concat(["app.ml"], flags)],
    ["run, file, flag", arrays.concat(["run", "app.ml"], flags)],
    ["run, flag, file", arrays.concat(["run"], flags, ["app.ml"])],
    ["flag, run, file", arrays.concat(flags, ["run", "app.ml"])]
  ];
}

func expectLayouts(flags, expected) {
  var places = layouts(flags);

  for (var i = 0; i < length(places); i++) {
    var place = places[i];
    var argv = place[1];

    test(strings.join(flags, " ") + " (" + place[0] + ")", func() {
      assert.equal(probe(argv), expected);
    });
  }
}

describe("flags: permissions in every position", func() {
  beforeEach(fresh);

  expectLayouts([], ALL);
  expectLayouts(["--allow-read"], "RAN,read");
  expectLayouts(["--allow-read=./data.txt"], "RAN,read");
  expectLayouts(["--allow-read=./other"], "RAN");
  expectLayouts(["--allow-write"], "RAN,write");
  expectLayouts(["--allow-env"], "RAN,env");
  expectLayouts(["--allow-env=HOME"], "RAN,env");
  expectLayouts(["--allow-read", "--allow-write"], "RAN,read,write");
  expectLayouts(["-A"], ALL);
  expectLayouts(["--deny-read"], "RAN,write,env");
  expectLayouts(["--deny-write"], "RAN,read,env");
  expectLayouts(["--deny-env"], "RAN,read,write");
  expectLayouts(["-A", "--deny-write"], "RAN,read,env");
  expectLayouts(["--allow-net"], "RAN");
});

describe("flags: values, lists and limits", func() {
  beforeEach(fresh);

  test("a list grants exactly its entries", func() {
    assert.equal(probe(["--allow-read=./nope,./data.txt", "app.ml"]), "RAN,read");
    assert.equal(probe(["--allow-read=./nope,./x", "app.ml"]), "RAN");
    assert.equal(probe(["--deny-read=./data.txt", "app.ml"]), "RAN,write,env");
    assert.equal(probe(["--deny-read=./other", "app.ml"]), ALL);
  });

  test("--allow-read= with nothing after the = is the bare switch", func() {
    assert.equal(probe(["--allow-read=", "app.ml"]), "RAN,read");
  });

  test("deny wins over allow", func() {
    assert.equal(probe(["--allow-read", "--deny-read", "app.ml"]), "RAN");
  });

  test("a bare flag never takes the file or the command as its value", func() {
    assert.equal(probe(["--deny-read", "run", "app.ml"]), "RAN,write,env");
    assert.equal(probe(["--allow-read", "app.ml"]), "RAN,read");
    assert.equal(probe(["run", "--allow-read", "app.ml"]), "RAN,read");
  });

  test("flags that need a value accept it as the next word", func() {
    assert.equal(probe(["--max-memory", "512MB", "app.ml"]), ALL);
    assert.equal(probe(["--timeout", "30s", "app.ml"]), ALL);
    assert.equal(probe(["--max-memory=512MB", "--timeout=30s", "app.ml"]), ALL);
  });

  test("a missing or invalid value is an error and the program does not run", func() {
    var flags = [["app.ml", "--max-memory"], ["--max-memory=abc", "app.ml"], ["--timeout=abc", "app.ml"]];

    for (var i = 0; i < length(flags); i++) {
      var result = run(flags[i]);

      assert.notEqual(result.code, 0);
      assert.notIncludes(result.out, "RAN");
    }
  });

  test("--timeout stops a program that never ends", func() {
    var result = run(["--timeout=500ms", "spin.ml"]);

    assert.notEqual(result.code, 0);
  });

  test("--allow-all and -A work anywhere and with --no-colors", func() {
    var argvs = [
      ["-A", "app.ml"], ["app.ml", "-A"], ["run", "-A", "app.ml"], ["-A", "run", "app.ml"],
      ["--allow-all", "run", "app.ml"], ["--no-colors", "-A", "app.ml"],
      ["app.ml", "--no-colors"], ["--no-color", "app.ml"]
    ];

    for (var i = 0; i < length(argvs); i++) {
      assert.equal(probe(argvs[i]), ALL);
    }
  });
});

describe("flags: unknown flags and the program's own words", func() {
  beforeEach(fresh);

  test("an unknown flag is an error wherever it stands", func() {
    var argvs = [["app.ml", "--bogus"], ["--bogus", "app.ml"], ["run", "--bogus", "app.ml"],
                 ["run", "app.ml", "--bogus"], ["app.ml", "-z"]];

    for (var i = 0; i < length(argvs); i++) {
      var result = run(argvs[i]);

      assert.notEqual(result.code, 0);
      assert.includes(result.err, "unknown option");
      assert.notIncludes(result.out, "RAN");
    }
  });

  test("words after -- are never read as flags", func() {
    assert.equal(probe(["app.ml", "--", "--bogus", "-z", "--allow-net"]), ALL);
    assert.equal(probe(["run", "app.ml", "--", "a", "--allow-net"]), ALL);
    assert.equal(probe(["--allow-read", "app.ml", "--", "--allow-write"]), "RAN,read");
  });

  test("a missing file and a missing script are errors", func() {
    assert.notEqual(run(["nope.ml"]).code, 0);

    var result = run(["run", "nope"]);

    assert.notEqual(result.code, 0);
    assert.includes(result.err, "not found");
  });

  test("--env works before and after the file, with = and with a sandbox", func() {
    var argvs = [
      ["--env", ".one.env", "app.ml"], ["app.ml", "--env", ".one.env"], ["run", "--env", ".one.env", "app.ml"],
      ["--env=.one.env", "app.ml"], ["--env", ".one.env", "run", "app.ml"],
      ["--env", ".one.env", "--allow-env", "app.ml"], ["--allow-env", "--env", ".one.env", "app.ml"]
    ];

    for (var i = 0; i < length(argvs); i++) {
      assert.includes(probe(argvs[i]), "RAN");
    }
  });
});

describe("flags: scripts", func() {
  beforeEach(fresh);

  test("a script gets flags, bare or not, as its own words", func() {
    assert.includes(plain(run(["run", "echoargs", "--allow-read", "x"]).out), "--allow-read x");
    assert.includes(plain(run(["run", "echoargs", "--whatever", "-x", "y"]).out), "--whatever -x y");
  });

  test("flags before the script name are mylang's and do not eat the name", func() {
    var result = run(["run", "--allow-read", "echoargs", "z"]);

    assert.equal(result.code, 0);
    assert.includes(plain(result.out), "z");
  });

  test("run without a target lists the scripts", func() {
    assert.includes(run(["run"]).out, "echoargs");
  });
});

describe("flags: exec", func() {
  beforeEach(func() {
    fresh();
    run(["link"]);
  });

  func execProbe(argv) { return probe(arrays.concat(["exec"], argv)); }

  test("sandbox flags before the name shape the program", func() {
    assert.equal(execProbe(["tool"]), ALL);
    assert.equal(execProbe(["-A", "tool"]), ALL);
    assert.equal(execProbe(["--allow-read", "tool"]), "RAN,read");
    assert.equal(execProbe(["--allow-read=./data.txt", "tool"]), "RAN,read");
    assert.equal(execProbe(["--allow-read", "--allow-env", "tool"]), "RAN,read,env");
    assert.equal(execProbe(["--deny-read", "tool"]), "RAN,write,env");
    assert.equal(execProbe(["--allow-env=HOME", "--max-memory=512MB", "tool"]), "RAN,env");
    assert.equal(execProbe(["--", "tool"]), ALL);
  });

  test("flags after the name belong to the program, not to mylang", func() {
    assert.equal(execProbe(["--allow-read=./nope", "tool", "--allow-write"]), "RAN");
    assert.equal(execProbe(["tool", "--allow-read"]), ALL);
    assert.equal(execProbe(["--timeout=30s", "tool", "--", "x"]), ALL);
  });

  test("a bad flag before the name is a clear error", func() {
    var unknown = run(["exec", "--bogus", "tool"]);
    var missing = run(["exec", "--timeout", "tool"]);
    var wrong = run(["exec", "-A=1", "tool"]);

    assert.notEqual(unknown.code, 0);
    assert.includes(unknown.err, "Unknown option");
    assert.notEqual(missing.code, 0);
    assert.includes(missing.err, "needs a value");
    assert.notEqual(wrong.code, 0);
  });

  test("an unknown command is reported and the list shows the known ones", func() {
    assert.includes(run(["exec", "nope"]).err, "not found");
    assert.includes(run(["exec"]).out, "tool");
  });
});

describe("flags: test command", func() {
  beforeEach(fresh);

  test("sandbox flags work before and after the target", func() {
    assert.includes(run(["test", "t"]).out, "Passed: 1");
    assert.includes(run(["test", "--allow-read", "t"]).out, "Passed: 1");
    assert.includes(run(["test", "t", "--allow-read"]).out, "Passed: 1");
    assert.includes(run(["test", "--filter", "reads", "t"]).out, "Passed: 1");
  });

  test("a sandbox that does not allow the read fails the test", func() {
    assert.notEqual(run(["test", "--allow-read=./nope", "t"]).code, 0);
  });
});

describe("flags: informational", func() {
  beforeEach(fresh);

  test("version and help", func() {
    assert.equal(run(["-v"]).code, 0);
    assert.equal(run(["version"]).code, 0);
    assert.includes(run(["--help"]).out, "Usage");
    assert.includes(run(["run", "--help"]).out, "Usage");
    assert.includes(run([]).out, "Usage");
  });
});

finish("flags");