// Run with --allow-worker --max-workers=1 --timeout=20s: a worker is held to what is left.
import "core:coreio";
import "core:workers";
import "core:time";

// let the clock move: on a fast machine the time left would still round to 20.00s
time.Sleep(100);

coreio.print(workers.start(import.base + "/perm-nest-child.ml").receive());
