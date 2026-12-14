// No library may show the program the JavaScript underneath: the source or the tree of a
// function, the prototypes every host object shares, or an error of the engine itself.
import "core:test" as { describe, test, assert, finish };
import "core:arrays";
import "core:binary";
import "core:bytes";
import "core:collections";
import "core:crypto";
import "core:iter";
import "core:json";
import "core:net/url" as url;
import "core:objects";
import "core:os";
import "core:path";
import "core:random";
import "core:strings";
import "core:syncbox";
import "core:time";
import "core:types";
import "core:uuid";
import "core:validation";
import "../tools/cli.ml" as cli;

struct Account {
  private var pin = 1234;
  var owner = "Ann";

  func hello() { return this.owner; }
}

func own(a) { return a; }

/** The text an action fails with. */
func failure(action) {
  try {
    action();
  } catch (e) {
    return types.string(e.message);
  }

  return "no error";
}

/** Words only the engine or the interpreter's source would use. */
var hostWords = [
  "class ", "[object ", "extends ", "Cannot read prop", "Cannot destructure",
  "is not a function", "is not iterable", "Cannot convert", "instance of", "parentEnv",
  "Class constructor", "this.args", "'in' operator",
];

func hostWordIn(text) {
  for (var word in hostWords) {
    if (strings.includes(text, word)) return word;
  }

  return nil;
}

describe("isolation: every function, whatever it is given", func() {
  var hostile = [arrays.map, own, { a: 1 }, [arrays.map, { b: 2 }], nil, "constructor", "__proto__", -1, 2.5, true];
  var libraries = {
    arrays, binary, bytes, collections, iter, json, objects, path, random, strings, types,
    url, uuid, validation,
  };

  func attempt(call) {
    try {
      return types.string(call());
    } catch (e) {
      return e.name + ": " + types.string(e.message);
    }
  }

  for (var name in objects.keys(libraries)) {
    test("core:" + name + " answers in the words of the language", func() {
      var library = libraries[name];

      for (var key in objects.keys(library)) {
        var member = library[key];

        // a value of its own, like path.sep, is not called
        if (types.of(member) != "function") { member = func() { return nil; }; }

        var answers = [attempt(func() { return member(); })];

        for (var value in hostile) {
          arrays.push(answers, attempt(func() { return member(value); }));
          arrays.push(answers, attempt(func() { return member("ab", value); }));
          arrays.push(answers, attempt(func() { return member([2, 1], value); }));
          arrays.push(answers, attempt(func() { return member({ a: 1 }, value); }));
          arrays.push(answers, attempt(func() { return member(value, own); }));
        }

        for (var answer in answers) {
          var word = hostWordIn(answer);

          assert.isTrue(word == nil, name + "." + key + " says: " + answer);
        }
      }
    });
  }
});

describe("isolation: keys that name a prototype", func() {
  var parsed = json.parse("{\"__proto__\": {\"a\": 1}, \"constructor\": 2}");

  test("json keeps them as data", func() {
    assert.equal(json.stringify(parsed), "{\"__proto__\":{\"a\":1},\"constructor\":2}");
    assert.equal(
      json.stringify(json.parse("{\"__proto__\": {\"a\": 1}}", func(k, v) { return v; })),
      "{\"__proto__\":{\"a\":1}}",
    );
  });

  test("os.getenv knows the environment only", func() {
    assert.isNil(os.getenv("constructor"));
    assert.equal(os.getenv("toString", "none"), "none");
  });

  test("types.is and types.check know type names only", func() {
    assert.throws(func() { types.is(1, "constructor"); }, "a type name");
    assert.throws(func() { types.check(1, "toString"); }, "a type name");
  });

  test("crypto.randomString takes the characters of an unknown charset name", func() {
    assert.lengthOf(crypto.randomString(12, "constructor"), 12);
    assert.throws(func() { crypto.randomString(5, ""); }, "charset");
  });

  test("the parameters of an address are data", func() {
    var params = url.URLSearchParams("constructor=1&__proto__=2&a=3&a=4").toObject();

    assert.equal(json.stringify(params), "{\"constructor\":\"1\",\"__proto__\":\"2\",\"a\":[\"3\",\"4\"]}");
  });

  test("validation checks and keeps them", func() {
    var schema = validation.object({ a: validation.integer() });
    var checked = validation.parse(schema, json.parse("{\"a\": 1, \"__proto__\": {\"a\": \"x\"}}"));

    assert.equal(json.stringify(checked), "{\"a\":1,\"__proto__\":{\"a\":\"x\"}}");
    assert.isFalse(validation.isValid(validation.object({ toString: validation.string() }), {}));
  });
});

