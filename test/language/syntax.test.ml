import "core:test" as { describe, test, assert, finish };
import "core:path";
import "core:types";
import "core:strings";
import "../tools/cli.ml" as cli;

// The everyday syntax a newcomer reaches for: prefix ++, ?.(), loops over pairs,
// several values in one case, spread, and parse errors written as the program is.

func fixture(name) {
  return cli.mylang(["run", path.resolve("test", "fixtures", "syntax", name + ".ml"), "--no-colors"]);
}

describe("syntax: parse errors speak the program's language", func() {
  test("const points to var … as const", func() {
    var result = fixture("const");

    assert.notEqual(result.code, 0);
    assert.includes(result.err, "write 'var limit = … as const'");
  });

  test("let points to var", func() {
    var result = fixture("let");

    assert.notEqual(result.code, 0);
    assert.includes(result.err, "write 'var count = …'");
  });

  test("tokens are written as symbols, not as their names in the parser", func() {
    var result = fixture("unclosed-call");

    assert.includes(result.err, "Expected ')' but found ';'");
    assert.notIncludes(result.err, "ParenthesisClose");
  });

  test("arguments need a comma between them", func() {
    var result = fixture("missing-comma");

    assert.notEqual(result.code, 0);
    assert.includes(result.err, "Expected ')' but found '2'");
  });

  test("a loop variable cannot be lazy", func() {
    var result = fixture("lazy-loop");

    assert.includes(result.err, "Unexpected token 'lazy'");
  });
});

describe("syntax: prefix ++ and --", func() {
  test("step first and answer the new value", func() {
    var x = 1;
    var y = ++x;

    assert.equal(x, 2);
    assert.equal(y, 2);
    assert.equal(--x * 10, 10);
  });

  test("work as a statement, on members, indexes and bigints", func() {
    var o = { n: 1, list: [5] };

    ++o.n;
    --o.list[0];
    var big = 9n;

    assert.equal(o, { n: 2, list: [4] });
    assert.equal(++big, 10n);
  });

  test("mix with postfix in one expression", func() {
    var x = 1;
    var y = x++ + ++x;

    assert.equal(x, 3);
    assert.equal(y, 4);
  });

  test("follow the rules of ++ for the type", func() {
    assert.throws(func() { var s = "a"; ++s; }, '"++" only works on an int, a float or a bigint');
  });

  test("count a for loop", func() {
    var seen = [];

    for (var i = 0; i < 3; ++i) {
      seen[length(seen)] = i;
    }

    assert.equal(seen, [0, 1, 2]);
  });
});

describe("syntax: optional call ?.()", func() {
  test("calls a function that is there", func() {
    var o = { double: func(x) { return x * 2; } };
    var f = func() { return 1; };

    assert.equal(o?.double?.(3), 6);
    assert.equal(o.double?.(4), 8);
    assert.equal(f?.(), 1);
  });

  test("answers nil for a missing function or object", func() {
    var o = {};
    var none;
    var f;

    assert.isNil(o.run?.());
    assert.isNil(o?.run?.());
    assert.isNil(none?.run());
    assert.isNil(none?.run?.());
    assert.isNil(f?.());
  });

  test("works with a key held in a variable and keeps this", func() {
    var o = { inner: { me: func() { return this; } }, k: func() { return 7; } };
    var key = "k";

    assert.equal(o?.[key]?.(), 7);
    assert.isNil(o?.["absent"]?.());
    assert.isTrue(o.inner.me?.() == o.inner);
  });

  test("stands as a statement of its own", func() {
    var saved = [];
    var hooks = { save: func(name) { saved[length(saved)] = name; } };
    var none;

    hooks.save?.("a.txt");
    hooks.load?.("b.txt");
    none?.save?.("c.txt");

    assert.equal(saved, ["a.txt"]);
  });

  test("a plain call of a missing method is still an error", func() {
    assert.throws(func() { var o = {}; o.run(); }, "o.run is unknown function");
  });
});

