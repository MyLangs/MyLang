// Run by test/language/permissions.test.ml under --allow-process=node, with and without --allow-shell.
import "core:coreio";
import "core:process";
import "core:os";

try {
  process.run("node", ["-e", "0"], { shell: true });
  coreio.print("run shell: ok");
} catch (e) {
  coreio.print("run shell: " + e.code);
}

try {
  os.system("node -e 0");
  coreio.print("system: ok");
} catch (e) {
  coreio.print("system: " + e.code);
}
