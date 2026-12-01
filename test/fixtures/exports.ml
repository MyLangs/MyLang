var hidden = "private";

var name = "MyLang2";
var Version = 2;
var enabled = true;
var items = [1, 2, 3];
var config = { port: 8080 };
var constant = 100 as readonly;

func sum(a, b) {
  return a + b;
}

func getHidden() {
  return hidden;
}

func createCounter() {
  var count = 0;

  return func() {
    count += 1;
    return count;
  };
}

struct User {
  var name;

  func init(name) {
    this.name = name;
  }

  func getName() {
    return this.name;
  }
}

enum Status {
  Pending,
  Success,
  Failed
}

export (
  name,
  version: Version,
  enabled,
  items,
  config,
  constant,
  sum,
  getHidden,
  createCounter,
  User: User,
  Status
);