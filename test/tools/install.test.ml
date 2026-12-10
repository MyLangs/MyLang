import "core:test" as { describe, test, beforeEach, assert, finish };
import "core:fs";
import "core:path";
import "core:os";
import "core:json";
import "core:arrays";
import "core:strings";
import "core:process";
import "core:objects";
import "./cli.ml" as cli;

// `mylang install` against a local git repository standing in for the registry, so the
// lock file can be checked without the network.

var root = path.join(os.tmpdir(), "mylang-tools-install");
var repo = path.join(root, "registry", "acme", "tool");
var proj = path.join(root, "proj");
var module = path.join(proj, ".module", "acme", "tool");

var registry = strings.replaceAll(path.join(root, "registry"), "\\", "/");
var registryUrl = strings.startsWith(registry, "/") ? "file://" + registry : "file:///" + registry;

func git(args) {
  var identity = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];

  return process.run("git", arrays.concat(identity, args), { cwd: repo, timeout: 60000 });
}

func publish(source) {
  fs.writeFile(path.join(repo, "index.ml"), source);
  git(["add", "."]);
  git(["commit", "--quiet", "-m", "publish"]);
}

func command(name, flags) {
  return cli.mylang(arrays.concat([name], flags), {
    cwd: proj,
    env: { MYLANG_REGISTRY: registryUrl, MYLANG_HOME: path.join(root, "home") }
  });
}

func install(flags) { return command("install", flags); }

// one commit per version, tagged the way a release is
func release(version) {
  publish("var version = \"" + version + "\"; export (version);");
  git(["tag", "v" + version]);
}

func depend(ref) {
  fs.writeFile(path.join(proj, "mylang.json"), json.stringify({
    name: "proj",
    version: "1.0.0",
    dependencies: { tool: ref }
  }));
}

func installedVersion() {
  return strings.split(strings.split(fs.readFile(path.join(module, "index.ml")).toString(), "\"")[1], "\"")[0];
}

func lockEntries() {
  return arrays.filter(objects.keys(json.parse(fs.readFile(path.join(proj, "mylang.lock")).toString()).packages), func(key) {
    return strings.startsWith(key, "acme:tool");
  });
}

func saved() {
  return json.parse(fs.readFile(path.join(proj, "mylang.json")).toString()).dependencies.tool;
}

func said(result) { return result.out + result.err; }

func recorded() {
  return json.parse(fs.readFile(path.join(proj, "mylang.lock")).toString()).packages["acme:tool"];
}

beforeEach(func() {
  var utils = fs.FSUtils();

  utils.removeDir(root);
  utils.ensureDir(repo);
  utils.ensureDir(proj);

  git(["init", "--quiet"]);
  fs.writeFile(path.join(repo, "mylang.json"), json.stringify({ name: "tool", version: "1.0.0", main: "index.ml" }));
  publish("var version = 1; export (version);");

  fs.writeFile(path.join(proj, "mylang.json"), json.stringify({
    name: "proj",
    version: "1.0.0",
    dependencies: { tool: "acme:tool" }
  }));
});

describe("install: mylang.lock", func() {
  test("the commit a package was installed at is recorded", func() {
    var r = install([]);

    assert.equal(r.code, 0);
    assert.isTrue(strings.startsWith(recorded(), "git-"));
  });

  test("a different commit for the same reference is refused", func() {
    install([]);
    fs.FSUtils().removeDir(path.join(proj, ".module"));
    publish("var version = 2; export (version);");

    var r = install([]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "does not match mylang.lock");
    assert.isFalse(fs.exists(module));
  });

  test("an installed package with local edits is refused, and left in place", func() {
    install([]);
    fs.writeFile(path.join(module, "index.ml"), "var version = 666; export (version);");

    var r = install([]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "has local changes");
    assert.isTrue(fs.exists(module));
  });

  test("--frozen refuses a package that is not recorded", func() {
    var r = install(["--frozen"]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "is not recorded in mylang.lock");
  });

  test("--verify-signatures refuses an unsigned commit", func() {
    var r = install(["--verify-signatures"]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "could not be verified");
    assert.isFalse(fs.exists(module));
  });
});

