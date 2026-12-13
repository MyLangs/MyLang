import { StmtType } from "../StmtType";
import { type Position } from "../../lexer/token/Position";
import { OperatorType } from "../../lexer/token/TokenType";
import { Environment } from "../../Environment";
import { type Gen } from "../../runtime/coroutine";
import { binary } from "../../runtime/operators";

class BinaryExpression extends StmtType {
  public readonly operator: OperatorType;
  public readonly position: Position;
  public readonly left: StmtType;
  public readonly right: StmtType;

  constructor(
    operator: OperatorType,
    left: StmtType,
    right: StmtType,
    position: Position,
  ) {
    super();

    this.operator = operator;

    this.left = left;

    this.right = right;

    this.position = position;
  }

  *evaluate(score: Environment): Gen<any> {
    try {
      const left = (yield this.left.evaluate(score)) as any;

      if (this.operator === OperatorType.And) {
        return left ? yield this.right.evaluate(score) : left;
      }

      if (this.operator === OperatorType.Or) {
        return left ? left : yield this.right.evaluate(score);
      }

      if (this.operator === OperatorType.Nullish) {
        return left !== null && left !== undefined
          ? left
          : yield this.right.evaluate(score);
      }

      const right = yield this.right.evaluate(score);

      return binary(this.operator, left, right);
    } catch (err) {
      throw super.throwErrorFormatters(err, score);
    }
  }
}

export { BinaryExpression };