describe("isolation: functions and structs are not data", func() {
  test("json leaves out functions, struct types and private members", func() {
    assert.equal(json.stringify({ own: own, native: json.parse, type: Account, n: 1 }), "{\"n\":1}");
    assert.equal(json.stringify([own, Account]), "[null,null]");
    assert.equal(json.stringify(Account()), "{\"owner\":\"Ann\"}");
  });

  test("a member called toJSON is only a member", func() {
    assert.equal(json.stringify({ toJSON: json.parse, a: 1 }), "{\"a\":1}");
  });

  test("printing shows names", func() {
    var r = cli.mylang(["run", path.resolve("test", "fixtures", "host-output.ml"), "--no-colors"]);

    assert.equal(r.code, 0);
    assert.includes(r.out, "secretBody");
    assert.includes(r.out, "{\"one\":{\"owner\":\"Ann\"}}");

    for (var word in ["parentEnv", "BlockStatement", "class ", "extends ", "Symbol("]) {
      assert.isFalse(strings.includes(r.out, word), word);
    }
  });

  test("an object has no text to hash", func() {
    assert.throws(func() { crypto.hash("sha256", { a: 1 }); });
    assert.throws(func() { crypto.hash("sha256", own); });
  });

  test("a function in a text is its name", func() {
    assert.equal(strings.concat("f: ", own), "f: [Function: own]");
    assert.equal(strings.join([1, nil, { a: 1 }], "-"), "1--{ a: 1 }");
    assert.equal(strings.replace("a b", "b", { c: 1 }), "a { c: 1 }");
    assert.equal(strings.toString(nil), "nil");
  });
});

describe("isolation: callbacks and results get values of the language", func() {
  test("forEach of a collection passes the collection", func() {
    var set = collections.Set([1]);
    var map = collections.Map([["a", 1]]);
    var params = url.URLSearchParams("a=1");

    set.forEach(func(value, key, whole) { assert.equal(whole.size(), 1); assert.isTrue(whole.has(1)); });
    map.forEach(func(value, key, whole) { assert.equal(whole.get("a"), 1); });
    params.forEach(func(value, key, whole) { assert.equal(whole.get("a"), "1"); });
  });

  test("a collection is shown as it is now", func() {
    var set = collections.Set([1]);
    set.add("two");

    assert.equal(types.string(set), "Set(2) { [1,\"two\"] }");
    assert.equal(types.string(collections.Map([["a", { b: 1 }]])), "Map(1) { [[\"a\",{\"b\":1}]] }");
    assert.includes(types.string(collections.Set([own, types.bigint(5)])), "[Function: own]");
  });

  test("pairs are checked", func() {
    assert.includes(failure(func() { collections.Map([1]); }), "[key, value]");
    assert.includes(failure(func() { collections.Counter().update(5); }), "iterable");
  });

  test("a channel leaves the object of its options alone", func() {
    var sent = [];
    var options = { onSend: func(value) { arrays.push(sent, value); } };
    var hook = options.onSend;
    var channel = syncbox.Chan(1, options);

    channel.send(7);

    assert.equal(sent, [7]);
    assert.isTrue(options.onSend == hook);
    assert.isTrue(channel.onSend == hook);
  });
});

describe("isolation: a wrong argument is named", func() {
  test("nil is no options", func() {
    assert.lengthOf(crypto.randomPassword(8, nil), 8);
    assert.lengthOf(crypto.randomPassword(8, { exclude: "." }), 8);
  });

  test("dates and durations", func() {
    var zone = time.TimeZone("UTC");

    assert.equal(zone.offset(nil), 0);
    assert.includes(failure(func() { zone.offset("today"); }), "must be of type date");
    assert.includes(failure(func() { time.Duration(5).add(nil); }), "must be of type");
  });

  test("encodings", func() {
    assert.includes(failure(func() { bytes.Bytes("ab").toString(own); }), "must be of type string");
    assert.includes(failure(func() { crypto.hash("sha256", "a", { a: 1 }); }), "Invalid encoding: object");
  });

  test("what the engine says is never passed on", func() {
    assert.includes(failure(func() { strings.raw(nil); }), "wrong type");
  });
});

finish("isolation");
