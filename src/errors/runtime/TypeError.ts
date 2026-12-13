import { formatMessage } from "../utils";
import { BaseError } from "../BaseError";

enum TypeCodeError {
  OperandTypes = "OPERAND_TYPES",
  OperandType = "OPERAND_TYPE",
  Expected = "EXPECTED_TYPE",
  Conversion = "CONVERSION",
  Spread = "SPREAD",
}

const TypeMessageError = {
  [TypeCodeError.OperandTypes]:
    'Cannot use "${operator}" on ${left} and ${right}${hint}',
  [TypeCodeError.OperandType]: 'Cannot use "${operator}" on ${type}${hint}',
  [TypeCodeError.Expected]: "Expected ${expected}, got ${type}",
  [TypeCodeError.Conversion]: "Cannot turn ${value} into ${target}${hint}",
  [TypeCodeError.Spread]: "Cannot spread ${type} into ${target}${hint}",
};

/** A value of the wrong type was given to an operator; the language never converts it silently. */
class TypeError extends BaseError {
  constructor(code: TypeCodeError, format: Record<string, any>) {
    super(formatMessage(TypeMessageError[code], { hint: "", ...format }), {
      code,
      name: "TypeError",
      ...(format.files && { files: format.files }),
    });
  }
}

export { TypeError, TypeCodeError, TypeMessageError };
