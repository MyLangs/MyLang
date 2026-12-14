import { FunctionBuilder } from "../FunctionBuilder";
import { isTypeArgs } from "../utils/utils";
import { toText } from "../coreio/formatters";
import { TypeError, TypeCodeError } from "../../src/errors/runtime/TypeError";

/** Every answer `typeof` can give. */
const TypeNames = [
  "int",
  "float",
  "bigint",
  "nan",
  "infinity",
  "string",
  "boolean",
  "nil",
  "array",
  "object",
  "function",
  "struct",
  "enum",
  "error",
  "symbol",
];

/** Names `types.is` accepts besides the type names: groups of them. */
const Groups: Record<string, string[]> = {
  number: ["int", "float"],
  integer: ["int", "bigint"],
  numeric: ["int", "float", "bigint", "nan", "infinity"],
};

const Prefixed = /^0([xX][0-9a-fA-F]+|[bB][01]+|[oO][0-7]+)$/;
const Decimal = /^\d+$/;
const Fractional = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** The digits of `text` without its sign and with `_` between digits removed, or null. */
function digitsOf(text: string): { negative: boolean; body: string } | null {
  let body = text.trim();
  let negative = false;

  if (body.startsWith("-") || body.startsWith("+")) {
    negative = body.startsWith("-");
    body = body.slice(1);
  }

  if (/(^_|_$|__|[^0-9a-zA-Z]_|_[^0-9a-zA-Z])/.test(body)) return null;

  body = body.replace(/_/g, "");

  return body ? { negative, body } : null;
}

/** A whole number written in `text`, in `base` (2-36) or as the language writes one. */
function wholeOf(text: string, base?: number): bigint | null {
  const digits = digitsOf(text);

  if (!digits) return null;

  let { body } = digits;

  if (base === undefined && body.endsWith("n")) body = body.slice(0, -1);

  let value: bigint;

  if (base === undefined || base === 10) {
    if (!Decimal.test(body) && !(base === undefined && Prefixed.test(body))) {
      return null;
    }

    value = BigInt(body);
  } else {
    const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz".slice(0, base);
    const radix = BigInt(base);

    value = 0n;

    for (const char of body.toLowerCase()) {
      const digit = alphabet.indexOf(char);
      if (digit < 0) return null;
      value = value * radix + BigInt(digit);
    }
  }

  return digits.negative ? -value : value;
}

/** A finite number written in `text`, or null. */
function numberOf(text: string): number | null {
  const whole = wholeOf(text);

  if (whole !== null && !text.trim().endsWith("n")) return Number(whole);

  const digits = digitsOf(text);

  if (!digits || !Fractional.test(digits.body)) return null;

  const value = Number(digits.body);

  return Number.isFinite(value) ? (digits.negative ? -value : value) : null;
}

abstract class TypesBuilder extends FunctionBuilder {
  get pkgInfo() {
    return { name: "types", path: __dirname };
  }

  protected cannot(target: string, value: any, hint = ""): never {
    const type = isTypeArgs(value);
    const shown =
      typeof value === "string" ? JSON.stringify(value) : toText(value);

    throw new TypeError(TypeCodeError.Conversion, {
      value: shown === type ? type : `${type} ${shown}`,
      target,
      hint,
    });
  }

  protected base(): number | undefined {
    const base = this.args[1];

    if (base === undefined || base === null) return undefined;

    if (!Number.isInteger(base) || base < 2 || base > 36) {
      throw new TypeError(TypeCodeError.Expected, {
        expected: "a base from 2 to 36",
        type: toText(base),
      });
    }

    return base;
  }

  protected toInt(value: any): number {
    switch (typeof value) {
      case "number": {
        if (!Number.isFinite(value)) this.cannot("an int", value);

        const whole = Math.trunc(value);

        if (!Number.isSafeInteger(whole)) {
          this.cannot(
            "an int",
            value,
            ": it is outside the int range, use types.bigint",
          );
        }

        return whole === 0 ? 0 : whole;
      }
      case "bigint": {
        if (
          value > BigInt(Number.MAX_SAFE_INTEGER) ||
          value < BigInt(Number.MIN_SAFE_INTEGER)
        ) {
          this.cannot(
            "an int",
            value,
            ": it is outside the int range, keep it a bigint",
          );
        }

        return Number(value);
      }
      case "boolean":
        return value ? 1 : 0;
      case "string": {
        const base = this.base();
        const whole = wholeOf(value, base);

        if (whole !== null) return this.toInt(whole);

        const number = base === undefined ? numberOf(value) : null;

        if (number !== null && Number.isInteger(number))
          return this.toInt(number);

        return this.cannot(
          "an int",
          value,
          number === null
            ? ""
            : ": it has a fraction, so read it with types.float and cut it with types.int",
        );
      }
    }

    return this.cannot("an int", value);
  }

