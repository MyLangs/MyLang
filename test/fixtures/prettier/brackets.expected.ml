// Bracket groups: joined when they fit, broken at their commas when they do not.
import "core:coreio";

func show(a, b, c) { coreio.print(a, b, c); }
show(1, 2, 3);
var short = ["a", "b"];
var magic = [
  1,
  2,
  3,
];
var wide = [
  "a long string value",
  "another long string value",
  "and a third long string value",
  "a fourth"
];
var nested = show([1, 2], [3, 4], 5);
show(1, func() {
  return 2;
}, 3);
show(func() { return 1; }, 2, 3);
var kept = {
  a: 1,
  b: 2
};
var obj = { a: [1, 2], b: show(1, 2, 3) };
var withComment = [
  1, // the first
  2
];
coreio.print(short, magic, wide, nested, kept, obj, withComment);
show
(1);
