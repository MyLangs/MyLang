// Run with --allow-worker --max-workers=1 --timeout=20s: a worker is held to what is left.
import "core:coreio";
import "core:workers";

coreio.print(workers.start(import.base + "/perm-nest-child.ml").receive());
