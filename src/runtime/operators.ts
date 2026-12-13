import { OperatorType, TokenType } from "../lexer/token/TokenType";
import { deepEqual } from "../utils/deepEqual";
import { needsExplicitText } from "../utils/needsExplicitText";
import { isTypeArgs } from "../../library/utils/utils";
import { TypeError, TypeCodeError } from "../errors/runtime/TypeError";
import {
  OperatorError,
  OperatorCodeError,
} from "../errors/runtime/OperatorError";

/**
 * What the operators do to values. A value is never converted behind the program's
 * back: numbers meet numbers, bigints meet bigints, text meets text (and `+` may put a
 * number, a bigint or a boolean into text). Anything else is a `TypeError`, and a
 * number result that cannot be told exactly is an error rather than a surprise.
 */

const Int32Min = -(2 ** 31);
const Uint32Max = 2 ** 32 - 1;

const Spelled = new Set(["number", "bigint", "boolean"]);

function hintFor(operator: string, left: any, right: any): string {
  const kinds = [typeof left, typeof right];

  if (kinds.includes("bigint") && kinds.includes("number")) {
    return ": convert one side first, with types.bigint(x) or types.int(x)";
  }

  if (
    operator === OperatorType.Multiply &&
    kinds.includes("string") &&
    kinds.includes("number")
  ) {
    return ": to repeat text use strings.repeat(text, n); to multiply, turn the text into a number with types.int(x) or types.float(x)";
  }

  if (kinds.includes("string")) {
    return operator === OperatorType.Add
      ? ': build the text with $"..." or types.string(value)'
      : ": turn the text into a number first, with types.int(x) or types.float(x)";
  }

  return "";
}

function refuse(operator: string, left: any, right: any, hint?: string): never {
  for (const [side, operand] of [
    ["left", left],
    ["right", right],
  ] as const) {
    if (needsExplicitText(operand)) {
      throw new OperatorError(OperatorCodeError.NeedsExplicitText, {
        operatorType: operator,
        side,
      });
    }
  }

  throw new TypeError(TypeCodeError.OperandTypes, {
    operator,
    left: isTypeArgs(left),
    right: isTypeArgs(right),
    hint: hint ?? hintFor(operator, left, right),
  });
}

function refuseOne(operator: string, value: any, hint = ""): never {
  throw new TypeError(TypeCodeError.OperandType, {
    operator,
    type: isTypeArgs(value),
    hint:
      hint ||
      (typeof value === "string"
        ? ": turn the text into a number first, with types.int(x) or types.float(x)"
        : ""),
  });
}

function show(value: any): string {
  return typeof value === "bigint" ? `${value}n` : String(value);
}

/** Fail with the expression that failed written out: `6402373705728000 * 19`, `x++` on its value. */
function fail(
  code: OperatorCodeError,
  operator: string,
  left?: any,
  right?: any,
): never {
  const expression =
    right === undefined
      ? `${show(left)}${operator}`
      : `${show(left)} ${operator} ${show(right)}`;

  throw new OperatorError(code, {
    operatorType: operator,
    value: show(left),
    expression,
  });
}

/** A number result, refused when it is no longer exact: an int past the safe range, an overflow, NaN. */
function checked(
  operator: string,
  left: number,
  right: number,
  result: number,
  stepped = false,
) {
  if (Number.isSafeInteger(result)) return result === 0 ? 0 : result;

  const ints = Number.isSafeInteger(left) && Number.isSafeInteger(right);
  const shown = stepped ? undefined : right;

  if (Number.isFinite(result)) {
    if (ints && Number.isInteger(result))
      fail(OperatorCodeError.IntOverflow, operator, left, shown);
    return result;
  }

  // NaN or an infinity that came in goes on; one made here is an error
  if (!Number.isFinite(left) || !Number.isFinite(right)) return result;
  if (Number.isNaN(result))
    fail(OperatorCodeError.NotANumber, operator, left, shown);

  fail(
    ints ? OperatorCodeError.IntOverflow : OperatorCodeError.NumberOverflow,
    operator,
    left,
    shown,
  );
}

