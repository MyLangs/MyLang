import "core:test" as { describe, test, assert, finish };
import "syncbox";
import "time";

describe("syncbox: buffered channels", func() {
  test("capacity and length", func() {
    var c = syncbox.Chan(3);
    assert.equal(c.cap(), 3);
    assert.equal(c.len(), 0);
    c.send(1);
    c.send(2);
    assert.equal(c.len(), 2);
  });

  test("values arrive in FIFO order by default", func() {
    var c = syncbox.Chan(3);
    c.send(1);
    c.send(2);
    c.send(3);
    assert.equal(c.recv(), 1);
    assert.equal(c.recv(), 2);
    assert.equal(c.recv(), 3);
    assert.equal(c.len(), 0);
  });

  test("lifo mode returns the newest value first", func() {
    var c = syncbox.Chan(3, { mode: "lifo" });
    c.send(1);
    c.send(2);
    c.send(3);
    assert.equal(c.recv(), 3);
    assert.equal(c.recv(), 2);
    assert.equal(c.recv(), 1);
  });

  test("explicit fifo mode", func() {
    var c = syncbox.Chan(3, { mode: "fifo" });
    c.send(1);
    c.send(2);
    assert.equal(c.recv(), 1);
  });

  test("any value can be sent, including nil and objects", func() {
    var c = syncbox.Chan(3);
    var o = { a: 1 };
    c.send(o);
    c.send(nil);
    c.send([1, 2]);
    assert.equal(c.recv(), o);
    assert.isNil(c.recv());
    assert.equal(c.recv(), [1, 2]);
  });

  test("trySend and tryRecv never block", func() {
    var c = syncbox.Chan(1);
    assert.isTrue(c.trySend("a"));
    assert.isFalse(c.trySend("b"));
    assert.equal(c.tryRecv(), "a");
    assert.isNil(c.tryRecv());
  });

  test("an empty channel's tryRecv returns nil", func() {
    assert.isNil(syncbox.Chan(2).tryRecv());
  });

  test("a channel of size 0 has no buffer for trySend", func() {
    var c = syncbox.Chan(0);
    assert.isFalse(c.trySend(1));
    assert.equal(c.len(), 0);
  });
});

describe("syncbox: overflow policies", func() {
  test("drop oldest evicts the head when full", func() {
    var c = syncbox.Chan(2, { drop: "oldest" });
    c.send(1);
    c.send(2);
    c.send(3);
    assert.equal(c.len(), 2);
    assert.equal(c.recv(), 2);
    assert.equal(c.recv(), 3);
  });

  test("drop newest discards the new value when full", func() {
    var c = syncbox.Chan(2, { drop: "newest" });
    c.send(1);
    c.send(2);
    c.send(3);
    assert.equal(c.len(), 2);
    assert.equal(c.recv(), 1);
    assert.equal(c.recv(), 2);
  });

  test("sends never block when a drop policy is set", func() {
    var c = syncbox.Chan(1, { drop: "newest" });
    for (var i = 0; i < 10; i++) { c.send(i); }
    assert.equal(c.recv(), 0);
  });
});

describe("syncbox: blocking behaviour", func() {
  test("an unbuffered send waits for the receiver (rendezvous)", func() {
    var c = syncbox.Chan(0);
    var got = [];
    var receiver = spawn { got[length(got)] = c.recv(); };
    c.send("hello");
    wait receiver;
    assert.equal(got, ["hello"]);
  });

  test("producer and consumer exchange values in order", func() {
    var c = syncbox.Chan(0);
    var out = [];
    var consumer = spawn {
      for (var i = 0; i < 3; i++) { out[length(out)] = c.recv(); }
    };
    for (var i = 0; i < 3; i++) { c.send(i * 10); }
    wait consumer;
    assert.equal(out, [0, 10, 20]);
  });

  test("recv waits until something is sent", func() {
    var c = syncbox.Chan(1);
    var log = [];
    var receiver = spawn {
      log[length(log)] = "waiting";
      var v = c.recv();
      log[length(log)] = v;
    };
    time.Sleep(20);
    log[length(log)] = "sending";
    c.send(42);
    wait receiver;
    assert.equal(log, ["waiting", "sending", 42]);
  });

  test("send waits while the buffer is full and resumes after a recv", func() {
    var c = syncbox.Chan(1);
    var log = [];
    var sender = spawn {
      c.send(1);
      log[length(log)] = "sent1";
      c.send(2);
      log[length(log)] = "sent2";
    };
    time.Sleep(20);
    assert.equal(log, ["sent1"]);
    assert.equal(c.recv(), 1);
    wait sender;
    assert.equal(log, ["sent1", "sent2"]);
    assert.equal(c.recv(), 2);
  });

  test("several blocked senders are released in order", func() {
    var c = syncbox.Chan(1);
    var senders = [];
    c.send(0);
    for (var i = 1; i <= 3; i++) {
      var n = i;
      senders[length(senders)] = spawn { c.send(n); };
      time.Sleep(5);
    }
    var received = [];
    for (var j = 0; j < 4; j++) { received[length(received)] = c.recv(); }
    for (var s in senders) { wait s; }
    assert.equal(received, [0, 1, 2, 3]);
  });

  test("a recv timeout returns nil when nothing arrives", func() {
    var c = syncbox.Chan(1, { timeout: 30 });
    var start = time.now();
    assert.isNil(c.recv());
    assert.greaterOrEqual(time.now() - start, 25);
  });

  test("a fan-in of several producers", func() {
    var c = syncbox.Chan(0);
    var producers = [];
    for (var i = 0; i < 3; i++) {
      var id = i;
      producers[length(producers)] = spawn { c.send(id); };
    }
    var seen = [];
    for (var j = 0; j < 3; j++) { seen[length(seen)] = c.recv(); }
    for (var p in producers) { wait p; }
    assert.lengthOf(seen, 3);
    assert.includes(seen, 0);
    assert.includes(seen, 1);
    assert.includes(seen, 2);
  });
});

