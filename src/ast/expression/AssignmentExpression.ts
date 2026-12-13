import { StmtType } from "../StmtType";
import { binary, CompoundOperator } from "../../runtime/operators";
import { BaseError } from "../../errors/BaseError";
import { TokenType } from "../../lexer/token/TokenType";
import { type Position } from "../../lexer/token/Position";
import {
  AssignmentError,
  AssignmentCodeError,
} from "../../errors/runtime/AssignmentError";
import { IdentifierLiteral } from "../types/IdentifierLiteral";
import { MemberExpression } from "../expression/MemberExpression";
import { FunctionExpression } from "../expression/FunctionExpression";
import { StructExpression } from "../expression/StructExpression";
import { FunctionDeclaration } from "../declaration/FunctionDeclaration";
import { StructDeclaration } from "../declaration/StructDeclaration";
import { Environment } from "../../Environment";
import {
  assertWritableKey,
  lookupMember,
  missingMember,
  setMember,
} from "../../runtime/members";
import {
  assertMemberAccess,
  hasStatic,
  staticsOf,
} from "../../runtime/structMembers";
import { type Gen } from "../../runtime/coroutine";

function applyAssignment(
  assignType: TokenType,
  current: any,
  right: any,
  onUnknown: () => never,
): any {
  switch (assignType) {
    case TokenType.OperatorAssign:
      return right;
    case TokenType.OperatorAndAssign:
      return current && right;
    case TokenType.OperatorNullishAssign:
      return current ?? right;
    case TokenType.OperatorOrAssign:
      return current || right;
  }

  const operator = CompoundOperator[assignType];

  return operator ? binary(operator, current, right) : onUnknown();
}

class AssignmentExpression extends StmtType {
  public readonly left: StmtType;
  public readonly right: StmtType;
  public readonly assignType: TokenType;
  public readonly position: Position;

  constructor(
    left: StmtType,
    assignType: TokenType,
    right: StmtType,
    position: Position,
  ) {
    super();

    this.left = left;

    this.assignType = assignType;

    this.right = right;

    this.position = position;
  }

