import { StmtType, type ITextOptions } from "../StmtType";
import { type Position } from "../../lexer/token/Position";
import { Environment } from "../../Environment";
import { hasMember, lookupMember } from "../../runtime/members";
import { assertMemberAccess } from "../../runtime/structMembers";
import {
  FunctionCallError,
  FunctionCallCodeError,
} from "../../errors/runtime/FunctionCallError";
import { callNative, type Gen } from "../../runtime/coroutine";
import { TypeError, TypeCodeError } from "../../errors/runtime/TypeError";
import { isTypeArgs } from "../../../library/utils/utils";
import { argumentValues, argumentsWithOptions } from "./SpreadElement";

class CallExpression extends StmtType {
  public readonly identifier: string;
  /** nil to call the value of `callee` itself: `(f)()`, `(func() {})()`, `make()()` */
  public readonly method: string | StmtType | null;
  public readonly callee: StmtType | null;
  public readonly argument: StmtType[];
  public readonly position: Position;
  /** `o?.f()`: a nil object answers nil. */
  public optionalObject = false;
  /** `f?.()` and `o.f?.()`: a missing function answers nil. */
  public optionalCall = false;

  constructor(
    identifier: string,
    method: string | StmtType | null,
    callee: StmtType | null,
    argument: StmtType[],
    position: Position,
  ) {
    super();

    this.identifier = identifier;

    this.method = method;

    this.callee = callee;

    this.argument = argument;

    this.position = position;
  }

  *evaluate(score: Environment): Gen<any> {
    try {
      if (!this.callee) {
        if (this.optionalCall && score.get(this.identifier) == null) {
          return null;
        }

        if (super.isNodeFunction(score.get(this.identifier))) {
          const func = score.get(this.identifier);

          return yield callNative(
            func.call(yield* argumentValues(this.argument, score)),
          );
        }

        const method =
          this.method instanceof StmtType
            ? yield this.method.evaluate(score)
            : this.method;

        assertMemberAccess(score.get(this.identifier), method, "call");

        if (!hasMember(score.get(this.identifier), method)) {
          throw new FunctionCallError(
            FunctionCallCodeError.FunctionIsNotMethod,
            {
              method,
              identifier: this.identifier,
              files: score.get("import").paths,
            },
          );
        }

        const methodVar = lookupMember(score.get(this.identifier), method);

        if (super.isNodeFunction(methodVar)) {
          return yield methodVar.call(
            yield* argumentsWithOptions(this.argument, score),
            score.get(this.identifier),
          );
        }

        if (super.isBuildModuleFunction(methodVar)) {
          return yield callNative(
            new methodVar(
              yield* argumentValues(this.argument, score),
              this.argument,
              score,
            ),
          );
        }

        if (super.isStructData(methodVar)) {
          return yield methodVar.call(
            yield* argumentValues(this.argument, score),
          );
        }

        throw new FunctionCallError(FunctionCallCodeError.FunctionCallUnknown, {
          name: `${this.identifier}.${method}`,
          files: score.get("import").paths,
        });
      }

      const obj = yield this.callee.evaluate(score);

      if (this.optionalObject && obj == null) return null;

      if (this.method === null) {
        if (this.optionalCall && obj == null) return null;

        if (
          !super.isNodeFunction(obj) &&
          !super.isBuildModuleFunction(obj) &&
          !super.isStructData(obj)
        ) {
          throw new TypeError(TypeCodeError.Expected, {
            expected: "a function to call",
            type: isTypeArgs(obj),
            files: score.get("import").paths,
          });
        }
      }

      const method =
        this.method instanceof StmtType
          ? yield this.method.evaluate(score)
          : this.method;

      if (method !== null) assertMemberAccess(obj, method, "call");

      const member = method === null ? null : lookupMember(obj, method);

      if (this.optionalCall && method !== null && member == null) return null;

      const methodRef = member || obj;

      if (super.isNodeFunction(methodRef)) {
        return yield methodRef.call(
          yield* argumentsWithOptions(this.argument, score),
          method === null ? undefined : obj,
        );
      }

      if (super.isBuildModuleFunction(methodRef)) {
        return yield callNative(
          new methodRef(
            yield* argumentValues(this.argument, score),
            this.argument,
            score,
          ),
        );
      }

      if (super.isStructData(methodRef)) {
        return yield methodRef.call(
          yield* argumentValues(this.argument, score),
        );
      }

      const unknownFunction =
        this.callee && "value" in this.callee
          ? this.callee.value
          : this.identifier;

      throw new FunctionCallError(FunctionCallCodeError.FunctionCallUnknown, {
        name:
          unknownFunction === method
            ? unknownFunction
            : `${unknownFunction}.${method}`,
        files: score.get("import").paths,
      });
    } catch (err) {
      throw super.throwErrorFormatters(
        err,
        score,
        ({ file, position }: ITextOptions) => {
          if (this.callee && "value" in this.callee) {
            return `${this.callee.value}.${this.method} (${file}:${position.line}:${position.column})`;
          } else if (this.callee && "method" in this.callee) {
            return `${this.callee.method}.${this.method} (${file}:${position.line}:${position.column})`;
          }
          return `${this.identifier}.${this.method} (${file}:${position.line}:${position.column})`;
        },
      );
    }
  }
}

export { CallExpression };