function bits(operator: string, value: number): number {
  if (!Number.isInteger(value) || value < Int32Min || value > Uint32Max) {
    if (!Number.isInteger(value))
      refuseOne(operator, value, ": bitwise operators need an int");
    fail(OperatorCodeError.BitwiseRange, operator, value);
  }

  return value;
}

function shiftCount(operator: string, value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 31) {
    fail(OperatorCodeError.ShiftCount, operator, value);
  }

  return value;
}

function numbers(operator: string, l: number, r: number): any {
  switch (operator) {
    case OperatorType.Add:
      return checked(operator, l, r, l + r);
    case OperatorType.Subtract:
      return checked(operator, l, r, l - r);
    case OperatorType.Multiply:
      return checked(operator, l, r, l * r);
    case OperatorType.Divide:
      if (r === 0) fail(OperatorCodeError.DivisionByZero, operator, l, r);
      return checked(operator, l, r, l / r);
    case OperatorType.Modulo:
      if (r === 0) fail(OperatorCodeError.DivisionByZero, operator, l, r);
      return checked(operator, l, r, l % r);
    case OperatorType.Exponentiation:
      return checked(operator, l, r, l ** r);
    case OperatorType.LogicalAnd:
      return bits(operator, l) & bits(operator, r);
    case OperatorType.LogicalOr:
      return bits(operator, l) | bits(operator, r);
    case OperatorType.BitXor:
      return bits(operator, l) ^ bits(operator, r);
    case OperatorType.ShiftLeft:
      return bits(operator, l) << shiftCount(operator, r);
    case OperatorType.ShiftRight:
      return bits(operator, l) >> shiftCount(operator, r);
    case OperatorType.ShiftRightZeroFill:
      return bits(operator, l) >>> shiftCount(operator, r);
  }
}

function bigints(operator: string, l: bigint, r: bigint): any {
  try {
    switch (operator) {
      case OperatorType.Add:
        return l + r;
      case OperatorType.Subtract:
        return l - r;
      case OperatorType.Multiply:
        return l * r;
      case OperatorType.Divide:
        if (r === 0n) fail(OperatorCodeError.DivisionByZero, operator, l, r);
        return l / r;
      case OperatorType.Modulo:
        if (r === 0n) fail(OperatorCodeError.DivisionByZero, operator, l, r);
        return l % r;
      case OperatorType.Exponentiation:
        if (r < 0n) fail(OperatorCodeError.NegativeExponent, operator, r);
        return l ** r;
      case OperatorType.LogicalAnd:
        return l & r;
      case OperatorType.LogicalOr:
        return l | r;
      case OperatorType.BitXor:
        return l ^ r;
      case OperatorType.ShiftLeft:
        return l << r;
      case OperatorType.ShiftRight:
        return l >> r;
      case OperatorType.ShiftRightZeroFill:
        return refuse(
          operator,
          l,
          r,
          ": a bigint has no unsigned shift, use >>",
        );
    }
  } catch (err) {
    // the host's own limit on the size of a bigint
    if (err instanceof RangeError)
      fail(OperatorCodeError.NumberOverflow, operator, l, r);
    throw err;
  }
}

function compare(operator: string, l: any, r: any): boolean {
  switch (operator) {
    case OperatorType.GreaterThan:
      return l > r;
    case OperatorType.LessThan:
      return l < r;
    case OperatorType.GreaterThanOrEqual:
      return l >= r;
    default:
      return l <= r;
  }
}

function isComparison(operator: string): boolean {
  return (
    operator === OperatorType.GreaterThan ||
    operator === OperatorType.LessThan ||
    operator === OperatorType.GreaterThanOrEqual ||
    operator === OperatorType.LessThanOrEqual
  );
}

