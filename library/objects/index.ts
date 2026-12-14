import { FunctionBuilder, FunctionBuilderCodeError } from "../FunctionBuilder";
import { Environment } from "../../src/Environment";
import { type StmtType } from "../../src/ast/StmtType";
import { isTypeArgs } from "../utils/utils";
import { type Gen, lift } from "../../src/runtime/coroutine";
import {
  assertReflectable,
  isProgramObject,
  memberNames,
} from "../../src/runtime/members";
import { cloneData, copyObject, keyOf, put } from "../kernel";

abstract class ObjectMethodBuilder extends FunctionBuilder {
  constructor(args: any[], astArgs: StmtType[], environment: Environment) {
    super(args, astArgs, environment);
  }

  get pkgInfo() {
    return {
      name: "objects",
      path: __dirname,
    };
  }

  protected validateObject(obj: any, argName: string = "object"): void {
    if (argName && isTypeArgs(obj) !== "object") {
      throw this.throwErrorFormatters(
        FunctionBuilderCodeError.ArgumentsTypeError,
        {
          propsName: argName,
          expectType: "object",
          received: isTypeArgs(obj),
        },
      );
    } else if (isTypeArgs(obj) !== "object") {
      throw this.throwErrorFormatters(
        FunctionBuilderCodeError.ArgumentsFirstTypeError,
        {
          expectType: "object",
          received: isTypeArgs(obj),
        },
      );
    }
  }

  /** The target of a function that writes into it: an object of the program. */
  protected validateTarget(obj: any): void {
    this.validateObject(obj, "target");
    this.reflect(obj);
  }

  /** Write a member; a member that cannot be changed is the library's error. */
  protected put(target: any, key: string, value: any): void {
    try {
      put(target, key, value);
    } catch (error) {
      throw this.throwErrorFormatters(error as Error);
    }
  }

  /** The names given to `pick` and `omit`. */
  protected keySet(keys: any[]): string[] {
    return keys.flat().map((key) => keyOf(this, key));
  }

  /** Reflection follows the rules of reading and assigning a member. */
  protected reflect(obj: any, prop?: unknown, value?: any): void {
    try {
      assertReflectable(obj, prop, value);
    } catch (error) {
      throw this.throwErrorFormatters(error as Error);
    }
  }

  /**
   * A data descriptor the program may use. Accessors are refused: a getter is called by
   * the host, outside the language, whenever any library reads the member.
   */
  protected descriptor(obj: any, prop: string, given: any): PropertyDescriptor {
    this.validateObject(given, "descriptor");

    if (Object.hasOwn(given, "get") || Object.hasOwn(given, "set")) {
      throw this.throwErrorFormatters(
        new Error(`"${prop}" can only be given a value, not a get or set`),
      );
    }

    this.reflect(obj, prop, given["value"]);

    const result: PropertyDescriptor = {};

    for (const field of ["value", "writable", "enumerable", "configurable"]) {
      if (Object.hasOwn(given, field)) {
        (result as any)[field] = given[field];
      }
    }

    return result;
  }

  /** Every descriptor of a `{ name: descriptor }` object, checked one by one. */
  protected descriptors(obj: any, given: any): PropertyDescriptorMap {
    this.validateObject(given, "properties");

    return Object.fromEntries(
      memberNames(given).map((prop) => [
        prop,
        this.descriptor(obj, prop, given[prop]),
      ]),
    );
  }

  protected define(obj: any, descriptors: PropertyDescriptorMap): any {
    try {
      return Object.defineProperties(obj, descriptors);
    } catch (error) {
      throw this.throwErrorFormatters(error as Error);
    }
  }

  protected validateFunction(func: any, argName: string = "callback"): void {
    if (isTypeArgs(func) !== "function") {
      throw this.throwErrorFormatters(
        FunctionBuilderCodeError.ArgumentsTypeError,
        {
          propsName: argName,
          expectType: "func",
          received: isTypeArgs(func),
        },
      );
    }
  }

  protected validateString(str: any, argName: string = "string"): void {
    if (isTypeArgs(str) !== "string") {
      throw this.throwErrorFormatters(
        FunctionBuilderCodeError.ArgumentsTypeError,
        {
          propsName: argName,
          expectType: "string",
          received: isTypeArgs(str),
        },
      );
    }
  }

  protected validateArray(arr: any, argName: string = "array"): void {
    if (isTypeArgs(arr) !== "array") {
      throw this.throwErrorFormatters(
        FunctionBuilderCodeError.ArgumentsTypeError,
        {
          propsName: argName,
          expectType: "array",
          received: isTypeArgs(arr),
        },
      );
    }
  }

  protected override *executeCallback(
    callbackFunc: any,
    args: any[],
  ): Gen<any> {
    if (this.isBuildModuleFunction(callbackFunc)) {
      return yield lift(new callbackFunc(args, [], this.environment).call());
    }
    return yield lift(callbackFunc.call(args.map((v) => ({ value: v }))));
  }

  call() {
    throw new Error("Call is not implemented");
  }
}

class Keys extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);

    return memberNames(obj);
  }
}

