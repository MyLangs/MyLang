// What the functions of core:coreio that show a value print for code and structs.
import "core:coreio";
import "core:json";

struct Account {
  private var pin = 1234;
  var owner = "Ann";
}

func secretBody(a) { return a; }

coreio.dir({ own: secretBody, native: json.parse, type: Account });
coreio.dirxml([json.parse]);
coreio.table([{ own: secretBody, native: json.parse }]);
coreio.printJSON({ own: secretBody, native: json.parse, type: Account, one: Account() }, 0);
