import { StmtType } from "../StmtType";
import { type Position } from "../../lexer/token/Position";
import { type Environment } from "../../Environment";
import { type Gen } from "../../runtime/coroutine";
import { SpreadElement, spreadItems } from "./SpreadElement";

class ArrayExpression extends StmtType {
  public readonly elements: StmtType[];
  public readonly position: Position;

  constructor(elements: StmtType[], position: Position) {
    super();

    this.elements = elements;

    this.position = position;
  }

  *evaluate(score: Environment): Gen<any> {
    let index = 0;
    const result = [];

    for (const element of this.elements) {
      try {
        const value = yield element.evaluate(score);

        if (element instanceof SpreadElement) {
          for (const item of spreadItems(value, "a list", score)) {
            result.push(item);
          }
        } else {
          result.push(value);
        }
      } catch (err) {
        throw super.throwErrorFormatters(err, score, { index });
      }
      index++;
    }

    return result;
  }
}

export { ArrayExpression };