  *evaluate(score: Environment): Gen<any> {
    try {
      if (
        !(this.left instanceof IdentifierLiteral) &&
        !(this.left instanceof MemberExpression)
      ) {
        throw new AssignmentError(AssignmentCodeError.AssignmentInvalidType, {
          files: score.get("import").paths,
        });
      }

      if (this.left instanceof IdentifierLiteral) {
        const leftValue = yield this.left.evaluate(score);

        if (leftValue?.[Environment.SymbolEnum]) {
          throw new AssignmentError(AssignmentCodeError.AssignmentEnumConst, {
            name: this.left.value,
            files: score.get("import").paths,
          });
        } else if (leftValue instanceof StructDeclaration) {
          throw new AssignmentError(AssignmentCodeError.AssignmentStructData, {
            name: this.left.value,
            files: score.get("import").paths,
          });
        } else if (score.getOptions(this.left.value)?.constant) {
          throw new AssignmentError(AssignmentCodeError.AssignmentVarConst, {
            name: this.left.value,
            files: score.get("import").paths,
          });
        }

        if (
          (this.assignType === TokenType.OperatorAndAssign && !leftValue) ||
          (this.assignType === TokenType.OperatorOrAssign && leftValue) ||
          (this.assignType === TokenType.OperatorNullishAssign &&
            leftValue !== null &&
            leftValue !== undefined)
        ) {
          return leftValue;
        }

        const rightValue = yield this.right.evaluate(score);

        switch (this.assignType) {
          case TokenType.OperatorAssign:
            if (
              rightValue instanceof FunctionExpression ||
              rightValue instanceof StructExpression
            ) {
              rightValue.name = this.left.value;
            }

            if (this.right instanceof IdentifierLiteral) {
              return score.update(this.left.value, rightValue, {
                ...score.getOptions(this.right.value),
                constant: false,
              });
            }

            return score.update(this.left.value, rightValue, {
              constant: false,
              readonly: false,
            });

          default: {
            const next = applyAssignment(
              this.assignType,
              leftValue,
              rightValue,
              () => {
                throw new AssignmentError(
                  AssignmentCodeError.AssignmentInvalidOperator,
                  {
                    assignType: this.assignType,
                    files: score.get("import").paths,
                  },
                );
              },
            );

            score.update(this.left.value, next);

            return next;
          }
        }
      } else if (this.left instanceof MemberExpression) {
        const value = yield this.left.obj.evaluate(score);

        if (
          value?.[Environment.SymbolEnum] ||
          score.getOptions(
            (this.left.obj as unknown as { value: string }).value,
          )?.readonly ||
          (value?.[Environment.SymbolStruct] &&
            value?.[Environment.SymbolStructData]?.[
              (this.left.property as unknown as { value: string }).value
            ]?.readonly)
        ) {
          const property =
            "value" in this.left.property
              ? (this.left.property as { value: string }).value
              : (
                  (<MemberExpression>this.left).obj as unknown as {
                    value: string;
                  }
                ).value;

          if (!Number.isNaN(Number(property))) {
            throw new AssignmentError(
              AssignmentCodeError.AssignmentIndexReadonly,
              {
                index: property,
                files: score.get("import").paths,
              },
            );
          } else {
            throw new AssignmentError(
              AssignmentCodeError.AssignmentPropertyReadonly,
              {
                property,
                files: score.get("import").paths,
              },
            );
          }
        }

        if (super.isStructData(value)) {
          const staticKey = yield this.left.property.evaluate(score);

          if (hasStatic(value, staticKey)) {
            const statics = staticsOf(value);
            const current = statics[staticKey as string];

            if (
              (this.assignType === TokenType.OperatorAndAssign && !current) ||
              (this.assignType === TokenType.OperatorOrAssign && current) ||
              (this.assignType === TokenType.OperatorNullishAssign &&
                current !== null &&
                current !== undefined)
            ) {
              return current;
            }

            const next = applyAssignment(
              this.assignType,
              current,
              yield this.right.evaluate(score),
              () => {
                throw new AssignmentError(
                  AssignmentCodeError.AssignmentInvalidOperator,
                  {
                    assignType: this.assignType,
                    files: score.get("import").paths,
                  },
                );
              },
            );

            statics[staticKey as string] = next;

            return next;
          }
        }

        if (super.isStructData(value)) {
          if (this.assignType !== TokenType.OperatorAssign) {
            throw new AssignmentError(
              AssignmentCodeError.AssignmentStructDataOperatorInvalid,
              {
                name: value.name || "[anonymous struct]",
                files: score.get("import").paths,
              },
            );
          }

          const rightValue = yield this.right.evaluate(score);
          const leftValue = yield this.left.property.evaluate(score);

          if (this.isNodeFunction(rightValue)) {
            if (rightValue instanceof FunctionExpression) {
              if (!rightValue.name) {
                if (typeof leftValue !== "string") {
                  throw new AssignmentError(
                    AssignmentCodeError.AssignmentStructDataFunc,
                    {
                      name: value.name,
                      files: score.get("import").paths,
                    },
                  );
                }
                rightValue.name = leftValue;
              }
            }
            value.methods.push(rightValue as FunctionDeclaration);
          }

          assertWritableKey(leftValue);

          if (
            typeof leftValue !== "string" ||
            (leftValue in value && leftValue !== "name")
          ) {
            throw new AssignmentError(AssignmentCodeError.AssignmentInvalid, {
              err: new Error(
                `Cannot redefine '${String(leftValue)}' on a struct type`,
              ),
              files: score.get("import").paths,
            });
          }

          // @ts-ignore
          value[leftValue] = rightValue;

          return;
        }

        try {
          const leftValue = yield this.left.property.evaluate(score);

          assertMemberAccess(value, leftValue, "assign");

          const current = lookupMember(value, leftValue);

          // `counts[key] += 1` on a key that is not there yet: the same answer as `counts[key]++`
          if (current === undefined && CompoundOperator[this.assignType]) {
            throw missingMember(value, leftValue);
          }

          if (
            (this.assignType === TokenType.OperatorAndAssign && !current) ||
            (this.assignType === TokenType.OperatorOrAssign && current) ||
            (this.assignType === TokenType.OperatorNullishAssign &&
              current !== null &&
              current !== undefined)
          ) {
            return current;
          }

          const rightValue = yield this.right.evaluate(score);

          const next = applyAssignment(
            this.assignType,
            current,
            rightValue,
            () => {
              throw new AssignmentError(
                AssignmentCodeError.AssignmentInvalidOperator,
                {
                  assignType: this.assignType,
                  files: score.get("import").paths,
                },
              );
            },
          );

          setMember(value, leftValue, next);

          return next;
        } catch (err) {
          // the language's own errors already say what went wrong
          if (err instanceof BaseError) throw err;

          throw new AssignmentError(AssignmentCodeError.AssignmentInvalid, {
            err,
            files: score.get("import").paths,
          });
        }
      }
    } catch (err) {
      throw super.throwErrorFormatters(err, score);
    }
  }
}

export { AssignmentExpression };
