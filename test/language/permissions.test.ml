import "core:test" as { describe, test, assert, finish };
import "core:process";
import "core:path";
import "core:fs";
import "core:time";
import "core:os";
import "core:json";

// The permission policy is built from the command line, so it can only be exercised by
// running a program with those flags. Each test starts a child interpreter and reads
// back what it printed.

// The child is started from the project root, so the fixture paths and the flags in
// these tests are both written relative to it.
var fixtures = "test/fixtures";

// `node dist/bin/index.js run <file> <flags...>` - the entry point the CLI installs.
func runSandboxed(file, flags) {
  var args = ["dist/bin/index.js", "run", path.join(fixtures, file)];
  for (var flag in flags) { args[length(args)] = flag; }

  return process.run("node", args, { timeout: 30000 });
}

// The CLI started with `options` of its own: an environment, or another working directory.
var cliPath = fs.realpath("dist/bin/index.js");

func runCli(args, options) {
  var argv = [cliPath];
  for (var arg in args) { argv[length(argv)] = arg; }

  return process.run("node", argv, options);
}

func runProcesses(flags) {
  var args = ["run", path.join(fixtures, "perm-child.ml")];
  for (var flag in flags) { args[length(args)] = flag; }

  return runCli(args, { timeout: 30000, env: { MYLANG_TEST_SECRET: "x" } });
}

var project = path.join(os.tmpdir(), "mylang-perm-project");

// A fresh project: `data/a.txt` inside, `b.txt` outside, and this `mylang.json`.
func makeProject(config) {
  var utils = fs.FSUtils();
  utils.removeDir(project);
  utils.ensureDir(path.join(project, "data", "sub"));
  fs.writeFile(path.join(project, "data", "a.txt"), "a");
  fs.writeFile(path.join(project, "b.txt"), "b");
  fs.writeFile(path.join(project, "mylang.json"), json.stringify(config));
}

func runFromProject(file, flags) {
  var args = ["run", fs.realpath(path.join(fixtures, file))];
  for (var flag in flags) { args[length(args)] = flag; }

  return runCli(args, { timeout: 30000, cwd: project });
}

// `perm-project.ml` run from a fresh project with this `mylang.json`.
func runInProject(config, flags) {
  makeProject(config);

  return runFromProject("perm-project.ml", flags);
}

describe("permissions: file access", func() {
  test("reading outside the allowed paths is refused", func() {
    var r = runSandboxed("perm-read.ml", ["--allow-read=./test/fixtures"]);

    assert.includes(r.stdout.toString(), "inside: ok");
    assert.includes(r.stdout.toString(), "outside: denied");
  });

  test("without --allow-write a program cannot write", func() {
    var r = runSandboxed("perm-write.ml", ["--allow-read=."]);

    assert.includes(r.stdout.toString(), "write: denied");
  });

  test("--allow-write permits writing under the given path", func() {
    var r = runSandboxed("perm-write.ml", ["--allow-read=.", "--allow-write=./test/fixtures"]);

    assert.includes(r.stdout.toString(), "write: ok");
  });

  test("with no flags at all nothing is restricted", func() {
    var r = runSandboxed("perm-read.ml", []);

    assert.includes(r.stdout.toString(), "inside: ok");
    assert.includes(r.stdout.toString(), "outside: ok");
  });

  test("--deny-read refuses even without any --allow flag", func() {
    var r = runSandboxed("perm-read.ml", ["--deny-read"]);

    assert.includes(r.stdout.toString(), "inside: denied");
  });
});

describe("permissions: processes and network", func() {
  test("--deny-process stops a program starting commands", func() {
    var r = runSandboxed("perm-process.ml", ["--deny-process"]);

    assert.includes(r.stdout.toString(), "process: denied");
  });

  test("--allow-process may name the commands that are allowed", func() {
    var r = runSandboxed("perm-process.ml", ["--allow-process=node"]);

    assert.includes(r.stdout.toString(), "process: ok");
  });

  test("a sandboxed program cannot reach the network", func() {
    var r = runSandboxed("perm-net.ml", ["--allow-read=."]);

    assert.includes(r.stdout.toString(), "net: denied");
  });

  test("--allow-net may name the hosts that are allowed", func() {
    var r = runSandboxed("perm-net.ml", ["--allow-net=127.0.0.1"]);

    assert.includes(r.stdout.toString(), "net: ok");
  });
});

