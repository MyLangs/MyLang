// Run with --allow-read --allow-write: a path that is also a share, a pipe or a process's
// memory still needs what it reaches.
import "core:coreio";
import "core:process";

for (var target in ["//mylang-probe.invalid/share/x", "//./pipe/mylang-probe", "/proc/self/environ", "/proc/self/mem"]) {
  coreio.print(target + ": " + process.can("read", target));
}
