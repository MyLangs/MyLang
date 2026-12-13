import "core:coreio";
var task = spawn { return 5; };
coreio.print((wait task).result);
