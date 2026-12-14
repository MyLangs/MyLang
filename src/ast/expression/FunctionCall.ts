import { StmtType, type ITextOptions } from "../StmtType";
import { type Position } from "../../lexer/token/Position";
import { Environment } from "../../Environment";
import {
  FunctionCallError,
  FunctionCallCodeError,
} from "../../errors/runtime/FunctionCallError";
import { callNative, type Gen } from "../../runtime/coroutine";
import { argumentValues, argumentsWithOptions } from "./SpreadElement";

class FunctionCall extends StmtType {
  public readonly name: string;
  public readonly argument: StmtType[];
  public readonly position: Position;

  constructor(name: string, argument: StmtType[], position: Position) {
    super();

    this.name = name;

    this.argument = argument;

    this.position = position;
  }

  *evaluate(score: Environment): Gen<any> {
    try {
      const func = score.get(this.name);

      if (super.isNodeFunction(func)) {
        return yield func.call(
          yield* argumentsWithOptions(this.argument, score),
        );
      }

      if (super.isBuildModuleFunction(func)) {
        return yield callNative(
          new func(
            yield* argumentValues(this.argument, score),
            this.argument,
            score,
          ),
        );
      }

      if (super.isStructData(func)) {
        return yield func.call(yield* argumentValues(this.argument, score));
      }

      throw new FunctionCallError(FunctionCallCodeError.FunctionCallUnknown, {
        name: this.name,
        files: score.get("import").paths,
      });
    } catch (err) {
      throw super.throwErrorFormatters(
        err,
        score,
        ({ file, position }: ITextOptions) => {
          return `${this.name} (${file}:${position.line}:${position.column})`;
        },
      );
    }
  }
}

export { FunctionCall };
