import "core:test" as { describe, test, assert, finish };
import "core:path";
import "../tools/cli.ml" as cli;

// Operators never convert a value behind the program's back, and a number that can no
// longer be told exactly is an error rather than a rounded or infinite surprise.

func syntax(name) {
  return cli.mylang(["run", path.resolve("test", "fixtures", "numbers", name + ".ml"), "--no-colors"]);
}

describe("numbers: operands must agree", func() {
  test("arithmetic needs numbers on both sides", func() {
    assert.throws(func() { var v = "3" * 2; }, 'Cannot use "*" on string and int');
    assert.throws(func() { var v = "10" - 1; }, "types.int(x)");
    assert.throws(func() { var v = nil + 1; }, 'Cannot use "+" on nil and int');
    assert.throws(func() { var v = true + 1; }, 'Cannot use "+" on boolean and int');
    assert.throws(func() { var v = [1] + 1; }, 'Cannot use "+" on array and int');
    assert.throws(func() { var o = {}; var v = o + 1; }, 'Cannot use "+" on object and int');
  });

  test("the error is a TypeError", func() {
    var err = assert.throws(func() { var v = "a" * 2; });

    assert.equal(err.name, "TypeError");
  });

  test("+ joins text with text, numbers and booleans, nothing else", func() {
    assert.equal("a" + "b", "ab");
    assert.equal("n=" + 5, "n=5");
    assert.equal(1.5 + "x", "1.5x");
    assert.equal("big " + 10n, "big 10");
    assert.equal("ok " + true, "ok true");
    assert.throws(func() { var v = "x" + nil; }, '$"..."');
    assert.throws(func() { var v = "x" + [1]; }, 'Cannot use "+" on string and array');
  });

  test("comparison is between numbers or between strings", func() {
    assert.isTrue(2 < 3);
    assert.isTrue("a" < "b");
    assert.isTrue(10n > 5);
    assert.throws(func() { var v = 5 > "10"; }, 'Cannot use ">" on int and string');
    assert.throws(func() { var v = 1 < nil; }, 'Cannot use "<" on int and nil');
    assert.throws(func() { var v = 1 < 2 < 3; }, 'Cannot use "<" on boolean and int');
  });

  test("== and != still compare anything", func() {
    assert.isTrue(1 == 1.0);
    assert.isFalse(1 == "1");
    assert.isTrue(nil != 0);
    assert.isTrue([1, [2]] == [1, [2]]);
    assert.isTrue(10n == 10);
    assert.isTrue(10n != 11);
  });

  test("unary operators keep to numbers", func() {
    var a = 5;

    assert.equal(-a, -5);
    assert.equal(+a, 5);
    assert.equal(~5, -6);
    assert.equal(-10n, -10n);
    assert.isTrue(!0);
    assert.throws(func() { var v = -"5"; }, 'Cannot use "-" on string');
    assert.throws(func() { var v = ~1.5; }, "bitwise operators need an int");
  });

  test("compound assignment follows the same rules", func() {
    var t = "a";
    t += 1;
    assert.equal(t, "a1");
    assert.throws(func() { t -= 1; }, 'Cannot use "-" on string and int');

    var o = { n: 1 };
    o.n *= 3;
    assert.equal(o.n, 3);
    assert.throws(func() { o.n += nil; }, 'Cannot use "+" on int and nil');
  });

  test("x += 1 answers the new value", func() {
    var x = 1;

    assert.equal(x += 2, 3);
  });
});

describe("numbers: exact or an error", func() {
  test("division by zero is an error for every number", func() {
    assert.throws(func() { var v = 1 / 0; }, "Division by zero: 1 / 0");
    assert.throws(func() { var v = 1.5 % 0; }, "Division by zero: 1.5 % 0");
    assert.throws(func() { var v = 1n / 0n; }, "Division by zero: 1n / 0n");
  });

  test("an int result past the safe range is an error", func() {
    assert.throws(func() { var v = 123456789 * 987654321; }, "The result of 123456789 * 987654321 is outside the int range");
    assert.throws(func() { var v = 2 ** 53; }, "starting from one such as 1n");
    assert.equal(2 ** 52, 4503599627370496);
    assert.equal(123456789n * 987654321n, 121932631112635269n);
  });

  test("++ and -- stop at the edge of the int range", func() {
    var i = 9007199254740990;
    i++;
    assert.equal(i, 9007199254740991);
    assert.throws(func() { i++; }, "The result of 9007199254740991++ is outside the int range");
  });

  test("a float that overflows or is not a number is an error", func() {
    assert.throws(func() { var v = 1e300 * 1e10; }, "too large for a number");
    assert.throws(func() { var v = (-8) ** (1 / 3); }, "is not a number");
    assert.equal(0.1 * 3, 0.30000000000000004);
  });

  test("a large float is a float, not an int", func() {
    assert.typeOf(1e21, "float");
    assert.typeOf(9007199254740991, "int");
  });

  test("-0 is just 0", func() {
    assert.equal($"{-0}", "0");
    assert.equal($"{0 * -1}", "0");
  });
});

