import "core:test" as { describe, test, assert, finish };

struct Settings {
  static var retries;
  static var label = "app";
}

describe("??: the value on the left is nil", func() {
  test("nil takes the right side", func() {
    assert.equal(nil ?? 7, 7);
    var n = nil;
    assert.equal(n ?? "default", "default");
  });

  test("a missing property and an optional chain are nil", func() {
    var o = { a: 1 };
    assert.equal(o?.b ?? 5, 5);
    var none = nil;
    assert.equal(none?.x ?? "fallback", "fallback");
  });

  test("a function that returns nothing gives nil", func() {
    func nothing() {}
    assert.equal(nothing() ?? "none", "none");
  });
});

describe("??: every other value is kept", func() {
  test("falsy values are not replaced", func() {
    assert.equal(0 ?? 5, 0);
    assert.equal("" ?? "d", "");
    assert.equal(false ?? true, false);
  });

  test("empty collections are not replaced", func() {
    assert.lengthOf([] ?? [1, 2], 0);
    assert.lengthOf({} ?? { a: 1 }, 0);
  });

  test("it differs from || exactly for falsy values", func() {
    assert.equal(0 || 5, 5);
    assert.equal(0 ?? 5, 0);
    assert.equal("" || "d", "d");
    assert.equal("" ?? "d", "");
    assert.equal(nil || 5, 5);
    assert.equal(nil ?? 5, 5);
  });
});

describe("??: evaluation", func() {
  test("the right side is lazy", func() {
    var calls = 0;
    func side() { calls++; return 9; }
    var a = 1;
    assert.equal(a ?? side(), 1);
    assert.equal(calls, 0);
    var b = nil;
    assert.equal(b ?? side(), 9);
    assert.equal(calls, 1);
  });

  test("the left side runs once", func() {
    var calls = 0;
    func left() { calls++; return nil; }
    assert.equal(left() ?? 3, 3);
    assert.equal(calls, 1);
  });

  test("chains take the first value that is not nil", func() {
    var a = nil;
    var b = nil;
    assert.equal(a ?? b ?? 9, 9);
    assert.equal(a ?? 0 ?? 9, 0);
    assert.equal(a ?? "x" ?? "y", "x");
  });
});

describe("??: precedence", func() {
  test("arithmetic binds tighter", func() {
    assert.equal(nil ?? 1 + 2, 3);
    assert.equal(nil ?? 2 * 3, 6);
  });

  test("comparison binds tighter", func() {
    assert.isTrue(nil ?? 1 == 1);
  });

  test("|| and && bind tighter than ??", func() {
    var n = nil;
    assert.equal(n ?? 0 || 5, 5);
    assert.equal(n ?? true && 7, 7);
  });

  test("?? binds tighter than the ternary operator", func() {
    var n = nil;
    assert.equal(n ?? 1 ? "yes" : "no", "yes");
    assert.equal(n ?? 0 ? "yes" : "no", "no");
  });

  test("parentheses override", func() {
    var n = nil;
    assert.equal((n ?? 0) + 1, 1);
  });
});

describe("??=: variables", func() {
  test("assigns when the variable is nil", func() {
    var a = nil;
    a ??= 3;
    assert.equal(a, 3);
  });

  test("keeps every other value", func() {
    var zero = 0;
    zero ??= 3;
    assert.equal(zero, 0);
    var empty = "";
    empty ??= "x";
    assert.equal(empty, "");
    var no = false;
    no ??= true;
    assert.equal(no, false);
    var kept = 5;
    kept ??= 9;
    assert.equal(kept, 5);
  });

  test("the right side is lazy", func() {
    var calls = 0;
    func side() { calls++; return 9; }
    var a = 1;
    a ??= side();
    assert.equal(calls, 0);
    assert.equal(a, 1);
    var b = nil;
    b ??= side();
    assert.equal(calls, 1);
    assert.equal(b, 9);
  });

  test("differs from ||= for falsy values", func() {
    var a = 0;
    a ||= 7;
    assert.equal(a, 7);
    var b = 0;
    b ??= 7;
    assert.equal(b, 0);
  });

  test("a constant is never assigned", func() {
    var c = nil as const;
    assert.throws(func() { c ??= 1; }, "constant variable");
  });
});

describe("??=: properties and elements", func() {
  test("sets a missing or nil property", func() {
    var o = { a: nil };
    o.a ??= 1;
    o.b ??= 2;
    assert.equal(o.a, 1);
    assert.equal(o.b, 2);
  });

  test("keeps a property that has a value, even a falsy one", func() {
    var o = { port: 0, host: "", on: false, n: 4 };
    o.port ??= 8080;
    o.host ??= "localhost";
    o.on ??= true;
    o.n ??= 9;
    assert.equal(o.port, 0);
    assert.equal(o.host, "");
    assert.equal(o.on, false);
    assert.equal(o.n, 4);
  });

  test("works with computed keys and array elements", func() {
    var o = {};
    var key = "k";
    o[key] ??= "v";
    assert.equal(o.k, "v");
    var arr = [nil, 0, 5];
    arr[0] ??= "a";
    arr[1] ??= "b";
    arr[2] ??= "c";
    assert.equal(arr[0], "a");
    assert.equal(arr[1], 0);
    assert.equal(arr[2], 5);
  });

  test("the right side is lazy for properties too", func() {
    var calls = 0;
    func side() { calls++; return 9; }
    var o = { a: 1 };
    o.a ??= side();
    assert.equal(calls, 0);
    o.b ??= side();
    assert.equal(calls, 1);
    assert.equal(o.b, 9);
  });
});

describe("??=: static members", func() {
  test("sets a nil static field once", func() {
    Settings.retries ??= 3;
    assert.equal(Settings.retries, 3);
    Settings.retries ??= 10;
    assert.equal(Settings.retries, 3);
  });

  test("keeps a static field that already has a value", func() {
    Settings.label ??= "other";
    assert.equal(Settings.label, "app");
  });
});

describe("?.[key]: a member that may be missing", func() {
  test("counting with ?.[key] ?? 0", func() {
    var counts = {};

    for (var c in ["a", "b", "a"]) { counts[c] = (counts?.[c] ?? 0) + 1; }

    assert.equal(counts, { a: 2, b: 1 });
  });

  test("a missing key or index reads as nil, at any depth", func() {
    var list = [[1, 2]];
    var key = "z";

    assert.equal({}?.[key], nil);
    assert.equal(list?.[0]?.[1], 2);
    assert.equal(list?.[5]?.[1] ?? "none", "none");
  });

  test("x in o works before ? :", func() {
    var o = { a: 1 };

    assert.equal("a" in o ? "yes" : "no", "yes");
    assert.equal("q" in o ? 1 : 0, 0);
  });
});

describe("+= and ++ on a member that is not there", func() {
  test("both refuse it the same way, and say how to start it", func() {
    var o = {};

    assert.throws(func() { o.a += 1; }, "Property 'a' does not exist on object: read it with ?. to get nil, or give it a value first with ??=");
    assert.throws(func() { o.a++; }, "Property 'a' does not exist on object: read it with ?. to get nil");
    assert.throws(func() { var l = [1]; l[3] += 1; }, "Index '3' does not exist on array");
  });

  test("??= starts it", func() {
    var o = {};

    o.a ??= 0;
    o.a += 1;
    o.a++;
    assert.equal(o.a, 2);
  });
});

finish("nullish");