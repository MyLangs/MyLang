// Every construct of the language, written carelessly: the formatter must keep each one.
import "core:coreio";

func sum(...nums) { var total = 0; for (var [i, n] in nums) { total += n; } return total; }
var list = [1, 2, 3];
var more = [...list, 4, ...[5, 6]];
var copy = { ...{ a: 1 }, b: 2 };
var n = 0;
++n; --n; n++; n--;
var neg = -n;
var maybe = nil;
var fallback = maybe ?? "default";
maybe ??= list;
var first = maybe?.[0];
var call = copy?.missing?.();
var direct = (sum)(1, 2);
var text = $"sum is {sum(...list)} and { n +1 }";
var block = """
   keep    this   exactly
""";
var long = fallback
  ?? "never";
match (n) {
  case 0, 1: coreio.print("small");
  case 2:
    coreio.print("two");
  case 3:
    coreio.print("three");
  default: {
    coreio.print("other");
  }
}
struct Resource {
  private var handle;
  static var count = 0;
  func init() { Resource.count++; }
  func [symbol.dispose]() { this.handle = nil; }
}
if (n > 0) {
  coreio.print("positive");
} else if (n < 0) {
  coreio.print("negative");
} else {
  coreio.print(first, call, direct, text, block, long, more, copy, neg, maybe);
}
try {
  coreio.print(sum(1, 2, 3));
} catch (e) {
  coreio.print(e);
} finally {
  coreio.print("done");
}
