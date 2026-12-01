import "core:time";
import "core:syncbox";

func delayedValue(value) {
  time.Sleep(10);
  return value;
}

func parallelSum(a, b) {
  var first = spawn delayedValue(a);
  var second = spawn delayedValue(b);

  var firstWait = wait first;
  var secondWait = wait second;

  return firstWait.result + secondWait.result;
}

func createChannel() {
  return syncbox.Chan(1);
}

export (
  delayedValue,
  parallelSum,
  createChannel
);