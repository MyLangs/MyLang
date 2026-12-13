# `types`

What a value is, and turning one type into another on purpose.

```ml
import "core:types";
```

The operators never convert a value on their own: `"3" * 2` and `10n + 1` are a
`TypeError`. When a program means a conversion, it asks for one here.

## Suspension

**Every method returns immediately.**

## Methods

| Method                                                 | Description                                                                      |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `types.of(value)`                                      | the type's name, the same answer as `typeof value`                               |
| `types.is(value, name, …)`                             | is it one of these types? `"number"`, `"integer"` and `"numeric"` name groups    |
| `types.check(value, name, …)`                          | the value itself, or a `TypeError` naming what was expected                      |
| `types.names()`                                        | every name `typeof` can answer                                                   |
| `types.int(value, base)`                               | an int from an int, a float (cut toward zero), a bigint, a boolean or text       |
| `types.float(value)`                                   | a number from a number, a bigint, a boolean or text                              |
| `types.bigint(value, base)`                            | a bigint from a number (cut toward zero), a boolean or text of any length        |
| `types.tryInt(value)` / `tryFloat` / `tryBigint`       | the same conversions, answering `nil` instead of throwing                        |
| `types.string(value)`                                  | the value as text, written as the language writes it (`nil`, `10`, `[ 1, 2 ]`) |
| `types.bool(value)`                                    | `true` or `false`, by the same rule as `if`                                      |
| `types.isSafe(value)`                                  | is it a whole number that fits an int?                                           |
| `types.int32(value)` / `types.uint32(value)`           | the low 32 bits, signed or not: wrap around on purpose, as a hash does           |
| `types.MaxInt` / `types.MinInt` / `types.Epsilon`      | the edges of the int range, and the gap between 1 and the next float             |

## What text converts

- `types.int` and `types.bigint` read a whole number: `"42"`, `" -1_000 "`, `"0xFF"`,
  `"0b101"`, `"0o17"`; with a `base` from 2 to 36, digits in that base (`"ff"`, 16).
  `types.bigint` also reads `"12n"`. `"3.7"` is not an int: read it with `types.float`
  first.
- `types.float` reads those and also `"3.5"`, `".5"`, `"1e3"`. Text that only starts with
  a number (`"12abc"`), empty text and `"Infinity"` are refused.
- A bigint past the int range is not cut down to fit: `types.int(2n ** 60n)` is an error.

## Examples

### Input from a user

```ml
import "core:types";

var count = types.tryInt("42") ?? 0;
var price = types.float("19.90");

coreio.print(count * 2, price * 2);
```

### Checking an argument

```ml
import "core:types";

func area(width, height) {
  types.check(width, "number");
  types.check(height, "number");

  return width * height;
}

coreio.print(area(3, 4.5));
```

### Past the int range

```ml
import "core:types";

var big = types.bigint("123456789012345678901234567890");

coreio.print(big * 2n, types.isSafe(big));
```
