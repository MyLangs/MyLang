// Run with --deny-private-net: a host name that resolves to a private address is refused
// after DNS, while an address --allow-net names exactly stays reachable.
import "core:coreio";
import "core:tcp";
import "core:net/http";

var server = defer tcp.listen(0, "127.0.0.1");

func attempt(name, connect) {
  try {
    connect();
    coreio.print(name + ": ok");
  } catch (e) {
    coreio.print(name + ": " + e.code);
  }
}

attempt("by name", func() { tcp.connect("localhost", server.port).close(); });
attempt("by address", func() { tcp.connect("127.0.0.1", server.port).close(); });
attempt("http by name", func() { http.Request("http://localhost:" + server.port + "/", { timeout: 1000 }).send(); });