describe("numbers: bigint", func() {
  test("does not mix with int or float", func() {
    assert.throws(func() { var v = 10n + 1; }, "types.bigint(x)");
    assert.throws(func() { var v = 10n * 2.5; }, 'Cannot use "*" on bigint and float');
    assert.throws(func() { var v = 10n & 3; }, 'Cannot use "&" on bigint and int');
  });

  test("steps with ++ and --", func() {
    var b = 1n;
    b++;
    b++;
    b--;
    assert.equal(b, 2n);
  });

  test("a negative exponent and an unsigned shift are refused", func() {
    assert.throws(func() { var v = 2n ** -1n; }, "exponent of 0 or more");
    assert.throws(func() { var v = 8n >>> 1n; }, "use >>");
  });

  test("division stays whole", func() {
    assert.equal(10n / 3n, 3n);
    assert.equal(-7n % 2n, -1n);
  });
});

describe("numbers: bitwise", func() {
  test("works on 32-bit ints", func() {
    assert.equal(5 & 3, 1);
    assert.equal(5 | 3, 7);
    assert.equal(1 << 31, -2147483648);
    assert.equal(-1 >>> 0, 4294967295);
  });

  test("a shift count past 31 or a larger value is an error", func() {
    assert.throws(func() { var v = 1 << 32; }, "from 0 to 31");
    assert.throws(func() { var v = 4294967296 & 1; }, "wrap it on purpose with types.int32(x)");
    assert.equal(4294967296n & 1n, 0n);
  });
});

describe("numbers: the hints say what to do", func() {
  test("text times a number points to strings.repeat", func() {
    assert.throws(func() { var v = "-" * 10; }, "strings.repeat(text, n)");
  });

  test("a list index must be a whole number, to read and to write", func() {
    var list = [1, 2, 3];

    assert.throws(func() { var v = list[length(list) / 2]; }, "An index must be a whole number, got 1.5");
    assert.throws(func() { list[0.5] = 9; }, "An index must be a whole number, got 0.5");
    assert.equal(list, [1, 2, 3]);
  });

  test("an uncaught error names its type and line", func() {
    var result = syntax("uncaught");

    assert.notEqual(result.code, 0);
    assert.includes(result.err, 'TypeError: Cannot use "*" on string and float');
    assert.includes(result.err, "uncaught.ml:2:");
  });
});

describe("numbers: literals", func() {
  test("hex, binary, octal and separators", func() {
    assert.equal(0xFF, 255);
    assert.equal(0b1010, 10);
    assert.equal(0o17, 15);
    assert.equal(1_000_000, 1000000);
    assert.equal(9007199254740991 - 1, 9007199254740990);
  });

  test("a leading zero is refused, it is not octal by accident", func() {
    var result = syntax("leading-zero");

    assert.notEqual(result.code, 0);
    assert.includes(result.out + result.err, "0o17");
  });

  test("an int literal past the safe range asks for a bigint", func() {
    var result = syntax("too-large");

    assert.notEqual(result.code, 0);
    assert.includes(result.out + result.err, "write 9007199254740993n");
  });

  test("a sign before ** must be put in parentheses", func() {
    var result = syntax("unary-power");

    assert.notEqual(result.code, 0);
    assert.includes(result.out + result.err, "(-x) ** y");
    assert.equal((-2) ** 2, 4);
    assert.equal(-(2 ** 2), -4);
  });
});

describe("numbers: interpolation writes values as the language does", func() {
  test("nil, bigint and lists", func() {
    var nothing = nil;

    assert.equal($"{nothing}", "nil");
    assert.equal($"{10n}", "10");
    assert.equal($"{[1, 2]}", "[ 1, 2 ]");
  });
});

finish("language: numbers");
