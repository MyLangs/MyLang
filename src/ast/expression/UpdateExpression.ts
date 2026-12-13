import { StmtType } from "../StmtType";
import { OperatorType, TokenType } from "../../lexer/token/TokenType";
import { type Position } from "../../lexer/token/Position";
import { type Environment } from "../../Environment";
import { IdentifierLiteral } from "../types/IdentifierLiteral";
import { MemberExpression } from "./MemberExpression";
import { AssignmentExpression } from "./AssignmentExpression";
import {
  OperatorError,
  OperatorCodeError,
} from "../../errors/runtime/OperatorError";
import { type Gen } from "../../runtime/coroutine";
import { step } from "../../runtime/operators";

class EvaluatedOnce extends StmtType {
  private done = false;
  private result: any;

  constructor(private readonly inner: StmtType) {
    super();
  }

  get value(): any {
    return (this.inner as any).value;
  }

  get position(): Position {
    return (this.inner as any).position;
  }

  *evaluate(score: Environment): Gen<any> {
    if (!this.done) {
      this.result = yield this.inner.evaluate(score);
      this.done = true;
    }

    return this.result;
  }
}
class KnownValue extends StmtType {
  constructor(
    private readonly known: any,
    public readonly position: Position,
  ) {
    super();
  }

  *evaluate(): Gen<any> {
    return this.known;
  }
}
class UpdateExpression extends StmtType {
  public readonly operator: OperatorType;
  public readonly argument: StmtType;
  public readonly position: Position;
  public readonly prefix: boolean;

  constructor(
    argument: StmtType,
    operator: OperatorType,
    position: Position,
    prefix = false,
  ) {
    super();

    this.prefix = prefix;

    this.argument = argument;

    this.operator = operator;

    this.position = position;
  }

  *evaluate(score: Environment): Gen<any> {
    try {
      if (this.argument instanceof MemberExpression) {
        const target = new MemberExpression(
          new EvaluatedOnce(this.argument.obj),
          this.argument.computed
            ? new EvaluatedOnce(this.argument.property)
            : this.argument.property,
          this.argument.computed,
          false,
          this.argument.position,
        );

        const currentValue = yield target.evaluate(score);
        const nextValue = step(this.operator, currentValue);

        yield new AssignmentExpression(
          target,
          TokenType.OperatorAssign,
          new KnownValue(nextValue, this.position),
          this.position,
        ).evaluate(score);

        return this.prefix ? nextValue : currentValue;
      }

      if (!(this.argument instanceof IdentifierLiteral)) {
        throw new OperatorError(OperatorCodeError.UpdateOnlyNumber, {
          operatorType: this.operator,
          type: "expression",
          files: score.get("import").paths,
        });
      }

      let currentValue;

      try {
        currentValue = yield this.argument.evaluate(score);
      } catch (err) {
        throw String(err);
      }

      const nextValue = step(this.operator, currentValue);

      score.update(this.argument.value, nextValue);

      return this.prefix ? nextValue : currentValue;
    } catch (err) {
      throw super.throwErrorFormatters(err, score);
    }
  }
}

export { UpdateExpression };
