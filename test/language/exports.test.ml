import "core:test" as {
  describe,
  test,
  beforeEach,
  assert,
  finish
};

import "../fixtures/exports.ml" as mod;
import "../fixtures/exports.ml" as {
  name,
  sum
};

import "../fixtures/state.ml" as state;
import "../fixtures/reexport.ml" as reexport;
import "../fixtures/concurrent.ml" as concurrent;

describe("export: values", func() {
  test("exports a string", func() {
    assert.equal(mod.name, "MyLang2");
  });

  test("exports a number", func() {
    assert.equal(mod.version, 2);
  });

  test("exports a boolean", func() {
    assert.equal(mod.enabled, true);
  });

  test("exports an array", func() {
    assert.typeOf(mod.items, "array");
    assert.equal(length(mod.items), 3);
    assert.equal(mod.items[0], 1);
    assert.equal(mod.items[1], 2);
    assert.equal(mod.items[2], 3);
  });

  test("exports an object", func() {
    assert.typeOf(mod.config, "object");
    assert.equal(mod.config.port, 8080);
  });

  test("exports a readonly value", func() {
    assert.equal(mod.constant, 100);
  });
});

describe("export: functions", func() {
  test("exports a callable function", func() {
    assert.equal(mod.sum(10, 20), 30);
  });

  test("preserves module scope", func() {
    assert.equal(mod.getHidden(), "private");
  });

  test("preserves closure state", func() {
    var counter = mod.createCounter();

    assert.equal(counter(), 1);
    assert.equal(counter(), 2);
    assert.equal(counter(), 3);
  });

  test("creates independent closures", func() {
    var a = mod.createCounter();
    var b = mod.createCounter();

    assert.equal(a(), 1);
    assert.equal(a(), 2);
    assert.equal(b(), 1);
    assert.equal(a(), 3);
    assert.equal(b(), 2);
  });

  test("supports passing exported functions", func() {
    func execute(callback, a, b) {
      return callback(a, b);
    }

    assert.equal(execute(mod.sum, 5, 10), 15);
  });
});

describe("export: structs and enums", func() {
  test("exports a struct", func() {
    var user = mod.User("Alex");

    assert.equal(user.name, "Alex");
  });

  test("preserves struct methods", func() {
    var user = mod.User("Alex");

    assert.equal(user.getName(), "Alex");
  });

  test("creates independent struct instances", func() {
    var a = mod.User("Alex");
    var b = mod.User("John");

    assert.equal(a.getName(), "Alex");
    assert.equal(b.getName(), "John");
  });

  test("exports an enum", func() {
    assert.isTrue("Pending" in mod.Status);
    assert.isTrue("Success" in mod.Status);
    assert.isTrue("Failed" in mod.Status);
  });

  test("preserves distinct enum members", func() {
    assert.isTrue(
      mod.Status.Pending != mod.Status.Success
    );

    assert.isTrue(
      mod.Status.Success != mod.Status.Failed
    );
  });
});

describe("export: visibility", func() {
  test("exposes explicitly exported members", func() {
    assert.isTrue("name" in mod);
    assert.isTrue("sum" in mod);
    assert.isTrue("User" in mod);
    assert.isTrue("Status" in mod);
  });

  test("does not expose private members", func() {
    assert.isTrue(!("hidden" in mod));
  });

  test("private members remain accessible internally", func() {
    assert.equal(mod.getHidden(), "private");
  });

  test("rejects importing a private member", func() {
    assert.throws(func() {
      import "../fixtures/exports.ml" as { hidden };
    });
  });

  test("rejects importing a nonexistent member", func() {
    assert.throws(func() {
      import "../fixtures/exports.ml" as { nonexistent };
    });
  });
});

describe("export: named imports", func() {
  test("imports an exported variable", func() {
    assert.equal(name, "MyLang2");
  });

  test("imports an exported function", func() {
    assert.equal(sum(5, 10), 15);
  });

  test("imports multiple exported members", func() {
    import "../fixtures/exports.ml" as {
      version,
      enabled,
      config
    };

    assert.equal(version, 2);
    assert.equal(enabled, true);
    assert.equal(config.port, 8080);
  });

  test("imports an exported struct directly", func() {
    import "../fixtures/exports.ml" as { User };

    var user = User("Alex");

    assert.equal(user.getName(), "Alex");
  });
});

