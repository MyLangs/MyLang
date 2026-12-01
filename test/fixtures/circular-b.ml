import "./circular-a.ml" as a;

func getName() {
  return "B";
}

func getOtherName() {
  return a.getName();
}

export (
  getName,
  getOtherName
);