describe("permissions: resource limits", func() {
  test("--timeout ends a program that runs too long", func() {
    var r = runSandboxed("perm-spin.ml", ["--timeout=1s"]);

    assert.notEqual(r.code, 0);
    assert.includes(r.stderr.toString(), "timed out");
  });

  test("a program cannot catch its own timeout", func() {
    var r = runSandboxed("perm-catch-timeout.ml", ["--timeout=1s"]);

    assert.notIncludes(r.stdout.toString(), "caught");
    assert.includes(r.stderr.toString(), "timed out");
  });

  test("--max-memory ends a program that allocates too much", func() {
    var r = runSandboxed("perm-memory.ml", ["--max-memory=64MB"]);

    assert.notEqual(r.code, 0);
    assert.includes(r.stderr.toString(), "Memory limit exceeded");
  });

  test("a program with resources still open ends promptly", func() {
    var watch = time.Stopwatch();

    watch.start();
    var r = runSandboxed("perm-open-socket.ml", ["--allow-net=127.0.0.1", "--timeout=1s"]);
    watch.stop();

    assert.includes(r.stderr.toString(), "timed out");
    assert.less(watch.elapsed(), 10000);
  });

  test("an invalid limit is reported instead of ignored", func() {
    var r = runSandboxed("perm-read.ml", ["--timeout=soon"]);

    assert.notEqual(r.code, 0);
    assert.includes(r.stderr.toString(), "--timeout");
  });
});

func expectOutput(r, lines) {
  for (var line in lines) { assert.includes(r.stdout.toString(), line); }
}

describe("permissions: closed bypasses", func() {
  test("every kind of import obeys --allow-read, and .js needs --allow-all", func() {
    expectOutput(runSandboxed("perm-import.ml", ["--allow-read=./test/fixtures"]), [
      "raw: PERMISSION_DENIED",
      "as: PERMISSION_DENIED",
      "native: PERMISSION_DENIED",
    ]);
  });

  test("a .js import runs under --allow-all", func() {
    expectOutput(runSandboxed("perm-import.ml", ["--allow-all"]), ["raw: ok", "as: ok", "native: ok"]);
  });

  test("any --deny flag is enough to refuse a .js import", func() {
    expectOutput(runSandboxed("perm-import.ml", ["--deny-net"]), ["raw: ok", "native: PERMISSION_DENIED"]);
  });

  test("another spelling of a denied path or os.chdir does not get around --deny-read", func() {
    var r = runSandboxed("perm-paths.ml", ["--deny-read=./test/fixtures"]);
    assert.notIncludes(r.stdout.toString(), "bypass");
    expectOutput(r, ["chdir: PERMISSION_DENIED"]);

    // elsewhere these spellings name no file at all; case matters unless the disk ignores it
    if (fs.exists("TEST/FIXTURES/note.txt")) { expectOutput(r, ["case: PERMISSION_DENIED"]); }
    if (os.platform() == "win32") {
      expectOutput(r, [
        "drive: PERMISSION_DENIED",
        "device: PERMISSION_DENIED",
        "share: PERMISSION_DENIED",
      ]);
    }
  });

  test("a shell needs --allow-shell on top of --allow-process", func() {
    expectOutput(runSandboxed("perm-shell.ml", ["--allow-process"]), [
      "run shell: PERMISSION_DENIED",
      "system: PERMISSION_DENIED",
    ]);
    expectOutput(runSandboxed("perm-shell.ml", ["--allow-process", "--allow-shell"]), [
      "run shell: ok",
      "system: ok",
    ]);
  });

  test("requestOptions and import redirects cannot leave --allow-net", func() {
    var r = runSandboxed("perm-http.ml", ["--allow-net=127.0.0.1"]);
    if (fs.exists("mylang.lock")) { fs.unlink("mylang.lock"); }

    expectOutput(r, ["options: PERMISSION_DENIED", "same host: ok", "other host: PERMISSION_DENIED"]);
  });
});

describe("permissions: networks and limits", func() {
  test("the http client refuses a body or an unpacked body over its limit", func() {
    expectOutput(runSandboxed("http-limits.ml", ["--timeout=30s"]), [
      "small enough: ok 4096",
      "too large: RESPONSE_TOO_LARGE",
      "bomb: RESPONSE_TOO_LARGE",
      "bomb allowed: ok 1048576",
    ]);
  });

  test("--deny-private-net checks the address a name resolves to", func() {
    expectOutput(runSandboxed("perm-private-net.ml", ["--allow-net=localhost,127.0.0.1", "--deny-private-net", "--timeout=30s"]), [
      "by name: PERMISSION_DENIED",
      "by address: ok",
      "http by name: PERMISSION_DENIED",
    ]);
  });

  test("without --deny-private-net a private address is reachable", func() {
    expectOutput(runSandboxed("perm-private-net.ml", ["--allow-net=localhost,127.0.0.1", "--timeout=30s"]), [
      "by name: ok",
      "by address: ok",
    ]);
  });

  test("unbounded recursion is a StackOverflowError the program can catch", func() {
    expectOutput(runSandboxed("deep-recursion.ml", []), ["caught: STACK_OVERFLOW", "still running: 500"]);
  });

  test("--max-depth sets how deep calls may go", func() {
    var r = runSandboxed("deep-recursion.ml", ["--max-depth=100"]);

    assert.includes(r.stdout.toString(), "caught: STACK_OVERFLOW");
    assert.includes(r.stderr.toString(), "Maximum call depth of 100 exceeded");
  });

  test("an invalid --max-depth is reported", func() {
    assert.includes(runSandboxed("deep-recursion.ml", ["--max-depth=0"]).stderr.toString(), "--max-depth");
  });
});

