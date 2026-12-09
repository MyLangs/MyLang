// Run with --max-memory=64MB: one string the size the program asked for is refused up front.
import "core:coreio";
import "core:strings";

var s = strings.repeat("x", 300000000);
coreio.print("built " + length(s));