/** `left <operator> right` for every binary operator but `&&`, `||` and `??`. */
function binary(operator: string, left: any, right: any): any {
  const l = typeof left;
  const r = typeof right;

  if (operator === OperatorType.Equal || operator === OperatorType.NotEqual) {
    const same =
      (l === "bigint" && r === "number") || (l === "number" && r === "bigint")
        ? left == right
        : deepEqual(left, right);

    return operator === OperatorType.Equal ? same : !same;
  }

  if (isComparison(operator)) {
    const numeric =
      (l === "number" || l === "bigint") && (r === "number" || r === "bigint");

    if (numeric || (l === "string" && r === "string")) {
      return compare(operator, left, right);
    }

    return refuse(operator, left, right);
  }

  if (l === "number" && r === "number") {
    const result = numbers(operator, left, right);
    if (result !== undefined) return result;
  } else if (l === "bigint" && r === "bigint") {
    const result = bigints(operator, left, right);
    if (result !== undefined) return result;
  } else if (
    operator === OperatorType.Add &&
    ((l === "string" && (r === "string" || Spelled.has(r))) ||
      (r === "string" && Spelled.has(l)))
  ) {
    return String(left) + String(right);
  } else {
    return refuse(operator, left, right);
  }

  throw new OperatorError(OperatorCodeError.UnknownBinaryOperator, {
    operatorType: operator,
  });
}

/** `-x`, `+x`, `~x` and `!x`. */
function unary(operator: string, value: any): any {
  const kind = typeof value;

  switch (operator) {
    case OperatorType.Not:
      return !value;
    case OperatorType.Subtract:
      if (kind === "number") return value === 0 ? 0 : -value;
      if (kind === "bigint") return -value;
      return refuseOne(operator, value);
    case OperatorType.Add:
      if (kind === "number" || kind === "bigint") return value;
      return refuseOne(operator, value);
    case OperatorType.BitNot:
      if (kind === "number") return ~bits(operator, value);
      if (kind === "bigint") return ~value;
      return refuseOne(operator, value);
  }

  throw new OperatorError(OperatorCodeError.UnknownVisitUnaryOperator, {
    operatorType: operator,
  });
}

/** The value after `++` or `--`: an int, a float or a bigint, one step on. */
function step(operator: string, value: any): any {
  const kind = typeof value;

  if (kind !== "number" && kind !== "bigint") {
    throw new OperatorError(OperatorCodeError.UpdateOnlyNumber, {
      operatorType: operator,
      type: isTypeArgs(value),
    });
  }

  const by = operator === OperatorType.PlusPlus ? 1 : -1;

  return kind === "bigint"
    ? value + BigInt(by)
    : checked(operator, value, by, value + by, true);
}

/** The operator a compound assignment (`+=`, `<<=`…) applies. */
const CompoundOperator: Partial<Record<TokenType, OperatorType>> = {
  [TokenType.OperatorAssignPlus]: OperatorType.Add,
  [TokenType.OperatorAssignMinus]: OperatorType.Subtract,
  [TokenType.OperatorAssignMultiply]: OperatorType.Multiply,
  [TokenType.OperatorAssignDivide]: OperatorType.Divide,
  [TokenType.OperatorAssignModule]: OperatorType.Modulo,
  [TokenType.OperatorAssignPow]: OperatorType.Exponentiation,
  [TokenType.OperatorBitAndAssign]: OperatorType.LogicalAnd,
  [TokenType.OperatorBitOrAssign]: OperatorType.LogicalOr,
  [TokenType.OperatorBitXorAssign]: OperatorType.BitXor,
  [TokenType.OperatorShiftLeftAssign]: OperatorType.ShiftLeft,
  [TokenType.OperatorShiftRightAssign]: OperatorType.ShiftRight,
  [TokenType.OperatorShiftRightZeroFillAssign]: OperatorType.ShiftRightZeroFill,
};

export { binary, unary, step, CompoundOperator };
