import "core:test" as { describe, test, assert, finish };

describe("Precedence: adjacent levels", func() {
  test("** (15) over multiplicative (14)", func() {
    assert.equal(2 * 3 ** 2, 18);
    assert.equal(2 ** 2 * 3, 12);
    assert.equal(36 / 2 ** 2, 9);
    assert.equal(10 % 2 ** 2, 2);
    assert.equal(2 << 2 ** 2, 32);
    assert.equal(6 & 3 ** 2, 0);
  });

  test("multiplicative (14) over additive (13)", func() {
    assert.equal(1 + 2 * 3, 7);
    assert.equal(2 * 3 + 1, 7);
    assert.equal(10 - 6 / 2, 7);
    assert.equal(10 - 7 % 4, 7);
  });

  test("shifts are multiplicative: 1 + 2 << 3", func() {
    assert.equal(1 + 2 << 3, 17);
    assert.equal(16 >> 1 + 1, 9);
    assert.equal(1 << 3 - 1, 7);
    assert.equal(-16 >>> 1 + 1, 2147483641);
  });

  test("& is multiplicative", func() {
    assert.equal(5 + 6 & 3, 7);
    assert.equal(6 & 3 + 1, 3);
  });

  test("| and ^ are additive", func() {
    assert.equal(1 | 2 * 3, 7);
    assert.equal(2 ^ 3 * 2, 4);
  });

  test("& (14) binds tighter than | and ^ (13)", func() {
    assert.equal(4 | 6 & 3, 6);
    assert.equal(6 ^ 3 & 2, 4);
  });

  test("additive (13) over comparison (11)", func() {
    assert.isTrue(1 + 1 < 3);
    assert.isTrue(2 * 3 > 5);
    assert.isTrue(1 + 1 == 2);
    assert.isTrue(1 | 2 == 3);
    assert.isTrue(6 ^ 3 == 5);
  });

  test("bitwise ops bind tighter than comparison (the C/JS pitfall)", func() {
    assert.isTrue(6 & 1 == 0);
    assert.isTrue(5 & 1 == 1);
    assert.isTrue(5 | 2 == 7);
    assert.isTrue(1 << 2 == 4);
    assert.isTrue(1 << 1 < 3);
    assert.isTrue(7 & 3 >= 3);
  });

  test("comparison (11) over && (9)", func() {
    assert.equal(2 == 2 && "yes", "yes");
    assert.isFalse(1 == 1 && 2 == 3);
    assert.isTrue(1 < 2 && 3 > 2);
  });

  test("&& (9) over || (8)", func() {
    assert.equal(1 || 0 && 0, 1);
    assert.equal(0 && 1 || 2, 2);
  });

  test("|| (8) over ?? (7)", func() {
    assert.equal(0 ?? 1 || 2, 0);
  });

  test("?? (7) over ?: (6)", func() {
    assert.equal(false ?? true ? "a" : "b", "b");
    assert.equal(nil ?? true ? "a" : "b", "a");
  });

  test("ternary has the lowest precedence", func() {
    assert.equal(false && true ? "x" : "y", "y");
    assert.equal(1 > 2 ? "a" : "b", "b");
    assert.equal(1 + 1 == 2 ? "a" : "b", "a");
    assert.equal(1 | 2 ? "a" : "b", "a");
  });
});

describe("Precedence: same level, left associativity", func() {
  test("* / %", func() {
    assert.equal(10 / 2 * 5, 25);
    assert.equal(10 % 4 * 2, 4);
    assert.equal(2 * 10 % 4, 0);
    assert.equal(100 / 10 / 5, 2);
  });

  test("shifts mixed with *", func() {
    assert.equal(2 << 3 * 2, 32);
    assert.equal(1 << 3 >> 1, 4);
    assert.equal(64 >> 2 << 1, 32);
    assert.equal(-16 >> 2 >>> 28, 15);
  });

  test("& mixed with *", func() {
    assert.equal(6 * 3 & 5, 0);
  });

  test("+ -", func() {
    assert.equal(10 - 5 + 3, 8);
    assert.equal(10 - 3 - 2, 5);
    assert.equal(1 + 2 - 3 + 4, 4);
  });

  test("| ^ mixed with + -", func() {
    assert.equal(1 + 2 ^ 3, 0);
    assert.equal(6 ^ 3 + 1, 6);
  });

  test("comparison and equality share one level", func() {
    assert.isTrue(1 < 2 == true);
    assert.isTrue(2 > 1 == true);
    assert.isTrue(2 < 1 == false);
    assert.isTrue(1 < 2 != false);
  });
});

