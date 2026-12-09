/**
 * The prototypes every plain object, array and function shares, closed to new members
 * before a program runs.
 *
 * The language never lets a program name `__proto__`, but a library that writes a key the
 * program chose - `objects.merge` with a parsed `{"__proto__": ...}`, `objects.groupBy`
 * with a key of `"__proto__"` - wrote into `Object.prototype` for the whole interpreter.
 * Every host option bag then inherited it: a `path` there sent `tcp.connect` to a named
 * pipe instead of the host that was checked, and an `env` key reached every child.
 * Not frozen: packages assign over inherited members such as `fn.bind`, which a frozen
 * prototype refuses.
 */
let hardened = false;

function hardenIntrinsics(): void {
  if (hardened) return;

  hardened = true;

  for (const shared of [
    Object.prototype,
    Array.prototype,
    Function.prototype,
  ]) {
    Object.preventExtensions(shared);
  }
}

export { hardenIntrinsics };