describe("syntax: for-in over pairs and with as const", func() {
  test("[i, v] walks a list with the index", func() {
    var seen = [];

    for (var [i, v] in ["a", "b"]) {
      seen[length(seen)] = $"{i}{v}";
    }

    assert.equal(seen, ["0a", "1b"]);
  });

  test("[k, v] walks an object with the key, and a text with the position", func() {
    var pairs = [];

    for (var [k, v] in { x: 1, y: 2 }) {
      pairs[length(pairs)] = [k, v];
    }

    for (var [i, c] in "hi") {
      pairs[length(pairs)] = [i, c];
    }

    assert.equal(pairs, [["x", 1], ["y", 2], [0, "h"], [1, "i"]]);
  });

  test("{ name } takes a field of each item", func() {
    var names = [];

    for (var { name, age = 0 } in [{ name: "Ann" }, { name: "Bo", age: 3 }]) {
      names[length(names)] = $"{name}:{age}";
    }

    assert.equal(names, ["Ann:0", "Bo:3"]);
  });

  test("as const keeps the loop variable and the pair from being reassigned", func() {
    for (var x as const in [1]) {
      assert.throws(func() { x = 5; }, 'Assignment to "x" constant variable');
    }

    for (var [i, v] as const in [7]) {
      assert.throws(func() { v = 1; }, 'Assignment to "v" constant variable');
    }
  });

  test("as readonly keeps a list item from being changed", func() {
    for (var row as readonly in [[1]]) {
      assert.throws(func() { row[0] = 5; }, "only permits reading");
      assert.equal(row, [1]);
    }
  });

  test("each turn has its own variable, so a closure keeps its turn", func() {
    var calls = [];

    for (var i in [1, 2, 3]) {
      calls[length(calls)] = func() { return i; };
    }

    assert.equal(calls[0](), 1);
    assert.equal(calls[2](), 3);
  });

  test("break and continue work with pairs", func() {
    var seen = [];

    for (var [i, v] in [5, 6, 7, 8]) {
      if (i == 1) {
        continue;
      }
      if (i == 3) {
        break;
      }
      seen[length(seen)] = v;
    }

    assert.equal(seen, [5, 7]);
  });

  test("destructuring a declaration takes as const and as readonly as well", func() {
    var [a, b] = [1, 2] as const;
    var { list } = { list: [1] } as readonly;

    assert.throws(func() { a = 3; }, 'Assignment to "a" constant variable');
    assert.throws(func() { list[0] = 3; }, "only permits reading");
    assert.equal(b, 2);
  });
});

describe("syntax: match", func() {
  func size(v) {
    match (v) {
      case 1, 2: {
        return "small";
      }
      case 3: {
        return "three";
      }
      default: {
        return "other";
      }
    }
  }

  test("case 1, 2: matches any of its values", func() {
    assert.equal([size(1), size(2), size(3), size(9)], ["small", "small", "three", "other"]);
  });

  test("a list of values works with enums and in a match expression", func() {
    enum Color { Red, Green, Blue }

    var warm = match (Color.Green) { case Color.Red, Color.Green: true default: false };

    assert.isTrue(warm);
  });

  test("stacked cases share the block that follows them", func() {
    var hit = "none";

    match (2) {
      case 1:
      case 2: {
        hit = "stacked";
      }
      default: {
        hit = "default";
      }
    }

    assert.equal(hit, "stacked");
  });

  test("return inside a case block returns from the function", func() {
    func first(v) {
      match (v) {
        case 1: {
          return "one";
        }
      }
      return "after";
    }

    assert.equal(first(1), "one");
    assert.equal(first(2), "after");
  });
});

describe("syntax: members after parentheses", func() {
  test("(expression).member and (expression)[index]", func() {
    var o = { a: 1, list: [1, 2], f: func() { return 9; } };

    assert.equal((o).a + 1, 2);
    assert.equal((o.list)[1], 2);
    assert.equal((o).f(), 9);
  });

  test("(wait task).result", func() {
    var task = spawn { return 5; };

    assert.equal((wait task).result, 5);
  });
});

describe("syntax: calling a value", func() {
  test("(f)() and (func() {})()", func() {
    var f = func() { return 3; };
    var g = (func() { return 7; })();
    var product = (func(a, b) { return a * b; })(3, 4);

    assert.equal((f)(), 3);
    assert.equal(g, 7);
    assert.equal(product, 12);
  });

  test("a call that gives a function is called again", func() {
    func adder(a) {
      return func(b) {
        return func(c) {
          return a + b + c;
        };
      };
    }
    var o = { make: func() { return func() { return "inner"; }; } };

    assert.equal(adder(1)(2)(3), 6);
    assert.equal(adder(1)(2)(3) * 10, 60);
    assert.equal(o.make()(), "inner");
  });

  test("a method in parentheses keeps its object", func() {
    var o = { n: 2, get: func() { return this.n; } };

    assert.equal((o.get)(), 2);
    assert.equal((o["get"])(), 2);
  });

  test("structs and library functions are called the same way", func() {
    struct Box {
      var v;
    }

    assert.equal((Box)(4).v, 4);
    assert.equal((types.of)(1), "int");
  });

  test("?.() works on any value", func() {
    func make() {
      return func() { return "m"; };
    }
    var none;

    assert.equal(make()?.(), "m");
    assert.isNil((none)?.());
  });

  test("a value that is not a function is a TypeError", func() {
    var err = assert.throws(func() { var x = 5; var y = (x)(1); }, "Expected a function to call, got int");

    assert.equal(err.name, "TypeError");
  });

  test("a ( on the next line starts a new statement", func() {
    var seen = [];
    var f = func() { seen[length(seen)] = "called"; };
    seen[length(seen)] = "first"
    (f)()

    assert.equal(seen, ["first", "called"]);
  });
});

