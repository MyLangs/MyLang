var count = 0;
var state = { value: 0 };
var initializationCount = 0;

initializationCount += 1;

func increment() {
  count += 1;
  return count;
}

func getCount() {
  return count;
}

func getInitializationCount() {
  return initializationCount;
}

func reset() {
  count = 0;
  state.value = 0;
}

export (
  state,
  increment,
  getCount,
  getInitializationCount,
  reset
);