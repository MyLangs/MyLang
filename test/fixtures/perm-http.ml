// Run with --allow-net=127.0.0.1: requestOptions and redirects cannot reach another host.
import "core:coreio";
import "core:net/http";

var server = http.Server();
server.get("/same.ml", func(ctx) { ctx.redirect("http://127.0.0.1:47613/next.ml"); });
server.get("/away.ml", func(ctx) { ctx.redirect("http://localhost:47613/next.ml"); });
server.get("/next.ml", func(ctx) { ctx.send("var reached = true; export (reached);"); });
server.listen(47613, "127.0.0.1");

try {
  http.Request("http://127.0.0.1:47613/next.ml", { requestOptions: { hostname: "localhost" } }).send();
  coreio.print("options: ok");
} catch (e) {
  coreio.print("options: " + e.code);
}

try { import "http://127.0.0.1:47613/same.ml"; coreio.print("same host: ok"); } catch (e) { coreio.print("same host: " + e.code); }
try { import "http://127.0.0.1:47613/away.ml"; coreio.print("other host: ok"); } catch (e) { coreio.print("other host: " + e.code); }

server.close();
