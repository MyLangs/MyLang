// Blocks laid out when they are too long or half laid out; ternaries and "+". Only formatted, never run.
struct User {
  private var name;
  init(name, age) {
    this.name = name;
    this.age = age
  }
  func greet() { return $"hi {this.name}" }
}
enum Color { Red, Green = 5, Blue }
enum Wide {
  AlphaAlphaAlpha,
  BetaBetaBetaBeta,
  GammaGammaGamma = 5,
  DeltaDeltaDelta,
  EpsilonEpsilon
}
var handler = spawn func() {
  while (true) { var x = ch.recv(); if (x == nil) { break } else { process(x) } }
}
var message = ready
  ? "a very long message that goes on and on until the line is too wide"
  : "another quite long message here to break";
var text = "some really long string literal that does not fit the line width " +
  name +
  " and more text goes here " +
  other;
doSomething(
  firstArgument,
  func(error, result) { handle(error); use(result); },
  anotherArgument,
  finalArgument
);
var cfg = {
  name: "service",
  handler: func(error, result) { handle(error); use(result); report(error, result, other); log(1); }
};
if (a) { b(); } else if (d) { e(); } else { c(); }
try { a(); }
// why
catch (e) { b(); } finally { c(); }
match (color) {
  case Color.Red:
    stopEverythingRightNow();
    break;
  case Color.Blue: { goAheadPlease(); }
  default: waitForSomething(1)
}
func f() { func g() { a(); } return g }
describe("x", func() {
  test("y", func() {
    a();
  });
});
for (var i = 0; i < 3; i++) {
  aaaaaaaaaaaaaaaaaaaaaaa();
  bbbbbbbbbbbbbbbbbbbbbbbbb();
  ccccccccccccccccccccccccc();
  ddddd();
}
if (
  aaaaaaaaaaaaaaaaaaaaaaaaaa &&
  bbbbbbbbbbbbbbbbbbbbbbbbbb &&
  ccccccccccccccccccccc
) { ddddddddddd(); } else { eeeeeeeeee(); }
items
  .filter(func(x) { return x.active; })
  .map(func(x) { var price = x.price * x.count; var tax = price * 20 / 100; return price + tax; })
  .each(print);
a();
bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb();
cccccccccccccccccccccccccccccccccccccc();
ddddddddddddddddd();
var o = {
  a: 1,
  b: cond ? "a long value over here that is long" : "another long value over there",
  c: "x" + "y"
};