describe("syncbox: closing", func() {
  test("isClosed reflects close()", func() {
    var c = syncbox.Chan(1);
    assert.isFalse(c.isClosed());
    c.close();
    assert.isTrue(c.isClosed());
  });

  test("buffered values can still be received after close", func() {
    var c = syncbox.Chan(2);
    c.send(1);
    c.close();
    assert.equal(c.recv(), 1);
    assert.isNil(c.recv());
  });

  test("sending on a closed channel is an error", func() {
    var c = syncbox.Chan(1);
    c.close();
    assert.throws(func() { c.send(1); }, "closed or expired");
    assert.isFalse(c.trySend(1));
  });

  test("closing twice is harmless", func() {
    var c = syncbox.Chan(1);
    c.close();
    assert.doesNotThrow(func() { c.close(); });
  });

  test("a closed empty channel returns nil immediately", func() {
    var c = syncbox.Chan(0);
    c.close();
    assert.isNil(c.recv());
  });

  test("a time-to-live expires the channel", func() {
    var c = syncbox.Chan(1, { ttl: 20 });
    time.Sleep(40);
    assert.throws(func() { c.send(1); }, "closed or expired");
    assert.isFalse(c.trySend(1));
  });
});

describe("syncbox: replay and hooks", func() {
  test("replay keeps the most recent sends", func() {
    var c = syncbox.Chan(5, { replay: 2 });
    c.send(1);
    c.send(2);
    c.send(3);
    assert.equal(c.getReplay(), [2, 3]);
  });

  test("replayClear forgets them", func() {
    var c = syncbox.Chan(5, { replay: 2 });
    c.send(1);
    c.replayClear();
    assert.equal(c.getReplay(), []);
  });

  test("without the replay option nothing is kept", func() {
    var c = syncbox.Chan(5);
    c.send(1);
    assert.equal(c.getReplay(), []);
  });

  test("onSend, onRecv and onClose hooks fire", func() {
    var log = [];
    var c = syncbox.Chan(2, {
      onSend: func(v) { log[length(log)] = "send" + v; },
      onRecv: func(v) { log[length(log)] = "recv" + v; },
      onClose: func() { log[length(log)] = "closed"; }
    });
    c.send(1);
    c.recv();
    c.close();
    time.Sleep(20);
    assert.equal(log, ["send1", "recv1", "closed"]);
  });
});

describe("syncbox: validation", func() {
  test("the size must be a number", func() {
    assert.throws(func() { syncbox.Chan("x"); }, "must be of type number");
  });

  test("options must be an object", func() {
    assert.throws(func() { syncbox.Chan(1, 5); }, "must be of type object");
  });
});