describe("syntax: spread", func() {
  test("opens a list into a list, in any place and more than once", func() {
    var a = [1, 2];

    assert.equal([...a, 3], [1, 2, 3]);
    assert.equal([0, ...a, ...a], [0, 1, 2, 1, 2]);
    assert.equal([...[]], []);
  });

  test("opens a text into its characters", func() {
    assert.equal([..."hi"], ["h", "i"]);
  });

  test("makes a copy: the copy is a list of its own", func() {
    var a = [1] as readonly;
    var b = [...a];

    b[0] = 2;

    assert.equal(a, [1]);
    assert.equal(b, [2]);
  });

  test("merges objects, the later member wins", func() {
    var o = { x: 1, y: 2 };

    assert.equal({ ...o, y: 5, z: 3 }, { x: 1, y: 5, z: 3 });
    assert.equal({ y: 0, ...o }, { y: 2, x: 1 });
  });

  test("copies the fields of a struct instance, not its methods", func() {
    struct Point {
      var x;
      var y;

      func sum() {
        return this.x + this.y;
      }
    }

    assert.equal({ ...Point(1, 2) }, { x: 1, y: 2 });
  });

  test("passes a list as arguments, to every kind of function", func() {
    func add(a, b, c) {
      return a + b + c;
    }
    func gather(first, ...rest) {
      return [first, rest];
    }
    struct Pair {
      var a;
      var b;
    }
    var o = { minus: func(a, b) { return a - b; } };

    assert.equal(add(...[1, 2, 3]), 6);
    assert.equal(gather(1, ...[2, 3], 4), [1, [2, 3, 4]]);
    assert.equal(o.minus(...[5, 2]), 3);
    assert.equal(Pair(...[1, 2]).b, 2);
    assert.equal(types.of(...[1]), "int");
  });

  test("refuses what cannot be opened, with a TypeError", func() {
    var err = assert.throws(func() { var v = [...5]; }, "Cannot spread int into a list");

    assert.equal(err.name, "TypeError");
    assert.throws(func() { var v = { ...[1] }; }, "Cannot spread array into an object");
    assert.throws(func() { func f(a) {} f(...{ a: 1 }); }, "Cannot spread object into the arguments");
  });

  test("nil is refused, and the message shows how to allow it", func() {
    var none;

    assert.throws(func() { var v = [...none]; }, "...(value ?? [])");
    assert.throws(func() { var v = { ...none }; }, "...(value ?? {})");
    assert.equal({ ...(none ?? {}) }, {});
  });

  test("the rest of a destructuring still works next to it", func() {
    var [first, ...rest] = [...[1, 2], 3];

    assert.equal(first, 1);
    assert.equal(rest, [2, 3]);
  });

  test("warns once that spread is experimental", func() {
    var result = fixture("spread");

    assert.equal(result.code, 0);
    assert.includes(result.err, "SpreadExperimental");
    assert.equal(strings.count(result.err, "WARN005"), 1);
  });

  test("spawn and wait no longer warn", func() {
    var result = fixture("spawn");

    assert.equal(result.code, 0);
    assert.includes(result.out, "5");
    assert.notIncludes(result.err, "experimental");
  });
});

describe("syntax: print shows a struct by its data", func() {
  test("methods are left out, a field holding a function stays", func() {
    struct Counter {
      var n = 0;
      var onChange;

      func inc() {
        this.n++;
      }
    }

    var c = Counter();

    assert.equal(types.string(c), "{ n: 0, onChange: 'nil' }");

    c.onChange = func() {};

    assert.includes(types.string(c), "onChange: [Function");
    assert.notIncludes(types.string(c), "inc");
  });
});

finish("language: syntax");
