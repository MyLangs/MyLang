// Run with --deny-read=./test/fixtures: other spellings of a denied path stay denied.
import "core:coreio";
import "core:fs";
import "core:os";
import "core:strings";

var cwd = os.getcwd();
var rest = strings.slice(cwd, 2) + "/test/fixtures/note.txt";
var drive = strings.slice(cwd, 0, 1);

func attempt(name, target) {
  try {
    fs.readFile(target);
    coreio.print(name + ": bypass");
  } catch (e) {
    coreio.print(name + ": " + e.code);
  }
}

attempt("case", "TEST/FIXTURES/note.txt");
attempt("drive", strings.toLowerCase(drive) + ":" + rest);
attempt("device", "//?/" + drive + ":" + rest);
attempt("share", "//localhost/" + drive + "$" + rest);

os.chdir("test/fixtures");
attempt("chdir", "note.txt");
