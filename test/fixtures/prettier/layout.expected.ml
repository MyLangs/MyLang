// Long objects, conditions and chains; bodies without braces. Only formatted, never run.
var config = {
  name: "service",
  nested: { retries: 3, delays: [1, 2, 3] },
  handler: func(a, b) { return a + b; },
  url: "https://example.com/path"
};
var uneven = { a: 1, b: { c: 1, d: 2 }, e: 3 };
var kept = {
  a: 1, b: 2
};
var total = items
  .filter(func(x) { return x.active; })
  .map(func(x) { return x.price * x.count; })
  .reduce(func(a, b) { return a + b; }, 0);
var allowed = firstConditionIsTrue && secondConditionIsTrue ||
  thirdConditionIsTrue && fourthConditionIsTrue ||
  fifth;
if (
  firstConditionIsTrue &&
  secondConditionIsTrue &&
  (thirdConditionIsTrue || fourthConditionIsTrue) &&
  fifthConditionOne
) { go(); }
send(
  request.headers.contentType &&
    request.headers.contentLength &&
    request.body.length > 0 &&
    request.isReady
);
var { first, second } = load({
  path: "a/long/path/to/some/file.json",
  encoding: "utf-8",
  fallback: "another value",
  strict: true
});
if (a)
  b();
else if (c)
  // a comment does not end the header
  d();
else
  if (x)
    foo({
      a: 1
    });
  else
    bar();
next();
if (a) {
  if (b && c)
    items
      .push(1);
  done();
} else
  stop();
if (a)
{
  b();
}
var o = { a: 1, b: 2 }; // a comment past the print width is no reason to break the short code that comes before it
