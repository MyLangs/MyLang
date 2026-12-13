import { StmtType } from "../StmtType";
import { type Position } from "../../lexer/token/Position";
import { Environment } from "../../Environment";
import { type BlockStatement } from "./BlockStatement";
import { VariableDeclaration } from "../declaration/VariableDeclaration";
import { IdentifierLiteral } from "../types/IdentifierLiteral";
import { DestructuringDeclaration } from "../declaration/DestructuringDeclaration";
import { BaseError } from "../../errors/BaseError";
import { runtime } from "../../runtime/Runtime";
import { isTypeArgs } from "../../../library/utils/utils";
import { lookupMember, memberKeys } from "../../runtime/members";
import { type Gen, lift, hostAwait } from "../../runtime/coroutine";

class ForInStatement extends StmtType {
  public readonly variable: StmtType;
  public readonly iterable: StmtType;
  public readonly body: BlockStatement;
  public readonly position: Position;

  constructor(
    variable: StmtType,
    iterable: StmtType,
    body: BlockStatement,
    position: Position,
  ) {
    super();

    this.variable = variable;

    this.iterable = iterable;

    this.body = body;

    this.position = position;
  }

  /**
   * Gives the loop variable `value` and runs the body once; answers whether the
   * loop goes on. `var x` and `[i, v]` are made anew each turn, so `as const`
   * holds and a closure keeps its own turn; a bare name is updated in place.
   */
  private *turn(bridge: Environment, value: any, key?: any): Gen<boolean> {
    if (runtime.isBreak || runtime.isReturn) return false;

    let scope = bridge;

    if (this.variable instanceof DestructuringDeclaration) {
      scope = new Environment(bridge);
      yield* this.variable.bind(
        scope,
        this.variable.kind === "array" && key !== undefined
          ? [key, value]
          : value,
      );
    } else if (this.variable instanceof VariableDeclaration) {
      scope = new Environment(bridge);
      scope.create(
        this.variable.name,
        value,
        this.variable.options ?? undefined,
      );
    } else {
      bridge.ensure((this.variable as IdentifierLiteral).value, value);
    }

    yield this.body.evaluate(new Environment(scope));

    runtime.resetContinue();

    return !(runtime.isBreak || runtime.isReturn);
  }

  *evaluate(score: Environment): Gen<any> {
    try {
      const bridgeEnvironment = new Environment(score);
      runtime.markIterationCallPosition();

      if (
        !(this.variable instanceof VariableDeclaration) &&
        !(this.variable instanceof DestructuringDeclaration) &&
        !(this.variable instanceof IdentifierLiteral)
      ) {
        throw new BaseError("Expected a variable or identifier");
      }

      const iterable = yield this.iterable.evaluate(bridgeEnvironment);

      const container =
        iterable !== null &&
        (typeof iterable === "object" || typeof iterable === "function")
          ? iterable
          : null;

      if (container && Environment.SymbolIterator in container) {
        if (isTypeArgs(iterable?.[Environment.SymbolIterator]) !== "function") {
          throw new BaseError(
            `<iter.symbol> expected function. Received ${isTypeArgs(iterable?.[Environment.SymbolIterator])}`,
          );
        }

        const iterator = yield lift(
          iterable[Environment.SymbolIterator].call(
            [{ value: iterable }],
            iterable,
          ),
        );

        if (isTypeArgs(iterator?.next) !== "function") {
          throw new BaseError(
            `<iter.symbol> the function must return a <next> function. Received ${isTypeArgs(iterator?.next)}`,
          );
        }

        const advance = () =>
          lift(
            super.isNodeFunction(iterator.next)
              ? iterator.next.call([], iterable)
              : new iterator.next().call(),
          );

        let result = yield advance();

        while (!result?.done) {
          if (!(yield* this.turn(bridgeEnvironment, result?.value))) break;

          result = yield advance();
        }
      } else if (iterable?.[Environment.SymbolCoIterator]) {
        const self = this;

        yield iterable[Environment.SymbolCoIterator](function* (
          value: any,
        ): Gen<boolean> {
          return yield* self.turn(bridgeEnvironment, value);
        });
      } else if (
        typeof iterable === "string" ||
        (container &&
          (Symbol.iterator in container || Symbol.asyncIterator in container))
      ) {
        const hostIterator =
          container && Symbol.asyncIterator in container
            ? iterable[Symbol.asyncIterator]()
            : null;

        if (hostIterator) {
          for (;;) {
            const step: any = yield hostAwait<any>(hostIterator.next());

            if (step.done) break;
            if (!(yield* this.turn(bridgeEnvironment, step.value))) break;
          }
        } else {
          const indexed =
            typeof iterable === "string" || Array.isArray(iterable);
          let index = 0;

          for (const value of iterable) {
            const key = indexed ? index++ : undefined;

            if (!(yield* this.turn(bridgeEnvironment, value, key))) break;
          }
        }
      } else if (isTypeArgs(iterable) === "object") {
        for (const key of iterable?.[Symbol.iterator]
          ? iterable
          : memberKeys(iterable)) {
          const pairs =
            this.variable instanceof DestructuringDeclaration &&
            this.variable.kind === "array";

          if (
            !(yield* this.turn(
              bridgeEnvironment,
              pairs ? lookupMember(iterable, key) : key,
              pairs ? key : undefined,
            ))
          ) {
            break;
          }
        }
      } else {
        throw new BaseError(`<${isTypeArgs(iterable)}> is not iterable`, {
          cause: { iterableType: isTypeArgs(iterable) },
        });
      }

      runtime.resetBreak();
      runtime.finishIteration();
    } catch (err) {
      throw super.throwErrorFormatters(err, score);
    }
  }
}

export { ForInStatement };
