import "core:workers";
import "core:process";

var timeout = process.permissions().timeout;

if (worker.data == "inner") {
  worker.post("inner");
} else {
  try {
    workers.start(import.base + "/perm-nest-child.ml", { data: "inner" });
    worker.post("nested: ok, timeout " + timeout);
  } catch (e) {
    worker.post("nested: " + e.code + ", timeout " + timeout);
  }
}