describe("permissions: a program can ask what it may do", func() {
  test("process.permissions reports the policy", func() {
    var p = process.permissions();

    assert.typeOf(p.sandboxed, "boolean");
    assert.typeOf(p.read, "string");
    assert.typeOf(p.maxMemory, "string");
    assert.typeOf(p.timeout, "string");
  });

  test("process.can never throws", func() {
    assert.typeOf(process.can("net"), "boolean");
    assert.typeOf(process.can("read", "/etc/hosts"), "boolean");
    assert.throws(func() { process.can("nonsense"); }, "unknown permission");
  });
});

describe("permissions: processes", func() {
  test("an allowed command starts from PATH, and its child gets none of the environment", func() {
    expectOutput(runProcesses(["--allow-process=node"]), [
      "node: ok",
      "git: PERMISSION_DENIED",
      "own PATH: PERMISSION_DENIED",
      "secret: none",
    ]);
  });

  test("the checked program is what starts, whatever PATH the child is given", func() {
    expectOutput(runProcesses(["--allow-process=node", "--allow-env"]), ["own PATH: ok", "secret: x"]);
  });

  test("a child gets the variables the program may read", func() {
    expectOutput(runProcesses(["--allow-process=node", "--allow-env=MYLANG_TEST_SECRET"]), ["secret: x"]);
  });
});

describe("permissions: mylang.json", func() {
  test("a permissions section makes a sandbox", func() {
    expectOutput(runInProject({ name: "p", permissions: { "allow-read": ["./data"] } }, []), [
      "inside: ok",
      "outside: PERMISSION_DENIED",
      "env: PERMISSION_DENIED",
    ]);
  });

  test("an empty section denies everything", func() {
    expectOutput(runInProject({ name: "p", permissions: {} }, []), ["inside: PERMISSION_DENIED"]);
  });

  test("permissions on the command line replace the section, never add to it", func() {
    var section = { "allow-read": ["./data"], "allow-env": true };

    expectOutput(runInProject({ name: "p", permissions: section }, ["--allow-read"]), [
      "outside: ok",
      "env: PERMISSION_DENIED",
    ]);
  });

  test("the section's limits still hold under command-line permissions", func() {
    var r = runInProject({ name: "p", permissions: { timeout: "1ms" } }, ["--allow-read"]);

    assert.includes(r.stderr.toString(), "timed out");
  });

  test("a quoted false or an empty list is an error, not a grant", func() {
    for (var section in [{ "allow-all": "false" }, { "allow-net": [] }, { "allow-read": "" }]) {
      var r = runInProject({ name: "p", permissions: section }, []);

      assert.notEqual(r.code, 0);
      assert.notIncludes(r.stdout.toString(), "inside");
    }
  });

  test("without a section nothing is restricted", func() {
    expectOutput(runInProject({ name: "p" }, []), ["inside: ok", "outside: ok", "env: ok"]);
  });

  test("a misspelt key is an error, not a weaker policy", func() {
    var r = runInProject({ name: "p", permissions: { "allow_read": true } }, []);

    assert.notEqual(r.code, 0);
    assert.includes(r.stderr.toString(), "not a security flag");
    assert.notIncludes(r.stdout.toString(), "inside");
  });

  test("--trace-permissions prints each check and the flags that grant what was used", func() {
    var r = runInProject({ name: "p", permissions: { "allow-read": ["./data"] } }, ["--trace-permissions"]);
    var err = r.stderr.toString();

    assert.includes(err, "permission read");
    assert.includes(err, "b.txt: denied");
    assert.includes(err, "permissions used: --allow-read=");
    assert.includes(err, "a.txt");
  });
});