describe("install: versions", func() {
  test("a package installed by name gets its newest release, saved as a range", func() {
    release("1.0.0");
    release("1.1.0");
    depend("acme:other");

    var r = install(["acme:tool"]);

    assert.equal(r.code, 0);
    assert.includes(said(r), "acme/tool@1.1.0 installed");
    assert.equal(installedVersion(), "1.1.0");
    assert.equal(saved(), "acme:tool@^1.1.0");
    assert.equal(strings.join(lockEntries(), ","), "acme:tool@1.1.0");
  });

  test("a range picks the newest release it allows, never a pre-release", func() {
    for (var version in ["0.9.0", "1.0.0", "1.0.1", "1.1.0", "1.2.0-beta.1", "2.0.0"]) {
      release(version);
    }

    var wanted = {
      "1.0.0": "1.0.0",
      "~1.0.0": "1.0.1",
      "^1.0.0": "1.1.0",
      "1.x": "1.1.0",
      "^0.9.0": "0.9.0",
      ">=1.0.0 <1.1.0": "1.0.1",
      "^0.9.0 || ^2.0.0": "2.0.0",
      "~1.2.0-beta.0": "1.2.0-beta.1",
      "latest": "2.0.0"
    };

    for (var range in wanted) {
      depend("acme:tool@" + range);

      var rows = json.parse(command("outdated", ["--json"]).out);

      assert.equal(rows[0].wanted, wanted[range], range);
    }
  });

  test("install keeps the locked version, outdated and update move it", func() {
    release("1.0.0");
    release("1.0.1");
    release("2.0.0");
    depend("acme:tool@^1.0.0");
    install([]);
    release("1.0.2");

    assert.equal(install([]).code, 0);
    assert.equal(installedVersion(), "1.0.1");

    var report = command("outdated", []);

    assert.equal(report.code, 1);
    assert.includes(report.out, "acme/tool");
    assert.includes(report.out, "1.0.1");
    assert.includes(report.out, "1.0.2");
    assert.includes(report.out, "2.0.0");

    var up = command("update", []);

    assert.equal(up.code, 0);
    assert.includes(said(up), "1.0.1 → 1.0.2");
    assert.equal(installedVersion(), "1.0.2");
    assert.equal(strings.join(lockEntries(), ","), "acme:tool@1.0.2");
    assert.equal(saved(), "acme:tool@^1.0.0");

    var latest = command("update", ["acme:tool", "--latest"]);

    assert.equal(latest.code, 0);
    assert.equal(installedVersion(), "2.0.0");
    assert.equal(saved(), "acme:tool@^2.0.0");
    assert.equal(command("outdated", []).code, 0);
  });

  test("a tag moved to another commit is refused", func() {
    release("1.0.0");
    depend("acme:tool@1.0.0");
    install([]);
    fs.FSUtils().removeDir(path.join(proj, ".module"));

    publish("var version = \"evil\"; export (version);");
    git(["tag", "-f", "v1.0.0"]);

    var r = install([]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "does not match mylang.lock");
    assert.isFalse(fs.exists(module));
  });

  test("an update that fails its checks leaves the old version in place", func() {
    release("1.0.0");
    depend("acme:tool@^1.0.0");
    install([]);
    release("1.1.0");

    var r = command("update", ["--verify-signatures"]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "could not be verified");
    assert.equal(installedVersion(), "1.0.0");
    assert.equal(strings.join(lockEntries(), ","), "acme:tool@1.0.0");
  });

  test("a range nothing matches names what there is", func() {
    release("1.0.0");
    depend("acme:tool@^3.0.0");

    var r = install([]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "no version matches \"^3.0.0\" (available: 1.0.0)");
  });

  test("a link inside a package is checked out as a plain file", func() {
    var blob = strings.trim(process.run("git", ["hash-object", "-w", "--stdin"], { cwd: repo, input: "../../../secret" }).stdout.toString());

    git(["update-index", "--add", "--cacheinfo", "120000," + blob + ",link.ml"]);
    git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "link"]);
    git(["tag", "v1.0.0"]);
    depend("acme:tool@1.0.0");

    assert.equal(install([]).code, 0);
    assert.isFalse(fs.lstat(path.join(module, "link.ml")).isSymbolicLink());
  });

  test("a copy a stopped install left behind is cleared away", func() {
    release("1.0.0");
    depend("acme:tool@1.0.0");

    var leftover = path.join(proj, ".module", "acme", ".tool.0123456789ab");
    var unrelated = path.join(proj, ".module", "acme", ".tool-notes");

    fs.FSUtils().ensureDir(leftover);
    fs.FSUtils().ensureDir(unrelated);

    assert.equal(install([]).code, 0);
    assert.isFalse(fs.exists(leftover));
    assert.isTrue(fs.exists(unrelated));
    assert.equal(installedVersion(), "1.0.0");
  });

  test("update refuses --frozen, and a name that is not a dependency", func() {
    release("1.0.0");
    depend("acme:tool@^1.0.0");

    assert.includes(said(command("update", ["acme:nothing"])), "is not a dependency");
    assert.includes(said(command("update", ["--frozen"])), "unknown option");
  });
});

