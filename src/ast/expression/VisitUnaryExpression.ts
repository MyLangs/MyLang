import { StmtType } from "../StmtType";
import { type Position } from "../../lexer/token/Position";
import { OperatorType } from "../../lexer/token/TokenType";
import { Environment } from "../../Environment";
import { type Gen } from "../../runtime/coroutine";
import { unary } from "../../runtime/operators";

class VisitUnaryExpression extends StmtType {
  public readonly operator: OperatorType;
  public readonly position: Position;
  public readonly right: StmtType;
  /** Written in parentheses, so `(-2) ** 2` is not mistaken for `-2 ** 2`. */
  public parenthesized = false;

  constructor(operator: OperatorType, right: StmtType, position: Position) {
    super();

    this.operator = operator;

    this.right = right;

    this.position = position;
  }

  *evaluate(score: Environment): Gen<any> {
    try {
      const rightValue = yield this.right.evaluate(score);

      return unary(this.operator, rightValue);
    } catch (err) {
      throw super.throwErrorFormatters(err, score);
    }
  }
}

export { VisitUnaryExpression };
