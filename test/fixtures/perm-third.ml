// Run from a project with --allow-read=. --allow-write=./data/out: a key a library writes
// for the program, and an archive unpacked where a link already waits.
import "core:coreio";
import "core:objects";
import "core:json";
import "core:archive";

func attempt(name, use) {
  try {
    coreio.print(name + ": " + use());
  } catch (e) {
    coreio.print(name + ": refused");
  }
}

attempt("merge __proto__", func() {
  objects.merge({}, json.parse("{\"__proto__\": {\"polluted\": true}}"));
  return "merged";
});

attempt("groupBy __proto__", func() {
  objects.groupBy({ polluted: true }, func(value, key) { return "__proto__"; });
  return "grouped";
});

coreio.print("fresh object: " + ("polluted" in {}));

attempt("extract through a link", func() {
  archive.extract(archive.zip([{ name: "link/pwn.txt", data: "owned" }]), "data/out");
  return "written";
});
