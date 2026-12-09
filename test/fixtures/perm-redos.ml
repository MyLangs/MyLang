// Run with --timeout=1s: one regular expression that backtracks for hours.
import "core:coreio";
import "core:strings";
import "core:validation" as v;

var pattern = v.string({ pattern: "^(a+)+$" });
v.check(pattern, strings.repeat("a", 40) + "!");
coreio.print("finished");