class Values extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);

    return memberNames(obj).map((key) => obj[key]);
  }
}

class Entries extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);

    return memberNames(obj).map((key) => [key, obj[key]]);
  }
}

class FromEntries extends ObjectMethodBuilder {
  override call() {
    const [entries] = this.args;
    this.validateArray(entries, "entries");

    const result = {};

    for (const entry of entries) {
      this.validateArray(entry, "entry");
      this.put(result, keyOf(this, entry[0]), entry[1]);
    }

    return result;
  }
}

class Assign extends ObjectMethodBuilder {
  override call() {
    const [target, ...sources] = this.args;
    this.validateTarget(target);

    for (const source of sources) {
      for (const key of memberNames(source)) {
        this.put(target, key, source[key]);
      }
    }

    return target;
  }
}

class Create extends ObjectMethodBuilder {
  override call() {
    const [proto, propertiesObject] = this.args;

    if (proto != null) this.reflect(proto);

    // the language has no prototypes: a new object starts with the members of `proto`
    const created = proto == null ? {} : copyObject(proto);

    return propertiesObject === undefined
      ? created
      : this.define(created, this.descriptors(created, propertiesObject));
  }
}

class DefineProperty extends ObjectMethodBuilder {
  override call() {
    const [obj, prop, descriptor] = this.args;
    this.validateObject(obj);
    this.validateString(prop, "property");

    return this.define(obj, {
      [prop]: this.descriptor(obj, prop, descriptor),
    });
  }
}

class DefineProperties extends ObjectMethodBuilder {
  override call() {
    const [obj, properties] = this.args;
    this.validateObject(obj);
    this.reflect(obj);

    return this.define(obj, this.descriptors(obj, properties));
  }
}

/** What a member is, as data: a getter of the host shows the value it gives. */
function describe(obj: any, key: string): PropertyDescriptor | null {
  const found = Object.getOwnPropertyDescriptor(obj, key);

  if (!found) return null;

  const { enumerable, configurable } = found;

  return {
    value: obj[key],
    writable: found.writable ?? false,
    enumerable: enumerable!,
    configurable: configurable!,
  };
}

class GetOwnPropertyDescriptor extends ObjectMethodBuilder {
  override call() {
    const [obj, prop] = this.args;
    this.validateObject(obj);
    this.validateString(prop, "property");
    this.reflect(obj, prop);

    return describe(obj, prop);
  }
}

class GetOwnPropertyDescriptors extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);
    this.reflect(obj);

    const result = {};

    for (const key of Object.getOwnPropertyNames(obj)) {
      const descriptor = describe(obj, key);

      if (descriptor) this.put(result, key, descriptor);
    }

    return result;
  }
}

class HasOwnProperty extends ObjectMethodBuilder {
  override call() {
    const [obj, prop] = this.args;
    this.validateObject(obj);
    this.validateString(prop, "property");
    this.reflect(obj, prop);

    return Object.prototype.hasOwnProperty.call(obj, prop);
  }
}

class PropertyIsEnumerable extends ObjectMethodBuilder {
  override call() {
    const [obj, prop] = this.args;
    this.validateObject(obj);
    this.validateString(prop, "property");
    this.reflect(obj, prop);

    return Object.prototype.propertyIsEnumerable.call(obj, prop);
  }
}

class Is extends ObjectMethodBuilder {
  override call() {
    const [value1, value2] = this.args;

    return Object.is(value1, value2);
  }
}

class DeepClone extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);

    return cloneData(obj);
  }
}

class ShallowClone extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);

    return copyObject(obj);
  }
}

class Pick extends ObjectMethodBuilder {
  override call() {
    const [obj, ...keys] = this.args;
    this.validateObject(obj);

    const result = {};
    const names = new Set(memberNames(obj));

    for (const key of this.keySet(keys)) {
      if (names.has(key)) this.put(result, key, obj[key]);
    }

    return result;
  }
}

class Omit extends ObjectMethodBuilder {
  override call() {
    const [obj, ...keys] = this.args;
    this.validateObject(obj);

    const result = {};
    const keysToOmit = new Set(this.keySet(keys));

    for (const key of memberNames(obj)) {
      if (!keysToOmit.has(key)) this.put(result, key, obj[key]);
    }

    return result;
  }
}

class Merge extends ObjectMethodBuilder {
  override call() {
    const [target, ...sources] = this.args;
    this.validateTarget(target);

    for (const source of sources) this.mergeInto(target, source, new Map());

    return target;
  }

  /** `merged` knows where the members of a source went, so a cycle ends. */
  private mergeInto(target: any, source: any, merged: Map<any, any>): void {
    merged.set(source, target);

    for (const key of memberNames(source)) {
      const value = source[key];

      if (!this.isMergeable(value)) {
        this.put(target, key, value);
      } else if (merged.has(value)) {
        this.put(target, key, merged.get(value));
      } else {
        if (!Object.hasOwn(target, key) || !this.isMergeable(target[key])) {
          this.put(target, key, {});
        }

        this.mergeInto(target[key], value, merged);
      }
    }
  }

