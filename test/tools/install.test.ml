import "core:test" as { describe, test, beforeEach, assert, finish };
import "core:fs";
import "core:path";
import "core:os";
import "core:json";
import "core:arrays";
import "core:strings";
import "core:process";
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

func install(flags) {
  return cli.mylang(arrays.concat(["install"], flags), {
    cwd: proj,
    env: { MYLANG_REGISTRY: registryUrl, MYLANG_HOME: path.join(root, "home") }
  });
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

finish("install");
