// Run from a project whose mylang.json has a permissions section.
import "core:coreio";
import "core:fs";
import "core:os";

func attempt(name, use) {
  try {
    use();
    coreio.print(name + ": ok");
  } catch (e) {
    coreio.print(name + ": " + e.code);
  }
}

attempt("inside", func() { fs.readFile("data/a.txt"); });
attempt("outside", func() { fs.readFile("b.txt"); });
attempt("env", func() { os.getenv("HOME"); });