// the MyLang that runs the tests, as `engines.mylang` is compared with it
var current = json.parse(fs.readFile("package.json").toString()).version;

func requires(engine) {
  fs.writeFile(path.join(repo, "mylang.json"), json.stringify({
    name: "tool", version: "1.0.0", main: "index.ml", engines: { mylang: engine }
  }));
}

func projectRequires(engine) {
  var config = json.parse(fs.readFile(path.join(proj, "mylang.json")).toString());

  config.engines = { mylang: engine };
  fs.writeFile(path.join(proj, "mylang.json"), json.stringify(config));
}

func fresh() {
  fs.FSUtils().removeDir(path.join(proj, ".module"));
  if (fs.exists(path.join(proj, "mylang.lock"))) { fs.unlink(path.join(proj, "mylang.lock")); }
}

describe("install: engines.mylang", func() {
  test("a package written for another MyLang is not installed", func() {
    requires(">99.0.0");
    release("1.0.0");
    depend("acme:tool@1.0.0");

    var r = install([]);

    assert.notEqual(r.code, 0);
    assert.includes(said(r), "acme/tool@1.0.0 needs mylang >99.0.0, this is " + current);
    assert.isFalse(fs.exists(module));
    assert.isFalse(fs.exists(path.join(proj, "mylang.lock")) && length(lockEntries()) > 0);

    assert.equal(install(["--ignore-engines"]).code, 0);
    assert.equal(installedVersion(), "1.0.0");
  });

  test("every operator is read as in node: >= > <= < = ^ ~ x ||", func() {
    var allowed = [">=1.0.0", "<=" + current, "=" + current, "^" + current, "~" + current, "<99.0.0", "*", "<1.0.0 || >=1.0.0"];
    var refused = [">99.0.0", "<1.0.0", ">" + current + " <99.0.0", "^99.0.0", "~0.0.1"];

    depend("acme:tool@1.0.0");

    for (var engine in allowed) {
      requires(engine);
      git(["add", "."]);
      git(["commit", "--quiet", "-m", engine]);
      git(["tag", "-f", "v1.0.0"]);
      fresh();
      assert.equal(install([]).code, 0, engine);
    }

    for (var engine in refused) {
      requires(engine);
      git(["add", "."]);
      git(["commit", "--quiet", "-m", engine]);
      git(["tag", "-f", "v1.0.0"]);
      fresh();
      assert.includes(said(install([])), "needs mylang " + engine, engine);
    }
  });

  test("a range that cannot be read is refused, not ignored", func() {
    requires("banana");
    release("1.0.0");
    depend("acme:tool@1.0.0");

    assert.includes(said(install([])), "is not a version range: \"banana\"");
  });

  test("the project's own engines.mylang holds for install, outdated and update", func() {
    release("1.0.0");
    depend("acme:tool@^1.0.0");
    projectRequires(">99.0.0");

    for (var name in ["install", "outdated", "update"]) {
      var r = command(name, []);

      assert.notEqual(r.code, 0, name);
      assert.includes(said(r), "this project needs mylang >99.0.0", name);
    }

    assert.equal(install(["--ignore-engines"]).code, 0);
  });

  test("an update to a version for a newer MyLang is refused, and outdated says why", func() {
    release("1.0.0");
    depend("acme:tool@^1.0.0");
    install([]);
    requires(">=99.0.0");
    release("1.1.0");

    var report = command("outdated", []);

    assert.includes(report.out, "Engine");
    assert.includes(report.out, "acme/tool@1.1.0 needs mylang >=99.0.0");

    var rows = json.parse(command("outdated", ["--json"]).out);

    assert.includes(rows[0].engine, "needs mylang >=99.0.0");

    var up = command("update", []);

    assert.notEqual(up.code, 0);
    assert.includes(said(up), "needs mylang >=99.0.0");
    assert.equal(installedVersion(), "1.0.0");
  });
});

finish("install");
