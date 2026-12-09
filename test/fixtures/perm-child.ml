// Run with --allow-process=node: only the real node starts, and it sees only what the
// program may read of the environment.
import "core:coreio";
import "core:process";
import "core:strings";

var report = "console.log('secret: ' + (process.env.MYLANG_TEST_SECRET || 'none'))";

func attempt(name, start) {
  try {
    start();
    coreio.print(name + ": ok");
  } catch (e) {
    coreio.print(name + ": " + e.code);
  }
}

attempt("node", func() { process.run("node", ["-e", ""]); });
attempt("git", func() { process.run("git", ["--version"]); });
attempt("own PATH", func() { process.run("node", ["-e", ""], { env: { PATH: "nowhere" } }); });

coreio.print(strings.trim(process.run("node", ["-e", report]).stdout.toString()));
