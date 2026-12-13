# `syncbox`

Channels and locks for tasks that run at the same time.

```ml
import "core:syncbox";
```

Tasks started with `spawn` share the interpreter's single thread, so they never race over
memory — but they still need a way to hand work to each other and to wait for results. A
channel is that way. When a task waits in the middle of changing shared data, a `Mutex`,
a `Semaphore` or a `Once` keeps the others out until it is done.

To collect the results of tasks, use `wait` (`wait.all`, `wait.race`, `wait.timeout`,
`wait.each`…); how the two fit together is described in the main README, under
[spawn, wait and syncbox together](../../README.md#spawn-wait-and-syncbox-together).

## Suspension

| Method                   | Suspends | Description                                          |
| ------------------------ | -------- | ---------------------------------------------------- |
| `syncbox.Chan(capacity)` | —        | create a channel; `0` is unbuffered                  |
| `chan.send(value)`       | yes      | hand over a value, parking while the channel is full |
| `chan.recv()`            | yes      | take a value, parking while the channel is empty     |
| `chan.tryRecv()`         | —        | take a value or `nil`, never parking                 |
| `chan.trySend(value)`    | —        | hand over a value if there is room; `false` if not   |
| `chan.close()`           | —        | no more values will be sent                          |
| `chan.len()`             | —        | values buffered right now                            |
| `chan.cap()`             | —        | how many it can buffer                               |
| `chan.isClosed()`        | —        | has it been closed?                                  |
| `syncbox.Mutex()`        | —        | create a lock for one task at a time                 |
| `mutex.lock()`           | yes      | take the lock, parking while another task holds it   |
| `mutex.unlock()`         | —        | give it back; the longest-waiting task gets it next  |
| `mutex.tryLock()`        | —        | take it if it is free; `false` if not                |
| `mutex.isLocked()`       | —        | is it held right now?                                |
| `syncbox.Semaphore(n)`   | —        | create `n` permits: at most `n` tasks at a time      |
| `sem.acquire()`          | yes      | take a permit, parking while none is free            |
| `sem.release()`          | —        | give a permit back                                   |
| `sem.tryAcquire()`       | —        | take a permit if one is free; `false` if not         |
| `sem.available()`        | —        | permits free right now                               |
| `syncbox.Once()`         | —        | create a one-time initialiser                        |
| `once.do(fn)`            | yes      | run `fn` the first time; the others wait for it      |
| `once.done()`            | —        | has `fn` finished successfully?                      |

Sending and receiving park only the task that asked, so every other task keeps running.
That is what makes a producer and a consumer able to run at the same time:

```ml
var jobs = syncbox.Chan(10);

var producer = spawn {
  for (var i = 0; i < 100; i++) { jobs.send(i); }
  jobs.close();
};

var consumer = spawn {
  while (true) {
    var job = jobs.recv();
    if (job == nil) { break; }
    handle(job);
  }
};

wait producer;
wait consumer;
```

## Examples

### A worker pool

```ml
import "core:syncbox";

var jobs = syncbox.Chan(0);
var results = syncbox.Chan(0);

for (var w = 0; w < 4; w++) {
  spawn {
    while (true) {
      var job = jobs.recv();
      if (job == nil) { break; }
      results.send(handle(job));
    }
  }
}

var feeding = spawn {
  for (var job in allJobs) { jobs.send(job); }
  jobs.close();
}

for (var i = 0; i < length(allJobs); i++) {
  coreio.print(results.recv());
}
```

### Signalling that something is done

```ml
var ready = syncbox.Chan(0);

var setup = spawn {
  setUpEverything();
  ready.send(true);
}

ready.recv();      // parks until the setup is finished
coreio.print("ready");
```

### Taking what is there without waiting

```ml
var pending = chan.tryRecv();

if (pending == nil) {
  coreio.print("nothing queued");
}
```

### One task at a time: `Mutex`

Tasks switch only where one waits, so code that reads and writes shared data with no wait in
between is safe as it is. A `Mutex` is for code that _does_ wait in the middle:

```ml
import "core:syncbox";
import "core:time";

var mu = syncbox.Mutex();
var account = { balance: 100 };

func withdraw(amount) {
  mu.lock();
  defer mu.unlock();           // given back however the function ends

  var current = account.balance;
  time.Sleep(10);              // another task runs here
  account.balance = current - amount;
}

wait.all([spawn { withdraw(30); }, spawn { withdraw(50); }]);
// 20; without the lock both tasks read 100 and one update is lost
```

- Tasks that wait for the lock get it in the order they asked.
- A `Mutex` is not reentrant: a task that locks it twice is stopped with `MUTEX_REENTRANT`
  instead of waiting for ever. `unlock()` of a free one is `MUTEX_NOT_LOCKED`.
- Always pair `lock()` with `defer unlock()`. A cancelled task runs its `defer`s, so the lock is
  given back even when `wait.race` or `wait.timeout` stops the task holding it; a task
  cancelled while it is still waiting for the lock simply leaves the queue.

### At most n at a time: `Semaphore`

```ml
var requests = syncbox.Semaphore(3);    // at most 3 requests at once

func download(url) {
  requests.acquire();
  defer requests.release();
  return http.get(url);
}

var pages = wait.all([spawn { return download(a); }, spawn { return download(b); }]);
```

`runtime.Scheduler(n)` limits whole jobs; a `Semaphore` limits one piece of code inside tasks
that otherwise run freely. A `release()` with no permit taken is `SEMAPHORE_RELEASE`, and the
size must be a whole number from 1 (`SEMAPHORE_SIZE`).

### Set up once: `Once`

```ml
var once = syncbox.Once();

func config() {
  return once.do(func() {
    return json.parse(fs.readFile("config.json"));
  });
}
```

The first `do` runs the function; a task that calls `do` while it runs waits for it, and every
caller gets the same result. If the function fails, the error goes to the task that ran it and
the next `do` tries again; `once.done()` is `true` only after a success.

## Notes

- An unbuffered channel (`Chan(0)`) hands the value over directly: the sender parks until
  a receiver takes it. A buffered one lets the sender run ahead by `capacity` values.
- `recv()` on a closed, empty channel returns `nil`; that is the usual way to end a
  consumer loop.
- A channel passes values between tasks in one program. To cross threads, use `workers`,
  where messages are copied rather than shared.
- Locks also work between the tasks of one program only. Workers share no memory, so they need
  none.
- Every misuse of a lock is a `SyncError` with its own `code`.
