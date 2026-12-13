import { formatMessage } from "../utils";
import { BaseError } from "../BaseError";

enum OperatorCodeError {
  UnknownBinaryOperator = "UNKNOWN_BINARY_OPERATOR",
  UnknownUpdateOperator = "UNKNOWN_UPDATE_OPERATOR",
  UpdateOnlyNumber = "UPDATE_ONLY_NUMBER",
  UnknownVisitUnaryOperator = "UNKNOWN_VISIT_UNARY_OPERATOR",
  UnknownReflectOperator = "UNKNOWN_REFLECT_OPERATOR",
  OperatorNotUsedType = "OPERATOR_NOT_USED_TYPE",
  NeedsExplicitText = "NEEDS_EXPLICIT_TEXT",
  DivisionByZero = "DIVISION_BY_ZERO",
  IntOverflow = "INT_OVERFLOW",
  NumberOverflow = "NUMBER_OVERFLOW",
  NotANumber = "NOT_A_NUMBER",
  BitwiseRange = "BITWISE_RANGE",
  ShiftCount = "SHIFT_COUNT",
  NegativeExponent = "NEGATIVE_EXPONENT",
}

const OperatorMessageError = {
  [OperatorCodeError.UnknownBinaryOperator]:
    'Unknown binary operator "${operatorType}"',
  [OperatorCodeError.UnknownUpdateOperator]:
    'Unknown update operator "${operatorType}"',
  [OperatorCodeError.UpdateOnlyNumber]:
    '"${operatorType}" only works on an int, a float or a bigint, the type received: "${type}"',
  [OperatorCodeError.UnknownVisitUnaryOperator]:
    'Unknown visit unary operator "${operatorType}"',
  [OperatorCodeError.UnknownReflectOperator]:
    'Unknown reflect operator "${operatorType}"',
  [OperatorCodeError.OperatorNotUsedType]:
    'Cannot use "in" operator to search for "${key}" in ${notUsedType}',
  [OperatorCodeError.NeedsExplicitText]:
    'Cannot use "${operatorType}" on the ${side} operand: this value does not convert on its own, so ask for the form you need first (for example .toString())',
  [OperatorCodeError.DivisionByZero]: "Division by zero: ${expression}",
  [OperatorCodeError.IntOverflow]:
    "The result of ${expression} is outside the int range (-9007199254740991 to 9007199254740991): work in bigints, starting from one such as 1n or types.bigint(x)",
  [OperatorCodeError.NumberOverflow]:
    "The result of ${expression} is too large for a number",
  [OperatorCodeError.NotANumber]: "The result of ${expression} is not a number",
  [OperatorCodeError.BitwiseRange]:
    'Bitwise "${operatorType}" works on 32-bit ints (-2147483648 to 4294967295), got ${value}: wrap it on purpose with types.int32(x) or types.uint32(x), or use a bigint',
  [OperatorCodeError.ShiftCount]:
    'The shift count of "${operatorType}" must be an int from 0 to 31, got ${value}',
  [OperatorCodeError.NegativeExponent]:
    'A bigint "${operatorType}" needs an exponent of 0 or more, got ${value}',
};

class OperatorError extends BaseError {
  constructor(code: OperatorCodeError, format?: Record<string, any>) {
    super(
      format
        ? formatMessage(OperatorMessageError[code], format)
        : OperatorMessageError[code],
      {
        code,
        name: "OperatorError",
        ...(format?.files && { files: format.files }),
      },
    );
  }
}

export { OperatorError, OperatorCodeError, OperatorMessageError };
