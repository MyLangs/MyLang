// Run from a project whose data/bomb.gz unpacks to far more than --max-memory allows.
import "core:coreio";
import "core:fs";
import "core:compress";

var out = compress.gunzip(fs.readFile("data/bomb.gz"));
coreio.print("unpacked " + out.length);