describe("syncbox: Mutex", func() {
  func account() {
    return { balance: 100 };
  }

  test("keeps two tasks from interleaving across a wait", func() {
    var mu = syncbox.Mutex();
    var safe = account();

    func withdraw(amount) {
      mu.lock();
      defer mu.unlock();
      var current = safe.balance;
      time.Sleep(5);
      safe.balance = current - amount;
    }

    wait.all([spawn { withdraw(30); }, spawn { withdraw(50); }]);

    assert.equal(safe.balance, 20);
    assert.isFalse(mu.isLocked());
  });

  test("without it the same code loses an update", func() {
    var unsafe = account();

    func withdraw(amount) {
      var current = unsafe.balance;
      time.Sleep(5);
      unsafe.balance = current - amount;
    }

    wait.all([spawn { withdraw(30); }, spawn { withdraw(50); }]);

    assert.notEqual(unsafe.balance, 20);
  });

  test("waiting tasks get the lock in the order they asked", func() {
    var mu = syncbox.Mutex();
    var order = [];
    var tasks = [];

    mu.lock();

    for (var i in [1, 2, 3]) {
      tasks[length(tasks)] = spawn {
        mu.lock();
        order[length(order)] = i;
        mu.unlock();
      };
    }

    time.Sleep(5);
    mu.unlock();
    wait.all(tasks);

    assert.equal(order, [1, 2, 3]);
  });

  test("tryLock never waits", func() {
    var mu = syncbox.Mutex();

    assert.isTrue(mu.tryLock());
    assert.isFalse(mu.tryLock());
    mu.unlock();
    assert.isFalse(mu.isLocked());
  });

  test("unlocking a free Mutex and locking it twice are errors", func() {
    var mu = syncbox.Mutex();
    var err = assert.throws(func() { mu.unlock(); }, "not locked");

    assert.equal(err.name, "SyncError");
    assert.equal(err.code, "MUTEX_NOT_LOCKED");

    mu.lock();
    assert.throws(func() { mu.lock(); }, "not reentrant");
    mu.unlock();
  });

  test("a task cancelled while it waits does not keep the lock", func() {
    var mu = syncbox.Mutex();
    var ran = false;

    mu.lock();

    var waiter = spawn { mu.lock(); ran = true; };

    time.Sleep(5);
    waiter.cancel();
    mu.unlock();
    time.Sleep(5);

    assert.isFalse(ran);
    assert.isFalse(mu.isLocked());
  });

  test("a task cancelled while it holds the lock releases it through defer", func() {
    var mu = syncbox.Mutex();
    var holder = spawn {
      mu.lock();
      defer mu.unlock();
      time.Sleep(100);
    };

    time.Sleep(5);
    assert.isTrue(mu.isLocked());
    holder.cancel();
    time.Sleep(5);
    assert.isFalse(mu.isLocked());
  });

  test("wait.race cancelling a holder frees the lock as well", func() {
    var mu = syncbox.Mutex();
    var holder = spawn {
      mu.lock();
      defer mu.unlock();
      time.Sleep(100);
    };
    var quick = spawn { time.Sleep(5); return "quick"; };

    assert.equal(wait.race([holder, quick]), "quick");
    time.Sleep(5);
    assert.isFalse(mu.isLocked());
  });
});

describe("syncbox: Semaphore", func() {
  test("lets at most n tasks in at once", func() {
    var sem = syncbox.Semaphore(2);
    var running = 0;
    var peak = 0;
    var jobs = [];

    for (var i in [1, 2, 3, 4, 5]) {
      jobs[length(jobs)] = spawn {
        sem.acquire();
        defer sem.release();
        running++;
        if (running > peak) {
          peak = running;
        }
        time.Sleep(10);
        running--;
      };
    }

    wait.all(jobs);

    assert.equal(peak, 2);
    assert.equal(sem.available(), 2);
  });

  test("tryAcquire and available", func() {
    var sem = syncbox.Semaphore(1);

    assert.equal(sem.available(), 1);
    assert.isTrue(sem.tryAcquire());
    assert.isFalse(sem.tryAcquire());
    assert.equal(sem.available(), 0);
    sem.release();
    assert.equal(sem.available(), 1);
  });

  test("a release without an acquire is an error", func() {
    var err = assert.throws(func() { syncbox.Semaphore(1).release(); }, "no permit taken");

    assert.equal(err.code, "SEMAPHORE_RELEASE");
  });

  test("the size must be a whole number from 1", func() {
    assert.throws(func() { syncbox.Semaphore(0); }, "1 or more, got 0");
    assert.throws(func() { syncbox.Semaphore(1.5); }, "got 1.5");
    assert.throws(func() { syncbox.Semaphore("2"); }, "got a string");
  });

  test("a task cancelled while it waits gives its turn to the next", func() {
    var sem = syncbox.Semaphore(1);

    sem.acquire();

    var cancelled = spawn { sem.acquire(); };
    var next = spawn { sem.acquire(); return "next"; };

    time.Sleep(5);
    cancelled.cancel();
    sem.release();

    assert.equal(wait.timeout(next, 200), "next");
  });
});

describe("syncbox: Once", func() {
  test("runs the function once and gives every caller its result", func() {
    var once = syncbox.Once();
    var loads = 0;

    func config() {
      return once.do(func() {
        loads++;
        time.Sleep(10);
        return { port: 8080 };
      });
    }

    var both = wait.all([spawn { return config(); }, spawn { return config(); }]);

    assert.equal(both, [{ port: 8080 }, { port: 8080 }]);
    assert.equal(config(), { port: 8080 });
    assert.equal(loads, 1);
    assert.isTrue(once.done());
  });

  test("a failure goes to the caller and the next do tries again", func() {
    var once = syncbox.Once();

    assert.throws(func() { once.do(func() { throw "boom"; }); }, "boom");
    assert.isFalse(once.done());
    assert.equal(once.do(func() { return "ok"; }), "ok");
    assert.isTrue(once.done());
  });

  test("do needs a function", func() {
    assert.throws(func() { syncbox.Once().do(5); });
  });
});

finish("syncbox");
