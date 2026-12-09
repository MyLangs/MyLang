// Run from a project with --allow-read=./data --allow-write=./data --allow-net=127.0.0.1
// --deny-net=evil.example: what a walk, a temp file, a package name and a request reach.
import "core:coreio";
import "core:fs";
import "core:path";
import "core:strings";
import "core:net/http";

func attempt(name, use) {
  try {
    coreio.print(name + ": " + use());
  } catch (e) {
    coreio.print(name + ": " + e.code);
  }
}

attempt("walk", func() {
  var names = [];
  fs.FSUtils().walk("data", func(file, stats) { names[length(names)] = path.basename(file); });
  return strings.join(names, ",");
});

attempt("temp", func() {
  var file = fs.FSUtils().createTemp("t-", ".txt", "data");
  return length(path.basename(file)) > 20;
});

attempt("package path", func() {
  import "../../elsewhere:dep";
  return "ran";
});

attempt("empty hostname", func() {
  http.Request("http://127.0.0.1:1/", { requestOptions: { hostname: "", host: "evil.example" } }).send();
  return "sent";
});
