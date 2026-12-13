import "core:test" as { describe, test, assert, finish };
import "core:types";

describe("types: what a value is", func() {
  test("of answers what typeof answers", func() {
    assert.equal(types.of(1), typeof 1);
    assert.equal(types.of(1.5), "float");
    assert.equal(types.of(1n), "bigint");
    assert.equal(types.of(nil), "nil");
    assert.equal(types.of([]), "array");
  });

  test("is accepts names and groups", func() {
    assert.isTrue(types.is(1, "int"));
    assert.isTrue(types.is(1.5, "number"));
    assert.isTrue(types.is(10n, "integer"));
    assert.isTrue(types.is("a", "int", "string"));
    assert.isFalse(types.is("a", "number"));
    assert.throws(func() { types.is(1, "number2"); }, "Expected a type name");
  });

  test("check passes the value on or throws a TypeError", func() {
    assert.equal(types.check(5, "int"), 5);

    var err = assert.throws(func() { types.check("5", "int", "float"); }, "Expected int or float, got string");

    assert.equal(err.name, "TypeError");
  });

  test("names lists every type", func() {
    assert.includes(types.names(), "bigint");
    assert.lengthOf(types.names(), 15);
  });

  test("isSafe tells whether a whole number fits an int", func() {
    assert.isTrue(types.isSafe(types.MaxInt));
    assert.isTrue(types.isSafe(-5n));
    assert.isFalse(types.isSafe(2n ** 60n));
    assert.isFalse(types.isSafe(1.5));
    assert.equal(types.MinInt, -types.MaxInt);
  });
});

describe("types: 32 bits on purpose", func() {
  test("int32 and uint32 keep the low 32 bits", func() {
    assert.equal(types.int32(4294967296 + 5), 5);
    assert.equal(types.int32(2147483648), -2147483648);
    assert.equal(types.uint32(-1), 4294967295);
    assert.equal(types.int32(2n ** 40n + 7n), 7);
    assert.throws(func() { types.int32("5"); }, "into a 32-bit int");
  });

  test("a hash written the usual way", func() {
    var h = 0;

    for (var c in [104, 101, 108, 108, 111, 32, 119, 111, 114, 108, 100]) {
      h = types.int32(h * 31 + c);
    }

    assert.equal(h, 1794106052);
  });
});

describe("types: conversions", func() {
  test("int", func() {
    assert.equal(types.int("42"), 42);
    assert.equal(types.int(" -1_000 "), -1000);
    assert.equal(types.int("0xFF"), 255);
    assert.equal(types.int("ff", 16), 255);
    assert.equal(types.int("101", 2), 5);
    assert.equal(types.int(3.7), 3);
    assert.equal(types.int(-3.7), -3);
    assert.equal(types.int(10n), 10);
    assert.equal(types.int(true), 1);
  });

  test("int refuses what is not an int", func() {
    assert.throws(func() { types.int("3.7"); }, "it has a fraction, so read it with types.float");
    assert.equal(types.int("42.0"), 42);
    assert.throws(func() { types.int("12abc"); }, "into an int");
    assert.throws(func() { types.int(""); }, "into an int");
    assert.throws(func() { types.int(nil); }, "Cannot turn nil into an int");
    assert.throws(func() { types.int(2n ** 60n); }, "keep it a bigint");
    assert.throws(func() { types.int("9", 8); }, "into an int");
    assert.throws(func() { types.int("10", 1); }, "a base from 2 to 36");
  });

  test("float", func() {
    assert.equal(types.float("3.5"), 3.5);
    assert.equal(types.float("1e3"), 1000);
    assert.equal(types.float(".5"), 0.5);
    assert.equal(types.float("-2"), -2);
    assert.equal(types.float(10n), 10);
    assert.throws(func() { types.float("abc"); }, "into a float");
    assert.throws(func() { types.float("Infinity"); }, "into a float");
  });

  test("bigint", func() {
    assert.equal(types.bigint("123456789012345678901234567890"), 123456789012345678901234567890n);
    assert.equal(types.bigint(42), 42n);
    assert.equal(types.bigint(3.9), 3n);
    assert.equal(types.bigint("ff", 16), 255n);
    assert.equal(types.bigint("-0x10"), -16n);
    assert.equal(types.bigint("12n"), 12n);
    assert.throws(func() { types.bigint("1.5"); }, "into a bigint");
  });

  test("the try forms answer nil instead of throwing", func() {
    assert.equal(types.tryInt("x"), nil);
    assert.equal(types.tryInt("7"), 7);
    assert.equal(types.tryFloat("2.5"), 2.5);
    assert.equal(types.tryBigint("no"), nil);
  });

  test("string and bool", func() {
    assert.equal(types.string(nil), "nil");
    assert.equal(types.string(10n), "10");
    assert.equal(types.string([1, 2]), "[ 1, 2 ]");
    assert.equal(types.string("as is"), "as is");
    assert.isFalse(types.bool(""));
    assert.isTrue(types.bool([]));
  });

  test("a converted value works with the operators", func() {
    assert.equal(types.int("2") * 3, 6);
    assert.equal(types.bigint(10) + 1n, 11n);
    assert.equal("n=" + types.string(nil), "n=nil");
  });
});

finish("library: types");