  protected toFloat(value: any): number {
    switch (typeof value) {
      case "number":
        return value;
      case "bigint": {
        const number = Number(value);
        if (!Number.isFinite(number))
          this.cannot("a float", value, ": it is too large");
        return number;
      }
      case "boolean":
        return value ? 1 : 0;
      case "string": {
        const number = numberOf(value);
        if (number === null) this.cannot("a float", value);
        return number;
      }
    }

    return this.cannot("a float", value);
  }

  protected toBigInt(value: any): bigint {
    switch (typeof value) {
      case "bigint":
        return value;
      case "number":
        if (!Number.isFinite(value)) this.cannot("a bigint", value);
        return BigInt(Math.trunc(value));
      case "boolean":
        return value ? 1n : 0n;
      case "string": {
        const whole = wholeOf(value, this.base());
        if (whole === null) this.cannot("a bigint", value);
        return whole;
      }
    }

    return this.cannot("a bigint", value);
  }

  /** `convert` the first argument, or answer nil where it cannot be converted. */
  protected attempt<T>(convert: (value: any) => T): T | null {
    try {
      return convert.call(this, this.args[0]);
    } catch (error) {
      if (error instanceof TypeError) return null;
      throw error;
    }
  }

  protected matches(value: any, names: any[]): boolean {
    const type = isTypeArgs(value);

    return names.some((name) => {
      if (
        typeof name !== "string" ||
        (!TypeNames.includes(name) && !Object.hasOwn(Groups, name))
      ) {
        throw new TypeError(TypeCodeError.Expected, {
          expected: `a type name (${[...TypeNames, ...Object.keys(Groups)].join(", ")})`,
          type: toText(name),
        });
      }

      return name === type || Groups[name]?.includes(type);
    });
  }
}

class Of extends TypesBuilder {
  call() {
    return isTypeArgs(this.args[0]);
  }
}

class Is extends TypesBuilder {
  call() {
    return this.matches(this.args[0], this.args.slice(1));
  }
}

class Check extends TypesBuilder {
  call() {
    const [value, ...names] = this.args;

    if (!this.matches(value, names)) {
      throw new TypeError(TypeCodeError.Expected, {
        expected: names.join(" or "),
        type: isTypeArgs(value),
      });
    }

    return value;
  }
}

class Int extends TypesBuilder {
  call() {
    return this.toInt(this.args[0]);
  }
}

class Float extends TypesBuilder {
  call() {
    return this.toFloat(this.args[0]);
  }
}

class BigInteger extends TypesBuilder {
  call() {
    return this.toBigInt(this.args[0]);
  }
}

class TryInt extends TypesBuilder {
  call() {
    return this.attempt(this.toInt);
  }
}

class TryFloat extends TypesBuilder {
  call() {
    return this.attempt(this.toFloat);
  }
}

class TryBigInt extends TypesBuilder {
  call() {
    return this.attempt(this.toBigInt);
  }
}

class Text extends TypesBuilder {
  call() {
    return toText(this.args[0]);
  }
}

class Bool extends TypesBuilder {
  call() {
    return Boolean(this.args[0]);
  }
}

class IsSafe extends TypesBuilder {
  call() {
    const [value] = this.args;

    if (typeof value === "number") return Number.isSafeInteger(value);
    if (typeof value === "bigint") {
      return (
        value <= BigInt(Number.MAX_SAFE_INTEGER) &&
        value >= BigInt(Number.MIN_SAFE_INTEGER)
      );
    }

    return false;
  }
}

/** Cut a whole number to 32 bits on purpose, as `| 0` and `>>> 0` did before they became strict. */
abstract class Wrap extends TypesBuilder {
  protected abstract readonly bits: (value: bigint) => bigint;

  call() {
    const [value] = this.args;

    if (typeof value === "bigint") return Number(this.bits(value));
    if (typeof value === "number" && Number.isFinite(value)) {
      return Number(this.bits(BigInt(Math.trunc(value))));
    }

    return this.cannot("a 32-bit int", value);
  }
}

class Int32 extends Wrap {
  protected readonly bits = (value: bigint) => BigInt.asIntN(32, value);
}

class Uint32 extends Wrap {
  protected readonly bits = (value: bigint) => BigInt.asUintN(32, value);
}

class Names extends TypesBuilder {
  call() {
    return [...TypeNames];
  }
}

module.exports = {
  of: Of,
  is: Is,
  check: Check,
  int: Int,
  float: Float,
  bigint: BigInteger,
  tryInt: TryInt,
  tryFloat: TryFloat,
  tryBigint: TryBigInt,
  string: Text,
  bool: Bool,
  isSafe: IsSafe,
  int32: Int32,
  uint32: Uint32,
  names: Names,
  MaxInt: Number.MAX_SAFE_INTEGER,
  MinInt: Number.MIN_SAFE_INTEGER,
  Epsilon: Number.EPSILON,
};
