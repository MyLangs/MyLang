// Run from a project with --allow-read=./data --allow-write=./data --allow-net
// --deny-net=evil.com: none of the ways a library offered out of ./data still leads out.
import "core:coreio";
import "core:fs";
import "core:path";
import "core:uuid";
import "core:strings";
import "core:process";
import "core:crypto";
import "core:net/http";

func attempt(name, use) {
  try {
    coreio.print(name + ": " + use());
  } catch (e) {
    coreio.print(name + ": " + e.code);
  }
}

var root = path.resolve(".");
var port = crypto.randomInt(30000, 60000);
var server = http.Server({ static: { root: root } });
server.get("/send", func(ctx) { ctx.sendFile(path.join(root, "b.txt")); });
server.listen(port, "127.0.0.1");

var client = http.Client({ baseURL: "http://127.0.0.1:" + port });
attempt("static inside", func() { return client.get("/data/a.txt").text(); });
attempt("static outside", func() { return client.get("/b.txt").status(); });
attempt("sendFile outside", func() { return client.get("/send").status(); });
server.close();

attempt("socket file", func() {
  http.Request("http://localhost/", { requestOptions: { socketPath: path.join(root, "b.txt") } }).send();
  return "sent";
});

attempt("link out", func() {
  fs.symlink(root, "data/up", "junction");
  return "made";
});

attempt("copy through a link", func() {
  fs.FSUtils().copyDir("data/sub", "data/out", { dereference: true });
  return fs.readFile("data/out/up/b.txt", "utf8");
});

// a random node has the multicast bit set; a network card's address never does
attempt("uuid node random", func() {
  return strings.includes("13579bdf", strings.slice(uuid.v1(), 25, 26));
});

attempt("evil.com. is evil.com", func() { return process.can("net", "evil.com."); });
