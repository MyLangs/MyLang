// The client refuses a body over its limit, and a small gzip answer that unfolds past
// maxDecompressedSize, before keeping it.
import "core:coreio";
import "core:net/http";
import "core:compress";
import "core:strings";

var big = strings.repeat("a", 4096);
var bomb = compress.gzip(strings.repeat("a", 1048576));

var server = http.Server();
server.get("/big", func(ctx) { ctx.send(big); });
server.get("/bomb", func(ctx) { ctx.send(bomb, 200, { "Content-Encoding": "gzip" }); });
var where = server.listen(0, "127.0.0.1");
var client = http.Client({ baseURL: "http://127.0.0.1:" + where.port });

func attempt(name, url, options) {
  try {
    var r = client.get(url, options);
    coreio.print(name + ": ok " + length(r.text()));
  } catch (e) {
    coreio.print(name + ": " + e.code);
  }
}

attempt("small enough", "/big", { maxResponseSize: 8192 });
attempt("too large", "/big", { maxResponseSize: 1024 });
attempt("bomb", "/bomb", { maxDecompressedSize: 65536 });
attempt("bomb allowed", "/bomb", {});

server.close();
