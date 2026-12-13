import { StmtType } from "../StmtType";
import { type Position } from "../../lexer/token/Position";
import { type Environment } from "../../Environment";
import { IdentifierLiteral } from "../types/IdentifierLiteral";
import { isTypeArgs } from "../../../library/utils/utils";
import { lookupMember, memberKeys } from "../../runtime/members";
import { isStructMethod } from "../../runtime/structMembers";
import { TypeError, TypeCodeError } from "../../errors/runtime/TypeError";
import { type Gen } from "../../runtime/coroutine";

/**
 * `...value` inside a list `[...a, 1]`, an object `{ ...o, x: 1 }` or the
 * arguments of a call `f(...args)`. It is never a value on its own: the
 * container it stands in takes its items or members.
 */
class SpreadElement extends StmtType {
  constructor(
    public readonly argument: StmtType,
    public readonly position: Position,
  ) {
    super();
  }

  *evaluate(score: Environment): Gen<any> {
    return yield this.argument.evaluate(score);
  }
}

function refuse(value: any, target: string, hint: string, score: Environment) {
  return new TypeError(TypeCodeError.Spread, {
    type: isTypeArgs(value),
    target,
    hint,
    files: score.get("import").paths,
  });
}

/** The items of `...value` in a list or a call: a list, or the characters of a text. */
function spreadItems(value: any, target: string, score: Environment): any[] {
  if (Array.isArray(value)) return value;

  if (typeof value === "string") return Array.from(value);

  throw refuse(
    value,
    target,
    value === null || value === undefined
      ? ": a value that may be nil is spread as ...(value ?? [])"
      : ": only a list or a text can be spread here",
    score,
  );
}

/** The members of `...value` in an object: an object or a struct instance. */
function spreadMembers(value: any, score: Environment): [string, any][] {
  const type = isTypeArgs(value);

  if (type !== "object" && type !== "struct") {
    throw refuse(
      value,
      "an object",
      value === null || value === undefined
        ? ": a value that may be nil is spread as ...(value ?? {})"
        : ": only an object or a struct can be spread into an object",
      score,
    );
  }

  return memberKeys(value)
    .filter((key) => !isStructMethod(value, key))
    .map((key) => [key, lookupMember(value, key)]);
}

/** The values of the arguments, with `...list` opened in place. */
function* argumentValues(nodes: StmtType[], score: Environment): Gen<any[]> {
  const values: any[] = [];

  for (const node of nodes) {
    const value = yield node.evaluate(score);

    if (node instanceof SpreadElement) {
      for (const item of spreadItems(value, "the arguments", score)) {
        values.push(item);
      }
    } else {
      values.push(value);
    }
  }

  return values;
}

/**
 * The arguments of a call to a function of the language: each value with the
 * options of the variable it came from (`as const`, `as readonly`).
 */
function* argumentsWithOptions(
  nodes: StmtType[],
  score: Environment,
): Gen<{ value: any; options?: any }[]> {
  const argument: { value: any; options?: any }[] = [];

  for (const node of nodes) {
    const value = yield node.evaluate(score);

    if (node instanceof SpreadElement) {
      for (const item of spreadItems(value, "the arguments", score)) {
        argument.push({ value: item });
      }

      continue;
    }

    const options =
      node instanceof IdentifierLiteral && score.getArgumentOptions(node.value);

    argument.push(options ? { options, value } : { value });
  }

  return argument;
}

export {
  SpreadElement,
  spreadItems,
  spreadMembers,
  argumentValues,
  argumentsWithOptions,
};
