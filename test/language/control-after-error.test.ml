// An error leaves calls and loops unfinished. Whoever catches it has to go on as if they
// had never been entered: `continue` and `break` belong to the loop around the `try`.
import "core:test" as { describe, test, assert, finish };
import "core:arrays";

func fail() { throw "failed"; }
func failInLoop() { for (var i in [1, 2]) { while (true) { fail(); } } }
func attempt(fn) { try { return fn(); } catch (e) { return "caught"; } }

describe("loops after a caught error", func() {
  test("continue in for-in", func() {
    var seen = [];

    for (var k in [1, 2, 3]) {
      if (k == 2) { continue; }
      arrays.push(seen, attempt(func() { return fail(); }) + k);
    }

    assert.equal(seen, ["caught1", "caught3"]);
  });

  test("continue in for and while", func() {
    var seen = [];

    for (var i = 0; i < 4; i++) {
      try { failInLoop(); } catch (e) {}
      if (i % 2 == 0) { continue; }
      arrays.push(seen, i);
    }

    var n = 0;

    while (n < 4) {
      n++;
      try { failInLoop(); } catch (e) {}
      if (n % 2 == 0) { continue; }
      arrays.push(seen, n);
    }

    assert.equal(seen, [1, 3, 1, 3]);
  });

  test("break", func() {
    var last = 0;

    for (var k in [1, 2, 3]) {
      last = k;
      attempt(failInLoop);
      if (k == 2) { break; }
    }

    assert.equal(last, 2);
  });

  test("continue and break inside catch and finally", func() {
    var seen = [];

    for (var k in [1, 2, 3, 4]) {
      try {
        failInLoop();
      } catch (e) {
        if (k == 1) { continue; }
        if (k == 3) { break; }
      }

      arrays.push(seen, k);
    }

    for (var k in [1, 2]) {
      try { failInLoop(); } catch (e) {} finally { continue; }
      arrays.push(seen, "never");
    }

    assert.equal(seen, [2]);
  });

  test("a try used as a value", func() {
    var seen = [];

    for (var k in [1, 2, 3]) {
      var value = try failInLoop() catch { return k; };
      if (value == 2) { continue; }
      arrays.push(seen, value);
    }

    assert.equal(seen, [1, 3]);
  });

  test("a loop inside a deferred block", func() {
    var seen = [];

    func work() {
      defer {
        for (var k in [1, 2, 3]) {
          if (k == 2) { continue; }
          arrays.push(seen, k);
        }
      }

      failInLoop();
    }

    attempt(work);
    assert.equal(seen, [1, 3]);
  });

  test("a loop of another function is still out of reach", func() {
    var message = "";

    for (var k in [1]) {
      attempt(failInLoop);
      try { arrays.forEach([1], func() { continue; }); } catch (e) { message = e.message; }
    }

    assert.includes(message, "iteration block");
  });
});

describe("an error instead of a return", func() {
  test("a deferred call that fails after return is caught", func() {
    func work() {
      try { defer fail(); return 1; } catch (e) { return "caught"; }
    }

    assert.equal(work(), "caught");
  });

  test("and after continue", func() {
    var seen = [];

    for (var k in [1, 2]) {
      try { defer fail(); continue; } catch (e) { arrays.push(seen, "caught"); }
      arrays.push(seen, k);
    }

    assert.equal(seen, ["caught", 1, "caught", 2]);
  });
});

finish("control after error");
