import "./circular-b.ml" as b;

func getName() {
  return "A";
}

func getOtherName() {
  return b.getName();
}

export (
  getName,
  getOtherName
);