describe("Precedence: parentheses override everything", func() {
  test("override each level", func() {
    assert.equal((2 * 3) ** 2, 36);
    assert.equal(2 * (3 + 4), 14);
    assert.equal((1 + 2) << 3, 24);
    assert.equal(1 << (3 - 1), 4);
    assert.equal((5 + 6) & 3, 3);
    assert.equal(5 + (6 & 3), 7);
    assert.isTrue((6 & 1) == 0);
    assert.equal((1 || 0) && 0, 0);
    assert.equal(1 || (0 && 0), 1);
    assert.equal((0 ?? 1) || 2, 2);
    assert.equal(false ?? (true ? "a" : "b"), false);
  });

  test("nested parentheses", func() {
    assert.equal(((1 + 2) * (3 + 4)) ** 2, 441);
    assert.equal(2 * (3 + (4 - 1) * 2), 18);
  });
});

describe("Precedence: mixed expressions", func() {
  test("arithmetic + comparison + logic", func() {
    assert.isTrue(1 + 2 * 3 ** 2 > 18 && 4 % 3 == 1);
    assert.isFalse(1 + 2 * 3 ** 2 > 19 || 4 % 3 == 0);
  });

  test("bitwise + comparison + logic", func() {
    assert.isTrue(6 & 1 == 0 && 5 & 1 == 1);
    assert.isTrue(1 << 2 + 1 == 5);
    assert.isTrue(2 * 3 << 1 > 10);
  });

  test("everything with a ternary at the end", func() {
    assert.equal(2 + 3 * 4 == 14 && 1 << 2 == 4 ? "ok" : "fail", "ok");
    assert.equal(2 + 3 * 4 == 15 || 1 << 2 == 5 ? "ok" : "fail", "fail");
  });
});

test("** is right-associative", func() {
  assert.equal(2 ** 3 ** 2, 512);
  assert.equal(2 ** 2 ** 3, 256);
});

test("ternary is right-associative", func() {
  assert.equal(true ? 1 : false ? 2 : 3, 1);
  assert.equal(false ? 1 : true ? 2 : 3, 2);
});

describe("Precedence: after a call, a member and an index", func() {
  func two() { return 2; }
  var o = { n: 2, two: two };
  var list = [2, 3];

  test("an operand ends where the operator before it binds tighter", func() {
    assert.equal(10 - two() - 1, 7);
    assert.equal(10 - o.two() - 1, 7);
    assert.equal(10 - o.n - 1, 7);
    assert.equal(10 - list[0] - 1, 7);
    assert.equal(10 - length(list) - 1, 7);
    assert.equal(10 - (two)() - 1, 7);
    assert.equal(2 * two() + 1, 5);
    assert.equal(2 * o.n + 1, 5);
  });

  test("a comparison ends before && and ||", func() {
    assert.equal(1 < two() && true, true);
    assert.equal(1 < o.n && true, true);
    assert.equal(5 < length(list) || true, true);
  });

  test("typeof and in end where they should", func() {
    assert.equal("is " + typeof two() + "!", "is int!");
    assert.equal("n" in o && false, false);
    assert.equal("n" in o ? "yes" : "no", "yes");
  });

  test("a statement may start with an operand", func() {
    var seen = [];
    func mark(name) { seen[length(seen)] = name; return true; }
    o.n > 1 && mark("member");
    two() > 1 && mark("call");
    [1, 2][0] == 1 && mark("array");
    assert.equal(seen, ["member", "call", "array"]);
  });
});

finish("precedence");