describe("permissions: ways out that libraries offered", func() {
  test("http, sockets, links, copies, uuid and host spellings stay inside the policy", func() {
    makeProject({ name: "p" });
    fs.symlink(project, path.join(project, "data", "sub", "up"), "junction");

    var r = runFromProject("perm-escape.ml", [
      "--allow-read=./data",
      "--allow-write=./data",
      "--allow-net",
      "--deny-net=evil.com",
    ]);

    expectOutput(r, [
      "static inside: a",
      "static outside: 403",
      "sendFile outside: 500",
      "socket file: PERMISSION_DENIED",
      "link out: PERMISSION_DENIED",
      "uuid node random: true",
      "evil.com. is evil.com: false",
    ]);
    assert.notIncludes(r.stdout.toString(), "copy through a link: b");
  });

  test("one huge string is refused before it is built", func() {
    var r = runSandboxed("perm-repeat.ml", ["--max-memory=64MB"]);

    assert.notIncludes(r.stdout.toString(), "built");
    assert.includes(r.stderr.toString(), "Memory limit exceeded");
  });

  test("unpacking stops at --max-memory instead of after it", func() {
    makeProject({ name: "p" });
    process.run("node", ["-e", "require('fs').writeFileSync(process.argv[1], require('zlib').gzipSync(Buffer.alloc(256 * 2 ** 20)))", path.join(project, "data", "bomb.gz")]);

    var r = runFromProject("perm-bomb.ml", ["--allow-read=./data", "--max-memory=64MB"]);

    assert.notIncludes(r.stdout.toString(), "unpacked");
    // refused as an allocation: the output stopped at the limit, not a sample taken after
    assert.includes(r.stderr.toString(), "allocation");
  });

  test("a file larger than --max-memory allows is refused before it is read", func() {
    makeProject({ name: "p" });
    process.run("node", ["-e", "const fs = require('fs'); fs.writeFileSync(process.argv[1], ''); fs.truncateSync(process.argv[1], 200 * 2 ** 20)", path.join(project, "data", "bomb.gz")]);

    var r = runFromProject("perm-bomb.ml", ["--allow-read=./data", "--max-memory=64MB"]);

    assert.includes(r.stderr.toString(), "after a 200.00MB allocation");
  });

  test("a worker gets the time left and cannot start workers past --max-workers", func() {
    var r = runSandboxed("perm-nest.ml", ["--allow-read=./test/fixtures", "--allow-worker", "--max-workers=1", "--timeout=20s"]);

    assert.includes(r.stdout.toString(), "nested: RESOURCE_LIMIT_EXCEEDED");
    assert.notIncludes(r.stdout.toString(), "timeout 20.00s");
  });
});

describe("permissions: second pass", func() {
  test("a walk, a temp file, a package name and an empty hostname stay inside", func() {
    makeProject({ name: "p" });
    fs.symlink(project, path.join(project, "data", "sub", "up"), "junction");

    var r = runFromProject("perm-reach.ml", [
      "--allow-read=./data",
      "--allow-write=./data",
      "--allow-net=127.0.0.1",
      "--deny-net=evil.example",
    ]);

    expectOutput(r, [
      "walk: a.txt,sub",
      "temp: true",
      "package path: IMPORT_SOURCE_MODULE_FAILD",
      "empty hostname: PERMISSION_DENIED",
    ]);
  });

  test("a share, a pipe or a process's memory needs what it reaches", func() {
    makeProject({ name: "p" });

    var whole = runFromProject("perm-special.ml", ["--allow-read", "--allow-write"]).stdout.toString();
    var here = runFromProject("perm-special.ml", ["--allow-read=.", "--allow-write=."]).stdout.toString();
    var platform = os.platform();

    if (platform == "win32") {
      assert.includes(whole, "//mylang-probe.invalid/share/x: false");
      assert.includes(here, "//./pipe/mylang-probe: false");
    }

    if (platform == "linux") {
      assert.includes(whole, "/proc/self/environ: false");
      assert.includes(whole, "/proc/self/mem: false");
    }

    assert.includes(runFromProject("perm-special.ml", ["--allow-all"]).stdout.toString(), "/proc/self/mem: true");
  });

  test("--timeout ends a program stuck in one call", func() {
    var watch = time.Stopwatch();

    watch.start();
    var r = runSandboxed("perm-redos.ml", ["--timeout=1s"]);
    watch.stop();

    assert.notIncludes(r.stdout.toString(), "finished");
    assert.includes(r.stderr.toString(), "stuck in one call");
    assert.less(watch.elapsed(), 15000);
  });
});

describe("permissions: third pass", func() {
  test("a library cannot add to shared prototypes or unpack through a link", func() {
    makeProject({ name: "p" });
    fs.FSUtils().ensureDir(path.join(project, "data", "out"));
    fs.FSUtils().ensureDir(path.join(project, "outside"));
    fs.symlink(path.join(project, "outside"), path.join(project, "data", "out", "link"), "junction");

    var r = runFromProject("perm-third.ml", ["--allow-read=.", "--allow-write=./data/out"]);

    expectOutput(r, [
      "merge __proto__: refused",
      "groupBy __proto__: refused",
      "fresh object: false",
      "extract through a link: refused",
    ]);
    assert.isFalse(fs.exists(path.join(project, "outside", "pwn.txt")));
  });
});

finish("permissions");