  /** Data to merge member by member; what has a protocol (`bytes`, a file) is one value. */
  private isMergeable(value: any): boolean {
    return (
      isProgramObject(value) && !Object.getOwnPropertySymbols(value).length
    );
  }
}

class MapValues extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const result: any = {};
    const keys = memberNames(obj);

    for (const key of keys) {
      const value = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      this.put(result, key, value);
    }

    return result;
  }
}

class MapKeys extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const result: any = {};
    const keys = memberNames(obj);

    for (const key of keys) {
      const newKey = yield this.executeCallback(callbackFunc, [
        key,
        obj[key],
        obj,
      ]);
      this.put(result, keyOf(this, newKey), obj[key]);
    }

    return result;
  }
}

class Filter extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const result: any = {};
    const keys = memberNames(obj);

    for (const key of keys) {
      const shouldInclude = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      if (shouldInclude) {
        this.put(result, key, obj[key]);
      }
    }

    return result;
  }
}

class Reduce extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc, initialValue] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const keys = memberNames(obj);
    const hasInitialValue = this.args.length > 2;

    if (keys.length === 0 && !hasInitialValue) {
      throw this.throwErrorFormatters(
        new Error("Reduce of empty object with no initial value"),
      );
    }

    let accumulator = hasInitialValue ? initialValue : obj[keys[0]!];
    const startIndex = hasInitialValue ? 0 : 1;

    for (let i = startIndex; i < keys.length; i++) {
      const key = keys[i]!;
      accumulator = yield this.executeCallback(callbackFunc, [
        accumulator,
        obj[key],
        key,
        obj,
      ]);
    }

    return yield lift(accumulator);
  }
}

class Every extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const keys = memberNames(obj);

    for (const key of keys) {
      const result = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      if (!result) {
        return false;
      }
    }

    return true;
  }
}

class Some extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const keys = memberNames(obj);

    for (const key of keys) {
      const result = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      if (result) {
        return true;
      }
    }

    return false;
  }
}

class Find extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const keys = memberNames(obj);

    for (const key of keys) {
      const found = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      if (found) {
        return [key, obj[key]];
      }
    }

    return null;
  }
}

class FindKey extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const keys = memberNames(obj);

    for (const key of keys) {
      const found = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      if (found) {
        return key;
      }
    }

    return null;
  }
}

class Invert extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);

    const result: any = {};
    for (const key of memberNames(obj)) {
      this.put(result, keyOf(this, obj[key], "value"), key);
    }
    return result;
  }
}

class Transform extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const result: any = {};
    const keys = memberNames(obj);

    for (const key of keys) {
      const transformed = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      const names = memberNames(transformed);

      if (names.includes("key") && names.includes("value")) {
        this.put(result, keyOf(this, transformed.key), transformed.value);
      }
    }

    return result;
  }
}

class GroupBy extends ObjectMethodBuilder {
  override *call(): Gen<any> {
    const [obj, callbackFunc] = this.args;
    this.validateObject(obj);
    this.validateFunction(callbackFunc, "callbackFunc");

    const result: any = {};
    const keys = memberNames(obj);

    for (const key of keys) {
      const group = yield this.executeCallback(callbackFunc, [
        obj[key],
        key,
        obj,
      ]);
      const groupKey = keyOf(this, group);

      if (!Object.hasOwn(result, groupKey)) this.put(result, groupKey, {});

      this.put(result[groupKey], key, obj[key]);
    }

    return result;
  }
}

class Compact extends ObjectMethodBuilder {
  override call() {
    const [obj] = this.args;
    this.validateObject(obj);

    const result: any = {};
    for (const key of memberNames(obj)) {
      if (obj[key] != null) this.put(result, key, obj[key]);
    }
    return result;
  }
}

class Defaults extends ObjectMethodBuilder {
  override call() {
    const [obj, ...defaultObjs] = this.args;
    this.validateObject(obj);

    const result = copyObject(obj);

    for (const defaultObj of defaultObjs) {
      for (const key of memberNames(defaultObj)) {
        if (!Object.hasOwn(result, key) || result[key] === undefined) {
          this.put(result, key, defaultObj[key]);
        }
      }
    }

    return result;
  }
}

module.exports = {
  keys: Keys,
  values: Values,
  entries: Entries,
  fromEntries: FromEntries,
  assign: Assign,
  create: Create,
  defineProperty: DefineProperty,
  defineProperties: DefineProperties,
  getOwnPropertyDescriptor: GetOwnPropertyDescriptor,
  getOwnPropertyDescriptors: GetOwnPropertyDescriptors,
  hasOwnProperty: HasOwnProperty,
  propertyIsEnumerable: PropertyIsEnumerable,
  is: Is,
  deepClone: DeepClone,
  shallowClone: ShallowClone,
  pick: Pick,
  omit: Omit,
  merge: Merge,
  mapValues: MapValues,
  mapKeys: MapKeys,
  filter: Filter,
  reduce: Reduce,
  every: Every,
  some: Some,
  find: Find,
  findKey: FindKey,
  invert: Invert,
  transform: Transform,
  groupBy: GroupBy,
  compact: Compact,
  defaults: Defaults,
};
