// Unbounded recursion ends in a StackOverflowError the program can catch, and the
// program goes on running afterwards.
import "core:coreio";

func down(n) { return down(n + 1); }
func depth(n) { if (n == 0) { return 0; } return 1 + depth(n - 1); }

try {
  down(0);
} catch (e) {
  coreio.print("caught: " + e.code);
}

coreio.print("still running: " + depth(500));
