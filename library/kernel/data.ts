/**
 * Objects and lists of a program, read and written by a library.
 *
 * `key in obj`, `obj[key] = value`, `obj.hasOwnProperty(key)`, `String(value)` and
 * `Object.keys(value)` all reach past the program's data: into the prototypes every object
 * shares (`"constructor"` is the host's `Object`), into host objects, into the source text
 * of the interpreter's own functions. A library that works on values the program gave it,
 * or with keys the program chose, goes through here instead.
 */

import {
  defineMember,
  isProgramObject,
  memberNames,
} from "../../src/runtime/members";
import { StmtType } from "../../src/ast/StmtType";
import { toText } from "../coreio/formatters";
import { isTypeArgs } from "../utils/utils";
import { failType, type Thrower } from "./validate";

/** `key` as the name of a member; anything without a plain text of its own is refused. */
function keyOf(builder: Thrower, key: any, name = "key"): string {
  if (key === null || key === undefined) return "nil";

  if (["string", "number", "bigint", "boolean"].includes(typeof key)) {
    return String(key);
  }

  return failType(builder, name, "string or int", key);
}

/** Give `target` the member `key`, whatever it is called: never a prototype's. */
function put(target: any, key: string, value: any): void {
  if (Object.hasOwn(target, key)) target[key] = value;
  else defineMember(target, key, value);
}

/** Members named by a symbol: the protocols (`symbol.iterator`), and what hosts hide there. */
function copySymbols(target: any, source: any): void {
  for (const symbol of Object.getOwnPropertySymbols(source)) {
    Object.defineProperty(
      target,
      symbol,
      Object.getOwnPropertyDescriptor(source, symbol)!,
    );
  }
}

/** A new object with the members of `source`. */
function copyObject(source: any): Record<string, any> {
  const result = {};

  for (const key of memberNames(source)) put(result, key, source[key]);

  if (isProgramObject(source)) copySymbols(result, source);

  return result;
}

const copyBinary: () => any = Object.getPrototypeOf(Uint8Array.prototype).slice;

/**
 * A copy that shares no object, list or collection with `value`. Functions, struct
 * instances, enums, errors and host objects are not data: they stay what they are.
 */
function cloneData(value: any, seen = new Map<any, any>()): any {
  if (value === null || typeof value !== "object") return value;

  if (seen.has(value)) return seen.get(value);

  const keep = (copy: any) => {
    seen.set(value, copy);
    return copy;
  };

  if (Array.isArray(value)) {
    const copy = keep([]);
    for (const item of value) copy.push(cloneData(item, seen));
    return copy;
  }

  if (isProgramObject(value)) {
    const copy = keep({});
    for (const key of memberNames(value)) {
      put(copy, key, cloneData(value[key], seen));
    }
    copySymbols(copy, value);
    return copy;
  }

  if (value instanceof Map) {
    const copy = keep(new Map());
    for (const [key, item] of value) copy.set(key, cloneData(item, seen));
    return copy;
  }

  if (value instanceof Set) {
    const copy = keep(new Set());
    for (const item of value) copy.add(cloneData(item, seen));
    return copy;
  }

  if (value instanceof Date) return keep(new Date(value.getTime()));

  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return keep(copyBinary.call(value));
  }

  return value;
}

/**
 * What `value` is as JSON: the program's data and nothing else. Functions and struct types
 * are left out (`null` inside a list), `private` members stay private, and a `toJSON` of
 * the program is an ordinary member. A value that holds itself has no JSON.
 */
function jsonData(value: any, ancestors: any[] = []): any {
  if (isTypeArgs(value) === "function" || value instanceof StmtType) {
    return undefined;
  }

  if (value === null || typeof value !== "object" || value instanceof Date) {
    return value;
  }

  if (ancestors.includes(value)) {
    throw new Error("Converting circular structure to JSON");
  }

  const inside = [...ancestors, value];

  if (Array.isArray(value)) return value.map((item) => jsonData(item, inside));

  const result = {};

  for (const key of memberNames(value)) {
    const member = jsonData(value[key], inside);

    if (member !== undefined) put(result, key, member);
  }

  return result;
}

/** `value` as JSON text; nil when there is nothing to write. */
function jsonText(value: any, space?: number | string): string {
  return JSON.stringify(jsonData(value) ?? null, null, space);
}

/** Is `value` written the same in JSON: text, numbers and lists or objects of them? */
function isJson(value: any, depth = 0): boolean {
  if (value === null) return true;
  if (typeof value !== "object") {
    return ["string", "number", "boolean"].includes(typeof value);
  }

  // deep enough to be a value that holds itself
  if (depth > 50) return false;
  if (Array.isArray(value)) return value.every((v) => isJson(v, depth + 1));

  return (
    isProgramObject(value) &&
    Object.values(value).every((v) => isJson(v, depth + 1))
  );
}

/** Items of a collection for `print`: as JSON, or as the program prints them when JSON cannot. */
function itemsText(items: any[]): string {
  if (isJson(items)) {
    return JSON.stringify(items, null, items.length > 8 ? 2 : 0);
  }

  return toText(items);
}

/**
 * An element as `arrays.join` and the default order of `arrays.sort` see it: `nil` is
 * nothing, a nested list is its elements, the rest is the text the program would print.
 */
function elementText(value: any, separator = ",", inside: any[] = []): string {
  if (!Array.isArray(value)) {
    return value === null || value === undefined ? "" : toText(value);
  }

  // a list that contains itself
  if (inside.includes(value)) return "";

  return value
    .map((item) => elementText(item, ",", [...inside, value]))
    .join(separator);
}

export {
  keyOf,
  put,
  copyObject,
  cloneData,
  elementText,
  itemsText,
  jsonData,
  jsonText,
};