describe("export: module caching", func() {
  beforeEach(func() {
    state.reset();
  });

  test("initializes a module only once", func() {
    import "../fixtures/state.ml" as another;

    assert.equal(state.getInitializationCount(), 1);
    assert.equal(another.getInitializationCount(), 1);
  });

  test("shares internal state across imports", func() {
    import "../fixtures/state.ml" as another;

    assert.equal(state.increment(), 1);
    assert.equal(another.increment(), 2);
    assert.equal(state.getCount(), 2);
  });

  test("preserves exported object references", func() {
    import "../fixtures/state.ml" as another;

    state.state.value = 100;

    assert.equal(another.state.value, 100);
  });

  test("shares state with named imports", func() {
    import "../fixtures/state.ml" as { increment };

    assert.equal(increment(), 1);
    assert.equal(state.getCount(), 1);
  });

  test("normalizes equivalent module paths", func() {
    import "../fixtures/./state.ml" as another;

    state.increment();

    assert.equal(another.getCount(), 1);
  });
});

describe("export: re-exports", func() {
  test("re-exports a variable", func() {
    assert.equal(reexport.name, "MyLang2");
  });

  test("re-exports a function", func() {
    assert.equal(reexport.sum(10, 20), 30);
  });

  test("re-exports a struct", func() {
    var user = reexport.User("Alex");

    assert.equal(user.getName(), "Alex");
  });

  test("does not expose unrelated members", func() {
    assert.isTrue(!("hidden" in reexport));
    assert.isTrue(!("version" in reexport));
    assert.isTrue(!("config" in reexport));
  });
});

describe("export: concurrency", func() {
  test("exports a function that suspends execution", func() {
    assert.equal(concurrent.delayedValue(42), 42);
  });

  test("runs exported functions in spawned tasks", func() {
    var task = spawn concurrent.delayedValue(100);

    var waitTask = wait task;

    assert.equal(waitTask.result, 100);
  });

  test("supports multiple concurrent calls", func() {
    var a = spawn concurrent.delayedValue(10);
    var b = spawn concurrent.delayedValue(20);
    var c = spawn concurrent.delayedValue(30);

    var waitTaskA = wait a;
    var waitTaskB = wait b;
    var waitTaskC = wait c;

    assert.equal(waitTaskA.result, 10);
    assert.equal(waitTaskB.result, 20);
    assert.equal(waitTaskC.result, 30);
  });

  test("exports functions using spawn and wait", func() {
    assert.equal(concurrent.parallelSum(10, 20), 30);
  });

  test("exports functions returning channels", func() {
    var channel = concurrent.createChannel();

    channel.send(42);

    assert.equal(channel.recv(), 42);
  });

  test("shares a module between concurrent tasks", func() {
    state.reset();

    func startIncrementFirst() {
      import "../fixtures/state.ml" as first;

      return first.increment();
    }

    var a = spawn startIncrementFirst();

    func startIncrementSecond() {
      import "../fixtures/state.ml" as second;

      return second.increment();
    }

    var b = spawn startIncrementSecond();

    wait a;
    wait b;

    assert.equal(state.getCount(), 2);
  });
});

describe("export: circular dependencies", func() {
  test("resolves circular module imports", func() {
    import "../fixtures/circular-a.ml" as a;
    import "../fixtures/circular-b.ml" as b;

    assert.equal(a.getName(), "A");
    assert.equal(b.getName(), "B");
  });

  test("preserves exports across circular imports", func() {
    import "../fixtures/circular-a.ml" as a;
    import "../fixtures/circular-b.ml" as b;

    assert.equal(a.getOtherName(), "B");
    assert.equal(b.getOtherName(), "A");
  });
});

describe("export: errors", func() {
  test("rejects exporting an undefined identifier", func() {
    assert.throws(func() {
      import "../fixtures/invalid.ml" as invalid;
    }, "nonexistent is not defined");
  });

  test("rejects duplicate export names", func() {
    assert.throws(func() {
      import "../fixtures/duplicate.ml" as duplicate;
    }, "Duplicate export name");
  });

  test("protects exported readonly values", func() {
    assert.throws(func() {
      mod.constant = 200;
    }, "read only property");

    assert.equal(mod.constant, 100);
  });
});

finish("export");
